import type {
  BrowserWindow as ElectronBrowserWindow,
  BrowserWindowConstructorOptions,
  Display,
} from 'electron';
import type {
  FocusFloatingDisplaySettings,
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

const STANDARD_FLOATING_SIZE = getFocusFloatingLayoutSize('standard');
export const FOCUS_FLOATING_WINDOW_WIDTH = STANDARD_FLOATING_SIZE.width;
export const FOCUS_FLOATING_WINDOW_HEIGHT = STANDARD_FLOATING_SIZE.height;
export const FOCUS_FLOATING_WINDOW_BOUNDS_KEY = 'focusFloatingWindow.bounds';
export const FOCUS_FLOATING_WINDOW_DISPLAY_KEY = 'focusFloatingWindow.display';

const FLOATING_WINDOW_MARGIN = 24;
const PROGRAMMATIC_RESIZE_GUARD_MS = 800;

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ScreenLike {
  getAllDisplays: () => Array<Pick<Display, 'bounds' | 'workArea'>>;
  getPrimaryDisplay: () => Pick<Display, 'bounds' | 'workArea'>;
}

interface StoreLike {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
}

interface BrowserWindowLike extends ElectronBrowserWindow {
  setSkipTaskbar?: (skip: boolean) => void;
}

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
  updateDisplaySettings: (patch: Partial<FocusFloatingDisplaySettings>) => FocusFloatingDisplaySettings;
  moveByDelta: (delta: FocusFloatingWindowDelta) => boolean;
  resizeByDelta: (delta: FocusFloatingWindowResizeDelta) => boolean;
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
    isFiniteNumber(candidate.height)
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
) => ({
  width: Math.round(Math.max(
    FOCUS_FLOATING_SIZE_LIMITS.minWidth,
    Math.min(width, FOCUS_FLOATING_SIZE_LIMITS.maxWidth),
  )),
  height: Math.round(Math.max(
    FOCUS_FLOATING_SIZE_LIMITS.minHeight,
    Math.min(height, FOCUS_FLOATING_SIZE_LIMITS.maxHeight),
  )),
});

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
  const maxX = display.workArea.x + display.workArea.width - bounds.width;
  const maxY = display.workArea.y + display.workArea.height - bounds.height;

  return {
    x: Math.round(Math.max(display.workArea.x, Math.min(bounds.x, maxX))),
    y: Math.round(Math.max(display.workArea.y, Math.min(bounds.y, maxY))),
    width: bounds.width,
    height: bounds.height,
  };
};

