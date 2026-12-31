import React, { useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  OVERLAY_SCROLLBAR_HIDE_DELAY_MS,
  OVERLAY_SCROLLBAR_MIN_THUMB_SIZE,
  OVERLAY_SCROLLBAR_TRACK_PADDING,
  computeScrollPositionFromPointerDelta,
  computeThumbGeometry,
  findScrollableTargets,
  getModalScrollHostCustomZIndex,
  getOverlayScrollbarLayer,
  isElementScrollableX,
  isElementScrollableY,
  isElementVisibleInLayout,
  isExcludedScrollbarElement,
  type OverlayScrollbarLayer,
  type ScrollAxis,
  type ScrollableTargets,
} from '../utils/overlayScrollbarEngine';

type AxisKey = `${OverlayScrollbarLayer}:${ScrollAxis}`;

type AxisState = {
  target: HTMLElement | null;
  hideTimer: number | null;
  isHovered: boolean;
  isDragging: boolean;
  dragStartPointer: number;
  dragStartScroll: number;
  dragClientSize: number;
  dragScrollSize: number;
  lastScrollPos: number;
};

const TRACK_THICKNESS = 12;
const ALL_AXIS_KEYS: readonly AxisKey[] = ['page:y', 'page:x', 'modal:y', 'modal:x'];
const CLIPPING_OVERFLOW_VALUES = new Set(['hidden', 'clip', 'scroll', 'auto']);

function getElementScale(target: HTMLElement, rect: DOMRect): { scaleX: number; scaleY: number } {
  const scaleX = target.offsetWidth > 0 && rect.width > 0 ? rect.width / target.offsetWidth : 1;
  const scaleY = target.offsetHeight > 0 && rect.height > 0 ? rect.height / target.offsetHeight : 1;
  return { scaleX, scaleY };
}

type ClipRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  clipsX: boolean;
  clipsY: boolean;
};

function isFixedContainingBlock(style: CSSStyleDeclaration): boolean {
  const transform = style.transform?.trim().toLowerCase();
  if (transform && transform !== 'none') return true;
  const filter = style.filter?.trim().toLowerCase();
  if (filter && filter !== 'none') return true;
  const backdropFilter = (
    style.backdropFilter
    ?? (style as unknown as Record<string, string | undefined>).webkitBackdropFilter
  )?.trim().toLowerCase();
  if (backdropFilter && backdropFilter !== 'none') return true;
  const perspective = style.perspective?.trim().toLowerCase();
  if (perspective && perspective !== 'none') return true;
  const contain = style.contain?.trim().toLowerCase();
  if (contain && /\b(?:layout|paint|strict|content)\b/.test(contain)) return true;
  return false;
}

