# 专注悬浮窗透明背景与响应式尺寸 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复专注悬浮窗圆角外白色背景残留、横条版式圆环文字偏心和按钮位置错误，并增加可配置悬浮窗宽度/高度与响应式内容排版。

**Architecture:** 悬浮窗会话状态继续来自主进程 `focusSessionRuntime`；悬浮窗外观尺寸继续作为设备本地偏好保存在 `focusFloatingWindow.display`，不进入 user settings 同步。`layoutPreset` 保留为一键预设，`width/height` 作为实际窗口尺寸 source of truth；renderer 根元素填满 `100vw/100vh`，主进程按归一化尺寸创建/调整 BrowserWindow，并用同一尺寸做 bounds clamp。

**Tech Stack:** Electron 40、React 19、TypeScript 5.9、Vite 7、AntD 6、Lucide React、Vitest、Playwright fallback。

---

## 0. 根因判断、范围与取舍

### 0.1 用户可见问题

- 截图中悬浮窗圆角虽然存在，但绿色玻璃卡片右侧和下方露出白色背景区域。
- 切换成更小版式时，白色背景区域仍存在，并随卡片缩小直接显现。
- 横条版式中，时间数字和下方状态文字没有处在圆环中心。
- 横条版式高度较低，暂停/返回两个按钮继续留在任务名下方，造成纵向空间挤压；按钮应移到文字右侧。
- 用户希望可以设置悬浮窗横向宽度和竖向高度，且内容随尺寸变化响应式重排。

### 0.2 初步根因

- `src/index.css` 对全局 `body` 设置了 `background-color: var(--color-bg-layout)`；悬浮窗 CSS 只覆盖了 `.focus-floating-window-body` 和 `#root`，没有覆盖 `html` 根节点背景。
- `src/focus-floating/FocusFloatingWindowApp.css` 中 `.focus-floating-window` 使用固定 `--floating-width/--floating-height`，当 BrowserWindow 真实视口比卡片大、或切换尺寸同步存在时序差时，会露出根背景。
- 横条版式中 `.focus-floating-window[data-layout-preset="bar"] .focus-floating-window__ring` 宽度为 `126px`，但圆环 SVG 只有 `54px`；绝对定位的时间文字按 `126px` 容器居中，导致视觉上不在圆环中心。
- 横条版式仍沿用纵向 `.focus-floating-window__content`，`.focus-floating-window__actions` 继续 `margin-top` 放在任务名下方，不符合横条信息架构。

### 0.3 架构取舍

- 局部补丁路线：只给 `html` 设透明、把横条 ring 宽度改小、按钮改 row。
  - 优点：改动少。
  - 风险：新增宽高设置后仍会受固定 CSS 宽高影响，后续继续出现卡片尺寸和窗口尺寸不同步。
- 稳妥路线：把悬浮窗实际尺寸纳入本地 display settings，renderer 根容器始终填满真实视口，版式由归一化尺寸推导响应式布局。
  - 优点：一次解决白底、预设切换、自定义尺寸、窗口 bounds clamp、视觉 QA 的同一类问题。
  - 风险：触及类型、主进程窗口管理、设置面板和 CSS，需要补足定向测试。
- 采用稳妥路线。

### 0.4 固定产品决策

- 悬浮窗仍不开放拖拽边缘自由缩放，宽高通过主卡 `显示设置` 面板调整。
- 预设保留三档：
  - `compact`: `220x96`
  - `standard`: `260x128`
  - `bar`: `320x72`
- 新增实际尺寸字段：
  - `width`
  - `height`
- 尺寸限制：
  - 最小宽度 `220`
  - 最大宽度 `420`
  - 最小高度 `72`
  - 最大高度 `220`
- 选择某个版式预设时，同步把 `width/height` 重置为该预设默认尺寸。
- 手动调整宽高时，不强制改变 `layoutPreset`，但 renderer 使用实际尺寸推导 `responsiveLayout`：
  - `bar`: 高度不超过 `88`
  - `stack`: 宽度不超过 `240` 且高度不小于 `132`
  - `standard`: 其它情况
