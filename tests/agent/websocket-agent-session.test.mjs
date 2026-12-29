import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWebSocketAgentFixtures } from './helpers/load-websocket-agent.mjs';

const { WebSocketAgent, calcFoldBoundary, toggleClearBoundary } = await loadWebSocketAgentFixtures();

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, v),
  removeItem: (k) => store.delete(k),
};

const options = (extra = {}) => ({ baseUrl: 'http://x', token: 't', session: 's', workspaceId: 'app1', ...extra });
const json = (body) => new Response(JSON.stringify(body), { status: 200 });

test('sessionId comes only from options, not from localStorage', () => {
  store.set('sessionId:app1', JSON.stringify({ sessionId: 'stale' }));
  assert.equal(new WebSocketAgent(options()).sessionId, undefined);
  assert.equal(new WebSocketAgent(options({ sessionId: 'c1' })).sessionId, 'c1');
  store.clear();
});

test('clearHistory keeps the sessionId and existing turns, and adds a clear boundary', async () => {
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(url); return json({}); };
  const agent = new WebSocketAgent(options({ sessionId: 'c1' }));
  const previous = { id: 'session-msg-1', userText: '旧问题', userAttachments: [], iterations: [], status: 'success', startTime: 1, endTime: 2 };
  agent.getTurns().push(previous);
  await agent.clearHistory();
  assert.equal(agent.sessionId, 'c1');
  assert.ok(urls.some((u) => u.endsWith('/sessions/c1/delete/messages')));
  assert.equal(agent.getTurns()[0], previous);
  assert.equal(agent.getTurns().length, 2);
  assert.ok(agent.getTurns()[1].contextClear);
});

test('clearHistory failure leaves the previous messages unchanged', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 409 });
  const agent = new WebSocketAgent(options({ sessionId: 'c1' }));
  const previous = { id: 'session-msg-1', userText: '旧问题', userAttachments: [], iterations: [], status: 'success', startTime: 1, endTime: 2 };
  agent.getTurns().push(previous);
  await assert.rejects(() => agent.clearHistory(), /busy/);
  assert.deepEqual(agent.getTurns(), [previous]);
});

test('the latest clear marker folds earlier messages even below the iteration limit', () => {
  const turn = { status: 'success', iterations: [{}] };
  const clear = { status: 'success', iterations: [], contextClear: '上下文已清空' };
  assert.equal(calcFoldBoundary([turn, clear], 50), 1);
  assert.equal(calcFoldBoundary([turn, clear, turn, clear, turn], 50), 3);
  assert.equal(calcFoldBoundary([turn, clear, turn], 0), 1);
  assert.equal(calcFoldBoundary([turn, turn], 1), 1);
  assert.equal(calcFoldBoundary([turn, clear, turn, turn], 1), 3);
});

test('clear divider toggles all earlier messages without hiding the divider', () => {
  assert.equal(toggleClearBoundary(6, 6), 0);
  assert.equal(toggleClearBoundary(0, 6), 6);
  assert.equal(toggleClearBoundary(2, 6), 6);
  assert.equal(toggleClearBoundary(0, 0), 0);
});

test('a newly created session is reported to the host and not persisted locally', async () => {
  globalThis.fetch = async () => json({ sessionId: 'new-1', wsUrl: 'ws://x' });
  globalThis.WebSocket = class { constructor() { throw new Error('no socket in test'); } };
  const reported = [];
  const agent = new WebSocketAgent(options(), { onSessionCreated: (id) => reported.push(id) });
  await new Promise((resolve) => { void agent.openToolChannel(resolve, resolve); });
  assert.deepEqual(reported, ['new-1']);
  assert.equal(store.get('sessionId:app1'), undefined);
});
