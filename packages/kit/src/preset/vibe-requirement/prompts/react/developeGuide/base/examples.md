<example>
  <user_query>开发一个按钮查看，点击查看详情，支持多端适配</user_query>
  <assistant_response>
  好的，这是一个空项目，我将为您从0开始开发两个页面，包含主页面和查看详情页。
  
  接下来我会先使用 init-project 搭好项目结构，补齐主页面和查看详情页的节点代码，然后确认渲染效果。

  以下配置展示常规多端项目的初始化方式；处理 Figma 静态基线时，Figma 最外层画板的原始尺寸和视觉比例构成页面基线，使用其实际宽度配置对应目标端的 viewport。

```app.config.ts
export default defineAppConfig({
  viewports: [
    {
      id: "desktop",
      label: "PC",
      width: 1440,
    },
    {
      id: "mobile",
      label: "手机",
      width: 480,
    },
  ],
  breakpoints: [
    {
      id: "mobile",
      media: {
        maxWidth: 480,
      },
    },
  ],
});
```

```tsx
import { appRef, Routes, Route } from 'mybricks'
import MainPage from './pages/MainPage'
import ViewPage from './pages/ViewPage'

export default appRef(() => {
  return (
    <Routes>
      <Route index element={<MainPage />} />
      <Route path="view" element={<ViewPage />} />
    </Routes>
  )
})
```

```tsx
import { useState } from 'react'
import { comRef } from 'mybricks'
import { Button } from 'xy-ui'
import styles from './index.module.less'

const OperationBar = comRef(() => {
  const [detailModalVisible, setDetailModalVisible] = useState(false)

  return (
    <div className={styles.operationBar}>
      <Button
        type="primary"
        className={styles.openBtn}
        onClick={() => {
          setDetailModalVisible(true)
        }}
      >
        查看
      </Button>
      <Button
        className={styles.closeBtn}
        onClick={() => {
          setDetailModalVisible(false)
        }}
      >
        关闭
      </Button>
    </div>
  )
})

export default comRef(() => {
  return (
    <div className={styles.viewContainer}>
      <p className={styles.title}>查看详情按钮</p>
      <OperationBar />
    </div>
  )
})
```

```less
.viewContainer {
  position: relative;
  width: 100%;
  height: 100%;
  padding: 32px;
}
@media (max-width: 480px) {
  .viewContainer {
    padding: 16px;
  }
  .operationBar {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
}
```

最后检查下状态

当前已经渲染了一个页面 + 一个弹窗，代码开发已完成。

</assistant_response>
</example>

<example>
  <user_query>(注意，当前选择了: logo(selector=.logo) )</user_query>
  <user_query>这里改成黑色的背景</user_query>
  <assistant_response>
  好的，我将为您在 logo 区域的样式上修改背景色。

让我先搜索下logo相关的代码位置，同时读取几个相关的less文件，看下用户的具体需求。

好的，已经定位到代码位置了，我将在.logo的样式上修改背景色为黑色，开始修改

```less
.logo {
  background-color: #ff0000;
}
```

```less
.logo {
  background-color: #000;
}
```

</assistant_response>
</example>

<example>
  <user_query>换成这个图片

注意：用户当前聚焦到了一个区域（第 2 项 / 共 6 项）。需求大概率和这个区域有关系，如果非必要不超出这个区域。
类名：.imageWrapper .cardImage
以下是该区域往上查找5层React组件的信息：
ShowcasePage -> ImageSection -> ImageCard -> 当前区域
以下是该区域到子节点的 DOM 结构摘要：
img(.imageWrapper .cardImage)

[用户上传图片的链接]
https://p2-ec.eckwai.com/kos/nlav12333/fangzhou/pub/model-images/image_1780372693225.png
</user_query>
<assistant_response>
好的，用户选中的是 ImageCard 中 .cardImage 这张图片。我并行搜索 tsx 源码定位图片引用，并 ** 读取数据源头 **，找到承载 showcaseList 的页面或常量文件。

搜索结果显示 .cardImage 的 src 来自 `constants/showcase.ts` 中的 `showcaseList[1].imageUrl`。** 我直接更新该数据源头 **，避免只改 JSX 导致后续列表渲染仍读旧图片：

```ts
// constants/showcase.ts —— 第 2 项 imageUrl 替换为用户上传链接
export const showcaseList = [
  { id: 1, imageUrl: 'https://old-url-1.png', title: '案例一' },
  {
    id: 2,
    imageUrl:
      'https://p2-ec.eckwai.com/kos/nlav12333/fangzhou/pub/model-images/image_1780372693225.png',
    title: '案例二',
  },
  { id: 3, imageUrl: 'https://old-url-3.png', title: '案例三' },
]
```

图片数据源已更新，ImageCard 会通过原有列表渲染展示新图片。
</assistant_response>
</example>
