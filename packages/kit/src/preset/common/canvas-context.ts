interface CanvasNodeDescription {
  type: string;
  title: string;
  whenToUse: string;
  isPrototypeCanvas?: boolean;
  skill: { name: string };
}

export type CanvasNodeReader = () => readonly CanvasNodeDescription[] | Promise<readonly CanvasNodeDescription[]>;

function formatPrototypeCanvas(canvas: CanvasNodeDescription): string {
  return `${canvas.title}
type: ${canvas.type}
使用时机：${canvas.whenToUse}`;
}

export function buildCanvasExtensionList(canvasNodes: readonly CanvasNodeDescription[]): string {
  const nodes = canvasNodes.filter(node => !node.isPrototypeCanvas).sort((a, b) => a.type.localeCompare(b.type));
  const entries = nodes.map(({ type, title, whenToUse, skill }) => [
    `### ${title}`,
    skill.name === type ? `canvas-type=${type}` : `canvas-type=${type}\nskill-name=${skill.name}`,
    whenToUse,
  ].filter(Boolean).join("\n\n"));

  return [
    "使用节点前调用 use_skill，传入 skill-name，未列出时用 canvas-type。",
    ...(entries.length ? entries : ["当前没有可用的扩展画布节点。"]),
  ].join("\n\n");
}

export function buildCanvasNodesContent(
  canvasNodes: readonly CanvasNodeDescription[],
  extensionList: "inline" | "tool" = "inline",
): string {
  const prototypeCanvas = canvasNodes.find(node => node.isPrototypeCanvas);
  return [
    prototypeCanvas ? `## 内置类型：原型画布\n\n${formatPrototypeCanvas(prototypeCanvas)}` : undefined,
    "## 可用扩展画布节点",
    extensionList === "tool"
      ? "调用 `get_canvas_skills` 获取当前的拓展画布节点列表"
      : buildCanvasExtensionList(canvasNodes),
  ].filter(Boolean).join("\n\n");
}
