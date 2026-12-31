export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayLike {
  id?: number;
  workArea?: DisplayWorkArea | null;
  bounds?: DisplayWorkArea | null;
}

export interface MainWindowMinSize {
  minWidth: number;
  minHeight: number;
}

export interface MainWindowBoundsTarget {
  isDestroyed?: () => boolean;
  isMinimized?: () => boolean;
  isFullScreen?: () => boolean;
  isMaximized?: () => boolean;
  getBounds?: () => WindowBounds;
  setBounds?: (bounds: WindowBounds) => void;
  setMinimumSize?: (minWidth: number, minHeight: number) => void;
  unmaximize?: () => void;
  maximize?: () => void;
}

export interface ScreenLike {
  getAllDisplays?: () => readonly DisplayLike[];
  getPrimaryDisplay?: () => DisplayLike | null | undefined;
  getDisplayMatching?: (bounds: WindowBounds) => DisplayLike | null | undefined;
}

export const MAIN_WINDOW_BASE_MIN_WIDTH = 960;
export const MAIN_WINDOW_BASE_MIN_HEIGHT = 680;
const MIN_VISIBLE_HEADER_WIDTH = 160;
const MIN_VISIBLE_HEADER_HEIGHT = 40;
const MAXIMIZED_FRAME_TOP_TOLERANCE_PX = 32;

const isValidRect = (rect: DisplayWorkArea | WindowBounds | null | undefined): rect is DisplayWorkArea =>
  Boolean(
    rect
      && typeof rect.x === 'number'
      && Number.isFinite(rect.x)
      && typeof rect.y === 'number'
      && Number.isFinite(rect.y)
      && typeof rect.width === 'number'
      && Number.isFinite(rect.width)
      && rect.width > 0
      && typeof rect.height === 'number'
      && Number.isFinite(rect.height)
      && rect.height > 0,
  );

const computeHorizontalOverlap = (bounds: WindowBounds, area: DisplayWorkArea): number =>
  Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);

const computeVerticalOverlap = (bounds: WindowBounds, area: DisplayWorkArea): number =>
  Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);

const NON_MAXIMIZED_TOP_EDGE_TOLERANCE_PX = 8;

const isHeaderVisibleInWorkArea = (bounds: WindowBounds, area: DisplayWorkArea): boolean => {
  if (!isValidRect(bounds) || !isValidRect(area)) {
    return false;
  }
  if (area.height < MIN_VISIBLE_HEADER_HEIGHT) {
    return false;
  }
  const horizontalOverlap = computeHorizontalOverlap(bounds, area);
  const requiredHorizontalOverlap = Math.min(MIN_VISIBLE_HEADER_WIDTH, bounds.width);
  const headerTopVisible =
    bounds.y >= area.y - NON_MAXIMIZED_TOP_EDGE_TOLERANCE_PX
    && bounds.y <= area.y + area.height - MIN_VISIBLE_HEADER_HEIGHT;
  return horizontalOverlap >= requiredHorizontalOverlap && headerTopVisible;
};

export const isMainWindowHeaderVisibleOnAnyDisplay = (
  bounds: WindowBounds,
  displays: readonly DisplayLike[],
): boolean => {
  if (!isValidRect(bounds) || !Array.isArray(displays)) {
    return false;
  }
  return displays.some((display) => isHeaderVisibleInWorkArea(bounds, display?.workArea as DisplayWorkArea));
};

const pickBestVisibleDisplayArea = (
  bounds: WindowBounds,
  displays: readonly DisplayLike[],
): DisplayWorkArea | null => {
  let bestArea: DisplayWorkArea | null = null;
  let bestOverlap = -1;
  for (const display of displays) {
    const area = display?.workArea;
    if (!isHeaderVisibleInWorkArea(bounds, area as DisplayWorkArea) || !area) {
      continue;
    }
    const overlap = computeHorizontalOverlap(bounds, area);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestArea = area;
    }
  }
  return bestArea;
};

const centerBoundsInWorkArea = (bounds: WindowBounds, area: DisplayWorkArea): WindowBounds => {
  const rawWidth = Number.isFinite(bounds.width) && bounds.width > 0 ? Math.round(bounds.width) : 1200;
  const rawHeight = Number.isFinite(bounds.height) && bounds.height > 0 ? Math.round(bounds.height) : 800;
  const width = Math.max(1, Math.min(rawWidth, Math.floor(area.width)));
  const height = Math.max(1, Math.min(rawHeight, Math.floor(area.height)));
  const x = Math.round(area.x + Math.max(0, (area.width - width) / 2));
  const y = Math.round(area.y + Math.max(0, (area.height - height) / 2));
  return { x, y, width, height };
};

