import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SidebarActivePillMetrics {
  top: number;
  height: number;
  ready: boolean;
  animate: boolean;
  suppressIconPop: boolean;
}

// 跨静态侧栏与可拖拽侧栏替换时缓存上一次坐标与激活项，避免首帧跳变及无操作悬停重播图标弹跳。
let cachedPillRect: { top: number; height: number } | null = null;
let lastObservedActiveKey: string | null = null;

export const resetSidebarActivePillCache = (): void => {
  cachedPillRect = null;
  lastObservedActiveKey = null;
};

export const useSidebarActivePill = (
  currentKey: string,
  orderSignature: string,
  disabled = false,
): {
  listRef: React.RefObject<HTMLDivElement | null>;
  metrics: SidebarActivePillMetrics;
} => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const hasMeasuredRef = useRef(Boolean(cachedPillRect));
  const initialSuppressIconPop = lastObservedActiveKey === null || lastObservedActiveKey === currentKey;
  const [metrics, setMetrics] = useState<SidebarActivePillMetrics>(() => (
    cachedPillRect && !disabled
      ? {
          top: cachedPillRect.top,
          height: cachedPillRect.height,
          ready: true,
          animate: false,
          suppressIconPop: initialSuppressIconPop,
        }
      : {
          top: 0,
          height: 0,
          ready: false,
          animate: false,
          suppressIconPop: initialSuppressIconPop,
        }
  ));

  const measure = useCallback((mode: 'nav' | 'resize') => {
    if (disabled) {
      setMetrics((prev) => (prev.ready ? { ...prev, ready: false, animate: false } : prev));
      return;
    }

    const listEl = listRef.current;
    if (!listEl) {
      return;
    }

    const activeEl = listEl.querySelector<HTMLElement>(`[data-sidebar-key="${currentKey}"]`);
    if (!activeEl) {
      setMetrics((prev) => (prev.ready ? { ...prev, ready: false, animate: false } : prev));
      return;
    }

    const nextTop = activeEl.offsetTop;
    const nextHeight = activeEl.offsetHeight;
    if (nextHeight <= 0) {
      setMetrics((prev) => (prev.ready ? { ...prev, ready: false, animate: false } : prev));
      return;
    }

    const hadPrior = hasMeasuredRef.current;
    const keyChanged = lastObservedActiveKey !== null && lastObservedActiveKey !== currentKey;
    hasMeasuredRef.current = true;
    cachedPillRect = { top: nextTop, height: nextHeight };
    lastObservedActiveKey = currentKey;

    setMetrics((prev) => {
      // resize 仅同步几何坐标，绝不把已经就绪的滑动动画标记清回 false
      const nextAnimate = mode === 'resize'
        ? prev.animate
        : (prev.animate || hadPrior);
      const nextSuppressIconPop = keyChanged ? false : prev.suppressIconPop;
      if (
        prev.ready
        && prev.top === nextTop
        && prev.height === nextHeight
        && prev.animate === nextAnimate
        && prev.suppressIconPop === nextSuppressIconPop
      ) {
        return prev;
      }
      return {
        top: nextTop,
        height: nextHeight,
        ready: true,
        animate: nextAnimate,
        suppressIconPop: nextSuppressIconPop,
      };
    });
  }, [currentKey, disabled]);

  useLayoutEffect(() => {
    measure('nav');
  }, [measure, orderSignature]);

  // 首次落地无动画定位后，下一动画帧立即激活过渡，确保用户第一次点击菜单即丝滑滑行
  useEffect(() => {
    if (!metrics.ready || metrics.animate || disabled) {
      return undefined;
    }
    const rafId = window.requestAnimationFrame(() => {
      setMetrics((prev) => (prev.ready && !prev.animate ? { ...prev, animate: true } : prev));
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [disabled, metrics.animate, metrics.ready]);

  useEffect(() => {
    if (disabled || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const listEl = listRef.current;
    if (!listEl) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      measure('resize');
    });
    observer.observe(listEl);
    return () => {
      observer.disconnect();
    };
  }, [disabled, measure]);

  return { listRef, metrics };
};
