import React, { useEffect, useRef, useState } from "react";
import classNames from "classnames";
import { Sender, SenderRef, SenderProps } from "../../components/sender";
import { context } from "../../../context";
import { isCustomAgent } from "../../../agent-selection";
import { chipRegistry } from "../../../sandbox/setup";
import type { AgentMode, CodeAgent } from "../../../../../agent/src";
import type { AttachProcessor } from "../../../content-limits";
import type { MentionProvider } from "../../components/types";
import type { ActivePlanFile } from "../../../../../agent/src/mode-manager";
import { SenderActivePlanCard, usePlanState } from "../../components/plan";
import { ensureFocusComId } from "../../../utils/ensure-ai-panel-open";
import { usePluginDisabled } from "../../../utils/use-plugin-disabled";
import { createDomChip, isSameDefaultDomFocus, matchDefaultDomFocusContent } from "../../../utils/dom-info";
import { lang } from "../../../i18n";
import { isHttpAgent } from "../chat-panel/remote/http-agent";
import { useAgent, type ChatAgent } from "../chat-panel/use-agent";
import { ChatPanel } from "../chat-panel";
import type { SessionStageTextResolver } from "../chat-panel/session-status";
import css from "./index.less";

// ─── LoadingView ────────────────────────────────────────────────────────────
export interface LoadingViewProps {
  tip: string;
}

const LoadingView = (props: LoadingViewProps) => {
  return (
    <div className={css["loading-view"]}>
      <div className={css["loading-dots"]}>
        <span className={css["dot"]} />
        <span className={css["dot"]} />
        <span className={css["dot"]} />
      </div>
      <span className={css["loading-text"]}>{props.tip}</span>
    </div>
  )
}

// ─── ChatStartView ────────────────────────────────────────────────────────────

export interface ChatStartViewProps {
  /** agent 实例 */
  agent?: ChatAgent;
  /** sandbox 组件 ID，用于打开对应面板 */
  comId?: string;
  /** 上传文件回调 */
  onUpload?: (file: File) => Promise<string>;
  /** 占位符文案 */
  placeholder?: string;
  /** 欢迎语标题文案 */
  welcomeTitle?: string;
  /** 是否在有会话后展示消息列表，默认 true。 */
  showMessageList?: boolean;
  /**
   * 附件前置处理器列表。详见 ChatPanelProps.attachProcessors。
   */
  attachProcessors?: AttachProcessor[];
  /** 自定义 mention 注册源 */
  mentions?: MentionProvider[];
  /** 覆盖当前 Agent 运行阶段的默认展示文案。 */
  resolveSessionStageText?: SessionStageTextResolver;
}

