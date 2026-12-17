import { buildDevelopmentGuideContext, type PromptSections } from "../../../kit/src";
import type { Designer } from "./types";

const multiCanvasesGuide = `# 无限画布

整个项目是一个无限画布，可以包含各种类型的画布节点。根目录中除 \`.agents\` 等工作区配置目录外，每个画布节点使用独立目录表达，并单独渲染成一个画布区域。

每个画布节点目录下使用 \`canvas.yaml\` 声明节点信息，其余内容以该节点目录为根组织：

\`\`\`cavans.yaml
id: u_sd23d # 唯一画布 ID，格式为 u_ 加 5 位字母数字组合
title: 产品应用
type: <canvas_type> # 画布类型的详细说明在下方
\`\`\`

## 画布的开发规范
1. 非代码工程类，按照节点说明来开发即可；
2. 代码工程类，除了参考节点说明，还要遵循整体的开发规范，注意此时开发规范都限定在了某一个画布文件夹下；
`;

/** 为 Agent 和客户端统一组装宿主提供的开发上下文。 */
export async function buildDesignerDevelopmentContext(options: {
  designer?: Designer;
  promptSections?: PromptSections;
  codeRules?: string;
  designRules?: string;
}): Promise<string | null> {
  const { designer, promptSections, codeRules, designRules } = options;
  const [libraries, canvases] = await Promise.all([
    designer?.getEffectiveLibraries() ?? [],
    designer?.getMultiCanvasesList?.(),
  ]);

  const canvasTypes = canvases?.map(({ type, name, whenToUse, content }) => `### ${name}

type: ${type}
使用时机：${whenToUse}

${content}`).join("\n\n");

  const canvasContext = canvases?.length ? `${multiCanvasesGuide}

## 可用画布类型

${canvasTypes}` : null;

  const guide = buildDevelopmentGuideContext({ promptSections, codeRules, designRules, libraries });
  return [canvasContext, guide].filter(Boolean).join("\n\n") || null;
}
