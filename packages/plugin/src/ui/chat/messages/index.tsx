import React, { useEffect, useLayoutEffect, useRef, useMemo, useState } from "react";
import classNames from "classnames";
import markdownit from "markdown-it";
import { TextShimmer } from "../../components/text-shimmer";
import { AttachmentsList } from "../../components/attachments";
import { ImagePreviewGroup } from "../../components/image-preview";
import { ElapsedTime } from "../../components/elapsed-time";
import type { MessageRecord } from "../use-session";
import type {
  ToolCallRecord,
  TurnErrorCode,
  WarmupIter,
} from "../../../../../agent/src/types";
import type { ToolUIChannel } from "../../../../../agent/src";
import type { ChatAgent } from "../chat-panel/use-agent";
import { AgentModeEnum, getConfigDirNameFromAgent, type CodeAgent } from "../../../../../agent/src";
import type { ActivePlanFile } from "../../../../../agent/src/mode-manager";
import { WRITE_TOOL_NAME } from "../../../../../agent/src/code-agent/tools/write";
import { EDIT_TOOL_NAME } from "../../../../../agent/src/code-agent/tools/edit";
import { MULTI_WRITE_TOOL_NAME } from "../../../../../agent/src/code-agent/tools/multi-write";
import { MULTI_EDIT_TOOL_NAME } from "../../../../../agent/src/code-agent/tools/multi-edit";
import type { ToolRenderer, ToolSummaryRenderer } from "./tool-renders/index";
import { flattenTurnParts, groupTurnParts, TURN_COLLAPSE_KEEP_TOOL_NAMES } from "./group-parts";
import { ToolCallGroup } from "./tool-call-group";
import { DefaultUserMessage } from "../chat-panel/user-message";
import { useChatPanel } from "../chat-panel/context";
import { isPlanFilePath, usePlanState } from "../../components/plan";
import { mountReferMentionsInContainer, unmountReferMentionsInContainer } from "../../components/refer-mention";
import css from "./index.less";
import messageSkinCss from "../../markdown/skin-message.less";
import { renderMermaidInContainer } from "../../markdown/mermaid";
import { alertsPlugin } from "../../markdown/alerts";
import { PlanFileCardWithContent } from "./action-cards/plan-card";
import { SuggestionsBlock } from "./action-cards/suggestions-card";
import { ActionBar } from "./action-bar";
import { context } from "../../../context";
import { ModelSelector } from "../../components/model-selector";
import type { ModelSelection } from "../../../../../request/src";
import { getPluginLocale, lang } from "../../../i18n";

/** 将通用网络失败映射为用户友好的提示；其余错误保留原始 message。 */
function toUserFriendlyError(msg?: string, errorCode?: TurnErrorCode, errorDisplay?: string): string {
  if (typeof errorDisplay === "string" && errorDisplay.trim()) return errorDisplay;
  const rawCode = errorCode ?? msg;
  const code = rawCode === "TURN_INCOMPLETE" || rawCode === "TURN_INTERRUPTED"
    ? "TURN_INCOMPLETE"
    : rawCode === "TURN_LOOP_DETECTED" || rawCode === "MODEL_AUTO_INTERRUPTED"
      ? "TURN_LOOP_DETECTED"
      : rawCode === "CONTEXT_COMPACTION_FAILED"
        ? rawCode
        : undefined;
  if (code === "TURN_INCOMPLETE") return lang.chat.turnInterrupted();
  if (code === "TURN_LOOP_DETECTED") return lang.chat.modelAutoInterrupted();
  if (code === "CONTEXT_COMPACTION_FAILED") return lang.chat.contextCompactionFailed();
  if (errorCode === "NETWORK_ERROR") return lang.chat.networkInterrupted();
  if (errorCode === "MODEL_ERROR") return lang.chat.serviceFailed();
  if (!msg) return lang.chat.serviceFailed();
  if (msg === 'Failed to fetch' || msg === 'Load failed') {
    return lang.chat.connectionFailed();
  }
  if (msg.includes('Invalid value')) {
    return lang.chat.serviceFailed();
  }
  return msg;
}

function getWarmupText(iter: WarmupIter): string {
  if (iter.operation === "context_compaction") {
    if (iter.status === "loading") {
      return iter.retryCount ? lang.chat.contextCompactionRetrying(iter.retryCount) : lang.chat.contextCompacting();
    }
    if (iter.status === "success") return lang.chat.contextCompactionCompleted();
    if (iter.status === "abort") return lang.chat.contextCompactionCancelled();
    if (iter.errorCode === "CONTEXT_COMPACTION_FAILED") return lang.chat.contextCompactionFailed();
  }
  return iter.content ?? "";
}


export interface HistoryCollapseConfig {
  /** iter 数量上限，超过后折叠更旧的 turns。默认 50 */
  maxIters?: number;
}

/** ActionBar 白名单项。不传时无默认按钮（空数组）。 */
export type ActionBarBuiltinItem = "copy" | "delete" | "retry";

export interface ActionBarCustomItem {
  key: string;
  title?: string;
  render: (ctx: { id: string }) => React.ReactNode;
}

export type ActionBarItem = ActionBarBuiltinItem | ActionBarCustomItem;

