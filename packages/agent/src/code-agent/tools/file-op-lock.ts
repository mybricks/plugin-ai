/**
 * 文件写入临界区的 per-path 异步互斥队列。
 *
 * 背景：edit_file / multi_edit 等写类工具的执行流是 async「读 → 替换 → 全量回写」，
 * 读取与写入之间存在 await 空隙。plugin-ai 自身的 agent 循环（agent.ts 的
 * for...await executeToolCall）逐个 await 工具调用，天然串行，不会交错；但当同一批
 * tool calls 被外部编排层并发派发进来时（如远端把一条 assistant 消息里的多个
 * edit_file 并行发出、WS bridge 为每个请求起独立 async 处理器），事件循环会在该
 * 空隙交错：多个调用读到同一份旧内容，随后各自全量回写，后写者覆盖先写者的
 * 改动——工具回执仍全部报告成功（lost update，生产已实际发生）。
 *
 * 这里按归一化 path 维护写入锁：同一路径的临界区严格按到达顺序执行，每个调用都能
 * 读到前一个调用的写入结果；不同路径互不阻塞。多路径调用按 key 排序依次获取锁，
 * 所有调用方使用相同顺序，不会形成循环等待。
 *
 * 注意：本锁只在同一份模块实例（同一 JS 上下文）内有效；跨上下文（如多开标签页、
 * 多进程部署）的并发写入由工具层的「写前重读重算」兜底（见 edit/index.ts、
 * multi-edit/index.ts 的乐观并发核对），终极解是存储层按文件做版本校验。
 */

const tails = new Map<string, Promise<void>>();

function normalizeLockPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

async function acquireLock(key: string): Promise<() => void> {
  const prev = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // 先占位再等待前驱，保证后续调用排在本锁之后
  tails.set(key, gate);
  await prev;
  return () => {
    release();
    // 队尾仍是自己时清理，避免 Map 无限增长
    if (tails.get(key) === gate) {
      tails.delete(key);
    }
  };
}

/**
 * 在 paths 对应的文件锁保护下执行 fn：paths 归一化去重后按字典序逐个获取锁，
 * fn 结束（无论成功失败）后按相反顺序释放。paths 为空时直接执行 fn。
 */
export async function withFileLocks<T>(
  paths: Array<string | undefined | null>,
  fn: () => Promise<T>
): Promise<T> {
  const keys = [
    ...new Set(
      paths
        .filter((p): p is string => typeof p === "string" && p.trim() !== "")
        .map(normalizeLockPath)
    ),
  ].sort();
  const releases: Array<() => void> = [];
  try {
    for (const key of keys) {
      releases.push(await acquireLock(key));
    }
    return await fn();
  } finally {
    for (const release of releases.reverse()) {
      release();
    }
  }
}
