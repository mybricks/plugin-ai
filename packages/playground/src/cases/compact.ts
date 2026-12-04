import type { TestCase, TestCaseAssertion } from "./types";
import { makeScriptedRequest } from "../lib/scripted-request";
import { makeTextHistory, makeTextHistoryWithUsage, makeToolHistory, makeTurn } from "../lib/fixtures";

/**
 * Compact case。
 *
 * compact 触发条件：compact 游标之后的上下文轮次 > maxTurns（默认 15），
 * 或最新 usage.promptTokens 超过阈值。
 * 为方便测试，case 里设 maxTurns: 2，预设 2 轮历史，
 * 再发一条消息就满足 context turns > 2，触发 compact。
 *
 * compact 触发后，Agent 内部 fork 一个 Agent 调用 requestAI，
 * mock request 需要能响应这个 compact 摘要请求。
 * 使用 loop: true 确保多轮调用都能得到响应。
 *
 * compact 指令位于 system 消息，mock 根据指令识别摘要请求并返回 <compact> 内容。
 */

const COMPACT_RESPONSE_CONTENT = `<compact>
整体目标：测试 compact 触发流程。
已完成操作：
1. 用户发送了多条测试消息，历史超过阈值
2. Agent 触发 compact，fork 生成摘要
当前状态：compact 摘要已生成并存入 compactRecord，后续 buildMessages 时会用摘要替代历史消息。
</compact>`;

const COMPACT_PROMPT_MARKER = "请对上方完整的对话历史进行总结";

function isCompactRequest(messages: any[]): boolean {
  return messages.some(message => message.role === "system" &&
    typeof message.content === "string" && message.content.includes(COMPACT_PROMPT_MARKER));
}

function isCompactSnapshot(snapshot: { params: { messages?: any[] } }): boolean {
  return isCompactRequest(snapshot.params.messages ?? []);
}

function getCompactSnapshots(snapshots: Array<{ params: { messages?: any[] } }>) {
  return snapshots.filter(isCompactSnapshot);
}

function countHistoryUsers(snapshot: { params: { messages?: any[] } }, prefix: string): number {
  return (snapshot.params.messages ?? []).filter((m: any) =>
    m.role === "user" &&
    typeof m.content === "string" &&
    m.content.startsWith(prefix)
  ).length;
}

function assertCompactCount(
  name: string,
  expected: number,
  waitForSnapshots: number = expected,
): TestCaseAssertion {
  return {
    name,
    run: ({ snapshots }) => {
      if (snapshots.length < waitForSnapshots) return null;
      const actual = getCompactSnapshots(snapshots).length;
      return {
        pass: actual === expected,
        message: `compact fork ${actual} 次，预期 ${expected} 次`,
      };
    },
  };
}

function assertFirstSnapshotIsCompact(name: string): TestCaseAssertion {
  return {
    name,
    run: ({ snapshots }) => {
      if (snapshots.length === 0) return null;
      const pass = isCompactSnapshot(snapshots[0]);
      return {
        pass,
        message: pass ? "第 1 次请求是 compact fork" : "第 1 次请求不是 compact fork",
      };
    },
  };
}

function assertNoCompactAfterSecondMainSnapshot(): TestCaseAssertion {
  return {
    name: "首轮超阈值不触发 compact",
    run: ({ snapshots }) => {
      const compactCount = getCompactSnapshots(snapshots).length;
      if (compactCount > 0) {
        return { pass: false, message: `不应出现 compact fork，实际出现 ${compactCount} 次` };
      }
      if (snapshots.length < 2) return null;
      return { pass: true, message: "已进入第 2 次主请求，未出现 compact fork" };
    },
  };
}

const COMPACT_RETRY_HISTORY = makeTextHistory(
  Array.from({ length: 8 }, (_, i) => ({
    user: `历史消息 ${i + 1}`,
    assistant: `历史回复 ${i + 1}`,
  }))
);

// 异常历史视图：约 615K token，首轮带工具结果。
// 大文本放在 thinking 中，避免占满聊天正文；不带 usage 以便由 maxTurns 决定是否 warmup。
const OVERSIZED_TOOL_MARKER = "OVERSIZED_TOOL_RESULT_";
const oversizedHead = (index: number) => `HISTORY_${index}_START`;
const oversizedHistory = Array.from({ length: 3 }, (_, index) => makeTurn({
  userText: `异常历史 ${index + 1}`,
  iterations: [{
    content: `历史回复 ${index + 1}`,
    thinkingContent: `${oversizedHead(index + 1)} ` + "x".repeat(820_000),
    ...(index === 0 ? { toolCalls: [{ name: "read_file", result: OVERSIZED_TOOL_MARKER.repeat(30) }] } : {}),
  }],
}));

// compact-error 与 oversized-handoff 专用：每一轮都带 handoff 摘要。
// 没有摘要时兜底链路的 handoff 档会被跳过，带上摘要才能验证它逐轮替换历史。
const OVERSIZED_HANDOFF_SUMMARY_MARKER = "OVERSIZED_HANDOFF_SUMMARY";
const oversizedHandoffSummary = (index: number) => `${OVERSIZED_HANDOFF_SUMMARY_MARKER}_${index}`;
const oversizedHandoffHistory = oversizedHistory.map((turn, index) => ({
  ...turn,
  handoff: `${oversizedHandoffSummary(index + 1)}: 第 ${index + 1} 轮异常历史摘要`,
}));

const COMPACT_HANDOFF_TOOL_MARKER = "VERY_LONG_TOOL_RESULT_MARKER";
const COMPACT_NO_HANDOFF_TOOL_MARKER = "NO_HANDOFF_TOOL_RESULT_MARKER";
const COMPACT_HANDOFF_SUMMARY_MARKER = "HANDOFF_SUMMARY_MARKER";
const COMPACT_ATTACHMENT_MARKER = "data:image/png;base64,COMPACT_NO_HANDOFF_IMAGE";

const compactHandoffHistory = (() => {
  const turns = makeToolHistory([
    {
      user: "读取并分析大文件",
      assistant: "已经完成大文件分析。",
      toolCalls: [
        {
          name: "read_file",
          args: { path: "src/large.ts" },
          result: `${COMPACT_HANDOFF_TOOL_MARKER}\n${"large tool output\n".repeat(80)}`,
        },
      ],
    },
  ]);
  turns[0].handoff = `${COMPACT_HANDOFF_SUMMARY_MARKER}: 已读取 src/large.ts 并完成关键结构分析。`;
  turns.push(makeTurn({
    userText: "这张图也要纳入上下文",
    content: "已记录图片上下文。",
    attachments: [
      {
        type: "image",
        content: COMPACT_ATTACHMENT_MARKER,
        mime: "image/png",
      },
    ],
    iterations: [
      {
        toolCalls: [
          {
            name: "read_file",
            args: { path: "src/no-handoff.ts" },
            result: `${COMPACT_NO_HANDOFF_TOOL_MARKER}\n${"no handoff output\n".repeat(40)}`,
          },
        ],
      },
      { content: "已读取无 handoff 的文件。" },
    ],
  }));
  return turns;
})();

