import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDailyQuote } from './useAphorism';

describe('useDailyQuote', () => {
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
});
