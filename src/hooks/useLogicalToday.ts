import { useEffect, useState } from 'react';
import { formatLogicalDate, normalizeDayStartHour } from '../utils/logicalDate';

const MAX_TIMEOUT_MS = 2_147_483_647;
const MIN_TIMEOUT_MS = 1_000;
const BOUNDARY_GUARD_MS = 50;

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

export function useLogicalToday(dayStartHour = 0): string {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const [logicalToday, setLogicalToday] = useState<string>(() =>
    formatLogicalDate(undefined, normalizedHour),
  );

  useEffect(() => {
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const clearScheduled = () => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
    };

    const syncLogicalToday = () => {
      const next = formatLogicalDate(undefined, normalizedHour);
      setLogicalToday((prev) => (prev === next ? prev : next));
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

    return () => {
      clearScheduled();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [normalizedHour]);

  return logicalToday;
}
