import { startBackgroundSubAgent, type BackgroundSubAgentRequest, type BackgroundSubAgentInfo } from "./sub-agent";
import { getTurnsManager, isTurnsView, type TurnsManager } from "./history/turns";
import { randomUUID } from "./uuid";
import { getErrorDisplayMessage } from "./errors";
import type { ToolDescriptor } from "./types/request";
import { AgentEvents } from "./events";
import { HistoryManager } from "./history/manager";
import type {
  AgentMode,
  FormatUserMessageParams,
  AgentOptions,
  BoundHistory,
  CompactRecord,
  ForkAgentOptions,
  FormatUserMessageResult,
  History,
  HistoryPersistMode,
  LLMCallResult,
  Message,
  RequestAIOptions,
  AttachmentContext,
  AgentEffect,
  SubAgentTurnRecord,
  TokenUsage,
  Tool,
  ToolCallRecord,
  TurnErrorCode,
  TurnMessageSnapshot,
  TurnPersistMode,
  TurnRecord,
  WarmupIter,
} from "./types";
import { createToolUIChannel, type ToolUIChannel } from "./tool-ui";
import { attachmentContextToText, getTurnAttachmentContext, getLLMIterations, hasNoToolCalls, serializeToolCallArgumentsFromIter, serializeToolCallArgumentsFromLLMResult } from "./types";
import { buildRequestMessages, type RequestMessagesInput } from "./message-pipeline";
import { computeMaskedTurnIds, type MaskOptions } from "./mask";
import { estimateVisibleHistory } from "./token-estimation";
import { runCompactPipeline, type CompactStrategy } from "./compact-pipeline";
import { wrapRequestWithRetry, type RetryOptions } from "./retry";
import { CALL_SUB_AGENT_TOOL_NAME } from "./sub-agent";
import { getTurnMode } from "./utils/core";
import { getAvailableAgentModes, AgentModeEnum } from "./mode-manager";
import { roughTokenCountEstimation } from "./content-limits";
import { kv } from "./kv";
import { executeToolCall, prepareToolCall, type PreparedToolCall } from "./tool-call";
import { toolCallRecordToMessage } from "./message-utils";

export { AgentEvents };
export type { AgentMode, Message, History, HistoryPersistMode, Tool, TurnErrorCode, TurnRecord, ToolCallRecord, WarmupIter, AgentEffect };
export type {
  AgentOptions,
  AgentHooks,
  CompactRecord,
  ForkAgentOptions,
  ForkOptions,
  FormatUserMessageResult,
  FormatUserMessageParams,
  RequestAICommonOptions,
  MessageRequestAIOptions,
  DisplayModelRequestAIOptions,
  RequestAIOptions,
  ToolExecutionContext,
  ToolExecutionParams,
  ToolExecutor,
  BoundHistory,
} from "./types";
export type { MaskOptions } from "./mask";
export type { HandoffOptions } from "./handoff";
export { HistoryManager };
export type { HistoryManagerSnapshot, HistoryStatus, HistoryLoadResult } from "./history/manager";

// ─── 默认配置常量 ────────────────────────────────────────────────────────────
/** 默认上下文窗口大小（token 数） */
const DEFAULT_CONTEXT_WINDOW = 253_000;
/** 预留给模型输出的 token 数 */
const COMPACT_RESERVE_OUTPUT = 20_000;
/** 缓冲区大小（防止精确边界触发） */
const COMPACT_BUFFER = 13_000;
/** 首次请求失败后，可见历史超过此估算值时尝试异常历史兜底压缩。 */
const ABNORMAL_HISTORY_TOKEN_THRESHOLD = 600_000;
/** 阈值截取策略允许的历史 token 估算上限。 */
const COMPACT_HISTORY_TOKEN_BUDGET = 400_000;
const DEFAULT_COMPACT_STRATEGIES: ReadonlySet<CompactStrategy> = new Set(["full", "mask", "handoff", "trim"]);
const ABNORMAL_HISTORY_COMPACT_STRATEGIES: ReadonlySet<CompactStrategy> = new Set(["mask", "handoff", "trim"]);
/** 默认重试配置 */
const DEFAULT_RETRY: RetryOptions = {
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 10000,
};
/** 默认摘要配置 */
const DEFAULT_SUMMARY = { enabled: true as const };
/** 默认 handoff 配置 */
const DEFAULT_HANDOFF = { enabled: false as const };
/** 默认 compact 配置 */
const DEFAULT_COMPACT = { enabled: true as const, maxTurns: 15 };
export const DEFAULT_AGENT_LOCALE = "zh";
/** 自动摘要和压缩使用的 flash 路由角色。 */
const FLASH_AI_ROLE = "flash";
const TURN_INCOMPLETE_ERROR_CODE = "TURN_INCOMPLETE" as const;

/**
 * beforeTurnStop 返回的补充文本用于阻止本轮结束、要求模型继续处理，
 * 因此按系统提醒而非普通用户输入传递。非 user/text 消息保持原样，
 * 以兼容现有 Hook 的完整 Message 能力。
 */
function wrapStopHookAdditionalMessages(messages: Message[]): Message[] {
  return messages.map((message) => {
    if (message.role !== "user" || typeof message.content !== "string") return message;
    return {
      ...message,
      content: `<system-reminder>\n${message.content}\n</system-reminder>`,
    };
  });
}

/**
 * 工具输出内容的粗略 token 上限（所有工具统一限制，包含自定义工具）。
 *
 * 超限时将工具结果替换为错误提示，引导模型缩小查询范围或换用更精准的工具，
 * 而非把大量内容直接塞入上下文。
 *
 * 实现已下沉到 content-limits，此处再导出以保持既有引用路径。
 */
export { roughTokenCountEstimation };

type InternalAgentOptions = AgentOptions & { request: NonNullable<AgentOptions["request"]> };

interface AgentTemporaryState {
  mode?: AgentMode;
}

const AGENT_TEMPORARY_STATE_KEY_PREFIX = "plugin-ai:agent-temporary:";

function normalizeAgentMode(mode: any): AgentMode {
  if (mode === AgentModeEnum.Plan || mode === AgentModeEnum.Ask) return mode;
  return AgentModeEnum.Build;
}

function normalizeAllowedAgentMode(mode: any, options: AgentOptions): AgentMode {
  const availableModes = getAvailableAgentModes(options);
  const normalized = normalizeAgentMode(mode);
  return availableModes.includes(normalized) ? normalized : availableModes[0];
}

export function normalizeAgentLocale(locale: unknown): string {
  if (typeof locale !== "string") return DEFAULT_AGENT_LOCALE;
  const normalized = locale.trim().replace(/_/g, "-");
  return normalized || DEFAULT_AGENT_LOCALE;
}

/**
 * 构建 turn 级消息快照（在 turn 开始时调用一次）：
 *   [snapshot.historyTurns]              历史 turns 快照
 *   [snapshot.stableContextMessages]     静态背景上下文
 *   [snapshot.attachmentContextMessage]  本轮 attachmentContext 候选拼接出的 user 消息
 *
 * 消息分层：system → stableContext/compact → 历史对话 → attachmentContext
 *   → 当前用户消息 → 本轮 tail（assistant/tool）。
 * attachmentContext 候选在本轮内存中复用，每次请求在历史机制处理后筛选本轮内容。
 * compact 摘要和历史 messages 在每个 iter 请求前用最新 compactRecord 重新构建。
 */
async function buildTurnMessageSnapshot(
  options: AgentOptions,
  historyTurns: TurnRecord[],
  mode: AgentMode,
  attachmentContext: AttachmentContext | undefined,
  maskedTurnIds: ReadonlySet<string>,
): Promise<TurnMessageSnapshot> {
  const stableContextMessages: Message[] = options.getStableContextMessages
    ? await options.getStableContextMessages()
    : [];

  const attachmentContextText = attachmentContextToText(attachmentContext);
  const attachmentContextMessage: Message | null = attachmentContextText
    ? { role: "user", content: attachmentContextText, isAttachmentContext: true, contextEntries: attachmentContext }
    : null;

  return {
    historyTurns,
    stableContextMessages,
    mode,
    maskedTurnIds,
    attachmentContextMessage,
  };
}

// ─── 构建工具描述列表 ──────────────────────────────────────────────────────────

function buildToolDescriptors(tools?: Tool[]): ToolDescriptor[] {
  // 即使没有工具也必须返回空数组而非 undefined，
  // 否则某些大模型 API 会因缺少 tools 字段而报错。
  if (!tools || tools.length === 0) return [];
  return tools.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
  }));
}

function callLLM(
  options: InternalAgentOptions,
  messages: Message[],
  signal: AbortSignal,
  rest: Record<string, any>,
  step: number,
  onContent: (delta: string, content: string, thinkingDelta?: string, thinkingContent?: string) => void,
  onToolStreaming: (callId: string, name: string, delta: string, content: string) => void
): Promise<LLMCallResult> {
  return new Promise<LLMCallResult>((resolve, reject) => {
    let content = "";
    let thinkingContent = "";
    let toolCalls: Array<{ id: string; name: string; args: any; argsRaw?: string }> = [];
    let finishReason = "unknown";
    let aborted = false;
    let usageFromCallback: TokenUsage | undefined = undefined;
    // index → { callId, name, argsRaw } 映射（在 callLLM 内累积，用于 JSON 解析）
    const indexToCallInfo = new Map<number, { callId: string; name: string; argsRaw: string }>();

    if (signal.aborted) {
      resolve({ content, thinkingContent, toolCalls, finishReason, aborted: true });
      return;
    }

    const onAbort = () => {
      aborted = true;
      resolve({ content, thinkingContent, toolCalls, finishReason, aborted: true });
    };
    signal.addEventListener("abort", onAbort);

    // request 可能通过 emits.error 或 Promise rejection 报错；两种路径都要结束本轮。
    options.request({
      messages,
      tools: buildToolDescriptors(options.tools),
      emits: {
        write: (chunk: string) => {
          if (aborted) return;
          content += chunk;
          onContent(chunk, content);
        },
        complete: (usage?: any) => {
          signal.removeEventListener("abort", onAbort);
          if (aborted) return;
          const isValidUsage = (u: any): u is TokenUsage =>
            u != null && typeof u === "object" && "promptTokens" in u;
          const safeUsage = isValidUsage(usage) ? usage : isValidUsage(usageFromCallback) ? usageFromCallback : undefined;
          resolve({ content, thinkingContent, toolCalls, finishReason, usage: safeUsage, aborted: false });
        },
        error: (e: any) => {
          signal.removeEventListener("abort", onAbort);
          if (aborted) return;
          reject(e);
        },
        cancel: (fn: () => void) => {
          signal.addEventListener("abort", fn);
        },
        onThinking: (chunk: string) => {
          if (aborted) return;
          thinkingContent += chunk;
          onContent("", content, chunk, thinkingContent);
        },
        onToolCalls: (calls) => {
          if (aborted) return;
          // 流式接口：indexToCallInfo 已累积完整参数字符串，透传 argsRaw 到执行阶段，由 try/catch 统一处理 parse。
          // 无参数工具（累积串为空/空白/"{}"）直接给 {}。
          // 非流式接口：indexToCallInfo 为空，直接沿用网络层已解析好的 args。
          if (indexToCallInfo.size > 0) {
            toolCalls = calls.map((call) => {
              const info = [...indexToCallInfo.values()].find(
                (v) => v.callId === call.id
              );
              if (!info) return call;
              const raw = info.argsRaw.trim();
              if (!raw || raw === "{}") return { ...call, args: {}, argsRaw: raw };
              // 不在此处 parse，将 raw 透传到执行阶段，由 try/catch 统一处理
              return { ...call, args: null, argsRaw: raw };
            });
          } else {
            toolCalls = calls;
          }
        },
        onToolCallStream: (delta) => {
          if (aborted) return;
          const { index, id, name, argsChunk } = delta;
          if (id && name && !indexToCallInfo.has(index)) {
            // 首帧：记录 callId + name，开始累积参数字符串
            indexToCallInfo.set(index, { callId: id, name, argsRaw: argsChunk ?? "" });
            onToolStreaming(id, name, argsChunk ?? "", argsChunk ?? "");
          } else if (argsChunk) {
            // 后续帧：继续累积参数字符串，回调传增量 + 全量
            const info = indexToCallInfo.get(index);
            if (info) {
              info.argsRaw += argsChunk;
              onToolStreaming(info.callId, info.name, argsChunk, info.argsRaw);
            }
          }
        },
        onFinishReason: (reason: string) => {
          if (aborted) return;
          finishReason = reason;
        },
        onUsage: (usage: TokenUsage) => {
          if (aborted) return;
          usageFromCallback = usage;
        },
      },
      ...rest,
    }).catch((error) => {
      // 兼容未调用 emits.error、直接 reject 的 request 实现。
      signal.removeEventListener("abort", onAbort);
      if (!aborted) reject(error);
    });
  });
}

