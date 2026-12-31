import type { AgentSandboxCommandProxy } from "./index";
import { getProxyCommand } from "./helpers/request";

/** Minimal echo implementation for file-backed sandboxes. */
export function createEchoCommandProxy(): AgentSandboxCommandProxy {
  return {
    command: "echo",
    async execute(request) {
      const args = getProxyCommand(request)?.args ?? [];
      const noNewline = args[0] === "-n";
      return { stdout: `${args.slice(noNewline ? 1 : 0).join(" ")}${noNewline ? "" : "\n"}`, exitCode: 0 };
    },
  };
}
