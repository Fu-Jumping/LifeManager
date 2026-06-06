# 专注悬浮窗真实缩放运行时闭环修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:systematic-debugging, superpowers:test-driven-development, electron-development, build-web-apps:frontend-testing-debugging, and superpowers:verification-before-completion to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 彻底修复专注悬浮窗在真实运行时“设置中减小宽高不生效”和“鼠标移到悬浮窗边缘没有缩放光标、无法拖拽缩放”的连续回归。

**Architecture:** `focusFloatingWindow.display.width/height` 继续作为设备本地尺寸偏好 source of truth；真实 `focusFloatingGetDebugSnapshot().contentBounds` 和悬浮窗 renderer `window.innerWidth/innerHeight` 作为内容区尺寸运行时证据，`BrowserWindow.getBounds()` 只作为 Windows 外框 / DPI 漂移辅助字段。主进程负责尺寸归一化、bounds clamp、持久化和广播；renderer 只负责边缘命中、光标反馈和发送 `edge + delta`，不得自行决定最终窗口尺寸。

**Tech Stack:** Electron 40 `BrowserWindow` / IPC / preload、React 19、TypeScript 5.9、Vitest、Playwright Electron runtime QA、现有 AntD/Lucide/CSS。

---

## 1. 本轮复现目标与验收标准

- 用户使用角度：
  - 在显示设置中把悬浮窗宽度从 `420` 改到 `220`，真实悬浮窗必须变窄，主窗口设置值、主进程 display 设置、`contentBounds.width` 和 renderer `window.innerWidth` 必须一致。
  - 在显示设置中把悬浮窗高度从 `220` 改到 `72`，真实悬浮窗必须变矮，主窗口设置值、主进程 display 设置、`contentBounds.height` 和 renderer `window.innerHeight` 必须一致。
  - 鼠标在悬浮窗上下左右边缘和四角内侧移动时，必须显示对应 resize 光标。
  - 拖动悬浮窗边缘或四角时，窗口尺寸必须变化并写回 `focusFloatingWindow.display`。
- 产品经理设计角度：
  - 当前产品合同是“允许边缘缩放”，尺寸范围仍固定为宽 `220..420`、高 `72..220`。
  - 不接受只通过单元测试、CSS 文本断言或模拟 `resize` 事件证明完成；必须有真实 Electron 运行时证据。
  - 若 Windows 原生 frameless resize 命中不稳定，renderer 热区必须提供可见光标和可拖动兜底。

## 2. 当前可疑根因

- 假设 A：`BrowserWindow.setBounds()` 在真实窗口上被调用但没有改变实际 bounds，或者随后旧 `resize` 事件把大尺寸写回。
- 假设 B：主窗口显示设置调用了 `focusFloatingUpdateDisplaySettings`，但 renderer hook 的初始读取、旧 Promise 或旧广播覆盖了新的小尺寸。
- 假设 C：悬浮窗 renderer 收到新的 display 设置，但真实 `window.innerWidth/innerHeight` 没变化，导致用户看到窗口没有缩小。
- 假设 D：边缘 resize handle 已渲染，但 z-index、圆角裁切、窗口外层命中或 `pointer-events` 让真实鼠标无法命中；根节点 fallback 也没有收到 pointermove。
- 假设 E：只在 renderer viewport 内做热区不能满足“窗口边缘”心智，必须把热区做成覆盖整窗且独立于内容层的命中层，并在真实 QA 中验证 `elementFromPoint` 与 cursor。

## 3. 涉及文件与职责

- Create: `docs/superpowers/plans/2026-06-07-focus-floating-runtime-resize-proof-fix-plan.md`
  - 记录本轮连续回归的根因排查、修复步骤、验证证据和提交策略。
- Modify: `electron/focusFloatingWindow.ts`
  - 增加运行时诊断快照能力。
  - 强化程序化缩小时的真实 bounds 应用、旧 resize guard 和显示设置广播。
  - 若真实 `setBounds` 未立即生效，追加 `setSize` / `setContentSize` fallback 并记录最终 bounds。
- Modify: `electron/preload.ts`
  - 暴露仅用于开发和自动化验证的诊断 API，例如 `focusFloatingGetDebugSnapshot()`。
