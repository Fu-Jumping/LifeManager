import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

describe('UserOptionsModal lazy tab loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('renders the about tab without importing sync or data tab modules', async () => {
    vi.doMock('./settings/UserOptionsSyncTab', () => {
      throw new Error('UserOptionsSyncTab should not be imported for the about tab');
    });
    vi.doMock('./settings/UserOptionsDataTab', () => {
      throw new Error('UserOptionsDataTab should not be imported for the about tab');
    });
    vi.doMock('./settings/UserOptionsAboutTab', () => ({
      default: () => <div data-testid="user-options-about-tab" />,
    }));

    vi.doMock('../services/syncManager', () => ({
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
        resetDeviceRegistration: vi.fn(),
      },
    }));

    vi.doMock('../services/deviceDiagnostics', () => ({
      deviceDiagnosticsService: {
        listDevices: vi.fn(async () => []),
        removeDevice: vi.fn(async () => undefined),
      },
    }));

    vi.doMock('../commands/settings', () => ({
      saveSettings: vi.fn(async (settings) => ({ settings })),
    }));

    vi.doMock('../services/db', () => {
      const settings = {
        general: { username: 'User', theme: 'light', signature: 'sig', greetings: {} },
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
        clearAllData: vi.fn(async () => ({})),
        replaceAllData: vi.fn(async () => ({})),
      };
    });

    const { default: UserOptionsModal } = await import('./UserOptionsModal');

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="about" />
      </AntdApp>,
    );

    expect(await screen.findByTestId('user-options-about-tab')).toBeInTheDocument();
  });

  it('falls back to the display tab when the hidden sync entry is requested', async () => {
    vi.doMock('./settings/UserOptionsAboutTab', () => {
      throw new Error('UserOptionsAboutTab should not be imported for the sync tab');
    });
    vi.doMock('./settings/UserOptionsDataTab', () => {
      throw new Error('UserOptionsDataTab should not be imported for the sync tab');
    });
    vi.doMock('./settings/UserOptionsDisplayTab', () => ({
      default: () => <div data-testid="user-options-display-tab" />,
    }));

    vi.doMock('../services/syncManager', () => ({
      syncManager: {
        getShellState: vi.fn(async () => ({
          deviceId: 'device-1',
          syncEnabled: true,
          pendingOutboxCount: 2,
          lastPullAt: null,
          lastPushAt: null,
          lastSuccessfulSyncAt: null,
          deviceRegisteredAt: null,
          serverConfigured: true,
          authPhase: 'active',
          devicePhase: 'needs-registration',
          canSync: true,
        })),
        setSyncEnabled: vi.fn(),
        syncNow: vi.fn(),
        resetDeviceRegistration: vi.fn(),
      },
    }));

    vi.doMock('../services/deviceDiagnostics', () => ({
      deviceDiagnosticsService: {
        listDevices: vi.fn(async () => []),
        removeDevice: vi.fn(async () => undefined),
      },
    }));

    vi.doMock('../commands/settings', () => ({
      saveSettings: vi.fn(async (settings) => ({ settings })),
    }));

    vi.doMock('../services/db', () => {
      const settings = {
        general: { username: 'User', theme: 'light', signature: 'sig', greetings: {} },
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
        sync: { serverBaseUrl: 'https://sync.example.com/api' },
      };

      return {
        DEFAULT_SETTINGS: settings,
        normalizeSettings: vi.fn((value) => ({ settings: { ...settings, ...value }, userSettings: {}, deviceSettings: {} })),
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
        clearAllData: vi.fn(async () => ({})),
        replaceAllData: vi.fn(async () => ({})),
      };
    });

    const { default: UserOptionsModal } = await import('./UserOptionsModal');

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="sync" />
      </AntdApp>,
    );

    expect(await screen.findByTestId('user-options-display-tab')).toBeInTheDocument();
  });
});