/**
 * mock request 逻辑：
 *  - 如果 system 消息包含 compact 指令 → 返回 compact 摘要
 *  - 否则正常返回 content 回复
 */
function makeCompactAwareRequest(maxTurnsForTest: number): TestCase["request"] {
  // 每次请求 index（用于区分是主 Agent 请求还是 compact fork 请求）
  return async (params: any) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    await new Promise(r => setTimeout(r, 400));

    if (isCompactFork) {
      // 返回 compact 摘要
      for (const chunk of COMPACT_RESPONSE_CONTENT.match(/.{1,20}/g) ?? []) {
        await new Promise(r => setTimeout(r, 20));
        params.emits.write(chunk);
      }
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    // 正常回复
    const reply = `这是第 ${msgs.filter((m: any) => m.role === "user").length} 条用户消息的回复。`;
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.complete?.("");
  };
}

/** 触发 compact 的最小 case（maxTurns=2，预设 2 轮历史，第 3 条消息触发） */
export const compactTriggerCase: TestCase = {
  id: "compact-trigger",
  name: "compact 触发（maxTurns=2）",
  group: "Compact",
  description: "预设 2 轮历史，maxTurns=2，发第 3 条消息后上下文轮次 > 2，触发 compact。compact fork 会额外发起一次 requestAI 请求。",
  expectedBehavior: "Inspector 里会出现额外的 Step（compact fork 请求），其 messages 末尾是摘要 prompt。主 Agent 继续正常回复。",
  initialTurns: makeTextHistory([
    { user: "你好", assistant: "你好！有什么可以帮你的？" },
    { user: "帮我读一下 App.tsx", assistant: "好的，我来读取 App.tsx 文件。" },
  ]),
  request: makeCompactAwareRequest(2),
  compactOptions: { enabled: true, maxTurns: 2 },
  maskOptions: {}, // 不触发 mask
  assertions: [
    assertFirstSnapshotIsCompact("warmup 先发 compact fork"),
    assertCompactCount("compact fork 次数", 1, 2),
  ],
};

/** 带工具调用的 compact（验证 compact 不影响工具流程） */
export const compactWithToolsCase: TestCase = {
  id: "compact-with-tools",
  name: "compact 后置触发（工具调用超阈值）",
  group: "Compact",
  description: "工具调用后最终回复的 usage 超过阈值（175000 > 167000），触发后置 compact。",
  expectedBehavior: "工具卡片正常，turn 结束后触发后置 compact fork（Inspector 可见），下次启动时控制台日志显示占比骤降。",
  initialTurns: makeTextHistory([
    { user: "初始化项目", assistant: "已完成初始化。" },
    { user: "添加一个工具函数", assistant: "好的，我来添加。" },
  ]),
  request: (() => {
    let callCount = 0;
    return async (params: any) => {
      const msgs = params.messages ?? [];
      const isCompactFork = isCompactRequest(msgs);

      await new Promise(r => setTimeout(r, 300));

      if (isCompactFork) {
        for (const chunk of COMPACT_RESPONSE_CONTENT.match(/.{1,20}/g) ?? []) {
          await new Promise(r => setTimeout(r, 15));
          params.emits.write(chunk);
        }
        params.emits.onFinishReason?.("stop");
        params.emits.complete?.("");
        return;
      }

      callCount++;
      // 奇数次：tool_calls；偶数次：content
      if (callCount % 2 === 1) {
        params.emits.onToolCallStream?.({ index: 0, id: `c_w_${callCount}`, name: "write_file", argsChunk: "" });
        const args = JSON.stringify({ path: "src/utils.ts", content: `export function util${callCount}() { return ${callCount}; }` });
        for (let i = 0; i < args.length; i += 5) {
          await new Promise(r => setTimeout(r, 15));
          params.emits.onToolCallStream?.({ index: 0, argsChunk: args.slice(i, i + 5) });
        }
        params.emits.onToolCalls?.([{ id: `c_w_${callCount}`, name: "write_file", args: JSON.parse(args) }]);
        params.emits.onFinishReason?.("tool_calls");
        // 工具步骤保持低于阈值，最终回复超限后才触发后置 compact。
        params.emits.onUsage?.({ promptTokens: 5000, completionTokens: 200, totalTokens: 5200 });
        params.emits.complete?.("");
      } else {
        const reply = "文件已更新。";
        for (const chunk of reply.match(/.{1,4}/g) ?? []) {
          await new Promise(r => setTimeout(r, 30));
          params.emits.write(chunk);
        }
        params.emits.onFinishReason?.("stop");
        // 最后一轮回复后 usage 超过阈值，触发后置 compact。
        params.emits.onUsage?.({ promptTokens: 175000, completionTokens: 50, totalTokens: 175050 });
        params.emits.complete?.("");
      }
    };
  })(),
  compactOptions: { enabled: true, contextWindow: 200_000 },
  assertions: [
    assertCompactCount("后置 compact fork 次数", 1, 3),
  ],
};

/**
 * compact 的四档策略里，前两档（全量、mask）失败后由第三档 handoff 成功。
 * 第一档能看到原始工具结果，第二档只遮蔽工具结果，第三档才替换成摘要。
 */