- `bar` 响应式布局中，圆环文字必须按圆环本身居中，按钮放到任务名/内容右侧。
- `stack` 响应式布局中，圆环居上，任务名和按钮移动到圆环下方，内容居中并避免溢出。
- 透明窗口修复必须同时覆盖 `html`、`body`、`#root` 和 `.focus-floating-window`，避免任何浅色根背景漏出。
- 本轮不新增颜色自由配置，不新增悬浮窗本体设置按钮。

## 1. 涉及文件与职责

- `src/types/index.ts`
  - 扩展 `FocusFloatingDisplaySettings`，新增 `width`、`height`。
  - 新增 `FocusFloatingResponsiveLayout` 类型。
- `src/focus-floating/focusFloatingDisplaySettings.ts`
  - 新增尺寸限制常量、预设尺寸常量、宽高归一化、settings merge 和响应式布局推导。
- `electron/focusFloatingWindow.ts`
  - 使用归一化 settings 的实际 `width/height` 创建和调整窗口。
  - BrowserWindow 选项使用全局 min/max，保留 `resizable: false`。
  - 增加 `backgroundColor: '#00000000'`，减少 Windows 透明窗口白底风险。
  - `updateDisplaySettings()` 使用 merge helper，预设变化时同步尺寸。
- `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 给 `document.documentElement` 添加悬浮窗专用 class。
  - 从 settings 读取实际宽高，设置 CSS 变量和 `data-responsive-layout`。
  - 卸载时清理 html/body class。
- `src/focus-floating/FocusFloatingWindowApp.css`
  - `html/body/#root` 全链路透明、圆角、overflow hidden。
  - `.focus-floating-window` 改为 `width: 100vw; height: 100vh`，不再用固定 CSS 宽高决定卡片大小。
  - 修正横条圆环居中和按钮右置。
  - 新增 `data-responsive-layout="stack"` 的窄高布局。
  - 减少白色硬描边，只保留柔和内阴影。
- `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 返回 `setWidth`、`setHeight`、`setSize`。
  - `setLayoutPreset()` 同步发送预设宽高。
- `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - 增加悬浮窗宽度、高度控制，使用 `Slider` + `InputNumber`。
  - 控件仍放在显示设置面板，不进入悬浮窗本体。
- `src/pages/FocusTimer.tsx`
  - 向显示设置面板传递 width/height 和 setter。
- `electron/preload.ts`、`src/global.d.ts`
  - 类型通过 `FocusFloatingDisplaySettings` 自动承接；若 TS 需要，更新 mock/声明。
- `docs/ai/GUARDRAILS.md`
  - 回填本次白底和响应式尺寸的关键错误记录。
- `docs/ai/FEATURE_MAP.md`、`docs/ai/ARCHITECTURE.md`、`docs/ai/DATA_MODEL.md`、`docs/ai/TESTING.md`
  - 同步悬浮窗从三档固定尺寸变为三档预设 + 自定义宽高。
- `docs/product/modules/focus-timer.md`
  - 更新置顶悬浮窗产品说明。

## 2. Task A：写失败测试，锁定尺寸模型和白底根因

**Files:**
- Create: `src/focus-floating/focusFloatingDisplaySettings.test.ts`
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
- Modify: `electron/focusFloatingWindow.test.ts`

- [ ] Step 1：新增纯函数失败测试 `src/focus-floating/focusFloatingDisplaySettings.test.ts`。
  - 验证默认 settings 为 `standard + showTargetName + 260x128`。
  - 验证旧 store 只有 `{ layoutPreset: 'compact', showTargetName: false }` 时补齐 `220x96`。
  - 验证 `width/height` 会 clamp 到 `220..420` 与 `72..220`。
  - 验证 `mergeFocusFloatingDisplaySettings(current, { layoutPreset: 'bar' })` 返回 `320x72`。
  - 验证响应式布局推导：`320x72 -> bar`，`220x160 -> stack`，`260x128 -> standard`。

