import { App as AntdApp } from 'antd';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const USER_OPTIONS_SETTINGS_TIMEOUT_MS = 60000;

const { saveSettingsMock, dndState } = vi.hoisted(() => ({
  saveSettingsMock: vi.fn(async (settings) => ({
    settings,
  })),
  dndState: {
    latestOnDragEnd: null as ((result: {
      draggableId: string;
      source: { droppableId: string; index: number };
      destination: { droppableId: string; index: number } | null;
    }) => void) | null,
  },
}));

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children, onDragEnd }: { children: React.ReactNode; onDragEnd: typeof dndState.latestOnDragEnd }) => {
    dndState.latestOnDragEnd = onDragEnd;
    return <div data-testid="mock-daily-summary-dnd">{children}</div>;
  },
  Droppable: ({
    children,
    droppableId,
  }: {
    children: (provided: {
      innerRef: () => void;
      droppableProps: Record<string, unknown>;
      placeholder: React.ReactNode;
    }, snapshot: { isDraggingOver: boolean }) => React.ReactNode;
    droppableId: string;
  }) => children({
    innerRef: () => undefined,
    droppableProps: { 'data-droppable-id': droppableId },
    placeholder: null,
  }, { isDraggingOver: false }),
  Draggable: ({
    children,
    draggableId,
  }: {
    children: (provided: {
      innerRef: () => void;
      draggableProps: { style: Record<string, never> };
      dragHandleProps: Record<string, unknown>;
    }, snapshot: { isDragging: boolean }) => React.ReactNode;
    draggableId: string;
    index: number;
  }) => children({
    innerRef: () => undefined,
    draggableProps: { style: {} },
    dragHandleProps: { 'data-drag-handle-id': draggableId },
  }, { isDragging: false }),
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

describe('UserOptionsModal daily summary sections', () => {
  beforeEach(() => {
    saveSettingsMock.mockClear();
    dndState.latestOnDragEnd = null;
    (window as any).electronAPI = {
      getAppVersion: vi.fn(async () => '2.2.1'),
    };
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('loads and saves daily summary section visibility settings through the display settings drag layout', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="display" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /基础设置/ }, {
      timeout: USER_OPTIONS_SETTINGS_TIMEOUT_MS,
    })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /时间设置/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /数据设置/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /提醒与通知/ })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /显示设置/ })).toHaveAttribute('aria-selected', 'true');

    expect(screen.queryByText('自动切换')).not.toBeInTheDocument();
    expect(screen.queryByText(['深', '壤'].join(''))).not.toBeInTheDocument();

    expect(screen.queryByRole('tab', { name: /^每日总结$/ })).not.toBeInTheDocument();
    expect(screen.queryByText('效果预览')).not.toBeInTheDocument();

    const visibleDropzone = await screen.findByTestId('daily-summary-dropzone-visible', undefined, {
      timeout: USER_OPTIONS_SETTINGS_TIMEOUT_MS,
    });
    const hiddenDropzone = screen.getByTestId('daily-summary-dropzone-hidden');

    expect(within(visibleDropzone).getByText('待办清单')).toBeInTheDocument();
    expect(within(visibleDropzone).getByText('明日计划')).toBeInTheDocument();
    expect(screen.queryByText('任务板块')).not.toBeInTheDocument();
    expect(screen.queryByText('明天任务')).not.toBeInTheDocument();

    expect(within(visibleDropzone).getByTestId('daily-summary-section-card-tasks')).toBeInTheDocument();
    expect(within(hiddenDropzone).getByTestId('daily-summary-section-card-focus')).toBeInTheDocument();

    await act(async () => {
      dndState.latestOnDragEnd?.({
        draggableId: 'focus',
        source: { droppableId: 'hidden', index: 0 },
        destination: { droppableId: 'visible', index: 0 },
      });
      dndState.latestOnDragEnd?.({
        draggableId: 'tasks',
        source: { droppableId: 'visible', index: 0 },
        destination: { droppableId: 'hidden', index: 0 },
      });
    });

    await waitFor(() => {
      expect(within(visibleDropzone).getByTestId('daily-summary-section-card-focus')).toBeInTheDocument();
      expect(within(hiddenDropzone).getByTestId('daily-summary-section-card-tasks')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          dailySummary: {
            sections: expect.objectContaining({
              focus: true,
              tasks: false,
            }),
          },
        }),
      );
    });
  }, USER_OPTIONS_SETTINGS_TIMEOUT_MS);

  it('toggles daily summary section card via click and saves updated visibility', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="display" />
      </AntdApp>,
    );

    const visibleDropzone = await screen.findByTestId('daily-summary-dropzone-visible', undefined, {
      timeout: USER_OPTIONS_SETTINGS_TIMEOUT_MS,
    });
    const hiddenDropzone = screen.getByTestId('daily-summary-dropzone-hidden');

    const sleepCard = within(visibleDropzone).getByTestId('daily-summary-section-card-sleep');
    fireEvent.click(sleepCard);

    await waitFor(() => {
      expect(within(hiddenDropzone).getByTestId('daily-summary-section-card-sleep')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          dailySummary: {
            sections: expect.objectContaining({
              sleep: false,
            }),
          },
        }),
      );
    });
  }, USER_OPTIONS_SETTINGS_TIMEOUT_MS);
});
