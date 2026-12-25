import { useCallback, useEffect, useRef, useState, type UIEventHandler } from 'react';

const DEFAULT_HIDE_DELAY_MS = 900;

type UseTransientScrollbarResult = {
  handleScroll: UIEventHandler<HTMLElement>;
  scrollbarClassName: string;
  showScrollbar: () => void;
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

  const handleScroll = useCallback<UIEventHandler<HTMLElement>>(() => {
    showScrollbar();
  }, [showScrollbar]);

  return {
    handleScroll,
    scrollbarClassName: isScrolling ? 'transient-scrollbars is-scrolling' : 'transient-scrollbars',
    showScrollbar,
  };
}
