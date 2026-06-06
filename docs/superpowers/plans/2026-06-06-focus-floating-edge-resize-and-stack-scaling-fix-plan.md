# 专注悬浮窗边缘缩放与响应式放大修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复专注悬浮窗窄高三行布局按钮裁切、大尺寸元素不随窗口放大、以及窗口边缘不能拖拽调整大小的问题。

**Architecture:** 专注会话状态继续由主进程 `focusSessionRuntime` 负责；悬浮窗尺寸继续作为设备本地偏好保存在 `focusFloatingWindow.display`。本轮产品合同改为允许用户拖动悬浮窗边缘 resize，但后续真实 Windows 验证证明透明无边框 `BrowserWindow` 原生 resize 会接管内容区拖动并造成宽高漂移；最终实现合同改为 `BrowserWindow` 本体保持 `resizable: false` / `thickFrame: false`，由 renderer 自定义八向 handle 发送 resize IPC，主进程负责限制尺寸、更新窗口 bounds、写回本地设置；renderer 负责用真实宽高生成不裁切、可放大的布局 metrics。

**Tech Stack:** Electron 40 `BrowserWindow`、React 19、TypeScript 5.9、Vitest、Playwright fallback 视觉 QA、现有 AntD/Lucide/CSS。

---

## 1. 根因与决策

- 用户最新确认“允许边缘缩放”，覆盖上一轮“桌面边缘不可缩放”的旧合同。
- 早期根因判断认为主进程 `resizable: false`、`thickFrame: false`、`setResizable(false)` 会直接导致边缘无法 resize；执行中进一步验证后确认，透明无边框窗口不能可靠依赖系统原生 resize，因此当前正确方向是保留 `resizable: false` / `thickFrame: false`，用 renderer 自定义 handle 实现用户可感知的边缘缩放。
- `stack` 布局当前使用 `grid-template-rows: auto minmax(0, 1fr)`，内容区高度不足时按钮被根容器 `overflow: hidden` 裁切。
- 响应式 metrics 当前上限偏低：`stack` 圆环最大约 `92px`，按钮多为 `26px`，字号也受固定基础值限制，窗口变大时元素放大不明显。
- 本轮采用结构性修复：主进程尺寸合同、设备本地设置回写、renderer metrics、CSS 布局、测试和文档同步一起调整。

## 2. 涉及文件与职责

- Modify: `electron/focusFloatingWindow.ts`
  - 保持透明无边框 `BrowserWindow` 不使用系统原生 resize，设置 `resizable: false`、`thickFrame: false` 并创建后 `setResizable(false)`。
  - 通过 `resizeByDelta(edge, delta)` 接收 renderer 自定义 handle 的缩放意图，统一 `setBounds`、clamp 尺寸、写回 `focusFloatingWindow.display`，同时保留 bounds 持久化。
- Modify: `electron/focusFloatingWindow.test.ts`
  - 覆盖 BrowserWindow 不使用原生 resize、自定义边缘 resize 后设置持久化与广播。
- Modify: `src/focus-floating/focusFloatingDisplaySettings.ts`
  - 重做 `buildFocusFloatingResponsiveMetrics`，输出不裁切的预算化 stack metrics 和更明显的大尺寸缩放。
- Modify: `src/focus-floating/focusFloatingDisplaySettings.test.ts`
  - 覆盖紧张 stack 高度不裁切、大尺寸 metrics 放大、长时间文本安全字号。
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
  - 改写 `bar/stack/standard` 的尺寸变量消费，避免三行裁切，保持透明圆角和无白底。
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 覆盖 CSS 变量、布局属性和透明窗口基础合同。
- Modify: `docs/ai/GUARDRAILS.md`
  - 回填本轮关键纠偏：悬浮窗现在允许边缘 resize，但必须受限、持久化、响应式验证。
- Modify: `docs/ai/TESTING.md`
  - 更新 FocusTimer 悬浮窗尺寸测试边界，废止“不可桌面边缘 resize”旧断言。
