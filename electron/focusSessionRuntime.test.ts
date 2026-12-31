// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFocusSessionRuntime,
  createStoreBackedRecoveryDraftStore,
  type FocusSessionRecoveryDraft,
} from './focusSessionRuntime';

describe('focus session runtime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-05T09:00:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('completes a countdown once and persists through the injected focus command', async () => {
    const addFocusSession = vi.fn(async () => {});
    const emitSnapshot = vi.fn();
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      emitSnapshot,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });

    await vi.advanceTimersByTimeAsync(61_000);

    expect(runtime.getSnapshot()).toEqual(expect.objectContaining({
      status: 'completed',
      hasStarted: false,
      isActive: false,
      displayTime: '01:00',
      progressPercent: 100,
    }));
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-06-05',
      startTime: '09:00',
      duration: 1,
      tag: '写计划',
    }));

    vi.advanceTimersByTime(5_000);
    await Promise.resolve();

    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(emitSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      lastEvent: 'completed',
    }));
  });

  it('does not count elapsed time while paused and resumes from the paused value', async () => {
    const runtime = createFocusSessionRuntime({
      addFocusSession: vi.fn(async () => {}),
      emitSnapshot: vi.fn(),
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'task', taskId: 'task-1', label: '阅读论文' },
      soundsEnabled: true,
    });

    vi.advanceTimersByTime(3_000);
    runtime.pause();
    vi.advanceTimersByTime(5_000);

    expect(runtime.getSnapshot()).toEqual(expect.objectContaining({
      status: 'paused',
      displayTime: '00:03',
      elapsedMs: 3000,
    }));

    runtime.resume();
    vi.advanceTimersByTime(2_000);

    expect(runtime.getSnapshot()).toEqual(expect.objectContaining({
      status: 'running',
      displayTime: '00:05',
    }));
  });

  it('does not persist a manual stop shorter than one minute', async () => {
    const addFocusSession = vi.fn(async () => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      emitSnapshot: vi.fn(),
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'habit', habitId: 'habit-1', label: '冥想' },
      soundsEnabled: true,
    });

    vi.advanceTimersByTime(20_000);
    await runtime.stop({ save: true });

    expect(addFocusSession).not.toHaveBeenCalled();
    expect(runtime.getSnapshot()).toEqual(expect.objectContaining({
      status: 'idle',
      displayTime: '00:00',
    }));
  });

  it('does not round a 59-second manual stop up to a persisted minute', async () => {
    const addFocusSession = vi.fn(async () => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      emitSnapshot: vi.fn(),
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '误触测试' },
      soundsEnabled: true,
    });

    vi.advanceTimersByTime(59_000);
    await runtime.stop({ save: true });

    expect(addFocusSession).not.toHaveBeenCalled();
    expect(runtime.getSnapshot()).toEqual(expect.objectContaining({
      status: 'idle',
      displayTime: '00:00',
    }));
  });

  it('syncs idle preview fields without starting a timer or leaving idle, and ignores updates while active', async () => {
    const emitSnapshot = vi.fn();
    const runtime = createFocusSessionRuntime({
      addFocusSession: vi.fn(async () => {}),
      emitSnapshot,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    const listener = vi.fn();
    runtime.subscribe(listener);
    listener.mockClear();
    emitSnapshot.mockClear();

    const previewed = runtime.setIdlePreview({
      mode: 'custom',
      customMinutes: 45,
      remainingSeconds: 2700,
      selection: { type: 'task', taskId: 'task-42', label: '算法刷题' },
    });

    expect(previewed).toMatchObject({
      status: 'idle',
      isActive: false,
      hasStarted: false,
      mode: 'custom',
      customMinutes: 45,
      initialTimeSeconds: 2700,
      timeSeconds: 2700,
      displayTime: '45:00',
      selection: { type: 'task', taskId: 'task-42', label: '算法刷题' },
      lastEvent: 'idle',
    });
    expect(emitSnapshot).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);

    // Advancing timers must not tick when idle preview was set.
    vi.advanceTimersByTime(5_000);
    expect(runtime.getSnapshot().timeSeconds).toBe(2700);
    expect(runtime.getSnapshot().status).toBe('idle');

    // While running, setIdlePreview must be a no-op.
    await runtime.start({
      mode: 'pomodoro',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '专注中' },
      soundsEnabled: true,
    });
    emitSnapshot.mockClear();

    const ignored = runtime.setIdlePreview({
      mode: 'stopwatch',
      initialTimeSeconds: 0,
      selection: null,
    });

    expect(ignored.status).toBe('running');
    expect(ignored.mode).toBe('pomodoro');
    expect(emitSnapshot).not.toHaveBeenCalled();
  });

  it('uses monotonicNow for elapsed time so wall-clock NTP rollback does not lose progress (FOC-05)', async () => {
    let wallMs = new Date('2026-06-05T14:00:00').getTime();
    let monoMs = 1_000;
    const addFocusSession = vi.fn(async () => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'pomodoro',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '专注防回拨' },
      soundsEnabled: false,
    });

    // 专注 10 分钟后系统墙钟回拨 15 分钟到 13:55
    monoMs += 10 * 60_000;
    wallMs -= 5 * 60_000;

    const paused = runtime.pause();
    expect(paused.elapsedMs).toBe(10 * 60_000);
    expect(paused.displayTime).toBe('15:00');

    const stopped = await runtime.stop({ save: true });
    expect(stopped.lastStoppedElapsedMs).toBe(10 * 60_000);
    expect(stopped.lastStopSaved).toBe(true);
    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-06-05',
      startTime: '14:00',
      endTime: '14:10',
      duration: 10,
    }));
  });

  it('caps countdown endTime at theoretical end after sleep and uses last active endTime after long pause (FOC-04, D-12)', async () => {
    let wallMs = new Date('2026-06-05T10:00:00').getTime();
    const addFocusSession = vi.fn(async (_input: unknown) => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    // 场景 A：10:00 开始 25 分钟倒计时，未经休眠事件直接跳 3 小时（TM-01）应自动暂停且不落库
    await runtime.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 25 * 60,
      selection: { type: 'custom', label: '休眠封顶' },
      soundsEnabled: false,
    });
    wallMs += 3 * 60 * 60_000;
    vi.advanceTimersByTime(1_000);
    await Promise.resolve();
    expect(runtime.getSnapshot().status).toBe('paused');
    expect(runtime.getSnapshot().elapsedMs).toBe(0);
    expect(runtime.getSnapshot().pendingClockJumpGapMs).toBe(3 * 60 * 60_000);
    expect(addFocusSession).not.toHaveBeenCalled();

    // 恢复后按正常 60s 步进完成 25 分钟倒计时，理论结束时刻封顶在 13:25
    runtime.resume();
    for (let minute = 0; minute < 25; minute += 1) {
      wallMs += 60_000;
      vi.advanceTimersByTime(1_000);
    }
    await Promise.resolve();
    expect(addFocusSession).toHaveBeenLastCalledWith(expect.objectContaining({
      date: '2026-06-05',
      startTime: '13:00',
      endTime: '13:25',
      duration: 25,
    }));

    // 场景 B：13:00 开始 25 分钟，13:20 暂停，18:20 点停止保存，endTime 应为 13:20 而非 18:20
    wallMs = new Date('2026-06-05T13:00:00').getTime();
    addFocusSession.mockClear();
    const rt2 = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rt2.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '久停结束' },
      soundsEnabled: false,
    });
    wallMs += 20 * 60_000;
    rt2.pause();
    wallMs += 5 * 60 * 60_000;
    await rt2.stop({ save: true });
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(addFocusSession).toHaveBeenLastCalledWith(expect.objectContaining({
      startTime: '13:00',
      endTime: '13:20',
      duration: 20,
    }));
    expect((addFocusSession.mock.calls[0]?.[0] as Record<string, unknown> | undefined)?.segments).toBeUndefined();
  });

  it('attaches active segments when pause crosses a day or single span reaches 24h (FOC-04)', async () => {
    let wallMs = new Date('2026-04-10T23:45:00').getTime();
    const addFocusSession = vi.fn(async (_input: unknown) => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '跨天暂停' },
      soundsEnabled: false,
    });
    const seg1Start = wallMs;
    wallMs += 10 * 60_000;
    const seg1End = wallMs;
    runtime.pause();

    wallMs = new Date('2026-04-11T09:00:00').getTime();
    const seg2Start = wallMs;
    runtime.resume();
    wallMs += 20 * 60_000;
    const seg2End = wallMs;
    await runtime.stop({ save: true });

    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-04-10',
      startTime: '23:45',
      endTime: '09:20',
      duration: 30,
      segments: [
        { startMs: seg1Start, endMs: seg1End },
        { startMs: seg2Start, endMs: seg2End },
      ],
    }));

    // 跨 >= 24h 单段也应附带 segments
    addFocusSession.mockClear();
    wallMs = new Date('2026-04-10T10:00:00').getTime();
    const longStart = wallMs;
    const rtLong = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rtLong.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '超长专注' },
      soundsEnabled: false,
    });
    wallMs = new Date('2026-04-11T11:20:00').getTime();
    await rtLong.stop({ save: true });
    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      duration: 1520,
      segments: [{ startMs: longStart, endMs: wallMs }],
    }));
  });

  it('reports lastStoppedElapsedMs and lastStopSaved accurately on stop (FOC-17)', async () => {
    const addFocusSession = vi.fn(async () => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '边界停止' },
      soundsEnabled: false,
    });
    vi.advanceTimersByTime(55_000);
    const shortStop = await runtime.stop({ save: true });
    expect(shortStop.lastStoppedElapsedMs).toBe(55_000);
    expect(shortStop.lastStopSaved).toBe(false);
    expect(addFocusSession).not.toHaveBeenCalled();

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '满一分钟停止' },
      soundsEnabled: false,
    });
    vi.advanceTimersByTime(63_000);
    const savedStop = await runtime.stop({ save: true });
    expect(savedStop.lastStoppedElapsedMs).toBe(63_000);
    expect(savedStop.lastStopSaved).toBe(true);
    expect(addFocusSession).toHaveBeenCalledTimes(1);
  });

  it('rejects non-stopwatch start with initialTimeSeconds <= 0 and clears interval on pause (FOC-18, FOC-20)', async () => {
    const setIntervalSpy = vi.fn((...args: Parameters<typeof global.setInterval>) =>
      global.setInterval(...args),
    );
    const clearIntervalSpy = vi.fn(global.clearInterval);
    const runtime = createFocusSessionRuntime({
      addFocusSession: vi.fn(async () => {}),
      now: () => Date.now(),
      setInterval: setIntervalSpy as unknown as typeof global.setInterval,
      clearInterval: clearIntervalSpy,
    });

    await expect(
      runtime.start({
        mode: 'custom',
        customMinutes: 1,
        initialTimeSeconds: 0,
        selection: { type: 'custom', label: '零秒非法' },
        soundsEnabled: false,
      }),
    ).rejects.toThrow();

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '暂停清定时器' },
      soundsEnabled: false,
    });
    const clearsBeforePause = clearIntervalSpy.mock.calls.length;
    runtime.pause();
    expect(clearIntervalSpy.mock.calls.length).toBeGreaterThan(clearsBeforePause);
  });

  it('coalesces concurrent stop calls into one persistence write and allows starting a new session afterward', async () => {
    vi.useFakeTimers();
    try {
      let releasePersist!: () => void;
      const addFocusSession = vi.fn(
        () => new Promise<void>((resolve) => {
          releasePersist = resolve;
        }),
      );
      const runtime = createFocusSessionRuntime({
        addFocusSession,
        now: () => Date.now(),
        setInterval: global.setInterval,
        clearInterval: global.clearInterval,
      });

      await runtime.start({
        mode: 'stopwatch',
        customMinutes: 25,
        initialTimeSeconds: 0,
        selection: { type: 'custom', label: '防重入停止' },
        soundsEnabled: false,
      });
      vi.advanceTimersByTime(120_000);

      const firstStop = runtime.stop({ save: true });
      const secondStop = runtime.stop({ save: true });
      releasePersist();
      await Promise.all([firstStop, secondStop]);

      expect(addFocusSession).toHaveBeenCalledTimes(1);

      const restarted = await runtime.start({
        mode: 'stopwatch',
        customMinutes: 25,
        initialTimeSeconds: 0,
        selection: { type: 'custom', label: '新会话' },
        soundsEnabled: false,
      });
      expect(restarted.status).toBe('running');
      vi.advanceTimersByTime(60_000);
      addFocusSession.mockImplementationOnce(async () => {});
      await runtime.stop({ save: true });
      expect(addFocusSession).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('defers completed countdown to onPersistFailed when addFocusSession transiently fails during backup IO (STOR-4)', async () => {
    const addFocusSession = vi.fn().mockRejectedValue(
      new Error('正在执行备份或恢复操作，请等待完成后再试'),
    );
    const onPersistFailed = vi.fn(() => true);
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      onPersistFailed,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'task', taskId: 'task-backup-1', label: '备份期间专注' },
      soundsEnabled: false,
    });

    await vi.advanceTimersByTimeAsync(61_000);

    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(onPersistFailed).toHaveBeenCalledTimes(1);
    expect(onPersistFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2026-06-05',
        startTime: '09:00',
        duration: 1,
        tag: '备份期间专注',
        taskId: 'task-backup-1',
      }),
      expect.any(Error),
    );
    expect(runtime.getSnapshot().status).toBe('completed');
    expect(runtime.getPendingPersistenceCount()).toBe(0);
    runtime.dispose();
  });

  it('preserves failed non-cycle and cycle completions for retry when onPersistFailed is absent (STOR-4)', async () => {
    // 1) Non-cycle fallback: transitions back to paused with segments intact so stop({ save: true }) retries cleanly
    const nonCycleAdd = vi.fn()
      .mockRejectedValueOnce(new Error('SQLITE_BUSY'))
      .mockResolvedValueOnce(undefined);
    const nonCycleRuntime = createFocusSessionRuntime({
      addFocusSession: nonCycleAdd,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await nonCycleRuntime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '瞬态失败重试' },
      soundsEnabled: false,
    });
    await vi.advanceTimersByTimeAsync(61_000);

    expect(nonCycleAdd).toHaveBeenCalledTimes(1);
    expect(nonCycleRuntime.getSnapshot().status).toBe('paused');

    const retried = await nonCycleRuntime.stop({ save: true, completed: true });
    expect(nonCycleAdd).toHaveBeenCalledTimes(2);
    expect(retried.status).toBe('completed');
    expect(retried.lastStopSaved).toBe(true);
    nonCycleRuntime.dispose();

    // 2) Cycle fallback: queues failed focus round into pendingPersistFailures for flushPendingPersistence()
    const cycleAdd = vi.fn()
      .mockRejectedValueOnce(new Error('SQLITE_BUSY'))
      .mockResolvedValueOnce(undefined);
    const cycleRuntime = createFocusSessionRuntime({
      addFocusSession: cycleAdd,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await cycleRuntime.start({
      mode: 'pomodoro',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '循环重试' },
      soundsEnabled: false,
      cycle: {
        enabled: true,
        rounds: 2,
        sets: 1,
        shortBreakMinutes: 1,
        longBreakMinutes: 0,
        autoStartNext: true,
      },
    });
    await vi.advanceTimersByTimeAsync(61_000);

    expect(cycleRuntime.getSnapshot().status).toBe('paused');
    expect(cycleRuntime.getSnapshot().cycle?.phase).toBe('shortBreak');
    expect(cycleRuntime.getPendingPersistenceCount()).toBe(1);

    const flushed = await cycleRuntime.flushPendingPersistence();
    expect(flushed).toBe(1);
    expect(cycleRuntime.getPendingPersistenceCount()).toBe(0);
    expect(cycleAdd).toHaveBeenCalledTimes(2);
    cycleRuntime.dispose();
  });

  it('abortForDatabaseChange stops active timer, drains in-flight completion without post-abort deferral, and clears selection (STOR-5)', async () => {
    let rejectPersist!: (err: Error) => void;
    const addFocusSession = vi.fn(
      () => new Promise<void>((_resolve, reject) => {
        rejectPersist = reject;
      }),
    );
    const onPersistFailed = vi.fn(() => true);
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      onPersistFailed,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'task', taskId: 'pre-restore-task', label: '恢复前任务' },
      soundsEnabled: false,
    });

    vi.advanceTimersByTime(60_000);
    expect(addFocusSession).toHaveBeenCalledTimes(1);

    const abortPromise = runtime.abortForDatabaseChange();
    rejectPersist(new Error('DB swapped'));
    const resetSnap = await abortPromise;

    expect(resetSnap.status).toBe('idle');
    expect(resetSnap.selection).toBeNull();
    expect(onPersistFailed).not.toHaveBeenCalled();
    expect(runtime.getPendingPersistenceCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('CALFOC-7: awaits addFocusSession before publishing completed snapshot and never celebrates false completion on DB write failure', async () => {
    // 1) Non-cycle success: must NOT emit completed while DB write is in-flight
    let resolvePersist!: () => void;
    const delayedAdd = vi.fn(
      () => new Promise<void>((resolve) => {
        resolvePersist = resolve;
      }),
    );
    const emitSuccess = vi.fn();
    const successRuntime = createFocusSessionRuntime({
      addFocusSession: delayedAdd,
      emitSnapshot: emitSuccess,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await successRuntime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '先落库再报完成' },
      soundsEnabled: true,
    });

    vi.advanceTimersByTime(60_000);
    expect(delayedAdd).toHaveBeenCalledTimes(1);
    expect(emitSuccess).not.toHaveBeenCalledWith(expect.objectContaining({ lastEvent: 'completed' }));
    expect(successRuntime.getSnapshot().status).toBe('paused');
    expect(successRuntime.getSnapshot().lastEvent).not.toBe('completed');

    resolvePersist();
    await vi.advanceTimersByTimeAsync(0);

    const completedEmissions = emitSuccess.mock.calls.filter(
      ([snap]) => (snap as { lastEvent?: string })?.lastEvent === 'completed',
    );
    expect(completedEmissions).toHaveLength(1);
    expect(successRuntime.getSnapshot().status).toBe('completed');
    successRuntime.dispose();

    // 2) Non-cycle failure (unhandled): must NEVER emit completed, must call onPersistError and pause
    const emitFailure = vi.fn();
    const onPersistError = vi.fn();
    const failingRuntime = createFocusSessionRuntime({
      addFocusSession: vi.fn().mockRejectedValueOnce(new Error('SQLITE_FULL')),
      emitSnapshot: emitFailure,
      onPersistError,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await failingRuntime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '写库失败不报完成' },
      soundsEnabled: true,
    });

    await vi.advanceTimersByTimeAsync(61_000);

    expect(emitFailure).not.toHaveBeenCalledWith(expect.objectContaining({ lastEvent: 'completed' }));
    expect(emitFailure).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }));
    expect(onPersistError).toHaveBeenCalledTimes(1);
    expect(failingRuntime.getSnapshot().status).toBe('paused');
    failingRuntime.dispose();
  });

  it('FOC-1: stop({ save: true }) racing with failing finishCountdown persistence never silently drops the record or reports lastStopSaved: true', async () => {
    // 1) Without onPersistFailed: if both in-flight completion and stop retry reject, stop() rejects and keeps session paused with segments intact for manual retry
    let rejectFirst!: (err: Error) => void;
    const addFocusSession = vi.fn()
      .mockImplementationOnce(
        () => new Promise<void>((_resolve, reject) => {
          rejectFirst = reject;
        }),
      )
      .mockRejectedValueOnce(new Error('SQLITE_BUSY_RETRY'))
      .mockResolvedValueOnce(undefined);

    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '竞态不丢数据' },
      soundsEnabled: false,
    });

    vi.advanceTimersByTime(60_000);
    expect(addFocusSession).toHaveBeenCalledTimes(1);

    const stopPromise = runtime.stop({ save: true });
    rejectFirst(new Error('SQLITE_BUSY_FIRST'));
    await expect(stopPromise).rejects.toThrow('SQLITE_BUSY_RETRY');

    expect(runtime.getSnapshot().status).toBe('paused');
    expect(runtime.getSnapshot().elapsedMs).toBe(60_000);

    // Subsequent retry persists cleanly and finishes to idle
    const retried = await runtime.stop({ save: true });
    expect(addFocusSession).toHaveBeenCalledTimes(3);
    expect(retried.status).toBe('idle');
    expect(retried.lastStopSaved).toBe(true);
    runtime.dispose();

    // 2) With onPersistFailed accepting deferral: finishCountdown still defers even though stop({ save: true }) incremented sessionGeneration, avoiding double write
    let rejectDeferred!: (err: Error) => void;
    const deferredAdd = vi.fn(
      () => new Promise<void>((_resolve, reject) => {
        rejectDeferred = reject;
      }),
    );
    const onPersistFailed = vi.fn(() => true);
    const deferredRuntime = createFocusSessionRuntime({
      addFocusSession: deferredAdd,
      onPersistFailed,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await deferredRuntime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'task', taskId: 'task-race-1', label: '备份竞态延后接管' },
      soundsEnabled: false,
    });

    vi.advanceTimersByTime(60_000);
    expect(deferredAdd).toHaveBeenCalledTimes(1);

    const stopDeferredPromise = deferredRuntime.stop({ save: true });
    rejectDeferred(new Error('BACKUP_IN_PROGRESS'));
    const stoppedDeferred = await stopDeferredPromise;

    expect(onPersistFailed).toHaveBeenCalledTimes(1);
    expect(deferredAdd).toHaveBeenCalledTimes(1);
    expect(stoppedDeferred.status).toBe('idle');
    expect(stoppedDeferred.lastStopSaved).toBe(true);
    deferredRuntime.dispose();
  });

  it('FOC-10: setIdlePreview exits completed state even when preview matches a completed stopwatch session', async () => {
    const addFocusSession = vi.fn(async () => {});
    const emitSnapshot = vi.fn();
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      emitSnapshot,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    const selection = { type: 'custom' as const, label: '正计时完成测试' };
    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection,
      soundsEnabled: false,
    });

    vi.advanceTimersByTime(120_000);
    const completed = await runtime.stop({ save: true, completed: true });
    expect(completed.status).toBe('completed');
    expect(completed.mode).toBe('stopwatch');
    expect(completed.initialTimeSeconds).toBe(0);
    expect(completed.timeSeconds).toBe(0);

    emitSnapshot.mockClear();
    const idleSnap = runtime.setIdlePreview({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection,
    });

    expect(idleSnap.status).toBe('idle');
    expect(idleSnap.statusLabel).toBe('未开始');
    expect(idleSnap.progressPercent).toBe(0);
    expect(idleSnap.lastEvent).toBe('idle');
    expect(runtime.getSnapshot().status).toBe('idle');
    expect(emitSnapshot).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('T08-02: periodically saves recovery draft every ~15s, updates on pause/phase change, clears on normal stop, and recovers on startup/shutdown', async () => {
    const backingMap = new Map<string, unknown>();
    const recoveryStore = createStoreBackedRecoveryDraftStore({
      get: (k) => backingMap.get(k),
      set: (k, v) => backingMap.set(k, v),
      delete: (k) => backingMap.delete(k),
    });

    const addFocusSession = vi.fn(async () => {});
    const runtime1 = createFocusSessionRuntime({
      addFocusSession,
      recoveryDraftStore: recoveryStore,
      recoveryIntervalMs: 15_000,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime1.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'task', taskId: 't-rec-1', label: '恢复草稿测试' },
      soundsEnabled: false,
    });

    // Initial draft written on start
    expect(recoveryStore.read()).toMatchObject({
      version: 1,
      status: 'running',
      elapsedMs: 0,
      selection: { type: 'task', taskId: 't-rec-1', label: '恢复草稿测试' },
    });

    // Advance 16s -> periodic 15s tick updates draft on disk with active running segment
    await vi.advanceTimersByTimeAsync(16_000);
    const periodicDraft = recoveryStore.read() as FocusSessionRecoveryDraft;
    expect(periodicDraft.elapsedMs).toBeGreaterThanOrEqual(15_000);
    expect(periodicDraft.segments).toHaveLength(1);

    // Pause updates draft immediately
    await vi.advanceTimersByTimeAsync(50_000);
    runtime1.pause();
    const pausedDraft = recoveryStore.read() as FocusSessionRecoveryDraft;
    expect(pausedDraft.status).toBe('paused');
    expect(pausedDraft.elapsedMs).toBe(66_000);

    // Simulate abrupt process crash (dispose without stop) -> startup recovery persists 1-minute focus log and clears draft
    runtime1.dispose();
    expect(recoveryStore.read()).toBeTruthy();

    const addFocusSession2 = vi.fn(async () => {});
    const runtime2 = createFocusSessionRuntime({
      addFocusSession: addFocusSession2,
      recoveryDraftStore: recoveryStore,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    const startupOutcome = await runtime2.restoreOrFlushRecoveryOnStartup();
    expect(startupOutcome).toMatchObject({ recovered: true, persisted: true, deferred: false });
    expect(addFocusSession2).toHaveBeenCalledTimes(1);
    expect(addFocusSession2).toHaveBeenCalledWith(expect.objectContaining({
      duration: 1,
      tag: '恢复草稿测试',
      taskId: 't-rec-1',
    }));
    expect(recoveryStore.read()).toBeNull();

    // Shutdown flush saves active session >= 1 min cleanly and clears recovery draft
    await runtime2.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '关机抢救' },
      soundsEnabled: false,
    });
    await vi.advanceTimersByTimeAsync(125_000);
    const shutdownRes = await runtime2.flushForShutdown();
    expect(shutdownRes).toMatchObject({
      savedDraft: true,
      persisted: true,
      deferred: false,
    });
    expect(addFocusSession2).toHaveBeenCalledTimes(2);
    expect(addFocusSession2).toHaveBeenLastCalledWith(expect.objectContaining({
      duration: 2,
      tag: '关机抢救',
    }));
    expect(runtime2.getSnapshot().status).toBe('idle');
    expect(recoveryStore.read()).toBeNull();

    // Normal stop discards draft cleanly
    await runtime2.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '正常停止' },
      soundsEnabled: false,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(runtime2.getRecoveryDraft()).not.toBeNull();
    await runtime2.stop({ save: false });
    expect(recoveryStore.read()).toBeNull();
    expect(runtime2.getRecoveryDraft()).toBeNull();
    runtime2.dispose();
  });

  it('T08-05: ignores un-suspended small wall jumps (TM-02), pauses on Windows sleep where mono advances with wall (TM-01), and compensates short macOS/Linux sleep', async () => {
    let wallMs = new Date('2026-06-05T09:00:00').getTime();
    let monoMs = 1_000;
    const addFocusSession = vi.fn(async () => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 25 * 60,
      selection: { type: 'custom', label: '现代待机保护' },
      soundsEnabled: false,
    });

    // Normal 1s tick
    wallMs += 1_000;
    monoMs += 1_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runtime.getSnapshot().elapsedMs).toBe(1_000);

    // TM-02: Un-suspended 60s wall-clock forward jump must NOT advance countdown
    wallMs += 60_000;
    monoMs += 1_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runtime.getSnapshot().status).toBe('running');
    expect(runtime.getSnapshot().elapsedMs).toBe(2_000);
    expect(runtime.getSnapshot().timeSeconds).toBe(25 * 60 - 2);

    // Short sleep (< remainingBeforeSleepMs) on macOS/Linux compensates cleanly
    runtime.onPowerSuspend();
    wallMs += 10 * 60_000;
    monoMs += 1_000;
    runtime.onPowerResume();
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.getSnapshot().status).toBe('running');
    expect(runtime.getSnapshot().elapsedMs).toBe(2_000 + 10 * 60_000);

    // TM-01: Windows sleep where wallDelta === monoDelta === 30m (>= remaining) pauses without auto-completing
    runtime.onPowerSuspend();
    const elapsedBeforeWinSleep = runtime.getSnapshot().elapsedMs;
    wallMs += 30 * 60_000;
    monoMs += 30 * 60_000;
    runtime.onPowerResume();
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.getSnapshot().status).toBe('paused');
    expect(runtime.getSnapshot().elapsedMs).toBe(elapsedBeforeWinSleep);
    expect(runtime.getSnapshot().pendingClockJumpGapMs).toBe(30 * 60_000);
    expect(addFocusSession).not.toHaveBeenCalled();
    runtime.dispose();

    // Absurd >24h NTP/clock jump during suspend pauses cleanly without auto-completing or writing FocusLog
    let jumpWallMs = new Date('2026-06-05T10:00:00').getTime();
    let jumpMonoMs = 1_000;
    const jumpAdd = vi.fn(async () => {});
    const jumpRuntime = createFocusSessionRuntime({
      addFocusSession: jumpAdd,
      now: () => jumpWallMs,
      monotonicNow: () => jumpMonoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await jumpRuntime.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 25 * 60,
      selection: { type: 'custom', label: '防时钟大跳' },
      soundsEnabled: false,
    });
    jumpRuntime.onPowerSuspend();
    jumpWallMs += 48 * 60 * 60_000;
    jumpMonoMs += 5_000;
    jumpRuntime.onPowerResume();
    await Promise.resolve();
    expect(jumpRuntime.getSnapshot().status).toBe('paused');
    expect(jumpRuntime.getSnapshot().pendingClockJumpGapMs).toBe(48 * 60 * 60_000);
    expect(jumpAdd).not.toHaveBeenCalled();
    jumpRuntime.dispose();
  });

  it('T08-05: pauses stopwatch cleanly without inflating elapsed focus time on modern standby jump in tick()', async () => {
    let wallMs = new Date('2026-06-05T09:00:00').getTime();
    let monoMs = 1_000;
    const addFocusSession = vi.fn(async () => {});
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '正计时待机保护' },
      soundsEnabled: false,
    });

    // Step 5 minutes in 60s chunks (normal active ticks < 2m standby threshold)
    for (let minute = 0; minute < 5; minute += 1) {
      wallMs += 60_000;
      monoMs += 60_000;
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(runtime.getSnapshot().elapsedMs).toBe(5 * 60_000);

    // Standby for 30 minutes without onPowerSuspend: stopwatch pauses at 5 minutes, does NOT add 30 minutes
    wallMs += 30 * 60_000;
    monoMs += 1_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runtime.getSnapshot().status).toBe('paused');
    expect(runtime.getSnapshot().elapsedMs).toBe(5 * 60_000);

    await runtime.stop({ save: true });
    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      startTime: '09:00',
      endTime: '09:05',
      duration: 5,
    }));
    runtime.dispose();
  });

  it('T08-05: deduplicates concurrent flushPendingPersistence calls and invokes onPersistError on unhandled cycle failure', async () => {
    let resolveRetry!: () => void;
    const addFocusSession = vi.fn()
      .mockRejectedValueOnce(new Error('SQLITE_BUSY'))
      .mockImplementationOnce(() => new Promise<void>((resolve) => {
        resolveRetry = resolve;
      }));
    const onPersistError = vi.fn();
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      onPersistError,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'pomodoro',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '并发冲洗去重' },
      soundsEnabled: false,
      cycle: {
        enabled: true,
        rounds: 2,
        sets: 1,
        shortBreakMinutes: 1,
        longBreakMinutes: 0,
        autoStartNext: true,
      },
    });
    await vi.advanceTimersByTimeAsync(61_000);

    expect(onPersistError).toHaveBeenCalledTimes(1);
    expect(runtime.getPendingPersistenceCount()).toBe(1);

    const p1 = runtime.flushPendingPersistence();
    const p2 = runtime.flushPendingPersistence();
    resolveRetry();
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(r1).toBe(1);
    expect(r2).toBe(1);
    expect(addFocusSession).toHaveBeenCalledTimes(2);
    expect(runtime.getPendingPersistenceCount()).toBe(0);
    runtime.dispose();
  });

  it('T08-06: resume() 在非暂停状态（idle/running）下直接返回当前 snapshot', async () => {
    const addFocusSession = vi.fn().mockResolvedValue(undefined);
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    const idleRes = runtime.resume();
    expect(idleRes.status).toBe('idle');

    await runtime.start({
      mode: 'pomodoro',
      customMinutes: 10,
      initialTimeSeconds: 600,
      selection: { type: 'custom', label: '非暂停恢复校验' },
      soundsEnabled: false,
    });

    const runningRes = runtime.resume();
    expect(runningRes.status).toBe('running');
    expect(runningRes.selection?.label).toBe('非暂停恢复校验');
    runtime.dispose();
  });

  it('AUD-014: attaches segments and persists real elapsed focus duration after pause, wall-clock rollback, and resume', async () => {
    let wallMs = new Date(2026, 5, 10, 14, 0, 0).getTime();
    let monoMs = 10_000;
    const addFocusSession = vi.fn().mockResolvedValue(undefined);
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '时钟回拨分段保护' },
      soundsEnabled: false,
    });

    // 第一段专注 10 分钟
    wallMs += 10 * 60_000;
    monoMs += 10 * 60_000;
    runtime.pause();

    // 暂停期间系统时间被向后回拨 3 小时，但单调时钟继续前进 2 分钟
    wallMs -= 3 * 3600_000;
    monoMs += 2 * 60_000;
    runtime.resume();

    // 第二段专注 5 分钟
    wallMs += 5 * 60_000;
    monoMs += 5 * 60_000;
    const stopped = await runtime.stop({ save: true });

    expect(stopped.lastStopSaved).toBe(true);
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    const persistedPayload = addFocusSession.mock.calls[0]?.[0] as {
      duration: number;
      segments?: Array<{ startMs: number; endMs: number }>;
    };
    expect(persistedPayload.duration).toBe(15);
    expect(persistedPayload.segments).toHaveLength(2);
    expect(persistedPayload.segments![1]!.startMs).toBeLessThan(persistedPayload.segments![0]!.endMs);
    runtime.dispose();
  });

  it('AUD-049: pauses on un-suspended >=2m forward jump and excessive sleep jump in onPowerResume without writing FocusLog', async () => {
    const addFocusSession = vi.fn().mockResolvedValue(undefined);

    // 1) 未经过电源休眠的情况下，系统时间突然向前跳变 3 分钟（>= 2m 阈值）-> 自动暂停，不误落盘
    let wallMs1 = new Date(2026, 5, 10, 10, 0, 0).getTime();
    let monoMs1 = 10_000;
    const runtime1 = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs1,
      monotonicNow: () => monoMs1,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime1.start({
      mode: 'custom',
      customMinutes: 2,
      initialTimeSeconds: 120,
      selection: { type: 'custom', label: '未休眠大跳变暂停' },
      soundsEnabled: false,
    });

    wallMs1 += 3 * 60_000;
    monoMs1 += 1_000;
    await vi.advanceTimersByTimeAsync(1_000);

    const snap1 = runtime1.getSnapshot();
    expect(snap1.status).toBe('paused');
    expect(snap1.isActive).toBe(false);
    expect((snap1 as typeof snap1 & { pendingClockJumpGapMs?: number }).pendingClockJumpGapMs).toBeGreaterThanOrEqual(
      2 * 60_000,
    );
    expect(addFocusSession).not.toHaveBeenCalled();

    // 用户确认恢复后清除 pendingClockJumpGapMs 标记
    const resumed1 = runtime1.resume();
    expect(resumed1.status).toBe('running');
    expect((resumed1 as typeof resumed1 & { pendingClockJumpGapMs?: number }).pendingClockJumpGapMs).toBeUndefined();
    runtime1.dispose();

    // 2) onPowerResume 在睡眠超过剩余倒计时（3 小时）时也暂停并保留进度，不自动完成记账
    let wallMs2 = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const monoMs2 = 20_000;
    const runtime2 = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs2,
      monotonicNow: () => monoMs2,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime2.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '长休眠唤醒暂停' },
      soundsEnabled: false,
    });

    wallMs2 += 3 * 3600_000;
    runtime2.onPowerResume();
    await vi.advanceTimersByTimeAsync(0);

    const snap2 = runtime2.getSnapshot();
    expect(snap2.status).toBe('paused');
    expect(snap2.isActive).toBe(false);
    expect((snap2 as typeof snap2 & { pendingClockJumpGapMs?: number }).pendingClockJumpGapMs).toBeGreaterThanOrEqual(
      3 * 3600_000,
    );
    expect(addFocusSession).not.toHaveBeenCalled();
    runtime2.dispose();
  });

  it('LM-012: startDetailed waits for in-flight stop and only reports didStartNewSession once under concurrency', async () => {
    let releasePersist!: () => void;
    const addFocusSession = vi.fn(
      () => new Promise<void>((resolve) => {
        releasePersist = resolve;
      }),
    );
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    const firstStart = await runtime.startDetailed({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '第一轮' },
      soundsEnabled: false,
    });
    expect(firstStart.didStartNewSession).toBe(true);

    vi.advanceTimersByTime(65_000);
    const stopPromise = runtime.stop({ save: true });
    await Promise.resolve();

    const concurrentA = runtime.startDetailed({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '并发A' },
      soundsEnabled: false,
    });
    const concurrentB = runtime.startDetailed({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '并发B' },
      soundsEnabled: false,
    });

    releasePersist();
    await stopPromise;
    const [resA, resB] = await Promise.all([concurrentA, concurrentB]);
    expect([resA.didStartNewSession, resB.didStartNewSession].filter(Boolean)).toHaveLength(1);
    runtime.dispose();
  });

  it('LM-014: compacts >500 pause/resume segments into valid hourly buckets without pause inflation', async () => {
    let capturedPayload: { segments?: Array<{ startMs: number; endMs: number }> } | null = null;
    const addFocusSession = vi.fn(async (log: { segments?: Array<{ startMs: number; endMs: number }> }) => {
      capturedPayload = log;
    });
    const { validateFocusLogMutateRequest } = await import('./focusSessionCommandAdapter');
    let wallMs = new Date(2026, 5, 10, 22, 0, 0).getTime();
    let monoMs = 1_000;
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '高频暂停' },
      soundsEnabled: false,
    });

    // Day 1 (22:00..23:59): 510 short 5s focus bursts separated by 10s pauses
    for (let i = 0; i < 510; i += 1) {
      wallMs += 5_000;
      monoMs += 5_000;
      runtime.pause();
      wallMs += 10_000;
      monoMs += 10_000;
      runtime.resume();
    }
    // Day 2 (after midnight): 10 more 1-minute bursts
    wallMs += 3600_000;
    monoMs += 1_000;
    runtime.pause();
    runtime.resume();
    wallMs += 10 * 60_000;
    monoMs += 10 * 60_000;

    await runtime.stop({ save: true });
    expect(addFocusSession).toHaveBeenCalledTimes(1);
    expect(capturedPayload).not.toBeNull();
    const payload = capturedPayload!;
    expect(payload.segments).toBeDefined();
    expect(payload.segments!.length).toBeLessThanOrEqual(500);
    expect(() => validateFocusLogMutateRequest({ action: 'add', log: payload })).not.toThrow();
    runtime.dispose();
  });

  it('LM-064: reports accurate activeOutcome for failed and below-threshold recovery drafts', async () => {
    const failedDraftStore = {
      draft: {
        version: 1 as const,
        savedAtMs: Date.now(),
        hasActiveSession: true,
        mode: 'stopwatch' as const,
        customMinutes: 25,
        initialTimeSeconds: 0,
        selection: { type: 'custom' as const, label: '失败恢复' },
        status: 'running' as const,
        startedAtMs: new Date(2026, 5, 10, 10, 0, 0).getTime(),
        startedDate: '2026-06-10',
        startedTime: '10:00',
        elapsedMs: 120_000,
        cumulativeFocusMs: 120_000,
        cycle: null,
        segments: [{ startMs: new Date(2026, 5, 10, 10, 0, 0).getTime(), endMs: new Date(2026, 5, 10, 10, 2, 0).getTime() }],
      },
      read() { return this.draft; },
      write(next: any) { this.draft = next; },
      clear() { this.draft = null as any; },
    };
    const failedRuntime = createFocusSessionRuntime({
      addFocusSession: async () => { throw new Error('disk error'); },
      onPersistFailed: () => false,
      recoveryDraftStore: failedDraftStore,
    });
    const failedOutcome = await failedRuntime.restoreOrFlushRecoveryOnStartup();
    expect(failedOutcome.recovered).toBe(true);
    expect(failedOutcome.activeOutcome).toBe('failed');
    failedRuntime.dispose();

    const shortDraftStore = {
      draft: {
        version: 1 as const,
        savedAtMs: Date.now(),
        hasActiveSession: true,
        mode: 'stopwatch' as const,
        customMinutes: 25,
        initialTimeSeconds: 0,
        selection: { type: 'custom' as const, label: '过短片段' },
        status: 'running' as const,
        startedAtMs: new Date(2026, 5, 10, 10, 0, 0).getTime(),
        startedDate: '2026-06-10',
        startedTime: '10:00',
        elapsedMs: 40_000,
        cumulativeFocusMs: 40_000,
        cycle: null,
        segments: [{ startMs: new Date(2026, 5, 10, 10, 0, 0).getTime(), endMs: new Date(2026, 5, 10, 10, 0, 40).getTime() }],
        pendingPersistFailures: [
          {
            date: '2026-06-10',
            startTime: '09:00',
            endTime: '09:10',
            duration: 10,
            tag: '旧失败项',
          },
        ],
      },
      read() { return this.draft; },
      write(next: any) { this.draft = next; },
      clear() { this.draft = null as any; },
    };
    const shortRuntime = createFocusSessionRuntime({
      addFocusSession: async () => undefined,
      recoveryDraftStore: shortDraftStore,
    });
    const shortOutcome = await shortRuntime.restoreOrFlushRecoveryOnStartup();
    expect(shortOutcome.recovered).toBe(true);
    expect(shortOutcome.activeOutcome).toBe('below-threshold');
    shortRuntime.dispose();
  });

  it('LM-065: attaches segments when short pauses accumulate >= 60s or cross custom dayStartHour', async () => {
    let capturedPayload: { segments?: Array<{ startMs: number; endMs: number }> } | null = null;
    const addFocusSession = vi.fn(async (log: { segments?: Array<{ startMs: number; endMs: number }> }) => {
      capturedPayload = log;
    });
    let wallMs = new Date(2026, 5, 10, 3, 50, 0).getTime();
    let monoMs = 1_000;
    const runtime = createFocusSessionRuntime({
      addFocusSession,
      getDayStartHour: () => 4,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '短暂停累计跨日' },
      soundsEnabled: false,
    });

    // Two 35s pauses (total 70s >= 60s, each < 60s) around 04:00 switch hour
    wallMs += 5 * 60_000;
    monoMs += 5 * 60_000;
    runtime.pause();
    wallMs += 35_000;
    monoMs += 35_000;
    runtime.resume();

    wallMs += 5 * 60_000;
    monoMs += 5 * 60_000;
    runtime.pause();
    wallMs += 35_000;
    monoMs += 35_000;
    runtime.resume();

    wallMs += 10 * 60_000;
    monoMs += 10 * 60_000;
    await runtime.stop({ save: true });
    expect(capturedPayload).not.toBeNull();
    const resolvedPayload = capturedPayload as unknown as { segments?: Array<{ startMs: number; endMs: number }> };
    expect(resolvedPayload.segments).toBeDefined();
    expect(resolvedPayload.segments!.length).toBeGreaterThanOrEqual(3);
    runtime.dispose();
  });

  it('TM-01/TM-07/TM-31/TM-63/TM-64: verifies monoDelta tick pause, ms bounds, estimatedEndAtMs, recovery segment compaction, and stopwatch suspend notice', async () => {
    // 1. TM-07 + TM-31: single continuous countdown exposes stable estimatedEndAtMs and persists startAtMs/endAtMs without segments
    let wallMs = new Date(2026, 5, 10, 10, 0, 0).getTime();
    let monoMs = 10_000;
    const addFocusSession = vi.fn(async (_log: unknown) => {});
    const rt = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    const started = await rt.start({
      mode: 'custom',
      customMinutes: 5,
      initialTimeSeconds: 300,
      selection: { type: 'custom', label: '锚定结束' },
      soundsEnabled: false,
    });
    expect(started.estimatedEndAtMs).toBe(wallMs + 300_000);

    wallMs += 60_000;
    monoMs += 60_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(rt.getSnapshot().estimatedEndAtMs).toBe(started.estimatedEndAtMs);

    const paused = rt.pause();
    expect(paused.estimatedEndAtMs).toBeUndefined();
    rt.resume();
    wallMs += 60_000;
    monoMs += 60_000;
    await rt.stop({ save: true });
    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      startAtMs: expect.any(Number),
      endAtMs: expect.any(Number),
      duration: 2,
    }));
    rt.dispose();

    // 2. TM-01: un-suspended tick() monoDelta >= remaining pauses countdown without auto-completing
    let w2 = new Date(2026, 5, 10, 11, 0, 0).getTime();
    let m2 = 10_000;
    const add2 = vi.fn(async () => {});
    const rt2 = createFocusSessionRuntime({
      addFocusSession: add2,
      now: () => w2,
      monotonicNow: () => m2,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rt2.start({
      mode: 'custom',
      customMinutes: 5,
      initialTimeSeconds: 300,
      selection: { type: 'custom', label: '单调跃迁保护' },
      soundsEnabled: false,
    });
    w2 += 10 * 60_000;
    m2 += 10 * 60_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(rt2.getSnapshot().status).toBe('paused');
    expect(rt2.getSnapshot().elapsedMs).toBe(0);
    expect(rt2.getSnapshot().pendingClockJumpGapMs).toBe(10 * 60_000);
    expect(add2).not.toHaveBeenCalled();
    rt2.dispose();

    // 3. TM-64: stopwatch paused by onPowerSuspend attaches pendingClockJumpGapMs on resume
    let w3 = new Date(2026, 5, 10, 12, 0, 0).getTime();
    let m3 = 10_000;
    const rt3 = createFocusSessionRuntime({
      addFocusSession: vi.fn(async () => {}),
      now: () => w3,
      monotonicNow: () => m3,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rt3.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '正计时休眠提示' },
      soundsEnabled: false,
    });
    w3 += 60_000;
    m3 += 60_000;
    rt3.onPowerSuspend();
    expect(rt3.getSnapshot().status).toBe('paused');
    expect(rt3.getSnapshot().pendingClockJumpGapMs).toBeUndefined();
    w3 += 20_000;
    m3 += 20_000;
    rt3.onPowerResume();
    expect(rt3.getSnapshot().status).toBe('paused');
    expect(rt3.getSnapshot().pendingClockJumpGapMs).toBe(20_000);
    rt3.dispose();

    // 4. TM-63: recovery draft compacts >500 segments cleanly
    let w4 = new Date(2026, 5, 10, 13, 0, 0).getTime();
    let m4 = 10_000;
    const draftStore = createStoreBackedRecoveryDraftStore({
      get: () => undefined,
      set: () => {},
      delete: () => {},
    });
    const rt4 = createFocusSessionRuntime({
      addFocusSession: vi.fn(async () => {}),
      recoveryDraftStore: draftStore,
      now: () => w4,
      monotonicNow: () => m4,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rt4.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '草稿分段压缩' },
      soundsEnabled: false,
    });
    for (let i = 0; i < 505; i += 1) {
      w4 += 1_000;
      m4 += 1_000;
      rt4.pause();
      w4 += 1_000;
      m4 += 1_000;
      rt4.resume();
    }
    const draft = rt4.getRecoveryDraft();
    expect(draft).not.toBeNull();
    expect(draft!.segments.length).toBeLessThanOrEqual(500);
    rt4.dispose();
  });

  it('guards against tick() firing before onPowerResume() after suspend on both long Windows sleep and short macOS sleep', async () => {
    // 1. Windows 长休眠：唤醒时 setInterval(tick) 早于 powerMonitor.resume 触发，绝不能跳过休眠保护误自动完结
    let wallMs = new Date(2026, 5, 10, 14, 0, 0).getTime();
    let monoMs = 10_000;
    const addFocusSession = vi.fn(async () => {});
    const rt = createFocusSessionRuntime({
      addFocusSession,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rt.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 25 * 60,
      selection: { type: 'custom', label: '唤醒竞态长休眠保护' },
      soundsEnabled: false,
    });

    wallMs += 60_000;
    monoMs += 60_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(rt.getSnapshot().elapsedMs).toBe(60_000);

    rt.onPowerSuspend();
    // 休眠 30 分钟（Windows 单调时钟同步前进），且唤醒瞬间定时器先于 onPowerResume 触发
    wallMs += 30 * 60_000;
    monoMs += 30 * 60_000;
    await vi.advanceTimersByTimeAsync(1_000);

    expect(rt.getSnapshot().status).toBe('paused');
    expect(rt.getSnapshot().elapsedMs).toBe(60_000);
    expect(rt.getSnapshot().pendingClockJumpGapMs).toBe(30 * 60_000);
    expect(addFocusSession).not.toHaveBeenCalled();

    // 迟到的 onPowerResume 应为安全空操作
    rt.onPowerResume();
    expect(rt.getSnapshot().status).toBe('paused');
    expect(rt.getSnapshot().elapsedMs).toBe(60_000);
    expect(addFocusSession).not.toHaveBeenCalled();
    rt.dispose();

    // 2. macOS 短休眠（< 剩余时间）：tick 早于 onPowerResume 触发时精确补偿一次，不因迟到 resume 双重补偿
    let macWallMs = new Date(2026, 5, 10, 15, 0, 0).getTime();
    let macMonoMs = 20_000;
    const rtMac = createFocusSessionRuntime({
      addFocusSession: vi.fn(async () => {}),
      now: () => macWallMs,
      monotonicNow: () => macMonoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rtMac.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 25 * 60,
      selection: { type: 'custom', label: '唤醒竞态短休眠补偿' },
      soundsEnabled: false,
    });

    rtMac.onPowerSuspend();
    macWallMs += 10 * 60_000;
    macMonoMs += 1_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(rtMac.getSnapshot().status).toBe('running');
    expect(rtMac.getSnapshot().elapsedMs).toBe(10 * 60_000);

    rtMac.onPowerResume();
    expect(rtMac.getSnapshot().status).toBe('running');
    expect(rtMac.getSnapshot().elapsedMs).toBe(10 * 60_000);
    rtMac.dispose();
  });

  it('preserves 3-9.9s short macOS sleep compensation when tick() fires before onPowerResume(), and clears suspend baselines on stop()', async () => {
    // 1. macOS 7 秒短休眠（< 10s WALL_CLOCK_JUMP_THRESHOLD_MS）：tick 早于 onPowerResume 触发时不得覆写休眠基准导致丢失 7s 补偿
    let macWallMs = new Date(2026, 5, 10, 16, 0, 0).getTime();
    let macMonoMs = 30_000;
    const rtShort = createFocusSessionRuntime({
      addFocusSession: vi.fn(async () => {}),
      now: () => macWallMs,
      monotonicNow: () => macMonoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rtShort.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 25 * 60,
      selection: { type: 'custom', label: '7秒短休眠唤醒竞态' },
      soundsEnabled: false,
    });

    rtShort.onPowerSuspend();
    // 休眠 7 秒（墙钟前进 7000ms，单调时钟仅前进 1000ms），且 tick 先于 powerMonitor.resume 触发
    macWallMs += 7_000;
    macMonoMs += 1_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(rtShort.getSnapshot().status).toBe('running');
    expect(rtShort.getSnapshot().elapsedMs).toBe(7_000);

    // 迟到的 onPowerResume 不得重复补偿
    rtShort.onPowerResume();
    expect(rtShort.getSnapshot().status).toBe('running');
    expect(rtShort.getSnapshot().elapsedMs).toBe(7_000);
    rtShort.dispose();

    // 2. 正计时休眠自动暂停后执行 stop({ save: true }) 落库失败回退暂停态：必须清理休眠标记，防止迟到 onPowerResume 写入陈旧 pendingClockJumpGapMs
    let swWallMs = new Date(2026, 5, 10, 17, 0, 0).getTime();
    let swMonoMs = 40_000;
    const failingSave = vi.fn(async () => {
      throw new Error('disk busy');
    });
    const rtStopFail = createFocusSessionRuntime({
      addFocusSession: failingSave,
      now: () => swWallMs,
      monotonicNow: () => swMonoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rtStopFail.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '停止失败清理休眠标记' },
      soundsEnabled: false,
    });

    swWallMs += 90_000;
    swMonoMs += 90_000;
    rtStopFail.onPowerSuspend();
    expect(rtStopFail.getSnapshot().status).toBe('paused');

    await expect(rtStopFail.stop({ save: true })).rejects.toThrow('disk busy');
    expect(rtStopFail.getSnapshot().status).toBe('paused');

    swWallMs += 60_000;
    swMonoMs += 60_000;
    rtStopFail.onPowerResume();
    expect(rtStopFail.getSnapshot().pendingClockJumpGapMs).toBeUndefined();
    rtStopFail.dispose();
  });

  it('queues failed startup recovery draft into pendingPersistFailures so starting a new session cannot wipe it, coalesces concurrent startup recovery, normalizes stopwatch initialTimeSeconds, and increments terminal completedFocusRounds', async () => {
    // 1. 启动恢复写库失败后必须进入 pendingPersistFailures，新开专注不得覆盖丢失，且并发启动恢复只写一次
    let savedDraft: FocusSessionRecoveryDraft | null = {
      version: 1,
      savedAtMs: Date.now(),
      hasActiveSession: true,
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '崩溃前 12 分钟' },
      status: 'running',
      startedAtMs: new Date(2026, 5, 10, 9, 0, 0).getTime(),
      startedDate: '2026-06-10',
      startedTime: '09:00',
      elapsedMs: 12 * 60_000,
      cumulativeFocusMs: 12 * 60_000,
      cycle: null,
      segments: [{
        startMs: new Date(2026, 5, 10, 9, 0, 0).getTime(),
        endMs: new Date(2026, 5, 10, 9, 12, 0).getTime(),
      }],
    };
    const draftStore = {
      read: () => savedDraft,
      write: (next: FocusSessionRecoveryDraft) => { savedDraft = next; },
      clear: () => { savedDraft = null; },
    };

    let shouldFail = true;
    const persistedTags: string[] = [];
    const rtRecover = createFocusSessionRuntime({
      addFocusSession: async (log) => {
        if (shouldFail) throw new Error('disk locked');
        persistedTags.push(log.tag);
      },
      onPersistFailed: () => false,
      recoveryDraftStore: draftStore,
    });

    const [outcome1, outcome2] = await Promise.all([
      rtRecover.restoreOrFlushRecoveryOnStartup(),
      rtRecover.restoreOrFlushRecoveryOnStartup(),
    ]);
    expect(outcome1.activeOutcome).toBe('failed');
    expect(outcome2.activeOutcome).toBe('failed');
    expect(rtRecover.getPendingPersistenceCount()).toBe(1);

    // 开始新专注会刷新 recoveryDraftStore，但之前失败的恢复项仍随 pendingPersistFailures 一并保留
    await rtRecover.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 1500, // 脏值：正计时必须归一为 0，展示 00:00
      selection: { type: 'custom', label: '新一轮专注' },
      soundsEnabled: false,
    });
    expect(rtRecover.getSnapshot().initialTimeSeconds).toBe(0);
    expect(rtRecover.getSnapshot().displayTime).toBe('00:00');
    expect(savedDraft?.pendingPersistFailures).toHaveLength(1);
    expect(savedDraft?.pendingPersistFailures?.[0]?.tag).toBe('崩溃前 12 分钟');

    shouldFail = false;
    await expect(rtRecover.flushPendingPersistence()).resolves.toBe(1);
    expect(persistedTags).toEqual(['崩溃前 12 分钟']);
    expect(rtRecover.getPendingPersistenceCount()).toBe(0);
    await rtRecover.stop({ save: false });
    rtRecover.dispose();

    // 2. 番茄钟最后一轮完成时 completedSnapshot.cycle.completedFocusRounds 必须递增至 plannedFocusRounds
    const rtPomo = createFocusSessionRuntime({
      addFocusSession: vi.fn(async () => {}),
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    await rtPomo.start({
      mode: 'pomodoro',
      customMinutes: 1,
      initialTimeSeconds: 60.9,
      selection: { type: 'custom', label: '终轮计数校验' },
      soundsEnabled: false,
      cycle: {
        enabled: true,
        rounds: 1,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        sets: 1,
        autoStartNext: true,
      },
    });
    expect(rtPomo.getSnapshot().initialTimeSeconds).toBe(60);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(rtPomo.getSnapshot().status).toBe('completed');
    expect(rtPomo.getSnapshot().cycle?.completedFocusRounds).toBe(1);
    expect(rtPomo.getSnapshot().cycle?.plannedFocusRounds).toBe(1);
    rtPomo.dispose();
  });

  it('serializes startDetailed(), abortForDatabaseChange(), flushPendingPersistence(), and flushForShutdown() against in-flight startup recovery without wiping live drafts or contaminating restored DBs', async () => {
    // 1. startDetailed() 等待启动恢复完成后再启动新会话，防止旧恢复末尾 clearRecoveryDraftNow() 清掉新专注草稿
    let savedDraft1: FocusSessionRecoveryDraft | null = {
      version: 1,
      savedAtMs: Date.now(),
      hasActiveSession: true,
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '启动旧草稿' },
      status: 'running',
      startedAtMs: new Date(2026, 5, 10, 8, 0, 0).getTime(),
      startedDate: '2026-06-10',
      startedTime: '08:00',
      elapsedMs: 5 * 60_000,
      cumulativeFocusMs: 5 * 60_000,
      cycle: null,
      segments: [{
        startMs: new Date(2026, 5, 10, 8, 0, 0).getTime(),
        endMs: new Date(2026, 5, 10, 8, 5, 0).getTime(),
      }],
    };
    let resolveFirstPersist!: () => void;
    const firstPersistEntered = new Promise<void>((resolve) => {
      // resolved inside addFocusSession
      resolveFirstPersist = resolve;
    });
    let releaseFirstPersist!: () => void;
    const firstPersistGate = new Promise<void>((resolve) => {
      releaseFirstPersist = resolve;
    });
    const rt1 = createFocusSessionRuntime({
      addFocusSession: async () => {
        resolveFirstPersist();
        await firstPersistGate;
      },
      recoveryDraftStore: {
        read: () => savedDraft1,
        write: (next) => { savedDraft1 = next; },
        clear: () => { savedDraft1 = null; },
      },
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    const recoveryPromise1 = rt1.restoreOrFlushRecoveryOnStartup();
    await firstPersistEntered;

    let started = false;
    const startPromise1 = rt1.startDetailed({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 25 * 60,
      selection: { type: 'custom', label: '并发新专注' },
      soundsEnabled: false,
    }).then((res) => {
      started = true;
      return res;
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(started).toBe(false);

    releaseFirstPersist();
    const [recRes1, startRes1] = await Promise.all([recoveryPromise1, startPromise1]);
    expect(recRes1.persisted).toBe(true);
    expect(startRes1.didStartNewSession).toBe(true);
    expect(savedDraft1).not.toBeNull();
    expect(savedDraft1?.hasActiveSession).toBe(true);
    expect(savedDraft1?.selection?.label).toBe('并发新专注');
    await rt1.stop({ save: false });
    rt1.dispose();

    // 2. abortForDatabaseChange() 递增恢复代次并等待在途恢复退出，阻断后续 queuedItems / activePayload 写入新库
    let savedDraft2: FocusSessionRecoveryDraft | null = {
      version: 1,
      savedAtMs: Date.now(),
      hasActiveSession: true,
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '恢复前的活动草稿' },
      status: 'running',
      startedAtMs: new Date(2026, 5, 10, 9, 0, 0).getTime(),
      startedDate: '2026-06-10',
      startedTime: '09:00',
      elapsedMs: 10 * 60_000,
      cumulativeFocusMs: 10 * 60_000,
      cycle: null,
      segments: [{
        startMs: new Date(2026, 5, 10, 9, 0, 0).getTime(),
        endMs: new Date(2026, 5, 10, 9, 10, 0).getTime(),
      }],
      pendingPersistFailures: [
        { date: '2026-06-10', startTime: '08:00', endTime: '08:10', duration: 10, tag: '旧库队列1' },
        { date: '2026-06-10', startTime: '08:15', endTime: '08:25', duration: 10, tag: '旧库队列2' },
      ],
    };
    let resolveQueueItem1Entered!: () => void;
    const queueItem1Entered = new Promise<void>((resolve) => {
      resolveQueueItem1Entered = resolve;
    });
    let releaseQueueItem1!: () => void;
    const queueItem1Gate = new Promise<void>((resolve) => {
      releaseQueueItem1 = resolve;
    });
    const persistedTags2: string[] = [];
    const onPersistFailed2 = vi.fn(() => true);
    const rt2 = createFocusSessionRuntime({
      addFocusSession: async (payload) => {
        persistedTags2.push(payload.tag);
        if (payload.tag === '旧库队列1') {
          resolveQueueItem1Entered();
          await queueItem1Gate;
        }
      },
      onPersistFailed: onPersistFailed2,
      recoveryDraftStore: {
        read: () => savedDraft2,
        write: (next) => { savedDraft2 = next; },
        clear: () => { savedDraft2 = null; },
      },
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    const recoveryPromise2 = rt2.restoreOrFlushRecoveryOnStartup();
    await queueItem1Entered;

    let abortResolved = false;
    const abortPromise = rt2.abortForDatabaseChange().then((snap) => {
      abortResolved = true;
      return snap;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(abortResolved).toBe(false);

    releaseQueueItem1();
    const [recRes2] = await Promise.all([recoveryPromise2, abortPromise]);
    expect(abortResolved).toBe(true);
    expect(recRes2.recovered).toBe(false);
    expect(persistedTags2).toEqual(['旧库队列1']);
    expect(onPersistFailed2).not.toHaveBeenCalled();
    expect(rt2.getPendingPersistenceCount()).toBe(0);
    expect(savedDraft2).toBeNull();
    rt2.dispose();

    // 3. flushPendingPersistence() 与 flushForShutdown() 等待启动恢复入队完成后再补写，不遗漏失败项
    let savedDraft3: FocusSessionRecoveryDraft | null = {
      version: 1,
      savedAtMs: Date.now(),
      hasActiveSession: true,
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '启动首次失败后关机补写' },
      status: 'running',
      startedAtMs: new Date(2026, 5, 10, 10, 0, 0).getTime(),
      startedDate: '2026-06-10',
      startedTime: '10:00',
      elapsedMs: 6 * 60_000,
      cumulativeFocusMs: 6 * 60_000,
      cycle: null,
      segments: [{
        startMs: new Date(2026, 5, 10, 10, 0, 0).getTime(),
        endMs: new Date(2026, 5, 10, 10, 6, 0).getTime(),
      }],
    };
    let resolveFailAttemptEntered!: () => void;
    const failAttemptEntered = new Promise<void>((resolve) => {
      resolveFailAttemptEntered = resolve;
    });
    let releaseFailAttempt!: () => void;
    const failAttemptGate = new Promise<void>((resolve) => {
      releaseFailAttempt = resolve;
    });
    let attemptCount = 0;
    const flushedTags3: string[] = [];
    const rt3 = createFocusSessionRuntime({
      addFocusSession: async (payload) => {
        attemptCount += 1;
        if (attemptCount === 1) {
          resolveFailAttemptEntered();
          await failAttemptGate;
          throw new Error('transient startup busy');
        }
        flushedTags3.push(payload.tag);
      },
      onPersistFailed: () => false,
      recoveryDraftStore: {
        read: () => savedDraft3,
        write: (next) => { savedDraft3 = next; },
        clear: () => { savedDraft3 = null; },
      },
      now: () => Date.now(),
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });

    const recoveryPromise3 = rt3.restoreOrFlushRecoveryOnStartup();
    await failAttemptEntered;
    const shutdownPromise3 = rt3.flushForShutdown();

    releaseFailAttempt();
    const [recRes3, shutdownRes3] = await Promise.all([recoveryPromise3, shutdownPromise3]);
    expect(recRes3.activeOutcome).toBe('failed');
    expect(shutdownRes3.flushedPendingCount).toBe(1);
    expect(flushedTags3).toEqual(['启动首次失败后关机补写']);
    expect(rt3.getPendingPersistenceCount()).toBe(0);
    expect(savedDraft3).toBeNull();
    rt3.dispose();
  });
});
