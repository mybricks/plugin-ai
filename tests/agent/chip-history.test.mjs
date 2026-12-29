import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAgentFixtures } from './helpers/load-agent.mjs';

const { Agent, getTurnsManager } = await loadAgentFixtures();

for (const persistMode of ['turn', 'iter']) {
  test(`chip runtime objects are removed from ${persistMode} history without changing the request`, async () => {
    class FrameNode {}
    const element = new FrameNode();
    element.ownerDocument = { defaultView: { Node: FrameNode } };
    element.fiber = { element };
    const shared = { name: 'shared' };
    const data = { ele: element, nested: { element }, first: shared, second: shared, size: 3n };
    data.self = data;
    const chip = { id: 'node', type: 'dom', label: 'Button', data };
    let hookElement;
    let extraElement;
    let persisted;
    const history = {
      persistMode,
      load: async () => [],
      append: async (_key, turn) => { persisted = JSON.parse(JSON.stringify(turn)); },
      update: async (_key, _id, turn) => { persisted = JSON.parse(JSON.stringify(turn)); },
      clear: async () => {},
    };
    const agent = new Agent({ key: 'chip-history', history, summary: false, mask: false, compact: false,
      hooks: {
        beforeRequest: async ({ meta, extra }) => { hookElement = meta.chips[0].data.ele; extraElement = extra.element; return {}; },
        beforeTurnStop: async ({ turn }) => {
          const runtime = { element };
          runtime.self = runtime;
          turn.iterations[0].runtime = runtime;
          return {};
        },
      },
      request: async ({ emits }) => { emits.write('done'); emits.complete(); },
    });
    await agent.requestAI({ message: 'Click [[chip:node]]', meta: { chips: [chip], other: 'kept', outsideChip: { element } }, extra: { element, text: 'extra' } });
    assert.equal(hookElement, element);
    assert.equal(extraElement, element);
    assert.equal(chip.data.ele, element);
    assert.equal(persisted.userText, 'Click [[chip:node]]');
    assert.equal(persisted.meta.other, 'kept');
    assert.deepEqual(persisted.meta.outsideChip, {});
    assert.deepEqual(persisted.extra, { text: 'extra' });
    assert.deepEqual(persisted.iterations[0].runtime, {});
    assert.deepEqual(persisted.meta.chips[0], {
      id: 'node', type: 'dom', label: 'Button',
      data: { nested: {}, first: { name: 'shared' }, size: '3' },
    });
    assert.equal(agent.getTurns()[0].meta.chips[0].data.ele, element);
    assert.equal(agent.getTurns()[0].iterations[0].runtime.element, element);
  });
}

test('the shared history view sanitizes updates and child turns without changing imports', async () => {
  class FrameNode {}
  const element = new FrameNode();
  element.ownerDocument = { defaultView: { Node: FrameNode } };
  const payload = { element, label: 'kept' };
  payload.self = payload;
  const calls = [];
  const history = {
    load: async () => [],
    append: async (_key, value) => { calls.push(['append', JSON.parse(JSON.stringify(value))]); },
    update: async (_key, _id, value) => { calls.push(['update', JSON.parse(JSON.stringify(value))]); },
    import: async (_key, value) => { calls.push(['import', value]); },
    clear: async () => {},
  };
  const manager = getTurnsManager(history, 'session');
  await manager.main.update('session', 'turn', { meta: payload });
  await manager.reserveChild({ id: 'child', agentKey: 'child-agent', parentTurnId: 'turn', startTime: 1, meta: payload });
  await manager.main.import('session', [{ id: 'imported', meta: payload }]);
  assert.deepEqual(calls.slice(0, 2).map(([kind, value]) => [kind, value.meta]), [
    ['update', { label: 'kept' }],
    ['append', { label: 'kept' }],
  ]);
  assert.equal(calls[2][1][0].meta, payload);
  assert.equal(payload.element, element);
});
