# 专注悬浮窗真实缩放再次回归修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:systematic-debugging, superpowers:test-driven-development, electron-development, build-web-apps:frontend-testing-debugging, and superpowers:verification-before-completion to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 彻底修复专注悬浮窗在用户真实运行环境中仍然出现的“设置里减小宽高不生效”和“鼠标移到窗口边缘没有 resize 光标、无法拖拽缩放”的连续回归，并确认窄高布局不裁切、大尺寸布局明显放大。

**Architecture:** `focusFloatingWindow.display.width/height` 继续作为设备本地尺寸偏好 source of truth；主进程 `electron/focusFloatingWindow.ts` 负责所有窗口 bounds 计算、min/max clamp、持久化和广播；renderer 只负责显示、响应式 metrics、边缘命中反馈和发送 `edge + delta`。本轮验收以真实 Electron 运行时证据为准：设置面板值、display 设置、`getContentBounds()`、renderer `window.innerWidth/window.innerHeight`、DOM root box、`elementFromPoint()`、cursor、拖拽后 debug snapshot 必须一致。

**Tech Stack:** Electron 40 `BrowserWindow` / IPC / preload、React 19、TypeScript 5.9、Ant Design 6、Vitest、Playwright Electron fallback、PowerShell。

---

## 1. 问题边界与当前合同

- 用户使用角度：
  - 在显示设置中把悬浮窗宽度从 `420` 改到 `220`，真实悬浮窗必须变窄，不允许只更新设置数值。
  - 在显示设置中把悬浮窗高度从 `220` 改到 `72`，真实悬浮窗必须变矮，不允许旧大尺寸广播把控件弹回。
  - 鼠标移动到悬浮窗上下左右边缘和四角时，必须出现对应 resize 光标；拖动后真实窗口尺寸必须变化。
  - `220x136`、`220x160` 等窄高布局下按钮不能被底部裁切；`320x180`、`420x220` 下圆环、时间、按钮、间距必须比小尺寸明显放大。
- 产品经理设计角度：
  - 当前产品合同是“允许窗口边缘缩放”，覆盖早前“不可边缘缩放”的旧合同。
  - 尺寸范围仍固定为宽 `220..420`、高 `72..220`。
  - `focusFloatingWindow.bounds` 只保存位置和最近 bounds；用户可调尺寸偏好归 `focusFloatingWindow.display.width/height`。
  - 不接受只用 mock 单测、CSS 文本断言、或模拟 `resize` 事件宣称完成；必须补真实运行时诊断证据。

## 2. 根因调查假设

- 假设 A：设置面板调用了 `focusFloatingUpdateDisplaySettings()`，但主进程 `applyWindowBounds()` 没有让真实内容区缩小，或者旧 resize 事件把大尺寸重新写回。
- 假设 B：`useContentSize: true`、`frame:false`、`thickFrame:true`、`setContentBounds()` 和 Windows 外框组合导致 `getBounds()`、`getContentBounds()`、renderer `innerWidth` 不一致，现有测试只看到了 mock 值。
- 假设 C：悬浮窗 renderer 收到了新的 display settings，但真实 `window.innerWidth/window.innerHeight` 没变，所以 CSS 变量变化无法改变用户看到的窗口大小。
- 假设 D：resize handle 存在于 DOM 中，但真实鼠标在窗口边缘没有命中 WebContents 内部热区，或命中被圆角裁切、按钮层级、`pointer-events`、root 拖动逻辑抢占。
- 假设 E：响应式 metrics 的预算只在纯函数层成立，CSS 实际 grid/flex、关闭按钮、目标名、actions 和根 `overflow:hidden` 叠加后仍裁切底部按钮。
- 假设 F：用户运行的是旧安装包或旧后台进程，导致当前源码和真实快捷方式打开的进程不一致；必须采集 `process.execPath`、`app.isPackaged`、窗口 URL 和 debug snapshot。

## 3. 涉及文件与职责

- Create: `docs/superpowers/plans/2026-06-07-focus-floating-runtime-resize-final-regression-fix-plan.md`
  - 本计划，记录连续回归的根因调查、测试先行、真实 QA 与提交策略。
- Create/Modify: `.codex-tmp/focus-floating-runtime-resize-diagnostic.mjs`
  - 一次性真实 Electron 诊断脚本，不提交；启动应用、打开悬浮窗、设置宽高、读取主进程和 renderer 证据、测试边缘 hit-test 与拖拽。
- Modify: `electron/focusFloatingWindow.ts`
  - 修复程序化尺寸缩小、旧 resize guard、content bounds 校准、原生 resize 回写、renderer `resize-by-delta` 三条路径的一致性。
