import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformAsync } from '@babel/core';

const file = 'packages/plugin/src/ui/chat/messages/reveal-step.ts';
const { code } = await transformAsync(await readFile(file, 'utf8'), {
  filename: file,
  presets: ['@babel/preset-typescript'],
});
const { nextRevealLength } = await import(`data:text/javascript,${encodeURIComponent(code)}`);

test('积压少时逐字，积压多时加速', () => {
  assert.equal(nextRevealLength('你好世界', 0), 1);
  assert.equal(nextRevealLength('字'.repeat(80), 0), 10);
});

test('不超过全文长度', () => {
  assert.equal(nextRevealLength('你好', 2), 2);
  assert.equal(nextRevealLength('短', 9), 1);
  assert.equal(nextRevealLength('', 0), 0);
});

test('不把 emoji 切成两半', () => {
  assert.equal(nextRevealLength('😀好', 0), 2);
});
