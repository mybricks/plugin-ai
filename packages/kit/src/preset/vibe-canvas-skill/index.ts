import type { CodeAgentPlugin, CodeAgentPluginInput, Tool } from "../../../../agent/src";
import type { PromptSections } from "../../prompts";
import { buildCanvasExtensionList, type CanvasNodeReader } from "../common/canvas-context";
import identitySection from "./prompts/identitySection.md";
import canvasTypeCreatorSkillMarkdown from "./prompts/canvas-type-creator/SKILL.md";

export const canvasTypeCreatorSkill = {
  name: "canvas-type-creator",
  displayName: "画布类型创建",
  files: [{ path: "SKILL.md", content: canvasTypeCreatorSkillMarkdown }],
};

export function createCanvasSkillsTool(getCanvasNodes: CanvasNodeReader): Tool {
  return {
    name: "get_canvas_skills",
    description: "获取当前可用的扩展画布节点类型、使用时机和对应的 Skill 名称。",
    parameters: { type: "object", properties: {} },
    async execute() {
      const nodes = await getCanvasNodes();
      return { output: nodes ? buildCanvasExtensionList(nodes) : "（画布节点列表不可用）" };
    },
  };
}

export function createVibeCanvasSkillCanvasPlugin(getCanvasNodes: CanvasNodeReader): CodeAgentPlugin {
  return {
    name: "vibe-canvas-skill-context",
    skills: [canvasTypeCreatorSkill],
    tools: [createCanvasSkillsTool(getCanvasNodes)],
  };
}

interface VibeCanvasSkillAgentOptionBuilderOptions {
  key: string;
  getCanvasNodes: CanvasNodeReader;
  plugins?: CodeAgentPluginInput[];
}

type VibeCanvasSkillAgentOptionBuilderResult<T extends VibeCanvasSkillAgentOptionBuilderOptions> =
  Omit<T, "getCanvasNodes" | "promptSections" | "plugins"> & {
    promptSections: PromptSections;
    plugins: CodeAgentPluginInput[];
  };

/** 组装画布技能预设，同时保留宿主提供的其他 PluginAI 配置。 */
export function vibeCanvasSkillAgentOptionBuilder<T extends VibeCanvasSkillAgentOptionBuilderOptions>(
  options: T,
): VibeCanvasSkillAgentOptionBuilderResult<T> {
  const { getCanvasNodes, plugins, ...restOptions } = options;
  return {
    ...restOptions,
    promptSections: createVibeCanvasSkillPromptSections(),
    plugins: [createVibeCanvasSkillCanvasPlugin(getCanvasNodes), ...(plugins ?? [])],
  } as VibeCanvasSkillAgentOptionBuilderResult<T>;
}
export function createVibeCanvasSkillPromptSections(): PromptSections {
  return {
    agent: {
      identitySection: identitySection.trim(),
      usingToolsSection: "",
    },
    developeGuide: { firstOfAll: "", canvasNodeShowType: "tool" },
  };
}
