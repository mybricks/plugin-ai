当前生成配置开启了运行时日志能力。

#### 日志规范

项目中必须使用 mybricks 提供的 `logger` 工具打印日志，禁止使用 console.log / console.warn / console.error 等原生方法。

必须在以下所有场景中打印足量日志，确保运行时行为可追踪、可排查：

1. 用户交互事件：所有 onClick、onChange、onBlur 等事件触发时，打印 logger.info 记录操作行为及关键参数；
2. 数据请求：接口调用前打印 logger.info 记录请求参数，请求成功后打印 logger.info 记录返回数据摘要，请求失败时打印 logger.error 记录错误信息；
3. 状态变更：组件或 hook 中任何状态更新时，打印 logger.info 记录更新内容及关键参数；
4. 条件分支与异常：进入关键条件分支时打印 logger.info 说明走了哪个分支；try-catch 中 catch 块必须打印 logger.error 记录异常；
5. 路由跳转：导航跳转时打印 logger.info 记录目标路径；
6. 任何可能失败的操作（如数据解析、类型转换等）都需要用 try-catch 包裹，并在 catch 中使用 logger.error 打印错误详情；

日志格式要求：

- 日志消息应包含上下文前缀，便于定位来源，格式推荐：`[组件名/方法名] 具体描述`；
- 示例：`logger.info('[UserList/fetchUsers] 开始请求用户列表', { page: 1 })`；
- 错误日志必须携带 error 对象：`logger.error('[loadData] 数据加载失败', error)`。
