import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { rollup } from 'rollup';
import { transformAsync } from '@babel/core';

const bundle = await rollup({
  input: '\0replay-test',
  plugins: [{
    name: 'typescript-and-context',
    resolveId(source, importer) {
      if (source === '\0replay-test' || source === '\0context') return source;
      if (source === '../../plugin/src/context' && importer?.endsWith('/rxai-replay.ts')) return '\0context';
      if (source.startsWith('.') && importer && !path.extname(source)) {
        const base = path.resolve(path.dirname(importer), source);
        return existsSync(`${base}.ts`) ? `${base}.ts` : path.join(base, 'index.ts');
      }
    },
    load(id) {
      if (id === '\0context') return 'export const context = { getFallbackAgentComId: () => "test", getAgentKey: () => "test", sandboxMap: new Map(), agentMap: new Map() };';
      if (id === '\0replay-test') return [
        `export { context } from '\\0context';`,
        `export { parseReplay, replayStep } from ${JSON.stringify(path.resolve('packages/showcase/src/rxai-replay.ts'))};`,
        `export { createAgentSandboxRuntime } from ${JSON.stringify(path.resolve('packages/agent/src/agent-sandbox/runtime.ts'))};`,
        `export { createMvCommandProxy } from ${JSON.stringify(path.resolve('packages/agent/src/agent-sandbox/commands/mv.ts'))};`,
        `export { createBashTool } from ${JSON.stringify(path.resolve('packages/agent/src/code-agent/tools/bash/index.ts'))};`,
      ].join('\n');
    },
    async transform(code, id) {
      if (id.endsWith('.ts')) return transformAsync(code, { filename: id, presets: ['@babel/preset-typescript'] });
    },
  }],
});
const { output } = await bundle.generate({ format: 'es' });
await bundle.close();
const { context, parseReplay, replayStep, createAgentSandboxRuntime, createMvCommandProxy, createBashTool } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);

test('replay uses the agent bash proxy when the host raw command is unavailable', async () => {
  const state = new Map([['pages/ActionPage/index.tsx', 'page'], ['pages/ActionPage/index.module.less', 'style']]);
  const files = {
    list: async () => [...state.keys()].map(path => ({ path, type: 'file' })),
    read: async path => state.has(path) ? { path, content: state.get(path) } : null,
    readFiles: async paths => paths.filter(path => state.has(path)).map(path => ({ path, content: state.get(path) })),
    writeFiles: async entries => entries.forEach(({ path, content }) => state.set(path, content)),
    removeFiles: async paths => paths.forEach(path => state.delete(path)),
  };
  let rawCalls = 0;
  const sandbox = { files, commands: { execute: async () => { rawCalls++; return { stdout: 'Command unavailable in designer sandbox', exitCode: 1 }; }, proxies: [createMvCommandProxy(files)] } };
  const runtime = createAgentSandboxRuntime(sandbox);
  const tool = createBashTool({ commands: runtime.commands });
  context.sandboxMap.set('test', sandbox);
  context.agentMap.set('test', { _base: { tools: [tool] } });
  const log = JSON.stringify({ turns: [{ iterations: [{ toolCalls: [
    { name: 'bash', status: 'success', args: { command: 'mv pages/ActionPage/ components/ActionContent/' } },
    { name: 'check-status', status: 'success' },
  ] }] }] });
  const replay = parseReplay(log);
  await replayStep(replay.steps[0]);
  assert.equal(rawCalls, 0);
  assert.equal(state.get('components/ActionContent/ActionPage/index.tsx'), 'page');
  assert.equal(state.get('components/ActionContent/ActionPage/index.module.less'), 'style');
  assert.equal(state.has('pages/ActionPage/index.tsx'), false);
});