export interface MessageListProps {
  messages: MessageRecord[];
  /** 是否展示每轮的用户消息和时间。 */
  showUserMessage?: boolean;
  agent?: ChatAgent;
  /** 远端 Agent 的浏览器工具交互通道；本地 Agent 仍由 agent.getToolUI() 提供。 */
  toolUI?: ToolUIChannel;
  /** 当前活跃 turn 的运行阶段文案。 */
  activeStageText?: string;
  /** 当前运行阶段所属的 turn。 */
  activeTurnId?: string;
  finalizing?: boolean;
  /**
   * ActionBar 白名单配置。
   * - 不传：默认只展示复制
   * - 传递数组：按白名单顺序展示对应按钮
   */
  actionBar?: ActionBarItem[];
  /** 自定义重试行为；不传时默认调用 agent.retry。 */
  onRetry?: (turnId: string, selection?: ModelSelection) => void;
  /** 自定义删除行为；不传时默认调用 agent.deleteTurn。 */
  onDelete?: (turnId: string) => void;
  onExecutePlan?: (title: string) => void;
  canExecutePlan?: boolean;
  /** 消息列表为空时在区域内居中展示的自定义内容 */
  renderEmpty?: () => React.ReactNode;
  /** 粘在滚动区域底部的自定义 footer，例如 Sender */
  renderFooter?: () => React.ReactNode;
  /** 历史折叠游标 */
  collapseCursor?: {
    visibleStartIndex: number;
    collapsedCount: number;
    hasMore?: boolean;
    isLoadingMore?: boolean;
  };
  /** 历史展开回调 */
  onExpandHistory?: (type: "one" | "all" | "ten") => void | Promise<void>;
}

type MessageListRef = { scrollToBottom: () => void };

// ─── CollapseBar ──────────────────────────────────────────────────────────────

const CollapseBar = ({
  collapsedCount,
  isLoadingMore,
  onExpandOne,
  onExpandSecondary,
}: {
  collapsedCount: number;
  isLoadingMore: boolean;
  onExpandOne: () => void | Promise<void>;
  onExpandSecondary: () => void | Promise<void>;
}) => (
  <div className={css["collapse-bar"]}>
    <div className={css["collapse-bar-line"]} />
    <span className={css["collapse-bar-text"]}>
      {isLoadingMore ? lang.common.loading() : (collapsedCount > 0 ? lang.chat.historyCollapsed(collapsedCount) : lang.chat.moreHistory())}
    </span>
    {!isLoadingMore && (
      <div className={css["collapse-bar-actions"]}>
        <button className={css["collapse-bar-btn"]} onClick={() => { void onExpandOne(); }}>{lang.chat.expandOne()}</button>
        <button className={css["collapse-bar-btn"]} onClick={() => { void onExpandSecondary(); }}>
          {collapsedCount > 0 ? lang.chat.expandAll() : lang.chat.expandTen()}
        </button>
      </div>
    )}
    <div className={css["collapse-bar-line"]} />
  </div>
);

// ─── MessageList ──────────────────────────────────────────────────────────────

const DEFAULT_ACTION_BAR: ActionBarItem[] = [];

const MessageList = React.forwardRef<MessageListRef, MessageListProps>(
  function MessageListInner({ messages, showUserMessage = true, agent, toolUI, activeStageText, activeTurnId, finalizing, actionBar, onRetry, onDelete, onExecutePlan, canExecutePlan = true, renderEmpty, renderFooter, collapseCursor, onExpandHistory }, ref) {
  const resolvedActionBar = actionBar ?? DEFAULT_ACTION_BAR;
  const mainRef = useRef<HTMLElement>(null);
  const scrollerRef = useRef<AutoScroller | null>(null);
  const { activePlan } = usePlanState(agent);
  const visibleStartIndex = collapseCursor?.visibleStartIndex ?? 0;
  const collapsedCount = collapseCursor?.collapsedCount ?? 0;
  const collapseHasMore = collapseCursor?.hasMore ?? false;
  const isLoadingMore = collapseCursor?.isLoadingMore ?? false;
  const toolRendererMap = useMemo(() => {
    const map = new Map<string, ToolRenderer>();

    // 优先从 agent 的工具列表中提取自定义渲染器
    if (agent) {
      const tools = agent.getTools();
      for (const tool of tools) {
        if (tool.render) {
          map.set(tool.name, tool.render);
        }
      }
    }

    return map;
  }, [agent]);
  const toolSummaryRendererMap = useMemo(() => {
    const map = new Map<string, ToolSummaryRenderer>();

    // 自定义工具的聚合摘要渲染器（与 render 是两个独立字段）
    if (agent) {
      const tools = agent.getTools();
      for (const tool of tools) {
        if ((tool as any).summaryRender) {
          map.set(tool.name, (tool as any).summaryRender);
        }
      }
    }

    return map;
  }, [agent]);

  useEffect(() => {
    const s = new AutoScroller(mainRef.current!);
    scrollerRef.current = s;
    return () => s.destroy();
  }, []);

  React.useImperativeHandle(ref, () => ({
    scrollToBottom: () => scrollerRef.current?.forceScrollToBottom(),
  }), []);

  return (
    <main ref={mainRef} className={css["message-list"]}>
      <div className={css["message-list-inner"]}>
        {messages.length === 0 && renderEmpty ? (
          <div className={css["empty-state"]}>{renderEmpty()}</div>
        ) : (
          <>
            {(collapsedCount > 0 || collapseHasMore) && (
              <CollapseBar
                collapsedCount={collapsedCount}
                isLoadingMore={isLoadingMore}
                onExpandOne={() => onExpandHistory?.("one")}
                onExpandSecondary={() => onExpandHistory?.(collapsedCount > 0 ? "all" : "ten")}
              />
            )}
            {messages.map((record, index) => {
              if (index < visibleStartIndex) return null;
              const isLast = index === messages.length - 1;
              // 运行阶段只展示在它所属的 pending turn，避免 /connect 回放串到历史消息。
              const stageText =
                record.status === "pending" &&
                record.id === activeTurnId
                  ? activeStageText
                  : undefined;
              return (
                <MessageBubble
                  key={record.id}
                  record={record}
                  showUserMessage={showUserMessage}
                  toolRendererMap={toolRendererMap}
                  toolSummaryRendererMap={toolSummaryRendererMap}
                  actionBar={resolvedActionBar}
                  onRetry={isLast && record.status !== "pending" && !(finalizing && record.id === activeTurnId) ? onRetry : undefined}
                  onDelete={onDelete}
                  isLast={isLast}
                  agent={agent}
                  toolUI={toolUI}
                  stageText={stageText}
                  finalizing={finalizing && record.id === activeTurnId}
                  onExecutePlan={onExecutePlan}
                  canExecutePlan={canExecutePlan}
                  activePlan={activePlan}
                />
              );
            })}
          </>
        )}
        {activeStageText && !activeTurnId ? (
          <div className={css["iter-header"]} role="status">
            <div className={css["iter-header-content"]}>
              <TextShimmer className={css["iter-header-placeholder"]}>{activeStageText}</TextShimmer>
            </div>
          </div>
        ) : null}
        {renderFooter ? (
          <div className={css["message-list-footer"]}>{renderFooter()}</div>
        ) : null}
      </div>
    </main>
  );
  });

