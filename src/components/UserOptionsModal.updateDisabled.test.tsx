import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import UserOptionsModal from './UserOptionsModal';

vi.mock('../services/db', () => {
  const settings = {
    general: { username: 'User', theme: 'light', signature: 'sig', greetings: {} },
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
    interface: { showSplashScreen: true, buttonSfxEnabled: true },
    diet: { dailyWaterGoal: 2000 },
  };

  return {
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
});

