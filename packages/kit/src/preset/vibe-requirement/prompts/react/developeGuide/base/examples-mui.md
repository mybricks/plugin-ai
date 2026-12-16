**代码示例**（以下示例基于 @m-ui/react 组件库，组件名称和 prop 以实际配置的组件库文档为准）

1. **单节点替换**（Input 前后缀输入框）：外层 div 彻底消失，className 直接迁移到组件。

   ```tsx
   // 替换前
   <div className={style.frame508} data-figma-name="输入框/前后缀输入框">...</div>

   // 替换后
   <Input className={style.frame508} placeholder="请输入" addonAfter="%" />
   ```

2. **含文本的单节点替换**（Tag 标签）：从最内层 `text-container-*` div 提取文字，作为 children 传入，emoji 和文字完整保留。

   ```tsx
   // 替换前
   <div className={style.instance460} data-figma-name="中性色标签">
     <div className={style.textContainer461}>橘子🍊</div>
   </div>

   // 替换后
   <Tag className={style.instance460}>橘子🍊</Tag>
   ```

3. **复合容器型组件**（含 Label 的选择框 / 日期选择框）：当外层容器**本身承担视觉外壳**（提供 border/border-radius/background），而组件库组件无法通过单一 prop 实现这种视觉时，**保留外层容器**，组件使用 `bordered={false}` / `variant="borderless"` 模式嵌入其中，组件只负责交互能力，外壳视觉由原 CSS class 保证。Select、DatePicker、Input 等输入类组件均适用此模式。

   **⛔ 严禁以下错误写法（Select / DatePicker 均无此 prop）：**
   ```tsx
   // ❌ 错误：addonBefore 是 Input 独有，Select 和 DatePicker 没有此 prop，不得使用
   <Select addonBefore={<span>报备状态</span>} ... />
   <DatePicker addonBefore={<span>开始时间</span>} ... />

   // ❌ 错误：不得用自定义 suffixIcon 替换组件库的默认箭头图标
   <Select suffixIcon={<img src="..." />} ... />
   ```

   ```tsx
   // 替换前
   // CSS: .instance305 { border: 1px solid ...; border-radius: 6px; background: #fff; ... }
   // CSS: .frame306 { padding: 0 12px 0 0; ... }（Label 区域）
   <div className={style.instance305} data-figma-name="选择器/含Label选择框">
     <div className={style.frame306}>
       <div className={style.textContainer307}>报备状态</div>
     </div>
     <div className={style.frame308}>
       {/* Select 输入区域 */}
     </div>
     <img className={style.pngImg311} src="..." />
   </div>

   // ✅ 正确：外层容器保留（它是视觉外壳），Select 用 bordered={false} 去掉自身边框嵌入
   // 这是唯一允许保留外层 div 的情况：外层 div 本身就是视觉组成部分
   <div className={style.instance305}>
     <span className={style.frame306}>报备状态</span>
     <Select
       className={style.frame308}
       bordered={false}
       placeholder="全部"
       options={[...]}
     />
   </div>
   ```
