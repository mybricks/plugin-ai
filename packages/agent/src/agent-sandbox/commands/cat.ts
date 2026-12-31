import type { AgentSandboxFiles } from "../files";
import type { AgentSandboxCommandProxy } from "./index";
import { createFileSystem } from "./helpers/file-access";
import { getProxyCommand } from "./helpers/request";

export function createCatCommandProxy(files: AgentSandboxFiles): AgentSandboxCommandProxy {
  return {
    command: "cat",
    async execute(request, _next, options) {
      const args = getProxyCommand(request)?.args ?? [];
      const paths: string[] = [];
      let parseOptions = true;
      let numberAll = false;
      let numberNonblank = false;
      let squeezeBlank = false;
      for (const arg of args) {
        if (parseOptions && arg === "--") {
          parseOptions = false;
        } else if (parseOptions && arg.startsWith("-") && arg !== "-") {
          const flags = {
            "--number": "n",
            "--number-nonblank": "b",
            "--squeeze-blank": "s",
          } as const;
          const value = arg.startsWith("--") ? flags[arg as keyof typeof flags] : arg.slice(1);
          if (!value || /[^nbs]/.test(value)) {
            return { stdout: "", stderr: `cat: unsupported option '${arg}'`, exitCode: 1 };
          }
          numberAll ||= value.includes("n");
          numberNonblank ||= value.includes("b");
          squeezeBlank ||= value.includes("s");
        } else {
          paths.push(arg);
        }
      }
      if (!paths.length || paths.includes("-")) {
        return { stdout: "", stderr: "cat: specify a file path; standard input is not supported", exitCode: 1 };
      }

      const fileSystem = createFileSystem(files, options?.signal);
      const contents: string[] = [];
      const errors: string[] = [];
      for (const path of paths) {
        const file = await fileSystem.read(path.replace(/^\.\//, "").replace(/^\/+/, ""));
        if (file) contents.push(file.content);
        else errors.push(`cat: '${path}': No such file or directory`);
      }
      let stdout = contents.join("");
      if (numberAll || numberNonblank || squeezeBlank) {
        let lineNumber = 0;
        let previousBlank = false;
        stdout = (stdout.match(/[^\n]*\n|[^\n]+$/g) ?? []).flatMap(line => {
          const blank = line === "\n";
          const skip = squeezeBlank && blank && previousBlank;
          previousBlank = blank;
          if (skip) return [];
          const numberLine = numberNonblank ? !blank : numberAll;
          return numberLine ? `${String(++lineNumber).padStart(6)}\t${line}` : line;
        }).join("");
      }
      return {
        stdout,
        ...(errors.length ? { stderr: errors.join("\n") } : {}),
        exitCode: errors.length ? 1 : 0,
      };
    },
  };
}
