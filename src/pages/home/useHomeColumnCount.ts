import { useEffect, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';

// 3 列阈值 = 设计基准内容宽 960 减去主内容滚动条预留（约 15px），
// 这样窗口 1220 在内容超高出现滚动条时仍保持画板的三列，不会因滚动条掉成两列。
// 与 HomeSummaryScene.css 中 @container home-summary (inline-size < 940px / 620px) 保持严格同源。
export const HOME_COLUMN_BREAKPOINT_THREE = 940;
export const HOME_COLUMN_BREAKPOINT_TWO = 620;

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export const resolveHomeColumnCount = (width: number): 1 | 2 | 3 => {
  if (width >= HOME_COLUMN_BREAKPOINT_THREE) return 3;
  if (width >= HOME_COLUMN_BREAKPOINT_TWO) return 2;
  return 1;
};

/**
 * 量主内容区宽度决定 3/2/1 列。
 * jsdom / 首帧宽度为 0 时保持 3 列，避免测试与首屏闪成单列。
 */
export const useHomeColumnCount = (
  ref: RefObject<HTMLElement | null>,
): 1 | 2 | 3 => {
  const [columns, setColumns] = useState<1 | 2 | 3>(3);

  useIsomorphicLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;

    const measure = () => {
      const width = element.clientWidth;
      if (width > 0) {
        setColumns(resolveHomeColumnCount(width));
      }
    };

    measure();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return columns;
};
