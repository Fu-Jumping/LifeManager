import { useCallback, useEffect, useRef, useState, type UIEventHandler } from 'react';

const DEFAULT_HIDE_DELAY_MS = 900;

type UseTransientScrollbarResult = {
  handleScroll: UIEventHandler<HTMLElement>;
  scrollbarClassName: string;
  showScrollbar: () => void;
};

const MIN_THUMB_SIZE = 34;

const updateOverlayThumbMetrics = (element: HTMLElement) => {
  const verticalOverflow = element.scrollHeight > element.clientHeight + 1;
  const horizontalOverflow = element.scrollWidth > element.clientWidth + 1;
  const verticalTrack = Math.max(element.clientHeight, 0);
  const horizontalTrack = Math.max(element.clientWidth, 0);

  if (verticalOverflow && verticalTrack > 0) {
    const thumbHeight = Math.max(
      MIN_THUMB_SIZE,
      Math.round((element.clientHeight / element.scrollHeight) * verticalTrack),
    );
    const maxThumbTop = Math.max(verticalTrack - thumbHeight, 0);
    const scrollableHeight = Math.max(element.scrollHeight - element.clientHeight, 1);
    const thumbTop = Math.round((element.scrollTop / scrollableHeight) * maxThumbTop);
    element.style.setProperty('--lm-scrollbar-thumb-height', `${thumbHeight}px`);
    element.style.setProperty('--lm-scrollbar-thumb-top', `${element.scrollTop + thumbTop}px`);
  } else {
    element.style.setProperty('--lm-scrollbar-thumb-height', '0px');
    element.style.setProperty('--lm-scrollbar-thumb-top', `${element.scrollTop}px`);
  }

  if (horizontalOverflow && horizontalTrack > 0) {
    const thumbWidth = Math.max(
      MIN_THUMB_SIZE,
      Math.round((element.clientWidth / element.scrollWidth) * horizontalTrack),
    );
    const maxThumbLeft = Math.max(horizontalTrack - thumbWidth, 0);
    const scrollableWidth = Math.max(element.scrollWidth - element.clientWidth, 1);
    const thumbLeft = Math.round((element.scrollLeft / scrollableWidth) * maxThumbLeft);
    element.style.setProperty('--lm-scrollbar-thumb-width', `${thumbWidth}px`);
    element.style.setProperty('--lm-scrollbar-thumb-left', `${element.scrollLeft + thumbLeft}px`);
  } else {
    element.style.setProperty('--lm-scrollbar-thumb-width', '0px');
    element.style.setProperty('--lm-scrollbar-thumb-left', `${element.scrollLeft}px`);
  }

  element.style.setProperty('--lm-scrollbar-thumb-right', `${element.scrollLeft + element.clientWidth - 7}px`);
  element.style.setProperty('--lm-scrollbar-thumb-bottom', `${element.scrollTop + element.clientHeight - 7}px`);
};

export function useTransientScrollbar(
  hideDelayMs = DEFAULT_HIDE_DELAY_MS,
): UseTransientScrollbarResult {
  const hideTimerRef = useRef<number | null>(null);
  const [isScrolling, setIsScrolling] = useState(false);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const showScrollbar = useCallback(() => {
    setIsScrolling(true);
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      setIsScrolling(false);
      hideTimerRef.current = null;
    }, hideDelayMs);
  }, [clearHideTimer, hideDelayMs]);

  useEffect(() => () => {
    clearHideTimer();
  }, [clearHideTimer]);

  const handleScroll = useCallback<UIEventHandler<HTMLElement>>((event) => {
    updateOverlayThumbMetrics(event.currentTarget);
    showScrollbar();
  }, [showScrollbar]);

  return {
    handleScroll,
    scrollbarClassName: isScrolling ? 'transient-scrollbars is-scrolling' : 'transient-scrollbars',
    showScrollbar,
  };
}