function makeCompactHandoffRequest(): TestCase["request"] {
  let compactAttempts = 0;
  return async (params) => {
    const msgs = params.messages ?? [];
    await new Promise(r => setTimeout(r, 300));

    if (isCompactRequest(msgs)) {
      compactAttempts++;
      if (compactAttempts < 3) {
        params.emits.error?.(new Error(`compact 第 ${compactAttempts} 档失败`));
        return;
      }
      const serialized = JSON.stringify(msgs);
      const compact = `<compact>
handoff 替换验证：
- hasHandoff=${serialized.includes(COMPACT_HANDOFF_SUMMARY_MARKER)}
- hasOriginalTool=${serialized.includes(COMPACT_HANDOFF_TOOL_MARKER)}
- hasNoHandoffTool=${serialized.includes(COMPACT_NO_HANDOFF_TOOL_MARKER)}
- hasAttachment=${serialized.includes(COMPACT_ATTACHMENT_MARKER)}
</compact>`;
      for (const chunk of compact.match(/.{1,20}/g) ?? []) {
        await new Promise(r => setTimeout(r, 15));
        params.emits.write(chunk);
      }
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    const reply = "compact handoff 验证完成。";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.complete?.("");
  };
}

export const compactHandoffCase: TestCase = {
  id: "compact-handoff",
  name: "compact 使用 handoff 替代历史轮次",
  group: "Compact",
  description: "预设历史中第一轮有 handoff 和大工具结果，第二轮没有 handoff 且带附件。前两档策略失败后，第三档 handoff 用摘要替换第一轮，并完整保留第二轮工具结果和附件。",
  expectedBehavior: "Inspector 中三次 compact fork 依次为：全量（含原始工具结果）、mask（工具结果被遮蔽）、handoff（含摘要、不含原始工具结果）。最终主 Agent 正常回复。",
  initialTurns: compactHandoffHistory,
  request: makeCompactHandoffRequest(),
  compactOptions: { enabled: true, maxTurns: 1 },
  assertions: [
    assertFirstSnapshotIsCompact("warmup 先发 compact fork"),
    assertCompactCount("compact fork 次数", 3, 4),
    {
      name: "全量档保留原始工具结果，不使用摘要",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[0];
        if (!snapshot) return null;
        const serialized = JSON.stringify(snapshot.params.messages ?? []);
        const pass = serialized.includes(COMPACT_HANDOFF_TOOL_MARKER) && !serialized.includes(COMPACT_HANDOFF_SUMMARY_MARKER);
        return { pass, message: pass ? "原始历史完整" : "全量档历史不符合预期" };
      },
    },
    {
      name: "mask 档只遮蔽工具结果，仍不使用摘要",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[1];
        if (!snapshot) return null;
        const serialized = JSON.stringify(snapshot.params.messages ?? []);
        const pass = !serialized.includes(COMPACT_HANDOFF_TOOL_MARKER) && !serialized.includes(COMPACT_HANDOFF_SUMMARY_MARKER);
        return { pass, message: pass ? "工具结果已遮蔽" : "mask 档历史不符合预期" };
      },
    },
    {
      name: "handoff 档用摘要替代第一轮并保留第二轮",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[2];
        if (!snapshot) return null;
        const serialized = JSON.stringify(snapshot.params.messages ?? []);
        const pass =
          serialized.includes(COMPACT_HANDOFF_SUMMARY_MARKER) &&
          !serialized.includes(COMPACT_HANDOFF_TOOL_MARKER) &&
          serialized.includes(COMPACT_NO_HANDOFF_TOOL_MARKER) &&
          serialized.includes(COMPACT_ATTACHMENT_MARKER);
        return {
          pass,
          message: `handoff=${serialized.includes(COMPACT_HANDOFF_SUMMARY_MARKER)}, originalTool=${serialized.includes(COMPACT_HANDOFF_TOOL_MARKER)}, noHandoffTool=${serialized.includes(COMPACT_NO_HANDOFF_TOOL_MARKER)}, attachment=${serialized.includes(COMPACT_ATTACHMENT_MARKER)}`,
        };
      },
    },
  ],
};

// ─── Usage 阈值触发 warmup ─────────────────────────────────────────────────────

/**
 * usage 很大时触发 compact，启动时 Agent 插入 WarmupIter 并 emit warmup:start。
 * contextWindow 默认 253k，阈值 = 253k - 20k - 13k = 220000。
 * 当 usage.promptTokens >= 220000 时触发。
 * 
 * 为了能看到 warmup 效果，compact 响应延迟 2 秒。
 */
export const compactWarmupByUsageCase: TestCase = {
  id: "compact-warmup-usage",
  name: "compact 前置 warmup（usage 超阈值）",
  group: "Compact",
  description: "使用默认窗口，预设最新 usage.promptTokens = 220000，达到默认压缩阈值后触发 warmup。",
  expectedBehavior: "发送消息后，消息气泡内出现 WarmupIter（'启动中...' shimmer + 计时），compact fork 完成（约 2 秒）后 WarmupIter 变为 '启动成功'，主 Agent 正常回复。",
  initialTurns: makeTextHistoryWithUsage([
    { user: "你好", assistant: "你好！有什么可以帮你的？", usage: { promptTokens: 50000, completionTokens: 1000 } },
    { user: "帮我读一下文件", assistant: "好的，文件内容如下...", usage: { promptTokens: 100000, completionTokens: 2000 } },
    { user: "继续分析", assistant: "分析结果如下...", usage: { promptTokens: 220000, completionTokens: 3000 } },
  ]),
  request: makeCompactWarmupRequest(),
  compactOptions: { enabled: true },
  assertions: [
    assertFirstSnapshotIsCompact("usage 阈值触发 warmup compact"),
    assertCompactCount("compact fork 次数", 1, 2),
  ],
};

/**
 * 首轮当前 turn 自己的 usage 超阈值时，不应触发 compact。
 * compact 只能压缩当前 turn 之前的历史；首轮没有可压缩源。
 */
export const compactFirstTurnUsageNoCompactCase: TestCase = {
  id: "compact-first-turn-usage-no-compact",
  name: "compact 首轮 usage 超阈值不压缩",
  group: "Compact",
  description: "无预设历史。首轮第 1 步工具调用返回 usage.promptTokens = 170000（超过阈值 167000），第 2 步前不应触发 warmup/compact。",
  expectedBehavior: "发送消息后先出现 write_file 工具卡片，然后直接进入第 2 步正常回复。Inspector 不应出现 compact fork 请求，消息中也不应出现 WarmupIter。",
  initialTurns: [],
  request: makeCompactFirstTurnUsageNoCompactRequest(),
  compactOptions: { enabled: true, contextWindow: 200_000 },
  assertions: [
    assertNoCompactAfterSecondMainSnapshot(),
  ],
};

// ─── Compact 接口报错 ─────────────────────────────────────────────────────────

/**
 * compact fork 请求返回错误的例子。
 * 四档策略按 full → mask → handoff → trim 依次各请求一次，每次携带不同的历史视图，均报错后失败。
 */
