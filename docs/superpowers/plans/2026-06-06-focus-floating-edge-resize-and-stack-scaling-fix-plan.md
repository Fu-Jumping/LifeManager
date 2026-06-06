# 专注悬浮窗原生边缘缩放与响应式放大修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use systematic-debugging, test-driven-development, electron-development, frontend-design, and verification-before-completion to execute this plan task-by-task.

**Goal:** 修复专注悬浮窗真实窗口边缘不能拖拽缩放、设置面板宽高不能可靠回退、窄高三行布局按钮裁切，以及大尺寸下元素不明显放大的问题。

**Architecture:** 专注会话状态仍由主进程 `focusSessionRuntime` 负责；悬浮窗尺寸偏好仍保存在设备本地 `focusFloatingWindow.display`。本轮产品合同以用户最新确认的“允许用户拖动悬浮窗上下左右边缘和四角调整大小”为准，覆盖上一轮“不可边缘缩放”的旧合同。Electron `BrowserWindow` 保持非透明、无边框、圆角、原生可 resize，并提供系统级 min/max 限制；同时由于用户实测单靠 Windows frameless 原生命中仍可能不出现 resize 光标，renderer 在可见窗口最外圈提供 8 向贴边 resize 热区作为可靠兜底，只负责采集 edge + delta，真实 bounds 计算、clamp、持久化和广播全部在主进程完成。内容区自定义移动只覆盖非边缘区域，避免抢占边缘/四角 resize。

**Tech Stack:** Electron 40 `BrowserWindow`、IPC、React 19、TypeScript 5.9、Vitest、Playwright/Electron 真实窗口 QA、现有 AntD/Lucide/CSS。

---

## 1. 根因与新合同

- 用户使用角度：
  - 当前鼠标移动到悬浮窗上下左右边缘不会出现可缩放状态，说明上一轮只放在 WebContents 内部的自定义 handle 没有满足“窗口边缘”用户心智。
  - 设置面板拖动宽高滑块后仍可能只增不减，说明主窗口设置 draft、IPC 返回、主进程实际窗口尺寸、悬浮窗广播之间还存在旧值覆盖或尺寸回写不一致风险。
  - 窄高三行布局下底部按钮会被 `overflow: hidden` 裁切；窗口变大后圆环、时间、按钮和间距没有跟着明显变大。
- 产品经理设计角度：
  - 本轮合同是“设置面板宽高”和“窗口边缘拖拽”两个入口等价，最终都写入 `focusFloatingWindow.display.width/height`。
  - 尺寸限制固定为宽 `220..420`、高 `72..220`。
  - `focusFloatingWindow.bounds` 继续保存位置和最近真实 bounds；尺寸偏好 source of truth 仍归 `focusFloatingWindow.display`。
  - Renderer 提供贴边 resize 热区作为原生边缘命中的兜底；热区只发送 edge + delta，不在 renderer 计算最终窗口尺寸。

## 2. 方案取舍

- 只改 DOM 样式路线：继续扩大旧 DOM handle、提高 z-index、修改 cursor，但不改变主进程尺寸 source of truth。
  - 风险：透明无边框窗口边缘外侧不一定进入 WebContents；用户把鼠标放到真实窗口边缘时仍可能看不到 resize 光标。
  - 结论：不采用这种“只改前端”的方式。
- 结构性修复路线：保留 Electron 原生受限 resize，主进程监听真实 resize 并回写本地设置；同时提供贴边 renderer 热区作为可靠兜底，热区 resize 也统一进入主进程 bounds 计算。
  - 收益：符合用户“鼠标移到窗口边缘”的直觉；min/max 由系统窗口层和主进程双层兜底；resize 事件覆盖系统边缘拖拽，renderer 热区覆盖 frameless 原生命中不稳定的可见边缘。
  - 风险：Electron 透明窗口不支持可靠 resize，必须放弃 `transparent:true`，改为非透明窗口背景 + renderer 圆角卡片填满视口来消除白底。
  - 结论：采用该路线，并用真实 Electron QA 验证 OS 边缘命中。

## 3. 涉及文件与职责

