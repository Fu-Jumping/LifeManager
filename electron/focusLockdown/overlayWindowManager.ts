import type {
  BrowserWindow as ElectronBrowserWindow,
  BrowserWindowConstructorOptions,
  Display,
  Input,
  WebContents as ElectronWebContents,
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
  getDisplayNearestPoint?: (point: { x: number; y: number }) => Display;
  getCursorScreenPoint?: () => { x: number; y: number };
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

export interface OverlayProcessAbnormalEvent {
  kind: 'secondary' | 'nudge';
  displayId: number;
  reason: 'render-process-gone' | 'unresponsive';
  detail?: string;
}

export interface OverlayWindowManagerDeps {
  BrowserWindowCtor: BrowserWindowCtor;
  screen: ScreenLike;
  getMainWindow: () => ElectronBrowserWindow | null;
  loadWindowUrl: (win: ElectronBrowserWindow, params: Record<string, string>) => Promise<void>;
  getBackgroundColor?: () => string;
  iconPath: string;
  preloadPath: string;
  onOverlayProcessAbnormal?: (event: OverlayProcessAbnormalEvent) => void;
}

export interface OverlayWindowManager {
  syncSecondaryOffscreenOverlays: (enabled: boolean) => Promise<void>;
  showBlockedAppOverlay: (event: FocusLockBlockedAppEvent) => Promise<void>;
  hideBlockedAppOverlay: () => void;
  hideAll: () => void;
  broadcastLockSnapshot: (snapshot: FocusLockSnapshot) => void;
  broadcastFocusSnapshot: (snapshot: FocusSessionSnapshot) => void;
  syncThemeSnapshot?: (snapshot: {
    colorMode?: 'light' | 'dark';
    colorScheme?: 'light' | 'dark';
    theme?: string;
    backgroundColor?: string;
  }) => void;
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

export const isBlockedOverlayShortcut = (input: Partial<Input>): boolean => {
  const keyLower = typeof input.key === 'string' ? input.key.toLowerCase() : '';
  const ctrlOrMeta = Boolean(input.control || input.meta);
  return (
    (Boolean(input.alt) && keyLower === 'f4')
    || (Boolean(input.alt) && (keyLower === ' ' || keyLower === 'space' || keyLower === 'spacebar'))
    || keyLower === 'f5'
    || keyLower === 'f11'
    || keyLower === 'f12'
    || (ctrlOrMeta && (keyLower === 'r' || keyLower === 'w' || keyLower === 'q'))
    || (ctrlOrMeta && Boolean(input.shift) && keyLower === 'i')
    || (Boolean(input.meta) && Boolean(input.alt) && keyLower === 'i')
    || (Boolean(input.control) && Boolean(input.meta) && keyLower === 'f')
    || (Boolean(input.meta) && (keyLower === 'h' || keyLower === 'm'))
  );
};

export const createOverlayWindowManager = (
  deps: OverlayWindowManagerDeps,
): OverlayWindowManager => {
  const secondaryOverlays = new Map<number, ElectronBrowserWindow>();
  const blockedAppOverlays = new Map<number, ElectronBrowserWindow>();
  const trackedWebContents = new WeakMap<ElectronBrowserWindow, ElectronWebContents>();
  let offscreenEnabled = false;
  let blockedAppOverlayActive = false;
  let lastBlockedEvent: FocusLockBlockedAppEvent | null = null;
  let syncGeneration = 0;
  let nudgeGeneration = 0;
  let disposed = false;

  const getTrackedWebContents = (
    win: ElectronBrowserWindow | null | undefined,
  ): ElectronWebContents | null => {
    if (!win) return null;
    const cached = trackedWebContents.get(win);
    if (cached) return cached;
    try {
      if (!win.isDestroyed()) {
        return win.webContents ?? null;
      }
    } catch {
      // Electron 中访问已销毁 BrowserWindow 的 webContents 会抛出 Object has been destroyed
    }
    return null;
  };

  const destroyWindowForce = (win: ElectronBrowserWindow | null | undefined): void => {
    if (!win) return;
    const wc = getTrackedWebContents(win);
    if (wc) {
      unregisterAuxiliaryWindowSender(wc);
    }
    if (win.isDestroyed()) return;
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

  const setOverlayBounds = (
    win: ElectronBrowserWindow,
    bounds: Display['bounds'],
  ): void => {
    // Electron 在 resizable=false 窗口上调用 setBounds 时可能忽略分辨率/DPI 变化带来的宽高更新
    const canToggleResizable = typeof win.setResizable === 'function';
    if (canToggleResizable) {
      try {
        win.setResizable(true);
      } catch {
        // ignore
      }
    }
    try {
      win.setBounds(bounds);
    } finally {
      if (canToggleResizable && !win.isDestroyed()) {
        try {
          win.setResizable(false);
        } catch {
          // ignore
        }
      }
    }
  };

  const createOverlayWindow = async (
    display: Display,
    kind: 'secondary' | 'nudge',
    isStillCurrent: () => boolean,
  ): Promise<ElectronBrowserWindow | null> => {
    if (disposed || !isStillCurrent()) return null;
    const { x, y, width, height } = display.bounds;
    const bgColor = deps.getBackgroundColor?.() ?? '#161513';
    let win: ElectronBrowserWindow | null = null;
    let wc: ElectronWebContents | undefined;

    try {
      win = new deps.BrowserWindowCtor({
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

      wc = win.webContents;
      if (wc) {
        trackedWebContents.set(win, wc);
      }
      registerAuxiliaryWindowSender(wc, 'focus-lock-overlay');
      attachWindowNavigationGuards(win, {
        allowExternalOpen: false,
        requiredQueryParams: { focusLockOverlay: '1' },
      });

      wc?.on?.('before-input-event', (event, input) => {
        if (isBlockedOverlayShortcut(input)) {
          event.preventDefault();
        }
      });

      win.setAlwaysOnTop(true, 'screen-saver');
      if (typeof win.setVisibleOnAllWorkspaces === 'function') {
        try {
          win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        } catch {
          // Windows 不支持虚拟桌面置顶，静默忽略
        }
      }

      const createdWin = win;
      createdWin.on('close', (event) => {
        if (
          !disposed
          && ((kind === 'secondary' && offscreenEnabled)
            || (kind === 'nudge' && blockedAppOverlayActive))
        ) {
          event.preventDefault();
        }
      });

      createdWin.on('closed', () => {
        unregisterAuxiliaryWindowSender(wc);
        for (const [displayId, existing] of secondaryOverlays.entries()) {
          if (existing === createdWin) {
            secondaryOverlays.delete(displayId);
          }
        }
        for (const [displayId, existing] of blockedAppOverlays.entries()) {
          if (existing === createdWin) {
            blockedAppOverlays.delete(displayId);
          }
        }
      });

      let abnormalHandled = false;
      const handleOverlayProcessAbnormal = (
        reason: OverlayProcessAbnormalEvent['reason'],
        detail?: string,
      ): void => {
        if (disposed || abnormalHandled) return;
        abnormalHandled = true;
        console.warn(
          `[focusLockOverlay] Overlay window abnormal (kind=${kind}, displayId=${display.id}, reason=${reason}${detail ? `, detail=${detail}` : ''})`,
        );
        if (kind === 'nudge') {
          hideBlockedAppOverlay();
        } else {
          for (const [displayId, existing] of secondaryOverlays.entries()) {
            if (existing === createdWin) {
              secondaryOverlays.delete(displayId);
            }
          }
          destroyWindowForce(createdWin);
        }
        deps.onOverlayProcessAbnormal?.({
          kind,
          displayId: display.id,
          reason,
          ...(detail ? { detail } : {}),
        });
      };

      wc?.on?.('render-process-gone', (_event, details) => {
        const detail = details && typeof details === 'object' && typeof details.reason === 'string'
          ? details.reason
          : undefined;
        handleOverlayProcessAbnormal('render-process-gone', detail);
      });
      createdWin.on?.('unresponsive', () => {
        handleOverlayProcessAbnormal('unresponsive');
      });

      await deps.loadWindowUrl(createdWin, { focusLockOverlay: '1', overlayKind: kind });
      if (disposed || createdWin.isDestroyed() || !isStillCurrent()) {
        if (wc) {
          unregisterAuxiliaryWindowSender(wc);
        }
        destroyWindowForce(createdWin);
        return null;
      }
      setOverlayBounds(createdWin, { x, y, width, height });
      if (kind === 'secondary' && typeof createdWin.showInactive === 'function') {
        createdWin.showInactive();
      } else {
        createdWin.show();
      }
      return createdWin;
    } catch (error) {
      console.error('[focusLockOverlay] Failed to create or load overlay window:', error);
      if (wc) {
        unregisterAuxiliaryWindowSender(wc);
      }
      destroyWindowForce(win);
      return null;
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

  const getPreferredActiveDisplayId = (): number => {
    if (
      typeof deps.screen.getCursorScreenPoint === 'function'
      && typeof deps.screen.getDisplayNearestPoint === 'function'
    ) {
      try {
        const pt = deps.screen.getCursorScreenPoint();
        const nearest = deps.screen.getDisplayNearestPoint(pt);
        if (nearest) {
          return nearest.id;
        }
      } catch {
        // fallback below
      }
    }
    return deps.screen.getPrimaryDisplay().id;
  };

  const syncSecondaryOffscreenOverlays = async (enabled: boolean): Promise<void> => {
    syncGeneration += 1;
    const myGen = syncGeneration;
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

    const isStillCurrent = () => !disposed && offscreenEnabled && syncGeneration === myGen;

    for (const display of targetDisplays) {
      if (!isStillCurrent()) {
        return;
      }
      const existing = secondaryOverlays.get(display.id);
      if (existing && !existing.isDestroyed()) {
        setOverlayBounds(existing, display.bounds);
        existing.setAlwaysOnTop(true, 'screen-saver');
        if (typeof existing.showInactive === 'function') {
          existing.showInactive();
        } else {
          existing.show();
        }
        continue;
      }
      const created = await createOverlayWindow(display, 'secondary', isStillCurrent);
      if (!created) {
        continue;
      }
      if (!isStillCurrent()) {
        destroyWindowForce(created);
        return;
      }
      const raced = secondaryOverlays.get(display.id);
      if (raced && raced !== created) {
        destroyWindowForce(raced);
      }
      secondaryOverlays.set(display.id, created);
    }
  };

  const showBlockedAppOverlay = async (event: FocusLockBlockedAppEvent): Promise<void> => {
    if (disposed) return;
    nudgeGeneration += 1;
    const myGen = nudgeGeneration;
    blockedAppOverlayActive = true;
    lastBlockedEvent = event;

    const allDisplays = deps.screen.getAllDisplays();
    const rawTargets = allDisplays.length > 0 ? allDisplays : [deps.screen.getPrimaryDisplay()];
    const activeDisplayId = getPreferredActiveDisplayId();
    // 将活跃鼠标/焦点所在屏排在最前，同时覆盖全部显示器，避免副屏受限软件绕过遮罩
    const targetDisplays = [...rawTargets].sort((a, b) => {
      if (a.id === activeDisplayId) return -1;
      if (b.id === activeDisplayId) return 1;
      return 0;
    });
    const targetIds = new Set(targetDisplays.map((d) => d.id));

    for (const [id, win] of Array.from(blockedAppOverlays.entries())) {
      if (!targetIds.has(id) || win.isDestroyed()) {
        destroyWindowForce(win);
        blockedAppOverlays.delete(id);
      }
    }

    const isStillCurrent = () => !disposed && blockedAppOverlayActive && nudgeGeneration === myGen;

    for (const display of targetDisplays) {
      if (!isStillCurrent()) {
        return;
      }
      const existing = blockedAppOverlays.get(display.id);
      if (existing && !existing.isDestroyed()) {
        setOverlayBounds(existing, display.bounds);
        existing.setAlwaysOnTop(true, 'screen-saver');
        existing.show();
        continue;
      }
      const created = await createOverlayWindow(display, 'nudge', isStillCurrent);
      if (!created) {
        continue;
      }
      if (!isStillCurrent()) {
        destroyWindowForce(created);
        return;
      }
      const raced = blockedAppOverlays.get(display.id);
      if (raced && raced !== created) {
        destroyWindowForce(raced);
      }
      blockedAppOverlays.set(display.id, created);
    }

    if (isStillCurrent()) {
      const preferredWin =
        blockedAppOverlays.get(activeDisplayId)
        ?? blockedAppOverlays.get(targetDisplays[0]?.id ?? -1);
      if (preferredWin && !preferredWin.isDestroyed()) {
        preferredWin.focus?.();
      }
    }
  };

  const hideBlockedAppOverlay = (): void => {
    nudgeGeneration += 1;
    blockedAppOverlayActive = false;
    lastBlockedEvent = null;
    for (const win of Array.from(blockedAppOverlays.values())) {
      destroyWindowForce(win);
    }
    blockedAppOverlays.clear();
  };

  const hideAll = (): void => {
    syncGeneration += 1;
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
    if (blockedAppOverlayActive && lastBlockedEvent) {
      void showBlockedAppOverlay(lastBlockedEvent);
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
    for (const win of blockedAppOverlays.values()) {
      if (!win.isDestroyed()) list.push(win);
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
    syncThemeSnapshot: (snapshot) => {
      const bg = snapshot.backgroundColor
        ?? (snapshot.colorMode === 'dark' || snapshot.colorScheme === 'dark' ? '#1e1e1e' : '#faf9f5');
      for (const win of getOverlayWindows()) {
        try {
          if (typeof win.setBackgroundColor === 'function') {
            win.setBackgroundColor(bg);
          }
        } catch {
          // 忽略窗口关闭期间背景色更新异常
        }
        safeSend(win, 'focus-lock-overlay:theme-changed', {
          colorMode: snapshot.colorMode,
          colorScheme: snapshot.colorScheme,
          theme: snapshot.theme,
          backgroundColor: bg,
        });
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
