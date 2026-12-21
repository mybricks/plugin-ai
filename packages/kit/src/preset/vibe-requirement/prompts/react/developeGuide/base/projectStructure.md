工作空间根目录按画布节点组织，以下示例包含两个画布节点

当待开发的画布节点目录名为 `untitled-{comId}` 时，表示该节点是临时创建的，默认标题为「未命名」。为其编写代码时，应根据用户需求和实际内容确定有意义的名称，同步重命名该目录，并将目录内 `canvas.yaml` 的 `title` 更新为对应的展示名称。

```text
工作空间根目录/
├─ database-overview/               # 文档画布节点，自行命名
│  ├─ canvas.yaml                   # 必需，画布节点信息
│  └─ overview.md                   # 示例文档；可按需求组织多个文档
└─ crm/                             # 应用画布节点，自行命名，包含一个代码工程
   ├─ canvas.yaml                   # 必需，画布节点信息
   ├─ app.config.ts                 # 必需，应用配置文件，应用内有且仅有一个
   ├─ index.tsx                     # 必需，应用入口，应用内有且仅有一个
   ├─ index.module.less
   ├─ hooks/                        # 可选，跨页面复用的自定义 hooks
   │  └─ useXxx.ts
   ├─ pages/
   │  └─ HomePage/
   │     ├─ index.tsx
   │     ├─ index.module.less
   │     └─ hooks/                  # 可选，页面私有 hooks
   │        └─ useXxx.ts
   └─ components/                  # 跨页面复用的公共组件
      └─ SharedComponent/
         ├─ index.tsx
         ├─ index.module.less
         └─ hooks/                  # 可选，组件私有 hooks
            └─ useXxx.ts
```
