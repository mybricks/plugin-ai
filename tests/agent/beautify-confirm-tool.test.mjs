import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadBeautifyConfirmFixtures } from './helpers/load-beautify-confirm.mjs';

const {
  BEAUTIFY_CONFIRM_TOOL_NAME,
  BEAUTIFY_CONFIRM_MESSAGE,
  createBeautifyConfirmTool,
  formatBeautifyRevision,
  parseBeautifyRevision,
} = await loadBeautifyConfirmFixtures();

test('a revision request is returned to the AI and does not count as confirmed', async () => {
  let confirmedCalls = 0;
  const tool = createBeautifyConfirmTool({ onBeautifyConfirmed: () => { confirmedCalls += 1; } });
  const message = formatBeautifyRevision(`加一个导出功能，做完后再说“${BEAUTIFY_CONFIRM_MESSAGE}”`);
  const result = await tool.execute({}, { waitUIRender: async () => message });
  assert.equal(result.output, message);
  assert.equal(confirmedCalls, 0);
});

test('revision text survives an outer wrapper in restored history', () => {
  const wrapped = JSON.stringify({ result: { output: formatBeautifyRevision('标题加「导出」两个字') } });
  assert.equal(parseBeautifyRevision(wrapped), '标题加「导出」两个字');
  assert.equal(parseBeautifyRevision(BEAUTIFY_CONFIRM_MESSAGE), null);
});

test('tool name is the agreed placeholder beautify-confirm', () => {
  assert.equal(BEAUTIFY_CONFIRM_TOOL_NAME, 'beautify-confirm');
  const tool = createBeautifyConfirmTool({});
  assert.equal(tool.name, 'beautify-confirm');
});

test('execute triggers onBeautifyDocReady even without a wait-capable context', async () => {
  let docReadyCalls = 0;
  const tool = createBeautifyConfirmTool({
    onBeautifyDocReady: () => { docReadyCalls += 1; },
  });
  const result = await tool.execute({});
  assert.equal(docReadyCalls, 1, 'doc-ready must fire before the wait gate');
  assert.match(result.output, /不支持等待 UI 回传/, 'missing ctx surfaces a clear error');
});

test('execute waits for UI and returns the submitted confirm message as tool output', async () => {
  let docReadyCalls = 0;
  const tool = createBeautifyConfirmTool({
    onBeautifyDocReady: () => { docReadyCalls += 1; },
  });
  const ctx = { waitUIRender: async () => BEAUTIFY_CONFIRM_MESSAGE };
  const result = await tool.execute({}, ctx);
  assert.equal(docReadyCalls, 1);
  assert.equal(result.output, BEAUTIFY_CONFIRM_MESSAGE);
});

test('waitUIRender null (timeout/turn ended) returns a soft hint, does not throw', async () => {
  const tool = createBeautifyConfirmTool({});
  const ctx = { waitUIRender: async () => null };
  const result = await tool.execute({}, ctx);
  assert.match(result.output, /尚未点击确认按钮/);
});

test('execute isolates onBeautifyDocReady failures (callback error must not fail the tool call)', async () => {
  const tool = createBeautifyConfirmTool({
    onBeautifyDocReady: () => { throw new Error('host refresh failed'); },
  });
  const ctx = { waitUIRender: async () => 'ok' };
  const result = await tool.execute({}, ctx);
  assert.equal(result.output, 'ok');
});

test('onBeautifyConfirmed fires only when the user confirmed', async () => {
  let confirmedCalls = 0;
  const tool = createBeautifyConfirmTool({ onBeautifyConfirmed: () => { confirmedCalls += 1; } });
  await tool.execute({}, { waitUIRender: async () => '用户取消了本次需求确认，暂不开始开发' });
  await tool.execute({}, { waitUIRender: async () => null });
  assert.equal(confirmedCalls, 0);
  await tool.execute({}, { waitUIRender: async () => BEAUTIFY_CONFIRM_MESSAGE });
  assert.equal(confirmedCalls, 1);
});

test('onBeautifyConfirmed failures do not fail the tool call', async () => {
  const tool = createBeautifyConfirmTool({ onBeautifyConfirmed: () => { throw new Error('switch view failed'); } });
  const result = await tool.execute({}, { waitUIRender: async () => BEAUTIFY_CONFIRM_MESSAGE });
  assert.equal(result.output, BEAUTIFY_CONFIRM_MESSAGE);
});

// ─── 装配方式（源码级核对） ───────────────────────────

const readSource = (file) => readFile(new URL(`../../packages/${file}`, import.meta.url), 'utf8');

test('confirmation remains available but no longer exposes the demand-change tool', async () => {
  const source = await readSource('agent/src/index.ts');
  assert.match(source, /createBeautifyConfirm: createBeautifyConfirmTool/);
  assert.doesNotMatch(source, /createBeautifyChange|BEAUTIFY_CHANGE_TOOL_NAME/);
  assert.doesNotMatch(createBeautifyConfirmTool({}).description, /beautify-change/);
});

test('generic remote connection does not register beautify tools by itself', async () => {
  assert.doesNotMatch(await readSource('plugin/src/sandbox/connect-remote.ts'), /Beautify/);
});