export const compactErrorCase: TestCase = {
  id: "compact-error",
  name: "compact 四档策略均失败",
  group: "Compact",
  description: "compact fork 四档策略各请求一次并全部返回 error：full 保留原始历史，mask 遮蔽工具结果，handoff 用摘要替换历史，trim 关闭 handoff 并按预算截取原始历史，最终 WarmupIter 变为 error 态。",
  expectedBehavior: "发送消息后，WarmupIter 显示'启动中...'，compact fork 报错并依次切换压缩策略（content 会更新为'正在尝试其他策略进行压缩，第 N 次重试…'），最终 WarmupIter 变为 error 态，底部显示错误'上下文压缩失败，请重试或者点击上方清空历史记录'。",
  initialTurns: oversizedHandoffHistory,
  request: makeCompactErrorRequest(),
  compactOptions: { enabled: true, maxTurns: 1 },
  maskOptions: { maxTurns: 0 },
  assertions: [
    assertFirstSnapshotIsCompact("warmup 先发 compact fork"),
    assertCompactCount("compact 失败尝试次数", 4, 4),
    {
      name: "full 策略：原始历史与未遮蔽的工具结果",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[0];
        if (!snapshot) return null;
        const messages = JSON.stringify(snapshot.params.messages);
        const pass = messages.includes(OVERSIZED_TOOL_MARKER) &&
          messages.includes(oversizedHead(1)) && messages.includes(oversizedHead(3));
        return { pass, message: pass ? "原始历史完整" : "full 策略历史不符合预期" };
      },
    },
    {
      name: "mask 策略：仅遮蔽工具结果，历史范围不变",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[1];
        if (!snapshot) return null;
        const messages = JSON.stringify(snapshot.params.messages);
        const pass = !messages.includes(OVERSIZED_TOOL_MARKER) &&
          messages.includes(oversizedHead(1)) && messages.includes(oversizedHead(3));
        return { pass, message: pass ? "工具结果已遮蔽" : "mask 策略历史不符合预期" };
      },
    },
    {
      name: "handoff 策略：每一轮都替换为摘要",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[2];
        if (!snapshot) return null;
        const messages = JSON.stringify(snapshot.params.messages);
        const replaced = [1, 2, 3].map(index => messages.includes(oversizedHandoffSummary(index)));
        const kept = [1, 2, 3].map(index => messages.includes(oversizedHead(index)));
        const pass = replaced.every(Boolean) && !kept.some(Boolean) && !messages.includes(OVERSIZED_TOOL_MARKER);
        return { pass, message: pass ? "三轮均已替换为摘要" : `摘要=${replaced.join("/")}, 原文=${kept.join("/")}` };
      },
    },
    {
      name: "trim 策略：截取原始历史，不使用 handoff",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[3];
        if (!snapshot) return null;
        const messages = JSON.stringify(snapshot.params.messages);
        const keptSummaries = [1, 2, 3].map(index => messages.includes(oversizedHandoffSummary(index)));
        const keptTurns = [1, 2, 3].map(index => messages.includes(oversizedHead(index)));
        const pass = !keptSummaries.some(Boolean) && !keptTurns[0] && keptTurns[2];
        return { pass, message: pass ? "已截去最旧历史并保留最近原文" : `摘要=${keptSummaries.join("/")}, 原文=${keptTurns.join("/")}` };
      },
    },
  ],
};

/**
 * compact fork 请求返回空内容（无 <compact> 标签）的例子。
 * full、mask、trim 三档均未返回有效标签后失败（历史没有摘要时 handoff 档自动跳过）。
 */
export const compactEmptyResponseCase: TestCase = {
  id: "compact-empty-response",
  name: "compact 可用策略均无有效返回",
  group: "Compact",
  description: "compact fork 每次返回内容但不含 <compact> 标签，full、mask、trim 三档均失败（历史没有摘要时 handoff 档自动跳过），WarmupIter 变为 error 态，触发 turn:error。",
  expectedBehavior: "发送消息后，WarmupIter 显示'启动中...'，compact fork 3 次均返回无效内容，content 更新显示重试进度，最终 WarmupIter 变为 error 态，底部显示错误'上下文压缩失败，请重试或者点击上方清空历史记录'。",
  initialTurns: makeTextHistory([
    { user: "你好", assistant: "你好！有什么可以帮你的？" },
    { user: "帮我读一下 App.tsx", assistant: "好的，我来读取 App.tsx 文件。" },
  ]),
  request: makeCompactEmptyResponseRequest(),
  compactOptions: { enabled: true, maxTurns: 1 },
  assertions: [
    assertFirstSnapshotIsCompact("warmup 先发 compact fork"),
    assertCompactCount("无标签尝试次数", 3, 3),
  ],
};

/**
 * compact fork 请求返回空字符串的例子。
 * full、mask、trim 三档均空返回后失败（历史没有摘要时 handoff 档自动跳过）。
 */
export const compactNoContentCase: TestCase = {
  id: "compact-no-content",
  name: "compact 可用策略均无返回内容",
  group: "Compact",
  description: "compact fork 每次直接返回空字符串，full、mask、trim 三档均失败（历史没有摘要时 handoff 档自动跳过），WarmupIter 变为 error 态，触发 turn:error。",
  expectedBehavior: "发送消息后，WarmupIter 显示'启动中...'，compact fork 三次均空返回，content 更新显示重试进度，最终 WarmupIter 变为 error 态，底部显示错误'上下文压缩失败，请重试或者点击上方清空历史记录'。",
  initialTurns: COMPACT_RETRY_HISTORY,
  request: makeCompactNoContentRequest(),
  compactOptions: { enabled: true, maxTurns: 1 },
  assertions: [
    assertFirstSnapshotIsCompact("warmup 先发 compact fork"),
    assertCompactCount("空返回策略尝试次数", 3, 3),
    {
      name: "各档历史轮次 8/8/8",
      run: ({ snapshots }) => {
        const compactSnapshots = getCompactSnapshots(snapshots);
        if (compactSnapshots.length < 3) return null;
        const counts = compactSnapshots.map((s) => countHistoryUsers(s, "历史消息 "));
        const pass = JSON.stringify(counts) === JSON.stringify([8, 8, 8]);
        return {
          pass,
          message: `实际历史轮次：${counts.join("/")}`,
        };
      },
    },
  ],
};

// ─── 辅助函数 ─────────────────────────────────────────────────────────────────

/**
 * 专用于 warmup 测试的 request mock。
 * compact 响应延迟约 2 秒，方便观察 warmup loading → success 效果。
 */
function makeCompactWarmupRequest(): TestCase["request"] {
  return async (params: any) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    if (isCompactFork) {
      // 模拟 compact 响应延迟 2 秒
      await new Promise(r => setTimeout(r, 2000));
      for (const chunk of COMPACT_RESPONSE_CONTENT.match(/.{1,20}/g) ?? []) {
        await new Promise(r => setTimeout(r, 50));
        params.emits.write(chunk);
      }
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    // 正常回复（compact 成功后上下文已压缩，usage 应低于阈值）
    const reply = "这是正常的回复内容。";
    await new Promise(r => setTimeout(r, 300));
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.onUsage?.({ promptTokens: 5000, completionTokens: 20, totalTokens: 5020 });
    params.emits.complete?.("");
  };
}

