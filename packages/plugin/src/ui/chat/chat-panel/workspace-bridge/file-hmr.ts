import type { AgentSandbox } from "../../../../../../agent/src";
import { hasDirtyAppPaths } from "../../../../sandbox/initial-files";

interface FileManifestItem {
  path: string;
  hash?: string;
  size?: number;
}

interface FileManifestResponse {
  workspaceId?: string;
  version?: number;
  files?: FileManifestItem[];
}

type FileOperation =
  | { type: "write"; path: string; hash: string; size: number }
  | { type: "delete"; path: string };

interface FileChange {
  version: number;
  ops: FileOperation[];
}

interface FileChangesResponse {
  workspaceId: string;
  currentVersion: number;
  fromVersion: number;
  snapshotRequired: boolean;
  changes: FileChange[];
}

type RequestJson = <T = unknown>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

/**
 * 按 client-guide.md 维护浏览器沙箱与 workspace 文件：
 * - 初始化时以服务端文件为准，hash diff 后拉取内容；
 * - 收到 workspace:file-change 后，按 version cursor 拉取一次增量；
 * - 文件写入/删除都由服务端完成，客户端只同步服务端结果。
 */
export class FileHmr {
  private sandbox?: AgentSandbox;
  private version = 0;
  private localHashMap = new Map<string, string>();
  private initialized = false;
  private snapshotPromise: Promise<void> | null = null;
  private syncPromise: Promise<void> = Promise.resolve();
  private syncPending = false;
  private syncRequestedWhilePending = false;
  private requestedVersion = 0;

  constructor(
    private readonly options: {
      workspaceId: string;
      requestJson: RequestJson;
    },
  ) {}

  async bindSandbox(sandbox: AgentSandbox): Promise<void> {
    this.sandbox = sandbox;
    await this.syncSnapshot(sandbox);
  }

  async ensureConnected(): Promise<void> {
    if (!this.sandbox) return;
    if (!this.initialized) await this.syncSnapshot();
  }

  /** 等待当前 in-flight 的首次 snapshot 完成；失败直接抛。 */
  async waitInitialized(): Promise<void> {
    if (this.initialized) return;
    if (!this.snapshotPromise) return;
    await this.snapshotPromise;
  }

  disconnect(): void {}

  syncChanges(targetVersion?: number): Promise<void> {
    const sandbox = this.sandbox;
    if (!sandbox || !this.initialized) {
      return Promise.resolve();
    }
    const target = Number(targetVersion) || this.version + 1;
    this.requestedVersion = Math.max(this.requestedVersion, target);
    if (this.requestedVersion <= this.version) return Promise.resolve();
    if (this.syncPending) {
      this.syncRequestedWhilePending = true;
      return this.syncPromise;
    }
    this.syncPending = true;
    this.syncRequestedWhilePending = false;
    this.syncPromise = this.syncPromise
      .catch(() => {
        // 前一次同步失败不阻塞后续文件事件触发的同步。
      })
      .then(async () => {
        while (this.requestedVersion > this.version) {
          const before = this.version;
          await this.pullRemoteChanges(sandbox);
          if (this.version <= before) break;
        }
      })
      .finally(() => {
        this.syncPending = false;
        if (
          this.syncRequestedWhilePending &&
          this.requestedVersion > this.version
        ) {
          this.syncRequestedWhilePending = false;
          void this.syncChanges(this.requestedVersion).catch((error) => {
            console.error(
              "[plugin-ai] retry queued workspace file sync failed",
              error,
            );
          });
        }
      });
    return this.syncPromise;
  }

  /** 远端写入返回后，确保宿主视图已经同步到对应版本。 */
  async syncToVersion(targetVersion: number): Promise<void> {
    await this.waitInitialized();
    if (!this.sandbox || !this.initialized) throw new Error("Workspace file sync is not initialized.");
    if (targetVersion > this.version) await this.syncChanges(targetVersion);
    if (this.version < targetVersion) throw new Error(`Workspace file sync did not reach version ${targetVersion}.`);
  }

  /** 等待文件同步到目标版本后执行回调；允许已经同步到更新的版本。 */
  async runAtVersion(targetVersion: number, action: () => void): Promise<void> {
    if (!this.sandbox) return;
    await this.waitInitialized();
    if (!this.initialized || this.snapshotPromise) return;
    await this.syncChanges(targetVersion);
    if (this.version < targetVersion || this.snapshotPromise || this.syncPending) return;
    action();
  }

  async syncSnapshot(sandbox = this.sandbox): Promise<void> {
    if (this.snapshotPromise) return this.snapshotPromise;
    if (!sandbox) return;
    this.sandbox = sandbox;
    this.snapshotPromise = this.doSyncSnapshot(sandbox).finally(() => {
      this.snapshotPromise = null;
    });
    return this.snapshotPromise;
  }

