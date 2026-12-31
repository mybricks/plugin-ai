import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { rollup } from 'rollup';
import { transformAsync } from '@babel/core';

const bundle = await rollup({
  input: '\0replay-test-entry',
  plugins: [{
    name: 'test-typescript',
    resolveId(source, importer) {
      if (source === '\0replay-test-entry' || source === '\0test-context') return source;
      if (source === '../../plugin/src/context') return '\0test-context';
      if (source.startsWith('.') && importer && !path.extname(source)) {
        const base = path.resolve(path.dirname(importer), source);
        return existsSync(`${base}.ts`) ? `${base}.ts` : path.join(base, 'index.ts');
      }
    },
    load(id) {
      if (id === '\0test-context') return 'export const context = globalThis.__replayTestContext;';
      if (id === '\0replay-test-entry') return [
        `export { replayStep } from ${JSON.stringify(path.resolve('packages/showcase/src/rxai-replay.ts'))};`,
        `export { createAgentSandboxFromV1 } from ${JSON.stringify(path.resolve('packages/agent/src/agent-sandbox/adapters/v1.ts'))};`,
        `export { createAgentSandboxOverlay } from ${JSON.stringify(path.resolve('packages/agent/src/agent-sandbox/files/overlay.ts'))};`,
        `export { createAgentSandboxCommandExecutor } from ${JSON.stringify(path.resolve('packages/agent/src/agent-sandbox/commands/index.ts'))};`,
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
globalThis.__replayTestContext = {
  getFallbackAgentComId: () => 'test', getAgentKey: () => 'test',
  sandboxMap: new Map(), agentMap: new Map(),
};
const { replayStep, createAgentSandboxFromV1, createAgentSandboxOverlay, createAgentSandboxCommandExecutor, createBashTool } =
  await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);

test('file mutation options pass through overlay and V1 adapter', async () => {
  const calls = [];
  const base = createAgentSandboxFromV1({
    getFiles: async () => [],
    updateFiles: async (...args) => calls.push(['write', ...args]),
    deleteFiles: async (...args) => calls.push(['remove', ...args]),
  });
  const { sandbox } = createAgentSandboxOverlay(base, () => []);
  const options = { init: true };
  await sandbox.files.write({ path: 'a', content: 'a' }, options);
  await sandbox.files.writeFiles([{ path: 'b', content: 'b' }], options);
  await sandbox.files.remove('a', options);
  await sandbox.files.removeFiles(['b'], options);
  assert.deepEqual(calls, [
    ['write', [{ path: 'a', content: 'a' }], options],
    ['write', [{ path: 'b', content: 'b' }], options],
    ['remove', ['a'], options],
    ['remove', ['b'], options],
  ]);
});

test('replay uses the CodeAgent bash sandbox for sed and propagates command failures', async () => {
  const files = new Map([['components/Workbench/index.tsx', 'NormalPlayCircleLine NormalPlayCircleLine']]);
  const sandbox = createAgentSandboxFromV1({
    getFiles: async () => [...files].map(([path, content]) => ({ path, content })),
    updateFiles: async entries => entries.forEach(({ path, content }) => files.set(path, content)),
    deleteFiles: async paths => paths.forEach(path => files.delete(path)),
  });
  const commands = createAgentSandboxCommandExecutor(sandbox.commands, sandbox.files);
  const bash = createBashTool({ commands });
  __replayTestContext.sandboxMap.set('test', sandbox);
  __replayTestContext.agentMap.set('test', { _base: { tools: [bash] } });
  const step = command => ({ call: { name: 'bash', status: 'success', args: { command } } });

  await replayStep(step("sed -i 's/NormalPlayCircleLine/SystemPlayCircleLine/g' components/Workbench/index.tsx"));
  assert.equal(files.get('components/Workbench/index.tsx'), 'SystemPlayCircleLine SystemPlayCircleLine');
  await assert.rejects(replayStep(step('head missing.ts')), /命令失败/);
});
