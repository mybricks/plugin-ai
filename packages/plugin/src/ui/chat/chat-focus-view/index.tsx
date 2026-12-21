import React, { useEffect, useRef, useState } from "react";
import classNames from "classnames";
import { Sender, SenderRef, SenderProps } from "../../components/sender";
import { context } from "../../../context";
import { isCustomAgent } from "../../../agent-selection";
import { chipRegistry } from "../../../sandbox/setup";
import type { ChatChipDef } from "../../../../../agent/src";
import { ensureAIPanelOpen } from "../../../utils/ensure-ai-panel-open";
import { createDomChip, DOM_CHIP_TYPE, formatDomChipMessage, matchDefaultDomFocusContent } from "../../../utils/dom-info";
import { usePluginDisabled } from "../../../utils/use-plugin-disabled";
import { getPluginLocale, lang } from "../../../i18n";
import css from "./index.less";

export interface ChatFocusViewProps {
  /** 上传文件回调，不传则回退到 context.pluginParams.onUpload */
  onUpload?: (file: File) => Promise<string>;
  /** 占位符文案 */
  placeholder?: string;
  /** 立即发送后通知宿主。 */
  onSent?: () => void;
}

// ─── dom chip 类型定义 ────────────────────────────────────────────────────────

/**
 * dom chip：代表当前聚焦的 DOM 元素。
 * - 无自定义 render，使用默认 chip 样式（label 文字）。
 * - format：提取 DOM 类名、代码位置与结构摘要，供 LLM 理解上下文。
 *
 * chip 实例的 data 字段格式：{ ele?: HTMLElement; comId?: string; type?: string }
 */
const domChipDef: ChatChipDef = {
  type: DOM_CHIP_TYPE,
  // 不传 render：使用默认 chip 样式（图标 + label）
  format: formatDomChipMessage,
};

// 模块加载时一次性注册（chipRegistry 是单例，重复 register 同 type 会覆盖，幂等安全）
chipRegistry.register(domChipDef);

/**
 *
 * 无需传入 comId，内部订阅 focus 事件，跟随 context.currentFocus 动态感知当前聚焦元素。
 *
 * 在标准 Sender 基础上，通过 renderActionPrefix 扩展插槽
 * 在发送按钮左侧添加「追加到对话」按钮。
 *
 * - 「发送」：直接发起 AI 请求（同 chat-start-view 行为）
 * - 「追加到对话」：将当前输入框文本追加到 chat-panel 的输入框中，
 *    供用户在对话框里进一步编辑或批量积累后再发送
 *
 * 注意：附件暂不支持追加到对话框，仅在直接发送时携带。
 * TODO: 实现附件追加链路（appendInput 目前只支持文本和 SendToAgentParams）
 */
