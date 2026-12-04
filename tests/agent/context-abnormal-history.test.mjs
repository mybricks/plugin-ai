import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAgentFixtures } from './helpers/load-agent.mjs';

const { Agent } = await loadAgentFixtures();

function makeHistory(turns, existingCompact = null) {
  let compact = existingCompact;
  return {
    load: async () => structuredClone(turns), loadCompact: async () => compact,
    append: async () => {}, update: async () => {}, clear: async () => {},
    saveCompact: async (_key, record) => { compact = record; },
  };
}

function oldTurn(id, size) {
  return { id, userText: `${id}:` + 'x'.repeat(size), status: 'success', startTime: 1, endTime: 2,
    iterations: [{ content: 'answer', toolCalls: [], startTime: 1, usage: { promptTokens: 10, completionTokens: 1 } }] };
}

test('first request error triggers normal compact and retries once', async () => {
  const turns = [oldTurn('old1', 900_000), oldTurn('old2', 900_000), oldTurn('recent', 900_000)];
  const calls = [];
  let hookCalls = 0;
  const agent = new Agent({ key: 'fallback', history: makeHistory(turns), summary: false, mask: false,
    compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    hooks: { beforeRequest: () => { hookCalls++; return { additionalMessages: [{ role: 'user', content: 'hook' }] }; } },
    request: async ({ messages, emits, aiRole }) => {
      calls.push({ messages, aiRole });
      if (calls.length === 1) return emits.error(new Error('request failed'));
      emits.write(aiRole === 'flash' ? '<compact>fallback summary</compact>' : 'done');
      emits.complete();
    } });
  await agent.requestAI({ message: 'current' });
  assert.deepEqual(calls.map(call => call.aiRole), ['default', 'flash', 'default']);
  const compactText = JSON.stringify(calls[1].messages);
  assert.ok(compactText.includes('old1:') && compactText.includes('old2:'));
  assert.ok(compactText.includes('recent:'));
  assert.ok(calls[2].messages.some(message => typeof message.content === 'string' && message.content.includes('fallback summary')));
  assert.ok(calls[2].messages.some(message => message.content === 'current'));
  assert.equal(hookCalls, 1);
  assert.equal(agent.getTurns().length, 4);
  assert.equal(agent.getCompactRecord().upToTurnId, 'recent');
});

test('fallback compact retains the previous compact boundary and summary', async () => {
  const calls = [];
  const turns = [oldTurn('boundary', 10), oldTurn('old1', 900_000), oldTurn('old2', 900_000), oldTurn('recent', 900_000)];
  const agent = new Agent({ key: 'boundary-fallback', history: makeHistory(turns, { upToTurnId: 'boundary', content: 'previous summary', createdAt: 1 }),
    summary: false, mask: false, compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ messages, emits, aiRole }) => {
      calls.push({ messages, aiRole });
      if (calls.length === 1) return emits.error(new Error('request failed'));
      emits.write(aiRole === 'flash' ? '<compact>new summary</compact>' : 'done');
      emits.complete();
    } });
  await agent.requestAI({ message: 'current' });
  assert.deepEqual(calls.map(call => call.aiRole), ['default', 'flash', 'default']);
  const compactText = JSON.stringify(calls[1].messages);
  assert.ok(compactText.includes('previous summary'));
  assert.ok(!compactText.includes('boundary:'));
  assert.ok(compactText.includes('recent:'));
  assert.equal(agent.getCompactRecord().upToTurnId, 'recent');
});

test('fallback compact starts with masked history and records its effect', async () => {
  const recent = oldTurn('recent', 900_000);
  recent.iterations = [{ content: '', startTime: 1, toolCalls: [{ callId: 'call', name: 'read', args: {}, status: 'success', result: { output: 'UNMASKED_COMPACT_RESULT'.repeat(100) } }] }];
  const calls = [];
  const agent = new Agent({ key: 'mask-fallback', history: makeHistory([oldTurn('old1', 900_000), oldTurn('old2', 900_000), recent]),
    summary: false, mask: { maxTurns: 0 }, compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ messages, emits, aiRole }) => {
      calls.push({ messages, aiRole });
      if (calls.length === 1) return emits.error(new Error('request failed'));
      emits.write(aiRole === 'flash' ? '<compact>summary</compact>' : 'done');
      emits.complete();
    } });
  await agent.requestAI({ message: 'current' });
  assert.ok(!JSON.stringify(calls[0].messages).includes('UNMASKED_COMPACT_RESULT'));
  assert.ok(!JSON.stringify(calls[1].messages).includes('UNMASKED_COMPACT_RESULT'));
  const turn = agent.getTurns().at(-1);
  assert.equal(turn.iterations.find(iter => iter.operation === 'context_compaction').status, 'success');
  assert.equal(turn.effects.find(effect => effect.operation === 'context_compaction').turns.length, 1);
});

