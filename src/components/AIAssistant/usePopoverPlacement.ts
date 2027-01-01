import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export type PopoverVerticalPlacement = 'top' | 'bottom';

export interface UsePopoverPlacementOptions {
  open: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLElement | null>;
  preferredPlacement?: PopoverVerticalPlacement;
  gap?: number;
  viewportMargin?: number;
  maxPreferredHeight?: number;
  /** @deprecated 已移除强撑保底高度，避免极矮空间下顶裁压顶栏（AI-UX-007）。 */
  minHeight?: number;
  boundarySelector?: string;
}

export interface PopoverPlacementResult {
  placement: PopoverVerticalPlacement;
  maxHeight: number;
}

const DEFAULT_GAP = 8;
const DEFAULT_MARGIN = 12;
const DEFAULT_MAX_PREFERRED = 420;
const POPOVER_CLEARANCE_VAR = '--aiwb-popover-clearance';

const parseCssPixels = (raw: string | null | undefined): number => {
  if (!raw) {
    return 0;
  }
  const value = Number.parseFloat(raw.trim());
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : 0;
};

const readPopoverClearance = (triggerEl: HTMLElement): number => {
  const hostEl =
    triggerEl.closest<HTMLElement>('.aiwb-composer-zone, [style*="--aiwb-popover-clearance"]')
    ?? triggerEl;
  const inlineVal = parseCssPixels(hostEl.style.getPropertyValue(POPOVER_CLEARANCE_VAR));
  if (inlineVal > 0) {
    return inlineVal;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computedVal = parseCssPixels(
      window.getComputedStyle(hostEl).getPropertyValue(POPOVER_CLEARANCE_VAR),
    );
    if (computedVal > 0) {
      return computedVal;
    }
  }
  return 0;
};

export function resolvePopoverPlacement(params: {
  triggerTop: number;
  triggerBottom: number;
  boundaryTop: number;
  boundaryBottom: number;
  desiredHeight: number;
  preferredPlacement?: PopoverVerticalPlacement;
  gap?: number;
  viewportMargin?: number;
  topClearance?: number;
  maxPreferredHeight?: number;
  /** @deprecated 已移除强撑保底高度，保留入参兼容旧调用方。 */
  minHeight?: number;
}): PopoverPlacementResult {
  const {
    triggerTop,
    triggerBottom,
    boundaryTop,
    boundaryBottom,
    desiredHeight,
    preferredPlacement = 'top',
    gap = DEFAULT_GAP,
    viewportMargin = DEFAULT_MARGIN,
    topClearance = 0,
    maxPreferredHeight = DEFAULT_MAX_PREFERRED,
  } = params;

  const effectiveTopGap = Math.max(gap, topClearance);
  const spaceAbove = Math.max(0, Math.floor(triggerTop - boundaryTop - effectiveTopGap - viewportMargin));
  const spaceBelow = Math.max(0, Math.floor(boundaryBottom - triggerBottom - gap - viewportMargin));

  let placement: PopoverVerticalPlacement = preferredPlacement;
  if (preferredPlacement === 'top') {
    if (spaceAbove < desiredHeight && spaceBelow > spaceAbove) {
      placement = 'bottom';
    }
  } else if (spaceBelow < desiredHeight && spaceAbove > spaceBelow) {
    placement = 'top';
  }

  const chosenSpace = placement === 'top' ? spaceAbove : spaceBelow;
  const maxHeight = Math.max(0, Math.min(maxPreferredHeight, chosenSpace));

  return { placement, maxHeight };
}

