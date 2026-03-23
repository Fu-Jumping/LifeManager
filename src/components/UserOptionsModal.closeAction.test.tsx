import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const { updateDBMock } = vi.hoisted(() => ({
  updateDBMock: vi.fn(async () => ({})),
}));

vi.mock('../services/db', () => {
  const settings = {
    general: { username: 'User', theme: 'auto', signature: 'sig', exportPath: 'C:\\Exports' },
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
  updateDB: updateDBMock,
  clearAllData: vi.fn(async () => ({})),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
};
});

describe('UserOptionsModal closeAction setting', () => {
  it('loads and saves close action option', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="appearance" />
      </AntdApp>,
    );

    const closeActionLabel = await screen.findByText('关闭窗口时');
    const formItem = closeActionLabel.closest('.ant-form-item');
    expect(formItem).not.toBeNull();
    const closeActionSelect = within(formItem as HTMLElement).getByRole('combobox');
    fireEvent.mouseDown(closeActionSelect);
    fireEvent.click(await screen.findByText('隐藏到系统托盘'));

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(updateDBMock).toHaveBeenCalledWith(
        'settings',
        expect.objectContaining({
          general: expect.objectContaining({
            exportPath: 'C:\\Exports',
          }),
          interface: expect.objectContaining({
            closeAction: 'tray',
          }),
        }),
      );
    });
  });
});
