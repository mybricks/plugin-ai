import React from "react";
import { FILE_CHIP_TYPE } from "@agent/chip";
import { context } from "@plugin/context";
import { chipRegistry } from "@plugin/sandbox/chip-registry";
import { createChatChipId } from "@plugin/utils/chip-id";
import type { TestCase } from "./types";
import { makeScriptedRequest } from "../lib/scripted-request";

function SenderQueueControls({ agent }: Parameters<NonNullable<TestCase["renderRightPanelActions"]>>[0]) {
  const send = () => {
    if (!agent) return;
    if (!context.aiQueue.getState(agent).running) {
      const pending = { message: "先让这条请求保持等待，用来查看后续消息的排队效果。" };
      context.aiQueue.send(agent, () => agent.requestAI(pending), pending);
    }

    const chips = ["src/App.tsx", "package.json"].map((path) => ({
      id: createChatChipId(),
      type: FILE_CHIP_TYPE,
      label: path,
      data: { kind: "reference", referenceText: `@${path}` },
    }));
    const [app, config] = chips;
    const params = {
      message: `请比对 [[chip:${app.id}]] 和 [[chip:${config.id}]] 的配置。`,
      meta: { chips },
      animation: true,
    };
    context.aiQueue.send(
      agent,
      () => agent.requestAI(chipRegistry.formatRequestParams(params)),
      params,
    );
  };

  return React.createElement(
    "div",
    { className: "pg-action-panel" },
    React.createElement(
      "div",
      { className: "pg-action-panel-header" },
      React.createElement("span", { className: "pg-action-panel-title" }, "队列操作"),
      React.createElement("span", { className: "pg-action-panel-subtitle" }, "查看排队中的文件引用"),
    ),
    React.createElement(
      "div",
      { className: "pg-action-grid" },
      React.createElement(
        "button",
        { className: "pg-action-btn", disabled: !agent, onClick: send },
        React.createElement("span", null, "展示排队 Chip"),
        React.createElement("small", null, "将带有两个文件引用的消息放进队列"),
      ),
    ),
  );
}

export const senderQueueCase: TestCase = {
  id: "sender-queue",
  name: "Sender 队列：Chip 展示与编辑",
  group: "队列",
  priority: "P0",
  description: "点击右侧“展示排队 Chip”，在 Sender 上方预览带文件引用的待发送消息。",
  expectedBehavior: "队列项显示 src/App.tsx 和 package.json 两个 Chip。点击编辑，两个 Chip 会随消息回到输入框。修改后按 Enter 可重新排队，也可以直接删除队列项。",
  initialTurns: [],
  request: makeScriptedRequest([
    {
      type: "pending",
      delayMs: 150,
    },
  ]),
  renderRightPanelActions: (params) => React.createElement(SenderQueueControls, params),
};
