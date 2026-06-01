import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDB, updateDB } from './db';

describe('db.getDB diet fields', () => {
  const baseDb = {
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
  };

  beforeEach(() => {
    (window as any).electronAPI = {
      dbRead: vi.fn(),
      dbUpdate: vi.fn(),
      dbWrite: vi.fn(),
      getPathForFile: vi.fn(),
      minimize: vi.fn(),
      toggleMaximize: vi.fn(),
      close: vi.fn(),
      onMaximizedChange: vi.fn(),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as any).electronAPI;
  });

  it('fills missing dietRecords and waterRecords as empty arrays', async () => {
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      settings: {
        general: { username: 'User', theme: 'light' },
        schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
        focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
        notifications: { dailySummary: { enabled: true, time: '21:00' }, focusReminder: { enabled: true, interval: 120 } },
        interface: { showSplashScreen: true, buttonSfxEnabled: true },
      },
    });

    const db = await getDB();
    expect(Array.isArray((db as any).dietRecords)).toBe(true);
    expect(Array.isArray((db as any).waterRecords)).toBe(true);
  });

  it('fills missing task-related collections before recurring-task migration runs', async () => {
    (window as any).electronAPI.dbRead.mockResolvedValue({
      settings: {
        general: { username: 'User', theme: 'light' },
        schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
        focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
        notifications: { dailySummary: { enabled: true, time: '21:00' }, focusReminder: { enabled: true, interval: 120 } },
        interface: { showSplashScreen: true, buttonSfxEnabled: true },
      },
    });

    const db = await getDB();
    expect(db.tasks).toEqual([]);
    expect(db.taskOccurrences).toEqual([]);
    expect(db.habits).toEqual([]);
    expect(db.focusLogs).toEqual([]);
  });

  it('rejects write attempts when database persistence is unavailable', async () => {
    delete (window as any).electronAPI;

    await expect(updateDB('dietRecords', [])).rejects.toThrow(
      'Database persistence is unavailable',
    );
  });
});
