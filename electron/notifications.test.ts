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
      restoreMainWindow: vi.fn(),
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
      restoreMainWindow: vi.fn(),
      openPage: vi.fn(),
      now: () => new Date('2026-03-22T21:00:45'),
    });

    manager.startDailySummaryScheduler();

    expect(notificationShow).toHaveBeenCalledTimes(1);
  });

  it('schedules a focus reminder according to elapsed time and interval', async () => {
    const { createNotificationManager } = await import('./notifications');

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: 120 },
        },
      }),
      restoreMainWindow: vi.fn(),
      openPage: vi.fn(),
      now: () => new Date('2026-03-22T10:00:00'),
    });

    manager.syncFocusReminderState({
      enabled: true,
      intervalMinutes: 120,
      isRunning: true,
      startedAtMs: null,
      elapsedMs: 30 * 60 * 1000,
      pageVisible: true,
    });

    vi.advanceTimersByTime(90 * 60 * 1000);

    expect(notificationShow).toHaveBeenCalledTimes(1);
  });

  it('restores the window and opens focus-timer when a focus reminder is clicked', async () => {
    const { createNotificationManager } = await import('./notifications');
    const restoreMainWindow = vi.fn();
    const openPage = vi.fn();

    const manager = createNotificationManager({
      getSettings: () => ({
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: 120 },
        },
      }),
      restoreMainWindow,
      openPage,
      now: () => new Date('2026-03-22T10:00:00'),
    });

    manager.syncFocusReminderState({
      enabled: true,
      intervalMinutes: 120,
      isRunning: true,
      startedAtMs: null,
      elapsedMs: 119 * 60 * 1000,
      pageVisible: true,
    });

    vi.advanceTimersByTime(60 * 1000);

    expect(notificationClickHandlers).toHaveLength(1);
    notificationClickHandlers[0]?.();

    expect(restoreMainWindow).toHaveBeenCalledTimes(1);
    expect(openPage).toHaveBeenCalledWith('focus-timer');
  });
});