// ─── Doom loop 检测辅助 ────────────────────────────────────────────────────────

/**
 * 检查最近 N 个 iter 的工具调用集合是否连续相同。
 * 每个 iter 的 tool calls 被序列化为一个 key（按调用顺序），
 * 从最新 iter 往前找连续匹配的 iter 数量（不含当前 iter 本身）。
 */
function getDoomLoopCount(
  iterHistory: Array<string>,
  currentIterKey: string
): number {
  let count = 0;
  for (let i = iterHistory.length - 1; i >= 0; i--) {
    if (iterHistory[i] === currentIterKey) {
      count++;
    } else {
      break;
    }
  }
  return count;
}

function getLastRecordedMode(turns: TurnRecord[]): AgentMode | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const iters = getLLMIterations(turns[i].iterations);
    for (let j = iters.length - 1; j >= 0; j--) {
      const mode = iters[j].mode;
      if (mode) return mode;
    }
  }
  return null;
}

function getLastTurnAttachmentContext(turns: TurnRecord[]): AttachmentContext | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.retried || t.deleted) continue;
    const context = getTurnAttachmentContext(t);
    if (context) return context;
  }
  return null;
}

async function buildTurnAttachmentContext(
  options: AgentOptions,
  ctx: {
    mode: AgentMode;
    previousMode: AgentMode | null;
    turnStartTime: number;
    previousAttachmentContext: AttachmentContext | null;
  },
): Promise<AttachmentContext> {
  if (!options.getAttachmentContextMessages) return {};
  const items = await options.getAttachmentContextMessages(ctx);
  if (!items?.length) return {};

  const generatedAt = Date.now();
  const attachmentContext: AttachmentContext = {};
  const legacySections: string[] = [];
  for (const item of items) {
    if (typeof item === "string") { if (item) legacySections.push(item); continue; }
    if (!item?.key || !item.content) continue;
    attachmentContext[item.key] = {
      content: item.content,
      generatedAt,
      ...(item.dedupThreshold !== undefined ? { dedupThreshold: item.dedupThreshold } : {}),
    };
  }

  if (legacySections.length) {
    attachmentContext["__legacy_attachment_context__"] = { content: legacySections.join("\n\n"), generatedAt, dedupThreshold: "always" };
  }
  return attachmentContext;
}

// ─── Agent ────────────────────────────────────────────────────────────────────

export class Agent {
  readonly events = new AgentEvents();
  readonly key: string | undefined;
  /** Immutable runtime locale inherited by forks and subagents. */
  readonly locale: string;
  readonly historyManager: HistoryManager;
  protected options: InternalAgentOptions;
  private _mode: AgentMode;
  /**
   * 调用方传入的原始 request。
   * options.request 会在构造时包一层 retry；fork 时必须回到 rawRequest，
   * 否则父 Agent 的 retry wrapper 会和 fork 自己的 retry 配置叠套。
   */
  protected readonly rawRequest: NonNullable<AgentOptions["request"]>;
  private readonly temporaryStorageKey?: string;
  /** 历史调用记录（SSE 事件粒度），从 History 加载，每轮 complete/abort/error 后 append */
  protected turns: TurnRecord[] = [];
  /**
   * compact 记录缓存（从 History 加载）。
   * 每个 iter 构建 messages 时传给 turnsToMessages，用于游标分割历史。
   */
  protected compactRecord: CompactRecord | null = null;
  /** Agent 自己持有的、仅运行期有效的工具卡片通信通道。 */
  private readonly toolUI: ToolUIChannel = createToolUIChannel();
  private _abortController: AbortController | null = null;
  private readonly turnsManager?: TurnsManager;
  private readonly childTurns = new Map<string, SubAgentTurnRecord>();
  private readonly childAgentInstances = new Map<string, Agent>();

  constructor(options: AgentOptions) {
    // 仅在调用方”未声明该字段”时注入默认值；
    // 若调用方显式传入 summary/handoff/compact（即便是 undefined），按原值保留。
    const hasSummary = Object.prototype.hasOwnProperty.call(options, "summary");
    const hasHandoff = Object.prototype.hasOwnProperty.call(options, "handoff");
    const hasCompact = Object.prototype.hasOwnProperty.call(options, "compact");
    const hasRetry = Object.prototype.hasOwnProperty.call(options, "retry");

    const retryOpts = hasRetry ? (options.retry ?? DEFAULT_RETRY) : DEFAULT_RETRY;
    const locale = normalizeAgentLocale(options.locale);
    this.temporaryStorageKey = options.key && options.history
      ? `${AGENT_TEMPORARY_STATE_KEY_PREFIX}${options.key}`
      : undefined;
    const temporaryState = this.temporaryStorageKey
      ? kv.get<AgentTemporaryState>(this.temporaryStorageKey) ?? {}
      : {};
    const effectiveRequest = options.request!;
    this.rawRequest = effectiveRequest;
    const initialMode = temporaryState.mode ?? options.mode;

    this.options = {
      ...options,
      locale,
      mode: normalizeAllowedAgentMode(initialMode, options),
      request: wrapRequestWithRetry(this.rawRequest, retryOpts, this.events),
      ...(hasSummary ? {} : { summary: DEFAULT_SUMMARY }),
      ...(hasHandoff ? {} : { handoff: DEFAULT_HANDOFF }),
      ...(hasCompact ? {} : { compact: DEFAULT_COMPACT }),
      ...(hasRetry ? {} : { retry: retryOpts }),
    };
    if (options.history && options.key) {
      this.turnsManager = getTurnsManager(options.history, options.key);
      if (!isTurnsView(options.history)) this.options.history = this.turnsManager.main;
    }
    this._mode = normalizeAllowedAgentMode(initialMode, options);
    this.key = options.key;
    this.locale = locale;
    this.historyManager = new HistoryManager({ history: this.options.history, key: this.key });
    // 构造时立即启动历史加载，UI 订阅后能直接感知 ready 通知，无需 UI 主动触发。
    void this.ensureHistoryReady().catch(() => {
      // 加载失败由 historyManager 的 error 状态通知 UI，这里静默处理。
    });
  }

  /** 获取当前运行模式。 */
  getMode(): AgentMode {
    return this._mode;
  }

  /** 获取当前可用的运行模式列表（基于 disabledModes 配置）。 */
  getAvailableModes(): AgentMode[] {
    return getAvailableAgentModes(this.options);
  }

  /** 设置当前运行模式。 */
  setMode(mode: AgentMode, reason?: string): void {
    const nextMode = normalizeAllowedAgentMode(mode, this.options);
    const previousMode = this._mode;
    this._mode = nextMode;
    this.options.mode = nextMode;
    if (this.temporaryStorageKey) {
      const state = kv.get<AgentTemporaryState>(this.temporaryStorageKey) ?? {};
      kv.set<AgentTemporaryState>(this.temporaryStorageKey, { ...state, mode: nextMode });
    }
    if (previousMode !== nextMode) {
      this.events.emit("mode:change", { mode: nextMode, previousMode, reason });
    }
  }

  /** 清除历史（同时清除 compact 记录缓存） */
  async clearHistory(): Promise<void> {
    await this.historyManager.clear();
    this.turns = [];
    this.childTurns.clear();
    this.childAgentInstances.clear();
    this.compactRecord = null;
    this.historyManager.markReady({ hasMore: false });
  }

  async ensureHistoryReady(): Promise<void> {
    const result = await this.historyManager.ensureLoaded();
    if (result === null) return; // 无 storage 或已 ready，无需处理
    const loadedTurns = [...result.turns];
    const lastLoadedTurn = loadedTurns[loadedTurns.length - 1];
    if (
      lastLoadedTurn &&
      lastLoadedTurn.status === "success" &&
      lastLoadedTurn.endTime == null
    ) {
      // 新 CodeAgent 实例加载到未结束 turn，说明原执行进程已经不在当前实例中。
      // 仅派生内存错误态以提供 UI 重试入口，不回写 History；retry 仍根据
      // 无 endTime + 已完成 iter 决定续跑，零 iter 则从头生成。
      loadedTurns[loadedTurns.length - 1] = {
        ...lastLoadedTurn,
        status: "error",
        errorCode: TURN_INCOMPLETE_ERROR_CODE,
      };
    }
    // 合并：保留面板已产生但尚未持久化的 turn（仅在 loadHistory 之前发起的请求才可能出现）
    const loadedIds = new Set(loadedTurns.map((turn) => turn.id));
    const localTurns = this.turns.filter((turn) => !loadedIds.has(turn.id));
    this.turns = [...loadedTurns, ...localTurns];
    this.compactRecord = result.compactRecord;
    // turns 已写好，再通知面板读取已加载的历史。
    this.historyManager.markReady({ hasMore: result.hasMore });
  }

  /** 已加载的轮次，包含向前翻页取得的历史。 */
  getTurns(): TurnRecord[] {
    return this.turns;
  }

  /** 向前读取一页历史，游标也可以是面板隐藏的已删除轮次。 */
  async loadTurns({ limit = 20 }: { limit?: number } = {}): Promise<void> {
    await this.ensureHistoryReady();
    const before = this.turns[0]?.id;
    if (!before || !this.historyManager.getSnapshot().hasMore) return;

    const page = await this.historyManager.loadTurns({ before, limit });
    // 清空历史或另一页先返回时，丢弃过期的请求结果。
    if (!page || before !== this.turns[0]?.id || !this.historyManager.getSnapshot().hasMore) return;

    const loadedIds = new Set(this.turns.map(turn => turn.id));
    const older = page.turns.filter(turn => !loadedIds.has(turn.id));
    this.turns = [...older, ...this.turns];
    this.historyManager.markReady({ hasMore: older.length > 0 && page.hasMore });
  }

  /** 保留 compact 游标供消息组装定位，从游标之前加载的轮次不参与请求准备。 */
  private getContextTurns(): TurnRecord[] {
    const boundaryId = this.compactRecord?.upToTurnId;
    if (!boundaryId) return this.turns;
    const boundary = this.turns.findIndex(turn => turn.id === boundaryId);
    return boundary > 0 ? this.turns.slice(boundary) : this.turns;
  }

  /** 主动关闭某轮建议选项展示。 */
  async dismissSuggestions(turnId: string): Promise<void> {
    // 通过 immutable 替换更新内存，与 _saveTurnRecord 的更新方式一致
    const idx = this.turns.findIndex((t) => t.id === turnId);
    if (idx >= 0) {
      this.turns[idx] = { ...this.turns[idx], suggestionsDismissed: true };
    }
    await this.historyManager.update(turnId, { suggestionsDismissed: true });
    this.events.emit("turn:suggestions:dismiss", { turnId });
  }

  /**
   * 软删除某轮对话。
   * 将 turn.deleted 置为 true，不再参与 LLM 上下文构建，UI 也不再展示。
   * 历史记录保留（持久化 deleted 标记），不做物理删除。
   */
  async deleteTurn(turnId: string): Promise<void> {
    const idx = this.turns.findIndex((t) => t.id === turnId);
    if (idx < 0) return;
    this.turns[idx] = { ...this.turns[idx], deleted: true };
    await this.historyManager.update(turnId, { deleted: true });
    this.events.emit("turn:delete", { turnId });
  }

