import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { rollup } from 'rollup';
import { transformAsync } from '@babel/core';

// 回归背景：edit_file 等写类工具的执行流是 async「读 → 替换 → 全量回写」。
// plugin-ai 自身 agent 循环逐个 await 工具调用，天然串行；但当外部编排层把同一条
// assistant 消息里的多个写调用并发派发进来时，多个调用会读到同一份旧内容再各自
// 全量回写，后写者静默覆盖先写者的 hunk，且回执全部显示成功（生产 trace 已复现）。
// file-op-lock.ts 按 path 排队写临界区，本文件锁定该行为：同文件并发写不丢 hunk，
// 跨文件并发不受影响。

const bundle = await rollup({
  input: '\0file-lock-test-entry',
  plugins: [{
    name: 'typescript',
    resolveId(source, importer) {
      if (source === '\0file-lock-test-entry') return source;
      if (source.startsWith('.') && importer && !path.extname(source)) {
        const base = path.resolve(path.dirname(importer), source);
        return existsSync(`${base}.ts`) ? `${base}.ts` : path.join(base, 'index.ts');
      }
    },
    load(id) {
      if (id === '\0file-lock-test-entry') return [
        `export { createEditTool } from ${JSON.stringify(path.resolve('packages/agent/src/code-agent/tools/edit/index.ts'))};`,
        `export { createMultiEditTool } from ${JSON.stringify(path.resolve('packages/agent/src/code-agent/tools/multi-edit/index.ts'))};`,
        `export { createWriteTool } from ${JSON.stringify(path.resolve('packages/agent/src/code-agent/tools/write/index.ts'))};`,
        `export { createMultiWriteTool } from ${JSON.stringify(path.resolve('packages/agent/src/code-agent/tools/multi-write/index.ts'))};`,
      ].join('\n');
    },
    async transform(code, id) {
      if (id.endsWith('.ts')) return transformAsync(code, { filename: id, presets: ['@babel/preset-typescript'] });
    },
  }],
});
const { output } = await bundle.generate({ format: 'es' });
await bundle.close();
const { createEditTool, createMultiEditTool, createWriteTool, createMultiWriteTool } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);

function createMemorySandbox(initial = {}) {
  const files = new Map(Object.entries(initial));
  const sandbox = {
    files: {
      read: async (p) => (files.has(p) ? { path: p, content: files.get(p) } : null),
      readFiles: async (requested) => requested.filter((p) => files.has(p)).map((p) => ({ path: p, content: files.get(p) })),
      write: async ({ path, content }) => {
        // 让出事件循环，模拟真实存储的异步间隙（竞态正是发生在这个窗口）
        await Promise.resolve();
        files.set(path, content);
      },
      writeFiles: async (entries) => {
        await Promise.resolve();
        for (const entry of entries) files.set(entry.path, entry.content);
      },
    },
  };
  return { sandbox, files };
}

test('同一文件并发 3 个 edit_file：三个 hunk 全部落盘，互不覆盖', async () => {
  const initial = ['line-1', 'line-2', 'line-3', 'line-4', 'line-5'].join('\n');
  const { sandbox, files } = createMemorySandbox({ 'src/a.ts': initial });
  const editTool = createEditTool(sandbox);

  const results = await Promise.all([
    editTool.execute({ path: 'src/a.ts', old_str: 'line-1', new_str: 'line-1 // edit-a' }),
    editTool.execute({ path: 'src/a.ts', old_str: 'line-3', new_str: 'line-3 // edit-b' }),
    editTool.execute({ path: 'src/a.ts', old_str: 'line-5', new_str: 'line-5 // edit-c' }),
  ]);

  for (const result of results) {
    assert.equal(result.metadata.strategy, 'exact');
    assert.match(result.output, /Success\. Updated file/);
  }
  const content = files.get('src/a.ts');
  assert.match(content, /line-1 \/\/ edit-a/, 'hunk a 不得被并发覆盖丢失');
  assert.match(content, /line-3 \/\/ edit-b/, 'hunk b 不得被并发覆盖丢失');
  assert.match(content, /line-5 \/\/ edit-c/, 'hunk c 不得被并发覆盖丢失');
  assert.equal(content.split('\n').length, 5);
});

test('edit_file 与 multi_edit 并发同文件：两者改动都生效', async () => {
  const initial = ['alpha', 'beta', 'gamma'].join('\n');
  const { sandbox, files } = createMemorySandbox({ 'src/b.ts': initial });
  const editTool = createEditTool(sandbox);
  const multiEditTool = createMultiEditTool(sandbox);

  await Promise.all([
    editTool.execute({ path: 'src/b.ts', old_str: 'alpha', new_str: 'alpha // from-edit' }),
    multiEditTool.execute({
      edits: [
        { path: 'src/b.ts', old_str: 'beta', new_str: 'beta // from-multi-a' },
        { path: 'src/b.ts', old_str: 'gamma', new_str: 'gamma // from-multi-b' },
      ],
    }),
  ]);

  const content = files.get('src/b.ts');
  assert.match(content, /alpha \/\/ from-edit/);
  assert.match(content, /beta \/\/ from-multi-a/);
  assert.match(content, /gamma \/\/ from-multi-b/);
});

