import type {
  BrowserWindow as ElectronBrowserWindow,
  BrowserWindowConstructorOptions,
  Display,
} from 'electron';
import type { FocusLockBlockedAppEvent, FocusLockSnapshot } from '../../src/shared/focusLockTypes';
import type { FocusSessionSnapshot } from '../../src/shared/focusSessionTypes';
import { attachWindowNavigationGuards } from '../windowNavigationGuard';
import {
  registerAuxiliaryWindowSender,
  unregisterAuxiliaryWindowSender,
} from '../ipcSenderGuard';

type BrowserWindowCtor = new (options: BrowserWindowConstructorOptions) => ElectronBrowserWindow;

interface ScreenLike {
  getAllDisplays: () => Display[];
  getDisplayMatching?: (rect: { x: number; y: number; width: number; height: number }) => Display;
  getPrimaryDisplay: () => Display;
  on?: {
    (event: 'display-added', listener: (...args: unknown[]) => void): unknown;
    (event: 'display-removed', listener: (...args: unknown[]) => void): unknown;
    (event: 'display-metrics-changed', listener: (...args: unknown[]) => void): unknown;
  };
  off?: {
    (event: 'display-added', listener: (...args: unknown[]) => void): unknown;
    (event: 'display-removed', listener: (...args: unknown[]) => void): unknown;
    (event: 'display-metrics-changed', listener: (...args: unknown[]) => void): unknown;
  };
  removeListener?: {
    (event: 'display-added', listener: (...args: unknown[]) => void): unknown;
    (event: 'display-removed', listener: (...args: unknown[]) => void): unknown;
    (event: 'display-metrics-changed', listener: (...args: unknown[]) => void): unknown;
  };
}

export interface OverlayWindowManagerDeps {
  BrowserWindowCtor: BrowserWindowCtor;
  screen: ScreenLike;
  getMainWindow: () => ElectronBrowserWindow | null;
  loadWindowUrl: (win: ElectronBrowserWindow, params: Record<string, string>) => Promise<void>;
  getBackgroundColor?: () => string;
  iconPath: string;
  preloadPath: string;
}

export interface OverlayWindowManager {
  syncSecondaryOffscreenOverlays: (enabled: boolean) => Promise<void>;
  showBlockedAppOverlay: (event: FocusLockBlockedAppEvent) => Promise<void>;
  hideBlockedAppOverlay: () => void;
  hideAll: () => void;
  broadcastLockSnapshot: (snapshot: FocusLockSnapshot) => void;
  broadcastFocusSnapshot: (snapshot: FocusSessionSnapshot) => void;
  getOverlayWindows: () => ElectronBrowserWindow[];
  dispose: () => void;
}

const safeSend = (win: ElectronBrowserWindow | null | undefined, channel: string, payload: unknown): void => {
  if (!win || win.isDestroyed() || win.webContents?.isDestroyed?.()) {
    return;
  }
  try {
    win.webContents.send(channel, payload);
  } catch {
    // 窗口销毁竞态忽略
  }
};

