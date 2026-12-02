import type { AgentSandbox, UnifiedFile } from "../../../agent/src";

export type InitialFile = Pick<UnifiedFile, "path" | "content">;

/** 空数组不表示清空工程；只有非空列表才是可合并的初始化快照。 */
export function hasInitialFiles(
  initialFiles?: InitialFile[],
): initialFiles is InitialFile[] {
  return !!initialFiles?.length;
}

const normalizePath = (path: string) => path.replace(/\\/g, "/").replace(/^\/+/, "");
const DIRTY_EMPTY_APP_FILES = ["index.jsx", "README.md", "store.js"];

/**
 * 空数组不代表要清空工程；某些应用产生的 App 空文件组合也不是可用于还原工程的真实快照。
 * 两种情况都不应同步给 CodeAgent，也不能作为远程 workspace 同步失败时的回退。
 */
export function getSyncableInitialFiles(
  initialFiles?: InitialFile[],
): InitialFile[] | undefined {
  if (!hasInitialFiles(initialFiles)) return undefined;

  return hasDirtyAppSnapshot(initialFiles) ? undefined : initialFiles;
}

/** 判断一组已读取文件是否命中某些应用产生的 App 空文件组合脏数据。 */
function hasDirtyAppSnapshot(files: InitialFile[]): boolean {
  return hasDirtyAppPaths(
    files.filter((file) => file.content === "").map((file) => file.path),
  );
}

/** 判断路径集合中是否包含某些应用产生的 App 空文件组合。 */
export function hasDirtyAppPaths(paths: Iterable<string>): boolean {
  return getDirtyAppDirectories(paths).size > 0;
}

/** 返回路径集合中命中某些应用产生的空文件组合的 App 目录。 */
function getDirtyAppDirectories(paths: Iterable<string>): Set<string> {
  const normalizedPaths = new Set(Array.from(paths, normalizePath));
  return new Set(Array.from(normalizedPaths).flatMap((path) => {
    const appDirectory = path.match(/^(App\d*)\/index\.jsx$/)?.[1];
    return appDirectory != null
      && DIRTY_EMPTY_APP_FILES.every((file) => normalizedPaths.has(`${appDirectory}/${file}`))
      ? [appDirectory]
      : [];
  }));
}

/**
 * 将 plugin-ai 提供的初始化文件快照同步到宿主 sandbox。
 * 只更新新增/内容变化的文件，并删除本地可删除但不在快照中的文件。
 * 只读虚拟文件由权限字段保护，不会被删除。
 */
export async function syncInitialFiles(
  sandbox: AgentSandbox,
  initialFiles: InitialFile[],
): Promise<void> {
  const entries = await sandbox.files.list("", { recursive: true });
  const currentFiles = await sandbox.files.readFiles(entries.filter((entry) => entry.type !== "directory").map((entry) => entry.path));
  const desiredByPath = new Map<string, InitialFile>();

  for (const file of initialFiles) {
    desiredByPath.set(normalizePath(file.path), file);
  }

  const currentByPath = new Map(
    currentFiles.map((file) => [normalizePath(file.path), file]),
  );
  const filesToUpdate = Array.from(desiredByPath.values()).filter((file) => {
    return currentByPath.get(normalizePath(file.path))?.content !== file.content;
  });
  const pathsToDelete = currentFiles
    .filter((file) => {
      return !desiredByPath.has(normalizePath(file.path)) && file.permissions?.delete !== false;
    })
    .map((file) => file.path);

  if (filesToUpdate.length) await sandbox.files.writeFiles(filesToUpdate, { init: true });
  if (pathsToDelete.length) await sandbox.files.removeFiles(pathsToDelete, { init: true });
}

export interface AttachFilesOptions {
  sandbox: AgentSandbox;
  initialFiles?: InitialFile[];
}

/**
 * 统一挂载文件初始化，并将其作为请求和 workspaceReady 的共同前置条件。
 * 本地 CodeAgent 在提供 initialFiles 时同步，否则直接就绪。
 */
export function attachFiles<T extends { requestAI: (params: any) => Promise<void> }>(
  agent: T,
  { sandbox, initialFiles }: AttachFilesOptions,
): Promise<void> {
  const patchInitialFiles = () => {
    if (!hasInitialFiles(initialFiles)) return Promise.resolve();
    return syncInitialFiles(sandbox, initialFiles);
  };
  const ready = patchInitialFiles();
  // 首个请求或宿主读取 workspaceReady 前失败时，避免触发未处理 rejection；原 Promise 仍保持 reject 状态。
  void ready.catch(() => undefined);
  const requestAI = agent.requestAI.bind(agent);
  agent.requestAI = (async (params: any) => {
    await ready;
    return requestAI(params);
  }) as T["requestAI"];
  return ready;
}
