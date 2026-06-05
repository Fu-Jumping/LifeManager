# 专注计时悬浮窗 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox syntax for tracking; all implementation and acceptance items below are marked complete after the final audit.

**Goal:** 为 LifeManager 桌面端实现一个真正置顶、低占用、可拖动、可与主专注页共享状态的专注计时悬浮窗。

**Architecture:** Electron 主进程拥有专注会话运行态和悬浮窗生命周期，renderer 只订阅状态并发起动作。专注记录保存必须复用 `src/commands/focus.ts` 的派生链路，通过主进程 DB adapter 注入 repository，避免 renderer 和悬浮窗各自维护计时状态。

**Tech Stack:** Electron 40、React 19、TypeScript 5.9、Vite 7、Ant Design 6、Lucide React、lowdb、Vitest。

---

## 0. 当前事实与硬约束

- 现有专注页入口是 `src/pages/FocusTimer.tsx`。
- 现有计时控制 hook 是 `src/pages/focus-timer/useFocusTimerController.ts`，目前运行态在 renderer 页面实例内。
- 现有专注记录派生写入在 `src/commands/focus.ts`，覆盖跨午夜拆分、`dailyStats`、任务 `timeSpent`、习惯记录、progress 派生。
- Electron 现有窗口入口在 `electron/main.ts`，preload API 在 `electron/preload.ts`，全局类型在 `src/global.d.ts`。
- 新悬浮窗不能绕过 `src/commands/focus.ts` 保存记录。
- 新悬浮窗位置是设备本地偏好，不进入 user sync contract。
- 每个稳定切片完成后提交一次 commit。
- 收尾验证顺序：`npm run lint`、`npm run test`、`npm run build`，最后额外运行 `npm run dev`。

## 1. Commit 切片总览

- Commit 1：共享类型、主进程会话运行态、主进程 focus command adapter、对应单元测试。
- Commit 2：Electron 悬浮窗管理器、IPC 注册、preload/global API、Electron 测试。
- Commit 3：renderer 共享会话 hook、FocusTimer 主页面接入、主卡悬浮窗入口、renderer 回归测试。
- Commit 4：独立悬浮窗 React UI、样式、窗口路由分流、UI 测试。
- Commit 5：文档更新、全量验证修正、最终启动验证。

## 2. Commit 1：主进程专注运行态

### Task 1.1：新增共享类型

**Files:**
- Create: `src/shared/focusSessionTypes.ts`
- Modify: `src/pages/focus-timer/types.ts`

- [x] Step 1：创建共享类型文件。

```ts
// src/shared/focusSessionTypes.ts
export type FocusSessionMode = 'pomodoro' | 'custom' | 'stopwatch';
export type FocusSessionStatus = 'idle' | 'running' | 'paused' | 'completed';

export type FocusSessionSelection =
  | { type: 'task'; taskId: string; label: string }
  | { type: 'habit'; habitId: string; label: string }
  | { type: 'custom'; label: string }
  | null;

export interface FocusSessionStartInput {
  mode: FocusSessionMode;
  customMinutes: number;
  initialTimeSeconds: number;
  selection: Exclude<FocusSessionSelection, null>;
  soundsEnabled: boolean;
}

export interface FocusSessionSnapshot {
  status: FocusSessionStatus;
  mode: FocusSessionMode;
  customMinutes: number;
  selection: FocusSessionSelection;
  hasStarted: boolean;
  isActive: boolean;
  timeSeconds: number;
  initialTimeSeconds: number;
  elapsedMs: number;
  startedAtMs: number | null;
  startedDate: string | null;
  startedTime: string | null;
  displayTime: string;
  statusLabel: '未开始' | '专注中' | '暂停中' | '已完成';
  modeStatusLabel: string;
  progressPercent: number;
  completedAtMs: number | null;
  lastEvent: 'idle' | 'started' | 'paused' | 'resumed' | 'stopped' | 'completed';
}

export interface FocusSessionStopOptions {
  save: boolean;
  completed?: boolean;
}
```

- [x] Step 2：在 `src/pages/focus-timer/types.ts` 中从共享类型复用 `FocusTimerMode` 和 `FocusSelection`，保持现有导出名兼容。

```ts
import type {
  FocusSessionMode,
  FocusSessionSelection,
} from '../../shared/focusSessionTypes';

export type FocusTimerMode = FocusSessionMode;
export type FocusSelection = FocusSessionSelection;
```

- [x] Step 3：运行类型相关定向测试。

```powershell
npx vitest run src/utils/focusTimer.test.ts src/pages/focus-timer/FocusTimerGardenScene.test.tsx --reporter=verbose
```

Expected: PASS。

### Task 1.2：先写主进程运行态失败测试

**Files:**
- Create: `electron/focusSessionRuntime.test.ts`

- [x] Step 1：写倒计时完成只保存一次的测试。

