工作空间根目录按画布节点组织，以下示例包含两个画布节点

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
