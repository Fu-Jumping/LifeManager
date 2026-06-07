# Focus Floating User Still Failing Final Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 彻底修复用户真实安装版中专注悬浮窗宽高缩小不生效、边缘不可拖拽缩放，以及尺寸变化后内容响应式不足的问题。

**Architecture:** 尺寸 source of truth 保持在主进程 `focusFloatingWindow.display.width/height`，显示设置面板、原生窗口 resize、renderer 贴边 resize 兜底三条路径最终都回流到同一份本地设置。主进程负责窗口 bounds、min/max、clamp、持久化和广播；renderer 负责可感知热区、指针 delta 上报和内容 metrics。

**Tech Stack:** Electron 40 `BrowserWindow`、preload IPC、React 19、TypeScript、Vitest、Playwright fallback、Win32 真实入口 QA。

---

## Current Facts

- 当前最新提交是 `e22c209 fix: 修复专注悬浮窗真实尺寸缩放`。
- 当前 release 与安装目录 `G:\software\LifeManager\resources\app.asar` 曾比对一致，哈希为 `6B625921D6FF43034EDEBB3107167CF65DF7419030D8E4CBB4CCD88AE2637BFC`。
- 用户在当前包中仍然反馈：
  - 显示设置里减小悬浮窗宽度或高度时，真实悬浮窗不会正常减小。
  - 鼠标移到悬浮窗上下左右边缘时，没有进入可拖拽改变窗口大小的状态。
- 因为用户真实路径失败，上一轮“已修复”的结论作废；本轮必须重新复现、定位边界、补失败测试，再改代码。

## Scope

- 修复显示设置面板宽高缩小后真实窗口不缩小。
- 修复悬浮窗边缘和四角 resize 光标、拖拽 resize 行为。
- 修复内容层自绘圆角与 Windows 真实窗口外层圆角不一致的问题：真实窗口外层作为唯一圆角裁切来源，renderer 内容层填满窗口，不再叠加第二套不一致圆角；同时避免 `thickFrame:true` 暴露非客户区背景造成外层圆角和内容边界分离。
- 修复尺寸变化后响应式布局不明显、按钮可能裁切、时间文字可能裁切。
- 更新 FocusTimer 相关防复犯文档和测试说明。
- 打包后同步到真实安装目录并用安装入口验证。

## Non-Goals

- 不新增新的 UI 组件库。
- 不扩大当前尺寸范围，继续使用宽 `220..420`、高 `72..220`。
- 不改变专注会话运行态、记录保存、完成音和退出保护逻辑。
- 不改变悬浮窗设置入口位置。

## Files And Responsibilities

- `electron/focusFloatingWindow.ts`
  - 负责 `BrowserWindow` resize 参数、min/max、bounds 应用、resize 事件持久化、debug snapshot；窗口外轮廓使用 Windows 原生圆角裁切，但不启用会露出非客户区边框的 `thickFrame:true`。
- `electron/main.ts`
  - 负责 `focus-floating:resize-by-delta`、`focus-floating:update-display-settings` 等 IPC 绑定。
- `electron/preload.ts`
  - 负责暴露 renderer 需要的 resize/debug/display settings API。
- `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - 负责宽高 Slider/InputNumber draft、提交、回退、端点吸附。
- `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 负责主窗口显示设置 hook、optimistic state、过期广播防护。
- `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 负责悬浮窗 renderer 热区、鼠标光标、拖动/缩放 delta 上报、响应式 metrics 消费。
- `src/focus-floating/FocusFloatingWindowApp.css`
  - 负责热区可命中层、bar/standard/stack 布局、按钮位置、文字不裁切、无白底；内容层不得自绘与系统外层冲突的第二套圆角。
- `src/focus-floating/focusFloatingDisplaySettings.ts`
  - 负责宽高归一化、layout metrics、时间字号安全上限。
- `electron/focusFloatingWindow.test.ts`
  - 覆盖主进程窗口参数、设置缩小、原生 resize 事件、delta resize 与持久化。
- `src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx`
  - 覆盖 Slider/InputNumber 从大值回退到小值。
- `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
  - 覆盖过期 IPC/广播不覆盖新的小尺寸意图。
