import React, { useCallback, useEffect, useRef } from 'react';
import {
  OVERLAY_SCROLLBAR_HIDE_DELAY_MS,
  OVERLAY_SCROLLBAR_MIN_THUMB_SIZE,
  OVERLAY_SCROLLBAR_TRACK_PADDING,
  computeScrollPositionFromPointerDelta,
  computeThumbGeometry,
  findScrollableTarget,
  isElementScrollableX,
  isElementScrollableY,
  isElementVisibleInLayout,
  type ScrollAxis,
} from '../utils/overlayScrollbarEngine';

type AxisRuntime = {
  target: HTMLElement | null;
  hideTimer: number | null;
  isHovered: boolean;
  isDragging: boolean;
  dragStartPointer: number;
  dragStartScroll: number;
  dragClientSize: number;
  dragScrollSize: number;
  lastScrollPos: number;
  trackRef: React.RefObject<HTMLDivElement | null>;
  thumbRef: React.RefObject<HTMLDivElement | null>;
};

const TRACK_THICKNESS = 12;

function createAxisRuntime(): Omit<AxisRuntime, 'trackRef' | 'thumbRef'> {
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

type AxisState = Omit<AxisRuntime, 'trackRef' | 'thumbRef'>;

export const GlobalOverlayScrollbars: React.FC = () => {
  const trackYRef = useRef<HTMLDivElement | null>(null);
  const thumbYRef = useRef<HTMLDivElement | null>(null);
  const trackXRef = useRef<HTMLDivElement | null>(null);
  const thumbXRef = useRef<HTMLDivElement | null>(null);

  const axisYRef = useRef<AxisState>(createAxisRuntime());
  const axisXRef = useRef<AxisState>(createAxisRuntime());
  const rafRef = useRef<number | null>(null);

  const getAxisElements = useCallback((axisName: ScrollAxis) => (
    axisName === 'y'
      ? { axis: axisYRef.current, track: trackYRef.current, thumb: thumbYRef.current }
      : { axis: axisXRef.current, track: trackXRef.current, thumb: thumbXRef.current }
  ), []);

  const renderAxis = useCallback((axisName: ScrollAxis): boolean => {
    const { axis, track, thumb } = getAxisElements(axisName);
    const target = axis.target;

    if (!track || !thumb || !target) {
      hideTrack(track);
      return false;
    }

    if (!isElementVisibleInLayout(target)) {
      axis.target = null;
      hideTrack(track);
      return false;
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
  }, [getAxisElements]);

  const scheduleHide = useCallback((axisName: ScrollAxis) => {
    const { axis, track } = getAxisElements(axisName);
    clearAxisTimer(axis);
    if (axis.isHovered || axis.isDragging) {
      return;
    }
    axis.hideTimer = window.setTimeout(() => {
      axis.hideTimer = null;
      if (!axis.isHovered && !axis.isDragging) {
        hideTrack(track);
      }
    }, OVERLAY_SCROLLBAR_HIDE_DELAY_MS);
  }, [getAxisElements]);

  const flushFrame = useCallback(() => {
    rafRef.current = null;
    renderAxis('y');
    renderAxis('x');
  }, [renderAxis]);

  const scheduleRender = useCallback(() => {
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(flushFrame);
    }
  }, [flushFrame]);

  const revealAxis = useCallback((axisName: ScrollAxis, target: HTMLElement) => {
    const { axis, track } = getAxisElements(axisName);
    if (axis.isDragging && axis.target && axis.target !== target) {
      return;
    }
    axis.target = target;
    const visible = renderAxis(axisName);
    if (visible) {
      track?.classList.add('is-visible');
      scheduleHide(axisName);
    }
  }, [getAxisElements, renderAxis, scheduleHide]);

  const handleThumbPointerDown = useCallback((axisName: ScrollAxis) => (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const { axis, track } = getAxisElements(axisName);
    const target = axis.target;
    if (!target || event.button !== 0) {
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
  }, [getAxisElements]);

  const handleThumbPointerMove = useCallback((axisName: ScrollAxis) => (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const { axis } = getAxisElements(axisName);
    const target = axis.target;
    if (!axis.isDragging || !target) {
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
  }, [getAxisElements, scheduleRender]);

  const handleThumbPointerEnd = useCallback((axisName: ScrollAxis) => (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const { axis, track } = getAxisElements(axisName);
    if (!axis.isDragging) {
      return;
    }
    axis.isDragging = false;
    track?.classList.remove('is-dragging');
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    scheduleHide(axisName);
  }, [getAxisElements, scheduleHide]);

  const handleTrackMouseEnter = useCallback((axisName: ScrollAxis) => () => {
    const { axis, track } = getAxisElements(axisName);
    axis.isHovered = true;
    clearAxisTimer(axis);
    if (axis.target && renderAxis(axisName)) {
      track?.classList.add('is-visible');
    }
  }, [getAxisElements, renderAxis]);

  const handleTrackMouseLeave = useCallback((axisName: ScrollAxis) => () => {
    const { axis } = getAxisElements(axisName);
    axis.isHovered = false;
    scheduleHide(axisName);
  }, [getAxisElements, scheduleHide]);

  useEffect(() => {
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      const style = window.getComputedStyle(target);
      const canY = isElementScrollableY(target, style);
      const canX = isElementScrollableX(target, style);
      if (!canY && !canX) {
        return;
      }
      const yAxis = axisYRef.current;
      const xAxis = axisXRef.current;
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
      const axisHint: ScrollAxis | 'any' = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? 'x' : 'y';
      const target = findScrollableTarget(event.target, axisHint);
      if (target) {
        revealAxis(axisHint, target);
      } else {
        const fallback = findScrollableTarget(event.target, 'any');
        if (fallback) {
          const style = window.getComputedStyle(fallback);
          if (isElementScrollableY(fallback, style)) revealAxis('y', fallback);
          if (isElementScrollableX(fallback, style)) revealAxis('x', fallback);
        }
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const yAxis = axisYRef.current;
      const xAxis = axisXRef.current;
      if (yAxis.isDragging || xAxis.isDragging) {
        return;
      }
      const targetNode = event.target;
      if (
        targetNode instanceof Node
        && (
          trackYRef.current?.contains(targetNode)
          || trackXRef.current?.contains(targetNode)
        )
      ) {
        return;
      }
      const yTarget = findScrollableTarget(event.target, 'y');
      if (yTarget) {
        revealAxis('y', yTarget);
      }
      const xTarget = findScrollableTarget(event.target, 'x');
      if (xTarget) {
        revealAxis('x', xTarget);
      }
    };

    const handlePointerLeave = () => {
      if (!axisYRef.current.isDragging && !axisYRef.current.isHovered) {
        scheduleHide('y');
      }
      if (!axisXRef.current.isDragging && !axisXRef.current.isHovered) {
        scheduleHide('x');
      }
    };

    const handleResize = () => {
      scheduleRender();
    };

    const handleTransitionEnd = () => {
      scheduleRender();
    };

    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    document.addEventListener('wheel', handleWheel, { capture: true, passive: true });
    document.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('transitionend', handleTransitionEnd, { capture: true, passive: true });
    document.documentElement.addEventListener('pointerleave', handlePointerLeave);
    window.addEventListener('resize', handleResize);

    const yAxis = axisYRef.current;
    const xAxis = axisXRef.current;

    return () => {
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
      clearAxisTimer(yAxis);
      clearAxisTimer(xAxis);
    };
  }, [revealAxis, scheduleHide, scheduleRender]);

  return (
    <div
      className="lm-overlay-scrollbar-layer"
      data-testid="global-overlay-scrollbar-layer"
      aria-hidden="true"
    >
      <div
        ref={trackYRef}
        className="lm-overlay-scrollbar-track lm-overlay-scrollbar-track--y"
        data-testid="overlay-scrollbar-track-y"
        onPointerEnter={handleTrackMouseEnter('y')}
        onPointerLeave={handleTrackMouseLeave('y')}
      >
        <div
          ref={thumbYRef}
          className="lm-overlay-scrollbar-thumb lm-overlay-scrollbar-thumb--y"
          data-testid="overlay-scrollbar-thumb-y"
          onPointerDown={handleThumbPointerDown('y')}
          onPointerMove={handleThumbPointerMove('y')}
          onPointerUp={handleThumbPointerEnd('y')}
          onPointerCancel={handleThumbPointerEnd('y')}
        />
      </div>
      <div
        ref={trackXRef}
        className="lm-overlay-scrollbar-track lm-overlay-scrollbar-track--x"
        data-testid="overlay-scrollbar-track-x"
        onPointerEnter={handleTrackMouseEnter('x')}
        onPointerLeave={handleTrackMouseLeave('x')}
      >
        <div
          ref={thumbXRef}
          className="lm-overlay-scrollbar-thumb lm-overlay-scrollbar-thumb--x"
          data-testid="overlay-scrollbar-thumb-x"
          onPointerDown={handleThumbPointerDown('x')}
          onPointerMove={handleThumbPointerMove('x')}
          onPointerUp={handleThumbPointerEnd('x')}
          onPointerCancel={handleThumbPointerEnd('x')}
        />
      </div>
    </div>
  );
};

export default GlobalOverlayScrollbars;