// ─── MessageBubble ────────────────────────────────────────────────────────────

const MessageBubble = React.memo(function MessageBubble({ record, showUserMessage, toolRendererMap, toolSummaryRendererMap, actionBar, onRetry, onDelete, isLast, agent, toolUI, stageText, finalizing, onExecutePlan, canExecutePlan = true, activePlan }: {
  record: MessageRecord;
  showUserMessage: boolean;
  toolRendererMap: Map<string, ToolRenderer>;
  toolSummaryRendererMap: Map<string, ToolSummaryRenderer>;
  actionBar: ActionBarItem[];

  onRetry?: (turnId: string, selection?: ModelSelection) => void;
  onDelete?: (turnId: string) => void;
  isLast?: boolean;
  agent?: ChatAgent;
  toolUI?: ToolUIChannel;
  stageText?: string;
  finalizing?: boolean;
  onExecutePlan?: (title: string) => void;
  canExecutePlan?: boolean;
  activePlan: ActivePlanFile | null;
}) {
  const { user, renderUserMessage, modelSelector, groupToolCalls } = useChatPanel();
  const userName = record.sender?.name ?? user?.name;
  const userAvatar = record.sender?.avatar ?? user?.avatar;
  const shouldShowUserHeader = Boolean(record.sender || user);
  // const { copilot } = useChatPanel();
  // const shouldShowCopilotHeader = Boolean(copilot);
  const isPlanRecord = isPlanModeRecord(record);
  const isCompletedPlanRecord =
    record.status === "success" &&
    Boolean(record.endTime) &&
    isPlanRecord;
  const planFile = useMemo(() => {
    if (!isCompletedPlanRecord) return null;
    return getActivePlanFileFromRecord(record, activePlan, getConfigDirNameFromAgent(agent));
  }, [record, isCompletedPlanRecord, activePlan, agent]);
  const shouldShowPlanCard =
    isCompletedPlanRecord &&
    Boolean(planFile?.content?.trim());
  const canOperatePlanCard = Boolean(isLast) && Boolean(agent);

  const turnBlocks = useMemo(
    () => groupTurnParts(
      flattenTurnParts(record.iterations, record.status === "pending"),
      groupToolCalls,
    ),
    [record.iterations, record.status, groupToolCalls],
  );
  const [turnExpanded, setTurnExpanded] = useState(false);
  // 重试或恢复时重新展示实时过程，完成后再次默认收起。
  useEffect(() => {
    if (record.status === "pending") setTurnExpanded(false);
  }, [record.status]);
  const lastBlock = turnBlocks[turnBlocks.length - 1];
  const hasFinalText = lastBlock?.kind === "iter-head" &&
    !("type" in lastBlock.part.iter && lastBlock.part.iter.type === "warmup") &&
    Boolean(lastBlock.part.iter.content?.trim());
  // 折叠时保留交付物类工具（见 TURN_COLLAPSE_KEEP_TOOL_NAMES），其余仍收起。
  const isFinalTextBlock = (block: (typeof turnBlocks)[number], index: number) =>
    hasFinalText && index === turnBlocks.length - 1 && block === lastBlock;
  const hasHiddenContent = turnBlocks.some((block, index) => {
    if (isFinalTextBlock(block, index)) return false;
    if (block.kind !== "tool-group") return true;
    return block.tools.some(tool => !TURN_COLLAPSE_KEEP_TOOL_NAMES.has(tool.name));
  });
  const canCollapseTurn = record.status === "success" && Boolean(record.endTime) && hasHiddenContent;
  const visibleBlocks = canCollapseTurn && !turnExpanded
    ? turnBlocks.flatMap((block, index) => {
        if (isFinalTextBlock(block, index)) return [block];
        if (block.kind !== "tool-group") return [];
        const keptTools = block.tools.filter(tool => TURN_COLLAPSE_KEEP_TOOL_NAMES.has(tool.name));
        return keptTools.length > 0 ? [{ ...block, tools: keptTools }] : [];
      })
    : turnBlocks;

  // 重试状态只属于触发它的 LLM iter，不能延续到工具执行后的下一轮 iter。
  const [retryState, setRetryState] = useState<{ step: number; attempt: number; maxRetries: number } | null>(null);
  const handleDeleteTurn = () => {
    if (onDelete) {
      onDelete(record.id);
      return;
    }
    const deleteTurn = (agent as Partial<CodeAgent> | undefined)?.deleteTurn;
    if (deleteTurn) void deleteTurn.call(agent, record.id);
  };
  const handleRetryTurn = (selection?: ModelSelection) => {
    if (onRetry) {
      onRetry(record.id, selection);
      return;
    }
    if (!agent) return;
    if (!agent.key) {
      if (selection) void agent.retry({ turnId: record.id, ...selection });
      else void agent.retry(record.id);
      return;
    }
    context.aiQueue.send(
      agent,
      async () => {
        if (selection) await agent.retry({ turnId: record.id, ...selection });
        else await agent.retry(record.id);
      },
      { message: lang.common.retry() }
    );
  };
  const handleRetryWithModel = (selection: Parameters<NonNullable<typeof modelSelector>["onSelect"]>[0]) => {
    modelSelector?.onSelect(selection);
    handleRetryTurn(selection);
  };

  // 订阅 llm:retry 事件
  useEffect(() => {
    if (!agent) return;

    const unsubscribeRetry = agent.events.on('llm:retry', ({ step, attempt, maxRetries }) => {
      // 只显示当前 pending record 的重试状态
      if (record.status === 'pending') {
        setRetryState({ step, attempt, maxRetries });
      }
    });

    // 当前 iter 成功返回后，无论接下来是执行工具还是进入下一轮 LLM，都不应继续显示它的重试信息。
    const unsubscribeComplete = agent.events.on('llm:complete', ({ step }) => {
      setRetryState((current) => current?.step === step ? null : current);
    });

    // 清理：当 record 不再 pending 时清空重试状态
    if (record.status !== 'pending') {
      setRetryState(null);
    }

    return () => {
      unsubscribeRetry();
      unsubscribeComplete();
    };
  }, [agent, record.status]);

  return (
    <div className={classNames(css["chat-bubble-container"], !isLast && css["chat-bubble-container--history"])}>
      {showUserMessage && <>
      <div className={css["chat-bubble-time"]}>{formatTime(record.startTime)}</div>
      <div className={classNames(css["chat-bubble"], css["user-bubble"])}>
        {shouldShowUserHeader && (
          <header className={css["chat-bubble-header"]}>
            <span className={css["chat-bubble-header-name"]}>{userName ?? lang.common.user()}</span>
            {userAvatar && (
              <div className={css["chat-bubble-header-avatar"]}>
                <img className={css["user-avatar"]} src={userAvatar} />
              </div>
            )}
          </header>
        )}
        <section className={classNames(css["chat-message-container"], css["user-message"])}>
          <div className={renderUserMessage ? css["user-message-body-custom"] : undefined}>
            {renderUserMessage ? renderUserMessage(record) : <UserMessageContent record={record} />}
          </div>
          {record.userAttachments.length > 0 && (
            <AttachmentsList
              className={css["attachments-list"]}
              attachments={record.userAttachments.filter((a) => a.type === "image") as any}
            />
          )}
          {record.userText && (
            <ActionBar className={css["user-action-bar"]}>
              <ActionBar.Copy key="copy" text={record.userText} meta={record.meta} />
            </ActionBar>
          )}
        </section>
      </div>
      </>}

      {/* AI 回复 —— 靠左 */}
      <div className={classNames(css["chat-bubble"], css["ai-bubble"])}>
        {/* Copilot 信息暂时不展示，后续确认需要时再恢复。
        {shouldShowCopilotHeader && (
          <header className={css["chat-bubble-header"]}>
            {copilot?.avatar && (
              <div className={css["chat-bubble-header-avatar"]}>
                <img className={css["user-avatar"]} src={copilot.avatar} />
              </div>
            )}
            <span className={css["chat-bubble-header-name"]}>{copilot?.name ?? "智能助手"}</span>
          </header>
        )}
        */}
        <section className={classNames(css["chat-message-container"], css["ai-message"])}>
          <div className={css["message-flow"]}>
            {canCollapseTurn && (
              <button
                type="button"
                className={css["turn-collapse-toggle"]}
                aria-expanded={turnExpanded}
                aria-label={turnExpanded ? lang.chat.collapseTurn() : lang.chat.expandTurn()}
                onClick={() => setTurnExpanded((expanded) => !expanded)}
              >
                <span>{lang.chat.turnElapsed(Math.max(0, Math.floor((record.endTime! - record.startTime) / 1000)))}</span>
                <svg className={classNames(css["turn-collapse-chevron"], turnExpanded && css["turn-collapse-chevron--expanded"])} width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                  <path d="M4.5 2.5L8 6L4.5 9.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            )}
            {/* 无任何 iteration 且 pending → 规划占位 */}
            {record.status === "pending" && record.iterations.length === 0 && !finalizing && (
              <div className={css["iter-header"]}>
                <div className={css["iter-header-content"]}>
                  {retryState && (
                    <span className={css["retry-info"]}>
                      {lang.chat.retryProgress(retryState.attempt, retryState.maxRetries)}
                    </span>
                  )}
                  <TextShimmer className={css["iter-header-placeholder"]}>{stageText ?? lang.chat.waitingForModel()}</TextShimmer>
                </div>
              </div>
            )}

            {/* 把 iterations 摊平为「文本/占位头部」与「连续工具调用」两种 block：
                只要中间没被文本打断，跨多个 iteration 的连续工具调用也会合并成一个 tool-group，
                是否折叠展示由 ChatPanel 的 groupToolCalls 开关决定（见 tool-call-group.tsx）。 */}
            {visibleBlocks.map((block) =>
              block.kind === "tool-group" ? (
                <ToolCallGroup
                  key={block.key}
                  tools={block.tools}
                  turn={record}
                  toolRendererMap={toolRendererMap}
                  toolSummaryRendererMap={toolSummaryRendererMap}
                  agent={agent}
                  toolUI={toolUI}
                  awaitingNext={block.awaitingNext}
                />
              ) : (
                <MessageIteration
                  key={block.key}
                  iter={block.part.iter}
                  isLastItem={block.part.isLastItem}
                  isPending={record.status === "pending"}
                  retryState={retryState}
                  stageText={stageText}
                />
              )
            )}

            {/* 已取消 */}
            {record.status === "abort" && (
              <div className={css["ai-chat-abort-tip"]}>{lang.chat.cancelled()}</div>
            )}

            {/* 错误 */}
            {record.status === "error" && (record.error || record.errorCode) && (
              <div className={css["ai-chat-error-code-block"]}>
                <div className={css["ai-chat-error-content"]}>{toUserFriendlyError(record.error, record.errorCode, record.errorDisplay)}</div>
                {onRetry && (
                  <div className={css["ai-chat-error-actions"]}>
                    {(!record.errorCode || record.errorCode === "MODEL_ERROR") && modelSelector && modelSelector.models.length > 1 && (
                      <ModelSelector
                        modelSelector={{
                          models: modelSelector.models,
                          selected: modelSelector.selected,
                          onSelect: handleRetryWithModel,
                        }}
                        syncSelected={false}
                        placement="top"
                        trigger={
                          <button className={css["retry-other-model-button"]}>
                            {lang.chat.retryWithOtherModel()}
                          </button>
                        }
                      />
                    )}
                    <button
                      className={css["retry-button"]}
                      onClick={() => handleRetryTurn()}
                    >
                      {lang.common.retry()}
                    </button>
                  </div>
                )}
              </div>
            )}

            {shouldShowPlanCard && planFile && (
              <PlanFileCardWithContent
                path={planFile.path}
                content={planFile.content}
                onExecute={canOperatePlanCard ? () => {
                  onExecutePlan?.(planFile.title ?? planFile.path);
                } : undefined}
                canExecute={canOperatePlanCard && canExecutePlan}
                // TODO: 先隐藏「废弃方案」入口，后续确认交互价值后再恢复。
                onAbandon={undefined}
                renderContent={(body) => <MarkdownMessage message={body} />}
              />
            )}

            {/* 建议选项（仅最后一条 turn、且 suggestions 已就绪时展示；与 plan card 互斥） */}
            {isLast && !shouldShowPlanCard && record.suggestions && !record.suggestionsDismissed && agent && (
              <SuggestionsBlock turnId={record.id} suggestions={record.suggestions} agent={agent} />
            )}
          </div>
        </section>
        {/* ActionBar：turn 结束后显示 */}
        {record.status !== "pending" && actionBar.length > 0 && (
          <ActionBar
            className={css["turn-action-bar"]}
            endTime={record.endTime ? formatTime(record.endTime) : undefined}
            hideUntilHover={!isLast}
          >
            {actionBar.map((item) => {
              if (typeof item === "string") {
                if (item === "copy") {
                  return <ActionBar.Copy key="copy" text={getTurnText(record)} />;
                }
                if (item === "delete" && (onDelete || agent)) {
                  return <ActionBar.Delete key="delete" onDelete={handleDeleteTurn} />;
                }
                if (item === "retry" && isLast && (onRetry || agent) && record.status !== "abort") {
                  return <ActionBar.Retry key="retry" onRetry={() => handleRetryTurn()} />;
                }
                return null;
              }
              return <React.Fragment key={item.key}>{item.render({ id: record.id })}</React.Fragment>;
            })}
          </ActionBar>
        )}
      </div>
    </div>
  )
});

/** 单个 iter 的「头部」：文本 / warmup / 规划中占位。不再负责渲染 toolCalls（已上移到 MessageBubble 的 turnBlocks）。 */
const MessageIteration = React.memo(function MessageIteration({
  iter,
  isLastItem,
  isPending,
  retryState,
  stageText,
}: {
  iter: MessageRecord["iterations"][number];
  isLastItem: boolean;
  isPending: boolean;
  retryState: { step: number; attempt: number; maxRetries: number } | null;
  stageText?: string;
}) {
  if (iter.type === "warmup") {
    const warmupIter = iter as WarmupIter;
    // 与旧版行为一致：失败和取消由 turn 级错误/取消提示统一表达，
    // 不在 warmup 记录中重复展示。
    if (warmupIter.status === "error" || warmupIter.status === "abort") return null;
    const isLoading = warmupIter.status === "loading";
    const warmupText = getWarmupText(warmupIter);
    return (
      <div className={css["iter-header"]}>
        <div className={css["iter-header-content"]}>
          {isLoading ? (
            <TextShimmer className={css["iter-header-placeholder"]}>{warmupText}</TextShimmer>
          ) : (
            <span>{warmupText}</span>
          )}
        </div>
        <ElapsedTime startTime={warmupIter.startTime} endTime={warmupIter.endTime} className={css["planning-elapsed"]} />
      </div>
    );
  }

  const llmDone = iter.endTime !== undefined;
  const llmStreaming = isLastItem && isPending && !llmDone;
  // 有思考内容时，它是「模型响应中」之后的下一个阶段；正文开始或该 iter 完成后不再展示。
  // 三个状态共用 iter.startTime 做累计计时，因此只需互斥展示，不需要额外的时间字段。
  const isThinking = Boolean(iter.thinkingContent) && !iter.content && llmStreaming;
  const shouldShowResponsePlaceholder = !isThinking && iter.toolCalls.length === 0 && isPending;

  // 工具调用由外层 ToolCallGroup 渲染；已结束且没有正文的思考不留下空白历史节点。
  if (!iter.content && !isThinking && !shouldShowResponsePlaceholder) return null;

  return (
    <>
      {isThinking && iter.thinkingContent && (
        <ThinkingCard
          thinkingContent={iter.thinkingContent}
          llmStreaming={llmStreaming}
          startTime={iter.startTime}
          endTime={iter.endTime}
        />
      )}

      <div className={css["iter-header"]}>
        {iter.content ? (
          <>
            <div className={css["iter-header-content"]}>
              {retryState && isLastItem && isPending && (
                <span className={css["retry-info"]}>
                  {lang.chat.retryProgress(retryState.attempt, retryState.maxRetries)}
                </span>
              )}
              <MarkdownMessage message={iter.content} />
            </div>
          </>
        ) : shouldShowResponsePlaceholder ? (
          <>
            <div className={css["iter-header-content"]}>
              {retryState && isLastItem && (
                <span className={css["retry-info"]}>
                  {lang.chat.retryProgress(retryState.attempt, retryState.maxRetries)}
                </span>
              )}
              <TextShimmer className={css["iter-header-placeholder"]}>{stageText ?? lang.chat.waitingForModel()}</TextShimmer>
            </div>
            {iter.startTime && <ElapsedTime startTime={iter.startTime} endTime={iter.endTime} className={css["planning-elapsed"]} />}
          </>
        ) : null}
      </div>
    </>
  );
});


interface CollapsibleUserMessageProps {
  text: string;
  renderContent: (text: string) => React.ReactNode;
}

// 仅限制首次渲染的工作量；是否折叠仍由渲染高度决定。
const USER_MESSAGE_RENDER_PREVIEW_LENGTH = 2000;

const CollapsibleUserMessage = ({ text, renderContent }: CollapsibleUserMessageProps) => {
  const bodyRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const limitRef = useRef<HTMLDivElement>(null);
  const [needsCollapse, setNeedsCollapse] = useState(false);
  const [collapsed, setCollapsed] = useState(true);
  const [fullTextNeeded, setFullTextNeeded] = useState<string | null>(null);
  const usingPreview = collapsed && text.length > USER_MESSAGE_RENDER_PREVIEW_LENGTH && fullTextNeeded !== text;

  useLayoutEffect(() => {
    const body = bodyRef.current;
    const content = contentRef.current;
    const limit = limitRef.current;
    if (!body || !content || !limit) return;
    const measure = () => {
      const overflows = content.getBoundingClientRect().height > limit.getBoundingClientRect().height + 0.5;
      if (usingPreview && !overflows) {
        // 预览没有超高时必须测量完整内容，不能根据字数猜测。
        setFullTextNeeded(text);
      } else {
        setNeedsCollapse(overflows);
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    observer.observe(limit);
    return () => observer.disconnect();
  }, [text, usingPreview, collapsed]);

  return (
    <div className={css["collapsible-message"]}>
      <div ref={limitRef} className={css["collapsible-limit"]} aria-hidden="true" />
      <div ref={bodyRef} className={classNames(css["collapsible-body"], needsCollapse && collapsed && css["collapsible-body--collapsed"])}>
        <div ref={contentRef}>{renderContent(usingPreview ? text.slice(0, USER_MESSAGE_RENDER_PREVIEW_LENGTH) : text)}</div>
      </div>
      {needsCollapse && <button
        className={css["collapsible-toggle"]}
        onClick={() => {
          if (!collapsed && bodyRef.current) bodyRef.current.scrollTop = 0;
          setCollapsed(!collapsed);
        }}
      >
        {collapsed ? lang.chat.expand() : lang.chat.collapse()}
      </button>}
    </div>
  );
};

const UserMessageContent = ({ record }: { record: MessageRecord }) => {
  const hasInlineTokens = !!record.meta?.chips?.length || record.userText.includes("[$mbs-template:");
  const isMarkdown = !record.meta?.focus
    && !hasInlineTokens
    && /!\[[^\]]*]\([^)]+\)/.test(record.userText);

  return (
    <CollapsibleUserMessage
      text={record.userText}
      renderContent={(text) =>
        isMarkdown
          ? <MarkdownMessage message={text} className={css["user-message-text"]} />
          : <DefaultUserMessage record={text === record.userText ? record : { ...record, userText: text }} />
      }
    />
  );
};

function getActivePlanFileFromRecord(
  record: MessageRecord,
  activePlan: ActivePlanFile | null,
  configDirName?: string,
): ActivePlanFile | null {
  if (!activePlan || activePlan.status !== "active" || !activePlan.content.trim()) return null;

  const relatedPlanPaths = new Set<string>();

  for (const iter of record.iterations) {
    if (iter.type === "warmup") continue;

    for (const tool of iter.toolCalls) {
      for (const path of getPlanPathsFromTool(tool, configDirName)) {
        relatedPlanPaths.add(path);
      }
    }
  }

  return relatedPlanPaths.has(activePlan.path.replace(/^\/+/, "")) ? activePlan : null;
}

function getPlanPathsFromTool(tool: ToolCallRecord, configDirName?: string): string[] {
  const normalizePlanPath = (path: unknown) => {
    if (typeof path !== "string" || !path) return null;
    const normalized = path.replace(/^\/+/, "");
    return isPlanFilePath(normalized, configDirName) ? normalized : null;
  };

  if (tool.name === WRITE_TOOL_NAME || tool.name === EDIT_TOOL_NAME) {
    const path = normalizePlanPath(tool.args?.path);
    return path ? [path] : [];
  }

  if (tool.name === MULTI_WRITE_TOOL_NAME) {
    const files: Array<{ path?: string }> = Array.isArray(tool.args?.files) ? tool.args.files : [];
    return files.map((file) => normalizePlanPath(file.path)).filter(Boolean) as string[];
  }

  if (tool.name === MULTI_EDIT_TOOL_NAME) {
    const edits: Array<{ path?: string }> = Array.isArray(tool.args?.edits) ? tool.args.edits : [];
    return edits.map((edit) => normalizePlanPath(edit.path)).filter(Boolean) as string[];
  }

  return [];
}

const ThinkingCard = ({
  thinkingContent,
  llmStreaming,
  startTime,
  endTime,
}: {
  thinkingContent: string;
  llmStreaming: boolean;
  startTime: number;
  endTime?: number;
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className={css["think-card"]}>
      <button
        type="button"
        className={css["think-card-header"]}
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        aria-label={expanded ? lang.chat.collapse() : lang.chat.expand()}
      >
        {llmStreaming ? (
          <TextShimmer className={css["think-card-title"]}>{lang.chat.thinkingInProgress()}</TextShimmer>
        ) : (
          <span className={css["think-card-title"]}>{lang.chat.thinking()}</span>
        )}
        <ElapsedTime
          startTime={startTime}
          endTime={llmStreaming ? undefined : endTime}
          className={css["think-card-duration"]}
          showImmediately
        />
        <span className={css["think-card-toggle"]} aria-hidden="true">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: expanded ? "rotate(90deg)" : "none", transition: "transform 0.2s" }} width="1em" height="1em"><path d="m9 6 6 6-6 6" /></svg>
        </span>
      </button>
      {expanded && (
        <div className={css["think-card-body"]}>
          <MarkdownMessage message={thinkingContent} />
        </div>
      )}
    </div>
  );
};