/** 首轮 usage 超阈值但没有历史可压缩：第 2 步应直接继续主流程，不应出现 compact fork。 */
function makeCompactFirstTurnUsageNoCompactRequest(): TestCase["request"] {
  let hasWritten = false;

  return async (params: any) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    if (isCompactFork) {
      const reply = "错误：首轮没有可压缩历史，不应该触发 compact fork。";
      for (const chunk of reply.match(/.{1,8}/g) ?? []) {
        await new Promise(r => setTimeout(r, 20));
        params.emits.write(chunk);
      }
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    if (!hasWritten) {
      hasWritten = true;
      await new Promise(r => setTimeout(r, 300));
      params.emits.onToolCallStream?.({ index: 0, id: "call_first_turn_no_compact", name: "write_file", argsChunk: "" });
      const args = JSON.stringify({
        path: "src/first-turn-compact-guard.ts",
        content: "export const firstTurnCompactGuard = true;",
      });
      for (let i = 0; i < args.length; i += 5) {
        await new Promise(r => setTimeout(r, 15));
        params.emits.onToolCallStream?.({ index: 0, argsChunk: args.slice(i, i + 5) });
      }
      params.emits.onToolCalls?.([{ id: "call_first_turn_no_compact", name: "write_file", args: JSON.parse(args) }]);
      params.emits.onFinishReason?.("tool_calls");
      params.emits.onUsage?.({ promptTokens: 170000, completionTokens: 100, totalTokens: 170100 });
      params.emits.complete?.("");
      return;
    }

    await new Promise(r => setTimeout(r, 300));
    const reply = "首轮 usage 已超阈值，但没有历史可压缩，因此已跳过 compact 并继续完成回复。";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.onUsage?.({ promptTokens: 5000, completionTokens: 50, totalTokens: 5050 });
    params.emits.complete?.("");
  };
}

/** 中途压缩报错并恢复的 mock request
 *
 * 调用时序：
 *   1. 主 Agent step=1 → write_file 工具调用 + usage 超阈值
 *   2. compact fork → 返回 compact 摘要
 *   3. 主 Agent step=2 → write_file 工具调用（成功）
 *   4. 主 Agent step=3（原始+重试）→ 全部 error（重试耗尽后 turn:error）
 *   5. 用户 retry → 主 Agent step=3 → 正常返回内容
 */
function makeCompactMidTurnErrorRetryRequest(): TestCase["request"] {
  let hasSeenStep1 = false;
  let hasSeenStep2 = false;
  let step3Attempts = 0;

  return async (params: any) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    // ── compact fork 请求 ──
    if (isCompactFork) {
      await new Promise(r => setTimeout(r, 1500));
      for (const chunk of COMPACT_RESPONSE_CONTENT.match(/.{1,20}/g) ?? []) {
        await new Promise(r => setTimeout(r, 30));
        params.emits.write(chunk);
      }
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    // ── step=1：write_file 工具调用 + usage 超阈值 ──
    if (!hasSeenStep1) {
      hasSeenStep1 = true;
      await new Promise(r => setTimeout(r, 300));
      params.emits.onToolCallStream?.({ index: 0, id: "call_mid_1", name: "write_file", argsChunk: "" });
      const args = JSON.stringify({
        path: "src/utils.ts",
        content: "export function midTurnTest() { return 'success'; }",
      });
      for (let i = 0; i < args.length; i += 4) {
        await new Promise(r => setTimeout(r, 15));
        params.emits.onToolCallStream?.({ index: 0, argsChunk: args.slice(i, i + 4) });
      }
      params.emits.onToolCalls?.([{ id: "call_mid_1", name: "write_file", args: JSON.parse(args) }]);
      params.emits.onFinishReason?.("tool_calls");
      // usage 超阈值，step=2 之前将触发 warmup/compact
      params.emits.onUsage?.({ promptTokens: 170000, completionTokens: 200, totalTokens: 170200 });
      params.emits.complete?.("");
      return;
    }

    // ── step=2（compact 之后）：再写一个文件，成功 ──
    if (!hasSeenStep2) {
      hasSeenStep2 = true;
      await new Promise(r => setTimeout(r, 300));
      params.emits.onToolCallStream?.({ index: 0, id: "call_mid_2", name: "write_file", argsChunk: "" });
      const args2 = JSON.stringify({
        path: "src/helper.ts",
        content: "export function helper() { return 'helper'; }",
      });
      for (let i = 0; i < args2.length; i += 4) {
        await new Promise(r => setTimeout(r, 15));
        params.emits.onToolCallStream?.({ index: 0, argsChunk: args2.slice(i, i + 4) });
      }
      params.emits.onToolCalls?.([{ id: "call_mid_2", name: "write_file", args: JSON.parse(args2) }]);
      params.emits.onFinishReason?.("tool_calls");
      params.emits.onUsage?.({ promptTokens: 5000, completionTokens: 100, totalTokens: 5100 });
      params.emits.complete?.("");
      return;
    }

    // ── step=3：第二个工具完成后，LLM 请求报错（含重试），turn:error ──
    if (step3Attempts < 3) {
      step3Attempts++;
      await new Promise(r => setTimeout(r, 200));
      params.emits.error?.(new Error(`Request failed: 503 Service Unavailable (step=3 attempt ${step3Attempts})`));
      return;
    }

    // ── 用户 retry 后的 step=3：正常返回内容 ──
    await new Promise(r => setTimeout(r, 400));
    const reply = "两个文件均已成功写入，操作完成！";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.onUsage?.({ promptTokens: 5000, completionTokens: 50, totalTokens: 5050 });
    params.emits.complete?.("");
  };
}

/** 生成 compact 错误请求的 mock */
function makeCompactErrorRequest(): TestCase["request"] {
  return async (params) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    if (isCompactFork) {
      // 每次尝试延迟 1.5 秒，让重试进度可见
      await new Promise(r => setTimeout(r, 1500));
      params.emits.error?.(new Error("compact request failed: API rate limit exceeded"));
      return;
    }

    await new Promise(r => setTimeout(r, 300));
    const reply = "这是正常的回复内容。";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.complete?.("");
  };
}

/** 生成 compact 返回无效内容的 mock */
function makeCompactEmptyResponseRequest(): TestCase["request"] {
  return async (params) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    if (isCompactFork) {
      // 每次尝试延迟 1.5 秒，让重试进度可见
      await new Promise(r => setTimeout(r, 1500));
      const invalidContent = "这是摘要内容，但没有正确的标签包裹。";
      for (const chunk of invalidContent.match(/.{1,10}/g) ?? []) {
        await new Promise(r => setTimeout(r, 20));
        params.emits.write(chunk);
      }
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    await new Promise(r => setTimeout(r, 300));
    const reply = "这是正常的回复内容。";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.complete?.("");
  };
}

/** 生成 compact 返回空字符串的 mock */
function makeCompactNoContentRequest(): TestCase["request"] {
  return async (params) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    if (isCompactFork) {
      // 每次尝试延迟 1.5 秒，让重试进度可见
      await new Promise(r => setTimeout(r, 1500));
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    await new Promise(r => setTimeout(r, 300));
    const reply = "这是正常的回复内容。";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.complete?.("");
  };
}

/**
 * 前置 compact 无限延迟（用于测试取消效果）
 * compact fork 请求永远不结束，用户可以测试取消按钮的效果。
 */