- Modify: `electron/focusFloatingWindow.ts`
  - `BrowserWindow` 改为 `resizable: true`，设置全局 `minWidth/maxWidth/minHeight/maxHeight`。
  - 移除创建后 `setResizable(false)` 和任何当前尺寸 min/max 锁死逻辑。
  - 明确设置 `transparent:false`、非白色 `backgroundColor`、`thickFrame:true`；保留 Windows 原生 resize 命中区。
  - 监听 `resize` / `resized`，归一化真实 bounds 后写回 `focusFloatingWindow.display`，并广播。
  - 程序化改小时使用短时 guard 忽略旧的大尺寸 resize 事件，避免宽高只增不减。
  - `updateDisplaySettings` 程序化改尺寸后调用 `setBounds`，由同一持久化链路保持一致。
  - 内容区 `moveByDelta` 仍只移动窗口，不改 display 宽高。
- Modify: `electron/focusFloatingWindow.test.ts`
  - 更新窗口创建合同为原生可 resize。
  - 覆盖 min/max、resize 后 display 回写、越界 clamp、移动不改尺寸设置。
- Modify: `electron/main.test.ts`
  - 更新 floating window 创建与 IPC 相关断言，避免继续要求 `resizable:false/thickFrame:false`。
- Modify: `src/focus-floating/focusFloatingDisplaySettings.ts`
  - 预算化 `bar/stack/standard` metrics，保证 stack 三行不裁切，并提高大尺寸上限。
- Modify: `src/focus-floating/focusFloatingDisplaySettings.test.ts`
  - 补 tight stack 垂直预算、大尺寸放大、长真实时钟安全字号测试。
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 继续消费 metrics CSS 变量。
  - 保留内容区自定义移动；新增贴边 resize 热区，按钮区和热区都不触发移动。
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
  - 修复 stack 三行布局，不依赖会吞掉按钮空间的 `minmax(0, 1fr)`。
  - 保持非白色窗口背景、圆角裁切、bar 按钮右置、stack 按钮下移。
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 更新 CSS/DOM 合同测试，强调响应式、入口根背景和 8 向贴边 resize 热区兜底。
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - 复查 Slider/InputNumber draft 逻辑，保证宽高能从大值回退到小值。
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx`
  - 补 Slider `onChangeComplete`、仅 `onChange` fallback、InputNumber 回退测试。
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 复查 pending sequence/stale broadcast guard，必要时修正旧响应覆盖新小值的问题。
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
  - 补旧广播/旧 Promise 返回不得覆盖新宽高意图的测试。
- Modify: `docs/ai/GUARDRAILS.md`
  - 回填本轮纠偏：旧的“不可边缘缩放/只靠自定义 handle”合同已废止。
- Modify: `docs/ai/TESTING.md`
  - 更新 FocusTimer 悬浮窗尺寸 QA 边界。
- Modify: `docs/product/modules/focus-timer.md`
  - 更新置顶悬浮窗尺寸交互说明。

## 4. Task A：计划文档 Gate

**Files:**
- Modify: `docs/superpowers/plans/2026-06-06-focus-floating-edge-resize-and-stack-scaling-fix-plan.md`

- [ ] Step 1：把既有旧计划改为当前新合同：原生边缘 resize + 本地尺寸回写 + 响应式预算。
- [ ] Step 2：自检计划覆盖四项用户反馈：边缘不能缩放、宽高不能减小、三行按钮裁切、大尺寸不放大。
- [ ] Step 3：确认计划不含 `TBD`、不存在路径、模糊验证命令或“以后补”式占位。

Run:

```powershell
rg -n "TBD|TODO|以后补|不可边缘缩放|resizable: false|thickFrame: false" docs/superpowers/plans/2026-06-06-focus-floating-edge-resize-and-stack-scaling-fix-plan.md
```

Expected: 不出现占位；若出现旧合同文字，必须明确标注为“旧合同已废止”。

## 5. Task B：写失败测试锁定 Electron 原生 resize 合同

**Files:**
- Modify: `electron/focusFloatingWindow.test.ts`
- Modify: `electron/main.test.ts`

- [ ] Step 1：更新 floating window 创建测试：
  - 期望 `resizable: true`。
  - 期望 `minWidth/maxWidth/minHeight/maxHeight` 为 `220/420/72/220`。
  - 期望 `transparent:false`、非白色 `backgroundColor`、`thickFrame:true`。
  - 期望不调用 `setResizable(false)`。
- [ ] Step 2：新增或更新“native resize persists display settings”测试：
  - show 后把 mock window bounds 改为 `{ width: 360, height: 180 }`。
  - 触发 `resize` 或 `resized`。
  - 期望写入 `FOCUS_FLOATING_WINDOW_DISPLAY_KEY` 为 `360x180`。
  - 期望广播 `focus-floating:display-settings`。
- [ ] Step 3：新增或更新“out-of-range native resize clamps before persisting”测试：
  - mock bounds 为 `{ width: 999, height: 20 }`。
  - 触发 resize。
  - 期望 display 宽高为 `420x72`。
- [ ] Step 4：保留“moveByDelta 不改变 display 设置”测试。
- [ ] Step 5：更新 `electron/main.test.ts` 中对 floating IPC 行为的窗口参数断言，避免旧合同继续阻止原生 resize。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: 修改测试后当前实现失败，失败点集中在 `transparent:true`、`resizable:false`、`thickFrame:false`、`setResizable(false)` 和程序化缩小旧事件覆盖等旧合同。

## 6. Task C：写失败测试锁定设置宽高回退

**Files:**
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx`
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`

- [ ] Step 1：在 `FocusTimerDisplayPanel.test.tsx` 扩展 Slider mock 支持 `onChangeComplete`。
- [ ] Step 2：新增测试：宽度 Slider 从 `420` 拖到 `260`，`onChangeComplete(260)` 后调用 `onFloatingWidthChange(260)`。
- [ ] Step 3：新增测试：高度 InputNumber 从 `220` 改到 `136` 后调用 `onFloatingHeightChange(136)`。
- [ ] Step 4：保留已有“Slider 只 emit onChange 时延迟提交”的 fallback 测试。
- [ ] Step 5：在 hook 测试确认：
  - 先发 `setWidth(420)`，再发 `setWidth(260)`。
  - 旧 Promise 或旧广播返回 `420` 时不得覆盖当前 `260`。
  - 最新返回 `260` 后状态稳定。

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
```

