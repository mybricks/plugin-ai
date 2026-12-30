import { buildCanvasNodesContent, buildDevelopmentGuideContext, type PromptSections } from "../../../kit/src";
import type { Designer } from "./types";

const multiCanvasesGuide = `# 无限画布

整个项目是一个无限画布，可以包含各种类型的画布节点。根目录中除 \`.agents\` 等工作区配置目录外，每个画布节点使用独立目录表达，并单独渲染成一个画布区域。

## 项目文件组织

工作空间根目录按画布节点组织。例如，一个文档节点和一个原型节点可以这样放：

\`\`\`text
工作空间根目录/
├─ database-overview/        # 文档画布节点
│  ├─ canvas.yaml
│  └─ overview.md
└─ crm/                      # 原型画布节点
   ├─ canvas.yaml
   └─ app/                   # 原型代码目录，内部结构见「原型架构」
\`\`\`

每个画布节点目录下使用 \`canvas.yaml\` 声明节点信息，其余内容以该节点目录为根组织：

\`\`\`cavans.yaml
id: u_sd23d # 唯一画布 ID，格式为 u_ 加 5 位字母数字组合
title: 产品应用
type: <canvas_type> # 参考可用的画布节点类型
\`\`\`

## 画布节点文件操作规范

- 工作空间根目录按画布节点组织。执行任务前必须根据用户需求和项目空间确定目标画布节点及其目录。
- 读取、搜索、新建、修改或删除画布节点内容时，必须使用对应节点目录下的文件路径（例如 \`crm/app/index.tsx\`、\`database-overview/overview.md\`），包括批量初始化和通过 \`bash\` 执行的文件操作。禁止将节点内容直接写入工作空间根目录或其他无关节点目录。
- 涉及多个画布节点时，分别在各自对应的目录下操作；节点目录重命名后，后续文件操作必须使用更新后的路径。
- 新建或修改任意画布节点的内容时（包括应用代码、文档等），必须检查该节点的目录名。如果目录名为 \`untitled-{comId}\`，表示该节点是临时创建的，默认标题为「未命名」。应根据用户需求和节点实际内容确定有意义的名称，完整替换原目录名（包括移除 \`-{comId}\` 后缀，例如将 \`untitled-abc123\` 重命名为 \`crm\`），并同步更新目录内 \`canvas.yaml\` 的 \`title\` 为对应的展示名称及相关路径引用。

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
  const [libraries, canvasNodes] = await Promise.all([
    designer?.getEffectiveLibraries() ?? [],
    designer?.getMultiCanvasesList?.(),
  ]);
  const guide = buildDevelopmentGuideContext({ promptSections, codeRules, designRules, libraries });
  if (!canvasNodes) return guide;

  const canvasGuide = buildCanvasNodesContent(canvasNodes, promptSections?.developeGuide?.canvasNodeShowType);
  return [multiCanvasesGuide.trimEnd(), canvasGuide, guide].filter(Boolean).join("\n\n");
}