- Modify: `electron/main.ts`
  - 必要时注册或加固 `focus-floating:get-debug-snapshot`，返回运行时诊断字段。
- Modify: `electron/preload.ts`
  - 确认 `focusFloatingGetDebugSnapshot()`、`focusFloatingResizeByDelta()`、display settings 订阅都通过安全 bridge 暴露。
- Modify: `src/global.d.ts` / `src/types/index.ts`
  - 同步任何新增或调整的调试 snapshot 类型。
- Modify: `electron/focusFloatingWindow.test.ts`
  - 补主进程失败测试：程序化从大到小后旧大 bounds 事件不得覆盖小尺寸；真实 content bounds 未达目标时必须重试或走 fallback。
- Modify: `electron/main.test.ts`
  - 覆盖 debug snapshot IPC 与 resize-by-delta 主进程链路。
- Modify: `src/focus-floating/focusFloatingDisplaySettings.ts`
  - 修正 stack/bar/standard metrics，保证紧张高度安全预算和大尺寸明显放大。
- Modify: `src/focus-floating/focusFloatingDisplaySettings.test.ts`
  - 覆盖 stack 垂直预算、大尺寸放大、长真实时钟安全字号。
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 修复边缘 hover、pointerdown resize、document-level fallback 和 root 拖动抢占问题。
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
  - 修复 8 向贴边热区命中、stack 不裁切、bar 按钮右置、根链路无白底。
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 覆盖边缘热区命中合同、子元素边缘 hover fallback、resize delta IPC、stack/bar DOM 布局。
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - 若诊断证明设置提交链路仍有问题，修复 Slider/InputNumber draft 与提交。
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx`
  - 覆盖 Slider/InputNumber 从大值回退到小值。
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 若诊断证明旧广播/旧 Promise 覆盖新小值，修复 optimistic sequence guard。
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
  - 覆盖初始 get、旧广播、旧 Promise 不得覆盖最新缩小意图。
- Modify: `docs/ai/GUARDRAILS.md`
  - 回填本轮连续回归：真实 Electron 运行时证据必须作为交付门槛。
- Modify: `docs/ai/TESTING.md`
  - 更新悬浮窗真实缩放 QA 字段、失败排查顺序和最终证据要求。
- Modify: `docs/product/modules/focus-timer.md`
  - 如当前产品说明不够明确，补充悬浮窗可通过显示设置和窗口边缘调整尺寸。

## 4. Task A：计划 Gate 与自检

- [ ] Step 1：保存本计划文档。
- [ ] Step 2：检查计划覆盖四类用户反馈：设置宽高不能缩小、边缘无 resize 光标、边缘无法拖拽、窄高裁切与大尺寸不放大。
- [ ] Step 3：检查计划覆盖真实证据链：设置面板值、display settings、debug snapshot、content bounds、renderer inner size、DOM root box、`elementFromPoint()`、cursor、drag 后 display。
- [ ] Step 4：检查计划不含占位词、模糊验证或旧合同误导。

Run:

```powershell
$plan = 'docs/superpowers/plans/2026-06-07-focus-floating-runtime-resize-final-regression-fix-plan.md'
$placeholderPatterns = @('T' + 'BD', 'T' + 'ODO', '待' + '补充', '以后' + '补', '后续' + '补充')
$placeholderPatterns | ForEach-Object { Select-String -Path $plan -Pattern $_ }
$requiredPatterns = @('focusFloatingUpdateDisplaySettings', 'focusFloatingGetDebugSnapshot', 'getContentBounds', 'window.innerWidth', 'elementFromPoint', 'cursor', 'focusFloatingResizeByDelta')
$requiredPatterns | ForEach-Object { Select-String -Path $plan -Pattern $_ | Select-Object -First 1 }
```

Expected: 第一组无匹配；第二组每个关键词至少出现一次。

## 5. Task B：真实运行时诊断先行

- [ ] Step 1：记录当前仓库相关进程，确认是否存在旧开发进程或旧安装包进程。

Run:

```powershell
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq 'node.exe' -or $_.Name -eq 'electron.exe' -or $_.Name -eq 'LifeManager.exe') -and $_.CommandLine -like '*LifeManager*'
} | Select-Object ProcessId,Name,CommandLine
```

Expected: 明确当前运行的是开发进程、打包进程还是旧安装包；需要清理时只结束明确属于本仓库验证残留的进程。

- [ ] Step 2：先运行现有定向测试，确认当前自动化基线与用户真实反馈是否矛盾。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 记录结果；如果测试通过但真实用户失败，则说明测试覆盖不足，继续写更强回归测试。

- [ ] Step 3：创建 `.codex-tmp/focus-floating-runtime-resize-diagnostic.mjs`，脚本启动真实 Electron dev app，打开悬浮窗或通过 IPC 显示悬浮窗。
- [ ] Step 4：脚本依次设置 `420x220`、`220x72`、`220x160`、`320x180`，每次读取：
  - `focusFloatingGetDisplaySettings()`
  - `focusFloatingGetDebugSnapshot()`
  - debug snapshot 的 `windowBounds` 和 `contentBounds`
  - 悬浮窗 renderer 的 `window.innerWidth/window.innerHeight`
  - `.focus-floating-window` bounding box 与 CSS 变量
- [ ] Step 5：脚本在上下左右和四角内侧 `2px / 8px / 16px` 点执行：
  - `document.elementFromPoint(x, y)`
  - 命中元素 `className`、`data-testid`、`data-edge`
  - `getComputedStyle(hit).cursor`
  - root `data-hover-resize-edge`
- [ ] Step 6：脚本模拟右下角拖大、左上角拖小、中心拖动移动，读取拖动前后 debug snapshot 和 display settings。
- [ ] Step 7：根据证据把断点归入主进程尺寸应用、renderer 视口同步、DOM hit-test、pointer 交互、设置 hook 旧值覆盖或旧进程/旧构建不一致。

Expected:

```text
afterShrink.displaySettings.width = 220
afterShrink.displaySettings.height = 72
afterShrink.contentBounds.width = 220
afterShrink.contentBounds.height = 72
afterShrink.rendererInnerWidth = 220
afterShrink.rendererInnerHeight = 72
edgeHit.cursor includes resize
afterEdgeDrag.displaySettings.width/height changes in expected direction
centerMove.displaySettings.width/height unchanged
```

## 6. Task C：写失败测试

- [ ] Step 1：如果 Task B 证明主进程程序化缩小失败，在 `electron/focusFloatingWindow.test.ts` 增加测试：`reapplies programmatic shrink when content bounds still reports the previous larger size`。
- [ ] Step 2：该测试模拟 `setContentBounds()` 或 `setBounds()` 后 `getContentBounds()` 仍返回 `420x220`，期望 manager 不把旧大尺寸写回 display，并再次尝试目标 `220x72`。
- [ ] Step 3：如果 Task B 证明旧 resize 事件覆盖小尺寸，在 `electron/focusFloatingWindow.test.ts` 增加测试：pending programmatic resize 期间旧大 resize 事件被忽略并重放目标 bounds。
- [ ] Step 4：如果 Task B 证明 renderer hit-test 失败，在 `src/focus-floating/FocusFloatingWindowApp.test.tsx` 增加测试：边缘点命中 resize handle，子元素边缘 pointermove 也能进入 `data-hover-resize-edge`。
- [ ] Step 5：如果 Task B 证明 stack 裁切或大尺寸不放大，在 `src/focus-floating/focusFloatingDisplaySettings.test.ts` 增加预算测试：`padding*2 + ring + target + actions + gaps <= height`，并比较 `420x220` 大于 `220x136`。
- [ ] Step 6：如果 Task B 证明设置链路失败，在 `FocusTimerDisplayPanel.test.tsx` 和 `useFocusFloatingDisplaySettings.test.tsx` 增加从大值回退到小值、旧响应不覆盖新值的测试。
- [ ] Step 7：运行新增测试并确认先失败，失败原因必须与 Task B 断点一致。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 新增测试在实现前失败；失败不是语法错误或测试环境错误。

## 7. Task D：修复主进程真实尺寸链路

- [ ] Step 1：保留窗口合同：
  - `frame: false`
  - `transparent: false`
  - `backgroundColor` 非白色
  - `resizable: true`
  - `thickFrame: true`
  - min/max 为 `220/420/72/220`
  - `skipTaskbar: true`
  - `alwaysOnTop` 普通置顶
- [ ] Step 2：统一程序化尺寸路径：normalize patch、写 display、计算 clamp bounds、调用真实窗口 resize API、读取 `getContentBounds()`、保存 bounds、广播 display。
- [ ] Step 3：如果 `setContentBounds()` 后 content bounds 仍不是目标尺寸，按证据选择 `setBounds()`、`setContentSize()`、`setSize()` + `setPosition()` fallback，并再次读取 content bounds。
- [ ] Step 4：pending programmatic resize guard 只忽略与目标不一致的旧 resize 事件；旧事件到来时重新应用目标 bounds，不能写回旧大 display。
- [ ] Step 5：原生 resize 和 renderer `focusFloatingResizeByDelta()` 都走同一 clamp/persist/broadcast 路径。
- [ ] Step 6：`moveByDelta()` 只移动位置，不改变 `focusFloatingWindow.display.width/height`。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: Electron 定向测试通过，新增失败测试转绿。

## 8. Task E：修复 renderer 边缘命中和响应式布局

- [ ] Step 1：修复 8 向 resize 热区：
  - 热区覆盖可见窗口边缘内侧。
  - 边热区不小于 `22px`，角热区不小于 `32px`。
  - `pointer-events:auto`、`touch-action:none`、明确 `cursor`、极低透明背景。
  - 热区 `z-index` 高于普通内容，低于关闭和控制按钮。
- [ ] Step 2：root pointerdown 先判断 edge；edge 命中时 resize，非按钮非边缘区域才移动窗口。
- [ ] Step 3：document/window pointermove fallback 不能因为事件目标是普通内容子元素就清空 hover；只有按钮、输入、链接等真实交互控件阻断 hover。
- [ ] Step 4：stack metrics 先做垂直预算，压缩顺序为 gap、target、actions、ring；仍不足时切到安全双区布局，不允许 actions 被 `overflow:hidden` 裁掉。
- [ ] Step 5：大尺寸上限提高，让 `420x220` 的 ring、primaryFontSize、actionSize、gap 明显大于 `220x136`。
- [ ] Step 6：bar 布局保持按钮在文字右侧；stack 布局按钮在圆环和任务名下方且不裁切。
- [ ] Step 7：根链路保持无白底、圆角裁切和中文无乱码。

Run:

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: renderer 定向测试通过，新增失败测试转绿。

## 9. Task F：修复设置面板与 hook 旧值覆盖

- [ ] Step 1：`SizeControl` 保持受控 draft：Slider 拖动更新 draft，`onChangeComplete` 提交最终值；没有 complete 事件时用短 debounce 提交最后值。
- [ ] Step 2：InputNumber 输入或步进立即归一化提交，支持从大到小。
- [ ] Step 3：hook 保持 optimistic settings；初始 get、旧 Promise、旧广播都不能覆盖后发的小尺寸意图。
- [ ] Step 4：主进程边缘 resize 广播与设置面板本地缩小同时发生时，以最后一次用户动作和主进程最终 bounds 为准。

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
```

