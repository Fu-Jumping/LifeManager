# 专注悬浮窗退出残留与窗口圆角修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复专注悬浮窗打开后取消退出会进入半退出残留状态的问题，并优化悬浮窗圆角与边框观感。

**Architecture:** 关闭窗口入口仍由 `trayManager` 统一处理，真正应用退出仍由 `before-quit` 做专注会话保护。`trayManager` 的 quitting 状态必须可回滚，只有退出最终确认后才进入不可拦截退出态；主窗口恢复必须能在 `mainWindow` 为 null 或已销毁时重建窗口。悬浮窗 UI 只调整固定小窗的 CSS 外观，不改变尺寸、IPC、计时状态或控件数量。

**Tech Stack:** Electron 40、React 19、TypeScript 5.9、Vite 7、Vitest、Playwright fallback。

---

## 0. 根因与约束

- 根因：`trayManager.quitApp()` 在调用 `app.quit()` 前把内部 `isQuitting` 置为 true；如果 `before-quit` 因专注会话弹窗选择“取消”执行 `preventDefault()`，`trayManager` 没有复原 `isQuitting`，下一次主窗口 `close` 事件就不再拦截，主窗口被销毁，悬浮窗和进程残留。
- 退出确认链路必须保持两层：
  - 第一层：关闭窗口时的“退出程序 / 隐藏到系统托盘”偏好。
  - 第二层：真正退出前，如果有 running/paused 专注，则弹“退出并结束专注 / 取消”。
- 用户取消第二层确认时，应用必须完整回到可继续使用状态。
- 悬浮窗仍固定 `260x128`，不新增控件，不改变窗口置顶级别。
- 任何代码行为变化都必须测试先行。
- 提交格式必须为英文关键字 + 中文摘要 + 中文无序列表正文。

## 1. Task A：补充退出状态机失败测试

**Files:**
- Modify: `electron/trayManager.test.ts`
- Modify: `electron/main.test.ts`

- [ ] Step 1：在 `electron/trayManager.test.ts` 添加失败测试：`quitApp()` 后允许取消退出并重新拦截 close。

```ts
it('can cancel a pending quit so the next close is intercepted again', async () => {
  const { createTrayManager } = await import('./trayManager');

  const quitApp = vi.fn();
  const manager = createTrayManager({
    getCloseAction: () => 'quit',
    saveCloseAction: vi.fn(),
    confirmCloseAction: vi.fn(),
    quitApp,
    restoreMainWindow: vi.fn(),
    iconPath: 'build/icon.ico',
  });

  const win = {
    hide: vi.fn(),
    isDestroyed: () => false,
  } as any;
  const firstEvent = { preventDefault: vi.fn() } as any;
  const secondEvent = { preventDefault: vi.fn() } as any;

  await manager.handleWindowClose(firstEvent, win);
  expect(firstEvent.preventDefault).toHaveBeenCalledTimes(1);
  expect(quitApp).toHaveBeenCalledTimes(1);
  expect(manager.isQuitting()).toBe(true);

  manager.cancelQuit();
  expect(manager.isQuitting()).toBe(false);

  await manager.handleWindowClose(secondEvent, win);
  expect(secondEvent.preventDefault).toHaveBeenCalledTimes(1);
  expect(quitApp).toHaveBeenCalledTimes(2);
});
```

- [ ] Step 2：运行测试确认失败。

```powershell
npx vitest run --config vitest.electron.config.ts electron/trayManager.test.ts --reporter=verbose
```

Expected: FAIL，原因是 `cancelQuit` 不存在。

- [ ] Step 3：在 `electron/main.test.ts` 添加失败测试：第一次专注退出确认取消后，第二次 close 仍被托盘管理器处理。

