import { describe, it, expect } from 'vitest';
import { computeFocusTimerState } from './focusTimer';

describe('computeFocusTimerState', () => {
  it('computes stopwatch time from elapsedMs', () => {
    expect(computeFocusTimerState({ mode: 'stopwatch', initialTimeSeconds: 0, elapsedMs: 0 })).toEqual({ elapsedSeconds: 0, timeSeconds: 0 });
    expect(computeFocusTimerState({ mode: 'stopwatch', initialTimeSeconds: 0, elapsedMs: 999 })).toEqual({ elapsedSeconds: 0, timeSeconds: 0 });
    expect(computeFocusTimerState({ mode: 'stopwatch', initialTimeSeconds: 0, elapsedMs: 1000 })).toEqual({ elapsedSeconds: 1, timeSeconds: 1 });
    expect(computeFocusTimerState({ mode: 'stopwatch', initialTimeSeconds: 0, elapsedMs: 61_000 })).toEqual({ elapsedSeconds: 61, timeSeconds: 61 });
  });

  it('computes countdown remaining time from elapsedMs', () => {
    expect(computeFocusTimerState({ mode: 'pomodoro', initialTimeSeconds: 1500, elapsedMs: 0 })).toEqual({ elapsedSeconds: 0, timeSeconds: 1500 });
    expect(computeFocusTimerState({ mode: 'pomodoro', initialTimeSeconds: 1500, elapsedMs: 30_000 })).toEqual({ elapsedSeconds: 30, timeSeconds: 1470 });
    expect(computeFocusTimerState({ mode: 'custom', initialTimeSeconds: 10, elapsedMs: 9_000 })).toEqual({ elapsedSeconds: 9, timeSeconds: 1 });
    expect(computeFocusTimerState({ mode: 'custom', initialTimeSeconds: 10, elapsedMs: 10_000 })).toEqual({ elapsedSeconds: 10, timeSeconds: 0 });
    expect(computeFocusTimerState({ mode: 'custom', initialTimeSeconds: 10, elapsedMs: 600_000 })).toEqual({ elapsedSeconds: 600, timeSeconds: 0 });
  });
});