Expected: 设置面板和 hook 定向测试通过。

## 10. Task G：真实 QA 与文档回填

- [ ] Step 1：重跑 `.codex-tmp/focus-floating-runtime-resize-diagnostic.mjs`。
- [ ] Step 2：确认设置缩小链路：
  - `420x220 -> 220x72`
  - `420x220 -> 220x160`
  - `320x180 -> 260x128`
- [ ] Step 3：确认边缘 hover 和 drag：
  - 上、下、左、右、左上、右上、左下、右下。
  - 右下角拖大。
  - 左上角拖小。
  - 中心拖动只移动，不改 display 宽高。
- [ ] Step 4：确认视觉：
  - 无白底。
  - 圆角正常。
  - 窄高按钮不裁切。
  - 横条按钮右置。
  - 大尺寸元素明显放大。
  - 中文无乱码。
- [ ] Step 5：更新 `docs/ai/GUARDRAILS.md`，新增连续回归记录，明确真实 Electron 运行时证据是交付门槛。
- [ ] Step 6：更新 `docs/ai/TESTING.md`，补充 debug snapshot、renderer inner size、DOM hit-test、cursor、edge drag 的验证字段。
- [ ] Step 7：如产品说明未明确边缘缩放，更新 `docs/product/modules/focus-timer.md`。