// ─── MarkdownMessage ──────────────────────────────────────────────────────────

function getOpenableLinkHref(anchor: HTMLAnchorElement): string | null {
  const href = anchor.getAttribute("href");
  if (!href) return null;

  try {
    const url = new URL(href, window.location.href);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:" || url.protocol === "tel:") {
      return url.href;
    }
  } catch {
    return null;
  }

  return null;
}

const MarkdownMessage = ({ message, className }: { message: string; className?: string }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [previewVisible, setPreviewVisible] = useState(false);
  const [previewCurrent, setPreviewCurrent] = useState(0);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const { markdownSkin, markdownit: markdownitConfig } = useChatPanel();

  // 优先使用外部自定义皮肤，否则回退内置 skin-message
  const skinClass = markdownSkin?.message ?? messageSkinCss["markdown-skin-message"];
  const md = useMemo(() => {
    const instance = markdownit({ linkify: true }).use(alertsPlugin);
    markdownitConfig?.configure?.(instance);
    // 仅自动识别带协议的链接。否则 `TASKS.md` 会被 linkify-it 当成 `.md` 域名而误转成链接。
    instance.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
    return instance;
  }, [markdownitConfig]);

  useEffect(() => {
    if (!ref.current) return;

    unmountReferMentionsInContainer(ref.current);
    ref.current.innerHTML = md.render(message);

    Array.from(ref.current.querySelectorAll<HTMLAnchorElement>("a[href]")).forEach((anchor) => {
      if (!getOpenableLinkHref(anchor)) return;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    });

    // 识别已注册 scheme（如 task://）的引用链接，原地替换为可 hover 的引用卡片
    mountReferMentionsInContainer(ref.current);

    // 渲染 mermaid 流程图（异步，不阻塞内容展示）
    renderMermaidInContainer(ref.current).catch(() => {});

    const nextImageUrls = Array.from(ref.current.querySelectorAll("img"))
      .map((img) => img.getAttribute("src") ?? "")
      .filter(Boolean);

    setImageUrls((prev) => {
      if (prev.length === nextImageUrls.length && prev.every((src, index) => src === nextImageUrls[index])) {
        return prev;
      }
      return nextImageUrls;
    });
  }, [message, md]);

  useEffect(() => () => {
    if (ref.current) unmountReferMentionsInContainer(ref.current);
  }, []);

  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (anchor) {
      const href = getOpenableLinkHref(anchor);
      if (href) {
        event.preventDefault();
        event.stopPropagation();
        window.open(href, "_blank", "noopener,noreferrer");
        return;
      }

      // Markdown 的原生锚点会自行处理 file: 等非白名单协议；这里必须显式
      // 拦截，避免消息内容借由普通链接打开本地文件或其他未知协议。
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    const image = target?.closest?.("img") as HTMLImageElement | null;
    if (!image) return;

    const images = Array.from(ref.current?.querySelectorAll("img") ?? []);
    const index = images.indexOf(image);
    if (index === -1) return;

    const nextImageUrls = images
      .map((img) => img.getAttribute("src") ?? img.src ?? img.currentSrc ?? "")
      .filter(Boolean);

    event.preventDefault();
    event.stopPropagation();
    setImageUrls(nextImageUrls);
    setPreviewCurrent(index);
    setPreviewVisible(true);
  };

  return (
    <>
      <div className={classNames(css["message-content"], skinClass, className)} ref={ref} onClick={handleClick} />
      <ImagePreviewGroup
        images={imageUrls}
        visible={previewVisible}
        current={previewCurrent}
        onVisibleChange={setPreviewVisible}
        onCurrentChange={setPreviewCurrent}
      />
    </>
  );
};

