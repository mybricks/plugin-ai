import { buildRequestMessages, type RequestMessagesInput } from "./message-pipeline";
import { attachmentToMessagePart, type Message } from "./types";
import type { ToolDescriptor } from "./types/request";

const BASE64_DATA_URL = /^data:[^,]*;base64,/i;
const DATA_URL_TOKENS = 2_000;
const MEDIA_TYPES = new Set(["image", "image_url", "file", "pdf"]);

/** 单段文本的 token 估算：ASCII 约 4 字符/token，非 ASCII 约 1.5 字符/token。 */
export function estimateTextTokens(text: string): number {
  if (text.startsWith("data:") && BASE64_DATA_URL.test(text)) return DATA_URL_TOKENS;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) nonAscii++;
  return Math.ceil((text.length - nonAscii) / 4 + nonAscii / 1.5);
}

/** 只计算消息中可发送的文本和多模态内容，不把结构字段当作正文。 */
function estimateContent(content: Message["content"]): number {
  if (typeof content === "string") return estimateTextTokens(content);
  if (!Array.isArray(content)) return 0;
  return content.reduce((total, part) => {
    if (!part || typeof part !== "object") return total;
    if (MEDIA_TYPES.has(part.type)) return total + DATA_URL_TOKENS;
    return total + (part.type === "text" && typeof part.text === "string" ? estimateTextTokens(part.text) : 0);
  }, 0);
}

/** 粗略估算请求的 token 数；不是 provider 的精确 token 计数。 */
export function estimateContextTokens(messages: Message[], tools: ToolDescriptor[]): number {
  const toolTokens = tools.length ? estimateTextTokens(JSON.stringify(tools)) : 0;
  return messages.reduce((sum, message) => {
    let tokens = estimateContent(message.content) + 4;
    if (message.reasoning_content) tokens += estimateTextTokens(message.reasoning_content);
    for (const call of message.tool_calls ?? []) {
      tokens += estimateTextTokens(call.function.name) + estimateTextTokens(call.function.arguments);
    }
    for (const attachment of message.attachments ?? []) {
      if (attachment?.content || attachment?.url) tokens += estimateContent([attachmentToMessagePart(attachment)]);
    }
    return sum + tokens;
  }, toolTokens);
}

/** 首轮失败后，仅统计经 mask、handoff、compact 处理的历史。 */
export function estimateVisibleHistory(input: RequestMessagesInput): number {
  const history = buildRequestMessages({
    ...input,
    options: { ...input.options, system: undefined },
    snapshot: { ...input.snapshot, stableContextMessages: [], attachmentContextMessage: null },
    params: { ...input.params, message: "", attachments: undefined },
    tail: [],
  }).messages;
  return estimateContextTokens(history, []);
}