- `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 覆盖热区命中、cursor、delta IPC、响应式布局 metrics。
- `docs/ai/GUARDRAILS.md`
  - 回填本次用户再次反馈失败的踩坑记录。
- `docs/ai/TESTING.md`
  - 更新真实 QA 要求，强调安装入口、Win32 物理边缘与设置面板真实操作。
- `docs/product/modules/focus-timer.md`
  - 若产品文档中已有悬浮窗尺寸交互说明，则同步确认边缘可缩放合同。

## Root-Cause Investigation Plan

### Task 1: Confirm Fresh Working Tree And Plan Gate

- [ ] **Step 1: Check repository state**

Run:

```powershell
git status --short
git log -1 --oneline
```

Expected:

```text
e22c209 fix: 修复专注悬浮窗真实尺寸缩放
```

If there are unrelated user edits, do not revert them.

- [ ] **Step 2: Save this plan before production code changes**

Run:

```powershell
Test-Path docs\superpowers\plans\2026-06-07-focus-floating-user-still-failing-final-fix-plan.md
$patterns = @('TB' + 'D', 'TO' + 'DO', '以后' + '补', '不存在' + '路径')
Select-String -Path docs\superpowers\plans\2026-06-07-focus-floating-user-still-failing-final-fix-plan.md -Pattern $patterns
```

Expected:

```text
True
```

and no placeholder matches.

### Task 2: Reproduce The Installed User Path

- [ ] **Step 1: Stop stale LifeManager processes**

Run:

```powershell
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -match 'LifeManager|electron|node') -and ($_.CommandLine -like '*LifeManager*')
} | Select-Object ProcessId, Name, ExecutablePath, CommandLine
```

If matching stale processes exist, stop only those LifeManager-related processes.

- [ ] **Step 2: Create a temporary QA script outside committed source**

Create `.codex-tmp\focus-floating-user-still-failing-qa.mjs` as a local-only script. It must:

- launch `G:\software\LifeManager\LifeManager.exe --remote-debugging-port=<port>`;
- delete `ELECTRON_RUN_AS_NODE` from the child process environment;
- record shortcut target, working directory, process executable path and command line;
- connect to remote debugging with Playwright;
- open the main window and the `focusFloating=1` window;
- read `window.electronAPI.focusFloatingGetDisplaySettings()`;
- read `window.electronAPI.focusFloatingGetDebugSnapshot()`;
- record floating renderer `window.innerWidth/window.innerHeight`;
- record `.focus-floating-window` bounding box and `data-responsive-layout`;
- record setting panel InputNumber values and Slider `aria-valuenow`;
- record `document.elementFromPoint()` at top, right, bottom, left, and four corners;
- record computed `cursor` for the hit element and root element;
- perform real main-window UI changes from `420x220` to `220x72`;
- perform renderer edge drag resize on right-bottom grow and left-top shrink;
- write JSON evidence to `.codex-tmp\focus-floating-user-still-failing-qa.json`.

- [ ] **Step 3: Run the QA script**

Run:

```powershell
node .codex-tmp\focus-floating-user-still-failing-qa.mjs
```

Expected evidence must answer:

- whether the setting panel calls `focusFloatingUpdateDisplaySettings({ width })` and `focusFloatingUpdateDisplaySettings({ height })`;
- whether main-process `displaySettings` changes to the requested smaller values;
- whether `contentBounds` changes to the requested smaller values;
- whether renderer `innerWidth/innerHeight` match `contentBounds`;
- whether edge/corner hit targets have resize cursors;
- whether drag resize changes `contentBounds` and persisted display settings.

### Task 3: Add Failing Tests Before Production Fix

- [ ] **Step 1: Add or adjust setting panel regression test**

File:

```text
src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx
```

Test behaviors:

- Slider and InputNumber can move from `420` back to `220`.
- Slider and InputNumber can move from `220` up to `420` and then back to `220`.
- Height can move from `220` back to `72`.
- Pointer release, blur and keyboard release commit the final draft value, not stale max value.

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx --reporter=verbose
```

