/** Call an MCP App method through the enclosing panel. */
export async function callMcpPanel(method: string, params: Record<string, unknown>): Promise<{ available: false } | { available: true; result: unknown }> {
  if (window.parent === window || typeof MessageChannel === "undefined") return { available: false };
  const channel = new MessageChannel();
  return new Promise((resolve, reject) => {
    let submitted = false;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const finish = (error?: Error, result?: { value: unknown }) => {
      clearTimeout(timer);
      channel.port1.close();
      if (error) reject(error); else resolve(result ? { available: true, result: result.value } : { available: false });
    };
    let timer = setTimeout(() => finish(), 1000);
    channel.port1.onmessage = event => {
      const data = event.data;
      if (!submitted && data?.type === "ready" && data.version === 1) {
        if (!data.capabilities || (method === "sendMessage" && !data.capabilities.message)) { finish(); return; }
        const messageOptions = (params._meta as Record<string, any> | undefined)?.["openai/message"];
        if (method === "sendMessage" && messageOptions?.send === false && !data.capabilities.experimental?.["openai/message"]) { finish(); return; }
        submitted = true;
        clearTimeout(timer);
        timer = setTimeout(() => finish(new Error("调用结果未知，请检查操作是否已生效后再重试")), 15000);
        channel.port1.postMessage({ id, method, params });
      } else if (submitted && data?.id === id) {
        if (data.error) finish(new Error(String(data.error)));
        else finish(undefined, { value: data.result });
      }
    };
    try { window.parent.postMessage({ type: "lingstyle-mcp-bridge-connect" }, "*", [channel.port2]); }
    catch { finish(); }
  });
}

