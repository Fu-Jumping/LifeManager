import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getDB } from '../services/db';
import { resetRawDbSnapshotForTests } from '../services/dbSnapshot';

describe('Export path (e2e-like)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetRawDbSnapshotForTests();
    delete (window as { __lmRawDbSnapshotPromise?: unknown }).__lmRawDbSnapshotPromise;
  });

  it('AUD-092: preserves extension-like directory names (treatAsDirectory) and repairs trailing-slash exportPath on startup', async () => {
    // 1. Directory ending with .png / .jpg is preserved without truncating to parent
    const dbUpdateKeep = vi.fn(async () => ({}));
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({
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
          general: { exportPath: 'C:\\Users\\sky\\Desktop\\0.jpg' },
          focus: { sounds: { volume: 20 } },
          interface: { showSplashScreen: false },
        },
      })),
      dbUpdate: dbUpdateKeep,
    };

    const preserved = await getDB();
    expect(preserved.settings?.general.exportPath).toBe('C:\\Users\\sky\\Desktop\\0.jpg');
    expect(preserved.settings?.focus.sounds.volume).toBe(20);
    expect(preserved.settings?.focus.sounds.enabled).toBe(true);
    expect(preserved.settings?.interface.closeAction).toBe('ask');
    expect(dbUpdateKeep).not.toHaveBeenCalled();

    // 2. Trailing slash on stored directory path is normalized and persisted on startup
    resetRawDbSnapshotForTests();
    const dbUpdateRepair = vi.fn(async () => ({}));
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({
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
          general: { exportPath: 'C:\\Users\\sky\\Desktop\\' },
          focus: { sounds: { volume: 20 } },
          interface: { showSplashScreen: false },
        },
      })),
      dbUpdate: dbUpdateRepair,
    };

    const repaired = await getDB();
    expect(repaired.settings?.general.exportPath).toBe('C:\\Users\\sky\\Desktop');
    expect(repaired.settings?.focus.sounds.volume).toBe(20);
    expect(repaired.settings?.focus.sounds.enabled).toBe(true);
    expect(repaired.settings?.interface.closeAction).toBe('ask');
    expect(dbUpdateRepair).toHaveBeenCalledWith('settings', expect.objectContaining({
      general: expect.objectContaining({ exportPath: 'C:\\Users\\sky\\Desktop' }),
    }));
  });
});
