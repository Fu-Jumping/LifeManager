# 专注悬浮窗尺寸控制与响应式回归修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复专注悬浮窗边缘可被桌面鼠标拖拽缩放、显示设置宽高滑块只能增加不能回退、宽高变化后内容响应式不明显且时间文字被裁切的问题。

**Architecture:** 悬浮窗会话状态继续由主进程 `focusSessionRuntime` 负责；悬浮窗显示尺寸继续作为设备本地偏好保存在 `focusFloatingWindow.display`。主进程负责创建不可边缘缩放的透明置顶工具窗，并只接受设置面板发来的程序化尺寸变更；renderer 负责把实际宽高转换为布局、密度、圆环尺寸、字号和间距。

**Tech Stack:** Electron 40、React 19、TypeScript 5.9、Vite 7、AntD 6、Lucide React、Vitest、Playwright fallback。

---

## 0. 根因判断、范围与取舍

### 0.1 用户可见问题

- 桌面上悬浮窗边缘可以被鼠标拖拽调整宽度和高度，这违背“只能在显示设置里改尺寸”的交互边界。
- 显示设置里的宽度和高度 Slider 在拖动时值只会越来越大，反向拖动无法稳定回退。
- 宽高调整后悬浮窗内容没有明显响应式变化，仍主要停留在旧版固定排布。
- 时间数字在较小尺寸或真实时钟带秒场景下会被圆环内部裁切。

### 0.2 已定位根因

- Electron frameless window 在 Windows 上默认 `thickFrame: true`，即使设置了 `resizable: false`，仍可能保留窗口边缘拖拽 resize affordance；Electron 类型文档明确说明 `thickFrame: false` 会禁用通过拖拽边缘调整大小。
- `BrowserWindow` 当前使用全局 `minWidth/maxWidth/minHeight/maxHeight`，这些限制用于允许程序化尺寸范围，但没有在最终尺寸上重新锁定窗口最小/最大尺寸，导致系统层仍能在范围内尝试 resize。
- `FocusTimerDisplayPanel` 的 Slider 直接把 `onChange` 接到 IPC setter，高频拖动过程中会触发多次异步更新；旧响应可能晚于新响应返回，覆盖当前更小的值，表现为“只增不减”。
- `useFocusFloatingDisplaySettings` 当前没有更新序号或并发保护，任何 IPC 返回都会被接受。
- `FocusFloatingWindowApp.css` 只使用少量断点和 `100vh` clamp，虽然 root 收到了 `--focus-floating-setting-width/height`，但这些变量没有真正驱动布局、圆环大小和字号。
- `.focus-floating-window__time strong` 使用固定 `max-width` + `overflow: hidden`，没有根据主时间文本长度计算安全字号。

### 0.3 架构取舍

- 局部补丁路线：只加 `thickFrame: false`、把 Slider 改为 `onChangeComplete`、稍微调 CSS。
  - 优点：改动少。
  - 风险：仍缺少明确的响应式计算合同，后续宽高组合继续容易出现裁切或布局无变化。
- 稳妥路线：把主进程不可缩放、设置提交节流/并发保护、响应式布局计算和视觉 QA 一起补齐。
  - 优点：窗口交互、设置数据流、renderer 排版各自职责清楚，测试可覆盖。
  - 风险：涉及 Electron、hook、设置面板、悬浮窗 renderer 和文档，需要定向验证。
- 本轮采用稳妥路线。

### 0.4 固定产品决策

- 悬浮窗本体不支持桌面边缘自由缩放。
- 宽高只能通过专注主卡的 `显示设置` 面板修改。
- 尺寸范围保持：
  - 宽度：`220..420`
  - 高度：`72..220`
- 预设继续存在：
  - `compact`: `220x96`
  - `standard`: `260x128`
  - `bar`: `320x72`
- Slider 拖动时显示值立即跟手，但只在拖动完成时提交 IPC 更新。
- InputNumber 输入和步进完成后提交归一化值。
- 响应式布局由实际尺寸决定：
  - `bar`：高度 `<= 96`，或宽高比 `>= 3.2` 且高度 `<= 128`
  - `stack`：宽度 `<= 250` 且高度 `>= 136`
  - `standard`：其它情况
- 横条布局中按钮在任务名/状态文字右侧。
- 窄高布局中圆环在上，任务名和按钮在圆环下方。
- 时间文字必须完整显示，不使用裁切作为适配方式。

## 1. 涉及文件与职责