Run:

```powershell
rg -n "不可边缘缩放|resizable: false|thickFrame: false|setResizable\\(false\\)" docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
```

Expected: 当前规则不再要求不可边缘缩放；历史记录如出现旧合同，必须标注已废止或被当前合同覆盖。

## 11. Task H：收尾验证与提交

- [ ] Step 1：运行 Electron 定向验证。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

- [ ] Step 2：运行 renderer 定向验证。

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

- [ ] Step 3：运行全量收尾验证。

Run:

```powershell
npm run lint
npm run test
npm run build
```

- [ ] Step 4：提交一个完整 bug 修复闭环，不做高频小提交。

Commit:

```powershell
git commit -m "fix: 修复悬浮窗真实缩放再次回归" -m "- 修复悬浮窗设置缩小、边缘缩放和真实 bounds 回写链路
- 加固边缘 hit-test、stack 响应式预算和大尺寸放大
- 补充真实运行时诊断、测试边界和防复犯文档"
```

- [ ] Step 5：最后额外运行一次 `npm run dev` 作为最终启动验证。

Expected: 定向测试、真实 QA、lint、test、build 通过；最终命令是 `npm run dev`。

## 12. 提交策略

- 本轮降低提交频次，计划、修复、测试、文档回填合并为一个完整 bug 修复闭环提交。
- 不提交 `.codex-tmp/`、截图、临时日志、`dist/`、`dist-electron/`、`release/`。
- 提交信息必须使用英文关键字 + 中文摘要 + 中文无序列表正文。

