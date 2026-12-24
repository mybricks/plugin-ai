import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWebSocketAgentFixtures } from './helpers/load-websocket-agent.mjs';

const { WebSocketAgent } = await loadWebSocketAgentFixtures();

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

test('clearHistory keeps the sessionId', async () => {
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(url); return json({}); };
  const agent = new WebSocketAgent(options({ sessionId: 'c1' }));
  await agent.clearHistory();
  assert.equal(agent.sessionId, 'c1');
  assert.ok(urls.some((u) => u.endsWith('/sessions/c1/delete/messages')));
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
