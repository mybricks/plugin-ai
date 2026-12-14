import React, { useEffect, useRef, useState } from "react";
import { createConnectionIndicator } from "../../../plugin/src/client-connect/indicator";
import { makeScriptedRequest } from "../lib/scripted-request";
import type { TestCase } from "./types";

function IndicatorDemo() {
  const indicator = useRef<ReturnType<typeof createConnectionIndicator>>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [connected, setConnected] = useState(false);
  const [clientName, setClientName] = useState("WorkBuddy");
  useEffect(() => {
    const current = createConnectionIndicator();
    indicator.current = current;
    return () => { if (timer.current) clearTimeout(timer.current); current.hide(); indicator.current = undefined; };
  }, []);
  const connect = () => {
    indicator.current?.setClientName(clientName);
    indicator.current?.show();
    setConnected(true);
  };
  const disconnect = () => {
    if (timer.current) clearTimeout(timer.current);
    indicator.current?.hide();
    setConnected(false);
  };
  const simulate = (name: string) => {
    if (timer.current) clearTimeout(timer.current);
    const finish = indicator.current?.startActivity(name === "save" ? { type: "save" } : { type: "call", name });
    timer.current = setTimeout(() => finish?.(), 2500);
  };
  return <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: 12 }}>
    <select value={clientName} onChange={(event) => {
      setClientName(event.target.value);
      indicator.current?.setClientName(event.target.value);
    }}>
      <option value="WorkBuddy">WorkBuddy 样式</option>
      <option value="Codex">Codex 样式</option>
      <option value="本地 Agent">基础主题样式</option>
    </select>
    <button onClick={connected ? disconnect : connect}>{connected ? "断开连接" : "连接 Agent"}</button>
    <button disabled={!connected} onClick={() => simulate("read_file")}>模拟读取文件</button>
    <button disabled={!connected} onClick={() => simulate("edit_file")}>模拟修改文件</button>
    <button disabled={!connected} onClick={() => simulate("save")}>模拟保存项目</button>
  </div>;
}

export const clientConnectIndicatorCase: TestCase = {
  id: "client-connect-indicator",
  name: "connectTo：连接状态悬浮图标",
  group: "UI 渲染",
  description: "模拟 WorkBuddy、Codex 连接、断开和文件操作，体验右下角状态提示。",
  expectedBehavior: "连接后出现图标，悬停展示连接说明；模拟操作时高亮并显示状态，断开后消失。",
  initialTurns: [],
  renderRightPanelActions: () => <IndicatorDemo />,
  request: makeScriptedRequest([{ type: "content", chunks: ["请使用右侧按钮体验连接状态。"] }]),
};
