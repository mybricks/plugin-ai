import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadBeautifyConfirmFixtures } from './helpers/load-beautify-confirm.mjs';

const { BeautifyConfirmRenderer, lang } = await loadBeautifyConfirmFixtures();

const makeTool = (extra = {}) => ({
  callId: 'call-1',
  name: 'beautify-confirm',
  args: {},
  status: 'success',
  execStartTime: 1,
  execEndTime: 2,
  ...extra,
});

const render = (tool, ctx = { toolCallId: tool.callId }) => renderToStaticMarkup(
  React.createElement(() => BeautifyConfirmRenderer(tool, ctx)),
);

// ─── 渲染结构断言（仓内无 UI 测试基建，用 react-dom/server 直渲染出 HTML） ──

test('success tool renders the confirm card with title and button', () => {
  const html = render(makeTool());
  assert.ok(html.includes(lang.beautifyConfirm.title()), 'card title 需求文档已生成，是否立即开发？ must render');
  assert.ok(html.includes(lang.beautifyConfirm.confirmButton()), 'button label 立即开发 must render');
  assert.ok(html.includes(lang.beautifyConfirm.cancel()), 'cancel button must render');
  assert.ok(html.includes(lang.beautifyConfirm.waiting()), 'toolbar state 待确认 must render');
  assert.ok(html.includes('<button'), 'must contain a real <button> element');
});

test('pending tool (waiting for user click) still renders the card', () => {
  const html = render(makeTool({ status: 'pending', execEndTime: 0 }));
  assert.ok(html.includes(lang.beautifyConfirm.title()), 'pending/waiting state must render the card title');
  assert.ok(html.includes('<button'), 'waiting card must render the confirm button');
});

test('error tool renders nothing', () => {
  const html = render(makeTool({ status: 'error' }));
  assert.equal(html, '');
});
