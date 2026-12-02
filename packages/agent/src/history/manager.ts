import type { BoundHistory, CompactRecord, History, HistoryPersistMode, TurnRecord } from "../types";
import { bindHistory } from "../types";

export type HistoryStatus = "idle" | "loading" | "ready" | "error";

export interface HistoryManagerSnapshot {
  status: HistoryStatus;
  error: unknown;
  hasMore: boolean;
}

export type HistoryManagerListener = (snapshot: HistoryManagerSnapshot) => void;

/** ensureLoaded 返回的原始持久化数据（内部使用） */
export interface HistoryLoadResult {
  turns: TurnRecord[];
  compactRecord: CompactRecord | null;
  hasMore: boolean;
}

/**
 * 纯状态机：只负责管理历史加载的生命周期（idle → loading → ready / error）。
 * turns 的内存存储由 Agent.turns 唯一持有，不在此处维护副本。
 * Agent 在将 turns 写入内存后调用 markReady()，保证订阅者收到通知时数据已就绪。
 */
export class HistoryManager {
  private status: HistoryStatus;
  private error: unknown = null;
  private loadPromise: Promise<HistoryLoadResult | null> | null = null;
  private listeners = new Set<HistoryManagerListener>();
  private hasMore: boolean = false;
  /**
   * 写操作队列：append/update/replaceTurn 底层实现通常是"读全量 → merge → 整体覆盖写"，
   * 并发调用会互相覆盖。这里用一条串行队列保证同一个 key 的写操作严格按顺序执行。
   */
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly options: { history?: History | null; key?: string }) {
    this.status = options.history && options.key ? "idle" : "ready";
  }

  /**
   * 将一次写操作接入串行队列；失败不会阻止后续写入，调用方仍会收到错误。
   */
  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(task, task);
    this.writeQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  hasStorage(): boolean {
    return Boolean(this.options.history && this.options.key);
  }

  /** History 未声明时默认按 turn 粒度持久化。 */
  get persistMode(): HistoryPersistMode {
    return this.options.history?.persistMode ?? "turn";
  }

  getSnapshot(): HistoryManagerSnapshot {
    return {
      status: this.status,
      error: this.error,
      hasMore: this.hasMore,
    };
  }

  subscribe(listener: HistoryManagerListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 触发持久化层加载，返回原始数据供 Agent 写入 turns。
   * - 无 storage：直接返回 null（状态已是 ready，无需加载）
   * - 已 ready：返回 null
   * - 加载中：复用同一个 Promise（幂等）
   * - error 状态：重新抛出错误
   *
   * 注意：此方法不自动调用 markReady()，Agent 负责在写好 turns 后调用。
   */
  async ensureLoaded(): Promise<HistoryLoadResult | null> {
    if (!this.options.history || !this.options.key) {
      // 无 storage，直接标记 ready（若还没有）
      if (this.status !== "ready") {
        this.status = "ready";
        this.emit();
      }
      return null;
    }
    if (this.status === "ready") return null;
    if (this.status === "loading" && this.loadPromise) return this.loadPromise;
    if (this.status === "error") throw this.error;

    this.status = "loading";
    this.error = null;
    this.emit();

    this.loadPromise = this.load().finally(() => {
      this.loadPromise = null;
    });
    return this.loadPromise;
  }

  /**
   * Agent 在将 turns 写入内存后调用，将状态切为 ready 并通知订阅者。
   * 此时面板可以读取已加载的轮次。
   */
  markReady(opts?: { hasMore?: boolean }): void {
    this.status = "ready";
    this.error = null;
    if (opts?.hasMore !== undefined) this.hasMore = opts.hasMore;
    this.emit();
  }

  async loadTurns(options: { after?: string; before?: string; limit?: number }): Promise<{ turns: TurnRecord[]; hasMore: boolean } | null> {
    const { history, key } = this.options;
    if (!history || !key || !history.loadTurns) return null;
    return history.loadTurns(key, options);
  }

  async append(record: TurnRecord): Promise<void> {
    const { history, key } = this.options;
    if (!history || !key) return;
    await this.enqueueWrite(() => history.append(key, record));
  }

  async update(turnId: string, patch: Partial<TurnRecord>): Promise<void> {
    const { history, key } = this.options;
    if (!history || !key) return;
    await this.enqueueWrite(() => history.update(key, turnId, patch));
  }

  async replaceTurn(record: TurnRecord): Promise<void> {
    const { history, key } = this.options;
    if (!history || !key) return;
    await this.enqueueWrite(() => history.update(key, record.id, record));
  }

  async clear(): Promise<void> {
    const { history, key } = this.options;
    if (history && key) {
      await this.enqueueWrite(() => history.clear(key));
    }
    // Agent 清理内存后调用 markReady，确保订阅者不会读到旧 turns。
  }

  async saveCompact(record: CompactRecord): Promise<void> {
    const { history, key } = this.options;
    if (history && key) await history.saveCompact(key, record);
  }

  getBoundHistory(): BoundHistory | null {
    const { history, key } = this.options;
    if (!history || !key) return null;
    return bindHistory(history, key);
  }

  private async load(): Promise<HistoryLoadResult> {
    const { history, key } = this.options;
    if (!history || !key) {
      return { turns: [], compactRecord: null, hasMore: false };
    }

    try {
      let compactRecord: CompactRecord | string | null = null;
      if (history?.loadCompact) {
        compactRecord = await history.loadCompact(key);
        if (compactRecord && typeof compactRecord === "string") {
          try {
            const parsed = JSON.parse(compactRecord as any);
            compactRecord = parsed && "upToTurnId" in parsed ? parsed : null;
          } catch {
            compactRecord = null;
          }
        }
      }

      if (compactRecord && typeof compactRecord !== "string" && history.loadTurns) {
        const boundaryId = compactRecord.upToTurnId;
        // 通过游标的前一轮读取包含游标的尾部，供后续 compact 继承摘要。
        const previous = await history.loadTurns(key, { before: boundaryId, limit: 1 });
        if (previous.turns.length) {
          const page = await history.loadTurns(key, { after: previous.turns[0].id });
          const boundary = page.turns.findIndex(turn => turn.id === boundaryId);
          if (boundary >= 0) {
            return { turns: page.turns.slice(boundary), compactRecord, hasMore: true };
          }
        }
      }

      // 无法确认游标时全量加载，避免遗漏可见历史。
      const turns = await history.load(key);
      // 注意：不在这里 emit ready，由 Agent.ensureHistoryReady 在写好 turns 后调 markReady()
      return { turns, compactRecord: compactRecord as CompactRecord | null, hasMore: false };
    } catch (error) {
      this.status = "error";
      this.error = error;
      this.emit();
      throw error;
    }
  }

  private emit(): void {
    const snapshot = this.getSnapshot();
    this.listeners.forEach((listener) => listener(snapshot));
  }
}
