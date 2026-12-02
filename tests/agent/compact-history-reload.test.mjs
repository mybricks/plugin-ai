import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAgentFixtures } from './helpers/load-agent.mjs';

const { Agent } = await loadAgentFixtures();

test('restores the compact boundary and later messages when history supports pagination', async () => {
  const turns = [
    { id: 'older', userText: 'older question', status: 'success', startTime: 0, endTime: 1, iterations: [] },
    { id: 'boundary', userText: 'old question', status: 'success', startTime: 1, endTime: 2, iterations: [{ content: 'old answer', toolCalls: [] }] },
    { id: 'recent', userText: 'recent question', status: 'success', startTime: 3, endTime: 4, iterations: [{ content: 'recent answer', toolCalls: [] }] },
    { id: 'child', parentTurnId: 'recent', agentKey: 'child-agent', userText: 'child question', status: 'success', startTime: 5, endTime: 6, iterations: [] },
  ];
  let fullLoads = 0;
  const history = {
    load: async () => { fullLoads++; return structuredClone(turns); },
    loadTurns: async (_key, { before, after, limit }) => {
      let page = turns;
      if (before) {
        const index = turns.findIndex(turn => turn.id === before);
        page = index < 0 ? [] : turns.slice(0, index);
      }
      if (after) {
        const index = turns.findIndex(turn => turn.id === after);
        page = index < 0 ? [] : turns.slice(index + 1);
      }
      return { turns: structuredClone(limit ? page.slice(-limit) : page), hasMore: Boolean(limit && page.length > limit) };
    },
    loadCompact: async () => ({ upToTurnId: 'boundary', content: 'saved summary', createdAt: 1 }),
    append: async () => {}, update: async () => {}, clear: async () => {}, saveCompact: async () => {},
  };
  let messages;
  let compactMessages;
  const agent = new Agent({
    key: 'reload', history, summary: false, compact: { enabled: false }, handoff: false, mask: false,
    request: async ({ messages: input, emits, aiRole }) => {
      if (aiRole === 'flash') compactMessages = structuredClone(input);
      else messages = structuredClone(input);
      emits.write(aiRole === 'flash' ? '<compact>new summary</compact>' : 'done');
      emits.complete();
    },
  });

  await agent.requestAI({ message: 'current question' });
  const contents = messages.map(message => message.content);
  assert.ok(contents.some(content => typeof content === 'string' && content.includes('saved summary')));
  assert.ok(contents.includes('recent question'));
  assert.ok(contents.includes('recent answer'));
  assert.ok(contents.includes('current question'));
  assert.ok(!contents.includes('old question'));
  assert.ok(!contents.includes('child question'));
  assert.deepEqual(agent.getTurns().slice(0, 2).map(turn => turn.id), ['boundary', 'recent']);
  assert.equal(agent.getTurns().at(-1).iterations[0].trace.historyTurnCount, 2);
  assert.equal(agent.getTurns().at(-1).iterations[0].trace.compactRecord.inHistory, true);
  assert.equal(fullLoads, 0);
  assert.equal(await agent._runAutoCompact(agent.getTurns().at(-1)), true);
  assert.ok(compactMessages.some(message => typeof message.content === 'string' && message.content.includes('saved summary')));
  assert.ok(compactMessages.some(message => message.content === 'recent question'));
});

test('falls back to full history when the compact cursor cannot be found', async () => {
  const turns = [{ id: 'recent', userText: 'recent question', status: 'success', startTime: 1, endTime: 2, iterations: [] }];
  let fullLoads = 0;
  const history = {
    load: async () => { fullLoads++; return structuredClone(turns); },
    loadTurns: async () => ({ turns: [], hasMore: false }),
    loadCompact: async () => ({ upToTurnId: 'missing', content: 'summary', createdAt: 1 }),
    append: async () => {}, update: async () => {}, clear: async () => {}, saveCompact: async () => {},
  };
  let messages;
  const agent = new Agent({
    key: 'missing-cursor', history, summary: false, compact: { enabled: false }, handoff: false, mask: false,
    request: async ({ messages: input, emits }) => { messages = structuredClone(input); emits.write('done'); emits.complete(); },
  });
  await agent.requestAI({ message: 'current' });
  assert.equal(fullLoads, 1);
  assert.ok(messages.some(message => message.content === 'recent question'));
});