- Modify: `docs/product/modules/focus-timer.md`
  - 更新产品说明：悬浮窗支持设置面板和边缘拖拽两种尺寸调整方式。

## 3. Task A：计划文档 Gate

**Files:**
- Create: `docs/superpowers/plans/2026-06-06-focus-floating-edge-resize-and-stack-scaling-fix-plan.md`

- [ ] Step 1：创建本计划文档，记录新合同、根因、涉及文件、测试和提交策略。
- [ ] Step 2：自检计划覆盖三项用户反馈：按钮裁切、元素不放大、边缘不能 resize。
- [ ] Step 3：确认计划不含 `TBD`、不存在路径、模糊验证命令或“以后补”式占位。
- [ ] Step 4：提交计划文档。

Run:

```powershell
git status --short
git add docs/superpowers/plans/2026-06-06-focus-floating-edge-resize-and-stack-scaling-fix-plan.md
git commit -m "docs: 规划悬浮窗边缘缩放与响应式修复" -m "- 记录悬浮窗边缘缩放新合同和旧规则覆盖关系
- 明确按钮裁切、元素不放大和尺寸持久化的修复步骤
- 规划 Electron、renderer、文档和验证的完整闭环"
```

Expected: 计划文档作为独立提交进入 git 历史，工作树回到干净或仅有后续实现改动。

## 4. Task B：写失败测试锁定自定义边缘 resize 新合同

**Files:**
- Modify: `electron/focusFloatingWindow.test.ts`

- [ ] Step 1：更新创建窗口测试，期望：
  - `resizable: false`
  - `thickFrame: false`
  - `minWidth/maxWidth/minHeight/maxHeight` 仍为 `220/420/72/220`
  - 创建后调用 `setResizable(false)`，不使用当前尺寸 `setMinimumSize/setMaximumSize` 锁死逻辑。
- [ ] Step 2：更新自定义尺寸变更测试，期望程序化 `setBounds({ width: 220, height: 160 })` 后仍保持窗口本体不可原生 resize，尺寸变化走主进程 `applyBounds` 链路。
- [ ] Step 3：新增“自定义边缘 resize 后保存 display 设置”的测试：
  - 初始显示窗口。
  - 调用 `resizeByDelta('se', { deltaX: 100, deltaY: 52 })`。
  - 期望写入 `focusFloatingWindow.display` 为 `{ layoutPreset: 'standard', showTargetName: true, width: 360, height: 180 }`。
  - 期望写入 `focusFloatingWindow.bounds` 为当前 bounds。
  - 期望 `webContents.send('focus-floating:display-settings', settings)` 被调用。
- [ ] Step 4：新增“自定义边缘 resize 超出范围会归一化并回写”的测试：
  - 调用 `resizeByDelta('se', { deltaX: 999, deltaY: -999 })`。
  - 期望 display 宽高被 clamp 为 `420x72`。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: 当前实现下失败，失败点集中在缺少自定义 resize delta 链路、当前尺寸锁定调用或缺少 display 回写。

## 5. Task C：写失败测试锁定 renderer 响应式 metrics

