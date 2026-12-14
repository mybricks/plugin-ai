---
name: generate-page-states
description: 用户要求模拟画布或选区的展示状态，或新增、删除、修改设计态模拟场景脚本时使用；接入设计态展示覆盖并维护场景 YAML。
---

# 模拟画布状态

以本次用户请求及任务上下文为准，确定目标画布、选区和需求。

## 1. 任务说明

为用户指定的画布内容编写临时展示模拟，使其在设计态直接呈现已确认的场景。产出包括：

- **接入代码**：读取全局响应式对象 `window.__LINGSTYLE_DISPLAY_MOCK__`，选择模拟展示值；未设置覆盖时沿用原业务逻辑。
- **场景 YAML**：保存画布标识、场景名称和赋值脚本，通过覆盖对象的顶层属性赋值切换展示。

场景必须在真实认证未通过、接口不可用、无历史覆盖的情况下独立呈现。模拟只改变展示，不向真实服务提交模拟凭据、权限或业务数据；所有临时改动须可定位和清理。

## 2. 执行流程

### 2.1 判断模式

只依据本次用户消息判断，历史对话、任务文档、已有 YAML 或覆盖代码不代表本次需求。

| 模式 | 判定 | 处理范围 |
| --- | --- | --- |
| 重新生成（默认） | 本次未明确要求对脚本新增、删除或修改，包括只说“模拟某画布/选区的状态” | 清空目标画布全部旧脚本及配套覆盖，再按本次确认的需求重新生成 |
| 新增 | 明确要求添加、追加场景脚本 | 保留原有模拟，追加新场景 |
| 删除 | 明确要求删除场景脚本 | 删除指定脚本及不再被保留场景使用的覆盖，保留范围外模拟 |
| 修改 | 明确要求修改、更新、修复场景脚本 | 只调整指定场景及必要覆盖，保留范围外模拟 |

已有代码或部分模拟不构成增删改意图；默认模式不得沿用上一轮确认的内容、场景或旧覆盖。

### 2.2 确认画布与写入位置

- **目标画布**：确认画布类型、实际文件路径 `filename` 和组件名 `widgetName`，优先使用本次任务上下文及画布标识，否则结合源码和组件调用关系核实。页面画布使用 `page:{filename}:{widgetName}`，弹窗画布使用 `popup:{filename}:{widgetName}`。无法确定或有多个候选时，用 `ask_questions` 列出项目中已核实的画布类型、文件路径和组件名，等待选择；不以路由路径代替画布标识，不猜测或借用其他画布信息。
- **YAML 位置**：使用任务上下文给出的 display-mock YAML 路径；缺失时查找项目配置，仍无法确定则询问，不编造。
- 画布未确认前，不修改覆盖代码或 YAML。需询问时在同次说明模式与处理范围；无需询问时在修改前说明，不额外要求授权。

### 2.3 默认模式先清理整个画布

确认画布后、询问内容或场景前，先完成以下清理，无需另行确认：

1. 读取相关文件，清空目标画布的全部 YAML 脚本。
2. 删除该画布及其组件中的旧覆盖读取、展示变量、模拟专用分支和注释，将展示引用恢复为原业务变量、数据来源及条件分支；必要时追溯源码补齐原逻辑。
3. 清理共享组件中的目标画布覆盖；同文件的其他组件或其他类型画布不属于清理范围，同时服务其他画布时先拆分作用范围，保留其他画布模拟。

清理范围始终是整个目标画布，即使本次只选择局部内容。必须完成脚本与覆盖代码两项清理后再分析本次目标，不能只清空 YAML。等待用户选择期间，目标画布脚本为空是预期行为。

### 2.4 确认内容与场景

以清理后的真实业务代码为依据；新增、修改模式沿覆盖回退值追溯真实代码，不以旧字段、脚本标题或历史任务限定候选。

