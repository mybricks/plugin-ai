import type { Tool, ToolResult } from "../../../types";
import type { ToolExecutionContext } from "../../../types";
import { ToolValidationError } from "../../../types";
import type { AgentSandbox } from "../../../agent-sandbox";
import { checkMultiEditFilePermission } from "../../../mode-manager";
import { fileNotFoundMessage, READ_TOOL_NAME } from "../read";
import { WRITE_TOOL_NAME } from "../write";
import { EDIT_TOOL_NAME } from "../edit";
import {
  calculateLineChangeStats,
  ENABLE_EDIT_CHANGE_STATS,
  replaceInContent,
} from "../edit/replace";
import { withFileLocks } from "../file-op-lock";

export const MULTI_EDIT_TOOL_NAME = "multi_edit";

function countLines(str: string): number {
  if (!str) return 0;
  const lines = str.split("\n");
  return lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
}

function countPrevFailures(
  ctx: ToolExecutionContext | undefined,
  path: string,
  oldStr: string
): number {
  if (!ctx) return 0;
  let count = 0;
  for (const iter of ctx.iterations) {
    for (const call of iter.toolCalls) {
      if (call.status !== "error") continue;
      if (call.name === EDIT_TOOL_NAME) {
        if (call.args?.path === path && call.args?.old_str === oldStr) count++;
        continue;
      }
      if (call.name === MULTI_EDIT_TOOL_NAME) {
        const edits: Array<{ path?: string; old_str?: string }> = Array.isArray(call.args?.edits) ? call.args.edits : [];
        if (edits.some((e: { path?: string; old_str?: string }) => e.path === path && e.old_str === oldStr)) count++;
      }
    }
  }
  return count;
}

function appendActionHint(
  message: string,
  ctx: ToolExecutionContext | undefined,
  path: string,
  oldStr: string
): string {
  const prev = countPrevFailures(ctx, path, oldStr);
  if (prev === 0) {
    return `${message} Same old_str has failed ${prev + 1} time(s). Please read the latest content of ${path} via \`${READ_TOOL_NAME}\` and verify old_str before editing.`;
  }
  return `${message} Same old_str has failed ${prev + 1} time(s). Further edits may cause significant errors. Use \`${WRITE_TOOL_NAME}\` to rewrite the entire file instead.`;
}

