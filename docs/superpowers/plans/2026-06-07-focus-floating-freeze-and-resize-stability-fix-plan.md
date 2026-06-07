# Focus Floating Freeze And Resize Stability Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复安装版专注悬浮窗在拖动、缩放或长时间置顶时经常卡顿、未响应、卡死的问题。

**Architecture:** 将悬浮窗高频交互重新交给 Electron / Windows 原生窗口层处理。Renderer 只根据真实视口尺寸做本地响应式渲染，不再在 pointermove 中持续 IPC 调整窗口；主进程只在尺寸稳定后低频持久化并广播设备本地设置。

**Tech Stack:** Electron 40 `BrowserWindow`、React 19、TypeScript 5.9、Vitest、Playwright fallback。

---

## Root Cause Hypothesis

- 当前悬浮窗同时启用了 `BrowserWindow` 原生 resize 与 renderer 8 向自定义 resize 热区。
- Renderer 在每次 `pointermove` 中调用 `focusFloatingResizeByDelta` / `focusFloatingMoveByDelta`，主进程随即 `setContentBounds`、写入 Electron store 并广播设置。
- 原生窗口 resize 事件也在每个 `resize` tick 中写入 `focusFloatingWindow.display` 并广播，导致拖动或缩放时出现 IPC、磁盘写入、React rerender 的高频事件风暴。
- 安装版更容易暴露该问题，因为真实 Electron store 写盘、窗口管理器和置顶窗口同时参与，表现为悬浮窗卡顿、未响应或卡死。

## Files

- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 删除 renderer 自定义拖动 / 缩放 pointermove IPC。
  - 新增视口尺寸状态，让响应式 metrics 读取 `window.innerWidth / window.innerHeight`。
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
  - 移除自定义 resize layer / handles。
  - 根容器使用 `-webkit-app-region: drag`，按钮区使用 `no-drag`。
  - 保留统一圆角、无白底、响应式布局变量。
- Modify: `electron/focusFloatingWindow.ts`
  - 原生 `resize` 过程中只记录待保存尺寸。
  - 在 `resized` 或 debounce fallback 后提交一次 bounds / display settings。
  - 程序化尺寸更新仍立即持久化，设置面板可即时回显。
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 增加 renderer 不再发送高频 move/resize IPC 的回归测试。
  - 增加按真实视口尺寸计算响应式 metrics 的测试。
  - 更新 CSS 合同测试，删除自定义 resize handle 合同，保留原生 drag/no-drag 合同。
- Modify: `electron/focusFloatingWindow.test.ts`
  - 增加原生 resize 过程中不高频持久化 / 广播的测试。
  - 增加 `resized` 后只提交最终尺寸的测试。
- Modify: `docs/ai/GUARDRAILS.md`
  - 回填本次踩坑：悬浮窗不得在 pointermove 中高频 IPC resize/move，不得在 resize tick 中同步写盘广播。
- Modify: `docs/ai/TESTING.md`
  - 更新悬浮窗稳定性验证要求。

## Task 1: Renderer removes high-frequency window IPC

- [x] **Step 1: Write failing renderer tests**

Add tests in `src/focus-floating/FocusFloatingWindowApp.test.tsx`:

```ts
it('does not drive window move or resize through high-frequency renderer pointer IPC', async () => {
  const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
    status: 'running',
    selection: { type: 'custom', label: '稳定性测试' },
    hasStarted: true,
    isActive: true,
    displayTime: '04:20',
    statusLabel: '专注中',
    modeStatusLabel: '正计时 · 专注中',
  }));
  await flushEffects();

  const root = screen.getByTestId('focus-floating-window');

  await act(async () => {
    fireEvent.pointerDown(root, {
      button: 0,
      buttons: 1,
      clientX: 252,
      clientY: 124,
      screenX: 640,
      screenY: 480,
      pointerId: 21,
    });
    fireEvent.pointerMove(window, {
      buttons: 1,
      clientX: 280,
      clientY: 150,
      screenX: 668,
      screenY: 506,
      pointerId: 21,
    });
    await Promise.resolve();
  });

  expect(focusSession.api.focusFloatingResizeByDelta).not.toHaveBeenCalled();
  expect(focusSession.api.focusFloatingMoveByDelta).not.toHaveBeenCalled();
  expect(root).not.toHaveAttribute('data-resize-edge');
  expect(root).not.toHaveAttribute('data-dragging');
});
```

- [x] **Step 2: Run failing renderer test**

Run:

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: FAIL because current renderer sends pointermove IPC and renders resize handles.

- [x] **Step 3: Implement renderer simplification**

Change `FocusFloatingWindowApp.tsx`:

- Remove `useFocusFloatingWindowChrome`.
- Remove resize constants and resize handle rendering.
- Add `useFocusFloatingViewportSize()` using `window.innerWidth / innerHeight`, `resize` listener, and `requestAnimationFrame`.
- Build responsive metrics with `{ ...floatingDisplaySettings, width: viewport.width, height: viewport.height }`.
- Keep close / pause / reveal buttons as ordinary no-drag controls.

- [x] **Step 4: Update CSS**

Change `FocusFloatingWindowApp.css`:

