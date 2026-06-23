# 温室花园大弹窗换肤实施计划

> **For Codex:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task.

**Goal:** 为 LifeManager 第一阶段任务相关四个大弹窗建立统一温室玻璃外壳，并迁移任务新建/编辑、普通任务详情、进度任务详情、回收站四类弹窗。

**Architecture:** 新建全局可复用弹窗外壳组件 `GreenhouseModal`（中文含义：统一温室弹窗外壳），集中承载标题栏、玻璃材质、装饰、安全滚动、固定底部按钮区和弹窗上方小面板样式。第一阶段只接入任务四个弹窗，不改任务保存、删除、恢复、进度更新等数据行为；回收站内“查看任务详情”打开只读详情层。样式以 CSS 颗粒 / 叶影纹理为主，少量藤蔓角标图片或 SVG 辅助，避免把弹窗做成纯色卡片。

**Tech Stack:** React 19、TypeScript 5.9、Ant Design 6、Vite 7、Vitest、Playwright 截图检查、现有任务命令与 lowdb 数据流。

---

## 0. 需求来源与硬约束

### 0.1 需求来源

- `docs/plans/2026-06-22-greenhouse-modal-skin-question-log.md`
- `AGENTS.md`
- `docs/ai/GUARDRAILS.md`
- `docs/ai/WORKFLOWS.md`
- `docs/ai/TESTING.md`
- `docs/ai/LOCATIONS.md`
- `docs/ai/FEATURE_MAP.md`

### 0.2 术语约束

- 面向用户、计划正文和交付说明禁止使用未解释英文术语。
- 代码文件名、组件名、测试名可以保留英文，但首次出现必须说明中文含义。
- 本计划中：
  - `GreenhouseModal`：统一温室弹窗外壳组件。
  - “浮在弹窗上方的小面板”：指选择下拉、日期选择面板、删除确认气泡、文字提示气泡等会冒在弹窗内容上方的小层。
  - “覆盖式细滑块”：指滚动时出现、停止后淡化、不占内容宽高、没有底色轨道的滚动条。

### 0.3 第一阶段范围

本轮只改任务相关四个核心大弹窗：

- `src/components/TaskEditModal.tsx`：任务新建 / 编辑弹窗。
- `src/components/TaskInfoModal.tsx`：普通任务详情弹窗。
- `src/components/ProgressTaskInfoModal.tsx`：进度任务详情弹窗。
- `src/components/RecycleBinModal.tsx`：回收站弹窗。

明确不纳入第一阶段：

- `src/components/TaskDateConfigModal.tsx` 日期配置弹窗。
- `src/components/ProgressTaskItem.tsx` 内的进度补录 / 编辑小弹窗。
- 健康、睡眠、饮食、用户选项等其它大弹窗。
- 任务数据行为、保存命令、删除命令、恢复命令、进度更新命令。

### 0.4 已确认设计结论

- 所有大弹窗走统一温室玻璃系统，只保留少量业务差异。
- 第一阶段先覆盖任务相关弹窗。
- 玻璃质感偏中等强度。
- 可以新增专用弹窗纹理和少量藤蔓角标资产。
- 表单类弹窗尽量固定高度内无上下滚动；小窗口放不下时允许内容区出现覆盖式细滑块。
- 表单和回收站底部操作区固定可见。
- 详情页保持当前详情流结构，不改成左右双栏。
- 任务详情操作放在自定义温室标题栏右侧图标按钮。
- 删除等危险确认保留暖红 / 琥珀警示色。
- 回收站改为温室卡片型，仅默认展示任务标题、删除时间、查看详情图标按钮，以及恢复 / 彻底删除操作。
- 回收站打开上层只读任务详情时，下层已有小气泡自动关闭；按退出键或点遮罩只关闭最上层，一次一层。
- 截图验收覆盖 `1180x860`、`1920x1080`、`2048x1216`。

## 1. 架构取舍

### 1.1 推荐方案：全局外壳组件 + 任务四弹窗先接入

新建 `GreenhouseModal`，让四个任务弹窗共享：

