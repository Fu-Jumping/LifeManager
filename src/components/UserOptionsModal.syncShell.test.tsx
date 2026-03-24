import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const { getShellStateMock, setSyncEnabledMock, syncNowMock, saveSettingsMock } = vi.hoisted(() => ({
  getShellStateMock: vi.fn(async () => ({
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
  setSyncEnabledMock: vi.fn(async () => ({
    deviceId: 'device-1',
    lastPullAt: null,
    lastPushAt: null,
    lastSuccessfulSyncAt: null,
    deviceRegisteredAt: null,
    serverConfigured: true,
    pendingOutboxCount: 2,
    syncEnabled: false,
  })),
  syncNowMock: vi.fn(async () => ({
    registeredDevice: true,
    pushedCount: 1,
    pulledCount: 1,
    appliedCount: 1,
    state: {
      deviceId: 'device-1',
      lastPullAt: '2026-03-23T10:03:00.000Z',
      lastPushAt: '2026-03-23T10:02:00.000Z',
      lastSuccessfulSyncAt: '2026-03-23T10:03:00.000Z',
      deviceRegisteredAt: '2026-03-23T10:01:00.000Z',
      pushCursor: {
        updatedAfter: '2026-03-23T10:03:00.000Z',
        lastSeenId: 'task-2',
      },
      pullCursor: {
        updatedAfter: '2026-03-23T10:03:00.000Z',
        lastSeenId: 'task-2',
      },
      pendingOutboxCount: 0,
      syncEnabled: true,
    },
  })),
  saveSettingsMock: vi.fn(async (settings) => ({
    settings,
  })),
}));

vi.mock('../services/syncManager', () => ({
  syncManager: {
    getShellState: getShellStateMock,
    setSyncEnabled: setSyncEnabledMock,
    syncNow: syncNowMock,
  },
}));

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

vi.mock('../services/db', () => {
  const settings = {
    general: { username: 'User', theme: 'auto', signature: 'sig', exportPath: undefined, greetings: {} },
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

describe('UserOptionsModal sync shell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows sync/account shell status and routes toggle updates through syncManager', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /同步与账号/ })).toBeInTheDocument();
    expect(await screen.findByText('device-1')).toBeInTheDocument();
    expect(screen.getByText('已登录')).toBeInTheDocument();
    expect(screen.getByText('待注册')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '手动同步' })).toBeEnabled();

    const syncToggleLabel = screen.getByText('开启云同步');
    const syncToggleItem = syncToggleLabel.closest('.ant-form-item');
    expect(syncToggleItem).not.toBeNull();
    fireEvent.click(within(syncToggleItem as HTMLElement).getByRole('switch'));

    await waitFor(() => {
      expect(setSyncEnabledMock).toHaveBeenCalledWith(false);
    });
  });

  it('saves sync server URL, refreshes shell state, and triggers manual sync', async () => {
    getShellStateMock
      .mockResolvedValueOnce({
        deviceId: 'device-1',
        syncEnabled: true,
        pendingOutboxCount: 2,
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        serverConfigured: false,
        authPhase: 'active',
        devicePhase: 'needs-registration',
        canSync: false,
      })
      .mockResolvedValueOnce({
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
      });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    const manualSyncButton = await screen.findByRole('button', { name: '手动同步' });
    expect(manualSyncButton).toBeDisabled();

    const serverUrlInput = await screen.findByLabelText('同步服务地址');
    fireEvent.change(serverUrlInput, {
      target: {
        value: ' https://sync-2.example.com/api/ ',
      },
    });

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          sync: expect.objectContaining({
            serverBaseUrl: ' https://sync-2.example.com/api/ ',
          }),
        }),
      );
    });

    await waitFor(() => {
      expect(getShellStateMock).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('button', { name: '手动同步' })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: '手动同步' }));

    await waitFor(() => {
      expect(syncNowMock).toHaveBeenCalledTimes(1);
      expect(getShellStateMock).toHaveBeenCalledTimes(3);
    });
  });
});
