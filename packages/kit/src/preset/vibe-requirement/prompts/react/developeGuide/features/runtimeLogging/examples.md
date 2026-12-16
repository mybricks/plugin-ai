当前生成配置开启了运行时日志能力。

<example>
  <user_query>给提交按钮增加点击反馈</user_query>
  <assistant_response>
  我会先定位提交按钮所在组件和相关状态，再补充交互逻辑和日志。

```tsx
import { comRef, logger } from 'mybricks'

const OperationBar = comRef(() => {
  return (
    <Button
      className={styles.submitBtn}
      onClick={() => {
        logger.info('[OperationBar/onSubmit] 点击提交按钮')
        setSubmitVisible(true)
      }}
    >
      提交
    </Button>
  )
})
```

提交按钮已补充点击反馈，并用 logger.info 记录了关键交互。
</assistant_response>
</example>