- `docs/superpowers/plans/2026-06-06-focus-floating-size-control-responsive-regression-fix-plan.md`
  - 记录本轮修复的根因、步骤、测试和提交策略。
- `electron/focusFloatingWindow.ts`
  - 锁定 Electron 透明工具窗不可边缘 resize。
  - 在程序化尺寸变化后重新锁定当前窗口 min/max。
- `electron/focusFloatingWindow.test.ts`
  - 覆盖 `thickFrame`、`roundedCorners`、`setResizable(false)`、当前尺寸 min/max 锁定和程序化尺寸更新。
- `src/focus-floating/focusFloatingDisplaySettings.ts`
  - 扩展响应式布局计算，输出布局、密度、圆环尺寸、时间字号、按钮尺寸和间距。
- `src/focus-floating/focusFloatingDisplaySettings.test.ts`
  - 覆盖宽高归一化、布局推导、字号安全计算。
- `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 使用响应式计算结果生成 `data-responsive-layout` 和 CSS 变量。
- `src/focus-floating/FocusFloatingWindowApp.css`
  - 根据 CSS 变量驱动环形进度、时间、任务名和按钮布局。
- `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 覆盖不同尺寸下的布局属性、CSS 变量和非裁切合同。
- `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 增加 IPC 更新序号，只接受最后一次保存结果。
- `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
  - 覆盖过期 IPC 响应丢弃和宽高回退。
- `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - 尺寸控件改为 draft 受控值，Slider 用 `onChangeComplete` 提交。
- `src/pages/FocusTimer.settingsButtons.test.tsx`
  - 覆盖设置面板宽高控件调用合同。
- `docs/ai/GUARDRAILS.md`
  - 回填本次用户指出的误改踩坑和关键约束。
- `docs/ai/TESTING.md`
  - 更新 FocusTimer 悬浮窗验证要点。
- `docs/product/modules/focus-timer.md`
  - 如当前文档提及尺寸交互，更新为“设置中调宽高，不支持边缘自由缩放”。

## 2. Task A：计划文档 Gate

- [ ] Step 1：创建本计划文档。
- [ ] Step 2：确认计划覆盖用户四个问题：边缘 resize、滑块回退、响应式变化、时间裁切。
- [ ] Step 3：确认计划无占位标记、延后补充表述、错误文件路径或模糊验证命令。
- [ ] Step 4：提交计划文档。

```powershell
git add docs/superpowers/plans/2026-06-06-focus-floating-size-control-responsive-regression-fix-plan.md
git commit -m "docs: 规划悬浮窗尺寸控制与响应式回归修复" -m "- 记录窗口不可缩放、滑块回退和响应式裁切根因
- 明确测试先行、实现步骤、视觉 QA 和验收清单
- 按计划阶段提交，降低实现过程提交频次"
```

## 3. Task B：写失败测试锁定主进程窗口不可边缘缩放

**Files:**
- Modify: `electron/focusFloatingWindow.test.ts`

- [ ] Step 1：扩展 `BrowserWindowMock`，增加：
  - `setResizable = vi.fn()`
  - `setMinimumSize = vi.fn()`
  - `setMaximumSize = vi.fn()`
  - `isResizable = vi.fn(() => false)`
- [ ] Step 2：更新默认创建测试，期望 options 包含：
  - `thickFrame: false`
  - `roundedCorners: true`
  - `resizable: false`
- [ ] Step 3：新增断言：创建后调用 `setResizable(false)`。
- [ ] Step 4：新增断言：创建后调用 `setMinimumSize(260, 128)` 与 `setMaximumSize(260, 128)`。
- [ ] Step 5：更新自定义尺寸变更测试，期望程序化修改到 `220x160` 时：
  - `setMinimumSize(220, 160)`
  - `setMaximumSize(220, 160)`
  - `setResizable(false)` 至少再次调用一次。
- [ ] Step 6：运行失败测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: FAIL，缺少 `thickFrame`、`roundedCorners`、尺寸锁定调用或二次 `setResizable(false)`。

## 4. Task C：写失败测试锁定设置宽高回退与异步响应顺序

**Files:**
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
- Modify: `src/pages/FocusTimer.settingsButtons.test.tsx`

- [ ] Step 1：在 hook 测试中新增 `ignores stale floating display update responses`。
  - 第一次调用 `setWidth(420)` 返回 deferred promise。
  - 第二次调用 `setWidth(220)` 返回立即 resolved promise。
  - 先 resolve 第二次，再 resolve 第一次。
  - 断言最终 `displaySettings.width` 为 `220`。
- [ ] Step 2：在 hook 测试中新增 `allows width and height to move down after a larger optimistic value`。
  - 调用 `setWidth(420)` 后再调用 `setWidth(260)`。
  - 断言最终宽度为 `260`，且 IPC 被分别调用 `{ width: 420 }` 与 `{ width: 260 }`。
- [ ] Step 3：在 settings button 测试 mock panel 中增加一个模拟 Slider complete 的按钮。
  - 先触发 `onFloatingWidthChange(420)`。
  - 再触发 `onFloatingWidthChange(260)`。
  - 断言 IPC 最后一次 patch 是 `{ width: 260 }`。
- [ ] Step 4：运行失败测试。

```powershell
npx vitest run src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx --reporter=verbose
```

Expected: FAIL，当前 hook 会接受过期响应，settings panel 没有 draft/complete 合同测试。

## 5. Task D：写失败测试锁定响应式布局和时间不裁切

**Files:**
- Modify: `src/focus-floating/focusFloatingDisplaySettings.test.ts`
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`

