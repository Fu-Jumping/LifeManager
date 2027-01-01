import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, act, screen } from '@testing-library/react';
import {
  IGNORED_SCROLLBAR_SELECTOR,
  OVERLAY_SCROLLBAR_HIDE_DELAY_MS,
  OVERLAY_SCROLLBAR_MODAL_MAX_Z_INDEX,
  computeScrollPositionFromPointerDelta,
  computeThumbGeometry,
  findScrollableTarget,
  findScrollableTargets,
  getModalScrollHostCustomZIndex,
  getOverlayScrollbarLayer,
  isElementScrollableX,
  isElementScrollableY,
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

  it('maps pointer drag delta back to clamped scroll position and guards zero-travel/non-finite inputs', () => {
    expect(computeScrollPositionFromPointerDelta(0, 50, 200, 1000, 3, 28)).toBeGreaterThan(200);
    expect(computeScrollPositionFromPointerDelta(0, -100, 200, 1000, 3, 28)).toBe(0);
    expect(computeScrollPositionFromPointerDelta(700, 500, 200, 1000, 3, 28)).toBe(800);
    // When trackSize <= minThumbSize (maxOffset === 0), dragging must not teleport scroll position
    expect(computeScrollPositionFromPointerDelta(25, 5, 32, 100, 3, 28)).toBe(25);
    expect(computeScrollPositionFromPointerDelta(Number.NaN, 10, 200, 1000, 3, 28)).toBe(0);
    expect(computeScrollPositionFromPointerDelta(10, Number.POSITIVE_INFINITY, 200, 1000, 3, 28)).toBe(0);
  });

  it('ignores excluded horizontal strips, settings-nav, health-rail__list, and data-overlay-scrollbar=none', () => {
    for (const setup of [
      (el: HTMLElement) => { el.className = 'tm-tablist'; },
      (el: HTMLElement) => { el.className = 'settings-nav'; },
      (el: HTMLElement) => { el.className = 'health-rail__list'; },
      (el: HTMLElement) => { el.setAttribute('data-overlay-scrollbar', 'none'); },
    ]) {
      const host = document.createElement('div');
      setup(host);
      host.style.overflowX = 'auto';
      host.style.overflowY = 'auto';
      const child = document.createElement('span');
      host.appendChild(child);
      document.body.appendChild(host);
      mockBoxMetrics(host, { clientHeight: 40, scrollHeight: 200, clientWidth: 200, scrollWidth: 600 });

      expect(findScrollableTarget(child, 'x')).toBeNull();
      expect(findScrollableTarget(child, 'y')).toBeNull();
      expect(findScrollableTargets(child)).toEqual({ x: null, y: null });
      host.remove();
    }
    expect(IGNORED_SCROLLBAR_SELECTOR).toContain('.settings-nav');
    expect(IGNORED_SCROLLBAR_SELECTOR).toContain('.health-rail__list');
  });

  it('inspects both x and y axes in a single pass with one getComputedStyle per ancestor', () => {
    const outerX = document.createElement('div');
    outerX.style.overflowX = 'auto';
    mockBoxMetrics(outerX, { clientHeight: 300, scrollHeight: 300, clientWidth: 200, scrollWidth: 800 });

    const innerY = document.createElement('div');
    innerY.style.overflowY = 'auto';
    mockBoxMetrics(innerY, { clientHeight: 200, scrollHeight: 900, clientWidth: 200, scrollWidth: 200 });

    const leaf = document.createElement('span');
    innerY.appendChild(leaf);
    outerX.appendChild(innerY);
    document.body.appendChild(outerX);

    const styleSpy = vi.spyOn(window, 'getComputedStyle');
    const targets = findScrollableTargets(leaf);
    expect(targets).toEqual({ x: outerX, y: innerY });
    // leaf + innerY + outerX = 3 elements (plus any topmost overlay check)
    expect(styleSpy).toHaveBeenCalledTimes(3);
  });

  it('classifies page vs modal/drawer scroll hosts accurately', () => {
    const pageHost = document.createElement('div');
    const modal = document.createElement('div');
    modal.className = 'ant-modal';
    const modalHost = document.createElement('div');
    modal.appendChild(modalHost);

    const drawer = document.createElement('div');
    drawer.className = 'ant-drawer';
    const drawerHost = document.createElement('div');
    drawer.appendChild(drawerHost);

    const paperModal = document.createElement('div');
    paperModal.className = 'paper-modal';
    const paperHost = document.createElement('div');
    paperModal.appendChild(paperHost);

    expect(getOverlayScrollbarLayer(pageHost)).toBe('page');
    expect(getOverlayScrollbarLayer(modalHost)).toBe('modal');
    expect(getOverlayScrollbarLayer(drawerHost)).toBe('modal');
    expect(getOverlayScrollbarLayer(paperHost)).toBe('modal');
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

    // Lower open modal still stops ancestor walk at its own modal wrap instead of leaking to outer page scroller
    const topModalWrap = document.createElement('div');
    topModalWrap.className = 'ant-modal-wrap';
    topModalWrap.style.zIndex = '1100';
    mockBoxMetrics(topModalWrap, { clientHeight: 600, scrollHeight: 600 });
    document.body.appendChild(topModalWrap);
    expect(findScrollableTarget(modalChild, 'y')).toBeNull();

    // Closing modal wraps (.paper-modal-wrap--closing) are ignored as blocking overlays
    topModalWrap.classList.add('paper-modal-wrap--closing');
    modalWrap.classList.add('paper-modal-wrap--closing');
    expect(findScrollableTarget(modalChild, 'y')).toBe(outer);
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

  it('uses 700ms hide delay, ignores <=2px subpixel micro-overflow, and clamps modal scrollbar z-index below 1050', () => {
    expect(OVERLAY_SCROLLBAR_HIDE_DELAY_MS).toBe(700);
    expect(OVERLAY_SCROLLBAR_MODAL_MAX_Z_INDEX).toBe(1040);

    const microEl = document.createElement('div');
    microEl.style.overflowY = 'auto';
    microEl.style.overflowX = 'auto';
    document.body.appendChild(microEl);
    mockBoxMetrics(microEl, { clientHeight: 300, scrollHeight: 302, clientWidth: 400, scrollWidth: 402 });
    expect(isElementScrollableY(microEl)).toBe(false);
    expect(isElementScrollableX(microEl)).toBe(false);
    expect(computeThumbGeometry(0, 300, 302)).toBeNull();

    mockBoxMetrics(microEl, { clientHeight: 300, scrollHeight: 303, clientWidth: 400, scrollWidth: 403 });
    expect(isElementScrollableY(microEl)).toBe(true);
    expect(isElementScrollableX(microEl)).toBe(true);

    const modalWrap = document.createElement('div');
    modalWrap.className = 'ant-modal-wrap';
    modalWrap.style.zIndex = '1060';
    const child = document.createElement('div');
    modalWrap.appendChild(child);
    document.body.appendChild(modalWrap);
    expect(getModalScrollHostCustomZIndex(child)).toBe(1040);
    modalWrap.style.zIndex = '1020';
    expect(getModalScrollHostCustomZIndex(child)).toBe(1025);
  });

  it('shows vertical overlay thumb on scroll as non-interactive and auto-hides after inactivity delay', () => {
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
    expect(trackY).not.toHaveClass('is-interactive');

    act(() => {
      fireEvent.scroll(scroller);
    });
    expect(trackY).toHaveClass('is-visible');
    expect(trackY).not.toHaveClass('is-interactive');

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

  it('routes modal scroll hosts to the modal scrollbar layer (z-index 1005) separate from page layer (z-index 950)', () => {
    const { getByTestId } = render(
      <>
        <div data-testid="page-scroller" style={{ overflowY: 'auto' }} />
        <div className="ant-modal-wrap" style={{ zIndex: 1000 }}>
          <div className="ant-modal">
            <div data-testid="modal-scroller" style={{ overflowY: 'auto' }} />
          </div>
        </div>
        <GlobalOverlayScrollbars />
      </>,
    );

    const pageScroller = getByTestId('page-scroller');
    const modalScroller = getByTestId('modal-scroller');
    mockBoxMetrics(pageScroller, { clientHeight: 300, scrollHeight: 900, scrollTop: 30 });
    mockBoxMetrics(modalScroller, { clientHeight: 300, scrollHeight: 900, scrollTop: 50 });

    act(() => {
      fireEvent.scroll(pageScroller);
      fireEvent.scroll(modalScroller);
    });

    expect(getByTestId('overlay-scrollbar-track-y')).toHaveClass('is-visible');
    expect(getByTestId('overlay-scrollbar-modal-track-y')).toHaveClass('is-visible');
    expect(getByTestId('global-overlay-scrollbar-layer')).not.toHaveClass('lm-overlay-scrollbar-layer--modal');
    expect(getByTestId('global-overlay-scrollbar-layer-modal')).toHaveClass('lm-overlay-scrollbar-layer--modal');
  });

  it('ignores interior pointermove, reveals interactive track only on 6px edge-hover, and clears disconnected targets immediately', async () => {
    const { getByTestId, rerender } = render(
      <>
        <div data-testid="scroller" style={{ overflowY: 'auto' }}>
          <span data-testid="child">content</span>
        </div>
        <GlobalOverlayScrollbars />
      </>,
    );

    const scroller = getByTestId('scroller');
    const child = getByTestId('child');
    const trackY = getByTestId('overlay-scrollbar-track-y');
    mockBoxMetrics(scroller, { clientHeight: 300, scrollHeight: 1000, scrollTop: 0 });

    // Interior pointermove must NOT pop up the scrollbar
    act(() => {
      fireEvent.pointerMove(child, { clientX: 120, clientY: 120 });
      vi.advanceTimersByTime(20);
    });
    expect(trackY).not.toHaveClass('is-visible');
    expect(trackY).not.toHaveClass('is-interactive');

    // Moving into the rightmost 6px edge band throttles via rAF and reveals interactive track
    act(() => {
      fireEvent.pointerMove(child, { clientX: 397, clientY: 120 });
      fireEvent.pointerMove(child, { clientX: 397, clientY: 130 });
    });
    // Not yet shown before next animation frame
    expect(trackY).not.toHaveClass('is-visible');

    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(trackY).toHaveClass('is-visible');
    expect(trackY).toHaveClass('is-interactive');

    // Leaving edge band back into interior immediately disarms pointer interception
    act(() => {
      fireEvent.pointerMove(child, { clientX: 120, clientY: 120 });
      vi.advanceTimersByTime(20);
    });
    expect(trackY).not.toHaveClass('is-interactive');

    act(() => {
      fireEvent.pointerEnter(trackY);
    });
    expect(trackY).toHaveClass('is-visible');
    expect(trackY).toHaveClass('is-interactive');

    // Unmount scroller while hovered (keeping GlobalOverlayScrollbars mounted) — rAF-coalesced MutationObserver clears thumb
    rerender(
      <>
        {null}
        <GlobalOverlayScrollbars />
      </>,
    );
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(20);
    });
    expect(trackY).not.toHaveClass('is-visible');
    expect(trackY).not.toHaveClass('is-interactive');
  });

  it('enforces unique deterministic z-index hierarchy across CSS files without stale 5000 comments', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const overlayCss = readFileSync('src/styles/overlay-scrollbars.css', 'utf8');
    const shellCss = readFileSync('src/styles/shell.css', 'utf8');
    const indexCss = readFileSync('src/index.css', 'utf8');

    expect(overlayCss).toMatch(/\.lm-overlay-scrollbar-layer\s*\{[^}]*z-index:\s*950\s*;/);
    expect(overlayCss).toMatch(/\.lm-overlay-scrollbar-layer--modal\s*\{[^}]*z-index:\s*1005\s*;/);
    expect(shellCss).toMatch(/\.lm-shell-titlebar,\s*\r?\n\.lm-shell-titlebar\.ant-layout-header\s*\{[^}]*z-index:\s*960\s*;/);
    expect(overlayCss).not.toContain('5000');
    expect(shellCss).not.toContain('5000');
    expect(indexCss).not.toContain('5000');
  });

  it('AUD-045: portals page and modal scrollbar layers directly into document.body outside #root and removes z-index: 1 from #root', async () => {
    const rootHost = document.createElement('div');
    rootHost.id = 'root';
    document.body.appendChild(rootHost);

    const { unmount } = render(<GlobalOverlayScrollbars />, { container: rootHost });

    const pageLayer = screen.getByTestId('global-overlay-scrollbar-layer');
    const modalLayer = screen.getByTestId('global-overlay-scrollbar-layer-modal');
    expect(pageLayer.parentElement).toBe(document.body);
    expect(modalLayer.parentElement).toBe(document.body);
    expect(rootHost.contains(pageLayer)).toBe(false);
    expect(rootHost.contains(modalLayer)).toBe(false);

    unmount();

    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const indexCss = readFileSync('src/index.css', 'utf8');
    const rootRule = indexCss.match(/#root\s*\{([^}]*)\}/);
    expect(rootRule).not.toBeNull();
    expect(rootRule?.[1] ?? '').not.toMatch(/z-index\s*:/);
  });

  it('clears stuck thumb dragging state on window blur or lostpointercapture so tracks auto-hide again', () => {
    const { getByTestId } = render(
      <>
        <div data-testid="scroller" style={{ overflowY: 'auto' }} />
        <GlobalOverlayScrollbars />
      </>,
    );

    const scroller = getByTestId('scroller');
    const trackY = getByTestId('overlay-scrollbar-track-y');
    const thumbY = getByTestId('overlay-scrollbar-thumb-y');
    mockBoxMetrics(scroller, { clientHeight: 300, scrollHeight: 1200, scrollTop: 100 });
    Object.defineProperty(thumbY, 'setPointerCapture', { configurable: true, value: vi.fn() });
    Object.defineProperty(thumbY, 'hasPointerCapture', { configurable: true, value: () => false });

    act(() => {
      fireEvent.scroll(scroller);
      fireEvent.pointerDown(thumbY, { pointerId: 1, clientY: 20 });
    });
    expect(trackY).toHaveClass('is-dragging');

    // Window blur without pointerUp must release drag state and resume hide timer
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(trackY).not.toHaveClass('is-dragging');

    act(() => {
      vi.advanceTimersByTime(OVERLAY_SCROLLBAR_HIDE_DELAY_MS + 50);
    });
    expect(trackY).not.toHaveClass('is-visible');

    // lostpointercapture without pointerUp must also release drag state cleanly
    act(() => {
      fireEvent.scroll(scroller);
      fireEvent.pointerDown(thumbY, { pointerId: 2, clientY: 20 });
    });
    expect(trackY).toHaveClass('is-dragging');

    act(() => {
      fireEvent(thumbY, new Event('lostpointercapture', { bubbles: true }));
    });
    expect(trackY).not.toHaveClass('is-dragging');
  });

  it('clears hovered state on window blur and hidden visibility so hovered/dragged tracks auto-hide, and tolerates setPointerCapture errors', () => {
    const { getByTestId } = render(
      <>
        <div data-testid="scroller" style={{ overflowY: 'auto' }} />
        <GlobalOverlayScrollbars />
      </>,
    );

    const scroller = getByTestId('scroller');
    const trackY = getByTestId('overlay-scrollbar-track-y');
    const thumbY = getByTestId('overlay-scrollbar-thumb-y');
    mockBoxMetrics(scroller, { clientHeight: 300, scrollHeight: 1200, scrollTop: 100 });
    Object.defineProperty(thumbY, 'setPointerCapture', {
      configurable: true,
      value: vi.fn(() => {
        throw new DOMException('NotFoundError');
      }),
    });

    // Hover track + drag thumb (even if setPointerCapture throws), then Alt-Tab (window blur)
    act(() => {
      fireEvent.scroll(scroller);
      fireEvent.pointerEnter(trackY);
      fireEvent.pointerDown(thumbY, { pointerId: 7, clientY: 30 });
    });
    expect(trackY).toHaveClass('is-visible');
    expect(trackY).toHaveClass('is-dragging');

    act(() => {
      window.dispatchEvent(new Event('blur'));
      vi.advanceTimersByTime(OVERLAY_SCROLLBAR_HIDE_DELAY_MS + 50);
    });
    expect(trackY).not.toHaveClass('is-dragging');
    expect(trackY).not.toHaveClass('is-visible');

    // Hover track only, then document becomes hidden -> must clear hover and auto-hide
    const origVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    try {
      act(() => {
        fireEvent.scroll(scroller);
        fireEvent.pointerEnter(trackY);
      });
      expect(trackY).toHaveClass('is-visible');

      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        vi.advanceTimersByTime(OVERLAY_SCROLLBAR_HIDE_DELAY_MS + 50);
      });
      expect(trackY).not.toHaveClass('is-visible');
    } finally {
      if (origVisibility) {
        Object.defineProperty(document, 'visibilityState', origVisibility);
      } else {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      }
    }
  });

  it('does not clip position:fixed scrollers against non-containing-block overflow:hidden ancestors, and resets drag state when target becomes non-scrollable', async () => {
    const { getByTestId } = render(
      <>
        <div data-testid="clip-parent" style={{ overflow: 'hidden' }}>
          <div data-testid="fixed-scroller" style={{ position: 'fixed', overflowY: 'auto' }} />
        </div>
        <div data-testid="other-scroller" style={{ overflowY: 'auto' }}>
          <span data-testid="other-child">other</span>
        </div>
        <GlobalOverlayScrollbars />
      </>,
    );

    const clipParent = getByTestId('clip-parent');
    const fixedScroller = getByTestId('fixed-scroller');
    const otherScroller = getByTestId('other-scroller');
    const otherChild = getByTestId('other-child');
    const trackY = getByTestId('overlay-scrollbar-track-y');
    const thumbY = getByTestId('overlay-scrollbar-thumb-y');

    // Clip parent sits at y=0..100, while fixed scroller sits at y=200..500 outside clip parent's box
    mockBoxMetrics(clipParent, {
      clientHeight: 100,
      scrollHeight: 100,
      rect: { top: 0, bottom: 100, left: 0, right: 400, width: 400, height: 100 },
    });
    mockBoxMetrics(fixedScroller, {
      clientHeight: 300,
      scrollHeight: 1200,
      scrollTop: 80,
      rect: { top: 200, bottom: 500, left: 0, right: 400, width: 400, height: 300 },
    });
    mockBoxMetrics(otherScroller, {
      clientHeight: 300,
      scrollHeight: 1000,
      scrollTop: 0,
      rect: { top: 0, bottom: 300, left: 0, right: 400, width: 400, height: 300 },
    });
    Object.defineProperty(thumbY, 'setPointerCapture', { configurable: true, value: vi.fn() });

    // Fixed scroller escapes non-transformed overflow:hidden parent -> track must become visible
    act(() => {
      fireEvent.scroll(fixedScroller);
    });
    expect(trackY).toHaveClass('is-visible');

    // Start dragging thumb, then shrink fixedScroller content so scrollHeight === clientHeight
    act(() => {
      fireEvent.pointerDown(thumbY, { pointerId: 11, clientY: 220 });
    });
    expect(trackY).toHaveClass('is-dragging');

    mockBoxMetrics(fixedScroller, {
      clientHeight: 300,
      scrollHeight: 300,
      scrollTop: 0,
      rect: { top: 200, bottom: 500, left: 0, right: 400, width: 400, height: 300 },
    });
    act(() => {
      window.dispatchEvent(new Event('resize'));
      vi.advanceTimersByTime(20);
    });
    expect(trackY).not.toHaveClass('is-visible');
    expect(trackY).not.toHaveClass('is-dragging');

    // Because isDragging was cleanly reset, edge-hovering another scroller immediately reveals its scrollbar
    act(() => {
      fireEvent.pointerMove(otherChild, { clientX: 397, clientY: 120 });
      vi.advanceTimersByTime(20);
    });
    expect(trackY).toHaveClass('is-visible');
    expect(trackY).toHaveClass('is-interactive');
  });

  it('does not trigger forced-layout re-renders on unrelated DOM mutations once scrollbars have faded out, while still cleaning disconnected targets', async () => {
    const { getByTestId } = render(
      <>
        <div data-testid="scroller" style={{ overflowY: 'auto' }}>
          <span data-testid="child">content</span>
        </div>
        <div data-testid="stream-host" />
        <GlobalOverlayScrollbars />
      </>,
    );

    const scroller = getByTestId('scroller');
    const streamHost = getByTestId('stream-host');
    const trackY = getByTestId('overlay-scrollbar-track-y');
    mockBoxMetrics(scroller, { clientHeight: 300, scrollHeight: 1200, scrollTop: 50 });

    // Reveal then let fade out (axis.target remains set, track is no longer visible)
    act(() => {
      fireEvent.scroll(scroller);
    });
    expect(trackY).toHaveClass('is-visible');

    act(() => {
      vi.advanceTimersByTime(OVERLAY_SCROLLBAR_HIDE_DELAY_MS + 50);
    });
    expect(trackY).not.toHaveClass('is-visible');

    const rectSpy = vi.spyOn(scroller, 'getBoundingClientRect');
    rectSpy.mockClear();

    // Unrelated addedNodes & removedNodes mutations while hidden must NOT re-render/measure scroller
    const tokenEl = document.createElement('span');
    tokenEl.textContent = 'streaming token';
    await act(async () => {
      streamHost.appendChild(tokenEl);
      await Promise.resolve();
      vi.advanceTimersByTime(50);
    });
    expect(rectSpy).not.toHaveBeenCalled();

    await act(async () => {
      streamHost.removeChild(tokenEl);
      await Promise.resolve();
      vi.advanceTimersByTime(50);
    });
    expect(rectSpy).not.toHaveBeenCalled();

    // Once visually active again, addedNodes DOES re-sync the visible scrollbar
    mockBoxMetrics(scroller, { clientHeight: 300, scrollHeight: 1200, scrollTop: 120 });
    act(() => {
      fireEvent.scroll(scroller);
    });
    expect(trackY).toHaveClass('is-visible');
    rectSpy.mockClear();

    const activeToken = document.createElement('span');
    await act(async () => {
      streamHost.appendChild(activeToken);
      await Promise.resolve();
      vi.advanceTimersByTime(50);
    });
    expect(rectSpy).toHaveBeenCalled();
  });

  it('disarms edge-hover interactive state immediately on pointerleave and clears stale flags after auto-hide', () => {
    const { getByTestId } = render(
      <>
        <div data-testid="scroller" style={{ overflowY: 'auto' }}>
          <span data-testid="child">content</span>
        </div>
        <GlobalOverlayScrollbars />
      </>,
    );

    const scroller = getByTestId('scroller');
    const child = getByTestId('child');
    const trackY = getByTestId('overlay-scrollbar-track-y');
    mockBoxMetrics(scroller, { clientHeight: 300, scrollHeight: 1000, scrollTop: 0 });

    act(() => {
      fireEvent.pointerMove(child, { clientX: 397, clientY: 120 });
      vi.advanceTimersByTime(20);
    });
    expect(trackY).toHaveClass('is-visible');
    expect(trackY).toHaveClass('is-interactive');

    act(() => {
      document.documentElement.dispatchEvent(new Event('pointerleave'));
    });
    expect(trackY).not.toHaveClass('is-interactive');
    expect(trackY).toHaveClass('is-visible');

    act(() => {
      vi.advanceTimersByTime(OVERLAY_SCROLLBAR_HIDE_DELAY_MS + 50);
    });
    expect(trackY).not.toHaveClass('is-visible');

    // Re-entering via pure wheel scroll after edge-hover auto-hide stays non-interactive
    mockBoxMetrics(scroller, { clientHeight: 300, scrollHeight: 1000, scrollTop: 80 });
    act(() => {
      fireEvent.scroll(scroller);
    });
    expect(trackY).toHaveClass('is-visible');
    expect(trackY).not.toHaveClass('is-interactive');
  });
});
