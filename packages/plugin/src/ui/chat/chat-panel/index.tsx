import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import classNames from "classnames";
import { Sender, SenderRef, SenderProps } from "../../components/sender";
import { context } from "../../../context";
import { lang } from "../../../i18n";
import { chipRegistry } from "../../../sandbox/setup";
import { mentionRegistry } from "../../../sandbox/mention-registry";
import type { AgentMode } from "../../../../../agent/src";
import type { ToolUIChannel } from "../../../../../agent/src";
import type { AttachProcessor } from "../../../content-limits";
import type { MentionProvider } from "../../components/types";
import { TodoArea } from "../../components/todo-area";
import { MessageList } from "../messages";
import "../messages/tool-renders/register";
import type { ActionBarItem, HistoryCollapseConfig } from "../messages";
import { useHistoryCollapse } from "./use-history-collapse";
import { Header } from "./header";
import { ChatPanelProvider } from "./context";
import type { ChatMarkdownItConfig, MarkdownSkinConfig, MessagesRenderVariant } from "./context";
import type { MessageRecord } from "../use-session";
import { useAgent, type ChatAgent } from "./use-agent";
import type { SessionStageTextResolver } from "./session-status";
import css from "./index.less";

interface User {
  name?: string;
  avatar?: string;
}

type InputArea = "toolBlock" | "todoArea" | "sender";

/** 兼容设计器 change 的工具栏布局；未匹配时保留 header 的默认间距。 */
function useDesignerHeaderPadding(panelRef: React.RefObject<HTMLElement>): number | undefined {
  const [paddingRight, setPaddingRight] = React.useState<number>();

  useEffect(() => {
    let ancestor = panelRef.current?.parentElement;
    for (let level = 0; ancestor && level < 5; level++) {
      const toolbar = Array.from(ancestor.children).find((element) =>
        Array.from(element.classList).some((name) => name.startsWith("toolbar-")),
      );
      if (toolbar) {
        if (toolbar.children.length === 1) setPaddingRight(36);
        else if (toolbar.children.length === 2) setPaddingRight(60);
        return;
      }
      ancestor = ancestor.parentElement;
    }
  }, [panelRef]);

  return paddingRight;
}

/** 工具交互优先；待办区仅在最近一轮成功且输入区可用时展示。 */
function resolveInputArea(toolActive: boolean, loading: boolean, disabled: boolean, hasTodo: boolean, lastTurnSucceeded: boolean): InputArea {
  if (toolActive) return "toolBlock";
  if (!loading && !disabled && hasTodo && lastTurnSucceeded) return "todoArea";
  return "sender";
}

export type ChatPanelSize = "small" | "medium" | "large";