export const computeConstrainedMainWindowBounds = (
  bounds: WindowBounds,
  displays: readonly DisplayLike[],
  primaryDisplay?: DisplayLike | null,
): WindowBounds => {
  const visibleArea = Array.isArray(displays) ? pickBestVisibleDisplayArea(bounds, displays) : null;
  if (!visibleArea) {
    const fallbackArea =
      (isValidRect(primaryDisplay?.workArea) ? primaryDisplay?.workArea : null)
      ?? (Array.isArray(displays)
        ? displays.find((display) => isValidRect(display?.workArea))?.workArea ?? null
        : null);
    if (!fallbackArea) {
      return { ...bounds };
    }
    return centerBoundsInWorkArea(bounds, fallbackArea);
  }

  const maxWidth = Math.max(1, Math.floor(visibleArea.width));
  const maxHeight = Math.max(1, Math.floor(visibleArea.height));
  const clampedWidth = Math.max(1, Math.min(Math.round(bounds.width), maxWidth));
  const clampedHeight = Math.max(1, Math.min(Math.round(bounds.height), maxHeight));

  const wasWider = bounds.width > visibleArea.width;
  const wasTaller = bounds.height > visibleArea.height;

  const maxX = wasWider
    ? visibleArea.x + visibleArea.width - clampedWidth
    : visibleArea.x + visibleArea.width - Math.min(MIN_VISIBLE_HEADER_WIDTH, clampedWidth);
  const maxY = wasTaller
    ? visibleArea.y + visibleArea.height - clampedHeight
    : visibleArea.y + visibleArea.height - Math.min(MIN_VISIBLE_HEADER_HEIGHT, clampedHeight);

  const nextX = Math.round(Math.min(Math.max(bounds.x, visibleArea.x), Math.max(visibleArea.x, maxX)));
  const nextY = Math.round(Math.min(Math.max(bounds.y, visibleArea.y), Math.max(visibleArea.y, maxY)));

  return {
    x: nextX,
    y: nextY,
    width: clampedWidth,
    height: clampedHeight,
  };
};

export const computeConstrainedMainWindowMinSize = (
  primaryWorkArea: DisplayWorkArea | null | undefined,
  baseMinWidth = MAIN_WINDOW_BASE_MIN_WIDTH,
  baseMinHeight = MAIN_WINDOW_BASE_MIN_HEIGHT,
): MainWindowMinSize => {
  const safeBaseMinWidth =
    typeof baseMinWidth === 'number' && Number.isFinite(baseMinWidth) && baseMinWidth > 0
      ? Math.floor(baseMinWidth)
      : MAIN_WINDOW_BASE_MIN_WIDTH;
  const safeBaseMinHeight =
    typeof baseMinHeight === 'number' && Number.isFinite(baseMinHeight) && baseMinHeight > 0
      ? Math.floor(baseMinHeight)
      : MAIN_WINDOW_BASE_MIN_HEIGHT;
  if (!isValidRect(primaryWorkArea)) {
    return {
      minWidth: safeBaseMinWidth,
      minHeight: safeBaseMinHeight,
    };
  }
  return {
    minWidth: Math.min(safeBaseMinWidth, Math.max(1, Math.floor(primaryWorkArea.width))),
    minHeight: Math.min(safeBaseMinHeight, Math.max(1, Math.floor(primaryWorkArea.height))),
  };
};

export const areWindowBoundsEqual = (left: WindowBounds, right: WindowBounds): boolean =>
  left.x === right.x
  && left.y === right.y
  && left.width === right.width
  && left.height === right.height;

export const isMaximizedWindowDisplayPresent = (
  bounds: WindowBounds,
  displays: readonly DisplayLike[],
  screenApi?: Pick<ScreenLike, 'getDisplayMatching'>,
): boolean => {
  if (!isValidRect(bounds) || !Array.isArray(displays) || displays.length === 0) {
    return false;
  }

  if (typeof screenApi?.getDisplayMatching === 'function') {
    const matched = screenApi.getDisplayMatching(bounds);
    if (matched?.id !== undefined && !displays.some((display) => display?.id === matched.id)) {
      return false;
    }
  }

  return displays.some((display) => {
    const area = display?.workArea ?? display?.bounds;
    if (!isValidRect(area)) {
      return false;
    }
    const horizontalOverlap = computeHorizontalOverlap(bounds, area);
    const verticalOverlap = computeVerticalOverlap(bounds, area);
    const requiredHorizontalOverlap = Math.min(MIN_VISIBLE_HEADER_WIDTH, bounds.width);
    const requiredVerticalOverlap = Math.min(MIN_VISIBLE_HEADER_HEIGHT, bounds.height);
    const topWithinMaximizedBounds =
      bounds.y >= area.y - MAXIMIZED_FRAME_TOP_TOLERANCE_PX
      && bounds.y <= area.y + area.height - MIN_VISIBLE_HEADER_HEIGHT;
    return (
      horizontalOverlap >= requiredHorizontalOverlap
      && verticalOverlap >= requiredVerticalOverlap
      && topWithinMaximizedBounds
    );
  });
};

