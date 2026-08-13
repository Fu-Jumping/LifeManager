import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const SLOW_USER_OPTIONS_TEST_TIMEOUT_MS = 60000;

const { saveSettingsMock } = vi.hoisted(() => ({
  saveSettingsMock: vi.fn(async (settings) => ({
    settings,
  })),
}));

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Droppable: ({ children, droppableId }: any) => children({
    innerRef: () => undefined,
    droppableProps: { 'data-droppable-id': droppableId },
    placeholder: null,
  }, { isDraggingOver: false }),
  Draggable: ({ children }: any) => children({
    innerRef: () => undefined,
    draggableProps: { style: {} },
    dragHandleProps: {},
  }, { isDragging: false }),
}));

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
  updateDB: vi.fn(async () => ({})),
  clearAllData: vi.fn(async () => ({})),
  replaceAllData: vi.fn(async () => ({})),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
};
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('UserOptionsModal closeAction setting', () => {
  it('loads and saves close action option', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="appearance" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /显示设置/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /基础设置/ }));
    const closeActionLabel = await screen.findByText('关闭窗口时');
    const formItem = closeActionLabel.closest('.ant-form-item');
    expect(formItem).not.toBeNull();
    const closeActionSelect = within(formItem as HTMLElement).getByRole('combobox');
    fireEvent.mouseDown(closeActionSelect);
    fireEvent.click(await screen.findByText('隐藏到系统托盘'));

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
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
  }, SLOW_USER_OPTIONS_TEST_TIMEOUT_MS);

  it('removes dynamic custom-name content after switching it off so the greenhouse shell can shrink', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="profile" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /基础设置/ })).toBeInTheDocument();
    const shell = screen.getByTestId('user-options-greenhouse-shell');
    expect(shell).toHaveClass('greenhouse-modal__shell');

    const customNameSwitch = screen.getByRole('switch', { name: /自定义称呼/ });
    fireEvent.click(customNameSwitch);
    expect(await screen.findByLabelText('自定义名称')).toBeInTheDocument();

    fireEvent.click(customNameSwitch);
    await waitFor(() => {
      expect(screen.queryByLabelText('自定义名称')).not.toBeInTheDocument();
    });
  });

  it('closes dirty user options without leaving a global confirm mask behind', async () => {
    const onClose = vi.fn();
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /基础设置/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('昵称'), {
      target: { value: 'Changed User' },
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(document.querySelector('.ant-modal-confirm')).not.toBeInTheDocument();
    expect(document.querySelector('.ant-modal-confirm-body-wrapper')).not.toBeInTheDocument();
  });
});
