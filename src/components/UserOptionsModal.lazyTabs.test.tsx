import { App as AntdApp } from 'antd';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const USER_OPTIONS_LAZY_TIMEOUT_MS = 15000;

const { saveSettingsMock, settingsMock } = vi.hoisted(() => ({
  saveSettingsMock: vi.fn(async (settings) => ({ settings })),
  settingsMock: {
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
    ai: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      enableStreaming: false,
      allowWellnessWrites: true,
      lastValidatedAt: null,
      lastValidation: null,
    },
  },
}));

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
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
    resetDeviceRegistration: vi.fn(),
  },
}));

vi.mock('../services/deviceDiagnostics', () => ({
  deviceDiagnosticsService: {
    listDevices: vi.fn(async () => []),
    removeDevice: vi.fn(async () => undefined),
  },
}));

vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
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
  return {
    DEFAULT_SETTINGS: settingsMock,
    normalizeSettings: vi.fn((value) => ({
      settings: { ...settingsMock, ...value },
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
      settings: settingsMock,
    })),
    clearAllData: vi.fn(async () => ({})),
    replaceAllData: vi.fn(async () => ({})),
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

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('UserOptionsModal continuous section loading', () => {
  beforeEach(() => {
    saveSettingsMock.mockClear();
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
      aiSecretRead: vi.fn(async () => ({
        apiKey: null,
        status: {
          hasKey: false,
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: 0,
        },
      })),
      aiSecretReadStatus: vi.fn(async () => ({
        hasKey: false,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 0,
      })),
      aiSecretSave: vi.fn(async () => ({
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
      })),
      aiSecretClear: vi.fn(async () => ({
        hasKey: false,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 2,
      })),
      aiValidateConnection: vi.fn(),
      aiListModels: vi.fn(),
    };
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders the about section inside the continuous options flow', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="about" />
      </AntdApp>,
    );

    const scrollArea = await screen.findByTestId('user-options-continuous-scroll', undefined, {
      timeout: USER_OPTIONS_LAZY_TIMEOUT_MS,
    });

    expect(scrollArea.querySelector('[data-user-options-section="about"]')).toBeInTheDocument();
    expect(scrollArea.querySelector('[data-user-options-section="data"]')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /关于与版本/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('falls back to the display tab when the hidden sync entry is requested', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="sync" />
      </AntdApp>,
    );

    const scrollArea = await screen.findByTestId('user-options-continuous-scroll', undefined, {
      timeout: USER_OPTIONS_LAZY_TIMEOUT_MS,
    });

    expect(scrollArea.querySelector('[data-user-options-section="display"]')).toBeInTheDocument();
    expect(scrollArea.querySelector('[data-user-options-section="about"]')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /同步/ })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /显示设置/ })).toHaveAttribute('aria-selected', 'true');
  });
});
