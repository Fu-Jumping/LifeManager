# 专注悬浮窗用户实测缩放失败根因修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复用户实测中悬浮窗无法通过边缘拖拽缩放、设置宽高不能稳定变小、内容在三行布局和大尺寸下响应式不可靠的问题。

**Architecture:** 将悬浮窗尺寸合同收束为 Electron 原生受限缩放优先、renderer 自定义热区补充、主进程持久化为 source of truth。渲染进程只表达视觉布局和备用手势，窗口真实尺寸、边界约束、设置回写和广播由 `electron/focusFloatingWindow.ts` 统一完成。

**Tech Stack:** Electron 40 BrowserWindow、React 19、TypeScript、Vitest、Testing Library、Playwright/Win32 fallback QA。

---

## Root Cause Notes

- 用户使用角度：上一轮实现依赖 `thickFrame:false` 下的 renderer 内部热区，自动化脚本可以在 WebContents 内部触发 resize，但用户把鼠标移到 Windows 窗口真实边缘时，系统没有原生 resize hit-test，因此鼠标不会变成缩放状态。
- 用户使用角度：设置面板若发出缩小请求后，Electron 仍短暂回报旧的大尺寸，旧 resize 事件可能覆盖新的小尺寸，用户就会看到“怎么拖都只增不减或回不去”。
- 用户使用角度：窄高三行布局的 CSS 使用 `grid-template-rows: var(--floating-ring-size) auto`，在高度紧张时按钮区域仍可能被根容器 `overflow:hidden` 裁切；大尺寸下 metrics 上限偏保守，视觉放大不明显。
- 产品经理设计角度：当前产品合同已变更为“允许用户拖动悬浮窗边缘调整尺寸”，旧的“桌面边缘不可缩放”规则必须废止。新合同要求尺寸受限、持久化、跨设置面板与边缘拖拽一致，并且内容响应式必须可被边界测试证明。
- 产品经理设计角度：`focusFloatingWindow.display.width/height` 是设备本地偏好，`focusFloatingWindow.bounds` 只保存位置和最后尺寸参考，不进入同步设置。

## Files And Responsibilities

- Modify `electron/focusFloatingWindow.ts`
  - 设置 BrowserWindow 为 Windows 原生可边缘缩放的 frameless 工具窗。
  - 保留尺寸范围 `220..420`、`72..220`，移除当前尺寸锁死逻辑。
  - `resize/resized` 后读取 content/window bounds，归一化后写回 `focusFloatingWindow.display` 并广播。
  - 程序化设置尺寸时继续防止旧 resize 事件覆盖新尺寸。
- Modify `electron/focusFloatingWindow.test.ts`
  - 断言 `thickFrame:true` 或未显式禁用 native thick frame，`resizable:true`，min/max 为全局范围。
  - 覆盖设置缩小、原生 resize、renderer delta resize 三条路径写回一致。
- Modify `src/focus-floating/focusFloatingDisplaySettings.ts`
  - 增强 `stack` 垂直预算计算和大尺寸缩放 metrics。
  - 当 stack 高度不足以容纳三行时切到安全的 `standard`/紧凑双区布局或压缩 metrics，禁止按钮被裁。
- Modify `src/focus-floating/focusFloatingDisplaySettings.test.ts`
  - 增加 `220x128`、`220x136`、`220x160`、`260x180`、`320x180`、`420x220` 的预算和缩放断言。
- Modify `src/focus-floating/FocusFloatingWindowApp.css`
  - 让 `stack` 布局使用明确的行高变量，按钮永远占有固定安全空间。
  - 大尺寸时允许圆环、按钮、间距跟随 CSS 变量放大。
  - 保持透明根背景、圆角裁切、无白底。
- Modify `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 更新窗口 chrome 断言为原生缩放优先、renderer 热区备用。
  - 断言 stack CSS 不再依赖会吃掉按钮空间的自由 auto 行。
- Modify `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - 如复现发现 slider draft 仍被提交回流覆盖，则将拖动提交改为只在 `onChangeComplete` 发生，不使用定时器自动提交。
- Modify `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 如复现发现旧广播覆盖新值，则收紧 pending/guard 判断，最后一次用户输入永远优先。
- Modify `docs/ai/GUARDRAILS.md`
  - 回填本轮误改：不能用 WebContents 内部热区自动化替代 Windows 真实边缘缩放验证。
  - 明确新合同：边缘可缩放、受限、持久化、响应式验证。
- Modify `docs/ai/TESTING.md`
  - 增加悬浮窗缩放 QA：设置缩放、真实边缘缩放、DOM 内备用热区、Win32/人工复核。
- Modify `docs/product/modules/focus-timer.md`
  - 更新用户可通过悬浮窗边缘调整尺寸的说明。

## Task 1: Baseline Reproduction And Diagnostics

**Files:**
- Create: `.codex-tmp/focus-floating-real-resize-diagnostics.mjs`
- Read: `electron/focusFloatingWindow.ts`
- Read: `src/focus-floating/FocusFloatingWindowApp.tsx`
- Read: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`