export function usePopoverPlacement({
  open,
  triggerRef,
  menuRef,
  preferredPlacement = 'top',
  gap = DEFAULT_GAP,
  viewportMargin = DEFAULT_MARGIN,
  maxPreferredHeight = DEFAULT_MAX_PREFERRED,
  boundarySelector = '.aiwb-workspace__main',
}: UsePopoverPlacementOptions): PopoverPlacementResult {
  const [result, setResult] = useState<PopoverPlacementResult>({
    placement: preferredPlacement,
    maxHeight: maxPreferredHeight,
  });

  const measure = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === 'undefined') {
      return;
    }

    const triggerRect = triggerEl.getBoundingClientRect();
    const boundaryEl = boundarySelector ? triggerEl.closest<HTMLElement>(boundarySelector) : null;
    const boundaryRect = boundaryEl?.getBoundingClientRect();
    let boundaryTop = boundaryRect && boundaryRect.height > 0 ? Math.max(0, boundaryRect.top) : 0;
    const headerEl = boundaryEl?.querySelector<HTMLElement>('.aiwb-header');
    if (headerEl) {
      const headerRect = headerEl.getBoundingClientRect();
      if (headerRect.height > 0) {
        boundaryTop = Math.max(boundaryTop, headerRect.bottom);
      }
    }
    const boundaryBottom = boundaryRect && boundaryRect.height > 0
      ? Math.min(window.innerHeight, boundaryRect.bottom)
      : window.innerHeight;
    const topClearance = readPopoverClearance(triggerEl);

    const menuHeight = menuRef.current?.scrollHeight || menuRef.current?.getBoundingClientRect().height || 0;
    const desiredHeight = Math.min(
      menuHeight > 0 ? menuHeight : maxPreferredHeight,
      maxPreferredHeight,
    );

    const next = resolvePopoverPlacement({
      triggerTop: triggerRect.top,
      triggerBottom: triggerRect.bottom,
      boundaryTop,
      boundaryBottom,
      desiredHeight,
      preferredPlacement,
      gap,
      viewportMargin,
      topClearance,
      maxPreferredHeight,
    });

    setResult((prev) => (
      prev.placement === next.placement && prev.maxHeight === next.maxHeight ? prev : next
    ));
  }, [boundarySelector, gap, maxPreferredHeight, menuRef, preferredPlacement, triggerRef, viewportMargin]);

  useLayoutEffect(() => {
    if (!open) {
      return undefined;
    }
    measure();
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, { capture: true, passive: true });
    return () => {
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, { capture: true });
    };
  }, [measure, open]);

  return result;
}

export interface UsePopoverHorizontalClampOptions {
  open: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLElement | null>;
  cssVarName?: string;
  boundarySelector?: string;
  padding?: number;
}

/**
 * 动态测量浮层相对于边界容器的水平越界量，返回像素级水平纠偏偏移（shiftX）。
 * 测量前基于无偏移位置计算，并在 resize / ResizeObserver 变化时自动重算。
 */
export function usePopoverHorizontalClamp({
  open,
  triggerRef,
  menuRef,
  cssVarName = '--aiwb-popover-shift-x',
  boundarySelector = '.aiwb-workspace__main',
  padding = 8,
}: UsePopoverHorizontalClampOptions): number {
  const [shiftX, setShiftX] = useState(0);
  const shiftRef = useRef(0);

  const measure = useCallback(() => {
    const menuEl = menuRef.current;
    if (!menuEl || typeof window === 'undefined') {
      return;
    }

    const menuRect = menuEl.getBoundingClientRect();
    if (menuRect.width <= 0) {
      return;
    }

    const inlineShiftRaw = menuEl.style.getPropertyValue(cssVarName).trim();
    const appliedShift = inlineShiftRaw ? Number.parseFloat(inlineShiftRaw) || 0 : shiftRef.current;
    const baseLeft = menuRect.left - appliedShift;
    const baseRight = baseLeft + menuRect.width;

    const anchorEl = triggerRef.current ?? menuEl;
    const boundaryEl = boundarySelector
      ? anchorEl.closest<HTMLElement>(boundarySelector)
      : null;
    const boundaryRect = boundaryEl?.getBoundingClientRect();
    const leftLimit = boundaryRect && boundaryRect.width > 0
      ? Math.max(padding, boundaryRect.left + padding)
      : padding;
    const rightLimit = boundaryRect && boundaryRect.width > 0
      ? Math.min(window.innerWidth - padding, boundaryRect.right - padding)
      : window.innerWidth - padding;

    let nextShift = 0;
    if (baseLeft < leftLimit) {
      const neededShift = Math.ceil(leftLimit - baseLeft);
      const maxRightShift = Math.max(0, Math.floor(rightLimit - baseRight));
      nextShift = Math.min(neededShift, maxRightShift);
    } else if (baseRight > rightLimit) {
      const neededLeftShift = -Math.ceil(baseRight - rightLimit);
      const minLeftShift = Math.min(0, Math.floor(leftLimit - baseLeft));
      nextShift = Math.max(neededLeftShift, minLeftShift);
    }

    shiftRef.current = nextShift;
    setShiftX((prev) => (prev === nextShift ? prev : nextShift));
  }, [boundarySelector, cssVarName, menuRef, padding, triggerRef]);

  useLayoutEffect(() => {
    if (!open) {
      shiftRef.current = 0;
      setShiftX((prev) => (prev === 0 ? prev : 0));
      return undefined;
    }
    measure();
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, { capture: true, passive: true });
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      const anchorEl = triggerRef.current;
      const menuEl = menuRef.current;
      const boundaryEl = boundarySelector
        ? anchorEl?.closest<HTMLElement>(boundarySelector)
        : null;
      if (boundaryEl) observer.observe(boundaryEl);
      if (anchorEl) observer.observe(anchorEl);
      if (menuEl) observer.observe(menuEl);
    }
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, { capture: true });
    };
  }, [boundarySelector, measure, menuRef, open, triggerRef]);

  return shiftX;
}

