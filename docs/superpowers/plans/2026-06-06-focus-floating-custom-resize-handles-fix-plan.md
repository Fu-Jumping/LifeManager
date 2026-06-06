# 专注悬浮窗自定义边缘缩放修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 彻底修复专注悬浮窗宽高无法正常减小、鼠标移到边缘没有 resize 状态的问题。

**Architecture:** 保留悬浮窗透明圆角视觉，但不再依赖透明 `BrowserWindow` 的原生边缘 resize。renderer 提供 8 个可命中的自定义 resize handle，preload 暴露安全 IPC，主进程按方向计算并 `setBounds`，统一限制宽 `220..420`、高 `72..220`，并写回 `focusFloatingWindow.display` 与 `focusFloatingWindow.bounds`。

**Tech Stack:** Electron 40 `BrowserWindow` / IPC、React 19、TypeScript 5.9、Vitest、Playwright fallback 视觉 QA、现有 CSS。

---

## 1. 根因与产品合同

- 用户反馈：
  - 在设置里减小悬浮窗高度或宽度，仍不能正常减小。
  - 鼠标移到悬浮窗边缘，光标不会变成拖动/缩放状态。
- 当前实现问题：
  - 悬浮窗保留了 `transparent: true` 以实现无白底圆角视觉，但 Electron 官方透明窗口限制中透明窗口不能可靠依赖原生 resize。
  - 根容器 `.focus-floating-window` 使用 `-webkit-app-region: drag` 覆盖整卡，renderer 边缘没有单独命中区，鼠标事件和光标状态被拖动区域吞掉。
  - 当前测试只模拟 `BrowserWindow` 的 `resized` 事件，证明不了真实用户在透明无边框窗口边缘拖动能生效。
- 新合同：
  - 悬浮窗仍透明、无白底、圆角、可整卡拖动。
  - 边缘和四角显示 resize 光标，用户可拖动缩放。
  - 缩放限制为宽 `220..420`、高 `72..220`。
  - 拖动左/上边时位置随尺寸变化同步调整，右/下边保持对应边缘拖动语义。
  - 缩放结果立即写回设备本地 `focusFloatingWindow.display.width/height`，并广播给主窗口设置面板和悬浮窗 renderer。
  - 设置面板 Slider/InputNumber 改小宽高时，现有窗口必须程序化缩小到对应尺寸。

## 2. 涉及文件与职责

- Modify: `src/types/index.ts`
  - 新增 `FocusFloatingResizeEdge` 类型：`'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'`。
- Modify: `src/global.d.ts`
  - 在 `window.electronAPI` 新增 `focusFloatingResizeByDelta(edge, delta)`。
- Modify: `electron/preload.ts`
  - 暴露 `focusFloatingResizeByDelta(edge, delta)` 到 renderer。
- Modify: `electron/main.ts`
  - 注册 `focus-floating:resize-by-delta` IPC，委托悬浮窗 manager。
- Modify: `electron/focusFloatingWindow.ts`
  - 新增 `resizeByDelta(edge, delta)`。
  - 根据当前 `getBounds()` 计算目标 `x/y/width/height`，按 min/max 约束，并 clamp 到当前显示器 workArea。
  - 使用 `setBounds` 或 `setSize/setPosition` 原子更新窗口，写回 display 和 bounds，广播设置。
  - 程序化设置宽高时改用 `setBounds`，避免 `setSize` 在 Windows 上因透明窗口或位置 clamp 产生不一致。
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 增加 8 个边缘/角 resize handle。
  - 鼠标按下后监听 `window` 的 `pointermove/pointerup`，计算相对上一次 pointer 的 delta，并调用 `focusFloatingResizeByDelta`。
  - handle 区域 `no-drag`，避免被整卡拖动区域吞掉。
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
  - 为 8 个 handle 提供 8px 左右命中区和对应 `cursor`。
  - handle 透明不遮挡视觉，`-webkit-app-region: no-drag`，保留按钮区 no-drag。
