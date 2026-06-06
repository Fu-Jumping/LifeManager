# 专注悬浮窗真实缩放链路恢复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:systematic-debugging, superpowers:test-driven-development, electron-development, build-web-apps:frontend-testing-debugging, and superpowers:verification-before-completion to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 彻底修复专注悬浮窗在真实 Electron 环境中宽高不能缩小、边缘/四角不能拖拽缩放、窄高布局按钮裁切和大尺寸内容不放大的回归。

**Architecture:** `focusFloatingWindow.display.width/height` 仍是设备本地尺寸偏好 source of truth；真实 `BrowserWindow.getBounds()` 是窗口当前尺寸证据；renderer 根据广播后的宽高计算响应式 metrics。设置面板、原生窗口 resize、renderer 贴边 resize 热区三条入口最终都进入主进程统一归一化、`setBounds`、持久化和广播链路。

**Tech Stack:** Electron 40 `BrowserWindow`、IPC/preload、React 19、TypeScript 5.9、Vitest、Playwright/Electron 真实交互 QA、现有 AntD/Lucide/CSS。

---

## 1. 本轮问题与合同

- 用户使用角度：
  - 在显示设置里把宽度或高度从大值调小，真实悬浮窗必须立即变小，并且设置面板数值不能被旧大值弹回。
  - 鼠标移动到悬浮窗上下左右边缘和四角时，必须出现可缩放光标；拖动后真实窗口尺寸变化。
  - `220x136`、`220x160` 这类窄高三行布局下，底部两个按钮不能被裁切。
  - `320x180`、`420x220` 等大尺寸下，圆环、时间、按钮、间距必须比小尺寸明显放大。
- 产品经理设计角度：
  - 本轮确认采用“允许边缘缩放”的新合同，废止上一轮“不可边缘缩放”的旧合同。
  - 尺寸范围固定为宽 `220..420`、高 `72..220`。
  - `focusFloatingWindow.bounds` 只负责位置和真实 bounds 保存；可调尺寸偏好归 `focusFloatingWindow.display.width/height`。
  - 原生 resize 是首选能力；renderer 贴边 resize 热区是 frameless Windows hit-test 不稳定时的兜底，不独立计算最终尺寸。

## 2. 根因调查假设

- 假设 A：`BrowserWindow` 当前虽然配置 `resizable: true`，但 frameless Windows 的原生边缘命中不可靠，用户实际鼠标位置没有进入可 resize 非客户区。
- 假设 B：renderer 贴边热区完全透明且热区过窄，或者被根节点拖动、按钮层级、圆角裁切、窗口缩放后视口尺寸差异影响，导致鼠标在可见边缘无法稳定命中。
- 假设 C：设置面板提交小尺寸后，主进程 `setBounds` 被调用但真实窗口没有同步变小，或后续旧 `resize` 事件把 `display.width/height` 写回大值。
- 假设 D：renderer 使用 `focusFloatingWindow.display` 宽高计算布局，但真实窗口 `innerWidth/innerHeight` 与 display 宽高不一致，导致界面看似没有响应式变化。
- 假设 E：stack metrics 的垂直预算只在纯函数里成立，CSS 实际行高、关闭按钮、热区或根 padding 叠加后仍会裁切底部 actions。

## 3. 涉及文件与职责

- Modify: `docs/superpowers/plans/2026-06-07-focus-floating-real-resize-recovery-plan.md`
  - 记录本轮真实回归修复的原子步骤、测试、验证和提交策略。
- Modify: `electron/focusFloatingWindow.ts`
  - 修复设置面板缩小、原生 resize、renderer resize-by-delta 三条路径的真实 bounds 应用和回写。
  - 必要时新增只在开发/测试可用的诊断快照内部方法，验证 `getBounds()` 与 display 设置一致。
- Modify: `electron/focusFloatingWindow.test.ts`
  - 增加小尺寸程序化设置后旧 resize 事件不得覆盖、`setBounds` 失败/延迟场景、真实 bounds 与 display 一致性测试。
- Modify: `electron/main.test.ts`
  - 覆盖 IPC 更新尺寸、resize-by-delta 和 display-settings 广播的一致性。
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 加固贴边 resize 热区的 pointer 入口，确保 edge drag 不被整卡拖动抢占。
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
  - 加大热区命中面积，给热区极低透明背景和明确 `pointer-events/touch-action/cursor`。
  - 修复 stack/bar/standard 的实际 CSS 布局预算与视觉缩放。