Expected before fix: fail on the currently broken user path.

- [ ] **Step 2: Add or adjust hook stale-broadcast test**

File:

```text
src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx
```

Test behaviors:

- When a newer smaller width is pending, a late broadcast of an older larger width is ignored.
- When IPC resolves with the newer smaller width, the hook keeps the smaller width.
- When native resize broadcasts a real user resize after no pending programmatic update, it is accepted.

Run:

```powershell
npx vitest run src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
```

Expected before fix: fail if stale broadcasts overwrite shrink intent.

- [ ] **Step 3: Add or adjust Electron window-size regression test**

File:

```text
electron/focusFloatingWindow.test.ts
```

Test behaviors:

- `BrowserWindow` is created with `resizable:true`, min/max `220x72..420x220`, and no current-size min/max lock.
- Updating display settings from `420x220` to `220x72` calls the window bounds/content-size API with smaller dimensions.
- A stale resize event reporting old large size during a pending programmatic shrink does not persist or broadcast the large size.
- A real resize event after the pending guard expires persists the actual clamped size.
- `resizeByDelta({ edge:'se', deltaX, deltaY })` grows and `resizeByDelta({ edge:'nw', deltaX, deltaY })` shrinks.

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected before fix: fail on the specific broken boundary found in Task 2.

- [ ] **Step 4: Add or adjust renderer edge-hit and layout tests**

File:

```text
src/focus-floating/FocusFloatingWindowApp.test.tsx
```

Test behaviors:

- Edge and corner handles are present, above normal content, and expose resize cursors.
- Pointer down on a resize handle calls `focusFloatingResizeByDelta` after pointer movement.
- Pointer down near the root edge also starts resize unless the target is an actual button/input.
- At narrow/tall sizes, stack layout keeps actions visible inside the root.
- At large sizes, ring size, time font size and action size are larger than at small sizes.

Run:

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected before fix: fail on missing edge/cursor/delta/layout behavior found in Task 2.

## Implementation Plan

### Task 4: Fix Main-Process Window Size Application

- [ ] **Step 1: Keep native resize contract explicit**

Modify `electron/focusFloatingWindow.ts` so the floating window contract is:

- `resizable: true`;
- `minWidth: 220`;
- `minHeight: 72`;
- `maxWidth: 420`;
- `maxHeight: 220`;
- no code path locks min/max to the current actual size;
- settings updates can shrink as well as grow;
- real native resize events persist only after programmatic shrink guards are respected.

- [ ] **Step 2: Make bounds application deterministic**

In `applyWindowBounds` / `applyBounds`:

- apply the requested content size through one primary API;
- verify actual `contentBounds`;
- if actual size differs during a programmatic shrink, retry once with a bounded fallback;
- do not let stale `resize` events overwrite `displaySettings.width/height` while `pendingProgrammaticResize` is active;
- clear pending state only when actual `contentBounds` equals target or after a later real resize path is proven.

- [ ] **Step 3: Ensure debug snapshot exposes enough evidence**

`getDebugSnapshot()` must continue returning:

- `displaySettings`;
- `windowBounds`;
- `contentBounds`;
- `pendingProgrammaticResize`;
- `url`;
- `visible`;
- `destroyed`.

If Task 2 shows an additional field is needed to debug current bounds application, add it with a stable name and update `src/global.d.ts`.

### Task 5: Fix Setting Panel Shrink Path

- [ ] **Step 1: Keep width/height controls locally controlled while dragging**

In `FocusTimerDisplayPanel.tsx`:

- draft value updates immediately while dragging;
- only final value is persisted on release/blur/keyboard completion;
- release at min/max end snaps to exact min/max;
- InputNumber commit uses the same normalization as Slider;
- parent broadcasts do not overwrite draft while user is actively sliding.

- [ ] **Step 2: Preserve last-user-intent in hook**