export function createMultiEditTool(sandbox: AgentSandbox): Tool {
  return {
    name: MULTI_EDIT_TOOL_NAME,
    limits: { maxToken: false },
    description: `批量编辑多个文件，对每个文件进行精确的字符串替换。一次调用可以对多个文件同时进行编辑，比多次调用 ${EDIT_TOOL_NAME} 更高效。
警告：
- 如果 old_str 与文件内容不完全匹配（包括空白），工具将失败
- 如果 old_str 与 new_str 相同，工具将失败

编辑时请确保：
- 所有编辑结果符合语言习惯、语法正确
- 只包含需要更改的代码行，出于唯一性的考虑，需要包含一些周围的必要的行，一个old_str/new_str至少3行（除非源文件不够3行），避免出现误操作;
- 一次操作文件不得超过5个
- 编辑文件时，建议先通过 \`${READ_TOOL_NAME}\` 读取文件内容，确认 old_str 后再编辑。
- 除非用户明确要求，否则不要使用 emoji
- 使用 replace_all 在文件中批量替换和重命名字符串（例如重命名变量时非常有用）`,
    parameters: {
      type: "object",
      properties: {
        edits: {
          type: "array",
          description: "编辑操作列表",
          items: {
            type: "object",
            properties: {
              path: {
                type: "string",
                description: "文件路径",
              },
              old_str: {
                type: "string",
                description: "要被替换的原始内容（必须与文件中完全一致）",
              },
              new_str: {
                type: "string",
                description: "替换后的内容。传空字符串表示删除 old_str",
              },
              replace_all: {
                type: "boolean",
                description: "是否替换文件中所有匹配的 old_str（默认 false）",
              },
            },
            required: ["path", "old_str", "new_str"],
          },
        },
      },
      required: ["edits"],
    },
    validate(params: { edits?: Array<{ path?: string; old_str?: string; new_str?: string; replace_all?: boolean }> }, ctx?: ToolExecutionContext) {
      if (!Array.isArray(params.edits) || params.edits.length === 0) {
        throw new ToolValidationError("edits is required and must be a non-empty array");
      }
      for (let i = 0; i < params.edits.length; i++) {
        const edit = params.edits[i];
        if (!edit.path || typeof edit.path !== "string" || !edit.path.trim()) {
          throw new ToolValidationError(`edits[${i}].path is required and must be a non-empty string`);
        }
        if (edit.old_str === undefined || edit.old_str === null) {
          throw new ToolValidationError(`edits[${i}].old_str is required`);
        }
        if (edit.new_str === undefined || edit.new_str === null) {
          throw new ToolValidationError(`edits[${i}].new_str is required`);
        }
      }
      checkMultiEditFilePermission(params, ctx);
    },
    async execute(
      params: { edits: Array<{ path: string; old_str: string; new_str: string; replace_all?: boolean }> },
      ctx?: ToolExecutionContext,
    ): Promise<ToolResult> {
      // 读 → 写临界区按涉及 path 排队（多路径按序获取防死锁），
      // 避免与并发派发的其他写类调用互相覆盖（见 file-op-lock.ts）
      return withFileLocks(params.edits.map((edit) => edit.path), async () => {
        const fileMap = new Map((await sandbox.files.readFiles(
          Array.from(new Set(params.edits.map((edit) => edit.path)))
        )).map((file) => [file.path, file.content] as const));
        const originalFileMap = new Map(fileMap);

        // 对每个编辑操作执行替换
        // 用 Map 存储，确保同一路径只保留最终版本
        const updates = new Map<string, string>();
        const results: Array<{
          path: string;
          strategy?: string;
          error?: string;
          errorCode?: string;
        }> = [];

        for (const edit of params.edits) {
          const content = fileMap.get(edit.path);
          if (content === undefined) {
            results.push({
              path: edit.path,
              error: fileNotFoundMessage(edit.path),
              errorCode: "FILE_NOT_FOUND",
            });
            continue;
          }

          const result = replaceInContent(content, edit.old_str, edit.new_str, edit.replace_all ?? false);
          if (!result.ok) {
            results.push({
              path: edit.path,
              error: appendActionHint(result.message ?? "Replace failed", ctx, edit.path, edit.old_str),
              errorCode: result.error ?? "EDIT_FAILED",
            });
            continue;
          }

          // 更新 fileMap 以支持对同一文件的多次编辑
          fileMap.set(edit.path, result.newContent!);
          updates.set(edit.path, result.newContent!);
          results.push({ path: edit.path, strategy: result.strategy });
        }

        // 批量写入成功的编辑（部分成功也写入）
        if (updates.size > 0) {
          // 乐观并发核对：进程内锁挡不住跨进程并发派发，写前重读各文件，
          // 若相对快照已被外部修改，以最新内容为底稿重算该文件上成功的替换序列；
          // 重算失败（锚点已不在最新内容里）则该文件的编辑全部标记失败并跳过写入，
          // 响亮报错，绝不静默覆盖外部改动。
          const successfulEditsByPath = new Map<string, Array<{ old_str: string; new_str: string; replace_all: boolean }>>();
          for (let i = 0; i < params.edits.length; i++) {
            if (results[i]?.error) continue;
            const edit = params.edits[i];
            const list = successfulEditsByPath.get(edit.path) ?? [];
            list.push({ old_str: edit.old_str, new_str: edit.new_str, replace_all: edit.replace_all ?? false });
            successfulEditsByPath.set(edit.path, list);
          }
          const concurrentModified = new Set<string>();
          const filesToWrite: Array<{ path: string; content: string }> = [];
          for (const [path, content] of updates) {
            const freshList = await sandbox.files.readFiles([path]);
            const fresh = freshList.find((f) => f.path === path);
            const original = originalFileMap.get(path)!;
            if (fresh && fresh.content !== original) {
              let recomputed = fresh.content;
              let failed = false;
              for (const step of successfulEditsByPath.get(path) ?? []) {
                const stepResult = replaceInContent(recomputed, step.old_str, step.new_str, step.replace_all);
                if (!stepResult.ok) {
                  failed = true;
                  break;
                }
                recomputed = stepResult.newContent!;
              }
              if (failed) {
                concurrentModified.add(path);
                continue;
              }
              filesToWrite.push({ path, content: recomputed });
            } else {
              filesToWrite.push({ path, content });
            }
          }
          if (concurrentModified.size > 0) {
            for (let i = 0; i < params.edits.length; i++) {
              const edit = params.edits[i];
              if (!concurrentModified.has(edit.path) || results[i]?.error) continue;
              results[i].error = `File changed concurrently; old_str no longer found on latest content of ${edit.path}. Read the latest content and retry.`;
              results[i].errorCode = "CONCURRENT_MODIFICATION";
            }
          }
          if (filesToWrite.length > 0) {
            try {
              await sandbox.files.writeFiles(filesToWrite);
            } catch (err) {
              throw new ToolValidationError(
                `Failed to apply edits: ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
        }

        const succeeded = results.filter((r) => !r.error);
        const errors = results.filter((r) => r.error);
        const shortOldStrPaths = new Set<string>();
        for (let index = 0; index < params.edits.length; index++) {
          const edit = params.edits[index];
          if (results[index]?.error || !edit.old_str) continue;
          const fileContent = fileMap.get(edit.path);
          if (fileContent && countLines(fileContent) >= 3 && countLines(edit.old_str) < 3) {
            shortOldStrPaths.add(edit.path);
          }
        }

        const succeededPaths = Array.from(new Set(succeeded.map((result) => result.path)));
        const changeStatsByPath = new Map(
          succeededPaths.map((path) => [
            path,
            calculateLineChangeStats(originalFileMap.get(path)!, fileMap.get(path)!),
          ] as const)
        );
        const failedByPath = new Map<string, string[]>();
        for (const result of errors) {
          const messages = failedByPath.get(result.path) ?? [];
          const message = result.error ?? "Edit failed";
          if (!messages.includes(message)) messages.push(message);
          failedByPath.set(result.path, messages);
        }

        const lines: string[] = [];
        if (succeededPaths.length > 0 && errors.length === 0) {
          lines.push("Success. Updated the following files:");
        } else if (succeededPaths.length > 0) {
          lines.push("Partial success. Updated:");
        } else {
          lines.push("No edits applied.");
        }

        for (const path of succeededPaths) {
          const stats = changeStatsByPath.get(path)!;
          const changeSummary = ENABLE_EDIT_CHANGE_STATS
            ? ` +${stats.added} -${stats.removed}`
            : "";
          lines.push(`M ${path}${changeSummary}`);
        }

        if (failedByPath.size > 0) {
          lines.push("Failed:");
          for (const [path, messages] of failedByPath) {
            lines.push(`${path}: ${messages.join("; ")}`);
          }
        }

        const usedNonExactMatch = succeeded.some((result) => result.strategy && result.strategy !== "exact");
        if (usedNonExactMatch) {
          lines.push("Warning: non-exact matching was used. Please read the affected files to verify changes.");
        }
        if (shortOldStrPaths.size > 0) {
          // 短上下文替换更容易误命中；必须要求模型重新读取受影响文件核验，勿删除此提示。
          lines.push(`Warning: short old_str (<3 lines): ${Array.from(shortOldStrPaths).join(", ")}. Please read the affected files to verify changes.`);
        }

        const output = lines.join("\n");

        return {
          output,
          metadata: {
            edits: results.map((r) => ({
              path: r.path,
              error: r.error,
              errorCode: r.errorCode,
              strategy: r.strategy,
            })),
          },
        };
      });
    },
  };
}
