import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const {
  getShellStateMock,
  setSyncEnabledMock,
  resetDeviceRegistrationMock,
  syncNowMock,
  saveAuthSessionMock,
  clearAuthSessionMock,
  saveSettingsMock,
  listDevicesMock,
  removeDeviceMock,
} = vi.hoisted(() => ({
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
  resetDeviceRegistrationMock: vi.fn(async () => ({
    deviceId: 'device-1',
    lastPullAt: '2026-03-23T10:03:00.000Z',
    lastPushAt: '2026-03-23T10:02:00.000Z',
    lastSuccessfulSyncAt: '2026-03-23T10:03:00.000Z',
    deviceRegisteredAt: null,
    pendingOutboxCount: 0,
    syncEnabled: true,
    pushCursor: null,
    pullCursor: null,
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
  saveAuthSessionMock: vi.fn(async () => ({
    session: {
      userId: 'user-1',
      accessToken: 'token-1',
      refreshToken: 'refresh-1',
      expiresAt: '2026-03-23T10:20:00.000Z',
      tokenType: 'Bearer',
      scope: ['sync'],
    },
    updatedAt: '2026-03-23T10:00:00.000Z',
  })),
  clearAuthSessionMock: vi.fn(async () => ({
    session: null,
    updatedAt: null,
  })),
  saveSettingsMock: vi.fn(async (settings) => ({
    settings,
  })),
  listDevicesMock: vi.fn(async () => ([
    {
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '2.2.0',
      registeredAt: '2026-03-23T10:00:00.000Z',
      lastSeenAt: '2026-03-24T09:00:00.000Z',
      syncCursor: {
        updatedAfter: '2026-03-24T09:30:00.000Z',
        lastSeenId: 'task-9',
        lastSeenIdempotencyKey:
          'device-1:tasks:task-9:2026-03-24T09:30:00.000Z:upsert',
        recordedAt: '2026-03-24T09:31:00.000Z',
      },
    },
    {
      deviceId: 'device-remote',
      platform: 'desktop',
      appVersion: '2.1.0',
      registeredAt: '2026-03-22T08:00:00.000Z',
      lastSeenAt: '2026-03-24T08:30:00.000Z',
      syncCursor: null,
    },
  ])),
  removeDeviceMock: vi.fn(async () => undefined),
}));

vi.mock('../services/syncManager', () => ({
  syncManager: {
    getShellState: getShellStateMock,
    setSyncEnabled: setSyncEnabledMock,
    resetDeviceRegistration: resetDeviceRegistrationMock,
    syncNow: syncNowMock,
  },
}));

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

vi.mock('../services/deviceDiagnostics', () => ({
  deviceDiagnosticsService: {
    listDevices: listDevicesMock,
    removeDevice: removeDeviceMock,
  },
}));

vi.mock('../services/authSessionStore', () => ({
  authSessionStore: {
    save: saveAuthSessionMock,
    clear: clearAuthSessionMock,
  },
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

describe('UserOptionsModal sync shell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getShellStateMock.mockReset();
    getShellStateMock.mockImplementation(async () => ({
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
    }));
    setSyncEnabledMock.mockReset();
    setSyncEnabledMock.mockImplementation(async () => ({
      deviceId: 'device-1',
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: null,
      serverConfigured: true,
      pendingOutboxCount: 2,
      syncEnabled: false,
    }));
    resetDeviceRegistrationMock.mockReset();
    resetDeviceRegistrationMock.mockImplementation(async () => ({
      deviceId: 'device-1',
      lastPullAt: '2026-03-23T10:03:00.000Z',
      lastPushAt: '2026-03-23T10:02:00.000Z',
      lastSuccessfulSyncAt: '2026-03-23T10:03:00.000Z',
      deviceRegisteredAt: null,
      pendingOutboxCount: 0,
      syncEnabled: true,
      pushCursor: null,
      pullCursor: null,
    }));
    syncNowMock.mockReset();
    syncNowMock.mockImplementation(async () => ({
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
    }));
    saveSettingsMock.mockReset();
    saveSettingsMock.mockImplementation(async (settings) => ({
      settings,
    }));
    saveAuthSessionMock.mockReset();
    saveAuthSessionMock.mockImplementation(async () => ({
      session: {
        userId: 'user-1',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        expiresAt: '2026-03-23T10:20:00.000Z',
        tokenType: 'Bearer',
        scope: ['sync'],
      },
      updatedAt: '2026-03-23T10:00:00.000Z',
    }));
    clearAuthSessionMock.mockReset();
    clearAuthSessionMock.mockImplementation(async () => ({
      session: null,
      updatedAt: null,
    }));
    listDevicesMock.mockReset();
    listDevicesMock.mockImplementation(async () => ([
      {
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: '2026-03-23T10:00:00.000Z',
        lastSeenAt: '2026-03-24T09:00:00.000Z',
        syncCursor: {
          updatedAfter: '2026-03-24T09:30:00.000Z',
          lastSeenId: 'task-9',
          lastSeenIdempotencyKey:
            'device-1:tasks:task-9:2026-03-24T09:30:00.000Z:upsert',
          recordedAt: '2026-03-24T09:31:00.000Z',
        },
      },
      {
        deviceId: 'device-remote',
        platform: 'desktop',
        appVersion: '2.1.0',
        registeredAt: '2026-03-22T08:00:00.000Z',
        lastSeenAt: '2026-03-24T08:30:00.000Z',
        syncCursor: null,
      },
    ]));
    removeDeviceMock.mockReset();
    removeDeviceMock.mockImplementation(async () => undefined);
  });

  it('shows sync/account shell status and routes toggle updates through syncManager', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /同步与账号/ })).toBeInTheDocument();
    const deviceStatusCard = (
      await screen.findByText('设备状态', {}, { timeout: 10000 })
    ).closest('div');
    expect(deviceStatusCard).not.toBeNull();
    expect(within(deviceStatusCard as HTMLElement).getByText('device-1')).toBeInTheDocument();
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

  it('shows registered device diagnostics in the sync tab', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(
      await screen.findByText('已登记设备', {}, { timeout: 10000 }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText('device-remote', {}, { timeout: 10000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/task-9/)).toBeInTheDocument();
  });

  it('does not request device diagnostics when the auth session is expired', async () => {
    getShellStateMock.mockResolvedValueOnce({
      deviceId: 'device-1',
      syncEnabled: true,
      pendingOutboxCount: 0,
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: '2026-03-23T10:01:00.000Z',
      serverConfigured: true,
      authPhase: 'expired',
      devicePhase: 'registered',
      canSync: false,
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(
      await screen.findByText('登录态已过期，请重新导入登录态。', {}, { timeout: 10000 }),
    ).toBeInTheDocument();
    expect(listDevicesMock).not.toHaveBeenCalled();
  });

  it('guides empty auth state with import action and saves auth session', async () => {
    getShellStateMock
      .mockResolvedValueOnce({
        deviceId: 'device-1',
        syncEnabled: true,
        pendingOutboxCount: 0,
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        serverConfigured: true,
        authPhase: 'empty',
        devicePhase: 'anonymous',
        canSync: false,
      })
      .mockResolvedValueOnce({
        deviceId: 'device-1',
        syncEnabled: true,
        pendingOutboxCount: 0,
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

    expect(
      await screen.findByText('请先导入登录态后再执行同步。', {}, { timeout: 10000 }),
    ).toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText('登录态 JSON'), {
      target: {
        value: JSON.stringify({
          userId: 'user-empty',
          accessToken: 'token-empty',
          refreshToken: 'refresh-empty',
          expiresAt: '2026-03-24T09:30:00.000Z',
          tokenType: 'Bearer',
          scope: ['sync', 'tasks'],
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '导入登录态' }));

    await waitFor(() => {
      expect(saveAuthSessionMock).toHaveBeenCalledWith({
        userId: 'user-empty',
        accessToken: 'token-empty',
        refreshToken: 'refresh-empty',
        expiresAt: '2026-03-24T09:30:00.000Z',
        tokenType: 'Bearer',
        scope: ['sync', 'tasks'],
      });
      expect(getShellStateMock).toHaveBeenCalledTimes(2);
    });
  });

  it('guides refresh-needed state with an update action', async () => {
    getShellStateMock
      .mockResolvedValueOnce({
        deviceId: 'device-1',
        syncEnabled: true,
        pendingOutboxCount: 0,
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        serverConfigured: true,
        authPhase: 'refresh-needed',
        devicePhase: 'needs-registration',
        canSync: true,
      })
      .mockResolvedValueOnce({
        deviceId: 'device-1',
        syncEnabled: true,
        pendingOutboxCount: 0,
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

    expect(
      await screen.findByText('登录态接近过期，请尽快更新登录态。', {}, { timeout: 10000 }),
    ).toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText('登录态 JSON'), {
      target: {
        value: JSON.stringify({
          userId: 'user-refresh',
          accessToken: 'token-refresh',
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '更新登录态' }));

    await waitFor(() => {
      expect(saveAuthSessionMock).toHaveBeenCalledWith({
        userId: 'user-refresh',
        accessToken: 'token-refresh',
      });
      expect(getShellStateMock).toHaveBeenCalledTimes(2);
    });
  });

  it('guides expired state with re-import and supports clearing auth session', async () => {
    getShellStateMock
      .mockResolvedValueOnce({
        deviceId: 'device-1',
        syncEnabled: true,
        pendingOutboxCount: 0,
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        serverConfigured: true,
        authPhase: 'expired',
        devicePhase: 'anonymous',
        canSync: false,
      })
      .mockResolvedValueOnce({
        deviceId: 'device-1',
        syncEnabled: true,
        pendingOutboxCount: 0,
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        serverConfigured: true,
        authPhase: 'empty',
        devicePhase: 'anonymous',
        canSync: false,
      });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(
      await screen.findByText('登录态已过期，请重新导入登录态。', {}, { timeout: 10000 }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '清除登录态' }));

    await waitFor(() => {
      expect(clearAuthSessionMock).toHaveBeenCalledTimes(1);
      expect(getShellStateMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('warns when the current registered device is missing from server diagnostics', async () => {
    getShellStateMock.mockResolvedValueOnce({
      deviceId: 'device-local',
      syncEnabled: true,
      pendingOutboxCount: 0,
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: '2026-03-24T09:00:00.000Z',
      deviceRegisteredAt: '2026-03-23T10:01:00.000Z',
      serverConfigured: true,
      authPhase: 'active',
      devicePhase: 'registered',
      canSync: true,
    });
    listDevicesMock.mockResolvedValueOnce([
      {
        deviceId: 'device-remote',
        platform: 'desktop',
        appVersion: '2.1.0',
        registeredAt: '2026-03-22T08:00:00.000Z',
        lastSeenAt: '2026-03-24T08:30:00.000Z',
        syncCursor: null,
      },
    ]);

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(
      await screen.findByText(
        '当前设备暂未出现在服务端设备列表',
        {},
        { timeout: 10000 },
      ),
    ).toBeInTheDocument();
  });

  it('highlights when another device has a newer sync cursor than the current device', async () => {
    listDevicesMock.mockResolvedValueOnce([
      {
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: '2026-03-23T10:00:00.000Z',
        lastSeenAt: '2026-03-24T09:00:00.000Z',
        syncCursor: {
          updatedAfter: '2026-03-24T09:30:00.000Z',
          lastSeenId: 'task-9',
          lastSeenIdempotencyKey:
            'device-1:tasks:task-9:2026-03-24T09:30:00.000Z:upsert',
          recordedAt: '2026-03-24T09:31:00.000Z',
        },
      },
      {
        deviceId: 'device-remote',
        platform: 'desktop',
        appVersion: '2.3.0',
        registeredAt: '2026-03-22T08:00:00.000Z',
        lastSeenAt: '2026-03-24T10:30:00.000Z',
        syncCursor: {
          updatedAfter: '2026-03-24T10:40:00.000Z',
          lastSeenId: 'task-12',
          lastSeenIdempotencyKey:
            'device-remote:tasks:task-12:2026-03-24T10:40:00.000Z:upsert',
          recordedAt: '2026-03-24T10:41:00.000Z',
        },
      },
    ]);

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(
      await screen.findByText(
        '检测到其他设备的同步进度比当前设备更新',
        {},
        { timeout: 10000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/device-remote/).length).toBeGreaterThan(0);
  });

  it('treats a same-timestamp cursor with a later tuple position as ahead', async () => {
    listDevicesMock.mockResolvedValueOnce([
      {
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: '2026-03-23T10:00:00.000Z',
        lastSeenAt: '2026-03-24T09:00:00.000Z',
        syncCursor: {
          updatedAfter: '2026-03-24T10:40:00.000Z',
          lastSeenId: 'task-10',
          lastSeenIdempotencyKey:
            'device-1:tasks:task-10:2026-03-24T10:40:00.000Z:upsert',
          recordedAt: '2026-03-24T10:41:00.000Z',
        },
      },
      {
        deviceId: 'device-remote',
        platform: 'desktop',
        appVersion: '2.3.0',
        registeredAt: '2026-03-22T08:00:00.000Z',
        lastSeenAt: '2026-03-24T10:30:00.000Z',
        syncCursor: {
          updatedAfter: '2026-03-24T10:40:00.000Z',
          lastSeenId: 'task-12',
          lastSeenIdempotencyKey:
            'device-remote:tasks:task-12:2026-03-24T10:40:00.000Z:upsert',
          recordedAt: '2026-03-24T10:42:00.000Z',
        },
      },
    ]);

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(
      await screen.findByText(
        '检测到其他设备的同步进度比当前设备更新',
        {},
        { timeout: 10000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/device-remote/).length).toBeGreaterThan(0);
  });

  it('warns when the current device is registered but still has no persisted sync cursor', async () => {
    getShellStateMock.mockResolvedValueOnce({
      deviceId: 'device-1',
      syncEnabled: true,
      pendingOutboxCount: 0,
      lastPullAt: '2026-03-24T09:05:00.000Z',
      lastPushAt: '2026-03-24T09:03:00.000Z',
      lastSuccessfulSyncAt: '2026-03-24T09:05:00.000Z',
      deviceRegisteredAt: '2026-03-24T08:55:00.000Z',
      serverConfigured: true,
      authPhase: 'active',
      devicePhase: 'registered',
      canSync: true,
    });
    listDevicesMock.mockResolvedValueOnce([
      {
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: '2026-03-24T08:55:00.000Z',
        lastSeenAt: '2026-03-24T09:00:00.000Z',
        syncCursor: null,
      },
    ]);

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(
      await screen.findByText(
        '当前设备还没有服务端同步游标',
        {},
        { timeout: 10000 },
      ),
    ).toBeInTheDocument();
  });

  it('shows recovery suggestions for stale-heartbeat devices and devices without cursors', async () => {
    getShellStateMock.mockResolvedValueOnce({
      deviceId: 'device-1',
      syncEnabled: true,
      pendingOutboxCount: 0,
      lastPullAt: '2026-03-24T09:05:00.000Z',
      lastPushAt: '2026-03-24T09:03:00.000Z',
      lastSuccessfulSyncAt: '2026-03-24T09:05:00.000Z',
      deviceRegisteredAt: '2026-03-24T08:55:00.000Z',
      serverConfigured: true,
      authPhase: 'active',
      devicePhase: 'registered',
      canSync: true,
    });
    listDevicesMock.mockResolvedValueOnce([
      {
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: '2026-03-24T08:55:00.000Z',
        lastSeenAt: '2026-03-24T09:00:00.000Z',
        syncCursor: {
          updatedAfter: '2026-03-24T09:05:00.000Z',
          lastSeenId: 'task-5',
          lastSeenIdempotencyKey:
            'device-1:tasks:task-5:2026-03-24T09:05:00.000Z:upsert',
          recordedAt: '2026-03-24T09:06:00.000Z',
        },
      },
      {
        deviceId: 'device-old',
        platform: 'desktop',
        appVersion: '2.0.0',
        registeredAt: '2026-03-10T08:00:00.000Z',
        lastSeenAt: '2026-03-10T08:30:00.000Z',
        syncCursor: {
          updatedAfter: '2026-03-10T08:20:00.000Z',
          lastSeenId: 'task-1',
          lastSeenIdempotencyKey:
            'device-old:tasks:task-1:2026-03-10T08:20:00.000Z:upsert',
          recordedAt: '2026-03-10T08:21:00.000Z',
        },
      },
      {
        deviceId: 'device-new',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: '2026-03-24T08:40:00.000Z',
        lastSeenAt: '2026-03-24T08:50:00.000Z',
        syncCursor: null,
      },
    ]);

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(
      await screen.findByText(
        '以下设备最近心跳明显落后于当前最新设备',
        {},
        { timeout: 10000 },
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'device-old 可能已经长期未打开、登录态失效，或不再使用；可先在对应设备上确认是否还需要同步，必要时直接移除旧设备。',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('以下设备已登记但还没有服务端同步游标'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'device-new 可能只完成了登录或设备登记，还没完成首轮同步；如仍在使用，可在对应设备上执行一次手动同步。',
      ),
    ).toBeInTheDocument();
  });

  it('allows manually resetting the current device registration state', async () => {
    getShellStateMock
      .mockResolvedValueOnce({
        deviceId: 'device-1',
        syncEnabled: true,
        pendingOutboxCount: 0,
        lastPullAt: '2026-03-23T10:03:00.000Z',
        lastPushAt: '2026-03-23T10:02:00.000Z',
        lastSuccessfulSyncAt: '2026-03-23T10:03:00.000Z',
        deviceRegisteredAt: '2026-03-23T10:01:00.000Z',
        serverConfigured: true,
        authPhase: 'active',
        devicePhase: 'registered',
        canSync: true,
      })
      .mockResolvedValueOnce({
        deviceId: 'device-1',
        syncEnabled: true,
        pendingOutboxCount: 0,
        lastPullAt: '2026-03-23T10:03:00.000Z',
        lastPushAt: '2026-03-23T10:02:00.000Z',
        lastSuccessfulSyncAt: '2026-03-23T10:03:00.000Z',
        deviceRegisteredAt: null,
        serverConfigured: true,
        authPhase: 'active',
        devicePhase: 'needs-registration',
        canSync: true,
      });
    listDevicesMock.mockResolvedValueOnce([
      {
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: '2026-03-23T10:00:00.000Z',
        lastSeenAt: '2026-03-24T09:00:00.000Z',
        syncCursor: null,
      },
    ]);

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(listDevicesMock).toHaveBeenCalledTimes(1);
    });
    fireEvent.click(
      await screen.findByRole(
        'button',
        { name: '重置当前设备登记 device-1' },
        { timeout: 3000 },
      ),
    );
    fireEvent.click(await screen.findByRole('button', { name: '确认重置' }));

    await waitFor(() => {
      expect(resetDeviceRegistrationMock).toHaveBeenCalledTimes(1);
      expect(getShellStateMock).toHaveBeenCalledTimes(2);
      expect(screen.getByText('待注册')).toBeInTheDocument();
    });
  });

  it('removes a remote device and refreshes diagnostics', async () => {
    listDevicesMock
      .mockResolvedValueOnce([
        {
          deviceId: 'device-1',
          platform: 'desktop',
          appVersion: '2.2.0',
          registeredAt: '2026-03-23T10:00:00.000Z',
          lastSeenAt: '2026-03-24T09:00:00.000Z',
          syncCursor: null,
        },
        {
          deviceId: 'device-remote',
          platform: 'desktop',
          appVersion: '2.1.0',
          registeredAt: '2026-03-22T08:00:00.000Z',
          lastSeenAt: '2026-03-24T08:30:00.000Z',
          syncCursor: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          deviceId: 'device-1',
          platform: 'desktop',
          appVersion: '2.2.0',
          registeredAt: '2026-03-23T10:00:00.000Z',
          lastSeenAt: '2026-03-24T09:00:00.000Z',
          syncCursor: null,
        },
      ]);

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="sync" />
      </AntdApp>,
    );

    expect(
      await screen.findByText('device-remote', {}, { timeout: 10000 }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: '移除设备 device-remote' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: '确认移除' }));

    await waitFor(() => {
      expect(removeDeviceMock).toHaveBeenCalledWith('device-remote', 'device-1');
      expect(listDevicesMock).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('device-remote')).not.toBeInTheDocument();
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