export { MessageList };

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isPlanModeRecord(record: MessageRecord): boolean {
  return record.iterations.some((iter) => (iter as any).type !== "warmup" && (iter as any).mode === AgentModeEnum.Plan);
}

/** 提取一个 turn 中所有 iter 的文本内容，用于复制 */
function getTurnText(record: MessageRecord): string {
  return record.iterations
    .filter((iter) => (iter as any).type !== "warmup")
    .map((iter) => (iter as any).content ?? "")
    .filter(Boolean)
    .join("\n\n");
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const isSameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  const locale = getPluginLocale() === "en" ? "en-US" : "zh-CN";
  const options: Intl.DateTimeFormatOptions = isSameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : d.getFullYear() === now.getFullYear()
      ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
      : { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
  return new Intl.DateTimeFormat(locale, options).format(d);
}

// ─── AutoScroller ─────────────────────────────────────────────────────────────

type DebouncedFunction<T extends (...args: any[]) => void> = ((...args: Parameters<T>) => void) & {
  cancel: () => void;
};

function createDebouncedFunction<T extends (...args: any[]) => void>(fn: T, wait: number): DebouncedFunction<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const debounced = ((...args: Parameters<T>) => {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, wait);
  }) as DebouncedFunction<T>;

  debounced.cancel = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };

  return debounced;
}

