import type { Tool, ToolExecutionContext } from "../../types";
import { BEAUTIFY_CHANGE_TOOL_NAME } from "../beautify-change";

/**
 * 创建「需求确认」工具（ask-questions 同款 waitUIRender 模式）。
 * 需求智能体生成/修订需求文档后调用（需求未确认阶段）：通知宿主重拉中心区文档 → 对话流渲染确认按钮 →
 * 阻塞等待用户点击；点击后用户确认文案作为工具结果返回，AI 继续开发。阶段判断由智能体自行查询。
 */
export const BEAUTIFY_CONFIRM_TOOL_NAME = "beautify-confirm";

/** 用户点击确认/取消按钮后回填给 AI 的文案（渲染层与本工具共享，保证语义一致） */
export const BEAUTIFY_CONFIRM_MESSAGE = "需求已确认，开始开发";
export const BEAUTIFY_CANCEL_MESSAGE = "用户取消了本次需求确认，暂不开始开发";

const REVISION_PREFIX = "用户暂不开始开发，要求修改需求：「";

/** 用「」包住用户原话：历史记录即使带外层包装，也能准确取回 */
export function formatBeautifyRevision(text: string): string {
  return `${REVISION_PREFIX}${text}」`;
}

/** 从工具结果里取回用户的修改意见；不是修改请求则返回 null */
export function parseBeautifyRevision(output: string): string | null {
  const start = output.indexOf(REVISION_PREFIX);
  const end = output.lastIndexOf("」");
  return start < 0 || end < start ? null : output.slice(start + REVISION_PREFIX.length, end);
}

export interface BeautifyConfirmCallbacks {
  /** 需求文档就绪：宿主重拉中心区文档（引擎侧已有该事件监听）。 */
  onBeautifyDocReady?: () => void;
  /** 用户点了确认：宿主切到预览视图。 */
  onBeautifyConfirmed?: () => void;
}

export function createBeautifyConfirmTool(callbacks: BeautifyConfirmCallbacks): Tool {
  return {
    name: BEAUTIFY_CONFIRM_TOOL_NAME,
    description: `当需求尚未确认（仍在需求阶段）时调用本工具，在对话流中向用户展示「需求确认」卡片并阻塞等待用户操作。
需求已确认并进入开发阶段后不要再调用本工具（当前处于什么阶段由你自行查询判断）。用户操作后本工具返回确认、取消或修改意见。
若返回的是修改需求的意见：按意见修改需求文档，改完调用 ${BEAUTIFY_CHANGE_TOOL_NAME}，再次调用本工具请用户确认。`,
    parameters: { type: "object", properties: {} },
    async execute(_params: any, ctx?: ToolExecutionContext) {
      // 文档已出：通知宿主重拉中心区文档；刷新失败只记日志，不阻断确认按钮展示。
      try {
        callbacks.onBeautifyDocReady?.();
      } catch (error) {
        console.error("[plugin-ai] onBeautifyDocReady callback failed:", error);
      }
      if (!ctx?.waitUIRender) {
        return { output: "错误：当前工具上下文不支持等待 UI 回传。" };
      }
      const confirmed = await ctx.waitUIRender<string>();
      // 本轮中止时拿到 null：告知 AI 用户尚未确认
      if (confirmed === null) {
        return { output: "用户尚未点击确认按钮。" };
      }
      if (confirmed === BEAUTIFY_CONFIRM_MESSAGE) {
        try {
          callbacks.onBeautifyConfirmed?.();
        } catch (error) {
          console.error("[plugin-ai] onBeautifyConfirmed callback failed:", error);
        }
      }
      return { output: confirmed };
    },
  };
}
