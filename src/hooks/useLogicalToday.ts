import { useEffect, useRef, useState } from 'react';
import { formatLogicalDate, normalizeDayStartHour } from '../utils/logicalDate';

const MAX_TIMEOUT_MS = 2_147_483_647;
const MIN_TIMEOUT_MS = 1_000;
const BOUNDARY_GUARD_MS = 50;

export interface UseLogicalTodayOptions {
  enabled?: boolean;
  onBeforeDateChange?: (prevDate: string, nextDate: string) => void | Promise<void>;
}

function computeMsUntilNextBoundary(now: Date, dayStartHour: number): number {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const boundary = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    normalizedHour,
    0,
    0,
    0,
  );
  if (boundary.getTime() <= now.getTime()) {
    boundary.setDate(boundary.getDate() + 1);
  }
  const rawDelay = boundary.getTime() - now.getTime() + BOUNDARY_GUARD_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, rawDelay));
}

export function useLogicalToday(
  dayStartHour = 0,
  options?: UseLogicalTodayOptions,
): string {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const enabled = options?.enabled !== false;
  const onBeforeDateChangeRef = useRef(options?.onBeforeDateChange);
  useEffect(() => {
    onBeforeDateChangeRef.current = options?.onBeforeDateChange;
  }, [options?.onBeforeDateChange]);

  const [state, setState] = useState<{ hour: number; date: string }>(() => ({
    hour: normalizedHour,
    date: formatLogicalDate(undefined, normalizedHour),
  }));
  const logicalToday = state.date;
  const lastHourRef = useRef<number>(normalizedHour);
  const committedDateRef = useRef<string>(logicalToday);
  const inFlightTargetRef = useRef<string | null>(null);
  const inFlightTokenRef = useRef<number>(0);

  // 换日时间口径变更时在渲染期同步派生当天日期，避免滞后一帧导致首载误建幽灵日记。
  const hourChanged = state.hour !== normalizedHour;
  const derivedToday = hourChanged
    ? formatLogicalDate(undefined, normalizedHour)
    : logicalToday;

  useEffect(() => {
    if (lastHourRef.current !== normalizedHour) {
      lastHourRef.current = normalizedHour;
      const next = formatLogicalDate(undefined, normalizedHour);
      inFlightTokenRef.current += 1;
      inFlightTargetRef.current = null;
      committedDateRef.current = next;
      setState((prev) => (prev.hour === normalizedHour && prev.date === next ? prev : { hour: normalizedHour, date: next }));
    }

    if (!enabled) {
      return undefined;
    }

    let disposed = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let effectActiveToken: number | null = null;

    const clearScheduled = () => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
    };

    const commitNextDate = (next: string) => {
      inFlightTargetRef.current = null;
      committedDateRef.current = next;
      setState((prev) => (prev.hour === normalizedHour && prev.date === next ? prev : { hour: normalizedHour, date: next }));
    };

    const syncLogicalToday = (): boolean => {
      const next = formatLogicalDate(undefined, normalizedHour);
      const prev = committedDateRef.current;
      if (prev === next) {
        inFlightTargetRef.current = null;
        return false;
      }
      if (inFlightTargetRef.current === next) {
        return false;
      }
      const token = inFlightTokenRef.current + 1;
      inFlightTokenRef.current = token;
      effectActiveToken = token;
      inFlightTargetRef.current = next;
      const hourAtStart = normalizedHour;

      let maybePromise: void | Promise<void>;
      try {
        maybePromise = onBeforeDateChangeRef.current?.(prev, next);
      } catch (error) {
        console.error('useLogicalToday onBeforeDateChange failed:', error);
        if (!disposed && inFlightTokenRef.current === token && hourAtStart === lastHourRef.current) {
          commitNextDate(next);
        }
        return true;
      }
      if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
        void (maybePromise as Promise<void>)
          .catch((error) => {
            console.error('useLogicalToday onBeforeDateChange failed:', error);
          })
          .finally(() => {
            if (
              !disposed
              && inFlightTokenRef.current === token
              && hourAtStart === lastHourRef.current
              && inFlightTargetRef.current === next
            ) {
              commitNextDate(next);
            }
          });
      } else {
        commitNextDate(next);
      }
      return true;
    };

    const scheduleNext = () => {
      clearScheduled();
      const delay = computeMsUntilNextBoundary(new Date(), normalizedHour);
      timerId = setTimeout(() => {
        syncLogicalToday();
        scheduleNext();
      }, delay);
    };

    const handleFocus = () => {
      syncLogicalToday();
      scheduleNext();
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncLogicalToday();
        scheduleNext();
      }
    };

    syncLogicalToday();
    scheduleNext();

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    const unsubscribePowerResume =
      typeof window !== 'undefined'
        ? window.electronAPI?.onPowerResume?.(() => {
            syncLogicalToday();
            scheduleNext();
          })
        : undefined;
    // 兜底每分钟校验一次墙钟时间，避免系统休眠/唤醒事件缺失时日期停留在昨天。
    const driftIntervalId = setInterval(() => {
      if (syncLogicalToday()) {
        scheduleNext();
      }
    }, 60_000);

    return () => {
      disposed = true;
      if (effectActiveToken !== null && inFlightTokenRef.current === effectActiveToken) {
        inFlightTargetRef.current = null;
      }
      clearScheduled();
      clearInterval(driftIntervalId);
      unsubscribePowerResume?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [normalizedHour, enabled]);

  return derivedToday;
}
