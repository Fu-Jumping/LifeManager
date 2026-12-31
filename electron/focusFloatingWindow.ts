import { performance } from 'node:perf_hooks';
import type {
  BrowserWindow as ElectronBrowserWindow,
  BrowserWindowConstructorOptions,
  Display,
  WebContents as ElectronWebContents,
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
import { LIGHT_PAPER_BACKGROUND } from '../src/shared/startupTheme';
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

type ScreenDisplayLike = Pick<Display, 'bounds' | 'workArea'> & { scaleFactor?: number };

interface ScreenLike {
  getAllDisplays: () => ScreenDisplayLike[];
  getPrimaryDisplay: () => ScreenDisplayLike;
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
  getBackgroundColor?: () => string;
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
  syncBackgroundColor: () => void;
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
  actualContent: Pick<Bounds, 'x' | 'y' | 'width' | 'height'>,
  actualOuter?: Pick<Bounds, 'x' | 'y'>,
): Bounds | null => {
  const widthDelta = actualContent.width - target.width;
  const heightDelta = actualContent.height - target.height;
  const frameOffsetX = actualOuter ? actualContent.x - actualOuter.x : 0;
  const frameOffsetY = actualOuter ? actualContent.y - actualOuter.y : 0;
  const posDiffers = actualOuter
    ? (actualOuter.x !== target.x || actualOuter.y !== target.y)
    : false;

  if (widthDelta === 0 && heightDelta === 0 && !posDiffers) {
    return null;
  }

  return {
    x: target.x + frameOffsetX,
    y: target.y + frameOffsetY,
    width: Math.max(1, target.width - widthDelta),
    height: Math.max(1, target.height - heightDelta),
  };
};

const isWithinDpiRoundingTolerance = (
  left: Pick<Bounds, 'width' | 'height'>,
  right: Pick<Bounds, 'width' | 'height'>,
  maxDelta = 1,
): boolean => (
  Math.abs(left.width - right.width) <= maxDelta
  && Math.abs(left.height - right.height) <= maxDelta
);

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
  display: ScreenDisplayLike,
  x: number,
  y: number,
) => (
  x >= display.bounds.x &&
  y >= display.bounds.y &&
  x <= display.bounds.x + display.bounds.width &&
  y <= display.bounds.y + display.bounds.height
);

const isPointInWorkArea = (
  x: number,
  y: number,
  workArea: Pick<Bounds, 'x' | 'y' | 'width' | 'height'>,
): boolean => (
  x >= workArea.x
  && x < workArea.x + workArea.width
  && y >= workArea.y
  && y < workArea.y + workArea.height
);

const getIntersectionArea = (
  a: Pick<Bounds, 'x' | 'y' | 'width' | 'height'>,
  b: Pick<Bounds, 'x' | 'y' | 'width' | 'height'>,
): number => {
  const overlapX = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const overlapY = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return overlapX * overlapY;
};

const findDisplayForBounds = (
  bounds: Bounds,
  displays: ScreenDisplayLike[],
) => {
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  let bestDisplay: ScreenDisplayLike | undefined;
  let bestArea = 0;
  let bestContainsCenter = false;

  for (const item of displays) {
    const area = getIntersectionArea(bounds, item.bounds);
    if (area <= 0) {
      continue;
    }
    const hasCenter = containsPoint(item, centerX, centerY);
    if (
      area > bestArea
      || (area === bestArea && hasCenter && !bestContainsCenter)
    ) {
      bestDisplay = item;
      bestArea = area;
      bestContainsCenter = hasCenter;
    }
  }

  if (bestDisplay) {
    return bestDisplay;
  }

  return displays.find((item) => containsPoint(item, centerX, centerY));
};