export const isHiddenOverlayElement = (el: HTMLElement): boolean => {
  if (
    el.hasAttribute('hidden')
    || el.getAttribute('aria-hidden') === 'true'
    || el.hasAttribute('inert')
    || el.style.display === 'none'
    || el.style.visibility === 'hidden'
  ) {
    return true;
  }
  if (el.closest('[hidden], [aria-hidden="true"], [inert], .ant-drawer-content-wrapper-hidden')) {
    return true;
  }
  const modalWrap = el.closest('.ant-modal-wrap') as HTMLElement | null;
  if (modalWrap && modalWrap.style.display === 'none') {
    return true;
  }
  const drawerRoot = el.closest('.ant-drawer') as HTMLElement | null;
  if (drawerRoot && !drawerRoot.classList.contains('ant-drawer-open')) {
    return true;
  }
  return false;
};

export interface ShouldDeferEscapeOptions {
  /** 自身弹层或同级输入区弹层选择器：命中时不算作“更高层”。 */
  ignoredDialogSelector?: string;
  /** 是否让位于 containerEl 内部挂载的对话框（用于外层壳层关闭抽屉/浮层前让位）。 */
  deferToContainedDialogs?: boolean;
}

/**
 * 判断 Escape 是否应让位于更高层级的弹窗、重命名输入框或对话框。
 */
export const shouldDeferEscapeToHigherLayer = (
  event: KeyboardEvent,
  containerEl: HTMLElement | null,
  options: ShouldDeferEscapeOptions = {},
): boolean => {
  if (typeof document === 'undefined') {
    return false;
  }
  const { ignoredDialogSelector, deferToContainedDialogs = false } = options;
  const focusTarget = (
    event.target instanceof HTMLElement
    && event.target !== document.body
    && event.target !== document.documentElement
      ? event.target
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
  );
  if (focusTarget?.closest('.aiwb-sidebar__rename-input')) {
    return true;
  }
  const modalWraps = document.querySelectorAll('.ant-modal-wrap:not([style*="display: none"])');
  for (const wrap of modalWraps) {
    if (
      wrap instanceof HTMLElement
      && !isHiddenOverlayElement(wrap)
      && (deferToContainedDialogs || !(containerEl && wrap.contains(containerEl)))
    ) {
      return true;
    }
  }
  const dialogs = document.querySelectorAll('[role="dialog"]');
  for (const dialog of dialogs) {
    if (!(dialog instanceof HTMLElement)) {
      continue;
    }
    if (ignoredDialogSelector && dialog.matches(ignoredDialogSelector)) {
      continue;
    }
    if (!deferToContainedDialogs && containerEl && (containerEl.contains(dialog) || dialog.contains(containerEl))) {
      continue;
    }
    if (!isHiddenOverlayElement(dialog)) {
      return true;
    }
  }
  return false;
};
