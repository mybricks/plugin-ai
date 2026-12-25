import { AbortError } from "./../../../agent/src/errors";
import type { ChatChipInstance } from "../../../agent/src/chip";
import type { DisabledHandler } from "../disabled-handler";
import { lang } from "../i18n";
import {
  createAgentRuntime,
  type AgentRuntime,
  type AgentRuntimeState,
  type AgentRuntimeStage,
  type RuntimeAgent,
} from "./agent-runtime";

export interface AIRequestParams {
  message?: string;
  attachments?: any[];
  focus?: any;
  meta?: Record<string, unknown> & { chips?: ChatChipInstance[] };
  chips?: ChatChipInstance[];
  [key: string]: any;
}

export interface QueueItem {
  id: string;
  message: string;
  attachments?: any[];
  params: AIRequestParams;
  runFn: () => Promise<void>;
}

export type AgentTaskStatus = "queued" | "running" | "finished" | "removed";

export interface AgentTaskHandle {
  /** Immediately emits the current status, then emits subsequent changes. */
  subscribe(listener: (status: AgentTaskStatus) => void): () => void;
}

type UpdateTaskStatus = (status: AgentTaskStatus) => void;

function createTaskHandle() {
  let status: AgentTaskStatus = "queued";
  const listeners = new Set<(status: AgentTaskStatus) => void>();
  const handle: AgentTaskHandle = {
    subscribe(listener) {
      if (status === "queued" || status === "running") listeners.add(listener);
      listener(status);
      return () => { listeners.delete(listener); };
    },
  };
  const updateStatus: UpdateTaskStatus = (next) => {
    status = next;
    const subscribers = [...listeners];
    if (next === "finished" || next === "removed") listeners.clear();
    for (const listener of subscribers) {
      try {
        listener(next);
      } catch (error) {
        console.error(error);
      }
    }
  };
  return { handle, updateStatus };
}

interface QueuedTask extends QueueItem {
  updateStatus: UpdateTaskStatus;
}

export interface AgentQueueState {
  running: boolean;
  /** 正在执行的 turn；用于把运行阶段文案对应到正确的消息气泡。 */
  turnId?: string;
  /** Agent 自己定义的运行阶段；文案由 UI 注入的 resolver 处理。 */
  stage?: AgentRuntimeStage;
  queue: QueueItem[];
  error?: unknown;
}

/** 按 Agent 实例绑定的发送校验（支持多 plugin 实例各自配置回调）。 */
export interface AgentRequestGuard {
  disabledHandler: DisabledHandler;
}

interface QueueEntry {
  key: string;
  agent: RuntimeAgent;
  runtime: AgentRuntime;
  unsubscribeRuntime: () => void;
  requestRunning: boolean;
  agentState: AgentRuntimeState;
  queue: QueuedTask[];
}

/** 统一本地与远程 Agent 运行态的前端请求队列。 */
export class AgentQueue {
  private entries = new Map<string, QueueEntry>();
  private agentKeys = new WeakMap<RuntimeAgent, string>();
  private requestGuards = new WeakMap<RuntimeAgent, AgentRequestGuard>();
  private listeners = new Map<
    string,
    Set<(state: AgentQueueState) => void>
  >();
  private idCounter = 0;

  getState(agent: RuntimeAgent): AgentQueueState {
    return this.toState(this.ensureEntry(agent));
  }

