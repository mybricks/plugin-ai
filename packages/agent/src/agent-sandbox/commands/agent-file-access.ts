import { DEFAULT_CONFIG_DIR_NAME, getAgentMdPath, getSkillsDir } from "../../code-agent/config-dir";
import type { AgentSandboxFiles } from "../files";
import { createFileSystem } from "./helpers/file-access";
import type { BashFileAccess } from "./index";

const SKILL_LISTING_NOTICE =
  "Skills are not listed here. Discover them in the prompt or through the available tools. " +
  "To read skill files, use only use_skill to load the skill and read_file to read a specific file.";

/** Apply the agent's directory presentation rules to the Bash listing. */
export function createAgentFileAccess(
  files: AgentSandboxFiles,
  configDirName = DEFAULT_CONFIG_DIR_NAME,
  hasSkills?: () => boolean,
): BashFileAccess {
  const skillsPath = getSkillsDir(configDirName);
  const rulesPath = getAgentMdPath(configDirName);
  return {
    async list(signal) {
      const entries = (await createFileSystem(files, signal).findEntries()).map(entry => ({
        ...entry,
        path: entry.path.replace(/^\.\//, "").replace(/^\/+/, ""),
      }));
      const visible = entries.filter(entry => entry.path !== rulesPath && !entry.path.startsWith(skillsPath));
      if (entries.some(entry => entry.path === rulesPath)) {
        visible.push({ path: configDirName, type: "directory" });
      }
      if (hasSkills?.() || entries.some(entry => entry.path.startsWith(skillsPath))) {
        return {
          entries: [...visible, { path: skillsPath, type: "directory", collapsed: true }],
          notices: [{ path: skillsPath, message: SKILL_LISTING_NOTICE }],
        };
      }
      return { entries: visible, notices: [] };
    },
  };
}
