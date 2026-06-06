import type {
  BrowserWindow as ElectronBrowserWindow,
  BrowserWindowConstructorOptions,
  Display,
} from 'electron';
import type { FocusFloatingDisplaySettings } from '../src/types';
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

  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const display = displays.find((item) => containsPoint(item, centerX, centerY));

  if (!display) {
    return fallbackBounds;
  }

  const maxX = display.workArea.x + display.workArea.width - size.width;
  const maxY = display.workArea.y + display.workArea.height - size.height;

  return {
    x: Math.round(Math.max(display.workArea.x, Math.min(bounds.x, maxX))),
    y: Math.round(Math.max(display.workArea.y, Math.min(bounds.y, maxY))),
    width: size.width,
    height: size.height,
  };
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
  let displaySettings = normalizeFocusFloatingDisplaySettings(
    store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY),
  );

  const getCurrentSize = () => getFocusFloatingWindowSize(displaySettings);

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
    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    });
    persistDisplaySizeFromBounds(bounds);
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
      transparent: true,
      backgroundColor: '#00000000',
      resizable: true,
      roundedCorners: true,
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
    floatingWindow.setSize(size.width, size.height);
    const nextBounds = constrainBoundsToDisplay(
      floatingWindow.getBounds(),
      screen.getAllDisplays(),
      screen.getPrimaryDisplay(),
      size,
    );
    floatingWindow.setPosition(nextBounds.x, nextBounds.y);
    store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, nextBounds);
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
      floatingWindow = null;
    },
  };
};
