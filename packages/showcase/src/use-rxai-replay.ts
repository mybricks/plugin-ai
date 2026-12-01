import { useRef, useState, type ChangeEvent } from "react";
import { assertEmptyWorkspace, parseReplay, replayStep, type ReplayRecord } from "./rxai-replay";

/** Controls replay independently of the showcase designer UI. */
export function useRxaiReplay() {
  const replayInputRef = useRef<HTMLInputElement | null>(null);
  const [replay, setReplay] = useState<ReplayRecord | null>(null);
  const [replayCursor, setReplayCursor] = useState(0);
  const [replayTarget, setReplayTarget] = useState("each");
  const [replayRunning, setReplayRunning] = useState(false);
  const [replayFailed, setReplayFailed] = useState(false);
  const [replayMessage, setReplayMessage] = useState("");
  const [replayResult, setReplayResult] = useState<{ live: string; recorded: string } | null>(null);

  const loadReplay = async (name: string, text: string) => {
    const record = parseReplay(text);
    await assertEmptyWorkspace();
    setReplay(record); setReplayCursor(0); setReplayTarget("each"); setReplayResult(null); setReplayFailed(false);
    setReplayMessage(`已载入 ${name}，包含 ${record.checks.length} 次检查。`);
  };

  const importReplay = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try { await loadReplay(file.name, await file.text()); }
    catch (error) { window.alert(error instanceof Error ? error.message : "导入复现记录失败"); }
  };

  const importLocalReplay = async (name: string) => {
    try {
      const response = await fetch(`/__showcase/rxai?${new URLSearchParams({ name })}`);
      if (!response.ok) throw new Error(`读取本地复现记录失败 (${response.status})`);
      await loadReplay(name, await response.text());
    } catch (error) { window.alert(error instanceof Error ? error.message : "导入复现记录失败"); }
  };

  const advanceReplay = async () => {
    if (!replay || replayRunning) return;
    setReplayRunning(true);
    let cursor = replayCursor;
    try {
      if (cursor === 0) await assertEmptyWorkspace();
      const nextCheck = replay.checks.findIndex((index) => index >= cursor);
      const target = replayTarget === "each" ? nextCheck : Number(replayTarget);
      if (replayTarget !== "end" && (target < nextCheck || target < 0)) throw new Error("请选择尚未执行的检查节点。");
      const end = replayTarget === "end" ? replay.steps.length - 1 : replay.checks[target];
      if (end === undefined) throw new Error("检查节点不存在。");
      while (cursor <= end) {
        const result = await replayStep(replay.steps[cursor]);
        cursor++;
        setReplayCursor(cursor);
        if (result.live !== undefined) {
          setReplayResult({ live: result.live, recorded: result.recorded ?? "" });
          setReplayMessage(`已完成第 ${replay.checks.indexOf(cursor - 1) + 1} / ${replay.checks.length} 次 check-status。`);
        }
      }
      if (cursor === replay.steps.length) setReplayMessage("已执行到记录末尾。");
    } catch (error) {
      setReplayFailed(true);
      setReplayMessage(`复现在第 ${cursor + 1} 个工具调用处停止，请清空页面后重新导入：${error instanceof Error ? error.message : String(error)}`);
    } finally { setReplayRunning(false); }
  };

  return {
    replayInputRef, replay, replayCursor, replayTarget, setReplayTarget,
    replayRunning, replayFailed, replayMessage, replayResult, importReplay, importLocalReplay, advanceReplay,
  };
}