export const reconcileMainWindowDisplayBounds = (
  win: MainWindowBoundsTarget | null | undefined,
  screenApi: ScreenLike | null | undefined,
  options?: {
    baseMinWidth?: number;
    baseMinHeight?: number;
  },
): {
  adjusted: boolean;
  action: 'none' | 'skipped' | 'constrained' | 'reanchored-maximized';
} => {
  if (!win || win.isDestroyed?.() || win.isMinimized?.() || win.isFullScreen?.()) {
    return { adjusted: false, action: 'skipped' };
  }

  const displays = typeof screenApi?.getAllDisplays === 'function'
    ? screenApi.getAllDisplays()
    : [];
  const primaryDisplay = typeof screenApi?.getPrimaryDisplay === 'function'
    ? screenApi.getPrimaryDisplay()
    : null;

  const initialBounds = typeof win.getBounds === 'function' ? win.getBounds() : null;
  const fallbackDisplay =
    (isValidRect(primaryDisplay?.workArea) ? primaryDisplay : null)
    ?? (Array.isArray(displays)
      ? displays.find((display) => isValidRect(display?.workArea)) ?? null
      : null);
  const rawMatchedDisplay =
    initialBounds
    && isValidRect(initialBounds)
    && typeof screenApi?.getDisplayMatching === 'function'
      ? screenApi.getDisplayMatching(initialBounds)
      : null;
  const matchedDisplayIsPresent = Boolean(
    rawMatchedDisplay
    && (displays.length === 0
      || rawMatchedDisplay.id === undefined
      || displays.some((display) => display?.id === rawMatchedDisplay.id)),
  );
  const matchedDisplay = matchedDisplayIsPresent ? rawMatchedDisplay : null;
  const visibleAreaForInitial =
    initialBounds && isValidRect(initialBounds) && Array.isArray(displays)
      ? pickBestVisibleDisplayArea(initialBounds, displays)
      : null;
  const isMaximized = Boolean(win.isMaximized?.());
  const maximizedDisplayStillPresent =
    isMaximized && initialBounds && isValidRect(initialBounds)
      ? isMaximizedWindowDisplayPresent(initialBounds, displays, screenApi ?? undefined)
      : false;
  const minSizeWorkArea =
    (isMaximized
      ? (maximizedDisplayStillPresent && isValidRect(matchedDisplay?.workArea)
          ? matchedDisplay.workArea
          : fallbackDisplay?.workArea ?? null)
      : (visibleAreaForInitial
          ?? (isValidRect(fallbackDisplay?.workArea)
            ? fallbackDisplay.workArea
            : isValidRect(matchedDisplay?.workArea)
              ? matchedDisplay.workArea
              : null)));

  if (minSizeWorkArea && typeof win.setMinimumSize === 'function') {
    const { minWidth, minHeight } = computeConstrainedMainWindowMinSize(
      minSizeWorkArea,
      options?.baseMinWidth,
      options?.baseMinHeight,
    );
    win.setMinimumSize(minWidth, minHeight);
  }

  if (!initialBounds || !isValidRect(initialBounds)) {
    return { adjusted: false, action: 'none' };
  }
  const bounds = initialBounds;

  if (isMaximized) {
    if (maximizedDisplayStillPresent) {
      return { adjusted: false, action: 'none' };
    }
    if (!fallbackDisplay || !isValidRect(fallbackDisplay.workArea)) {
      return { adjusted: false, action: 'none' };
    }
    const reanchorBounds = computeConstrainedMainWindowBounds(bounds, [], fallbackDisplay);
    win.unmaximize?.();
    win.setBounds?.(reanchorBounds);
    win.maximize?.();
    return { adjusted: true, action: 'reanchored-maximized' };
  }

  if (displays.length === 0 && !primaryDisplay?.workArea) {
    return { adjusted: false, action: 'none' };
  }

  const nextBounds = computeConstrainedMainWindowBounds(bounds, displays, primaryDisplay);
  if (areWindowBoundsEqual(bounds, nextBounds)) {
    return { adjusted: false, action: 'none' };
  }

  win.setBounds?.(nextBounds);
  return { adjusted: true, action: 'constrained' };
};
