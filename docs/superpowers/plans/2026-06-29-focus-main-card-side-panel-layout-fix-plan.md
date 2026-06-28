# FocusTimer 主卡右侧小卡布局修复实施计划

> **For Codex:** REQUIRED SUB-SKILL: Use executing-plans to implement this plan task-by-task.

**Goal:** 修复专注时钟主卡右侧小卡在不同窗口尺寸下的响应式、对齐、裁切和滚动问题，并用截图与自动化测试验证。

**Architecture:** 保持 FocusTimer 现有主进程会话 source of truth、普通态 / 全屏态分层和新版温室场景背景不变，只收敛右侧小卡的布局合同。优先通过 `FocusTimerGardenScene.css` 调整右侧栏内部网格、弹性高度、滚动边界和窄屏规则；仅在 CSS 选择器不够稳定时，为 `FocusMainCard`、`FocusContentPicker`、`FocusGrowthPanel` 增加轻量结构 class 或测试标记，不改业务页面内部数据流。

**Tech Stack:** React 19、TypeScript、Vitest + jsdom、Vite renderer-only、Playwright 截图验证、现有温室 Figma 资源清单。

---

## 目标与范围

- 用户使用角度：右侧小卡在 1180x860、1280x760、1440x900、1920x1080 等窗口下不出现文字挤压、植物图压住文字、按钮或列表裁切、无意义空白、滚动层级混乱。
- 用户使用角度：折叠 / 展开右侧栏后，主计时区仍稳定可用，右侧内容展开后对齐一致。
- 产品经理设计角度：右侧小卡作为主卡内的“信息托盘”，层级应该清晰：上方选择专注内容，中间当前内容 / 成长预览，下方成就和引言；低高度时优先保留可操作内容，装饰信息允许紧凑化或进入侧栏滚动。
- 产品经理设计角度：保持 LifeManager 新版温室 UI 的黄白 / 浅绿 / 深绿玻璃质感，不新增和当前体系冲突的重色块或二次外壳。

不在本轮范围：

- 不改专注会话运行态、开始 / 暂停 / 停止逻辑。
- 不改全屏沉浸窗结构，不恢复底部小贴士横条，不伪造植物等级或经验值。
- 不改 App Shell、窗口标题栏、侧边栏动画和 Electron 原生窗口参数。
- 不重写任务、习惯、自定义内容选择的数据来源。

## 当前结构分析

- `src/pages/focus-timer/FocusMainCard.tsx`
  - 主卡使用 `.focus-main-card` 两列网格：左列计时舞台，右列 `.focus-main-card__side-panel`。
  - 右侧栏折叠通过 `isSidePanelCollapsed` 控制 `data-side-panel-state`、`aria-hidden` 和 `.is-side-panel-collapsed`。
  - 右侧栏内部直接渲染 `{contentPicker}` 与 `{growthPanel}`，当前没有中间 wrapper。
- `src/pages/focus-timer/FocusContentPicker.tsx`
  - `.focus-content-picker` 内含标题、三段切换按钮、任务 / 习惯列表或自定义输入。
  - 当前 `.focus-content-picker__list` 使用较小 `max-height: 104px`，在内容多或低高度时容易过早滚动，造成右侧栏上下节奏割裂。
- `src/pages/focus-timer/FocusGrowthPanel.tsx`
  - `.focus-growth-panel__preview` 使用 `1fr 92px` 网格，植物图固定较大；窄列时容易压缩文字区域。
  - `.focus-growth-panel__quote` 使用 `margin: auto 0 0`，低高度时会把引言推到底部，和成就区争抢空间。
- `src/pages/focus-timer/FocusTimerGardenScene.css`
  - `.focus-main-card` 宽屏列为 `minmax(430px, 1fr) clamp(320px, 24vw, 378px)`，1300px 以下降到 `minmax(240px, 280px)` 右栏。
  - `.focus-main-card__side-panel` 当前是单层 flex + 自身滚动，内部子块没有稳定 `min-height: 0` 与低高度优先级。
  - 右侧栏小卡视觉合同已有测试，但缺少“内部布局不挤压 / 滚动边界清晰 / 窄宽规则稳定”的合同测试。

