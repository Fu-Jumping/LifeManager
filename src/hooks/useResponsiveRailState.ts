import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export interface UseResponsiveRailStateOptions {
  /** 当前容器是否处于窄屏抽屉模式。 */
  isNarrow: boolean;
  /** 非受控模式下宽屏初始展开状态（支持惰性初始化函数，仅首帧求值一次）。 */
  defaultWideOpen?: boolean | (() => boolean);
  /** 受控宽屏偏好（供外部 store 或 viewState 托管）。 */
  wideOpen?: boolean;
  /** 宽屏偏好变化回调（仅在非窄屏操作时触发，窄屏临时开关绝不触发）。 */
  onWideOpenChange?: (nextOpen: boolean) => void;
}

export interface ResponsiveRailState {
  /** 当前实际展示态：窄屏取 narrowOpen，宽屏取 wideOpen。 */
  open: boolean;
  /** 宽屏偏好态（受控时等同于外部传入的 wideOpen）。 */
  wideOpen: boolean;
  /** 窄屏临时抽屉展开态。 */
  narrowOpen: boolean;
  /** 切换当前模式下的展开态（窄屏只改临时抽屉，宽屏才改宽屏偏好）。 */
  setOpen: (next: boolean | ((prev: boolean) => boolean)) => void;
  /** 翻转当前模式下的展开态。 */
  toggle: () => void;
  /** 仅关闭窄屏临时抽屉，不动宽屏偏好。 */
  closeNarrow: () => void;
}

const resolveInitialWideOpen = (defaultWideOpen: boolean | (() => boolean)): boolean => (
  typeof defaultWideOpen === 'function' ? defaultWideOpen() : defaultWideOpen
);

/**
 * 统一管理页内侧边栏的“宽屏偏好 + 窄屏临时抽屉”双层状态：
 * - 宽屏切窄屏时自动折叠（narrowOpen 归 false），保留宽屏偏好；
 * - 窄屏内手动开合、点遮罩、按 Esc 或选列表项关闭，绝不污染宽屏偏好；
 * - 窄屏切回宽屏时自动按宽屏偏好恢复（原本开则开、原本关则关）。
 */
export const useResponsiveRailState = ({
  isNarrow,
  defaultWideOpen = true,
  wideOpen: controlledWideOpen,
  onWideOpenChange,
}: UseResponsiveRailStateOptions): ResponsiveRailState => {
  const [internalWideOpen, setInternalWideOpen] = useState<boolean>(
    () => resolveInitialWideOpen(defaultWideOpen),
  );
  const [narrowOpen, setNarrowOpen] = useState(false);

  const isControlled = controlledWideOpen !== undefined;
  const effectiveWideOpen = isControlled ? controlledWideOpen : internalWideOpen;
  const open = isNarrow ? narrowOpen : effectiveWideOpen;

  const stateRef = useRef({
    isNarrow,
    isControlled,
    effectiveWideOpen,
    narrowOpen,
    onWideOpenChange,
  });
  const prevIsNarrowRef = useRef(isNarrow);

  useLayoutEffect(() => {
    const crossedBreakpoint = prevIsNarrowRef.current !== isNarrow;
    prevIsNarrowRef.current = isNarrow;
    const nextNarrowOpen = crossedBreakpoint ? false : narrowOpen;
    stateRef.current = {
      isNarrow,
      isControlled,
      effectiveWideOpen,
      narrowOpen: nextNarrowOpen,
      onWideOpenChange,
    };
    if (crossedBreakpoint && narrowOpen) {
      setNarrowOpen(false);
    }
  }, [effectiveWideOpen, isControlled, isNarrow, narrowOpen, onWideOpenChange]);

  const setOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    const cur = stateRef.current;
    if (cur.isNarrow) {
      const resolved = typeof next === 'function' ? next(cur.narrowOpen) : next;
      stateRef.current.narrowOpen = resolved;
      setNarrowOpen(resolved);
      return;
    }

    const prevWideOpen = cur.effectiveWideOpen;
    const resolved = typeof next === 'function' ? next(prevWideOpen) : next;
    if (!cur.isControlled) {
      stateRef.current.effectiveWideOpen = resolved;
      setInternalWideOpen(resolved);
    }
    if (resolved !== prevWideOpen) {
      cur.onWideOpenChange?.(resolved);
    }
  }, []);

  const toggle = useCallback(() => {
    setOpen((prev) => !prev);
  }, [setOpen]);

  const closeNarrow = useCallback(() => {
    stateRef.current.narrowOpen = false;
    setNarrowOpen(false);
  }, []);

  return {
    open,
    wideOpen: effectiveWideOpen,
    narrowOpen,
    setOpen,
    toggle,
    closeNarrow,
  };
};
