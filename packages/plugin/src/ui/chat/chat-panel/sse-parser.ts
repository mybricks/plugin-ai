export type SseEvent = { name: string; data: any };

export function parseSseEvent(raw: string): SseEvent | null {
  let name = "message";
  const data: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith(":")) continue; // 忽略 SSE 注释行（如心跳 : ping）
    if (line.startsWith("event:")) name = line.slice(6).trim();
    // 后端固定在冒号后加一个分隔空格，只删这一个，正文自带的空格保留
    else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  if (!data.length) return null;
  const text = data.join("\n");
  try { return { name, data: JSON.parse(text) }; }
  catch { return { name, data: text }; }
}
