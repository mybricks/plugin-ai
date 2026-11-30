import type { AgentSandboxFiles } from "../files";
import type { AgentSandboxCommandProxy } from "./index";
import { getProxyCommand } from "./helpers/request";
import { createFileSystem, execMv } from "./helpers/file-access";

export function createMvCommandProxy(files: AgentSandboxFiles): AgentSandboxCommandProxy {
  return {
    command: "mv",
    async execute(request, _next, options) {
      const fileSystem = createFileSystem(files, options?.signal);
      const result = await execMv(getProxyCommand(request)?.args ?? [], fileSystem);
      return { stdout: result.stdout, exitCode: result.exitCode };
    },
  };
}
