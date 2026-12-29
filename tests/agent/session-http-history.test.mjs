import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAgentFixtures } from './helpers/load-agent.mjs';

const { SessionHTTPHistory } = await loadAgentFixtures();

const T = '2026/11/05 17:30:58';
const M = (id, role, extra = {}) => ({ id, role, createdAt: T, ...extra });

/** 模拟服务端 messages 接口：beforeId 严格 id<N，默认 limit 截断取窗口内最新 N 条，hasMore 表示还有更早消息。 */
function createFakeServer(allMessages, defaultLimit = 50) {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    const rawBefore = u.searchParams.get('beforeId');
    const limit = u.searchParams.has('limit') ? Number(u.searchParams.get('limit')) : defaultLimit;
    const match = u.pathname.match(/\/api\/v1\/sessions\/([^/]+)\/messages$/);
    requests.push({
      sessionId: match ? decodeURIComponent(match[1]) : undefined,
      beforeId: rawBefore === null ? undefined : Number(rawBefore),
      limit,
    });
    let candidates = allMessages;
    if (rawBefore !== null) candidates = candidates.filter((msg) => msg.id < Number(rawBefore));
    const window = candidates.slice(Math.max(0, candidates.length - limit));
    return {
      ok: true,
      json: async () => ({
        messages: window.map((msg) => ({ ...msg })),
        hasMore: candidates.length > window.length,
        oldestId: window.length ? window[0].id : 0,
      }),
    };
  };
  return {
    requests,
    restore: () => { globalThis.fetch = originalFetch; },
  };
}

function createHistory(sessionId = 'session-1') {
  return new SessionHTTPHistory({
    baseUrl: 'http://history.test',
    token: 'token',
    session: 'session-header',
    getSessionId: () => sessionId,
  });
}

test('窗口切在 turn 中间：页首孤儿 assistant 消息转成残段 turn 上屏', async (t) => {
  const server = createFakeServer([
    M(1, 'user', { text: '第一条' }),
    M(2, 'assistant', { text: '回复一' }),
    M(3, 'user', { text: '第二条' }),
    M(4, 'assistant', { text: '回复二' }),
  ], 3); // 窗口截断为 [2,3,4]，消息 2 的 user 锚点（消息 1）在窗口外
  t.after(() => server.restore());
  const history = createHistory();
  const pageEvents = [];
  history.onPageLoaded = (info) => pageEvents.push(info);

  const turns = await history.load('key');

  assert.equal(turns.length, 2);
  const [head, second] = turns;
  assert.equal(head.id, 'session-msg-2');
  assert.equal(head.partialTurn, true);
  assert.equal(head.userText, ''); // 硬约束：必须是空串而非 undefined（UI chips 预览直接调 includes）
  assert.deepEqual(head.userAttachments, []);
  assert.equal(head.iterations[0].content, '回复一');
  assert.equal(second.id, 'session-msg-3');
  assert.equal(second.partialTurn, undefined);
  assert.equal(second.userText, '第二条');
  assert.equal(second.iterations[0].content, '回复二');
  // hasMore 上抛：窗口 3 / 总数 4 → hasMore=true，oldestId=2
  assert.deepEqual(pageEvents, [{ hasMore: true, oldestId: 2 }]);
  // 页首孤儿缓存，供下次翻更早分页拼接合并
  assert.deepEqual(history.headOrphans.map((msg) => msg.id), [2]);
});

test('翻页游标解析与跨页合并：残段并入 beforeId 翻到的 user 的 turn', async (t) => {
  const server = createFakeServer([
    M(1, 'user', { text: '第一条' }),
    M(2, 'assistant', { text: '回复一' }),
    M(3, 'user', { text: '第二条' }),
    M(4, 'assistant', { text: '回复二' }),
  ], 3);
  t.after(() => server.restore());
  const history = createHistory();

  await history.load('key');
  assert.equal(server.requests.length, 1);
  assert.equal(server.requests[0].beforeId, undefined);
  assert.equal(server.requests[0].limit, 3);

  // 模拟 Agent.loadOlderTurns：before 取面板最旧 turn 的 id（残段 turn id 也是消息 id 编码）
  const page = await history.loadTurns('key', { before: 'session-msg-2', limit: 20 });

  assert.equal(server.requests.length, 2);
  assert.deepEqual(server.requests[1], { sessionId: 'session-1', beforeId: 2, limit: 20 });
  assert.equal(page.hasMore, false);
  assert.equal(page.turns.length, 1);
  const merged = page.turns[0];
  assert.equal(merged.id, 'session-msg-1'); // 以 user 消息 id 命名，Agent 据此移除 session-msg-2 占位
  assert.equal(merged.userText, '第一条');
  assert.equal(merged.iterations[0].content, '回复一'); // "回复一"在 user 回来后并入同一 turn
  assert.equal(merged.partialTurn, undefined); // 合并结果是完整 turn
  // 孤儿段已消费，合并后不再残留
  assert.deepEqual(history.headOrphans, []);
});

