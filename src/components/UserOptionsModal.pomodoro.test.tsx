import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const USER_OPTIONS_POMODORO_TIMEOUT_MS = 60000;

const { saveSettingsMock, settingsFixture } = vi.hoisted(() => {
  const settings = {
    general: { username: 'User', theme: 'auto', signature: 'sig', exportPath: 'C:\\Exports', greetings: {} },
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
    focus: {
      defaultDuration: 25,
      allowManualEntry: true,
      sounds: { enabled: true, volume: 50 },
      pomodoro: {
        enabled: true,
        rounds: 99,
        shortBreakMinutes: -3,
        longBreakMinutes: 999,
        sets: -5,
        autoStartNext: false,
      },
    },
    notifications: {
      dailySummary: { enabled: true, time: '21:00' },
      focusReminder: { enabled: true, interval: 120 },
    },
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
  };
  return {
    saveSettingsMock: vi.fn(async (next) => ({ settings: next })),
    settingsFixture: settings,
  };
});

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

vi.mock('../services/db', () => ({
  DEFAULT_SETTINGS: settingsFixture,
  normalizeSettings: vi.fn((value) => ({
    settings: { ...settingsFixture, ...value },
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
    settings: settingsFixture,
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

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const openFocusTab = async () => {
  render(
    <AntdApp>
      <UserOptionsModal visible onClose={() => undefined} initialTab="focus" />
    </AntdApp>,
  );
  expect(await screen.findByText('番茄钟循环', undefined, {
    timeout: USER_OPTIONS_POMODORO_TIMEOUT_MS,
  })).toBeInTheDocument();
};

describe('UserOptionsModal 番茄钟循环设置', () => {
  beforeEach(() => {
    saveSettingsMock.mockClear();
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('回填时对非法循环配置逐字段 clamp，且 0 保持为合法语义值', async () => {
    await openFocusTab();

    expect(screen.getByLabelText('每组专注轮数')).toHaveValue('12');
    expect(screen.getByLabelText('重复组数')).toHaveValue('0');
    expect(screen.getByLabelText('间隔短休息（分钟）')).toHaveValue('1');
    expect(screen.getByLabelText('组末长休息（分钟）')).toHaveValue('60');
    expect(screen.getByRole('switch', { name: '自动进入下一段' })).toHaveAttribute('aria-checked', 'false');
  }, USER_OPTIONS_POMODORO_TIMEOUT_MS);

  it('关闭循环开关后禁用子控件，并即时把规范化后的 enabled: false 写回', async () => {
    await openFocusTab();

    const cycleSwitch = screen.getByRole('switch', { name: '启用间隔休息与多轮循环' });
    fireEvent.click(cycleSwitch);

    await waitFor(() => expect(cycleSwitch).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByLabelText('每组专注轮数')).toBeDisabled();
    expect(screen.getByLabelText('重复组数')).toBeDisabled();
    expect(screen.getByLabelText('间隔短休息（分钟）')).toBeDisabled();
    expect(screen.getByLabelText('组末长休息（分钟）')).toBeDisabled();
    expect(screen.getByRole('switch', { name: '自动进入下一段' })).toBeDisabled();

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          focus: expect.objectContaining({
            pomodoro: {
              enabled: false,
              rounds: 12,
              shortBreakMinutes: 1,
              longBreakMinutes: 60,
              sets: 0,
              autoStartNext: false,
            },
          }),
        }),
      );
    });
  }, USER_OPTIONS_POMODORO_TIMEOUT_MS);

  it('打开回填与关闭重置时不应产生 React 受控/非受控切换警告 (K-5)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="display" />
      </AntdApp>,
    );
    expect(await screen.findByText('外观模式', undefined, {
      timeout: USER_OPTIONS_POMODORO_TIMEOUT_MS,
    })).toBeInTheDocument();

    rerender(
      <AntdApp>
        <UserOptionsModal visible={false} onClose={() => undefined} initialTab="display" />
      </AntdApp>,
    );

    const controlledWarnings = errorSpy.mock.calls
      .map((args) => args.map(String).join(' '))
      .filter((msg) => /uncontrolled input to be controlled|controlled input to be uncontrolled/i.test(msg));
    expect(controlledWarnings).toEqual([]);
  }, USER_OPTIONS_POMODORO_TIMEOUT_MS);
});
