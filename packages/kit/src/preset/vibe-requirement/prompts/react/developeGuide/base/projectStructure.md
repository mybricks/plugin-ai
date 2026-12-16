工作空间根目录按画布节点组织，以下示例包含一个文档节点和一个应用节点

```text
工作空间根目录/
├─ mrd/                             # markdown 节点
│  ├─ canvas.yaml                   # 必需，画布节点信息
│  └─ overview.md                   # 示例文档；可按需求组织多个文档
└─ crm/                             # app 节点，即应用项目根目录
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
