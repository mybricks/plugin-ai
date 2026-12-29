import type { PromptSections } from "../../prompts";
import identitySection from "./prompts/identitySection.md";
import canvasTypeCreatorSkillMarkdown from "./prompts/canvas-type-creator/SKILL.md";

export const canvasTypeCreatorSkill = {
  name: "canvas-type-creator",
  displayName: "画布类型创建",
  files: [{ path: "SKILL.md", content: canvasTypeCreatorSkillMarkdown }],
};

export function createVibeCanvasSkillPromptSections(): PromptSections {
  return {
    agent: {
      identitySection: identitySection.trim(),
      usingToolsSection: "",
    },
    developeGuide: { firstOfAll: "" },
  };
}