Expected: 如当前代码仍有旧响应覆盖风险，测试失败；否则作为回归网保留。

## 7. Task D：写失败测试锁定响应式预算与放大

**Files:**
- Modify: `src/focus-floating/focusFloatingDisplaySettings.test.ts`
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`

- [ ] Step 1：tight stack 预算测试：
  - 输入 `width=220,height=136,showTargetName=true,primaryText='00:00'`。
  - 期望 `responsiveLayout='stack'`。
  - 计算 `paddingBlock * 2 + ringSize + targetHeight + actionSize + gap * 2 <= 136`。
- [ ] Step 2：大尺寸放大测试：
  - 比较 `220x136` 与 `420x220`。
  - 期望大尺寸 `ringSize / primaryFontSize / actionSize / gap` 均更大。
- [ ] Step 3：长真实时钟测试：
  - `primaryText='12:59:59 PM'`、`timeSize='large'`、`hasSecondaryText=true`。
  - 期望估算文本宽度不超过 `primaryMaxWidth + 1`。
- [ ] Step 4：CSS 合同测试：
  - `stack` 不使用 `grid-template-rows: auto minmax(0, 1fr)`。
  - `bar` content 使用文字 + actions 右侧列。
  - 根链路保持透明、圆角、无白底。

Run:

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 当前 metrics 若预算不足或放大不明显，测试失败。

## 8. Task E：实现 Electron 原生受限 resize

**Files:**
- Modify: `electron/focusFloatingWindow.ts`

- [ ] Step 1：窗口创建参数改为：
  - `resizable: true`
  - `minWidth: 220`
  - `maxWidth: 420`
  - `minHeight: 72`
  - `maxHeight: 220`
  - 保留 `frame: false`
  - 改为 `transparent: false`
  - 改为非白色 `backgroundColor: '#6BAB84'`
  - 保留 `roundedCorners: true`
  - 明确设置 `thickFrame: true`
- [ ] Step 2：删除或停止调用 `setResizable(false)`。
- [ ] Step 3：新增 `syncDisplaySizeFromWindowBounds()`：
  - 读取 `floatingWindow.getBounds()`。
  - 使用 `clampSize` 归一化宽高。
  - 若 Electron 返回越界尺寸，调用 `setBounds` 拉回 min/max。
  - 写入 `FOCUS_FLOATING_WINDOW_BOUNDS_KEY`。
  - 若 display 宽高变化，写入 `FOCUS_FLOATING_WINDOW_DISPLAY_KEY` 并广播。
- [ ] Step 4：监听 `resize` 和 `resized`，两者都走同一个同步函数；避免只在某个平台事件名下生效。
- [ ] Step 5：`updateDisplaySettings` 程序化尺寸变更走 `applyBounds`，不要靠锁定 min/max 实现。
- [ ] Step 6：保留 `focus-floating:resize-by-delta` preload/main IPC 与 renderer 8 向贴边 resize 热区，作为 Windows frameless 原生边缘命中不稳定时的兜底；IPC 只允许传 `edge + delta`，真实尺寸计算、clamp、bounds/display 持久化和广播必须由主进程统一完成。
- [ ] Step 7：`moveByDelta` 继续只改 bounds 位置，尺寸使用当前 display 设置或当前窗口真实 size 中的归一化值，不能把移动误写成 resize。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: Electron 定向测试通过。

## 9. Task F：实现设置回退与响应式布局修复

**Files:**
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
- Modify: `src/focus-floating/focusFloatingDisplaySettings.ts`
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`

