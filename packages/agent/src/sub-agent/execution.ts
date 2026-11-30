import type { Agent } from "../agent";
import type { History } from "../types";
import { createAgentKey, randomUUID } from "../uuid";
import { createChildAgentBridge, createChildAgentRecord } from "./bridge";
import type { ChildAgentBridge, ChildAgentRequestResult, CreateChildAgentBridgeOptions } from "./bridge";

/** 两种执行模式使用相同的创建、事件订阅、请求和收尾步骤。 */
export interface ChildAgentExecutionOptions extends Omit<CreateChildAgentBridgeOptions, "subAgent"> {
  createAgent: (session: { key: string; history?: History }) => Agent;
  message: string;
  signal?: AbortSignal;
  subscription?: Parameters<ChildAgentBridge["subscribe"]>[0];
}

export type ChildAgentExecutionResult = ChildAgentRequestResult & {
  metadata: ReturnType<ChildAgentBridge["metadata"]>;
  summarizeToolCalls: (output: string) => string;
};

/**
 * 启动子 Agent 并返回完成 Promise。同步和后台均会在执行开始前发出 `subagent:created`，
 * 订阅方据此按 turnId 订阅该子任务的原生事件流。
 */
export async function startChildAgent(options: ChildAgentExecutionOptions): Promise<{
  completion: Promise<ChildAgentExecutionResult>;
}> {
  options.signal?.throwIfAborted();
  const record = options.record ?? createChildAgentRecord({
    agentKey: createAgentKey(), turnId: randomUUID(),
    parentAgentKey: options.parentAgent.key,
    parentTurnId: options.ctx.turnId ?? options.parentAgent.getTurns().slice(-1)[0]?.id ?? "",
    callId: options.ctx.callId ?? "", subAgentType: options.subAgentType,
    title: options.title, userText: options.userText,
  });
  const session = await options.parentAgent.createChildSession(record);
  const subAgent = options.createAgent(session);
  const bridge = createChildAgentBridge({ ...options, record, subAgent });
  if ("error" in bridge) throw new Error(bridge.error);

  // 先登记实例再发通知，保证订阅方收到 subagent:created 时一定能取到 agent.events。
  options.parentAgent.registerChildAgent(record.id, subAgent);
  options.parentAgent.events.emit("subagent:created", {
    turnId: record.id,
    parentTurnId: record.parentTurnId,
    parentAgentKey: options.parentAgent.key ?? "",
    agentKey: record.agentKey,
    callId: record.callId,
    subAgentType: options.subAgentType,
    title: options.title,
    async: record.async === true,
    status: "running",
    createdAt: record.startTime,
  });

  const dispose = bridge.subscribe(options.subscription);
  const abortChild = () => subAgent.abort();
  options.signal?.addEventListener("abort", abortChild, { once: true });
  const completion = (async () => {
    try {
      // Session creation can yield before the child has a request to abort.
      const result: ChildAgentRequestResult = options.signal?.aborted
        ? { status: "abort", wasCancelled: true }
        : await bridge.runRequest(options.message);
      bridge.finish(result.lastTurn, result.status, result.error);
      if (result.wasCancelled && !result.lastTurn) {
        await session.history?.update(record.agentKey, record.id, {
          status: record.status,
          endTime: record.endTime,
        });
      }
      return {
        ...result,
        metadata: bridge.metadata(),
        summarizeToolCalls: bridge.summarizeToolCalls,
      };
    } finally {
      options.signal?.removeEventListener("abort", abortChild);
      dispose();
      // 事件写入依赖订阅方的 finally 收口，实例引用要等到这里才释放。
      options.parentAgent.releaseChildAgent(record.id);
    }
  })();
  return { completion };
}

/** 启动后等待结果；取消信号可由调用方传入，事件仍可实时订阅。 */
export async function runChildAgent(options: ChildAgentExecutionOptions): Promise<ChildAgentExecutionResult> {
  const { completion } = await startChildAgent(options);
  return completion;
}