function computeAncestorClipRect(target: HTMLElement, targetStyle?: CSSStyleDeclaration): ClipRect | null {
  const docBody = typeof document !== 'undefined' ? document.body : null;
  const isZeroLayoutEnv = docBody ? docBody.getBoundingClientRect().width === 0 : false;

  let left = Number.NEGATIVE_INFINITY;
  let top = Number.NEGATIVE_INFINITY;
  let right = Number.POSITIVE_INFINITY;
  let bottom = Number.POSITIVE_INFINITY;
  let clipsX = false;
  let clipsY = false;

  const resolvedTargetStyle = targetStyle ?? window.getComputedStyle(target);
  let skipUntilFixedContainingBlock = resolvedTargetStyle.position?.trim().toLowerCase() === 'fixed';

  let ancestor = target.parentElement;
  while (ancestor && ancestor !== document.documentElement) {
    const style = window.getComputedStyle(ancestor);
    if (skipUntilFixedContainingBlock) {
      if (!isFixedContainingBlock(style)) {
        ancestor = ancestor.parentElement;
        continue;
      }
      skipUntilFixedContainingBlock = false;
    }

    const overflowAll = style.overflow?.trim().toLowerCase();
    const overflowX = style.overflowX?.trim().toLowerCase();
    const overflowY = style.overflowY?.trim().toLowerCase();
    const ancestorClipsX = CLIPPING_OVERFLOW_VALUES.has(overflowX) || CLIPPING_OVERFLOW_VALUES.has(overflowAll);
    const ancestorClipsY = CLIPPING_OVERFLOW_VALUES.has(overflowY) || CLIPPING_OVERFLOW_VALUES.has(overflowAll);

    if (ancestorClipsX || ancestorClipsY) {
      const aRect = ancestor.getBoundingClientRect();
      if (!(isZeroLayoutEnv && (aRect.width <= 0 || aRect.height <= 0))) {
        const { scaleX: aScaleX, scaleY: aScaleY } = getElementScale(ancestor, aRect);
        if (ancestorClipsX) {
          clipsX = true;
          const aLeft = ancestor.clientWidth > 0 ? aRect.left + ancestor.clientLeft * aScaleX : aRect.left;
          const aRight = ancestor.clientWidth > 0
            ? aRect.left + (ancestor.clientLeft + ancestor.clientWidth) * aScaleX
            : aRect.right;
          left = Math.max(left, aLeft);
          right = Math.min(right, aRight);
        }
        if (ancestorClipsY) {
          clipsY = true;
          const aTop = ancestor.clientHeight > 0 ? aRect.top + ancestor.clientTop * aScaleY : aRect.top;
          const aBottom = ancestor.clientHeight > 0
            ? aRect.top + (ancestor.clientTop + ancestor.clientHeight) * aScaleY
            : aRect.bottom;
          top = Math.max(top, aTop);
          bottom = Math.min(bottom, aBottom);
        }
      }
    }
    if (style.position?.trim().toLowerCase() === 'fixed') {
      skipUntilFixedContainingBlock = true;
    }
    ancestor = ancestor.parentElement;
  }

  if (!clipsX && !clipsY) {
    return null;
  }

  return { left, top, right, bottom, clipsX, clipsY };
}

function createAxisState(): AxisState {
  return {
    target: null,
    hideTimer: null,
    isHovered: false,
    isDragging: false,
    dragStartPointer: 0,
    dragStartScroll: 0,
    dragClientSize: 0,
    dragScrollSize: 0,
    lastScrollPos: 0,
  };
}

function hideTrack(track: HTMLDivElement | null): void {
  if (track) {
    track.classList.remove('is-visible', 'is-dragging');
  }
}

function clearAxisTimer(axis: AxisState): void {
  if (axis.hideTimer !== null) {
    window.clearTimeout(axis.hideTimer);
    axis.hideTimer = null;
  }
}

function hideAxisTrack(axis: AxisState, track: HTMLDivElement | null): void {
  clearAxisTimer(axis);
  axis.isDragging = false;
  axis.isHovered = false;
  hideTrack(track);
}

