import type {
  BrowserWindow as ElectronBrowserWindow,
  BrowserWindowConstructorOptions,
  Display,
} from 'electron';
import type {
  FocusFloatingDisplaySettings,
  FocusFloatingDebugSnapshot,
  FocusFloatingResizeEdge,
  FocusFloatingWindowDelta,
  FocusFloatingWindowResizeDelta,
} from '../src/types';
import {
  FOCUS_FLOATING_SIZE_LIMITS,
  getFocusFloatingLayoutSize,
  getFocusFloatingWindowSize,
  mergeFocusFloatingDisplaySettings,
  normalizeFocusFloatingDisplaySettings,
} from '../src/focus-floating/focusFloatingDisplaySettings';
import { FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR } from '../src/focus-floating/focusFloatingWindowChrome';
import { attachWindowNavigationGuards } from './windowNavigationGuard';
import {
  registerAuxiliaryWindowSender,
  unregisterAuxiliaryWindowSender,
} from './ipcSenderGuard';

const STANDARD_FLOATING_SIZE = getFocusFloatingLayoutSize('standard');
export const FOCUS_FLOATING_WINDOW_WIDTH = STANDARD_FLOATING_SIZE.width;
export const FOCUS_FLOATING_WINDOW_HEIGHT = STANDARD_FLOATING_SIZE.height;
export const FOCUS_FLOATING_WINDOW_BOUNDS_KEY = 'focusFloatingWindow.bounds';
export const FOCUS_FLOATING_WINDOW_DISPLAY_KEY = 'focusFloatingWindow.display';

const FLOATING_WINDOW_MARGIN = 24;
const PROGRAMMATIC_RESIZE_GUARD_MS = 800;
const NATIVE_RESIZE_COMMIT_DELAY_MS = 180;

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ScreenLike {
  getAllDisplays: () => Array<Pick<Display, 'bounds' | 'workArea'>>;
  getPrimaryDisplay: () => Pick<Display, 'bounds' | 'workArea'>;
  on?(event: 'display-removed' | 'display-metrics-changed', listener: (...args: unknown[]) => void): unknown;
  off?(event: 'display-removed' | 'display-metrics-changed', listener: (...args: unknown[]) => void): unknown;
  removeListener?(event: 'display-removed' | 'display-metrics-changed', listener: (...args: unknown[]) => void): unknown;
}

const safeWebContentsSend = (
  win: ElectronBrowserWindow | null | undefined,
  channel: string,
  ...args: unknown[]
): void => {
  if (!win || win.isDestroyed() || win.webContents?.isDestroyed?.()) {
    return;
  }
  try {
    win.webContents.send(channel, ...args);
  } catch {
    // 窗口关闭竞态下忽略已销毁 webContents 发送异常。
  }
};

interface StoreLike {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
}

type BrowserWindowLike = ElectronBrowserWindow;

type BrowserWindowCtor = new (options: BrowserWindowConstructorOptions) => BrowserWindowLike;

export interface FocusFloatingWindowManagerDeps {
  BrowserWindowCtor: BrowserWindowCtor;
  screen: ScreenLike;
  store: StoreLike;
  loadWindowUrl: (window: ElectronBrowserWindow, params: Record<string, string>) => Promise<void>;
  revealMainWindow: () => void;
  onDisplaySettingsChanged?: (settings: FocusFloatingDisplaySettings) => void;
  iconPath: string;
  preloadPath: string;
}

export interface FocusFloatingWindowManager {
  show: () => Promise<ElectronBrowserWindow | null>;
  hide: () => void;
  toggle: () => Promise<boolean>;
  revealMainWindow: () => void;
  setMainFullscreen: (active: boolean) => void;
  getDisplaySettings: () => FocusFloatingDisplaySettings;
  reloadDisplaySettingsFromStore: () => FocusFloatingDisplaySettings;
  updateDisplaySettings: (patch: Partial<FocusFloatingDisplaySettings>) => FocusFloatingDisplaySettings;
  moveByDelta: (delta: FocusFloatingWindowDelta) => boolean;
  resizeByDelta: (delta: FocusFloatingWindowResizeDelta) => boolean;
  getDebugSnapshot: () => FocusFloatingDebugSnapshot;
  getWindow: () => ElectronBrowserWindow | null;
  isVisible: () => boolean;
  dispose: () => void;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isBounds = (value: unknown): value is Bounds => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<Bounds>;
  return (
    isFiniteNumber(candidate.x) &&
    isFiniteNumber(candidate.y) &&
    isFiniteNumber(candidate.width) &&
    candidate.width > 0 &&
    isFiniteNumber(candidate.height) &&
    candidate.height > 0
  );
};