for (const hasCompact of [false, true]) {
  for (const paginated of [false, true]) {
    test(`history visibility with compact=${hasCompact} and pagination=${paginated}`, async () => {
      const turns = [
        { id: 'older', userText: 'older', status: 'success', startTime: 1, endTime: 2, iterations: [] },
        { id: 'boundary', userText: 'boundary', status: 'success', startTime: 3, endTime: 4, iterations: [] },
        { id: 'recent', userText: 'visible recent', status: 'success', startTime: 5, endTime: 6, iterations: [{ content: 'visible reply', toolCalls: [] }] },
        { id: 'deleted', userText: 'deleted history', deleted: true, status: 'success', startTime: 7, endTime: 8, iterations: [] },
        { id: 'retried', userText: 'retried history', retried: true, status: 'success', startTime: 9, endTime: 10, iterations: [] },
      ];
      const history = {
        load: async () => structuredClone(turns),
        loadCompact: async () => hasCompact ? { upToTurnId: 'boundary', content: 'summary text', createdAt: 1 } : null,
        append: async () => {}, update: async () => {}, clear: async () => {}, saveCompact: async () => {},
      };
      if (paginated) history.loadTurns = async (_key, { before, after, limit }) => {
        let page = turns;
        if (before) page = turns.slice(0, turns.findIndex(turn => turn.id === before));
        if (after) page = turns.slice(turns.findIndex(turn => turn.id === after) + 1);
        return { turns: structuredClone(limit ? page.slice(-limit) : page), hasMore: Boolean(limit && page.length > limit) };
      };
      let messages;
      const agent = new Agent({
        key: 'visibility', history, summary: false, compact: { enabled: false }, handoff: false, mask: false,
        request: async ({ messages: input, emits }) => { messages = structuredClone(input); emits.write('done'); emits.complete(); },
      });
      await agent.requestAI({ message: 'current' });
      assert.equal(agent.historyManager.getSnapshot().hasMore, hasCompact && paginated);
      const contents = messages.map(message => message.content);
      assert.ok(contents.includes('visible recent'));
      assert.ok(contents.includes('visible reply'));
      assert.equal(contents.includes('older'), !hasCompact);
      assert.equal(contents.includes('boundary'), !hasCompact);
      assert.equal(contents.some(value => typeof value === 'string' && value.includes('summary text')), hasCompact);
      assert.ok(!contents.includes('deleted history'));
      assert.ok(!contents.includes('retried history'));
    });
  }
}

test('a compact boundary at the first turn falls back without losing later history', async () => {
  const turns = [
    { id: 'first', userText: 'compacted', status: 'success', startTime: 1, endTime: 2, iterations: [] },
    { id: 'later', userText: 'later history', status: 'success', startTime: 3, endTime: 4, iterations: [] },
  ];
  let loads = 0;
  const history = {
    load: async () => { loads++; return structuredClone(turns); },
    loadTurns: async () => ({ turns: [], hasMore: false }),
    loadCompact: async () => ({ upToTurnId: 'first', content: 'summary', createdAt: 1 }),
    append: async () => {}, update: async () => {}, clear: async () => {}, saveCompact: async () => {},
  };
  let messages;
  const agent = new Agent({ key: 'first-boundary', history, summary: false, handoff: false, mask: false, compact: { enabled: false },
    request: async ({ messages: input, emits }) => { messages = structuredClone(input); emits.write('done'); emits.complete(); },
  });
  await agent.requestAI({ message: 'current' });
  assert.equal(loads, 1);
  assert.ok(messages.some(message => message.content === 'later history'));
  assert.ok(!messages.some(message => message.content === 'compacted'));
});

