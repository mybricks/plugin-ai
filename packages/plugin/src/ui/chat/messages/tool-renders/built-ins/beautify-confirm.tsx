import React, { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ToolRecord, ToolRendererContext } from "../index";
import { useChatPanel } from "../../../chat-panel/context";
import { lang } from "../../../../../i18n";
import { BEAUTIFY_CONFIRM_MESSAGE, BEAUTIFY_CANCEL_MESSAGE } from "../../../../../sandbox/tools/beautify-confirm";
import css from "../render.less";

/** 确认事件名：与引擎侧约定一致（引擎 useAgentSession 监听后切预览视图） */
export const BEAUTIFY_CONFIRMED_EVENT = "beautify-confirmed";

/**
 * 「需求确认」卡片（ask-questions 同款交互）：工具 waitUIRender 阻塞等待，点击确认/取消后 ctx.submit 回填
 * 文案（作为工具结果返回 AI）。确认 → 按钮 loading 态 + 派发确认事件；取消 → 卡片置已取消态。
 * 等待期间（pending）portal 到输入框上方的阻塞挂载点（blockingToolSlot）并禁用输入框，完成后回消息流。
 * 确认/取消态是本地 UI 态，历史重载后回到待确认，由 AI 侧工具语义兜底。
 */
export function BeautifyConfirmRenderer(tool: ToolRecord, { submit }: ToolRendererContext) {
  const [confirmed, setConfirmed] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // 工具 waitUIRender 阻塞期间 status 一直是 pending：此时渲染可交互卡片
  const waitingForConfirm = tool.status === "pending";

  if (tool.status === "error") return <></>; // 工具失败不出卡片（空 fragment 满足 ToolRenderer 契约）

  const { blockingToolSlot } = useChatPanel();
  const blockingToolTarget = blockingToolSlot?.target;
  const setBlockingToolActive = blockingToolSlot?.setActive;
  // 等待期登记为活跃阻塞工具：chat-panel 据此禁用输入框，卡片接管交互
  useLayoutEffect(() => {
    if (!waitingForConfirm || !blockingToolTarget || !setBlockingToolActive) return;
    setBlockingToolActive(tool.callId, true);
    return () => setBlockingToolActive(tool.callId, false);
  }, [waitingForConfirm, blockingToolTarget, setBlockingToolActive, tool.callId]);

  const settled = confirmed || cancelled;

  const handleConfirm = async () => {
    if (settled || submitting) return;
    setSubmitting(true);
    try {
      // submit resolve(true) = 提交已被真正消费（waitUIRender 收到回填）
      const ok = await submit(BEAUTIFY_CONFIRM_MESSAGE);
      if (ok) {
        setConfirmed(true);
        window.dispatchEvent(new CustomEvent(BEAUTIFY_CONFIRMED_EVENT));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (settled || submitting) return;
    setSubmitting(true);
    try {
      const ok = await submit(BEAUTIFY_CANCEL_MESSAGE);
      if (ok) setCancelled(true);
    } finally {
      setSubmitting(false);
    }
  };

  const card = (
    <div className={`${css["ask-question-card"]} ${waitingForConfirm && blockingToolTarget ? css["ask-question-card-in-sender"] : ""}`}>
      <div className={css["ask-question-toolbar"]}>
        <span className={css["ask-question-command"]}>{lang.beautifyConfirm.title()}</span>
        <span className={css["ask-question-state"]}>
          {confirmed ? lang.beautifyConfirm.confirmed() : cancelled ? lang.beautifyConfirm.cancelled() : lang.beautifyConfirm.waiting()}
        </span>
      </div>
      <div className={css["ask-question-actions"]}>
        <button
          type="button"
          className={css["ask-question-skip"]}
          disabled={settled || submitting}
          onClick={handleCancel}
        >
          {lang.beautifyConfirm.cancel()}
        </button>
        <button
          type="button"
          className={css["ask-question-submit"]}
          disabled={settled || submitting}
          onClick={handleConfirm}
        >
          {lang.beautifyConfirm.confirmButton()}
        </button>
      </div>
    </div>
  );

  // 等待期 portal 到输入框上方（ask-questions 同款），完成后回消息流展示
  return waitingForConfirm && blockingToolTarget ? createPortal(card, blockingToolTarget) : card;
}