- 自定义温室标题栏。
- 图标按钮区与危险操作隔离规则。
- 中等玻璃面板、颗粒、叶影、角部藤蔓装饰。
- 固定底部操作区。
- 内容区覆盖式细滑块。
- 选择下拉、日期选择面板、删除确认气泡、文字提示气泡的温室风格覆盖。
- 叠层弹窗规则。

优点：

- 后续用户选项、健康、睡眠、饮食弹窗能沿用同一外壳。
- 任务四弹窗不会各自复制一套玻璃样式。
- 便于用组件测试约束标题栏、底部操作、滚动、小面板层级。

代价：

- 第一阶段需要先写组件边界和样式规范。
- 现有弹窗内联样式较多，需要分批迁移。

### 1.2 不采用方案：只给四个弹窗分别打补丁

不采用原因：

- 会让任务弹窗先形成四套相似但不一致的温室样式。
- 后续推广到用户选项、健康、睡眠、饮食时还要重新抽象。
- 难以统一小面板、叠层、键盘关闭、固定底部操作区规则。

### 1.3 不采用方案：直接全局覆盖所有 Ant Design 弹窗

不采用原因：

- 本轮只确认了任务四弹窗，不应影响尚未确认的用户选项、健康、睡眠、饮食弹窗。
- 全局覆盖会误伤小弹窗、嵌套补录弹窗、设置面板等未确认范围。
- 回归范围过大，不符合第一阶段切片。

## 2. 计划新增与修改文件

### 2.1 新增文件

- `src/components/greenhouse-modal/GreenhouseModal.tsx`
  - 统一温室弹窗外壳组件。
- `src/components/greenhouse-modal/GreenhouseModal.css`
  - 玻璃材质、标题栏、装饰、固定底部、内容滚动、小面板样式。
- `src/components/greenhouse-modal/index.ts`
  - 导出统一弹窗组件和类型。
- `src/components/greenhouse-modal/GreenhouseModal.test.tsx`
  - 组件合同测试。
- `src/components/greenhouse-modal/greenhouseModalDecor.ts`
  - 藤蔓角标资产和装饰等级登记；如果最终仅用 CSS，可只保留装饰配置。
- `scripts/visual-qa/greenhouse-modal-qa.mjs`
  - 任务弹窗截图检查脚本，专门打开任务弹窗状态并截图。

### 2.2 修改文件

- `src/components/TaskEditModal.tsx`
  - 接入统一温室弹窗外壳。
  - 左侧任务内容 + 描述，右侧状态 / 四象限 / 场景 / 颜色 / 日期时间。
  - 固定底部操作区。
- `src/components/TaskInfoModal.tsx`
  - 接入统一温室弹窗外壳。
  - 自定义标题栏图标按钮：编辑任务、推迟到明天、删除任务、关闭详情。
  - 保留详情流结构和补录小弹窗原行为。
- `src/components/ProgressTaskInfoModal.tsx`
  - 接入统一温室弹窗外壳。
  - 自定义标题栏图标按钮：项目状态、编辑项目、删除项目、关闭详情。
  - 保留状态菜单、进度更新、补录小弹窗原行为。
- `src/components/RecycleBinModal.tsx`
  - 接入统一温室弹窗外壳。
  - 改为温室卡片型列表。
  - 新增“查看任务详情”只读上层详情。
  - 清空回收站与关闭按钮进入固定底部操作区。
- `src/components/TaskInfoModal.test.tsx`
  - 补标题栏、键盘、只读模式、温室外壳合同测试。
- `src/components/ProgressTaskInfoModal.test.tsx`
  - 补标题栏、状态菜单、小面板、温室外壳合同测试。
- `src/components/RecycleBinModal.commands.test.tsx`
  - 保留恢复、彻底删除、清空命令测试；新增查看详情只读叠层测试。
- `src/components/TaskEditModal.projectMode.test.tsx`
  - 补两列布局、固定底部操作区、错误态和小窗口滚动合同测试。
- `src/pages/TaskManager.lazyModals.test.tsx`
  - 确认新增统一弹窗外壳不会提前导入低频弹窗内部重依赖。
- `scripts/visual-qa/figma-greenhouse-parity.mjs`
  - 视情况只补入口提示，不把任务弹窗 QA 硬塞进页面级脚本；优先新增独立脚本。
- `docs/ai/TESTING.md`
  - 补任务弹窗换肤定向测试和截图检查命令。