export const createOverlayWindowManager = (
  deps: OverlayWindowManagerDeps,
): OverlayWindowManager => {
  const secondaryOverlays = new Map<number, ElectronBrowserWindow>();
  let blockedAppOverlay: ElectronBrowserWindow | null = null;
  let offscreenEnabled = false;
  let disposed = false;

  const createOverlayWindow = async (
    display: Display,
    kind: 'secondary' | 'nudge',
  ): Promise<ElectronBrowserWindow | null> => {
    if (disposed) return null;
    const { x, y, width, height } = display.bounds;
    const bgColor = deps.getBackgroundColor?.() ?? '#161513';
    const win = new deps.BrowserWindowCtor({
      x,
      y,
      width,
      height,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      backgroundColor: bgColor,
      icon: deps.iconPath,
      webPreferences: {
        preload: deps.preloadPath,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    });

    const wc = win.webContents;
    registerAuxiliaryWindowSender(wc, 'focus-lock-overlay');
    attachWindowNavigationGuards(win, {
      allowExternalOpen: false,
      requiredQueryParams: { focusLockOverlay: '1' },
    });

    win.setAlwaysOnTop(true, 'screen-saver');
    if (typeof win.setVisibleOnAllWorkspaces === 'function') {
      try {
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      } catch {
        // Windows 不支持虚拟桌面置顶，静默忽略
      }
    }

    win.on('close', (event) => {
      if (!disposed && (offscreenEnabled || blockedAppOverlay === win)) {
        event.preventDefault();
      }
    });

    win.on('closed', () => {
      unregisterAuxiliaryWindowSender(wc);
      if (blockedAppOverlay === win) {
        blockedAppOverlay = null;
      }
      for (const [displayId, existing] of secondaryOverlays.entries()) {
        if (existing === win) {
          secondaryOverlays.delete(displayId);
        }
      }
    });

    try {
      await deps.loadWindowUrl(win, { focusLockOverlay: '1', overlayKind: kind });
      if (disposed || win.isDestroyed()) {
        if (!win.isDestroyed()) {
          win.destroy();
        }
        return null;
      }
      win.setBounds({ x, y, width, height });
      win.show();
      return win;
    } catch (error) {
      console.error('[focusLockOverlay] Failed to load overlay window:', error);
      if (!win.isDestroyed()) {
        win.destroy();
      }
      return null;
    }
  };

  const destroyWindowForce = (win: ElectronBrowserWindow | null | undefined): void => {
    if (!win || win.isDestroyed()) return;
    try {
      win.setClosable?.(true);
    } catch {
      // ignore
    }
    try {
      win.destroy();
    } catch {
      // ignore
    }
  };

  const getMainDisplayId = (): number => {
    const mainWin = deps.getMainWindow();
    if (mainWin && !mainWin.isDestroyed() && typeof deps.screen.getDisplayMatching === 'function') {
      try {
        return deps.screen.getDisplayMatching(mainWin.getBounds()).id;
      } catch {
        // fallback below
      }
    }
    return deps.screen.getPrimaryDisplay().id;
  };

  const syncSecondaryOffscreenOverlays = async (enabled: boolean): Promise<void> => {
    offscreenEnabled = enabled && !disposed;
    if (!offscreenEnabled) {
      for (const win of Array.from(secondaryOverlays.values())) {
        destroyWindowForce(win);
      }
      secondaryOverlays.clear();
      return;
    }

    const displays = deps.screen.getAllDisplays();
    const mainDisplayId = getMainDisplayId();
    const targetDisplays = displays.filter((d) => d.id !== mainDisplayId);
    const targetIds = new Set(targetDisplays.map((d) => d.id));

    for (const [id, win] of Array.from(secondaryOverlays.entries())) {
      if (!targetIds.has(id) || win.isDestroyed()) {
        destroyWindowForce(win);
        secondaryOverlays.delete(id);
      }
    }

    for (const display of targetDisplays) {
      const existing = secondaryOverlays.get(display.id);
      if (existing && !existing.isDestroyed()) {
        existing.setBounds(display.bounds);
        existing.setAlwaysOnTop(true, 'screen-saver');
        existing.showInactive?.();
        continue;
      }
      const created = await createOverlayWindow(display, 'secondary');
      if (created && offscreenEnabled) {
        secondaryOverlays.set(display.id, created);
      } else if (created) {
        destroyWindowForce(created);
      }
    }
  };

  const showBlockedAppOverlay = async (_event: FocusLockBlockedAppEvent): Promise<void> => {
    if (disposed) return;
    const primary = deps.screen.getPrimaryDisplay();
    if (blockedAppOverlay && !blockedAppOverlay.isDestroyed()) {
      blockedAppOverlay.setBounds(primary.bounds);
      blockedAppOverlay.setAlwaysOnTop(true, 'screen-saver');
      blockedAppOverlay.show();
      blockedAppOverlay.focus();
      return;
    }
    const created = await createOverlayWindow(primary, 'nudge');
    if (created) {
      blockedAppOverlay = created;
      created.focus();
    }
  };

  const hideBlockedAppOverlay = (): void => {
    const target = blockedAppOverlay;
    blockedAppOverlay = null;
    destroyWindowForce(target);
  };

  const hideAll = (): void => {
    offscreenEnabled = false;
    for (const win of Array.from(secondaryOverlays.values())) {
      destroyWindowForce(win);
    }
    secondaryOverlays.clear();
    hideBlockedAppOverlay();
  };

  const onDisplayChanged = (): void => {
    if (offscreenEnabled) {
      void syncSecondaryOffscreenOverlays(true);
    }
  };

  deps.screen.on?.('display-added', onDisplayChanged);
  deps.screen.on?.('display-removed', onDisplayChanged);
  deps.screen.on?.('display-metrics-changed', onDisplayChanged);

  const getOverlayWindows = (): ElectronBrowserWindow[] => {
    const list: ElectronBrowserWindow[] = [];
    for (const win of secondaryOverlays.values()) {
      if (!win.isDestroyed()) list.push(win);
    }
    if (blockedAppOverlay && !blockedAppOverlay.isDestroyed()) {
      list.push(blockedAppOverlay);
    }
    return list;
  };

  return {
    syncSecondaryOffscreenOverlays,
    showBlockedAppOverlay,
    hideBlockedAppOverlay,
    hideAll,
    broadcastLockSnapshot: (snapshot) => {
      for (const win of getOverlayWindows()) {
        safeSend(win, 'focus-lock:snapshot', snapshot);
      }
    },
    broadcastFocusSnapshot: (snapshot) => {
      for (const win of getOverlayWindows()) {
        safeSend(win, 'focus-session:snapshot', snapshot);
      }
    },
    getOverlayWindows,
    dispose: () => {
      disposed = true;
      if (typeof deps.screen.off === 'function') {
        deps.screen.off('display-added', onDisplayChanged);
        deps.screen.off('display-removed', onDisplayChanged);
        deps.screen.off('display-metrics-changed', onDisplayChanged);
      } else if (typeof deps.screen.removeListener === 'function') {
        deps.screen.removeListener('display-added', onDisplayChanged);
        deps.screen.removeListener('display-removed', onDisplayChanged);
        deps.screen.removeListener('display-metrics-changed', onDisplayChanged);
      }
      hideAll();
    },
  };
};