test('compact retries with mask before trying threshold truncation', async () => {
  const old = oldTurn('old', 10);
  old.iterations = [{ content: '', startTime: 1, toolCalls: [{ callId: 'call', name: 'read', args: {}, status: 'success', result: { output: 'TOOL_RESULT'.repeat(100) } }] }];
  const calls = [];
  const agent = new Agent({ key: 'mask-strategy', history: makeHistory([old]), summary: false, mask: false,
    compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ messages, emits }) => {
      calls.push(messages);
      if (calls.length === 1) return emits.error(new Error('first strategy failed'));
      emits.write('<compact>summary</compact>');
      emits.complete();
    } });
  await agent.ensureHistoryReady();
  await agent.compactHistory();
  assert.equal(calls.length, 2);
  assert.ok(JSON.stringify(calls[0]).includes('TOOL_RESULT'));
  assert.ok(!JSON.stringify(calls[1]).includes('TOOL_RESULT'));
});

test('small first-request errors keep their original behavior', async () => {
  let calls = 0;
  const agent = new Agent({ key: 'small', history: makeHistory([oldTurn('old', 100)]), summary: false, mask: false,
    compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ emits }) => { calls++; emits.error(new Error('original failure')); } });
  await assert.rejects(agent.requestAI({ message: 'current' }), /original failure/);
  assert.equal(calls, 1);
});

test('a single oversized historical turn is truncated for compaction without mutating history', async () => {
  const calls = [];
  let compactAttempts = 0;
  const agent = new Agent({ key: 'single', history: makeHistory([oldTurn('only', 2_500_000)]),
    summary: false, mask: false, compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ messages, emits, aiRole }) => {
      calls.push({ messages, aiRole });
      if (calls.length === 1) return emits.error(new Error('request failed'));
      if (aiRole === 'flash' && ++compactAttempts <= 1) return emits.error(new Error('compact failure'));
      emits.write(aiRole === 'flash' ? '<compact>summary</compact>' : 'done');
      emits.complete();
    } });
  await agent.requestAI({ message: 'current' });
  assert.deepEqual(calls.map(call => call.aiRole), ['default', 'flash', 'flash', 'default']);
  const shortened = calls[2].messages.find(message => typeof message.content === 'string' && message.content.includes('[历史内容已裁剪]'));
  assert.ok(shortened);
  assert.ok(shortened.content.length < 1_600_000);
  assert.ok(agent.getTurns()[0].userText.length > 2_500_000);
});

test('masked historical tool output is excluded from the error-time estimate', async () => {
  const turn = oldTurn('old', 10);
  turn.iterations = [{ content: '', startTime: 1, toolCalls: [{ callId: 'call', name: 'read', args: {}, status: 'success', result: { output: 'x'.repeat(2_500_000) } }] }];
  let calls = 0;
  const agent = new Agent({ key: 'masked', history: makeHistory([turn]), summary: false, mask: { maxTurns: 0 },
    compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ emits }) => { calls++; emits.error(new Error('original failure')); } });
  await assert.rejects(agent.requestAI({ message: 'current' }), /original failure/);
  assert.equal(calls, 1);
});

