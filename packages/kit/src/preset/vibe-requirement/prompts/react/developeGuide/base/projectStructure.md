原型代码统一放在所属画布节点的 `app/` 目录下。

```text
app/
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
└─ components/                   # 跨页面复用的公共组件
   └─ SharedComponent/
      ├─ index.tsx
      ├─ index.module.less
      └─ hooks/                  # 可选，组件私有 hooks
         └─ useXxx.ts
```
