import React, { useState } from 'react';
import { AgentConnectionIndicatorView } from '../../../plugin/src/client-connect/connection-indicator';
import type { AgentConnectionState } from '../../../plugin/src/client-connect/connection-state';
import { makeScriptedRequest } from '../lib/scripted-request';
import type { TestCase } from './types';

function ToolbarDemo() {
  const [state, setState] = useState<AgentConnectionState>({ enabled: true, status: 'connected', clientName: 'Codex' });
  const [locked, setLocked] = useState(true);
  const button: React.CSSProperties = { border: '1px solid var(--mybricks-border-color-main, #e5e7eb)', borderRadius: 7, background: 'var(--mybricks-bg-color-main, #fff)', padding: '6px 10px', color: 'var(--mybricks-text-color-main, #383b43)', cursor: 'pointer' };
  return <div style={{ padding: 20, background: 'var(--mybricks-bg-color-secondary, #f5f6f8)', color: 'var(--mybricks-text-color-main, #333)', minHeight: 280, font: '13px/1.5 -apple-system, BlinkMacSystemFont, sans-serif' }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '12px 16px', background: 'var(--mybricks-bg-color-main, #fff)', border: '1px solid var(--mybricks-border-color-main, #e8eaed)', borderRadius: 10, boxShadow: '0 2px 8px rgba(24,32,48,.04)' }}>
      <strong style={{ flex: '1 0 100%', color: 'var(--mybricks-text-color-main, #22252b)', whiteSpace: 'nowrap' }}>我的应用</strong>
      <button type="button" onClick={() => setLocked(!locked)} title="点击切换上锁状态" style={{ ...button, borderRadius: 20, padding: '4px 8px', display: 'inline-flex', gap: 6, alignItems: 'center' }}><span style={{ display: 'inline-grid', placeItems: 'center', width: 26, height: 26, borderRadius: '50%', background: '#efe7df', color: '#845731', fontWeight: 600 }}>我</span>{locked ? '已上锁' : '未上锁'}</button>
      <AgentConnectionIndicatorView connection={state} />
      <button type="button" style={button}>保存</button>
      {!state.enabled && <><button type="button" style={button}>预览</button><button type="button" style={button}>导出</button></>}
    </div>
    <div style={{ marginTop: 36, color: 'var(--mybricks-text-color-main, #697386)', opacity: .72 }}>模拟连接状态，悬停或聚焦 Agent 图标查看提示；点击头像可以切换锁状态。</div>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
      {([['普通模式', { enabled: false, status: 'disconnected' }], ['连接中', { enabled: true, status: 'connecting' }], ['已连接', { enabled: true, status: 'connected' }], ['查找信息', { enabled: true, status: 'connected', activity: '正在查找信息' }], ['操作文件', { enabled: true, status: 'connected', activity: '正在操作文件' }], ['使用设计器', { enabled: true, status: 'connected', activity: '正在使用设计器' }], ['保存项目', { enabled: true, status: 'connected', activity: '正在保存项目' }], ['断线重连', { enabled: true, status: 'disconnected' }], ['已被抢占', { enabled: true, status: 'replaced' }]] as Array<[string, Partial<AgentConnectionState>]>).map(([label, next]) => <button key={label} type="button" style={button} onClick={() => setState({ ...state, activity: undefined, ...next } as AgentConnectionState)}>{label}</button>)}
      <select aria-label="Agent 类型" value={state.clientName} onChange={event => setState({ ...state, clientName: event.target.value })} style={button}><option>Codex</option><option>WorkBuddy</option><option>本地 Agent</option></select>
    </div>
  </div>;
}

export const clientConnectToolbarCase: TestCase = {
  id: 'client-connect-toolbar', name: 'connectTo：顶部 Agent 状态', group: 'UI 渲染',
  description: '体验 Agent 状态与上锁头像、toolbar 的组合，以及各类连接状态。',
  expectedBehavior: '连接模式隐藏预览和导出，头像可切换锁状态；Agent 图标显示连接和活动状态。',
  initialTurns: [], renderRightPanelActions: () => <ToolbarDemo />,
  request: makeScriptedRequest([{ type: 'content', chunks: ['请使用右侧控件体验顶部 Agent 状态。'] }]),
};