- [ ] Step 1：在 `focusFloatingDisplaySettings.test.ts` 新增响应式 view model 测试。
  - `320x72` 返回 `responsiveLayout: 'bar'`。
  - `420x128` 且宽高比大于等于 `3.2` 返回 `bar`。
  - `220x160` 返回 `stack`。
  - `260x128` 返回 `standard`。
- [ ] Step 2：新增时间字号安全测试。
  - 输入主时间 `12:59:59 PM`、宽 `220`、高 `96`、timeSize `large`。
  - 返回的 `primaryFontSize` 必须小于等于 ring 内径可容纳字号。
  - 返回的 `primaryMaxWidth` 必须大于 0。
- [ ] Step 3：在 `FocusFloatingWindowApp.test.tsx` 新增断言：
  - `bar 320x72` root 带 CSS 变量 `--focus-floating-ring-size`、`--focus-floating-time-primary-size`、`--focus-floating-action-size`。
  - `stack 220x160` root 的 `data-responsive-layout="stack"`。
  - CSS 文本不再包含 `.focus-floating-window__time strong` 的 `overflow: hidden;`。
  - CSS 文本包含 `data-responsive-layout="bar"` 下 `.focus-floating-window__actions` 右侧布局规则。
- [ ] Step 4：运行失败测试。

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: FAIL，当前没有完整 view model helper，CSS 仍会裁切时间文字。

## 6. Task E：实现主进程不可边缘缩放

**Files:**
- Modify: `electron/focusFloatingWindow.ts`

- [ ] Step 1：扩展 `BrowserWindowLike` 接口：
  - `setResizable?: (resizable: boolean) => void`
  - `setMinimumSize?: (width: number, height: number) => void`
  - `setMaximumSize?: (width: number, height: number) => void`
- [ ] Step 2：BrowserWindow options 增加：
  - `thickFrame: false`
  - `roundedCorners: true`
- [ ] Step 3：新增 helper `lockWindowToCurrentSize(window, size)`：
  - 调用 `setResizable(false)`
  - 调用 `setMinimumSize(size.width, size.height)`
  - 调用 `setMaximumSize(size.width, size.height)`
- [ ] Step 4：创建窗口后立即调用 `lockWindowToCurrentSize(floatingWindow, size)`。
- [ ] Step 5：`applyWindowSizeAndBounds()` 中：
  - 调用 `setMinimumSize(FOCUS_FLOATING_SIZE_LIMITS.minWidth, FOCUS_FLOATING_SIZE_LIMITS.minHeight)`
  - 调用 `setMaximumSize(FOCUS_FLOATING_SIZE_LIMITS.maxWidth, FOCUS_FLOATING_SIZE_LIMITS.maxHeight)`
  - 调用 `setSize(size.width, size.height)`
  - clamp position。
  - 调用 `lockWindowToCurrentSize(floatingWindow, size)`。
- [ ] Step 6：运行主进程定向测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: PASS。

## 7. Task F：实现设置宽高控件稳定回退

