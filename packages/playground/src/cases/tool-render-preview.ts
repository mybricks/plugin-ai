import type { TestCase } from "./types";

export const toolRenderPreviewCase: TestCase = {
  id: "tool-render-preview",
  name: "tool-render 预览：初始化需求确认按钮",
  group: "UI 渲染",
  description: "不经过 Agent：直接用假 ToolRecord 渲染「初始化需求确认」卡片（beautify-confirm renderer），演示完整点击交互。",
  expectedBehavior: "pending 静态卡正常；点击「确认需求」走确认中→已确认（按钮禁用）；失败卡行内报错、重试可恢复。",
  initialTurns: [],
  request: async () => {},
  playgroundLayout: "tool-render-preview",
};
