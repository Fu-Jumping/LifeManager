import React from 'react';

const STORAGE_KEY = 'focusRecentSectionHeight';
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 380;
const DEFAULT_HEIGHT = 196;

const safeReadStorageItem = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const readStoredHeight = (): number => {
  if (typeof window === 'undefined') return DEFAULT_HEIGHT;
  const rawStored = safeReadStorageItem(STORAGE_KEY);
  const stored = rawStored === null ? Number.NaN : Number(rawStored);
  if (!Number.isFinite(stored) || stored <= 0) return DEFAULT_HEIGHT;
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(stored)));
};

export interface UseFocusRecentResizerResult {
  height: number;
  resizerProps: {
    role: 'separator';
    'aria-orientation': 'horizontal';
    'aria-label': string;
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
    onDoubleClick: () => void;
    style: React.CSSProperties;
  };
}

/**
 * 最近专注区拖动分隔线（原型 7919-7944）：
 * pointer 拖动调整区块高度，双击恢复默认；高度持久化到 localStorage
 * focusRecentSectionHeight（设备本地，不进同步合同）。
 */
export const useFocusRecentResizer = (): UseFocusRecentResizerResult => {
  const [height, setHeight] = React.useState<number>(readStoredHeight);
  const [isDragging, setIsDragging] = React.useState(false);
  const startYRef = React.useRef(0);
  const startHeightRef = React.useRef(DEFAULT_HEIGHT);

  React.useEffect(() => {
    if (!isDragging) return undefined;

    const handlePointerMove = (event: PointerEvent) => {
      const delta = startYRef.current - event.clientY;
      const next = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, startHeightRef.current + delta));
      setHeight(next);
    };
    const stopDragging = () => {
      setIsDragging(false);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('pointercancel', stopDragging);
      window.removeEventListener('blur', stopDragging);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopDragging);
    window.addEventListener('pointercancel', stopDragging);
    window.addEventListener('blur', stopDragging);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('pointercancel', stopDragging);
      window.removeEventListener('blur', stopDragging);
    };
  }, [isDragging]);

  React.useEffect(() => {
    if (isDragging) return;
    // 非拖动期间的回落同步（初始化、损坏值自愈与双击重置后落盘）
    const rawStored = safeReadStorageItem(STORAGE_KEY);
    const stored = rawStored === null ? Number.NaN : Number(rawStored);
    if (!Number.isFinite(stored) || Math.round(stored) !== Math.round(height)) {
      try { window.localStorage.setItem(STORAGE_KEY, String(Math.round(height))); } catch { /* ignore quota */ }
    }
  }, [height, isDragging]);

  const handlePointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (typeof event.button === 'number' && event.button !== 0) return;
    event.preventDefault();
    startYRef.current = event.clientY;
    startHeightRef.current = height;
    setIsDragging(true);
  }, [height]);

  const resetHeight = React.useCallback(() => {
    setHeight(DEFAULT_HEIGHT);
  }, []);

  return {
    height,
    resizerProps: {
      role: 'separator',
      'aria-orientation': 'horizontal',
      'aria-label': '拖动调整最近专注区高度',
      onPointerDown: handlePointerDown,
      onDoubleClick: resetHeight,
      style: { touchAction: 'none' },
    },
  };
};
