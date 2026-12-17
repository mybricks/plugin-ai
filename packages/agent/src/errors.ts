/**
 * 表示操作被主动取消的错误
 * 
 * 这不是一个真正的错误，而是用于中断 Promise 链并向上传播取消信号。
 * 调用者应该在 catch 中识别并静默处理此错误。
 */
export class AbortError extends Error {
  constructor(readonly detail?: string) {
    super(detail ?? 'Aborted');
    this.name = 'AbortError';
  }
}

/**
 * 检查是否是 AbortError
 */
export function isAbortError(error: unknown): error is AbortError {
  return error instanceof AbortError;
}

/** 仅显式提供的非空字符串可用于向用户展示。 */
export function getErrorDisplayMessage(error: unknown): string | undefined {
  if (error === null || (typeof error !== "object" && typeof error !== "function")) return undefined;
  const message = (error as { displayMessage?: unknown }).displayMessage;
  return typeof message === "string" && message.trim() ? message : undefined;
}

/** Stop waiting on abort. The underlying operation still receives its own signal. */
export function waitForResultOrAbort<T>(
  start: () => Promise<T>,
  signal?: AbortSignal,
  abortDetail?: string,
): Promise<T> {
  if (!signal) return start();
  if (signal.aborted) return Promise.reject(new AbortError());

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new AbortError(abortDetail));
    signal.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    try {
      start().then(
        result => { cleanup(); resolve(result); },
        error => { cleanup(); reject(error); },
      );
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
