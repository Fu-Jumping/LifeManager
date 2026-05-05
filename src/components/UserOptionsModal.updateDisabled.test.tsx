import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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

vi.mock('../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/db')>();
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
    ...actual,
    getDB: vi.fn(async () => ({ settings })),
    updateDB: vi.fn(async () => ({})),
    clearAllData: vi.fn(async () => ({})),
    DB_UPDATED_EVENT: 'lifemanager:db-updated',
  };
});

describe('UserOptionsModal 更新模块隐藏', () => {
  it('不渲染“软件更新”卡片', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="about" />
      </AntdApp>,
    );

    await screen.findByText('LifeManager');
    expect(screen.queryByText('软件更新')).toBeNull();
  });

  it('shows the companion tab and hides direct custom greeting inputs', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="companion" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /陪伴与欢迎/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('自定义问候语')).toBeNull();
    expect(screen.queryByPlaceholderText(/开启元气满满的一天/)).toBeNull();
  });
});
