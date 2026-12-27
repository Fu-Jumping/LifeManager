// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

type TrayMenuItem = {
  label: string;
  click?: () => void;
};

type TrayMock = {
  setToolTip: ReturnType<typeof vi.fn>;
  setContextMenu: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  handlers: Record<string, (() => void) | undefined>;
  menuTemplate: TrayMenuItem[];
};

const trayInstances: TrayMock[] = [];
const createTrayMock = (): TrayMock => ({
  setToolTip: vi.fn(),
  setContextMenu: vi.fn(),
  on: vi.fn((event: string, handler: () => void) => {
    const currentTray = trayInstances[trayInstances.length - 1];
    if (currentTray) {
      currentTray.handlers[event] = handler;
    }
  }),
  destroy: vi.fn(),
  handlers: {},
  menuTemplate: [],
});

const buildMenuMock = vi.fn((template: unknown) => template);
const trayCtorMock = vi.fn();

vi.mock('electron', () => {
  const electronMock = {
    Menu: {
      buildFromTemplate: buildMenuMock,
    },
    Tray: class MockTray {
      constructor (iconPath: string) {
        trayCtorMock(iconPath);
        const trayMock = createTrayMock();
        trayInstances.push(trayMock);
        return trayMock;
      }
    },
  };

  return {
    ...electronMock,
    default: electronMock,
  };
});