- Modify: `electron/focusFloatingWindow.test.ts`
  - 覆盖右下角放大、左上角缩小、超限 clamp、bounds/display 持久化、广播。
  - 覆盖程序化设置宽高会用最终 bounds 缩小窗口。
- Modify: `electron/main.test.ts`
  - 覆盖 `focus-floating:resize-by-delta` IPC 注册和调用。
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 覆盖 8 个 handle 存在、cursor class/aria label 正确。
  - 覆盖 pointer drag 会调用 `focusFloatingResizeByDelta`，按钮仍不触发 resize。
- Modify: `src/test/focusSession.test-utils.ts`
  - mock `focusFloatingResizeByDelta`。
- Modify: `docs/ai/GUARDRAILS.md`
  - 回填本轮误改：透明窗口不能只依赖原生 resize，必须有自定义 handle 和真实交互验证。
- Modify: `docs/ai/TESTING.md`
  - 更新 FocusTimer 悬浮窗测试边界：必须覆盖自定义边缘 handle、cursor、IPC resize 和设置面板缩小链路。
- Modify: `docs/product/modules/focus-timer.md`
  - 说明悬浮窗支持边缘/角拖动缩放，尺寸受限并同步显示设置。

## 3. Task A：计划文档 Gate

**Files:**
- Create: `docs/superpowers/plans/2026-06-06-focus-floating-custom-resize-handles-fix-plan.md`

- [ ] Step 1：创建本计划文档，记录根因、新合同、涉及文件、测试和验收。
- [ ] Step 2：自检计划覆盖用户两个反馈：设置缩小失败、边缘无 resize 状态。
- [ ] Step 3：确认计划不含 `TBD`、`TODO`、不存在路径、模糊验证命令或“以后补”式占位。
- [ ] Step 4：提交计划文档，提交格式遵循 `<type>: 中文摘要` + 中文无序列表。

Run:

```powershell
git status --short
git add docs/superpowers/plans/2026-06-06-focus-floating-custom-resize-handles-fix-plan.md
git commit -m "docs: 规划悬浮窗自定义边缘缩放修复" -m "- 记录透明悬浮窗原生 resize 失效根因
- 明确自定义八向 resize handle 与主进程 setBounds 合同
- 规划 Electron、renderer、文档和验证闭环"
```

Expected: 计划文档独立提交，工作树只保留后续实现改动或干净。

## 4. Task B：写失败测试锁定主进程 resize 合同

**Files:**
- Modify: `electron/focusFloatingWindow.test.ts`
- Modify: `electron/main.test.ts`

- [ ] Step 1：在 `BrowserWindowMock` 增加 `setBounds(bounds)`，同步更新 mock bounds。
- [ ] Step 2：在 manager 测试新增“右下角拖动放大并持久化”：
  - 初始 `260x128`。
  - 调用 `manager.resizeByDelta('se', { deltaX: 40, deltaY: 32 })`。
  - 期望 `setBounds({ x: 1636, y: 888, width: 300, height: 160 })` 或按当前初始 bounds 计算出的对应结果。
  - 期望 `focusFloatingWindow.display` 写入 `width=300,height=160`。
- [ ] Step 3：新增“左上角拖动缩小会移动 x/y 并写回最小尺寸”：
  - 初始 bounds 设为 `{ x: 100, y: 100, width: 260, height: 128 }`。
  - 调用 `manager.resizeByDelta('nw', { deltaX: 100, deltaY: 80 })`。
  - 期望宽高 clamp 到 `220x72`，x/y 调整为 `140,156`。
- [ ] Step 4：新增“程序化设置宽高可以从大值缩小到小值”：
  - 先 `updateDisplaySettings({ width: 420, height: 220 })`。
  - 再 `updateDisplaySettings({ width: 220, height: 72 })`。
  - 期望最后一次窗口 bounds 宽高为 `220x72`，display 同步为 `220x72`。
