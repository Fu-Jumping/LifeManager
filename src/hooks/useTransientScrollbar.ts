import type { UIEventHandler } from 'react';

type UseTransientScrollbarResult = {
  handleScroll: UIEventHandler<HTMLElement>;
  scrollbarClassName: string;
  showScrollbar: () => void;
};

const NOOP_SCROLL_HANDLER: UIEventHandler<HTMLElement> = () => {};
const NOOP = () => {};
const TRANSIENT_SCROLLBAR_RESULT: UseTransientScrollbarResult = {
  handleScroll: NOOP_SCROLL_HANDLER,
  scrollbarClassName: 'transient-scrollbars',
  showScrollbar: NOOP,
};

export function useTransientScrollbar(
  _hideDelayMs?: number,
): UseTransientScrollbarResult {
  return TRANSIENT_SCROLLBAR_RESULT;
}