- [ ] Step 2：修改 `src/focus-floating/FocusFloatingWindowApp.test.tsx` 失败测试。
  - `mountFloatingApp()` mock settings 扩展 width/height。
  - 新增断言：挂载后 `document.documentElement` 有 `focus-floating-window-html` class。
  - 新增断言：root 有 `data-responsive-layout="bar"` 时，settings 为 `layoutPreset: 'bar', width: 320, height: 72`。
  - 新增 CSS 文本断言：存在 `html.focus-floating-window-html`、`.focus-floating-window {` 中包含 `width: 100vw` 与 `height: 100vh`，并且不再包含 `width: var(--floating-width)` / `height: var(--floating-height)`。

- [ ] Step 3：修改 `electron/focusFloatingWindow.test.ts` 失败测试。
  - 默认创建窗口仍为 `260x128`，但 `minWidth/maxWidth/minHeight/maxHeight` 改为全局限制 `220/420/72/220`。
  - BrowserWindow options 断言包含 `backgroundColor: '#00000000'`。
  - stored compact legacy settings 创建为 `220x96`。
  - `updateDisplaySettings({ layoutPreset: 'bar' })` 会 `setSize(320, 72)`。
  - `updateDisplaySettings({ width: 220, height: 160 })` 会 `setSize(220, 160)` 并按新尺寸 clamp bounds。

- [ ] Step 4：运行失败测试。

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: FAIL，原因是 `width/height`、responsive layout、html class、窗口 min/max 和透明 backgroundColor 尚未实现。

## 3. Task B：实现尺寸设置模型和 Electron 窗口同步

**Files:**
- Modify: `src/types/index.ts`
- Modify: `src/focus-floating/focusFloatingDisplaySettings.ts`
- Modify: `electron/focusFloatingWindow.ts`

- [ ] Step 1：在 `src/types/index.ts` 增加：
  - `FocusFloatingResponsiveLayout = 'standard' | 'bar' | 'stack'`
  - `FocusFloatingDisplaySettings.width: number`
  - `FocusFloatingDisplaySettings.height: number`

- [ ] Step 2：在 `src/focus-floating/focusFloatingDisplaySettings.ts` 增加常量：
  - `FOCUS_FLOATING_SIZE_LIMITS`
  - `FOCUS_FLOATING_LAYOUT_SIZES`
  - `DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS` 带 `width: 260, height: 128`

- [ ] Step 3：实现 helper：
  - `normalizeFocusFloatingWidth(value, fallback)`
  - `normalizeFocusFloatingHeight(value, fallback)`
  - `normalizeFocusFloatingDisplaySettings(value)`
  - `mergeFocusFloatingDisplaySettings(current, patch)`
  - `getFocusFloatingWindowSize(settings)`
  - `getFocusFloatingResponsiveLayout(settings)`

- [ ] Step 4：修改 `electron/focusFloatingWindow.ts`。
  - `getCurrentSize()` 使用 `getFocusFloatingWindowSize(displaySettings)`。
  - BrowserWindow options 使用实际尺寸和全局 min/max。
  - 加入 `backgroundColor: '#00000000'`。
  - `updateDisplaySettings()` 使用 `mergeFocusFloatingDisplaySettings()`。
  - `applyWindowSizeAndBounds()` 继续先 `setSize()`，再用当前尺寸 `constrainBoundsToDisplay()`。

- [ ] Step 5：运行 Task A 中的纯函数和 electron 测试。

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: PASS。

## 4. Task C：实现 renderer 透明根节点与响应式布局