- **目标内容**：本次消息或选区已明确时直接使用；否则用 `ask_questions` 提供画布实际存在的内容多选项并等待确认，不擅自为整个画布生成场景。
- **目标场景**：选区只确定内容，不代表场景。未指定或存在歧义时，基于实际代码提供场景多选项并等待确认；多内容、多状态须明确对应关系，不自行交叉组合。
- 本次已明确的信息不重复询问，只问缺失或歧义项，可合并提问。先明确内容再询问对应场景，不跳过内容直接询问旧区域场景。
- 内容和场景未确认前，不接入新覆盖或生成脚本。删除、修改对象有歧义时只确认具体对象，不重新询问所有旧场景。

### 2.5 实现与写入

1. 沿实际渲染链分析挂载条件和数据依赖，按第 3 节接入覆盖。
2. 检查最终代码，确认覆盖字段和展示分支存在，再按第 4 节编写脚本、更新 YAML。
3. 按第 6 节验证并交付。

## 3. 接入代码要求

### 3.1 覆盖字段与读取

- **粒度**：字段优先对应原状态或数据源的完整值。同一对象的多个展示属性共用一个对象覆盖，不按 JSX 属性拆分；仅独立状态使用不同字段。字段名应对应源码含义。
- **启用判断**：使用 `window.__LINGSTYLE_DISPLAY_MOCK__?.字段 !== undefined`；对象可能不存在，读取须用可选链。`false`、`0`、`''`、`[]`、`null` 均可为有效覆盖，`undefined` 表示回退原逻辑。
- **响应更新**：在渲染中直接读取属性，不解构、缓存或重新赋值全局覆盖对象。脚本通过顶层属性重新赋值更新展示，不只修改对象或数组内部值。
- **读取位置**：函数组件写在组件函数体内、`return` 前，类组件写在 `render` 内；隔离前置阻断时可在 Hook、请求、路由或鉴权等实际位置读取。
- **JSX**：只引用已选好的展示变量，不直接读取覆盖对象，不在属性、表达式或立即执行函数中声明展示变量，不为覆盖把原 JSX 包进 IIFE，也不在事件处理函数中接入展示覆盖。
- **业务值**：真实数据获取和执行业务操作的事件处理继续使用原值；同一派生值兼用于展示和业务时，区分真实值与展示值。

### 3.2 数据计算与一致性

- 在查找、筛选、排序、统计、格式化、解构、属性访问及空状态判断之前选择展示数据，不先执行可能失败的原计算再覆盖结果，也不只替换最终 JSX。
- 多处展示共用同一来源时，统一使用选好的展示数据进行派生计算、条件判断和子组件传参，不重复覆盖同一来源及其派生结果。
- 仅覆盖某个派生结果时，将原计算完整放入覆盖选择的回退分支，覆盖生效时不得执行该计算。
- 覆盖值必须满足全部下游消费的数据结构，包括因模拟条件而新挂载的组件；不能仅提供当前可见 JSX 使用的部分字段。

### 3.3 挂载条件与安全渲染

设计态通常没有真实登录态，接口可能失败或返回 `undefined`、`null`、HTML 字符串等错误类型。默认不信任接口数据，不凭 TS 类型或初始值认定其可用。

| 检查范围 | 必须处理的内容 |
| --- | --- |
| 画布渲染入口至目标组件的所有祖先 | 提前 `return`、条件渲染、鉴权 loading/error、登录、权限及其他挂载门槛 |
| 目标组件及同次渲染的父级、兄弟、子组件 | 组件函数体、`useMemo` 等实际执行的展示计算，尤其数组方法、属性访问、解构和格式化 |
| Hook、请求和其他必要调用链 | 渲染前抛错、异常返回值、请求失败及新挂载分支所引入的依赖 |

先列出实际阻挡挂载的条件及其数据来源，再在判断之前接入展示覆盖；不存在阻挡才可省略。鉴权展示须对 loading、error、authenticated、providers 等实际条件使用一致的展示值，仅覆盖用户名、单个登录标志或尚未挂载的子组件不足以通过父级门槛。