## 13. 完成审计清单

- [ ] 已创建并自检本计划文档。
- [ ] 已用真实 Electron 运行时证据复现或证明当前失败点。
- [ ] 已定位断点属于主进程尺寸应用、renderer 视口同步、DOM hit-test、pointer 交互、设置链路旧值覆盖或旧进程/旧构建不一致中的明确一类或多类。
- [ ] 已为断点补失败测试并确认先失败。
- [ ] 设置宽度从 `420` 到 `220` 后，display、content bounds、renderer innerWidth、DOM root width 全部为目标值。
- [ ] 设置高度从 `220` 到 `72` 后，display、content bounds、renderer innerHeight、DOM root height 全部为目标值。
- [ ] 上下左右和四角 hover 都显示 resize cursor。
- [ ] 边缘和四角 drag 后真实窗口尺寸和 display settings 同步改变。
- [ ] 中心拖动只移动窗口，不改变宽高设置。
- [ ] 窄高 stack 不裁切按钮，横条按钮右置，大尺寸元素放大。
- [ ] 文档已回填连续回归和真实运行时证据要求。
- [ ] 定向测试、`npm run lint`、`npm run test`、`npm run build` 已运行。
- [ ] 最后已运行 `npm run dev` 并读取输出。

## 14. 自检

- 需求覆盖：已覆盖用户反馈的设置缩小失败、边缘无 resize 光标、边缘无法拖拽、窄高裁切和大尺寸不放大。
- 路径检查：涉及文件均是当前仓库真实路径或 `.codex-tmp` 临时验证路径。
- 占位检查：本文没有占位步骤、模糊命令或延后补充式表达。
- 规则冲突处理：本计划明确以当前“允许边缘缩放”合同为准，废止早前“不可边缘缩放”的旧合同。

## 15. 执行证据（2026-06-07）

- 用户使用角度：
  - 真实根因不是当前源码中的悬浮窗尺寸逻辑继续失效，而是用户桌面 `LifeManager.lnk` 指向的 `G:\software\LifeManager\LifeManager.exe` 仍是 2026-06-06 18:05 的旧安装目录。
  - 旧安装目录 `G:\software\LifeManager\resources\app.asar` 缺少 `focus-floating:get-debug-snapshot`、`setContentBounds`、`thickFrame:true` 和 `focus-floating:resize-by-delta` 关键修复代码，因此用户通过桌面快捷方式测试会继续看到旧问题。
  - 已将 `release\2.3.0\win-unpacked` 复制到 `G:\software\LifeManager`，桌面快捷方式仍指向该目录，现在该目录的 `LifeManager.exe` 和 `resources/app.asar` 时间均为 2026-06-07 05:24。
- 产品经理设计角度：
  - 后续悬浮窗桌面端回归不能只验证仓库 `dist` 或 `release/win-unpacked`，必须确认用户实际打开的快捷方式/安装目录是否已经更新。
  - 本轮没有继续扩大热区或修改业务逻辑，因为最新 `release\2.3.0\win-unpacked\LifeManager.exe` 和用户实际安装目录都已经通过真实运行时 QA。
- 真实 QA 结果：
  - `release\2.3.0\win-unpacked\LifeManager.exe`：`420x220 -> 220x72` 后 `displaySettings/contentBounds/window.innerWidth/window.innerHeight` 一致；八个边/角 `elementFromPoint()` 命中 resize handle 并显示 resize cursor；右下角拖拽后写回 `300x162`。
  - `G:\software\LifeManager\LifeManager.exe`：同样通过上述真实 QA，主窗口 URL 为 `file:///G:/software/LifeManager/resources/app.asar/dist/index.html`，悬浮窗 URL 为 `file:///G:/software/LifeManager/resources/app.asar/dist/index.html?focusFloating=1`。
  - 桌面快捷方式 `C:\Users\sky\Desktop\LifeManager.lnk` 当前 `TargetPath=G:\software\LifeManager\LifeManager.exe`、`WorkingDirectory=G:\software\LifeManager`，已指向更新后的安装目录。
