import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeSettingsWithBase, normalizeSettings } from '../shared/settings';
import UserOptionsModal from './UserOptionsModal';

const LAZY_TAB_TIMEOUT_MS = 60000;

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
    saveSettingsMock: vi.fn<(patch: import('../types').AppSettingsPatch) => Promise<ReturnType<typeof normalizeSettings>>>(),
    settingsFixture: { current: settings as import('../types').AppSettings },
  };
});

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

vi.mock('../services/db', () => ({
  get DEFAULT_SETTINGS() {
    return settingsFixture.current;
  },
  normalizeSettings: vi.fn((value) => ({ settings: value ?? settingsFixture.current, userSettings: {}, deviceSettings: {} })),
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

describe('UserOptionsModal export path settings', () => {
  beforeEach(() => {
    settingsFixture.current = {
      ...settingsFixture.current,
      general: { ...settingsFixture.current.general, exportPath: 'C:\\Exports' },
    };
    saveSettingsMock.mockClear();
    saveSettingsMock.mockImplementation(async (patch) => {
      const merged = mergeSettingsWithBase(
        normalizeSettings(settingsFixture.current).settings,
        patch,
      );
      settingsFixture.current = merged;
      return normalizeSettings(merged);
    });
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      selectMedia: vi.fn(async () => ({
        canceled: false,
        baseDir: 'D:\\Exports',
        filePaths: ['D:\\Exports\\preview.png'],
      })),
      getAppVersion: vi.fn(async () => '2.3.0'),
    };
  });

  it('auto-saves a newly selected export path from the data tab', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /数据与备份/ }));
    await screen.findByText('默认导出目录', undefined, { timeout: LAZY_TAB_TIMEOUT_MS });
    expect(screen.getByTestId('export-path-display')).toHaveTextContent('C:\\Exports');

    fireEvent.click(screen.getByRole('button', { name: /选择目录/ }));

    await waitFor(() => {
      expect(screen.getByTestId('export-path-display')).toHaveTextContent('D:\\Exports');
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({ exportPath: 'D:\\Exports' }),
        }),
      );
    });
  }, LAZY_TAB_TIMEOUT_MS);

  it('clears the stored export path when 恢复默认 is clicked', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /数据与备份/ }));
    await screen.findByTestId('export-path-display', undefined, { timeout: LAZY_TAB_TIMEOUT_MS });

    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));

    await waitFor(() => {
      expect(screen.getByTestId('export-path-display')).toHaveTextContent('未设置（导出时再选择）');
      expect(saveSettingsMock).toHaveBeenCalledWith({
        general: { exportPath: '' },
      });
      expect(settingsFixture.current.general.exportPath).toBeUndefined();
    });
  }, LAZY_TAB_TIMEOUT_MS);

  it('renders the danger area with external danger heading and danger card class', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /数据与备份/ }));

    const dangerTitle = await screen.findByText('危险区域', undefined, { timeout: LAZY_TAB_TIMEOUT_MS });
    expect(dangerTitle).toHaveClass('set-group__title--danger');
    expect(
      screen.getByText(
        '清除本机任务、习惯、专注、日记、健康、AI 对话与记忆及托管图片，保留应用设置、本地笔记工作区与应急备份。',
      ),
    ).toHaveClass('set-row__desc--danger');
    const dangerGroup = dangerTitle.closest('.set-group') as HTMLElement;
    expect(dangerGroup.querySelector('.set-card--danger')).not.toBeNull();
  }, LAZY_TAB_TIMEOUT_MS);

  it('RC-11: calls validateExportDir before saving, rejects invalid/root dirs with error message, and saves normalizedPath when valid', async () => {
    const validateExportDir = vi
      .fn()
      .mockResolvedValueOnce({
        valid: false,
        errorCode: 'INVALID_EXPORT_DIR',
        errorMessage: '不能直接将磁盘根目录（如 D:\\）设为默认导出路径，请新建或选择一个子文件夹',
      })
      .mockResolvedValueOnce({
        valid: true,
        normalizedPath: 'D:\\Qingzhu\\Exports',
      });
    const selectDirectory = vi
      .fn()
      .mockResolvedValueOnce({
        canceled: false,
        dirPath: 'D:\\',
        baseDir: 'D:\\',
        filePaths: [],
      })
      .mockResolvedValueOnce({
        canceled: false,
        dirPath: 'D:\\Qingzhu\\Exports\\',
        baseDir: 'D:\\Qingzhu\\Exports\\',
        filePaths: [],
      });

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      selectDirectory,
      validateExportDir,
      getAppVersion: vi.fn(async () => '2.3.0'),
    };

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /数据与备份/ }));
    await screen.findByTestId('export-path-display', undefined, { timeout: LAZY_TAB_TIMEOUT_MS });

    // 1. Invalid root directory is rejected and NOT saved
    fireEvent.click(screen.getByRole('button', { name: /选择目录/ }));
    await waitFor(() => {
      expect(validateExportDir).toHaveBeenCalledWith('D:\\');
    });
    expect(saveSettingsMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('export-path-display')).toHaveTextContent('C:\\Exports');
    expect(
      await screen.findByText('不能直接将磁盘根目录（如 D:\\）设为默认导出路径，请新建或选择一个子文件夹'),
    ).toBeInTheDocument();

    // 2. Valid subdirectory is accepted and saved with normalizedPath
    fireEvent.click(screen.getByRole('button', { name: /选择目录/ }));
    await waitFor(() => {
      expect(validateExportDir).toHaveBeenCalledWith('D:\\Qingzhu\\Exports');
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({ exportPath: 'D:\\Qingzhu\\Exports' }),
        }),
      );
      expect(screen.getByTestId('export-path-display')).toHaveTextContent('D:\\Qingzhu\\Exports');
    });
  }, LAZY_TAB_TIMEOUT_MS);
});