export const compactInfiniteCase: TestCase = {
  id: "compact-infinite",
  name: "compact 无限延迟（测试取消）",
  group: "Compact",
  description: "前置 compact warmup 触发后，compact fork 请求永远不结束，WarmupIter 一直显示 '启动中...'，可测试取消效果。",
  expectedBehavior: "发送消息后，WarmupIter 显示 '启动中...' shimmer，compact fork 请求永不结束，用户点击取消按钮可中断请求。",
  initialTurns: makeTextHistoryWithUsage([
    { user: "你好", assistant: "你好！有什么可以帮你的？", usage: { promptTokens: 50000, completionTokens: 1000 } },
    { user: "帮我读一下文件", assistant: "好的，文件内容如下...", usage: { promptTokens: 100000, completionTokens: 2000 } },
    { user: "继续分析", assistant: "分析结果如下...", usage: { promptTokens: 170000, completionTokens: 3000 } },
  ]),
  request: makeCompactInfiniteRequest(),
  compactOptions: { enabled: true, contextWindow: 200_000 },
  assertions: [
    assertFirstSnapshotIsCompact("无限延迟前先进入 compact fork"),
    assertCompactCount("compact fork 已开始", 1, 1),
  ],
};

/**
 * compact 前两次接口报错，第三次成功（场景A 重试后成功）。
 * 模拟 compact fork 按策略重试后最终成功的场景。
 */
export const compactRetrySuccessErrorCase: TestCase = {
  id: "compact-retry-success-error",
  name: "compact 接口报错 → 重试后成功",
  group: "Compact",
  description: "compact fork 前 2 次请求报错，第 3 次按阈值处理历史后成功返回摘要。WarmupIter content 会更新重试进度。",
  expectedBehavior: "WarmupIter 显示'启动中...'后两次更新为'正在尝试其他策略进行压缩，第 N 次重试…'，第 3 次成功后变为 success，主 Agent 正常回复。",
  initialTurns: makeTextHistoryWithUsage([
    { user: "开始分析项目", assistant: "好的。", usage: { promptTokens: 10000, completionTokens: 200 } },
    { user: "你好", assistant: "你好！有什么可以帮你的？", usage: { promptTokens: 50000, completionTokens: 1000 } },
    { user: "帮我读一下文件", assistant: "好的，文件内容如下...", usage: { promptTokens: 100000, completionTokens: 2000 } },
    { user: "继续分析", assistant: "分析结果如下...", usage: { promptTokens: 170000, completionTokens: 3000 } },
  ]),
  request: makeCompactRetrySuccessErrorRequest(),
  compactOptions: { enabled: true, contextWindow: 200_000 },
  assertions: [
    assertFirstSnapshotIsCompact("warmup 先发 compact fork"),
    assertCompactCount("报错后第 3 次成功", 3, 4),
  ],
};

/**
 * compact 前两次无标签，第三次成功（场景B 重试后成功）。
 * 模拟模型偶发不按格式返回，重试后恢复正常的场景。
 */
export const compactRetrySuccessTagCase: TestCase = {
  id: "compact-retry-success-tag",
  name: "compact 无标签返回 → 重试后成功",
  group: "Compact",
  description: "compact fork 前 2 次返回无 <compact> 标签的内容，第 3 次成功返回合法摘要。WarmupIter content 会更新重试进度。",
  expectedBehavior: "WarmupIter 两次更新'正在尝试其他策略进行压缩，第 N 次重试…'，第 3 次成功，WarmupIter 变为 success，主 Agent 正常回复。",
  initialTurns: makeTextHistoryWithUsage([
    { user: "你好", assistant: "你好！有什么可以帮你的？", usage: { promptTokens: 50000, completionTokens: 1000 } },
    { user: "帮我读一下文件", assistant: "好的，文件内容如下...", usage: { promptTokens: 100000, completionTokens: 2000 } },
    { user: "继续分析", assistant: "分析结果如下...", usage: { promptTokens: 170000, completionTokens: 3000 } },
  ]),
  request: makeCompactRetrySuccessTagRequest(),
  compactOptions: { enabled: true, contextWindow: 200_000 },
  assertions: [
    assertFirstSnapshotIsCompact("warmup 先发 compact fork"),
    assertCompactCount("无标签后第 3 次成功", 3, 4),
  ],
};

/** 前两种 compact 策略失败，阈值截取策略成功。 */
export const compactThresholdSuccessCase: TestCase = {
  id: "compact-threshold-success",
  name: "compact 阈值截取策略成功",
  group: "Compact",
  description: "直接压缩和 mask 失败后，阈值截取策略成功。",
  expectedBehavior: "依次执行三次 compact 请求，第三次成功后主 Agent 继续。",
  initialTurns: makeTextHistoryWithUsage([
    { user: "历史 1", assistant: "回复 1", usage: { promptTokens: 50000, completionTokens: 1000 } },
    { user: "历史 2", assistant: "回复 2", usage: { promptTokens: 80000, completionTokens: 1000 } },
    { user: "历史 3", assistant: "回复 3", usage: { promptTokens: 120000, completionTokens: 1000 } },
    { user: "历史 4", assistant: "回复 4", usage: { promptTokens: 170000, completionTokens: 1000 } },
  ]),
  request: makeCompactThresholdSuccessRequest(),
  compactOptions: { enabled: true, contextWindow: 200_000 },
  assertions: [
    assertFirstSnapshotIsCompact("warmup 先发 compact fork"),
    assertCompactCount("full、mask、trim 依次尝试", 3, 4),
  ],
};

// 首次请求失败时才估算历史；大文本放在 thinking 中，避免占满聊天正文。
function makeOversizedRequest(compactFailures: number): TestCase["request"] {
  let compactAttempts = 0;
  return async (params) => {
    const messages = params.messages ?? [];
    if (isCompactRequest(messages)) {
      compactAttempts++;
      await new Promise(r => setTimeout(r, 300));
      if (compactAttempts <= compactFailures) {
        params.emits.error(new Error("模拟 compact 请求失败"));
      } else {
        params.emits.write("<compact>异常历史已压缩，保留最近的上下文。</compact>");
        params.emits.complete("");
      }
      return;
    }
    if (JSON.stringify(messages).includes("异常历史已压缩")) {
      params.emits.write("压缩后已重新请求，处理完成。");
      params.emits.complete("");
    } else {
      compactAttempts = 0;
      params.emits.error(new Error("模拟首次请求失败"));
    }
  };
}

/** 兜底压缩第二档的实际内容；mask 成功后不再有第二档。 */
type OversizedSecondCompact = "none" | "handoff" | "trim";