In `useFocusFloatingDisplaySettings.ts`:

- a newer optimistic smaller value wins over older large broadcasts;
- accepted IPC result clears only the matching pending update;
- stale guard expires without blocking legitimate later native resize broadcasts.

### Task 6: Fix Edge Resize Discoverability And Renderer Fallback

- [ ] **Step 1: Make resize handles reliably hit-testable**

In `FocusFloatingWindowApp.css`:

- keep the resize layer absolute `inset:0`;
- keep it above visual content but below actual control buttons when needed;
- use explicit 8-direction handles;
- side handles span full height or full width;
- corner handles sit above side handles;
- cursor styles are declared on handles and on root hover/active states;
- hot zones must not introduce visible white background;
- renderer `html/body/#root/main` fill the complete content rect and do not paint a second rounded mask that differs from the native Windows outer corner;
- native `BrowserWindow` rounded corners remain enabled and become the only visible outer-corner clipping source;
- `BrowserWindow` must not use `thickFrame:true` unless real-window QA proves the non-client border is visually indistinguishable from the renderer content.

- [ ] **Step 2: Make root-edge fallback reliable**

In `FocusFloatingWindowApp.tsx`:

- pointer down near root edge starts resize even when no handle element is the target;
- resize handle itself is never filtered out by interactive-target checks;
- button/input targets still block resize unless the pointer is on a resize handle;
- window/document pointermove continues sending delta while dragging;
- `focusFloatingResizeByDelta` receives only `{ edge, deltaX, deltaY }`.

- [ ] **Step 3: Improve user-visible affordance**

If Task 2 shows native OS edge remains invisible, keep renderer fallback as the product-visible contract:

- inside-edge cursor must appear within the outer 28px edge belt;
- dragging that belt changes real window size;
- no new permanent setting button is added to the floating window.

### Task 7: Fix Responsive Metrics And Clipping

- [ ] **Step 1: Update metrics function**

In `src/focus-floating/focusFloatingDisplaySettings.ts`:

- stack layout must compute `padding + ring + target + actions + gaps <= height`;
- if height is tight, compress gaps and target height before compressing ring;
- if still tight, switch to a safer non-stack layout that does not clip actions;
- large sizes must visibly increase `ringSize`, primary font size, action size and gap;
- time font size must account for text length, 12-hour suffix and seconds.

- [ ] **Step 2: Update CSS layout rules**

In `FocusFloatingWindowApp.css`:

- `bar` layout keeps actions to the right of text;
- `stack` layout uses explicit rows and sizes, not a flexible row that can eat actions;
- content never overflows the root;
- close and action buttons remain inside the window at all allowed dimensions.

## Documentation Plan

### Task 8: Update Guardrails And Testing Docs

- [ ] **Step 1: Update `docs/ai/GUARDRAILS.md`**

Add a 2026-06-07 FocusTimer mistake record:

- 用户再次反馈真实安装版仍失败；
- 错误方向是用程序化或开发态验证替代真实安装入口和真实边缘交互；
- 正确做法是同时验证设置 UI、IPC、主进程 bounds、renderer inner size、Win32 物理边缘、renderer 内侧热区和安装目录哈希。

- [ ] **Step 2: Update `docs/ai/TESTING.md`**

Ensure FocusTimer section states:

- settings panel shrink must cover `420x220 -> 220x72`;
- edge resize must verify native edge or renderer inside-edge belt changes actual `contentBounds`;
- final QA must use real installed entry when user reports shortcut/installed app behavior.

- [ ] **Step 3: Update product doc only if needed**

Inspect `docs/product/modules/focus-timer.md`. If it describes fixed-only floating window size or no edge resize, update it to say:

- 悬浮窗支持设置面板宽高调整；
- 悬浮窗支持受限边缘缩放；
- 尺寸限制为宽 `220..420`、高 `72..220`。

## Verification Plan

### Task 9: Run Directed Tests

