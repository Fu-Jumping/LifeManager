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

  const onScroll = useCallback<UIEventHandler<T>>(() => {
    syncFade();
  }, [syncFade]);

  useEffect(() => {
    const root = ref.current;
    if (!root) {
      return undefined;
    }

    let boundTarget: HTMLElement | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const handleScroll = () => {
      updateScrollEdgeFadeAttributes(boundTarget, threshold);
    };

    const bindTarget = () => {
      const nextTarget = resolveTarget();
      if (nextTarget === boundTarget) {
        updateScrollEdgeFadeAttributes(boundTarget, threshold);
        return;
      }
      if (boundTarget) {
        boundTarget.removeEventListener('scroll', handleScroll);
        resizeObserver?.unobserve(boundTarget);
      }
      boundTarget = nextTarget;
      if (boundTarget) {
        boundTarget.addEventListener('scroll', handleScroll, { passive: true });
        resizeObserver?.observe(boundTarget);
        updateScrollEdgeFadeAttributes(boundTarget, threshold);
      }
    };

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        updateScrollEdgeFadeAttributes(boundTarget, threshold);
      });
      resizeObserver.observe(root);
    }

    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
          bindTarget();
        })
      : null;

    mutationObserver?.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    bindTarget();
    window.addEventListener('resize', handleScroll);

    return () => {
      window.removeEventListener('resize', handleScroll);
      mutationObserver?.disconnect();
      if (boundTarget) {
        boundTarget.removeEventListener('scroll', handleScroll);
      }
      resizeObserver?.disconnect();
    };
  }, [resolveTarget, threshold]);

  const prevDepsRef = useRef<DependencyList | null>(null);
  useEffect(() => {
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
