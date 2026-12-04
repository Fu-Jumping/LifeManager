export const LEFT_SIDEBAR_DEFAULT_WIDTH = 248;
export const LEFT_SIDEBAR_MIN_WIDTH = 200;
export const LEFT_SIDEBAR_MAX_WIDTH = 360;

export const RIGHT_INSPECTOR_DEFAULT_WIDTH = 340;
export const RIGHT_INSPECTOR_MIN_WIDTH = 280;
export const RIGHT_INSPECTOR_MAX_WIDTH = 520;

export const MAIN_STREAM_MIN_WIDTH = 420;

export const AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY = 'lifemanager:ai-chat-sidebar-width';
export const AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY = 'lifemanager:ai-chat-inspector-width';

/** Clamp a pane width to `[min, max]`, guarding against inverted bounds. */
export const clampPaneWidth = (value: number, min: number, max: number): number => {
  const safeMax = Math.max(min, Math.round(max));
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(safeMax, Math.max(min, Math.round(value)));
};

const computeSideMaxWidth = (
  containerWidth: number,
  occupiedOppositeWidth: number,
  minWidth: number,
  maxWidth: number,
): number => {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return maxWidth;
  }
  const available = Math.floor(containerWidth - occupiedOppositeWidth - MAIN_STREAM_MIN_WIDTH);
  return Math.min(maxWidth, Math.max(minWidth, available));
};

/** Compute the dynamic maximum left sidebar width that keeps the main stream readable. */
export const computeLeftSidebarMaxWidth = (
  containerWidth: number,
  occupiedRightWidth: number,
): number => computeSideMaxWidth(
  containerWidth,
  occupiedRightWidth,
  LEFT_SIDEBAR_MIN_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
);

/** Compute the dynamic maximum right inspector width that keeps the main stream readable. */
export const computeRightInspectorMaxWidth = (
  containerWidth: number,
  occupiedLeftWidth: number,
): number => computeSideMaxWidth(
  containerWidth,
  occupiedLeftWidth,
  RIGHT_INSPECTOR_MIN_WIDTH,
  RIGHT_INSPECTOR_MAX_WIDTH,
);

const readStoredPaneWidth = (
  storageKey: string,
  defaultWidth: number,
  minWidth: number,
  maxWidth: number,
): number => {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return defaultWidth;
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      return defaultWidth;
    }
    return clampPaneWidth(parsed, minWidth, maxWidth);
  } catch {
    return defaultWidth;
  }
};

const writeStoredPaneWidth = (
  storageKey: string,
  width: number,
  minWidth: number,
  maxWidth: number,
): void => {
  try {
    const clamped = clampPaneWidth(width, minWidth, maxWidth);
    window.localStorage.setItem(storageKey, String(clamped));
  } catch {
    // 不可用时静默跳过持久化。
  }
};

/** Read persisted left sidebar width, clamped to `[LEFT_SIDEBAR_MIN_WIDTH, LEFT_SIDEBAR_MAX_WIDTH]`. */
export const readAIChatSidebarWidth = (): number => readStoredPaneWidth(
  AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY,
  LEFT_SIDEBAR_DEFAULT_WIDTH,
  LEFT_SIDEBAR_MIN_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
);

/** Persist left sidebar width within allowed bounds. */
export const writeAIChatSidebarWidth = (width: number): void => writeStoredPaneWidth(
  AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY,
  width,
  LEFT_SIDEBAR_MIN_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
);

/** Read persisted right inspector width, clamped to `[RIGHT_INSPECTOR_MIN_WIDTH, RIGHT_INSPECTOR_MAX_WIDTH]`. */
export const readAIChatInspectorWidth = (): number => readStoredPaneWidth(
  AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY,
  RIGHT_INSPECTOR_DEFAULT_WIDTH,
  RIGHT_INSPECTOR_MIN_WIDTH,
  RIGHT_INSPECTOR_MAX_WIDTH,
);

/** Persist right inspector width within allowed bounds. */
export const writeAIChatInspectorWidth = (width: number): void => writeStoredPaneWidth(
  AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY,
  width,
  RIGHT_INSPECTOR_MIN_WIDTH,
  RIGHT_INSPECTOR_MAX_WIDTH,
);
