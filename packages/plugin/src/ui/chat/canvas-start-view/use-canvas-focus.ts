import { useEffect, type RefObject } from "react";
import { context } from "../../../context";
import { lang } from "../../../i18n";
import { createDomChip, isSameDefaultDomFocus, matchDefaultDomFocusContent } from "../../../utils/dom-info";
import type { SenderRef } from "../../components/sender";
import type { ChatAgent } from "../chat-panel/use-agent";

export function useCanvasFocus(senderRef: RefObject<SenderRef>, comId: string, agent: ChatAgent | undefined, disabled: boolean) {
  useEffect(() => {
    if (!agent || disabled) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;
    let focused = false;
    const syncFocus = (focus?: AiServiceFocusParams) => {
      if (timer) clearTimeout(timer);
      const focusId = focus?.comId ?? focus?.pageId;
      if (focus && (!focusId || context.resolveAgentKey(focusId) !== context.resolveAgentKey(comId))) {
        return;
      }
      timer = setTimeout(() => {
        const sender = senderRef.current;
        if (!sender?.canSyncFocusContent()) return;
        const input = sender.getInput();
        if (input.message.trim() && !matchDefaultDomFocusContent(input)) return;
        if (!focus?.focusArea?.ele) {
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

    syncFocus(context.currentFocus);
    const unsubscribe = context.events.on("focus", syncFocus);
    const unsubscribeHistory = agent.historyManager.subscribe(snapshot => {
      if (snapshot.status !== "ready") return;
      syncFocus(context.currentFocus);
      if (focused || frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const sender = senderRef.current;
        if (!sender?.canAppendInput()) return;
        sender.focus();
        focused = true;
      });
    });
    return () => {
      if (timer) clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      unsubscribe();
      unsubscribeHistory();
    };
  }, [senderRef, comId, agent, disabled]);
}
