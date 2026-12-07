import React from 'react';

export interface UseFocusPopoverResult {
  open: boolean;
  show: () => void;
  hide: () => void;
  /** 可传 React onClick 的 event：同一按压目标上紧随外点关闭的 click 会被吞掉一次 */
  toggle: (event?: { target: EventTarget | null }) => void;
}

/**
 * 浮层开关（原型 #focus-task-pop / #focus-timer-pop / #focus-growth-pop / #focus-rail-menu）。
 * DOM 保留原型 popover="auto" 标记；显隐由 React 状态 + data-open 驱动（锚点定位走 CSS
 * position-anchor，不依赖原生顶层渲染）。
 * 外点关闭监听 pointerdown（对应原型原生 popover 的 light-dismiss）；关闭时记录按压目标，
 * 同一元素上紧随的 click 会把 toggle 吞掉一次——否则「pointerdown 先关、click 再 toggle 开」
 * 会让二次点击触发钮变成重新打开（对应原型 toggle-popover 的二次点击即收起）。
 */
export const useFocusPopover = (
  /** 调用方本地创建并挂到浮层容器（hook 只读，不持有、不返回） */
  surfaceEl?: React.RefObject<HTMLElement | null>,
): UseFocusPopoverResult => {
  const [open, setOpen] = React.useState(false);
  const openRef = React.useRef(open);
  const pointerClosedAtRef = React.useRef(0);

  React.useEffect(() => {
    openRef.current = open;
  }, [open]);

  React.useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (surfaceEl?.current?.contains(target)) return;
      pointerClosedAtRef.current = Date.now();
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const show = React.useCallback(() => setOpen(true), []);
  const hide = React.useCallback(() => setOpen(false), []);
  const toggle = React.useCallback((_event?: { target: EventTarget | null }) => {
    // 在闭包内判定（setOpen updater 必须保持纯函数，不能在里面清 ref）。
    // pointerdown 外点关闭后 500ms 内的紧随 click 视为同一次按压，吞掉不再打开；
    // 各浮层实例各自计时，互不影响（点另一触发钮打开不受限）。
    if (openRef.current) {
      setOpen(false);
      return;
    }
    const closedAt = pointerClosedAtRef.current;
    if (closedAt > 0 && Date.now() - closedAt < 500) {
      pointerClosedAtRef.current = 0;
      return;
    }
    setOpen(true);
  }, []);

  return { open, show, hide, toggle };
};