function oversizedAssertions(expectedCompacts: number, second: OversizedSecondCompact): TestCaseAssertion[] {
  const secondCompacts: Record<Exclude<OversizedSecondCompact, "none">, TestCaseAssertion> = {
    handoff: {
      name: "handoff 用摘要替换每一轮历史",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[1];
        if (!snapshot) return null;
        const messages = JSON.stringify(snapshot.params.messages);
        const replaced = [1, 2, 3].map(index => messages.includes(oversizedHandoffSummary(index)));
        const kept = [1, 2, 3].map(index => messages.includes(oversizedHead(index)));
        const pass = replaced.every(Boolean) && !kept.some(Boolean);
        return { pass, message: pass ? "三轮均已替换为摘要" : `摘要=${replaced.join("/")}, 原文=${kept.join("/")}` };
      },
    },
    trim: {
      name: "截取最旧 turn，保留最近 turn",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[1];
        if (!snapshot) return null;
        const messages = JSON.stringify(snapshot.params.messages);
        const pass = !messages.includes(oversizedHead(1)) && messages.includes(oversizedHead(3));
        return { pass, message: pass ? "已移除最旧历史，保留最近历史" : "历史截取结果不符合预期" };
      },
    },
  };
  return [
    {
      name: "首轮请求失败后才触发压缩",
      run: ({ snapshots }) => {
        if (snapshots.length < 2) return null;
        const pass = !isCompactSnapshot(snapshots[0]) && isCompactSnapshot(snapshots[1]);
        return { pass, message: pass ? "主请求 → compact" : "请求顺序不符合预期" };
      },
    },
    assertCompactCount("compact 请求次数", expectedCompacts, expectedCompacts + 1),
    {
      name: "首个 compact 使用 mask",
      run: ({ snapshots }) => {
        const snapshot = getCompactSnapshots(snapshots)[0];
        if (!snapshot) return null;
        const pass = !JSON.stringify(snapshot.params.messages).includes(OVERSIZED_TOOL_MARKER);
        return { pass, message: pass ? "工具结果已遮蔽" : "工具结果未遮蔽" };
      },
    },
    ...(second === "none" ? [] : [secondCompacts[second]]),
  ];
}

export const compactOversizedMaskCase: TestCase = {
  id: "compact-oversized-mask",
  name: "首轮失败 + 超大历史：mask 成功",
  group: "Compact",
  description: "预设约 615K token 的历史；首次主请求模拟失败后，估算历史并从 mask 策略开始压缩。",
  expectedBehavior: "Inspector 依次显示失败的主请求、mask compact、重试主请求；WarmupIter 成功，自动断言显示工具结果已遮蔽。",
  initialTurns: oversizedHistory,
  request: makeOversizedRequest(0),
  compactOptions: { enabled: true, maxTurns: 100 },
  maskOptions: { maxTurns: 0 },
  agentOptions: { retry: { maxRetries: 0 } },
  assertions: oversizedAssertions(1, "none"),
};

export const compactOversizedHandoffCase: TestCase = {
  id: "compact-oversized-handoff",
  name: "首轮失败 + 超大历史：handoff 成功",
  group: "Compact",
  description: "预设约 615K token 历史，三轮都带 handoff 摘要；首次主请求和 mask compact 分别失败，第三档 handoff 把三轮全部替换为摘要后压缩成功。",
  expectedBehavior: "Inspector 依次显示主请求、mask compact、handoff compact、重试主请求；第二次 compact 含三条摘要、不再包含任何一轮的原文。",
  initialTurns: oversizedHandoffHistory,
  request: makeOversizedRequest(1),
  compactOptions: { enabled: true, maxTurns: 100 },
  maskOptions: { maxTurns: 0 },
  agentOptions: { retry: { maxRetries: 0 } },
  assertions: oversizedAssertions(2, "handoff"),
};

export const compactOversizedTrimCase: TestCase = {
  id: "compact-oversized-trim",
  name: "首轮失败 + 超大历史：裁剪成功",
  group: "Compact",
  description: "预设约 615K token 历史且没有可用的 handoff 摘要，首次主请求和 mask compact 分别失败，接着按 400K 预算裁剪历史并压缩。",
  expectedBehavior: "Inspector 依次显示主请求、mask compact、裁剪 compact、重试主请求；第二次 compact 移除最旧 turn，保留最近 turn。",
  initialTurns: oversizedHistory,
  request: makeOversizedRequest(1),
  compactOptions: { enabled: true, maxTurns: 100 },
  maskOptions: { maxTurns: 0 },
  agentOptions: { retry: { maxRetries: 0 } },
  assertions: oversizedAssertions(2, "trim"),
};

export const compactOversizedFailureCase: TestCase = {
  id: "compact-oversized-failure",
  name: "首轮失败 + 超大历史：压缩失败",
  group: "Compact",
  description: "首次主请求失败后，mask 和裁剪两次 compact 都失败（历史没有摘要，handoff 档自动跳过）。",
  expectedBehavior: "WarmupIter 显示失败，保留最初的主请求错误；Inspector 显示两次 compact，没有重试主请求。",
  initialTurns: oversizedHistory,
  request: makeOversizedRequest(2),
  compactOptions: { enabled: true, maxTurns: 100 },
  maskOptions: { maxTurns: 0 },
  agentOptions: { retry: { maxRetries: 0 } },
  assertions: oversizedAssertions(2, "trim"),
};

// ─── 中途压缩报错并恢复 ──────────────────────────────────────────────────────

/**
 * 中途压缩报错并恢复：
 *
 * 流程：
 *   1. 第 1 步 LLM 返回 write_file 工具调用，工具执行成功
 *      → usage.promptTokens = 170000（超过阈值 167000）
 *   2. 第 2 步 llm:start 之前触发 warmup/compact → compact 成功
 *   3. 第 2 步 LLM 再调用一次 write_file，执行成功
 *   4. 第 3 步请求及自动重试失败（maxRetries=2），进入 turn:error
 *   5. 用户点击重试，从 step=3 续跑，compact 不再触发并正常返回内容
 */