```ts
it('restores quit interception after cancelling the focus quit confirmation', async () => {
  await import('./main');
  await Promise.resolve();
  await Promise.resolve();

  const win = browserWindowInstances[0];
  const closeListener = win?.on.mock.calls.find(([eventName]) => eventName === 'close')?.[1] as
    | ((event: { preventDefault: () => void }) => void)
    | undefined;
  const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
    | ((event: unknown, input: unknown) => Promise<unknown>)
    | undefined;
  const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
    | ((event: { preventDefault: () => void }) => void)
    | undefined;

  await startHandler?.({}, {
    mode: 'stopwatch',
    customMinutes: 25,
    initialTimeSeconds: 0,
    selection: { type: 'custom', label: '写计划' },
    soundsEnabled: true,
  });

  const closeEvent1 = { preventDefault: vi.fn() };
  closeListener?.(closeEvent1);
  expect(trayManagerInstance.handleWindowClose).toHaveBeenCalledWith(closeEvent1, win);

  dialogMock.showMessageBox.mockResolvedValue({ response: 1 });
  const beforeQuitEvent = { preventDefault: vi.fn() };
  beforeQuitListener?.(beforeQuitEvent);
  await Promise.resolve();
  await Promise.resolve();

  const closeEvent2 = { preventDefault: vi.fn() };
  closeListener?.(closeEvent2);

  expect(trayManagerInstance.cancelQuit).toHaveBeenCalledTimes(1);
  expect(trayManagerInstance.handleWindowClose).toHaveBeenCalledWith(closeEvent2, win);
});
```

- [ ] Step 4：运行测试确认失败。

```powershell
npx vitest run --config vitest.electron.config.ts electron/main.test.ts --reporter=verbose
```

Expected: FAIL，原因是 mock 中没有 `cancelQuit`，且 main 未在取消退出时调用它。

## 2. Task B：实现可回滚退出状态

**Files:**
- Modify: `electron/trayManager.ts`
- Modify: `electron/main.ts`
- Modify: `electron/trayManager.test.ts`
- Modify: `electron/main.test.ts`

- [ ] Step 1：在 `electron/trayManager.ts` 增加 `cancelQuit()` 并暴露在返回对象中。

```ts
const cancelQuit = () => {
  isQuitting = false;
};

return {
  attachWindow,
  handleWindowClose,
  showMainWindow,
  hideToTray,
  quitApp,
  markQuitting,
  cancelQuit,
  dispose,
  isQuitting: () => isQuitting,
};
```

- [ ] Step 2：在 `electron/main.ts` 的 `before-quit` 专注确认取消分支中调用 `trayManager?.cancelQuit()`。

```ts
if (result.response !== 0) {
  trayManager?.cancelQuit();
  return;
}
```

- [ ] Step 3：更新 `electron/main.test.ts` 的 `trayManagerInstance` mock，添加 `cancelQuit: vi.fn()`，并在 `beforeEach` 的 `vi.clearAllMocks()` 后保持可用。

- [ ] Step 4：运行定向测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/trayManager.test.ts electron/main.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 5：提交切片。

```powershell
git add electron/trayManager.ts electron/trayManager.test.ts electron/main.ts electron/main.test.ts
git commit -m "fix: 修复专注退出取消后的半退出状态" -m "- 为托盘关闭管理器增加退出状态回滚能力
- 在专注退出确认取消时恢复关闭拦截
- 增加重复关闭回归测试覆盖"
```

## 3. Task C：加固主窗口恢复与悬浮窗返回

**Files:**
- Modify: `electron/main.ts`
- Modify: `electron/main.test.ts`

- [ ] Step 1：在 `electron/main.test.ts` 添加失败测试：`mainWindow` closed 后，第二实例回调会创建新主窗口。

```ts
it('recreates the main window from the second instance callback when the previous main window was closed', async () => {
  await import('./main');
  await Promise.resolve();
  await Promise.resolve();

  const firstWindow = browserWindowInstances[0];
  const closedListener = firstWindow?.on.mock.calls.find(([eventName]) => eventName === 'closed')?.[1] as
    | (() => void)
    | undefined;
  closedListener?.();

  capturedSecondInstanceHandler?.();

  expect(browserWindowInstances).toHaveLength(2);
  expect(browserWindowInstances[1]?.show).toHaveBeenCalled();
  expect(browserWindowInstances[1]?.focus).toHaveBeenCalled();
});
```

- [ ] Step 2：在 `electron/main.test.ts` 添加失败测试：`focus-floating:reveal-main` 在主窗口 closed 后重建主窗口并发送 `lifemanager:open-page`。

