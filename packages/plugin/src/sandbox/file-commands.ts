import { parse, type Word, type WordPart } from "unbash";
import type { AgentSandboxFiles, AgentSandboxCommands, AgentSandboxCommandResult, AgentSandboxCommandProxy } from "../../../agent/src";
import type { BashFileNotice } from "../../../agent/src/agent-sandbox/commands";
import { DEFAULT_BASH_ALLOWED_COMMANDS } from "../../../agent/src/code-agent/tools/bash";
import { createAgentFileAccess } from "../../../agent/src/agent-sandbox/commands/agent-file-access";
import { createMvCommandProxy, createCpCommandProxy, createRmCommandProxy, createRenameCommandProxy, createTouchCommandProxy, createSedCommandProxy, createHeadCommandProxy, createLsCommandProxy, createEchoCommandProxy } from "../../../agent/src/agent-sandbox/commands";

function literalWord(word: Word): boolean {
  const literalPart = (part: WordPart): boolean => {
    if (part.type === "DoubleQuoted" || part.type === "LocaleString") return part.parts.every(literalPart);
    return part.type === "Literal" || part.type === "SingleQuoted" || part.type === "AnsiCQuoted" || part.type === "Glob";
  };
  return !word.parts || word.parts.every(literalPart);
}

/** File-backed designer commands; parse the whole script before executing it. */
export function createFileCommands(files: AgentSandboxFiles): AgentSandboxCommands {
  const proxies: AgentSandboxCommandProxy[] = [
    createMvCommandProxy(files),
    createCpCommandProxy(files),
    createRmCommandProxy(files),
    createRenameCommandProxy(files),
    createTouchCommandProxy(files),
    createSedCommandProxy(files),
    createHeadCommandProxy(files),
    createLsCommandProxy(files, createAgentFileAccess(files)),
    createEchoCommandProxy(),
  ];
  const commands: AgentSandboxCommands = {
    allowedCommands: [...DEFAULT_BASH_ALLOWED_COMMANDS, "echo"],
    proxies,
    async execute(script, options) {
      if (typeof script !== "string") return { stdout: "Unsupported structured command", exitCode: 1 };
      const ast = parse(script);
      const unsupported = (reason: string): AgentSandboxCommandResult => ({ stdout: `designer sandbox: ${reason}`, exitCode: 1 });
      if (ast.errors?.length) return unsupported(`syntax error: ${ast.errors[0].message}`);
      type Step = { name: string; args: string[]; suppressErrors: boolean };
      const statements: Step[][] = [];
      for (const statement of ast.commands) {
        if (statement.background) return unsupported("background commands are not supported");
        const node = statement.command;
        if (node.type === "Pipeline" && (node.prefixes.length || node.operators.some(op => op !== "|"))) return unsupported("pipeline operator is not supported");
        const commands = node.type === "Pipeline" ? node.commands : [node];
        const steps: Step[] = [];
        for (const command of commands) {
          if (command.type !== "Command" || !command.name || command.prefix.length || !literalWord(command.name)) return unsupported("shell expression is not supported");
          const args: string[] = [];
          let suppressErrors = false;
          for (const item of command.suffix) {
            if (item.type === "Word" && literalWord(item)) args.push(item.value);
            else if (item.type === "Redirect" && item.operator === ">" && item.descriptor?.type === "FileDescriptor" && item.descriptor.value === 2 && item.target?.type === "Word" && literalWord(item.target) && item.target.value === "/dev/null") suppressErrors = true;
            else return unsupported("expansion or redirection is not supported");
          }
          steps.push({ name: command.name.value, args, suppressErrors });
        }
        if (steps.length > 1 && steps.slice(1).some(step => step.name !== "head" || step.args.some(arg => !/^-(?:\d+|n\d*|c\d*)$/.test(arg) && !/^\d+$/.test(arg)))) return unsupported("pipelines currently support head as the receiving command");
        statements.push(steps);
      }
      let stdout = "";
      let stderr = "";
      let exitCode = 0;
      const notices: BashFileNotice[] = [];
      for (const steps of statements) {
        let input: string | undefined;
        let stepNotices: BashFileNotice[] = [];
        for (const step of steps) {
          if (options?.signal?.aborted) return { stdout, stderr, exitCode: 130 };
          let result: AgentSandboxCommandResult;
          if (step.name === "head" && input !== undefined) {
            const arg = step.args[0];
            const count = arg === "-n" || arg === "-c" ? Number(step.args[1]) : arg ? Number(arg.replace(/^-(?:n|c)?/, "")) : 10;
            if (!Number.isInteger(count) || count < 0 || step.args.length > (arg === "-n" || arg === "-c" ? 2 : 1)) return unsupported("invalid head pipeline arguments");
            const bytes = arg?.startsWith("-c");
            const stdout = bytes ? new TextDecoder().decode(new TextEncoder().encode(input).slice(0, count)) : input.split(/(?<=\n)/).slice(0, count).join("");
            const lines = new Set(stdout.split("\n"));
            result = { stdout, exitCode: 0, notices: stepNotices.filter(notice => lines.has(notice.path)) };
          } else {
            const proxy = proxies.find(item => item.command === step.name);
            result = proxy ? await proxy.execute({ name: step.name, args: step.args }, async () => unsupported("command is not supported"), options) : { stdout: `${step.name}: command not supported in designer sandbox`, exitCode: 127 };
          }
          if (statements.length === 1 && steps.length === 1 && !step.suppressErrors) return result;
          exitCode = result.exitCode;
          if (result.exitCode !== 0) {
            if (!step.suppressErrors) {
              stderr += `${result.stderr ?? result.stdout}\n`;
              notices.push(...(result.notices ?? []));
            }
            input = "";
            stepNotices = [];
          } else {
            input = result.stdout;
            stepNotices = result.notices ?? [];
            if (steps.length > 1 && step.name !== "echo" && step.name !== "head" && input && !input.endsWith("\n")) input += "\n";
            if (result.stderr && !step.suppressErrors) stderr += result.stderr;
          }
        }
        stdout += input ?? "";
        notices.push(...stepNotices);
      }
      return {
        stdout,
        ...(stderr ? { stderr: stderr.replace(/\n$/, "") } : {}),
        ...(notices.length ? { notices } : {}),
        exitCode,
      };
    },
  };
  return commands;
}
