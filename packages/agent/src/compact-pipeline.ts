import type { AgentOptions, CompactRecord, TurnRecord } from "./types";
import { turnsToMessages } from "./types";
import { computeHandoffTurnIds, type HandoffOptions } from "./handoff";
import { estimateContextTokens, estimateTextTokens } from "./token-estimation";

export type CompactStrategy = "full" | "mask" | "handoff" | "trim";

/** 一次压缩尝试使用的历史视图。 */
interface CompactAttempt {
  /** 需要替换 fork 历史时才传入；否则沿用 fork 的原始历史。 */
  turns?: TurnRecord[];
  mask: AgentOptions["mask"];
  /** 是否用 turn.handoff 摘要替换历史轮次。 */
  handoff: HandoffOptions | false;
}

interface CompactPipelineInput {
  strategies: ReadonlySet<CompactStrategy>;
  turns: TurnRecord[];
  compactRecord: CompactRecord | null;
  tokenBudget: number;
  signal?: AbortSignal;
  onRetry?: (attempt: number) => void;
  run: (attempt: CompactAttempt) => Promise<string | undefined>;
}

interface TextField {
  get: () => string;
  set: (text: string) => void;
}

const TRIMMED_PLACEHOLDER = "\n[历史内容已裁剪]\n";

/** compact 游标在 turns 中的下标；无游标时返回 -1。 */
function findCompactBoundary(turns: TurnRecord[], compactRecord: CompactRecord | null): number {
  if (!compactRecord) return -1;
  return turns.findIndex(turn => turn.id === compactRecord.upToTurnId);
}

/** 游标之后可参与裁剪的 turn（未被删除或重试）。 */
function trimmableTurns(turns: TurnRecord[], boundary: number): TurnRecord[] {
  return turns.slice(boundary + 1).filter(turn => !turn.deleted && !turn.retried);
}

/** 深拷贝会被裁剪改写的字段，避免污染调用方的原始历史记录。 */
function cloneTurns(turns: TurnRecord[]): TurnRecord[] {
  return turns.map(turn => ({
    ...turn,
    iterations: turn.iterations.map(iter => {
      if ("type" in iter) return { ...iter };
      return {
        ...iter,
        toolCalls: iter.toolCalls.map(call => ({ ...call, ...(call.result ? { result: { ...call.result } } : {}) })),
      };
    }),
  }));
}

/** 收集会被写进请求的全部文本字段，供裁剪层按需收缩。 */
function collectTextFields(turns: TurnRecord[]): TextField[] {
  const fields: TextField[] = [];
  for (const turn of turns) {
    if (turn.deleted || turn.retried) continue;
    fields.push({ get: () => turn.userFormattedText ?? turn.userText, set: text => { turn.userFormattedText = text; } });
    for (const iter of turn.iterations) {
      if ("type" in iter) continue;
      fields.push({ get: () => iter.content, set: text => { iter.content = text; } });
      if (iter.thinkingContent) fields.push({ get: () => iter.thinkingContent ?? "", set: text => { iter.thinkingContent = text; } });
      for (const call of iter.toolCalls) {
        const result = call.result;
        if (result && typeof result.output === "string") {
          fields.push({ get: () => result.output, set: text => { result.output = text; } });
        }
      }
    }
  }
  return fields;
}

/** 保留首尾、截去中间，避免丢掉开头的问题描述和结尾的结论。 */
function truncateText(text: string, length: number): string {
  if (length >= text.length) return text;
  const head = Math.ceil(length / 2);
  return `${text.slice(0, head)}${TRIMMED_PLACEHOLDER}${text.slice(text.length - (length - head))}`;
}

/** 把单个字段收缩到预算内，返回收缩后的 token 数。二分的是字符长度。 */
function shrinkField(field: TextField, budget: number): number {
  const original = field.get();
  if (!original) return 0;
  const originalTokens = estimateTextTokens(original);
  if (originalTokens <= budget) return originalTokens;

  let bestLength = 0;
  let bestTokens = originalTokens;
  let low = 0;
  let high = original.length;
  while (low <= high) {
    const length = Math.floor((low + high) / 2);
    const tokens = estimateTextTokens(truncateText(original, length));
    if (tokens <= budget) {
      bestLength = length;
      bestTokens = tokens;
      low = length + 1;
    } else {
      high = length - 1;
    }
  }
  field.set(truncateText(original, bestLength));
  return bestTokens;
}

