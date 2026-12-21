import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AGENT_STYLES, BASE_AGENT_STYLE } from './indicator';
import { getConnectionState, registerEmbeddedIndicator, subscribeConnectionState, type AgentConnectionState } from './connection-state';
import styles from './connection-indicator.module.less';

/** Subscribe to the current page's client connection, including reconnects. */
export function useAgentConnection(): AgentConnectionState {
  const [state, setState] = useState(getConnectionState);
  useEffect(() => {
    const unsubscribe = subscribeConnectionState(() => setState(getConnectionState()));
    setState(getConnectionState());
    return unsubscribe;
  }, []);
  return state;
}

/** Presentational view also used by the interactive playground. */
export function AgentConnectionIndicatorView({ connection, className }: { connection: AgentConnectionState; className?: string }) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; arrowLeft: number; above: boolean } | null>(null);
  const visible = connection.enabled && (open || (connection.status === 'connected' && !!connection.activity));

  useLayoutEffect(() => {
    if (!visible) { setPosition(null); return; }
    const update = () => {
      const anchor = anchorRef.current?.getBoundingClientRect();
      const tooltip = tooltipRef.current?.getBoundingClientRect();
      if (!anchor || !tooltip) return;
      const margin = 8;
      const gap = 9;
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      const left = Math.max(margin, Math.min(anchor.left, width - margin - tooltip.width));
      const above = anchor.bottom + gap + tooltip.height > height - margin && anchor.top - gap >= tooltip.height + margin;
      const desiredTop = above ? anchor.top - gap - tooltip.height : anchor.bottom + gap;
      const top = Math.max(margin, Math.min(desiredTop, height - margin - tooltip.height));
      const arrowLeft = Math.max(5, Math.min(anchor.left + anchor.width / 2 - left - 4, tooltip.width - 13));
      setPosition({ left, top, arrowLeft, above });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : undefined;
    if (anchorRef.current) observer?.observe(anchorRef.current);
    if (tooltipRef.current) observer?.observe(tooltipRef.current);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
      observer?.disconnect();
    };
  }, [visible, open, connection.activity, connection.clientName, connection.status]);

  if (!connection.enabled) return null;
  const name = connection.clientName || '本地 Agent';
  const style = AGENT_STYLES[name.toLowerCase()] || BASE_AGENT_STYLE;
  const connected = connection.status === 'connected';
  const description = connection.status === 'replaced' ? 'Agent 可能打开了多个页面，已被其他页面抢占，此页面可关闭'
    : connection.status === 'connecting' ? '正在连接 Agent'
    : connection.status === 'disconnected' ? `${name} 已断开，正在重连`
      : connection.activity ? `${name} · ${connection.activity}` : `已连接 ${name}，可能会操作你的文件`;
  return <span ref={anchorRef} className={className} style={{ position: 'relative', display: 'inline-flex', flex: 'none', verticalAlign: 'middle' }}>
    <span tabIndex={0} role="status" aria-label={description}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, boxSizing: 'border-box', border: '1px solid var(--mybricks-border-color-main, #e6e6e6)', borderRadius: '50%', background: connected ? style.color : '#8c919a', color: '#fff', boxShadow: '0 1px 3px rgba(25,26,35,.16)', outlineOffset: 4, cursor: 'default', transition: 'background .2s, box-shadow .2s' }}>
      {!connected && connection.status !== 'replaced' && <span aria-hidden="true" className={styles.connectingRing} />}
      {connected && connection.activity && <span aria-hidden="true" className={styles.activityRing} />}
      {style.icon ? <img src={style.icon} alt="" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover', opacity: connected ? 1 : .65, filter: connected ? undefined : 'grayscale(1)' }} /> :
        <svg width="15" height="15" viewBox="0 0 36 36" aria-hidden="true"><rect x="4" y="6" width="28" height="24" rx="9" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M13 16v3m10-3v3" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>}
      <span aria-hidden="true" style={{ position: 'absolute', right: -1, bottom: -1, width: 6, height: 6, border: '1px solid var(--mybricks-bg-color-main, #fff)', borderRadius: '50%', background: connected ? '#22b573' : '#a3a7ae', boxSizing: 'content-box' }} />
    </span>
    {visible && createPortal(<span ref={tooltipRef} role="tooltip" style={{ position: 'fixed', left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? 'visible' : 'hidden', zIndex: 2147483647, width: 'max-content', maxWidth: 'min(260px, calc(100vw - 16px))', boxSizing: 'border-box', pointerEvents: 'none' }}>
      <span aria-hidden="true" style={{ position: 'absolute', left: position?.arrowLeft ?? 7, ...(position?.above ? { bottom: -4, borderBottom: '1px solid var(--mybricks-border-color-main, #e6e6e6)', borderRight: '1px solid var(--mybricks-border-color-main, #e6e6e6)' } : { top: -4, borderTop: '1px solid var(--mybricks-border-color-main, #e6e6e6)', borderLeft: '1px solid var(--mybricks-border-color-main, #e6e6e6)' }), width: 8, height: 8, background: 'var(--mybricks-bg-color-main, #fff)', transform: 'rotate(45deg)' }} />
      <span style={{ display: 'block', boxSizing: 'border-box', maxHeight: 'calc(100vh - 16px)', overflow: 'auto', padding: '8px 10px', border: '1px solid var(--mybricks-border-color-main, #e6e6e6)', borderRadius: 8, background: 'var(--mybricks-bg-color-main, #fff)', color: 'var(--mybricks-text-color-main, #333)', boxShadow: '0 4px 16px rgba(0,0,0,.16)', font: '12px/1.5 -apple-system, BlinkMacSystemFont, sans-serif', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
        {open ? description : connection.activity}
      </span>
    </span>, document.body)}
  </span>;
}

/** Inline indicator. Mounting it replaces the legacy floating indicator. */
export function AgentConnectionIndicator({ className }: { className?: string }) {
  const connection = useAgentConnection();
  useEffect(() => connection.enabled ? registerEmbeddedIndicator() : undefined, [connection.enabled]);
  return <AgentConnectionIndicatorView connection={connection} className={className} />;
}
