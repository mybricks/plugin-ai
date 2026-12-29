import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWebSocketAgentFixtures } from './helpers/load-websocket-agent.mjs';

const { WebSocketAgent } = await loadWebSocketAgentFixtures();

function fixture(execute = async () => ({ output: 'local result', metadata: { custom: true } })) {
  const agent = new WebSocketAgent(
    { baseUrl: 'http://local.invalid', token: '', session: '', workspaceId: 'test' },
    { tools: [{ name: 'local_tool', execute }] },
  );
  const state = agent.beginSteerState('test');
  const event = (name, data) => agent.applyChatEvent(state, { name, data });
  const wsCall = (id = 'c1', args = {}) => agent.executeTool({
    type: 'TOOL_CALL', requestId: id, payload: { toolName: 'local_tool', arguments: args },
  });
  const sseStart = (id = 'c1', args = {}) => event('tool_start', { callId: id, name: 'local_tool', arguments: args });
  const calls = () => state.turn.iterations.flatMap(iter => iter.toolCalls);
  return { agent, state, event, wsCall, sseStart, calls };
}

test('WS first: trailing SSE delta stays in the original paragraph; completed result is attached on tool_start', async () => {
  const f = fixture(async (_, ctx) => {
    ctx.emitProgress({ percent: 100 });
    return { output: 'local result', metadata: { custom: true } };
  });
  const events = [];
  for (const name of ['tool:call', 'tool:progress', 'tool:result']) {
    f.agent.events.on(name, data => events.push({ name, data }));
  }
  f.event('delta', '仍未写入文件');
  await f.wsCall();
  assert.equal(f.calls().length, 0);
  assert.equal(events.length, 0);
  f.event('delta', '，不会把未完成说成已完成。');
  f.sseStart();
  assert.equal(f.state.turn.iterations.length, 1);
  assert.equal(f.state.iter.content, '仍未写入文件，不会把未完成说成已完成。');
  assert.equal(f.calls().length, 1);
  assert.equal(f.calls()[0].status, 'success');
  assert.deepEqual(f.calls()[0].result.metadata, { custom: true });
  assert.deepEqual(events.map(e => e.name), ['tool:call', 'tool:progress', 'tool:result']);
  assert.ok(events.every(e => e.data.iterId === f.state.iter.iterId));

  f.event('tool_result', { callId: 'c1', success: true, result: 'echoed result' });
  assert.deepEqual(f.calls()[0].result.metadata, { custom: true });
  assert.equal(events.length, 3);
  f.event('delta', '下一段正文');
  assert.equal(f.state.turn.iterations.length, 2);
  assert.equal(f.state.iter.content, '下一段正文');
});

test('SSE first: WS reuses the displayed tool record instead of appending a duplicate', async () => {
  const f = fixture();
  f.event('delta', '完整正文');
  f.sseStart();
  const original = f.calls()[0];
  await f.wsCall('c1', { path: 'index.ts' });
  f.sseStart();
  assert.equal(f.calls().length, 1);
  assert.equal(f.calls()[0], original);
  assert.deepEqual(original.args, { path: 'index.ts' });
  assert.equal(original.status, 'success');
});

test('WS interactive tool waits before SSE arrives and can still be answered after binding', async () => {
  const f = fixture(async (_, ctx) => ({ output: await ctx.waitUIRender() }));
  const execution = f.wsCall();
  assert.equal(f.calls().length, 0);
  f.event('delta', '请确认需求。');
  f.sseStart();
  assert.equal(f.calls()[0].status, 'pending');
  assert.equal(await f.agent.getToolUI().respond('c1', 'confirmed'), true);
  await execution;
  assert.equal(f.calls()[0].status, 'success');
  assert.equal(f.calls()[0].result.output, 'confirmed');
});

test('WS failure before SSE start is displayed once already bound', async () => {
  const f = fixture(async () => { throw new Error('failed'); });
  const errors = [];
  f.agent.events.on('tool:error', data => errors.push(data));
  await f.wsCall();
  assert.equal(errors.length, 0);
  f.sseStart();
  assert.equal(f.calls().length, 1);
  assert.equal(f.calls()[0].status, 'error');
  assert.equal(errors[0].error, 'failed');
  assert.equal(errors[0].iterId, f.state.iter.iterId);
});

test('multiple local tools are displayed in SSE order, not WS execution order', async () => {
  const f = fixture();
  await f.wsCall('c2');
  await f.wsCall('c1');
  f.event('delta', '正文结束');
  f.sseStart('c1');
  f.sseStart('c2');
  assert.deepEqual(f.calls().map(call => call.callId), ['c1', 'c2']);
  assert.equal(f.state.turn.iterations.length, 1);
});

test('cancellation before SSE binding settles the interactive wait and replays the error', async () => {
  const f = fixture(async (_, ctx) => ({ output: await ctx.waitUIRender() }));
  const execution = f.wsCall();
  f.agent.expirePendingWsCalls('cancelled');
  await execution;
  assert.equal(await f.agent.getToolUI().respond('c1', 'late'), false);
  f.sseStart();
  assert.equal(f.calls()[0].status, 'error');
  assert.equal(f.calls()[0].error, 'cancelled');
});

test('SSE-only remote tools retain the original display and result behavior', () => {
  const f = fixture();
  f.event('delta', 'before');
  f.event('tool_start', { callId: 'remote', name: 'remote_tool' });
  f.event('tool_result', { callId: 'remote', name: 'remote_tool', result: 'ok' });
  f.event('delta', 'after');
  assert.equal(f.state.turn.iterations.length, 2);
  assert.equal(f.state.turn.iterations[0].content, 'before');
  assert.equal(f.calls()[0].status, 'success');
  assert.equal(f.calls()[0].result.output, 'ok');
  assert.equal(f.state.iter.content, 'after');
});

test('standalone steer stream also binds and resolves SSE tool events', async () => {
  const agent = new WebSocketAgent({ baseUrl: 'http://local.invalid', token: '', session: '', workspaceId: 'test', sessionId: 'session-1' });
  const frames = [
    ['tool_start', { callId: 'remote', name: 'remote_tool' }],
    ['tool_result', { callId: 'remote', name: 'remote_tool', result: 'ok' }],
    ['delta', 'after'],
    ['done', {}],
  ].map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  agent.openChatStream = async () => new Response(frames);
  await agent.steer({ message: 'test' });
  const [turn] = agent.getTurns();
  assert.equal(turn.iterations.length, 2);
  assert.equal(turn.iterations[0].toolCalls[0].result.output, 'ok');
  assert.equal(turn.iterations[1].content, 'after');
  assert.equal(turn.status, 'success');
});