/** 估算该 turns 作为 compact fork 历史时的 token 数。 */
function measureTurns(turns: TurnRecord[], compactRecord: CompactRecord | null): number {
  const summary = compactRecord ? [{ role: "user" as const, content: compactRecord.content }] : [];
  return estimateContextTokens([...summary, ...turnsToMessages(turns, compactRecord)], []);
}

/** 1. 全量：直接使用原始历史，不遮蔽也不替换。 */
function attemptFullHistory(): CompactAttempt {
  return { mask: false, handoff: false };
}

/** 2. mask：强制遮蔽全部工具结果等长内容，历史轮次范围不变。 */
function attemptMaskedHistory(): CompactAttempt {
  // 兜底压缩需要确定能降低 token，因此不继承父 Agent 的 mask 轮次配置。
  return { mask: { maxTurns: 0 }, handoff: false };
}

/** 3. handoff：用历史轮次已有的摘要替换整轮原文。 */
function attemptHandoffHistory(input: CompactPipelineInput): CompactAttempt | undefined {
  // 没有可用摘要时这一档等同全量，跳过以免空转一次请求。
  if (computeHandoffTurnIds(input.turns, { enabled: true }).size === 0) return undefined;
  return { mask: false, handoff: { enabled: true } };
}

/** 4. 截取：在历史副本上按 token 预算裁剪，不启用 handoff。 */
function attemptTrimmedHistory(input: CompactPipelineInput): CompactAttempt | undefined {
  const boundary = findCompactBoundary(input.turns, input.compactRecord);
  const target = input.tokenBudget;
  let turns = cloneTurns(input.turns);
  let tokens = measureTurns(turns, input.compactRecord);

  // 先整轮丢弃最旧的可裁剪 turn，始终保留最近一轮作为上下文。
  while (tokens > target) {
    const removable = trimmableTurns(turns, boundary);
    if (removable.length <= 1) break;
    turns = turns.filter(turn => turn.id !== removable[0].id);
    tokens = measureTurns(turns, input.compactRecord);
  }

  // 整轮裁剪仍不足时，按文本体量从大到小收缩字段；工具调用与结果保持配对。
  const fields = collectTextFields(turns.slice(boundary + 1))
    .map(field => ({ field, tokens: estimateTextTokens(field.get()) }))
    .filter(entry => entry.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);
  for (const { field, tokens: fieldTokens } of fields) {
    if (tokens <= target) break;
    shrinkField(field, fieldTokens - (tokens - target));
    tokens = measureTurns(turns, input.compactRecord);
  }

  if (tokens > target) return undefined;
  if (trimmableTurns(turns, boundary).length === 0) return undefined;
  return { turns, mask: false, handoff: false };
}

/**
 * 依次执行全量 → mask → handoff → 截取四种策略，返回第一个成功产出的摘要。
 * 顺序由下面的调用顺序表达：前一个策略失败才会进入下一个。
 */
export async function runCompactPipeline(input: CompactPipelineInput): Promise<CompactRecord | null> {
  if (input.signal?.aborted) return null;

  const boundary = findCompactBoundary(input.turns, input.compactRecord);
  if (input.turns.length <= boundary + 1) return null;

  const upToTurnId = input.turns[input.turns.length - 1].id;
  const record = (content: string): CompactRecord => ({ upToTurnId, content, createdAt: Date.now() });
  let attempts = 0;

  /** 执行一次策略；被跳过、取消或失败时返回 undefined。 */
  const attempt = async (prepare: (input: CompactPipelineInput) => CompactAttempt | undefined): Promise<string | undefined> => {
    if (input.signal?.aborted) return undefined;
    const prepared = prepare(input);
    if (!prepared) return undefined;
    const previous = attempts++;
    if (previous > 0) input.onRetry?.(previous);
    const content = await input.run(prepared);
    return input.signal?.aborted ? undefined : content;
  };

  // 1. 全量历史：历史本身装得下时优先保留全部内容。
  if (input.strategies.has("full")) {
    const content = await attempt(attemptFullHistory);
    if (content) return record(content);
  }

  // 2. mask 历史：遮蔽工具结果等长内容后再压缩。
  if (input.strategies.has("mask")) {
    const content = await attempt(attemptMaskedHistory);
    if (content) return record(content);
  }

  // 3. handoff 历史：用已有摘要替换历史轮次后再压缩。
  if (input.strategies.has("handoff")) {
    const content = await attempt(attemptHandoffHistory);
    if (content) return record(content);
  }

  // 4. 截取历史：按 token 预算裁掉最旧的历史后压缩。
  if (input.strategies.has("trim")) {
    const content = await attempt(attemptTrimmedHistory);
    if (content) return record(content);
  }

  return null;
}
