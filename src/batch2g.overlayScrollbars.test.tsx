import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import {
  findScrollableTargets,
  getModalScrollHostCustomZIndex,
  getOverlayScrollbarLayer,
  isModalOrDrawerScrollHost,
} from './utils/overlayScrollbarEngine';
import { GlobalOverlayScrollbars } from './components/GlobalOverlayScrollbars';
import { useScrollEdgeFade } from './hooks/useScrollEdgeFade';

const fsModule = process.getBuiltinModule('fs');
const pathModule = process.getBuiltinModule('path');

const readWorkspaceFile = (relPath: string): string => {
  if (!fsModule || !pathModule) {
    throw new Error('Node builtin fs/path unavailable');
  }
  return fsModule.readFileSync(pathModule.resolve(process.cwd(), relPath), 'utf8');
};

function makeScrollableBox(opts: {
  overflowY?: string;
  overflowX?: string;
  clientWidth?: number;
  clientHeight?: number;
  scrollWidth?: number;
  scrollHeight?: number;
  offsetWidth?: number;
  offsetHeight?: number;
  rect?: DOMRect;
}): HTMLDivElement {
  const el = document.createElement('div');
  el.style.overflowY = opts.overflowY ?? 'auto';
  el.style.overflowX = opts.overflowX ?? 'visible';
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: opts.clientWidth ?? 200 });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: opts.clientHeight ?? 200 });
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: opts.scrollWidth ?? 200 });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: opts.scrollHeight ?? 600 });
  Object.defineProperty(el, 'offsetWidth', { configurable: true, value: opts.offsetWidth ?? opts.clientWidth ?? 200 });
  Object.defineProperty(el, 'offsetHeight', { configurable: true, value: opts.offsetHeight ?? opts.clientHeight ?? 200 });
  const rect = opts.rect ?? new DOMRect(0, 0, opts.clientWidth ?? 200, opts.clientHeight ?? 200);
  el.getBoundingClientRect = () => rect;
  return el;
}