## 方案取舍

### 方案 A：局部 CSS 调整

- 做法：只修改 `.focus-main-card__side-panel`、`.focus-content-picker`、`.focus-growth-panel` 相关 CSS。
- 优点：改动面最小，不触碰 React 数据流。
- 风险：右侧栏内部没有语义 wrapper，纯靠现有选择器可能难以表达“可操作区优先、装饰区紧凑”的稳定分区；未来容易回到固定 `max-height` 魔法数字。

### 方案 B：轻量结构分层 + CSS 合同

- 做法：保留业务组件不重写，在 `FocusMainCard` 右侧栏内增加轻量 wrapper 或测试标记；CSS 将右侧栏收敛为稳定分区，补合同测试。
- 优点：右侧栏可形成明确布局合同，低高度和窄宽规则更可测试；后续继续调视觉不需要猜内部滚动归属。
- 风险：比纯 CSS 多一个小 DOM 层级，需要确认不影响折叠 `aria-hidden` 和 transient scrollbar。

### 本轮采用

采用“方案 A 为主、方案 B 兜底”。先通过 CSS 收敛右侧栏内部布局；如果截图或测试证明需要稳定分区，则只增加轻量 wrapper / class，不改业务组件数据结构。

## 涉及文件

- 修改：`src/pages/focus-timer/FocusTimerGardenScene.css`
- 可能修改：`src/pages/focus-timer/FocusMainCard.tsx`
- 可能修改：`src/pages/focus-timer/FocusContentPicker.tsx`
- 可能修改：`src/pages/focus-timer/FocusGrowthPanel.tsx`
- 修改：`src/pages/focus-timer/FocusTimerGardenScene.test.tsx`
- 新增：`docs/superpowers/plans/2026-06-29-focus-main-card-side-panel-layout-fix-plan.md`
- 只读 / 运行：`scripts/visual-qa/figma-greenhouse-parity.mjs`

## 原子步骤

### Task 1：基线截图与问题确认

1. 启动 renderer-only：
   ```powershell
   $env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
   ```
2. 用 Playwright 打开 `http://127.0.0.1:5180/?lmVisualPage=focus`。
3. 截图覆盖：
   - `1180x860`
   - `1280x760`
   - `1440x900`
   - `1920x1080`
4. 检查并记录右侧栏问题：
   - 内容选择列表高度是否过小或过早滚动。
   - 当前内容文字是否被植物图压缩。
   - 成就区背景图、图标、标题、进度文字是否重叠。
   - 引言是否被挤出、裁切或制造过大空白。
   - 折叠 / 展开后右侧栏是否恢复对齐。

### Task 2：补布局合同测试

1. 在 `src/pages/focus-timer/FocusTimerGardenScene.test.tsx` 的 `FocusTimer greenhouse scene right card` 内增加 CSS 合同测试。
2. 覆盖 `.focus-main-card__side-panel`：
   - 必须有 `min-height: 0`。
   - 必须使用稳定内部布局，不依赖固定大 `max-height` 子项抢空间。
   - 自身作为唯一侧栏滚动边界或明确主滚动边界。
3. 覆盖 `.focus-content-picker`：
   - 列表使用 `min-height: 0` 和弹性高度 / clamp 规则。
   - 阻断过小固定 `max-height: 104px` 回归。
4. 覆盖 `.focus-growth-panel`：
   - 预览区窄宽时必须限制植物图宽度。
   - 引言不能使用 `margin: auto 0 0` 抢占低高度布局。
5. 先运行：
   ```powershell
   npx vitest run src/pages/focus-timer/FocusTimerGardenScene.test.tsx --reporter=verbose
   ```
   预期：新增测试在实现前失败。

### Task 3：实现右侧栏稳定布局

1. 调整 `.focus-main-card__side-panel`：
   - 增加 `min-height: 0`、稳定 `height/max-height`、`scrollbar-gutter`。
   - 使用 grid 或清晰 flex 分区，让内容选择和成长面板不会互相挤压。
2. 调整 `.focus-content-picker`：
   - 减少固定 `min-height` 对低高度的压力。
   - 将列表改为弹性滚动区域，保留至少可见若干行。