- [ ] Step 1：确认 `SizeControl` 是受控 draft：
  - 拖动中只更新 `draftValue`。
  - `onChangeComplete` 提交最终值。
  - 没有 `onChangeComplete` 的测试环境通过 180ms fallback 提交。
  - InputNumber 改动立即归一化提交。
- [ ] Step 2：确认 hook 只接受最新 sequence：
  - pending 更新期间旧广播若不等于 optimistic settings，则被忽略或短期 guard。
  - 后发的小值不被先发的大值 Promise 覆盖。
- [ ] Step 3：重做 stack metrics：
  - 先算 padding、gap、targetHeight、actionSize。
  - 用高度预算推导 ringSize。
  - 若预算仍超高，按 gap、targetHeight、actionSize、ringSize 顺序压缩。
- [ ] Step 4：提高大尺寸上限：
  - `420x220` 下 ringSize、primaryFontSize、actionSize、gap 明显大于 `220x136`。
  - `320x180` 和 `420x220` 的 standard 布局也有可见差异。
- [ ] Step 5：CSS stack 改为明确两行：
  - `grid-template-rows: var(--floating-ring-size) auto`。
  - content 使用显式 targetHeight 和 actionSize。
  - 不依赖 `minmax(0, 1fr)`。
- [ ] Step 6：bar 保持按钮在文字右侧。
- [ ] Step 7：全链路保持无外层白底和圆角裁切；Electron 窗口本体为非透明温室底色，renderer 根链路填满视口并负责卡片圆角。

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: renderer 定向测试通过。

## 10. Task G：文档同步与防复犯

**Files:**
- Modify: `docs/ai/GUARDRAILS.md`
- Modify: `docs/ai/TESTING.md`
- Modify: `docs/product/modules/focus-timer.md`

- [ ] Step 1：在 `GUARDRAILS.md` 误改踩坑台账新增记录：
  - 错误方向：把透明无边框窗口设置为不可原生 resize，并试图只靠 WebContents 内部 handle 满足边缘缩放。
  - 正确方向：当前合同为 Electron 原生边缘 resize + min/max 限制 + resize 后回写本地 display 设置；renderer 8 向贴边热区只能是兜底，最终尺寸仍由主进程计算。
- [ ] Step 2：修改现有 FocusTimer 条目，删除或标注旧的 `resizable:false/thickFrame:false` 当前规则。
- [ ] Step 3：在 `TESTING.md` 更新 QA：
  - 必须验证 OS 边缘/四角出现 resize 光标。
  - 必须验证拖动边缘改变窗口尺寸并同步设置面板。
  - 必须验证内容区拖动移动窗口，不误改宽高。
- [ ] Step 4：在产品文档中说明：
  - 悬浮窗可通过显示设置和窗口边缘两种方式调整尺寸。
  - 调整范围仍是 `220..420`、`72..220`。
  - 响应式布局必须避免裁切并随尺寸放大。