**Files:**
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`

- [ ] Step 1：在 `FocusFloatingWindowApp.tsx` 中：
  - 导入 `getFocusFloatingResponsiveLayout`。
  - 计算 `responsiveLayout`。
  - 给 `<main>` 增加 `data-responsive-layout={responsiveLayout}`。
  - 给 `<main>` 增加 CSS variables：`--focus-floating-setting-width`、`--focus-floating-setting-height`。
  - `useEffect` 同时给 `document.documentElement` 添加 `focus-floating-window-html`，卸载时清理。

- [ ] Step 2：重写透明根节点 CSS。
  - `html.focus-floating-window-html`、`.focus-floating-window-body`、`.focus-floating-window-body #root` 全部 `background: transparent !important`。
  - 三者全部设置 `width: 100vw`、`height: 100vh`、`overflow: hidden`、`margin: 0`。
  - `.focus-floating-window` 改为 `width: 100vw; height: 100vh; min-width: 0; min-height: 0;`。

- [ ] Step 3：修正标准/紧凑基础布局。
  - 继续使用 grid 左圆环右内容。
  - 任务名宽度改为 `width: 100%`，由可用空间决定。
  - 按实际尺寸用 `clamp()` 调整 ring size 和字号，避免长数字撑破。

- [ ] Step 4：修正 `data-responsive-layout="bar"`。
  - grid columns 改为 `minmax(50px, auto) minmax(0, 1fr)`。
  - `.focus-floating-window__ring` 宽高等于圆环尺寸，不再横向拉宽。
  - `.focus-floating-window__content` 改为横向 grid：任务名/内容在左，按钮在右。
  - `.focus-floating-window__actions` 去掉 `margin-top`，放到右侧并垂直居中。
  - close button 保持右上，内容区留出右侧安全间距。

- [ ] Step 5：新增 `data-responsive-layout="stack"`。
  - 主 grid 改为一列。
  - 圆环居中在上。
  - 任务名居中放在圆环下方。
  - 按钮放在任务名下方或任务名隐藏时直接放在圆环下方。
  - 隐藏非必要装饰，减少窄高布局拥挤。

- [ ] Step 6：运行 renderer 测试。

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: PASS。

## 5. Task D：接入主卡显示设置面板的宽高控制

**Files:**
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
- Modify: `src/pages/FocusTimer.tsx`
- Modify: `src/pages/FocusTimer.settingsButtons.test.tsx`
- Modify: `src/pages/FocusTimer.visualContrast.test.tsx`

- [ ] Step 1：扩展 hook 测试。
  - `setLayoutPreset('bar')` 应调用 `focusFloatingUpdateDisplaySettings({ layoutPreset: 'bar', width: 320, height: 72 })`。
  - `setWidth(300)` 应调用 `{ width: 300 }`。
  - `setHeight(160)` 应调用 `{ height: 160 }`。

- [ ] Step 2：实现 hook。
  - 返回 `setWidth(width)`、`setHeight(height)`、`setSize(width, height)`。
  - `setLayoutPreset()` 使用 `getFocusFloatingLayoutSize()` 一并发送 width/height。

- [ ] Step 3：扩展 `FocusTimerDisplayPanel` props。
  - 新增 `floatingWidth`、`floatingHeight`。
  - 新增 `onFloatingWidthChange`、`onFloatingHeightChange`。
  - 从 AntD 导入 `Slider`、`InputNumber`。

- [ ] Step 4：在显示设置面板中新增两组控件。
  - 标签：`悬浮窗宽度`、`悬浮窗高度`。
  - Slider 和 InputNumber 使用统一 min/max/step：
    - width: `220..420`，step `10`
    - height: `72..220`，step `4`
  - 控件变更时立即调用对应 setter。

- [ ] Step 5：在 `FocusTimer.tsx` 接线。
  - 传递 `focusFloatingDisplay.displaySettings.width`。
  - 传递 `focusFloatingDisplay.displaySettings.height`。
  - 传递 `focusFloatingDisplay.setWidth` / `setHeight`。

- [ ] Step 6：更新 settings button mock 测试。
  - mock panel 显示 width/height。
  - mock 按钮触发宽高变更。
  - 断言 IPC patch 包含 `{ width: 300 }` 与 `{ height: 160 }`。