describe('tray manager close behavior', () => {
  beforeEach(() => {
    trayInstances.length = 0;
    buildMenuMock.mockClear();
    trayCtorMock.mockClear();
  });

  it('hides the window to tray when closeAction is tray', async () => {
    const { createTrayManager } = await import('./trayManager');

    const hideMock = vi.fn();
    const manager = createTrayManager({
      getCloseAction: () => 'tray',
      saveCloseAction: vi.fn(),
      confirmCloseAction: vi.fn(),
      quitApp: vi.fn(),
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });

    const event = { preventDefault: vi.fn() } as any;
    const win = {
      hide: hideMock,
      isDestroyed: () => false,
    } as any;

    await manager.handleWindowClose(event, win);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(trayCtorMock).toHaveBeenCalledWith('build/icon.ico');
    expect(trayInstances).toHaveLength(1);
    expect(hideMock).toHaveBeenCalledTimes(1);
  });

  it('remembers quit selection when ask branch chooses quit', async () => {
    const { createTrayManager } = await import('./trayManager');

    const saveCloseAction = vi.fn();
    const quitApp = vi.fn();
    const manager = createTrayManager({
      getCloseAction: () => 'ask',
      saveCloseAction,
      confirmCloseAction: vi.fn(async () => ({ action: 'quit' as const, remember: true })),
      quitApp,
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });

    const event = { preventDefault: vi.fn() } as any;
    const win = {
      hide: vi.fn(),
      isDestroyed: () => false,
    } as any;

    await manager.handleWindowClose(event, win);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(saveCloseAction).toHaveBeenCalledWith('quit');
    expect(quitApp).toHaveBeenCalledTimes(1);
  });

  it('reuses the same tray instance across repeated hides until the app is restored', async () => {
    const { createTrayManager } = await import('./trayManager');

    const hideMock = vi.fn();
    const win = {
      hide: hideMock,
      isDestroyed: () => false,
    } as any;

    const manager = createTrayManager({
      getCloseAction: () => 'tray',
      saveCloseAction: vi.fn(),
      confirmCloseAction: vi.fn(),
      quitApp: vi.fn(),
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });

    manager.attachWindow(win);
    manager.hideToTray();
    manager.hideToTray();

    expect(trayCtorMock).toHaveBeenCalledTimes(1);
    expect(hideMock).toHaveBeenCalledTimes(2);
  });

  it('destroys the current tray before restoring from the tray menu and recreates it on the next hide', async () => {
    const { createTrayManager } = await import('./trayManager');

    const restoreMainWindow = vi.fn();
    const win = {
      hide: vi.fn(),
      isDestroyed: () => false,
    } as any;

    const manager = createTrayManager({
      getCloseAction: () => 'tray',
      saveCloseAction: vi.fn(),
      confirmCloseAction: vi.fn(),
      quitApp: vi.fn(),
      restoreMainWindow,
      iconPath: 'build/icon.ico',
    });

    manager.attachWindow(win);
    manager.hideToTray();

    const firstTray = trayInstances[0];
    const menuTemplate = buildMenuMock.mock.calls[0]?.[0] as TrayMenuItem[] | undefined;
    const openMenuItem = menuTemplate?.find((item) => item.label === '打开 LifeManager');

    openMenuItem?.click?.();

    expect(restoreMainWindow).toHaveBeenCalledTimes(1);
    expect(firstTray?.destroy).toHaveBeenCalledTimes(1);

    manager.hideToTray();

    expect(trayCtorMock).toHaveBeenCalledTimes(2);
    expect(trayInstances).toHaveLength(2);
  });

  it('destroys the tray before restoring on tray double-click so the next hide can rebuild it cleanly', async () => {
    const { createTrayManager } = await import('./trayManager');

    const restoreMainWindow = vi.fn();
    const win = {
      hide: vi.fn(),
      isDestroyed: () => false,
    } as any;

    const manager = createTrayManager({
      getCloseAction: () => 'tray',
      saveCloseAction: vi.fn(),
      confirmCloseAction: vi.fn(),
      quitApp: vi.fn(),
      restoreMainWindow,
      iconPath: 'build/icon.ico',
    });

    manager.attachWindow(win);
    manager.hideToTray();

    const firstTray = trayInstances[0];
    firstTray?.handlers['double-click']?.();

    expect(restoreMainWindow).toHaveBeenCalledTimes(1);
    expect(firstTray?.destroy).toHaveBeenCalledTimes(1);

    manager.hideToTray();

    expect(trayCtorMock).toHaveBeenCalledTimes(2);
  });

  it('defers tray destruction on tray-menu quit until destroyTray() on irreversible exit', async () => {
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

    expect(firstTray?.destroy).not.toHaveBeenCalled();
    expect(quitApp).toHaveBeenCalledTimes(1);
    expect(manager.isQuitting()).toBe(true);

    manager.destroyTray();
    expect(firstTray?.destroy).toHaveBeenCalledTimes(1);
  });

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

  it('keeps the existing tray entry alive and functional when a tray-menu quit is cancelled', async () => {
    const { createTrayManager } = await import('./trayManager');

    const quitApp = vi.fn();
    const restoreMainWindow = vi.fn();
    const win = {
      hide: vi.fn(),
      isDestroyed: () => false,
    } as any;
    const manager = createTrayManager({
      getCloseAction: () => 'tray',
      saveCloseAction: vi.fn(),
      confirmCloseAction: vi.fn(),
      quitApp,
      restoreMainWindow,
      iconPath: 'build/icon.ico',
    });

    manager.attachWindow(win);
    manager.hideToTray();
    const firstTray = trayInstances[0];
    const menuTemplate = buildMenuMock.mock.calls[0]?.[0] as TrayMenuItem[] | undefined;
    const quitMenuItem = menuTemplate?.find((item) => item.label === '退出');
    const openMenuItem = menuTemplate?.find((item) => item.label === '打开 LifeManager');

    quitMenuItem?.click?.();
    expect(firstTray?.destroy).not.toHaveBeenCalled();
    expect(quitApp).toHaveBeenCalledTimes(1);

    manager.cancelQuit();

    expect(manager.isQuitting()).toBe(false);
    expect(firstTray?.destroy).not.toHaveBeenCalled();
    expect(trayCtorMock).toHaveBeenCalledTimes(1);
    expect(trayInstances).toHaveLength(1);

    openMenuItem?.click?.();
    expect(restoreMainWindow).toHaveBeenCalledTimes(1);
    expect(firstTray?.destroy).toHaveBeenCalledTimes(1);
  });

  it('allows dispose to be called repeatedly and rebuilds a fresh tray afterward', async () => {
    const { createTrayManager } = await import('./trayManager');

    const win = {
      hide: vi.fn(),
      isDestroyed: () => false,
    } as any;

    const manager = createTrayManager({
      getCloseAction: () => 'tray',
      saveCloseAction: vi.fn(),
      confirmCloseAction: vi.fn(),
      quitApp: vi.fn(),
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });

    manager.attachWindow(win);
    manager.hideToTray();

    const firstTray = trayInstances[0];
    manager.dispose();
    manager.dispose();

    expect(firstTray?.destroy).toHaveBeenCalledTimes(1);

    manager.hideToTray();

    expect(trayCtorMock).toHaveBeenCalledTimes(2);
  });

  it('opens only one close confirmation dialog when close is triggered repeatedly', async () => {
    const { createTrayManager } = await import('./trayManager');

    let resolveConfirm!: (value: { action: 'tray' | 'quit'; remember: boolean } | null) => void;
    const confirmCloseAction = vi.fn(
      () => new Promise<{ action: 'tray' | 'quit'; remember: boolean } | null>((resolve) => {
        resolveConfirm = resolve;
      }),
    );

    const manager = createTrayManager({
      getCloseAction: () => 'ask',
      saveCloseAction: vi.fn(),
      confirmCloseAction,
      quitApp: vi.fn(),
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });

    const win = {
      hide: vi.fn(),
      isDestroyed: () => false,
    } as any;
    const firstEvent = { preventDefault: vi.fn() } as any;
    const secondEvent = { preventDefault: vi.fn() } as any;

    const first = manager.handleWindowClose(firstEvent, win);
    const second = manager.handleWindowClose(secondEvent, win);

    expect(confirmCloseAction).toHaveBeenCalledTimes(1);
    expect(firstEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(secondEvent.preventDefault).toHaveBeenCalledTimes(1);

    resolveConfirm({ action: 'tray', remember: false });
    await Promise.all([first, second]);
    expect(win.hide).toHaveBeenCalledTimes(1);
  });

  it('keeps close confirmation locked until saveCloseAction finishes', async () => {
    const { createTrayManager } = await import('./trayManager');

    let resolveConfirm!: (value: { action: 'tray' | 'quit'; remember: boolean } | null) => void;
    let resolveSave!: () => void;
    const confirmCloseAction = vi.fn(
      () => new Promise<{ action: 'tray' | 'quit'; remember: boolean } | null>((resolve) => {
        resolveConfirm = resolve;
      }),
    );
    const saveCloseAction = vi.fn(
      () => new Promise<void>((resolve) => {
        resolveSave = resolve;
      }),
    );

    const manager = createTrayManager({
      getCloseAction: () => 'ask',
      saveCloseAction,
      confirmCloseAction,
      quitApp: vi.fn(),
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });

    const win = {
      hide: vi.fn(),
      isDestroyed: () => false,
    } as any;

    const first = manager.handleWindowClose({ preventDefault: vi.fn() } as any, win);
    resolveConfirm({ action: 'tray', remember: true });
    await Promise.resolve();
    await Promise.resolve();

    const second = manager.handleWindowClose({ preventDefault: vi.fn() } as any, win);
    expect(confirmCloseAction).toHaveBeenCalledTimes(1);
    expect(saveCloseAction).toHaveBeenCalledTimes(1);

    resolveSave();
    await Promise.all([first, second]);
    expect(win.hide).toHaveBeenCalledTimes(1);
  });

  it('AUD-155: does not hide to tray, quit, or persist preference if isQuitting or win.isDestroyed() becomes true while awaiting confirmCloseAction()', async () => {
    const { createTrayManager } = await import('./trayManager');

    // Case 1: markQuitting() called while confirmCloseAction() is awaiting
    let resolveConfirm1!: (value: { action: 'tray' | 'quit'; remember: boolean } | null) => void;
    const saveCloseAction1 = vi.fn();
    const quitApp1 = vi.fn();
    const manager1 = createTrayManager({
      getCloseAction: () => 'ask',
      saveCloseAction: saveCloseAction1,
      confirmCloseAction: () =>
        new Promise((resolve) => {
          resolveConfirm1 = resolve;
        }),
      quitApp: quitApp1,
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });
    const win1 = { hide: vi.fn(), isDestroyed: () => false } as any;
    const closePromise1 = manager1.handleWindowClose({ preventDefault: vi.fn() } as any, win1);
    manager1.markQuitting();
    resolveConfirm1({ action: 'tray', remember: true });
    await closePromise1;
    expect(saveCloseAction1).not.toHaveBeenCalled();
    expect(win1.hide).not.toHaveBeenCalled();
    expect(quitApp1).not.toHaveBeenCalled();

    // Case 2: win.isDestroyed() becomes true while confirmCloseAction() is awaiting
    let resolveConfirm2!: (value: { action: 'tray' | 'quit'; remember: boolean } | null) => void;
    let destroyed = false;
    const saveCloseAction2 = vi.fn();
    const quitApp2 = vi.fn();
    const manager2 = createTrayManager({
      getCloseAction: () => 'ask',
      saveCloseAction: saveCloseAction2,
      confirmCloseAction: () =>
        new Promise((resolve) => {
          resolveConfirm2 = resolve;
        }),
      quitApp: quitApp2,
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });
    const win2 = { hide: vi.fn(), isDestroyed: () => destroyed } as any;
    const closePromise2 = manager2.handleWindowClose({ preventDefault: vi.fn() } as any, win2);
    destroyed = true;
    resolveConfirm2({ action: 'tray', remember: true });
    await closePromise2;
    expect(saveCloseAction2).not.toHaveBeenCalled();
    expect(win2.hide).not.toHaveBeenCalled();
    expect(quitApp2).not.toHaveBeenCalled();
  });

  it('blocks window close during offscreen lock and disables tray quit during work-focus lock', async () => {
    const { createTrayManager } = await import('./trayManager');

    const quitApp = vi.fn();
    const restoreMainWindow = vi.fn();
    let windowCloseBlocked = true;
    let quitBlocked = true;

    const manager = createTrayManager({
      getCloseAction: () => 'quit',
      saveCloseAction: vi.fn(),
      confirmCloseAction: vi.fn(),
      quitApp,
      restoreMainWindow,
      iconPath: 'build/icon.ico',
      isWindowCloseBlocked: () => windowCloseBlocked,
      isQuitBlocked: () => quitBlocked,
    });

    const win = { hide: vi.fn(), isDestroyed: () => false } as any;
    const offscreenEvent = { preventDefault: vi.fn() } as any;

    // 离屏锁屏：阻止关闭且不隐藏到托盘
    await manager.handleWindowClose(offscreenEvent, win);
    expect(offscreenEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(win.hide).not.toHaveBeenCalled();
    expect(quitApp).not.toHaveBeenCalled();

    // 工作防分心：允许隐藏到托盘，但托盘退出按钮被禁用且调用 quitApp() 只会唤回主窗
    windowCloseBlocked = false;
    manager.setFocusLockNotice('工作防分心锁定中');
    const workFocusEvent = { preventDefault: vi.fn() } as any;
    await manager.handleWindowClose(workFocusEvent, win);
    expect(win.hide).toHaveBeenCalledTimes(1);

    const lastTemplate = buildMenuMock.mock.calls[buildMenuMock.mock.calls.length - 1]?.[0] as
      | Array<{ label?: string; enabled?: boolean; click?: () => void }>
      | undefined;
    const lockedQuitItem = lastTemplate?.find((item) => item.label?.includes('专注锁定中'));
    expect(lockedQuitItem?.enabled).toBe(false);

    manager.quitApp();
    expect(quitApp).not.toHaveBeenCalled();
    expect(restoreMainWindow).toHaveBeenCalledTimes(1);

    // 解除锁定后允许正常退出
    quitBlocked = false;
    manager.quitApp();
    expect(quitApp).toHaveBeenCalledTimes(1);
  });
});