export const constrainBoundsToDisplay = (
  bounds: Bounds | null,
  displays: Array<Pick<Display, 'bounds' | 'workArea'>>,
  primaryDisplay: Pick<Display, 'bounds' | 'workArea'>,
  size: Pick<Bounds, 'width' | 'height'> = {
    width: FOCUS_FLOATING_WINDOW_WIDTH,
    height: FOCUS_FLOATING_WINDOW_HEIGHT,
  },
): Bounds => {
  const fallbackBounds: Bounds = {
    x: primaryDisplay.workArea.x + primaryDisplay.workArea.width - size.width - FLOATING_WINDOW_MARGIN,
    y: primaryDisplay.workArea.y + primaryDisplay.workArea.height - size.height - FLOATING_WINDOW_MARGIN,
    width: size.width,
    height: size.height,
  };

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
  let pendingProgrammaticResize: { bounds: Bounds; expiresAtMs: number } | null = null;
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

  const getInitialBounds = () => constrainBoundsToDisplay(
    isBounds(store.get(FOCUS_FLOATING_WINDOW_BOUNDS_KEY))
      ? store.get(FOCUS_FLOATING_WINDOW_BOUNDS_KEY) as Bounds
      : null,
    screen.getAllDisplays(),
    screen.getPrimaryDisplay(),
    getCurrentSize(),
  );

  const broadcastDisplaySettings = () => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    floatingWindow.webContents.send('focus-floating:display-settings', displaySettings);
  };

  const notifyDisplaySettingsChanged = () => {
    if (onDisplaySettingsChanged) {
      onDisplaySettingsChanged({ ...displaySettings });
      return;
    }

    broadcastDisplaySettings();
  };

  const persistBounds = () => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    const bounds = floatingWindow.getBounds();
    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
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
    const pendingResize = getActiveProgrammaticResize();
    if (
      pendingResize &&
      (bounds.width !== pendingResize.bounds.width || bounds.height !== pendingResize.bounds.height)
    ) {
      if (typeof floatingWindow.setBounds === 'function') {
        floatingWindow.setBounds(pendingResize.bounds);
      } else {
        floatingWindow.setSize(pendingResize.bounds.width, pendingResize.bounds.height);
        floatingWindow.setPosition(pendingResize.bounds.x, pendingResize.bounds.y);
      }
      store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, pendingResize.bounds);
      return;
    }

    if (
      pendingResize &&
      bounds.width === pendingResize.bounds.width &&
      bounds.height === pendingResize.bounds.height
    ) {
      pendingProgrammaticResize = null;
    }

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

    if (
      nextBounds.x !== bounds.x ||
      nextBounds.y !== bounds.y ||
      nextBounds.width !== bounds.width ||
      nextBounds.height !== bounds.height
    ) {
      if (typeof floatingWindow.setBounds === 'function') {
        floatingWindow.setBounds(nextBounds);
      } else {
        floatingWindow.setSize(nextBounds.width, nextBounds.height);
        floatingWindow.setPosition(nextBounds.x, nextBounds.y);
      }
    }

    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, nextBounds);
    persistDisplaySizeFromBounds(nextBounds);
  };

  const applyBounds = (bounds: Bounds) => {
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

    if (typeof floatingWindow.setBounds === 'function') {
      armProgrammaticResizeGuard(nextBounds);
      floatingWindow.setBounds(nextBounds);
    } else {
      armProgrammaticResizeGuard(nextBounds);
      floatingWindow.setSize(nextBounds.width, nextBounds.height);
      floatingWindow.setPosition(nextBounds.x, nextBounds.y);
    }

    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, nextBounds);
    persistDisplaySizeFromBounds(nextBounds);
    return nextBounds;
  };

  const applyMoveBounds = (bounds: Bounds) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return null;

    const currentBounds = floatingWindow.getBounds();
    const displays = screen.getAllDisplays();
    const display =
      findDisplayForBounds(bounds, displays) ??
      findDisplayForBounds(currentBounds, displays) ??
      screen.getPrimaryDisplay();
    const nextBounds = clampBoundsToWorkArea(bounds, display);

    if (typeof floatingWindow.setBounds === 'function') {
      floatingWindow.setBounds(nextBounds);
    } else {
      floatingWindow.setPosition(nextBounds.x, nextBounds.y);
    }

    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, nextBounds);
    return nextBounds;
  };

  const createWindow = async () => {
    const initialBounds = getInitialBounds();
    const size = getCurrentSize();
    floatingWindow = new BrowserWindowCtor({
      x: initialBounds.x,
      y: initialBounds.y,
      width: size.width,
      height: size.height,
      minWidth: FOCUS_FLOATING_SIZE_LIMITS.minWidth,
      maxWidth: FOCUS_FLOATING_SIZE_LIMITS.maxWidth,
      minHeight: FOCUS_FLOATING_SIZE_LIMITS.minHeight,
      maxHeight: FOCUS_FLOATING_SIZE_LIMITS.maxHeight,
      frame: false,
      transparent: false,
      backgroundColor: '#6BAB84',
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

    floatingWindow.setAlwaysOnTop(true, 'floating');
    floatingWindow.setSkipTaskbar?.(true);
    floatingWindow.on('moved', persistBounds);
    floatingWindow.on('resize', persistResizedWindowState);
    floatingWindow.on('resized', persistResizedWindowState);
    floatingWindow.on('closed', () => {
      floatingWindow = null;
      hiddenForMainFullscreen = false;
    });

    await loadWindowUrl(floatingWindow, { focusFloating: '1' });
    return floatingWindow;
  };

  const applyWindowSizeAndBounds = () => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    const size = getCurrentSize();
    applyBounds({
      ...floatingWindow.getBounds(),
      width: size.width,
      height: size.height,
    });
  };

  const show = async () => {
    userOpenedInThisRun = true;
    hiddenForMainFullscreen = false;

    if (!floatingWindow || floatingWindow.isDestroyed()) {
      await createWindow();
    }

    if (!floatingWindow || floatingWindow.isDestroyed()) {
      return null;
    }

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
    toggle: async () => {
      if (isVisible()) {
        hide();
        return false;
      }

      await show();
      return true;
    },
    revealMainWindow,
    getDisplaySettings: () => ({ ...displaySettings }),
    updateDisplaySettings: (patch) => {
      displaySettings = mergeFocusFloatingDisplaySettings(displaySettings, patch);
      store.set(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, displaySettings);
      applyWindowSizeAndBounds();
      notifyDisplaySettingsChanged();
      return { ...displaySettings };
    },
    moveByDelta: (delta) => {
      if (!floatingWindow || floatingWindow.isDestroyed()) {
        return false;
      }

      applyMoveBounds(moveBoundsByDelta(
        floatingWindow.getBounds(),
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

      applyBounds(resizeBoundsByDelta(
        floatingWindow.getBounds(),
        edge,
        normalizeResizeDelta(delta),
      ));
      return true;
    },
    setMainFullscreen: (active) => {
      if (active) {
        if (isVisible()) {
          hiddenForMainFullscreen = true;
          floatingWindow?.hide();
        }
        return;
      }

      if (hiddenForMainFullscreen && userOpenedInThisRun && floatingWindow && !floatingWindow.isDestroyed()) {
        hiddenForMainFullscreen = false;
        floatingWindow.show();
      }
    },
    getWindow: () => (
      floatingWindow && !floatingWindow.isDestroyed() ? floatingWindow : null
    ),
    isVisible,
    dispose: () => {
      hide();
      pendingProgrammaticResize = null;
      floatingWindow = null;
    },
  };
};
