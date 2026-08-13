import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const LAZY_TAB_TIMEOUT_MS = 60000;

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
    general: {
      username: 'User',
      theme: 'auto',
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
    sync: { serverBaseUrl: undefined },
  };

  return {
    DEFAULT_SETTINGS: settings,
    normalizeSettings: vi.fn((value) => ({ settings: value ?? settings, userSettings: {}, deviceSettings: {} })),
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
    updateDB: vi.fn(async () => ({})),
    clearAllData: vi.fn(async () => ({})),
    replaceAllData: vi.fn(async () => ({})),
    DB_UPDATED_EVENT: 'lifemanager:db-updated',
  };
});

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

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('UserOptionsModal export path settings', () => {
  beforeEach(() => {
    saveSettingsMock.mockClear();
    (window as any).electronAPI = {
      selectMedia: vi.fn(async () => ({
        canceled: false,
        baseDir: 'D:\\Exports',
        filePaths: ['D:\\Exports\\preview.png'],
      })),
      getAppVersion: vi.fn(async () => '2.2.1'),
    };
  });

  it('saves a newly selected export path from the data tab', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /数据设置/ }));
    await screen.findByText('默认导出目录', undefined, { timeout: LAZY_TAB_TIMEOUT_MS });

    const exportPathItem = screen.getByText('默认导出目录').closest('.ant-form-item');
    expect(exportPathItem).not.toBeNull();

    fireEvent.click(within(exportPathItem as HTMLElement).getByRole('button', { name: /选择/ }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('D:\\Exports')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({
            exportPath: 'D:\\Exports',
          }),
        }),
      );
    });
  }, LAZY_TAB_TIMEOUT_MS);

  it('clears the stored export path when the clear button is used', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /数据设置/ }));
    await screen.findByText('默认导出目录', undefined, { timeout: LAZY_TAB_TIMEOUT_MS });

    const exportPathItem = screen.getByText('默认导出目录').closest('.ant-form-item');
    expect(exportPathItem).not.toBeNull();

    fireEvent.click(within(exportPathItem as HTMLElement).getByRole('button', { name: /清\s*除/ }));

    await waitFor(() => {
      expect(screen.queryByDisplayValue('C:\\Exports')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({
            exportPath: undefined,
          }),
        }),
      );
    });
  });

  it('keeps the selected export path after leaving the lazy-loaded data tab', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /数据设置/ }));
    await screen.findByText('默认导出目录', undefined, { timeout: LAZY_TAB_TIMEOUT_MS });

    const exportPathItem = screen.getByText('默认导出目录').closest('.ant-form-item');
    expect(exportPathItem).not.toBeNull();

    fireEvent.click(within(exportPathItem as HTMLElement).getByRole('button', { name: /选择/ }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('D:\\Exports')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /显示设置/ }));
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({
            exportPath: 'D:\\Exports',
          }),
        }),
      );
    });
  }, LAZY_TAB_TIMEOUT_MS);

  it('renders the danger area with theme-aware text colors', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /数据设置/ }));

    const dangerTitle = await screen.findByText('危险区域', undefined, { timeout: LAZY_TAB_TIMEOUT_MS });
    const dangerDescription = screen.getByText('清除所有本地数据，但保留设置项。');

    expect(dangerTitle.getAttribute('style')).toContain('color-mix(');
    expect(dangerDescription.getAttribute('style')).toContain('color-mix(');
  });
});