  private async doSyncSnapshot(sandbox: AgentSandbox): Promise<void> {
    const normalizePath = (path: string) => path.replace(/\\/g, "/").replace(/^\/+/, "");
    const manifest = await this.options.requestJson<FileManifestResponse>(
      this.workspacePath("files"),
    );
    this.version = Number(manifest?.version ?? 0);
    if (hasDirtyAppPaths(
      (manifest.files ?? [])
        .filter((file) => !!file?.path && file.size === 0)
        .map((file) => file.path),
    )) {
      // 非法快照从源头丢弃，后续读取、更新和删除均不会看到它。
      manifest.files = undefined;
    }

    const entries = await sandbox.files.list("", { recursive: true });
    const localFiles = await sandbox.files.readFiles(entries.filter((entry) => entry.type !== "directory").map((entry) => entry.path));
    const localEntries = await mapWithConcurrency(localFiles, 4, async (file) => ({
      path: file.path,
      content: file.content,
      hash: await sha256(file.content),
    }));
    this.localHashMap = new Map(
      localEntries.map((file) => [file.path, file.hash]),
    );

    const remoteFiles = await mapWithConcurrency(
      (manifest?.files ?? []).filter((file) => !!file?.path),
      4,
      async (file) => {
        const localHash = this.localHashMap.get(file.path);
        if (file.hash && localHash === file.hash) return null;
        return this.readRemoteFile(file.path);
      },
    );
    const filesToUpdate = remoteFiles.filter(
      (file): file is { path: string; content: string } => !!file,
    );
    if (filesToUpdate.length) {
      await sandbox.files.writeFiles(filesToUpdate, { init: true });
      const hashes = await mapWithConcurrency(filesToUpdate, 4, async (file) => ({
        path: file.path,
        hash: await sha256(file.content),
      }));
      for (const file of hashes) this.localHashMap.set(file.path, file.hash);
    }

    // 只有服务端明确返回 files 字段时才按快照删除；空数组仍表示远端 workspace 为空。
    if (manifest?.files !== undefined) {
      const remotePaths = new Set(
        manifest.files
          .filter((file) => !!file?.path)
          .map((file) => normalizePath(file.path)),
      );
      const pathsToDelete = localFiles
        .filter((file) => {
          // 本地 virtualFiles、skills 和只读扩展文件不属于远端快照的删除范围。
          return !remotePaths.has(normalizePath(file.path)) && file.permissions?.delete !== false;
        })
        .map((file) => file.path);
      if (pathsToDelete.length) {
        await sandbox.files.removeFiles(pathsToDelete, { init: true });
        for (const path of pathsToDelete) this.localHashMap.delete(path);
      }
    }

    this.initialized = true;
  }

  private async pullRemoteChanges(sandbox: AgentSandbox): Promise<void> {
    const query = new URLSearchParams({
      sinceVersion: String(this.version),
    });
    const response = await this.options.requestJson<FileChangesResponse>(
      `${this.workspacePath("files/changes")}?${query.toString()}`,
    );
    if (response.snapshotRequired) {
      await this.syncSnapshot(sandbox);
      return;
    }
    const changes = [...(response.changes ?? [])].sort(
      (left, right) => left.version - right.version,
    );

    for (const change of changes) {
      for (const operation of change.ops ?? []) {
        if (!operation?.path) continue;
        if (operation.type === "delete") {
          await sandbox.files.remove(operation.path);
          this.localHashMap.delete(operation.path);
        } else if (this.localHashMap.get(operation.path) !== operation.hash) {
          const file = await this.readRemoteFile(operation.path);
          if (file) {
            await sandbox.files.write(file);
            this.localHashMap.set(file.path, operation.hash);
          }
        }
      }
      this.version = Math.max(this.version, Number(change.version) || 0);
    }
    this.version = Math.max(
      this.version,
      Number(response.currentVersion) || 0,
    );
  }

  private async readRemoteFile(
    path: string,
  ): Promise<{ path: string; content: string } | null> {
    const query = new URLSearchParams({ path });
    const response = await this.options.requestJson<
      string | { path?: string; content?: string } | null
    >(`${this.workspacePath("files/content")}?${query.toString()}`);
    if (typeof response === "string") return { path, content: response };
    if (!response) return null;
    return {
      path: response.path || path,
      content: String(response.content ?? ""),
    };
  }

  private workspacePath(action: string): string {
    return `/workspaces/${encodeURIComponent(this.options.workspaceId)}/${action}`;
  }
}

async function sha256(content: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto SHA-256 is not available");
  }
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(content),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(concurrency, 1), values.length) },
    async () => {
      while (nextIndex < values.length) {
        const index = nextIndex++;
        results[index] = await mapper(values[index], index);
      }
    },
  );
  await Promise.all(workers);
  return results;
}
