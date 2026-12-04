import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAgentFixtures } from './helpers/load-agent.mjs';

const { runCompactPipeline, estimateTextTokens, estimateContextTokens, Agent } = await loadAgentFixtures();

function bigTurn(index) {
  return {
    id: `big${index}`,
    userText: `异常历史 ${index}`,
    status: 'success',
    startTime: 1,
    endTime: 2,
    iterations: [{
      content: `历史回复 ${index}`,
      thinkingContent: `HISTORY_${index}_START ` + 'x'.repeat(600_000),
      toolCalls: index === 1
        ? [{ callId: 'call', name: 'read_file', args: {}, status: 'success', result: { output: 'OVERSIZED_TOOL_RESULT_'.repeat(30) } }]
        : [],
      startTime: 1,
    }],
    ...(index === 1 ? { handoff: 'HANDOFF_SUMMARY_MARKER: 第一轮摘要' } : {}),
  };
}

function memoryHistory(initial) {
  let compact = null;
  return {
    load: async () => structuredClone(initial),
    loadCompact: async () => compact,
    append: async () => {}, update: async () => {}, clear: async () => {},
    saveCompact: async (_key, record) => { compact = record; },
  };
}

function turn(id, userText) {
  return {
    id, userText, status: 'success', startTime: 1, endTime: 2,
    iterations: [{ content: 'answer', toolCalls: [], startTime: 1, usage: { promptTokens: 10, completionTokens: 1 } }],
  };
}

function pipeline(overrides) {
  return {
    strategies: new Set(['full', 'mask', 'handoff', 'trim']),
    turns: [turn('a', 'first'), turn('b', 'second')],
    compactRecord: null,
    tokenBudget: 10_000,
    run: async () => undefined,
    ...overrides,
  };
}

test('estimateTextTokens counts ascii, cjk and data urls', () => {
  assert.equal(estimateTextTokens(''), 0);
  assert.equal(estimateTextTokens('abcd'), 1);
  assert.equal(estimateTextTokens('abcdefgh'), 2);
  assert.equal(estimateTextTokens('中文'), 2);
  assert.equal(estimateTextTokens('data:image/png;base64,' + 'x'.repeat(500)), 2000);
  assert.equal(estimateTextTokens('data:not-a-data-url' + 'x'.repeat(100)), 30);
});

test('context estimation counts content and tool arguments without IDs or metadata', () => {
  const messages = [
    { role: 'user', content: 'abcdefgh', cache: true, contextTurnId: 'x'.repeat(10_000) },
    { role: 'assistant', content: 'abcd', reasoning_content: 'abcdefgh', tool_calls: [
      { id: 'x'.repeat(10_000), type: 'function', function: { name: 'read', arguments: '{"x":1}' } },
    ] },
    { role: 'tool', tool_call_id: 'x'.repeat(10_000), content: 'abcdefgh' },
  ];
  assert.equal(estimateContextTokens(messages, []), 2 + 4 + 1 + 2 + 1 + 2 + 4 + 2 + 4);
});

test('context estimation accounts for text, media and tool attachments', () => {
  const message = { role: 'user', content: [
    { type: 'text', text: 'abcd' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'x'.repeat(10_000) } },
    { type: 'file', file: { filename: 'document.pdf', file_data: 'x'.repeat(10_000) } },
  ] };
  assert.equal(estimateContextTokens([message], []), 1 + 2000 + 2000 + 4);
  const tool = { role: 'tool', content: 'abcd', attachments: [
    { type: 'image', content: 'data:image/png;base64,abc' },
    { type: 'file', url: 'https://example.com/a.txt', filename: 'a.txt' },
    { type: 'file', filename: 'empty.txt' },
  ] };
  const urlText = 'Attached file URL (a.txt): https://example.com/a.txt';
  assert.equal(estimateContextTokens([tool], []), 1 + 4 + 2000 + estimateTextTokens(urlText));
});

test('runs full, mask, handoff then trim, reporting retries from the second attempt', async () => {
  const seen = [];
  const retries = [];
  let attempts = 0;
  const handoffTurn = turn('a', 'first');
  handoffTurn.handoff = 'earlier summary';
  const result = await runCompactPipeline(pipeline({
    turns: [handoffTurn, turn('b', 'second')],
    onRetry: (count) => retries.push(count),
    run: async (attempt) => {
      attempts += 1;
      seen.push({ turns: attempt.turns?.map(item => item.id), mask: attempt.mask, handoff: attempt.handoff });
      return attempts === 4 ? 'final summary' : undefined;
    },
  }));

  assert.deepEqual(seen, [
    { turns: undefined, mask: false, handoff: false },
    { turns: undefined, mask: { maxTurns: 0 }, handoff: false },
    { turns: undefined, mask: false, handoff: { enabled: true } },
    { turns: ['a', 'b'], mask: false, handoff: false },
  ]);
  assert.deepEqual(retries, [1, 2, 3]);
  assert.equal(result.content, 'final summary');
  assert.equal(result.upToTurnId, 'b');
});

test('skips the handoff strategy when no turn carries a summary', async () => {
  const seen = [];
  await runCompactPipeline(pipeline({
    strategies: new Set(['handoff']),
    run: async (attempt) => {
      seen.push(attempt);
      return undefined;
    },
  }));

  assert.deepEqual(seen, []);
});

