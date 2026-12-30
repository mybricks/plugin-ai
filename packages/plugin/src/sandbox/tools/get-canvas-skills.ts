import type { Tool } from "../../../../agent/src";
import { buildCanvasExtensionList } from "../../../../kit/src/preset/common/canvas-context";
import type { Designer } from "../types";
import type { PromptSections } from "../../../../kit/src/prompts";

export function getCanvasSkillsTools(designer: Designer | undefined, promptSections: PromptSections | undefined): Tool[] {
  return promptSections?.developeGuide?.canvasNodeShowType === "tool" && designer?.getMultiCanvasesList
    ? [createCanvasSkillsTool({ current: designer })]
    : [];
}

export function createCanvasSkillsTool(designerRef: { current: Designer | undefined }): Tool {
  return {
    name: "get_canvas_skills",
    description: "获取当前可用的扩展画布节点类型、使用时机和对应的 Skill 名称。",
    parameters: { type: "object", properties: {} },
    async execute() {
      const designer = designerRef.current;
      if (!designer?.getMultiCanvasesList) return { output: "（画布节点列表不可用）" };
      const nodes = await designer.getMultiCanvasesList();
      return { output: buildCanvasExtensionList(nodes) };
    },
  };
}
