import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getDB } from '../services/db';

describe('Export path (e2e-like)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('repairs stored file path into directory on startup', async () => {
    const dbUpdate = vi.fn(async () => ({}));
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
      dbUpdate,
    };

    const data = await getDB();
    expect(data.settings?.general.exportPath).toBe('C:\\Users\\sky\\Desktop');
    expect(data.settings?.focus.sounds.volume).toBe(20);
    expect(data.settings?.focus.sounds.enabled).toBe(true);
    expect(data.settings?.interface.closeAction).toBe('ask');
    expect(dbUpdate).toHaveBeenCalledWith('settings', expect.objectContaining({
      general: expect.objectContaining({ exportPath: 'C:\\Users\\sky\\Desktop' }),
    }));
  });
});