```ts
// electron/focusSessionRuntime.test.ts
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFocusSessionRuntime } from './focusSessionRuntime';

describe('focus session runtime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-05T09:00:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('completes a countdown once and persists through the injected focus command', async () => {
    const addFocusSession = vi.fn(async () => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      emitSnapshot: vi.fn(),
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });

    vi.advanceTimersByTime(61_000);
    await Promise.resolve();

    expect(runtime.getSnapshot()).toEqual(expect.objectContaining({
      status: 'completed',
      hasStarted: false,
      isActive: false,
      displayTime: '01:00',
      progressPercent: 100,
    }));
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-06-05',
      startTime: '09:00',
      duration: 1,
      tag: '写计划',
    }));
  });
});
```

- [x] Step 2：写暂停期间不累加时间的测试。

```ts
it('does not count elapsed time while paused and resumes from the paused value', async () => {
  const runtime = createFocusSessionRuntime({
    addFocusSession: vi.fn(async () => {}),
    emitSnapshot: vi.fn(),
    now: () => Date.now(),
    setInterval: global.setInterval,
    clearInterval: global.clearInterval,
  });

  await runtime.start({
    mode: 'stopwatch',
    customMinutes: 25,
    initialTimeSeconds: 0,
    selection: { type: 'task', taskId: 'task-1', label: '阅读论文' },
    soundsEnabled: true,
  });

  vi.advanceTimersByTime(3_000);
  runtime.pause();
  vi.advanceTimersByTime(5_000);

  expect(runtime.getSnapshot()).toEqual(expect.objectContaining({
    status: 'paused',
    displayTime: '00:03',
    elapsedMs: 3000,
  }));

  runtime.resume();
  vi.advanceTimersByTime(2_000);

  expect(runtime.getSnapshot()).toEqual(expect.objectContaining({
    status: 'running',
    displayTime: '00:05',
  }));
});
```

- [x] Step 3：写低于 1 分钟手动停止不保存的测试。

```ts
it('does not persist a manual stop shorter than one minute', async () => {
  const addFocusSession = vi.fn(async () => {});
  const runtime = createFocusSessionRuntime({
    addFocusSession,
    emitSnapshot: vi.fn(),
    now: () => Date.now(),
    setInterval: global.setInterval,
    clearInterval: global.clearInterval,
  });

  await runtime.start({
    mode: 'stopwatch',
    customMinutes: 25,
    initialTimeSeconds: 0,
    selection: { type: 'habit', habitId: 'habit-1', label: '冥想' },
    soundsEnabled: true,
  });

  vi.advanceTimersByTime(20_000);
  await runtime.stop({ save: true });

  expect(addFocusSession).not.toHaveBeenCalled();
  expect(runtime.getSnapshot()).toEqual(expect.objectContaining({
    status: 'idle',
    displayTime: '00:00',
  }));
});
```