- [ ] Step 5：在 `electron/main.test.ts` 断言注册 `focus-floating:resize-by-delta`，调用后委托 manager 并返回 settings。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: 当前实现下失败，失败点为缺少 `resizeByDelta` 和 IPC。

## 5. Task C：写失败测试锁定 renderer handle 合同

**Files:**
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
- Modify: `src/test/focusSession.test-utils.ts`

- [ ] Step 1：在 mock API 中增加 `focusFloatingResizeByDelta`。
- [ ] Step 2：新增测试“renders eight resize handles with native cursor names”：
  - 渲染悬浮窗。
  - 断言存在 `resize-n / resize-s / resize-e / resize-w / resize-ne / resize-nw / resize-se / resize-sw`。
  - 断言每个 handle 的 `title` 或 `aria-label` 包含对应方向。
- [ ] Step 3：新增测试“dragging a resize handle sends pointer delta to preload API”：
  - 在 `resize-se` 上触发 `pointerDown`，坐标 `clientX=100, clientY=100`。
  - 在 `window` 上触发 `pointerMove`，坐标 `clientX=112, clientY=116`。
  - 期望 `focusFloatingResizeByDelta('se', { deltaX: 12, deltaY: 16 })`。
  - 触发 `pointerUp` 后再 move，不应继续调用。
- [ ] Step 4：新增 CSS 合同断言：
  - CSS 包含 `.focus-floating-window__resize-handle`。
  - CSS 包含 `cursor: nwse-resize`、`cursor: nesw-resize`、`cursor: ew-resize`、`cursor: ns-resize`。
  - CSS 包含 `-webkit-app-region: no-drag`。

Run:

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: 当前实现下失败，失败点为没有 handle 和 preload resize API。

## 6. Task D：实现共享类型、preload 和 IPC

**Files:**
- Modify: `src/types/index.ts`
- Modify: `src/global.d.ts`
- Modify: `electron/preload.ts`
- Modify: `electron/main.ts`

- [ ] Step 1：在 `src/types/index.ts` 增加：

```ts
export type FocusFloatingResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
```

- [ ] Step 2：在 `src/global.d.ts` 的 `window.electronAPI` 增加：

```ts
focusFloatingResizeByDelta?: (
  edge: FocusFloatingResizeEdge,
  delta: { deltaX: number; deltaY: number },
) => Promise<FocusFloatingDisplaySettings>;
```

- [ ] Step 3：在 `electron/preload.ts` 导入类型并暴露：

```ts
focusFloatingResizeByDelta: (
  edge: FocusFloatingResizeEdge,
  delta: { deltaX: number; deltaY: number },
): Promise<FocusFloatingDisplaySettings> =>
  ipcRenderer.invoke('focus-floating:resize-by-delta', edge, delta),
```

- [ ] Step 4：在 `electron/main.ts` 注册 IPC：

