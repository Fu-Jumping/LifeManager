import React from 'react';

/**
 * 滑块位置同步（原型 seg-thumb 滑块动画，原型 7189-7200 与 42134-42156 syncSegmented）：
 * 按当前激活页签的 offsetLeft/offsetWidth 计算白滑块的位移与宽度，
 * 供顶部模式切换条与左栏「今日任务 / 习惯打卡」二段页签共用。
 */
export const useSegmentedThumb = (
  containerRef: React.RefObject<HTMLElement | null>,
  activeIndex: number,
): React.CSSProperties => {
  const [thumbStyle, setThumbStyle] = React.useState<React.CSSProperties>({});

  const sync = React.useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const tab = container.querySelectorAll<HTMLButtonElement>('.tm-tab')[activeIndex];
    if (!tab) return;
    const nextTransform = `translateX(${tab.offsetLeft - 4}px)`;
    const nextInlineSize = tab.offsetWidth;
    setThumbStyle((prev) => (
      prev.transform === nextTransform && prev.inlineSize === nextInlineSize
        ? prev
        : {
            transform: nextTransform,
            inlineSize: nextInlineSize,
          }
    ));
  }, [activeIndex, containerRef]);

  React.useLayoutEffect(() => {
    sync();
    window.addEventListener('resize', sync);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      observer = new ResizeObserver(sync);
      observer.observe(containerRef.current);
    }
    let cancelled = false;
    void document.fonts?.ready?.then(() => {
      if (!cancelled) sync();
    }, () => undefined);
    return () => {
      cancelled = true;
      observer?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [containerRef, sync]);

  return thumbStyle;
};