- `docs/ai/FEATURE_MAP.md`
  - 补任务弹窗统一外壳定位入口。
- `docs/ai/LOCATIONS.md`
  - 补“我想改任务大弹窗温室皮肤”定位入口。
- `docs/ai/GUARDRAILS.md`
  - 若实施中发现新的防复犯点，再追加；术语规则已在计划前回填。

### 2.3 可选新增资产

优先使用 CSS 生成纹理，不新增真实图片。只有 CSS 无法达到角部藤蔓效果时才新增：

- `src/assets/figma-greenhouse/modal/greenhouse-modal-vine-corner.svg`
- `src/assets/figma-greenhouse/modal/greenhouse-modal-vine-corner-soft.svg`

若新增真实资产，必须：

- 保留清晰语义文件名。
- 在测试中确认运行时能加载。
- 不直接引用 `.figma/*`。

## 3. 统一弹窗外壳组件规范

### 3.1 组件中文职责

`GreenhouseModal` 是“统一温室弹窗外壳”，它只负责弹窗外观、标题栏、按钮区、滚动区、小面板样式和装饰，不负责具体业务保存、删除、恢复、进度更新。

### 3.2 建议属性

计划实现时可用这些属性，具体命名允许按代码风格微调：

- `open`：是否打开。
- `onClose`：关闭回调。
- `title`：标题。
- `subtitle`：可选副标题，默认不用长句。
- `kind`：弹窗类型，支持 `form`（表单）、`detail`（详情）、`recycle`（回收站）。
- `size`：尺寸，支持 `compact`、`standard`、`wide` 或直接传宽度。
- `fixedFooter`：是否固定底部操作区。
- `footer`：底部操作按钮。
- `headerActions`：标题栏图标按钮。
- `dangerActionPlacement`：危险操作隔离规则，默认在右侧分隔线后。
- `decorLevel`：装饰强度，第一阶段默认中等。
- `readonly`：只读详情层使用。
- `stackLevel`：弹窗层级，回收站为第一层，只读详情为第二层。
- `children`：业务内容。

### 3.3 标题栏规则

- 标题栏左侧显示标题和简短状态信息。
- 标题栏右侧放图标按钮。
- 图标按钮必须有明确提示文字，例如“编辑任务”“删除任务”“关闭详情”。
- 危险按钮用暖红 / 琥珀体系，和普通按钮用分隔线隔开。
- 关闭按钮纳入自定义温室标题栏图标组，不使用默认关闭位作为主要入口。
- 不同详情弹窗可以缺省某些按钮，但关闭位置保持一致。

### 3.4 内容区规则

- 内容区默认不纵向滚动。
- 小窗口放不下时，内容区允许覆盖式细滑块。
- 覆盖式细滑块不得占据内容宽高，不得有底色轨道。
- 装饰不得遮挡输入框、错误提示、按钮、固定底部操作区。

### 3.5 固定底部操作区规则

- 表单和回收站使用固定底部操作区。
- 小窗口内容滚动时，保存 / 取消 / 删除 / 清空 / 关闭等操作必须始终可见。
- 详情页不强制固定底部操作区，主要操作在标题栏。

### 3.6 浮在弹窗上方的小面板规则

这些小面板包括：

- 选择下拉。
- 日期选择面板。
- 删除确认气泡。
- 文字提示气泡。
- 项目状态菜单。

规则：

- 可以超出弹窗边界，以避免被裁切。
- 必须盖在当前弹窗上方。
- 打开上层只读详情时，下层回收站已打开的小面板自动关闭。
- 上层详情的小面板不能被下层回收站盖住。
- 删除确认气泡保留暖红 / 琥珀警示。
- 视觉风格进入淡黄绿色温室体系。

### 3.7 叠层规则

- 回收站弹窗打开后，点击卡片“查看任务详情”会在上方打开只读详情弹窗。
- 两层弹窗使用同等强度遮罩。
- 按键盘左上角退出键只关闭最上层。
- 点击灰色遮罩空白处只关闭最上层。
- 只读详情无编辑、删除、恢复入口。
- 回收站卡片上的操作仍承担恢复、彻底删除。

### 3.8 键盘规则

