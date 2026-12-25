import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import {
  OVERLAY_SCROLLBAR_HIDE_DELAY_MS,
  computeScrollPositionFromPointerDelta,
  computeThumbGeometry,
  findScrollableTarget,
} from '../utils/overlayScrollbarEngine';
import { GlobalOverlayScrollbars } from './GlobalOverlayScrollbars';

function mockBoxMetrics(
  el: HTMLElement,
  metrics: {
    clientHeight: number;
    scrollHeight: number;
    clientWidth?: number;
    scrollWidth?: number;
    scrollTop?: number;
    scrollLeft?: number;
    rect?: Partial<DOMRect>;
  },
) {
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: metrics.clientHeight });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: metrics.scrollHeight });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: metrics.clientWidth ?? 400 });
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: metrics.scrollWidth ?? 400 });
  let currentTop = metrics.scrollTop ?? 0;
  let currentLeft = metrics.scrollLeft ?? 0;
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => currentTop,
    set: (v: number) => {
      currentTop = v;
    },
  });
  Object.defineProperty(el, 'scrollLeft', {
    configurable: true,
    get: () => currentLeft,
    set: (v: number) => {
      currentLeft = v;
    },
  });
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    top: metrics.rect?.top ?? 0,
    left: metrics.rect?.left ?? 0,
    right: metrics.rect?.right ?? (metrics.clientWidth ?? 400),
    bottom: metrics.rect?.bottom ?? metrics.clientHeight,
    width: metrics.rect?.width ?? (metrics.clientWidth ?? 400),
    height: metrics.rect?.height ?? metrics.clientHeight,
    x: metrics.rect?.left ?? 0,
    y: metrics.rect?.top ?? 0,
    toJSON: () => ({}),
  });
}

describe('overlayScrollbarEngine', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('computes thumb geometry and clamps to minimum thumb size', () => {
    expect(computeThumbGeometry(0, 400, 400)).toBeNull();

    const normal = computeThumbGeometry(0, 200, 1000, 3, 28);
    expect(normal).not.toBeNull();
    expect(normal?.offset).toBe(3);
    expect(normal?.size).toBe(39);

    const end = computeThumbGeometry(800, 200, 1000, 3, 28);
    expect(end).toEqual({ offset: 158, size: 39 });

    const tiny = computeThumbGeometry(0, 200, 20000, 3, 28);
    expect(tiny?.size).toBe(28);
  });

  it('maps pointer drag delta back to clamped scroll position', () => {
    expect(computeScrollPositionFromPointerDelta(0, 50, 200, 1000, 3, 28)).toBeGreaterThan(200);
    expect(computeScrollPositionFromPointerDelta(0, -100, 200, 1000, 3, 28)).toBe(0);
    expect(computeScrollPositionFromPointerDelta(700, 500, 200, 1000, 3, 28)).toBe(800);
  });

  it('ignores excluded horizontal strips and virtual list holders', () => {
    const host = document.createElement('div');
    host.className = 'tm-tablist';
    host.style.overflowX = 'auto';
    const child = document.createElement('span');
    host.appendChild(child);
    document.body.appendChild(host);
    mockBoxMetrics(host, { clientHeight: 40, scrollHeight: 40, clientWidth: 200, scrollWidth: 600 });

    expect(findScrollableTarget(child, 'x')).toBeNull();
  });

  it('finds innermost scrollable target and restricts search inside topmost modal', () => {
    const outer = document.createElement('div');
    outer.style.overflowY = 'auto';
    mockBoxMetrics(outer, { clientHeight: 600, scrollHeight: 1600 });

    const modalWrap = document.createElement('div');
    modalWrap.className = 'ant-modal-wrap';
    modalWrap.style.zIndex = '1000';
    mockBoxMetrics(modalWrap, { clientHeight: 600, scrollHeight: 600 });

    const modalChild = document.createElement('div');
    modalWrap.appendChild(modalChild);
    outer.appendChild(modalWrap);
    document.body.appendChild(outer);

    expect(findScrollableTarget(modalChild, 'y')).toBeNull();

    const innerScroll = document.createElement('div');
    innerScroll.style.overflowY = 'auto';
    mockBoxMetrics(innerScroll, { clientHeight: 300, scrollHeight: 900 });
    const leaf = document.createElement('p');
    innerScroll.appendChild(leaf);
    modalWrap.appendChild(innerScroll);

    expect(findScrollableTarget(leaf, 'y')).toBe(innerScroll);
  });
});

describe('GlobalOverlayScrollbars', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows vertical overlay thumb on scroll and auto-hides after inactivity delay', () => {
    const { getByTestId } = render(
      <>
        <div data-testid="scroller" style={{ overflowY: 'auto' }}>
          <div style={{ height: 1200 }} />
        </div>
        <GlobalOverlayScrollbars />
      </>,
    );

    const scroller = getByTestId('scroller');
    const trackY = getByTestId('overlay-scrollbar-track-y');
    mockBoxMetrics(scroller, { clientHeight: 300, scrollHeight: 1200, scrollTop: 150 });

    expect(trackY).not.toHaveClass('is-visible');

    act(() => {
      fireEvent.scroll(scroller);
    });
    expect(trackY).toHaveClass('is-visible');

    act(() => {
      vi.advanceTimersByTime(OVERLAY_SCROLLBAR_HIDE_DELAY_MS - 50);
    });
    expect(trackY).toHaveClass('is-visible');

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(trackY).not.toHaveClass('is-visible');
  });

  it('keeps thumb visible while hovered and hides after pointer leaves', () => {
    const { getByTestId } = render(
      <>
        <div data-testid="scroller" style={{ overflowY: 'auto' }} />
        <GlobalOverlayScrollbars />
      </>,
    );

    const scroller = getByTestId('scroller');
    const trackY = getByTestId('overlay-scrollbar-track-y');
    mockBoxMetrics(scroller, { clientHeight: 300, scrollHeight: 900, scrollTop: 40 });

    act(() => {
      fireEvent.scroll(scroller);
      fireEvent.pointerEnter(trackY);
      vi.advanceTimersByTime(OVERLAY_SCROLLBAR_HIDE_DELAY_MS + 500);
    });
    expect(trackY).toHaveClass('is-visible');

    act(() => {
      fireEvent.pointerLeave(trackY);
      vi.advanceTimersByTime(OVERLAY_SCROLLBAR_HIDE_DELAY_MS + 50);
    });
    expect(trackY).not.toHaveClass('is-visible');
  });
});
