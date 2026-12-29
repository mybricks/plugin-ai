import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWebSocketAgentFixtures } from './helpers/load-websocket-agent.mjs';

const { WebSocketAgent } = await loadWebSocketAgentFixtures();

function fixture(onTeamStateChange) {
  const agent = new WebSocketAgent(
    { baseUrl: 'http://local.invalid', token: '', session: '', workspaceId: 'test' },
    { onTeamStateChange },
  );
  const state = agent.beginSteerState('test');
  const event = (name, member, status) => agent.applyChatEvent(state, { name, data: { member, status } });
  return { agent, state, event };
}

test('reports original member codes and states without changing agentRunning', () => {
  const snapshots = [];
  const { agent, event } = fixture(members => snapshots.push(members));
  event('team_round_update', 'wangfa', 'RUNNING');
  event('team_round_update', 'frontend', 'DONE');
  event('team_round_update', 'requirement_polishing_agent', 'FAILED');
  assert.deepEqual(snapshots[2], [
    { member: 'frontend', status: 'DONE' },
    { member: 'requirement_polishing_agent', status: 'FAILED' },
    { member: 'wangfa', status: 'RUNNING' },
  ]);
  assert.deepEqual(snapshots[0], [{ member: 'wangfa', status: 'RUNNING' }]);
  assert.equal(agent.getSessionState().running, true);
  event('team_member_state', 'wangfa', 'IDLE');
  assert.equal(snapshots.at(-1).some(item => item.member === 'wangfa'), false);
});

test('success, abort and error clear the reported team without changing regular running state', () => {
  for (const status of ['success', 'abort', 'error']) {
    const snapshots = [];
    const { agent, state, event } = fixture(members => snapshots.push(members));
    event('team_member_state', 'frontend', 'RUNNING');
    agent.finishTurn(state.turn, status);
    assert.deepEqual(snapshots.at(-1), []);
    assert.equal(agent.getSessionState().running, false);
    agent.refreshRunningState();
    assert.equal(snapshots.length, 2);
  }
});

test('host callback receives an independent snapshot and cannot mutate plugin member state', () => {
  let called = false;
  const { agent, event } = fixture(members => { called = true; members[0].status = 'FAILED'; members.pop(); });
  event('team_round_update', 'frontend', 'RUNNING');
  assert.equal(called, true);
  assert.deepEqual(agent.getSessionState().stage.meta.members, [{ member: 'frontend', status: 'RUNNING' }]);
});

test('callback is optional and errors in a host callback do not interrupt stream processing', () => {
  const withoutCallback = fixture();
  assert.doesNotThrow(() => withoutCallback.event('team_round_update', 'frontend', 'RUNNING'));
  const { event } = fixture(() => { throw new Error('host failed'); });
  assert.doesNotThrow(() => event('team_round_update', 'wangfa', 'DONE'));
});
