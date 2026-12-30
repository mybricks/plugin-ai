import type { CodeAgentPlugin, CodeAgentPluginInput } from "../../../../agent/src";
import type { PromptSections } from "../../prompts";
import { buildReactPromptSections, resolveGenerationOptions } from "../vibe-requirement";
import identitySection from "./prompts/identitySection.md";
import projectSection from "./prompts/projectSection.md";
import canvasTypeCreatorSkillMarkdown from "./prompts/canvas-type-creator/SKILL.md";

export const canvasTypeCreatorSkill = {
  name: "canvas-type-creator",
  displayName: "画布类型创建",
  files: [{ path: "SKILL.md", content: canvasTypeCreatorSkillMarkdown }],
};

export function createVibeCanvasSkillCanvasPlugin(): CodeAgentPlugin {
  return {
    name: "vibe-canvas-skill-context",
    skills: [canvasTypeCreatorSkill],
  };
}

interface VibeCanvasSkillAgentOptionBuilderOptions {
  key: string;
  plugins?: CodeAgentPluginInput[];
}

type VibeCanvasSkillAgentOptionBuilderResult<T extends VibeCanvasSkillAgentOptionBuilderOptions> =
  Omit<T, "promptSections" | "plugins"> & {
    promptSections: PromptSections;
    plugins: CodeAgentPluginInput[];
  };

/** 组装画布技能预设，同时保留宿主提供的其他 PluginAI 配置。 */
export function vibeCanvasSkillAgentOptionBuilder<T extends VibeCanvasSkillAgentOptionBuilderOptions>(
  options: T,
): VibeCanvasSkillAgentOptionBuilderResult<T> {
  const { plugins, ...restOptions } = options;
  return {
    ...restOptions,
    promptSections: createVibeCanvasSkillPromptSections(),
    plugins: [createVibeCanvasSkillCanvasPlugin(), ...(plugins ?? [])],
  } as VibeCanvasSkillAgentOptionBuilderResult<T>;
}
export function createVibeCanvasSkillPromptSections(): PromptSections {
  const prototypeSections = buildReactPromptSections(resolveGenerationOptions().code);
  return {
    agent: {
      identitySection: identitySection.trim(),
      projectSection: projectSection.trim(),
      usingToolsSection: "",
    },
    developeGuide: { ...prototypeSections.developeGuide, canvasNodeShowType: "tool" },
    documentGuide: prototypeSections.documentGuide,
  };
}
