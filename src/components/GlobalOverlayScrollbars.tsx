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
  const pendingPointerTargetRef = useRef<EventTarget | null>(null);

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
    const modalTarget = axisModalYRef.current.target ?? axisModalXRef.current.target;
    if (!modalTarget || !modalTarget.isConnected) {
      modalLayer.style.removeProperty('z-index');
      return;
    }
    const customZ = getModalScrollHostCustomZIndex(modalTarget);
    if (customZ !== null) {
      modalLayer.style.zIndex = String(customZ);
    } else {
      modalLayer.style.removeProperty('z-index');
    }
  }, []);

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
  }, [getAxisElements, syncModalLayerZIndex]);

  const renderAxis = useCallback((key: AxisKey): boolean => {
    const { layer, axisName, axis, track, thumb } = getAxisElements(key);
    const target = axis.target;

    if (!track || !thumb || !target) {
      hideTrack(track);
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
    const style = window.getComputedStyle(target);

    if (axisName === 'y') {
      if (!isElementScrollableY(target, style)) {
        hideTrack(track);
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
        hideTrack(track);
        return false;
      }
      const top = rect.top + target.clientTop;
      const left = rect.left + target.clientLeft + target.clientWidth - TRACK_THICKNESS;
      track.style.top = `${Math.round(top)}px`;
      track.style.left = `${Math.round(Math.max(0, left))}px`;
      track.style.height = `${Math.round(target.clientHeight)}px`;
      thumb.style.height = `${Math.round(geom.size)}px`;
      thumb.style.transform = `translate3d(0, ${Math.round(geom.offset)}px, 0)`;
      axis.lastScrollPos = target.scrollTop;
      return true;
    }

    if (!isElementScrollableX(target, style)) {
      hideTrack(track);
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
      hideTrack(track);
      return false;
    }
    const top = rect.top + target.clientTop + target.clientHeight - TRACK_THICKNESS;
    const left = rect.left + target.clientLeft;
    track.style.top = `${Math.round(Math.max(0, top))}px`;
    track.style.left = `${Math.round(left)}px`;
    track.style.width = `${Math.round(target.clientWidth)}px`;
    thumb.style.width = `${Math.round(geom.size)}px`;
    thumb.style.transform = `translate3d(${Math.round(geom.offset)}px, 0, 0)`;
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
    const visible = renderAxis(key);
    if (visible) {
      track?.classList.add('is-visible');
      scheduleHide(key);
    }
  }, [getAxisElements, renderAxis, scheduleHide]);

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
    event.currentTarget.setPointerCapture?.(event.pointerId);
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
    const delta = pointerPos - axis.dragStartPointer;
    const nextScroll = computeScrollPositionFromPointerDelta(
      axis.dragStartScroll,
      delta,
      axis.dragClientSize,
      axis.dragScrollSize,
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
    event.currentTarget.releasePointerCapture?.(event.pointerId);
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

    const handleScroll = (event: Event) => {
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
        return;
      }
      const targets = findScrollableTargets(targetNode);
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

    const handleResize = () => {
      scheduleRender();
    };

    const handleTransitionEnd = () => {
      scheduleRender();
    };

    const mutationObserver = typeof MutationObserver !== 'undefined' && document.body
      ? new MutationObserver(() => {
        clearDisconnectedAxes();
      })
      : null;

    mutationObserver?.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    document.addEventListener('wheel', handleWheel, { capture: true, passive: true });
    document.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('transitionend', handleTransitionEnd, { capture: true, passive: true });
    document.documentElement.addEventListener('pointerleave', handlePointerLeave);
    window.addEventListener('resize', handleResize);

    return () => {
      mutationObserver?.disconnect();
      document.removeEventListener('scroll', handleScroll, { capture: true });
      document.removeEventListener('wheel', handleWheel, { capture: true });
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('transitionend', handleTransitionEnd, { capture: true });
      document.documentElement.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('resize', handleResize);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (pointerMoveRafRef.current !== null) {
        window.cancelAnimationFrame(pointerMoveRafRef.current);
        pointerMoveRafRef.current = null;
      }
      pendingPointerTargetRef.current = null;
      for (const key of ALL_AXIS_KEYS) {
        clearAxisTimer(getAxisElements(key).axis);
      }
    };
  }, [clearAxisState, getAxisElements, revealAxis, scheduleHide, scheduleRender]);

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
