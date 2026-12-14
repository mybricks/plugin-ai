import type { CodeAgentPlugin } from "../../../../agent/src";
import promptTemplate from "./promptTemplate.md";
import skill from "./SKILL.md";

export function createGeneratePageStatesPlugin(): CodeAgentPlugin {
  return {
    name: "generate-page-states",
    promptTemplates: [
      {
        name: "generate-page-states",
        files: [
          { path: "PROMPT.md", content: promptTemplate },
          {
            path: "PROMPT.en.md",
            content: `---
displayName: Simulate canvas states
description: Add design-time display mock data and interaction scenarios for the current page/popup canvas or selection
---`,
          },
        ],
      },
    ],
    skills: [
      {
        name: "generate-page-states",
        displayName: "模拟画布状态",
        files: [
          { path: "SKILL.md", content: skill },
          {
            path: "SKILL.en.md",
            content: `---\ndisplayName: Simulate canvas states\ndescription: Use when users request design-time page/popup canvas or selection states, or add, remove, or update mock scenarios; maintain display overrides and scenario YAML\n---`,
          },
        ],
      },
    ],
  };
}