- [ ] Step 7：运行定向测试。

```powershell
npx vitest run src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx src/pages/FocusTimer.visualContrast.test.tsx --reporter=verbose
```

Expected: PASS。

## 6. Task E：文档和防复犯台账

**Files:**
- Modify: `docs/ai/GUARDRAILS.md`
- Modify: `docs/ai/ARCHITECTURE.md`
- Modify: `docs/ai/DATA_MODEL.md`
- Modify: `docs/ai/FEATURE_MAP.md`
- Modify: `docs/ai/TESTING.md`
- Modify: `docs/product/modules/focus-timer.md`

- [ ] Step 1：在 `docs/ai/GUARDRAILS.md` 新增误改踩坑记录。
  - 白色背景根因：只给 body/root 透明但 html 或视口未覆盖。
  - 防复犯：透明悬浮窗必须检查 `html/body/#root/main`，且 main 必须填满视口。

- [ ] Step 2：在 `docs/ai/GUARDRAILS.md` 新增关键对话记录。
  - 用户要求降低提交频次已存在，本次补充悬浮窗宽高可调、响应式内容重排、横条按钮右置。

- [ ] Step 3：更新 `docs/product/modules/focus-timer.md`。
  - 把“不支持自由缩放，三档固定版式”改为“三档预设 + 可调宽高”。
  - 写明尺寸范围和响应式布局规则。

- [ ] Step 4：更新 `docs/ai/ARCHITECTURE.md` / `DATA_MODEL.md` / `FEATURE_MAP.md` / `TESTING.md`。
  - 本地偏好 `focusFloatingWindow.display` 包含 `layoutPreset/showTargetName/width/height`。
  - 测试说明增加自定义尺寸和透明根节点 QA。

- [ ] Step 5：检查文档无占位缩写、占位任务词、延后补充表述、无效路径描述或模糊命令。

```powershell
$patterns = @(('以' + '后补'), ('待' + '补'), ('不' + '存在路径'))
foreach ($pattern in $patterns) {
  rg -n $pattern docs/superpowers/plans/2026-06-06-focus-floating-transparent-responsive-size-plan.md docs/ai docs/product/modules/focus-timer.md
}
```

Expected: 不出现本轮新增计划中的占位内容；若其它历史文档有真实占位任务词，需要确认不是本轮新增后记录。

## 7. Task F：视觉 QA 和最终验证

**Files:**
- No committed QA artifacts; screenshots saved outside repo under `%TEMP%`.

- [ ] Step 1：运行专注悬浮窗定向测试。

```powershell
npx vitest run src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx src/pages/FocusTimer.visualContrast.test.tsx --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 2：运行 lint/test/build。

```powershell
npm run lint
npm run test
npm run build
```

Expected: PASS。

- [ ] Step 3：Playwright fallback 视觉 QA。
  - Browser plugin 当前不在可用工具中，记录 `Browser plugin not available`。
  - 启动 renderer-only Vite：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
```

  - 用临时 Playwright 脚本打开 `http://127.0.0.1:5180/?focusFloating=1`，通过 `page.addInitScript()` mock `window.electronAPI`。
  - 截图覆盖：
    - `standard 260x128`
    - `compact 220x96`
    - `bar 320x72`
    - `custom narrow tall 220x160`
    - `custom wide 420x128`
  - DOM/视觉检查：
    - 页面不空白。
    - 无 Vite/React error overlay。
    - console 无相关 error。
    - `html/body/#root/main` 背景透明。
    - `.focus-floating-window` 尺寸等于 viewport。
    - 子元素没有超出 root bounds。
    - 横条版式按钮在任务名右侧。
    - 横条圆环时间文字中心接近圆环中心。
    - 窄高版式按钮移动到圆环/任务名下方。
    - 无白色外圈或硬白底区域。

- [ ] Step 4：最终启动验证。

```powershell
npm run dev
```

