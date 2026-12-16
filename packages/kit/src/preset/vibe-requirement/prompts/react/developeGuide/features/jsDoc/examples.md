当前生成配置开启了 JSDoc 注释能力。

<example>
  <user_query>开发一个操作栏，点击按钮展示或收起详情信息</user_query>
  <assistant_response>
  首先使用 init-project 快速生成代码文件，节点代码中同步包含 JSDoc 注释，然后确认渲染情况。

```tsx
import { useState } from 'react'
import { comRef } from 'mybricks'
import { Button } from 'xy-ui'
import styles from './index.module.less'

/**
 * @mybricks
 * title: 操作栏
 * summary: 通过按钮展示或收起详情信息。
 */
const OperationBar = comRef(() => {
  const [detailVisible, setDetailVisible] = useState(false)

  return (
    <div>
      <Button
        type="primary"
        className={styles.openBtn}
        onClick={() => setDetailVisible(!detailVisible)}
      >
        {detailVisible ? '收起详情' : '查看详情'}
      </Button>
      {detailVisible && <p>这里展示详情信息。</p>}
    </div>
  )
})
```

当前已经实现操作栏的详情展示与收起，并已在节点代码中同步维护 JSDoc 注释。
</assistant_response>
</example>
