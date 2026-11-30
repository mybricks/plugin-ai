import type { AgentSandboxFiles } from "../files";
import type { AgentSandboxCommandProxy } from "./index";
import { getProxyCommand } from "./helpers/request";
import { createFileSystem, execRm } from "./helpers/file-access";

export function createRmCommandProxy(files: AgentSandboxFiles): AgentSandboxCommandProxy {
  return {
    command: "rm",
    async execute(request, _next, options) {
      const fileSystem = createFileSystem(files, options?.signal);
      const result = await execRm(getProxyCommand(request)?.args ?? [], fileSystem);
      return { stdout: result.stdout, exitCode: result.exitCode };
    },
  };
}