- 不用鼠标时，键盘可以依次选中标题栏图标按钮。
- 按回车或空格触发按钮。
- 按键盘左上角退出键只关闭最上层弹窗。
- 提示文字要能说明按钮用途。

### 3.9 动效规则

- 允许 hover / focus 轻微光效。
- 如果系统或应用偏好减少动态效果，动效要关闭或明显弱化。
- 动效不得改变弹窗尺寸，不得导致按钮或文字跳动。

## 4. 原子实施步骤

### Task 1：建立统一弹窗外壳组件测试

**Files:**

- Create: `src/components/greenhouse-modal/GreenhouseModal.test.tsx`
- Create: `src/components/greenhouse-modal/GreenhouseModal.tsx`
- Create: `src/components/greenhouse-modal/index.ts`

**Step 1:** 新建测试文件，先写失败测试：渲染 `GreenhouseModal` 时应有自定义温室根节点、标题栏、内容区和关闭按钮。

**Step 2:** 运行：

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

预期：失败，原因是组件不存在。

**Step 3:** 新建最小 `GreenhouseModal.tsx` 和 `index.ts`，只实现外壳、标题、关闭按钮、内容区。

**Step 4:** 重新运行同一命令。

预期：通过。

### Task 2：补齐标题栏图标按钮和键盘合同

**Files:**