```ts
ipcMain.handle('focus-floating:resize-by-delta', (_event, edge, delta) =>
  focusFloatingWindowManager?.resizeByDelta(edge, delta) ?? DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS);
```

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/main.test.ts --reporter=verbose
```

Expected: main IPC 测试通过或只剩 manager 缺方法的失败。

## 7. Task E：实现主进程 setBounds 缩放

**Files:**
- Modify: `electron/focusFloatingWindow.ts`
- Modify: `electron/focusFloatingWindow.test.ts`

- [ ] Step 1：扩展 manager interface：

```ts
resizeByDelta: (
  edge: FocusFloatingResizeEdge,
  delta: { deltaX: number; deltaY: number },
) => FocusFloatingDisplaySettings;
```

- [ ] Step 2：实现 `normalizeResizeDelta`，只接受有限数字，异常值按 `0`。
- [ ] Step 3：实现 `resizeBoundsByDelta(bounds, edge, delta)`：
  - `e` 增加宽度 `deltaX`。
  - `w` 减少宽度 `deltaX`，并移动 `x += oldWidth - nextWidth`。
  - `s` 增加高度 `deltaY`。
  - `n` 减少高度 `deltaY`，并移动 `y += oldHeight - nextHeight`。
  - 宽高 clamp 到 `FOCUS_FLOATING_SIZE_LIMITS`。
- [ ] Step 4：实现 `applyBounds(nextBounds)`：
  - 先 `constrainBoundsToDisplay(nextBounds, displays, primary, nextSize)`。
  - 调用 `floatingWindow.setBounds(constrainedBounds)`；若 mock/运行时缺少 `setBounds`，fallback 到 `setSize + setPosition`。
  - 写 `FOCUS_FLOATING_WINDOW_BOUNDS_KEY`。
  - 调用 `persistDisplaySizeFromBounds(constrainedBounds)`。
- [ ] Step 5：`applyWindowSizeAndBounds` 改为使用 `applyBounds`，确保设置面板缩小走同一链路。
- [ ] Step 6：`resizeByDelta` 如果窗口不存在或已销毁，则只返回当前 settings；否则按当前 bounds 计算并 `applyBounds`。

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: Electron 侧测试通过。

## 8. Task F：实现 renderer 自定义 handle

**Files:**
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
- Modify: `src/test/focusSession.test-utils.ts`

- [ ] Step 1：在组件中定义方向数组：

```ts
const RESIZE_EDGES: FocusFloatingResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
```

- [ ] Step 2：新增 `useFocusFloatingResizeHandles` hook：
  - 保存 active edge 和上一帧 pointer 坐标。
  - `pointermove` 时计算 delta，并调用 `window.electronAPI?.focusFloatingResizeByDelta?.(edge, delta)`。
  - 更新上一帧坐标。
  - `pointerup` / `pointercancel` 清理 active 状态。
- [ ] Step 3：在 `<main>` 内渲染 8 个 handle：

```tsx
{RESIZE_EDGES.map((edge) => (
  <span
    key={edge}
    data-testid={`focus-floating-resize-${edge}`}
    className={`focus-floating-window__resize-handle focus-floating-window__resize-handle--${edge}`}
    title={`调整悬浮窗大小 ${edge}`}
    aria-label={`调整悬浮窗大小 ${edge}`}
    onPointerDown={resizeHandlers.onPointerDown(edge)}
  />
))}
```

- [ ] Step 4：CSS 增加 handle：
  - 基础 `position: absolute; z-index: 7; -webkit-app-region: no-drag; background: transparent;`
  - 边命中宽度 `8px`，角命中 `14px`。
  - `n/s` 用 `ns-resize`，`e/w` 用 `ew-resize`，`ne/sw` 用 `nesw-resize`，`nw/se` 用 `nwse-resize`。
- [ ] Step 5：确保 `.focus-floating-window__close` 和 `.focus-floating-window__icon-button` z-index 不低于 handle 需求；按钮区域仍可点击。

Run:

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: renderer handle 测试通过。

## 9. Task G：文档同步与防复犯

**Files:**
- Modify: `docs/ai/GUARDRAILS.md`
- Modify: `docs/ai/TESTING.md`
- Modify: `docs/product/modules/focus-timer.md`

- [ ] Step 1：在 `docs/ai/GUARDRAILS.md` 误改台账增加：
  - 错误现象：透明悬浮窗原生边缘 resize 不生效，鼠标没有 resize 光标，设置缩小不可靠。
  - 错误方向：只改 `BrowserWindow.resizable` 并用 mock `resized` 事件验证。
  - 正确做法：透明窗口使用 renderer 自定义 resize handle + 主进程 setBounds + 真实交互 QA。
- [ ] Step 2：在 `docs/ai/TESTING.md` 更新悬浮窗测试边界：
  - 自定义 handle、cursor、pointer delta IPC、主进程 setBounds、设置面板缩小、真实窗口/Playwright 交互均需覆盖。
- [ ] Step 3：在 `docs/product/modules/focus-timer.md` 更新说明：
  - 悬浮窗可通过设置面板和边缘/角拖动调整尺寸，范围固定 `220..420`、`72..220`。

Run:

```powershell
rg -n "透明|resize|缩放|边缘|setBounds|handle|不可缩放|不可桌面边缘" docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
```

Expected: 文档包含新合同，不再把原生透明窗口 resize 当作唯一验证。

## 10. Task H：验证与提交

**Files:**
- No code files unless verification reveals a bug.

- [ ] Step 1：运行 Electron 定向测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

- [ ] Step 2：运行 renderer 定向测试。

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx --reporter=verbose
```