**Files:**
- Modify: `src/focus-floating/focusFloatingDisplaySettings.test.ts`
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`

- [ ] Step 1：在 `focusFloatingDisplaySettings.test.ts` 新增 tight stack 预算测试：
  - 输入 `width=220,height=136,showTargetName=true,primaryText='00:00',timeSize='normal'`。
  - 期望 `responsiveLayout` 为 `stack`。
  - 计算 `verticalBudget = paddingBlock * 2 + ringSize + targetHeight + actionSize + gap * 2`。
  - 期望 `verticalBudget <= 136`。
- [ ] Step 2：新增大尺寸放大测试：
  - 比较 `220x136` 与 `420x220`。
  - 期望大尺寸的 `ringSize`、`primaryFontSize`、`actionSize`、`gap` 均大于小尺寸。
- [ ] Step 3：新增长时间文本测试：
  - 输入 `primaryText='12:59:59 PM'`、`timeSize='large'`、`hasSecondaryText=true`。
  - 期望 `primaryFontSize * text.length * 0.58 <= primaryMaxWidth + 1`。
- [ ] Step 4：在 `FocusFloatingWindowApp.test.tsx` 更新 CSS 合同测试：
  - 期望 CSS 包含 stack 专用尺寸变量，例如 `--focus-floating-padding-block`、`--focus-floating-target-height`。
  - 期望不再使用会吞掉按钮空间的 `grid-template-rows: auto minmax(0, 1fr)`。
  - 期望仍包含透明根、圆角、bar/stack 布局选择器。

Run:

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 当前实现下 tight stack 预算和大尺寸放大测试失败。

## 6. Task D：实现自定义边缘 resize 与尺寸持久化

**Files:**
- Modify: `electron/focusFloatingWindow.ts`

- [ ] Step 1：删除 `lockWindowToCurrentSize` 和 `unlockWindowForProgrammaticResize`，或停止使用当前尺寸 min/max 锁死逻辑。
- [ ] Step 2：创建窗口时设置：
  - `resizable: false`
  - `thickFrame: false`
  - 保留 `frame: false`
  - 保留 `transparent: true`
  - 保留 `backgroundColor: '#00000000'`
  - 保留 `roundedCorners: true`
  - 保留全局 `minWidth/maxWidth/minHeight/maxHeight`
  - 创建后显式 `setResizable(false)`，避免 Windows 透明无边框窗口原生命中接管内容区拖动。
- [ ] Step 3：新增 `persistDisplaySizeFromBounds(bounds)`：
  - 使用 `mergeFocusFloatingDisplaySettings(displaySettings, { width: bounds.width, height: bounds.height })` 归一化。
  - 如果归一化后的宽高或其它字段与当前 `displaySettings` 不同，更新内存、写入 `FOCUS_FLOATING_WINDOW_DISPLAY_KEY`，并广播。
- [ ] Step 4：新增 `resizeByDelta(edge, delta)`：
  - 根据当前 bounds 和 `edge + delta` 计算新 bounds。
  - 使用 `setBounds` 原子更新窗口大小和位置。
  - 统一调用 `persistDisplaySizeFromBounds` 和 bounds 持久化。
- [ ] Step 5：修改 `persistBounds`：
  - 继续写入 `FOCUS_FLOATING_WINDOW_BOUNDS_KEY`。
  - `resized` 事件只作为程序化或平台事件兜底，不能作为用户边缘缩放的唯一证据。
- [ ] Step 6：`updateDisplaySettings` 的程序化尺寸变更继续：
  - 先写 `FOCUS_FLOATING_WINDOW_DISPLAY_KEY`。
  - 调用 `setBounds({ ...currentBounds, width: size.width, height: size.height })`。
  - clamp 位置并写 bounds。
  - 广播 display settings。
  - 不再把 min/max 锁到当前尺寸。
- [ ] Step 7：运行 Electron 定向测试并修正 mock 或断言。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: Electron 悬浮窗测试通过。

## 7. Task E：实现预算化响应式 metrics

**Files:**
- Modify: `src/focus-floating/focusFloatingDisplaySettings.ts`

- [ ] Step 1：扩展 `FocusFloatingResponsiveMetrics`：
  - `paddingInline`
  - `paddingBlock`
  - `targetHeight`
  - `targetFontSize`
- [ ] Step 2：让 `getFocusFloatingResponsiveLayout` 在 `width <= 250 && height >= 128` 时进入 `stack`，覆盖用户截图中“高度不太高但已三行”的场景。
- [ ] Step 3：为 `bar`、`standard`、`stack` 分别计算 scale：
  - 宽 scale：`(width - 220) / 200`
  - 高 scale：`(height - 72) / 148`
  - 综合 scale 使用 `clamp((widthScale + heightScale) / 2, 0, 1)`
- [ ] Step 4：`stack` 先定预算：
  - 初始 `paddingBlock = 8..14`
  - 初始 `gap = 4..10`
  - 初始 `actionSize = 24..32`
  - 初始 `targetHeight = showTargetName ? 16..22 : 0`
  - 可用圆环高度为 `height - paddingBlock * 2 - gapBudget - actionSize - targetHeight`
  - `ringSize = clamp(min(width - paddingInline * 2, availableRingHeight), 54, 116)`
  - 如果预算仍超过高度，按顺序降低 `gap`、`actionSize`、`targetHeight`、`ringSize`，最终保证预算不超高。
- [ ] Step 5：`standard` 和 `bar` 也提高大尺寸上限：
  - `standard` 圆环最大提高到约 `108`。
  - `bar` 圆环随高度可到约 `86`。
  - `actionSize` 可从 `24/26/28` 放大到 `32/34`。
  - 主时间基础字号随 scale 增长，仍受文本宽度安全约束。
- [ ] Step 6：`primaryMaxWidth` 继续按布局计算，并用文本长度压缩主时间字号，禁止长真实时钟裁切。

Run:

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts --reporter=verbose
```

