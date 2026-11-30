import type { AgentSandboxFiles } from "../files";
import type { AgentSandboxCommandProxy } from "./index";
import { getProxyCommand } from "./helpers/request";
import { createFileSystem, execTouch } from "./helpers/file-access";

export function createTouchCommandProxy(files: AgentSandboxFiles): AgentSandboxCommandProxy {
  return {
    command: "touch",
    async execute(request, _next, options) {
      const fileSystem = createFileSystem(files, options?.signal);
      const result = await execTouch(getProxyCommand(request)?.args ?? [], fileSystem);
      return { stdout: result.stdout, exitCode: result.exitCode };
    },
  };
}