const ChatFocusView = ({
  onUpload,
  onSent,
  placeholder = lang.chat.focusPlaceholder(),
}: ChatFocusViewProps) => {
  const senderRef = useRef<SenderRef>(null);

  // 跟随 focus 事件动态解析当前聚焦的 comId 和 agent
  const [focusParams, setFocusParams] = useState<AiServiceFocusParams | undefined>(
    () => context.currentFocus
  );
  const contextDisabled = usePluginDisabled();

  useEffect(() => {
    const unsub = context.events.on("focus", (params: AiServiceFocusParams) => {
      setFocusParams(params);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (contextDisabled) return;
    const timer = setTimeout(() => senderRef.current?.focus());
    return () => clearTimeout(timer);
  }, [focusParams, contextDisabled]);

  const comId = focusParams?.comId ?? focusParams?.pageId;
  let agentKey = comId ? context.getAgentKey(comId) : "";
  let agent = comId ? context.agentMap.get(agentKey) : undefined;
  if (comId && !agent) {
    agentKey = context.resolveAgentKey(comId);
    agent = context.agentMap.get(agentKey);
  }

  const onSend: SenderProps["onSend"] = (params) => {
    if (contextDisabled || !agent || !comId) return;
    const { message, attachments, chips } = params;
    const focusChip = focusParams?.focusArea?.ele ? createDomChip(focusParams) : undefined;
    const requestMessage = focusChip ? lang.chat.focusReference(`[[chip:${focusChip.id}]]`, message) : message;
    const requestChips = [...(focusChip ? [focusChip] : []), ...(chips ?? [])];
    const meta = requestChips.length ? { chips: requestChips } : undefined;

    if (isCustomAgent(context.pluginParams.createAgent)) {
      return agent.requestAI(chipRegistry.formatRequestParams({ message: requestMessage, attachments, ...(meta ? { meta } : {}) })).then(() => onSent?.());
    }
    return ensureAIPanelOpen(comId).then(() => {
      if (context.aiQueue.blockIfDisabled(agent)) return;
      context.aiQueue.send(
        agent,
        async () => {
          // focus-view 立即发送，不传 mode 即走默认 Build 模式
          await agent.requestAI(chipRegistry.formatRequestParams({ message: requestMessage, attachments, ...(meta ? { meta } : {}) }));
        },
        { message: requestMessage, attachments: params.attachments, ...(meta ? { meta } : {}) }
      );
      onSent?.();
    });
  };

  const onAppendToChat = async (event?: React.MouseEvent) => {
    event?.preventDefault();
    event?.stopPropagation();

    if (contextDisabled || !comId) return;
    const input = senderRef.current?.getInput();
    const message = input?.message ?? "";
    if (!message.trim()) return;

    // 先确保 AI 面板已打开，再插入 chip + 文本
    await ensureAIPanelOpen(comId);
    {
      const chip = createDomChip(focusParams);
      const suffix = message.trim() ? `${message}` : "";
      const panelInput = context.getInput(comId);
      const isPanelDefaultFocusContent = panelInput ? matchDefaultDomFocusContent({
        message: panelInput.message,
        chips: panelInput.chips,
      }) : false;
      const prefix = panelInput?.message?.trim() && !isPanelDefaultFocusContent ? "\n" : "";

      // appendInput 内部会解析 [[chip:id]] 并从 meta.chips 取实例渲染成 chip span
      const appended = await context.appendInput(comId, {
        message: `${prefix}${lang.chat.focusReference(`[[chip:${chip.id}]]`, suffix)}${getPluginLocale() === "en" ? ";" : "；"}`,
        meta: { chips: [chip] },
        animation: true,
      });
      if (appended) senderRef.current?.clear();
    }
  };

  const renderActionPrefix: SenderProps["renderActionPrefix"] = ({ hasInput, disabled }) => (
    <button
      className={css["append-btn"]}
      data-mybricks-tip={hasInput ? lang.chat.appendToChatTip() : lang.chat.appendToChatDisabledTip()}
      disabled={disabled || !hasInput}
      onClick={onAppendToChat}
    >
      <svg className={css["append-icon"]} viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
      {lang.chat.appendToChat()}
    </button>
  );

  return (
    <Sender
      ref={senderRef}
      variant="bubble"
      onSend={onSend}
      placeholder={placeholder}
      onUpload={onUpload ?? context.pluginParams.onUpload}
      renderActionPrefix={isCustomAgent(context.pluginParams.createAgent) ? undefined : renderActionPrefix}
      chipTypes={chipRegistry.getAll()}
      mentions={context.pluginParams.mentions}
      disabled={contextDisabled}
      className={classNames(css["focus-view"], { [css.disabled]: contextDisabled })}
    />
  );
};

/**
 * ComChatFocusView — 无需任何 props，完全从 context 自动感知聚焦状态
 */
const ComChatFocusView = (props: Partial<ChatFocusViewProps>) => {
  return <ChatFocusView {...props} />;
};

export { ChatFocusView, ComChatFocusView };