test('separate agent instances recover the turns created after compact', async () => {
  const turns = [
    { id: 'older', userText: 'older', status: 'success', startTime: 1, endTime: 2, iterations: [] },
    { id: 'boundary', userText: 'boundary', status: 'success', startTime: 3, endTime: 4, iterations: [] },
  ];
  let fullLoads = 0;
  const history = {
    load: async () => { fullLoads++; return structuredClone(turns); },
    loadTurns: async (_key, { before, after, limit }) => {
      let result = turns;
      if (before) { const index = turns.findIndex(turn => turn.id === before); result = index < 0 ? [] : turns.slice(0, index); }
      if (after) { const index = turns.findIndex(turn => turn.id === after); result = index < 0 ? [] : turns.slice(index + 1); }
      return { turns: structuredClone(limit ? result.slice(-limit) : result), hasMore: Boolean(limit && result.length > limit) };
    },
    loadCompact: async () => ({ upToTurnId: 'boundary', content: 'saved summary', createdAt: 1 }),
    append: async (_key, turn) => { turns.push(structuredClone(turn)); },
    update: async (_key, id, patch) => { Object.assign(turns.find(turn => turn.id === id), structuredClone(patch)); },
    clear: async () => {}, saveCompact: async () => {},
  };
  const requests = [];
  const createAgent = () => new Agent({ key: 'session', history: { ...history }, summary: false, compact: { enabled: false }, handoff: false, mask: false,
    request: async ({ messages, emits }) => { requests.push(structuredClone(messages)); emits.write('answer'); emits.complete(); },
  });
  await createAgent().requestAI({ message: 'first new turn' });
  await createAgent().requestAI({ message: 'second new turn' });
  const contents = requests[1].map(message => message.content);
  assert.ok(contents.includes('first new turn'));
  assert.ok(contents.includes('answer'));
  assert.ok(contents.some(content => typeof content === 'string' && content.includes('saved summary')));
  assert.equal(fullLoads, 0);
});

test('failed compact history loading rejects the request instead of sending incomplete context', async () => {
  let called = false;
  const history = {
    load: async () => [], loadCompact: async () => ({ upToTurnId: 'boundary', content: 'summary', createdAt: 1 }),
    loadTurns: async () => { throw new Error('history unavailable'); },
    append: async () => {}, update: async () => {}, clear: async () => {}, saveCompact: async () => {},
  };
  const agent = new Agent({ key: 'failure', history, summary: false, compact: { enabled: false },
    request: async () => { called = true; },
  });
  await assert.rejects(agent.requestAI({ message: 'current' }), /history unavailable/);
  assert.equal(called, false);
});

test('manual compact persists the summary and cursor without adding a user turn', async () => {
  const records = [
    { id: 'older', userText: 'earlier', status: 'success', startTime: 1, endTime: 2, iterations: [] },
    { id: 'newer', userText: 'later', status: 'success', startTime: 3, endTime: 4, iterations: [] },
  ];
  let saved;
  const history = {
    load: async () => structuredClone(records), loadCompact: async () => null,
    saveCompact: async (_key, value) => { saved = structuredClone(value); },
    append: async () => assert.fail('manual compact must not append a turn'),
    update: async () => {}, clear: async () => {},
  };
  const agent = new Agent({ key: 'manual', history, summary: false, compact: { enabled: false },
    request: async ({ emits }) => { emits.write('<compact>summary</compact>'); emits.complete(); },
  });
  const result = await agent.compactHistory();
  assert.equal(result.upToTurnId, 'newer');
  assert.equal(saved.content, 'summary');
  assert.deepEqual(agent.getTurns().map(turn => turn.id), ['older', 'newer']);
  assert.equal(await agent.compactHistory(), null);
});

