import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAgentFixtures } from './helpers/load-agent.mjs';

const { Agent, createBashTool } = await loadAgentFixtures();

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

function createAgent(options = {}) {
  let requests = 0;
  const agent = new Agent({
    summary: false, compact: { enabled: false }, mask: false,
    ...options,
    request: async ({ emits }) => { requests++; emits.write("ok"); emits.complete(); },
  });
  return { agent, requests: () => requests };
}

for (const phase of ['format', 'beforeTurn', 'attachment']) {
  test(`abort during ${phase} does not start the model and the next turn can run`, async () => {
    const entered = deferred();
    const release = deferred();
    let first = true;
    const wait = async () => {
      if (!first) return;
      first = false;
      entered.resolve();
      await release.promise;
    };
    const options = phase === 'format'
      ? { formatUserMessage: async params => { await wait(); return { message: params.message }; } }
      : phase === 'beforeTurn'
        ? { hooks: { beforeTurn: wait } }
        : { getAttachmentContextMessages: async () => { await wait(); return []; } };
    const { agent, requests } = createAgent(options);
    let aborts = 0;
    agent.events.on('turn:abort', () => aborts++);
    const run = agent.requestAI({ message: 'first' });
    await entered.promise;
    agent.abort();
    release.resolve();
    await run;
    assert.equal(requests(), 0);
    assert.equal(aborts, 1);
    assert.equal(agent.getTurns().at(-1).status, 'abort');
    await agent.requestAI({ message: 'second' });
    assert.equal(requests(), 1);
    assert.equal(agent.getTurns().at(-1).status, 'success');
  });
}

test('abort during retry preparation keeps the retry cancelled', async () => {
  const entered = deferred();
  const release = deferred();
  let calls = 0;
  const { agent, requests } = createAgent({
    hooks: { beforeTurn: async () => {
      if (++calls === 2) { entered.resolve(); await release.promise; }
    } },
  });
  await agent.requestAI({ message: 'first' });
  const run = agent.retry(agent.getTurns().at(-1).id);
  await entered.promise;
  agent.abort();
  release.resolve();
  await run;
  assert.equal(requests(), 1);
  assert.equal(agent.getTurns().at(-1).status, 'abort');
});

test('bash persists cancellation before the command exits and ignores its late output', { timeout: 5000 }, async () => {
  const started = deferred();
  const finish = deferred();
  const persisted = [];
  const progress = [];
  let commandSignal;
  let replayedMessages;
  const bash = createBashTool({
    commands: {
      async execute(_command, { signal, onStdout }) {
        commandSignal = signal;
        started.resolve();
        await finish.promise;
        onStdout('late output');
        throw new Error('late command failure');
      },
    },
  });
  const agent = new Agent({
    key: 'bash-cancellation',
    tools: [bash],
    summary: false, compact: { enabled: false }, mask: false,
    history: {
      load: async () => persisted,
      loadCompact: async () => null,
      append: async (_key, turn) => persisted.push(structuredClone(turn)),
    },
    request: async ({ messages, emits }) => {
      if (!commandSignal) {
        emits.onToolCalls([{ id: 'command', name: 'bash', args: { command: 'mv a b' } }]);
        emits.onFinishReason('tool_calls');
      } else {
        replayedMessages = messages;
        emits.write('next turn');
      }
      emits.complete();
    },
  });
  agent.events.on('tool:progress', event => progress.push(event));

  const turn = agent.requestAI({ message: 'move' });
  await started.promise;
  agent.abort();
  await turn;
  assert.equal(commandSignal.aborted, true);
  assert.equal(persisted[0].status, 'abort');
  const toolCall = persisted[0].iterations[0].toolCalls[0];
  assert.equal(toolCall.status, 'error');
  assert.equal(toolCall.error, 'Error: Cancelled by user. A cancellation signal was sent to the command runner.');

  await agent.requestAI({ message: 'continue' });
  assert.equal(replayedMessages.find(message => message.role === 'tool').content, toolCall.error);
  finish.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(progress, []);
  assert.equal(agent.getTurns()[0].iterations[0].toolCalls[0].error, toolCall.error);
});