export interface ChatPanelProps {
  user?: User;
  copilot?: User;
  /** 是否展示 Header，默认 true；传函数时自定义渲染 Header */
  header?: boolean | (() => React.ReactNode);
  /** agent 实例 */
  agent?: ChatAgent;
  /** 覆盖消息列表使用的工具 UI 回传通道。 */
  toolUI?: ToolUIChannel;
  /** 上传文件回调，不传时回退到 context.pluginParams.onUpload */
  onUpload?: (file: File) => Promise<string>;
  /** Header 标题，不传时读 context.name */
  title?: string;
  /**
   * 用户消息自定义渲染函数（只有 record）。
   * 返回 ReactNode，替换消息气泡中的默认文本展示。
   */
  renderUserMessage?: (record: MessageRecord) => React.ReactNode;
  /**
   * @deprecated ChatPanelList 内部已改用默认 focus 内容串；该入口仅为外部兼容保留。
   * 输入框上方 focus 区域的渲染函数。
   * 返回 ReactNode，展示当前聚焦的组件 / 区域信息。
   */
  renderFocus?: () => React.ReactNode;
  /** 是否禁用 ChatPanel；由调用方显式控制，不读取 context.disabled */
  disabled?: boolean;
  /**
   * ⚠️ 试验性 API，后续版本将移除。
   * 在附件上传按钮之后插入自定义渲染内容。
   */
  renderAttachmentSuffix?: () => React.ReactNode;
  /** 判断输入框当前内容是否为默认 focus 内容串 */
  matchDefaultFocusContent?: SenderProps["matchDefaultFocusContent"];
  /** Sender 普通 placeholder，不传时使用默认问候文案 */
  placeholder?: SenderProps["placeholder"];
  /** 命中默认 focus 内容串时展示的 placeholder */
  defaultFocusPlaceholder?: SenderProps["defaultFocusPlaceholder"];
  /**
   * 消息列表为空时，在 Sender 上方渲染的自定义内容（如引导语、快捷指令卡片等）。
   * 返回 ReactNode；有消息后自动隐藏。
   */
  renderEmpty?: () => React.ReactNode;
  /**
   * 在 Sender 下方渲染的自定义内容。
   * 返回 ReactNode；随 Sender 一起渲染，不受消息数量影响。
   */
  renderSenderFooter?: () => React.ReactNode;
  /** 面板尺寸，默认 small；通过 CSS 变量控制消息列表、Sender 和卡片间距/字号 */
  size?: ChatPanelSize;
  /** 消息内工具调用的展示形态，默认 card。 */
  messagesRenderVariant?: MessagesRenderVariant;
  /**
   * 是否把同一 turn 内连续的工具调用（中间没有被文本打断）合并为一个可折叠分组，
   * 收起时只展示状态图标 + 最新工具名 + 聚合耗时，与 messagesRenderVariant 正交。默认 false。
   */
  groupToolCalls?: boolean;
  /**
   * 是否让消息滚动容器包含 Sender 区域。
   * 默认 false，保持 Sender 位于消息滚动容器外部的旧布局；
   * 开启后 Sender 会作为 sticky footer 渲染在消息滚动容器底部，同时保留 MessageList.scrollToBottom 能力。
   */
  scrollWithSender?: boolean;
  /** 自定义根元素类名，用于覆盖 ChatPanel CSS 变量 */
  className?: string;
  /** 自定义根元素样式，可直接传入 CSS 变量做局部调节 */
  style?: React.CSSProperties;
  /**
   * Markdown 皮肤配置，允许覆盖消息 / plan 场景的 markdown 渲染 class。
   * - message：AI 消息内容的皮肤，默认内置 skin-message
   * - plan：计划卡片 body 的皮肤，默认内置 skin-plan
   */
  markdownSkin?: MarkdownSkinConfig;
  /**
   * messages 专用 Markdown 扩展配置。
   * 只影响消息区 MarkdownMessage，不影响 plan / PRD 等其他渲染入口。
   */
  markdownit?: ChatMarkdownItConfig;
  /**
   * 超长历史折叠配置。
   * - maxIters：iter 数量上限，超过后折叠旧 turns，默认 50
   */
  historyCollapse?: HistoryCollapseConfig;
  /**
   * ActionBar 白名单配置。
   * - 不传：默认只展示复制
   * - 传递数组：按白名单展示对应按钮
   */
  actionBar?: ActionBarItem[];
  /**
   * 是否将模式选择器和模型选择器渲染在 renderFocus / 附件区域下方、输入框上方。
   * 默认 false（保持渲染在底部操作栏左侧）。
   */
  selectorRenderInTop?: boolean;
  /**
   * 附件前置处理器列表。
   * - type: "file"  → match 测文件名，process 对 File 做转换
   * - type: "link"  → match 测完整 URL，process 对 LinkAttachment 做转换
   * ChatPanel 会根据 agent 类型自动选择 processInSandbox 还是 process，调用方无需关心。
   * 图片（image/*）始终走 attachment 流程，不受此配置影响。
   */
  attachProcessors?: AttachProcessor[];
  /** 自定义 mention 注册源，透传给 Sender */
  mentions?: MentionProvider[];
  /** 覆盖当前 Agent 运行阶段的默认展示文案。 */
  resolveSessionStageText?: SessionStageTextResolver;
  /**
   * 在 Header 清空/导出按钮之前插入自定义内容（如宿主的状态图标+文案）。
   * 入参 ctx.overlay 是一个覆盖层操作句柄：调用 overlay.open(node) 可以让该 node
   * 覆盖在消息列表区域上方展示，overlay.close() 收起。展示什么、什么时候开关
   * 完全由宿主自己决定（典型用法：图标点击时 open 一个操作日志/详情面板）；
   * ChatPanel 只提供这一个开关能力和挂载位置，不关心里面渲染什么。
   * 参数是对象而非直接传 overlay，方便后续扩展字段而不破坏签名。
   * renderHeaderExtra 返回 null/false/undefined 时不展示图标本身。
   */
  renderHeaderExtra?: (ctx: ChatHeaderExtraContext) => React.ReactNode;
}

/** 覆盖消息列表区域的展示/隐藏句柄，见 {@link ChatPanelProps.renderHeaderExtra}。 */
export interface ChatOverlayHandle {
  open: (node: React.ReactNode) => void;
  close: () => void;
  isOpen: boolean;
}