- Modify: `src/focus-floating/focusFloatingDisplaySettings.ts`
  - 调整 metrics，让 stack 在高度紧张时先安全降级或压缩预算，大尺寸时明显放大。
- Modify: `src/focus-floating/focusFloatingDisplaySettings.test.ts`
  - 覆盖垂直预算、大尺寸缩放、长时钟安全字号。
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 覆盖热区可命中 CSS 合同、edge drag IPC、layout CSS 不裁切合同。
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - 修复宽高 Slider/InputNumber 的受控 draft、回退和提交节流。
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 修复旧广播或旧 Promise 返回覆盖最新小尺寸意图的风险。
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx`
  - 覆盖 Slider 从大值回退到小值、InputNumber 减小、只触发 `onChange` 的 fallback。
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
  - 覆盖先大后小、旧广播/旧 Promise 不得覆盖最新小值。
- Modify: `docs/ai/GUARDRAILS.md`
  - 回填本轮“上一轮参数/单测通过但真实交互失败”的踩坑记录。
- Modify: `docs/ai/TESTING.md`
  - 更新悬浮窗真实 QA：必须验证 cursor、bounds、设置面板值和 DOM bounding box。
- Modify: `docs/product/modules/focus-timer.md`
  - 更新悬浮窗尺寸交互说明。

## 4. Task A：计划 Gate 与自检

- [ ] Step 1：创建本计划文档。
- [ ] Step 2：检查本计划覆盖用户反馈的四类问题：宽高不能缩小、边缘不能缩放、三行按钮裁切、大尺寸不放大。
- [ ] Step 3：检查本计划不含占位或旧合同误导。

Run:

```powershell
$plan = 'docs/superpowers/plans/2026-06-07-focus-floating-real-resize-recovery-plan.md'
$placeholderPatterns = @('T' + 'BD', 'T' + 'ODO', '待' + '补充', '后续' + '补充')
$placeholderPatterns | ForEach-Object { Select-String -Path $plan -Pattern $_ }
$oldContractPatterns = @('不可' + '边缘缩放', 'resizable: ' + 'false', 'thickFrame: ' + 'false', 'setResizable(' + 'false' + ')')
$oldContractPatterns | ForEach-Object { Select-String -Path $plan -Pattern $_ }
```

Expected: 第一条无匹配；第二条如搜索到旧合同词，必须明确标注为废止记录。

## 5. Task B：真实链路诊断

- [ ] Step 1：运行现有定向测试，记录当前自动化是否已覆盖但仍与真实行为矛盾。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

- [ ] Step 2：启动真实 Electron dev，打开悬浮窗，记录：
  - 调整设置宽高时 `focusFloatingWindow.display` 是否变化。
  - `BrowserWindow.getBounds()` 是否变化。
  - 悬浮窗 renderer 的 `window.innerWidth/innerHeight` 是否变化。
  - `.focus-floating-window__resize-handle--se` 的 `getBoundingClientRect()`、`cursor`、`pointer-events`、`z-index`。
- [ ] Step 3：用 Playwright 或 Electron devtools protocol 执行命中测试：
  - 取悬浮窗窗口尺寸。
  - 在边缘内侧 2px、6px、12px 位置取 `document.elementFromPoint()`。
  - 期望返回对应 resize handle，而不是根节点或按钮。
- [ ] Step 4：形成单一根因结论，再进入实现。

## 6. Task C：写失败测试

- [ ] Step 1：在 `electron/focusFloatingWindow.test.ts` 增加“程序化从 `420x220` 缩到 `220x72` 后，即使收到旧 `420x220` resize 事件，也保持小尺寸并再次尝试 `setBounds`”测试。
- [ ] Step 2：在 `electron/focusFloatingWindow.test.ts` 增加“窗口 getBounds 已缩小但 display 广播缺失时，必须广播最新小尺寸到主窗口和悬浮窗”测试。
- [ ] Step 3：在 `FocusFloatingWindowApp.test.tsx` 增加热区 CSS 合同测试：
  - 每条边热区宽/高不小于 `14px`。
  - 四角热区不小于 `22px`。
  - 热区有 `pointer-events: auto`、`touch-action: none`、非零透明背景。
  - action/close 按钮 z-index 高于热区。
- [ ] Step 4：在 `focusFloatingDisplaySettings.test.ts` 增加 `220x136` stack 预算测试，断言 `padding*2 + ring + target + actions + gaps <= height`。
- [ ] Step 5：在 `focusFloatingDisplaySettings.test.ts` 增加 `420x220` 与 `220x136` 对比，断言 `ringSize`、`primaryFontSize`、`actionSize`、`gap` 全部增大。
- [ ] Step 6：在 `FocusTimerDisplayPanel.test.tsx` 和 `useFocusFloatingDisplaySettings.test.tsx` 增加从大值回退到小值的测试。
- [ ] Step 7：运行定向测试并确认新增测试先失败，失败原因与本轮根因相关。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 新增测试在修复前失败，失败点与热区命中、尺寸回写或布局预算相关。

## 7. Task D：修复主进程尺寸一致性

- [ ] Step 1：确认 `BrowserWindow` 创建参数保持：
  - `resizable: true`
  - `minWidth: 220`
  - `maxWidth: 420`
  - `minHeight: 72`
  - `maxHeight: 220`
  - `frame: false`
  - `transparent: false`
  - 非白色 `backgroundColor`
  - `thickFrame: true`
- [ ] Step 2：把程序化尺寸应用封装成单一路径：
  - normalize patch。
  - 写入 display。
  - 计算 clamp 后 bounds。
  - 调用 `setBounds`。
  - 保存 bounds。
  - 广播 display。
- [ ] Step 3：调整 programmatic resize guard：
  - 只忽略与目标尺寸不同的旧 resize 事件。
  - 旧事件到来时再次 `setBounds(target)`。
  - 不能把旧大尺寸写回 display。
  - guard 过期后允许真实用户 resize 写回。
- [ ] Step 4：确保 `resizeByDelta` 支持八方向，西/北边缩放保持对侧边不动。
- [ ] Step 5：确保 move path 使用当前真实窗口尺寸移动，不把移动误写为 display resize。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: Electron 定向测试通过。

## 8. Task E：修复 renderer 热区与响应式布局

- [ ] Step 1：把 resize handle 改为稳定命中层：
  - 边热区 `14px..18px`。
  - 角热区 `22px..26px`。
  - `pointer-events: auto`。
  - `touch-action: none`。
  - `background: rgba(0, 0, 0, 0.01)`。
  - `z-index` 高于普通内容，低于关闭与控制按钮。
- [ ] Step 2：确保根节点拖动不会抢占 resize handle：
  - `isInteractiveWindowTarget` 包含 resize handle。
  - resize pointerdown `stopPropagation()`。
  - active resize 时根 cursor 与 `html/body` cursor 同步。
- [ ] Step 3：重算 stack metrics：
  - 先计算 padding、target、actions、gap。
  - 用剩余高度推导 ring。
  - 高度不足时依次压缩 gap、target、actions、ring。
  - 仍不足时切到更安全的 standard/bar 紧凑双区布局。
- [ ] Step 4：提高大尺寸上限：
  - `420x220` 的 ring、主时间、按钮、gap 明显大于 `220x136`。
  - 长真实时钟按 `primaryMaxWidth` 安全收缩，不裁切。
- [ ] Step 5：修复 CSS：
  - `stack` 使用显式 `grid-template-rows` 和内容尺寸变量。
  - `bar` actions 固定在文字区域右侧。
  - 根链路保持无白底、圆角和 `overflow:hidden`。

Run:

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: renderer 定向测试通过。

## 9. Task F：修复设置面板宽高回退

- [ ] Step 1：确认 `SizeControl` 的 Slider 拖动只更新 draft；`onChangeComplete` 提交最终值。
- [ ] Step 2：保留无 `onChangeComplete` 环境的 180ms fallback，但 fallback 不得覆盖用户后续反向拖动。
- [ ] Step 3：InputNumber 输入或步进立即归一化提交，支持从大到小。
- [ ] Step 4：hook 保持 optimistic settings；旧 Promise 或旧广播命中 stale guard 时不覆盖当前小尺寸。

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
```