- [ ] Step 3：运行 Playwright fallback 视觉/交互 QA：
  - Browser plugin 当前未在会话可用工具中列出，记录为 `Browser plugin not available`。
  - 启动 renderer-only Vite，打开 `http://127.0.0.1:5180/?focusFloating=1`。
  - 检查 8 个 handle 存在、对应 cursor 样式正确、根容器无白底。
  - 覆盖 `220x96`、`260x128`、`420x220` 三档 bounding box 不重叠、不裁切。
- [ ] Step 4：若能启动 Electron dev app，额外用 Electron/Playwright 或手动脚本验证真实悬浮窗：
  - 打开悬浮窗。
  - 鼠标移到边缘应显示 resize 光标。
  - 拖动右下角变大。
  - 拖动左上角变小。
  - 主卡显示设置中的宽高同步变化。
- [ ] Step 5：运行收尾命令。

```powershell
npm run lint
npm run test
npm run build
npm run dev
```

- [ ] Step 6：提交完整修复闭环。

```powershell
git add src/types/index.ts src/global.d.ts electron/preload.ts electron/main.ts electron/main.test.ts electron/focusFloatingWindow.ts electron/focusFloatingWindow.test.ts src/focus-floating/FocusFloatingWindowApp.tsx src/focus-floating/FocusFloatingWindowApp.css src/focus-floating/FocusFloatingWindowApp.test.tsx src/test/focusSession.test-utils.ts docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
git commit -m "fix: 修复悬浮窗自定义边缘缩放" -m "- 为透明悬浮窗增加八向 resize handle，并通过主进程 setBounds 持久化尺寸
- 修复设置面板和边缘拖动缩小时窗口宽高不同步的问题
- 补充悬浮窗 resize 测试、产品说明和防复犯台账"
```

## 11. 验收清单

- [ ] 设置面板中调小宽度，悬浮窗实际宽度能减小。
- [ ] 设置面板中调小高度，悬浮窗实际高度能减小。
- [ ] 鼠标移到上、下、左、右边缘时显示对应 resize 光标。
- [ ] 鼠标移到四个角时显示对应对角 resize 光标。
- [ ] 拖动右/下边能放大或缩小窗口。
- [ ] 拖动左/上边能放大或缩小窗口，并保持被拖动边的语义。
- [ ] 尺寸始终限制在宽 `220..420`、高 `72..220`。
- [ ] resize 后 `focusFloatingWindow.display.width/height` 写回本地设置并广播。
- [ ] 主卡显示设置中的 Slider/InputNumber 与边缘拖动后的实际尺寸一致。
- [ ] 悬浮窗仍透明、无白底、圆角正常。
- [ ] 整卡仍可拖动，按钮仍可点击，resize handle 不遮挡按钮。
- [ ] 定向测试、`npm run lint`、`npm run test`、`npm run build`、最终 `npm run dev` 完成。

## 12. 自检

- 需求覆盖：已覆盖设置缩小失败、边缘没有 resize 光标、透明窗口原生 resize 失效、尺寸限制、持久化、广播、文档和验证。
- 路径检查：本文涉及文件均存在，新增计划文件位于 `docs/superpowers/plans/`。
- 占位检查：本文没有待补实现占位、未定义路径、模糊验证命令或“以后补”式表达。
- 架构取舍：没有牺牲透明圆角视觉；用自定义 handle 规避 Electron 透明窗口原生 resize 限制，主进程继续作为窗口尺寸 source of truth。
