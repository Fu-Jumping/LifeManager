// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const notificationShow = vi.fn();
const notificationOn = vi.fn();
const notificationClose = vi.fn();
const notificationRemoveAllListeners = vi.fn();
const notificationClickHandlers: Array<() => void> = [];

vi.mock('electron', () => {
  const electronMock = {
    Notification: class MockNotification {
      constructor (_options: unknown) {}

      on (eventName: unknown, callback: unknown) {
        notificationOn(eventName, callback);
        if (eventName === 'click' && typeof callback === 'function') {
          notificationClickHandlers.push(callback as () => void);
        }
        return this;
      }

      show () {
        return notificationShow();
      }

      close () {
        return notificationClose();
      }

      removeAllListeners () {
        return notificationRemoveAllListeners();
      }
    },
  };

  return {
    ...electronMock,
    default: electronMock,
  };
});

describe('notification manager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    notificationShow.mockClear();
    notificationOn.mockClear();
    notificationClose.mockClear();
    notificationRemoveAllListeners.mockClear();
    notificationClickHandlers.length = 0;
  });

  it('sends one daily summary notification when current time matches configured HH:mm', async () => {
    const { createNotificationManager } = await import('./notifications');

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: 120 },
        },
      }),
      openPage: vi.fn(),
      now: () => new Date('2026-03-22T21:00:00'),
    });

    manager.tickDailySummaryReminder();
    manager.tickDailySummaryReminder();

    expect(notificationShow).toHaveBeenCalledTimes(1);
  });

  it('checks the daily summary reminder immediately when the scheduler starts', async () => {
    const { createNotificationManager } = await import('./notifications');

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: 120 },
        },
      }),
      openPage: vi.fn(),
      now: () => new Date('2026-03-22T21:00:45'),
    });

    manager.startDailySummaryScheduler();

    expect(notificationShow).toHaveBeenCalledTimes(1);
  });

  it('sends one focus reminder when a running main-process snapshot reaches the configured interval', async () => {
    const { createNotificationManager } = await import('./notifications');
    const intervalMs = 120 * 60 * 1000;

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: 120 },
        },
      }),
      openPage: vi.fn(),
      now: () => new Date('2026-03-22T10:00:00'),
    });

    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: new Date('2026-03-22T08:00:00').getTime(),
      elapsedMs: intervalMs - 1000,
    });
    expect(notificationShow).toHaveBeenCalledTimes(0);

    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: new Date('2026-03-22T08:00:00').getTime(),
      elapsedMs: intervalMs,
    });
    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: new Date('2026-03-22T08:00:00').getTime(),
      elapsedMs: intervalMs + 1000,
    });

    expect(notificationShow).toHaveBeenCalledTimes(1);
  });

  it('does not repeat a focus reminder until the next interval index is reached', async () => {
    const { createNotificationManager } = await import('./notifications');
    const intervalMinutes = 120;
    const intervalMs = intervalMinutes * 60 * 1000;
    const startedAtMs = new Date('2026-03-22T08:00:00').getTime();

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: intervalMinutes },
        },
      }),
      openPage: vi.fn(),
      now: () => new Date('2026-03-22T10:00:00'),
    });

    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs,
      elapsedMs: intervalMs,
    });
    expect(notificationShow).toHaveBeenCalledTimes(1);

    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs,
      elapsedMs: intervalMs + 60 * 1000,
    });
    manager.syncFocusSessionSnapshot({
      status: 'paused',
      startedAtMs,
      elapsedMs: intervalMs + 60 * 1000,
    });
    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs,
      elapsedMs: intervalMs + 61 * 1000,
    });
    expect(notificationShow).toHaveBeenCalledTimes(1);

    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs,
      elapsedMs: intervalMs * 2,
    });
    expect(notificationShow).toHaveBeenCalledTimes(2);
  });

  it('does not double count startedAt when elapsedMs already comes from the main runtime', async () => {
    const { createNotificationManager } = await import('./notifications');
    const intervalMs = 120 * 60 * 1000;
    const startedAtMs = new Date('2026-03-22T08:00:00').getTime();

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: 120 },
        },
      }),
      openPage: vi.fn(),
      now: () => new Date('2026-03-22T10:00:00'),
    });

    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs,
      elapsedMs: intervalMs - 60 * 1000,
    });
    expect(notificationShow).toHaveBeenCalledTimes(0);

    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs,
      elapsedMs: intervalMs,
    });
    expect(notificationShow).toHaveBeenCalledTimes(1);
  });

  it('does not send focus reminders while disabled or not running', async () => {
    const { createNotificationManager } = await import('./notifications');
    const intervalMs = 120 * 60 * 1000;

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: false, interval: 120 },
        },
      }),
      openPage: vi.fn(),
      now: () => new Date('2026-03-22T10:00:00'),
    });

    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: new Date('2026-03-22T08:00:00').getTime(),
      elapsedMs: intervalMs,
    });
    manager.syncFocusSessionSnapshot({
      status: 'paused',
      startedAtMs: new Date('2026-03-22T08:00:00').getTime(),
      elapsedMs: intervalMs,
    });

    expect(notificationShow).toHaveBeenCalledTimes(0);
  });

  it('opens focus-timer through the main-process navigation hook when a focus reminder is clicked', async () => {
    const { createNotificationManager } = await import('./notifications');
    const openPage = vi.fn();

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: 120 },
        },
      }),
      openPage,
      now: () => new Date('2026-03-22T10:00:00'),
    });

    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: new Date('2026-03-22T08:00:00').getTime(),
      elapsedMs: 120 * 60 * 1000,
    });

    expect(notificationClickHandlers).toHaveLength(1);
    notificationClickHandlers[0]?.();

    expect(openPage).toHaveBeenCalledWith('focus-timer');
  });

  it('catches up daily summary after sleep, supports unpadded H:mm, and allows re-trigger when time moves later on same day (FOC-07)', async () => {
    const { createNotificationManager } = await import('./notifications');
    let current = new Date('2026-03-22T09:05:00');
    let targetTime = '9:05';

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: targetTime },
        },
      }),
      openPage: vi.fn(),
      now: () => current,
    });

    // 非补零时间 "9:05" 应正常触发
    manager.tickDailySummaryReminder();
    expect(notificationShow).toHaveBeenCalledTimes(1);

    // 同一时间不重复触发
    manager.tickDailySummaryReminder();
    expect(notificationShow).toHaveBeenCalledTimes(1);

    // 同日改晚到 21:00，休眠到 21:02:10 唤醒后应补发
    targetTime = '21:00';
    current = new Date('2026-03-22T20:59:00');
    manager.tickDailySummaryReminder();
    expect(notificationShow).toHaveBeenCalledTimes(1);

    current = new Date('2026-03-22T21:02:10');
    manager.tickDailySummaryReminder();
    expect(notificationShow).toHaveBeenCalledTimes(2);

    // 非法时间格式安全跳过
    targetTime = '25:99';
    manager.tickDailySummaryReminder();
    expect(notificationShow).toHaveBeenCalledTimes(2);
  });

  it('skips sedentary focus reminder during pomodoro breaks and tracks cumulative focus across rounds (FOC-08, D-12)', async () => {
    const { createNotificationManager } = await import('./notifications');
    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: false },
          focusReminder: { enabled: true, interval: 20 },
        },
      }),
      openPage: vi.fn(),
      now: () => new Date('2026-03-22T10:00:00'),
    });

    const baseCycle = {
      roundInSet: 1,
      setIndex: 1,
      roundsPerSet: 4,
      totalSets: 1,
      completedFocusRounds: 0,
      plannedFocusRounds: 4,
    };

    // 长休息阶段即使 elapsedMs 达标也不应弹窗
    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: 1_000,
      elapsedMs: 25 * 60_000,
      cycle: { ...baseCycle, phase: 'longBreak' },
      cumulativeFocusMs: 0,
    });
    expect(notificationShow).toHaveBeenCalledTimes(0);

    // 第 1 轮专注满 20 分钟触发第 1 次提醒
    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: 1_000,
      elapsedMs: 20 * 60_000,
      cycle: { ...baseCycle, phase: 'focus' },
      cumulativeFocusMs: 20 * 60_000,
    });
    expect(notificationShow).toHaveBeenCalledTimes(1);

    // 短休息跳过
    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: 2_000,
      elapsedMs: 5 * 60_000,
      cycle: { ...baseCycle, phase: 'shortBreak', completedFocusRounds: 1 },
      cumulativeFocusMs: 25 * 60_000,
    });
    expect(notificationShow).toHaveBeenCalledTimes(1);

    // 第 2 轮刚开启（startedAtMs 变化、cumulative=25m 仍属于第 1 档）不得重复提醒
    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: 3_000,
      elapsedMs: 1_000,
      cycle: { ...baseCycle, phase: 'focus', roundInSet: 2, completedFocusRounds: 1 },
      cumulativeFocusMs: 25 * 60_000 + 1_000,
    });
    expect(notificationShow).toHaveBeenCalledTimes(1);

    // 第 2 轮达到累计 40 分钟触发第 2 次提醒
    manager.syncFocusSessionSnapshot({
      status: 'running',
      startedAtMs: 3_000,
      elapsedMs: 15 * 60_000,
      cycle: { ...baseCycle, phase: 'focus', roundInSet: 2, completedFocusRounds: 1 },
      cumulativeFocusMs: 40 * 60_000,
    });
    expect(notificationShow).toHaveBeenCalledTimes(2);
  });

  it('uses dayStartHour for daily summary target/catch-up window and persists deduplication key (TM-09)', async () => {
    const { createNotificationManager } = await import('./notifications');
    let persistedKey: string | null = null;
    let current = new Date('2026-03-23T09:00:00');
    let targetTime = '01:00';

    const makeManager = () => createNotificationManager({
      getSettings: () => ({
        schedule: { dayStartHour: 4 },
        notifications: {
          dailySummary: { enabled: true, time: targetTime },
        },
      }),
      openPage: vi.fn(),
      now: () => current,
      getPersistedDailySummaryKey: () => persistedKey,
      setPersistedDailySummaryKey: (key) => {
        persistedKey = key;
      },
    });

    // dayStartHour=4, target 01:00 belongs to 2026-03-24 01:00, so 2026-03-23 09:00 must NOT fire
    const morningManager = makeManager();
    morningManager.tickDailySummaryReminder();
    expect(notificationShow).toHaveBeenCalledTimes(0);

    // Sleep at 2026-03-22 20:50, wake at 2026-03-23 00:30 with target 21:00 -> still logical day 2026-03-22, must catch up!
    targetTime = '21:00';
    current = new Date('2026-03-23T00:30:00');
    morningManager.tickDailySummaryReminder();
    expect(notificationShow).toHaveBeenCalledTimes(1);
    expect(persistedKey).toBe('2026-03-22:21:00');

    // Simulating restart on the same logical evening must not re-fire
    const restartedManager = makeManager();
    restartedManager.tickDailySummaryReminder();
    expect(notificationShow).toHaveBeenCalledTimes(1);
  });

  it('ignores late clicks and ticks after dispose, removes listeners on dispose, and catches getSettings() errors', async () => {
    const { createNotificationManager } = await import('./notifications');
    const openPage = vi.fn();
    let shouldThrowSettings = false;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      const manager = createNotificationManager({
        getSettings: () => {
          if (shouldThrowSettings) {
            throw new Error('DB already closed');
          }
          return {
            notifications: {
              dailySummary: { enabled: true, time: '21:00' },
              focusReminder: { enabled: true, interval: 120 },
            },
          };
        },
        openPage,
        now: () => new Date('2026-03-22T21:00:00'),
      });

      // Throwing getSettings() must not crash timer tick or focus sync
      shouldThrowSettings = true;
      expect(() => manager.tickDailySummaryReminder()).not.toThrow();
      expect(() =>
        manager.syncFocusSessionSnapshot({
          status: 'running',
          startedAtMs: 1_000,
          elapsedMs: 120 * 60_000,
        }),
      ).not.toThrow();
      expect(notificationShow).toHaveBeenCalledTimes(0);

      // Show a notification, then dispose before the OS click fires
      shouldThrowSettings = false;
      manager.tickDailySummaryReminder();
      expect(notificationShow).toHaveBeenCalledTimes(1);
      expect(notificationClickHandlers).toHaveLength(1);

      manager.dispose();
      expect(notificationRemoveAllListeners).toHaveBeenCalledTimes(1);
      expect(notificationClose).toHaveBeenCalledTimes(1);

      // Late OS click callback after dispose must NOT invoke openPage
      notificationClickHandlers[0]?.();
      expect(openPage).not.toHaveBeenCalled();

      // Post-dispose scheduler/sync calls are no-ops
      manager.startDailySummaryScheduler();
      manager.syncFocusSessionSnapshot({
        status: 'running',
        startedAtMs: 1_000,
        elapsedMs: 120 * 60_000,
      });
      expect(notificationShow).toHaveBeenCalledTimes(1);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
