import React from "react";
import { MentionTag } from "../../components/mention";
import { renderUserTextWithChips } from "../../components/message-text";
import { useChatPanel } from "./context";
import type { MessageRecord } from "../use-session";
import css from "./index.less";

export const DefaultUserMessage = ({ record }: { record: MessageRecord }) => {
  const { mbsTemplateDisplayNames } = useChatPanel();
  const focus = record.meta?.focus;
  const chips = record.meta?.chips as { id: string; label: string }[] | undefined;

  return (
    <span>
      {focus && (
        <span className={css["user-message-focus"]}>
          <MentionTag focus={focus} />
          {" "}
        </span>
      )}
      {renderUserTextWithChips(record.userText, chips, mbsTemplateDisplayNames)}
    </span>
  );
};
