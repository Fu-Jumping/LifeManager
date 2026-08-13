// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const notificationShow = vi.fn();
const notificationOn = vi.fn();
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
});
