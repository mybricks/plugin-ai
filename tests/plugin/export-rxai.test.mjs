import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { rollup } from 'rollup';
import { transformAsync } from '@babel/core';

const bundle = await rollup({
  input: path.resolve('packages/plugin/src/utils/export-rxai.ts'),
  plugins: [{
    name: 'typescript',
    resolveId(source, importer) {
      if (source.startsWith('.') && importer && !path.extname(source)) {
        const base = path.resolve(path.dirname(importer), source);
        if (existsSync(`${base}.ts`)) return `${base}.ts`;
      }
    },
    async transform(code, id) {
      if (id.endsWith('.ts')) return transformAsync(code, { filename: id, presets: ['@babel/preset-typescript'] });
    },
  }],
});
const { output } = await bundle.generate({ format: 'es' });
await bundle.close();
const { exportRxAI } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);

test('local export loads the focused agent history and downloads the rxai payload', async () => {
  let requestedKey;
  let file;
  await exportRxAI({ key: 'agent-1', getCompactRecord: () => ({ summary: 'saved' }) }, {
    load: async (key) => { requestedKey = key; return [{ id: 'turn-1' }]; },
  }, async (value) => { file = value; });
  assert.equal(requestedKey, 'agent-1');
  assert.match(file.name, /^rxai-\d+\.json$/);
  const payload = JSON.parse(file.content);
  assert.equal(payload.agentKey, 'agent-1');
  assert.deepEqual(payload.turns, [{ id: 'turn-1' }]);
  assert.deepEqual(payload.compactRecord, { summary: 'saved' });
  assert.ok(!Number.isNaN(Date.parse(payload.exportedAt)));
});

test('remote export reads all remote turns and propagates download errors', async () => {
  const agent = { key: 'remote', kind: 'http', protocol: 'agent-events', getTurnsForExport: async () => [{ id: 'remote-turn' }] };
  const history = { load: async () => { throw new Error('local history must not be read'); } };
  let file;
  await exportRxAI(agent, history, value => { file = value; });
  assert.deepEqual(JSON.parse(file.content).turns, [{ id: 'remote-turn' }]);
  assert.equal(JSON.parse(file.content).compactRecord, null);
  await assert.rejects(exportRxAI(agent, history, () => { throw new Error('download failed'); }), /download failed/);
});