- [ ] **Step 1: Check running installed processes and shortcut target**

Run:

```powershell
Get-CimInstance Win32_Process | Where-Object {
  $_.Name -eq 'LifeManager.exe' -or
  (($_.Name -eq 'electron.exe' -or $_.Name -eq 'node.exe') -and $_.CommandLine -like '*LifeManager*')
} | Select-Object ProcessId,Name,ExecutablePath,CommandLine
```

Expected: 列出当前 LifeManager 进程，用于确认用户是否可能运行旧安装目录或残留进程。

- [ ] **Step 2: Verify current code contract**

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected before fix: 现有测试可能通过，但它只证明内部 API 合同，不足以证明 Windows 真实边缘可缩放。

- [ ] **Step 3: Add a temporary real-edge diagnostics script**

Create `.codex-tmp/focus-floating-real-resize-diagnostics.mjs` that:

```js
// Temporary QA script only. Do not commit.
// Launch installed LifeManager, open focus floating window, read debug snapshot,
// move the OS cursor to exact native window edges, then compare GetWindowRect
// before and after a true OS mouse drag.
```

Expected: 脚本记录 native rect、content bounds、display settings、renderer layout、edge hover cursor。该文件不提交。

## Task 2: Electron Native Resize Contract

**Files:**
- Modify: `electron/focusFloatingWindow.test.ts`
- Modify: `electron/focusFloatingWindow.ts`

- [ ] **Step 1: Write failing Electron test for native edge resize eligibility**

Add/adjust test assertion:

```ts
expect(win?.options).toEqual(expect.objectContaining({
  frame: false,
  resizable: true,
  minWidth: 220,
  maxWidth: 420,
  minHeight: 72,
  maxHeight: 220,
}));
expect(win?.options).not.toEqual(expect.objectContaining({
  thickFrame: false,
}));
```

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: 当前实现因 `thickFrame:false` 失败。

- [ ] **Step 2: Enable native frameless resize**

In `electron/focusFloatingWindow.ts`, remove `thickFrame:false` or set `thickFrame:true` after confirming no white border regression in QA. Keep:

```ts
frame: false,
transparent: false,
backgroundColor: '#6BAB84',
resizable: true,
roundedCorners: true,
minWidth: 220,
maxWidth: 420,
minHeight: 72,
maxHeight: 220,
```

- [ ] **Step 3: Keep renderer resize as fallback**

Do not remove `focus-floating:resize-by-delta`; keep it as backup for frameless edge inconsistencies and tests.

- [ ] **Step 4: Verify Electron tests**

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: Pass. Native resize contract and fallback renderer delta path both remain covered.

## Task 3: Settings Shrink Stability

**Files:**
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
- Test: `src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx`
- Test: `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`

- [ ] **Step 1: Run existing targeted tests**

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
```

Expected: Establish baseline.

- [ ] **Step 2: Add/confirm test that width and height can shrink after growing**

Expected behavior:

```ts
// grow to 420x220, then commit 220x72
// hook state, panel draft, and IPC patch must end at 220x72
```

- [ ] **Step 3: Remove timer-based slider auto-commit if it causes overwrite**

If diagnostics show mid-drag commits overwrite reverse movement, change `SizeControl` so `Slider.onChange` only updates `draftValue` and `Slider.onChangeComplete` commits. `InputNumber` continues to commit immediately on explicit input/step.

- [ ] **Step 4: Verify targeted tests**

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
```

Expected: Pass and cover shrink-back behavior.

## Task 4: Responsive Stack Budget And Scaling

**Files:**
- Modify: `src/focus-floating/focusFloatingDisplaySettings.test.ts`
- Modify: `src/focus-floating/focusFloatingDisplaySettings.ts`
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`

- [ ] **Step 1: Write failing metrics tests**

Add assertions:

```ts
const stackTight = buildDefaultMetrics(220, 136);
expect(
  stackTight.paddingBlock * 2 +
  stackTight.ringSize +
  stackTight.targetHeight +
  stackTight.actionSize +
  stackTight.gap * 2,
).toBeLessThanOrEqual(136);

const medium = buildDefaultMetrics(260, 180);
const large = buildDefaultMetrics(420, 220);
expect(large.ringSize).toBeGreaterThanOrEqual(medium.ringSize + 12);
expect(large.actionSize).toBeGreaterThan(medium.actionSize);
expect(large.primaryFontSize).toBeGreaterThanOrEqual(medium.primaryFontSize);
```

Run:

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts --reporter=verbose
```

