import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDailyQuote } from './useAphorism';

describe('useDailyQuote', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('STAT-16: computes deterministic quote seed from the provided target calendar date', () => {
    const first = renderHook(({ date }) => useDailyQuote(date), {
      initialProps: { date: '2026-03-18' },
    });
    const same = renderHook(({ date }) => useDailyQuote(date), {
      initialProps: { date: '2026-03-18' },
    });
    const different = renderHook(({ date }) => useDailyQuote(date), {
      initialProps: { date: '2026-03-19' },
    });

    expect(first.result.current).toBeTruthy();
    expect(first.result.current).toBe(same.result.current);
    expect(first.result.current).not.toBe(different.result.current);

    first.rerender({ date: '2026-03-19' });
    expect(first.result.current).toBe(different.result.current);
  });

  it('falls back to today seed when targetDate is omitted or invalid', () => {
    const omitted = renderHook(() => useDailyQuote());
    const invalid = renderHook(() => useDailyQuote('2026-02-31'));

    expect(omitted.result.current).toBeTruthy();
    expect(invalid.result.current).toBe(omitted.result.current);
  });

  it('aligns automatic daily quote seed with dayStartHour and power resume (TM-70)', () => {
    let powerResumeHandler: (() => void) | undefined;
    const originalElectronAPI = window.electronAPI;
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        ...(originalElectronAPI ?? {}),
        onPowerResume: vi.fn((cb: () => void) => {
          powerResumeHandler = cb;
          return () => undefined;
        }),
      },
    });
    try {
      vi.setSystemTime(new Date(2026, 3, 11, 2, 0, 0, 0));
      const yesterdayQuote = renderHook(() => useDailyQuote('2026-04-10')).result.current;
      const tomorrowQuote = renderHook(() => useDailyQuote('2026-04-11')).result.current;

      const { result } = renderHook(() => useDailyQuote(undefined, 4));
      expect(result.current).toBe(yesterdayQuote);

      vi.setSystemTime(new Date(2026, 3, 11, 4, 5, 0, 0));
      act(() => {
        powerResumeHandler?.();
      });
      expect(result.current).toBe(tomorrowQuote);
    } finally {
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: originalElectronAPI,
      });
    }
  });
});