test('manual compact reports persistence failure and keeps the old cursor', async () => {
  const history = {
    load: async () => [{ id: 'one', userText: 'old', status: 'success', startTime: 1, endTime: 2, iterations: [] }],
    loadCompact: async () => null, saveCompact: async () => { throw new Error('save failed'); },
    append: async () => {}, update: async () => {}, clear: async () => {},
  };
  const agent = new Agent({ key: 'manual-failure', history, summary: false, compact: { enabled: false },
    request: async ({ emits }) => { emits.write('<compact>summary</compact>'); emits.complete(); },
  });
  await assert.rejects(agent.compactHistory(), /save failed/);
  assert.equal(agent.getCompactRecord(), null);
});

test('prepends older pages to shared history while preserving the compacted model request', async () => {
  const turns = ['earliest', 'older', 'deleted', 'boundary', 'recent'].map((id, index) => ({
    id, userText: id, status: 'success', startTime: index * 2 + 1, endTime: index * 2 + 2, iterations: [],
    ...(id === 'deleted' ? { deleted: true } : {}),
  }));
  const [earliest, older, , , recent] = turns;
  earliest.mode = 'ask';
  earliest.userAttachments = [{ type: 'image', url: 'https://example.test/compacted.png' }];
  older.iterations = [{ content: 'older reply', toolCalls: [] }];
  recent.iterations = [{ content: 'recent reply', toolCalls: [] }];
  recent.attachmentContext = { project: { content: 'recent context', generatedAt: 1 } };
  const history = {
    load: async () => assert.fail('paging should not read the entire history'),
    loadTurns: async (_key, { before, after, limit }) => {
      if (after) return { turns: structuredClone(turns.slice(turns.findIndex(turn => turn.id === after) + 1)), hasMore: false };
      const earlier = turns.slice(0, turns.findIndex(turn => turn.id === before));
      return { turns: structuredClone(earlier.slice(-limit)), hasMore: earlier.length > limit };
    },
    loadCompact: async () => ({ upToTurnId: 'boundary', content: 'saved summary', createdAt: 1 }),
    append: async () => {},
    update: async (_key, id, patch) => Object.assign(turns.find(turn => turn.id === id), patch),
    clear: async () => {},
  };
  let messages;
  let requestRole;
  const agent = new Agent({
    key: 'older-pages', history, summary: false, compact: { enabled: false }, handoff: false,
    mask: { maxTurns: 2, maxAgeMinutes: Infinity },
    request: async ({ messages: input, aiRole, emits }) => {
      messages = structuredClone(input);
      requestRole = aiRole;
      emits.write('done');
      emits.complete();
    },
  });
  const displayIds = () => agent.getTurns().filter(turn => !turn.deleted).map(turn => turn.id);
  await agent.ensureHistoryReady();
  assert.deepEqual(displayIds(), ['boundary', 'recent']);
  assert.equal(agent.historyManager.getSnapshot().hasMore, true);

  await Promise.all([agent.loadTurns({ limit: 1 }), agent.loadTurns({ limit: 1 })]);
  assert.equal(agent.getTurns().filter(turn => turn.id === 'deleted').length, 1);
  assert.deepEqual(displayIds(), ['boundary', 'recent']);
  assert.equal(agent.historyManager.getSnapshot().hasMore, true);

  await agent.loadTurns({ limit: 10 });
  assert.deepEqual(agent.getTurns().map(turn => turn.id), ['earliest', 'older', 'deleted', 'boundary', 'recent']);
  assert.deepEqual(displayIds(), ['earliest', 'older', 'boundary', 'recent']);
  assert.equal(agent.historyManager.getSnapshot().hasMore, false);

  await agent.requestAI({ message: 'current' });
  assert.equal(requestRole, 'default');
  assert.match(messages[0].content, /saved summary/);
  assert.deepEqual(messages.slice(1).map(message => message.content), ['recent context', 'recent', 'recent reply', 'current']);

  await agent.deleteTurn('older');
  assert.equal(turns.find(turn => turn.id === 'older').deleted, true);
  assert.deepEqual(displayIds().slice(0, -1), ['earliest', 'boundary', 'recent']);

  await agent.clearHistory();
  assert.deepEqual(displayIds(), []);
  assert.equal(agent.historyManager.getSnapshot().hasMore, false);
});
