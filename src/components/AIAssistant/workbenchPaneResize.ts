export const LEFT_SIDEBAR_DEFAULT_WIDTH = 248;
export const LEFT_SIDEBAR_MIN_WIDTH = 200;
export const LEFT_SIDEBAR_MAX_WIDTH = 360;

export const RIGHT_INSPECTOR_DEFAULT_WIDTH = 400;
export const RIGHT_INSPECTOR_MIN_WIDTH = 300;
export const RIGHT_INSPECTOR_MAX_WIDTH = 520;

export const MAIN_STREAM_MIN_WIDTH = 420;
/** 主对话区在双侧栏同时展开时的硬性最低可视宽度（与 .aiwb-workspace__main min-width 对齐）。 */
export const MAIN_STREAM_HARD_MIN_WIDTH = 340;

export const AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY = 'lifemanager:ai-chat-sidebar-width';
export const AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY = 'lifemanager:ai-chat-inspector-width';

export interface EffectivePaneWidthsInput {
  containerWidth: number;
  leftOpen: boolean;
  rightOpen: boolean;
  preferredLeftWidth: number;
  preferredRightWidth: number;
  /** 可见分隔条占宽（缺省按展开侧栏数量各计 1px）。 */
  resizerOverhead?: number;
}

export interface EffectivePaneWidths {
  leftWidth: number;
  rightWidth: number;
}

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
  const safeOpposite = Number.isFinite(occupiedOppositeWidth)
    ? Math.max(0, occupiedOppositeWidth)
    : 0;
  const available = Math.floor(containerWidth - safeOpposite - MAIN_STREAM_MIN_WIDTH);
  if (available < minWidth) {
    return minWidth;
  }
  return Math.min(maxWidth, available);
};

/**
 * 按容器当前可用宽度计算实际渲染的左右栏宽度（不覆盖用户持久化的偏好值），
 * 始终保证 `effectiveLeft + effectiveRight + 340 <= containerWidth`，避免窄桌面上右栏被裁切。
 */
export const computeEffectivePaneWidths = ({
  containerWidth,
  leftOpen,
  rightOpen,
  preferredLeftWidth,
  preferredRightWidth,
  resizerOverhead,
}: EffectivePaneWidthsInput): EffectivePaneWidths => {
  const preferredLeft = clampPaneWidth(
    preferredLeftWidth,
    LEFT_SIDEBAR_MIN_WIDTH,
    LEFT_SIDEBAR_MAX_WIDTH,
  );
  const preferredRight = clampPaneWidth(
    preferredRightWidth,
    RIGHT_INSPECTOR_MIN_WIDTH,
    RIGHT_INSPECTOR_MAX_WIDTH,
  );

  if (!Number.isFinite(containerWidth) || containerWidth <= 0 || (!leftOpen && !rightOpen)) {
    return { leftWidth: preferredLeft, rightWidth: preferredRight };
  }

  const overhead = resizerOverhead !== undefined && Number.isFinite(resizerOverhead)
    ? Math.max(0, Math.round(resizerOverhead))
    : (leftOpen ? 1 : 0) + (rightOpen ? 1 : 0);
  const budget = Math.max(0, Math.floor(containerWidth) - MAIN_STREAM_HARD_MIN_WIDTH - overhead);

  if (leftOpen && !rightOpen) {
    return {
      leftWidth: Math.min(preferredLeft, budget),
      rightWidth: preferredRight,
    };
  }

  if (!leftOpen && rightOpen) {
    return {
      leftWidth: preferredLeft,
      rightWidth: Math.min(preferredRight, budget),
    };
  }

  if (preferredLeft + preferredRight <= budget) {
    return { leftWidth: preferredLeft, rightWidth: preferredRight };
  }

  const minSum = LEFT_SIDEBAR_MIN_WIDTH + RIGHT_INSPECTOR_MIN_WIDTH;
  if (budget >= minSum) {
    const surplus = budget - minSum;
    const leftAbove = Math.max(0, preferredLeft - LEFT_SIDEBAR_MIN_WIDTH);
    const rightAbove = Math.max(0, preferredRight - RIGHT_INSPECTOR_MIN_WIDTH);
    const totalAbove = leftAbove + rightAbove;
    if (totalAbove <= 0) {
      return {
        leftWidth: LEFT_SIDEBAR_MIN_WIDTH,
        rightWidth: RIGHT_INSPECTOR_MIN_WIDTH,
      };
    }
    const leftShare = Math.min(leftAbove, Math.floor((surplus * leftAbove) / totalAbove));
    const rightShare = Math.min(rightAbove, surplus - leftShare);
    const leftover = surplus - leftShare - rightShare;
    return {
      leftWidth: LEFT_SIDEBAR_MIN_WIDTH + leftShare + Math.min(leftAbove - leftShare, leftover),
      rightWidth: RIGHT_INSPECTOR_MIN_WIDTH + rightShare,
    };
  }

  const rawLeft = Math.floor((budget * LEFT_SIDEBAR_MIN_WIDTH) / minSum);
  const leftWidth = Math.min(preferredLeft, rawLeft);
  const rightWidth = Math.min(preferredRight, Math.max(0, budget - leftWidth));
  return { leftWidth, rightWidth };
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