- Modify: `electron/main.ts`
  - 注册诊断 IPC handler，返回当前 floating display、窗口 bounds、visible、destroyed、renderer URL。
- Modify: `src/global.d.ts`
  - 为诊断 API 增加类型声明。
- Modify: `electron/focusFloatingWindow.test.ts`
  - 覆盖程序化从大到小后真实 bounds 仍为旧大值时的二次应用和不回写旧尺寸。
  - 覆盖 debug snapshot 返回 display 与 bounds。
- Modify: `electron/main.test.ts`
  - 覆盖诊断 IPC 注册，并验证设置更新后广播和 debug snapshot 同步。
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 将 resize hit-test 层与普通内容交互解耦，确保根节点和热区都能稳定进入 resize 状态。
  - 在需要时改用 document-level pointermove 捕获 hover 光标，避免事件只落在子元素时根节点 fallback 不运行。
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
  - 扩大边缘热区到更可靠的命中尺寸，确保边缘层位于内容之上但低于按钮。
  - 若透明度过低在真实 Electron 中仍不可稳定命中，改为可命中但视觉不可感知的 inset outline / background 方案。
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 覆盖子元素事件目标在边缘时仍显示 resize 光标。
  - 覆盖 document-level hover fallback 和 resize-by-delta 发送。
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 防止初始 get 或旧广播覆盖用户后发出的缩小意图。
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
  - 覆盖“初始 get 返回旧大值晚于本地缩小意图”的回归。
- Modify: `docs/ai/GUARDRAILS.md`
  - 回填本轮连续回归：必须验证真实 runtime debug snapshot，不得以启动成功或单测通过替代。
- Modify: `docs/ai/TESTING.md`
  - 增加悬浮窗真实缩放 QA 命令和诊断字段要求。
- Modify: `docs/product/modules/focus-timer.md`
  - 如交互合同没有变化，仅确认边缘缩放说明仍准确；若新增用户可感知诊断能力不展示给用户，则不写产品能力。

## 4. Task A：计划 Gate 与自检

- [ ] Step 1：保存本计划文档。
- [ ] Step 2：检查计划覆盖用户反馈的两个显性问题：设置减小宽高不生效、鼠标移到边缘无缩放状态。
- [ ] Step 3：检查计划覆盖真实证据链：主窗口设置值、main display、contentBounds、renderer inner size、DOM hit-test、cursor、IPC delta；windowBounds 只用于观察外框漂移。
- [ ] Step 4：检查计划不含占位词和已废止合同。

Run:

```powershell
$plan = 'docs/superpowers/plans/2026-06-07-focus-floating-runtime-resize-proof-fix-plan.md'
$placeholderPatterns = @('T' + 'BD', 'T' + 'ODO', '待' + '补充', '后续' + '补充', '以后' + '补')
$placeholderPatterns | ForEach-Object { Select-String -Path $plan -Pattern $_ }
$requiredPatterns = @('contentBounds', 'window.innerWidth', 'elementFromPoint', 'focusFloatingGetDebugSnapshot', 'focus-floating:resize-by-delta')
$requiredPatterns | ForEach-Object { Select-String -Path $plan -Pattern $_ }
```

Expected: 第一组无匹配；第二组每个关键词至少出现一次。

## 5. Task B：真实链路诊断先行

- [ ] Step 1：运行现有定向测试确认当前自动化基线。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
npx vitest run src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 记录通过或失败结果；如果通过，说明当前测试覆盖不足，继续写更强回归测试。

- [ ] Step 2：在 `.codex-tmp/` 写一次性 Playwright Electron 诊断脚本，不提交该脚本。
- [ ] Step 3：脚本启动真实 Electron dev app，打开主窗口专注页并显示悬浮窗。
- [ ] Step 4：脚本调用设置 IPC 从 `420x220` 缩到 `220x72`，读取：
  - `focusFloatingGetDisplaySettings()`
  - `focusFloatingGetDebugSnapshot()`
  - `focusFloatingGetDebugSnapshot().contentBounds`
  - 悬浮窗 renderer `window.innerWidth/innerHeight`
  - 悬浮窗 renderer `.focus-floating-window` bounding box
