import React, { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ToolRecord, ToolRendererContext } from "../index";
import { useChatPanel } from "../../../chat-panel/context";
import { lang } from "../../../../../i18n";
import {
  BEAUTIFY_CONFIRM_MESSAGE,
  BEAUTIFY_CANCEL_MESSAGE,
  formatBeautifyRevision,
  parseBeautifyRevision,
} from "../../../../../../../agent/src/tools/beautify-confirm";
import css from "../render.less";

/**
 * 「需求确认」卡片（ask-questions 同款交互）：工具 waitUIRender 阻塞等待，确认/取消/提交修改意见后 ctx.submit
 * 回填文案（作为工具结果返回 AI）。
 * 等待期间（pending）portal 到输入框上方的阻塞挂载点（blockingToolSlot）并禁用输入框，完成后回消息流。
 * 确认/取消态优先从工具结果推导，历史重载后仍然正确。
 */
export function BeautifyConfirmRenderer(tool: ToolRecord, { submit }: ToolRendererContext) {
  const [localChoice, setLocalChoice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [draft, setDraft] = useState("");
  // 工具 waitUIRender 阻塞期间 status 一直是 pending：此时渲染可交互卡片
  const waitingForConfirm = tool.status === "pending";

  const { blockingToolSlot } = useChatPanel();
  const blockingToolTarget = blockingToolSlot?.target;
  const setBlockingToolActive = blockingToolSlot?.setActive;
  // 等待期登记为活跃阻塞工具：chat-panel 据此禁用输入框，卡片接管交互
  useLayoutEffect(() => {
    if (!waitingForConfirm || !blockingToolTarget || !setBlockingToolActive) return;
    setBlockingToolActive(tool.callId, true);
    return () => setBlockingToolActive(tool.callId, false);
  }, [waitingForConfirm, blockingToolTarget, setBlockingToolActive, tool.callId]);

  if (tool.status === "error") return <></>; // 放在所有 hook 之后；空 fragment 满足 ToolRenderer 契约

  // 历史记录只还原 output 文本，用 includes 兼容外层包装
  const answer = localChoice ?? String(tool.result?.output ?? "");
  // 先认修改意见：用户原话里可能恰好带有确认/取消的文案
  const revision = parseBeautifyRevision(answer);
  const confirmed = revision === null && answer.includes(BEAUTIFY_CONFIRM_MESSAGE);
  const cancelled = revision === null && answer.includes(BEAUTIFY_CANCEL_MESSAGE);
  const settled = !waitingForConfirm || confirmed || cancelled || revision !== null;
  const stateText = revision !== null
    ? lang.beautifyConfirm.revised()
    : confirmed
      ? lang.beautifyConfirm.confirmed()
      : cancelled
        ? lang.beautifyConfirm.cancelled()
        : waitingForConfirm
          ? lang.beautifyConfirm.waiting()
          : lang.beautifyConfirm.expired();
  const draftText = draft.trim();

  const handleChoose = async (message: string) => {
    if (settled || submitting) return;
    setSubmitting(true);
    try {
      // submit resolve(true) = 提交已被真正消费（waitUIRender 收到回填）
      if (await submit(message)) setLocalChoice(message);
    } finally {
      setSubmitting(false);
    }
  };

  // 输入框有内容时主按钮变为「提交修改」，避免误点开发而丢掉已输入的意见
  const handlePrimary = () =>
    handleChoose(draftText ? formatBeautifyRevision(draftText) : BEAUTIFY_CONFIRM_MESSAGE);

  const card = (
    <div className={`${css["ask-question-card"]} ${waitingForConfirm && blockingToolTarget ? css["ask-question-card-in-sender"] : ""}`}>
      <div className={css["ask-question-toolbar"]}>
        <span className={css["ask-question-command"]}>{lang.beautifyConfirm.title()}</span>
        <span className={css["ask-question-state"]}>
          {stateText}
        </span>
      </div>
      {!settled && (
        <div className={css["ask-question-revision"]}>
          <input
            aria-label={lang.beautifyConfirm.revisionPlaceholder()}
            className={css["ask-question-other-input"]}
            value={draft}
            placeholder={lang.beautifyConfirm.revisionPlaceholder()}
            disabled={submitting}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              // 中文输入法选词时的回车不提交
              if (event.key === "Enter" && !event.nativeEvent.isComposing && draftText) handlePrimary();
            }}
          />
        </div>
      )}
      {revision !== null && (
        <div className={css["ask-question-result"]}>
          <strong>{revision}</strong>
        </div>
      )}
      <div className={css["ask-question-actions"]}>
        <button
          type="button"
          className={css["ask-question-skip"]}
          disabled={settled || submitting}
          onClick={() => handleChoose(BEAUTIFY_CANCEL_MESSAGE)}
        >
          {lang.beautifyConfirm.cancel()}
        </button>
        <button
          type="button"
          className={css["ask-question-submit"]}
          disabled={settled || submitting}
          onClick={handlePrimary}
        >
          {draftText && !settled ? lang.beautifyConfirm.submitRevision() : lang.beautifyConfirm.confirmButton()}
        </button>
      </div>
    </div>
  );

  // 等待期 portal 到输入框上方（ask-questions 同款），完成后回消息流展示
  return waitingForConfirm && blockingToolTarget ? createPortal(card, blockingToolTarget) : card;
}