/** {@link ChatPanelProps.renderHeaderExtra} 的入参，后续新增能力都加在这个对象上。 */
export interface ChatHeaderExtraContext {
  overlay: ChatOverlayHandle;
}

export interface ChatPanelRef {
  focus: () => void;
  /** 当前输入框是否可以被外部自动追加内容 */
  canAppendInput: () => boolean;
  /** 当前输入框是否可同步默认 focus 内容（隐藏时也允许）。 */
  canSyncFocusContent: () => boolean;
  appendInput: SenderRef["appendInput"];
  /** 获取输入框当前草稿内容 */
  getInput: SenderRef["getInput"];
  /** 替换输入框内当前的默认 focus 内容串 */
  replaceFocusContent: SenderRef["replaceFocusContent"];
  /** 清空输入框内当前文本/chip，不清空附件 */
  clearFocusContent: SenderRef["clearFocusContent"];
}

// ─── ChatPanel ────────────────────────────────────────────────────────────────

const ChatPanel = forwardRef<ChatPanelRef, ChatPanelProps>(({
  user,
  copilot,
  header = true,
  agent,
  toolUI,
  onUpload,
  title,
  renderUserMessage,
  renderFocus,
  disabled = false,
  renderAttachmentSuffix,
  matchDefaultFocusContent,
  placeholder,
  defaultFocusPlaceholder,
  renderEmpty,
  renderSenderFooter,
  size = "small",
  messagesRenderVariant = "card",
  groupToolCalls = false,
  scrollWithSender = false,
  className,
  style,
  markdownSkin,
  markdownit,
  historyCollapse,
  actionBar,
  selectorRenderInTop = false,
  attachProcessors,
  mentions: mentionsProp,
  resolveSessionStageText,
  renderHeaderExtra,
}, ref) => {
  const senderRef = useRef<SenderRef>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const messageListRef = useRef<{ scrollToBottom: () => void }>(null);
  const headerPaddingRight = useDesignerHeaderPadding(panelRef);
  const [blockingToolTarget, setBlockingToolTarget] = React.useState<HTMLDivElement | null>(null);
  const [activeBlockingToolCallId, setActiveBlockingToolCallId] = React.useState<string | null>(null);
  const [todoState, setTodoState] = React.useState<{ agent: unknown; component: unknown; active: boolean } | null>(null);
  const setBlockingToolActive = useCallback((callId: string, active: boolean) => {
    setActiveBlockingToolCallId((current) => active ? callId : current === callId ? null : current);
  }, []);
  const [overlayNode, setOverlayNode] = React.useState<React.ReactNode>(null);
  const overlayHandle = useMemo<ChatOverlayHandle>(() => ({
    open: (node: React.ReactNode) => setOverlayNode(node),
    close: () => setOverlayNode(null),
    isOpen: overlayNode != null,
  }), [overlayNode]);

  const scrollToBottom = useCallback(() => {
    messageListRef.current?.scrollToBottom();
  }, []);

  const localAgent = useAgent({
    agent,
    disabled,
    onTurnStart: scrollToBottom,
    onTurnEnd: scrollToBottom,
    resolveSessionStageText,
  });
  const chatAgent = localAgent;

  const mentions = useMemo(() => {
    if (mentionsProp) return mentionsProp;
    const globalMentions = (context.pluginParams.mentions ?? []) as MentionProvider[];
    const scopedMentions = mentionRegistry.get(chatAgent?.agent?.key);
    return scopedMentions.length ? [...globalMentions, ...scopedMentions] : globalMentions;
  }, [mentionsProp, chatAgent?.agent?.key]);

  useEffect(() => {
    mentions.forEach((mention) => chipRegistry.register(mention.chip));
  }, [mentions]);

  const {
    messages,
    historyStatus,
    historyError,
    hasMore,
    isLoadingMore,
    loading,
    loadingTip,
    loadingTurnId,
    finalizing,
    pendingQueue,
    showChatMode,
    chatMode,
    availableModes,
    modelSelector,
    isDisabled,
    canExecutePlan,
  } = chatAgent;

  const maxHistoryIters = historyCollapse?.maxIters ?? 50;
  const {
    collapseCursor,
    onExpandHistory: onExpandHistoryBase,
  } = useHistoryCollapse(messages, maxHistoryIters);

  const onExpandHistory = useCallback(async (type: "one" | "ten") => {
    if (isLoadingMore) return;
    const collapsedCount = collapseCursor?.visibleStartIndex ?? 0;

    // 当前页还有折叠内容时，只在本地展开；展开完后才向历史源请求更早记录。
    if (collapsedCount > 0) {
      onExpandHistoryBase(type === "one" ? "one" : "all");
      return;
    }

    if (hasMore) {
      onExpandHistoryBase("all");
      await chatAgent.loadMoreHistory(type === "one" ? 1 : 10);
    }
  }, [chatAgent, collapseCursor?.visibleStartIndex, hasMore, isLoadingMore, onExpandHistoryBase]);

  useImperativeHandle(ref, () => ({
    focus: () => {
      senderRef.current?.focus();
    },
    canAppendInput: () => senderRef.current?.canAppendInput() ?? false,
    canSyncFocusContent: () => senderRef.current?.canSyncFocusContent() ?? false,
    appendInput: (params) => {
      senderRef.current?.appendInput(params);
    },
    getInput: () => senderRef.current?.getInput() ?? { message: "", attachments: [], chips: [] },
    replaceFocusContent: (params) => {
      senderRef.current?.replaceFocusContent(params);
    },
    clearFocusContent: () => {
      senderRef.current?.clearFocusContent();
    },
  }), []);

  // aiViewDisplay 时自动聚焦输入框
  useEffect(() => {
    if (isDisabled) return;
    senderRef.current?.focus()
    const unDisplay = context.events.on("aiViewDisplay", () => {
      setTimeout(() => senderRef.current?.focus());
    });
    return unDisplay;
  }, [isDisabled]);

  const historyFailed = historyStatus === "error";
  const historyLoading = historyStatus === "idle" || historyStatus === "loading";

  const headerExtraNode = renderHeaderExtra?.({ overlay: overlayHandle });
  const headerNode = typeof header === "function"
    ? header()
    : header
      ? <Header title={title} onClear={chatAgent.clear} onExport={chatAgent.exportHistory} disabled={isDisabled} renderExtra={() => headerExtraNode} paddingRight={headerPaddingRight} />
      : null;

  const todoComponent = chatAgent.todoArea;
  const setTodoActive = useCallback((active: boolean) => {
    setTodoState({ agent: chatAgent.agent, component: todoComponent, active });
  }, [chatAgent.agent, todoComponent]);
  const appendTodoDraft = useCallback((message: string, checkOnly = false) => {
    const sender = senderRef.current;
    if (!sender || !sender.canSyncFocusContent()) return false;
    if (checkOnly) return true;
    const existing = sender.getInput().message;
    sender.appendInput(`${existing.trim() ? "\n\n" : ""}${message}`);
    return true;
  }, []);
  const hasTodo = !!todoComponent && !!todoState && todoState.agent === chatAgent.agent
    && todoState.component === todoComponent && todoState.active;
  const lastTurnSucceeded = messages.length > 0 && messages[messages.length - 1].status === "success";
  const inputArea = resolveInputArea(!!activeBlockingToolCallId, loading, isDisabled, hasTodo, lastTurnSucceeded);
  const senderNode = (
    <Sender
      ref={senderRef}
      loading={loading}
      placeholder={placeholder ?? lang.chat.defaultPlaceholder(context.name)}
      defaultFocusPlaceholder={defaultFocusPlaceholder}
      disabled={isDisabled}
      mode="mention"
      chatMode={showChatMode ? chatMode : null}
      availableChatModes={availableModes}
      onSend={chatAgent.send}
      onChatModeChange={(nextMode: AgentMode | null) => {
        chatAgent.setChatMode(nextMode);
      }}
      onUpload={onUpload ?? context.pluginParams.onUpload}
      onStop={chatAgent.stop}
      pendingQueue={pendingQueue}
      onRemoveFromQueue={chatAgent.removeFromQueue}
      blocking={inputArea === "toolBlock"}
      renderFocus={renderFocus}
      renderAttachmentSuffix={renderAttachmentSuffix}
      modelSelector={modelSelector}
      selectorRenderInTop={selectorRenderInTop}
      chipTypes={chipRegistry.getAll()}
      slashCommands={chatAgent.slashCommands}
      mentions={mentions}
      matchDefaultFocusContent={matchDefaultFocusContent}
      attachProcessors={attachProcessors}
      agent={chatAgent.source === "local" ? agent as any : undefined}
    />
  );
  const senderFooterNode = renderSenderFooter?.();
  const inputAreaNode = (
    <div className={css["sender-block"]}>
      <div
        ref={setBlockingToolTarget}
        className={css["blocking-tool-slot"]}
        style={{ display: inputArea === "toolBlock" ? undefined : "none" }}
      />
      {/* 隐藏时保持挂载，保留待办区的暂存状态。 */}
      <div style={{ display: inputArea === "todoArea" ? undefined : "none" }}>
        {todoComponent && <TodoArea key={chatAgent.agent?.key} component={todoComponent} setActive={setTodoActive} appendDraft={appendTodoDraft} />}
      </div>
      <div style={{ display: inputArea === "todoArea" ? "none" : undefined }}>{senderNode}</div>
      {inputArea === "sender" && senderFooterNode !== undefined && senderFooterNode !== null && senderFooterNode !== false
        ? <div className={css["sender-footer"]}>{senderFooterNode}</div>
        : null}
    </div>
  );

  const hasOverlayContent = overlayNode !== undefined && overlayNode !== null && overlayNode !== false;

  return (
    <ChatPanelProvider value={{
      user,
      copilot,
      disabled: isDisabled,
      renderUserMessage,
      mbsTemplateDisplayNames: Object.fromEntries(
        [
          ...(isHttpAgent(chatAgent.agent) ? chatAgent.agent.getMbsTemplates() : []),
          ...chatAgent.slashCommands,
        ].map((command) => [command.name, command.displayName ?? command.name]),
      ),
      markdownSkin,
      markdownit,
      messagesRenderVariant,
      groupToolCalls,
      modelSelector,
      blockingToolSlot: { target: blockingToolTarget, setActive: setBlockingToolActive },
    }}>
      <div
        ref={panelRef}
        className={classNames(css["chat-panel"], css[`size-${size}`], className)}
        style={style}
      >
        {headerNode}

        <div className={css["body-area"]} data-chat-body onMouseDown={(event) => event.stopPropagation()}>
          <div className={css["messages-area"]}>
            {historyLoading ? (
              <div className={css["history-status"]}>{lang.chat.historyLoading()}</div>
            ) : null}
            {historyFailed ? (
              <div className={css["history-status"]}>
                {lang.chat.historyLoadFailed()}
              </div>
            ) : null}
            <MessageList
              ref={messageListRef}
              messages={messages}
              agent={chatAgent.agent}
              toolUI={toolUI ?? chatAgent.agent?.getToolUI()}
              activeStageText={loading ? (loadingTurnId ? loadingTip : chatAgent.source === "local" ? lang.chat.preparingContext() : undefined) : undefined}
              activeTurnId={loadingTurnId}
              finalizing={finalizing}
              actionBar={actionBar}
              onRetry={chatAgent.retry}
              onExecutePlan={chatAgent.executePlan}
              canExecutePlan={canExecutePlan}
              renderEmpty={historyStatus === "ready" ? renderEmpty : undefined}
              renderFooter={scrollWithSender ? () => inputAreaNode : undefined}
              collapseCursor={collapseCursor ? { ...collapseCursor, hasMore, isLoadingMore } : (hasMore ? { visibleStartIndex: 0, collapsedCount: 0, hasMore, isLoadingMore } : undefined)}
              onExpandHistory={onExpandHistory}
            />
          </div>
          {scrollWithSender ? null : inputAreaNode}
          {hasOverlayContent ? (
            <div className={css["overlay-panel"]}>{overlayNode}</div>
          ) : null}
        </div>
      </div>
    </ChatPanelProvider>
  );
});

export { ChatPanel };
export type { ChatMarkdownItConfig, MarkdownSkinConfig, MessagesRenderVariant } from "./context";
export { CODE_AGENT_SESSION_STAGE } from "../../../context/agent-runtime";
export {
  HTTP_AGENT_SESSION_STAGE,
  type SessionStageTextResolver,
} from "./session-status";
export { useAgent } from "./use-agent";
export { useSessionState } from "./use-session-state";
export type { SessionState, UseSessionStateOptions } from "./use-session-state";
import { isHttpAgent } from "./remote/http-agent";
export { HttpAgent, isHttpAgent } from "./remote/http-agent";
export type { ChatAgent, ChatPanelAgentState } from "./use-agent";
export type {
  BrowserToolRequest,
  BrowserToolResult,
  DisplayModelHttpAgentRequestAIParams,
  HttpAgentOptions,
  HttpAgentRequestAIParams,
  MessageHttpAgentRequestAIParams,
  RemoteAgentEvent,
} from "./remote/http-agent";
