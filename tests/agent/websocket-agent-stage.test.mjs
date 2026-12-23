import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWebSocketAgentFixtures } from './helpers/load-websocket-agent.mjs';

const { WebSocketAgent, updateAgentStage, context } = await loadWebSocketAgentFixtures();

// buildStreamVariables 只在有 agentCode 且 variables 非空时返回对象。
const makeOptions = (extra = {}) => ({
  baseUrl: 'http://127.0.0.1:8106',
  token: 'token',
  session: 'session',
  workspaceId: 'ws-1',
  agentCode: 'agent_code',
  ...extra,
});

test('buildStreamVariables carries configured stage (string, same chain as appType)', () => {
  const agent = new WebSocketAgent(makeOptions({ appType: 'code', stage: '0' }));
  const variables = agent.buildStreamVariables();
  assert.equal(variables.stage, '0');
  assert.equal(variables.appType, 'code');
});

test('updateStage flips the stage carried by subsequent buildStreamVariables calls', () => {
  const agent = new WebSocketAgent(makeOptions({ stage: '0' }));
  assert.equal(agent.buildStreamVariables().stage, '0');
  agent.updateStage('1');
  assert.equal(agent.buildStreamVariables().stage, '1');
});

test('stage key is omitted from variables when not configured (undefined not sent)', () => {
  const agent = new WebSocketAgent(makeOptions({ appType: 'code' }));
  const variables = agent.buildStreamVariables();
  assert.ok(variables, 'appType-only variables should still be sent');
  assert.ok(!('stage' in variables));
});

test('updateAgentStage resolves comId via getAgentKey (pluginKey_comId) and flips stage', () => {
  context.setPluginKey('projA');
  const agent = new WebSocketAgent(makeOptions({ stage: '0' }));
  // connectToRemoteAI 以 getAgentKey(comId) 为键写入 agentMap；引擎 connectToAI 的 comId 即 projectKey
  context.agentMap.set(context.getAgentKey('projA'), agent);

  updateAgentStage('projA', '1');
  assert.equal(agent.buildStreamVariables().stage, '1');
});

test('updateAgentStage also accepts the full agentMap key (pluginKey_comId)', () => {
  context.setPluginKey('projA');
  const agent = new WebSocketAgent(makeOptions({ stage: '0' }));
  context.agentMap.set('projA_projB', agent);

  updateAgentStage('projA_projB', '1');
  assert.equal(agent.buildStreamVariables().stage, '1');
});

test('updateAgentStage silently ignores unknown keys and non-WebSocket agents', () => {
  context.setPluginKey('projA');
  context.agentMap.set(context.getAgentKey('httpLike'), {});
  assert.doesNotThrow(() => updateAgentStage('unknown-com-id', '1'));
  assert.doesNotThrow(() => updateAgentStage('httpLike', '1'));
});
