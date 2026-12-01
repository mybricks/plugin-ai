import type { History, TurnRecord } from "../../../agent/src";
import { jsonStringifySafe } from "./json";

type ExportAgent = {
  key: string;
  kind?: string;
  protocol?: string;
  getTurnsForExport?: () => Promise<TurnRecord[]>;
  getCompactRecord?: () => unknown;
};

/** Shared by the chat panel and the window debugging entry. */
export async function exportRxAI(
  agent: ExportAgent,
  history: Pick<History, "load">,
  download: (file: { name: string; content: string }) => unknown,
): Promise<void> {
  const turns = agent.kind === "http" && agent.protocol === "agent-events"
    ? await agent.getTurnsForExport!()
    : await history.load(agent.key);
  const content = {
    agentKey: agent.key,
    exportedAt: new Date().toISOString(),
    turns,
    compactRecord: agent.getCompactRecord?.() ?? null,
  };
  await download({ name: `rxai-${Date.now()}.json`, content: jsonStringifySafe(content) });
}
