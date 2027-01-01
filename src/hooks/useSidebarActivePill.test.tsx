import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { resetSidebarActivePillCache, useSidebarActivePill } from './useSidebarActivePill';

const PillHarness: React.FC<{
  currentKey: string;
  disabled?: boolean;
  offsets?: Record<string, { top: number; height: number }>;
}> = ({ currentKey, disabled = false, offsets = {} }) => {
  const keys = ['11', '1', '7', '2'];
  const { listRef, metrics } = useSidebarActivePill(currentKey, keys.join(','), disabled);

  return (
    <div
      ref={listRef}
      data-suppress-icon-pop={metrics.suppressIconPop ? 'true' : 'false'}
      className={metrics.ready ? 'pill-ready' : 'pill-fallback'}
    >
      {metrics.ready ? (
        <span
          data-testid="active-pill"
          data-animated={metrics.animate ? 'true' : 'false'}
          style={{ height: `${metrics.height}px`, transform: `translate3d(0, ${metrics.top}px, 0)` }}
        />
      ) : null}
      {keys.map((key) => (
        <div
          key={key}
          data-sidebar-key={key}
          ref={(el) => {
            if (!el) return;
            const rect = offsets[key];
            Object.defineProperty(el, 'offsetTop', {
              configurable: true,
              value: rect?.top ?? 0,
            });
            Object.defineProperty(el, 'offsetHeight', {
              configurable: true,
              value: rect?.height ?? 0,
            });
          }}
        >
          {key}
        </div>
      ))}
    </div>
  );
};

describe('useSidebarActivePill', () => {
  beforeEach(() => {
    resetSidebarActivePillCache();
  });

  it('tracks active item offsetTop/offsetHeight and animates on subsequent navigation', () => {
    const offsets = {
      '11': { top: 0, height: 36 },
      '1': { top: 38, height: 36 },
      '7': { top: 76, height: 36 },
      '2': { top: 114, height: 36 },
    };

    const { rerender } = render(<PillHarness currentKey="1" offsets={offsets} />);
    const pill = screen.getByTestId('active-pill');
    expect(pill).toHaveStyle({ height: '36px', transform: 'translate3d(0, 38px, 0)' });
    expect(pill).toHaveAttribute('data-animated', 'false');

    rerender(<PillHarness currentKey="2" offsets={offsets} />);
    const movedPill = screen.getByTestId('active-pill');
    expect(movedPill).toHaveStyle({ height: '36px', transform: 'translate3d(0, 114px, 0)' });
    expect(movedPill).toHaveAttribute('data-animated', 'true');
  });

  it('preserves animated flag across ResizeObserver updates', () => {
    const holder: { cb: (() => void) | null } = { cb: null };
    const originalResizeObserver = globalThis.ResizeObserver;
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        holder.cb = () => cb([], this as unknown as ResizeObserver);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;

    try {
      const offsets = {
        '1': { top: 38, height: 36 },
        '2': { top: 114, height: 36 },
      };
      const { rerender } = render(<PillHarness currentKey="1" offsets={offsets} />);
      rerender(<PillHarness currentKey="2" offsets={offsets} />);
      expect(screen.getByTestId('active-pill')).toHaveAttribute('data-animated', 'true');

      act(() => {
        holder.cb?.();
      });
      expect(screen.getByTestId('active-pill')).toHaveAttribute('data-animated', 'true');
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it('hides pill cleanly when disabled (e.g. during drag reorder) or when geometry is zero', () => {
    const offsets = {
      '1': { top: 38, height: 36 },
    };

    const { rerender } = render(<PillHarness currentKey="1" offsets={offsets} />);
    expect(screen.getByTestId('active-pill')).toBeInTheDocument();

    rerender(<PillHarness currentKey="1" disabled offsets={offsets} />);
    expect(screen.queryByTestId('active-pill')).not.toBeInTheDocument();

    resetSidebarActivePillCache();
    rerender(<PillHarness currentKey="1" offsets={{ '1': { top: 0, height: 0 } }} />);
    expect(screen.queryByTestId('active-pill')).not.toBeInTheDocument();
  });

  it('suppresses icon pop on initial mount and remount with same key, and enables it on navigation', () => {
    const offsets = {
      '1': { top: 38, height: 36 },
      '7': { top: 76, height: 36 },
    };

    const { unmount, container, rerender } = render(<PillHarness currentKey="1" offsets={offsets} />);
    expect(container.firstElementChild).toHaveAttribute('data-suppress-icon-pop', 'true');

    // Simulate Static -> Dnd swap on hover with the same active key
    unmount();
    const swapped = render(<PillHarness currentKey="1" offsets={offsets} />);
    expect(swapped.container.firstElementChild).toHaveAttribute('data-suppress-icon-pop', 'true');

    // Actual navigation enables icon pop
    swapped.rerender(<PillHarness currentKey="7" offsets={offsets} />);
    expect(swapped.container.firstElementChild).toHaveAttribute('data-suppress-icon-pop', 'false');
    void rerender;
  });
});