- [ ] **Step 1: Renderer setting and hook tests**

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx --reporter=verbose
```

Expected: all pass.

- [ ] **Step 2: Floating renderer tests**

Run:

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: all pass.

- [ ] **Step 3: Electron floating tests**

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: all pass.

### Task 10: Run Full Validation

- [ ] **Step 1: Lint**

Run:

```powershell
npm run lint
```

Expected: no errors and no warnings.

- [ ] **Step 2: Test**

Run:

```powershell
npm run test
```

Expected: renderer and electron tests pass.

- [ ] **Step 3: Build**

Run:

```powershell
npm run build
```

Expected: production build succeeds and `release\2.3.0\win-unpacked` is updated.

### Task 11: Sync Installed App And Verify Real Entry

- [ ] **Step 1: Stop running app processes**

Run:

```powershell
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -match 'LifeManager|electron|node') -and ($_.CommandLine -like '*LifeManager*')
} | Select-Object ProcessId, Name, ExecutablePath, CommandLine
```

Stop only confirmed LifeManager-related processes.

- [ ] **Step 2: Copy built package to install directory**

Run:

```powershell
Copy-Item -Path "release\2.3.0\win-unpacked\*" -Destination "G:\software\LifeManager" -Recurse -Force
```

Expected: copy completes without errors.

- [ ] **Step 3: Compare app.asar hash**

Run:

```powershell
Get-FileHash "release\2.3.0\win-unpacked\resources\app.asar" -Algorithm SHA256
Get-FileHash "G:\software\LifeManager\resources\app.asar" -Algorithm SHA256
```

Expected: hashes match.

- [ ] **Step 4: Run real installed QA**

Run:

```powershell
node .codex-tmp\focus-floating-user-still-failing-qa.mjs
```

Expected:

- setting UI can shrink width from `420` to `220`;
- setting UI can shrink height from `220` to `72`;
- debug snapshot `displaySettings`, `contentBounds`, renderer `innerWidth/innerHeight`, and setting panel values agree;
- edge or inside-edge resize cursor appears at all four sides and four corners;
- right-bottom drag grows actual window;
- left-top drag shrinks actual window;
- stack/bar/standard layouts do not clip actions or time text.

### Task 12: Final Dev Startup

- [ ] **Step 1: Run final startup after all other checks**

Run:

```powershell
npm run dev
```

Expected: app starts without a blocking runtime error. This command must be the final verification command.

## Commit Strategy

- Commit this plan only after the plan self-check passes.
- Commit implementation, tests, docs and QA evidence summary together as one complete bug-fix closure after all required verification passes.
- Commit message format:

```text
fix: 修复专注悬浮窗真实缩放失败

- 修复设置面板缩小宽高后真实窗口不缩小的问题
- 修复悬浮窗边缘和四角缩放命中与持久化
- 补充响应式布局、主进程窗口尺寸和真实入口 QA 回归
```

## Acceptance Checklist

- [ ] 计划文档已写入并通过占位符自检。
- [ ] 已复现或用证据定位用户真实路径失败边界。
- [ ] 已在生产代码修复前补失败测试，并确认失败原因与用户反馈一致。
- [ ] 显示设置宽高可以从最大值回退到最小值。
- [ ] 悬浮窗边缘或内侧边缘 belt 能显示 resize cursor 并改变实际窗口大小。
- [ ] 原生 resize、renderer delta resize、设置面板 width/height 三条路径最终设置一致。
- [ ] `displaySettings`、`contentBounds`、renderer `innerWidth/innerHeight`、设置面板数值一致。
- [ ] 所有允许尺寸下时间文字不裁切、按钮不裁切、任务名不重叠。
- [ ] 无外层白底，圆角保留。
- [ ] 定向测试、lint、test、build 通过。
- [ ] 最新 build 已同步到 `G:\software\LifeManager`，并完成 app.asar 哈希比对。
- [ ] 真实安装入口 QA 通过。
- [ ] 内容绘制圆角与真实窗口外层圆角不再错位：renderer 内容填满窗口，圆角只由原生窗口外层裁切。
- [ ] 最后一次验证命令是 `npm run dev`。
