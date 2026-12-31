import { useCallback, useEffect, useRef, type DependencyList, type RefObject, type UIEventHandler } from 'react';

export interface UseScrollEdgeFadeOptions {
  /** 当滚动容器位于 ref 节点内部时指定子元素选择器（如编辑器里的 .block-editor-content） */
  targetSelector?: string;
  /** 距顶部 / 底部超过该像素时才激活对应边缘羽化 */
  threshold?: number;
}

export interface UseScrollEdgeFadeResult<T extends HTMLElement> {
  ref: RefObject<T | null>;
  onScroll: UIEventHandler<T>;
  syncFade: () => void;
}

const DEFAULT_THRESHOLD = 4;

export function updateScrollEdgeFadeAttributes(
  element: HTMLElement | null,
  threshold = DEFAULT_THRESHOLD,
): void {
  if (!element) {
    return;
  }
  element.classList.add('lm-scroll-fade-y');
  const overflow = element.scrollHeight > element.clientHeight + 2;
  const fadeTop = overflow && element.scrollTop > threshold;
  const fadeBottom = overflow && element.scrollTop + element.clientHeight < element.scrollHeight - threshold;

  if (fadeTop) {
    element.setAttribute('data-fade-top', 'true');
  } else {
    element.removeAttribute('data-fade-top');
  }

  if (fadeBottom) {
    element.setAttribute('data-fade-bottom', 'true');
  } else {
    element.removeAttribute('data-fade-bottom');
  }
}

export function useScrollEdgeFade<T extends HTMLElement = HTMLDivElement>(
  deps: DependencyList = [],
  options: UseScrollEdgeFadeOptions = {},
): UseScrollEdgeFadeResult<T> {
  const { targetSelector, threshold = DEFAULT_THRESHOLD } = options;
  const ref = useRef<T | null>(null);
  const rafRef = useRef<number | null>(null);
  const syncHandlerRef = useRef<(() => void) | null>(null);
  const attachedRootRef = useRef<T | null>(null);
  const detachAttachedRef = useRef<(() => void) | null>(null);

  const resolveTarget = useCallback((): HTMLElement | null => {
    const root = ref.current;
    if (!root) {
      return null;
    }
    if (!targetSelector) {
      return root;
    }
    return root.querySelector<HTMLElement>(targetSelector);
  }, [targetSelector]);

  const syncFade = useCallback(() => {
    updateScrollEdgeFadeAttributes(resolveTarget(), threshold);
  }, [resolveTarget, threshold]);

  const scheduleSync = useCallback(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      (syncHandlerRef.current ?? syncFade)();
      return;
    }
    if (rafRef.current !== null) {
      return;
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      (syncHandlerRef.current ?? syncFade)();
    });
  }, [syncFade]);

  const onScroll = useCallback<UIEventHandler<T>>(() => {
    scheduleSync();
  }, [scheduleSync]);

  const detachCurrent = useCallback(() => {
    if (detachAttachedRef.current) {
      detachAttachedRef.current();
      detachAttachedRef.current = null;
    }
    attachedRootRef.current = null;
  }, []);

  const attachRoot = useCallback((root: T): (() => void) => {
    let boundTarget: HTMLElement | null = null;
    let boundFirstChild: Element | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let needsRebind = false;

    const syncResizeObservedTargets = () => {
      if (!resizeObserver) {
        return;
      }
      const nextFirstChild = boundTarget?.firstElementChild ?? null;
      if (boundFirstChild && boundFirstChild !== root && boundFirstChild !== boundTarget && boundFirstChild !== nextFirstChild) {
        resizeObserver.unobserve(boundFirstChild);
      }
      if (nextFirstChild && nextFirstChild !== root && nextFirstChild !== boundTarget && nextFirstChild !== boundFirstChild) {
        resizeObserver.observe(nextFirstChild);
      }
      boundFirstChild = nextFirstChild;
    };

    const handleScroll = () => {
      scheduleSync();
    };

    const handleResize = () => {
      scheduleSync();
    };

    const bindTarget = () => {
      const nextTarget = resolveTarget();
      if (nextTarget === boundTarget) {
        syncResizeObservedTargets();
        updateScrollEdgeFadeAttributes(boundTarget, threshold);
        return;
      }
      if (boundTarget) {
        boundTarget.removeEventListener('scroll', handleScroll);
        if (boundTarget !== root) {
          resizeObserver?.unobserve(boundTarget);
        }
      }
      if (boundFirstChild && boundFirstChild !== root && boundFirstChild !== nextTarget) {
        resizeObserver?.unobserve(boundFirstChild);
        boundFirstChild = null;
      }
      boundTarget = nextTarget;
      if (boundTarget) {
        boundTarget.addEventListener('scroll', handleScroll, { passive: true });
        if (boundTarget !== root) {
          resizeObserver?.observe(boundTarget);
        }
        syncResizeObservedTargets();
        updateScrollEdgeFadeAttributes(boundTarget, threshold);
      }
    };

    syncHandlerRef.current = () => {
      if (needsRebind) {
        needsRebind = false;
        bindTarget();
        return;
      }
      updateScrollEdgeFadeAttributes(boundTarget ?? resolveTarget(), threshold);
    };

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        scheduleSync();
      });
      resizeObserver.observe(root);
    }

    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
          needsRebind = true;
          scheduleSync();
        })
      : null;

    mutationObserver?.observe(root, {
      childList: true,
      subtree: true,
    });

    bindTarget();
    window.addEventListener('resize', handleResize);

    return () => {
      syncHandlerRef.current = null;
      if (rafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      window.removeEventListener('resize', handleResize);
      mutationObserver?.disconnect();
      if (boundTarget) {
        boundTarget.removeEventListener('scroll', handleScroll);
      }
      resizeObserver?.disconnect();
    };
  }, [resolveTarget, scheduleSync, threshold]);

  useEffect(() => {
    detachCurrent();
    const root = ref.current;
    if (root) {
      attachedRootRef.current = root;
      detachAttachedRef.current = attachRoot(root);
    }
    return () => {
      detachCurrent();
    };
  }, [attachRoot, detachCurrent]);

  const prevDepsRef = useRef<DependencyList | null>(null);
  useEffect(() => {
    const currentRoot = ref.current;
    if (currentRoot !== attachedRootRef.current) {
      detachCurrent();
      if (currentRoot) {
        attachedRootRef.current = currentRoot;
        detachAttachedRef.current = attachRoot(currentRoot);
      }
    }
    const prev = prevDepsRef.current;
    const changed =
      prev === null
      || prev.length !== deps.length
      || deps.some((item, index) => !Object.is(item, prev[index]));
    if (changed) {
      prevDepsRef.current = deps;
      syncFade();
    }
  });

  return { ref, onScroll, syncFade };
}