- [ ] Step 5：脚本在悬浮窗 `2px / 8px / 14px / 20px` 边缘点执行 `document.elementFromPoint()`、`getComputedStyle(...).cursor` 和 pointer drag，读取 `focusFloatingGetDebugSnapshot()`。
- [ ] Step 6：把证据写入临时日志；根据证据确定单一修复方向。

Expected:

```text
afterShrink.display.width = 220
afterShrink.contentBounds.width = 220
afterShrink.rendererInnerWidth = 220
edgeHit.cursor includes resize
afterDrag.contentBounds.width != beforeDrag.contentBounds.width
```

## 6. Task C：写失败测试

- [ ] Step 1：在 `electron/focusFloatingWindow.test.ts` 增加测试：`reapplies programmatic shrink when the real window reports the previous larger bounds immediately after setBounds`。
- [ ] Step 2：测试构造 `setBounds` 首次调用不改变 mock bounds，触发 `resize` 后断言 manager 不把 `420x220` 写回 display，并再次尝试应用 `220x72`。
- [ ] Step 3：在 `electron/focusFloatingWindow.test.ts` 增加测试：`returns a debug snapshot with display settings and current window bounds`。
- [ ] Step 4：在 `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx` 增加测试：初始 `focusFloatingGetDisplaySettings()` 延迟返回旧 `420x220`，期间用户设置 `220x72`，最终 hook 仍保持 `220x72`。
- [ ] Step 5：在 `src/focus-floating/FocusFloatingWindowApp.test.tsx` 增加测试：当 pointermove 事件目标是 `.focus-floating-window__content` 且坐标在右下边缘内时，root 仍进入 `data-hover-resize-edge="se"`。
- [ ] Step 6：运行新增测试并确认先失败，失败原因分别对应当前真实问题。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
npx vitest run src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 新增测试在实现前失败，且不是测试语法错误。

## 7. Task D：修复主进程尺寸应用与诊断

- [ ] Step 1：为 `FocusFloatingWindowManager` 增加 `getDebugSnapshot()`，返回：

```ts
{
  displaySettings,
  windowBounds,
  contentBounds,
  visible,
  destroyed,
  pendingProgrammaticResize,
  url
}
```

- [ ] Step 2：`applyBounds()` 在 `setBounds(nextBounds)` 后立即读取 `getBounds()`；如果真实 bounds 没有达到目标宽高，则再次调用 `setSize(width,height)` 和 `setPosition(x,y)`。
- [ ] Step 3：`persistResizedWindowState()` 遇到 pending shrink 且真实 bounds 仍是旧大值时，不写 display，重新应用 pending bounds 并广播当前小 display。
- [ ] Step 4：`updateDisplaySettings()` 在写入 display 后先广播 optimistic 小尺寸，再应用窗口 bounds，避免主窗口和悬浮窗 UI 留在旧大值。
- [ ] Step 5：在 `preload.ts`、`main.ts`、`global.d.ts` 暴露 `focusFloatingGetDebugSnapshot()`，仅返回诊断数据，不提供写能力。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: Electron 定向测试通过。

## 8. Task E：修复 renderer 边缘命中与光标

- [ ] Step 1：把边缘 hover 检测从只依赖 root `onPointerMove` 改为 document-level `pointermove` fallback：
  - 找到 `.focus-floating-window` root。
  - 忽略按钮、输入、链接等交互控件。
  - 用 `clientX/clientY` 和 root bounding box 计算 edge。
  - 只在 pointer 未按下且鼠标位于 root 内时设置 hover edge。
- [ ] Step 2：`handleWindowMovePointerDown` 继续保留根节点 pointerdown resize fallback。
- [ ] Step 3：热区 CSS 调整为更明确的命中层：
  - 边热区不小于 `18px`。
  - 角热区不小于 `28px`。
  - `z-index` 低于 `.focus-floating-window__icon-button`，高于内容和装饰。
  - `pointer-events:auto`、`touch-action:none`、极低透明背景。
- [ ] Step 4：确保 content 子元素不因为事件目标是 content 而取消边缘 hover；只有按钮和真实交互控件取消。

