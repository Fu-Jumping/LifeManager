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
  restoreMainWindow: () => void;
  openPage: (page: ReminderPage) => void;
  now?: () => Date;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
};

type NotificationPayload = {
  title: string;
  body: string;
  page: ReminderPage;
};

const DAILY_TICK_MS = 30 * 1000;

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
  const setTimeoutFn = options.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
  const setIntervalFn = options.setIntervalFn ?? setInterval;
  const clearIntervalFn = options.clearIntervalFn ?? clearInterval;

  let lastDailySummaryDate: string | null = null;
  let dailyTimer: ReturnType<typeof setInterval> | null = null;
  let focusTimer: ReturnType<typeof setTimeout> | null = null;

  const showNotification = ({ title, body, page }: NotificationPayload) => {
    const notification = new Notification({
      title,
      body,
      silent: false,
    });

    notification.on('click', () => {
      options.restoreMainWindow();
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

  const clearFocusTimer = () => {
    if (!focusTimer) return;
    clearTimeoutFn(focusTimer);
    focusTimer = null;
  };

  const scheduleFocusAfter = (delayMs: number) => {
    clearFocusTimer();
    focusTimer = setTimeoutFn(() => {
      showNotification({
        title: '该休息一下了',
        body: '你已经专注很久了，起身活动一下吧。',
        page: 'focus-timer',
      });
      scheduleFocusAfter(delayMs);
    }, delayMs);
  };

  const syncFocusReminderState = (payload: FocusReminderStatePayload) => {
    clearFocusTimer();

    if (!payload.enabled || !payload.isRunning) return;
    if (!payload.intervalMinutes || payload.intervalMinutes <= 0) return;

    const intervalMs = payload.intervalMinutes * 60 * 1000;
    const activeMs = payload.startedAtMs ? Math.max(0, now().getTime() - payload.startedAtMs) : 0;
    const elapsedTotalMs = Math.max(0, payload.elapsedMs + activeMs);
    const mod = elapsedTotalMs % intervalMs;
    const delayMs = mod === 0 ? intervalMs : intervalMs - mod;
    scheduleFocusAfter(delayMs);
  };

  const startDailySummaryScheduler = () => {
    if (dailyTimer) return;
    tickDailySummaryReminder();
    dailyTimer = setIntervalFn(() => {
      tickDailySummaryReminder();
    }, DAILY_TICK_MS);
  };

  const dispose = () => {
    clearFocusTimer();
    if (dailyTimer) {
      clearIntervalFn(dailyTimer);
      dailyTimer = null;
    }
  };

  return {
    tickDailySummaryReminder,
    startDailySummaryScheduler,
    syncFocusReminderState,
    dispose,
  };
};
