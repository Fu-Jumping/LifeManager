import * as electron from 'electron';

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

const toHm = (date: Date): string => {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
};

export const createNotificationManager = (options: NotificationManagerOptions) => {
  const now = options.now ?? (() => new Date());
  const setIntervalFn = options.setIntervalFn ?? setInterval;
  const clearIntervalFn = options.clearIntervalFn ?? clearInterval;

  let lastDailySummaryDate: string | null = null;
  let dailyTimer: ReturnType<typeof setInterval> | null = null;
  let lastFocusReminderKey: string | null = null;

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

    const current = now();
    if (toHm(current) !== targetTime) return;

    const today = toDateKey(current);
    if (lastDailySummaryDate === today) return;

    lastDailySummaryDate = today;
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
      }
      return;
    }

    const elapsedMs = typeof payload.elapsedMs === 'number' && Number.isFinite(payload.elapsedMs)
      ? Math.max(0, payload.elapsedMs)
      : 0;
    const intervalMs = resolveFocusIntervalMs(overrides.intervalMinutes);
    const reminderIndex = Math.floor(elapsedMs / intervalMs);

    if (reminderIndex < 1) return;

    const reminderKey = `${getFocusSessionKey(payload.startedAtMs)}:${intervalMs}:${reminderIndex}`;
    if (lastFocusReminderKey === reminderKey) return;

    lastFocusReminderKey = reminderKey;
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