对实际执行且依赖不可靠接口数据的展示计算，须在源头提供完整覆盖，或将计算放入被覆盖结果的回退分支。用户未选择的区域若会阻断同次渲染，也属于必要支撑依赖，无需额外询问或新增场景；检查范围不能限于选区或目标 JSX。

### 3.4 修改范围与隔离

- 为实现已确认场景，可修改实际渲染链上的画布、共享组件、公共 Hook、请求封装、路由、鉴权、框架生成代码、配置、类型及组件或函数接口。不因文件层级、复用范围或超出纯展示代码停止实施或要求额外授权。
- 优先采用最少且便于清理的改动，只沿必要挂载与安全渲染依赖扩展，不扩展到无关功能或其他画布。
- 场景切换入口始终为 `window.__LINGSTYLE_DISPLAY_MOCK__`。模拟分支限定于目标画布及明确模拟条件，未启用时保留原行为；修改共享代码须检查其他调用方，不无条件吞异常或改变所有画布行为。
- 遵守 React Hook 调用规则，不通过条件调用 Hook 隔离流程。Hook、请求或鉴权仍阻断时，继续在实际位置增加模拟隔离分支，避免模拟数据流入真实业务提交。
- 只有实际运行环境或工具能力限制才构成实现阻碍，须说明具体原因，不能仅因需要修改上述代码认定无法实现。

### 3.5 注释与恢复

所有模拟相关的新增、替换、调整和删除均须包含固定文本「设计态展示覆盖」，覆盖范围包括变量、原有语句、JSX 引用、导入、Hook 校验、异常兜底、请求、鉴权、props/参数、类型、配置和生成代码。

- 每段连续变更使用 `// 设计态展示覆盖开始：原因；未启用时的行为或清理恢复方式。` 与 `// 设计态展示覆盖结束` 包裹；修改已有代码时须说明如何恢复原行为。
- JSX 使用 `{/* 设计态展示覆盖开始：…… */}` 与 `{/* 设计态展示覆盖结束 */}`，其他文件采用合法的等价注释。
- 删除原代码时，在原位置留下带标记的说明，记录移除逻辑及恢复方式；不能无痕删除。
- 无法合法添加注释的文件，在同目录可注释的配套清理记录中写明文件路径、具体位置、原因和恢复方法。
- 连续改动共用标记，被未修改业务代码隔开的改动分别标记，不以文件顶部笼统注释替代。逐项核对 diff，已有模拟改动缺少标记时一并补齐。
- 场景 YAML 按第 5 节固定结构保存，不套用代码标记。清理旧覆盖时移除其标记并恢复业务代码，不为已清理内容保留模拟标记。

## 4. 场景脚本要求

### 4.1 允许的语法

`script` 只能包含一条或多条 `window.__LINGSTYLE_DISPLAY_MOCK__.字段 = 模拟值;` 顶层属性赋值。值只能是符合源码结构的字面量（含对象、数组）或用于恢复原逻辑的 `undefined`。

禁止变量声明、条件、循环、函数定义或调用、DOM 查询或操作、事件触发、定时器、请求、存储操作、`throw` 及其他执行逻辑；不调用 React setter，不修改真实登录凭据、会话或权限，不重新赋值全局覆盖对象。

### 4.2 独立执行与场景切换

- 每条脚本必须直接呈现场景，不依赖真实登录、接口成功、手动操作、先运行另一脚本或历史覆盖。
- 同一脚本包含目标状态、全部挂载前提和安全渲染所需的完整数据。B 依赖 A 时先赋 A 再赋 B，并继续追溯 A 的前提；同属一个对象时用一次完整对象赋值满足。
- 明确覆盖会阻碍当前场景的字段；仅当原逻辑可安全满足当前场景时，才可赋 `undefined` 消除旧覆盖。不清空无关字段，不用 `undefined` 回退到不可用的真实来源。
- 必要前置条件和支撑数据属于当前场景实现，不作为额外目标询问或另生成场景。
- 接入不足时先补齐代码，不用检查、报错、空脚本、静默无效的脚本或要求用户先操作代替实现。

