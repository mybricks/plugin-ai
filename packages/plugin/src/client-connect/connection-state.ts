export type AgentConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'replaced';
export interface AgentConnectionState {
  enabled: boolean;
  status: AgentConnectionStatus;
  clientName?: string;
  version?: string;
  activity?: string;
}

function hasConnectTo(): boolean {
  if (typeof window === 'undefined') return false;
  const value = new URLSearchParams(window.location.search).get('connectTo');
  const port = value && /^\d+$/.test(value) ? Number(value) : 0;
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

let state: AgentConnectionState = { enabled: hasConnectTo(), status: 'connecting' };
const listeners = new Set<() => void>();
let embeddedCount = 0;
const displayListeners = new Set<() => void>();

export function getConnectionState(): AgentConnectionState { return state; }
export function subscribeConnectionState(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function updateConnectionState(patch: Partial<AgentConnectionState>): void {
  const next = { ...state, ...patch };
  if (next.enabled === state.enabled && next.status === state.status && next.clientName === state.clientName && next.version === state.version && next.activity === state.activity) return;
  state = next;
  listeners.forEach(listener => listener());
}
export function hasEmbeddedIndicator(): boolean { return embeddedCount > 0; }
export function subscribeIndicatorPlacement(listener: () => void): () => void {
  displayListeners.add(listener);
  return () => { displayListeners.delete(listener); };
}
export function registerEmbeddedIndicator(): () => void {
  embeddedCount++;
  displayListeners.forEach(listener => listener());
  return () => { embeddedCount--; displayListeners.forEach(listener => listener()); };
}
