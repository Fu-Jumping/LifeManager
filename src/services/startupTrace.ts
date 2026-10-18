import { isDevRuntime } from './devEnv';

export const STARTUP_TRACE_QUERY_KEY = 'lmStartupTrace';

export type StartupTraceMark =
  | 'lm:renderer:entry-start'
  | 'lm:renderer:data-prewarm-start'
  | 'lm:renderer:data-prewarm-ready'
  | 'lm:renderer:app-import-start'
  | 'lm:renderer:app-import-ready'
  | 'lm:renderer:react-commit'
  | 'lm:renderer:splash-full-visible'
  | 'lm:renderer:splash-exit-start'
  | 'lm:renderer:splash-exit-end';

const getTraceOverride = (): '0' | '1' | null => {
  if (typeof window === 'undefined') {
    return null;
  }

  const value = new URLSearchParams(window.location.search).get(STARTUP_TRACE_QUERY_KEY);
  if (value === '0') return '0';
  if (value === '1') return '1';
  return null;
};

const getWindowTraceFlag = (): boolean => (
  typeof window !== 'undefined'
  && Boolean((window as typeof window & { __LM_STARTUP_TRACE__?: boolean }).__LM_STARTUP_TRACE__)
);

export const isStartupTraceEnabled = (): boolean => {
  const override = getTraceOverride();
  if (override === '0') return false;
  if (override === '1') return true;

  return isDevRuntime() || getWindowTraceFlag();
};

export const markStartupTrace = (
  mark: StartupTraceMark,
  detail?: Record<string, unknown>,
): void => {
  if (!isStartupTraceEnabled()) return;

  const startedAt = performance.now();
  try {
    if (detail) {
      performance.mark(mark, { detail });
    } else {
      performance.mark(mark);
    }
  } catch {
    // Some test / browser implementations do not support mark options.
  }

  console.info(`[startup-trace] ${mark}`, Math.round(startedAt * 10) / 10, detail ?? '');
};

export const getStartupTraceDurationMs = (start: StartupTraceMark, end: StartupTraceMark): number | null => {
  if (!isStartupTraceEnabled()) return null;

  try {
    return performance.measure(`measure:${start}->${end}`, start, end).duration;
  } catch {
    return null;
  }
};

export const getStartupTraceMarks = (): PerformanceEntry[] => {
  if (!isStartupTraceEnabled()) return [];

  try {
    return performance.getEntriesByType('mark').filter((entry) => entry.name.startsWith('lm:'));
  } catch {
    return [];
  }
};