  /** 获取 compact 记录（供 UI 或外部读取） */
  getCompactRecord(): CompactRecord | null {
    return this.compactRecord;
  }

  /** 主动压缩已结束的历史，成功后才更新持久化游标。 */
  async compactHistory(signal?: AbortSignal): Promise<CompactRecord | null> {
    await this.ensureHistoryReady();
    if (!this.historyManager.hasStorage()) throw new Error("History storage is required for manual compact");
    if (signal?.aborted) throw new Error("Manual compact aborted");
    const source = this._getCompactSourceTurns();
    const boundary = source.findIndex(turn => turn.id === this.compactRecord?.upToTurnId);
    if (source.length <= boundary + 1) return null;
    const ok = await this._runAutoCompact(source[source.length - 1], signal, undefined, undefined, true);
    if (!ok) throw new Error(signal?.aborted ? "Manual compact aborted" : "Manual compact failed");
    return this.compactRecord;
  }

  /**
   * 获取与当前 agentKey 绑定的 History 视图（BoundHistory）。
   * 所有方法已隐藏 key 参数，供 sandbox 等外部调用方直接使用。
   * 未配置 history 或未设置 key 时返回 null。
   */
  getHistory(): BoundHistory | null {
    return this.historyManager.getBoundHistory();
  }

  /**
   * 获取当前 agent 的工具列表。
   * 供 UI 层按需查找工具定义（如自定义渲染函数）。
   */
  getTools(): Tool[] {
    return this.options.tools ?? [];
  }

  /** 获取当前 Agent 持有的工具卡片交互通道，供 UI 渲染入口构造回传参数。 */
  getToolUI(): ToolUIChannel {
    return this.toolUI;
  }

  /** 主动取消当前请求，触发 turn:abort */
  abort() {
    this._abortController?.abort();
  }

  /**
   * 重试最后一轮对话。
   *
   * - error / 异常中断（无 endTime）且已有 LLM iter：从最后一个完整 iter 继续执行
   * - 正常结束、主动取消或一个完整 iter 都没有：清空 AI 响应重新生成
   * - 传入 providerId/modelId 时，更新本 turn 的 llmOptions 后再发起请求
   */
  async retry(turnIdOrOptions: string | { turnId: string; providerId?: string; modelId?: string }): Promise<void> {
    const signal = (this._abortController = new AbortController()).signal;
    const { turnId, providerId, modelId } = typeof turnIdOrOptions === "string"
      ? { turnId: turnIdOrOptions, providerId: undefined, modelId: undefined }
      : turnIdOrOptions;
    await this.ensureHistoryReady();
    const turn = this.turns[this.turns.length - 1];
    if (!turn) {
      throw new Error(
        `Session has no turns loaded, cannot retry ${turnId}.`,
      );
    }
    if (turn.id !== turnId) {
      throw new Error(
        `Turn ${turnId} is not the last turn, cannot retry.`,
      );
    }

    if (modelId) {
      turn.llmOptions = { ...turn.llmOptions, providerId, modelId };
    }

    const hasCompletedLLMIteration = getLLMIterations(turn.iterations).length > 0;
    const isInterrupted = turn.endTime == null;
    this.setMode(getTurnMode(turn), "retry");
    const canResume = hasCompletedLLMIteration && (turn.status === "error" || isInterrupted);
    const shouldRegenerate = !canResume;
    if (shouldRegenerate) {
      turn.iterations = [];
      turn.summary = undefined;
      turn.handoff = undefined;
      turn.suggestions = undefined;
      turn.suggestionsDismissed = undefined;
    }
    turn.status = "success";
    turn.error = undefined;
    turn.errorDisplay = undefined;
    turn.errorCode = undefined;
    turn.endTime = undefined;

    this.events.emit("turn:resume", { turnId: turn.id });

    // 统一走 _runTurn，由它根据 turn.iterations 决定是否跑 beforeTurn/warmup；
    // retry 使用本 turn 保存的 LLM 请求参数；指定新模型时已更新 llmOptions。
    await this._runTurn(turn, {
      userParams: { message: turn.userText, attachments: turn.userAttachments, meta: turn.meta, extra: turn.extra },
      llmRest: turn.llmOptions,
      persistMode: "update",
      signal,
    });
  }

  /**
   * 统一 turn 执行入口（requestAI 和 retry 共用）。
   * - getLLMIterations(turn.iterations).length === 0：从头执行，跑 beforeTurn
   * - getLLMIterations(turn.iterations).length > 0：续跑，跳过 beforeTurn
   * warmup（compact 等）统一由 _runReActLoop 在每次 llm:start 之前判断执行。
   */
  private async _runTurn(
    turn: TurnRecord,
    opts: {
      userParams: { message: string; attachments?: any[]; meta?: any; extra?: Record<string, any> };
      llmRest?: Record<string, any>;
      persistMode: TurnPersistMode;
      signal: AbortSignal;
    }
  ): Promise<void> {
    const { userParams, llmRest, persistMode, signal } = opts;
    const isFromStart = getLLMIterations(turn.iterations).length === 0;

    // 重置 turn 状态
    turn.status = "success";
    turn.error = undefined;
    turn.errorDisplay = undefined;
    turn.errorCode = undefined;

    const finishAbortedTurn = async (): Promise<void> => {
      turn.status = "abort";
      turn.endTime = Date.now();
      await this._saveTurnRecord(turn, persistMode);
      this.events.emit("turn:abort", {});
      this._onTurnEnd(turn);
    };

    if (signal.aborted) {
      await finishAbortedTurn();
      return;
    }
    if (isFromStart) {
      // 执行 beforeTurn hook
      try {
        await this.options.hooks?.beforeTurn?.({
          message: userParams.message,
          formattedMessage: turn.userFormattedText ?? userParams.message,
          attachments: userParams.attachments ?? [],
          meta: userParams.meta,
          extra: userParams.extra,
        });
      } catch (e) {
        console.warn("[Agent] hooks.beforeTurn failed:", e);
      }
    }

    if (signal.aborted) {
      await finishAbortedTurn();
      return;
    }

    // 构建 turn 级消息快照：historyTurns 是当前 turn 可见的历史上下文
    const historyTurns = this.getContextTurns().filter(t => t.id !== turn.id);
    const turnStartMode = this.getMode();
    const previousMode = getLastRecordedMode(historyTurns);
    // 本次执行内固定 mask 判定；retry 会重新计算，不写入历史。
    const maskOptions: MaskOptions = this.options.mask && typeof this.options.mask === "object" ? this.options.mask : {};
    const maskedTurnIds = this.options.mask === false ? new Set<string>() : computeMaskedTurnIds(historyTurns, maskOptions);

    // 候选在 turn 开始时生成并在本轮各 iter 中复用。即使中途 compact 后需要
    // 补发，也保留用户发消息时的快照；后续工具造成的变化由工具消息按时间顺序体现。
    // 候选仅保存在内存中；恢复时复用已发送内容，尚未发送的候选重新生成。
    let attachmentContextCandidates: AttachmentContext | undefined;
    try {
      const generated = await buildTurnAttachmentContext(this.options, {
        mode: turnStartMode,
        previousMode: previousMode ?? null,
        turnStartTime: turn.startTime,
        previousAttachmentContext: getLastTurnAttachmentContext(historyTurns),
      });
      attachmentContextCandidates = { ...generated, ...turn.attachmentContext };
    } catch (e) {
      console.warn("[Agent] buildTurnAttachmentContext failed:", e);
      attachmentContextCandidates = turn.attachmentContext;
    }

    if (signal.aborted) {
      await finishAbortedTurn();
      return;
    }

    let messageSnapshot: TurnMessageSnapshot;
    try {
      messageSnapshot = await buildTurnMessageSnapshot(
        this.options,
        historyTurns,
        turnStartMode,
        attachmentContextCandidates,
        maskedTurnIds,
      );
    } catch (e) {
      if (signal.aborted) {
        await finishAbortedTurn();
        return;
      }
      turn.endTime = Date.now();
      turn.status = "error";
      turn.error = String((e as any)?.message ?? e);
      await this._saveTurnRecord(turn, persistMode);
      this.events.emit("turn:error", { error: e });
      this._onTurnEnd(turn);
      throw e;
    }

    if (signal.aborted) {
      await finishAbortedTurn();
      return;
    }
    await this._runReActLoop({ messageSnapshot, turn, userParams, llmRest, persistMode, signal });
  }

