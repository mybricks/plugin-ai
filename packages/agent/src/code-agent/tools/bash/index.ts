import type { AgentSandboxCommandResult, AgentSandboxCommands } from "../../../agent-sandbox";
import type { BashFileAccess } from "../../../agent-sandbox/commands";
import type { Tool, ToolExecutionContext, ToolResult } from "../../../types";
import { ToolValidationError } from "../../../types";
import { MULTI_EDIT_TOOL_NAME } from "../multi-edit";
import {
  DEFAULT_BASH_ALLOWED_COMMANDS,
  type BashToolOptions,
} from "../../../agent-sandbox/commands/helpers/file-access";
import { checkBashPermission } from "../../../mode-manager";
import { waitForResultOrAbort } from "../../../errors";

export const BASH_TOOL_NAME = "bash";
export { DEFAULT_BASH_ALLOWED_COMMANDS };
export type { BashToolOptions };

function formatCommandOutput(result: AgentSandboxCommandResult): string {
  const notices = [...new Set(result.notices?.map(notice => notice.message))];
  let output = [result.stdout, result.stderr].filter(Boolean).join(result.stdout && result.stderr ? "\n" : "");
  if (notices.length) {
    output += `${output && !output.endsWith("\n") ? "\n" : ""}${notices.join("\n")}`;
  }
  output ||= "(done)";
  return result.exitCode === 0 ? output : `${output}\nExit code: ${result.exitCode}`;
}

function getCommandDescription(command: string): string | undefined {
  switch (command) {
    case "mv":
      return "移动/重命名文件或目录前缀。dst 以 / 结尾或已有文件以 dst/ 为前缀时视为目标目录。支持 glob 批量移动。";
    case "cp":
      return "复制文件。dst 以 / 结尾时视为目标目录。支持 glob 批量复制；`cp -r <dir> <dst>` 按路径前缀递归复制已有文件，支持多源目录。";
    case "rm":
      return "删除文件。支持 glob 批量删除；`rm -r <dir>` 递归删除目录下所有文件；`-f` 忽略不存在。";
    case "rename":
      return "批量按正则替换路径中的片段，也支持 `rename <old> <new> <glob>`。";
    case "touch":
      return "创建空文件。";
    case "sed":
      return `批量替换文件内容中的文本，支持正则、g、i 标志和多个 \`-e\` 表达式；多文件替换场景使用，否则优先 ${MULTI_EDIT_TOOL_NAME}。`;
    case "head":
      return "读取文件开头内容。默认输出前 10 行；支持 `-n N` 和 `-c N`（k/m 后缀）。";
    case "cat":
      return "按顺序输出一个或多个文件。支持 `-n`（所有行编号）、`-b`（非空行编号）和 `-s`（合并连续空行）。";
    case "wc":
      return "统计文件的换行数、单词数、字节数或字符数（`-l`、`-w`、`-c`、`-m`），多个文件会显示合计。";
    case "ls":
      return "列出文件路径。直接使用 `ls` 列出项目内全部文件；指定目录时递归列出其下文件，指定文件时打印该路径。`-R` 也受支持。路径不存在时返回错误，并列出最近一层已存在目录下的文件。";
    default:
      return undefined;
  }
}

function createBashDescription(allowedCommands: readonly string[], sandboxDesc?: string): string {
  const defaultSandboxDesc = "这是虚拟文件系统，仅支持以上文件操作类命令，不支持 node、python 等真实 shell 命令。虚拟文件系统没有空目录，不需要先执行 mkdir。";
  return `支持的命令：
${allowedCommands.map((command) => {
    const description = getCommandDescription(command);
    return `- \`${command}\`${description ? ` — ${description}` : ""}`;
  }).join("\n")}

注意：
- ${sandboxDesc ?? defaultSandboxDesc}
- 文件路径以项目根目录为基准，如 src/components/Button.tsx。`;
}

/** The bash tool runs raw scripts through AgentSandbox command proxies and then the host transport. */
export function createBashTool(
  { commands, fileAccess }: {
    commands: AgentSandboxCommands;
    fileAccess?: BashFileAccess;
  },
  options: BashToolOptions = {},
): Tool {
  const allowedCommands = options.allowedCommands
    ?? commands.allowedCommands
    ?? DEFAULT_BASH_ALLOWED_COMMANDS;
  return {
    name: BASH_TOOL_NAME,
    description: createBashDescription(allowedCommands, commands.sandboxDesc),
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "要执行的命令，如 mv src/old.ts src/new.ts" },
        description: { type: "string", description: "简短一句话，本次命令的用途说明" },
        timeout_ms: { type: "number", description: "可选超时（毫秒），由宿主 command transport 执行" },
      },
      required: ["command"],
    },
    validate(params: { command?: string; timeout_ms?: number }, context?: ToolExecutionContext) {
      if (!params.command || typeof params.command !== "string" || !params.command.trim()) {
        throw new ToolValidationError("command is required and must be a non-empty string");
      }
      if (params.timeout_ms !== undefined && (!Number.isFinite(params.timeout_ms) || params.timeout_ms <= 0)) {
        throw new ToolValidationError("timeout_ms must be a positive number");
      }
      checkBashPermission(context);
    },
    async execute(
      params: { command: string; description?: string; timeout_ms?: number },
      context?: ToolExecutionContext,
    ): Promise<ToolResult> {
      let stdout = "";
      let stderr = "";
      let progressBytes = 0;
      const emitOutput = (stream: "stdout" | "stderr", chunk: string) => {
        if (context?.signal.aborted) return;
        progressBytes += chunk.length;
        if (stream === "stdout") stdout += chunk;
        else stderr += chunk;
        context?.emitProgress({
          type: "command-output",
          stream,
          chunk,
          stdout,
          stderr,
          totalBytes: progressBytes,
        });
      };
      const signal = context?.signal;
      const runCommand = () => commands.execute(params.command, {
        ...(fileAccess && { fileAccess }),
        timeoutMs: params.timeout_ms,
        signal,
        onStdout: (chunk) => emitOutput("stdout", chunk),
        onStderr: (chunk) => emitOutput("stderr", chunk),
      });
      // Direct callers may pass a signal that the command runner already sees as aborted.
      const result = signal?.aborted
        ? await runCommand()
        : await waitForResultOrAbort(runCommand, signal, "A cancellation signal was sent to the command runner.");
      return {
        output: formatCommandOutput(result),
        metadata: {
          exitCode: result.exitCode,
          ...(result.metadata ? { commandMetadata: result.metadata } : {}),
        },
      };
    },
  };
}
