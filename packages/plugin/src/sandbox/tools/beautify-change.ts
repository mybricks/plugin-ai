import type { Tool } from "../../../../agent/src";

/**
 * 创建「需求变化」工具。
 * AI 修订/变更需求文档时调用：通知宿主刷新接口文档。
 * 回调由宿主注入，本工具只透传，不感知刷新细节；当前调试期宿主 console.log。
 */
export const BEAUTIFY_CHANGE_TOOL_NAME = "beautify-change";

export interface BeautifyChangeCallbacks {
  /** 需求发生变化：宿主刷新接口文档（调试期 console.log，后续接刷新接口）。 */
  onBeautifyChange?: () => void;
}

export function createBeautifyChangeTool(callbacks: BeautifyChangeCallbacks): Tool {
  return {
    name: BEAUTIFY_CHANGE_TOOL_NAME,
    description: `当你对需求文档做出了任何修改、补充或修订后，调用此工具通知宿主需求已变化。
宿主会据此刷新接口文档。注意：仅在需求文档内容发生变化后调用，只读浏览无需调用。`,
    parameters: { type: "object", properties: {} },
    async execute(_params: any) {
      console.log('=======beautify-change')
      // 变更通知：失败只记日志，不阻断工具返回（刷新失败不应影响对话流）。
      try {
        callbacks.onBeautifyChange?.();
      } catch (error) {
        console.error("[plugin-ai] onBeautifyChange callback failed:", error);
      }
      return { output: "已通知宿主需求发生变化，宿主将刷新接口文档。" };
    },
  };
}
