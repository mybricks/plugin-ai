import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { rollup } from 'rollup';
import babel from '@rollup/plugin-babel';
import resolve from '@rollup/plugin-node-resolve';
import json from '@rollup/plugin-json';

const extensions = ['.ts', '.tsx', '.js', '.jsx'];

// 样式、文档等与导出无关的资源一律换成空模块
const stubAssets = {
  load: (id) => (/\.(less|css|md|svg|png)$/.test(id) ? 'export default {};' : null),
};

test('打包入口导出的 Tools 不因重名丢失，且带上需求类工具', async () => {
  const conflicts = [];
  const bundle = await rollup({
    input: 'index.tsx',
    external: (id) => !id.startsWith('.') && !path.isAbsolute(id),
    onwarn: (warning) => {
      if (warning.code === 'NAMESPACE_CONFLICT') conflicts.push(warning.message);
    },
    plugins: [
      stubAssets,
      json(),
      resolve({ extensions }),
      babel({
        babelrc: false,
        configFile: false,
        babelHelpers: 'bundled',
        extensions,
        presets: ['@babel/preset-typescript', ['@babel/preset-react', { runtime: 'classic' }]],
      }),
    ],
  });
  const { output } = await bundle.generate({ format: 'es' });
  await bundle.close();

  assert.deepEqual(conflicts, []);
  assert.ok(output[0].exports.includes('Tools'));
  assert.match(output[0].code, /createBeautifyConfirm: createBeautifyConfirmTool/);
});
