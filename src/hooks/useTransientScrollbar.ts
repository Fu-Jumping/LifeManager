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

/**
 * 兼容保留的无操作钩子：全局悬浮滚动条显隐与拖拽已统一由 `GlobalOverlayScrollbars` 接管，
 * 此处仅返回固定的 `transient-scrollbars` 类名与空回调，避免旧调用方失效。
 */
export function useTransientScrollbar(
  _hideDelayMs?: number,
): UseTransientScrollbarResult {
  return TRANSIENT_SCROLLBAR_RESULT;
}