Run:

```powershell
rg -n "resizable: false|thickFrame: false|不可边缘缩放|不可缩放|当前尺寸 min/max|自定义 handle 负责" docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
```

Expected: 搜索结果只剩历史踩坑记录，并明确标注旧合同已废止；当前规则为原生边缘 resize。

## 11. Task H：真实 QA 与收尾验证

**Files:**
- No code files unless verification reveals a bug.

- [ ] Step 1：运行 Electron 定向测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

- [ ] Step 2：运行 renderer 定向测试。

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

- [ ] Step 3：运行真实 Electron / Playwright fallback QA：
  - 打开悬浮窗。
  - 设置 `420x220` 后再设置 `220x72`，确认真实窗口可减小。
  - 鼠标移动到上下左右边缘和四角，确认出现系统 resize 光标。
  - 拖动右下角，确认真实窗口尺寸变化并写回 `focusFloatingWindow.display`。
  - 拖动内容区中心，确认只移动窗口，不改变 display 宽高。
  - 覆盖 viewport/窗口尺寸：`220x96`、`220x136`、`220x160`、`260x128`、`320x72`、`320x180`、`420x220`。
  - 检查无白底、圆角正常、bar 按钮右置、stack 按钮不裁切、大尺寸元素放大、中文无乱码。
- [ ] Step 4：运行收尾命令。

```powershell
npm run lint
npm run test
npm run build
npm run dev
```

Expected: 定向测试、`lint/test/build` 通过；最终 `npm run dev` 能启动到可访问状态后停止验证进程。

## 12. 提交策略

- 本轮减少提交频次，不再按每个小测试提交。
- 计划文档和完整修复可合并为一个完整 bug 修复闭环提交；若实际工作很长，也允许计划文档单独提交一次。
- 提交标题格式：`fix: 修复悬浮窗原生边缘缩放与响应式裁切`
- 提交正文必须使用中文无序列表，例如：

```powershell
git commit -m "fix: 修复悬浮窗原生边缘缩放与响应式裁切" -m "- 恢复悬浮窗原生受限边缘缩放并同步本地宽高设置
- 修复宽高设置回退、窄高三行裁切和大尺寸元素不放大
- 更新 FocusTimer 悬浮窗测试边界、产品说明和防复犯台账"
```

## 13. 验收清单

- [ ] 鼠标移动到悬浮窗上下左右边缘和四角时出现 resize 光标。
- [ ] 拖动边缘和四角可改变真实窗口尺寸。
- [ ] 尺寸始终限制在宽 `220..420`、高 `72..220`。
- [ ] 边缘 resize 后 `focusFloatingWindow.display.width/height` 写回设备本地偏好。
- [ ] 显示设置面板宽高值与边缘 resize 后的真实尺寸保持一致。
- [ ] 设置面板 Slider/InputNumber 能从大值回退到小值。
- [ ] `220x136` / `220x160` 等窄高 stack 布局底部按钮不被裁切。
- [ ] `420x220` 下圆环、时间、按钮和间距比小尺寸明显放大。
- [ ] `320x72` 横条布局按钮位于文字区域右侧。
- [ ] 长真实时钟、带秒数、12 小时制和双显模式不裁切主时间。
- [ ] 悬浮窗无白底、圆角正常，非透明窗口底色与 renderer 根链路填满视口正常。
- [ ] 内容区拖动只移动窗口，不误改宽高设置。
- [ ] 文档不再把“不可边缘缩放 / `resizable:false` / `thickFrame:false`”作为当前规则。
- [ ] 定向测试、`npm run lint`、`npm run test`、`npm run build`、最终 `npm run dev` 完成。

## 14. 自检

- 需求覆盖：已覆盖用户本轮反馈的边缘不能缩放、宽高不能减小、三行按钮裁切、大尺寸不放大。
- 路径检查：涉及文件均存在于当前仓库。
- 占位检查：本文没有 `TBD`、不存在路径、模糊验证命令或“以后补”式表达。
- 规则冲突处理：本轮明确以用户最新“允许边缘缩放”合同为准，覆盖同日早前“不可边缘缩放 / 只靠自定义 handle”的旧规则，并要求回填 `GUARDRAILS.md`。
