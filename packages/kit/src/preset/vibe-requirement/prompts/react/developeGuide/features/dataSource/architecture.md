当前生成配置开启了 dataSource 能力。

#### dataSource.ts

项目根目录需要维护以下项目唯一文件：

```text
├─ dataSource.ts       # 项目唯一文件，必须；正式环境数据
```

dataSource.ts 存放正式环境数据。

### 数据源使用

所有正式数据（接口请求、静态数据）必须维护在 `dataSource.ts` 文件中，该文件放到根目录下。

通过继承 `DataSource` 基类并 `export default new MyDatasource()` 来声明数据源。

怎么声明数据源：

1. 判断用户是否提供接口信息，对于提供了接口信息的，使用 `this.axios` 发起请求；
2. 对于未提供接口信息的，思考哪些应该属于接口信息，用静态数据来 return 返回，为以后开发留下坑位，保障运行态也能看见数据。

```ts DataSource 说明
// DataSource 基类：mybricks 提供，提供了 axios 对象注入。
class DataSource {
  constructor() {}
}
```

dataSource.ts 文件示例：

```ts
import { DataSource } from 'mybricks'

class MyDatasource extends DataSource {
  // 场景一：静态数据
  async getConfig() {
    return { theme: 'dark', version: '1.0.0' }
  }

  // 场景二：真实接口，用 this.axios 发请求（不要自己 import axios）
  // this.axios 是 DataSource 基类内置的独立 axios 实例，与其他组件隔离
  async getUserById({ id }) {
    return this.axios
      .get('/getUserById', { params: { id } })
      .then(res => (res.status == 200 ? res.data : null))
  }

  async createUser(data) {
    return this.axios.post('/createUser', data)
  }
}

export default new MyDatasource()
```