  /** ReAct 循环核心逻辑（requestAI 和 retry 共用） */
  private async _runReActLoop(opts: {
    /** turn 级消息快照；每个 iter 会基于它和最新 compactRecord 重新构建 messages */
    messageSnapshot: TurnMessageSnapshot;
    /** 当前 turn 记录（用于写入迭代结果、持久化） */
    turn: TurnRecord;
    /** 用户侧消息参数（message、attachments、meta、extra），用于组装消息和 hooks */
    userParams: { message: string; attachments?: any[]; meta?: any; extra?: Record<string, any> };
    /** 透传给 callLLM 的其余参数（aiRole 等） */
    llmRest?: Record<string, any>;
    /** 本次执行对持久化层的写入语义；新 turn 与 retry 的写入动作不同 */
    persistMode: TurnPersistMode;
    signal: AbortSignal;
  }): Promise<void> {
    const { messageSnapshot, turn, userParams, llmRest = {}, persistMode, signal } = opts;

    // 从 turn.iterations 自动推导 initialTail 和 startStep
    const llmItersOnEntry = getLLMIterations(turn.iterations);
    const initialTail: Message[] = [];
    for (const iter of llmItersOnEntry) {
      const assistantMsg: Message = {
        role: "assistant",
        content: iter.content,
        ...(iter.thinkingContent ? { reasoning_content: iter.thinkingContent } : {}),
        tool_calls: iter.toolCalls.map(tc => ({
          id: tc.callId,
          type: "function" as const,
          function: { name: tc.name, arguments: serializeToolCallArgumentsFromIter(tc) },
        })),
      };
      initialTail.push(assistantMsg);
      for (const tc of iter.toolCalls) {
        initialTail.push(toolCallRecordToMessage(tc, { isCancelled: turn.status === "abort" }));
      }
    }
    const startStep = llmItersOnEntry.length + 1;
    // 优先使用本次请求的 aiRole；retry 可从 turn 的请求参数恢复。
    const baseLlmRest: Record<string, any> = { ...llmRest };
    const initialAiRole = baseLlmRest.aiRole as string | undefined;
    const effectiveAiRole = initialAiRole || turn.llmOptions?.aiRole || "default";
    turn.llmOptions = { ...turn.llmOptions, aiRole: effectiveAiRole };
    const llmRequestRest = { ...baseLlmRest, aiRole: effectiveAiRole };

    const maxSteps = this.options.maxSteps ?? 50;
    const doomLoopThreshold = this.options.doomLoopThreshold ?? 3;

    // 获取 formattedParams（如果需要）
    const formattedParams = turn.userFormattedText
      ? { ...userParams, message: turn.userFormattedText }
      : userParams;

    const tail = [...initialTail];
    // 每个元素代表一个 iter 的全部 tool calls 的序列化 key，用于 doom loop 检测
    const iterCallHistory: Array<string> = [];

    // 收集已有 iter 调用历史（用于 doom loop 检测，_continueFromError 续跑时需要）
    // 只保留最近 doomLoopThreshold 条，超出部分无意义
    const existingIters = getLLMIterations(turn.iterations);
    for (const iter of existingIters.slice(-doomLoopThreshold)) {
      const iterKey = iter.toolCalls.map(tc => `${tc.name}:${JSON.stringify(tc.args)}`).join("|");
      iterCallHistory.push(iterKey);
    }

    try {
      for (let step = startStep; step <= maxSteps; step++) {
        if (signal.aborted) {
          turn.status = "abort";
          turn.endTime = Date.now();
          await this._saveTurnRecord(turn, persistMode);
          this.events.emit("turn:abort", {});
          this._onTurnEnd(turn);
          return;
        }

        // 每个 step 分配一个稳定的 iterId，贯穿该 step 所有事件和 iter 对象
        const currentIterId = randomUUID();

        // 每次 LLM 请求之前判断是否需要 warmup（compact 等预处理）
        if (this._shouldAutoCompact() && !this._isAlreadyCompacted()) {
          const result = await this._runWarmup(turn, signal, persistMode, DEFAULT_COMPACT_STRATEGIES);
          if (result === "stopped") return;
          if (result === "failed") {
            turn.endTime = Date.now();
            turn.status = "error";
            turn.errorCode = "CONTEXT_COMPACTION_FAILED";
            await this._saveTurnRecord(turn, persistMode);
            this.events.emit("turn:error", { error: new Error(turn.errorCode), errorCode: turn.errorCode });
            this._onTurnEnd(turn);
            return;
          }
        }

        const llmIterations = getLLMIterations(turn.iterations);
        const stepLLMStartTime = step === startStep && llmIterations.length === 0
          ? turn.startTime
          : Date.now();

        this.events.emit("llm:start", { step, startTime: stepLLMStartTime, iterId: currentIterId });

        // 执行 beforeRequest hook，支持注入额外消息到 tail
        try {
          const hookResult = await this.options.hooks?.beforeRequest?.({
            meta: userParams.meta,
            extra: userParams.extra,
          });
          if (hookResult?.additionalMessages?.length) {
            tail.push(...hookResult.additionalMessages);
          }
        } catch (e) {
          console.warn("[Agent] hooks.beforeRequest failed:", e);
        }

        // 依次执行拼接、历史机制、优化、缓存标记和内部字段清理。
        const requestInput = {
          options: this.options,
          snapshot: messageSnapshot,
          compactRecord: this.compactRecord,
          params: formattedParams,
          tail,
        };
        let { messages, attachmentContext } = buildRequestMessages(requestInput);
        const activeCompactRecord = this.compactRecord;
        const compactRecordTrace = activeCompactRecord
          ? {
              upToTurnId: activeCompactRecord.upToTurnId,
              inHistory: messageSnapshot.historyTurns.some((t) => t.id === activeCompactRecord.upToTurnId),
            }
          : undefined;
        const trace = {
          historyTurnCount: messageSnapshot.historyTurns.length,
          ...(compactRecordTrace ? { compactRecord: compactRecordTrace } : {}),
        };

        // 调用 LLM
        const stepMode = this.getMode();
        let llmResult: LLMCallResult | undefined;
        const callModel = (request: Message[]) => callLLM(
            this.options,
            request,
            signal,
            { ...llmRequestRest, _step: step, turnId: turn?.id }, // 传递 step 用于 retry 事件，turnId 用于 SSE 请求头
            step,
            (delta, content, thinkingDelta, thinkingContent) => {
              this.events.emit("llm:content", { delta, content, thinkingDelta, thinkingContent, step, iterId: currentIterId });
            },
            (callId, name, delta, content) => {
              this.events.emit("tool:args", { callId, name, delta, content, step, iterId: currentIterId });
            }
          );
        try {
          llmResult = await callModel(messages);
        } catch (e) {
          let failure: unknown = e;
          if (this._shouldFallbackCompactAbnormalHistory({ step, turn, signal, requestInput })) {
            const compactResult = await this._runWarmup(turn, signal, persistMode, ABNORMAL_HISTORY_COMPACT_STRATEGIES);
            if (compactResult === "stopped") return;
            if (compactResult === "success") {
              // 使用新的摘要重建请求，在当前步骤重试一次，不重复执行 hook。
              ({ messages, attachmentContext } = buildRequestMessages({ ...requestInput, compactRecord: this.compactRecord }));
              const fallbackRecord = this.compactRecord;
              if (fallbackRecord) trace.compactRecord = {
                upToTurnId: fallbackRecord.upToTurnId,
                inHistory: messageSnapshot.historyTurns.some(item => item.id === fallbackRecord.upToTurnId),
              };
              try {
                llmResult = await callModel(messages);
              } catch (retryError) {
                failure = retryError;
              }
            }
          }
          if (!llmResult) {
            turn.endTime = Date.now();
            turn.status = "error";
            turn.error = String((failure as any)?.message ?? failure);
            turn.errorDisplay = getErrorDisplayMessage(failure);
            turn.errorCode = "MODEL_ERROR";
            await this._saveTurnRecord(turn, persistMode);
            this.events.emit("turn:error", { error: failure, errorCode: turn.errorCode });
            this._onTurnEnd(turn);
            throw failure;
          }
        }

        if (llmResult.aborted) {
          turn.status = "abort";
          turn.endTime = Date.now();
          await this._saveTurnRecord(turn, persistMode);
          this.events.emit("turn:abort", {});
          this._onTurnEnd(turn);
          return;
        }

        // 只保存成功请求实际发送过的条目；iter 用 key 引用，避免重复保存内容。
        turn.attachmentContext = { ...turn.attachmentContext, ...attachmentContext };

        // 记录本次迭代
        const iterToolCallRecords: ToolCallRecord[] = [];
        const iterEndTime = Date.now();
        const currentIter: TurnRecord["iterations"][number] = {
          iterId: currentIterId,
          content: llmResult.content,
          toolCalls: iterToolCallRecords,
          startTime: stepLLMStartTime,
          endTime: iterEndTime,
          ...(llmResult.thinkingContent ? { thinkingContent: llmResult.thinkingContent } : {}),
          ...(effectiveAiRole ? { aiRole: effectiveAiRole } : {}),
          mode: stepMode,
          ...(llmResult.usage ? { usage: llmResult.usage } : {}),
          attachmentContextKeys: Object.keys(attachmentContext),
          trace,
        };
        turn.iterations.push(currentIter);
        // 判断是否终止：
        // - 只要存在实际工具调用，优先执行工具并继续
        // - 没有工具调用时，若 finishReason 为 length，说明输出被截断，保留本次 assistant 内容并继续
        const hasToolCalls = llmResult.toolCalls.length > 0;
        const finishReason = llmResult.finishReason;
        const shouldContinueWithTools = hasToolCalls;
        const shouldContinueForLength = !hasToolCalls && finishReason === "length";
        const shouldContinue = shouldContinueWithTools || shouldContinueForLength;
        const modelFinished = !shouldContinue;
        if (modelFinished) {
          // maxSteps 是 ReAct 循环的硬上限；最后一步不再允许 stop hook 续跑。
          if (step < maxSteps) {
            let stopHookMessages: Message[] = [];
            try {
              const hookResult = await this.options.hooks?.beforeTurnStop?.({
                turn,
                step,
                finishReason,
              });
              stopHookMessages = hookResult?.additionalMessages ?? [];
            } catch (e) {
              // stop hook 是 best-effort。失败时接受模型停止，避免插件卡死整个 turn。
              console.warn("[Agent] hooks.beforeTurnStop failed:", e);
            }

            if (stopHookMessages.length > 0) {
              this.events.emit("llm:complete", {
                step,
                finishReason: llmResult.finishReason,
                usage: llmResult.usage,
                done: false,
                endTime: iterEndTime,
                iterId: currentIterId,
              });
              tail.push({
                role: "assistant",
                content: llmResult.content,
                ...(llmResult.thinkingContent
                  ? { reasoning_content: llmResult.thinkingContent }
                  : {}),
              });
              tail.push(...wrapStopHookAdditionalMessages(stopHookMessages));
              if (this.historyManager.persistMode === "iter") {
                await this._saveTurnRecord(turn, "update");
              }
              continue;
            }
          }

          turn.endTime = iterEndTime;
          turn.status = "success";
          await this._saveTurnRecord(turn, persistMode);
          this.events.emit("llm:complete", { step, finishReason: llmResult.finishReason, usage: llmResult.usage, done: true, endTime: turn.endTime, iterId: currentIterId });
          this.events.emit("turn:complete", {});
          this._onTurnEnd(turn);
          return;
        }

        // 仍需后续 step：工具调用或 length 截断续跑
        this.events.emit("llm:complete", { step, finishReason: llmResult.finishReason, usage: llmResult.usage, done: false, endTime: iterEndTime, iterId: currentIterId });

        // 工具调用前置：解析参数 + beforeToolCall。
        // 必须早于 assistant 消息构建 —— hook 改写后的参数要成为 tool_calls 的唯一
        // 事实来源，否则模型本轮看到原始参数、历史回放时看到改写后的参数。
        const toolCallCtx = { turn, step, iterId: currentIterId, signal, events: this.events };
        const preparedToolCalls: PreparedToolCall[] = [];
        if (shouldContinueWithTools) {
          for (const tc of llmResult.toolCalls) {
            preparedToolCalls.push(await prepareToolCall({
              toolCall: tc,
              tools: this.options.tools,
              ctx: toolCallCtx,
              hooks: this.options.hooks,
            }));
          }
        }

        // 追加 assistant message 到 tail。length 续跑时不追加额外 user 提示。
        const assistantMsg: Message = {
          role: "assistant",
          content: llmResult.content,
          ...(llmResult.thinkingContent ? { reasoning_content: llmResult.thinkingContent } : {}),
          ...(shouldContinueWithTools ? {
            tool_calls: llmResult.toolCalls.map(tc => ({
              id: tc.id,
              type: "function" as const,
              function: { name: tc.name, arguments: serializeToolCallArgumentsFromLLMResult(tc) },
            })),
          } : {}),
        };
        tail.push(assistantMsg);

        if (shouldContinueForLength) {
          // length 截断但本 iter 已完整结束；崩溃后可从下一 iter 续跑。
          if (this.historyManager.persistMode === "iter") {
            await this._saveTurnRecord(turn, "update");
          }
          continue;
        }

        // 执行工具
        const toolResultMessages: Message[] = [];
        let doomLoopTriggered = false;
        let doomLoopInfo: { toolName: string; count: number } | null = null;

        for (const prepared of preparedToolCalls) {
          if (signal.aborted) break;

          const { message: toolResultMessage } = await executeToolCall(prepared, {
            hooks: this.options.hooks,
            toolExecutor: this.options.toolExecutor,
            // 执行前就挂进当前 iter，使执行期间的 pending 记录对工具和持久化可见
            onRecordCreated: record => iterToolCallRecords.push(record),
            createToolContext: ({ callId, name }) => ({
              turnId: turn.id,
              callId,
              iterations: turn.iterations,
              getUserMessage: () => ({
                message: userParams.message,
                attachments: userParams.attachments,
              }),
              getAgent: () => this,
              mode: this.getMode(),
              signal,
              getMode: () => this.getMode(),
              setMode: (mode: AgentMode, reason?: string) => {
                this.setMode(mode, reason);
              },
              emitProgress: (data: any) => {
                this.events.emit("tool:progress", { callId, name, data, step, iterId: currentIterId });
              },
              waitUIRender: <T>() => this.toolUI.wait<T>(callId, { signal }),
            }),
          });

          toolResultMessages.push(toolResultMessage);
        }

        // Doom loop 检测：以本次 iter 的全部 tool calls 为单位，在所有工具执行完后检测。
        // args 取前置阶段的最终结果，与 assistant 消息、实际执行保持同一份。
        const currentIterKey = llmResult.toolCalls
          .map(tc => `${tc.name}:${JSON.stringify(tc.args)}`)
          .join("|");
        const doomCount = getDoomLoopCount(iterCallHistory, currentIterKey);
        iterCallHistory.push(currentIterKey);
        if (iterCallHistory.length > doomLoopThreshold) {
          iterCallHistory.shift();
        }
        if (doomCount >= doomLoopThreshold) {
          const firstTc = llmResult.toolCalls[0];
          this.events.emit("turn:doom", { toolName: firstTc?.name ?? "", args: firstTc?.args, count: doomCount });
          doomLoopTriggered = true;
          doomLoopInfo = { toolName: firstTc?.name ?? "", count: doomCount };
        }

        if (signal.aborted) {
          turn.status = "abort";
          turn.endTime = Date.now();
          await this._saveTurnRecord(turn, persistMode);
          this.events.emit("turn:abort", {});
          this._onTurnEnd(turn);
          return;
        }

        if (doomLoopTriggered && doomLoopInfo) {
          turn.endTime = Date.now();
          turn.status = "error";
          turn.errorCode = "TURN_LOOP_DETECTED";
          await this._saveTurnRecord(turn, persistMode);
          this.events.emit("turn:error", { error: new Error(turn.errorCode), errorCode: turn.errorCode });
          this._onTurnEnd(turn);
          return;
        }

        // 仅在本 iter 的全部工具都执行完成后落盘。若工具执行中进程崩溃，
        // 当前 iter 不会进入历史，retry 会从上一个完整 iter 重新执行。
        if (this.historyManager.persistMode === "iter") {
          await this._saveTurnRecord(turn, "update");
        }
        tail.push(...toolResultMessages);
      }

      // 超出 maxSteps
      const lastIter = turn.iterations[turn.iterations.length - 1];
      const lastIterUsage = lastIter && !("type" in lastIter) ? (lastIter as any).usage : undefined;
      const lastIterId = lastIter ? (lastIter as any).iterId ?? "" : "";
      turn.endTime = Date.now();
      turn.status = "success";
      await this._saveTurnRecord(turn, persistMode);
      this.events.emit("llm:complete", { step: maxSteps, finishReason: "length", usage: lastIterUsage, done: true, endTime: turn.endTime, iterId: lastIterId });
      this.events.emit("turn:complete", {});
      this._onTurnEnd(turn);
    } catch (e) {
      if (turn.status === "success") {
        // 未被内层 catch 处理（如 iter 级 messages 构建、hook 等抛出的异常）
        turn.endTime = Date.now();
        turn.status = "error";
        turn.error = String((e as any)?.message ?? e);
        await this._saveTurnRecord(turn, persistMode);
        this.events.emit("turn:error", { error: e });
        this._onTurnEnd(turn);
      }
      throw e;
    }
  }

