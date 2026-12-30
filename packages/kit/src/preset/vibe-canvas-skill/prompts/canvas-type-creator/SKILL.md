---
name: canvas-type-creator
description: 开发或修改画布扩展节点（画布类型）时使用，指导节点的开发和调试流程
---

# 画布扩展节点开发

扩展节点通过 Skill 来定义，通过 TypeScript 脚本实现程序逻辑（按需提供），通过 React UI 提供操作入口和结果展示。所有文件都在 `src/` 下维护，节点类型由 `src/SKILL.md` 的 `name` 和 `src/ui/index.ts` 的 `type` 声明，二者必须一致。

## 项目约定

当前项目是一个无限画布项目，用来开发画布扩展节点（画布类型）。目录分为两部分：

- `src/`：扩展节点本体，即被开发和维护的 Skill 与 UI。`src/` 不是画布节点，不需要 `canvas.yaml`，也不参与 `untitled-{comId}` 重命名。
- 其余一级目录：按「无限画布」章节组织的画布节点，用于配合验证和使用扩展节点，其文件约定和操作规范以「无限画布」章节为准。

「无限画布」章节中「根目录下每个一级目录都是画布节点」以及「读写必须使用画布节点目录路径」的规定，不适用于 `src/`：开发或修改扩展节点时直接使用 `src/...` 路径读写文件，不要把 `src/` 当作缺失 `canvas.yaml` 的节点去补建或重命名。

## 文件结构

`references/` 和 `scripts/` 按功能需要提供。

```text
src/
├── SKILL.md           # 技能用途、适用场景及执行流程
├── references/        # 详细任务说明
│   └── report.md
├── scripts/           # Agent 可调用的 TypeScript 函数
│   └── count.ts
└── ui/                # React 交互界面
    ├── index.ts       # UI 配置入口
    ├── runtime.tsx
    └── runtime.module.less
```

## Skill

`src/SKILL.md` 使用 YAML frontmatter 声明技能标识和适用场景，正文说明执行流程及参考文档。

```md
---
name: text-statistics # Skill 唯一标识，与 UI type 一致
description: 按目录统计 Markdown 文件的行数和字符数，并生成报告。
---

# 文本统计

按照 [references/report.md](references/report.md) 统计目标目录并保存报告。
```

在 `references/` 下使用 Markdown 描述任务涉及的节点、需要读取或修改的内容、执行步骤、脚本参数、结果保存位置及失败处理。

## Scripts

TypeScript 脚本平铺在 `src/scripts/` 下，每个 `.ts` 文件默认导出一个函数，以文件名（不含扩展名）作为 Agent 调用标识。

文本统计案例在注册脚本时绑定项目文件 SDK。脚本通过 `sdk.files` 列出目录并读取正文，`count` 的调用参数是目录路径和可选的递归开关。

```ts
interface ProjectFileSDK {
  files: {
    list(path: string, options: { recursive: boolean }): Promise<Array<{ path: string; type: 'file' | 'directory' }>>
    read(path: string): Promise<{ content: string } | null>
  }
}

function createTextStatisticsScripts(sdk: ProjectFileSDK) {
  return {
    async count(path: string, recursive = true) {
      if (typeof path !== 'string' || !path.trim()) {
        throw new Error('请指定要统计的目录')
      }

      const entries = await sdk.files.list(path, { recursive })
      const results: Array<{ file: string; lines: number; characters: number }> = []
      for (const entry of entries) {
        if (entry.type !== 'file' || !/\.md$/i.test(entry.path)) continue
        const file = await sdk.files.read(entry.path)
        if (!file) throw new Error(`无法读取 ${entry.path}`)

        const { content } = file
        results.push({
          file: entry.path,
          lines: content === '' ? 0 : content.split(/\r\n|\r|\n/).length,
          characters: Array.from(content).length,
        })
      }
      return results
    },
  }
}
```

宿主注册该案例时可用 `scripts: createTextStatisticsScripts({ files: agentSandbox.files })` 绑定项目文件接口。在 Skill 的参考文档中说明如何调用 `call_skill_func`。把项目相对目录放在 `args.path`，并按函数签名顺序填写其他参数。

```json
{
  "skill": "text-statistics",
  "func": "count",
  "args": { "path": "requirements/" }
}
```

这个调用递归统计 `requirements/` 下的 Markdown 文件，返回每个文件的路径、行数和字符数。只统计该目录下的直接文件时，在 `args.path` 后加上 `"recursive": false`。

## UI

`src/ui/index.ts` 默认导出 UI 配置对象，仅包含 `type`、`title` 和 `runtime`，`runtime` 指向 `ui/runtime.tsx` 的根组件。React 组件与样式的编写遵循开发指南中的前端规范。

```ts
import runtime from './runtime'

export default {
  type: 'text-statistics', // 节点唯一类型，与 SKILL.md 的 name 一致
  title: '文本统计', // 节点显示名称
  runtime, // React 组件
}
```