```ts
it('recreates the main window from the floating reveal action and opens FocusTimer when the main window was closed', async () => {
  await import('./main');
  await Promise.resolve();
  await Promise.resolve();

  const firstWindow = browserWindowInstances[0];
  const closedListener = firstWindow?.on.mock.calls.find(([eventName]) => eventName === 'closed')?.[1] as
    | (() => void)
    | undefined;
  closedListener?.();

  const revealHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:reveal-main')?.[1] as
    | (() => boolean)
    | undefined;

  revealHandler?.();

  const recreated = browserWindowInstances[1];
  expect(recreated).toBeTruthy();
  expect(recreated?.webContents.send).toHaveBeenCalledWith('lifemanager:open-page', 'focus-timer');
});
```

- [ ] Step 3：运行测试确认失败。

```powershell
npx vitest run --config vitest.electron.config.ts electron/main.test.ts --reporter=verbose
```

Expected: FAIL，原因是 `restoreMainWindow()` 当前在 `mainWindow` 不存在时直接 return。

- [ ] Step 4：修改 `electron/main.ts`，让 `restoreMainWindow()` 在主窗口不存在或已销毁时调用 `createWindow()`。

```ts
const restoreMainWindow = () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow();
  }

  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
};
```

- [ ] Step 5：保留 `revealFocusTimerInMainWindow()` 先调用 `revealMainWindow()`，再向当前 `mainWindow` 发送打开专注页事件。

- [ ] Step 6：运行定向测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/main.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 7：提交切片。

```powershell
git add electron/main.ts electron/main.test.ts
git commit -m "fix: 加固悬浮窗返回主界面恢复路径" -m "- 主窗口被关闭后允许通过单实例回调重建
- 悬浮窗返回按钮可重建主窗口并打开专注页
- 增加主窗口缺失恢复回归测试"
```

## 4. Task D：修复悬浮窗圆角与硬描边

**Files:**
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`

- [ ] Step 1：在 `FocusFloatingWindowApp.test.tsx` 添加 CSS 文件内容断言，确保不再使用直角和硬白边。

```ts
import fs from 'fs';
import path from 'path';

it('uses rounded transparent-window chrome without the old hard white border', () => {
  const css = fs.readFileSync(path.resolve(__dirname, 'FocusFloatingWindowApp.css'), 'utf-8');

  expect(css).toContain('border-radius: 10px');
  expect(css).not.toContain('border-radius: 0');
  expect(css).not.toContain('border: 1px solid rgba(230, 255, 238, 0.76)');
});
```

- [ ] Step 2：运行测试确认失败。

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: FAIL，当前 CSS 仍为 `border-radius: 0` 且有硬白边。

- [ ] Step 3：修改 `FocusFloatingWindowApp.css`：
  - `.focus-floating-window-body` 与 `#root` 增加 `border-radius: 10px`。
  - `.focus-floating-window` 改为 `border-radius: 10px`。
  - 移除硬 `border: 1px solid rgba(230, 255, 238, 0.76)`。
  - 用 `box-shadow` 增加柔和内描边：`inset 0 0 0 1px rgba(245, 255, 247, 0.34)`。

- [ ] Step 4：运行测试。

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: PASS。

- [ ] Step 5：提交切片。

```powershell
git add src/focus-floating/FocusFloatingWindowApp.css src/focus-floating/FocusFloatingWindowApp.test.tsx
git commit -m "fix: 优化专注悬浮窗圆角边框" -m "- 将悬浮窗改为 Windows 风格圆角
- 移除外圈硬白描边并改用柔和内描边
- 增加样式回归测试"
```

## 5. Task E：文档回填

**Files:**
- Modify: `docs/ai/GUARDRAILS.md`
- Modify: `docs/product/modules/focus-timer.md`

- [ ] Step 1：在 `docs/ai/GUARDRAILS.md` 的误改踩坑台账新增 2026-06 条目：
  - 错误现象：取消专注退出确认后进入半退出状态。
  - 错误方向：把托盘 quit 意图当作不可回滚终态。
  - 正确做法：退出被 `before-quit` 阻止时必须回滚 quitting 状态。
  - 防复犯检查项：关闭窗口、托盘退出、悬浮窗返回、second-instance 恢复必须一起测。

