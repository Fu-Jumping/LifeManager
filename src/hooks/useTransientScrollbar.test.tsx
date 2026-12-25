import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTransientScrollbar } from './useTransientScrollbar';

function ScrollbarHarness({ hideDelayMs = 200 }: { hideDelayMs?: number }) {
  const { handleScroll, scrollbarClassName } = useTransientScrollbar(hideDelayMs);
  return (
    <div
      data-testid="transient-scroll-box"
      className={scrollbarClassName}
      onScroll={handleScroll}
    />
  );
}

describe('useTransientScrollbar', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('T13-12: toggles is-scrolling on scroll and auto-hides without writing unused --lm-scrollbar-thumb-* inline variables', () => {
    vi.useFakeTimers();
    render(<ScrollbarHarness hideDelayMs={200} />);

    const box = screen.getByTestId('transient-scroll-box');
    expect(box).toHaveClass('transient-scrollbars');
    expect(box).not.toHaveClass('is-scrolling');

    fireEvent.scroll(box);
    expect(box).toHaveClass('transient-scrollbars', 'is-scrolling');

    const inlineStyleText = box.getAttribute('style') ?? '';
    expect(inlineStyleText).not.toContain('--lm-scrollbar-thumb-');

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(box).toHaveClass('transient-scrollbars');
    expect(box).not.toHaveClass('is-scrolling');
  });
});
