import {
  type Tool,
  type ToolResult,
  ToolValidationError,
} from "../../../../agent/src";
import type { ToolExecutionContext } from "../../../../agent/src/types/agent";

export const PROJECT_RUNNER_TOOL_NAME = "project-runner";
export const PROJECT_RUNNER_START_COMMAND = "lingstyle start";
export const PROJECT_RUNNER_LOGS_COMMAND = "lingstyle logs";
export const PROJECT_RUNNER_RESTART_COMMAND = "lingstyle restart";

/** 项目运行时由宿主（灵创客户端）管理，本包只声明受限命令的工具契约。 */
export interface ProjectRunnerImplementation {
  execute(
    params: { command: string; timeoutMs?: number },
    context?: ToolExecutionContext,
  ): Promise<ToolResult>;
}

function normalizeCommand(command: string): string {
  return command.trim().split(/\s+/).join(" ");
}

function assertSupportedCommand(command: unknown): asserts command is string {
  if (typeof command !== "string" || !command.trim()) {
    throw new ToolValidationError("command is required and must be a non-empty string");
  }
  const normalized = normalizeCommand(command);
  if (normalized !== PROJECT_RUNNER_START_COMMAND && normalized !== PROJECT_RUNNER_LOGS_COMMAND && normalized !== PROJECT_RUNNER_RESTART_COMMAND) {
    throw new ToolValidationError(`仅支持命令：${PROJECT_RUNNER_LOGS_COMMAND}、${PROJECT_RUNNER_START_COMMAND}、${PROJECT_RUNNER_RESTART_COMMAND}`);
  }
}

export function createProjectRunnerTool(implementation?: ProjectRunnerImplementation): Tool {
  return {
    name: PROJECT_RUNNER_TOOL_NAME,
    title: "进程命令",
    description: `通过灵创客户端读取、启动或重启当前项目运行时，以及查看进程和编译日志。仅支持 \`${PROJECT_RUNNER_LOGS_COMMAND}\`、\`${PROJECT_RUNNER_START_COMMAND}\`、\`${PROJECT_RUNNER_RESTART_COMMAND}\`。`,
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: `要执行的项目命令：${PROJECT_RUNNER_LOGS_COMMAND}（读取已有日志）、${PROJECT_RUNNER_START_COMMAND}（启动项目）或 ${PROJECT_RUNNER_RESTART_COMMAND}（重启项目）` },
        description: { type: "string", description: "简短一句话，本次命令的用途说明" },
        timeout_ms: { type: "number", description: `仅 ${PROJECT_RUNNER_START_COMMAND} 可用：可选启动超时（毫秒）；到期后客户端会停止本次项目运行时` },
      },
      required: ["command"],
    },
    validate(params: { command?: unknown; timeout_ms?: unknown }) {
      assertSupportedCommand(params?.command);
      if (params.timeout_ms !== undefined && (typeof params.timeout_ms !== "number" || !Number.isFinite(params.timeout_ms) || params.timeout_ms <= 0)) {
        throw new ToolValidationError("timeout_ms must be a positive number");
      }
    },
    execute(params: { command: string; description?: string; timeout_ms?: number }, context?: ToolExecutionContext) {
      assertSupportedCommand(params.command);
      if (!implementation) {
        throw new Error("project-runner: host did not provide an execute implementation");
      }
      return implementation.execute({
        command: normalizeCommand(params.command),
        ...(params.timeout_ms === undefined ? {} : { timeoutMs: params.timeout_ms }),
      }, context);
    },
  };
}