test('整页无 user 消息：连续孤儿段合成单个残段 turn 且内容不丢', async (t) => {
  const server = createFakeServer([
    M(1, 'assistant', { text: '回复一' }),
    M(2, 'assistant', { text: '回复二' }),
  ], 50);
  t.after(() => server.restore());
  const history = createHistory();

  const turns = await history.load('key');

  assert.equal(turns.length, 1);
  assert.equal(turns[0].partialTurn, true);
  assert.equal(turns[0].id, 'session-msg-1');
  assert.equal(turns[0].userText, '');
  assert.equal(turns[0].iterations.length, 2); // 连续 assistant 各占一个 iter，全部保留
  assert.equal(turns[0].iterations[0].content, '回复一');
  assert.equal(turns[0].iterations[1].content, '回复二');
  // 整页没有 user → 全部消息留作孤儿，等更早分页（翻不到底时残段一直保留展示）
  assert.deepEqual(history.headOrphans.map((msg) => msg.id), [1, 2]);
});

test('stopped 孤儿段：残段 turn 携带 abort 状态', async (t) => {
  const server = createFakeServer([
    M(1, 'stopped'),
    M(2, 'user', { text: '第二条' }),
    M(3, 'assistant', { text: '回复二' }),
  ], 50);
  t.after(() => server.restore());
  const history = createHistory();

  const turns = await history.load('key');

  assert.equal(turns.length, 2);
  assert.equal(turns[0].id, 'session-msg-1');
  assert.equal(turns[0].partialTurn, true);
  assert.equal(turns[0].status, 'abort'); // stopped 把 abort 状态带进残段
  assert.ok(turns[0].endTime > 0);
  assert.equal(turns[1].id, 'session-msg-2');
  assert.equal(turns[1].status, 'success');
});

test('clear 消息是独立的上下文分界，前后对话均保留', async (t) => {
  const server = createFakeServer([
    M(1, 'user', { text: '旧问题' }), M(2, 'assistant', { text: '旧回复' }),
    M(3, 'clear', { text: '已执行 clear: 模型上下文已清空' }),
    M(4, 'user', { text: '新问题' }), M(5, 'assistant', { text: '新回复' }),
    M(6, 'clear', { text: '再次清空' }),
  ]);
  t.after(() => server.restore());
  const turns = await createHistory().load('key');
  assert.deepEqual(turns.map(turn => turn.id), ['session-msg-1', 'session-msg-3', 'session-msg-4', 'session-msg-6']);
  assert.equal(turns[0].iterations[0].content, '旧回复');
  assert.equal(turns[1].contextClear, '已执行 clear: 模型上下文已清空');
  assert.equal(turns[1].endTime, turns[1].startTime);
  assert.deepEqual(turns[1].iterations, []);
  assert.equal(turns[2].iterations[0].content, '新回复');
  assert.equal(turns[3].contextClear, '再次清空');
});

test('页首 clear 不进入孤儿缓存，翻页时不会重复生成分界', async (t) => {
  const server = createFakeServer([
    M(1, 'user', { text: '旧问题' }), M(2, 'assistant', { text: '旧回复' }),
    M(3, 'clear', { text: '上下文已清空' }), M(4, 'user', { text: '新问题' }),
  ], 2);
  t.after(() => server.restore());
  const history = createHistory();
  const turns = await history.load('key');
  assert.deepEqual(turns.map(turn => turn.id), ['session-msg-3', 'session-msg-4']);
  assert.deepEqual(history.headOrphans, []);
  const page = await history.loadTurns('key', { before: turns[0].id });
  assert.deepEqual(page.turns.map(turn => turn.id), ['session-msg-1']);
});

test('非法游标：不发请求直接返回空页并告警', async (t) => {
  const server = createFakeServer([M(1, 'user', { text: '第一条' })], 50);
  t.after(() => server.restore());
  const history = createHistory();

  const before = await history.loadTurns('key', { before: 'turn-abc' });
  assert.deepEqual(before, { turns: [], hasMore: false });
  const after = await history.loadTurns('key', { after: 'not-a-number' });
  assert.deepEqual(after, { turns: [], hasMore: false });
  assert.equal(server.requests.length, 0); // 原 Number() → NaN 会在游标处静默失败，现在显式拦截不发无效请求
});

test('after 游标：只保留比它新的 turn（兼容纯数字消息 id）', async (t) => {
  const server = createFakeServer([
    M(1, 'user', { text: '第一条' }),
    M(2, 'assistant', { text: '回复一' }),
    M(3, 'user', { text: '第二条' }),
    M(4, 'assistant', { text: '回复二' }),
    M(5, 'user', { text: '第三条' }),
  ], 50);
  t.after(() => server.restore());
  const history = createHistory();

  const byPrefix = await history.loadTurns('key', { after: 'session-msg-3', limit: 50 });
  assert.deepEqual(byPrefix.turns.map((turn) => turn.id), ['session-msg-5']);

  const byNumber = await history.loadTurns('key', { after: '3', limit: 50 });
  assert.deepEqual(byNumber.turns.map((turn) => turn.id), ['session-msg-5']);
});
