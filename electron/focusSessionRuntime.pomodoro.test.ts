// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFocusSessionRuntime, resolveNextCycleState } from './focusSessionRuntime';
import {
  DEFAULT_POMODORO_SETTINGS,
  normalizePomodoroSettings,
} from '../src/shared/pomodoroSettings';
import type { PomodoroSettings } from '../src/types';

const makeConfig = (overrides: Partial<PomodoroSettings> = {}): PomodoroSettings =>
  normalizePomodoroSettings({ ...DEFAULT_POMODORO_SETTINGS, ...overrides });

const createRuntime = () => {
  const addFocusSession = vi.fn(async () => {});
  const emitSnapshot = vi.fn();
  const runtime = createFocusSessionRuntime({
    addFocusSession,
    emitSnapshot,
    now: () => Date.now(),
    setInterval: global.setInterval,
    clearInterval: global.clearInterval,
  });

  return { runtime, addFocusSession, emitSnapshot };
};

const startPomodoro = async (
  runtime: ReturnType<typeof createRuntime>['runtime'],
  cycle: PomodoroSettings,
  focusSeconds = 60,
) => runtime.start({
  mode: 'pomodoro',
  customMinutes: Math.max(1, Math.round(focusSeconds / 60)),
  initialTimeSeconds: focusSeconds,
  selection: { type: 'custom', label: '写计划' },
  soundsEnabled: true,
  cycle,
});

