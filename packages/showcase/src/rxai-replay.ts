import { context } from '../../plugin/src/context';
import type { AgentSandbox } from '../../agent/src';

type Call = { name: string; args?: Record<string, any>; status?: string; result?: { output?: string; metadata?: any }; execEndTime?: number };
type Step = { call: Call; iteration: number; turn: number };
export type ReplayRecord = { steps: Step[]; checks: number[] };

/** The export contains tool results, not an executable model session. */
export function parseReplay(text: string): ReplayRecord {
  const data = JSON.parse(text);
  if (!Array.isArray(data?.turns)) throw new Error('不是有效的 rxai 导出：缺少 turns。');
  const steps: Step[] = [];
  data.turns.forEach((turn: any, turnIndex: number) => {
    // Child turns are already represented by their parent tool results.
    if (turn.parentTurnId) return;
    if (!Array.isArray(turn.iterations)) throw new Error(`第 ${turnIndex + 1} 个回合缺少 iterations。`);
    turn.iterations.forEach((iteration: any, iterationIndex: number) => {
      if (!Array.isArray(iteration.toolCalls)) return;
      iteration.toolCalls.forEach((call: Call) => steps.push({ call, turn: turnIndex, iteration: iterationIndex }));
    });
  });
  const checks = steps.flatMap((step, index) => step.call.name === 'check-status' ? [index] : []);
  if (!checks.length) throw new Error('该 rxai 中没有 check-status 记录。');
  return { steps, checks };
}

function initFiles(call: Call): Array<{ path: string; content: string }> {
  const output = call.result?.output ?? '';
  const entries = call.result?.metadata?.files;
  if (!Array.isArray(entries)) throw new Error('init-project 缺少文件清单，无法安全复现。');
  return entries.filter((entry: any) => entry.status === 'success').map((entry: any) => {
    const prefix = `- ${entry.path}\n`;
    const start = output.indexOf(prefix);
    if (start < 0) throw new Error(`init-project 没有记录 ${entry.path} 的内容。`);
    const block = output.slice(start + prefix.length);
    const match = /^```[^\n]*\n([\s\S]*?)\n```(?:\n|$)/.exec(block);
    if (!match) throw new Error(`无法解析 init-project 文件 ${entry.path}。`);
    return { path: entry.path, content: match[1] };
  });
}

function runtime(): { sandbox: AgentSandbox; tools: any[] } {
  const id = context.getFallbackAgentComId();
  const key = context.getAgentKey(id);
  const sandbox = context.sandboxMap.get(key) as AgentSandbox | undefined;
  const agent = context.agentMap.get(key);
  const tools = agent?._base?.tools;
  if (!sandbox || !Array.isArray(tools)) throw new Error('请先在设计器中打开 AI 页面，等待工作区连接后再复现。');
  return { sandbox, tools };
}

export async function assertEmptyWorkspace() {
  const { sandbox } = runtime();
  const entries = await sandbox.files.list('', { recursive: true });
  if (entries.some((entry) => entry.type !== 'directory')) throw new Error('请先打开空白 AI 页面再开始复现，避免覆盖现有文件。');
}

const mutations = new Set(['write_file', 'multi_write', 'edit_file', 'multi_edit', 'delete_file']);
const readonly = new Set(['read_file', 'grep_search', 'glob', 'get_lib_spec', 'use_skill', 'ask_questions', 'get_md_content', 'call-sub-agent']);

export async function replayStep(step: Step): Promise<{ live?: string; recorded?: string }> {
  const { sandbox, tools } = runtime();
  const { call } = step;
  if (call.name === 'check-status') {
    const tool = tools.find((item: any) => item.name === 'check-status');
    if (!tool) throw new Error('当前设计器没有提供 check-status。');
    const result = await tool.execute({});
    return { live: result.output, recorded: call.result?.output ?? '（没有记录原始结果）' };
  }
  if (call.status !== 'success') {
    if (mutations.has(call.name) || call.name === 'bash' || call.name === 'init-project') throw new Error(`原记录中的 ${call.name} 未成功，可能发生部分写入，无法可靠重放。`);
    return {};
  }
  if (call.name === 'init-project') {
    const files = initFiles(call);
    if (!files.length) throw new Error('init-project 没有可复现的已写入文件。');
    await sandbox.files.writeFiles(files);
    return {};
  }
  if (call.name === 'bash') {
    const command = String(call.args?.command ?? '').trim();
    if (/^(ls|cat|head|tail|grep|find|pwd|wc)\b/.test(command) && !/[;&|`$<>\n]/.test(command)) return {};
    // Never send arbitrary shell from an imported log to the host.
    if (!/^(mv|cp|rm|rename|touch)\s+[\w./\-]+(?:\s+[\w./\-]+)+\s*$/.test(command)) throw new Error(`不支持自动复现命令：${command}`);
    const tool = tools.find((item: any) => item.name === 'bash');
    if (!tool) throw new Error('当前工作区没有提供 bash 工具。');
    // Use the same runtime and command proxies as CodeAgent, not the host's raw transport.
    const result = await tool.execute(call.args ?? {});
    if (result?.isError || result?.metadata?.exitCode !== 0) throw new Error(`命令失败：${command}\n${result?.output ?? '没有返回执行结果'}`);
    return {};
  }
  if (readonly.has(call.name)) return {};
  if (!mutations.has(call.name)) throw new Error(`不支持自动复现工具 ${call.name}，已停止以避免遗漏文件修改。`);
  const tool = tools.find((item: any) => item.name === call.name);
  if (!tool) throw new Error(`当前工作区不支持工具 ${call.name}。`);
  const result = await tool.execute(call.args ?? {});
  const metadata = result?.metadata;
  if (result?.isError || metadata?.edits?.some((edit: any) => edit.error) || metadata?.failedPaths?.length || metadata?.missingPaths?.length || /^(Error|Failed|No files deleted)/i.test(result?.output ?? '')) {
    throw new Error(`${call.name} 执行失败：${result?.output ?? ''}`);
  }
  return {};
}
