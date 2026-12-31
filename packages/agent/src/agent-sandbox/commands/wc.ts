import type { AgentSandboxFiles } from "../files";
import type { AgentSandboxCommandProxy } from "./index";
import { createFileSystem } from "./helpers/file-access";
import { getProxyCommand } from "./helpers/request";

const counters = {
  l: (content: string) => content.match(/\n/g)?.length ?? 0,
  w: (content: string) => content.match(/\S+/g)?.length ?? 0,
  m: (content: string) => Array.from(content).length,
  c: (content: string) => new TextEncoder().encode(content).length,
};
type Count = keyof typeof counters;
const countOrder: Count[] = ["l", "w", "m", "c"];
const longOptions = new Map([
  ["--lines", "l"],
  ["--words", "w"],
  ["--chars", "m"],
  ["--bytes", "c"],
]);

export function createWcCommandProxy(files: AgentSandboxFiles): AgentSandboxCommandProxy {
  return {
    command: "wc",
    async execute(request, _next, options) {
      const args = getProxyCommand(request)?.args ?? [];
      const counts = new Set<string>();
      const paths: string[] = [];
      let parseOptions = true;
      for (const arg of args) {
        if (parseOptions && arg === "--") {
          parseOptions = false;
        } else if (parseOptions && arg.startsWith("-") && arg !== "-") {
          const flags = arg.startsWith("--") ? longOptions.get(arg) : arg.slice(1);
          if (!flags || /[^lwmc]/.test(flags)) {
            return { stdout: "", stderr: `wc: unsupported option '${arg}'`, exitCode: 1 };
          }
          for (const flag of flags) counts.add(flag);
        } else {
          paths.push(arg);
        }
      }
      if (!paths.length || paths.includes("-")) {
        return { stdout: "", stderr: "wc: specify a file path; standard input is not supported", exitCode: 1 };
      }

      const columns = counts.size ? countOrder.filter(count => counts.has(count)) : ["l", "w", "c"] as const;
      const fileSystem = createFileSystem(files, options?.signal);
      const rows: Array<{ path: string; values: number[] }> = [];
      const errors: string[] = [];
      const totals = columns.map(() => 0);
      for (const path of paths) {
        const file = await fileSystem.read(path.replace(/^\.\//, "").replace(/^\/+/, ""));
        if (!file) {
          errors.push(`wc: '${path}': No such file or directory`);
          continue;
        }
        const values = columns.map((count, index) => {
          const value = counters[count](file.content);
          totals[index] += value;
          return value;
        });
        rows.push({ path, values });
      }
      if (paths.length > 1 && rows.length) rows.push({ path: "total", values: totals });
      return {
        stdout: rows.map(({ path, values }) => `${values.join(" ")} ${path}\n`).join(""),
        ...(errors.length ? { stderr: errors.join("\n") } : {}),
        exitCode: errors.length ? 1 : 0,
      };
    },
  };
}