3. 调整 `.focus-growth-panel`：
   - 给 preview 文案列 `min-width: 0`。
   - 使用 `clamp()` 限制植物图尺寸，窄宽时不压文字。
   - 将成就列表、引言改为低高度友好的紧凑布局。
4. 调整 `@media (max-width: 1300px)` 和必要的低高度媒体规则：
   - 右侧栏宽度、padding、gap、图标尺寸保持可读。
   - 不让右侧栏内部控件互相重叠。

### Task 4：必要时补轻量 class

1. 如果 CSS 需要稳定选择器，在 `FocusGrowthPanel.tsx` 为 preview 文案容器加 class。
2. 如果右侧栏需要 wrapper，在 `FocusMainCard.tsx` 增加一层不改变语义的内部容器。
3. 确认 `aria-hidden`、`aria-controls`、折叠按钮、滚动 hook 不受影响。

### Task 5：自动化验证

1. 运行 FocusTimer 定向测试：
   ```powershell
   npx vitest run src/pages/focus-timer/FocusTimerGardenScene.test.tsx --reporter=verbose
   ```
2. 运行相邻 FocusTimer 回归：
   ```powershell
   npx vitest run src/pages/FocusTimer.pauseResume.test.tsx src/pages/FocusTimer.notificationSync.test.tsx src/pages/FocusTimer.crossMidnight.test.tsx --reporter=verbose
   ```
3. 运行 lint：
   ```powershell
   npm run lint
   ```
4. 运行 build：
   ```powershell
   npm run build
   ```

## 测试与视觉验证命令

- 定向合同测试：
  ```powershell
  npx vitest run src/pages/focus-timer/FocusTimerGardenScene.test.tsx --reporter=verbose
  ```
- FocusTimer 相邻回归：
  ```powershell
  npx vitest run src/pages/FocusTimer.pauseResume.test.tsx src/pages/FocusTimer.notificationSync.test.tsx src/pages/FocusTimer.crossMidnight.test.tsx --reporter=verbose
  ```
- 代码质量：
  ```powershell
  npm run lint
  npm run build
  ```
- renderer-only 视觉验证：
  ```powershell
  $env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
  node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target focus --skip-exports
  ```
- 额外 Playwright 截图检查：
  - `1180x860`
  - `1280x760`
  - `1440x900`
  - `1920x1080`

说明：本轮沿用用户之前约束，不运行 `npm run dev`，用 renderer-only 替代启动与截图验证。

## 提交切片

- 切片 1：本计划文档。
- 切片 2：FocusTimer 右侧小卡布局测试、样式与必要轻量结构调整。
- 若实现改动很小且验证完整，可以在最终合并为一个 `fix: 修复专注时钟右侧小卡布局` 提交；计划文档因 `docs/*` 被忽略，提交时需要 `git add -f`。

提交信息格式：

```text
fix: 修复专注时钟右侧小卡布局

- 收敛右侧栏内部响应式、对齐和滚动边界
- 补充 FocusTimer 右侧小卡布局合同测试
- 完成 renderer-only 截图和定向验证
```

## 验收清单

- [ ] 计划文档无 `TBD`、无不存在路径、无模糊验证命令。
- [ ] `1180x860` 下右侧小卡不重叠、不裁切关键控件。
- [ ] `1280x760` 低高度下右侧小卡有清楚滚动边界，内容选择仍可操作。
- [ ] `1440x900` 下右侧小卡视觉层级稳定，植物图不压文字。
- [ ] `1920x1080` 下右侧小卡不出现异常大空白或松散错位。
- [ ] 折叠 / 展开右侧栏后主计时区和右侧栏对齐正常。
- [ ] 普通态温室背景、共享凝结玻璃、右下水壶和主卡背景资产不被破坏。
- [ ] 全屏沉浸态不受影响，App shell 隐藏逻辑不改动。
- [ ] `FocusTimerGardenScene.test.tsx` 通过。
- [ ] FocusTimer pause/resume、notification、cross-midnight 相邻回归通过。
- [ ] `npm run lint` 通过。
- [ ] `npm run build` 通过。
- [ ] 提交信息符合“英文关键字 + 中文摘要 + 中文无序列表”格式。
