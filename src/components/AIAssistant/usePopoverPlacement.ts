import { useCallback, useLayoutEffect, useState, type RefObject } from 'react';

export type PopoverVerticalPlacement = 'top' | 'bottom';

export interface UsePopoverPlacementOptions {
  open: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLElement | null>;
  preferredPlacement?: PopoverVerticalPlacement;
  gap?: number;
  viewportMargin?: number;
  maxPreferredHeight?: number;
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
const DEFAULT_MIN_HEIGHT = 140;

export function resolvePopoverPlacement(params: {
  triggerTop: number;
  triggerBottom: number;
  boundaryTop: number;
  boundaryBottom: number;
  desiredHeight: number;
  preferredPlacement?: PopoverVerticalPlacement;
  gap?: number;
  viewportMargin?: number;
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
    minHeight = DEFAULT_MIN_HEIGHT,
  } = params;

  const spaceAbove = Math.max(0, Math.floor(triggerTop - boundaryTop - gap - viewportMargin));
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
  const maxHeight = chosenSpace > 0 ? Math.max(minHeight, chosenSpace) : DEFAULT_MAX_PREFERRED;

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
  minHeight = DEFAULT_MIN_HEIGHT,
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
    const boundaryTop = boundaryRect && boundaryRect.height > 0 ? Math.max(0, boundaryRect.top) : 0;
    const boundaryBottom = boundaryRect && boundaryRect.height > 0
      ? Math.min(window.innerHeight, boundaryRect.bottom)
      : window.innerHeight;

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
      minHeight,
    });

    setResult((prev) => (
      prev.placement === next.placement && prev.maxHeight === next.maxHeight ? prev : next
    ));
  }, [boundarySelector, gap, maxPreferredHeight, menuRef, minHeight, preferredPlacement, triggerRef, viewportMargin]);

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
