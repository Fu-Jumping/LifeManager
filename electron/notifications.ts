import * as electron from 'electron';
import type { FocusCycleState } from '../src/shared/focusSessionTypes';
import {
  formatLogicalDate,
  normalizeDayStartHour,
  parseHourMinute as parseClockHourMinute,
  resolveLogicalDateTime,
} from '../src/utils/logicalDate';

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
  schedule?: {
    dayStartHour?: number;
  };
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
  getPersistedDailySummaryKey?: () => string | null | undefined;
  setPersistedDailySummaryKey?: (key: string) => void;
};

type NotificationPayload = {
  title: string;
  body: string;
  page: ReminderPage;
};

const DAILY_TICK_MS = 30 * 1000;
const DEFAULT_FOCUS_REMINDER_INTERVAL_MINUTES = 120;

const parseNotificationHourMinute = (raw?: string): { hour: number; minute: number; normalized: string } | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d{1,2}:\d{2}$/.test(trimmed)) return null;
  const parsed = parseClockHourMinute(trimmed, { allow24: false });
  if (!parsed) return null;
  return {
    hour: parsed.hour,
    minute: parsed.minute,
    normalized: `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`,
  };
};

export const createNotificationManager = (options: NotificationManagerOptions) => {
  const now = options.now ?? (() => new Date());
  const setIntervalFn = options.setIntervalFn ?? setInterval;
  const clearIntervalFn = options.clearIntervalFn ?? clearInterval;

  let lastDailySummaryKey: string | null = (() => {
    const persisted = options.getPersistedDailySummaryKey?.();
    return typeof persisted === 'string' && persisted.length > 0 ? persisted : null;
  })();
  let dailyTimer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  let lastFocusReminderKey: string | null = null;
  let lastCycleReminderIndex = 0;
  let lastCycleCumulativeMs = 0;
  let lastCycleIntervalMs: number | null = null;
  let lastNonCycleSessionKey: string | null = null;
  let lastNonCycleReminderIndex = 0;
  let lastNonCycleIntervalMs: number | null = null;
  const activeNotifications = new Set<Electron.Notification>();

  const safeGetSettings = (): { ok: true; value: SettingsShape | null | undefined } | { ok: false } => {
    try {
      return { ok: true, value: options.getSettings() };
    } catch (error) {
      console.error('[notifications] Failed to read settings:', error);
      return { ok: false };
    }
  };

  const showNotification = ({ title, body, page }: NotificationPayload) => {
    if (disposed) return;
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
        if (disposed) return;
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
    if (disposed) return;
    const settingsResult = safeGetSettings();
    if (!settingsResult.ok) return;
    const settings = settingsResult.value;
    const enabled = settings?.notifications?.dailySummary?.enabled ?? true;
    const targetTime = settings?.notifications?.dailySummary?.time ?? '21:00';
    if (!enabled) return;

    const parsedTarget = parseNotificationHourMinute(targetTime);
    if (!parsedTarget) return;

    const dayStartHour = normalizeDayStartHour(settings?.schedule?.dayStartHour);
    const current = now();
    const logicalToday = formatLogicalDate(current, dayStartHour);
    if (!logicalToday) return;

    const targetAt = resolveLogicalDateTime(
      logicalToday,
      parsedTarget.normalized,
      dayStartHour,
      'logical',
    );
    // FOC-07: 按逻辑日计算目标时刻与补发窗口（targetAt <= current < 次日逻辑换日点），且去重键持久化并包含目标 HH:mm。
    if (!targetAt.isValid() || current.getTime() < targetAt.valueOf()) return;

    const reminderKey = `${logicalToday}:${parsedTarget.normalized}`;
    const persistedKey = options.getPersistedDailySummaryKey?.();
    if (lastDailySummaryKey === reminderKey || persistedKey === reminderKey) {
      lastDailySummaryKey = reminderKey;
      return;
    }

    lastDailySummaryKey = reminderKey;
    try {
      options.setPersistedDailySummaryKey?.(reminderKey);
    } catch (error) {
      console.error('[notifications] Failed to persist daily summary reminder key:', error);
    }
    showNotification({
      title: '每日总结时间到了',
      body: '今天也辛苦了，花几分钟回顾一下吧。',
      page: 'daily-summary',
    });
  };

  const resolveFocusIntervalMs = (intervalMinutes?: number): number => {
    const settingsResult = intervalMinutes === undefined ? safeGetSettings() : null;
    const configuredMinutes = intervalMinutes
      ?? (settingsResult?.ok ? settingsResult.value?.notifications?.focusReminder?.interval : undefined)
      ?? DEFAULT_FOCUS_REMINDER_INTERVAL_MINUTES;
    const safeMinutes = typeof configuredMinutes === 'number'
      && Number.isFinite(configuredMinutes)
      && configuredMinutes > 0
      ? Math.max(1, configuredMinutes)
      : DEFAULT_FOCUS_REMINDER_INTERVAL_MINUTES;
    return safeMinutes * 60 * 1000;
  };

  const isFocusReminderEnabled = (enabled?: boolean): boolean => {
    if (enabled !== undefined) return enabled;
    const settingsResult = safeGetSettings();
    if (!settingsResult.ok) return false;
    return settingsResult.value?.notifications?.focusReminder?.enabled ?? true;
  };

  const getFocusSessionKey = (startedAtMs: number | null): string => (
    typeof startedAtMs === 'number' && Number.isFinite(startedAtMs)
      ? String(startedAtMs)
      : 'unknown'
  );

  const tickFocusReminder = (
    payload: FocusSessionReminderPayload,
    overrides: { enabled?: boolean; intervalMinutes?: number } = {},
  ) => {
    if (disposed) return;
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
      : (payload.isRunning === false && safeElapsed === 0 && safeStartedAt === null ? 'idle' : 'paused');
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
    if (disposed || dailyTimer) return;
    tickDailySummaryReminder();
    dailyTimer = setIntervalFn(() => {
      tickDailySummaryReminder();
    }, DAILY_TICK_MS);
    (dailyTimer as { unref?: () => void } | null)?.unref?.();
  };

  const dispose = () => {
    disposed = true;
    if (dailyTimer) {
      clearIntervalFn(dailyTimer);
      dailyTimer = null;
    }
    for (const notification of activeNotifications) {
      try {
        if (typeof notification.removeAllListeners === 'function') {
          notification.removeAllListeners();
        }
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