**Files:**
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`

- [ ] Step 1：在 hook 中新增 `updateSequenceRef`。
- [ ] Step 2：每次 `persistDisplaySettings(patch)`：
  - `const sequence = updateSequenceRef.current + 1`
  - 写回 ref。
  - 乐观设置仍立即更新。
  - IPC 返回时只有 `sequence === updateSequenceRef.current` 才调用 `setDisplaySettings(response)`。
  - catch 时也只有当前 sequence 才回滚 previous settings。
- [ ] Step 3：在 `FocusTimerDisplayPanel.tsx` 的 `SizeControl` 中新增本地 `draftValue`。
- [ ] Step 4：当外部 `value` 更新且用户未拖动时，同步 `draftValue`。
- [ ] Step 5：Slider：
  - `value={draftValue}`
  - `onChange` 只更新 draft。
  - `onChangeComplete` 调用归一化后的 `onChange`。
- [ ] Step 6：InputNumber：
  - `value={draftValue}`
  - `onChange` 更新 draft 并提交合法数字。
- [ ] Step 7：所有输入值都用 `min/max/step` 归一化，保证可回退且不越界。
- [ ] Step 8：运行设置相关测试。

```powershell
npx vitest run src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx --reporter=verbose
```

Expected: PASS。

## 8. Task G：实现响应式 view model 与悬浮窗 CSS

**Files:**
- Modify: `src/focus-floating/focusFloatingDisplaySettings.ts`
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`

- [ ] Step 1：在 `focusFloatingDisplaySettings.ts` 增加 `FocusFloatingResponsiveMetrics` 返回对象：
  - `responsiveLayout`
  - `density`
  - `ringSize`
  - `primaryFontSize`
  - `secondaryFontSize`
  - `statusFontSize`
  - `actionSize`
  - `gap`
  - `primaryMaxWidth`
- [ ] Step 2：实现 `buildFocusFloatingResponsiveMetrics(settings, options)`。
  - `options.primaryText`
  - `options.timeSize`
  - `options.hasSecondaryText`
  - `options.showTargetName`
- [ ] Step 3：字号计算：
  - 先按 `timeSize` 给基础字号。
  - 根据主时间字符数估算宽度。
  - 用 ring 内径减安全边距得到 `primaryMaxWidth`。
  - 最终字号取基础字号与可容纳字号的较小值。
  - 最小字号不低于 `12`。
- [ ] Step 4：`FocusFloatingWindowApp.tsx` 使用 metrics：
  - root `data-responsive-layout={metrics.responsiveLayout}`。
  - root style 写入 CSS 变量：
    - `--focus-floating-ring-size`
    - `--focus-floating-time-primary-size`
    - `--focus-floating-time-secondary-size`
    - `--focus-floating-status-size`
    - `--focus-floating-action-size`
    - `--focus-floating-gap`
    - `--focus-floating-primary-max-width`
- [ ] Step 5：CSS 改为消费这些变量。
  - `.focus-floating-window__ring` 宽高等于 `--focus-floating-ring-size`。
  - `.focus-floating-window__time strong` 使用 `font-size: var(--focus-floating-time-primary-size)` 和 `max-width: var(--focus-floating-primary-max-width)`。
  - 移除主时间 `overflow: hidden`，保留 `white-space: nowrap`。
  - `bar` 布局使用右侧 actions。
  - `stack` 布局将任务名和 actions 下移。
- [ ] Step 6：运行响应式相关测试。

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: PASS。

## 9. Task H：文档台账更新

**Files:**
- Modify: `docs/ai/GUARDRAILS.md`
- Modify: `docs/ai/TESTING.md`
- Modify: `docs/product/modules/focus-timer.md`

- [ ] Step 1：在 `docs/ai/GUARDRAILS.md` 的误改踩坑台账新增本次记录：
  - 错误现象：悬浮窗可边缘缩放、滑块只增不减、响应式无明显变化、时间裁切。
  - 错误方向：只加宽高设置和少量 CSS 断点，没有锁主进程窗口 resize affordance，没有处理异步保存顺序，没有做真实尺寸驱动的排版计算。
  - 正确做法：`thickFrame: false` + 当前尺寸 min/max 锁定；Slider draft + complete 提交；hook 丢弃过期响应；renderer 用 metrics 驱动布局和字号。
- [ ] Step 2：在 `docs/ai/GUARDRAILS.md` 的关键对话记录补充用户本轮约束：
  - 不能在桌面边缘调整悬浮窗宽高。
  - 设置滑块必须能增减回退。
  - 响应式必须带来明显排版变化和元素缩放。
- [ ] Step 3：在 `docs/ai/TESTING.md` 更新 FocusTimer 悬浮窗测试边界：
  - 必须覆盖不可边缘 resize。
  - 必须覆盖 slider 回退和过期 IPC 响应。
  - 必须覆盖元素 bounding box 不裁切。