export const compactMidTurnErrorRetryCase: TestCase = {
  id: "compact-mid-turn-error-retry",
  name: "中途压缩报错并恢复",
  group: "Compact",
  priority: "P0",
  description:
    "预置 2 轮低 usage 历史（不触发 compact），发消息后：第 1 步 write_file 成功，返回的 usage 超限 → 第 2 步之前触发 compact（WarmupIter），compact 成功后再写入第二个文件成功 → 第 3 步 LLM 请求失败（含重试），最终显示重试按钮。点击重试后从 step=3 续跑成功。",
  expectedBehavior:
    "进来即看到 2 条预置消息（usage 很低，不会触发 compact），发消息后先显示 write_file 工具卡片（src/utils.ts），然后 WarmupIter（compact），compact 成功后第二个 write_file 工具卡片（src/helper.ts），随后 LLM 报错进入 error 状态显示重试按钮。点击重试从 step=3 续跑成功返回内容。",
  initialTurns: makeTextHistoryWithUsage([
    { user: "帮我分析一下这个项目的整体架构，包括目录结构、核心模块、数据流和依赖关系", assistant: "好的，我来分析这个项目的架构。项目采用 monorepo 结构，主要包含以下模块...\n\n核心模块：\n1. plugin - 主插件模块\n2. playground - 测试操场\n3. shared - 共享工具库\n\n数据流：用户输入 → Agent → LLM → 工具调用 → 结果返回", usage: { promptTokens: 3000, completionTokens: 800 } },
    { user: "继续详细分析，把每个模块的职责、入口文件、关键类和方法都列出来，越详细越好", assistant: "非常详细的模块分析如下：\n\n## plugin 模块\n- 入口: index.ts\n- ChatPanel: 聊天面板主组件\n- Agent: 核心 agent 逻辑\n\n## playground 模块\n- 入口: App.tsx\n- TestCase: 测试用例定义\n\n## shared 模块\n- 类型定义\n- 工具函数", usage: { promptTokens: 5000, completionTokens: 1500 } },
  ]),
  request: makeCompactMidTurnErrorRetryRequest(),
  compactOptions: { enabled: true, contextWindow: 200_000 },
  agentOptions: {
    retry: {
      maxRetries: 2,
      baseDelayMs: 100,
      maxDelayMs: 500,
    },
  },
  assertions: [
    {
      name: "第 1 步后触发一次 compact",
      run: ({ snapshots }) => {
        const compactCount = getCompactSnapshots(snapshots).length;
        if (snapshots.length < 2) return null;
        return {
          pass: compactCount === 1 && !isCompactSnapshot(snapshots[0]) && isCompactSnapshot(snapshots[1]),
          message: `compact fork ${compactCount} 次，序列=${snapshots.map((s) => isCompactSnapshot(s) ? "compact" : "main").join("/")}`,
        };
      },
    },
  ],
};


/** compact fork 前 2 次报错，第 3 次成功 */
function makeCompactRetrySuccessErrorRequest(): TestCase["request"] {
  let compactAttempt = 0;
  return async (params: any) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    if (isCompactFork) {
      compactAttempt++;
      // 每次尝试延迟 1.5 秒，让重试进度可见
      await new Promise(r => setTimeout(r, 1500));
      if (compactAttempt <= 2) {
        // 前两次报错（场景A）
        params.emits.error?.(new Error(`compact request failed (attempt ${compactAttempt}): API rate limit`));
        return;
      }
      // 第三次成功
      for (const chunk of COMPACT_RESPONSE_CONTENT.match(/.{1,20}/g) ?? []) {
        await new Promise(r => setTimeout(r, 30));
        params.emits.write(chunk);
      }
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    await new Promise(r => setTimeout(r, 300));
    const reply = "compact 重试成功后的正常回复。";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.onUsage?.({ promptTokens: 5000, completionTokens: 20, totalTokens: 5020 });
    params.emits.complete?.("");
  };
}

/** compact fork 前 2 次无标签，第 3 次成功 */
function makeCompactRetrySuccessTagRequest(): TestCase["request"] {
  let compactAttempt = 0;
  return async (params: any) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    if (isCompactFork) {
      compactAttempt++;
      // 每次尝试延迟 1.5 秒，让重试进度可见
      await new Promise(r => setTimeout(r, 1500));
      if (compactAttempt <= 2) {
        // 前两次无标签（场景B）
        const invalid = `这是第 ${compactAttempt} 次摘要，但没有正确的标签包裹。`;
        for (const chunk of invalid.match(/.{1,10}/g) ?? []) {
          await new Promise(r => setTimeout(r, 20));
          params.emits.write(chunk);
        }
        params.emits.onFinishReason?.("stop");
        params.emits.complete?.("");
        return;
      }
      // 第三次成功
      for (const chunk of COMPACT_RESPONSE_CONTENT.match(/.{1,20}/g) ?? []) {
        await new Promise(r => setTimeout(r, 30));
        params.emits.write(chunk);
      }
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    await new Promise(r => setTimeout(r, 300));
    const reply = "compact 重试成功后的正常回复。";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.onUsage?.({ promptTokens: 5000, completionTokens: 20, totalTokens: 5020 });
    params.emits.complete?.("");
  };
}

/** full 和 mask 失败后，阈值截取（trim）策略成功。 */
function makeCompactThresholdSuccessRequest(): TestCase["request"] {
  let compactAttempt = 0;
  return async (params: any) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    if (isCompactFork) {
      compactAttempt++;
      const historyUserCount = msgs.filter((m: any) =>
        m.role === "user" &&
        typeof m.content === "string" &&
        m.content.startsWith("历史 ")
      ).length;
      await new Promise(r => setTimeout(r, 800));
      if (compactAttempt <= 2) {
        params.emits.error?.(new Error(`compact history count ${historyUserCount} failed: context too large`));
        return;
      }

      const compact = `<compact>
compact 第 ${compactAttempt} 次成功。
本次 compact fork 看到 ${historyUserCount} 条历史用户消息。
full 和 mask 失败后，阈值策略成功。
</compact>`;
      for (const chunk of compact.match(/.{1,20}/g) ?? []) {
        await new Promise(r => setTimeout(r, 25));
        params.emits.write(chunk);
      }
      params.emits.onFinishReason?.("stop");
      params.emits.complete?.("");
      return;
    }

    await new Promise(r => setTimeout(r, 300));
    const reply = "compact 阈值策略测试完成后的正常回复。";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.onUsage?.({ promptTokens: 5000, completionTokens: 20, totalTokens: 5020 });
    params.emits.complete?.("");
  };
}

/** 生成 compact 无限延迟的 mock（永不结束） */
function makeCompactInfiniteRequest(): TestCase["request"] {
  return async (params) => {
    const msgs = params.messages ?? [];
    const isCompactFork = isCompactRequest(msgs);

    if (isCompactFork) {
      // 模拟持续输出，收到取消时结束 mock，避免后台无限循环。
      let cancelled = false;
      params.emits.cancel(() => { cancelled = true; });
      // 先发送一点内容让它看起来在处理中
      const prefix = "<compact>\n正在总结对话历史...";
      for (const chunk of prefix.match(/.{1,10}/g) ?? []) {
        await new Promise(r => setTimeout(r, 100));
        params.emits.write(chunk);
      }
      // 永远不调用 onFinishReason 或 complete，让请求挂着
      // 使用一个很长的循环来模拟无限等待
      while (!cancelled) {
        await new Promise(r => setTimeout(r, 1000));
        if (!cancelled) params.emits.write(" ");
      }
      return;
    }

    // 正常回复
    await new Promise(r => setTimeout(r, 300));
    const reply = "这是正常的回复内容。";
    for (const chunk of reply.match(/.{1,8}/g) ?? []) {
      await new Promise(r => setTimeout(r, 30));
      params.emits.write(chunk);
    }
    params.emits.onFinishReason?.("stop");
    params.emits.onUsage?.({ promptTokens: 5000, completionTokens: 20, totalTokens: 5020 });
    params.emits.complete?.("");
  };
}
