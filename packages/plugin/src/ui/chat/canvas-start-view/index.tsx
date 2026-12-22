import React, { useEffect, useRef, useState } from "react";
import { context } from "../../../context";
import { lang } from "../../../i18n";
import { chipRegistry } from "../../../sandbox/setup";
import { mentionRegistry } from "../../../sandbox/mention-registry";
import { usePluginDisabled } from "../../../utils/use-plugin-disabled";
import { Sender, type SenderProps, type SenderRef } from "../../components/sender";
import { isHttpAgent } from "../chat-panel/remote/http-agent";
import { useAgent, type ChatAgent } from "../chat-panel/use-agent";
import { LoadingView } from "../chat-start-view";
import { useCanvasFocus } from "./use-canvas-focus";
import css from "./index.less";

export interface CanvasStartViewProps extends Pick<SenderProps,
  "onSend" | "onUpload" | "placeholder" | "attachProcessors" | "mentions"
> {
  comId: string;
  loadingTip?: string;
}

export function CanvasStartView({
  comId,
  onSend,
  loadingTip = lang.chat.generating(),
  onUpload = context.pluginParams.onUpload,
  mentions,
  placeholder = lang.chat.defaultPlaceholder(context.name),
  ...props
}: CanvasStartViewProps) {
  const [, refreshAgent] = useState(0);
  useEffect(() => context.events.on("agentComId", () => refreshAgent(revision => revision + 1)), []);
  const agent: ChatAgent | undefined = context.agentMap.get(context.resolveAgentKey(comId));
  const disabled = usePluginDisabled();
  const chatAgent = useAgent({ agent, disabled });
  const [submission, setSubmission] = useState<"idle" | "sending" | "sent">("idle");
  const waiting = submission === "sending" || (submission === "sent" && chatAgent.loading);
  useEffect(() => {
    if (submission === "sent" && !chatAgent.loading) setSubmission("idle");
  }, [submission, chatAgent.loading]);

  const send: SenderProps["onSend"] = async (input) => {
    setSubmission("sending");
    try {
      await onSend(input);
      setSubmission("sent");
    } catch (error) {
      setSubmission("idle");
      throw error;
    }
  };

  const senderRef = useRef<SenderRef>(null);
  useCanvasFocus(senderRef, comId, agent, disabled);

  const mentionProviders = React.useMemo(() => mentions ?? [
    ...(context.pluginParams.mentions ?? []),
    ...mentionRegistry.get(agent?.key),
  ], [mentions, agent?.key]);
  useEffect(() => {
    mentionProviders.forEach(mention => chipRegistry.register(mention.chip));
  }, [mentionProviders]);

  return (
    <div className={css.canvas} data-zone-ignore={1} aria-disabled={disabled}>
      {waiting && (
        <div role="status">
          <LoadingView tip={submission === "sending" ? lang.chat.preparing() : loadingTip} />
        </div>
      )}
      <div hidden={waiting}>
        <Sender
          {...props}
          ref={senderRef}
          variant="compact"
          mode="mention"
          onSend={send}
          disabled={chatAgent.isDisabled || waiting}
          loading={chatAgent.loading}
          onStop={chatAgent.stop}
          chatMode={chatAgent.chatMode}
          availableChatModes={chatAgent.availableModes}
          onChatModeChange={chatAgent.setChatMode}
          onUpload={onUpload}
          placeholder={placeholder}
          modelSelector={chatAgent.modelSelector}
          chipTypes={chipRegistry.getAll()}
          mentions={mentionProviders}
          slashCommands={chatAgent.slashCommands}
          agent={agent && !isHttpAgent(agent) ? agent : undefined}
        />
      </div>
    </div>
  );
}
