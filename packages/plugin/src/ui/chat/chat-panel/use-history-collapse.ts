import { useCallback, useMemo, useState } from "react";
import type { MessageRecord } from "../use-session";

// ─── 折叠边界计算 ─────────────────────────────────────────────────────────────

function getIterLength(record: MessageRecord): number {
  return Array.isArray(record.iterations) ? record.iterations.length : 0;
}

/** 计算自动折叠边界：返回折叠区尾部 index（exclusive），0 表示不需要折叠。
 *
 * 规则：
 * - 最新 clear 分界之前的消息默认折叠，分界本身可见
 * - 从尾往前累加已完成 turn 的 iter 数
 * - 跳过 pending turn（永远展示）
 * - 累计超过 maxIters 时，当前 turn 及更早的全部折叠
 */
export function calcFoldBoundary(messages: MessageRecord[], maxIters: number): number {
  let iterCount = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const record = messages[i];
    if (record.contextClear !== undefined) return i;
    if (record.status === "pending") continue;
    const iterLen = getIterLength(record);
    if (isValidMaxIters(maxIters) && iterCount + iterLen > maxIters) {
      return i + 1;
    }
    iterCount += iterLen;
  }
  return 0;
}

export function toggleClearBoundary(visibleStartIndex: number, clearIndex: number): number {
  return visibleStartIndex >= clearIndex ? 0 : clearIndex;
}

function isValidMaxIters(maxIters: number): boolean {
  return Number.isFinite(maxIters) && maxIters > 0;
}

// ─── useHistoryCollapse ───────────────────────────────────────────────────────

export interface HistoryCollapseResult {
  collapseCursor: {
    visibleStartIndex: number;
    collapsedCount: number;
  };
  onExpandHistory: (type: "one" | "all") => void;
  onToggleClearHistory: (index: number) => void;
}

const FALLBACK_CURSOR = {
  visibleStartIndex: 0,
  collapsedCount: 0,
};

/**
 * 管理超长历史折叠的全部状态与派生值。
 *
 * 核心模型：**最新 turn 版本 + 展开游标 + iter 上限**
 *
 * - 自动折叠：用 maxIters 从尾部反推自动边界 foldBoundary
 * - 手动展开：记录本次展开后的 visibleStartIndex
 * - 新 turn 追加：最新 turn 改变，展开游标失效，回到自动折叠
 * - 向前分页：只会 prepend 更早 turn，最新 turn 不变，保留用户的展开状态
 */
export function useHistoryCollapse(
  messages: MessageRecord[],
  maxIters: number
): HistoryCollapseResult {
  const [cursor, setCursor] = useState<{ visibleStartIndex: number; atLatestTurnId?: string } | null>(null);
  const isValid = Array.isArray(messages);
  const foldBoundary = useMemo(() => isValid ? calcFoldBoundary(messages, maxIters) : 0, [messages, maxIters, isValid]);
  const latestTurnId = messages[messages.length - 1]?.id;
  let visibleStartIndex: number;
  if (!isValid) {
    visibleStartIndex = 0;
  } else if (cursor != null && cursor.atLatestTurnId === latestTurnId) {
    visibleStartIndex = Math.min(cursor.visibleStartIndex, foldBoundary);
  } else {
    visibleStartIndex = foldBoundary;
  }

  const onExpandHistory = useCallback((type: "one" | "all") => {
    if (!isValid) return;
    try {
      if (type === "all") {
        if (messages.length <= 0) return;
        setCursor({ visibleStartIndex: 0, atLatestTurnId: latestTurnId });
        return;
      }

      const targetIndex = visibleStartIndex - 1;
      if (targetIndex < 0) return;
      setCursor({ visibleStartIndex: targetIndex, atLatestTurnId: latestTurnId });
    } catch {
      // 折叠交互失败时保持当前渲染，不影响聊天主体。
    }
  }, [isValid, latestTurnId, messages.length, visibleStartIndex]);

  const onToggleClearHistory = useCallback((index: number) => {
    setCursor({ visibleStartIndex: toggleClearBoundary(visibleStartIndex, index), atLatestTurnId: latestTurnId });
  }, [visibleStartIndex, latestTurnId]);

  if (!isValid) {
    return {
      collapseCursor: FALLBACK_CURSOR,
      onExpandHistory: () => {},
      onToggleClearHistory: () => {},
    };
  }

  return {
    collapseCursor: { visibleStartIndex, collapsedCount: visibleStartIndex },
    onExpandHistory,
    onToggleClearHistory,
  };
}