  /** 保存单个 turn：新 turn 首次保存 append，retry/续跑复用旧 turn update。 */
  private async _saveTurnRecord(turn: TurnRecord, mode: TurnPersistMode): Promise<void> {
    // 更新内存（Agent.turns 是唯一数据源）
    const idx = this.turns.findIndex(t => t.id === turn.id);
    if (idx >= 0) {
      this.turns[idx] = turn;
    } else {
      this.turns.push(turn);
    }
    // 持久化旁路写入
    try {
      if (mode === "update") {
        await this.historyManager.replaceTurn(turn);
      } else {
        await this.historyManager.append(turn);
      }
    } catch (e) {
      console.error(e);
    }
  }

  /**
   * 发起 AI 请求（ReAct 循环）。
   *
   * 循环终止条件（对标 opencode prompt.ts）：
   *   1. 存在实际工具调用时继续执行工具；无工具调用但 finishReason === "length" 时继续请求
   *   2. 超出 maxSteps
   *   3. Doom loop 触发（连续 doomLoopThreshold 次完全相同的工具调用）
   *   4. 用户 abort()
   *
   * @param params.mode 运行模式。
   *   - 传入时：切换 agent 到指定模式后执行（会持久化到 agent._mode）。
   *   - 不传时：默认使用 Build 模式（不继承 agent 当前 mode），适合外部直接调用的场景。
   *     如需继承当前模式，请显式传 `mode: agent.getMode()`。
   */
  async requestAI(params: RequestAIOptions): Promise<void> {
    const signal = (this._abortController = new AbortController()).signal;
    await this.ensureHistoryReady();
    const { turnId: requestedTurnId, message, displayMessage, modelMessage, attachments, mode = AgentModeEnum.Build, ...rest } = params;
    const userMessage = displayMessage ?? message!;
    const initialModelMessage = modelMessage ?? message!;
    this.setMode(mode, "requestAI");
    const effectiveRequestMode = this.getMode();
    // 请求涉及图片时，通常将 aiRole 改为 "image"；summary / compact 的
    // flash 路由支持多模态，保留原值。
    // 扩展：当前是 build 模式且无图片，但历史 Ask / Plan 轮中携带过图片时，
    // 图片仍在历史 messages 里（Ask / Plan 轮不参与 mask），
    // 此时也需要路由到视觉模型，否则普通模型无法处理 image_url。
    const hasPlanHistoryImage = !attachments?.length && effectiveRequestMode === AgentModeEnum.Build
      && this.getContextTurns().some(turn => {
        if (turn.id === this.compactRecord?.upToTurnId || turn.retried || turn.deleted) return false;
        const turnMode = getTurnMode(turn);
        return (turnMode === AgentModeEnum.Plan || turnMode === AgentModeEnum.Ask)
          && turn.userAttachments?.some(attachment => attachment.type === "image");
      });
    if (rest.aiRole !== FLASH_AI_ROLE && (attachments?.length || hasPlanHistoryImage)) {
      rest.aiRole = "image";
    }

    // TODO: 临时：强制所有请求使用 aiRole=image
    // rest.aiRole = "image";
    
    // ── 格式化用户消息（在构建 TurnRecord 之前执行，格式化结果写入 turn）
    // formatUserMessage 返回 { message, attachments?, meta?, extra? }，可覆盖原始参数。
    // 注意：turn.userText 保留展示消息，LLM 收到的是 formattedParams.message。
    const baseParams: FormatUserMessageParams = { ...rest, message: initialModelMessage, attachments, mode: effectiveRequestMode };
    let formattedParams: FormatUserMessageParams & Partial<FormatUserMessageResult> = baseParams;
    if (!signal.aborted && this.options.formatUserMessage) {
      try {
        const result = await this.options.formatUserMessage(baseParams);
        formattedParams = {
          ...baseParams,
          message: result.message,
          ...(result.attachments !== undefined ? { attachments: result.attachments } : {}),
          ...(result.meta !== undefined ? { meta: { ...baseParams.meta, ...result.meta } } : {}),
          ...(result.extra !== undefined ? { extra: { ...baseParams.extra, ...result.extra } } : {}),
          ...(result.sender !== undefined ? { sender: result.sender } : {}),
        };
      } catch (e) {
        console.warn("[Agent] options.formatUserMessage failed:", e);
      }
    }

    // ── 构建本轮 TurnRecord（使用格式化后的 attachments / meta / extra）
    const turnId = requestedTurnId ?? createTurnId();
    const formattedMeta = formattedParams.meta;
    const formattedExtra = formattedParams.extra;
    const formattedAttachments = formattedParams.attachments ?? attachments ?? [];
    const userAttachments = formattedAttachments.map((a: any) => ({
      type: a.type ?? "image",
      ...(a.content !== undefined ? { content: a.content } : {}),
      ...(a.url !== undefined ? { url: a.url } : {}),
      ...(a.filename ?? a.title ? { filename: a.filename ?? a.title } : {}),
      ...(a.mime ? { mime: a.mime } : {}),
      ...(a.mediaType ? { mediaType: a.mediaType } : {}),
    }));

    const turn: TurnRecord = {
      id: turnId,
      startTime: Date.now(),
      userText: userMessage,
      llmOptions: {
        ...(rest.aiRole ? { aiRole: rest.aiRole } : {}),
        ...(rest.providerId ? { providerId: rest.providerId } : {}),
        ...(rest.modelId ? { modelId: rest.modelId } : {}),
      },
      ...(formattedParams.message !== userMessage ? { userFormattedText: formattedParams.message } : {}),
      userAttachments,
      ...(formattedMeta ? { meta: formattedMeta } : {}),
      ...(formattedExtra ? { extra: formattedExtra } : {}),
      ...(formattedParams.sender ? { sender: formattedParams.sender } : {}),
      mode: effectiveRequestMode,
      iterations: [],
      status: "success",
    };

    this.events.emit("turn:start", {
      turnId,
      message: userMessage,
      attachments: formattedParams.attachments ?? attachments,
      meta: formattedMeta,
      ...(formattedParams.sender ? { sender: formattedParams.sender } : {}),
      ...(formattedParams.message !== userMessage ? { userFormattedText: formattedParams.message } : {}),
    });

    // History 为 iter 模式时先 append 空 turn，后续完整 iter 与终态统一 update；
    // 默认 turn 模式保持仅在终态 append 的写入方式。
    const isIterPersistence = this.historyManager.persistMode === "iter";
    this.turns.push(turn);
    if (isIterPersistence) {
      await this._saveTurnRecord(turn, "append");
    }

    await this._runTurn(turn, {
      userParams: { message: userMessage, attachments: formattedParams.attachments ?? attachments, meta: formattedMeta, extra: formattedExtra },
      llmRest: rest,
      persistMode: isIterPersistence ? "update" : "append",
      signal,
    });
  }

  /** 读取指定子 Agent 的独立 turns，合并当前运行中的记录。 */
  async getSubAgentTurns(agentKey: string): Promise<SubAgentTurnRecord[]> {
    return (await this.getChildTurns()).filter(turn => turn.agentKey === agentKey);
  }

  /** 读取父 turn 下的子记录；省略 parentTurnId 时返回当前会话的全部子 turn。 */
  async getChildTurns(parentTurnId?: string): Promise<SubAgentTurnRecord[]> {
    const persisted = this.turnsManager ? await this.turnsManager.children() : [];
    const records = new Map(persisted.map(turn => [turn.id, turn]));
    for (const turn of this.childTurns.values()) {
      if (!records.has(turn.id) || turn.endTime) records.set(turn.id, turn);
    }
    return [...records.values()]
      .filter(turn => !parentTurnId || turn.parentTurnId === parentTurnId)
      .sort((a, b) => a.startTime - b.startTime);
  }

  /** 为子 Agent 创建独立历史视图；主、子 turn 共享底层存储和写队列。 */
  async createChildSession(record: SubAgentTurnRecord): Promise<{ key: string; history?: History }> {
    if (this.turnsManager) await this.turnsManager.reserveChild(record);
    this.childTurns.set(record.id, record);
    return { key: record.agentKey, history: this.turnsManager?.child(record) };
  }

  /**
   * 登记子 Agent 实例，供订阅方按子 turnId 取到它的事件总线。
   *
   * 由 `startChildAgent` 在发出 `subagent:created` 之前调用，保证订阅方收到通知时
   * 一定能取到实例。本地场景直接返回子 Agent 的真实 `events`；
   * 远程场景由服务端把事件经通道投递，不经过这里。
   */
  registerChildAgent(turnId: string, child: Agent): void {
    this.childAgentInstances.set(turnId, child);
  }

  /**
   * 取得子 Agent 的事件总线。未登记（子任务还没开始或已释放）时返回 undefined，
   * 调用方跳过即可，不需要当作错误。
   */
  childAgentEvents(turnId: string): AgentEvents | undefined {
    return this.childAgentInstances.get(turnId)?.events;
  }

  /** 释放子 Agent 实例引用，子任务结束并完成事件写入后调用。 */
  releaseChildAgent(turnId: string): void {
    this.childAgentInstances.delete(turnId);
  }

  /** 不等待父 turn settled，也不继承父 turn 的取消信号。 */
  async spawnBackgroundSubAgent(request: BackgroundSubAgentRequest): Promise<BackgroundSubAgentInfo> {
    return startBackgroundSubAgent(this, request);
  }

  // ─── Fork / subAgent 基础设施 ─────────────────────────────────────────────