- [x] Step 4：确认测试失败。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusSessionRuntime.test.ts --reporter=verbose
```

Expected: FAIL，原因是 `./focusSessionRuntime` 不存在。

### Task 1.3：实现运行态

**Files:**
- Create: `electron/focusSessionRuntime.ts`

- [x] Step 1：实现格式化和初始 snapshot。

```ts
const formatTime = (seconds: number): string => {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainingSeconds = safeSeconds % 60;
  const mmss = `${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
  return hours > 0 ? `${hours.toString().padStart(2, '0')}:${mmss}` : mmss;
};
```

- [x] Step 2：实现 `createFocusSessionRuntime(deps)`，内部字段包括 `mode`、`selection`、`startedAtMs`、`runningSinceMs`、`elapsedMsSnapshot`、`timerId`、`didComplete`。
- [x] Step 3：实现 `start(input)`：
  - idle/completed 才允许新启动。
  - 记录 `startedDate` 和 `startedTime`。
  - `status` 置为 `running`。
  - 立即 emit snapshot。
  - 启动 1 秒 tick。
- [x] Step 4：实现 `pause()`：
  - 仅 running 有效。
  - 把 `now - runningSinceMs` 累加进 `elapsedMsSnapshot`。
  - 清空 `runningSinceMs`。
  - `status` 置为 `paused`。
- [x] Step 5：实现 `resume()`：
  - 仅 paused 有效。
  - 设 `runningSinceMs = now()`。
  - `status` 置为 `running`。
- [x] Step 6：实现 `stop({ save, completed })`：
  - 清理 interval。
  - 如果 `save === true`，计算分钟数。
  - 手动停止且不足 1 分钟不保存。
  - 完成倒计时按至少 1 分钟保存。
  - 保存 payload 包含 `date`、`startTime`、`endTime`、`duration`、`tag`、`taskId`、`habitId`。
  - 保存后重置为 idle；倒计时自动完成后保留 completed snapshot。
- [x] Step 7：实现 `tick()`：
  - 每秒刷新 snapshot。
  - 倒计时 `timeSeconds <= 0` 时调用完成保存。
  - 用 `didComplete` 防止重复保存。
- [x] Step 8：实现订阅接口：
  - `getSnapshot()`
  - `subscribe(listener)`
  - `dispose()`
- [x] Step 9：运行测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusSessionRuntime.test.ts --reporter=verbose
```

Expected: PASS。

### Task 1.4：主进程 DB adapter 复用 focus command

**Files:**
- Create: `electron/focusSessionCommandAdapter.ts`
- Create: `electron/focusSessionCommandAdapter.test.ts`

- [x] Step 1：写失败测试：mock `electron/db.ts` 的 `getMainDB()`，构造包含空 `focusLogs/dailyStats/tasks/habits/habitRecords/progressRecords` 的内存 DB。
- [x] Step 2：在测试中调用 `createMainProcessFocusSessionCommands().addFocusSession()`，传入 1 分钟自定义专注记录。
- [x] Step 3：断言内存 DB 中 `focusLogs` 新增记录，`dailyStats` 同步增加当天专注时长。
- [x] Step 4：断言内存 DB 的 `write()` 被调用，证明落库路径经过主进程 DB adapter。
- [x] Step 5：确认测试失败。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusSessionCommandAdapter.test.ts --reporter=verbose
```

Expected: FAIL，原因是 `./focusSessionCommandAdapter` 不存在。

- [x] Step 6：实现 adapter：
  - 从 `electron/db.ts` 的 `getMainDB()` 读取 DB。
  - 构造 `appRepo.readSnapshot()`、`appRepo.writeCollection()`。
  - 为 `focusRepo`、`taskRepo`、`progressRepo`、`habitRepo` 提供 `writeAll/writeHabitRecords`。
  - 调用 `createFocusCommands({ appRepo, focusRepo, taskRepo, progressRepo, habitRepo })`。
- [x] Step 7：定向运行。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusSessionCommandAdapter.test.ts electron/focusSessionRuntime.test.ts --reporter=verbose
```

Expected: PASS。

### Task 1.5：提交 Commit 1

- [x] Step 1：运行 commit 前状态检查。

```powershell
git status --short
```

- [x] Step 2：提交。

```powershell
git add src/shared/focusSessionTypes.ts src/pages/focus-timer/types.ts electron/focusSessionRuntime.ts electron/focusSessionRuntime.test.ts electron/focusSessionCommandAdapter.ts electron/focusSessionCommandAdapter.test.ts
git commit -m "feat: add focus session runtime"
```

## 3. Commit 2：Electron 悬浮窗与 IPC

### Task 2.1：新增悬浮窗管理器测试

**Files:**
- Create: `electron/focusFloatingWindow.test.ts`

- [x] Step 1：写 BrowserWindow mock，记录 constructor options、`setAlwaysOnTop()`、`setSkipTaskbar()`、`loadURL/loadFile()`、`show()`、`hide()`、`getBounds()` 调用。
- [x] Step 2：写 screen mock，提供一个主屏 `workArea: { x: 0, y: 0, width: 1920, height: 1040 }`。
- [x] Step 3：写 store mock，提供 `get()` 和 `set()`。
- [x] Step 4：写创建参数测试，断言：
  - `width: 260`
  - `height: 128`
  - `minWidth/maxWidth: 260`
  - `minHeight/maxHeight: 128`
  - `frame: false`
  - `resizable: false`
  - `skipTaskbar: true`
  - `alwaysOnTop` 被设置为普通浮层。
- [x] Step 5：写位置恢复测试，断言保存位置在显示器工作区内时复用。
- [x] Step 6：写位置丢失测试，断言超出当前显示器时回主屏右下角。
- [x] Step 7：写移动保存测试，触发 `moved`/`resized` listener 后 `store.set('focusFloatingWindow.bounds', bounds)` 被调用。
- [x] Step 8：写全屏隐藏恢复测试，断言用户手动打开过时退出全屏恢复。
- [x] Step 9：运行失败测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: FAIL，原因是管理器不存在。

### Task 2.2：实现悬浮窗管理器

**Files:**
- Create: `electron/focusFloatingWindow.ts`

- [x] Step 1：定义常量：

```ts
export const FOCUS_FLOATING_WINDOW_WIDTH = 260;
export const FOCUS_FLOATING_WINDOW_HEIGHT = 128;
export const FOCUS_FLOATING_WINDOW_BOUNDS_KEY = 'focusFloatingWindow.bounds';
```

- [x] Step 2：实现 `constrainBoundsToDisplay(bounds, displays)`：
  - 优先使用包含原 bounds 中心点的 display。
  - 不存在则使用 primary display。
  - x/y clamp 到 `workArea`。
- [x] Step 3：实现 `createFocusFloatingWindowManager(deps)`：
  - 依赖 `BrowserWindow`、`screen`、`store`、`mainWindowGetter`、`loadWindowUrl`、`revealMainWindow`。
- [x] Step 4：实现 `show()`：
  - 已存在且未销毁则 show。
  - 不存在则创建 `BrowserWindow`。
  - 创建后 `setAlwaysOnTop(true, 'floating')`。
  - 加载 `?focusFloating=1`。
- [x] Step 5：实现 `hide()`，只隐藏不停止计时。
- [x] Step 6：实现 `toggle()`。
- [x] Step 7：实现 `handleMoveOrResize()` 保存 bounds 到 Electron store。
- [x] Step 8：实现 `setMainFullscreen(active)`：
  - active 时隐藏。
  - inactive 且本轮用户打开过时恢复。
- [x] Step 9：实现 `dispose()`。
- [x] Step 10：运行测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: PASS。

### Task 2.3：注册 IPC

**Files:**
- Modify: `electron/main.ts`
- Modify: `electron/main.test.ts`

- [x] Step 1：在 `electron/main.test.ts` 加失败测试，断言注册以下 channel：
  - `focus-session:get-snapshot`
  - `focus-session:start`
  - `focus-session:pause`
  - `focus-session:resume`
  - `focus-session:stop`
  - `focus-floating:show`
  - `focus-floating:hide`
  - `focus-floating:toggle`
  - `focus-floating:reveal-main`
- [x] Step 2：在 `electron/main.ts` app ready 后创建 runtime 和 floating manager。
- [x] Step 3：IPC handler 调用 runtime/manager。
- [x] Step 4：runtime snapshot 更新时广播到所有可信窗口：
  - 主窗口
  - 悬浮窗
- [x] Step 5：`window-control:set-fullscreen` handler 中同步调用 floating manager 的 fullscreen 状态。
- [x] Step 6：`before-quit` 中如果 runtime 有 running/paused，会弹确认：
  - 按钮：`退出并结束专注`、`取消`
  - 取消时 prevent quit。
- [x] Step 7：运行 Electron main 测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/main.test.ts electron/focusFloatingWindow.test.ts electron/focusSessionRuntime.test.ts --reporter=verbose
```

Expected: PASS。

### Task 2.4：preload 与全局类型

**Files:**
- Modify: `electron/preload.ts`
- Modify: `src/global.d.ts`

- [x] Step 1：在 preload 暴露 API：

```ts
focusSessionGetSnapshot: () => ipcRenderer.invoke('focus-session:get-snapshot'),
focusSessionStart: (input) => ipcRenderer.invoke('focus-session:start', input),
focusSessionPause: () => ipcRenderer.invoke('focus-session:pause'),
focusSessionResume: () => ipcRenderer.invoke('focus-session:resume'),
focusSessionStop: (options) => ipcRenderer.invoke('focus-session:stop', options),
focusSessionSubscribe: (callback) => {
  const listener = (_event, snapshot) => callback(snapshot);
  ipcRenderer.on('focus-session:snapshot', listener);
  return () => ipcRenderer.removeListener('focus-session:snapshot', listener);
},
focusFloatingShow: () => ipcRenderer.invoke('focus-floating:show'),
focusFloatingHide: () => ipcRenderer.invoke('focus-floating:hide'),
focusFloatingToggle: () => ipcRenderer.invoke('focus-floating:toggle'),
focusFloatingRevealMain: () => ipcRenderer.invoke('focus-floating:reveal-main'),
```

- [x] Step 2：在 `src/global.d.ts` 增加对应类型。
- [x] Step 3：运行类型检查。

```powershell
npx tsc -b --pretty false
```

Expected: PASS。

### Task 2.5：提交 Commit 2

```powershell
git add electron/main.ts electron/main.test.ts electron/preload.ts src/global.d.ts electron/focusFloatingWindow.ts electron/focusFloatingWindow.test.ts
git commit -m "feat: add focus floating window ipc"
```

## 4. Commit 3：主专注页接入共享会话

### Task 3.1：新增 renderer hook 测试

**Files:**
- Create: `src/pages/focus-timer/useFocusSessionBridge.test.tsx`
- Create: `src/pages/focus-timer/useFocusSessionBridge.ts`

- [x] Step 1：写失败测试：初次 mount 调用 `focusSessionGetSnapshot` 并订阅 snapshot。
- [x] Step 2：写失败测试：`start()` 调用 `focusSessionStart(input)`。
- [x] Step 3：写失败测试：`pause/resume/stop` 分别调用 IPC。
- [x] Step 4：运行失败测试。

```powershell
npx vitest run src/pages/focus-timer/useFocusSessionBridge.test.tsx --reporter=verbose
```

Expected: FAIL。

### Task 3.2：实现 bridge hook

**Files:**
- Create: `src/pages/focus-timer/useFocusSessionBridge.ts`

- [x] Step 1：实现 fallback idle snapshot，用于非 Electron 测试环境。
- [x] Step 2：实现 `useFocusSessionBridge()` 返回：
  - `snapshot`
  - `start(input)`
  - `pause()`
  - `resume()`
  - `stop(options)`
  - `showFloating()`
  - `toggleFloating()`
- [x] Step 3：订阅 `focusSessionSubscribe` 并清理 listener。
- [x] Step 4：运行测试。

```powershell
npx vitest run src/pages/focus-timer/useFocusSessionBridge.test.tsx --reporter=verbose
```

Expected: PASS。

### Task 3.3：改造 `useFocusTimerController`

**Files:**
- Modify: `src/pages/focus-timer/useFocusTimerController.ts`
- Modify: `src/pages/focus-timer/useFocusTimerController.test.tsx`

**Completion note:** Step 7 的早期完成提醒设计已在第 8 节修正；最终实现由主进程完成事件单播和全局 renderer 订阅负责播放音效与轻提示。

- [x] Step 1：先加测试：当 bridge snapshot 为 running 时，controller state 显示同一时间。
- [x] Step 2：先加测试：controller start 调用 bridge start，且 selection 为空时提示。
- [x] Step 3：保留现有 controller 对外 shape，不改 `FocusMainCard` 大量调用点。
- [x] Step 4：把内部 `setInterval` 计时逻辑替换为 bridge snapshot。
- [x] Step 5：保留 mode/customMinutes 的 idle 编辑能力。
- [x] Step 6：`requestStop()` 保留确认弹窗，但确认后调用 bridge stop。
- [x] Step 7：完成事件从 snapshot `lastEvent === 'completed'` 检测：
  - 播放 `end` 音效。
  - message success。
  - 刷新 records/targets 的触发留给 `FocusTimer.tsx`。
- [x] Step 8：运行现有 controller 测试。

```powershell
npx vitest run src/pages/focus-timer/useFocusTimerController.test.tsx src/pages/FocusTimer.pauseResume.test.tsx --reporter=verbose
```

Expected: PASS。

### Task 3.4：主专注页添加悬浮窗入口

**Files:**
- Modify: `src/pages/focus-timer/FocusMainCard.tsx`
- Modify: `src/pages/focus-timer/FocusTimerGardenScene.css`
- Modify: `src/pages/focus-timer/FocusTimerGardenScene.test.tsx`

- [x] Step 1：加失败测试：主卡工具栏出现“打开悬浮窗”按钮。
- [x] Step 2：按钮位置放在全屏按钮附近。
- [x] Step 3：点击时：
  - 未开始且无 selection：提示“请先选择专注内容”。
  - 已有 selection 或已运行：调用 `focusFloatingToggle()`。
- [x] Step 4：图标使用 Lucide `PanelTopOpen` 或 `PictureInPicture2`。
- [x] Step 5：运行主卡测试。

```powershell
npx vitest run src/pages/focus-timer/FocusTimerGardenScene.test.tsx --reporter=verbose
```

Expected: PASS。

### Task 3.5：FocusTimer 页面完成联动

**Files:**
- Modify: `src/pages/FocusTimer.tsx`
- Modify: `src/pages/FocusTimer.notificationSync.test.tsx`
- Modify: `src/pages/FocusTimer.crossMidnight.test.tsx`

- [x] Step 1：加测试：共享 snapshot 完成后，页面刷新记录与目标列表。
- [x] Step 2：加测试：`syncFocusReminderState` 读取共享 snapshot 的 `hasStarted/isActive/startedAtMs/elapsedMs`。
- [x] Step 3：完成事件后刷新 `records.refreshFocusRecords()` 和 `targets.refreshTargets()`。
- [x] Step 4：`focus-timer-status` 和 `syncFocusReminderState` 改读共享 snapshot。
- [x] Step 5：外部 task/habit quick start 仍走当前页面 selection 设置后 start。
- [x] Step 6：运行定向测试。

```powershell
npx vitest run src/pages/FocusTimer.pauseResume.test.tsx src/pages/FocusTimer.crossMidnight.test.tsx src/pages/FocusTimer.notificationSync.test.tsx --reporter=verbose
```

Expected: PASS。

### Task 3.6：提交 Commit 3

```powershell
git add src/pages/FocusTimer.tsx src/pages/focus-timer/useFocusSessionBridge.ts src/pages/focus-timer/useFocusSessionBridge.test.tsx src/pages/focus-timer/useFocusTimerController.ts src/pages/focus-timer/useFocusTimerController.test.tsx src/pages/focus-timer/FocusMainCard.tsx src/pages/focus-timer/FocusTimerGardenScene.css src/pages/focus-timer/FocusTimerGardenScene.test.tsx src/pages/FocusTimer.*.test.tsx
git commit -m "feat: connect focus page to shared session"
```

## 5. Commit 4：独立悬浮窗 UI

### Task 4.1：入口分流

**Files:**
- Modify: `src/main.tsx`
- Create: `src/focus-floating/FocusFloatingWindowApp.tsx`
- Create: `src/focus-floating/FocusFloatingWindowApp.css`
- Create: `src/focus-floating/FocusFloatingWindowApp.test.tsx`

- [x] Step 1：写失败测试：mock `window.electronAPI.focusSessionGetSnapshot/focusSessionSubscribe`，`FocusFloatingWindowApp` 渲染 running snapshot 的时间、状态、目标。
- [x] Step 2：写失败测试：pause 按钮在 running 时调用 `focusSessionPause`。
- [x] Step 3：写失败测试：pause 按钮在 paused 时调用 `focusSessionResume`。
- [x] Step 4：写失败测试：关闭按钮调用 `focusFloatingHide`。
- [x] Step 5：写失败测试：返回按钮调用 `focusFloatingRevealMain`。
- [x] Step 6：实现 `src/main.tsx` 分流：`new URLSearchParams(window.location.search).get('focusFloating') === '1'` 时只渲染悬浮窗 app。
- [x] Step 7：确认常规路径仍渲染原 `App`，`notes-export=1` 仍优先渲染 Notes 导出 app。

### Task 4.2：实现小窗 UI

**Files:**
- Create: `src/focus-floating/FocusFloatingWindowApp.tsx`
- Create: `src/focus-floating/FocusFloatingWindowApp.css`

- [x] Step 1：根容器固定 `width: 260px; height: 128px; overflow: hidden;`。
- [x] Step 2：根容器设置 `WebkitAppRegion: drag`。
- [x] Step 3：所有按钮设置 `WebkitAppRegion: no-drag`。
- [x] Step 4：右上角关闭按钮：
  - icon: `X`
  - title: `隐藏悬浮窗`
  - action: `focusFloatingHide`
- [x] Step 5：中心环形进度：
  - 使用原生 SVG，避免 AntD 在小窗引入过多布局。
  - `progressPercent` 映射 stroke offset。
  - 环内时间大号白字黑影。
  - 环内小状态文案。
- [x] Step 6：目标文本：
  - 单行省略。
  - 用 `ResizeObserver` 检查 `scrollWidth > clientWidth`。
  - 仅溢出时加 `is-marquee` class。
- [x] Step 7：底部按钮：
  - running：`Pause`
  - paused：`Play`
  - idle/completed：禁用 pause/play。
  - 返回按钮 icon: `Undo2` 或 `ExternalLink`，title `返回专注时钟`。
- [x] Step 8：状态 class：
  - `data-status="running"` 绿色微动。
  - `data-status="paused"` 琥珀。
  - `data-status="completed"` 柔金完成卡。
- [x] Step 9：轻装饰：
  - 少量 CSS 叶片/露珠，不使用重图片资产。
  - 不遮挡时间和按钮。
- [x] Step 10：运行 UI 测试。

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: PASS。

### Task 4.3：视觉与响应式自查

- [x] Step 1：用 renderer-only 启动小窗页面。

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
```

- [x] Step 2：浏览器打开：

```text
http://127.0.0.1:5180/?focusFloating=1
```

- [x] Step 3：检查：
  - 260x128 内没有文字重叠。
  - running/paused/completed 三态颜色可区分。
  - 深色桌面背景和浅色桌面背景上边界可读。
  - 按钮不会被 marquee 文字遮挡。

### Task 4.4：提交 Commit 4

```powershell
git add src/main.tsx src/focus-floating/FocusFloatingWindowApp.tsx src/focus-floating/FocusFloatingWindowApp.css src/focus-floating/FocusFloatingWindowApp.test.tsx
git commit -m "feat: add focus floating window ui"
```

## 6. Commit 5：文档与全量验证

### Task 5.1：更新 AI 文档

**Files:**
- Modify: `docs/ai/README.md`
- Modify: `docs/ai/FEATURE_MAP.md`
- Modify: `docs/ai/LOCATIONS.md`
- Modify: `docs/ai/ARCHITECTURE.md`
- Modify: `docs/ai/TESTING.md`

- [x] Step 1：在 `docs/ai/README.md` 近期 FocusTimer 条目补充悬浮窗能力。
- [x] Step 2：在 `FEATURE_MAP.md` 的 FocusTimer 模块补充：
  - 主进程 runtime。
  - floating manager。
  - floating renderer。
  - 关键测试。
- [x] Step 3：在 `LOCATIONS.md` 增加“专注悬浮窗”定位入口。
- [x] Step 4：在 `ARCHITECTURE.md` 增加主进程专注运行态 source of truth 说明。
- [x] Step 5：在 `TESTING.md` 增加悬浮窗定向测试命令。

### Task 5.2：更新产品文档

**Files:**
- Modify: `docs/product/modules/focus-timer.md`

- [x] Step 1：补充用户能力：
  - 手动打开悬浮窗。
  - 置顶显示。
  - 暂停/继续/返回/隐藏。
  - 完成提醒。
- [x] Step 2：补充行为边界：
  - 关闭只隐藏。
  - 不跨重启恢复运行态。
  - 主窗口托盘隐藏时继续显示。
  - 全屏沉浸时自动隐藏。

### Task 5.3：文档提交

```powershell
git add docs/ai/README.md docs/ai/FEATURE_MAP.md docs/ai/LOCATIONS.md docs/ai/ARCHITECTURE.md docs/ai/TESTING.md docs/product/modules/focus-timer.md docs/superpowers/plans/2026-06-05-focus-floating-window-implementation-plan.md
git commit -m "docs: document focus floating window"
```

### Task 5.4：最终验证

- [x] Step 1：运行 lint。

```powershell
npm run lint
```

Expected: exit code 0。

- [x] Step 2：运行全量测试。

```powershell
npm run test
```

Expected: exit code 0。

- [x] Step 3：运行 build。

```powershell
npm run build
```

Expected: exit code 0。

- [x] Step 4：如 build 产生构建产物，不把 `dist/`、`dist-electron/`、`release/` 作为源码提交。

```powershell
git status --short
```

- [x] Step 5：最后运行 dev 启动验证。

```powershell
npm run dev
```

Expected: Electron 应用能启动。若端口占用，按 `docs/ai/TESTING.md` 先排查 LifeManager 相关 `node.exe/electron.exe` 残留后重跑。

### Task 5.5：最终提交或修正提交

- [x] Step 1：如果验证中修了代码，按对应切片补 commit。
- [x] Step 2：最终 `git status --short` 只允许出现用户明确不要求处理的无关文件。
- [x] Step 3：完成说明中列出：
  - 已提交的 commit 列表。
  - 已运行的验证命令。
  - 未验证项或残余风险。

## 7. 验收清单

- [x] 主页面可以手动打开/隐藏悬浮窗。
- [x] 空闲且无选择时打开悬浮窗会提示回专注页选择内容。
- [x] 小窗固定 `260x128`，不可缩放，不进任务栏/Alt-Tab。
- [x] 小窗整卡可拖，按钮区不可拖。
- [x] 小窗位置会记住，且不会恢复到屏幕外。
- [x] running/paused/completed 三态视觉正确。
- [x] 长专注内容仅溢出时跑马灯。
- [x] 小窗关闭只隐藏，不停止计时。
- [x] 暂停/继续按钮和主页面状态同步。
- [x] 返回按钮恢复主窗口并打开专注时钟页。
- [x] 主窗口最小化或托盘隐藏时，小窗继续显示。
- [x] FocusTimer 全屏沉浸时小窗自动隐藏，退出后按本轮打开状态恢复。
- [x] 应用真正退出且有进行中专注时弹确认。
- [x] 倒计时完成播放现有完成音并显示完成态。
- [x] 保存记录复用 `src/commands/focus.ts` 派生链路。
- [x] 跨午夜、任务耗时、习惯记录、dailyStats、progress 派生测试通过。
- [x] 文档已更新。
- [x] `lint/test/build/dev` 验证完成。

## 8. 2026-06-05 收尾缺陷修正计划

### 8.1 修正手动停止低于 1 分钟仍可能保存

**问题：** `electron/focusSessionRuntime.ts` 当前保存时长使用 `Math.round`，导致 30-59 秒手动停止可能四舍五入为 1 分钟并写入专注记录。

**用户使用角度：** 误触开始后半分钟结束，不应污染今日专注记录、任务耗时或习惯记录。

**产品经理设计角度：** “低于 1 分钟不保存”是专注记录可信度边界，派生数据必须以完整分钟为门槛。

**原子步骤：**

- [x] 在 `electron/focusSessionRuntime.test.ts` 增加 59 秒手动停止不保存的失败测试。
- [x] 将手动停止保存时长从四舍五入改为向下取整。
- [x] 保持倒计时自动完成仍至少保存 1 分钟。
- [x] 运行 `npx vitest run --config vitest.electron.config.ts electron/focusSessionRuntime.test.ts --reporter=verbose`。

### 8.2 修正只打开悬浮窗时完成提醒可能缺失

**问题：** 完成音与完成提示目前绑定在 `useFocusTimerController`，当主窗口不在专注页或 controller 未挂载时，主进程完成事件仍会进入 completed，但 renderer 可能没有播放完成音。

**用户使用角度：** 用户只看悬浮窗工作时，倒计时完成也必须听到现有完成音并看到轻提示。

**产品经理设计角度：** 专注会话 source of truth 已迁到主进程，完成提醒也应由全局 renderer 订阅承接，不依赖某个页面实例是否挂载。

**原子步骤：**

- [x] 在 `electron/main.test.ts` 增加完成事件只向一个可提醒 renderer 发送 `focus-session:completed` 的失败测试。
- [x] 在 `electron/main.ts` 中根据 `FocusSessionSnapshot.lastEvent/status/completedAtMs/startedAtMs` 去重，优先通知主窗口；主窗口不存在时通知悬浮窗，避免双响。
- [x] 在 `electron/preload.ts` 与 `src/global.d.ts` 暴露 `focusSessionOnCompleted(callback)`。
- [x] 在 `src/App.tsx` 增加全局完成监听，按现有 `focus.sounds.enabled/volume` 播放 `sounds/end.wav` 并显示“本次专注已完成”。
- [x] 在 `src/focus-floating/FocusFloatingWindowApp.tsx` 增加同一监听，作为主窗口不可用时的兜底提醒。
- [x] 移除 `useFocusTimerController` 中完成事件播放音效和成功提示，只保留 `onSessionCompleted` 数据刷新触发，避免主页面与全局监听双重提示。
- [x] 更新相关 renderer 测试，确认完成事件只触发刷新，不再由 controller 直接播放完成音。
- [x] 补充双窗口不可见兜底：可见主窗优先、可见小窗次之；若主窗口与小窗都不可见但主窗口未销毁，仍投递给主窗口播放完成音，避免托盘隐藏且小窗关闭时漏提醒。
- [x] 若完成事件没有任何可投递窗口，仍记录去重 key，避免后续重复 snapshot 产生延迟补响。
- [x] 运行定向测试：`npx vitest run --config vitest.electron.config.ts electron/main.test.ts electron/focusSessionRuntime.test.ts --reporter=verbose` 与 `npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/useFocusTimerController.test.tsx --reporter=verbose`。

### 8.3 提交与验证

- [x] 若上述修复通过定向测试，提交 `fix: 修正专注悬浮窗完成提醒与短时保存`，正文使用中文无序列表。
- [x] 之后重新运行最终验证链：`npm run lint`、`npm run test`、`npm run build`。
- [x] 检查 `git status --short`，不提交构建产物。
- [x] 最后额外运行 `npm run dev` 作为启动验证。

## 9. 2026-06-06 最终完成审计与渲染 QA 证据

### 9.1 提交证据

- [x] `f2fff55 docs: add focus floating window implementation plan`
- [x] `a7eac5a feat: add focus session runtime`
- [x] `b426949 feat: 添加专注悬浮窗 IPC`
- [x] `57f3a3a feat: 接入专注页共享会话`
- [x] `1a17526 feat: 添加专注悬浮窗界面`
- [x] `9a9cbb6 docs: 更新专注悬浮窗文档`
- [x] `9ec33ca fix: 修正专注悬浮窗完成提醒与短时保存`

### 9.2 自动化验证证据

- [x] `npm run lint`：exit code 0。
- [x] `npm run test`：exit code 0；renderer 273 个测试文件、1180 个用例通过；Electron 28 个测试文件、146 个用例通过。
- [x] `npm run build`：exit code 0。
- [x] `git status --short`：最终启动验证前为空；构建产物未进入提交。
- [x] `npm run dev`：Vite 启动成功并检测到 Electron 进程。
- [x] 定向 Electron 回归：`electron/focusSessionRuntime.test.ts`、`electron/focusSessionCommandAdapter.test.ts`、`electron/focusFloatingWindow.test.ts`、`electron/main.test.ts` 覆盖会话运行态、保存派生、悬浮窗窗口参数、位置恢复、全屏隐藏恢复、退出确认和完成事件单播。
- [x] 定向 renderer 回归：`src/pages/focus-timer/useFocusSessionBridge.test.tsx`、`src/pages/focus-timer/useFocusTimerController.test.tsx`、`src/focus-floating/FocusFloatingWindowApp.test.tsx`、`src/main.lazy.test.tsx` 覆盖共享状态订阅、主页面控制层、独立悬浮窗 UI 和入口分流。

### 9.3 Build Web Apps 渲染 QA 证据

- [x] 使用 renderer-only Vite 打开 `http://127.0.0.1:5180/?focusFloating=1`。
- [x] Browser plugin 本会话不可用，按 Build Web Apps 流程使用 Playwright fallback。
- [x] Page identity：URL 为 `http://127.0.0.1:5180/?focusFloating=1`，title 为 `lifemanager`。
- [x] Not blank：页面渲染 `aria-label="专注悬浮窗"` 的 `main`，内容包括 `10:00`、`专注中`、目标文本和按钮。
- [x] Framework overlay：未出现 Vite/React error overlay。
- [x] Console health：无 error/warning。
- [x] 尺寸：根节点实际 `getBoundingClientRect()` 为 `260x128`。
- [x] Running：`data-status="running"`，长目标文本触发 `is-marquee`。
- [x] Paused：点击 `暂停计时` 后变为 `data-status="paused"`，按钮变为 `继续专注`。
- [x] Completed：推送 completed snapshot 后变为 `data-status="completed"`，主按钮禁用，窗内 `role="status"` 显示 `本次专注已完成`。
- [x] 完成提示位置：notice rect 位于 root rect 内，没有撑开或溢出 `260x128` 小窗。
- [x] 关闭/返回：点击 `隐藏悬浮窗` 调用 `focusFloatingHide`，点击 `返回专注时钟` 调用 `focusFloatingRevealMain`。
- [x] 截图证据保存在系统临时目录：
  - `C:\Users\sky\AppData\Local\Temp\lifemanager-focus-floating-running.png`
  - `C:\Users\sky\AppData\Local\Temp\lifemanager-focus-floating-paused.png`
  - `C:\Users\sky\AppData\Local\Temp\lifemanager-focus-floating-completed.png`

### 9.4 设计取舍修正记录

- [x] 原计划 Task 3.3 中“controller 直接播放完成音和 message success”已被第 8 节修正：完成提醒由主进程 `focus-session:completed` 单播驱动，全局 app shell 或悬浮窗 fallback 订阅，避免 controller 未挂载漏提醒或双响。
- [x] 完成事件单播策略为：可见主窗口优先，可见悬浮窗次之；若二者都不可见但主窗口未销毁，仍投递给主窗口以播放完成音；完成事件按 `startedAtMs:completedAtMs` 去重。
- [x] 手动停止保存时长使用向下取整，59 秒不会保存为 1 分钟；倒计时完成仍至少保存 1 分钟。
