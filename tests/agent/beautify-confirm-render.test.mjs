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

const disabledCount = (html) => (html.match(/disabled=""/g) ?? []).length;

test('pending tool (waiting for user click) renders clickable buttons', () => {
  const html = render(makeTool({ status: 'pending', execEndTime: 0 }));
  assert.ok(html.includes(lang.beautifyConfirm.title()));
  assert.ok(html.includes(lang.beautifyConfirm.confirmButton()));
  assert.ok(html.includes(lang.beautifyConfirm.cancel()));
  assert.ok(html.includes(lang.beautifyConfirm.waiting()));
  assert.equal(disabledCount(html), 0);
});

test('confirmed state is derived from the tool result (survives reload)', () => {
  const html = render(makeTool({ result: { output: '需求已确认，开始开发' } }));
  assert.ok(html.includes(lang.beautifyConfirm.confirmed()));
  assert.equal(disabledCount(html), 2);
});

test('cancelled state is derived from the tool result', () => {
  const html = render(makeTool({ result: { output: '用户取消了本次需求确认，暂不开始开发' } }));
  assert.ok(html.includes(lang.beautifyConfirm.cancelled()));
  assert.equal(disabledCount(html), 2);
});

test('finished tool without a choice is shown as expired with disabled buttons', () => {
  const html = render(makeTool({ result: { output: '用户尚未点击确认按钮。' } }));
  assert.ok(html.includes(lang.beautifyConfirm.expired()));
  assert.equal(disabledCount(html), 2);
});

test('requirement input is only offered while waiting', () => {
  assert.match(render(makeTool({ status: 'pending', execEndTime: 0 })), /<input/);
  assert.doesNotMatch(render(makeTool({ result: { output: '需求已确认，开始开发' } })), /<input/);
});

test('submitted revision is shown after reload', () => {
  const html = render(makeTool({ result: { output: '用户暂不开始开发，要求修改需求：「增加导出功能」' } }));
  assert.ok(html.includes(lang.beautifyConfirm.revised()));
  assert.ok(html.includes('增加导出功能'));
  assert.equal(disabledCount(html), 2);
});

test('error tool renders nothing', () => {
  const html = render(makeTool({ status: 'error' }));
  assert.equal(html, '');
});