  /**
   * 创建一个 fork Agent 实例。
   *
   * fork 特性：
   *   - key = 随机 UUID（隔离 History 命名空间，不污染主 Agent）
   *   - history = undefined（fork 不写任何持久化记录）
   *   - events = 独立 AgentEvents 实例（外部监听器挂在主 Agent，不会收到 fork 事件）
   *   - turns = 主 Agent 当前 turns 的浅拷贝快照（支持 turnsSlice 截取）
   *   - options = 继承主 Agent options，forkOptions 可覆盖 tools
   *
   * 可用于 autoSummary、autoCompact、subAgent 等场景。
   *
   * TODO: fork 机制存在设计缺陷——ForkAgent 继承自 Agent 而非 CodeAgent。
   *   fork 出来的实例天然缺失 CodeAgent 的沙箱、插件、工具等完整上下文；
   *   目前通过把 CodeAgent 的 getAttachmentContextMessages、getStableContextMessages 等能力以闭包形式
   *   打包进 options 来变通传递，是绕路而非真正的 fork。
   *   真正的 subAgent 机制应该 fork 出一个完整的 CodeAgent 实例，需要重新设计。
   */
  createFork(forkOptions?: ForkAgentOptions, session?: { key: string; history?: History; inheritSnapshot?: boolean }): ForkAgent {
    const { turnsSlice, tools, aiRole, mask, handoff, retry, mode, hooks, includeSandboxContext } = forkOptions ?? {};

    // turns + compactRecord 联动截取：
    // turnsSlice 截取后，compactRecord 游标若仍在截取范围内则保留，否则置 null
    let snapshotTurns: TurnRecord[];
    let snapshotCompactRecord: CompactRecord | null;

    if (turnsSlice != null) {
      snapshotTurns = turnsSlice.from === "start"
        ? this.turns.slice(0, turnsSlice.count)
        : this.turns.slice(-turnsSlice.count);

      // compactRecord 游标 turn 必须存在于截取后的 turns 中才有效
      const compactStillValid =
        this.compactRecord != null &&
        snapshotTurns.some((t) => t.id === this.compactRecord!.upToTurnId);
      snapshotCompactRecord = compactStillValid ? this.compactRecord : null;
    } else {
      snapshotTurns = [...this.turns];
      snapshotCompactRecord = this.compactRecord; // 全量继承
    }

    // options 继承 + 覆盖
    const { system } = forkOptions ?? {};
    // summary / compact 使用 flash 时不继承父 turn 的 provider/model，
    // 其余 fork 保持原有的父 turn 路由继承行为。
    const defaultLLMOptions = aiRole === FLASH_AI_ROLE
      ? { aiRole: FLASH_AI_ROLE }
      : {
          ...this.turns[this.turns.length - 1]?.llmOptions,
          ...(aiRole ? { aiRole } : {}),
        };
    const forkAgentOptions: AgentOptions = {
      ...this.options,
      // 使用原始 request，让 fork 的 retry 覆盖真正生效，避免继承父 Agent 已包装的 retry。
      request: this.rawRequest,
      key: session?.key ?? randomUUID(),
      history: session?.history,
      // tools：不传=继承父；传了（含 []）则覆盖
      ...(forkOptions && "tools" in forkOptions ? { tools } : {}),
      // system：不传=继承父；传了则覆盖
      ...(system !== undefined ? { system } : {}),
      // mode：不传=继承父 Agent 当前模式；传了则覆盖
      mode: mode !== undefined ? mode : this.getMode(),
      // mask：不传=继承父；传了（含 false）则覆盖
      ...(mask !== undefined ? { mask } : {}),
      // handoff：不传=继承父；传了（含 false）则覆盖
      ...(handoff !== undefined ? { handoff } : {}),
      // retry：不传=继承父；传了则覆盖（false 或具体配置）
      ...(retry !== undefined ? { retry: retry === false ? { maxRetries: 0 } : retry } : {}),
      // hooks：不继承父 Agent hooks（避免 afterTurn 等重复执行）；
      // 通过 forkOptions.hooks 可显式注入新 hooks（如 SubAgent 的 beforeRequest）
      hooks: "hooks" in (forkOptions ?? {}) ? hooks : undefined,
      // 临时支持从 fork 控制宿主 sandbox 的开发指南上下文。主 Agent 与普通 fork
      // 保持继承；SubAgent 默认传 false，以免携带与专用任务无关的开发规范。
      ...(includeSandboxContext !== undefined && this.options.getStableContextMessages
        ? {
            getStableContextMessages: () =>
              this.options.getStableContextMessages!({ includeSandboxContext }),
          }
        : {}),
      // fork 是 worker agent，不需要计划或询问模式
      disabledModes: [AgentModeEnum.Plan, AgentModeEnum.Ask],
      // fork 强制关闭 summary/compact，防止 summary fork / compact fork 再递归创建 fork。
      summary: { enabled: false },
      compact: { enabled: false },
    };

    const fork = new ForkAgent(forkAgentOptions, defaultLLMOptions);
    if (!session || session.inheritSnapshot) {
      fork.turns = snapshotTurns;
      fork.compactRecord = snapshotCompactRecord;
    }
    return fork;
  }

  /**
   * 创建一个 SubAgent 实例（基于 fork 机制）。
   *
   * 与 createFork 的差异：
   *   - 默认继承父 Agent 工具；传入 config.tools 时使用该工具列表
   *   - 始终移除 call-sub-agent，避免子 Agent 无限递归派发
   *   - 支持通过 ForkAgentOptions 覆盖 system / tools / aiRole
   *   - 默认不携带父 turns 历史；如有需要可显式传入 turnsSlice
   */
  createSubAgent(config: ForkAgentOptions, session?: { key: string; history?: History }): ForkAgent {
    const baseTools = config.tools ?? (this.options.tools ?? []);
    const tools = baseTools.filter((t: Tool) => t.name !== CALL_SUB_AGENT_TOOL_NAME);
    return this.createFork({
      turnsSlice: config.turnsSlice ?? { from: "start", count: 0 },
      tools,
      ...(config.system !== undefined ? { system: config.system } : {}),
      ...(config.aiRole !== undefined ? { aiRole: config.aiRole } : {}),
      includeSandboxContext: config.includeSandboxContext ?? false,
    }, session);
  }

  // ─── 内部 after-turn 钩子 ────────────────────────────────────────────────

  /**
   * turn 结束后的统一后处理（fire-and-forget）。
   *
   * - hooks.afterTurn：全出口触发
   * - summary / compact / settled：仅 success 触发
   */
  private _onTurnEnd(turn: TurnRecord): void {
    // 先同步调用 hook，保证远端可立即登记版本任务，供随后 summary 复用。
    let afterTurnTask: Promise<void>;
    try {
      afterTurnTask = Promise.resolve(this.options.hooks?.afterTurn?.(turn));
    } catch (e) {
      console.warn("[Agent] hooks.afterTurn failed:", e);
      afterTurnTask = Promise.resolve();
    }
    afterTurnTask = afterTurnTask.catch((e) => {
      console.warn("[Agent] hooks.afterTurn failed:", e);
    });

    if (turn.status !== "success") return;

    void this._runPostTurnTasks(turn, afterTurnTask);
  }

  /** 成功 turn 的后台收口：所有自动任务结束后统一发出 settled。 */
  private async _runPostTurnTasks(
    turn: TurnRecord,
    afterTurnTask: Promise<void>,
  ): Promise<void> {
    const tasks: Promise<unknown>[] = [afterTurnTask];

    const { summary, compact } = this.options;

    if (summary?.enabled && !hasNoToolCalls(turn.iterations)) {
      tasks.push(this._runAutoSummary(turn).catch(async (e) => {
        try {
          await this.options.hooks?.afterTurnSummary?.(
            turn,
            "",
            { status: "error", error: e },
          );
        } catch (hookError) {
          console.warn("[Agent] hooks.afterTurnSummary failed:", hookError);
        }
        this.events.emit("turn:summary:error", { turnId: turn.id, error: e });
        console.warn("[Agent] summary failed:", e);
      }));
    }

    if (compact != null && compact.enabled !== false) {
      if (this._shouldAutoCompact()) {
        tasks.push(this._runPostTurnCompact(turn).catch((e) => {
          console.warn("[Agent] autoCompact failed:", e);
        }));
      }
    }

    await Promise.all(tasks);

    // post_compact / post_summary 只改内存里的 turn.effects，统一在这里一次性落盘
    if (turn.effects?.length) {
      try {
        await this.historyManager.update(turn.id, { effects: turn.effects });
      } catch (e) {
        console.warn("[Agent] post-turn effects history update failed:", e);
      }
    }

    try {
      await this.options.hooks?.afterTurnSettled?.(turn);
    } catch (e) {
      console.warn("[Agent] hooks.afterTurnSettled failed:", e);
    }
    this.events.emit("turn:settled", { turnId: turn.id });
  }

  /**
   * 后置（fire-and-forget）compact：turn 落盘结束后才触发，不阻塞主流程。
   * 产出一个 AgentEffect（operation: "post_compact"）追加到 turn.effects；
   * 不在这里落盘，由 _runPostTurnTasks 统一写一次。
   */
  private async _runPostTurnCompact(turn: TurnRecord): Promise<boolean> {
    const effect: AgentEffect = {
      operation: "post_compact",
      iterId: randomUUID(),
      status: "loading",
      startTime: Date.now(),
    };
    turn.effects = turn.effects ? [...turn.effects, effect] : [effect];

    const onAttempt = (subTurn: TurnRecord) => {
      effect.turns = effect.turns ? [...effect.turns, subTurn] : [subTurn];
    };

    let ok = false;
    try {
      ok = await this._runAutoCompact(turn, undefined, undefined, onAttempt);
      return ok;
    } finally {
      effect.status = ok ? "success" : "error";
      effect.endTime = Date.now();
    }
  }

  // ─── autoSummary ─────────────────────────────────────────────────────────