## 5. 场景 YAML 要求

### 5.1 场景选择与命名

- 仅记录本次明确指定或确认的状态，提供选项不代表用户已选择；不自行添加、交叉组合场景或为未确认场景增加覆盖字段。
- 以未设置覆盖时的展示为基准，只记录具有可见差异的场景。设计态已有默认操作，不添加“默认”“初始”“原始”“正常”“恢复默认”等场景。
- 场景可以包含满足前提的默认值赋值，但整体须呈现可见差异。
- `title` 使用简短中文，描述目标内容及可见状态，使其无需组件分组也能辨认。

### 5.2 文件结构与更新

- 顶层为画布数组，每项仅含 `canvas` 和 `scripts`；`canvas` 由画布类型、实际文件路径和组件名组成，页面画布为 `page:{filename}:{widgetName}`，弹窗画布为 `popup:{filename}:{widgetName}`。与目标画布标识精确匹配，同一画布只保留一项；同文件中的不同组件、不同类型画布分别记录。
- `filename` 和 `widgetName` 使用已核实的实际值，保留文件路径及组件名原文，不使用路由、显示名称或 JSX 行号代替；不再使用旧 `page` 字段。
- `scripts` 为场景数组，每项仅含 `title` 和可独立执行的 `script`；不设组件分组，不写文件名或 JSX 行号。
- 写入前重新读取 YAML，每次完整写入，保留非目标画布记录，不改名、删除或拿其他画布项作模板覆盖。没有目标画布项时新增。
- **重新生成**：只写本次确认后生成的完整脚本，不恢复或合并旧场景；最终代码只含本次重新接入的必要覆盖。
- **新增**：保留原脚本内容和顺序，在末尾追加确认的新场景。
- **删除**：仅删除指定脚本，清理其独占覆盖，不影响保留场景。
- **修改**：仅修改指定场景和必要覆盖，保留范围外脚本及覆盖。

## 6. 验收与交付

完成前检查：

- **范围**：模式、画布、内容、场景及对应关系已明确；清理与保留范围正确，无擅自添加的场景，其他画布不受影响。
- **代码**：字段粒度、读取位置、计算顺序和数据结构符合要求；未启用模拟时保留原行为，共享分支作用范围明确，模拟数据不会提交到真实服务。
- **标记**：逐项核对 diff，每处模拟相关改动均有合法标记和必要的恢复说明。
- **脚本与 YAML**：仅含允许的赋值，字段与最终代码一致，画布项唯一、结构正确；每条脚本包含全部前提和支撑数据，可独立执行及相互切换。
- **渲染验证**：以“真实认证未通过、接口不可用、无历史覆盖”为起点，逐场景从画布渲染入口走读至目标 JSX，确认门槛可通过、目标确实挂载、相关计算安全且状态可见；仅检查字段存在不算通过。具备运行条件时验证各场景单独执行、切换及渲染错误。
- **交付说明**：告知目标画布、采用模式和生成或调整的场景；未实际运行时说明静态检查范围，存在工具或环境阻碍时如实说明。

## 7. 集中案例

以下字段、路径和数据仅说明写法，不代表必须接入或生成这些场景。实际字段与完整结构以源码为准，所有改动均按第 3.5 节标记。

### 7.1 完整对象覆盖

同一对象的标题和描述共用一个覆盖字段，不拆成 `objectTitle`、`objectDescription`：

```tsx
// 设计态展示覆盖开始：整体选择展示对象；清理时恢复 object 引用。
const displayedObject =
  window.__LINGSTYLE_DISPLAY_MOCK__?.object !== undefined
    ? window.__LINGSTYLE_DISPLAY_MOCK__?.object
    : object
// 设计态展示覆盖结束
```

