import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformAsync } from '@babel/core';

const file = 'packages/plugin/src/ui/chat/chat-panel/sse-parser.ts';
const { code } = await transformAsync(await readFile(file, 'utf8'), {
  filename: file,
  presets: ['@babel/preset-typescript'],
});
const { parseSseEvent } = await import(`data:text/javascript,${encodeURIComponent(code)}`);

test('每行只删一个分隔空格，正文自带的缩进和词间空格保留', () => {
  assert.equal(parseSseEvent('event:delta\ndata: 调度\ndata: \ndata:   - 子项').data, '调度\n\n  - 子项');
  assert.equal(parseSseEvent('event:delta\ndata:  world').data, ' world');
});

test('不带分隔空格的 JSON 事件照常解析', () => {
  assert.deepEqual(parseSseEvent('event:meta\ndata:{"sessionId":"s1"}'), { name: 'meta', data: { sessionId: 's1' } });
  assert.deepEqual(parseSseEvent('event:done\ndata:{"ok":true}').data, { ok: true });
});

test('心跳注释忽略', () => {
  assert.equal(parseSseEvent(': ping'), null);
});
