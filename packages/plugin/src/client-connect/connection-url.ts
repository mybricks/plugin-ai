export function resolveClientConnectUrl(value: string | number | null | undefined): string | undefined {
  if (value == null) return undefined;
  const text = String(value);
  if (/^\d+$/.test(text)) {
    const port = Number(text);
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? `ws://127.0.0.1:${port}/` : undefined;
  }
  try {
    const url = new URL(text);
    // 白名单内服务视为可信；在浏览器建立连接、暴露画布工具前拒绝未知域名，不能依赖 Skill 提示词约束。
    if (url.protocol !== 'wss:' || !url.hostname.endsWith('.sslip.staging.kuaishou.com') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function getClientConnectTarget(): number | string | undefined {
  if (typeof window === 'undefined') return undefined;
  const value = new URLSearchParams(window.location.search).get('connectTo');
  const url = resolveClientConnectUrl(value);
  if (!url) return undefined;
  return /^\d+$/.test(value ?? '') ? Number(value) : url;
}