test('不同文件并发写入互不阻塞且都生效', async () => {
  const { sandbox, files } = createMemorySandbox({ 'src/one.ts': 'one', 'src/two.ts': 'two' });
  const editTool = createEditTool(sandbox);
  const writeTool = createWriteTool(sandbox);

  const [r1, r2, r3] = await Promise.all([
    editTool.execute({ path: 'src/one.ts', old_str: 'one', new_str: 'one-edited' }),
    writeTool.execute({ path: 'src/two.ts', content: 'two-rewritten' }),
    editTool.execute({ path: 'src/three.ts', old_str: 'seed', new_str: 'three-seeded' }).catch(() => null),
  ]);

  assert.match(r1.output, /Success\. Updated file/);
  assert.match(r2.output, /File written/);
  assert.equal(files.get('src/one.ts'), 'one-edited');
  assert.equal(files.get('src/two.ts'), 'two-rewritten');
  assert.equal(files.get('src/three.ts'), undefined, '不存在的文件编辑应失败，不落盘');
});

test('multi_write 与 edit_file 并发同文件：后到者基于前者结果执行', async () => {
  const { sandbox, files } = createMemorySandbox({ 'src/c.ts': 'keep-a\nkeep-b' });
  const editTool = createEditTool(sandbox);
  const multiWriteTool = createMultiWriteTool(sandbox);

  await Promise.all([
    multiWriteTool.execute({
      files: [
        { path: 'src/c.ts', content: 'keep-a // rewritten\nkeep-b' },
        { path: 'src/other.ts', content: 'other' },
      ],
    }),
    editTool.execute({ path: 'src/c.ts', old_str: 'keep-b', new_str: 'keep-b // edited' }),
  ]);

  const content = files.get('src/c.ts');
  // 无论执行顺序如何，两者串行后的结果必须同时包含两个改动
  assert.match(content, /keep-a \/\/ rewritten/);
  assert.match(content, /keep-b \/\/ edited/);
});

test('读取后被外部并发修改：以最新内容为底稿重算，不覆盖外部改动', async () => {
  // 跨进程场景：进程内锁无法感知的外部写入者，恰好在我们的读取与写入之间落盘。
  // edit_file 写前重读发现底稿变化，应以最新内容重算替换，两头改动都要在。
  const initial = 'base-a\nbase-b\nbase-c';
  const filesStore = new Map([['src/x.ts', initial]]);
  let reads = 0;
  const sandbox = {
    files: {
      read: async (p) => {
        if (p === 'src/x.ts') {
          reads += 1;
          if (reads === 2) {
            // 第一次是我们的底稿读取；第二次（写前核对）前注入外部改动
            filesStore.set('src/x.ts', `${initial}\nexternal-line`);
          }
        }
        return filesStore.has(p) ? { path: p, content: filesStore.get(p) } : null;
      },
      readFiles: async (requested) => requested.filter((p) => filesStore.has(p)).map((p) => ({ path: p, content: filesStore.get(p) })),
      write: async ({ path, content }) => {
        await Promise.resolve();
        filesStore.set(path, content);
      },
      writeFiles: async (entries) => {
        await Promise.resolve();
        for (const entry of entries) filesStore.set(entry.path, entry.content);
      },
    },
  };
  const editTool = createEditTool(sandbox);
  const result = await editTool.execute({ path: 'src/x.ts', old_str: 'base-b', new_str: 'base-b // edited' });

  assert.match(result.output, /Success\. Updated file/);
  const content = filesStore.get('src/x.ts');
  assert.match(content, /external-line/, '外部并发改动不得被覆盖丢失');
  assert.match(content, /base-b \/\/ edited/, '本次编辑必须基于最新内容重算后落盘');
});

test('multi_edit 写前发现外部并发修改：以最新内容重算，两头改动都保留', async () => {
  const initial = 'm-1\nm-2\nm-3';
  const filesStore = new Map([['src/m.ts', initial]]);
  let readFilesCalls = 0;
  const sandbox = {
    files: {
      read: async (p) => (filesStore.has(p) ? { path: p, content: filesStore.get(p) } : null),
      readFiles: async (requested) => {
        readFilesCalls += 1;
        if (readFilesCalls === 2) {
          // 第一次是 multi_edit 的批量底稿读取；第二次（写前核对）前注入外部改动
          filesStore.set('src/m.ts', `${initial}\nexternal-line`);
        }
        return requested.filter((p) => filesStore.has(p)).map((p) => ({ path: p, content: filesStore.get(p) }));
      },
      write: async ({ path, content }) => {
        await Promise.resolve();
        filesStore.set(path, content);
      },
      writeFiles: async (entries) => {
        await Promise.resolve();
        for (const entry of entries) filesStore.set(entry.path, entry.content);
      },
    },
  };
  const multiEditTool = createMultiEditTool(sandbox);
  const result = await multiEditTool.execute({
    edits: [
      { path: 'src/m.ts', old_str: 'm-1', new_str: 'm-1 // edited' },
      { path: 'src/m.ts', old_str: 'm-2', new_str: 'm-2 // edited' },
    ],
  });

  assert.match(result.output, /Success\. Updated the following files/);
  const content = filesStore.get('src/m.ts');
  assert.match(content, /external-line/, '外部并发改动不得被覆盖丢失');
  assert.match(content, /m-1 \/\/ edited/, '重算后第一个 hunk 必须在位');
  assert.match(content, /m-2 \/\/ edited/, '重算后第二个 hunk 必须在位');
});