- [ ] Step 4：检查 `docs/product/modules/focus-timer.md`，若提到尺寸能力，则更新为只支持设置面板调整，不支持边缘自由缩放。

## 10. Task I：视觉 QA 与最终验证

- [ ] Step 1：运行定向测试。

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 2：运行 Playwright fallback 视觉 QA。
  - Browser plugin 当前不在可用工具中，记录 `Browser plugin not available`。
  - 启动 renderer-only：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
```

  - 使用临时脚本写在 `%TEMP%`，不写入仓库。
  - 覆盖视口：
    - `220x96`
    - `260x128`
    - `320x72`
    - `220x160`
    - `420x128`
  - 检查：
    - 页面不空白。
    - 无 framework overlay。
    - console 无相关 error。
    - `bar` 下 actions 在任务名右侧。
    - `stack` 下 actions 在圆环/任务名下方。
    - 主时间 bounding box 落在圆环内部，不被裁切。
    - target 和 actions 不重叠。
    - 无白色外圈。

- [ ] Step 3：运行完整收尾。

```powershell
npm run lint
npm run test
npm run build
```

Expected: PASS。

- [ ] Step 4：最后运行启动验证。

```powershell
npm run dev
```

Expected: 作为本轮最后一个验证动作，看到 Vite local URL、Electron main/preload 构建和数据库路径日志；若端口占用，先按 `docs/ai/TESTING.md` 清理 LifeManager 残留进程再重跑。

## 11. 提交策略

- [ ] Commit 1：计划文档。

```powershell
git add docs/superpowers/plans/2026-06-06-focus-floating-size-control-responsive-regression-fix-plan.md
git commit -m "docs: 规划悬浮窗尺寸控制与响应式回归修复" -m "- 记录窗口不可缩放、滑块回退和响应式裁切根因
- 明确测试先行、实现步骤、视觉 QA 和验收清单
- 按计划阶段提交，降低实现过程提交频次"
```

- [ ] Commit 2：完整修复。

```powershell
git add electron/focusFloatingWindow.ts electron/focusFloatingWindow.test.ts src/focus-floating/focusFloatingDisplaySettings.ts src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.tsx src/focus-floating/FocusFloatingWindowApp.css src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.ts src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.tsx src/pages/FocusTimer.settingsButtons.test.tsx docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
git commit -m "fix: 修复悬浮窗尺寸控制与响应式回归" -m "- 禁止悬浮窗桌面边缘缩放并保留设置面板尺寸调整
- 修复宽高滑块回退和异步保存旧响应覆盖问题
- 重做悬浮窗响应式排版和时间字号适配并补充验证"
```

## 12. 最终验收清单

- [ ] 悬浮窗不能通过桌面边缘拖拽调整宽高。
- [ ] 显示设置里的宽度 Slider 可从大值拖回小值。
- [ ] 显示设置里的高度 Slider 可从大值拖回小值。
- [ ] InputNumber 可增可减，且不越过尺寸范围。
- [ ] 宽高修改后悬浮窗窗口尺寸按设置变化。
- [ ] `320x72` 和 `420x128` 显示横条布局，按钮在文字右侧。
- [ ] `220x160` 显示窄高布局，任务名和按钮在圆环下方。
- [ ] `260x128` 保持标准布局。
- [ ] 真实时钟带秒数、12 小时制和双显模式下时间文字不被裁切。
- [ ] 任务名和按钮不重叠。
- [ ] 无白色外圈或硬背景区域。
- [ ] 悬浮窗设置仍为设备本地偏好，不进入 user settings 同步。
- [ ] 中文界面文案无乱码。
- [ ] 定向 vitest 通过。
- [ ] `npm run lint`、`npm run test`、`npm run build` 通过。
- [ ] 最后一次验证为 `npm run dev`。

## 13. 计划自检

- 覆盖边缘 resize：Task B、Task E、Task I。
- 覆盖滑块只增不减：Task C、Task F、Task I。
- 覆盖响应式无变化：Task D、Task G、Task I。
- 覆盖时间裁切：Task D、Task G、Task I。
- 覆盖文档与台账：Task H。
- 本计划不包含占位标记、延后补充表述、错误文件路径或模糊验证命令。
- 提交频次按用户要求降低：计划文档单独提交，完整修复闭环一次提交。
