import { createAgentSandboxFromV1 } from "@agent/index";
import type { RequestAsStreamFn, ToolCallSpec } from "@request/types";
import { MemFS } from "../lib/mem-fs";
import type { TestCase } from "./types";

const delayMs = 6000;
const delay = () => new Promise<void>(resolve => setTimeout(resolve, delayMs));
const group = "工具取消";

function requestTool(call: ToolCallSpec): RequestAsStreamFn {
  return async ({ emits, messages, tools }) => {
    if (messages?.slice(-1)[0]?.role === "tool" || !tools?.some(tool => tool.name === call.name)) {
      emits.write("工具流程已结束。");
      emits.complete("");
      return;
    }
    emits.onToolCalls?.([call]);
    emits.onFinishReason?.("tool_calls");
    emits.complete("");
  };
}

const grepReads = new WeakMap<MemFS, { count: number; finishAt: number }>();

export const abortGrepCase: TestCase = {
  id: "abort-grep-read",
  name: "取消 grep 的慢读取",
  group,
  description: "在 Build 模式发送任意消息，看到 grep_search 工具卡后，在 6 秒内点停止。第一批读取会故意忽略取消信号。",
  expectedBehavior: "本轮立即显示已取消，无需等读取结束。grep 只发起一批读取。",
  initialTurns: [],
  initialFiles: Array.from({ length: 130 }, (_, index) => ({
    path: `src/file-${index}.ts`,
    content: "export const searchable = true;",
  })),
  agentSandboxFactory(fs) {
    const sandbox = createAgentSandboxFromV1(fs);
    const read = { count: 0, finishAt: Infinity };
    grepReads.set(fs, read);
    return {
      ...sandbox,
      commands: {
        ...sandbox.commands,
        proxies: sandbox.commands.proxies?.filter(proxy => proxy.command !== "grep"),
      },
      files: {
        ...sandbox.files,
        async readFiles(paths) {
          if (!paths.some(path => path.startsWith("src/"))) return sandbox.files.readFiles(paths);
          read.count++;
          if (read.count === 1) {
            await delay();
            read.finishAt = Date.now();
          }
          return sandbox.files.readFiles(paths);
        },
      },
    };
  },
  request: requestTool({ id: "abort-grep", name: "grep_search", args: { pattern: "searchable" } }),
  assertions: [{
    name: "取消时结束等待且只读取一批",
    run({ agent, memFS }) {
      const turn = agent?.getTurns().slice(-1)[0];
      if (!turn?.endTime || !memFS) return null;
      const read = grepReads.get(memFS);
      return { pass: turn.status === "abort" && read?.count === 1 && turn.endTime < read.finishAt };
    },
  }],
};

class SlowMoveFS extends MemFS {
  writeStarted = false;
  writeFinishedAt = Infinity;
  deleteCalls = 0;

  async updateFiles(files: Parameters<MemFS["updateFiles"]>[0]): Promise<void> {
    this.writeStarted = true;
    await delay();
    await super.updateFiles(files);
    this.writeFinishedAt = Date.now();
  }

  async deleteFiles(paths: string[]): Promise<void> {
    this.deleteCalls++;
    await super.deleteFiles(paths);
  }
}

export const abortMoveCase: TestCase = {
  id: "abort-move-write",
  name: "取消正在写入的 mv",
  group,
  description: "在 Build 模式发送任意消息。看到 bash 工具卡后，在 6 秒内点停止。沙箱会延迟写入目标文件。",
  expectedBehavior: "立即结束本轮。工具卡记录已向命令执行器发送取消信号。模拟宿主稍后仍会写入目标文件，但源文件不会被删除。",
  initialTurns: [],
  initialFiles: [{ path: "src/original.ts", content: "export const example = true;" }],
  memFSFactory: files => new SlowMoveFS(files),
  request: requestTool({ id: "abort-move", name: "bash", args: { command: "mv src/original.ts src/moved.ts" } }),
  assertions: [{
    name: "写入返回前已结束本轮，并记录取消信号已发送",
    run({ agent, memFS }) {
      const turn = agent?.getTurns().slice(-1)[0];
      if (!turn?.endTime || !(memFS instanceof SlowMoveFS)) return null;
      const command = turn.iterations.flatMap(iter => "toolCalls" in iter ? iter.toolCalls : [])
        .find(call => call.name === "bash");
      return { pass: turn.status === "abort" && memFS.writeStarted && turn.endTime < memFS.writeFinishedAt &&
        command?.error?.includes("A cancellation signal was sent to the command runner.") === true &&
        memFS.deleteCalls === 0 && memFS.readFile("src/original.ts") !== undefined };
    },
  }],
};

export const abortSyncChildStartupCase: TestCase = {
  id: "abort-sync-child-startup",
  name: "取消正在创建的同步子 Agent",
  group,
  description: "在 Build 模式发送任意消息。看到子 Agent 工具卡后，在 6 秒内点停止。子会话记录会延迟创建。",
  expectedBehavior: "父轮次和子会话都收口为已取消，Inspector 只出现父 Agent 的模型请求。",
  initialTurns: [],
  historyOptions: { childAppendDelayMs: delayMs },
  plugins: [{
    name: "test-cancel-child",
    agents: [{ name: "overview", description: "查看项目", allowedTools: ["read_file"] }],
  }],
  request: requestTool({
    id: "abort-sync-child",
    name: "call-sub-agent",
    args: { name: "查看项目", type: "overview", prompt: "查看项目文件", async: false },
  }),
  assertions: [{
    name: "父轮次已取消，子 Agent 没有发起模型请求",
    run({ agent, snapshots }) {
      const turn = agent?.getTurns().slice(-1)[0];
      if (!turn?.endTime) return null;
      const childStarted = snapshots.some(({ params }) =>
        !params.tools?.some(tool => tool.name === "call-sub-agent"));
      const childCall = turn.iterations.flatMap(iter => "toolCalls" in iter ? iter.toolCalls : [])
        .find(call => call.name === "call-sub-agent");
      return { pass: turn.status === "abort" && !childStarted &&
        typeof childCall?.result?.metadata?.turnId === "string" };
    },
  }],
};
