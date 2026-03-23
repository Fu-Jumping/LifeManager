import { describe, it, expect, vi, beforeEach } from 'vitest';
import { clearAllData, DB_UPDATED_EVENT } from './db';

describe('clearAllData', () => {
  beforeEach(() => {
    (window as any).electronAPI = {
      dbClearAll: vi.fn(async () => ({
        tasks: [],
        habits: [],
        habitRecords: [],
        focusLogs: [],
        countdowns: [],
        journals: {},
        dailyStats: [],
        courses: [],
        courseExceptions: [],
        semesters: [],
        weeklyReviews: [],
        sleepRecords: [],
        dietRecords: [],
        waterRecords: [],
        settings: {
          general: { username: 'User', theme: 'light', signature: 'To be a better self', greetings: {}, exportPath: 'C:\\Exports' },
          companion: { useCustomName: false, customName: '', tone: 'gentle', nameUsage: 'balanced', lateNightCare: true, focusCare: true },
          schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
          focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
          notifications: { dailySummary: { enabled: true, time: '21:00' }, focusReminder: { enabled: true, interval: 120 } },
          interface: { showSplashScreen: true, buttonSfxEnabled: true, closeAction: 'tray' },
          diet: { dailyWaterGoal: 2000 },
        },
      })),
    };
  });

  it('会通过 IPC 原子清空并派发 dailyStats 清空事件', async () => {
    const received: any[] = [];
    const handler = (e: any) => received.push(e.detail);
    window.addEventListener(DB_UPDATED_EVENT, handler as any);

    try {
      await clearAllData({ keepSettings: true });
    } finally {
      window.removeEventListener(DB_UPDATED_EVENT, handler as any);
    }

    expect((window as any).electronAPI.dbClearAll).toHaveBeenCalledWith({ keepSettings: true });
      expect(received).toEqual(
      expect.arrayContaining([
        { key: 'focusLogs', value: [] },
        { key: 'dailyStats', value: [] },
        {
          key: 'settings',
          value: expect.objectContaining({
            general: expect.objectContaining({ exportPath: 'C:\\Exports' }),
            interface: expect.objectContaining({ closeAction: 'tray' }),
          }),
        },
      ]),
    );
  });
});