test('failed fallback compact preserves the original error and history', async () => {
  const calls = [];
  const agent = new Agent({ key: 'failure', history: makeHistory([oldTurn('one', 900_000), oldTurn('two', 900_000), oldTurn('three', 900_000)]),
    summary: false, mask: false, compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ emits, aiRole }) => { calls.push(aiRole); emits.error(new Error(aiRole === 'flash' ? 'compact failed' : 'original failure')); } });
  await assert.rejects(agent.requestAI({ message: 'current' }), /original failure/);
  assert.deepEqual(calls, ['default', 'flash', 'flash']);
  assert.equal(agent.getCompactRecord(), null);
  assert.equal(agent.getTurns().length, 4);
  const turn = agent.getTurns().at(-1);
  assert.equal(turn.iterations.find(iter => iter.operation === 'context_compaction').status, 'error');
  assert.equal(turn.effects.find(effect => effect.operation === 'context_compaction').turns.length, 2);
});

test('fallback compact uses threshold truncation after mask fails', async () => {
  const calls = [];
  let compactAttempts = 0;
  const agent = new Agent({ key: 'threshold-fallback', history: makeHistory([oldTurn('one', 900_000), oldTurn('two', 900_000), oldTurn('three', 900_000)]),
    summary: false, mask: false, compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ messages, emits, aiRole }) => {
      calls.push({ messages, aiRole });
      if (aiRole !== 'flash' && calls.length === 1) return emits.error(new Error('initial failure'));
      if (aiRole === 'flash' && ++compactAttempts <= 1) return emits.error(new Error('compact failure'));
      emits.write(aiRole === 'flash' ? '<compact>summary</compact>' : 'done');
      emits.complete();
    } });
  await agent.requestAI({ message: 'current' });
  const compactCalls = calls.filter(call => call.aiRole === 'flash');
  assert.equal(compactCalls.length, 2);
  assert.ok(JSON.stringify(compactCalls[0].messages).includes('three:'));
  assert.ok(JSON.stringify(compactCalls[0].messages).includes('one:'));
  assert.ok(JSON.stringify(compactCalls[1].messages).includes('three:'));
  assert.ok(!JSON.stringify(compactCalls[1].messages).includes('one:'));
  assert.ok(JSON.stringify(compactCalls[1].messages).length < 1_600_000);
  assert.equal(agent.getCompactRecord().upToTurnId, 'three');
});

test('oversized current input does not make small history trigger fallback compact', async () => {
  let calls = 0;
  const agent = new Agent({ key: 'small-history', history: makeHistory([oldTurn('old', 10)]),
    summary: false, mask: false, compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ emits }) => { calls++; emits.error(new Error('original failure')); } });
  await assert.rejects(agent.requestAI({ message: 'x'.repeat(2_500_000) }), /original failure/);
  assert.equal(calls, 1);
});

test('does not start fallback compact when the first request already followed warmup compaction', async () => {
  const turns = Array.from({ length: 6 }, (_, i) => oldTurn(`old${i}`, 1_000_000));
  turns[5].iterations[0].usage.promptTokens = 220_000;
  const calls = [];
  const agent = new Agent({ key: 'warmup-first', history: makeHistory(turns), summary: false, mask: false,
    compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ messages, emits, aiRole }) => {
      calls.push(aiRole);
      if (aiRole !== 'flash') return emits.error(new Error('original failure'));
      const count = messages.filter(message => typeof message.content === 'string' && message.content.startsWith('old')).length;
      if (count >= 4) return emits.error(new Error('compact failure'));
      emits.write('<compact>summary</compact>');
      emits.complete();
    } });
  await assert.rejects(agent.requestAI({ message: 'current' }), /original failure/);
  assert.deepEqual(calls, ['flash', 'flash', 'flash', 'default']);
});

test('errors after the first iteration do not start fallback compact', async () => {
  const calls = [];
  const agent = new Agent({ key: 'later', history: makeHistory([oldTurn('one', 900_000), oldTurn('two', 900_000), oldTurn('three', 900_000)]),
    summary: false, mask: false, compact: { enabled: true, maxTurns: 100 }, retry: { maxRetries: 0 },
    request: async ({ emits, aiRole }) => {
      calls.push(aiRole);
      if (calls.length === 1) { emits.write('partial'); emits.onFinishReason('length'); emits.complete(); }
      else emits.error(new Error('second failure'));
    } });
  await assert.rejects(agent.requestAI({ message: 'current' }), /second failure/);
  assert.deepEqual(calls, ['default', 'default']);
});