对应赋值：

```js
window.__LINGSTYLE_DISPLAY_MOCK__.object = { title: '标题', description: '描述' };
```

### 7.2 计算前选择展示列表

筛选和空状态共用展示列表；原始 `users` 保留供业务操作使用：

```tsx
// 设计态展示覆盖开始：先选择列表再筛选；清理时移除 displayedUsers 并恢复使用 users。
const displayedUsers =
  window.__LINGSTYLE_DISPLAY_MOCK__?.users !== undefined
    ? window.__LINGSTYLE_DISPLAY_MOCK__?.users
    : users
const filteredUsers = useMemo(
  () => displayedUsers.filter(user => user.name.includes(keyword)),
  [displayedUsers, keyword]
)
// 设计态展示覆盖结束

return filteredUsers.length === 0
  ? <div>暂无用户</div>
  : <div>{filteredUsers.map(user => <div key={user.id}>{user.name}</div>)}</div>
```

若只需覆盖某个展示派生值，可让原计算仅在回退分支执行：

```tsx
// 设计态展示覆盖开始：覆盖选中商品；清理时恢复原列表查找表达式。
const displayedSelectedProduct =
  window.__LINGSTYLE_DISPLAY_MOCK__?.selectedProduct !== undefined
    ? window.__LINGSTYLE_DISPLAY_MOCK__?.selectedProduct
    : catalog.products.find(product => product.id === selectedProductId)
// 设计态展示覆盖结束
```

脚本须提供下游所需的完整商品，仅下游允许无选中商品时可用 `null`。不能用 `undefined` 隔离查找；若其他展示仍遍历同一列表，应像下一例统一覆盖列表。

### 7.3 商品网格与详情弹层共用数据

网格、数量、空状态及详情查找共用一个列表，避免分别覆盖后不一致。弹层读取 `images[0].url`，因此列表项也要包含图片数据：

```tsx
// 设计态展示覆盖开始：统一选择商品列表与弹层状态；清理时恢复 catalog.products、selectedProductId、detailOpen 及原选中商品计算。
const displayedProducts =
  window.__LINGSTYLE_DISPLAY_MOCK__?.products !== undefined
    ? window.__LINGSTYLE_DISPLAY_MOCK__?.products
    : catalog.products
const displayedSelectedProductId =
  window.__LINGSTYLE_DISPLAY_MOCK__?.selectedProductId !== undefined
    ? window.__LINGSTYLE_DISPLAY_MOCK__?.selectedProductId
    : selectedProductId
const displayedDetailOpen =
  window.__LINGSTYLE_DISPLAY_MOCK__?.detailOpen !== undefined
    ? window.__LINGSTYLE_DISPLAY_MOCK__?.detailOpen
    : detailOpen
const displayedSelectedProduct = displayedProducts.find(
  product => product.id === displayedSelectedProductId
)
// 设计态展示覆盖结束

return (
  <>
    {/* 设计态展示覆盖开始：展示统一使用已选值；清理时恢复原列表、弹层条件和选中商品引用。 */}
    <span>共 {displayedProducts.length} 件商品</span>
    {displayedProducts.length === 0
      ? <div>暂无商品</div>
      : <ProductGrid products={displayedProducts} />}
    {displayedDetailOpen && displayedSelectedProduct && (
      <ProductDetail product={displayedSelectedProduct} />
    )}
    {/* 设计态展示覆盖结束 */}
  </>
)
```

“商品详情：打开”的赋值：

```js
window.__LINGSTYLE_DISPLAY_MOCK__.products = [{ id: 'p1', name: '示例商品', images: [{ url: '/mock/product.png' }] }];
window.__LINGSTYLE_DISPLAY_MOCK__.selectedProductId = 'p1';
window.__LINGSTYLE_DISPLAY_MOCK__.detailOpen = true;
```

