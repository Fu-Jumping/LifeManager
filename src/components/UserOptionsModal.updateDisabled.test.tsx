import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import UserOptionsModal from './UserOptionsModal';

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

vi.mock('../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/db')>();
  const settings = {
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
  };

  return {
    ...actual,
    getDB: vi.fn(async () => ({ settings })),
    updateDB: vi.fn(async () => ({})),
    clearAllData: vi.fn(async () => ({})),
    DB_UPDATED_EVENT: 'lifemanager:db-updated',
  };
});

describe('UserOptionsModal 更新模块隐藏', () => {
  const LAZY_OPTIONS_TIMEOUT_MS = 15000;

  it('不渲染“软件更新”卡片', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="about" />
      </AntdApp>,
    );

    await screen.findByText('LifeManager', undefined, {
      timeout: LAZY_OPTIONS_TIMEOUT_MS,
    });
    expect(screen.queryByText('软件更新')).toBeNull();
  });

  it('maps the legacy companion entry to the display settings tab and hides direct custom greeting inputs', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="companion" />
      </AntdApp>,
    );

    expect(await screen.findByRole('tab', { name: /显示设置/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /^陪伴与欢迎$/ })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', {
      name: '显示设置',
    }, {
      timeout: LAZY_OPTIONS_TIMEOUT_MS,
    })).toBeInTheDocument();
    expect(screen.queryByLabelText('自定义问候语')).toBeNull();
    expect(screen.queryByPlaceholderText(/开启元气满满的一天/)).toBeNull();
    expect(screen.queryByText('效果预览')).toBeNull();
  });
});