Expected: metrics 测试通过。

## 8. Task F：实现 CSS 布局修复

**Files:**
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`

- [ ] Step 1：在 TSX style 变量中注入新 metrics：
  - `--focus-floating-padding-inline`
  - `--focus-floating-padding-block`
  - `--focus-floating-target-height`
  - `--focus-floating-target-size`
- [ ] Step 2：根容器 padding 改用 metrics 变量。
- [ ] Step 3：`stack` 改为：
  - `grid-template-rows: var(--floating-ring-size) auto`
  - content 不使用 `minmax(0, 1fr)`。
  - target 高度、actions margin 和按钮尺寸全部来自变量。
- [ ] Step 4：`bar` 保持按钮在文字右侧：
  - content 使用 `grid-template-columns: minmax(0, 1fr) auto`。
  - actions `margin-top: 0`。
- [ ] Step 5：所有布局保持：
  - `html/body/#root` 透明、满视口、圆角、`overflow: hidden`。
  - 时间文字不设置 `overflow: hidden`。
  - 按钮区 `-webkit-app-region: no-drag`。

Run:

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 悬浮窗 renderer 测试通过。

## 9. Task G：文档同步与台账回填

**Files:**
- Modify: `docs/ai/GUARDRAILS.md`
- Modify: `docs/ai/TESTING.md`
- Modify: `docs/product/modules/focus-timer.md`

- [ ] Step 1：在 `docs/ai/GUARDRAILS.md` 增加本轮关键纠偏记录：
  - 旧规则“不可边缘缩放”被用户新确认覆盖。
  - 新规则是“允许边缘 resize，但必须受 min/max 限制、写回本地 display 设置、广播给 renderer、通过边界框 QA 验证不裁切”。
- [ ] Step 2：把既有 FocusTimer 条目中“桌面边缘不可缩放”改为新合同，避免未来代理继续按旧规则修回去。
- [ ] Step 3：在 `docs/ai/TESTING.md` 更新 FocusTimer 悬浮窗尺寸测试边界：
  - 覆盖 renderer 自定义边缘 resize、尺寸持久化、设置面板与边缘 resize 同步。
  - 删除“不可桌面边缘 resize”和“当前尺寸 min/max 锁定”旧要求。
- [ ] Step 4：在 `docs/product/modules/focus-timer.md` 更新置顶悬浮窗说明：
  - 支持三档预设。
  - 支持显示设置调整宽高。
  - 支持拖动边缘在 `220..420`、`72..220` 范围内直接 resize。

Run:

```powershell
rg -n "不可桌面边缘|不可缩放|边缘 resize|边缘缩放|setResizable\\(false\\)|thickFrame: false|当前尺寸 min/max" docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
```

