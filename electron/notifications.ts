import * as electron from 'electron';
import type { FocusCycleState } from '../src/shared/focusSessionTypes';

const { Notification } = electron;

type ReminderPage = 'daily-summary' | 'focus-timer';

type NotificationSettings = {
  dailySummary?: {
    enabled?: boolean;
    time?: string;
  };
  focusReminder?: {
    enabled?: boolean;
    interval?: number;
  };
};

type SettingsShape = {
  notifications?: NotificationSettings;
};

type FocusSessionReminderPayload = {
  status: 'idle' | 'running' | 'paused' | 'completed';
  startedAtMs: number | null;
  elapsedMs: number;
  cycle?: FocusCycleState | null;
  cumulativeFocusMs?: number;
};

export type FocusReminderStatePayload = {
  enabled: boolean;
  intervalMinutes: number;
  isRunning: boolean;
  startedAtMs: number | null;
  elapsedMs: number;
  pageVisible: boolean;
  cycle?: FocusCycleState | null;
  cumulativeFocusMs?: number;
};

type NotificationManagerOptions = {
  getSettings: () => SettingsShape | null | undefined;
  openPage: (page: ReminderPage) => void;
  now?: () => Date;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
};

type NotificationPayload = {
  title: string;
  body: string;
  page: ReminderPage;
};

const DAILY_TICK_MS = 30 * 1000;
const DEFAULT_FOCUS_REMINDER_INTERVAL_MINUTES = 120;

const toDateKey = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const HH_MM_RE = /^(\d{1,2}):(\d{2})$/;

const parseHourMinute = (raw?: string): { hour: number; minute: number; normalized: string } | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = HH_MM_RE.exec(trimmed);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return {
    hour,
    minute,
    normalized: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
};