const ChatStartView = ({
  agent,
  comId,
  onUpload,
  placeholder,
  welcomeTitle = lang.chat.startTitle(),
  showMessageList = true,
  attachProcessors,
  mentions = context.pluginParams.mentions ?? [],
  resolveSessionStageText,
}: ChatStartViewProps) => {
  const senderRef = useRef<SenderRef>(null);
  const [empty, setEmpty] = useState(true);
  const contextDisabled = usePluginDisabled();
  const chatAgent = useAgent({
    agent,
    disabled: contextDisabled,
    resolveSessionStageText,
  });
  const loading = chatAgent.loading;
  const historyStatus = chatAgent.historyStatus;
  const historyBlocked = historyStatus === "loading" || historyStatus === "idle" || historyStatus === "error";
  const localAgent = agent && !isHttpAgent(agent) ? agent as CodeAgent : undefined;
  const {
    activePlan,
  } = usePlanState(agent);

  const onSend = (params: Parameters<SenderProps["onSend"]>[0]) => {
    if (contextDisabled || loading || historyBlocked || !agent || !comId) return;
    if (!isCustomAgent(context.pluginParams.createAgent)) setEmpty(false);

    return ensureFocusComId(comId).then(() => chatAgent.send(params));
  };

  const onExecutePlan = (plan: ActivePlanFile) => {
    if (contextDisabled || !agent || !comId || historyBlocked || !chatAgent.canExecutePlan) return;
    const title = plan.title ?? plan.path;
    chatAgent.executePlan(title);
  };

  const abovePanels = activePlan ? [{
    key: "active-plan",
    content: (
      <SenderActivePlanCard
        plan={activePlan}
        canExecute={chatAgent.canExecutePlan && !historyBlocked}
        onExecute={() => onExecutePlan(activePlan)}
        // TODO: 先隐藏「废弃方案」入口，后续确认交互价值后再恢复。
        onAbandon={undefined}
      />
    ),
  }] : undefined;

  const hasConversation = showMessageList && (!empty || loading || chatAgent.messages.length > 0);

  useEffect(() => {
    if (hasConversation || !comId) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const syncFocus = (focus?: AiServiceFocusParams) => {
      if (timer) clearTimeout(timer);
      if (!focus) {
        const sender = senderRef.current;
        if (sender && matchDefaultDomFocusContent(sender.getInput())) {
          sender.clearFocusContent();
        }
        return;
      }
      const focusId = focus.comId ?? focus.pageId;
      if (!focusId || context.resolveAgentKey(focusId) !== context.resolveAgentKey(comId)) {
        return;
      }
      timer = setTimeout(() => {
        const sender = senderRef.current;
        if (!sender?.canSyncFocusContent()) return;
        const input = sender.getInput();
        if (input.message.trim() && !matchDefaultDomFocusContent(input)) return;
        if (!focus.focusArea?.ele) {
          sender.clearFocusContent();
          return;
        }
        if (isSameDefaultDomFocus(input, focus)) return;
        const chip = createDomChip(focus);
        sender.replaceFocusContent({
          message: lang.chat.focusReference(`[[chip:${chip.id}]]`),
          meta: { chips: [chip] },
        });
      }, 120);
    };

    syncFocus(context.defaultFocusContentSuppressed ? undefined : context.currentFocus);
    const unsubscribe = context.events.on("focus", syncFocus);
    const unsubscribeDefaultFocus = context.events.on("syncDefaultFocusContent", syncFocus);
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
      unsubscribeDefaultFocus();
    };
  }, [comId, hasConversation, chatAgent.isDisabled, contextDisabled, historyBlocked]);

  return (
    <div
      className={classNames(css["start-view"], {
        [css["empty"]]: !hasConversation,
        [css.disabled]: contextDisabled,
      })}
      data-zone-ignore={1}
      aria-disabled={contextDisabled}
    >
      {!hasConversation && (
        <div className={css["welcome-header"]}>
          <h2 className={css["welcome-title"]}>{welcomeTitle}</h2>
        </div>
      )}
      {hasConversation ? (
        <ChatPanel
          agent={agent}
          header={false}
          size="medium"
          className={css["conversation-panel"]}
          messagesRenderVariant="line"
          disabled={contextDisabled}
          onUpload={onUpload}
          placeholder={placeholder}
          attachProcessors={attachProcessors}
          mentions={mentions}
          resolveSessionStageText={resolveSessionStageText}
        />
      ) : (
        <Sender
          ref={senderRef}
          loading={loading}
          disabled={chatAgent.isDisabled || historyBlocked}
          onSend={onSend}
          chatMode={chatAgent.showChatMode ? chatAgent.chatMode : null}
          availableChatModes={chatAgent.availableModes}
          onChatModeChange={(nextMode: AgentMode | null) => {
            chatAgent.setChatMode(nextMode);
          }}
          placeholder={placeholder ?? lang.chat.defaultPlaceholder(context.name)}
          // attachmentsPrompt="根据附件中的图片内容进行设计开发，要求尽可能还原其中的各类设计细节以及功能"
          onUpload={onUpload}
          chipTypes={chipRegistry.getAll()}
          modelSelector={chatAgent.modelSelector}
          abovePanels={abovePanels}
          attachProcessors={attachProcessors}
          agent={localAgent}
          mentions={mentions}
        />
      )}
    </div>
  );
};

// ─── ComChatStartView ─────────────────────────────────────────────────────────

export interface ComChatStartViewProps extends Omit<ChatStartViewProps, "agent"> {
  /** sandbox 组件 ID，用于从 context 查找对应的 agent */
  comId: string;
}

const ComChatStartView = ({ comId, ...rest }: ComChatStartViewProps) => {
  const [, setAgentRevision] = useState(0);
  useEffect(() => context.events.on("agentComId", () => setAgentRevision((revision) => revision + 1)), []);
  const agentKey = context.resolveAgentKey(comId);
  const agent = context.agentMap.get(agentKey);
  return <ChatStartView agent={agent} comId={comId} onUpload={context.pluginParams.onUpload} {...rest} />;
};

export { ChatStartView, ComChatStartView, LoadingView };
