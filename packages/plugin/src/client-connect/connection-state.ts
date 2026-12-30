import { getClientConnectTarget } from './connection-url';

export type AgentConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'replaced';
export interface AgentConnectionState {
  enabled: boolean;
  status: AgentConnectionStatus;
  clientName?: string;
  version?: string;
  activity?: string;
}

let state: AgentConnectionState = { enabled: getClientConnectTarget() !== undefined, status: 'connecting' };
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