Expected: 设置面板定向测试通过。

## 10. Task G：文档同步

- [ ] Step 1：在 `docs/ai/GUARDRAILS.md` 新增本轮踩坑记录：
  - 单测/参数通过不能替代真实 resize cursor、bounds 和 DOM hit-test 验证。
  - 当前合同为允许边缘缩放，必须受 min/max 限制并写回本地 display 设置。
- [ ] Step 2：更新 `docs/ai/TESTING.md`：
  - 悬浮窗尺寸 QA 必须检查真实窗口边缘/四角 cursor、真实 bounds 变化、设置面板值同步、DOM bounding box。
- [ ] Step 3：更新 `docs/product/modules/focus-timer.md`：
  - 悬浮窗可通过显示设置和窗口边缘调整尺寸。
  - 尺寸范围仍为宽 `220..420`、高 `72..220`。

Run:

```powershell
rg -n "不可边缘缩放|不可缩放|resizable: false|thickFrame: false|setResizable\\(false\\)" docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
```

Expected: 不存在当前规则仍要求不可边缘缩放；历史踩坑如保留，必须明确标注已废止。

## 11. Task H：真实 QA 与收尾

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
  - 设置 `420x220` 后再设置 `220x72`，确认真实窗口减小。
  - 鼠标移动到上下左右边缘和四角，确认出现 resize 光标。
  - 拖动右下角，确认真实窗口尺寸变化并写回 `focusFloatingWindow.display`。
  - 拖动内容区中心，确认只移动窗口，不改变宽高设置。
  - 覆盖 `220x96`、`220x136`、`220x160`、`260x128`、`320x72`、`320x180`、`420x220`。
  - 检查无白底、圆角正常、bar 按钮右置、stack 按钮不裁切、大尺寸元素放大、中文无乱码。