  /**
   * fork 一个 Agent，为本轮对话生成摘要，写入 TurnRecord.summary。
   * best-effort：异步执行，调用方用 .catch() 静默失败。
   */
  private async _runAutoSummary(turn: TurnRecord): Promise<void> {
    const suggestionsEnabled = this.options.summary?.suggestions !== false;
    // ── 任务1：生成总结 ───────────────────────────────────────────────────────
    const TASK_SUMMARY = `${suggestionsEnabled ? "2" : "1"}. 生成一份总结
<总结生成规则>
用 1-3 句话对本轮对话进行总结，内容用 <summary></summary> 标签包裹。
关注点：做了什么有效的事情。

比如
<summary>
修改整体为卡通风格
1. 将卡片的风格改成了卡通风格，涉及对卡片的样式代码和结构进行修改；
2. 将字体调整至卡通风格字体；
</summary>

</总结生成规则>`;

    // ── 任务2：可延续对话摘要 ─────────────────────────────────────────────────
    const TASK_HANDOFF = `${suggestionsEnabled ? "3" : "2"}. 为后续对话生成一份「可延续对话摘要」。目标是让另一个 agent 读完这份摘要后，能无缝接手并继续当前工作。

<可延续对话摘要生成规则>
请基于下方对话历史，严格按照以下模板输出（保留二级标题与结构，只填写各节内容），并将整份摘要用 <handoff></handoff> 标签包裹：

<handoff>
## 目标

[用户想要达成的目标是什么？用 1～2 句话说明。]

## 重要指示

- [用户给出的、与任务相关的重要指示]
- [若有计划或规格说明，简要概括，便于下一 agent 按此继续]

## 关键发现

[对话过程中发现的重要信息、结论或约束，对后续 agent 继续工作有帮助的内容]

## 完成情况

[已完成的工作、进行中的工作、以及尚未完成/待办的工作]

## 相关文件

[与任务相关的文件或目录列表：已读、已编辑或已创建的文件；若某目录下文件都相关，可只写目录路径。保持结构化、便于查找。]
</handoff>

要求：
1. 信息完整、准确，便于下一 agent 理解上下文并继续执行。
2. 语言精炼，避免重复；相关文件尽量列出真实路径或文件名。
3. 直接输出上述模板的填写结果，不要额外解释。

</可延续对话摘要生成规则>`;

    // ── 任务3：建议选项（可选，由 suggestions.enabled 控制） ──────────────────
    // TODO: 在此处填写 suggestions 的提示词。
    // 格式要求：LLM 判断需求是否完成，若未完成则输出如下格式的 <ask> 块，完成时不输出：
    //
    // <ask>
    // <desc>对这组建议的说明（可选）</desc>
    // <option>建议选项1</option>
    // <option>建议选项2</option>
    // </ask>
    const TASK_SUGGESTIONS = suggestionsEnabled ? `
1. 根据本轮的模型输出和操作内容，在必要条件充足时要生成「下一步输入建议选项」。
必要条件：只有在 本轮 *需求出现异常未完成情况* 且 *没有告知用户未完成的原因* 时，输出下一步输入建议选项。
否则，不需要输出这个选项。

输出不合理的选项会极大降低用户对你信任，必须谨慎输出。

<下下一步输入建议选项生成规则>
建议的内容格式为一句话 + 3个及以下的选项指令，内容用 <ask></ask> 标签包裹。

注意：所有建议需要和本轮对话有高度相关性。
只能基于确定的事实和能力，提供有事实依据的选项，确保选项能够完成，而不是输出一个不能完成的选项。

注意：所有建议需要从你的能力视角出发，而不是用户，这个建议选项需要你自己来完成，禁止给出需要用户操作的选项。

下方两个要点必须同时遵循：
1. 基于事实：基于已使用过的能力判断，不能杜撰没有使用过的能力，这会导致输出的建议是不可完成的；
2. 易于理解：option 的内容必须清晰，必须是一个描述清晰的需求，这个指令会作为下一步的指令给到用户；

重要：宁可不生成建议选项，也不要提供不合理/不可完成的建议！
<反模式选项>
不合理选项：
比如：从来没提到过「导出」功能，你却建议导出XX；
比如：从来没提过可以「刷新」，你却建议刷新；

无法完成选项：
比如：上一步要求用户填写一个表单，你的建议是提交这个表单，这是需要用户手动操作的内容，你越界了，你无法代完成这个提交操作；

这些是绝对的反模式，此时禁止提供建议！
</反模式选项>

输出格式：
<ask>
  <desc>一句话说明为什么建议这些下一步</desc>
  <option>可直接发送的用户指令 1</option>
  <option>可直接发送的用户指令 2</option>
</ask>

比如：内容异常，并没有完成
<ask>
  <desc>发现本轮任务异常结束了，可以选择继续让模型操作</desc>
  <option>继续完成刚才未做完的部分</option>
</ask>
注意：任务异常结束，只有一个建议选项，就是继续完成。

比如：发现需要用户提供材料、或者选择方案才能继续进行，不要提供建议，输出里已经有对用户的询问内容了。

</下一步输入建议选项生成规则>
` : "";

    const taskCount = suggestionsEnabled ? "三" : "两";
    const SUMMARY_PROMPT = `IMPORTANT: 不要调用工具！
你有${taskCount}个任务

${suggestionsEnabled ? `${TASK_SUGGESTIONS}\n\n` : ""}${TASK_SUMMARY}

${TASK_HANDOFF}
IMPORTANT: 不要调用工具！
`;

    const effect: AgentEffect = {
      operation: "post_summary",
      iterId: randomUUID(),
      status: "loading",
      startTime: Date.now(),
    };
    turn.effects = turn.effects ? [...turn.effects, effect] : [effect];

    const fork = this.createFork({ tools: [], aiRole: FLASH_AI_ROLE, turnsSlice: { from: "end", count: 1 }, retry: { maxRetries: 0 }, includeSandboxContext: false });
    // summary 只总结这一轮历史，不注入父 Agent 当前请求的动态上下文。
    (fork as any).options.getAttachmentContextMessages = undefined;
    (fork as any).options.formatUserMessage = undefined;

    let lastContent = "";
    let suggestionsResult: TurnRecord["suggestions"] | undefined;
    const parseSuggestions = (content: string): TurnRecord["suggestions"] | undefined => {
      try {
        const askMatch = content.match(/<ask\b[^>]*>([\s\S]*?)<\/ask>/i);
        if (!askMatch) return undefined;

        const inner = askMatch[1];
        // <desc> 可选；[\s\S]*? 兼容换行/缩进等各种 LLM 输出格式
        const descMatch = inner.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i);
        const desc = descMatch?.[1].trim();
        // 不使用 matchAll + spread：低编译目标下 iterator spread 可能被转成按 length 展开，导致结果为空。
        const options: string[] = [];
        const optionRe = /<option\b[^>]*>([\s\S]*?)<\/option>/gi;
        let optionMatch: RegExpExecArray | null;
        while ((optionMatch = optionRe.exec(inner)) !== null) {
          const option = optionMatch[1].trim();
          if (option) options.push(option);
        }

        if (options.length === 0) return undefined;
        return { options, ...(desc ? { desc } : {}) };
      } catch (e) {
        console.warn("[Agent] suggestions parse failed:", e);
        return undefined;
      }
    };

    const emitSuggestionsOnce = (suggestions: TurnRecord["suggestions"]) => {
      if (!suggestions) return;
      if (suggestionsResult) return;
      suggestionsResult = suggestions;
      turn.suggestions = suggestions;

      void this.historyManager.update(turn.id, { suggestions }).catch((e) => {
        console.warn("[Agent] suggestions history update failed:", e);
      });

      this.events.emit("turn:suggestions", { turnId: turn.id, suggestions });
    };

    fork.events.on("llm:content", ({ content }) => {
      lastContent = content;
      if (!suggestionsEnabled || suggestionsResult || !content.includes("</ask>")) return;
      const suggestions = parseSuggestions(content);
      if (suggestions) emitSuggestionsOnce(suggestions);
    });

    let requestError: unknown;
    // 用长度判断是否真的新增了一条 turn，避免 requestAI 失败时误取快照里的旧 turn
    const forkTurnCountBefore = fork.turns.length;
    try {
      await fork.requestAI({ message: SUMMARY_PROMPT });
      effect.status = "success";
    } catch (e) {
      effect.status = "error";
      requestError = e;
    } finally {
      // 把本次 fork 产生的完整 TurnRecord 挂到 effect 上
      const forkTurn = fork.turns.length > forkTurnCountBefore
        ? fork.turns[fork.turns.length - 1]
        : undefined;
      if (forkTurn) {
        effect.turns = [forkTurn];
      }
      effect.endTime = Date.now();
      // 清除 fork 引用，释放 turns / events 等资源
      fork.turns = [];
      fork.events.removeAllListeners();
    }

    if (requestError) {
      // effects 不落盘，交给 _runPostTurnTasks 统一写
      throw requestError;
    }

    // 解析 <summary>...</summary>
    const summaryMatch = lastContent.match(/<summary>([\s\S]*?)<\/summary>/);
    const summaryText = summaryMatch?.[1].trim() ?? "";

    // 解析 <handoff>...</handoff>（可延续对话摘要）
    const handoffMatch = lastContent.match(/<handoff>([\s\S]*?)<\/handoff>/);
    const handoffText = handoffMatch?.[1].trim() ?? "";

    // 兜底：若 streaming 阶段没来得及解析，完整返回后再解析一次。
    if (suggestionsEnabled && !suggestionsResult) {
      const suggestions = parseSuggestions(lastContent);
      if (suggestions) emitSuggestionsOnce(suggestions);
    }

    if (summaryText) turn.summary = summaryText;
    if (handoffText) turn.handoff = handoffText;
    if (suggestionsResult) turn.suggestions = suggestionsResult;

    // effects 不落盘，交给 _runPostTurnTasks 统一写
    if (summaryText || handoffText || suggestionsResult) {
      await this.historyManager.update(turn.id, {
        ...(summaryText ? { summary: summaryText } : {}),
        ...(handoffText ? { handoff: handoffText } : {}),
        ...(suggestionsResult ? { suggestions: suggestionsResult } : {}),
      });
    }

