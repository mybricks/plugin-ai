import type { AgentSandboxFiles } from "../files";
import type { AgentSandboxCommandProxy, AgentSandboxGrepInput, AgentSandboxGrepMatch, AgentSandboxGrepResult } from "./index";
import { isStructuredCommandRequest, type CommandRequest } from "./helpers/request";
import { createFileSystem } from "./helpers/file-access";
import { checkCommandAbort } from "./helpers/cancellation";
import { normalizeConfigDirName } from "../../code-agent/config-dir";

function matchGlob(glob: string, path: string): boolean {
  const value = glob.includes("/") ? path : path.split("/").pop() ?? path;
  // Keep alternatives in one expression so pagination and counts apply to the union.
  function toRegex(pattern: string): string {
    let result = "";
    for (let i = 0; i < pattern.length; i++) {
      if (pattern[i] === "{") {
        let depth = 0;
        let start = i + 1;
        const alternatives: string[] = [];
        let end = -1;
        for (let j = i + 1; j < pattern.length; j++) {
          if (pattern[j] === "{") depth++;
          else if (pattern[j] === "}" && depth > 0) depth--;
          else if (pattern[j] === "}") { end = j; alternatives.push(pattern.slice(start, j)); break; }
          else if (pattern[j] === "," && depth === 0) { alternatives.push(pattern.slice(start, j)); start = j + 1; }
        }
        if (end !== -1 && alternatives.length > 1) {
          result += `(?:${alternatives.map(toRegex).join("|")})`;
          i = end;
          continue;
        }
      }
      if (pattern.slice(i, i + 3) === "**/") { result += "(?:.*/)?"; i += 2; }
      else if (pattern[i] === "*") result += ".*";
      else if (pattern[i] === "?") result += ".";
      else result += pattern[i].replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
    return result;
  }
  return new RegExp(`^${toRegex(glob)}$`).test(value);
}

function getGrepInput(request: CommandRequest): Partial<AgentSandboxGrepInput> | undefined {
  return isStructuredCommandRequest(request)
    ? request.input as Partial<AgentSandboxGrepInput> | undefined
    : undefined;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function normalizePath(path: string): string {
  return path.replace(/^\.\//, "");
}

type CollectedGrepMatch = { lines: Array<{ lineNumber: number; content: string }>; count: number };

function createStructuredResult(
  input: AgentSandboxGrepInput,
  grouped: Map<string, CollectedGrepMatch>,
): AgentSandboxGrepResult {
  const allMatches = [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([path, match]) => input.outputMode === "content"
      ? { path, lines: match.lines }
      : input.outputMode === "count" ? { path, count: match.count } : { path });
  const offset = input.offset ?? 0;
  const headLimit = input.headLimit ?? 250;
  const matches = allMatches.slice(offset, offset + headLimit);
  return {
    type: "grep",
    pattern: input.pattern,
    outputMode: input.outputMode ?? "files_with_matches",
    matches,
    totalCount: allMatches.length,
    offset,
    returned: matches.length,
    hasMore: offset + headLimit < allMatches.length,
  };
}

function toStructuredResult(input: AgentSandboxGrepInput, stdout: string): AgentSandboxGrepResult {
  const grouped = new Map<string, CollectedGrepMatch>();
  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type !== "match" || typeof event?.data?.path?.text !== "string") continue;
    const path = normalizePath(event.data.path.text);
    const match = grouped.get(path) ?? { lines: [], count: 0 };
    match.count += 1;
    if (typeof event?.data?.line_number === "number" && typeof event?.data?.lines?.text === "string") {
      match.lines.push({
        lineNumber: event.data.line_number,
        content: event.data.lines.text.replace(/\r?\n$/, ""),
      });
    }
    grouped.set(path, match);
  }
  return createStructuredResult(input, grouped);
}

/** Portable fallback for hosts that have grep but not ripgrep. */
function toGrepFallbackStructuredResult(input: AgentSandboxGrepInput, stdout: string): AgentSandboxGrepResult {
  const grouped = new Map<string, CollectedGrepMatch>();
  for (const line of stdout.split(/\r?\n/)) {
    // grep -R -n emits path:line:content. A greedy path capture keeps colons
    // in a path/content unambiguous by anchoring the numeric line field.
    const match = line.match(/^(.+):(\d+):(.*)$/);
    if (!match) continue;
    const path = normalizePath(match[1]);
    if (input.glob && !matchGlob(input.glob, path)) continue;
    const item = grouped.get(path) ?? { lines: [], count: 0 };
    item.count += 1;
    item.lines.push({ lineNumber: Number(match[2]), content: match[3] });
    grouped.set(path, item);
  }
  return createStructuredResult(input, grouped);
}

function isMissingRipgrep(result: { exitCode: number; stderr?: string }): boolean {
  return result.exitCode === 127 && /(?:command not found|not recognized).*\brg\b|\brg\b.*(?:command not found|not recognized)/i.test(result.stderr ?? "");
}

/** Files-backed grep fallback. It is portable but recursively lists the tree. */
export function createFileSystemGrepCommandProxy(
  files: AgentSandboxFiles,
  { readAllAtOnce = false }: { readAllAtOnce?: boolean } = {},
): AgentSandboxCommandProxy {
  const batchSize = readAllAtOnce ? Infinity : 64;
  return {
    command: "grep",
    async execute(request, next, options) {
      if (!isStructuredCommandRequest(request)) return next(request, options);
      const input = getGrepInput(request);
      if (!input || typeof input.pattern !== "string") {
        return { stdout: "grep: structured input is required", exitCode: 2 };
      }
      let regex: RegExp;
      try {
        regex = new RegExp(input.pattern, input.caseInsensitive ? "i" : "");
      } catch {
        return { stdout: `Invalid regex pattern: ${input.pattern}`, exitCode: 2 };
      }
      const outputMode = input.outputMode ?? "files_with_matches";
      const matchesList: AgentSandboxGrepMatch[] = [];
      const fileSystem = createFileSystem(files, options?.signal);
      const entries = await fileSystem.findEntries();
      const paths: string[] = [];
      for (const entry of entries) {
        const pause = fileSystem.checkpoint();
        if (pause) await pause;
        if (!input.glob || matchGlob(input.glob, entry.path)) paths.push(entry.path);
      }
      for (let offset = 0; offset < paths.length; offset += batchSize) {
        const fileContents = await fileSystem.readFiles(paths.slice(offset, offset + batchSize));
        for (const file of fileContents) {
          const pause = fileSystem.checkpoint();
          if (pause) await pause;
          const lines: Array<{ lineNumber: number; content: string }> = [];
          let count = 0;
          const contents = file.content.split("\n");
          for (let index = 0; index < contents.length; index++) {
            if (index > 0 && index % 256 === 0) {
              const pause = fileSystem.checkpoint();
              if (pause) await pause;
            }
            const content = contents[index];
            if (!regex.test(content)) continue;
            count++;
            if (outputMode === "files_with_matches") break;
            if (outputMode === "content") lines.push({ lineNumber: index + 1, content });
          }
          if (count === 0) continue;
          if (outputMode === "files_with_matches") matchesList.push({ path: file.path });
          else if (outputMode === "content") matchesList.push({ path: file.path, lines });
          else matchesList.push({ path: file.path, count });
        }
      }
      const offset = input.offset ?? 0;
      const headLimit = input.headLimit ?? 250;
      const paged = matchesList.slice(offset, offset + headLimit);
      const structured: AgentSandboxGrepResult = {
        type: "grep",
        pattern: input.pattern,
        outputMode,
        matches: paged,
        totalCount: matchesList.length,
        offset,
        returned: paged.length,
        hasMore: offset + headLimit < matchesList.length,
      };
      return { stdout: "", exitCode: 0, structured };
    },
  };
}

/**
 * Native grep proxy. It delegates the actual search to the next raw command
 * transport as `rg --json`, then converts the JSON stream into the same
 * structured result used by the files fallback and the grep Tool.
 */
export function createNativeGrepCommandProxy(configDirName?: string): AgentSandboxCommandProxy {
  const configDirPath = `./${normalizeConfigDirName(configDirName)}`;
  return {
    command: "grep",
    async execute(request, next, options) {
      if (!isStructuredCommandRequest(request)) return next(request, options);
      const input = getGrepInput(request);
      if (!input || typeof input.pattern !== "string") {
        return { stdout: "grep: structured input is required", exitCode: 2 };
      }
      // Validate before invoking rg so the V1 and native paths retain the same
      // error contract for malformed patterns.
      try { new RegExp(input.pattern, input.caseInsensitive ? "i" : ""); } catch {
        return { stdout: `Invalid regex pattern: ${input.pattern}`, exitCode: 2 };
      }
      const normalized: AgentSandboxGrepInput = {
        pattern: input.pattern,
        outputMode: input.outputMode ?? "files_with_matches",
        caseInsensitive: input.caseInsensitive ?? false,
        headLimit: input.headLimit ?? 250,
        offset: input.offset ?? 0,
        ...(input.glob ? { glob: input.glob } : {}),
      };
      const command = [
        "rg --json --no-heading --color never",
        normalized.caseInsensitive ? "-i" : "",
        normalized.glob ? `--glob ${shellQuote(normalized.glob)}` : "",
        `--regexp ${shellQuote(normalized.pattern)}`,
        ".",
      ].filter(Boolean).join(" ");
      checkCommandAbort(options?.signal);
      const result = await next(command, options);
      checkCommandAbort(options?.signal);
      if (isMissingRipgrep(result)) {
        // Do not use `grep -R`: it follows symlinks and can crawl dependency
        // trees forever. `find` visits normal files only and prunes the same
        // high-volume internal directories that a project search should skip.
        const grepCommand = [
          `find . \\( -path './.git' -o -path './node_modules' -o -path ${shellQuote(configDirPath)} -o -path './.claude' \\) -prune -o -type f -exec grep -H -I -n -E`,
          normalized.caseInsensitive ? "-i" : "",
          "--",
          shellQuote(normalized.pattern),
          "{} +",
        ].filter(Boolean).join(" ");
        const grepResult = await next(grepCommand, options);
        checkCommandAbort(options?.signal);
        // grep returns 1 for a valid query without matches.
        if (grepResult.exitCode !== 0 && grepResult.exitCode !== 1) return grepResult;
        return {
          ...grepResult,
          stdout: "",
          stderr: grepResult.exitCode === 1 ? "" : grepResult.stderr,
          exitCode: 0,
          structured: toGrepFallbackStructuredResult(normalized, grepResult.stdout),
          metadata: { ...grepResult.metadata, searchBackend: "grep" },
        };
      }
      // rg returns 1 for a valid query without matches.
      if (result.exitCode !== 0 && result.exitCode !== 1) return result;
      return {
        ...result,
        stdout: "",
        stderr: result.exitCode === 1 ? "" : result.stderr,
        exitCode: 0,
        structured: toStructuredResult(normalized, result.stdout),
      };
    },
  };
}
