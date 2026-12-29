import { useEffect, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';

// 3 列阈值 = 设计基准内容宽 960 减去主内容滚动条预留（约 15px），
// 这样窗口 1220 在内容超高出现滚动条时仍保持画板的三列，不会因滚动条掉成两列。
// 2 列阈值提高至 720，避免 631px 窄舞台下两列右列仅 ~239px 挤爆卡片头、饮水杯与专注刻度。
// 与 HomeSummaryScene.css 中 @container home-summary (inline-size < 940px / 720px) 保持严格同源。
export const HOME_COLUMN_BREAKPOINT_THREE = 940;
export const HOME_COLUMN_BREAKPOINT_TWO = 720;

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export const resolveHomeColumnCount = (width: number): 1 | 2 | 3 => {
  if (width >= HOME_COLUMN_BREAKPOINT_THREE) return 3;
  if (width >= HOME_COLUMN_BREAKPOINT_TWO) return 2;
  return 1;
};

const readContainerInlineSize = (
  element: HTMLElement,
  entry?: ResizeObserverEntry,
): number => {
  const contentBoxSize = Array.isArray(entry?.contentBoxSize)
    ? entry.contentBoxSize[0]
    : entry?.contentBoxSize;
  if (contentBoxSize && typeof contentBoxSize.inlineSize === 'number' && contentBoxSize.inlineSize > 0) {
    return contentBoxSize.inlineSize;
  }
  if (entry?.contentRect && entry.contentRect.width > 0) {
    return entry.contentRect.width;
  }
  if (element.clientWidth > 0) {
    return element.clientWidth;
  }
  return element.getBoundingClientRect().width;
};

/**
 * 与 @container home-summary 测量同一 DOM 容器，决定 3/2/1 列。
 * jsdom / 首帧宽度为 0 时保持 3 列，避免测试与首屏闪成单列。
 */
export const useHomeColumnCount = (
  ref: RefObject<HTMLElement | null>,
): 1 | 2 | 3 => {
  const [columns, setColumns] = useState<1 | 2 | 3>(3);

  useIsomorphicLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;

    const measure = (entry?: ResizeObserverEntry) => {
      const width = readContainerInlineSize(element, entry);
      if (width > 0) {
        setColumns(resolveHomeColumnCount(width));
      }
    };

    measure();

    if (typeof ResizeObserver === 'undefined') {
      const onResize = () => measure();
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }

    const observer = new ResizeObserver((entries) => {
      measure(entries[0]);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return columns;
};
