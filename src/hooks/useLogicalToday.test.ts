import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLogicalToday } from './useLogicalToday';

describe('useLogicalToday', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns logical date before and after dayStartHour boundary via timer', () => {
    vi.setSystemTime(new Date(2026, 3, 11, 3, 59, 50, 0));
    const { result } = renderHook(() => useLogicalToday(4));

    expect(result.current).toBe('2026-04-10');

    act(() => {
      vi.advanceTimersByTime(11_000);
    });

    expect(result.current).toBe('2026-04-11');
  });

  it('refreshes logical today on window focus and document visibilitychange', () => {
    vi.setSystemTime(new Date(2026, 3, 11, 2, 0, 0, 0));
    const { result } = renderHook(() => useLogicalToday(4));
    expect(result.current).toBe('2026-04-10');

    vi.setSystemTime(new Date(2026, 3, 11, 4, 5, 0, 0));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(result.current).toBe('2026-04-11');

    vi.setSystemTime(new Date(2026, 3, 12, 4, 5, 0, 0));
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe('2026-04-12');
  });
});