    // 等待 hook 完成，确保远端的 `turn:summary` 只会在版本记录已落库后下发。
    await this.options.hooks?.afterTurnSummary?.(
      turn,
      summaryText,
      { status: "success" },
    );
    this.events.emit("turn:summary", {
      turnId: turn.id,
      summary: summaryText,
    });
  }

  // ─── warmup ─────────────────────────────────────────────────────────────

  /**
   * 首个请求失败时，判断是否需要对异常膨胀的可见历史做一次兜底压缩。
   * 只在首个 step、尚未压缩、未被取消且 compact 开启时生效；
   * 其余请求失败直接按模型错误处理，不做额外的 token 估算。
   */
  private _shouldFallbackCompactAbnormalHistory(input: {
    step: number;
    turn: TurnRecord;
    signal: AbortSignal;
    requestInput: RequestMessagesInput;
  }): boolean {
    if (input.step !== 1 || input.signal.aborted) return false;
    if (input.turn.iterations.some(iter => "type" in iter && iter.operation === "context_compaction")) return false;
    if (!this.options.compact || this.options.compact.enabled === false) return false;
    return estimateVisibleHistory(input.requestInput) > ABNORMAL_HISTORY_TOKEN_THRESHOLD;
  }

  /**
   * warmup 阶段：在 iter 级 messages 构建之前执行预处理步骤。
   * 
   * 目前包含 compact 压缩，未来可扩展其他预处理步骤。
   * 所有步骤共享同一个 WarmupIter，错误在各步骤内部消化，不向外抛出。
   * 
   * 压缩失败时返回结果，由调用方处理当前 turn 的失败。
   */
  private async _runWarmup(turn: TurnRecord, signal: AbortSignal, persistMode: TurnPersistMode, strategies: ReadonlySet<CompactStrategy>): Promise<"success" | "failed" | "stopped"> {
    const warmupStartTime = Date.now();
    const warmupIterId = randomUUID();
    const warmupIter: WarmupIter = {
      type: "warmup",
      operation: "context_compaction",
      iterId: warmupIterId,
      status: "loading",
      startTime: warmupStartTime,
      toolCalls: [],
    };
    turn.iterations.push(warmupIter);
    this.events.emit("warmup:start", { startTime: warmupStartTime, operation: warmupIter.operation, iterId: warmupIterId });

    // 每次 attempt 的完整子 TurnRecord 放进 turn.effects，用 iterId 和 warmupIter 关联
    const compactEffect: AgentEffect = {
      operation: "context_compaction",
      iterId: warmupIterId,
      status: "loading",
      startTime: warmupStartTime,
    };
    turn.effects = turn.effects ? [...turn.effects, compactEffect] : [compactEffect];

    // ── compact 步骤（错误内部消化）
    const onRetry = (attempt: number) => {
      warmupIter.retryCount = attempt;
      this.events.emit("warmup:content", { retryCount: attempt });
    };
    const onAttempt = (subTurn: TurnRecord) => {
      compactEffect.turns = compactEffect.turns ? [...compactEffect.turns, subTurn] : [subTurn];
    };
    let compactOk = false;
    let compactError: unknown;
    try {
      compactOk = await this._runAutoCompact(turn, signal, onRetry, onAttempt, false, strategies);
    } catch (error) {
      compactError = error;
      console.warn("[Agent] autoCompact failed:", error);
    }
    if (!compactOk && !signal.aborted) {
      // compact 全部策略失败，记录结果并交由调用方处理；保留原始异常供排查。
      if (compactError) turn.error = String((compactError as any)?.message ?? compactError);
      warmupIter.status = "error";
      warmupIter.errorCode = "CONTEXT_COMPACTION_FAILED";
      warmupIter.endTime = Date.now();
      compactEffect.status = "error";
      compactEffect.endTime = warmupIter.endTime;
      this.events.emit("warmup:complete", { status: "error", errorCode: warmupIter.errorCode, endTime: warmupIter.endTime, iterId: warmupIterId });
      return "failed";
    }

    // 统一处理取消
    if (signal.aborted) {
      const warmupEndTime = Date.now();
      warmupIter.status = "abort";
      warmupIter.endTime = warmupEndTime;
      compactEffect.status = "abort";
      compactEffect.endTime = warmupEndTime;
      this.events.emit("warmup:complete", { status: "abort", endTime: warmupEndTime, iterId: warmupIterId });
      turn.endTime = warmupEndTime;
      turn.status = "abort";
      await this._saveTurnRecord(turn, persistMode);
      this.events.emit("turn:abort", {});
      this._onTurnEnd(turn);
      return "stopped";
    }

    // ── 未来可在此添加更多 warmup 步骤 ──

    // warmup 全部成功
    const warmupEndTime = Date.now();
    warmupIter.status = "success";
    warmupIter.endTime = warmupEndTime;
    compactEffect.status = "success";
    compactEffect.endTime = warmupEndTime;
    this.events.emit("warmup:complete", { status: "success", endTime: warmupIter.endTime, iterId: warmupIterId });
    return "success";
  }

  // ─── autoCompact ─────────────────────────────────────────────────────────

  /**
   * 判断是否需要触发 autoCompact。
   * 优先通过 token 阈值（promptTokens）判断；usage 缺失时降级为轮次判断。
   * 注意 turnsToMessages 会保留 error / abort 轮次，失败轮次同样可能携带大量上下文。
   */
  private _shouldAutoCompact(): boolean {
    const cfg = this.options.compact;
    if (!cfg || cfg.enabled === false) return false;

    // 路径 1：确认实际可压缩源。compact 永远不压缩当前执行中的 turn，
    // 因此首轮即使当前 turn 已经很大，也不能触发一次空 compact。
    const compactSourceTurns = this._getCompactSourceTurns();
    const compactedIndex = this.compactRecord
      ? compactSourceTurns.findIndex((t) => t.id === this.compactRecord!.upToTurnId)
      : -1;
    if (compactSourceTurns.length - (compactedIndex + 1) <= 0) return false;

    // 路径 2：判断上下文压力。这里仍然使用 this.turns，
    // 让 warmup 能参考当前 turn 最新 iter 的 usage，提前压缩之前的历史。
    let contextTurnCount = 0;
    let lastUsage: TokenUsage | undefined;
    for (let i = this.turns.length - 1; i >= 0; i--) {
      const turn = this.turns[i];
      if (this.compactRecord && turn.id === this.compactRecord.upToTurnId) break;
      if (turn.retried) continue;
      if (turn.deleted) continue;
      contextTurnCount++;
      if (!lastUsage) {
        // 从最后一个有效 LLM iter 取 usage（跳过 warmup、无 usage 的 iter）
        for (let j = turn.iterations.length - 1; j >= 0; j--) {
          const iter = turn.iterations[j];
          if (!("type" in iter) && (iter as any).usage) {
            lastUsage = (iter as any).usage;
            break;
          }
        }
      }
    }
    if (contextTurnCount === 0) return false;

    // 优先：token 阈值判断
    const rawPromptTokens = lastUsage?.promptTokens;
    const promptTokens = rawPromptTokens != null ? Number(rawPromptTokens) : NaN;
    if (!isNaN(promptTokens) && promptTokens > 0) {
      const contextWindow = cfg.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
      // 阈值 = (contextWindow - 预留输出) - 缓冲区
      const threshold = contextWindow - COMPACT_RESERVE_OUTPUT - COMPACT_BUFFER;
      // const pct = ((promptTokens / threshold) * 100).toFixed(1);
      // const remaining = threshold - promptTokens;
      // console.log(
      //   `[Agent] 上下文占比: ${pct}% (${promptTokens} / ${threshold})，距阈值还剩 ${remaining} tokens`
      // );
      return promptTokens >= threshold;
    }

    // 降级：轮次判断
    const maxTurns = cfg.maxTurns ?? 15;
    return contextTurnCount > maxTurns;
  }

  /**
   * 判断 compactRecord 是否已覆盖了本 turn 之前的所有 turns（即前置无需重复压缩）。
   * compact 永远不压缩当前正在执行的 turn（this.turns 最后一项），
   * 因此判据是：compactRecord.upToTurnId === 倒数第二个 turn 的 id。
   */
  private _isAlreadyCompacted(): boolean {
    if (!this.compactRecord) return false;
    // this.turns 最后一个是当前正在执行的 turn，倒数第二个才是上一轮
    const prevTurn = this.turns[this.turns.length - 2];
    if (!prevTurn) return true; // 没有历史 turn，无需 compact
    return this.compactRecord.upToTurnId === prevTurn.id;
  }

  /** 获取 compact 可见历史；正在执行中的当前 turn 不参与压缩。 */
  private _getCompactSourceTurns(): TurnRecord[] {
    const lastTurn = this.turns[this.turns.length - 1];
    if (lastTurn && lastTurn.endTime == null) {
      return this.turns.slice(0, -1);
    }
    return this.turns;
  }

  /**
   * 执行 autoCompact：fork 一个无工具 Agent 对所有历史生成完整摘要，
   * 将摘要以 CompactRecord 形式单独存储到 History（不替换 turns）。
   * mask / handoff 已经单独塑造了消息列表，提示词缓存已经丢了
   * compact 与 summary 一样使用 flash 路由，不继承父 turn 显式选择的模型。
   * iter 级 messages 构建时会读取 compactRecord，用游标分割历史：
   *   游标前（含）→ 替换为摘要消息；游标后 → 正常展开。
   *
   * 错误在内部消化，不向外抛出。返回 true 表示成功，false 表示失败/取消。
   *
   * @param turn           - 触发 compact 的父 turn；compact 固定走 flash 路由
   * @param signal         - AbortSignal，用于监听用户取消操作
   * @param onRetry        - 切换策略时的回调，用于更新 warmup content
   */
  private async _runAutoCompact(
    turn: TurnRecord,
    signal?: AbortSignal,
    onRetry?: (attempt: number) => void,
    onAttempt?: (subTurn: TurnRecord) => void,
    requirePersistence = false,
    strategies: ReadonlySet<CompactStrategy> = DEFAULT_COMPACT_STRATEGIES,
  ): Promise<boolean> {
    const COMPACT_PROMPT =
      "你的任务是创建一份详细的对话总结，重点关注用户的明确请求和你之前的操作。这份总结应全面涵盖技术细节、代码模式和架构决策，这些内容对于后续的开发工作至关重要，同时又不丢失上下文。\n" +
      "请对上方完整的对话历史进行总结，用 <compact></compact> 标签包裹内容。\n" +
      "总结将替代原有对话历史，请确保内容足够详细，以便对话可以连贯继续。不要使用工具。\n";

    const EXAMPLE_PROMPT = `可参考示例如下，其中括号中的内容代表需要填空替换的内容。
<example>

<compact>
1. 主要需求和意图：
  [描述]

2. 关键技术概念：
- [概念 1]
- [概念 2]
- [...]

3. 文件和代码块：
- [File Name 1]
  - [该文件重要性概述]
  - [该文件更改概述（如有）]
  - [重要代码片段]
- [File Name 2]
  - [重要代码片段]
- [...]

4. 错误和修复情况：
- [错误 1 ​​的详细描述]
  - [您如何修复此错误]
  - [用户对此错误的反馈（如有）]
- [...]

5. 问题解决情况：
[已解决问题的描述和正在进行的故障排除]

6. 所有用户需求：
- [非开发规范、系统提示相关的用户需求，需要记录关键的信息和链接，防止后续完全遗忘]
- [...]

7. 待处理的任务列表：
- [任务 1]
- [任务 2]
- [...]

8.当前工作：
[当前工作的详细描述]

9. 可选的下一步：
[可选的下一步行动]
</compact>

</example>`;

    const compactSourceTurns = this._getCompactSourceTurns();
    const bestCompactRecord = await runCompactPipeline({
      strategies,
      turns: compactSourceTurns,
      compactRecord: this.compactRecord,
      tokenBudget: COMPACT_HISTORY_TOKEN_BUDGET,
      signal,
      onRetry,
      run: async ({ turns: forkTurns, mask, handoff }) => {
        // fork 继承 compactRecord（由 createFork 联动处理：游标在截取范围内则保留）；
        // compact 任务指令放在 system，覆盖父 Agent 的 system。
        const fork = this.createFork({ tools: [], system: COMPACT_PROMPT, aiRole: FLASH_AI_ROLE, mask, handoff, retry: { maxRetries: 0 }, turnsSlice: { from: "start", count: compactSourceTurns.length }, includeSandboxContext: false });
        if (forkTurns) {
          fork.turns = forkTurns;
          fork.compactRecord = this.compactRecord && forkTurns.some(item => item.id === this.compactRecord!.upToTurnId)
            ? this.compactRecord : null;
        }
        // compact 只压缩选定历史，不注入父 Agent 当前请求的动态上下文。
        (fork as any).options.getAttachmentContextMessages = undefined;
        (fork as any).options.formatUserMessage = undefined;

        // 监听 signal，取消时同步中断 fork
        let abortHandler: (() => void) | undefined;
        if (signal) {
          abortHandler = () => fork.abort();
          signal.addEventListener("abort", abortHandler);
        }

        let lastContent = "";
        fork.events.on("llm:content", ({ content }) => { lastContent = content; });

        // 用长度判断是否真的新增了一条 turn，避免 requestAI 失败时误取快照里的旧 turn
        const forkTurnCountBefore = fork.turns.length;

        let apiOk = true;
        try {
          await fork.requestAI({ message: EXAMPLE_PROMPT });
        } catch (e) {
          apiOk = false;
          console.warn("[Agent] autoCompact requestAI failed:", e);
        } finally {
          if (abortHandler && signal) signal.removeEventListener("abort", abortHandler);
          // 本次 attempt 产生的子 TurnRecord（无论成功/失败都记录）
          const forkTurn = fork.turns.length > forkTurnCountBefore
            ? fork.turns[fork.turns.length - 1]
            : undefined;
          if (forkTurn) {
            onAttempt?.(forkTurn);
          }
          // 清除 fork 引用，释放 turns / events 等资源
          fork.turns = [];
          fork.events.removeAllListeners();
        }

        // 未完成或格式错误均尝试下一策略。
        const compactText = apiOk ? lastContent.match(/<compact>([\s\S]*?)<\/compact>/)?.[1]?.trim() : undefined;
        if (!compactText && apiOk && lastContent) console.warn("[Agent] autoCompact missing/empty <compact> tag");
        return compactText;
      },
    });

    if (bestCompactRecord) {
      if (requirePersistence) {
        if (signal?.aborted) throw new Error("Manual compact aborted");
        await this.historyManager.saveCompact(bestCompactRecord);
        if (signal?.aborted) throw new Error("Manual compact aborted after saving");
        this.compactRecord = bestCompactRecord;
        return true;
      }
      this.compactRecord = bestCompactRecord;

      // 持久化到 History 的独立存储槽
      try {
        await this.historyManager.saveCompact(bestCompactRecord);
      } catch (e) {
        console.warn("[Agent] autoCompact saveCompact failed:", e);
        // 持久化失败不影响内存缓存，继续
      }
      return true;
    }

    return false;
  }
}

function createTurnId(): string {
  return `turn-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * ForkAgent 是 Agent 的子类，用于 fork 出的独立 Agent 实例。
 * 核心差异：requestAI 时默认沿用创建时父 turn 的 LLM 路由，fork 指定的
 * aiRole 覆盖父 turn 的值，请求参数再覆盖这些默认值。
 */
export class ForkAgent extends Agent {
  private readonly defaultLLMOptions: NonNullable<TurnRecord["llmOptions"]>;

  constructor(options: AgentOptions, defaultLLMOptions: NonNullable<TurnRecord["llmOptions"]> = {}) {
    super(options);
    this.defaultLLMOptions = defaultLLMOptions;
  }

  /**
   * 默认沿用 fork 创建时的路由；请求显式指定 provider/model 时把旧的
   * provider/model 配对一起清掉，避免拼出无效组合。
   */
  async requestAI(params: RequestAIOptions): Promise<void> {
    const hasExplicitModelSelection =
      params.providerId !== undefined || params.modelId !== undefined;
    return super.requestAI({
      ...(hasExplicitModelSelection
        ? { aiRole: this.defaultLLMOptions.aiRole }
        : this.defaultLLMOptions),
      ...params,
    });
  }
}