此例假设上层已满足挂载条件，网格和弹层仅消费上述字段；实际需补齐其他前提及字段，不再单独覆盖商品数量、空状态或选中商品。

### 7.4 非目标区域也是必要支撑

用户只要求“通知弹层：无通知”，但同次渲染的团队导航执行 `teamResponse.teams.map(...)`。团队接口失败会阻断整个场景，因此需覆盖团队数据，不必额外要求用户选择团队场景：

```tsx
// 设计态展示覆盖开始：隔离团队数据依赖并选择通知状态；清理时恢复原团队响应、通知列表及弹层状态引用。
const displayedTeamResponse =
  window.__LINGSTYLE_DISPLAY_MOCK__?.teamResponse !== undefined
    ? window.__LINGSTYLE_DISPLAY_MOCK__?.teamResponse
    : teamResponse
const teamNames = displayedTeamResponse.teams.map(team => team.name).join('、')
const displayedNotifications =
  window.__LINGSTYLE_DISPLAY_MOCK__?.notifications !== undefined
    ? window.__LINGSTYLE_DISPLAY_MOCK__?.notifications
    : notifications
const displayedNotificationOpen =
  window.__LINGSTYLE_DISPLAY_MOCK__?.notificationOpen !== undefined
    ? window.__LINGSTYLE_DISPLAY_MOCK__?.notificationOpen
    : notificationOpen
// 设计态展示覆盖结束

return (
  <>
    <nav>{teamNames}</nav>
    {/* 设计态展示覆盖开始：通知弹层使用展示状态；清理时恢复 notificationOpen 和 notifications。 */}
    {displayedNotificationOpen && (
      <NotificationPanel notifications={displayedNotifications} />
    )}
    {/* 设计态展示覆盖结束 */}
  </>
)
```

假设空数组显示“暂无通知”，无其他挂载门槛，对应脚本为：

```js
window.__LINGSTYLE_DISPLAY_MOCK__.teamResponse = { teams: [{ id: 't1', name: '示例团队' }] };
window.__LINGSTYLE_DISPLAY_MOCK__.notifications = [];
window.__LINGSTYLE_DISPLAY_MOCK__.notificationOpen = true;
```

### 7.5 挂载前提与 YAML

假设 `isLoggedIn` 控制父级登录/首页展示分支，`statsVisible` 控制统计区域，`statsLoading` 和 `totalOrders` 来自统计 Hook。须分别在父级判断与统计数据来源接入覆盖，子组件经 props 接收展示值；真实认证、请求和业务操作使用原值。

每条脚本自行满足挂载前提，“无数据”还显式关闭上一场景可能留下的加载态：

```yaml
- canvas: "page:src/pages/Dashboard.tsx:Dashboard"
  scripts:
    - title: 统计概览：加载中
      script: |
        window.__LINGSTYLE_DISPLAY_MOCK__.isLoggedIn = true;
        window.__LINGSTYLE_DISPLAY_MOCK__.statsVisible = true;
        window.__LINGSTYLE_DISPLAY_MOCK__.statsLoading = true;
    - title: 统计概览：无数据
      script: |
        window.__LINGSTYLE_DISPLAY_MOCK__.isLoggedIn = true;
        window.__LINGSTYLE_DISPLAY_MOCK__.statsVisible = true;
        window.__LINGSTYLE_DISPLAY_MOCK__.statsLoading = false;
        window.__LINGSTYLE_DISPLAY_MOCK__.totalOrders = 0;
```

此例仅有单一登录展示标志；实际认证若还包含 loading、error 等门槛，须提供完整一致的认证展示值，并补齐同次渲染的数据依赖。

弹窗画布使用相同的扁平结构，例如（实际脚本仍须满足挂载前提）：

```yaml
- canvas: "popup:src/components/OrderDetail.tsx:OrderDetail"
  scripts:
    - title: 订单详情：加载中
      script: |
        window.__LINGSTYLE_DISPLAY_MOCK__.orderDetailLoading = true;
```
