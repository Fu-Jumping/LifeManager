import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_UPDATED_EVENT, replaceAllData } from './db';

describe('replaceAllData', () => {
  beforeEach(() => {
    (window as any).electronAPI = {
      dbReplaceAll: vi.fn(async () => ({
        tasks: [],
        habits: [],
        habitRecords: [],
        focusLogs: [],
        progressRecords: [{ id: 'progress-1' }],
        countdowns: [],
        journals: {},
        dailyStats: [],
        courses: [],
        courseExceptions: [],
        semesters: [],
        weeklyReviews: [],
        sleepRecords: [{ id: 'sleep-1' }],
        dietRecords: [{ id: 'diet-1' }],
        waterRecords: [{ date: '2026-03-19' }],
        settings: {
          general: { username: 'Sky', theme: 'auto', signature: 'To be a better self', greetings: {}, exportPath: 'C:\\Exports' },
          companion: { useCustomName: false, customName: '', tone: 'gentle', nameUsage: 'balanced', lateNightCare: true, focusCare: true },
          schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
          focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
          notifications: { dailySummary: { enabled: true, time: '21:00' }, focusReminder: { enabled: true, interval: 120 } },
          interface: { showSplashScreen: true, buttonSfxEnabled: true, closeAction: 'ask' },
          diet: { dailyWaterGoal: 2000 },
        },
      })),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as any).electronAPI;
  });

  it('replaces the whole snapshot through IPC and emits updates for restored collections', async () => {
    const received: Array<{ key: string; value: unknown }> = [];
    const handler = (event: Event) => {
      received.push((event as CustomEvent).detail);
    };
    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);

    try {
      await replaceAllData({
        tasks: [],
        habits: [],
      } as any);
    } finally {
      window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
    }

    expect((window as any).electronAPI.dbReplaceAll).toHaveBeenCalledWith({
      tasks: [],
      habits: [],
    });
    expect(received).toEqual(
      expect.arrayContaining([
        { key: 'progressRecords', value: [{ id: 'progress-1' }] },
        { key: 'sleepRecords', value: [{ id: 'sleep-1' }] },
        { key: 'dietRecords', value: [{ id: 'diet-1' }] },
        { key: 'waterRecords', value: [{ date: '2026-03-19' }] },
        expect.objectContaining({
          key: 'settings',
          value: expect.objectContaining({
            general: expect.objectContaining({ exportPath: 'C:\\Exports' }),
            interface: expect.objectContaining({ closeAction: 'ask' }),
          }),
        }),
      ]),
    );
  });
});