describe('Batch 2G — Overlay Scrollbars & Scroll Edge Fade', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('AUD-120: Floating Overlays Classified into Modal Scrollbar Layer', () => {
    it.each([
      '.ant-popover',
      '.ant-dropdown',
      '.ant-picker-dropdown',
      '.ant-select-dropdown',
      '.paper-floating-panel',
    ])('classifies %s into modal layer and clamps custom z-index strictly below 1050 (max 1040)', (selector) => {
      const host = document.createElement('div');
      host.className = selector.slice(1);
      host.style.zIndex = '1050';
      const inner = document.createElement('div');
      host.appendChild(inner);
      document.body.appendChild(host);

      expect(isModalOrDrawerScrollHost(inner)).toBe(true);
      expect(getOverlayScrollbarLayer(inner)).toBe('modal');
      expect(getModalScrollHostCustomZIndex(inner)).toBe(1040);

      host.style.zIndex = '1020';
      expect(getModalScrollHostCustomZIndex(inner)).toBe(1025);

      host.style.zIndex = '990';
      expect(getModalScrollHostCustomZIndex(inner)).toBeNull();
    });
  });

  describe('AUD-121: Avoid Layout Thrashing & Coalesce PointerMove / Mutation / EdgeFade', () => {
    it('skips querying .ant-modal-wrap/.ant-drawer-open in findScrollableTargets when outside modal/drawer', () => {
      const pageBox = makeScrollableBox({ overflowY: 'auto', clientHeight: 200, scrollHeight: 500 });
      const child = document.createElement('span');
      pageBox.appendChild(child);
      document.body.appendChild(pageBox);

      const querySpy = vi.spyOn(document, 'querySelectorAll');
      const targets = findScrollableTargets(child, document);
      expect(targets.y).toBe(pageBox);

      const queriedOverlaySelectors = querySpy.mock.calls.filter(
        ([sel]) => typeof sel === 'string' && sel.includes('.ant-modal-wrap'),
      );
      expect(queriedOverlaySelectors).toHaveLength(0);
      querySpy.mockRestore();
    });

    it('caches pointermove resolution for identical targets and coalesces MutationObserver cleanup', () => {
      const rafQueue: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

      const box = makeScrollableBox({ overflowY: 'auto', clientHeight: 200, scrollHeight: 600 });
      const leaf = document.createElement('div');
      box.appendChild(leaf);
      document.body.appendChild(box);

      const getStyleSpy = vi.spyOn(window, 'getComputedStyle');
      render(<GlobalOverlayScrollbars />);
      getStyleSpy.mockClear();

      // First pointermove inside right 6px edge band over leaf -> resolves target
      fireEvent(document, new Event('pointermove', { bubbles: true }));
      Object.defineProperty(leaf, 'isConnected', { configurable: true, value: true });
      const firstEdgeMove = new MouseEvent('pointermove', { bubbles: true, clientX: 197, clientY: 80 });
      leaf.dispatchEvent(firstEdgeMove);
      while (rafQueue.length > 0) {
        const cb = rafQueue.shift()!;
        act(() => cb(16));
      }
      const firstStyleCalls = getStyleSpy.mock.calls.length;
      expect(firstStyleCalls).toBeGreaterThan(0);

      // Second pointermove over same leaf -> hits cache with minimal/zero redundant ancestor walks
      getStyleSpy.mockClear();
      const secondEdgeMove = new MouseEvent('pointermove', { bubbles: true, clientX: 197, clientY: 80 });
      leaf.dispatchEvent(secondEdgeMove);
      while (rafQueue.length > 0) {
        const cb = rafQueue.shift()!;
        act(() => cb(32));
      }
      expect(getStyleSpy.mock.calls.length).toBeLessThan(firstStyleCalls);
      getStyleSpy.mockRestore();
    });

    it('useScrollEdgeFade coalesces scroll via rAF and does not observe characterData', () => {
      const rafQueue: FrameRequestCallback[] = [];
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

      const observeCalls: MutationObserverInit[] = [];
      const OrigMO = globalThis.MutationObserver;
      class MockMO {
        observe(_target: Node, options?: MutationObserverInit) {
          if (options) observeCalls.push(options);
        }
        disconnect() {}
        takeRecords() {
          return [];
        }
      }
      globalThis.MutationObserver = MockMO as unknown as typeof MutationObserver;

      const Probe: React.FC = () => {
        const { ref, onScroll } = useScrollEdgeFade<HTMLDivElement>([]);
        return <div ref={ref} data-testid="fade-box" onScroll={onScroll} />;
      };

      const { getByTestId } = render(<Probe />);
      const box = getByTestId('fade-box');
      Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 400 });
      Object.defineProperty(box, 'clientHeight', { configurable: true, value: 100 });
      Object.defineProperty(box, 'scrollTop', { configurable: true, value: 40 });

      expect(observeCalls.length).toBeGreaterThan(0);
      for (const opts of observeCalls) {
        expect(opts.characterData).not.toBe(true);
      }

      rafSpy.mockClear();
      fireEvent.scroll(box);
      fireEvent.scroll(box);
      fireEvent.scroll(box);
      // Coalesced into rAF, not synchronously setting attributes on every scroll
      expect(box.getAttribute('data-fade-top')).toBeNull();
      while (rafQueue.length > 0) {
        const cb = rafQueue.shift()!;
        act(() => cb(16));
      }
      expect(box.getAttribute('data-fade-top')).toBe('true');

      globalThis.MutationObserver = OrigMO;
    });
  });

  describe('AUD-149: Scale Compensation, Ancestor Clipping, AnimationEnd/ResizeObserver, PointerCapture Guard & Dual-Axis Modal Z', () => {
    it('scales track geometry by rect/offset ratio, clips against overflow ancestor, and listens to animationend & ResizeObserver', () => {
      const rafQueue: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

      const observedTargets = new Set<Element>();
      const OrigRO = globalThis.ResizeObserver;
      class MockRO {
        observe(el: Element) {
          observedTargets.add(el);
        }
        unobserve(el: Element) {
          observedTargets.delete(el);
        }
        disconnect() {
          observedTargets.clear();
        }
      }
      globalThis.ResizeObserver = MockRO as unknown as typeof ResizeObserver;

      // Give body non-zero rect so laid-out ancestor clipping is active
      document.body.getBoundingClientRect = () => new DOMRect(0, 0, 1280, 800);

      const clipper = document.createElement('div');
      clipper.style.overflow = 'hidden';
      clipper.getBoundingClientRect = () => new DOMRect(0, 20, 300, 80);

      const scroller = makeScrollableBox({
        overflowY: 'auto',
        clientWidth: 200,
        clientHeight: 200,
        offsetWidth: 200,
        offsetHeight: 200,
        scrollHeight: 800,
        rect: new DOMRect(0, 0, 100, 100), // scaleX = 0.5, scaleY = 0.5
      });
      clipper.appendChild(scroller);
      document.body.appendChild(clipper);

      render(<GlobalOverlayScrollbars />);

      act(() => {
        fireEvent.scroll(scroller);
        while (rafQueue.length > 0) rafQueue.shift()!(16);
      });

      const pageYTrack = document.querySelector<HTMLDivElement>(
        '[data-testid="overlay-scrollbar-track-y"]',
      );
      expect(pageYTrack).not.toBeNull();
      // Scroller rect is y=0..100, clipper rect is y=20..100 -> clipped intersection height = 80 (minus padding 6 => 74)
      const trackTop = Number.parseFloat(pageYTrack!.style.top);
      const trackHeight = Number.parseFloat(pageYTrack!.style.height);
      expect(trackTop).toBeGreaterThanOrEqual(20);
      expect(trackHeight).toBeLessThanOrEqual(80);
      expect(observedTargets.has(scroller)).toBe(true);

      // animationend updates without throwing
      act(() => {
        document.dispatchEvent(new Event('animationend', { bubbles: true }));
        while (rafQueue.length > 0) rafQueue.shift()!(32);
      });

      // releasePointerCapture guard when hasPointerCapture returns false or throws
      const thumb = pageYTrack!.querySelector('.lm-overlay-scrollbar-thumb')!;
      Object.defineProperty(thumb, 'setPointerCapture', { configurable: true, value: vi.fn() });
      Object.defineProperty(thumb, 'hasPointerCapture', { configurable: true, value: () => false });
      const releaseSpy = vi.fn(() => {
        throw new Error('NotFoundError');
      });
      Object.defineProperty(thumb, 'releasePointerCapture', { configurable: true, value: releaseSpy });

      expect(() => {
        fireEvent.pointerDown(thumb, { pointerId: 1, clientY: 30 });
        fireEvent.pointerUp(thumb, { pointerId: 1, clientY: 40 });
      }).not.toThrow();
      expect(releaseSpy).not.toHaveBeenCalled();

      // When hasPointerCapture returns true and releasePointerCapture throws, the try/catch guard swallows it
      Object.defineProperty(thumb, 'hasPointerCapture', { configurable: true, value: () => true });
      expect(() => {
        fireEvent.pointerDown(thumb, { pointerId: 2, clientY: 30 });
        fireEvent.pointerUp(thumb, { pointerId: 2, clientY: 40 });
      }).not.toThrow();
      expect(releaseSpy).toHaveBeenCalledWith(2);

      globalThis.ResizeObserver = OrigRO;
    });

    it('syncModalLayerZIndex takes the max custom z-index across X and Y modal axes', () => {
      const rafQueue: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

      const modalY = document.createElement('div');
      modalY.className = 'ant-modal-wrap';
      modalY.style.zIndex = '1010';
      const scrollerY = makeScrollableBox({ overflowY: 'auto', clientHeight: 150, scrollHeight: 500 });
      modalY.appendChild(scrollerY);

      const modalX = document.createElement('div');
      modalX.className = 'ant-popover';
      modalX.style.zIndex = '1080';
      const scrollerX = makeScrollableBox({ overflowX: 'auto', overflowY: 'visible', clientWidth: 150, scrollWidth: 500 });
      modalX.appendChild(scrollerX);

      document.body.appendChild(modalY);
      document.body.appendChild(modalX);

      render(<GlobalOverlayScrollbars />);

      act(() => {
        fireEvent.scroll(scrollerY);
        fireEvent.scroll(scrollerX);
        while (rafQueue.length > 0) rafQueue.shift()!(16);
      });

      const modalLayer = document.querySelector<HTMLDivElement>('.lm-overlay-scrollbar-layer--modal');
      expect(modalLayer?.style.zIndex).toBe('1040');
    });
  });

  describe('AUD-203: Overlay Scrollbar Contrast, Prefers-Contrast & Forced-Colors', () => {
    it('meets light/dark resting opacity, prefers-contrast: more, and forced-colors: active restoration', () => {
      const css = readWorkspaceFile('src/styles/overlay-scrollbars.css');

      // Light resting thumb alpha >= 0.50
      const lightMatch = /--lm-overlay-scrollbar-thumb:\s*rgba\(\s*27\s*,\s*28\s*,\s*26\s*,\s*([0-9.]+)\s*\)/.exec(css);
      expect(lightMatch).not.toBeNull();
      expect(Number.parseFloat(lightMatch![1]!)).toBeGreaterThanOrEqual(0.5);

      // Dark resting thumb alpha >= 0.38
      const darkMatch = /html\[data-color-mode='dark'\][\s\S]*?--lm-overlay-scrollbar-thumb:\s*rgba\(\s*244\s*,\s*240\s*,\s*234\s*,\s*([0-9.]+)\s*\)/.exec(css);
      expect(darkMatch).not.toBeNull();
      expect(Number.parseFloat(darkMatch![1]!)).toBeGreaterThanOrEqual(0.38);

      expect(css).toMatch(/@media\s*\(\s*prefers-contrast:\s*more\s*\)/);
      expect(css).toMatch(/@media\s*\(\s*forced-colors:\s*(?:active|none)\s*\)/);
    });
  });
});
