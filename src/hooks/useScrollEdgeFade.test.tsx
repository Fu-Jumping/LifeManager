import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useScrollEdgeFade } from './useScrollEdgeFade';

describe('useScrollEdgeFade conditional mount lifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('attaches observers and scroll listeners when the target mounts conditionally and detaches on unmount', () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const observedTargets = new Set<Element>();
    const disconnectSpy = vi.fn(() => {
      observedTargets.clear();
    });
    const OrigRO = globalThis.ResizeObserver;
    const OrigMO = globalThis.MutationObserver;

    class MockRO {
      observe(el: Element) {
        observedTargets.add(el);
      }
      unobserve(el: Element) {
        observedTargets.delete(el);
      }
      disconnect() {
        disconnectSpy();
      }
    }

    const moDisconnectSpy = vi.fn();
    class MockMO {
      observe() {}
      disconnect() {
        moDisconnectSpy();
      }
      takeRecords() {
        return [];
      }
    }

    globalThis.ResizeObserver = MockRO as unknown as typeof ResizeObserver;
    globalThis.MutationObserver = MockMO as unknown as typeof MutationObserver;

    try {
      const ConditionalProbe: React.FC<{ show: boolean }> = ({ show }) => {
        const { ref } = useScrollEdgeFade<HTMLDivElement>([show]);
        if (!show) {
          return <div data-testid="empty-state">暂无任务</div>;
        }
        return <div ref={ref} data-testid="scroll-list">列表内容</div>;
      };

      const { rerender, getByTestId } = render(<ConditionalProbe show={false} />);
      expect(observedTargets.size).toBe(0);

      // Conditional mount: ref.current transitions from null -> HTMLElement
      rerender(<ConditionalProbe show />);
      const box = getByTestId('scroll-list');
      expect(observedTargets.has(box)).toBe(true);
      expect(box.classList.contains('lm-scroll-fade-y')).toBe(true);

      Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 400 });
      Object.defineProperty(box, 'clientHeight', { configurable: true, value: 120 });
      Object.defineProperty(box, 'scrollTop', { configurable: true, value: 48 });

      // Native scroll listener attached by hook (no React onScroll prop passed) must trigger rAF sync
      fireEvent.scroll(box);
      while (rafQueue.length > 0) {
        const cb = rafQueue.shift()!;
        act(() => cb(16));
      }
      expect(box.getAttribute('data-fade-top')).toBe('true');
      expect(box.getAttribute('data-fade-bottom')).toBe('true');

      // Conditional unmount: observers detach cleanly
      rerender(<ConditionalProbe show={false} />);
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
      expect(moDisconnectSpy).toHaveBeenCalledTimes(1);
      expect(observedTargets.size).toBe(0);
    } finally {
      globalThis.ResizeObserver = OrigRO;
      globalThis.MutationObserver = OrigMO;
    }
  });
});
