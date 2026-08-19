import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STARTUP_TRACE_QUERY_KEY,
  getStartupTraceDurationMs,
  getStartupTraceMarks,
  isStartupTraceEnabled,
  markStartupTrace,
} from './startupTrace';

describe('startupTrace', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    performance.clearMarks();
    performance.clearMeasures();
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  it('emits renderer startup marks in dev mode without a query override', () => {
    const markSpy = vi.spyOn(performance, 'mark');
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    markStartupTrace('lm:renderer:entry-start');

    expect(markSpy).toHaveBeenCalledWith('lm:renderer:entry-start');
    expect(logSpy).toHaveBeenCalledWith(
      '[startup-trace] lm:renderer:entry-start',
      expect.any(Number),
      '',
    );
  });

  it('honours the lmStartupTrace=0 query override', () => {
    window.history.pushState({}, '', `/?${STARTUP_TRACE_QUERY_KEY}=0`);
    const markSpy = vi.spyOn(performance, 'mark');

    expect(isStartupTraceEnabled()).toBe(false);
    markStartupTrace('lm:renderer:entry-start');

    expect(markSpy).not.toHaveBeenCalled();
  });

  it('enables explicit production tracing through the query flag', () => {
    window.history.pushState({}, '', `/?${STARTUP_TRACE_QUERY_KEY}=1`);
    const markSpy = vi.spyOn(performance, 'mark');

    markStartupTrace('lm:renderer:app-import-start');

    expect(markSpy).toHaveBeenCalledWith('lm:renderer:app-import-start');
  });

  it('measures between two recorded startup marks and reads only lm marks', () => {
    window.history.pushState({}, '', `/?${STARTUP_TRACE_QUERY_KEY}=1`);
    performance.mark('other-mark');
    performance.mark('lm:renderer:app-import-start');
    performance.mark('lm:renderer:app-import-ready');

    const duration = getStartupTraceDurationMs('lm:renderer:app-import-start', 'lm:renderer:app-import-ready');

    expect(duration).toBeGreaterThanOrEqual(0);
    expect(getStartupTraceMarks().map((entry) => entry.name)).toEqual([
      'lm:renderer:app-import-start',
      'lm:renderer:app-import-ready',
    ]);
  });
});
