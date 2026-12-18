// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFocusSessionRuntime } from './focusSessionRuntime';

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

    vi.advanceTimersByTime(61_000);
    await Promise.resolve();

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
});
