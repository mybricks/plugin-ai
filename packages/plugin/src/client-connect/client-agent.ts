import { message } from "antd";
import { CodeAgent, type CodeAgentOptions } from "../../../agent/src";

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* Try the browser fallback. */ }
  }
  const input = document.createElement("textarea");
  input.value = text;
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.appendChild(input);
  try {
    input.select();
    if (!document.execCommand("copy")) throw new Error("浏览器拒绝复制");
  } finally { input.remove(); }
}

/** Copy a request for use in an external conversation. */
export async function clientAgentRequest(params: Parameters<CodeAgent["requestAI"]>[0]): Promise<void> {
  let text = params.modelMessage ?? params.message;
  if (typeof text !== "string" || !text.trim()) return;
  if (Array.isArray(params.meta?.chips)) {
    text = text.replace(/^<user_query>\n([\s\S]*?)\n<\/user_query>(?=\n|$)/, "$1");
  }
  try {
    await copyText(text);
    void message.success("提示词已复制，请粘贴到对话中");
  } catch (error) {
    void message.error("复制失败，请检查浏览器剪贴板权限");
    throw error;
  }
}

/** Agent used by the client connection to forward prompts via the clipboard. */
export function createClientAgent(options: CodeAgentOptions): CodeAgent {
  return new class extends CodeAgent {
    override async requestAI(params: Parameters<CodeAgent["requestAI"]>[0]): Promise<void> {
      await clientAgentRequest(params);
    }
  }({ ...options, disabledModes: ["plan", "ask"] });
}
