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

  it('invokes onBeforeDateChange on boundary rollover and power resume', () => {
    let powerResumeHandler: (() => void) | undefined;
    const unsubscribeMock = vi.fn();
    const originalElectronAPI = window.electronAPI;
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        ...(originalElectronAPI ?? {}),
        onPowerResume: vi.fn((cb: () => void) => {
          powerResumeHandler = cb;
          return unsubscribeMock;
        }),
      },
    });

    try {
      vi.setSystemTime(new Date(2026, 3, 11, 3, 59, 55, 0));
      const onBeforeDateChange = vi.fn();
      const { result, unmount } = renderHook(() =>
        useLogicalToday(4, { onBeforeDateChange }),
      );

      expect(result.current).toBe('2026-04-10');
      expect(onBeforeDateChange).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(6_000);
      });

      expect(result.current).toBe('2026-04-11');
      expect(onBeforeDateChange).toHaveBeenCalledTimes(1);
      expect(onBeforeDateChange).toHaveBeenCalledWith('2026-04-10', '2026-04-11');

      vi.setSystemTime(new Date(2026, 3, 12, 5, 0, 0, 0));
      act(() => {
        powerResumeHandler?.();
      });

      expect(result.current).toBe('2026-04-12');
      expect(onBeforeDateChange).toHaveBeenCalledTimes(2);
      expect(onBeforeDateChange).toHaveBeenLastCalledWith('2026-04-11', '2026-04-12');

      unmount();
      expect(unsubscribeMock).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: originalElectronAPI,
      });
    }
  });

  it('pauses timers and listeners when enabled is false and catches up when re-enabled', () => {
    vi.setSystemTime(new Date(2026, 3, 11, 3, 59, 55, 0));
    const onBeforeDateChange = vi.fn();

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useLogicalToday(4, { enabled, onBeforeDateChange }),
      { initialProps: { enabled: false } },
    );

    expect(result.current).toBe('2026-04-10');

    act(() => {
      vi.advanceTimersByTime(120_000);
      window.dispatchEvent(new Event('focus'));
    });

    expect(result.current).toBe('2026-04-10');
    expect(onBeforeDateChange).not.toHaveBeenCalled();

    rerender({ enabled: true });

    expect(result.current).toBe('2026-04-11');
    expect(onBeforeDateChange).toHaveBeenCalledTimes(1);
    expect(onBeforeDateChange).toHaveBeenCalledWith('2026-04-10', '2026-04-11');
  });

  it('derives new logical date synchronously on dayStartHour change without invoking onBeforeDateChange (TM-03)', () => {
    vi.setSystemTime(new Date(2026, 2, 8, 1, 30, 0, 0));
    const onBeforeDateChange = vi.fn();
    const seen: string[] = [];

    const { result, rerender } = renderHook(
      ({ hour }: { hour: number }) => {
        const today = useLogicalToday(hour, { onBeforeDateChange });
        seen.push(today);
        return today;
      },
      { initialProps: { hour: 0 } },
    );

    expect(result.current).toBe('2026-03-08');
    seen.length = 0;

    rerender({ hour: 4 });

    expect(seen[0]).toBe('2026-03-07');
    expect(result.current).toBe('2026-03-07');
    expect(onBeforeDateChange).not.toHaveBeenCalled();
  });

  it('recovers when effect restarts while async onBeforeDateChange is pending (TM-32)', async () => {
    vi.setSystemTime(new Date(2026, 3, 11, 3, 59, 55, 0));
    const resolvers: Array<() => void> = [];
    const onBeforeDateChange = vi.fn(
      () => new Promise<void>((resolve) => {
        resolvers.push(resolve);
      }),
    );

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useLogicalToday(4, { enabled, onBeforeDateChange }),
      { initialProps: { enabled: true } },
    );

    expect(result.current).toBe('2026-04-10');

    act(() => {
      vi.advanceTimersByTime(6_000);
    });
    expect(onBeforeDateChange).toHaveBeenCalledTimes(1);
    expect(result.current).toBe('2026-04-10');

    // Effect restarts before first async promise resolves
    rerender({ enabled: false });
    rerender({ enabled: true });
    expect(onBeforeDateChange).toHaveBeenCalledTimes(2);

    // Resolve stale first promise: must not lock or prematurely finish
    await act(async () => {
      resolvers[0]?.();
      await Promise.resolve();
    });
    expect(result.current).toBe('2026-04-10');

    // Resolve latest promise: commits new logical date cleanly
    await act(async () => {
      resolvers[1]?.();
      await Promise.resolve();
    });
    expect(result.current).toBe('2026-04-11');
  });
});
