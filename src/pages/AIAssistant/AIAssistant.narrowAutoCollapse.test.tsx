import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AIAssistantPage from './index';
import { AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY } from '../../components/AIAssistant/conversationSidebarUtils';
import {
  applyChatCollectionMutation,
  readFromChatCollections,
  type ChatCollectionMutation,
  type ChatCollectionReadRequest,
  type ChatCollectionsSnapshot,
} from '../../shared/ai/chatCollections';
import { resetRawDbSnapshotForTests } from '../../services/dbSnapshot';

const { readStatusMock } = vi.hoisted(() => ({
  readStatusMock: vi.fn(),
}));

vi.mock('../../services/aiSecretStore', () => ({
  AI_SECRET_STATUS_CHANGED_EVENT: 'lifemanager:ai-secret-status-changed',
  aiSecretStore: {
    readStatus: readStatusMock,
  },
}));

vi.mock('../../services/aiModelDiscovery', () => ({
  aiModelDiscoveryService: {
    listModels: vi.fn(async () => ({ ok: true, models: [{ id: 'gpt-4.1-mini' }], source: 'preset' })),
  },
}));

const createSettingsSnapshot = () => ({
  general: { username: 'User', theme: 'emerald' },
  companion: {
    useCustomName: false,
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
  focus: { defaultDuration: 25, allowManualEntry: true, sounds: { volume: 50 } },
  notifications: {
    dailySummary: { enabled: true, time: '21:00' },
    focusReminder: { enabled: true, interval: 120 },
  },
  interface: { showSplashScreen: false, closeAction: 'ask', buttonSfxEnabled: true },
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
  ai: {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    enableStreaming: false,
    allowWellnessWrites: true,
  },
});

const createDbSnapshot = (): ChatCollectionsSnapshot & Record<string, unknown> => ({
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
  reflectionLetters: [],
  aiChatSessions: [
    {
      id: 'session-a',
      title: '历史对话甲',
      source: 'ai-assistant',
      archivedAt: null,
      createdAt: '2026-12-28T08:00:00.000Z',
      updatedAt: '2026-12-28T09:00:00.000Z',
    },
    {
      id: 'session-b',
      title: '历史对话乙',
      source: 'ai-assistant',
      archivedAt: null,
      createdAt: '2026-12-27T08:00:00.000Z',
      updatedAt: '2026-12-27T09:00:00.000Z',
    },
  ],
  aiChatMessages: [
    {
      id: 'msg-a1',
      sessionId: 'session-a',
      role: 'user',
      text: '你好甲',
      blocks: [],
      status: 'complete',
      createdAt: '2026-12-28T08:00:00.000Z',
    },
    {
      id: 'msg-b1',
      sessionId: 'session-b',
      role: 'user',
      text: '你好乙',
      blocks: [],
      status: 'complete',
      createdAt: '2026-12-27T08:00:00.000Z',
    },
  ],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiMemoryCards: [],
  settings: createSettingsSnapshot(),
});

describe('AIAssistant narrow window auto-collapse and wide restore', () => {
  const OriginalRO = globalThis.ResizeObserver;
  const origRect = HTMLElement.prototype.getBoundingClientRect;
  const origMatchMedia = window.matchMedia;
  let currentWidth = 1200;
  let observers: Array<{ callback: ResizeObserverCallback }> = [];

  const resizeBodyTo = (width: number) => {
    currentWidth = width;
    act(() => {
      observers.forEach(({ callback }) => callback([], {} as ResizeObserver));
      window.dispatchEvent(new Event('resize'));
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetRawDbSnapshotForTests();
    currentWidth = 1200;
    observers = [];

    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });

    let snapshot = createDbSnapshot();
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) =>
        readFromChatCollections(snapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(snapshot, mutation);
        snapshot = { ...snapshot, ...applied.collections };
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
      aiAgentListPending: vi.fn(async () => []),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    window.matchMedia = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    HTMLElement.prototype.getBoundingClientRect = function mockAiRect() {
      if (this.classList.contains('aiwb-workbench-body')) {
        return {
          x: 0, y: 0, top: 0, bottom: 720, left: 0, right: currentWidth, width: currentWidth, height: 720, toJSON: () => ({}),
        } as DOMRect;
      }
      return origRect.call(this);
    };

    globalThis.ResizeObserver = class {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observers.push({ callback });
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = OriginalRO;
    HTMLElement.prototype.getBoundingClientRect = origRect;
    window.matchMedia = origMatchMedia;
  });

  it('auto-collapses left sidebar at <=900px (876px and 788px), closes on backdrop/session select/new chat without polluting wide pref, and restores on widen', async () => {
    localStorage.setItem(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY, 'false');

    render(
      <AntdApp>
        <AIAssistantPage onOpenSettings={() => {}} />
      </AntdApp>,
    );

    const sidebarToggle = await screen.findByTestId('ai-chat-sidebar-toggle');
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');

    // 缩窄到 876px（960@100%）<= 900px：左栏自动折叠，不污染 localStorage
    resizeBodyTo(876);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('false');

    // 继续缩窄到 788px（960@110%）：保持折叠
    resizeBodyTo(788);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('false');

    // 窄窗手动展开后点遮罩收起：不得改写宽屏偏好
    fireEvent.click(sidebarToggle);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByTestId('ai-sidebar-backdrop'));
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('false');

    // 窄窗手动展开后点选历史对话：自动收起覆盖栏
    fireEvent.click(sidebarToggle);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(await screen.findByText('历史对话乙'));
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');

    // 窄窗手动展开后点「新建对话」：自动收起覆盖栏
    fireEvent.click(sidebarToggle);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: /新对话|新建对话/ }));
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('false');

    // 拉回宽屏 (> 900px)：按宽屏原本展开习惯恢复
    resizeBodyTo(1200);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('auto-collapses open right inspector below 960px and restores when widening back on the same session', async () => {
    render(
      <AntdApp>
        <AIAssistantPage onOpenSettings={() => {}} />
      </AntdApp>,
    );

    const inspectorToggle = await screen.findByTestId('ai-topbar-inspector-toggle');
    expect(inspectorToggle).toHaveAttribute('aria-expanded', 'false');

    // 宽屏打开右栏
    fireEvent.click(inspectorToggle);
    expect(inspectorToggle).toHaveAttribute('aria-expanded', 'true');

    // 缩窄到 < 960px：右栏自动折叠
    resizeBodyTo(880);
    expect(inspectorToggle).toHaveAttribute('aria-expanded', 'false');

    // 拉回宽屏 (>= 960px)：未切换会话则自动恢复展开
    resizeBodyTo(1200);
    expect(inspectorToggle).toHaveAttribute('aria-expanded', 'true');
  });
});