test('returns null when every strategy fails', async () => {
  assert.equal(await runCompactPipeline(pipeline()), null);
});

test('returns null when already aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  assert.equal(await runCompactPipeline(pipeline({ signal: controller.signal })), null);
});

test('returns null when nothing is left past the compact boundary', async () => {
  assert.equal(await runCompactPipeline(pipeline({
    turns: [turn('a', 'first')],
    compactRecord: { upToTurnId: 'a', content: 'summary', createdAt: 1 },
  })), null);
});

test('trim drops the oldest turn first and keeps the newest one', async () => {
  const turns = [turn('old', 'o'.repeat(4000)), turn('mid', 'm'.repeat(4000)), turn('recent', 'r'.repeat(4000))];
  let trimmed;
  await runCompactPipeline(pipeline({
    strategies: new Set(['trim']),
    turns,
    tokenBudget: 1500,
    run: async (attempt) => {
      trimmed = attempt.turns;
      return 'ok';
    },
  }));

  assert.deepEqual(trimmed.map(item => item.id), ['recent']);
  assert.equal(turns[0].userText, 'o'.repeat(4000));
});

test('trim shrinks oversized text while keeping both ends', async () => {
  const text = 'HEAD' + 'x'.repeat(40_000) + 'TAIL';
  let trimmed;
  await runCompactPipeline(pipeline({
    strategies: new Set(['trim']),
    turns: [turn('only', text)],
    tokenBudget: 100,
    run: async (attempt) => {
      trimmed = attempt.turns;
      return 'ok';
    },
  }));

  const shaped = trimmed[0].userFormattedText ?? trimmed[0].userText;
  assert.ok(shaped.startsWith('HEAD'));
  assert.ok(shaped.endsWith('TAIL'));
  assert.ok(shaped.includes('[历史内容已裁剪]'));
  assert.ok(shaped.length < text.length);
});

test('trim budgets raw history and disables handoff even when a turn has a summary', async () => {
  const history = turn('a', 'question');
  history.handoff = 'short summary';
  history.iterations[0].content = 'x'.repeat(20_000);
  let attempt;
  const result = await runCompactPipeline(pipeline({
    strategies: new Set(['trim']), turns: [history], tokenBudget: 1000,
    run: async value => { attempt = value; return 'summary'; },
  }));
  assert.ok(result);
  assert.equal(attempt.handoff, false);
  assert.ok(attempt.turns[0].iterations[0].content.length < 4000);
  assert.equal(attempt.turns[0].handoff, 'short summary');
  assert.equal(history.iterations[0].content.length, 20_000);
});

test('trim never touches turns before the compact boundary', async () => {
  const turns = [turn('boundary', 'b'.repeat(4000)), turn('after', 'a'.repeat(4000))];
  let trimmed;
  await runCompactPipeline(pipeline({
    strategies: new Set(['trim']),
    turns,
    compactRecord: { upToTurnId: 'boundary', content: 'summary', createdAt: 1 },
    tokenBudget: 100,
    run: async (attempt) => {
      trimmed = attempt.turns;
      return 'ok';
    },
  }));

  assert.equal(trimmed[0].userText, 'b'.repeat(4000));
  assert.equal(trimmed[0].userFormattedText, undefined);
  const shaped = trimmed[1].userFormattedText ?? trimmed[1].userText;
  assert.ok(shaped.includes('[历史内容已裁剪]'));
});

test('warmup compact sends a distinct history view per strategy', async () => {
  const turns = [bigTurn(1), bigTurn(2), bigTurn(3)];
  const compactRequests = [];
  const agent = new Agent({
    key: 'three-strategies',
    history: memoryHistory(turns),
    summary: false,
    mask: { maxTurns: 0 },
    compact: { enabled: true, maxTurns: 1 },
    retry: { maxRetries: 0 },
    request: async ({ messages, emits, aiRole }) => {
      if (aiRole === 'flash') {
        compactRequests.push(JSON.stringify(messages));
        return emits.error(new Error('compact failed'));
      }
      emits.write('done');
      emits.complete('');
    },
  });
  await agent.requestAI({ message: 'current' });

  assert.equal(compactRequests.length, 4);
  assert.ok(compactRequests[0].includes('OVERSIZED_TOOL_RESULT_'));
  assert.ok(compactRequests[0].includes('HISTORY_1_START'));
  assert.ok(compactRequests[0].includes('HISTORY_3_START'));

  assert.ok(!compactRequests[1].includes('OVERSIZED_TOOL_RESULT_'));
  assert.ok(compactRequests[1].includes('HISTORY_1_START'));
  assert.ok(compactRequests[1].includes('HISTORY_3_START'));

  assert.ok(compactRequests[2].includes('HANDOFF_SUMMARY_MARKER'));
  assert.ok(!compactRequests[2].includes('HISTORY_1_START'));
  assert.ok(compactRequests[2].includes('HISTORY_3_START'));

  assert.ok(!compactRequests[3].includes('HISTORY_1_START'));
  assert.ok(compactRequests[3].includes('HISTORY_3_START'));
});