const normalizeDeltaValue = (value: unknown): number =>
  isFiniteNumber(value) ? value : 0;

const normalizeResizeDelta = (
  delta: { deltaX?: unknown; deltaY?: unknown } | null | undefined,
) => ({
  deltaX: normalizeDeltaValue(delta?.deltaX),
  deltaY: normalizeDeltaValue(delta?.deltaY),
});

const moveBoundsByDelta = (
  bounds: Bounds,
  delta: FocusFloatingWindowDelta,
  size: Pick<Bounds, 'width' | 'height'>,
): Bounds => ({
  x: Math.round(bounds.x + delta.deltaX),
  y: Math.round(bounds.y + delta.deltaY),
  width: size.width,
  height: size.height,
});

const normalizeResizeEdge = (value: unknown): FocusFloatingResizeEdge | null => {
  if (
    value === 'n' ||
    value === 's' ||
    value === 'e' ||
    value === 'w' ||
    value === 'ne' ||
    value === 'nw' ||
    value === 'se' ||
    value === 'sw'
  ) {
    return value;
  }

  return null;
};

const clampSize = (
  width: number,
  height: number,
) => {
  const safeWidth = Number.isFinite(width) ? width : FOCUS_FLOATING_WINDOW_WIDTH;
  const safeHeight = Number.isFinite(height) ? height : FOCUS_FLOATING_WINDOW_HEIGHT;
  return {
    width: Math.round(Math.max(
      FOCUS_FLOATING_SIZE_LIMITS.minWidth,
      Math.min(safeWidth, FOCUS_FLOATING_SIZE_LIMITS.maxWidth),
    )),
    height: Math.round(Math.max(
      FOCUS_FLOATING_SIZE_LIMITS.minHeight,
      Math.min(safeHeight, FOCUS_FLOATING_SIZE_LIMITS.maxHeight),
    )),
  };
};

const resizeBoundsByDelta = (
  bounds: Bounds,
  edge: FocusFloatingResizeEdge,
  delta: FocusFloatingWindowDelta,
): Bounds => {
  const touchesWest = edge.includes('w');
  const touchesEast = edge.includes('e');
  const touchesNorth = edge.includes('n');
  const touchesSouth = edge.includes('s');
  const nextSize = clampSize(
    bounds.width + (touchesEast ? delta.deltaX : 0) - (touchesWest ? delta.deltaX : 0),
    bounds.height + (touchesSouth ? delta.deltaY : 0) - (touchesNorth ? delta.deltaY : 0),
  );

  return {
    x: touchesWest ? Math.round(bounds.x + bounds.width - nextSize.width) : bounds.x,
    y: touchesNorth ? Math.round(bounds.y + bounds.height - nextSize.height) : bounds.y,
    width: nextSize.width,
    height: nextSize.height,
  };
};

const sameBoundsSize = (left: Pick<Bounds, 'width' | 'height'>, right: Pick<Bounds, 'width' | 'height'>) =>
  left.width === right.width && left.height === right.height;

const sameBoundsPosition = (left: Pick<Bounds, 'x' | 'y'>, right: Pick<Bounds, 'x' | 'y'>) =>
  left.x === right.x && left.y === right.y;

const buildContentCalibrationBounds = (
  target: Bounds,
  actualContent: Pick<Bounds, 'width' | 'height'>,
): Bounds | null => {
  const widthDelta = actualContent.width - target.width;
  const heightDelta = actualContent.height - target.height;
  if (widthDelta === 0 && heightDelta === 0) {
    return null;
  }

  return {
    x: target.x,
    y: target.y,
    width: Math.max(1, target.width - widthDelta),
    height: Math.max(1, target.height - heightDelta),
  };
};

