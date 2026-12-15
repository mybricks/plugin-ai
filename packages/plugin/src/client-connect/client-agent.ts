import { CodeAgent, type CodeAgentOptions } from "../../../agent/src";
import { callMcpPanel } from "./mcp-bridge";

type ToastType = "success" | "error" | "info";

const TOAST_ROOT_ID = "__myflicker_plugin_ai_toast__";

function getToastRoot(): HTMLElement | null {
  if (typeof document === "undefined" || !document.body) return null;
  let root = document.getElementById(TOAST_ROOT_ID);
  if (!root) {
    root = document.createElement("div");
    root.id = TOAST_ROOT_ID;
    root.style.cssText = [
      "position:fixed",
      "top:24px",
      "left:50%",
      "transform:translateX(-50%)",
      "display:flex",
      "flex-direction:column",
      "align-items:center",
      "gap:8px",
      "z-index:2147483647",
      "pointer-events:none",
    ].join(";");
    document.body.appendChild(root);
  }
  return root;
}

/** Lightweight toast mounted into document.body, independent of host popup containers. */
function showPluginToast(content: string, type: ToastType = "info", duration = 3000): void {
  const root = getToastRoot();
  if (!root) return;

  const background = type === "success" ? "#52c41a" : type === "error" ? "#ff4d4f" : "#1677ff";
  const toast = document.createElement("div");
  toast.textContent = content;
  toast.style.cssText = [
    "pointer-events:auto",
    "max-width:420px",
    "padding:10px 16px",
    "border-radius:8px",
    "color:#fff",
    "font-size:14px",
    "line-height:1.4",
    `background:${background}`,
    "box-shadow:0 3px 12px rgba(0,0,0,0.15)",
    "opacity:0",
    "transform:translateY(-6px)",
    "transition:opacity .2s ease, transform .2s ease",
  ].join(";");
  root.appendChild(toast);

  requestAnimationFrame(() => {
    toast.style.opacity = "1";
    toast.style.transform = "translateY(0)";
  });

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-6px)";
    setTimeout(() => {
      toast.remove();
      if (root.childElementCount === 0) root.remove();
    }, 200);
  }, duration);
}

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

/** Send to an MCP conversation when available, otherwise copy for an external conversation. */
export async function clientAgentRequest(params: Parameters<CodeAgent["requestAI"]>[0]): Promise<void> {
  let text = params.modelMessage ?? params.message;
  if (typeof text !== "string" || !text.trim()) return;
  if (Array.isArray(params.meta?.chips)) {
    text = text.replace(/^<user_query>\n([\s\S]*?)\n<\/user_query>(?=\n|$)/, "$1");
  }
  try {
    const result = await callMcpPanel("sendMessage", { role: "user", content: [{ type: "text", text }] });
    if (!result.available) {
      await copyText(text);
      showPluginToast("提示词已复制，请粘贴到对话中", "success");
    }
  } catch (error) {
    showPluginToast(error instanceof Error ? error.message : "发送失败，请重试", "error");
    throw error;
  }
}

/** Append text to the Codex composer without starting a turn. */
export async function clientAgentAppend(params: { message: string; meta?: Record<string, any>; attachments?: unknown[] }): Promise<boolean> {
  if (params.attachments?.length) throw new Error("暂不支持将附件追加到 Codex 输入框");
  const text = params.message;
  if (!text.trim()) return true;
  const result = await callMcpPanel("sendMessage", {
    role: "user",
    content: [{ type: "text", text }],
    _meta: { "openai/message": { target: "active", send: false } },
  });
  return result.available;
}

export function showClientAgentError(error: unknown): void {
  showPluginToast(error instanceof Error ? error.message : "追加失败，请重试", "error");
}

/** Agent used by the client connection to forward prompts to the host. */
export function createClientAgent(options: CodeAgentOptions): CodeAgent {
  return new class extends CodeAgent {
    override async requestAI(params: Parameters<CodeAgent["requestAI"]>[0]): Promise<void> {
      await clientAgentRequest(params);
    }
  }({ ...options, disabledModes: ["plan", "ask"] });
}
