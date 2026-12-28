import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const SLOW_USER_OPTIONS_TEST_TIMEOUT_MS = 60000;

const { saveSettingsMock, settingsFixture } = vi.hoisted(() => {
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
  normalizeSettings: vi.fn((value) => ({ settings: { ...settingsFixture, ...value }, userSettings: {}, deviceSettings: {} })),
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
    settings: settingsFixture,
  })),
  updateDB: vi.fn(async () => ({})),
  clearAllData: vi.fn(async () => ({})),
  replaceAllData: vi.fn(async () => ({})),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

afterEach(() => {
  saveSettingsMock.mockClear();
  vi.restoreAllMocks();
});

describe('UserOptionsModal closeAction and auto-save close behavior', () => {
  it('loads and immediately auto-saves closeAction segmented radio option', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="appearance" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /外观/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /通用/ }));
    const trayTab = await screen.findByRole('tab', { name: '隐藏到托盘' });
    fireEvent.click(trayTab);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({
        interface: {
          closeAction: 'tray',
        },
      });
    });
  }, SLOW_USER_OPTIONS_TEST_TIMEOUT_MS);

  it('removes dynamic custom-name input after switching it off', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="profile" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /通用/ })).toBeInTheDocument();
    const customNameSwitch = screen.getByRole('switch', { name: '自定义称呼' });
    fireEvent.click(customNameSwitch);
    expect(await screen.findByLabelText('自定义名称')).toBeInTheDocument();

    fireEvent.click(customNameSwitch);
    await waitFor(() => {
      expect(screen.queryByLabelText('自定义名称')).not.toBeInTheDocument();
    });
  }, SLOW_USER_OPTIONS_TEST_TIMEOUT_MS);

  it('flushes debounced regular edits and closes cleanly without unsaved warning', async () => {
    const onClose = vi.fn();

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    fireEvent.change(usernameInput, { target: { value: 'Changed User' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({ username: 'Changed User' }),
        }),
      );
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText(/尚未保存/)).not.toBeInTheDocument();
  }, SLOW_USER_OPTIONS_TEST_TIMEOUT_MS);

  it('D-02: closes cleanly without unsaved confirmation after zoom changes', async () => {
    const onClose = vi.fn();
    const getZoomFactor = vi.fn(async () => 1.1);
    const setZoomFactor = vi.fn(async (factor: number) => factor);
    const onZoomChanged = vi.fn(() => () => {});
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        ...(window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI,
        getZoomFactor,
        setZoomFactor,
        onZoomChanged,
      },
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="display" />
      </AntdApp>,
    );

    const zoomOutBtn = await screen.findByRole('button', { name: '缩小界面' });
    await waitFor(() => expect(getZoomFactor).toHaveBeenCalledTimes(1));

    fireEvent.click(zoomOutBtn);
    expect(setZoomFactor).toHaveBeenCalledWith(1, { silent: true });

    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  }, SLOW_USER_OPTIONS_TEST_TIMEOUT_MS);

  it('LM-046: flushes debounced settings on external visible=false, onBeforeQuitFlush, and unmount', async () => {
    let quitFlushHandler: (() => Promise<void> | void) | undefined;
    const onBeforeQuitFlush = vi.fn((cb: () => Promise<void> | void) => {
      quitFlushHandler = cb;
      return () => {
        quitFlushHandler = undefined;
      };
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        ...(window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI,
        onBeforeQuitFlush,
      },
    });

    const { rerender, unmount } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    fireEvent.change(usernameInput, { target: { value: 'External Close Name' } });

    // 模拟专注锁定等外部强制关闭（直接将 visible 切为 false）
    rerender(
      <AntdApp>
        <UserOptionsModal visible={false} onClose={() => {}} initialTab="profile" />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({ username: 'External Close Name' }),
        }),
      );
    });

    // 重新打开并验证 onBeforeQuitFlush 触发立即刷盘
    saveSettingsMock.mockClear();
    rerender(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="profile" />
      </AntdApp>,
    );
    const usernameInput2 = await screen.findByLabelText('昵称');
    fireEvent.change(usernameInput2, { target: { value: 'Quit Flush Name' } });
    expect(quitFlushHandler).toBeDefined();
    await quitFlushHandler!();

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({ username: 'Quit Flush Name' }),
        }),
      );
    });

    // 防抖期间直接卸载组件也应触发后台刷盘
    saveSettingsMock.mockClear();
    fireEvent.change(usernameInput2, { target: { value: 'Unmount Flush Name' } });
    unmount();

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({ username: 'Unmount Flush Name' }),
        }),
      );
    });
  }, SLOW_USER_OPTIONS_TEST_TIMEOUT_MS);
});