const boundsFromContentSize = (
  windowBounds: Pick<Bounds, 'x' | 'y'>,
  contentBounds: Pick<Bounds, 'width' | 'height'>,
): Bounds => ({
  x: windowBounds.x,
  y: windowBounds.y,
  width: contentBounds.width,
  height: contentBounds.height,
});

const containsPoint = (
  display: Pick<Display, 'bounds' | 'workArea'>,
  x: number,
  y: number,
) => (
  x >= display.bounds.x &&
  y >= display.bounds.y &&
  x <= display.bounds.x + display.bounds.width &&
  y <= display.bounds.y + display.bounds.height
);

const findDisplayForBounds = (
  bounds: Bounds,
  displays: Array<Pick<Display, 'bounds' | 'workArea'>>,
) => {
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  return displays.find((item) => containsPoint(item, centerX, centerY));
};

const clampBoundsToWorkArea = (
  bounds: Bounds,
  display: Pick<Display, 'bounds' | 'workArea'>,
): Bounds => {
  const safeWidth = Number.isFinite(bounds.width) && bounds.width > 0 ? bounds.width : FOCUS_FLOATING_WINDOW_WIDTH;
  const safeHeight = Number.isFinite(bounds.height) && bounds.height > 0 ? bounds.height : FOCUS_FLOATING_WINDOW_HEIGHT;
  const maxX = Math.max(display.workArea.x, display.workArea.x + display.workArea.width - safeWidth);
  const maxY = Math.max(display.workArea.y, display.workArea.y + display.workArea.height - safeHeight);
  const safeX = Number.isFinite(bounds.x) ? bounds.x : display.workArea.x;
  const safeY = Number.isFinite(bounds.y) ? bounds.y : display.workArea.y;

  return {
    x: Math.round(Math.max(display.workArea.x, Math.min(safeX, maxX))),
    y: Math.round(Math.max(display.workArea.y, Math.min(safeY, maxY))),
    width: safeWidth,
    height: safeHeight,
  };
};

const intersectsRect = (
  a: Pick<Bounds, 'x' | 'y' | 'width' | 'height'>,
  b: Pick<Bounds, 'x' | 'y' | 'width' | 'height'>,
): boolean => (
  a.x < b.x + b.width
  && a.x + a.width > b.x
  && a.y < b.y + b.height
  && a.y + a.height > b.y
);

export const constrainBoundsToDisplay = (
  bounds: Bounds | null,
  displays: Array<Pick<Display, 'bounds' | 'workArea'>>,
  primaryDisplay: Pick<Display, 'bounds' | 'workArea'>,
  size: Pick<Bounds, 'width' | 'height'> = {
    width: FOCUS_FLOATING_WINDOW_WIDTH,
    height: FOCUS_FLOATING_WINDOW_HEIGHT,
  },
): Bounds => {
  const fallbackBounds = clampBoundsToWorkArea({
    x: primaryDisplay.workArea.x + primaryDisplay.workArea.width - size.width - FLOATING_WINDOW_MARGIN,
    y: primaryDisplay.workArea.y + primaryDisplay.workArea.height - size.height - FLOATING_WINDOW_MARGIN,
    width: size.width,
    height: size.height,
  }, primaryDisplay);

  if (!bounds) {
    return fallbackBounds;
  }

  const display = findDisplayForBounds(bounds, displays);

  if (!display) {
    return fallbackBounds;
  }

  return clampBoundsToWorkArea({
    x: bounds.x,
    y: bounds.y,
    width: size.width,
    height: size.height,
  }, display);
};

