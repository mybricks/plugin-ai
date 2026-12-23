import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadBeautifyConfirmFixtures } from './helpers/load-beautify-confirm.mjs';

const { BEAUTIFY_CONFIRM_TOOL_NAME, BEAUTIFY_CONFIRM_MESSAGE, createBeautifyConfirmTool } = await loadBeautifyConfirmFixtures();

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

// ─── 装配链路（源码级核对，防止透传链被无意拆断） ───────────────────────────

test('PluginParams declares the beautify doc-ready callback', async () => {
  const source = await readFile(
    new URL('../../packages/plugin/src/sandbox/connect-shared.ts', import.meta.url),
    'utf8',
  );
  assert.match(source, /onBeautifyDocReady\?: \(\) => void/);
  assert.doesNotMatch(source, /onBeautifyConfirm/, 'confirm callback removed: button backfills via renderer submit');
});

test('connect-remote localExecTools wires createBeautifyConfirmTool with PluginParams callbacks', async () => {
  const source = await readFile(
    new URL('../../packages/plugin/src/sandbox/connect-remote.ts', import.meta.url),
    'utf8',
  );
  const start = source.indexOf('const localExecTools: Tool[] = [');
  assert.ok(start > -1, 'localExecTools array must exist');
  const end = source.indexOf('];', start);
  const block = source.slice(start, end);
  assert.match(block, /createBeautifyConfirmTool\(/, 'beautify-confirm tool must be assembled into localExecTools');
  assert.match(block, /onBeautifyDocReady/);
});

test('setup.ts forwards the doc-ready callback from SetupSandboxParams into PluginParams', async () => {
  const source = await readFile(
    new URL('../../packages/plugin/src/sandbox/setup.ts', import.meta.url),
    'utf8',
  );
  assert.match(source, /onBeautifyDocReady\?: \(\) => void/);
  const start = source.indexOf('const pluginParams: PluginParams = {');
  assert.ok(start > -1, 'pluginParams construction must exist');
  const block = source.slice(start, source.indexOf('}', start));
  assert.match(block, /onBeautifyDocReady/);
});

test('pluginAI entry forwards the doc-ready callback to setupSandbox and context.pluginParams', async () => {
  const source = await readFile(
    new URL('../../packages/plugin/src/index.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /onBeautifyDocReady\?: \(\) => void/);
  const start = source.indexOf('setupSandbox({');
  assert.ok(start > -1, 'setupSandbox call must exist');
  const block = source.slice(start, source.indexOf('})', start));
  assert.match(block, /onBeautifyDocReady/);
});
