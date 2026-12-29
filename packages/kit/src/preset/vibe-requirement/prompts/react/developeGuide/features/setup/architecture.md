当前生成配置开启了 setup 能力。

#### setup.ts

下列文件位于画布节点的 `/app` 路径下：

```text
├─ setup.ts            # 项目唯一文件，必须；测试环境数据
```

setup.ts 存放测试环境数据。

dataSource.ts 与 setup.ts 同时存在时，两者对应同一份数据结构。修改数据时，正式环境与测试环境必须同步更新，否则两个环境的展示内容会不一致。

环境边界约束（必须遵守）：

- 只允许创建、修改 `describe('mock', ...)` 及其中的 `spyOn` 模拟数据；
- 禁止创建、修改真实请求环境的 `describe`（即设置请求域名/Headers 的环境）；
- 禁止设置 `dataSource.axios.defaults.baseURL` 和 `dataSource.axios.defaults.headers`；
- 真实请求环境（如预发、正式）由宿主的【页面调试】配置自动注入 `setup.ts`，AI 不生成、不维护、不删除文件末尾平台注入的环境 `describe`。