export const createFocusFloatingWindowManager = ({
  BrowserWindowCtor,
  screen,
  store,
  loadWindowUrl,
  revealMainWindow,
  onDisplaySettingsChanged,
  iconPath,
  preloadPath,
}: FocusFloatingWindowManagerDeps): FocusFloatingWindowManager => {
  let floatingWindow: BrowserWindowLike | null = null;
  let userOpenedInThisRun = false;
  let hiddenForMainFullscreen = false;
  let isMainFullscreen = false;
  let creatingWindowPromise: Promise<ElectronBrowserWindow | null> | null = null;
  let toggleQueue: Promise<unknown> = Promise.resolve();
  let pendingProgrammaticResize: { bounds: Bounds; expiresAtMs: number } | null = null;
  let nativeResizeCommitTimer: ReturnType<typeof setTimeout> | null = null;
  let displaySettings = normalizeFocusFloatingDisplaySettings(
    store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY),
  );

  const getCurrentSize = () => getFocusFloatingWindowSize(displaySettings);

  const getActiveProgrammaticResize = () => {
    if (!pendingProgrammaticResize) return null;
    if (pendingProgrammaticResize.expiresAtMs <= Date.now()) {
      pendingProgrammaticResize = null;
      return null;
    }
    return pendingProgrammaticResize;
  };

  const armProgrammaticResizeGuard = (bounds: Bounds) => {
    pendingProgrammaticResize = {
      bounds,
      expiresAtMs: Date.now() + PROGRAMMATIC_RESIZE_GUARD_MS,
    };
  };

  const getEffectiveWindowBounds = (): Bounds | null => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return null;
    const bounds = floatingWindow.getBounds();
    const contentBounds = typeof floatingWindow.getContentBounds === 'function'
      ? floatingWindow.getContentBounds()
      : bounds;
    return boundsFromContentSize(bounds, contentBounds);
  };

  const getInitialBounds = () => constrainBoundsToDisplay(
    isBounds(store.get(FOCUS_FLOATING_WINDOW_BOUNDS_KEY))
      ? store.get(FOCUS_FLOATING_WINDOW_BOUNDS_KEY) as Bounds
      : null,
    screen.getAllDisplays(),
    screen.getPrimaryDisplay(),
    getCurrentSize(),
  );

  const withProgrammaticSizeLimitsRelaxed = <T>(target: Bounds, operation: () => T): T => {
    if (!floatingWindow || floatingWindow.isDestroyed()) {
      return operation();
    }

    const canSetMinimumSize = typeof floatingWindow.setMinimumSize === 'function';
    const canSetMaximumSize = typeof floatingWindow.setMaximumSize === 'function';
    if (canSetMinimumSize) {
      floatingWindow.setMinimumSize(1, 1);
    }
    if (canSetMaximumSize) {
      floatingWindow.setMaximumSize(
        Math.max(FOCUS_FLOATING_SIZE_LIMITS.maxWidth, target.width + 8),
        Math.max(FOCUS_FLOATING_SIZE_LIMITS.maxHeight, target.height + 8),
      );
    }

    try {
      return operation();
    } finally {
      if (floatingWindow && !floatingWindow.isDestroyed()) {
        if (canSetMinimumSize) {
          floatingWindow.setMinimumSize(
            FOCUS_FLOATING_SIZE_LIMITS.minWidth,
            FOCUS_FLOATING_SIZE_LIMITS.minHeight,
          );
        }
        if (canSetMaximumSize) {
          floatingWindow.setMaximumSize(
            FOCUS_FLOATING_SIZE_LIMITS.maxWidth,
            FOCUS_FLOATING_SIZE_LIMITS.maxHeight,
          );
        }
      }
    }
  };

  const broadcastDisplaySettings = () => {
    safeWebContentsSend(floatingWindow, 'focus-floating:display-settings', displaySettings);
  };

  const notifyDisplaySettingsChanged = () => {
    if (onDisplaySettingsChanged) {
      onDisplaySettingsChanged({ ...displaySettings });
      return;
    }

    broadcastDisplaySettings();
  };

  const applyWindowBounds = (bounds: Bounds) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return null;

    return withProgrammaticSizeLimitsRelaxed(bounds, () => {
      if (!floatingWindow || floatingWindow.isDestroyed()) return null;

      if (typeof floatingWindow.setContentBounds === 'function') {
        floatingWindow.setContentBounds(bounds);
      } else if (typeof floatingWindow.setBounds === 'function') {
        floatingWindow.setBounds(bounds);
      } else {
        floatingWindow.setSize(bounds.width, bounds.height);
        floatingWindow.setPosition(bounds.x, bounds.y);
        return bounds;
      }

      const afterSetBounds = floatingWindow.getBounds();
      const afterSetContentBounds = typeof floatingWindow.getContentBounds === 'function'
        ? floatingWindow.getContentBounds()
        : afterSetBounds;
      if (
        sameBoundsSize(afterSetContentBounds, bounds) &&
        sameBoundsPosition(afterSetBounds, bounds)
      ) {
        return bounds;
      }

      const calibratedBounds = typeof floatingWindow.setContentBounds === 'function'
        ? buildContentCalibrationBounds(bounds, afterSetContentBounds)
        : null;
      if (calibratedBounds) {
        floatingWindow.setContentBounds(calibratedBounds);

        const afterCalibration = floatingWindow.getBounds();
        const afterCalibrationContentBounds = typeof floatingWindow.getContentBounds === 'function'
          ? floatingWindow.getContentBounds()
          : afterCalibration;
        if (
          sameBoundsSize(afterCalibrationContentBounds, bounds) &&
          sameBoundsPosition(afterCalibration, bounds)
        ) {
          return bounds;
        }
      }

      if (typeof floatingWindow.setContentBounds === 'function') {
        floatingWindow.setContentBounds(calibratedBounds ?? bounds);
      } else if (typeof floatingWindow.setContentSize === 'function') {
        floatingWindow.setContentSize(bounds.width, bounds.height);
      } else if (typeof floatingWindow.setSize === 'function') {
        floatingWindow.setSize(bounds.width, bounds.height);
      }
      if (typeof floatingWindow.setPosition === 'function') {
        floatingWindow.setPosition(bounds.x, bounds.y);
      }

      const afterFallback = floatingWindow.getBounds();
      const afterFallbackContentBounds = typeof floatingWindow.getContentBounds === 'function'
        ? floatingWindow.getContentBounds()
        : afterFallback;
      if (
        sameBoundsSize(afterFallbackContentBounds, bounds) &&
        sameBoundsPosition(afterFallback, bounds)
      ) {
        return bounds;
      }

      if (typeof floatingWindow.setBounds === 'function') {
        floatingWindow.setBounds(bounds);
      }
      return bounds;
    });
  };

  const persistBounds = () => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    const bounds = floatingWindow.getBounds();
    const size = getCurrentSize();
    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: bounds.x,
      y: bounds.y,
      width: size.width,
      height: size.height,
    });
  };

  const persistDisplaySizeFromBounds = (bounds: Bounds) => {
    const nextDisplaySettings = mergeFocusFloatingDisplaySettings(displaySettings, {
      width: bounds.width,
      height: bounds.height,
    });

    if (
      nextDisplaySettings.layoutPreset === displaySettings.layoutPreset &&
      nextDisplaySettings.showTargetName === displaySettings.showTargetName &&
      nextDisplaySettings.width === displaySettings.width &&
      nextDisplaySettings.height === displaySettings.height
    ) {
      return;
    }

    displaySettings = nextDisplaySettings;
    store.set(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, displaySettings);
    notifyDisplaySettingsChanged();
  };

  const persistResizedWindowState = () => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    const bounds = floatingWindow.getBounds();
    const contentBounds = typeof floatingWindow.getContentBounds === 'function'
      ? floatingWindow.getContentBounds()
      : bounds;
    const effectiveBounds = boundsFromContentSize(bounds, contentBounds);
    const pendingResize = getActiveProgrammaticResize();
    if (
      pendingResize &&
      (
        effectiveBounds.width !== pendingResize.bounds.width ||
        effectiveBounds.height !== pendingResize.bounds.height
      )
    ) {
      applyWindowBounds(pendingResize.bounds);
      store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, pendingResize.bounds);
      notifyDisplaySettingsChanged();
      return;
    }

    if (
      pendingResize &&
      effectiveBounds.width === pendingResize.bounds.width &&
      effectiveBounds.height === pendingResize.bounds.height
    ) {
      pendingProgrammaticResize = null;
    }

    const size = clampSize(effectiveBounds.width, effectiveBounds.height);
    const nextBounds = constrainBoundsToDisplay(
      {
        x: effectiveBounds.x,
        y: effectiveBounds.y,
        width: size.width,
        height: size.height,
      },
      screen.getAllDisplays(),
      screen.getPrimaryDisplay(),
      size,
    );

    if (
      nextBounds.x !== effectiveBounds.x ||
      nextBounds.y !== effectiveBounds.y ||
      nextBounds.width !== effectiveBounds.width ||
      nextBounds.height !== effectiveBounds.height
    ) {
      applyWindowBounds(nextBounds);
    }

    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, nextBounds);
    persistDisplaySizeFromBounds(nextBounds);
  };

  const clearNativeResizeCommitTimer = () => {
    if (nativeResizeCommitTimer === null) return;
    clearTimeout(nativeResizeCommitTimer);
    nativeResizeCommitTimer = null;
  };

  const scheduleNativeResizeCommit = () => {
    clearNativeResizeCommitTimer();
    nativeResizeCommitTimer = setTimeout(() => {
      nativeResizeCommitTimer = null;
      persistResizedWindowState();
    }, NATIVE_RESIZE_COMMIT_DELAY_MS);
  };

  const commitNativeResizeState = () => {
    clearNativeResizeCommitTimer();
    persistResizedWindowState();
  };

  const applyBounds = (
    bounds: Bounds,
    options: { guardProgrammaticResize?: boolean } = { guardProgrammaticResize: true },
  ) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return null;

    const size = clampSize(bounds.width, bounds.height);
    const nextBounds = constrainBoundsToDisplay(
      {
        x: bounds.x,
        y: bounds.y,
        width: size.width,
        height: size.height,
      },
      screen.getAllDisplays(),
      screen.getPrimaryDisplay(),
      size,
    );

    if (options.guardProgrammaticResize !== false) {
      armProgrammaticResizeGuard(nextBounds);
    }
    applyWindowBounds(nextBounds);

    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, nextBounds);
    persistDisplaySizeFromBounds(nextBounds);
    return nextBounds;
  };

  const applyMoveBounds = (bounds: Bounds) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return null;

    const currentBounds = floatingWindow.getBounds();
    const currentSize = getCurrentSize();
    const displays = screen.getAllDisplays();
    const candidateBounds: Bounds = {
      x: bounds.x,
      y: bounds.y,
      width: currentBounds.width,
      height: currentBounds.height,
    };
    const primaryDisplay = screen.getPrimaryDisplay();
    const overlappingDisplays = displays.filter((item) => intersectsRect(candidateBounds, item.workArea));
    let nextBounds: Bounds;
    if (overlappingDisplays.length >= 2) {
      const minX = Math.min(...overlappingDisplays.map((item) => item.workArea.x));
      const minY = Math.min(...overlappingDisplays.map((item) => item.workArea.y));
      const maxX = Math.max(...overlappingDisplays.map((item) => item.workArea.x + item.workArea.width)) - candidateBounds.width;
      const maxY = Math.max(...overlappingDisplays.map((item) => item.workArea.y + item.workArea.height)) - candidateBounds.height;
      nextBounds = {
        x: Math.round(Math.max(minX, Math.min(candidateBounds.x, Math.max(minX, maxX)))),
        y: Math.round(Math.max(minY, Math.min(candidateBounds.y, Math.max(minY, maxY)))),
        width: candidateBounds.width,
        height: candidateBounds.height,
      };
    } else {
      const display =
        findDisplayForBounds(candidateBounds, displays) ??
        overlappingDisplays[0] ??
        findDisplayForBounds(currentBounds, displays) ??
        primaryDisplay;
      nextBounds = clampBoundsToWorkArea(candidateBounds, display);
    }
    const storedBounds = {
      x: nextBounds.x,
      y: nextBounds.y,
      width: currentSize.width,
      height: currentSize.height,
    };

    if (typeof floatingWindow.setPosition === 'function') {
      floatingWindow.setPosition(nextBounds.x, nextBounds.y);
    } else {
      floatingWindow.setBounds(nextBounds);
    }

    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, storedBounds);
    return storedBounds;
  };

  let disposed = false;

  const createWindow = async (): Promise<ElectronBrowserWindow | null> => {
    if (disposed) {
      return null;
    }
    if (creatingWindowPromise) {
      return creatingWindowPromise;
    }

    const createTask = (async (): Promise<ElectronBrowserWindow | null> => {
      const initialBounds = getInitialBounds();
      const size = getCurrentSize();
      const win = new BrowserWindowCtor({
        x: initialBounds.x,
        y: initialBounds.y,
        width: size.width,
        height: size.height,
        minWidth: FOCUS_FLOATING_SIZE_LIMITS.minWidth,
        maxWidth: FOCUS_FLOATING_SIZE_LIMITS.maxWidth,
        minHeight: FOCUS_FLOATING_SIZE_LIMITS.minHeight,
        maxHeight: FOCUS_FLOATING_SIZE_LIMITS.maxHeight,
        useContentSize: true,
        frame: false,
        transparent: false,
        backgroundColor: FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR,
        resizable: true,
        roundedCorners: true,
        thickFrame: true,
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        show: false,
        alwaysOnTop: true,
        autoHideMenuBar: true,
        title: '专注悬浮窗',
        icon: iconPath,
        webPreferences: {
          preload: preloadPath,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
        },
      });
      const winWebContents = win.webContents;
      floatingWindow = win;
      registerAuxiliaryWindowSender(winWebContents);
      attachWindowNavigationGuards(win, { allowExternalOpen: false });

      win.setAlwaysOnTop(true, 'floating');
      win.setSkipTaskbar?.(true);
      win.on('moved', persistBounds);
      win.on('resize', scheduleNativeResizeCommit);
      win.on('resized', commitNativeResizeState);
      win.on('closed', () => {
        unregisterAuxiliaryWindowSender(winWebContents);
        clearNativeResizeCommitTimer();
        if (floatingWindow === win) {
          floatingWindow = null;
        }
        hiddenForMainFullscreen = false;
      });

      try {
        await loadWindowUrl(win, { focusFloating: '1' });
        if (disposed || win.isDestroyed()) {
          if (!win.isDestroyed()) {
            win.destroy();
          }
          if (floatingWindow === win) {
            floatingWindow = null;
          }
          return null;
        }
        applyWindowSizeAndBounds({ guardProgrammaticResize: false });
        return win;
      } catch (error) {
        if (!win.isDestroyed()) {
          win.destroy();
        }
        if (floatingWindow === win) {
          floatingWindow = null;
        }
        throw error;
      }
    })();

    creatingWindowPromise = createTask;
    try {
      return await createTask;
    } finally {
      if (creatingWindowPromise === createTask) {
        creatingWindowPromise = null;
      }
    }
  };

  const applyWindowSizeAndBounds = (
    options: { guardProgrammaticResize?: boolean } = { guardProgrammaticResize: true },
  ) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    const size = getCurrentSize();
    applyBounds({
      ...floatingWindow.getBounds(),
      width: size.width,
      height: size.height,
    }, options);
  };

  const reconstrainWindow = () => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    applyWindowSizeAndBounds({ guardProgrammaticResize: false });
  };
  screen.on?.('display-removed', reconstrainWindow);
  screen.on?.('display-metrics-changed', reconstrainWindow);

  const show = async () => {
    if (isMainFullscreen) {
      return null;
    }

    userOpenedInThisRun = true;
    hiddenForMainFullscreen = false;

    if (!floatingWindow || floatingWindow.isDestroyed() || creatingWindowPromise) {
      await createWindow();
    }

    if (!floatingWindow || floatingWindow.isDestroyed()) {
      return null;
    }

    if (!userOpenedInThisRun) {
      return floatingWindow;
    }

    if (isMainFullscreen) {
      userOpenedInThisRun = false;
      hiddenForMainFullscreen = false;
      return null;
    }

    reconstrainWindow();
    broadcastDisplaySettings();
    floatingWindow.show();
    floatingWindow.focus();
    return floatingWindow;
  };

  const hide = () => {
    hiddenForMainFullscreen = false;
    userOpenedInThisRun = false;
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    floatingWindow.hide();
  };

  const isVisible = () => Boolean(
    floatingWindow &&
    !floatingWindow.isDestroyed() &&
    floatingWindow.isVisible(),
  );

  return {
    show,
    hide,
    toggle: () => {
      const runToggle = async () => {
        if (creatingWindowPromise) {
          await creatingWindowPromise.catch(() => null);
        }
        if (isVisible()) {
          hide();
          return false;
        }
        if (isMainFullscreen) {
          return false;
        }
        await show();
        return Boolean(userOpenedInThisRun && !isMainFullscreen && isVisible());
      };

      const next = toggleQueue.catch(() => undefined).then(() => runToggle());
      toggleQueue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
    revealMainWindow,
    getDisplaySettings: () => ({ ...displaySettings }),
    reloadDisplaySettingsFromStore: () => {
      clearNativeResizeCommitTimer();
      pendingProgrammaticResize = null;
      displaySettings = normalizeFocusFloatingDisplaySettings(
        store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY),
      );
      notifyDisplaySettingsChanged();
      applyWindowSizeAndBounds({ guardProgrammaticResize: false });
      return { ...displaySettings };
    },
    updateDisplaySettings: (patch) => {
      displaySettings = mergeFocusFloatingDisplaySettings(displaySettings, patch);
      store.set(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, displaySettings);
      notifyDisplaySettingsChanged();
      applyWindowSizeAndBounds();
      return { ...displaySettings };
    },
    moveByDelta: (delta) => {
      if (!floatingWindow || floatingWindow.isDestroyed()) {
        return false;
      }

      const currentBounds = getEffectiveWindowBounds();
      if (!currentBounds) {
        return false;
      }

      applyMoveBounds(moveBoundsByDelta(
        currentBounds,
        normalizeResizeDelta(delta),
        getCurrentSize(),
      ));
      return true;
    },
    resizeByDelta: (delta) => {
      if (!floatingWindow || floatingWindow.isDestroyed()) {
        return false;
      }

      const edge = normalizeResizeEdge(delta?.edge);
      if (!edge) {
        return false;
      }

      const currentBounds = getEffectiveWindowBounds();
      if (!currentBounds) {
        return false;
      }

      applyBounds(resizeBoundsByDelta(
        currentBounds,
        edge,
        normalizeResizeDelta(delta),
      ));
      return true;
    },
    getDebugSnapshot: () => {
      const windowBounds = floatingWindow && !floatingWindow.isDestroyed()
        ? floatingWindow.getBounds()
        : null;
      const contentBounds = floatingWindow && !floatingWindow.isDestroyed()
        ? (
          typeof floatingWindow.getContentBounds === 'function'
            ? floatingWindow.getContentBounds()
            : floatingWindow.getBounds()
        )
        : null;
      const url = floatingWindow && !floatingWindow.isDestroyed()
        ? floatingWindow.webContents?.getURL?.() ?? null
        : null;

      return {
        displaySettings: { ...displaySettings },
        windowBounds: windowBounds
          ? {
            x: windowBounds.x,
            y: windowBounds.y,
            width: windowBounds.width,
            height: windowBounds.height,
          }
          : null,
        contentBounds: contentBounds
          ? {
            x: contentBounds.x,
            y: contentBounds.y,
            width: contentBounds.width,
            height: contentBounds.height,
          }
          : null,
        visible: Boolean(floatingWindow && !floatingWindow.isDestroyed() && floatingWindow.isVisible()),
        destroyed: Boolean(floatingWindow?.isDestroyed() ?? false),
        pendingProgrammaticResize: pendingProgrammaticResize
          ? {
            bounds: { ...pendingProgrammaticResize.bounds },
            expiresAtMs: pendingProgrammaticResize.expiresAtMs,
          }
          : null,
        url,
      };
    },
    setMainFullscreen: (active) => {
      isMainFullscreen = active;
      if (active) {
        if (isVisible()) {
          hiddenForMainFullscreen = true;
          floatingWindow?.hide();
        }
        return;
      }

      if (hiddenForMainFullscreen && userOpenedInThisRun && floatingWindow && !floatingWindow.isDestroyed()) {
        hiddenForMainFullscreen = false;
        reconstrainWindow();
        floatingWindow.show();
      }
    },
    getWindow: () => (
      floatingWindow && !floatingWindow.isDestroyed() ? floatingWindow : null
    ),
    isVisible,
    dispose: () => {
      disposed = true;
      if (typeof screen.off === 'function') {
        screen.off('display-removed', reconstrainWindow);
        screen.off('display-metrics-changed', reconstrainWindow);
      } else if (typeof screen.removeListener === 'function') {
        screen.removeListener('display-removed', reconstrainWindow);
        screen.removeListener('display-metrics-changed', reconstrainWindow);
      }
      const target = floatingWindow;
      floatingWindow = null;
      hiddenForMainFullscreen = false;
      clearNativeResizeCommitTimer();
      pendingProgrammaticResize = null;
      if (target && !target.isDestroyed()) {
        target.hide();
        target.destroy?.();
      }
    },
  };
};
