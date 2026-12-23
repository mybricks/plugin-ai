import { rollup } from 'rollup';
import { transformAsync } from '@babel/core';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const WEBSOCKET_AGENT = path.resolve('packages/plugin/src/ui/chat/chat-panel/websocket-agent.ts');
const CONNECT_REMOTE = path.resolve('packages/plugin/src/sandbox/connect-remote.ts');

// UI 展示层模块（React + less）进不了 node 测试 bundle，用最小桩替换；
// websocket-agent 只从 attachmentMeta 引 sanitizeFileName，桩保持同签名透传。
const STUB_SOURCES = {
  [path.resolve('packages/plugin/src/ui/components/attachments/attachmentMeta.tsx')]:
    'export const sanitizeFileName = (name) => name;',
};

// Bundle the working-tree source in a temporary module, without relying on dist.
export async function loadWebSocketAgentFixtures() {
  // 临时目录放在 node_modules 内：external 的 node-forge 等包按 Node 解析规则
  // 从产物文件位置向上找 node_modules，放到系统 tmpdir 会找不到。
  const dir = await mkdtemp(path.join(path.resolve('node_modules'), 'ws-agent-test-'));
  let bundle;
  try {
    bundle = await rollup({
      input: 'ws-agent-test-entry',
      plugins: [{
        name: 'typescript-for-tests',
        load(id) {
          if (id === '\0ws-agent-test-entry') {
            // 经命名空间取 updateAgentStage：实现前为 undefined（RED 阶段不阻塞 bundle 产出）。
            return [
              `import * as connectRemote from ${JSON.stringify(CONNECT_REMOTE)};`,
              `export { WebSocketAgent } from ${JSON.stringify(WEBSOCKET_AGENT)};`,
              `export { context } from ${JSON.stringify(path.resolve('packages/plugin/src/context/index.ts'))};`,
              `export const updateAgentStage = connectRemote.updateAgentStage;`,
            ].join('');
          }
          if (STUB_SOURCES[id]) return STUB_SOURCES[id];
          // 非代码资产（提示词 md / 样式 / 图标）在 node 测试里只要求可导入，不给真实内容。
          if (/\.(md|less|css|svg|png|jpg|gif)(\?.*)?$/.test(id)) return 'export default "";';
          return null;
        },
        async transform(code, id) {
          if (!id.endsWith('.ts') && !id.endsWith('.tsx')) return null;
          return transformAsync(code, { filename: id, presets: ['@babel/preset-typescript'], sourceMaps: false });
        },
        resolveId(source, importer) {
          if (source === 'ws-agent-test-entry') return '\0ws-agent-test-entry';
          if (source.startsWith('.') && importer) {
            // 显式后缀（含 ./index.i18n 这类多段名）交给 rollup 默认解析
            if (/\.(ts|tsx|js|jsx|mjs|cjs|json)$/.test(source)) return null;
            const base = path.resolve(path.dirname(importer), source);
            if (existsSync(`${base}.ts`)) return `${base}.ts`;
            if (existsSync(`${base}.tsx`)) return `${base}.tsx`;
            if (existsSync(path.join(base, 'index.ts'))) return path.join(base, 'index.ts');
            return null;
          }
          return null;
        },
      }],
      external: ['node-forge', 'react', 'react-dom', 'antd'],
    });
    const output = path.join(dir, 'ws-agent.mjs');
    await bundle.write({ file: output, format: 'es' });
    return await import(pathToFileURL(output));
  } finally {
    await bundle?.close();
    await rm(dir, { recursive: true, force: true });
  }
}
