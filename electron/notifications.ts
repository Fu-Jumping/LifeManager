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

  const showNotification = ({ title, body, page }: NotificationPayload) => {
    const notification = new Notification({
      title,
      body,
      silent: false,
    });

    notification.on('click', () => {
      options.openPage(page);
    });

    notification.show();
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
      ? configuredMinutes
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
    if (!isFocusReminderEnabled(overrides.enabled)) return;

    if (payload.status !== 'running') {
      if (payload.status === 'idle' || payload.status === 'completed') {
        lastFocusReminderKey = null;
        lastCycleReminderIndex = 0;
        lastCycleCumulativeMs = 0;
        lastCycleIntervalMs = null;
      }
      return;
    }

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
      if (
        elapsedMs < lastCycleCumulativeMs
        || (lastCycleIntervalMs !== null && lastCycleIntervalMs !== intervalMs)
      ) {
        lastCycleReminderIndex = 0;
        lastFocusReminderKey = null;
      }
      lastCycleCumulativeMs = elapsedMs;
      lastCycleIntervalMs = intervalMs;
      if (reminderIndex < 1 || reminderIndex <= lastCycleReminderIndex) return;

      lastCycleReminderIndex = reminderIndex;
      lastFocusReminderKey = `cycle:${intervalMs}:${reminderIndex}`;
    } else {
      if (reminderIndex < 1) return;

      const reminderKey = `${getFocusSessionKey(payload.startedAtMs)}:${intervalMs}:${reminderIndex}`;
      if (lastFocusReminderKey === reminderKey) return;

      lastFocusReminderKey = reminderKey;
    }

    showNotification({
      title: '该休息一下了',
      body: '你已经专注很久了，起身活动一下吧。',
      page: 'focus-timer',
    });
  };

  const syncFocusReminderState = (payload: FocusReminderStatePayload) => {
    tickFocusReminder({
      status: payload.isRunning ? 'running' : 'paused',
      startedAtMs: payload.startedAtMs,
      elapsedMs: payload.elapsedMs,
    }, {
      enabled: payload.enabled,
      intervalMinutes: payload.intervalMinutes,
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
  };

  return {
    tickDailySummaryReminder,
    startDailySummaryScheduler,
    syncFocusReminderState,
    syncFocusSessionSnapshot,
    dispose,
  };
};
