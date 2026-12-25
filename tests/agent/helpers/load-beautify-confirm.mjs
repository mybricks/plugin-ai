import { rollup } from 'rollup';
import { transformAsync } from '@babel/core';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const TOOL = path.resolve('packages/agent/src/tools/beautify-confirm/index.ts');
const RENDERER = path.resolve('packages/plugin/src/ui/chat/messages/tool-renders/built-ins/beautify-confirm.tsx');

// Bundle the working-tree source in a temporary module, without relying on dist.
export async function loadBeautifyConfirmFixtures() {
  // 临时目录放在 node_modules 内：external 的包按 Node 解析规则从产物位置向上找 node_modules。
  const dir = await mkdtemp(path.join(path.resolve('node_modules'), 'beautify-confirm-test-'));
  let bundle;
  try {
    bundle = await rollup({
      input: 'beautify-confirm-test-entry',
      plugins: [{
        name: 'typescript-for-tests',
        load(id) {
          if (id === '\0beautify-confirm-test-entry') {
            return [
              `export { BEAUTIFY_CONFIRM_TOOL_NAME, BEAUTIFY_CONFIRM_MESSAGE, createBeautifyConfirmTool, formatBeautifyRevision, parseBeautifyRevision } from ${JSON.stringify(TOOL)};`,
              `export { BeautifyConfirmRenderer } from ${JSON.stringify(RENDERER)};`,
              `export { lang } from ${JSON.stringify(path.resolve('packages/plugin/src/i18n/index.ts'))};`,
            ].join('');
          }
          // 非代码资产（样式/提示词 md/图标）在 node 测试里只要求可导入，不给真实内容。
          if (/\.(md|less|css|svg|png|jpg|gif)(\?.*)?$/.test(id)) return 'export default {};';
          return null;
        },
        async transform(code, id) {
          if (!id.endsWith('.ts') && !id.endsWith('.tsx')) return null;
          // .tsx 先剥类型再转 JSX（classic runtime：组件已显式 import React）
          const presets = [['@babel/preset-typescript', { isTSX: id.endsWith('.tsx'), allExtensions: true }]];
          if (id.endsWith('.tsx')) presets.push(['@babel/preset-react', { runtime: 'classic' }]);
          return transformAsync(code, { filename: id, presets, sourceMaps: false });
        },
        resolveId(source, importer) {
          if (source === 'beautify-confirm-test-entry') return '\0beautify-confirm-test-entry';
          if (source.startsWith('.') && importer) {
            // 显式后缀（含 ./index.i18n 这类多段名）交给 rollup 默认解析
            if (/\.(ts|tsx|js|jsx|mjs|cjs|json)$/.test(source)) return null;
            const base = path.resolve(path.dirname(importer), source);
            if (existsSync(`${base}.ts`)) return `${base}.ts`;
            if (existsSync(`${base}.tsx`)) return `${base}.tsx`;
            if (existsSync(path.join(base, 'index.ts'))) return path.join(base, 'index.ts');
            if (existsSync(path.join(base, 'index.tsx'))) return path.join(base, 'index.tsx');
            return null;
          }
          return null;
        },
      }],
      external: ['node-forge', 'react', 'react-dom', 'antd'],
    });
    const output = path.join(dir, 'beautify-confirm.mjs');
    await bundle.write({ file: output, format: 'es' });
    return await import(pathToFileURL(output));
  } finally {
    await bundle?.close();
    await rm(dir, { recursive: true, force: true });
  }
}