class AutoScroller {
  private isLockedToBottom = true;
  private resizeObserver: ResizeObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private scrollRafId: number | null = null;
  private lastClientHeight = 0;
  private lastScrollHeight = 0;
  private boundHandleScroll = this.handleScroll.bind(this);
  private scheduleResizeScrollToBottom = createDebouncedFunction(() => {
    if (!this.isLockedToBottom) return;
    this.scheduleScrollToBottom();
  }, 120);

  constructor(private container: HTMLElement) {
    if (!container) return;
    this.lastClientHeight = container.clientHeight;
    this.lastScrollHeight = container.scrollHeight;
    container.addEventListener("scroll", this.boundHandleScroll);
    this.resizeObserver = new ResizeObserver(() => {
      const nextClientHeight = this.container.clientHeight;
      const nextScrollHeight = this.container.scrollHeight;
      const heightChanged = nextClientHeight !== this.lastClientHeight;
      const contentHeightChanged = nextScrollHeight !== this.lastScrollHeight;

      this.lastClientHeight = nextClientHeight;
      this.lastScrollHeight = nextScrollHeight;

      if (this.isLockedToBottom && (heightChanged || contentHeightChanged)) {
        this.scheduleResizeScrollToBottom("resize-height-or-content");
      }
    });
    this.resizeObserver.observe(container);
    this.mutationObserver = new MutationObserver(() => {
      if (this.isLockedToBottom) this.scheduleScrollToBottom();
    });
    this.mutationObserver.observe(container, { childList: true, subtree: true, characterData: true });
  }

  handleScroll() {
    const { scrollTop, scrollHeight, clientHeight } = this.container;
    this.isLockedToBottom = Math.abs(scrollHeight - scrollTop - clientHeight) <= 5;
  }

  /** 用 rAF 节流，同一帧内多次触发只滚动一次 */
  scheduleScrollToBottom() {
    if (this.scrollRafId !== null) return;
    this.scrollRafId = requestAnimationFrame(() => {
      this.scrollRafId = null;
      this.scrollToBottom();
    });
  }

  scrollToBottom() {
    this.container.scrollTop = this.container.scrollHeight;
  }

  /** 强制锁底并立即滚到底（用于 turn:start / turn:end） */
  forceScrollToBottom() {
    this.isLockedToBottom = true;
    this.scrollToBottom();
  }

  destroy() {
    this.scheduleResizeScrollToBottom.cancel();
    if (this.scrollRafId !== null) {
      cancelAnimationFrame(this.scrollRafId);
      this.scrollRafId = null;
    }
    this.mutationObserver?.disconnect();
    this.resizeObserver?.disconnect();
    this.container?.removeEventListener("scroll", this.boundHandleScroll);
  }
}
