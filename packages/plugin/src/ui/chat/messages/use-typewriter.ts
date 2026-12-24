import { useEffect, useRef, useState } from "react";
import { nextRevealLength } from "./reveal-step";

// 图片、流程图、引用卡片反复重绘会闪，这类内容整段显示
const NO_TYPING = /```mermaid|!\[|\]\(task:\/\//;

/** 把成段到达的流式文本逐字放出来；非流式（历史消息）直接全显。 */
export function useTypewriter(text: string, streaming: boolean): string {
  const [shown, setShown] = useState(() => (streaming ? 0 : text.length));
  const textRef = useRef(text);
  textRef.current = text;
  const skip = NO_TYPING.test(text);
  const pending = !skip && shown < text.length;

  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setShown((n) => nextRevealLength(textRef.current, n)), 30);
    return () => clearInterval(timer);
  }, [pending]);

  return pending ? text.slice(0, shown) : text;
}