## 节点 UI 运行时

`src/ui/runtime.tsx` 从组件 props 按需解构 `{ sdk }`。`sdk` 仅供当前节点 UI 使用，不在 `scripts/` 中调用。

### 宿主注入的 SDK 方法

直接使用 props 中的 `sdk`，不要在节点代码中导入平台 SDK 或自行拼接请求。

- `sdk.getAppSpecs()` 读取做原型的应用规范，返回 `{ stackConfig, designSpecSkills, business }`。技术规范和类库配置在 `stackConfig`，自定义 PRD 模板在 `business.prdTemplate`。单独调试时按技能文件的位置读取，在工作流中按工作流文件的位置读取。「我的」使用用户配置，协作组使用该组配置。
- `sdk.uploadFile({ file, filename })` 接收 `File` 或 `Blob`，返回 `Promise<{ url: string }>`。`filename` 可省略，有原始文件名时会沿用。上传 `Blob` 时建议提供带扩展名的文件名。

请求或上传失败时，在节点 UI 中捕获错误并提示用户。上传成功后，可用 `sdk.files.write` 将资源 URL 保存到节点目录。

```ts
const { url } = await sdk.uploadFile({ file })
sdk.files.write('asset.json', JSON.stringify({ url }))
```

### 画布提供的 SDK 能力

```ts
interface SDK {
  components: {
    Markdown: React.ComponentType<{ content: string; path?: string }>
  }
  files: {
    read(path: string): string | undefined
    write(path: string, content: string): void
    watch(path: string, update: () => void): () => void
  }
  sendToAgent(params: {
    message: string
    attachments?: Array<{
      type: string
      content?: string
      url?: string
    }>
  }): unknown
}
```

- `components.Markdown` 渲染 `content` 传入的 Markdown 字符串，支持 Mermaid 代码块。当 Markdown 内容来自文件时，应传入 `path`，使用与 `files.read(path)` 相同的节点目录相对路径，以便关联源码选区。直接生成的 Markdown 内容省略 `path`。
- `files.read(path)` 读取当前节点目录下的相对路径文件。文件不存在返回 `undefined`，空文件返回空字符串。
- `files.write(path, content)` 写入当前节点目录下的相对路径文件，支持创建文件和覆盖已有文件，节点目录未初始化时抛出异常。
- `files.watch(path, update)` 订阅文件变化，订阅时立即执行回调。回调中通过 read 获取最新内容，组件卸载或 SDK 变化时取消订阅。
- `sendToAgent(params)` 发起 Agent 任务，附带触发节点以及直接连入、连出的节点引用。可通过 `attachments` 传入一个或多个附件，省略该字段即可发送纯文本任务。
  - `type` 为附件类型，例如 `'image'` 表示图片。具体类型由 Agent 宿主支持情况决定。
  - `content` 可选，为附件内容，例如图片的 Data URL（例如 `data:image/png;base64,...`）。
  - `url` 可选，为附件的访问地址。

这里的「当前节点目录」指扩展节点安装后某个节点实例所在的画布节点目录，不是 `src/`。

### 使用画布 SDK 统计文本

```tsx
import React, { useEffect, useState } from 'react'
import { comRef } from 'mybricks'
import styles from './runtime.module.less'

export default comRef(function TextStatisticsUI({ sdk }: { sdk: SDK }) {
  const { Markdown } = sdk.components
  const reportFile = 'text-statistics-report.md'
  const [report, setReport] = useState(() => sdk.files.read(reportFile))

  useEffect(() => {
    return sdk.files.watch(reportFile, () => {
      setReport(sdk.files.read(reportFile))
    })
  }, [sdk])

  return (
    <div className={styles.container}>
      <button type="button" onClick={() => sdk.sendToAgent({
        message: '请使用 text-statistics 统计触发节点的下游目录中的 Markdown 文件，并生成报告。',
      })}>
        统计文本
      </button>
      {report !== undefined && <Markdown content={report} path={reportFile} />}
    </div>
  )
})
```

## 节点协作

扩展节点安装后以画布节点实例的形式使用，实例目录及 `canvas.yaml` 遵循「无限画布」章节，`type` 对应 UI 配置中的 `type`。同一类型可创建多个实例，各自使用独立 ID 和目录。

扩展节点既可以独立使用，也可以通过连线与一个或多个节点协作，根据 Skill 定义和用户需求读取、生成、分析或修改自身及关联节点的内容。通过 SDK 发起 Agent 任务时，宿主提供触发节点、直接连入它的上游节点，以及由它直接连出的下游节点。触发任务与连线方向无关，操作对象由任务说明和 Skill 定义决定。

例如，从文本统计节点连线到文档节点，点击「统计文本」。Agent 从节点引用确定文档目录，以目录路径调用统计脚本，再将报告写入触发节点目录。UI 订阅报告文件的变化并展示结果。仅在实际执行实例任务时操作 `src/` 以外的画布节点目录。