const clampBoundsToWorkArea = (
  bounds: Bounds,
  display: ScreenDisplayLike,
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
  displays: ScreenDisplayLike[],
  primaryDisplay: ScreenDisplayLike,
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
  getBackgroundColor,
  iconPath,
  preloadPath,
}: FocusFloatingWindowManagerDeps): FocusFloatingWindowManager => {
  let floatingWindow: BrowserWindowLike | null = null;
  const trackedWebContents = new WeakMap<BrowserWindowLike, ElectronWebContents>();
  let userOpenedInThisRun = false;
  let hiddenForMainFullscreen = false;
  let isMainFullscreen = false;
  let creatingWindowPromise: Promise<ElectronBrowserWindow | null> | null = null;
  let toggleQueue: Promise<unknown> = Promise.resolve();
  let pendingProgrammaticResize: { bounds: Bounds; expiresAtMs: number } | null = null;
  let pendingReconstrainGuard: { size: Pick<Bounds, 'width' | 'height'>; expiresAtMs: number } | null = null;
  let isApplyingProgrammaticBounds = false;
  let nativeResizeCommitTimer: ReturnType<typeof setTimeout> | null = null;
  let displaySettings = normalizeFocusFloatingDisplaySettings(
    store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY),
  );

  const getCurrentSize = () => getFocusFloatingWindowSize(displaySettings);

  const getDpiRoundingTolerancePx = (bounds: Bounds | null): number => {
    const displays = screen.getAllDisplays();
    const display =
      (bounds ? findDisplayForBounds(bounds, displays) : undefined)
      ?? screen.getPrimaryDisplay();
    const scaleFactor =
      typeof display?.scaleFactor === 'number'
      && Number.isFinite(display.scaleFactor)
      && display.scaleFactor > 0
        ? display.scaleFactor
        : 1;
    return Math.max(2, Math.ceil(scaleFactor));
  };

  const getActiveProgrammaticResize = () => {
    if (!pendingProgrammaticResize) return null;
    if (pendingProgrammaticResize.expiresAtMs <= performance.now()) {
      pendingProgrammaticResize = null;
      return null;
    }
    return pendingProgrammaticResize;
  };

  const armProgrammaticResizeGuard = (bounds: Bounds) => {
    pendingProgrammaticResize = {
      bounds,
      expiresAtMs: performance.now() + PROGRAMMATIC_RESIZE_GUARD_MS,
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

    isApplyingProgrammaticBounds = true;
    try {
      return withProgrammaticSizeLimitsRelaxed(bounds, () => {
        if (!floatingWindow || floatingWindow.isDestroyed()) return null;

        if (typeof floatingWindow.setContentBounds === 'function') {
          floatingWindow.setContentBounds(bounds);
        } else if (typeof floatingWindow.setBounds === 'function') {
          floatingWindow.setBounds(bounds);
          return bounds;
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

        const calibratedBounds = buildContentCalibrationBounds(
          bounds,
          afterSetContentBounds,
          afterSetBounds,
        );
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

        const currentBounds = floatingWindow.getBounds();
        const currentContentBounds = typeof floatingWindow.getContentBounds === 'function'
          ? floatingWindow.getContentBounds()
          : currentBounds;
        if (!sameBoundsPosition(currentBounds, bounds) && typeof floatingWindow.setPosition === 'function') {
          floatingWindow.setPosition(bounds.x, bounds.y);
        }

        const dpiTolerance = getDpiRoundingTolerancePx(bounds);
        // setContentBounds 已调用时绝不再回退到 setBounds(bounds)，避免将内容尺寸误当成外框尺寸覆盖。
        if (!isWithinDpiRoundingTolerance(currentContentBounds, bounds, dpiTolerance) && !calibratedBounds) {
          floatingWindow.setContentBounds(bounds);
        }
        return bounds;
      });
    } finally {
      isApplyingProgrammaticBounds = false;
    }
  };

  const persistBounds = () => {
    if (isApplyingProgrammaticBounds || !floatingWindow || floatingWindow.isDestroyed()) return;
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

  const getActiveReconstrainGuard = () => {
    if (!pendingReconstrainGuard) return null;
    if (pendingReconstrainGuard.expiresAtMs <= performance.now()) {
      pendingReconstrainGuard = null;
      return null;
    }
    return pendingReconstrainGuard;
  };

  const persistResizedWindowState = () => {
    if (isApplyingProgrammaticBounds || !floatingWindow || floatingWindow.isDestroyed()) return;
    const bounds = floatingWindow.getBounds();
    const contentBounds = typeof floatingWindow.getContentBounds === 'function'
      ? floatingWindow.getContentBounds()
      : bounds;
    const effectiveBounds = boundsFromContentSize(bounds, contentBounds);
    const dpiTolerance = getDpiRoundingTolerancePx(effectiveBounds);
    const pendingResize = getActiveProgrammaticResize();
    if (
      pendingResize &&
      (
        effectiveBounds.width !== pendingResize.bounds.width ||
        effectiveBounds.height !== pendingResize.bounds.height
      )
    ) {
      if (isWithinDpiRoundingTolerance(effectiveBounds, pendingResize.bounds, dpiTolerance)) {
        pendingProgrammaticResize = null;
        store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
          x: effectiveBounds.x,
          y: effectiveBounds.y,
          width: pendingResize.bounds.width,
          height: pendingResize.bounds.height,
        });
        return;
      }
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

    const configuredSize = getCurrentSize();
    const clampedNativeSize = clampSize(effectiveBounds.width, effectiveBounds.height);
    const reconstrainGuard = getActiveReconstrainGuard();
    const isReconstrainDpiDrift = Boolean(
      reconstrainGuard
      && isWithinDpiRoundingTolerance(clampedNativeSize, reconstrainGuard.size, dpiTolerance),
    );
    const isDpiDrift =
      !sameBoundsSize(clampedNativeSize, configuredSize)
      && isWithinDpiRoundingTolerance(clampedNativeSize, configuredSize, dpiTolerance);

    if (isReconstrainDpiDrift || isDpiDrift) {
      const preservedSize = isReconstrainDpiDrift && reconstrainGuard
        ? reconstrainGuard.size
        : configuredSize;
      pendingReconstrainGuard = null;
      const clampedBounds = constrainBoundsToDisplay(
        {
          x: effectiveBounds.x,
          y: effectiveBounds.y,
          width: preservedSize.width,
          height: preservedSize.height,
        },
        screen.getAllDisplays(),
        screen.getPrimaryDisplay(),
        preservedSize,
      );
      if (clampedBounds.x !== effectiveBounds.x || clampedBounds.y !== effectiveBounds.y) {
        isApplyingProgrammaticBounds = true;
        try {
          if (typeof floatingWindow.setPosition === 'function') {
            floatingWindow.setPosition(clampedBounds.x, clampedBounds.y);
          }
        } finally {
          isApplyingProgrammaticBounds = false;
        }
      }
      store.set(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, clampedBounds);
      return;
    }

    pendingReconstrainGuard = null;
    const size = clampedNativeSize;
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
    if (isApplyingProgrammaticBounds) return;
    clearNativeResizeCommitTimer();
    nativeResizeCommitTimer = setTimeout(() => {
      nativeResizeCommitTimer = null;
      persistResizedWindowState();
    }, NATIVE_RESIZE_COMMIT_DELAY_MS);
  };

  const commitNativeResizeState = () => {
    if (isApplyingProgrammaticBounds) return;
    clearNativeResizeCommitTimer();
    persistResizedWindowState();
  };

  const applyBounds = (
    bounds: Bounds,
    options: { guardProgrammaticResize?: boolean } = { guardProgrammaticResize: true },
  ) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return null;

    clearNativeResizeCommitTimer();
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
      let clampedX = Math.round(Math.max(minX, Math.min(candidateBounds.x, Math.max(minX, maxX))));
      let clampedY = Math.round(Math.max(minY, Math.min(candidateBounds.y, Math.max(minY, maxY))));

      const horizontallyOverlapping = overlappingDisplays.filter(
        (d) => candidateBounds.x < d.workArea.x + d.workArea.width && candidateBounds.x + candidateBounds.width > d.workArea.x,
      );
      const verticallyOverlapping = overlappingDisplays.filter(
        (d) => candidateBounds.y < d.workArea.y + d.workArea.height && candidateBounds.y + candidateBounds.height > d.workArea.y,
      );

      if (horizontallyOverlapping.length > 0) {
        const intersectMinY = Math.max(...horizontallyOverlapping.map((d) => d.workArea.y));
        const intersectMaxY = Math.min(
          ...horizontallyOverlapping.map((d) => d.workArea.y + d.workArea.height - candidateBounds.height),
        );
        if (intersectMinY <= intersectMaxY) {
          clampedY = Math.round(Math.max(intersectMinY, Math.min(clampedY, intersectMaxY)));
        }
      }

      if (verticallyOverlapping.length > 0) {
        const intersectMinX = Math.max(...verticallyOverlapping.map((d) => d.workArea.x));
        const intersectMaxX = Math.min(
          ...verticallyOverlapping.map((d) => d.workArea.x + d.workArea.width - candidateBounds.width),
        );
        if (intersectMinX <= intersectMaxX) {
          clampedX = Math.round(Math.max(intersectMinX, Math.min(clampedX, intersectMaxX)));
        }
      }

      const corners: Array<[number, number]> = [
        [clampedX, clampedY],
        [clampedX + candidateBounds.width - 1, clampedY],
        [clampedX, clampedY + candidateBounds.height - 1],
        [clampedX + candidateBounds.width - 1, clampedY + candidateBounds.height - 1],
      ];
      const allCornersInWorkAreas = corners.every(([cx, cy]) =>
        displays.some((d) => isPointInWorkArea(cx, cy, d.workArea)),
      );

      if (allCornersInWorkAreas) {
        nextBounds = {
          x: clampedX,
          y: clampedY,
          width: candidateBounds.width,
          height: candidateBounds.height,
        };
      } else {
        const fallbackDisplay =
          findDisplayForBounds(candidateBounds, displays) ??
          overlappingDisplays[0] ??
          findDisplayForBounds(currentBounds, displays) ??
          primaryDisplay;
        nextBounds = clampBoundsToWorkArea(candidateBounds, fallbackDisplay);
      }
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

    isApplyingProgrammaticBounds = true;
    try {
      if (typeof floatingWindow.setPosition === 'function') {
        floatingWindow.setPosition(nextBounds.x, nextBounds.y);
      } else {
        floatingWindow.setBounds(nextBounds);
      }
    } finally {
      isApplyingProgrammaticBounds = false;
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
        backgroundColor:
          typeof getBackgroundColor === 'function'
            ? (getBackgroundColor() || LIGHT_PAPER_BACKGROUND)
            : LIGHT_PAPER_BACKGROUND,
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
      if (winWebContents) {
        trackedWebContents.set(win, winWebContents);
      }
      floatingWindow = win;
      registerAuxiliaryWindowSender(winWebContents, 'focus-floating');
      attachWindowNavigationGuards(win, {
        allowExternalOpen: false,
        requiredQueryParams: { focusFloating: '1' },
      });

      win.setAlwaysOnTop(true, 'floating');
      win.setSkipTaskbar?.(true);
      win.on('moved', persistBounds);
      win.on('will-resize', () => {
        if (!isApplyingProgrammaticBounds) {
          pendingProgrammaticResize = null;
          pendingReconstrainGuard = null;
        }
      });
      win.on('resize', scheduleNativeResizeCommit);
      win.on('resized', commitNativeResizeState);
      win.on('closed', () => {
        unregisterAuxiliaryWindowSender(winWebContents);
        clearNativeResizeCommitTimer();
        if (floatingWindow === win) {
          floatingWindow = null;
        }
        userOpenedInThisRun = false;
        hiddenForMainFullscreen = false;
      });

      try {
        await loadWindowUrl(win, { focusFloating: '1' });
        if (disposed || win.isDestroyed()) {
          unregisterAuxiliaryWindowSender(winWebContents);
          if (!win.isDestroyed()) {
            win.destroy();
          }
          if (floatingWindow === win) {
            floatingWindow = null;
          }
          return null;
        }
        pendingReconstrainGuard = {
          size: getCurrentSize(),
          expiresAtMs: performance.now() + PROGRAMMATIC_RESIZE_GUARD_MS,
        };
        applyWindowSizeAndBounds({ guardProgrammaticResize: false });
        return win;
      } catch (error) {
        unregisterAuxiliaryWindowSender(winWebContents);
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

  const reconstrainWindow = (
    options: { guardProgrammaticResize?: boolean } = { guardProgrammaticResize: false },
  ) => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return;
    pendingReconstrainGuard = {
      size: getCurrentSize(),
      expiresAtMs: performance.now() + PROGRAMMATIC_RESIZE_GUARD_MS,
    };
    applyWindowSizeAndBounds(options);
  };
  const handleDisplayConfigChanged = () => {
    reconstrainWindow({ guardProgrammaticResize: true });
  };
  screen.on?.('display-removed', handleDisplayConfigChanged);
  screen.on?.('display-metrics-changed', handleDisplayConfigChanged);

  const syncBackgroundColor = () => {
    if (!floatingWindow || floatingWindow.isDestroyed()) {
      return;
    }
    if (typeof floatingWindow.setBackgroundColor === 'function') {
      const nextBg =
        typeof getBackgroundColor === 'function'
          ? (getBackgroundColor() || LIGHT_PAPER_BACKGROUND)
          : LIGHT_PAPER_BACKGROUND;
      floatingWindow.setBackgroundColor(nextBg);
    }
  };

  const showInternal = async () => {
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
      hiddenForMainFullscreen = true;
      reconstrainWindow();
      broadcastDisplaySettings();
      syncBackgroundColor();
      return null;
    }

    reconstrainWindow();
    broadcastDisplaySettings();
    syncBackgroundColor();
    floatingWindow.show();
    floatingWindow.focus();
    return floatingWindow;
  };

  const enqueueToggleOrShow = <T>(op: () => Promise<T>): Promise<T> => {
    const next = toggleQueue.catch(() => undefined).then(op);
    toggleQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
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
    show: () => enqueueToggleOrShow(() => showInternal()),
    hide,
    toggle: () => enqueueToggleOrShow(async () => {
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
      await showInternal();
      return Boolean(userOpenedInThisRun && !isMainFullscreen && isVisible());
    }),
    revealMainWindow,
    getDisplaySettings: () => ({ ...displaySettings }),
    reloadDisplaySettingsFromStore: () => {
      clearNativeResizeCommitTimer();
      pendingProgrammaticResize = null;
      displaySettings = normalizeFocusFloatingDisplaySettings(
        store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY),
      );
      pendingReconstrainGuard = {
        size: getCurrentSize(),
        expiresAtMs: performance.now() + PROGRAMMATIC_RESIZE_GUARD_MS,
      };
      notifyDisplaySettingsChanged();
      applyWindowSizeAndBounds({ guardProgrammaticResize: false });
      return { ...displaySettings };
    },
    updateDisplaySettings: (patch) => {
      clearNativeResizeCommitTimer();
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
        if (isVisible() || (userOpenedInThisRun && creatingWindowPromise !== null)) {
          hiddenForMainFullscreen = true;
          if (isVisible()) {
            floatingWindow?.hide();
          }
        }
        return;
      }

      if (hiddenForMainFullscreen) {
        hiddenForMainFullscreen = false;
        if (!creatingWindowPromise && userOpenedInThisRun && floatingWindow && !floatingWindow.isDestroyed()) {
          reconstrainWindow();
          broadcastDisplaySettings();
          syncBackgroundColor();
          floatingWindow.show();
        }
      }
    },
    getWindow: () => (
      floatingWindow && !floatingWindow.isDestroyed() ? floatingWindow : null
    ),
    isVisible,
    syncBackgroundColor,
    dispose: () => {
      disposed = true;
      if (typeof screen.off === 'function') {
        screen.off('display-removed', handleDisplayConfigChanged);
        screen.off('display-metrics-changed', handleDisplayConfigChanged);
      } else if (typeof screen.removeListener === 'function') {
        screen.removeListener('display-removed', handleDisplayConfigChanged);
        screen.removeListener('display-metrics-changed', handleDisplayConfigChanged);
      }
      const target = floatingWindow;
      floatingWindow = null;
      hiddenForMainFullscreen = false;
      clearNativeResizeCommitTimer();
      pendingProgrammaticResize = null;
      pendingReconstrainGuard = null;
      if (target) {
        const cachedWc = trackedWebContents.get(target);
        if (cachedWc) {
          unregisterAuxiliaryWindowSender(cachedWc);
        } else {
          try {
            if (!target.isDestroyed() && target.webContents) {
              unregisterAuxiliaryWindowSender(target.webContents);
            }
          } catch {
            // Electron 已销毁窗口访问 webContents 会抛错
          }
        }
        if (!target.isDestroyed()) {
          target.hide();
          target.destroy?.();
        }
      }
    },
  };
};
