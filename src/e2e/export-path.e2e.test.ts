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
        },
      })),
      dbUpdate,
    };

    const data = await getDB();
    expect(data.settings.general.exportPath).toBe('C:\\Users\\sky\\Desktop');
    expect(dbUpdate).toHaveBeenCalledWith('settings', expect.objectContaining({
      general: expect.objectContaining({ exportPath: 'C:\\Users\\sky\\Desktop' }),
    }));
  });
});

