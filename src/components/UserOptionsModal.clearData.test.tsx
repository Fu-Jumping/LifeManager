import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import UserOptionsModal from './UserOptionsModal';

vi.mock('../services/syncManager', () => ({
  syncManager: {
    getShellState: vi.fn(async () => ({
      deviceId: 'device-1',
      syncEnabled: false,
      pendingOutboxCount: 0,
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: null,
      serverConfigured: false,
      authPhase: 'empty',
      devicePhase: 'anonymous',
      canSync: false,
    })),
    setSyncEnabled: vi.fn(),
    syncNow: vi.fn(),
  },
}));

vi.mock('../services/db', () => {
  const settings = {
    general: { username: 'User', theme: 'light', signature: 'To be a better self', greetings: {} },
    companion: { useCustomName: false, customName: '', tone: 'gentle', nameUsage: 'balanced', lateNightCare: true, focusCare: true },
    schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
    focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
    notifications: { dailySummary: { enabled: true, time: '21:00' }, focusReminder: { enabled: true, interval: 120 } },
    interface: { showSplashScreen: true, buttonSfxEnabled: true, closeAction: 'ask' },
    diet: { dailyWaterGoal: 2000 },
    dailySummary: {
      sections: {
        sleep: true,
        focus: true,
        diet: true,
        journal: true,
        tasks: true,
        projectProgress: true,
        habits: true,
        tomorrowTasks: true,
      },
    },
    sync: { serverBaseUrl: undefined },
  };

  return {
    DEFAULT_SETTINGS: settings,
    normalizeSettings: vi.fn((value) => ({ settings: { ...settings, ...value }, userSettings: {}, deviceSettings: {} })),
    getDB: vi.fn(async () => ({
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
      settings,
    })),
    updateDB: vi.fn(async () => ({})),
    replaceAllData: vi.fn(async () => ({})),
    clearAllData: vi.fn(async () => ({})),
    DB_UPDATED_EVENT: 'lifemanager:db-updated',
  };
});

describe('UserOptionsModal 清除所有数据确认', () => {
  const LAZY_OPTIONS_TIMEOUT_MS = 60000;

  beforeEach(() => {
    vi.useRealTimers();
  });

  it('仅当输入“删除”时允许确认并触发清空', async () => {
    const { clearAllData } = await import('../services/db');

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(
      await screen.findByRole(
        'button',
        { name: /清除所有数据/ },
        { timeout: LAZY_OPTIONS_TIMEOUT_MS },
      ),
    );

    await waitFor(() => {
      expect(screen.getAllByRole('dialog').length).toBeGreaterThan(1);
    });

    const dialogs = screen.getAllByRole('dialog');
    const confirmDialog = dialogs[dialogs.length - 1] as HTMLElement;

    const okBtn = within(confirmDialog).getByRole('button', { name: '清除数据' });
    expect(okBtn).toBeDisabled();

    const input = within(confirmDialog).getByPlaceholderText('删除');
    fireEvent.change(input, { target: { value: '删除' } });

    await waitFor(() => {
      expect(okBtn).not.toBeDisabled();
    });

    fireEvent.click(okBtn);

    await waitFor(() => {
      expect(clearAllData).toHaveBeenCalledTimes(1);
    });
  }, LAZY_OPTIONS_TIMEOUT_MS);
});