Expected: 作为本轮最后一个验证动作，日志出现 Vite local URL、preload/main 构建和 Database path。

## 8. 提交切片

- [ ] Commit 1：计划文档。

```powershell
git add docs/superpowers/plans/2026-06-06-focus-floating-transparent-responsive-size-plan.md
git commit -m "docs: 规划悬浮窗透明背景与响应式尺寸" -m "- 记录白底根因、横条布局修复和自定义宽高方案
- 明确尺寸 source of truth、测试先行步骤和视觉 QA 清单
- 按较完整计划阶段提交，避免过高频提交"
```

- [ ] Commit 2：实现 + 测试 + 文档，一次提交本轮强相关改动。

```powershell
git add src/types/index.ts src/focus-floating/focusFloatingDisplaySettings.ts src/focus-floating/focusFloatingDisplaySettings.test.ts src/focus-floating/FocusFloatingWindowApp.tsx src/focus-floating/FocusFloatingWindowApp.css src/focus-floating/FocusFloatingWindowApp.test.tsx electron/focusFloatingWindow.ts electron/focusFloatingWindow.test.ts src/pages/focus-timer/useFocusFloatingDisplaySettings.ts src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.tsx src/pages/FocusTimer.tsx src/pages/FocusTimer.settingsButtons.test.tsx src/pages/FocusTimer.visualContrast.test.tsx docs/ai/GUARDRAILS.md docs/ai/ARCHITECTURE.md docs/ai/DATA_MODEL.md docs/ai/FEATURE_MAP.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
git commit -m "fix: 修复悬浮窗透明背景与响应式尺寸" -m "- 移除透明悬浮窗圆角外白底并修正横条版式
- 增加悬浮窗本地宽高设置和响应式重排
- 补充主进程、renderer、设置面板和视觉 QA 回归"
```

## 9. 最终验收清单

- [ ] 悬浮窗圆角外不再出现白色背景区域。
- [ ] 预设从标准切到紧凑或横条时，不会露出旧窗口背景。
- [ ] 横条版式中时间数字和状态文字位于圆环中心。
- [ ] 横条版式中暂停/返回按钮位于任务名右侧。
- [ ] 用户可在显示设置中调整悬浮窗宽度和高度。
- [ ] 宽度、高度被限制在 `220..420` 和 `72..220`。
- [ ] 窄高尺寸下，任务名和按钮移动到圆环下方。
- [ ] 宽尺寸下，任务名和按钮不重叠、不溢出。
- [ ] 任务名隐藏时不渲染任务文本，也不通过 title 泄露。
- [ ] 悬浮窗设置仍为设备本地偏好，不进入 user settings 同步。
- [ ] 主窗口最小化、托盘隐藏、返回主界面、全屏自动隐藏/恢复不受本轮尺寸改动影响。
- [ ] 中文界面文案无乱码。
- [ ] 定向 vitest、`npm run lint`、`npm run test`、`npm run build` 通过。
- [ ] 最后一次验证为 `npm run dev`，并确认启动日志正常。

## 10. 计划自检

- 需求覆盖：
  - 白底背景修复：Task C、Task F。
  - 横条圆环居中：Task C、Task F。
  - 横条按钮右置：Task C、Task F。
  - 自定义宽高：Task B、Task D。
  - 响应式重排：Task C、Task F。
  - 最大/最小尺寸限制：Task B、Task D、Task F。
- 占位扫描：
  - 本计划不包含占位缩写、占位任务词、延后补充表述或未命名路径。
- 类型一致：
  - `FocusFloatingDisplaySettings.width/height` 是实际尺寸 source of truth。
  - `layoutPreset` 是预设选择，不再单独决定窗口尺寸。
  - Electron 和 renderer 都通过 `normalizeFocusFloatingDisplaySettings()` 获取完整设置。
- 提交频次：
  - 计划文档单独提交；实现、测试、文档作为一个强相关闭环提交，符合“降低提交频次”的新规则。