- [ ] Step 2：在 `docs/product/modules/focus-timer.md` 的悬浮窗行为边界补充：有进行中专注时取消退出后，主窗口和悬浮窗都应继续可恢复；悬浮窗返回按钮应在主窗口缺失时重建主界面。

- [ ] Step 3：提交切片。

```powershell
git add docs/ai/GUARDRAILS.md docs/product/modules/focus-timer.md
git commit -m "docs: 记录专注悬浮窗退出恢复规则" -m "- 回填半退出状态问题的防复犯规则
- 补充悬浮窗返回与退出保护产品边界
- 明确关闭取消后必须恢复可用状态"
```

## 6. Task F：Build Web Apps 渲染 QA 与最终验证

**Files:**
- No code changes unless validation reveals a bug.

- [ ] Step 1：运行主进程定向回归。

```powershell
npx vitest run --config vitest.electron.config.ts electron/trayManager.test.ts electron/main.test.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 2：运行悬浮窗 renderer 定向回归。

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: PASS。

- [ ] Step 3：使用 Build Web Apps Playwright fallback 打开：

```text
http://127.0.0.1:5180/?focusFloating=1
```

验证：
- Page identity 正确。
- 页面不是空白。
- 无 Vite/React error overlay。
- Console 无 error/warn。
- 根节点尺寸仍为 `260x128`。
- `border-radius` 计算值为 `10px`。
- 截图无明显白色外圈硬边。
- 暂停、隐藏、返回按钮仍能调用 mock API。

- [ ] Step 4：运行完整收尾验证。

```powershell
npm run lint
npm run test
npm run build
git status --short
npm run dev
```

Expected:
- `lint/test/build` exit code 0。
- `git status --short` 中不包含需要提交的源码改动或构建产物。
- 最后 `npm run dev` 能启动 Vite 并检测到 Electron 进程。

- [ ] Step 5：如果验证期间有修复，按对应切片补 commit；最终说明列出提交、验证命令、Playwright screenshot 路径和残余风险。

## 7. Task G：复核后补强托盘退出取消与重建后导航时序

**Trigger:** 规格复核发现两个剩余风险：
- 从托盘菜单点击 `退出` 后，如果 `before-quit` 因运行中/暂停中专注被取消，`trayManager.cancelQuit()` 只回滚 `isQuitting`，没有恢复已销毁的托盘入口。
- 悬浮窗 `返回专注时钟` 在 `mainWindow` 缺失时会先重建窗口再立即 `webContents.send('lifemanager:open-page', 'focus-timer')`；新窗口加载异步，存在 renderer 尚未注册 listener 导致导航事件丢失的风险。

**Files:**
- Modify: `electron/trayManager.ts`
- Modify: `electron/trayManager.test.ts`
- Modify: `electron/main.ts`
- Modify: `electron/main.test.ts`
- Optional Modify: `docs/ai/GUARDRAILS.md`
- Optional Modify: `docs/ai/TESTING.md`

- [ ] Step 1：在 `electron/trayManager.test.ts` 添加失败测试：隐藏到托盘后从托盘菜单点击 `退出`，再调用 `cancelQuit()`，应恢复一个新的托盘入口，避免应用仍运行但托盘入口消失。

```ts
it('restores the tray entry when a tray-menu quit is cancelled', async () => {
  const { createTrayManager } = await import('./trayManager');

  const quitApp = vi.fn();
  const win = {
    hide: vi.fn(),
    isDestroyed: () => false,
  } as any;
  const manager = createTrayManager({
    getCloseAction: () => 'tray',
    saveCloseAction: vi.fn(),
    confirmCloseAction: vi.fn(),
    quitApp,
    restoreMainWindow: vi.fn(),
    iconPath: 'build/icon.ico',
  });

  manager.attachWindow(win);
  manager.hideToTray();
  const firstTray = trayInstances[0];
  const menuTemplate = buildMenuMock.mock.calls[0]?.[0] as TrayMenuItem[] | undefined;
  const quitMenuItem = menuTemplate?.find((item) => item.label === '退出');

  quitMenuItem?.click?.();
  expect(firstTray?.destroy).toHaveBeenCalledTimes(1);

  manager.cancelQuit();

  expect(manager.isQuitting()).toBe(false);
  expect(trayCtorMock).toHaveBeenCalledTimes(2);
  expect(trayInstances).toHaveLength(2);
});
```

- [ ] Step 2：运行测试确认失败。

```powershell
npx vitest run --config vitest.electron.config.ts electron/trayManager.test.ts --reporter=verbose
```

Expected: FAIL，原因是 `cancelQuit()` 不会恢复托盘。

- [ ] Step 3：实现 `trayManager` 的可恢复退出意图：
  - 在 `quitApp()` 中记录本次退出前是否存在托盘，例如 `shouldRestoreTrayOnCancel = Boolean(tray)`。
  - `cancelQuit()` 回滚 `isQuitting` 后，如果 `shouldRestoreTrayOnCancel` 为 true，则调用 `ensureTray()` 重建托盘入口。
  - 重建后清空 `shouldRestoreTrayOnCancel`，避免普通 close-quit 取消时意外创建托盘。
  - `markQuitting()` 和 `dispose()` 应清空该恢复意图。

- [ ] Step 4：在 `electron/main.test.ts` 添加失败测试：`focus-floating:reveal-main` 因主窗口缺失而重建窗口时，不应在窗口加载完成前发送 `lifemanager:open-page`；应等新窗口 `did-finish-load` 后发送，确保实际进入专注页。

```ts
it('waits for a recreated main window to load before opening FocusTimer from the floating reveal action', async () => {
  await import('./main');
  await Promise.resolve();
  await Promise.resolve();

  const firstWindow = browserWindowInstances[0];
  const closedListener = firstWindow?.on.mock.calls.find(([eventName]) => eventName === 'closed')?.[1] as
    | (() => void)
    | undefined;
  closedListener?.();

  const revealHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:reveal-main')?.[1] as
    | (() => boolean)
    | undefined;
  revealHandler?.();

  const recreated = browserWindowInstances[1];
  expect(recreated?.webContents.send).not.toHaveBeenCalledWith('lifemanager:open-page', 'focus-timer');

  const didFinishLoadListener = recreated?.webContents.on.mock.calls.find(([eventName]) => eventName === 'did-finish-load')?.[1] as
    | (() => void)
    | undefined;
  didFinishLoadListener?.();

  expect(recreated?.webContents.send).toHaveBeenCalledWith('lifemanager:open-page', 'focus-timer');
});
```

- [ ] Step 5：运行测试确认失败。

```powershell
npx vitest run --config vitest.electron.config.ts electron/main.test.ts --reporter=verbose
```

Expected: FAIL，原因是当前重建后立即发送 `open-page`。

- [ ] Step 6：实现主窗口恢复结果与延迟导航：
  - 让 `restoreMainWindow()` 返回 `{ window, recreated }` 或等价信息。
  - `revealMainWindow()` 经过 trayManager 时也应通过同一个 restore callback 拿到当前窗口状态，避免重复逻辑。
  - `revealFocusTimerInMainWindow()` 如果窗口是本次重建的，则注册一次性 `did-finish-load` 回调后再发送 `lifemanager:open-page`；如果窗口已存在，则保持立即发送。
  - 若 Electron mock / runtime 不支持 `webContents.once`，可使用 `webContents.once?.(...) ?? webContents.on(...)`，测试中要覆盖实际使用路径。

- [ ] Step 7：补强 `electron/main.test.ts` 中取消退出集成测试：取消 `before-quit` 后，再触发第二次窗口 `close`，断言仍会委托 `trayManager.handleWindowClose(closeEvent2, win)`。

- [ ] Step 8：运行定向回归。

```powershell
npx vitest run --config vitest.electron.config.ts electron/trayManager.test.ts electron/main.test.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 9：提交切片。

```powershell
git add electron/trayManager.ts electron/trayManager.test.ts electron/main.ts electron/main.test.ts docs/superpowers/plans/2026-06-06-focus-floating-quit-and-polish-fix-plan.md
git commit -m "fix: 补强悬浮窗退出取消恢复链路" -m "- 恢复托盘菜单退出取消后的托盘入口
- 等待重建主窗口加载完成后再打开专注页
- 补强退出取消和悬浮窗返回回归测试"
```
