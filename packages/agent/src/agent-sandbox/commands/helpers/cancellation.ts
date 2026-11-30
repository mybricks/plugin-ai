import { AbortError } from "../../../errors";
export { waitForResultOrAbort as waitForCommandRead } from "../../../errors";

export function checkCommandAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AbortError();
}

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => {
    if (typeof MessageChannel === "undefined") {
      setTimeout(resolve, 0);
      return;
    }
    // Post a task without incurring the minimum delay of nested timers.
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      port2.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/** Let the browser or Node handle cancellation during long synchronous scans. */
export function createCommandCheckpoint(signal?: AbortSignal): () => Promise<void> | undefined {
  let lastYield = Date.now();
  return () => {
    if (!signal) return;
    checkCommandAbort(signal);
    if (Date.now() - lastYield < 8) return;
    return yieldToEventLoop().then(() => {
      checkCommandAbort(signal);
      lastYield = Date.now();
    });
  };
}
