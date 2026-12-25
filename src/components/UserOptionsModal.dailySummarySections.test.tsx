import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeSettingsWithBase, normalizeSettings } from '../shared/settings';
import UserOptionsModal from './UserOptionsModal';

const USER_OPTIONS_SETTINGS_TIMEOUT_MS = 60000;

const { saveSettingsMock, settingsFixture } = vi.hoisted(() => {
  const settings = {
    general: {
      username: 'User',
      theme: 'emerald',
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
  };
  const state: { current: import('../types').AppSettings } = { current: settings as import('../types').AppSettings };
  return {
    saveSettingsMock: vi.fn<(patch: import('../types').AppSettingsPatch) => Promise<ReturnType<typeof normalizeSettings>>>(),
    settingsFixture: state,
  };
});

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

vi.mock('../services/db', () => ({
  get DEFAULT_SETTINGS() {
    return settingsFixture.current;
  },
  normalizeSettings: vi.fn((value) => ({
    settings: value ?? settingsFixture.current,
    userSettings: {},
    deviceSettings: {},
  })),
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
    settings: settingsFixture.current,
  })),
  updateDB: vi.fn(async () => ({})),
  clearAllData: vi.fn(async () => ({})),
  replaceAllData: vi.fn(async () => ({})),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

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

if (!(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('UserOptionsModal daily summary sections', () => {
  beforeEach(() => {
    saveSettingsMock.mockClear();
    saveSettingsMock.mockImplementation(async (patch) => {
      const merged = mergeSettingsWithBase(
        normalizeSettings(settingsFixture.current).settings,
        patch,
      );
      settingsFixture.current = merged;
      return normalizeSettings(merged);
    });
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
    };
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders the 2x4 clickable switch grid, count text, and auto-saves individual toggles', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="display" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /通用/ }, {
      timeout: USER_OPTIONS_SETTINGS_TIMEOUT_MS,
    })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /时间与日程/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /数据与备份/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /提醒与通知/ })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /外观/ })).toHaveAttribute('aria-selected', 'true');

    const grid = await screen.findByTestId('daily-summary-toggle-grid');
    expect(screen.getByTestId('daily-summary-count')).toHaveTextContent('已显示 7 / 8');

    const focusCell = within(grid).getByTestId('daily-summary-section-card-focus');
    const tasksCell = within(grid).getByTestId('daily-summary-section-card-tasks');

    expect(within(focusCell).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    expect(within(tasksCell).getByRole('switch')).toHaveAttribute('aria-checked', 'true');

    // 点击整格标签区域应只触发一次切换
    fireEvent.click(within(focusCell).getByText('今日专注'));

    await waitFor(() => {
      expect(within(focusCell).getByRole('switch')).toHaveAttribute('aria-checked', 'true');
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          dailySummary: expect.objectContaining({
            sections: expect.objectContaining({ focus: true }),
          }),
        }),
      );
    });

    // 再点开关本身关闭「待办清单」
    fireEvent.click(within(tasksCell).getByRole('switch'));
    await waitFor(() => {
      expect(within(tasksCell).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
      expect(saveSettingsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          dailySummary: expect.objectContaining({
            sections: expect.objectContaining({ tasks: false }),
          }),
        }),
      );
      expect(settingsFixture.current.dailySummary.sections).toMatchObject({
        focus: true,
        tasks: false,
      });
    });
  }, USER_OPTIONS_SETTINGS_TIMEOUT_MS);

  it('restores all hidden sections via the 全部显示 button', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="display" />
      </AntdApp>,
    );

    const showAllBtn = await screen.findByRole('button', { name: '全部显示' }, {
      timeout: USER_OPTIONS_SETTINGS_TIMEOUT_MS,
    });
    fireEvent.click(showAllBtn);

    await waitFor(() => {
      expect(screen.getByTestId('daily-summary-count')).toHaveTextContent('已显示 8 / 8');
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          dailySummary: expect.objectContaining({
            sections: expect.objectContaining({ focus: true }),
          }),
        }),
      );
    });
    expect(screen.queryByRole('button', { name: '全部显示' })).not.toBeInTheDocument();
  }, USER_OPTIONS_SETTINGS_TIMEOUT_MS);
});
