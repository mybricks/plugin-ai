import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAgentFixtures } from './helpers/load-agent.mjs';

const { Agent } = await loadAgentFixtures();

for (const [name, failure, expected] of [
  ['model failure', new Error('provider rejected request'), 'MODEL_ERROR'],
  ['model request transport failure', new TypeError('fetch failed'), 'MODEL_ERROR'],
]) {
  test(`${name} is exposed on event and persisted turn`, async () => {
    const agent = new Agent({
      summary: false, compact: { enabled: false },
      retry: { maxRetries: 0 },
      request: async () => { throw failure; },
    });
    let event;
    agent.events.on('turn:error', value => { event = value; });
    await assert.rejects(agent.requestAI({ message: 'test' }));
    assert.equal(event.errorCode, expected);
    assert.equal(agent.getTurns()[0].errorCode, expected);
  });
}

test('provider display message is preserved in the event and turn and cleared on retry', async () => {
  const failure = Object.assign(new Error('Upstream returned 403'), { displayMessage: '账户额度不足，请联系管理员' });
  let attempt = 0;
  const agent = new Agent({
    summary: false, compact: { enabled: false }, retry: { maxRetries: 0 },
    request: async ({ emits }) => {
      if (attempt++ === 0) return emits.error(failure);
      emits.write('ok');
      emits.complete('ok');
    },
  });
  let event;
  agent.events.on('turn:error', value => { event = value; });
  await assert.rejects(agent.requestAI({ message: 'test' }));
  const turn = agent.getTurns()[0];
  assert.equal(event.error, failure);
  assert.equal(turn.error, 'Upstream returned 403');
  assert.equal(turn.errorDisplay, failure.displayMessage);
  assert.equal(turn.errorCode, 'MODEL_ERROR');
  await agent.retry(turn.id);
  assert.equal(agent.getTurns()[0].errorDisplay, undefined);
});

test('empty or non-string display messages are ignored', async () => {
  for (const displayMessage of ['', '  ', 42]) {
    const agent = new Agent({
      summary: false, compact: { enabled: false }, retry: { maxRetries: 0 },
      request: async () => { throw Object.assign(new Error('failure'), { displayMessage }); },
    });
    await assert.rejects(agent.requestAI({ message: 'test' }));
    assert.equal(agent.getTurns()[0].errorDisplay, undefined);
  }
});
