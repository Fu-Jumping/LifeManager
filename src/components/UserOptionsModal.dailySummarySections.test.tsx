import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const { saveSettingsMock } = vi.hoisted(() => ({
  saveSettingsMock: vi.fn(async (settings) => ({
    settings,
  })),
}));

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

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
    general: {
      username: 'User',
      theme: 'auto',
      signature: 'sig',
      exportPath: 'C:\\Exports',
      greetings: {},
    },
    companion: {
      useCustomName: false,
      customName: '',
      tone: 'gentle',
      nameUsage: 'balanced',
      lateNightCare: true,
      focusCare: true,
    },
    schedule: {
      startHour: 7,
      endHour: 23,
      startOfWeek: 1,
      dayStartHour: 0,
      timeFormat: '24h',
      dateFormat: 'YYYY-MM-DD',
      dateSeparator: '-',
    },
    focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
    notifications: {
      dailySummary: { enabled: true, time: '21:00' },
      focusReminder: { enabled: true, interval: 120 },
    },
    interface: { showSplashScreen: true, buttonSfxEnabled: true, closeAction: 'ask' },
    diet: { dailyWaterGoal: 2000 },
    dailySummary: {
      sections: {
        sleep: true,
        focus: false,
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
    normalizeSettings: vi.fn((value) => ({ settings: value ?? settings, userSettings: {}, deviceSettings: {} })),
    getDB: vi.fn(async () => ({
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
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
    clearAllData: vi.fn(async () => ({})),
    replaceAllData: vi.fn(async () => ({})),
    DB_UPDATED_EVENT: 'lifemanager:db-updated',
  };
});

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('UserOptionsModal daily summary sections', () => {
  beforeEach(() => {
    saveSettingsMock.mockClear();
    (window as any).electronAPI = {
      getAppVersion: vi.fn(async () => '2.2.1'),
    };
  });

  it('loads and saves daily summary section visibility settings', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /每日总结/ }));

    const focusItem = await screen.findByText('显示今日专注');
    const focusSwitch = within(focusItem.closest('.ant-form-item') as HTMLElement).getByRole('switch');
    const tasksItem = screen.getByText('显示任务板块');
    const tasksSwitch = within(tasksItem.closest('.ant-form-item') as HTMLElement).getByRole('switch');

    expect(focusSwitch).toHaveAttribute('aria-checked', 'false');
    expect(tasksSwitch).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(focusSwitch);
    fireEvent.click(tasksSwitch);
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          dailySummary: {
            sections: expect.objectContaining({
              focus: true,
              tasks: false,
            }),
          },
        }),
      );
    });
  });
});
