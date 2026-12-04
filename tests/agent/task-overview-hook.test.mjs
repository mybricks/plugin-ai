import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const entry = path.resolve('packages/kit/src/plugins/task-first/overview/index.ts');
const source = (await readFile(entry, 'utf8'))
  .replace(/import\s*\{[\s\S]*?\}\s*from\s*"[^"]+";/, '')
  .replace(/^import .* from ".*\.md";$/gm, '');
const stubs = `const CALL_SUB_AGENT_TOOL_NAME = 'call-sub-agent'; const EDIT_TOOL_NAME = 'edit', GLOB_TOOL_NAME = 'glob', GREP_TOOL_NAME = 'grep', MULTI_EDIT_TOOL_NAME = 'multi-edit', MULTI_WRITE_TOOL_NAME = 'multi-write', READ_TOOL_NAME = 'read', WRITE_TOOL_NAME = 'write'; const overviewWorkflow = '## YAML 格式 ## 执行步骤', overviewDispatch = '', reviewSkill = '', rulesCore = '';`;
const code = ts.transpileModule(`${stubs}\n${source}`, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { withTaskOverview } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

async function check(call, overviewExists = false) {
  let tasks = '';
  const existing = { additionalMessages: [{ role: 'user', content: 'existing reminder' }] };
  const sandbox = { files: { read: async file => file.endsWith('TASKS.md') ? { content: tasks } : overviewExists ? { content: '' } : undefined } };
  const plugin = withTaskOverview({ hooks: { beforeTurnStop: async () => existing } }, sandbox, '/tasks/TASKS.md');
  await plugin.hooks.beforeTurn({});
  tasks = '## T-1 New task';
  return plugin.hooks.beforeTurnStop({ turn: { iterations: [{ toolCalls: call ? [call] : [] }] } });
}

const dispatched = {
  name: 'call-sub-agent', status: 'success', args: { type: 'task-overview', async: true },
  result: { metadata: { async: true, subAgentType: 'task-overview' } },
};

test('does not remind again while the overview sub-agent is running', async () => {
  assert.equal((await check(dispatched)).additionalMessages.length, 1);
  assert.equal((await check({ ...dispatched, result: undefined })).additionalMessages.length, 1);
  assert.equal((await check({ ...dispatched, args: { type: 'task-overview' }, result: undefined })).additionalMessages.length, 1);
});

test('still reminds when dispatch failed or a different sub-agent was started', async () => {
  for (const call of [undefined, { ...dispatched, status: 'error' }, { ...dispatched, args: { type: 'other' } }]) {
    assert.equal((await check(call)).additionalMessages.length, 2);
  }
});

test('does not remind when the overview already exists', async () => {
  assert.equal((await check(undefined, true)).additionalMessages.length, 1);
});