Run:

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 悬浮窗 renderer 测试通过。

## 9. Task F：修复设置 hook 的旧值覆盖

- [ ] Step 1：给初始 load 增加序号保护；如果用户已经发起过本地 update，则延迟返回的初始设置不得覆盖当前 optimistic 设置。
- [ ] Step 2：把 `setSize(width,height)` 用于同时缩小宽高时的单次 IPC，避免宽高分两次提交被中间广播打断。
- [ ] Step 3：设置面板保持 Slider draft，但在宽高都已改变的场景中仍能分别回退。

Run:

```powershell
npx vitest run src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx --reporter=verbose
```

Expected: 设置 hook 和显示面板测试通过。

## 10. Task G：真实 Electron QA

- [ ] Step 1：运行 `.codex-tmp/` Playwright Electron 诊断脚本。
- [ ] Step 2：验证设置缩小链路：
  - `420x220 -> 220x72`
  - `420x220 -> 260x128`
  - `320x180 -> 220x160`
- [ ] Step 3：验证边缘命中链路：
  - 上、下、左、右、左上、右上、左下、右下。
  - 每个点检查 cursor 和 `elementFromPoint()`。
- [ ] Step 4：验证拖拽缩放链路：
  - 右下角增大。
  - 左上角减小。
  - 中心区域拖动只移动，不改 display width/height。
- [ ] Step 5：验证中文无乱码、圆角无白底、按钮不被裁切。

Expected: 诊断日志中的 display、bounds、renderer inner size、DOM root box 一致；边缘 cursor 为 resize；拖动后 bounds 和 display 同步变化。

## 11. Task H：文档、验证与提交

- [ ] Step 1：更新 `docs/ai/GUARDRAILS.md`，记录本轮连续回归的真实证据要求。
- [ ] Step 2：更新 `docs/ai/TESTING.md`，补充 `focusFloatingGetDebugSnapshot()` 和真实 QA 字段。
- [ ] Step 3：如 `docs/product/modules/focus-timer.md` 当前说明仍准确，只确认不改；如果用户可感知行为发生变化，再补说明。
- [ ] Step 4：运行定向验证。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
npx vitest run src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

- [ ] Step 5：运行收尾验证。

Run:

```powershell
npm run lint
npm run test
npm run build
```

- [ ] Step 6：提交完整 bug 修复闭环，提交格式：

```text
fix: 修复悬浮窗真实缩放闭环

- 增加悬浮窗运行时诊断证据并修复程序化缩小回退
- 修复边缘和子元素命中场景下的缩放光标与拖拽缩放
- 补充连续回归计划、测试规则和防复犯台账
```

- [ ] Step 7：最后额外运行一次 `npm run dev` 作为最终启动验证。

Expected: lint/test/build/dev 全部退出码为 `0`；`npm run dev` 必须是最终验证命令。

## 12. 提交策略

- 本轮降低提交频次，只做一个完整 bug 修复闭环提交。
- 计划文档、测试、代码、文档回填合并在同一个提交内，避免再次出现计划与实现分裂。
- 不提交 `.codex-tmp/` 诊断脚本、截图、临时日志或构建产物。

## 13. 完成审计清单

- [ ] 计划文档已创建并通过自检。
- [ ] 设置缩小宽度有真实证据：display、contentBounds、renderer innerWidth、DOM root width 均为目标值；windowBounds 允许 Windows 外框 / DPI 级别漂移。
- [ ] 设置缩小高度有真实证据：display、contentBounds、renderer innerHeight、DOM root height 均为目标值；windowBounds 允许 Windows 外框 / DPI 级别漂移。
- [ ] 边缘 hover 有真实证据：上下左右和四角 cursor 均为 resize。
- [ ] 边缘 drag 有真实证据：拖动后 bounds 和 display 同步变化。
- [ ] 中心拖动不改变 width/height。
- [ ] 单元测试覆盖旧值覆盖、真实 bounds 未立即生效、子元素边缘 hover。
- [ ] 文档回填连续回归原因和防复犯检查项。
- [ ] `npm run lint`、`npm run test`、`npm run build`、最后 `npm run dev` 均已运行并读取输出。