export const createNotificationManager = (options: NotificationManagerOptions) => {
  const now = options.now ?? (() => new Date());
  const setIntervalFn = options.setIntervalFn ?? setInterval;
  const clearIntervalFn = options.clearIntervalFn ?? clearInterval;

  let lastDailySummaryKey: string | null = null;
  let dailyTimer: ReturnType<typeof setInterval> | null = null;
  let lastFocusReminderKey: string | null = null;
  let lastCycleReminderIndex = 0;
  let lastCycleCumulativeMs = 0;
  let lastCycleIntervalMs: number | null = null;
  let lastNonCycleSessionKey: string | null = null;
  let lastNonCycleReminderIndex = 0;
  let lastNonCycleIntervalMs: number | null = null;
  const activeNotifications = new Set<Electron.Notification>();

  const showNotification = ({ title, body, page }: NotificationPayload) => {
    let notification: Electron.Notification | null = null;
    try {
      if (typeof Notification?.isSupported === 'function' && !Notification.isSupported()) {
        return;
      }
      notification = new Notification({
        title,
        body,
        silent: false,
      });
      const currentNotification = notification;
      activeNotifications.add(currentNotification);
      const cleanupNotification = () => {
        activeNotifications.delete(currentNotification);
      };

      currentNotification.on('click', () => {
        cleanupNotification();
        options.openPage(page);
      });
      currentNotification.on('close', () => {
        cleanupNotification();
      });
      currentNotification.on('failed', (_event, error) => {
        cleanupNotification();
        console.error('[notifications] OS notification failed:', error);
      });

      currentNotification.show();
    } catch (error) {
      if (notification) {
        activeNotifications.delete(notification);
      }
      console.error('[notifications] Failed to show OS notification:', error);
    }
  };

  const tickDailySummaryReminder = () => {
    const settings = options.getSettings();
    const enabled = settings?.notifications?.dailySummary?.enabled ?? true;
    const targetTime = settings?.notifications?.dailySummary?.time ?? '21:00';
    if (!enabled) return;

    const parsedTarget = parseHourMinute(targetTime);
    if (!parsedTarget) return;

    const current = now();
    const targetAt = new Date(
      current.getFullYear(),
      current.getMonth(),
      current.getDate(),
      parsedTarget.hour,
      parsedTarget.minute,
      0,
      0,
    );
    // FOC-07: 当日补发窗口（targetAt <= current < 次日 00:00），且去重键包含目标 HH:mm。
    if (current.getTime() < targetAt.getTime()) return;

    const reminderKey = `${toDateKey(current)}:${parsedTarget.normalized}`;
    if (lastDailySummaryKey === reminderKey) return;

    lastDailySummaryKey = reminderKey;
    showNotification({
      title: '每日总结时间到了',
      body: '今天也辛苦了，花几分钟回顾一下吧。',
      page: 'daily-summary',
    });
  };

  const resolveFocusIntervalMs = (intervalMinutes?: number): number => {
    const configuredMinutes = intervalMinutes
      ?? options.getSettings()?.notifications?.focusReminder?.interval
      ?? DEFAULT_FOCUS_REMINDER_INTERVAL_MINUTES;
    const safeMinutes = typeof configuredMinutes === 'number'
      && Number.isFinite(configuredMinutes)
      && configuredMinutes > 0
      ? Math.max(1, configuredMinutes)
      : DEFAULT_FOCUS_REMINDER_INTERVAL_MINUTES;
    return safeMinutes * 60 * 1000;
  };

  const isFocusReminderEnabled = (enabled?: boolean): boolean =>
    enabled ?? options.getSettings()?.notifications?.focusReminder?.enabled ?? true;

  const getFocusSessionKey = (startedAtMs: number | null): string => (
    typeof startedAtMs === 'number' && Number.isFinite(startedAtMs)
      ? String(startedAtMs)
      : 'unknown'
  );

  const tickFocusReminder = (
    payload: FocusSessionReminderPayload,
    overrides: { enabled?: boolean; intervalMinutes?: number } = {},
  ) => {
    if (payload.status !== 'running') {
      if (payload.status === 'idle' || payload.status === 'completed') {
        lastFocusReminderKey = null;
        lastCycleReminderIndex = 0;
        lastCycleCumulativeMs = 0;
        lastCycleIntervalMs = null;
        lastNonCycleSessionKey = null;
        lastNonCycleReminderIndex = 0;
        lastNonCycleIntervalMs = null;
      }
      return;
    }

    if (!isFocusReminderEnabled(overrides.enabled)) return;

    // D-12 / FOC-08: 番茄钟休息阶段跳过久坐提醒。
    if (payload.cycle && payload.cycle.phase !== 'focus') {
      return;
    }

    const isCycleFocus = payload.cycle?.phase === 'focus';
    const rawElapsedMs = isCycleFocus
      && typeof payload.cumulativeFocusMs === 'number'
      && Number.isFinite(payload.cumulativeFocusMs)
      ? payload.cumulativeFocusMs
      : payload.elapsedMs;
    const elapsedMs = typeof rawElapsedMs === 'number' && Number.isFinite(rawElapsedMs)
      ? Math.max(0, rawElapsedMs)
      : 0;
    const intervalMs = resolveFocusIntervalMs(overrides.intervalMinutes);
    const reminderIndex = Math.floor(elapsedMs / intervalMs);

    if (isCycleFocus) {
      if (elapsedMs < lastCycleCumulativeMs) {
        lastCycleReminderIndex = 0;
        lastFocusReminderKey = null;
      } else if (lastCycleIntervalMs !== null && lastCycleIntervalMs !== intervalMs) {
        // 间隔变更时按新间隔重设基准，避免立即补发或重复提醒。
        lastCycleReminderIndex = reminderIndex;
        lastCycleIntervalMs = intervalMs;
        lastCycleCumulativeMs = elapsedMs;
        return;
      }
      lastCycleCumulativeMs = elapsedMs;
      lastCycleIntervalMs = intervalMs;
      if (reminderIndex < 1 || reminderIndex <= lastCycleReminderIndex) return;

      lastCycleReminderIndex = reminderIndex;
      lastFocusReminderKey = `cycle:${intervalMs}:${reminderIndex}`;
    } else {
      const sessionKey = getFocusSessionKey(payload.startedAtMs);
      if (sessionKey !== lastNonCycleSessionKey) {
        lastNonCycleSessionKey = sessionKey;
        lastNonCycleReminderIndex = 0;
        lastNonCycleIntervalMs = intervalMs;
      } else if (lastNonCycleIntervalMs !== null && lastNonCycleIntervalMs !== intervalMs) {
        lastNonCycleReminderIndex = reminderIndex;
        lastNonCycleIntervalMs = intervalMs;
        return;
      }
      lastNonCycleIntervalMs = intervalMs;
      if (reminderIndex < 1 || reminderIndex <= lastNonCycleReminderIndex) return;

      const reminderKey = `${sessionKey}:${intervalMs}:${reminderIndex}`;
      if (lastFocusReminderKey === reminderKey) return;

      lastNonCycleReminderIndex = reminderIndex;
      lastFocusReminderKey = reminderKey;
    }

    showNotification({
      title: '该休息一下了',
      body: '你已经专注很久了，起身活动一下吧。',
      page: 'focus-timer',
    });
  };

  const syncFocusReminderState = (payload: FocusReminderStatePayload) => {
    if (!payload || typeof payload !== 'object') return;
    const safeEnabled = typeof payload.enabled === 'boolean' ? payload.enabled : undefined;
    const safeInterval = typeof payload.intervalMinutes === 'number' && Number.isFinite(payload.intervalMinutes)
      ? payload.intervalMinutes
      : undefined;
    const safeStartedAt = typeof payload.startedAtMs === 'number' && Number.isFinite(payload.startedAtMs)
      ? payload.startedAtMs
      : null;
    const safeElapsed = typeof payload.elapsedMs === 'number' && Number.isFinite(payload.elapsedMs)
      ? Math.max(0, payload.elapsedMs)
      : 0;
    const safeCumulativeFocusMs = typeof payload.cumulativeFocusMs === 'number'
      && Number.isFinite(payload.cumulativeFocusMs)
      ? Math.max(0, payload.cumulativeFocusMs)
      : undefined;
    const status: FocusSessionReminderPayload['status'] = payload.isRunning === true
      ? 'running'
      : (payload.isRunning === false && payload.elapsedMs === 0 && payload.startedAtMs === null ? 'idle' : 'paused');
    tickFocusReminder({
      status,
      startedAtMs: safeStartedAt,
      elapsedMs: safeElapsed,
      ...(payload.cycle !== undefined ? { cycle: payload.cycle } : {}),
      ...(safeCumulativeFocusMs !== undefined ? { cumulativeFocusMs: safeCumulativeFocusMs } : {}),
    }, {
      enabled: safeEnabled,
      intervalMinutes: safeInterval,
    });
  };

  const syncFocusSessionSnapshot = (snapshot: FocusSessionReminderPayload) => {
    tickFocusReminder(snapshot);
  };

  const startDailySummaryScheduler = () => {
    if (dailyTimer) return;
    tickDailySummaryReminder();
    dailyTimer = setIntervalFn(() => {
      tickDailySummaryReminder();
    }, DAILY_TICK_MS);
  };

  const dispose = () => {
    if (dailyTimer) {
      clearIntervalFn(dailyTimer);
      dailyTimer = null;
    }
    for (const notification of activeNotifications) {
      try {
        if (typeof notification.close === 'function') {
          notification.close();
        }
      } catch {
        // Ignore cleanup errors during dispose
      }
    }
    activeNotifications.clear();
  };

  return {
    tickDailySummaryReminder,
    startDailySummaryScheduler,
    syncFocusReminderState,
    syncFocusSessionSnapshot,
    dispose,
  };
};