- [ ] Step 4：运行收尾命令，最后一次命令必须是 `npm run dev`。

```powershell
npm run lint
npm run test
npm run build
npm run dev
```

Expected: 定向测试、`lint/test/build` 通过；最终 `npm run dev` 启动到可测试状态。

## 12. 提交策略

- 本轮降低提交频率，计划文档与完整修复可合并为一个完整 bug 修复闭环提交。
- 不提交 `.codex-tmp/`。
- 提交标题使用：`fix: 修复悬浮窗真实缩放链路`
- 提交正文使用中文无序列表：

```powershell
git commit -m "fix: 修复悬浮窗真实缩放链路" -m "- 修复悬浮窗设置宽高缩小、边缘缩放和真实 bounds 回写
- 加固贴边 resize 热区、stack 响应式预算和大尺寸缩放
- 更新 FocusTimer 悬浮窗测试边界、产品说明和防复犯台账"
```

## 13. 验收清单

- [ ] 设置面板宽度可从 `420` 降到 `220`，真实悬浮窗同步变窄。
- [ ] 设置面板高度可从 `220` 降到 `72`，真实悬浮窗同步变矮。
- [ ] 鼠标在上下左右边缘和四角出现 resize 光标。
- [ ] 拖动边缘和四角能改变真实窗口尺寸。
- [ ] 边缘 resize 后 display 设置和设置面板数值同步更新。
- [ ] 尺寸始终限制在宽 `220..420`、高 `72..220`。
- [ ] `220x136`、`220x160` stack 布局按钮不裁切。
- [ ] `420x220` 下圆环、主时间、按钮和间距明显放大。
- [ ] `320x72` 横条布局按钮在文字右侧。
- [ ] 长真实时钟、12 小时制、显示秒数、双显模式不裁切。
- [ ] 悬浮窗无白底，圆角正常。
- [ ] 内容区拖动只移动窗口，不改变 display 宽高。
- [ ] 文档不再把不可边缘缩放作为当前规则。
- [ ] 定向测试、`npm run lint`、`npm run test`、`npm run build`、最终 `npm run dev` 已运行并记录结果。

## 14. 自检

- 需求覆盖：已覆盖用户本轮和交接摘要中的宽高不能缩小、边缘不能缩放、三行按钮裁切、大尺寸不放大。
- 路径检查：涉及文件均是当前仓库真实路径。
- 占位检查：本文没有占位步骤或延后补充式验证。
- 规则冲突处理：本计划明确以用户最新“允许边缘缩放”合同为准，废止上一轮“不可边缘缩放”旧合同。