- Modify: `src/components/greenhouse-modal/GreenhouseModal.test.tsx`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.tsx`

**Step 1:** 写失败测试：标题栏按钮按传入顺序渲染；危险按钮有分隔线；关闭按钮位置稳定；按钮有明确提示文字。

**Step 2:** 写失败测试：键盘可以选中按钮，按回车或空格触发；按退出键只调用当前弹窗关闭回调。

**Step 3:** 运行：

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

预期：失败，原因是按钮合同未实现。

**Step 4:** 实现 `headerActions`、危险操作分隔线、关闭按钮、键盘触发。

**Step 5:** 重新运行同一命令。

预期：通过。

### Task 3：建立温室弹窗样式基础

**Files:**

- Create: `src/components/greenhouse-modal/GreenhouseModal.css`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.tsx`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.test.tsx`

**Step 1:** 写测试确认根节点 class、类型 class、固定底部 class、装饰等级 class 存在。

**Step 2:** 引入 CSS 文件。

**Step 3:** 实现中等玻璃背景、双层边框、颗粒纹理、叶影、角部藤蔓占位、标题栏、内容区、底部区。

**Step 4:** 在 CSS 里添加减少动态效果规则：

```css
@media (prefers-reduced-motion: reduce) {
  .greenhouse-modal-shell,
  .greenhouse-modal-shell * {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

**Step 5:** 运行：

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

预期：通过。

### Task 4：实现弹窗内容滚动与固定底部

**Files:**

- Modify: `src/components/greenhouse-modal/GreenhouseModal.tsx`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.css`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.test.tsx`

**Step 1:** 写失败测试：`fixedFooter` 打开后，底部操作区与内容区分开渲染。

**Step 2:** 写失败测试：内容区有覆盖式细滑块 class，不使用会挤占内容的常驻滚动条。

**Step 3:** 实现内容区 `greenhouse-modal__body-scroll` 和底部 `greenhouse-modal__footer`。

**Step 4:** 复用或对齐 `transient-scrollbars`，确保轨道透明、不占宽。

**Step 5:** 运行：

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

预期：通过。

### Task 5：实现小面板温室样式作用域

**Files:**

- Modify: `src/components/greenhouse-modal/GreenhouseModal.css`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.test.tsx`

**Step 1:** 写样式合同测试：CSS 中包含选择下拉、日期面板、删除确认气泡、文字提示气泡的温室 class 或选择器。

**Step 2:** 写样式合同测试：危险确认气泡包含暖红 / 琥珀变量。

**Step 3:** 实现淡黄绿色小面板样式，确保箭头、边框、阴影、文字颜色可读。

**Step 4:** 运行：

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

预期：通过。

### Task 6：迁移任务新建 / 编辑弹窗布局

**Files:**

- Modify: `src/components/TaskEditModal.tsx`
- Modify: `src/components/TaskEditModal.projectMode.test.tsx`

**Step 1:** 写失败测试：任务编辑弹窗包含统一温室弹窗根节点。

**Step 2:** 写失败测试：表单存在左侧“任务内容 / 描述”区域和右侧“状态 / 四象限 / 场景 / 颜色 / 日期时间”区域。

**Step 3:** 写失败测试：底部保存 / 取消 / 删除在固定底部操作区。

**Step 4:** 写失败测试：任务名称必填错误使用暖红 / 琥珀错误态 class。

**Step 5:** 运行：

```powershell
npx vitest run src/components/TaskEditModal.projectMode.test.tsx --reporter=verbose
```

预期：失败。

**Step 6:** 接入 `GreenhouseModal`，保留现有 `handleOk`、`handleDelete`、表单字段、`TaskDatePicker`、`MarkdownEditor`。

**Step 7:** 将内联布局改为 class 结构：

- `.task-edit-greenhouse-form`
- `.task-edit-greenhouse-form__main`
- `.task-edit-greenhouse-form__side`
- `.task-edit-greenhouse-form__section`
- `.task-edit-greenhouse-form__color-swatches`

**Step 8:** 描述编辑区默认 3-4 行高度预算；若 `MarkdownEditor` 不适合精确行数，则在外层设定紧凑高度和最小安全高度。

**Step 9:** 重新运行同一测试命令。

预期：通过。

### Task 7：迁移普通任务详情弹窗

**Files:**

- Modify: `src/components/TaskInfoModal.tsx`
- Modify: `src/components/TaskInfoModal.test.tsx`

**Step 1:** 写失败测试：详情弹窗包含统一温室弹窗根节点和详情类型 class。

**Step 2:** 写失败测试：标题栏右侧存在“编辑任务”“删除任务”“关闭详情”等明确提示文字。

**Step 3:** 写失败测试：删除按钮在危险操作分隔线后。

**Step 4:** 写失败测试：按退出键只触发当前详情关闭。

**Step 5:** 运行：

```powershell
npx vitest run src/components/TaskInfoModal.test.tsx --reporter=verbose
```

预期：失败。

**Step 6:** 接入 `GreenhouseModal`，保留现有详情流、推迟到明天、删除、进度补录等行为。

**Step 7:** 把当前内联卡片样式迁移到语义 class：

- `.task-info-greenhouse`
- `.task-info-greenhouse__meta`
- `.task-info-greenhouse__progress`
- `.task-info-greenhouse__description`

**Step 8:** 重新运行同一测试命令。

预期：通过。

### Task 8：迁移进度任务详情弹窗

**Files:**

- Modify: `src/components/ProgressTaskInfoModal.tsx`
- Modify: `src/components/ProgressTaskInfoModal.test.tsx`

**Step 1:** 写失败测试：进度详情弹窗包含统一温室弹窗根节点和详情类型 class。

**Step 2:** 写失败测试：标题栏按钮有“编辑项目”“删除项目”“关闭详情”明确提示文字。

**Step 3:** 写失败测试：项目状态按钮打开后，下拉选项显示在当前弹窗上方且不会被裁切。

**Step 4:** 写失败测试：原有项目状态可点击修改行为仍保留。

**Step 5:** 运行：

```powershell
npx vitest run src/components/ProgressTaskInfoModal.test.tsx --reporter=verbose
```

预期：失败。

**Step 6:** 接入 `GreenhouseModal`，保留项目状态菜单、进度更新、补录、删除、编辑行为。

**Step 7:** 把内联样式迁移到语义 class：

- `.progress-task-greenhouse`
- `.progress-task-greenhouse__status`
- `.progress-task-greenhouse__progress`
- `.progress-task-greenhouse__description`

**Step 8:** 重新运行同一测试命令。

预期：通过。

### Task 9：迁移回收站为温室卡片型

**Files:**

- Modify: `src/components/RecycleBinModal.tsx`
- Modify: `src/components/RecycleBinModal.commands.test.tsx`

**Step 1:** 写失败测试：回收站弹窗包含统一温室弹窗根节点和回收站类型 class。

**Step 2:** 写失败测试：回收站有数据时渲染卡片，不再是简单横向列表。

**Step 3:** 写失败测试：卡片默认展示任务标题、删除时间、“查看任务详情”图标按钮。

**Step 4:** 写失败测试：恢复、彻底删除、清空回收站命令仍调用原命令。

**Step 5:** 运行：

```powershell
npx vitest run src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
```

预期：失败。

**Step 6:** 接入 `GreenhouseModal`，把回收站列表改为温室卡片网格或紧凑卡片流。

**Step 7:** 保留恢复、彻底删除、清空回收站操作。

**Step 8:** 空状态使用温室空状态容器，但文案仍为“回收站为空”。

**Step 9:** 重新运行同一测试命令。

预期：通过。

### Task 10：实现回收站上层只读详情

**Files:**

- Modify: `src/components/RecycleBinModal.tsx`
- Modify: `src/components/RecycleBinModal.commands.test.tsx`
- Reuse: `src/components/TaskInfoModal.tsx`
- Reuse: `src/components/ProgressTaskInfoModal.tsx`

**Step 1:** 写失败测试：点击“查看任务详情”打开上层详情弹窗。

**Step 2:** 写失败测试：上层详情只读，不显示编辑、删除、恢复入口。

**Step 3:** 写失败测试：打开上层详情时，下层回收站里的删除确认气泡自动关闭。

**Step 4:** 写失败测试：按退出键先关闭上层详情，再按一次才关闭回收站。

**Step 5:** 写失败测试：点击遮罩只关闭最上层。

**Step 6:** 运行：

```powershell
npx vitest run src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
```

预期：失败。

**Step 7:** 为 `TaskInfoModal` 和 `ProgressTaskInfoModal` 增加只读模式属性，例如 `readonly`。

**Step 8:** 在只读模式下隐藏编辑、删除、推迟、状态修改、补录等操作，只展示详情内容和关闭按钮。

**Step 9:** 在回收站里维护 `previewTask` 状态，点击查看详情时设置该状态。

**Step 10:** 打开上层详情前关闭回收站中的确认气泡；如现有确认气泡由 Ant Design 内部控制，需要改为受控打开状态。

**Step 11:** 重新运行同一测试命令。

预期：通过。

### Task 11：补懒加载边界测试

**Files:**

- Modify: `src/pages/TaskManager.lazyModals.test.tsx`

**Step 1:** 写测试确认初始渲染任务管理页面时不会导入：

- `TaskEditModal`
- `TaskInfoModal`
- `ProgressTaskInfoModal`
- `RecycleBinModal`
- `MarkdownEditor`
- `TaskDatePicker`

**Step 2:** 如果 `GreenhouseModal` 是轻量组件，可以允许在弹窗内部导入；不能因为它提前引入 `MarkdownEditor` 或 `TaskDatePicker`。

**Step 3:** 运行：

```powershell
npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose
```

预期：通过。

### Task 12：新增任务弹窗截图检查脚本

**Files:**

- Create: `scripts/visual-qa/greenhouse-modal-qa.mjs`
- Modify: `docs/ai/TESTING.md`

**Step 1:** 新建脚本，使用 Playwright 打开 `/?lmVisualPage=task-manager`。

**Step 2:** 准备或复用视觉预览数据，确保页面内存在普通任务、进度任务和回收站删除任务。

**Step 3:** 截图状态：

- 任务新建弹窗。
- 任务编辑弹窗含删除确认气泡。
- 普通任务详情弹窗。
- 进度任务详情弹窗含项目状态菜单。
- 回收站有数据。
- 回收站空状态。
- 回收站上方只读详情。
- 选择下拉、日期选择面板、删除确认气泡、文字提示气泡展开。

**Step 4:** 视口覆盖：

- `1180x860`
- `1920x1080`
- `2048x1216`

**Step 5:** 输出到：

- `artifacts/visual-qa/greenhouse-modal/`

**Step 6:** 元数据至少记录：

- 弹窗根节点是否存在。
- 底部操作区是否可见。
- 内容区是否出现常驻底色滚动条。
- 小面板是否被裁切。
- 只读详情是否无编辑 / 删除 / 恢复入口。
- 标题栏按钮是否有明确提示文字。

**Step 7:** 运行：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
```

预期：生成截图和元数据；若任何合同失败，脚本退出非 0。

### Task 13：更新 AI 文档入口和测试文档

**Files:**

- Modify: `docs/ai/LOCATIONS.md`
- Modify: `docs/ai/FEATURE_MAP.md`
- Modify: `docs/ai/TESTING.md`
- Modify: `docs/ai/GUARDRAILS.md`（仅在实施中发现新坑时修改）

**Step 1:** `LOCATIONS.md` 增加“我想改任务大弹窗温室皮肤”入口，指向 `src/components/greenhouse-modal/*` 和四个任务弹窗。

**Step 2:** `FEATURE_MAP.md` 在任务与进度模块补充第一阶段任务大弹窗已接入统一温室外壳。

**Step 3:** `TESTING.md` 增加任务弹窗定向测试命令和截图检查命令。

**Step 4:** 如果实现中新增踩坑，补 `GUARDRAILS.md`。

**Step 5:** 运行文档检查：

```powershell
rg -n "GreenhouseModal|任务大弹窗|温室弹窗|查看任务详情|未解释英文术语" docs/ai docs/plans
```

预期：能找到新入口和术语约束，不出现计划文档里裸用未解释英文术语的新增问题。

### Task 14：定向测试与回归测试

**Files:**

- Test only.

**Step 1:** 运行弹窗组件测试：

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
```

预期：全部通过。

**Step 2:** 运行任务管理相关测试：

```powershell
npx vitest run src/pages/TaskManager.ColorAndRecycle.test.tsx src/pages/TaskManager.GanttGridRegression.test.tsx src/pages/TaskManager.progressDisplay.test.tsx src/pages/TaskManager.lazyModals.test.tsx src/pages/TaskManager.aiReminder.test.tsx src/pages/task-manager/__tests__/TaskManagerScene.test.tsx src/pages/task-manager/__tests__/TaskManagerCalendarPopup.test.tsx src/pages/task-manager/__tests__/TaskManagerScrollContracts.test.tsx src/pages/task-manager/__tests__/TaskManagerGanttVisualContract.test.tsx --reporter=verbose
```

预期：全部通过。

**Step 3:** 运行服务和筛选相关测试：

```powershell
npx vitest run src/pages/taskManagerFilters.test.ts src/services/taskProgressMetrics.test.ts src/services/recurringTasks.test.ts src/services/projectRules.test.ts --reporter=verbose
```

预期：全部通过。

### Task 15：视觉截图检查

**Files:**

- Test only.

**Step 1:** 启动渲染端预览：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
```

预期：开发服务器在 `http://127.0.0.1:5180` 可访问。

**Step 2:** 运行任务页面温室截图检查：

```powershell
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target task-manager --skip-exports
```

预期：通过，避免弹窗改造破坏任务管理主页面。

**Step 3:** 运行任务弹窗截图检查：

```powershell
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
```

预期：通过，并生成 `1180x860`、`1920x1080`、`2048x1216` 截图。

**Step 4:** 人工打开截图检查：

- 任务新建 / 编辑没有明显上下滚动，或小窗口仅内容区出现覆盖式细滑块。
- 固定底部操作区始终可见。
- 角部藤蔓和叶影不遮挡输入框、错误提示、按钮。
- 删除确认气泡仍有明显危险提示。
- 下拉菜单、日期面板、提示气泡不被裁切。
- 回收站卡片密度可读，查看详情入口清楚。
- 上层只读详情没有编辑、删除、恢复入口。

### Task 16：全量收尾验证

**Files:**

- Test only.

**Step 1:** 运行：

```powershell
npm run lint
```

预期：无错误无警告。

**Step 2:** 运行：

```powershell
npm run test
```

预期：全部通过。

**Step 3:** 运行：

```powershell
npm run build
```

预期：构建成功。

**Step 4:** 如本轮未触及服务端，不强制 `server:build`；若 CI 或用户要求完整收口，则运行：

```powershell
npm run server:build
```

预期：构建成功。

**Step 5:** 最后运行启动验证：

```powershell
npm run dev
```

预期：启动成功。此命令必须放在本轮所有其它验证之后最后执行。

## 5. 提交切片

### Commit 1：计划文档

标题：

```text
docs: 制定温室大弹窗换肤计划
```

正文：

```text
- 记录任务四类大弹窗第一阶段范围
- 明确统一温室弹窗外壳、叠层、滚动和截图验收规则
- 补充术语沟通约束和计划执行边界
```

### Commit 2：统一弹窗外壳

标题：

```text
feat: 添加温室弹窗统一外壳
```

正文：

```text
- 新增统一温室弹窗外壳组件和样式
- 支持标题栏图标按钮、固定底部操作区和覆盖式细滑块
- 补充组件合同测试
```

### Commit 3：迁移任务编辑和详情弹窗

标题：

```text
feat: 迁移任务编辑和详情弹窗温室皮肤
```

正文：

```text
- 任务新建编辑弹窗改为左内容右属性布局
- 普通任务详情和进度任务详情接入自定义温室标题栏
- 保留任务保存、删除、进度更新和补录行为
```

### Commit 4：迁移回收站弹窗

标题：

```text
feat: 迁移回收站温室卡片弹窗
```

正文：

```text
- 回收站改为温室卡片型展示
- 新增查看任务详情只读叠层
- 保留恢复、彻底删除和清空回收站命令
```

### Commit 5：补充截图检查和文档

标题：

```text
test: 补充温室弹窗验收检查
```

正文：

```text
- 新增任务弹窗截图检查脚本
- 更新任务弹窗测试命令和文档入口
- 补充三档视口和小面板展开状态验收
```

## 6. 验收清单

### 6.1 用户使用角度

- [ ] 任务新建 / 编辑弹窗在常见窗口下尽量无上下滚动。
- [ ] 小窗口下只有内容区出现覆盖式细滑块，底部操作区始终可见。
- [ ] 表单输入框、选择框、日期选择器可读，焦点态清晰。
- [ ] 必填错误和校验错误使用暖红 / 琥珀体系，能一眼看到。
- [ ] 删除任务、清空回收站、彻底删除仍有明显危险确认。
- [ ] 标题栏图标按钮有明确提示文字。
- [ ] 不用鼠标也能选中标题栏按钮并触发。
- [ ] 回收站卡片可快速看清任务标题和删除时间。
- [ ] 回收站查看详情是只读，不会误编辑、误删除、误恢复。
- [ ] 下拉菜单、日期面板、删除确认气泡、文字提示气泡不被裁切。

### 6.2 产品经理设计角度

- [ ] `GreenhouseModal` 单独成章说明使用规范。
- [ ] 第一阶段只迁移任务四弹窗，不误伤其它业务弹窗。
- [ ] 弹窗视觉像从任务管理主工作区长出来的同材质面板。
- [ ] 玻璃、颗粒、叶影、角部藤蔓有统一强度。
- [ ] 装饰不遮挡输入框、按钮、错误提示、底部操作区。
- [ ] 浮在弹窗上方的小面板进入淡黄绿色温室体系。
- [ ] 删除等危险动作在温室体系中仍保持明显警示语义。
- [ ] 叠层弹窗按一次只关闭最上层的规则执行。
- [ ] 截图覆盖 `1180x860`、`1920x1080`、`2048x1216`。
- [ ] 后续用户选项、健康、睡眠、饮食弹窗可沿用同一外壳。

### 6.3 工程边界

- [ ] 不改变任务保存、删除、恢复、清空、进度更新命令。
- [ ] 不改变 lowdb 数据结构。
- [ ] 不改变任务管理主页面六视图逻辑。
- [ ] 不纳入 `TaskDateConfigModal`。
- [ ] 不纳入 `ProgressTaskItem` 内部补录 / 编辑小弹窗。
- [ ] 保留低频任务弹窗懒加载边界。
- [ ] 保留 dialog 名称、按钮可访问名称、表单 label。
- [ ] `npm run dev` 作为最终验证命令最后执行。

## 7. 计划自检

- [x] 包含目标与范围。
- [x] 包含架构取舍和不采用方案。
- [x] 包含涉及文件与职责。
- [x] 包含原子步骤。
- [x] 包含测试 / 验证命令。
- [x] 包含提交切片。
- [x] 包含验收清单。
- [x] 无 `TBD`、`TODO`、`以后补` 占位。
- [x] 未要求在计划确认前写代码。
- [x] 避免面向用户使用未解释英文术语。