- Remove `.focus-floating-window__resize-layer` and `.focus-floating-window__resize-handle*` rules.
- Set `.focus-floating-window { -webkit-app-region: drag; cursor: grab; }`.
- Keep `.focus-floating-window__icon-button`, `.focus-floating-window__actions`, `.focus-floating-window__close`, `.focus-floating-window__notice` as `-webkit-app-region: no-drag`.

- [x] **Step 5: Run renderer test green**

Run:

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: PASS.

## Task 2: Main process debounces native resize persistence

- [x] **Step 1: Write failing Electron tests**

Add tests in `electron/focusFloatingWindow.test.ts`:

```ts
it('does not persist or broadcast every native resize tick', async () => {
  const manager = createManager();
  await manager.show();
  const win = browserWindowInstances[0]!;
  storeSetMock.mockClear();
  win.webContents.send.mockClear();

  win.bounds = { x: 120, y: 140, width: 360, height: 180 };
  win.contentBounds = { x: 120, y: 140, width: 360, height: 180 };
  win.emit('resize');

  expect(storeSetMock).not.toHaveBeenCalledWith(
    FOCUS_FLOATING_WINDOW_DISPLAY_KEY,
    expect.anything(),
  );
  expect(win.webContents.send).not.toHaveBeenCalledWith(
    'focus-floating:display-settings',
    expect.anything(),
  );
});

it('persists and broadcasts only the final native resized bounds', async () => {
  const manager = createManager();
  await manager.show();
  const win = browserWindowInstances[0]!;
  storeSetMock.mockClear();
  win.webContents.send.mockClear();

  win.bounds = { x: 120, y: 140, width: 340, height: 150 };
  win.contentBounds = { x: 120, y: 140, width: 340, height: 150 };
  win.emit('resize');
  win.bounds = { x: 120, y: 140, width: 380, height: 190 };
  win.contentBounds = { x: 120, y: 140, width: 380, height: 190 };
  win.emit('resized');

  expect(manager.getDisplaySettings()).toEqual({
    layoutPreset: 'standard',
    showTargetName: true,
    width: 380,
    height: 190,
  });
  expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, {
    layoutPreset: 'standard',
    showTargetName: true,
    width: 380,
    height: 190,
  });
  expect(win.webContents.send).toHaveBeenCalledWith('focus-floating:display-settings', {
    layoutPreset: 'standard',
    showTargetName: true,
    width: 380,
    height: 190,
  });
});
```

- [x] **Step 2: Run failing Electron test**

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: FAIL because current `resize` listener persists immediately.

- [x] **Step 3: Implement final-size commit**

Change `electron/focusFloatingWindow.ts`:

- Replace `floatingWindow.on('resize', persistResizedWindowState)` with a low-frequency path.
- Add `scheduleNativeResizeCommit()` that records latest bounds and starts a short timer fallback.
- Keep `floatingWindow.on('resized', commitNativeResizeState)` for final commit.
- Clear timers in `closed` and `dispose`.
- Programmatic `updateDisplaySettings()` still calls `applyWindowSizeAndBounds()` and persists immediately.

- [x] **Step 4: Run Electron test green**

Run:

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: PASS.

## Task 3: Documentation and verification

- [x] **Step 1: Update guardrails**

Add one 2026-06-07 FocusTimer entry to `docs/ai/GUARDRAILS.md`:

- 错误现象：安装版悬浮窗拖动 / 缩放后卡顿、未响应或卡死。
- 正确做法：原生窗口层负责高频拖动 / 缩放；renderer 不在 pointermove 中持续 IPC；主进程不在每个 resize tick 同步写盘广播。

- [x] **Step 2: Update testing docs**

Update `docs/ai/TESTING.md` FocusTimer section:

- 悬浮窗稳定性测试必须验证拖动 / 缩放期间没有高频 IPC resize/move。
- 原生 resize 应只在最终尺寸稳定后保存 `focusFloatingWindow.display`。

- [x] **Step 3: Run targeted validation**

Run:

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx src/focus-floating/focusFloatingDisplaySettings.test.ts --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: PASS.

- [x] **Step 4: Run full validation**

Run:

```powershell
npm run lint
npm run test
npm run build
```

Expected: all PASS.

- [x] **Step 5: Final startup validation**

Run after every other validation:

```powershell
npm run dev
```

Expected: dev server starts without new fatal errors.

- [ ] **Step 6: Commit once**

Commit message:

```text
fix: 修复专注悬浮窗卡顿未响应

- 移除悬浮窗 renderer 高频拖动和缩放 IPC
- 改为原生窗口拖动缩放与低频尺寸持久化
- 补充安装版卡顿防复犯文档和回归测试
```

## Acceptance Checklist

- [ ] 悬浮窗打开后不再渲染自定义 resize layer。
- [ ] 拖动悬浮窗本体不再触发 renderer `focusFloatingMoveByDelta` 高频 IPC。
- [ ] 边缘缩放不再触发 renderer `focusFloatingResizeByDelta` 高频 IPC。
- [ ] 悬浮窗内容仍随真实窗口宽高响应式变化。
- [ ] 主进程只在 `resized` 或 debounce fallback 后保存最终尺寸。
- [ ] 设置面板修改宽高仍能立即改变真实窗口尺寸。
- [ ] 圆角、无白底、按钮可点、返回主窗口、暂停 / 继续均不回归。
- [ ] `docs/ai/GUARDRAILS.md` 和 `docs/ai/TESTING.md` 已同步更新。
