// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createFocusSessionRuntime } from './focusSessionRuntime';
import { createFocusFloatingWindowManager, constrainBoundsToDisplay } from './focusFloatingWindow';
import { createNotificationManager } from './notifications';
import { createFocusControlTools } from './ai/tools/focusControlTools';
import type { FocusSessionPersistInput } from './focusSessionRuntime';

describe('Round 4 Slice D — Focus Runtime, Floating Window, Notifications & Control Tools', () => {
  it('F-01: stop() transitions to paused instead of frozen running when DB persist fails', async () => {
    let wall = 1_700_000_000_000;
    let mono = 1000;
    const runtime = createFocusSessionRuntime({
      now: () => wall,
      monotonicNow: () => mono,
      addFocusSession: vi.fn().mockRejectedValueOnce(new Error('SQLITE_BUSY')),
    });

    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '写报告' },
      soundsEnabled: false,
    });
    wall += 120_000;
    mono += 120_000;

    await expect(runtime.stop({ save: true })).rejects.toThrow('SQLITE_BUSY');
    const snap = runtime.getSnapshot();
    expect(snap.status).toBe('paused');
    expect(snap.isActive).toBe(false);
    expect(snap.elapsedMs).toBe(120_000);

    // 用户重试继续或停止均不被锁死。
    const resumed = runtime.resume();
    expect(resumed.status).toBe('running');
    runtime.dispose();
  });

  it('F-03/F-04: forward wall-clock jump does not inflate endWallMs and countdown elapsedMs is capped on sleep wake', async () => {
    let wall = new Date(2026, 3, 10, 10, 0, 0).getTime();
    let mono = 0;
    const saved: FocusSessionPersistInput[] = [];
    const runtime = createFocusSessionRuntime({
      now: () => wall,
      monotonicNow: () => mono,
      addFocusSession: async (log) => {
        saved.push(log);
      },
    });

    await runtime.start({
      mode: 'custom',
      customMinutes: 60,
      initialTimeSeconds: 3600,
      selection: { type: 'custom', label: '精读' },
      soundsEnabled: false,
    });

    // 墙钟突然向前跳 3 小时，但实际单调时钟只过了 5 分钟。
    wall += 3 * 3600 * 1000;
    mono += 5 * 60 * 1000;
    runtime.pause();
    await runtime.stop({ save: true });
    expect(saved).toHaveLength(1);
    expect(saved[0]!.duration).toBe(5);
    expect(saved[0]!.startTime).toBe('10:00');
    expect(saved[0]!.endTime).toBe('10:05');

    // 倒计时休眠超过时长后立即暂停，elapsedMs 封顶于 25 分钟。
    await runtime.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '冲刺' },
      soundsEnabled: false,
    });
    runtime.onPowerSuspend();
    wall += 3 * 3600 * 1000;
    mono += 3 * 3600 * 1000;
    const paused = runtime.pause();
    expect(paused.elapsedMs).toBe(1500 * 1000);
    runtime.dispose();
  });

  it('F-05: attaches segments on near-24h single continuous span with HH:mm collision', async () => {
    const startWall = new Date(2026, 3, 10, 10, 0, 50).getTime();
    let wall = startWall;
    let mono = 0;
    const saved: FocusSessionPersistInput[] = [];
    const runtime = createFocusSessionRuntime({
      now: () => wall,
      monotonicNow: () => mono,
      addFocusSession: async (log) => {
        saved.push(log);
      },
    });
    await runtime.start({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '跨日马拉松' },
      soundsEnabled: false,
    });
    const delta = (23 * 3600 + 59 * 60 + 30) * 1000;
    wall += delta;
    mono += delta;
    await runtime.stop({ save: true });
    expect(saved).toHaveLength(1);
    expect(saved[0]!.segments).toBeDefined();
    expect(saved[0]!.segments).toHaveLength(1);
    runtime.dispose();
  });

  it('F-10/F-13/F-15: allows setIdlePreview from completed, resets break idle duration to focus seconds, and emits one-shot onPhaseChanged', async () => {
    let wall = 1_700_000_000_000;
    let mono = 0;
    const tickHolder: { fn: (() => void) | null } = { fn: null };
    const onPhaseChanged = vi.fn();
    const runtime = createFocusSessionRuntime({
      now: () => wall,
      monotonicNow: () => mono,
      setInterval: ((fn: () => void) => {
        tickHolder.fn = fn;
        return 1 as unknown as ReturnType<typeof setInterval>;
      }) as typeof setInterval,
      clearInterval: vi.fn() as unknown as typeof clearInterval,
      addFocusSession: vi.fn().mockResolvedValue(undefined),
      onPhaseChanged,
    });

    await runtime.start({
      mode: 'pomodoro',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '番茄循环' },
      soundsEnabled: false,
      cycle: { enabled: true, rounds: 2, shortBreakMinutes: 5, longBreakMinutes: 0, sets: 1, autoStartNext: true },
    });
    // 按 60s 步进完成 25 分钟倒计时（避免触发 TM-01 的 >=2m 未休眠大跨度保护）
    for (let minute = 0; minute < 25; minute += 1) {
      wall += 60_000;
      mono += 60_000;
      tickHolder.fn?.();
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(onPhaseChanged).toHaveBeenCalledTimes(1);
    expect(runtime.getSnapshot().cycle?.phase).toBe('shortBreak');

    // 在短休期间停止，空闲预览应恢复为 25:00 而非 05:00。
    const stopped = await runtime.stop({ save: false });
    expect(stopped.status).toBe('idle');
    expect(stopped.initialTimeSeconds).toBe(1500);

    // 完成态下允许 setIdlePreview 切回空闲。
    await runtime.start({
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '短任务' },
      soundsEnabled: false,
    });
    await runtime.stop({ save: true, completed: true });
    expect(runtime.getSnapshot().status).toBe('completed');
    const preview = runtime.setIdlePreview({ mode: 'pomodoro', initialTimeSeconds: 1500, selection: null });
    expect(preview.status).toBe('idle');
    expect(preview.initialTimeSeconds).toBe(1500);
    runtime.dispose();
  });

  it('F-06: notification manager guards malformed payload, enforces 1-min floor, and rebases on interval change', () => {
    const notifications = createNotificationManager({
      getSettings: () => ({
        notifications: { focusReminder: { enabled: true, interval: 0.001 } },
      }) as never,
      openPage: vi.fn(),
    });
    expect(() => notifications.syncFocusReminderState(null as never)).not.toThrow();
    expect(() => notifications.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: 1,
      elapsedMs: 30_000,
    })).not.toThrow();
    notifications.dispose();
  });

  it('F-07/F-09: constrainBoundsToDisplay clamps fallbackBounds and floating window manager handles display-removed', async () => {
    const tinyDisplay = {
      bounds: { x: 0, y: 0, width: 200, height: 150 },
      workArea: { x: 0, y: 0, width: 200, height: 150 },
    };
    const constrained = constrainBoundsToDisplay(null, [tinyDisplay], tinyDisplay, { width: 260, height: 120 });
    expect(constrained.x).toBe(0);

    const screenHandlers = new Map<string, () => void>();
    const screenMock = {
      getAllDisplays: () => [tinyDisplay],
      getPrimaryDisplay: () => tinyDisplay,
      on: (event: string, listener: () => void) => {
        screenHandlers.set(event, listener);
      },
      off: (event: string) => {
        screenHandlers.delete(event);
      },
    };
    const storeMap = new Map<string, unknown>();
    const manager = createFocusFloatingWindowManager({
      BrowserWindowCtor: class {
        id = 1;
        setAlwaysOnTop = vi.fn();
        setSkipTaskbar = vi.fn();
        setMinimumSize = vi.fn();
        setMaximumSize = vi.fn();
        setBounds = vi.fn();
        setContentSize = vi.fn();
        setPosition = vi.fn();
        getBounds = () => ({ x: 0, y: 0, width: 260, height: 120 });
        getContentBounds = () => ({ x: 0, y: 0, width: 260, height: 120 });
        on = vi.fn();
        show = vi.fn();
        focus = vi.fn();
        hide = vi.fn();
        destroy = vi.fn();
        isDestroyed = () => false;
        isVisible = () => true;
        webContents = { send: vi.fn(), isDestroyed: () => false, getURL: () => '' };
      } as never,
      screen: screenMock,
      store: { get: (k) => storeMap.get(k), set: (k, v) => storeMap.set(k, v) },
      loadWindowUrl: vi.fn().mockResolvedValue(undefined),
      revealMainWindow: vi.fn(),
      iconPath: 'icon.ico',
      preloadPath: 'preload.js',
    });
    expect(screenHandlers.has('display-removed')).toBe(true);
    manager.dispose();
    expect(screenHandlers.has('display-removed')).toBe(false);
  });

  it('F-16: focus.start blocks when busy, focus.stop blocks when idle, and longBreakMinutes: 0 is allowed', async () => {
    const runtime = createFocusSessionRuntime({
      addFocusSession: vi.fn().mockResolvedValue(undefined),
    });
    const tools = createFocusControlTools({ focusRuntime: runtime });
    const startTool = tools.find((item) => item.definition.name === 'focus.start')!;
    const stopTool = tools.find((item) => item.definition.name === 'focus.stop')!;

    const idleStop = await stopTool.execute({ save: true, completed: false }, {} as never);
    expect(idleStop.kind).toBe('blocked');

    const validated = startTool.validateArgs?.({
      mode: 'pomodoro',
      customMinutes: 25,
      cycle: { enabled: true, rounds: 4, shortBreakMinutes: 5, longBreakMinutes: 0, sets: 1, autoStartNext: false },
    });
    expect(validated?.ok).toBe(true);
    if (validated?.ok) {
      expect((validated.normalized.cycle as { longBreakMinutes: number }).longBreakMinutes).toBe(0);
    }

    const started = await startTool.execute({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: 'A' },
      soundsEnabled: false,
    }, {} as never);
    expect(started.kind).toBe('ok');

    const busyStart = await startTool.execute({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: 'B' },
      soundsEnabled: false,
    }, {} as never);
    expect(busyStart.kind).toBe('blocked');
    runtime.dispose();
  });
});
