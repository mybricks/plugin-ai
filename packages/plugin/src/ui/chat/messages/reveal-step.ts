/** 下一步显示到第几个字：积压越多走得越快，避免越落越远。 */
export function nextRevealLength(text: string, shown: number): number {
  let next = Math.min(text.length, shown + Math.max(1, Math.ceil((text.length - shown) / 8)));
  // 不把 emoji 这类双单元字符切成两半
  const code = text.charCodeAt(next - 1);
  if (code >= 0xd800 && code <= 0xdbff) next += 1;
  return next;
}
