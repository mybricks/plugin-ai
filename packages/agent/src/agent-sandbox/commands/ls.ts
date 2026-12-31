import type { AgentSandboxFiles } from "../files";
import type { AgentSandboxCommandProxy, BashFileAccess } from "./index";
import { getProxyCommand } from "./helpers/request";
import { createFileSystem, execLs } from "./helpers/file-access";

export function createLsCommandProxy(files: AgentSandboxFiles, defaultFileAccess?: BashFileAccess): AgentSandboxCommandProxy {
  return {
    command: "ls",
    async execute(request, _next, options) {
      const fileSystem = createFileSystem(files, options?.signal);
      const fileAccess = defaultFileAccess && (options?.fileAccess ?? defaultFileAccess);
      return execLs(getProxyCommand(request)?.args ?? [], fileSystem, fileAccess, options?.signal);
    },
  };
}