Expected: Current implementation should reveal at least one weak budget/scaling assertion.

- [ ] **Step 2: Implement budget-aware stack metrics**

Rules:

- `stack` only when width `<=250` and height budget can contain ring + target + actions.
- If budget is tight, reduce gap, action, target, then ring.
- If still tight, choose `standard`/compact two-zone layout rather than clipping.
- Large dimensions increase ring/action/gap upper bounds.

- [ ] **Step 3: Update CSS stack rows**

Use:

```css
.focus-floating-window[data-responsive-layout="stack"] {
  grid-template-columns: 1fr;
  grid-template-rows: var(--floating-ring-size) minmax(0, auto);
}

.focus-floating-window[data-responsive-layout="stack"] .focus-floating-window__actions {
  flex: 0 0 var(--floating-action-size);
}
```

Avoid rows that let content consume action space.

- [ ] **Step 4: Verify renderer tests**

Run:

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: Pass.

## Task 5: Real UI QA

**Files:**
- Temporary only: `.codex-tmp/focus-floating-real-resize-diagnostics.mjs`

- [ ] **Step 1: Build**

Run:

```powershell
npm run build
```

Expected: Pass.

- [ ] **Step 2: Run Playwright fallback visual checks**

Use Browser plugin if available; otherwise record `Browser plugin not available` and run Playwright script against the Electron/Vite floating window route. Cover:

- `220x96`
- `220x136`
- `220x160`
- `260x128`
- `320x72`
- `320x180`
- `420x220`

Expected: 无白底、圆角正常、按钮不裁切、横条按钮右置、窄高内容下移、大尺寸元素明显放大。

- [ ] **Step 3: Run true OS edge resize diagnostics**

Run:

```powershell
node .codex-tmp/focus-floating-real-resize-diagnostics.mjs
```

Expected: 真实 Windows 鼠标拖动边缘后，native window rect、debug snapshot、display settings 三者宽高一致变化，且受 `220..420` / `72..220` 限制。

## Task 6: Documentation, Guardrails, And Final Verification

**Files:**
- Modify: `docs/ai/GUARDRAILS.md`
- Modify: `docs/ai/TESTING.md`
- Modify: `docs/product/modules/focus-timer.md`

- [ ] **Step 1: Update guardrails**

Add this rule:

```md
- 专注悬浮窗边缘缩放必须用真实 Windows 边缘缩放路径验证；WebContents 内部热区自动化只能作为补充证据，不能替代用户手动边缘拖拽体验。
```

- [ ] **Step 2: Update testing docs**

Add validation checklist covering setting shrink, native edge resize, fallback renderer heat zones, stack clipping, and large-size scaling.

- [ ] **Step 3: Update product doc**

Document that users can resize the floating focus window by dragging its edges within supported min/max bounds.

- [ ] **Step 4: Run final commands**

Run:

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
npm run lint
npm run test
npm run build
```

Expected: All pass.

- [ ] **Step 5: Commit once**

Commit format:

```bash
git add -f docs/superpowers/plans/2026-06-07-focus-floating-user-reported-resize-failure-root-cause-plan.md
git add electron/focusFloatingWindow.ts electron/focusFloatingWindow.test.ts src/focus-floating src/pages/focus-timer docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
git commit -m "fix: 修复专注悬浮窗真实缩放回归" -m "- 启用受限真实边缘缩放并保留 renderer 热区兜底" -m "- 修复设置缩小回退、三行裁切和大尺寸响应式放大" -m "- 补充回归测试、QA 规则和产品说明"
```

Expected: One complete bug-fix commit. Do not add `.codex-tmp/`, `dist/`, `dist-electron/`, or `release/`.

- [ ] **Step 6: Final startup verification**

Run after every other verification:

```powershell
npm run dev
```

Expected: Dev startup succeeds or reaches normal long-running Electron/Vite dev state. This must be the final command before final response.

## Self-Review

- Spec coverage: 覆盖用户反馈的边缘不可拖拽、设置不能缩小、三行按钮裁切、大尺寸不放大，以及文档规则更新。
- Placeholder scan: 无 `TBD`、`TODO`、`以后补` 或不存在路径。
- Type consistency: 继续使用现有 `FocusFloatingDisplaySettings`、`FocusFloatingResponsiveMetrics`、`focusFloatingWindow.display`、`focus-floating:resize-by-delta` 命名，不新增同步合同。
- Commit strategy: 本轮只保留一个完整 bug 修复闭环提交，符合用户降低提交频次要求。