describe('focus session runtime - pomodoro cycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-04T09:00:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves focus -> short break -> focus and only persists focus phases', async () => {
    const { runtime, addFocusSession, emitSnapshot } = createRuntime();
    await startPomodoro(runtime, makeConfig({
      rounds: 2, sets: 1, shortBreakMinutes: 1, longBreakMinutes: 0,
    }));

    expect(runtime.getSnapshot().cycle).toMatchObject({
      phase: 'focus', roundInSet: 1, setIndex: 1, plannedFocusRounds: 2,
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-11-04', startTime: '09:00', duration: 1, tag: '写计划',
    }));
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'running',
      statusLabel: '休息中',
      displayTime: '01:00',
      lastEvent: 'phase-changed',
    });
    expect(runtime.getSnapshot().cycle?.phase).toBe('shortBreak');
    expect(emitSnapshot).not.toHaveBeenCalledWith(
      expect.objectContaining({ lastEvent: 'completed' }),
    );

    await vi.advanceTimersByTimeAsync(60_000);
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(runtime.getSnapshot().cycle).toMatchObject({
      phase: 'focus', roundInSet: 2, completedFocusRounds: 1,
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'completed',
      lastEvent: 'completed',
    });
    expect(addFocusSession).toHaveBeenCalledTimes(2);
    expect(emitSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ lastEvent: 'completed' }),
    );
  });

  it('enters a long break at the end of a set and starts the next set', async () => {
    const { runtime, addFocusSession } = createRuntime();
    await startPomodoro(runtime, makeConfig({
      rounds: 2, sets: 2, shortBreakMinutes: 1, longBreakMinutes: 1,
    }));

    await vi.advanceTimersByTimeAsync(61_000);
    expect(runtime.getSnapshot().cycle?.phase).toBe('shortBreak');
    await vi.advanceTimersByTimeAsync(61_000);
    expect(runtime.getSnapshot().cycle?.roundInSet).toBe(2);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(runtime.getSnapshot().cycle).toMatchObject({
      phase: 'longBreak', setIndex: 1, completedFocusRounds: 2,
    });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(runtime.getSnapshot().cycle).toMatchObject({
      phase: 'focus', setIndex: 2, roundInSet: 1,
    });
    expect(addFocusSession).toHaveBeenCalledTimes(2);
  });

  it('pauses at each phase boundary when autoStartNext is disabled', async () => {
    const { runtime, addFocusSession } = createRuntime();
    await startPomodoro(runtime, makeConfig({
      rounds: 2, sets: 1, shortBreakMinutes: 1, longBreakMinutes: 0,
      autoStartNext: false,
    }));

    await vi.advanceTimersByTimeAsync(61_000);
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'paused',
      lastEvent: 'phase-changed',
    });
    expect(runtime.getSnapshot().cycle?.phase).toBe('shortBreak');
    expect(addFocusSession).toHaveBeenCalledTimes(1);

    runtime.resume();
    expect(runtime.getSnapshot().status).toBe('running');
    expect(runtime.getSnapshot().startedTime).toBe('09:01');

    await vi.advanceTimersByTimeAsync(61_000);
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'paused',
      lastEvent: 'phase-changed',
    });
    expect(runtime.getSnapshot().cycle?.roundInSet).toBe(2);
  });

  it('keeps cycling when sets is 0 until the user stops it', async () => {
    const { runtime, addFocusSession } = createRuntime();
    await startPomodoro(runtime, makeConfig({
      rounds: 1, sets: 0, shortBreakMinutes: 1, longBreakMinutes: 0,
    }));

    for (let index = 0; index < 3; index += 1) {
      await vi.advanceTimersByTimeAsync(61_000);
      expect(runtime.getSnapshot().status).toBe('running');
    }
    expect(addFocusSession).toHaveBeenCalledTimes(3);
    expect(runtime.getSnapshot().cycle?.plannedFocusRounds).toBe(0);

    await runtime.stop({ save: true });
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'idle', lastEvent: 'stopped',
    });
    expect(runtime.getSnapshot().cycle).toBeNull();
    expect(addFocusSession).toHaveBeenCalledTimes(3);
  });

  it('does not persist an extra record when stopped during a break', async () => {
    const { runtime, addFocusSession } = createRuntime();
    await startPomodoro(runtime, makeConfig({
      rounds: 3, sets: 1, shortBreakMinutes: 5, longBreakMinutes: 0,
    }));

    await vi.advanceTimersByTimeAsync(61_000);
    expect(runtime.getSnapshot().cycle?.phase).toBe('shortBreak');
    expect(addFocusSession).toHaveBeenCalledTimes(1);

    await runtime.stop({ save: true });
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(runtime.getSnapshot().status).toBe('idle');
  });

  it('keeps the legacy single-countdown behavior when cycle is disabled', async () => {
    const { runtime, addFocusSession } = createRuntime();
    await startPomodoro(runtime, makeConfig({ enabled: false }));

    expect(runtime.getSnapshot().cycle).toBeNull();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'completed',
      statusLabel: '已完成',
      modeStatusLabel: '番茄钟 · 已完成',
      displayTime: '01:00',
    });
    expect(addFocusSession).toHaveBeenCalledTimes(1);
  });

  it('does not change custom countdown or stopwatch semantics', async () => {
    const { runtime, addFocusSession } = createRuntime();
    await runtime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '自定义' },
      soundsEnabled: true,
      cycle: makeConfig(),
    });

    expect(runtime.getSnapshot().cycle).toBeNull();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'completed', modeStatusLabel: '自定义倒计时 · 已完成',
    });
    expect(addFocusSession).toHaveBeenCalledTimes(1);
  });

  it('exposes a pure next-phase resolver with a terminal null result', () => {
    const config = makeConfig({ rounds: 4, sets: 1, shortBreakMinutes: 5, longBreakMinutes: 15 });
    const first = {
      phase: 'focus' as const,
      roundInSet: 4,
      setIndex: 1,
      roundsPerSet: 4,
      totalSets: 1,
      completedFocusRounds: 3,
      plannedFocusRounds: 4,
    };

    expect(resolveNextCycleState(first, config)).toBeNull();
    const shortBreak = resolveNextCycleState({
      ...first,
      roundInSet: 1,
      completedFocusRounds: 0,
    }, config);
    expect(shortBreak).toMatchObject({ phase: 'shortBreak', completedFocusRounds: 1 });
  });

  it('does not enter the next phase when stop is called during async finishCountdown persistence', async () => {
    let resolvePersist!: () => void;
    const addFocusSession = vi.fn(
      () => new Promise<void>((resolve) => {
        resolvePersist = resolve;
      }),
    );
    const emitSnapshot = vi.fn();
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      emitSnapshot,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await startPomodoro(runtime, makeConfig({
      rounds: 2,
      sets: 1,
      shortBreakMinutes: 1,
      longBreakMinutes: 0,
      autoStartNext: true,
    }));

    // Trigger finishCountdown at 60s; it starts awaiting addFocusSession.
    vi.advanceTimersByTime(60_000);
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(runtime.getSnapshot().status).not.toBe('running');

    // User stops while persistence is still pending.
    const stopPromise = runtime.stop({ save: true });
    resolvePersist();
    await stopPromise;
    await Promise.resolve();

    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'idle',
      isActive: false,
      lastEvent: 'stopped',
    });
    expect(runtime.getSnapshot().cycle).toBeNull();
    expect(emitSnapshot).not.toHaveBeenCalledWith(
      expect.objectContaining({ lastEvent: 'phase-changed' }),
    );
  });

  it('enters the next phase paused (without deadlocking at 00:00) when pause is called during async finishCountdown persistence (FOC-06)', async () => {
    let resolvePersist!: () => void;
    const addFocusSession = vi.fn(
      () => new Promise<void>((resolve) => {
        resolvePersist = resolve;
      }),
    );
    const emitSnapshot = vi.fn();
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      emitSnapshot,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await startPomodoro(runtime, makeConfig({
      rounds: 2,
      sets: 1,
      shortBreakMinutes: 1,
      longBreakMinutes: 0,
      autoStartNext: true,
    }));

    vi.advanceTimersByTime(60_000);
    expect(addFocusSession).toHaveBeenCalledTimes(1);

    const pausedSnapshot = runtime.pause();
    expect(pausedSnapshot.status).toBe('paused');

    resolvePersist();
    for (let i = 0; i < 5; i += 1) {
      await Promise.resolve();
    }

    expect(runtime.getSnapshot()).toMatchObject({
      status: 'paused',
      displayTime: '01:00',
      lastEvent: 'phase-changed',
      cycle: { phase: 'shortBreak' },
      cumulativeFocusMs: 60_000,
    });

    // 继续运行应正常进入短休息倒计时，而非卡死在 00:00
    runtime.resume();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'running',
      displayTime: '00:50',
      cycle: { phase: 'shortBreak' },
      cumulativeFocusMs: 60_000,
    });
  });

  it('accumulates cumulativeFocusMs across pomodoro rounds, preserves during breaks, and resets on stop/completion (D-12)', async () => {
    const { runtime } = createRuntime();
    await startPomodoro(runtime, makeConfig({
      rounds: 2, sets: 1, shortBreakMinutes: 1, longBreakMinutes: 0,
    }), 60);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(runtime.getSnapshot().cumulativeFocusMs).toBe(30_000);

    // 进入短休息时保留第一轮 60s 累计专注时长
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runtime.getSnapshot().cycle?.phase).toBe('shortBreak');
    expect(runtime.getSnapshot().cumulativeFocusMs).toBe(60_000);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(runtime.getSnapshot().cumulativeFocusMs).toBe(60_000);

    // 进入第 2 轮专注后持续累加
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runtime.getSnapshot().cycle?.phase).toBe('focus');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(runtime.getSnapshot().cumulativeFocusMs).toBe(80_000);

    // 手动停止整场归零
    await runtime.stop({ save: true });
    expect(runtime.getSnapshot().cumulativeFocusMs).toBe(0);
  });

  it('CALFOC-7: suppresses celebratory phase-changed callback, alerts onPersistError, and queues payload when cycle persistence fails', async () => {
    const addFocusSession = vi.fn()
      .mockRejectedValueOnce(new Error('SQLITE_BUSY'))
      .mockResolvedValueOnce(undefined);
    const onPhaseChanged = vi.fn();
    const onPersistError = vi.fn();
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      onPhaseChanged,
      onPersistError,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await startPomodoro(runtime, makeConfig({
      rounds: 2,
      sets: 1,
      shortBreakMinutes: 1,
      longBreakMinutes: 0,
      autoStartNext: true,
    }));

    await vi.advanceTimersByTimeAsync(61_000);

    expect(onPhaseChanged).not.toHaveBeenCalled();
    expect(onPersistError).toHaveBeenCalledTimes(1);
    expect(runtime.getSnapshot().status).toBe('paused');
    expect(runtime.getSnapshot().cycle?.phase).toBe('shortBreak');
    expect(runtime.getPendingPersistenceCount()).toBe(1);

    await expect(runtime.flushPendingPersistence()).resolves.toBe(1);
    expect(runtime.getPendingPersistenceCount()).toBe(0);
    runtime.dispose();
  });

  it('FOC-1: cycle stop({ save: true }) racing with failing finishCountdown retries without duplicating or dropping the focus round', async () => {
    let rejectFirst!: (err: Error) => void;
    const addFocusSession = vi.fn()
      .mockImplementationOnce(
        () => new Promise<void>((_resolve, reject) => {
          rejectFirst = reject;
        }),
      )
      .mockResolvedValueOnce(undefined);

    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await startPomodoro(runtime, makeConfig({
      rounds: 2,
      sets: 1,
      shortBreakMinutes: 1,
      longBreakMinutes: 0,
      autoStartNext: true,
    }));

    vi.advanceTimersByTime(60_000);
    expect(addFocusSession).toHaveBeenCalledTimes(1);

    const stopPromise = runtime.stop({ save: true });
    rejectFirst(new Error('SQLITE_BUSY'));
    const stopped = await stopPromise;

    // Retried once via stop({ save: true }) without queuing a duplicate into pendingPersistFailures
    expect(addFocusSession).toHaveBeenCalledTimes(2);
    expect(runtime.getPendingPersistenceCount()).toBe(0);
    expect(stopped.status).toBe('idle');
    expect(stopped.lastStopSaved).toBe(true);
    expect(stopped.cycle).toBeNull();
    runtime.dispose();
  });

  it('A-21: skipBreak jumps from shortBreak directly into the next focus round without writing focusLogs', async () => {
    const onPhaseChanged = vi.fn();
    const addFocusSession = vi.fn(async () => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      onPhaseChanged,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await startPomodoro(runtime, makeConfig({
      rounds: 2, sets: 1, shortBreakMinutes: 5, longBreakMinutes: 0, autoStartNext: false,
    }), 60);

    // 非休息态（focus 中）调用 skipBreak 应无副作用
    const beforeComplete = runtime.getSnapshot();
    const noopInFocus = runtime.skipBreak();
    expect(noopInFocus).toEqual(beforeComplete);
    expect(onPhaseChanged).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(runtime.getSnapshot().cycle?.phase).toBe('shortBreak');
    expect(runtime.getSnapshot().status).toBe('paused');

    const skipped = runtime.skipBreak();
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(skipped).toMatchObject({
      status: 'running',
      isActive: true,
      statusLabel: '专注中',
      timeSeconds: 60,
      initialTimeSeconds: 60,
      displayTime: '01:00',
      lastEvent: 'phase-changed',
      cumulativeFocusMs: 60_000,
    });
    expect(skipped.cycle).toMatchObject({
      phase: 'focus',
      roundInSet: 2,
      setIndex: 1,
      completedFocusRounds: 1,
    });
    expect(onPhaseChanged).toHaveBeenCalledTimes(2);
    runtime.dispose();
  });

  it('A-21: skipBreak jumps from longBreak into set 2 round 1 and is a no-op when idle', async () => {
    const { runtime, addFocusSession } = createRuntime();
    expect(runtime.skipBreak().status).toBe('idle');
    expect(addFocusSession).not.toHaveBeenCalled();

    await startPomodoro(runtime, makeConfig({
      rounds: 1, sets: 2, shortBreakMinutes: 1, longBreakMinutes: 10,
    }), 60);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(runtime.getSnapshot().cycle?.phase).toBe('longBreak');
    expect(addFocusSession).toHaveBeenCalledTimes(1);

    const skipped = runtime.skipBreak();
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(skipped).toMatchObject({
      status: 'running',
      isActive: true,
      timeSeconds: 60,
      initialTimeSeconds: 60,
      lastEvent: 'phase-changed',
    });
    expect(skipped.cycle).toMatchObject({
      phase: 'focus',
      setIndex: 2,
      roundInSet: 1,
      completedFocusRounds: 1,
    });
    runtime.dispose();
  });
});