export const GlobalOverlayScrollbars: React.FC = () => {
  const pageLayerRef = useRef<HTMLDivElement | null>(null);
  const modalLayerRef = useRef<HTMLDivElement | null>(null);

  const trackPageYRef = useRef<HTMLDivElement | null>(null);
  const thumbPageYRef = useRef<HTMLDivElement | null>(null);
  const trackPageXRef = useRef<HTMLDivElement | null>(null);
  const thumbPageXRef = useRef<HTMLDivElement | null>(null);

  const trackModalYRef = useRef<HTMLDivElement | null>(null);
  const thumbModalYRef = useRef<HTMLDivElement | null>(null);
  const trackModalXRef = useRef<HTMLDivElement | null>(null);
  const thumbModalXRef = useRef<HTMLDivElement | null>(null);

  const axisPageYRef = useRef<AxisState>(createAxisState());
  const axisPageXRef = useRef<AxisState>(createAxisState());
  const axisModalYRef = useRef<AxisState>(createAxisState());
  const axisModalXRef = useRef<AxisState>(createAxisState());

  const rafRef = useRef<number | null>(null);
  const pointerMoveRafRef = useRef<number | null>(null);
  const mutationRafRef = useRef<number | null>(null);
  const pendingPointerTargetRef = useRef<EventTarget | null>(null);
  const pointerCacheRef = useRef<{ target: EventTarget; targets: ScrollableTargets } | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const observedTargetsRef = useRef<Set<HTMLElement>>(new Set());

  const getAxisElements = useCallback((key: AxisKey) => {
    switch (key) {
      case 'page:y':
        return { layer: 'page' as const, axisName: 'y' as const, axis: axisPageYRef.current, track: trackPageYRef.current, thumb: thumbPageYRef.current };
      case 'page:x':
        return { layer: 'page' as const, axisName: 'x' as const, axis: axisPageXRef.current, track: trackPageXRef.current, thumb: thumbPageXRef.current };
      case 'modal:y':
        return { layer: 'modal' as const, axisName: 'y' as const, axis: axisModalYRef.current, track: trackModalYRef.current, thumb: thumbModalYRef.current };
      case 'modal:x':
        return { layer: 'modal' as const, axisName: 'x' as const, axis: axisModalXRef.current, track: trackModalXRef.current, thumb: thumbModalXRef.current };
    }
  }, []);

  const syncModalLayerZIndex = useCallback(() => {
    const modalLayer = modalLayerRef.current;
    if (!modalLayer) return;
    const candidates = [axisModalYRef.current.target, axisModalXRef.current.target];
    let maxCustomZ: number | null = null;
    for (const candidate of candidates) {
      if (!candidate || !candidate.isConnected) {
        continue;
      }
      const customZ = getModalScrollHostCustomZIndex(candidate);
      if (customZ !== null && (maxCustomZ === null || customZ > maxCustomZ)) {
        maxCustomZ = customZ;
      }
    }
    if (maxCustomZ !== null) {
      modalLayer.style.zIndex = String(maxCustomZ);
    } else {
      modalLayer.style.removeProperty('z-index');
    }
  }, []);

  const syncResizeObservers = useCallback(() => {
    const observer = resizeObserverRef.current;
    if (!observer) {
      return;
    }
    const activeTargets = new Set<HTMLElement>();
    for (const key of ALL_AXIS_KEYS) {
      const target = getAxisElements(key).axis.target;
      if (target && target.isConnected) {
        activeTargets.add(target);
      }
    }
    for (const prev of observedTargetsRef.current) {
      if (!activeTargets.has(prev)) {
        observer.unobserve(prev);
        observedTargetsRef.current.delete(prev);
      }
    }
    for (const next of activeTargets) {
      if (!observedTargetsRef.current.has(next)) {
        observer.observe(next);
        observedTargetsRef.current.add(next);
      }
    }
  }, [getAxisElements]);

  const clearAxisState = useCallback((key: AxisKey) => {
    const { layer, axis, track } = getAxisElements(key);
    clearAxisTimer(axis);
    axis.target = null;
    axis.isHovered = false;
    axis.isDragging = false;
    hideTrack(track);
    if (layer === 'modal') {
      syncModalLayerZIndex();
    }
    syncResizeObservers();
  }, [getAxisElements, syncModalLayerZIndex, syncResizeObservers]);

  const renderAxis = useCallback((key: AxisKey): boolean => {
    const { layer, axisName, axis, track, thumb } = getAxisElements(key);
    const target = axis.target;

    if (!track || !thumb || !target) {
      hideAxisTrack(axis, track);
      return false;
    }

    if (!target.isConnected || !isElementVisibleInLayout(target)) {
      clearAxisState(key);
      return false;
    }

    if (layer === 'modal') {
      syncModalLayerZIndex();
    }

    const rect = target.getBoundingClientRect();
    const { scaleX, scaleY } = getElementScale(target, rect);
    const style = window.getComputedStyle(target);
    const ancestorClip = computeAncestorClipRect(target, style);

    if (axisName === 'y') {
      if (!isElementScrollableY(target, style)) {
        hideAxisTrack(axis, track);
        return false;
      }
      const geom = computeThumbGeometry(
        target.scrollTop,
        target.clientHeight,
        target.scrollHeight,
        OVERLAY_SCROLLBAR_TRACK_PADDING,
        OVERLAY_SCROLLBAR_MIN_THUMB_SIZE,
      );
      if (!geom) {
        hideAxisTrack(axis, track);
        return false;
      }
      const rawTop = rect.top + target.clientTop * scaleY;
      const rawHeight = target.clientHeight * scaleY;
      const rawLeft = rect.left + (target.clientLeft + target.clientWidth) * scaleX - TRACK_THICKNESS;

      let clippedTop = rawTop;
      let clippedBottom = rawTop + rawHeight;
      if (ancestorClip) {
        if (ancestorClip.clipsX) {
          const trackRight = rawLeft + TRACK_THICKNESS;
          if (Math.min(trackRight, ancestorClip.right) <= Math.max(rawLeft, ancestorClip.left)) {
            hideAxisTrack(axis, track);
            return false;
          }
        }
        if (ancestorClip.clipsY) {
          clippedTop = Math.max(clippedTop, ancestorClip.top);
          clippedBottom = Math.min(clippedBottom, ancestorClip.bottom);
        }
      }

      const clippedHeight = clippedBottom - clippedTop;
      if (clippedHeight <= 0) {
        hideAxisTrack(axis, track);
        return false;
      }

      const thumbOffsetY = rawTop + geom.offset * scaleY - clippedTop;
      const thumbHeight = geom.size * scaleY;
      track.style.top = `${Math.round(clippedTop)}px`;
      track.style.left = `${Math.round(Math.max(0, rawLeft))}px`;
      track.style.height = `${Math.round(clippedHeight)}px`;
      thumb.style.height = `${Math.round(thumbHeight)}px`;
      thumb.style.transform = `translate3d(0, ${Math.round(thumbOffsetY)}px, 0)`;
      axis.lastScrollPos = target.scrollTop;
      return true;
    }

    if (!isElementScrollableX(target, style)) {
      hideAxisTrack(axis, track);
      return false;
    }
    const geom = computeThumbGeometry(
      target.scrollLeft,
      target.clientWidth,
      target.scrollWidth,
      OVERLAY_SCROLLBAR_TRACK_PADDING,
      OVERLAY_SCROLLBAR_MIN_THUMB_SIZE,
    );
    if (!geom) {
      hideAxisTrack(axis, track);
      return false;
    }
    const rawTop = rect.top + (target.clientTop + target.clientHeight) * scaleY - TRACK_THICKNESS;
    const rawLeft = rect.left + target.clientLeft * scaleX;
    const rawWidth = target.clientWidth * scaleX;

    let clippedLeft = rawLeft;
    let clippedRight = rawLeft + rawWidth;
    if (ancestorClip) {
      if (ancestorClip.clipsY) {
        const trackBottom = rawTop + TRACK_THICKNESS;
        if (Math.min(trackBottom, ancestorClip.bottom) <= Math.max(rawTop, ancestorClip.top)) {
          hideAxisTrack(axis, track);
          return false;
        }
      }
      if (ancestorClip.clipsX) {
        clippedLeft = Math.max(clippedLeft, ancestorClip.left);
        clippedRight = Math.min(clippedRight, ancestorClip.right);
      }
    }

    const clippedWidth = clippedRight - clippedLeft;
    if (clippedWidth <= 0) {
      hideAxisTrack(axis, track);
      return false;
    }

    const thumbOffsetX = rawLeft + geom.offset * scaleX - clippedLeft;
    const thumbWidth = geom.size * scaleX;
    track.style.top = `${Math.round(Math.max(0, rawTop))}px`;
    track.style.left = `${Math.round(clippedLeft)}px`;
    track.style.width = `${Math.round(clippedWidth)}px`;
    thumb.style.width = `${Math.round(thumbWidth)}px`;
    thumb.style.transform = `translate3d(${Math.round(thumbOffsetX)}px, 0, 0)`;
    axis.lastScrollPos = target.scrollLeft;
    return true;
  }, [clearAxisState, getAxisElements, syncModalLayerZIndex]);

  const scheduleHide = useCallback((key: AxisKey) => {
    const { axis, track } = getAxisElements(key);
    clearAxisTimer(axis);
    if (axis.target && !axis.target.isConnected) {
      clearAxisState(key);
      return;
    }
    if (axis.isHovered || axis.isDragging) {
      return;
    }
    axis.hideTimer = window.setTimeout(() => {
      axis.hideTimer = null;
      if (axis.target && !axis.target.isConnected) {
        clearAxisState(key);
        return;
      }
      if (!axis.isHovered && !axis.isDragging) {
        hideTrack(track);
      }
    }, OVERLAY_SCROLLBAR_HIDE_DELAY_MS);
  }, [clearAxisState, getAxisElements]);

  const flushFrame = useCallback(() => {
    rafRef.current = null;
    for (const key of ALL_AXIS_KEYS) {
      renderAxis(key);
    }
  }, [renderAxis]);

  const scheduleRender = useCallback(() => {
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(flushFrame);
    }
  }, [flushFrame]);

  const revealAxis = useCallback((axisName: ScrollAxis, target: HTMLElement) => {
    if (!target.isConnected) {
      return;
    }
    const layer = getOverlayScrollbarLayer(target);
    const key: AxisKey = `${layer}:${axisName}`;
    const { axis, track } = getAxisElements(key);
    if (axis.isDragging && axis.target && axis.target !== target) {
      return;
    }
    axis.target = target;
    syncResizeObservers();
    const visible = renderAxis(key);
    if (visible) {
      track?.classList.add('is-visible');
      scheduleHide(key);
    }
  }, [getAxisElements, renderAxis, scheduleHide, syncResizeObservers]);

  const handleThumbPointerDown = useCallback((key: AxisKey) => (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const { axisName, axis, track } = getAxisElements(key);
    const target = axis.target;
    if (!target || event.button !== 0) {
      return;
    }
    if (!target.isConnected) {
      clearAxisState(key);
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    axis.isDragging = true;
    axis.dragStartPointer = axisName === 'y' ? event.clientY : event.clientX;
    axis.dragStartScroll = axisName === 'y' ? target.scrollTop : target.scrollLeft;
    axis.dragClientSize = axisName === 'y' ? target.clientHeight : target.clientWidth;
    axis.dragScrollSize = axisName === 'y' ? target.scrollHeight : target.scrollWidth;
    clearAxisTimer(axis);
    track?.classList.add('is-visible', 'is-dragging');
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // ignore setPointerCapture errors on synthetic or detached targets
    }
  }, [clearAxisState, getAxisElements]);

  const handleThumbPointerMove = useCallback((key: AxisKey) => (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const { axisName, axis } = getAxisElements(key);
    const target = axis.target;
    if (!axis.isDragging || !target) {
      return;
    }
    if (!target.isConnected) {
      clearAxisState(key);
      return;
    }
    event.preventDefault();
    const pointerPos = axisName === 'y' ? event.clientY : event.clientX;
    const rect = target.getBoundingClientRect();
    const { scaleX, scaleY } = getElementScale(target, rect);
    const scale = axisName === 'y' ? scaleY : scaleX;
    const liveClientSize = axisName === 'y' ? target.clientHeight : target.clientWidth;
    const liveScrollSize = axisName === 'y' ? target.scrollHeight : target.scrollWidth;
    const clientSize = liveClientSize > 0 ? liveClientSize : axis.dragClientSize;
    const scrollSize = liveScrollSize > 0 ? liveScrollSize : axis.dragScrollSize;
    const delta = (pointerPos - axis.dragStartPointer) / scale;
    const nextScroll = computeScrollPositionFromPointerDelta(
      axis.dragStartScroll,
      delta,
      clientSize,
      scrollSize,
    );
    if (axisName === 'y') {
      target.scrollTop = nextScroll;
    } else {
      target.scrollLeft = nextScroll;
    }
    scheduleRender();
  }, [clearAxisState, getAxisElements, scheduleRender]);

  const handleThumbPointerEnd = useCallback((key: AxisKey) => (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const { axis, track } = getAxisElements(key);
    if (!axis.isDragging) {
      return;
    }
    axis.isDragging = false;
    track?.classList.remove('is-dragging');
    const thumbEl = event.currentTarget;
    try {
      const hasCapture = typeof thumbEl.hasPointerCapture === 'function'
        ? thumbEl.hasPointerCapture(event.pointerId)
        : true;
      if (hasCapture) {
        thumbEl.releasePointerCapture?.(event.pointerId);
      }
    } catch {
      // ignore releasePointerCapture errors on detached or uncaptured targets
    }
    scheduleHide(key);
  }, [getAxisElements, scheduleHide]);

  const handleTrackMouseEnter = useCallback((key: AxisKey) => () => {
    const { axis, track } = getAxisElements(key);
    if (axis.target && !axis.target.isConnected) {
      clearAxisState(key);
      return;
    }
    axis.isHovered = true;
    clearAxisTimer(axis);
    if (axis.target && renderAxis(key)) {
      track?.classList.add('is-visible');
    }
  }, [clearAxisState, getAxisElements, renderAxis]);

  const handleTrackMouseLeave = useCallback((key: AxisKey) => () => {
    const { axis } = getAxisElements(key);
    axis.isHovered = false;
    scheduleHide(key);
  }, [getAxisElements, scheduleHide]);

  useEffect(() => {
    const observedTargets = observedTargetsRef.current;
    const isAnyDragging = () =>
      ALL_AXIS_KEYS.some((key) => getAxisElements(key).axis.isDragging);

    const isNodeInsideAnyTrack = (node: Node) =>
      ALL_AXIS_KEYS.some((key) => getAxisElements(key).track?.contains(node));

    const clearDisconnectedAxes = () => {
      for (const key of ALL_AXIS_KEYS) {
        const { axis } = getAxisElements(key);
        if (axis.target && !axis.target.isConnected) {
          clearAxisState(key);
        }
      }
    };

    const isAxisVisuallyActive = (key: AxisKey) => {
      const { axis, track } = getAxisElements(key);
      return axis.target !== null && (
        axis.isDragging
        || axis.isHovered
        || Boolean(track?.classList.contains('is-visible'))
      );
    };

    const scheduleMutationCleanup = () => {
      if (mutationRafRef.current === null) {
        mutationRafRef.current = window.requestAnimationFrame(() => {
          mutationRafRef.current = null;
          clearDisconnectedAxes();
          if (ALL_AXIS_KEYS.some(isAxisVisuallyActive)) {
            scheduleRender();
          }
        });
      }
    };

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserverRef.current = new ResizeObserver(() => {
        pointerCacheRef.current = null;
        scheduleRender();
      });
      syncResizeObservers();
    }

    const handleScroll = (event: Event) => {
      pointerCacheRef.current = null;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.isConnected || isExcludedScrollbarElement(target)) {
        return;
      }
      const style = window.getComputedStyle(target);
      const canY = isElementScrollableY(target, style);
      const canX = isElementScrollableX(target, style);
      if (!canY && !canX) {
        return;
      }
      const layer = getOverlayScrollbarLayer(target);
      const yAxis = getAxisElements(`${layer}:y`).axis;
      const xAxis = getAxisElements(`${layer}:x`).axis;
      const yMoved = canY && (yAxis.target !== target || Math.abs(target.scrollTop - yAxis.lastScrollPos) > 0.5);
      const xMoved = canX && (xAxis.target !== target || Math.abs(target.scrollLeft - xAxis.lastScrollPos) > 0.5);

      if (yMoved) {
        revealAxis('y', target);
      }
      if (xMoved) {
        revealAxis('x', target);
      }
      scheduleRender();
    };

    const handleWheel = (event: WheelEvent) => {
      const axisHint: ScrollAxis = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? 'x' : 'y';
      const targets = findScrollableTargets(event.target);
      const preferred = targets[axisHint];
      if (preferred) {
        revealAxis(axisHint, preferred);
      } else {
        const fallbackAxis: ScrollAxis = axisHint === 'y' ? 'x' : 'y';
        const fallback = targets[fallbackAxis];
        if (fallback) {
          revealAxis(fallbackAxis, fallback);
        }
      }
    };

    const flushPointerMove = () => {
      pointerMoveRafRef.current = null;
      const targetNode = pendingPointerTargetRef.current;
      pendingPointerTargetRef.current = null;
      if (!targetNode || isAnyDragging()) {
        return;
      }
      if (targetNode instanceof Node && (!targetNode.isConnected || isNodeInsideAnyTrack(targetNode))) {
        pointerCacheRef.current = null;
        return;
      }
      const cached = pointerCacheRef.current;
      let targets: ScrollableTargets;
      if (
        cached
        && cached.target === targetNode
        && (!cached.targets.x || cached.targets.x.isConnected)
        && (!cached.targets.y || cached.targets.y.isConnected)
      ) {
        targets = cached.targets;
      } else {
        targets = findScrollableTargets(targetNode);
        pointerCacheRef.current = { target: targetNode, targets };
      }
      if (targets.y) {
        revealAxis('y', targets.y);
      }
      if (targets.x) {
        revealAxis('x', targets.x);
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (isAnyDragging()) {
        return;
      }
      const targetNode = event.target;
      if (targetNode instanceof Node && isNodeInsideAnyTrack(targetNode)) {
        return;
      }
      pendingPointerTargetRef.current = targetNode;
      if (pointerMoveRafRef.current === null) {
        pointerMoveRafRef.current = window.requestAnimationFrame(flushPointerMove);
      }
    };

    const handlePointerLeave = () => {
      for (const key of ALL_AXIS_KEYS) {
        const { axis } = getAxisElements(key);
        if (!axis.isDragging && !axis.isHovered) {
          scheduleHide(key);
        }
      }
    };

    const releaseActiveInteraction = () => {
      for (const key of ALL_AXIS_KEYS) {
        const { axis, track } = getAxisElements(key);
        if (axis.isDragging || axis.isHovered) {
          axis.isDragging = false;
          axis.isHovered = false;
          track?.classList.remove('is-dragging');
          scheduleHide(key);
        }
      }
    };

    const handleWindowBlur = () => {
      releaseActiveInteraction();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        releaseActiveInteraction();
      }
    };

    const handleResize = () => {
      pointerCacheRef.current = null;
      scheduleRender();
    };

    const handleTransitionOrAnimationEnd = () => {
      pointerCacheRef.current = null;
      scheduleRender();
    };

    const mutationObserver = typeof MutationObserver !== 'undefined' && document.body
      ? new MutationObserver((records) => {
        pointerCacheRef.current = null;
        const hasActiveAxis = ALL_AXIS_KEYS.some((key) => getAxisElements(key).axis.target !== null);
        if (!hasActiveAxis) {
          return;
        }
        const hasRemovedNodes = records.some((record) => record.removedNodes.length > 0);
        const hasAddedNodes = records.some((record) => record.addedNodes.length > 0);
        if (
          (hasRemovedNodes && hasActiveAxis)
          || (hasAddedNodes && ALL_AXIS_KEYS.some(isAxisVisuallyActive))
        ) {
          scheduleMutationCleanup();
        }
      })
      : null;

    mutationObserver?.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    document.addEventListener('wheel', handleWheel, { capture: true, passive: true });
    document.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('transitionend', handleTransitionOrAnimationEnd, { capture: true, passive: true });
    document.addEventListener('animationend', handleTransitionOrAnimationEnd, { capture: true, passive: true });
    document.documentElement.addEventListener('pointerleave', handlePointerLeave);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('resize', handleResize);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      mutationObserver?.disconnect();
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
      observedTargets.clear();
      document.removeEventListener('scroll', handleScroll, { capture: true });
      document.removeEventListener('wheel', handleWheel, { capture: true });
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('transitionend', handleTransitionOrAnimationEnd, { capture: true });
      document.removeEventListener('animationend', handleTransitionOrAnimationEnd, { capture: true });
      document.documentElement.removeEventListener('pointerleave', handlePointerLeave);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('blur', handleWindowBlur);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (pointerMoveRafRef.current !== null) {
        window.cancelAnimationFrame(pointerMoveRafRef.current);
        pointerMoveRafRef.current = null;
      }
      if (mutationRafRef.current !== null) {
        window.cancelAnimationFrame(mutationRafRef.current);
        mutationRafRef.current = null;
      }
      pendingPointerTargetRef.current = null;
      pointerCacheRef.current = null;
      for (const key of ALL_AXIS_KEYS) {
        const { axis } = getAxisElements(key);
        clearAxisTimer(axis);
        axis.target = null;
        axis.isDragging = false;
        axis.isHovered = false;
      }
    };
  }, [clearAxisState, getAxisElements, revealAxis, scheduleHide, scheduleRender, syncResizeObservers]);

  const layers = (
    <>
      <div
        ref={pageLayerRef}
        className="lm-overlay-scrollbar-layer"
        data-testid="global-overlay-scrollbar-layer"
        aria-hidden="true"
      >
        <div
          ref={trackPageYRef}
          className="lm-overlay-scrollbar-track lm-overlay-scrollbar-track--y"
          data-testid="overlay-scrollbar-track-y"
          onPointerEnter={handleTrackMouseEnter('page:y')}
          onPointerLeave={handleTrackMouseLeave('page:y')}
        >
          <div
            ref={thumbPageYRef}
            className="lm-overlay-scrollbar-thumb lm-overlay-scrollbar-thumb--y"
            data-testid="overlay-scrollbar-thumb-y"
            onPointerDown={handleThumbPointerDown('page:y')}
            onPointerMove={handleThumbPointerMove('page:y')}
            onPointerUp={handleThumbPointerEnd('page:y')}
            onPointerCancel={handleThumbPointerEnd('page:y')}
            onLostPointerCapture={handleThumbPointerEnd('page:y')}
          />
        </div>
        <div
          ref={trackPageXRef}
          className="lm-overlay-scrollbar-track lm-overlay-scrollbar-track--x"
          data-testid="overlay-scrollbar-track-x"
          onPointerEnter={handleTrackMouseEnter('page:x')}
          onPointerLeave={handleTrackMouseLeave('page:x')}
        >
          <div
            ref={thumbPageXRef}
            className="lm-overlay-scrollbar-thumb lm-overlay-scrollbar-thumb--x"
            data-testid="overlay-scrollbar-thumb-x"
            onPointerDown={handleThumbPointerDown('page:x')}
            onPointerMove={handleThumbPointerMove('page:x')}
            onPointerUp={handleThumbPointerEnd('page:x')}
            onPointerCancel={handleThumbPointerEnd('page:x')}
            onLostPointerCapture={handleThumbPointerEnd('page:x')}
          />
        </div>
      </div>

      <div
        ref={modalLayerRef}
        className="lm-overlay-scrollbar-layer lm-overlay-scrollbar-layer--modal"
        data-testid="global-overlay-scrollbar-layer-modal"
        aria-hidden="true"
      >
        <div
          ref={trackModalYRef}
          className="lm-overlay-scrollbar-track lm-overlay-scrollbar-track--y"
          data-testid="overlay-scrollbar-modal-track-y"
          onPointerEnter={handleTrackMouseEnter('modal:y')}
          onPointerLeave={handleTrackMouseLeave('modal:y')}
        >
          <div
            ref={thumbModalYRef}
            className="lm-overlay-scrollbar-thumb lm-overlay-scrollbar-thumb--y"
            data-testid="overlay-scrollbar-modal-thumb-y"
            onPointerDown={handleThumbPointerDown('modal:y')}
            onPointerMove={handleThumbPointerMove('modal:y')}
            onPointerUp={handleThumbPointerEnd('modal:y')}
            onPointerCancel={handleThumbPointerEnd('modal:y')}
            onLostPointerCapture={handleThumbPointerEnd('modal:y')}
          />
        </div>
        <div
          ref={trackModalXRef}
          className="lm-overlay-scrollbar-track lm-overlay-scrollbar-track--x"
          data-testid="overlay-scrollbar-modal-track-x"
          onPointerEnter={handleTrackMouseEnter('modal:x')}
          onPointerLeave={handleTrackMouseLeave('modal:x')}
        >
          <div
            ref={thumbModalXRef}
            className="lm-overlay-scrollbar-thumb lm-overlay-scrollbar-thumb--x"
            data-testid="overlay-scrollbar-modal-thumb-x"
            onPointerDown={handleThumbPointerDown('modal:x')}
            onPointerMove={handleThumbPointerMove('modal:x')}
            onPointerUp={handleThumbPointerEnd('modal:x')}
            onPointerCancel={handleThumbPointerEnd('modal:x')}
            onLostPointerCapture={handleThumbPointerEnd('modal:x')}
          />
        </div>
      </div>
    </>
  );

  return typeof document !== 'undefined' && document.body
    ? createPortal(layers, document.body)
    : layers;
};

export default GlobalOverlayScrollbars;
