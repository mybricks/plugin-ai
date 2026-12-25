import React from "react";
import { MbsTemplateToken } from "./mbs-template-token";
import css from "./message-text.less";

const UserMessageChip = ({ label, tightLeft }: { label: string; tightLeft?: boolean }) => (
  <span
    className={[
      css["user-message-chip"],
      tightLeft ? css["user-message-chip-tight-left"] : "",
    ].filter(Boolean).join(" ")}
  >
    <span className={css["user-message-chip-text"]}>{label}</span>
  </span>
);

export function renderUserTextWithChips(
  userText: string,
  chips?: { id: string; label: string }[],
  mbsTemplateDisplayNames?: Record<string, string>,
): React.ReactNode {
  const hasChip = !!chips?.length && userText.includes("[[chip:");
  const hasMbsTemplate = userText.includes("[$mbs-template:");
  if (!hasChip && !hasMbsTemplate) {
    return userText;
  }

  const chipMap = new Map((chips ?? []).map((c) => [c.id, c]));
  const parts = userText.split(/(\[\[chip:[^\]]+\]\]|\[\$mbs-template:[^\]\s]+\])/);
  let previousRenderedNodeIsChip = false;

  return (
    <>
      {parts.map((part, i) => {
        const match = part.match(/^\[\[chip:([^\]]+)\]\]$/);
        if (match) {
          const chip = chipMap.get(match[1]);
          if (!chip) return null;
          const node = <UserMessageChip key={i} label={chip.label} tightLeft={previousRenderedNodeIsChip} />;
          previousRenderedNodeIsChip = true;
          return node;
        }

        const mbsMatch = part.match(/^\[\$mbs-template:([^\]\s]+)\]$/);
        if (mbsMatch) {
          previousRenderedNodeIsChip = false;
          return <MbsTemplateToken
            key={i}
            name={mbsMatch[1]}
            displayName={mbsTemplateDisplayNames?.[mbsMatch[1]]}
          />;
        }

        if (!part) return null;
        previousRenderedNodeIsChip = false;
        return <React.Fragment key={i}>{part}</React.Fragment>;
      })}
    </>
  );
}
