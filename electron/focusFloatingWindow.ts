import type {
  BrowserWindow as ElectronBrowserWindow,
  BrowserWindowConstructorOptions,
  Display,
} from 'electron';

export const FOCUS_FLOATING_WINDOW_WIDTH = 260;
export const FOCUS_FLOATING_WINDOW_HEIGHT = 128;
export const FOCUS_FLOATING_WINDOW_BOUNDS_KEY = 'focusFloatingWindow.bounds';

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
  iconPath: string;
  preloadPath: string;
}

export interface FocusFloatingWindowManager {
  show: () => Promise<ElectronBrowserWindow | null>;
  hide: () => void;
  toggle: () => Promise<boolean>;
  revealMainWindow: () => void;
  setMainFullscreen: (active: boolean) => void;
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
): Bounds => {
  const fallbackBounds: Bounds = {
    x: primaryDisplay.workArea.x + primaryDisplay.workArea.width - FOCUS_FLOATING_WINDOW_WIDTH - FLOATING_WINDOW_MARGIN,
    y: primaryDisplay.workArea.y + primaryDisplay.workArea.height - FOCUS_FLOATING_WINDOW_HEIGHT - FLOATING_WINDOW_MARGIN,
    width: FOCUS_FLOATING_WINDOW_WIDTH,
    height: FOCUS_FLOATING_WINDOW_HEIGHT,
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

  const maxX = display.workArea.x + display.workArea.width - FOCUS_FLOATING_WINDOW_WIDTH;
  const maxY = display.workArea.y + display.workArea.height - FOCUS_FLOATING_WINDOW_HEIGHT;

  return {
    x: Math.round(Math.max(display.workArea.x, Math.min(bounds.x, maxX))),
    y: Math.round(Math.max(display.workArea.y, Math.min(bounds.y, maxY))),
    width: FOCUS_FLOATING_WINDOW_WIDTH,
    height: FOCUS_FLOATING_WINDOW_HEIGHT,
  };
};

export const createFocusFloatingWindowManager = ({
  BrowserWindowCtor,
  screen,
  store,
  loadWindowUrl,
  revealMainWindow,
  iconPath,
  preloadPath,
}: FocusFloatingWindowManagerDeps): FocusFloatingWindowManager => {
  let floatingWindow: BrowserWindowLike | null = null;
  let userOpenedInThisRun = false;
  let hiddenForMainFullscreen = false;

  const getInitialBounds = () => constrainBoundsToDisplay(
    isBounds(store.get(FOCUS_FLOATING_WINDOW_BOUNDS_KEY))
      ? store.get(FOCUS_FLOATING_WINDOW_BOUNDS_KEY) as Bounds
      : null,
    screen.getAllDisplays(),
    screen.getPrimaryDisplay(),
  );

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

  const createWindow = async () => {
    const initialBounds = getInitialBounds();
    floatingWindow = new BrowserWindowCtor({
      x: initialBounds.x,
      y: initialBounds.y,
      width: FOCUS_FLOATING_WINDOW_WIDTH,
      height: FOCUS_FLOATING_WINDOW_HEIGHT,
      minWidth: FOCUS_FLOATING_WINDOW_WIDTH,
      maxWidth: FOCUS_FLOATING_WINDOW_WIDTH,
      minHeight: FOCUS_FLOATING_WINDOW_HEIGHT,
      maxHeight: FOCUS_FLOATING_WINDOW_HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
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
    floatingWindow.on('resized', persistBounds);
    floatingWindow.on('closed', () => {
      floatingWindow = null;
      hiddenForMainFullscreen = false;
    });

    await loadWindowUrl(floatingWindow, { focusFloating: '1' });
    return floatingWindow;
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