Expected: 仅剩历史描述或明确标注已被本轮新合同覆盖的文字；当前规则不再要求悬浮窗边缘不可缩放。

## 10. Task H：定向与全量验证

**Files:**
- No code files unless verification reveals a bug.

- [ ] Step 1：运行 Electron 定向测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

- [ ] Step 2：运行 renderer 定向测试。

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx --reporter=verbose
```

- [ ] Step 3：运行 Playwright fallback 视觉 QA。
  - Browser plugin 当前未列出，按 Build Web Apps 规则记录为 `Browser plugin not available`。
  - 启动 Vite renderer，打开 `http://127.0.0.1:5180/?focusFloating=1`。
  - 覆盖 viewport：`220x96`、`220x136`、`220x160`、`260x128`、`320x72`、`320x180`、`420x220`。
  - 检查根容器非白底、圆角保留、按钮不裁切、bar 按钮右置、stack 按钮位于圆环/任务名下方、大尺寸元素明显放大。
- [ ] Step 4：运行收尾命令。

```powershell
npm run lint
npm run test
npm run build
npm run dev
```

Expected: `lint/test/build` 通过；`npm run dev` 能启动到可访问状态后停止验证进程。

## 11. 提交策略

- [ ] Commit 1：计划文档。

```powershell
git commit -m "docs: 规划悬浮窗边缘缩放与响应式修复" -m "- 记录悬浮窗边缘缩放新合同和旧规则覆盖关系
- 明确按钮裁切、元素不放大和尺寸持久化的修复步骤
- 规划 Electron、renderer、文档和验证的完整闭环"
```

- [ ] Commit 2：完整修复、测试和文档同步。

```powershell
git add electron/focusFloatingWindow.ts electron/focusFloatingWindow.test.ts src/focus-floating/focusFloatingDisplaySettings.ts src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.tsx src/focus-floating/FocusFloatingWindowApp.css src/focus-floating/FocusFloatingWindowApp.test.tsx docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
git commit -m "fix: 修复悬浮窗边缘缩放与响应式裁切" -m "- 允许悬浮窗边缘在限制范围内缩放并同步本地尺寸设置
- 重做悬浮窗响应式 metrics 和 stack 布局，避免按钮裁切并支持大尺寸放大
- 更新 FocusTimer 悬浮窗测试边界、产品说明和防复犯台账"
```

## 12. 验收清单

- [ ] 悬浮窗边缘可在 Windows 桌面通过自定义八向 handle 直接拖拽 resize。
- [ ] resize 结果限制在宽 `220..420`、高 `72..220`。
- [ ] resize 后 `focusFloatingWindow.display.width/height` 立即写回设备本地偏好。
- [ ] 显示设置里的 Slider/InputNumber 与边缘 resize 后的实际宽高保持一致。
- [ ] 窄高三行 stack 布局不裁切底部按钮。
- [ ] 大尺寸下圆环、时间、按钮和间距有明显放大。
- [ ] 横条布局按钮位于文字区域右侧。
- [ ] 长真实时钟和双显模式不裁切主时间。
- [ ] 悬浮窗仍无白底、圆角正常、按钮区不可拖动。
- [ ] 文档不再把“桌面边缘不可缩放”作为当前规则。
- [ ] 定向测试、`npm run lint`、`npm run test`、`npm run build`、最终 `npm run dev` 完成。

## 13. 自检

- 需求覆盖：已覆盖边缘 resize、三行裁切、大尺寸放大、尺寸限制、持久化、文档更新和验证。
- 路径检查：涉及文件均存在于当前仓库，新增文件路径位于 `docs/superpowers/plans/`。
- 占位检查：本文没有待补实现占位、未定义文件路径或模糊验证命令。
- 规则冲突处理：本轮用户明确确认“允许边缘缩放”，因此覆盖上一轮不可边缘缩放旧合同，并要求同步回填 Guardrails。