  subscribe(
    agent: RuntimeAgent,
    listener: (state: AgentQueueState) => void,
  ): () => void {
    const entry = this.ensureEntry(agent);
    const listeners = this.listeners.get(entry.key) ?? new Set();
    listeners.add(listener);
    this.listeners.set(entry.key, listeners);
    listener(this.toState(entry));
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(entry.key);
    };
  }

  /** 为指定 Agent 绑定 disabled 校验与提示回调。 */
  setRequestGuard(agent: RuntimeAgent, guard: AgentRequestGuard) {
    this.requestGuards.set(agent, guard);
  }

  /** 发送请求；Agent 或当前请求正在运行时，进入浏览器内队列。 */
  send(
    agent: RuntimeAgent,
    runFn: () => Promise<void>,
    params: AIRequestParams,
  ): AgentTaskHandle | undefined {
    if (this.blockIfDisabled(agent)) return;
    const entry = this.ensureEntry(agent);
    const { handle, updateStatus } = createTaskHandle();
    if (this.isRunning(entry) || entry.queue.length > 0) {
      entry.queue.push({
        id: `q-${++this.idCounter}`,
        message: params.message ?? "",
        attachments: params.attachments,
        params,
        runFn,
        updateStatus,
      });
      this.notify(entry);
    } else {
      void this.run(entry, runFn, updateStatus);
    }
    return handle;
  }

  /** 中止当前正在执行的请求 */
  stop(agent: RuntimeAgent) {
    const entry = this.ensureEntry(agent);
    if (this.isRunning(entry)) void entry.runtime.abort();
  }

  remove(agent: RuntimeAgent, id: string) {
    const entry = this.ensureEntry(agent);
    const index = entry.queue.findIndex((item) => item.id === id);
    if (index !== -1) {
      const [item] = entry.queue.splice(index, 1);
      item.updateStatus("removed");
    }
    this.notify(entry);
  }

  /**
   * 在执行会触发面板展示等前置副作用前校验请求权限。
   * `send` 内部仍会再次调用，覆盖等待面板就绪期间权限发生变化的情况。
   */
  blockIfDisabled(agent: RuntimeAgent): boolean {
    const guard = this.requestGuards.get(agent);
    if (!guard?.disabledHandler.isDisabled()) return false;
    guard.disabledHandler.message(lang.common.noPermission());
    return true;
  }

  private ensureEntry(agent: RuntimeAgent): QueueEntry {
    const key = this.resolveKey(agent);
    const existing = this.entries.get(key);
    if (existing?.agent === agent) return existing;
    existing?.unsubscribeRuntime();

    const runtime = createAgentRuntime(agent);
    const entry: QueueEntry = {
      key,
      agent,
      runtime,
      unsubscribeRuntime: () => {},
      requestRunning: false,
      agentState: runtime.getState(),
      queue: existing?.queue ?? [],
    };
    entry.unsubscribeRuntime = runtime.subscribe((state) => {
      const wasRunning = this.isRunning(entry);
      entry.agentState = state;
      this.notify(entry);
      if (wasRunning && !this.isRunning(entry)) this.drain(entry);
    });
    this.entries.set(key, entry);
    return entry;
  }

  private async run(entry: QueueEntry, runFn: () => Promise<void>, updateStatus: UpdateTaskStatus) {
    entry.requestRunning = true;
    updateStatus("running");
    this.notify(entry);
    try {
      await runFn();
    } catch (error) {
      if (!(error instanceof AbortError)) console.error(error);
    } finally {
      updateStatus("finished");
      entry.requestRunning = false;
      this.notify(entry);
      this.drain(entry);
    }
  }

  private drain(entry: QueueEntry) {
    if (this.isRunning(entry)) return;
    const next = entry.queue.shift();
    if (next) void this.run(entry, next.runFn, next.updateStatus);
  }

  private isRunning(entry: QueueEntry): boolean {
    return entry.requestRunning || entry.agentState.running;
  }

  private toState(entry: QueueEntry): AgentQueueState {
    return {
      running: this.isRunning(entry),
      queue: [...entry.queue],
      ...(entry.agentState.turnId
        ? { turnId: entry.agentState.turnId }
        : {}),
      ...(entry.agentState.stage ? { stage: entry.agentState.stage } : {}),
      ...(entry.agentState.error !== undefined
        ? { error: entry.agentState.error }
        : {}),
    };
  }

  private notify(entry: QueueEntry) {
    const state = this.toState(entry);
    for (const listener of this.listeners.get(entry.key) ?? []) {
      listener(state);
    }
  }

  private resolveKey(agent: RuntimeAgent): string {
    if (agent.key) return agent.key;
    const existing = this.agentKeys.get(agent);
    if (existing) return existing;
    const key = `agent:${++this.idCounter}`;
    this.agentKeys.set(agent, key);
    return key;
  }
}
