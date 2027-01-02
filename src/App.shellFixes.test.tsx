import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_UPDATED_EVENT } from './services/dbEvents';
import { resetRawDbSnapshotForTests } from './services/dbSnapshot';
import {
  getExternalAgentLeaseState,
  isExternalAgentWriteBlocked,
  resetExternalAgentLeaseStateForTests,
  setExternalAgentLeaseState,
} from './services/externalAgentLeaseState';
import type { ExternalAgentLeaseState } from './shared/externalAgentTypes';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

const statisticsConsumedCallbacks: Array<(() => void) | undefined> = [];
let healthRecordContextTrigger: ((state: { selectedDate: string; activeSection: 'sleep' | 'diet' }) => void) | undefined;
let latestAIAssistantEntry: any = null;
let memoryCenterShouldThrow = false;
const isWeeklyReflectionDueMock = vi.fn<(...args: unknown[]) => boolean>(() => false);
const markWeeklyReflectionPromptedMock = vi.fn<(...args: unknown[]) => unknown>((schedule: unknown) => schedule);

vi.mock('./pages/DailySummary', () => ({
  default: () => <div data-testid="daily-summary-page">DailySummary</div>,
}));
vi.mock('./pages/TaskManager', () => ({ default: () => <div>TaskManager</div> }));
vi.mock('./pages/FocusTimer', () => ({ default: () => <div data-testid="focus-page">FocusTimer</div> }));
vi.mock('./pages/Statistics', () => ({
  default: ({ onInitialCategoryConsumed }: { onInitialCategoryConsumed?: () => void }) => {
    statisticsConsumedCallbacks.push(onInitialCategoryConsumed);
    return <div data-testid="statistics-page">Statistics</div>;
  },
}));
vi.mock('./pages/Calendar', () => ({ default: () => <div>Calendar</div> }));
vi.mock('./pages/DietRecord', () => ({
  default: ({
    onAIContextStateChange,
  }: {
    onAIContextStateChange?: (state: { selectedDate: string; activeSection: 'sleep' | 'diet' }) => void;
  }) => {
    healthRecordContextTrigger = onAIContextStateChange;
    return <div data-testid="health-record-page">DietRecord</div>;
  },
}));
vi.mock('./pages/Notes', () => ({ default: () => <div>Notes</div> }));
vi.mock('./pages/ProjectCompanion', () => ({ default: () => <div>ProjectCompanion</div> }));
vi.mock('./pages/AIAssistant', () => ({
  default: ({
    entryContext,
    onReturnToSource,
    onNavigateToPage,
  }: {
    entryContext?: unknown;
    onReturnToSource?: (ctx?: unknown) => void;
    onNavigateToPage?: (key: string) => void;
  }) => {
    latestAIAssistantEntry = entryContext;
    return (
      <div data-testid="ai-assistant-page">
        AIAssistant
        <button
          type="button"
          data-testid="mock-ai-return-source"
          onClick={() => onReturnToSource?.({ currentPage: 'daily-summary' })}
        >
          返回来源页
        </button>
        <button
          type="button"
          data-testid="mock-ai-nav-journals"
          onClick={() => onNavigateToPage?.('10')}
        >
          去日记库
        </button>
      </div>
    );
  },
}));
vi.mock('./components/SplashScreen', () => ({ default: () => <div data-testid="mock-splash-screen" /> }));
vi.mock('./components/UserOptionsModal', () => ({
  default: ({
    visible,
    initialTab,
    onOpenMemoryCenter,
  }: {
    visible?: boolean;
    initialTab?: string;
    onOpenMemoryCenter?: () => void;
  }) =>
    visible ? (
      <>
        <div data-testid="mock-user-options-modal">{initialTab ?? 'profile'}</div>
        {onOpenMemoryCenter ? (
          <button
            type="button"
            data-testid="mock-open-memory-center"
            onClick={onOpenMemoryCenter}
          >
            open-memory-center
          </button>
        ) : null}
      </>
    ) : null,
}));
vi.mock('./components/AppMemoryCenterHost', () => ({
  default: () => {
    if (memoryCenterShouldThrow) {
      throw new Error('memory-center-render-crash');
    }
    return <div data-testid="mock-memory-center-host" />;
  },
}));
vi.mock('./components/UpdateNotification', () => ({ default: () => null }));
vi.mock('./startup/startupPreload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./startup/startupPreload')>()),
  scheduleStartupPreload: vi.fn(() => () => undefined),
}));
vi.mock('./services/weeklyReflectionSchedule', () => ({
  hasCoveringReflectionLetter: () => false,
  isWeeklyReflectionDue: (...args: unknown[]) => isWeeklyReflectionDueMock(...args),
  markWeeklyReflectionPrompted: (...args: unknown[]) => markWeeklyReflectionPromptedMock(...args),
  weekdayToDayOfWeek: (weekday: string | number) => {
    if (typeof weekday === 'number') return weekday;
    const map: Record<string, number> = { sunday: 0, monday: 1, friday: 5, saturday: 6 };
    return map[weekday] ?? -1;
  },
}));
vi.mock('./services/db', () => ({
  getDB: vi.fn(async () => ({
    tasks: [],
    habits: [],
    reflectionLetters: [],
    settings: {
      general: { username: 'User', theme: 'emerald' },
      schedule: { dayStartHour: 4 },
      interface: { showSplashScreen: false, closeAction: 'ask', buttonSfxEnabled: true },
      focus: { sounds: { volume: 50 } },
      ai: {
        weeklyReflectionSchedule: { enabled: true, weekday: 4, hour: 1, lastPromptedDate: null },
      },
    },
  })),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));
vi.mock('./commands/settings', () => ({
  updateDeviceSettings: vi.fn(async () => ({})),
}));
vi.mock('./components/SidebarMenuStatic', () => ({
  default: ({ items, onNavigate }: { items: Array<{ key: string; label: ReactNode }>; onNavigate: (k: string) => void }) => (
    <div>
      {items.map((item) => (
        <button key={item.key} data-testid={`sidebar-nav-${item.key}`} type="button" onClick={() => onNavigate(item.key)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('./components/SidebarMenuDnd', () => ({
  default: ({ items, onNavigate }: { items: Array<{ key: string; label: ReactNode }>; onNavigate: (k: string) => void }) => (
    <div>
      {items.map((item) => (
        <button key={item.key} data-testid={`sidebar-nav-${item.key}`} type="button" onClick={() => onNavigate(item.key)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

import App from './App';

const waitForSidebarMenuToSettle = async () => {
  await waitFor(() => {
    expect(screen.getByTestId('sidebar-nav-8')).toBeInTheDocument();
  });
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
};

describe('App shell bug fixes', () => {
  const dbSubscribedCallbacks = new Set<(payload: { key: any; value: any }) => void>();
  const dbUnsubscribeMock = vi.fn();

  beforeEach(() => {
    resetRawDbSnapshotForTests();
    resetExternalAgentLeaseStateForTests();
    statisticsConsumedCallbacks.length = 0;
    healthRecordContextTrigger = undefined;
    latestAIAssistantEntry = null;
    memoryCenterShouldThrow = false;
    isWeeklyReflectionDueMock.mockReset().mockReturnValue(false);
    markWeeklyReflectionPromptedMock.mockReset().mockImplementation((s) => s);
    dbSubscribedCallbacks.clear();
    dbUnsubscribeMock.mockReset();

    sessionStorage.setItem('splashShown', 'true');
    localStorage.clear();

    (window as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => ({
        settings: {
          general: { username: 'User', theme: 'emerald' },
          schedule: { dayStartHour: 4 },
          interface: { showSplashScreen: false, closeAction: 'ask', buttonSfxEnabled: true },
          focus: { sounds: { volume: 50 } },
          ai: {
            weeklyReflectionSchedule: { enabled: true, weekday: 4, hour: 1, lastPromptedDate: null },
          },
        },
      })),
      dbSubscribeUpdated: vi.fn((cb: (payload: { key: any; value: any }) => void) => {
        dbSubscribedCallbacks.add(cb);
        return () => {
          dbSubscribedCallbacks.delete(cb);
          dbUnsubscribeMock();
        };
      }),
      minimize: vi.fn(),
      toggleMaximize: vi.fn(),
      close: vi.fn(),
      onUpdateAvailable: vi.fn(() => () => {}),
      onUpdateDownloaded: vi.fn(() => () => {}),
      onUpdateError: vi.fn(() => () => {}),
      onMaximizedChange: vi.fn(() => () => {}),
      onZoomChanged: vi.fn(() => () => {}),
      onOpenPage: vi.fn(() => () => {}),
      getStartupSnapshot: vi.fn(() => ({
        userTheme: 'emerald',
        theme: 'emerald',
        backgroundColor: '#FBF9F6',
        colorScheme: 'light',
        showSplashScreen: false,
      })),
    };
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetExternalAgentLeaseStateForTests();
    document.body.innerHTML = '';
    sessionStorage.clear();
    localStorage.clear();
  });

  it('FOC-02/SHELL-04/JNL-01: subscribes dbSubscribeUpdated, dispatches DB_UPDATED_EVENT, and unsubscribes on unmount', async () => {
    const dbListener = vi.fn();
    window.addEventListener(DB_UPDATED_EVENT, dbListener);

    const { unmount } = render(<App />);
    await screen.findByTestId('daily-summary-page');

    expect(dbSubscribedCallbacks.size).toBeGreaterThan(0);
    act(() => {
      dbSubscribedCallbacks.forEach((cb) => cb({ key: 'tasks', value: [{ id: 't1' }] }));
    });

    expect(dbListener).toHaveBeenCalledTimes(1);
    expect((dbListener.mock.calls[0][0] as CustomEvent).detail).toEqual({
      key: 'tasks',
      value: [{ id: 't1' }],
    });

    unmount();
    expect(dbUnsubscribeMock).toHaveBeenCalledTimes(1);
    window.removeEventListener(DB_UPDATED_EVENT, dbListener);
  });

  it('SHELL-01: writes pendingFocusTaskId and pendingFocusHabitId on start-focus-task and start-focus-habit', async () => {
    render(<App />);
    await screen.findByTestId('daily-summary-page');

    act(() => {
      window.dispatchEvent(new CustomEvent('start-focus-task', { detail: { id: 'task-42', title: 'Read' } }));
    });
    expect(localStorage.getItem('pendingFocusTaskId')).toBe('task-42');

    act(() => {
      window.dispatchEvent(new CustomEvent('start-focus-habit', { detail: { id: 'habit-9', title: 'Water' } }));
    });
    expect(localStorage.getItem('pendingFocusHabitId')).toBe('habit-9');
  });

  it('SHELL-02: calls releaseBootSplash when showSplash is false', async () => {
    const bootSplash = document.createElement('div');
    bootSplash.id = 'lm-boot-splash';
    document.body.appendChild(bootSplash);

    render(<App />);
    await screen.findByTestId('daily-summary-page');

    expect(bootSplash).toHaveClass('lm-boot-splash--hiding');
  });

  it('SHELL-03: checkWeeklyReflectionDue uses logical date with dayStartHour instead of UTC slice', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 本地凌晨 01:30，dayStartHour = 4 => 逻辑日期应为前一天 2026-04-22
    vi.setSystemTime(new Date(2026, 3, 23, 1, 30, 0));

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });

    await waitFor(() => {
      expect(isWeeklyReflectionDueMock).toHaveBeenCalledWith(
        expect.objectContaining({ enabled: true }),
        '2026-04-22',
        expect.any(Array),
      );
    });
  });

  it('DIET-08 & AI-03: refreshes health-record AI entry when sourceState changes and dispatches lifemanager:ai-surface-sync', async () => {
    const syncListener = vi.fn();
    window.addEventListener('lifemanager:ai-surface-sync', syncListener);

    render(<App />);
    await screen.findByTestId('daily-summary-page');
    await waitForSidebarMenuToSettle();

    fireEvent.click(await screen.findByTestId('sidebar-nav-8'));
    await screen.findByTestId('health-record-page');

    act(() => {
      healthRecordContextTrigger?.({ selectedDate: '2026-05-01', activeSection: 'sleep' });
    });
    fireEvent.click(screen.getByTestId('global-ai-float-button'));
    await screen.findByTestId('ai-assistant-page');

    expect(latestAIAssistantEntry?.sourceState).toEqual({
      selectedDate: '2026-05-01',
      activeSection: 'sleep',
    });
    expect(syncListener).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('ai-drawer-close-button'));
    act(() => {
      healthRecordContextTrigger?.({ selectedDate: '2026-05-02', activeSection: 'diet' });
    });
    fireEvent.click(screen.getByTestId('global-ai-float-button'));

    await waitFor(() => {
      expect(latestAIAssistantEntry?.sourceState).toEqual({
        selectedDate: '2026-05-02',
        activeSection: 'diet',
      });
    });
    expect(syncListener).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByTestId('sidebar-nav-11'));
    expect(syncListener).toHaveBeenCalledTimes(3);

    window.removeEventListener('lifemanager:ai-surface-sync', syncListener);
  });

  it('STAT-01: keeps onInitialCategoryConsumed referentially stable across re-renders', async () => {
    render(<App />);
    await screen.findByTestId('daily-summary-page');
    await waitForSidebarMenuToSettle();

    fireEvent.click(await screen.findByTestId('sidebar-nav-4'));
    await screen.findByTestId('statistics-page');

    const firstCb = statisticsConsumedCallbacks.at(-1);
    expect(firstCb).toBeTypeOf('function');

    // Trigger an unrelated AppInner re-render (e.g. sidebar collapse toggle)
    fireEvent.click(screen.getByTestId('sidebar-collapse-toggle'));
    await waitFor(() => {
      expect(statisticsConsumedCallbacks.length).toBeGreaterThanOrEqual(2);
    });
    expect(statisticsConsumedCallbacks.at(-1)).toBe(firstCb);
  });

  it('SHELL-09: reuses cached HTMLAudioElement instances per key and resets currentTime to 0', async () => {
    const createdAudios: Array<{ src: string; currentTime: number; volume: number; play: ReturnType<typeof vi.fn> }> = [];
    const OriginalAudio = window.Audio;
    class MockAudio {
      src: string;
      currentTime = 5;
      volume = 1;
      play = vi.fn().mockResolvedValue(undefined);
      constructor(src: string) {
        this.src = src;
        createdAudios.push(this);
      }
    }
    (window as { Audio: typeof Audio }).Audio = MockAudio as unknown as typeof Audio;

    try {
      render(<App />);
      await screen.findByTestId('daily-summary-page');

      const btn = document.createElement('button');
      btn.className = 'lm-ds-btn lm-ds-btn--primary';
      btn.textContent = '确定';
      document.body.appendChild(btn);

      fireEvent.click(btn);
      fireEvent.click(btn);

      expect(createdAudios).toHaveLength(1);
      expect(createdAudios[0].currentTime).toBe(0);
      expect(createdAudios[0].play).toHaveBeenCalledTimes(2);
    } finally {
      (window as { Audio: typeof Audio }).Audio = OriginalAudio;
    }
  });

  it('SLP-12 & NOTE-09: enforces zero-width overlay scrollbar policy and print/export viewport unlock CSS', () => {
    const sharedCss = nodeFs.readFileSync('src/styles/paper-prototype-shared.css', 'utf8');
    const indexCss = nodeFs.readFileSync('src/index.css', 'utf8');
    const overlayCss = nodeFs.readFileSync('src/styles/overlay-scrollbars.css', 'utf8');

    expect(sharedCss).not.toContain('scrollbar-gutter: stable');
    expect(indexCss).toMatch(/\.transient-scrollbars\s*\{[^}]*scrollbar-width:\s*none\s*;/);
    expect(indexCss).not.toContain('--lm-scrollbar-thumb');
    expect(indexCss).not.toContain('rgba(15, 23, 42, 0.34)');
    expect(overlayCss).toContain('scrollbar-width: none !important;');
    expect(overlayCss).toContain('--lm-overlay-scrollbar-thumb');
    expect(overlayCss).toContain('.lm-overlay-scrollbar-layer');
    expect(indexCss).toContain('@media print');
    expect(indexCss).toContain('[data-testid="notes-export-root"]');
    expect(indexCss).toContain('overflow: visible !important;');
  });

  it('WAVE3-HUB: subscribes external lease state + hub updates, toggles SpectatorModeBanner, keeps navigation & DB events unblocked, and cleans up on unmount', async () => {
    let leaseCallback: ((state: ExternalAgentLeaseState) => void) | undefined;
    let hubCallback: (() => void) | undefined;
    const leaseUnsubscribeMock = vi.fn();
    const hubUnsubscribeMock = vi.fn();

    const buildLease = (overrides: Partial<ExternalAgentLeaseState> = {}): ExternalAgentLeaseState => ({
      mode: 'idle',
      leaseId: null,
      batchId: null,
      clientId: null,
      clientDisplayName: null,
      currentActionSummary: null,
      startedAt: null,
      lastHeartbeatAt: null,
      expiresAt: null,
      readCountActive: 0,
      deferredFocusCount: 0,
      deferredFocusItems: [],
      dirtySourceIds: [],
      lastError: null,
      ...overrides,
    });

    const getLeaseStateMock = vi.fn(async () =>
      buildLease({
        mode: 'active_write_lease',
        leaseId: 'lease-init',
        batchId: 'batch-init',
        clientId: 'codex',
        currentActionSummary: '批量整理任务进度',
        deferredFocusCount: 2,
      }),
    );
    const listAuditBatchesMock = vi
      .fn()
      .mockResolvedValueOnce([
        {
          batchId: 'batch-init',
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          status: 'open',
          startedAt: '2026-12-18T08:00:00.000Z',
          summary: '批量整理任务进度',
          hasFullSnapshot: true,
          entries: [{ seq: 1 }, { seq: 2 }],
          affectedCollections: ['tasks'],
          affectedPaths: [],
          undoAvailable: true,
        },
      ])
      .mockResolvedValueOnce([
        {
          batchId: 'batch-init',
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          status: 'open',
          startedAt: '2026-12-18T08:00:00.000Z',
          summary: '批量整理任务进度',
          hasFullSnapshot: true,
          entries: [{ seq: 1 }, { seq: 2 }, { seq: 3 }],
          affectedCollections: ['tasks'],
          affectedPaths: [],
          undoAvailable: true,
        },
      ]);
    const forceAbortMock = vi.fn(async () => ({
      ok: true,
      restored: true,
      batchId: 'batch-init',
    }));
    const approveDeferredMock = vi.fn(async (approve: boolean) => ({
      ok: true,
      batchId: 'batch-defer',
      leaseState: buildLease(
        approve
          ? {
              mode: 'active_write_lease',
              leaseId: 'lease-defer',
              batchId: 'batch-defer',
              clientId: 'claude',
              currentActionSummary: '已放行写入',
            }
          : { mode: 'idle' },
      ),
    }));

    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      externalAgentGetLeaseState: getLeaseStateMock,
      externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
        leaseCallback = cb;
        return leaseUnsubscribeMock;
      }),
      externalAgentSubscribeHubUpdated: vi.fn((cb: () => void) => {
        hubCallback = cb;
        return hubUnsubscribeMock;
      }),
      externalAgentListAuditBatches: listAuditBatchesMock,
      externalAgentForceAbortLease: forceAbortMock,
      externalAgentApproveDeferredWrite: approveDeferredMock,
    };

    const dbListener = vi.fn();
    window.addEventListener(DB_UPDATED_EVENT, dbListener);

    const { unmount } = render(<App />);
    await screen.findByTestId('daily-summary-page');
    await waitForSidebarMenuToSettle();

    // 初始拉取租约状态 -> 展示 SpectatorModeBanner 并同步写拦截镜像
    const banner = await screen.findByTestId('spectator-mode-banner');
    expect(banner).toHaveAttribute('data-lease-mode', 'active_write_lease');
    expect(banner).toHaveTextContent('OpenAI Codex');
    expect(banner).toHaveTextContent('批量整理任务进度');
    expect(banner).toHaveTextContent('专注暂存 2 条');
    await waitFor(() => {
      expect(screen.getByTestId('spectator-banner-mutated-count')).toHaveTextContent('已改 2 条');
    });
    expect(isExternalAgentWriteBlocked()).toBe(true);

    // hub-updated 通知会刷新当前批次变更条数，同时 dbSubscribeUpdated 仍能共存分发
    act(() => {
      hubCallback?.();
    });
    await waitFor(() => {
      expect(screen.getByTestId('spectator-banner-mutated-count')).toHaveTextContent('已改 3 条');
    });
    act(() => {
      dbSubscribedCallbacks.forEach((cb) => cb({ key: 'tasks', value: [{ id: 't-ext' }] }));
    });
    expect(dbListener).toHaveBeenCalledTimes(1);

    // 观战模式下侧栏导航仍可正常切换页面（不遮挡、不阻塞）
    fireEvent.click(screen.getByTestId('sidebar-nav-4'));
    await screen.findByTestId('statistics-page');
    expect(screen.getByTestId('spectator-mode-banner')).toBeInTheDocument();

    // 点击「一键强制收回并还原」触发 externalAgentForceAbortLease
    fireEvent.click(screen.getByTestId('spectator-banner-force-abort'));
    await waitFor(() => {
      expect(forceAbortMock).toHaveBeenCalledTimes(1);
    });

    // 推送 deferred_focus_active 状态并点击「放行写入」
    act(() => {
      leaseCallback?.(
        buildLease({
          mode: 'deferred_focus_active',
          batchId: 'batch-defer',
          clientId: 'claude',
          currentActionSummary: '等待放行专注期间写入',
        }),
      );
    });
    expect(screen.getByTestId('spectator-mode-banner')).toHaveAttribute(
      'data-lease-mode',
      'deferred_focus_active',
    );
    fireEvent.click(screen.getByTestId('spectator-banner-approve'));
    await waitFor(() => {
      expect(approveDeferredMock).toHaveBeenCalledWith(true);
    });

    // 推送 idle 状态后横幅自动隐藏且解除本地写拦截
    act(() => {
      leaseCallback?.(buildLease({ mode: 'idle' }));
    });
    expect(screen.queryByTestId('spectator-mode-banner')).not.toBeInTheDocument();
    expect(getExternalAgentLeaseState().mode).toBe('idle');
    expect(isExternalAgentWriteBlocked()).toBe(false);

    unmount();
    expect(leaseUnsubscribeMock).toHaveBeenCalledTimes(1);
    expect(hubUnsubscribeMock).toHaveBeenCalledTimes(1);
    expect(dbUnsubscribeMock).toHaveBeenCalledTimes(1);
    window.removeEventListener(DB_UPDATED_EVENT, dbListener);
  });

  it('WAVE1-POLISH: stacks weekly-reflection banner below SpectatorModeBanner, keeps semantic user button, translates external-agent errors, and avoids stale lease overwrite', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    isWeeklyReflectionDueMock.mockReturnValue(true);

    let resolveInitialLease: ((s: ExternalAgentLeaseState) => void) | undefined;
    let leaseCallback: ((s: ExternalAgentLeaseState) => void) | undefined;

    const buildLease = (overrides: Partial<ExternalAgentLeaseState> = {}): ExternalAgentLeaseState => ({
      mode: 'idle',
      leaseId: null,
      batchId: null,
      clientId: null,
      clientDisplayName: null,
      currentActionSummary: null,
      startedAt: null,
      lastHeartbeatAt: null,
      expiresAt: null,
      readCountActive: 0,
      deferredFocusCount: 0,
      deferredFocusItems: [],
      dirtySourceIds: [],
      lastError: null,
      ...overrides,
    });

    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      externalAgentGetLeaseState: vi.fn(
        () =>
          new Promise<ExternalAgentLeaseState>((resolve) => {
            resolveInitialLease = resolve;
          }),
      ),
      externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
        leaseCallback = cb;
        return () => undefined;
      }),
      externalAgentSubscribeHubUpdated: vi.fn(() => () => undefined),
      externalAgentListAuditBatches: vi.fn(async () => []),
    };

    render(<App />);
    await screen.findByTestId('daily-summary-page');

    // 1. Live push arrives before initial getLeaseState resolves; stale initial response must not clobber live state.
    act(() => {
      leaseCallback?.(
        buildLease({
          mode: 'active_write_lease',
          batchId: 'batch-live',
          clientId: 'codex',
          currentActionSummary: '最新协同操作',
        }),
      );
    });
    await act(async () => {
      resolveInitialLease?.(buildLease({ mode: 'idle' }));
      await Promise.resolve();
    });

    expect(screen.getByTestId('spectator-mode-banner')).toHaveAttribute('data-lease-mode', 'active_write_lease');

    // 2. Weekly reflection banner stacks below SpectatorModeBanner inside .lm-top-banners-stack
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    const reflectionBanner = await screen.findByTestId('weekly-reflection-due-banner');
    const bannersStack = screen.getByTestId('lm-top-banners-stack');
    const spectatorBanner = screen.getByTestId('spectator-mode-banner');
    expect(bannersStack).toContainElement(spectatorBanner);
    expect(bannersStack).toContainElement(reflectionBanner);
    expect(
      Boolean(
        spectatorBanner.compareDocumentPosition(reflectionBanner)
        & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    // 3. Semantic button & accessible float button
    expect(screen.getByTestId('lm-sidebar-user-entry').tagName).toBe('BUTTON');
    expect(screen.getByTestId('lm-sidebar-user-entry')).toHaveAttribute('type', 'button');
    expect(screen.getByTestId('global-ai-float-button')).toHaveAttribute('aria-label', '打开 AI 助手');

    // 4. External-agent IPC errors translate to friendly Chinese
    const { toAppUserFriendlyError } = await import('./shared/userFacingErrors');
    expect(toAppUserFriendlyError('External agent bridge is not initialized')).toContain('外部协作桥接服务');
    expect(toAppUserFriendlyError('External agent auth manager is not initialized')).toContain('外部协作认证服务');
    expect(toAppUserFriendlyError('Focus deferral tray is not initialized')).toContain('专注暂存托盘');
  });

  it('CORE-05: caches reflection logicalToday for launch and clears stale banner on next logical day', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 周一凌晨 01:30，dayStartHour = 4 => 逻辑今天为周日 2026-04-12
    vi.setSystemTime(new Date(2026, 3, 13, 1, 30, 0));
    isWeeklyReflectionDueMock.mockReturnValue(true);

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });

    const banner = await screen.findByTestId('weekly-reflection-due-banner');
    expect(banner).toBeInTheDocument();

    // 跨过 04:00 换日点到逻辑日 2026-04-13，且不再到期 => 自动清除陈旧横幅
    vi.setSystemTime(new Date(2026, 3, 13, 4, 5, 0));
    isWeeklyReflectionDueMock.mockReturnValue(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('weekly-reflection-due-banner')).not.toBeInTheDocument();
    });

    // 重新模拟命中，点击「去复盘」时即使系统已跨过 04:00 仍复用触发时缓存的逻辑日
    // 注意 advanceTimersByTimeAsync(30m) 会同步推进系统时间，因此从 03:15 开始，检查命中时为 03:45（逻辑日 2026-04-12）
    vi.setSystemTime(new Date(2026, 3, 13, 3, 15, 0));
    isWeeklyReflectionDueMock.mockReturnValue(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    });
    const relaunchedBanner = await screen.findByTestId('weekly-reflection-due-banner');
    vi.setSystemTime(new Date(2026, 3, 13, 4, 10, 0));
    fireEvent.click(relaunchedBanner.querySelector('button.lm-ds-btn--primary') ?? relaunchedBanner.querySelector('button')!);
    await screen.findByTestId('ai-assistant-page');
    expect(latestAIAssistantEntry?.activeDate).toBe('2026-04-12');
  });

  it('PR1-9: guards Ctrl+, against defaultPrevented, splash screen, and visible overlays', async () => {
    // 1. Blocked while splash screen is visible
    sessionStorage.removeItem('splashShown');
    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      dbRead: vi.fn(async () => ({
        settings: {
          general: { username: 'User', theme: 'emerald' },
          schedule: { dayStartHour: 4 },
          interface: { showSplashScreen: true, closeAction: 'ask', buttonSfxEnabled: true },
          focus: { sounds: { volume: 50 } },
        },
      })),
      getStartupSnapshot: vi.fn(() => ({
        userTheme: 'emerald',
        theme: 'emerald',
        backgroundColor: '#FBF9F6',
        colorScheme: 'light',
        showSplashScreen: true,
      })),
    };
    resetRawDbSnapshotForTests();
    const splashView = render(<App />);
    await screen.findByTestId('mock-splash-screen');
    fireEvent.keyDown(window, { key: ',', ctrlKey: true });
    expect(screen.queryByTestId('mock-user-options-modal')).not.toBeInTheDocument();
    splashView.unmount();

    // 2. Blocked when another dialog/overlay is visible or event.defaultPrevented is true
    sessionStorage.setItem('splashShown', 'true');
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      getStartupSnapshot: vi.fn(() => ({
        userTheme: 'emerald',
        theme: 'emerald',
        backgroundColor: '#FBF9F6',
        colorScheme: 'light',
        showSplashScreen: false,
      })),
    };
    resetRawDbSnapshotForTests();
    render(<App />);
    await screen.findByTestId('daily-summary-page');

    const fakeDialog = document.createElement('div');
    fakeDialog.setAttribute('role', 'dialog');
    document.body.appendChild(fakeDialog);
    try {
      fireEvent.keyDown(window, { key: ',', ctrlKey: true });
      expect(screen.queryByTestId('mock-user-options-modal')).not.toBeInTheDocument();
    } finally {
      fakeDialog.remove();
    }

    const preventedEvent = new KeyboardEvent('keydown', { key: ',', ctrlKey: true, cancelable: true });
    preventedEvent.preventDefault();
    act(() => {
      window.dispatchEvent(preventedEvent);
    });
    expect(screen.queryByTestId('mock-user-options-modal')).not.toBeInTheDocument();

    // 3. Opens normally when clean
    fireEvent.keyDown(window, { key: ',', ctrlKey: true });
    expect(await screen.findByTestId('mock-user-options-modal')).toHaveTextContent('profile');
  });

  it('HS-10: preserves primary sidebar expanded/collapsed state when entering and exiting AI Workbench via Return To Source, Journal Library (key 10), or onOpenPage', async () => {
    let openPageCb: ((page: 'daily-summary' | 'focus-timer') => void) | undefined;
    localStorage.setItem('sidebarCollapsed', 'false');
    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      onOpenPage: vi.fn((cb: (page: 'daily-summary' | 'focus-timer') => void) => {
        openPageCb = cb;
        return () => undefined;
      }),
    };

    const { unmount } = render(<App />);
    await screen.findByTestId('daily-summary-page');
    await waitForSidebarMenuToSettle();

    const shell = screen.getByTestId('lm-app-shell');
    expect(shell).toHaveClass('lm-app-shell--sidebar-expanded');

    // Path 1: Enter AI Workbench and exit via handleReturnFromAIAssistant ("返回来源页")
    fireEvent.click(screen.getByTestId('sidebar-nav-11'));
    await screen.findByTestId('ai-assistant-page');
    expect(shell).toHaveClass('lm-app-shell--sidebar-expanded');
    expect(localStorage.getItem('sidebarCollapsed')).toBe('false');

    fireEvent.click(screen.getByTestId('mock-ai-return-source'));
    await screen.findByTestId('daily-summary-page');
    expect(shell).toHaveClass('lm-app-shell--sidebar-expanded');

    // Path 2: Enter AI Workbench and exit via handleNavigate('10') (Journal Library)
    fireEvent.click(screen.getByTestId('sidebar-nav-11'));
    await screen.findByTestId('ai-assistant-page');
    expect(shell).toHaveClass('lm-app-shell--sidebar-expanded');

    fireEvent.click(screen.getByTestId('mock-ai-nav-journals'));
    await waitFor(() => {
      expect(shell).toHaveClass('lm-app-shell--sidebar-expanded');
    });

    // Path 3: Enter AI Workbench and exit via electronAPI.onOpenPage('daily-summary')
    fireEvent.click(screen.getByTestId('sidebar-nav-11'));
    await screen.findByTestId('ai-assistant-page');
    expect(shell).toHaveClass('lm-app-shell--sidebar-expanded');

    act(() => {
      openPageCb?.('daily-summary');
    });
    await screen.findByTestId('daily-summary-page');
    expect(shell).toHaveClass('lm-app-shell--sidebar-expanded');
    unmount();

    // Collapsed preference also stays collapsed across AI Workbench navigation
    localStorage.setItem('sidebarCollapsed', 'true');
    render(<App />);
    await screen.findByTestId('daily-summary-page');
    await waitForSidebarMenuToSettle();

    const collapsedShell = screen.getByTestId('lm-app-shell');
    expect(collapsedShell).toHaveClass('lm-app-shell--sidebar-collapsed');
    fireEvent.click(screen.getByTestId('sidebar-nav-11'));
    await screen.findByTestId('ai-assistant-page');
    expect(collapsedShell).toHaveClass('lm-app-shell--sidebar-collapsed');
    expect(localStorage.getItem('sidebarCollapsed')).toBe('true');

    fireEvent.click(screen.getByTestId('mock-ai-return-source'));
    await screen.findByTestId('daily-summary-page');
    expect(collapsedShell).toHaveClass('lm-app-shell--sidebar-collapsed');
  });

  it('HS-11: stacks weekly-reflection-due-banner below SpectatorModeBanner when idle deferredFocusCount > 0 and updates on local lease flush', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    isWeeklyReflectionDueMock.mockReturnValue(true);

    const idleWithDeferred: ExternalAgentLeaseState = {
      mode: 'idle',
      leaseId: null,
      batchId: null,
      clientId: null,
      clientDisplayName: null,
      currentActionSummary: null,
      startedAt: null,
      lastHeartbeatAt: null,
      expiresAt: null,
      readCountActive: 0,
      deferredFocusCount: 1,
      deferredFocusItems: [],
      dirtySourceIds: [],
      lastError: null,
    };

    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      externalAgentGetLeaseState: vi.fn(async () => idleWithDeferred),
      externalAgentSubscribeLeaseState: vi.fn(() => () => undefined),
      externalAgentSubscribeHubUpdated: vi.fn(() => () => undefined),
    };

    render(<App />);
    await screen.findByTestId('daily-summary-page');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });

    const spectatorBanner = screen.getByTestId('spectator-mode-banner');
    expect(spectatorBanner).toHaveAttribute('data-lease-mode', 'deferred_focus_pending');
    const reflectionBanner = await screen.findByTestId('weekly-reflection-due-banner');
    const bannersStack = screen.getByTestId('lm-top-banners-stack');
    expect(bannersStack).toContainElement(spectatorBanner);
    expect(bannersStack).toContainElement(reflectionBanner);
    expect(
      Boolean(
        spectatorBanner.compareDocumentPosition(reflectionBanner)
        & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    // Local flush updates externalAgentLeaseState -> App subscribes and removes spectator banner while weekly reflection banner stays in stack.
    act(() => {
      setExternalAgentLeaseState({ ...idleWithDeferred, deferredFocusCount: 0 });
    });
    expect(screen.queryByTestId('spectator-mode-banner')).not.toBeInTheDocument();
    expect(bannersStack).toContainElement(reflectionBanner);
  });

  it('HS-13: quick color-mode toggle in Spectator Mode does not stack a duplicate info toast', async () => {
    render(<App />);
    await screen.findByTestId('daily-summary-page');

    act(() => {
      setExternalAgentLeaseState({
        mode: 'active_write_lease',
        leaseId: 'lease-hs13',
        batchId: 'batch-hs13',
        clientId: 'claude',
        clientDisplayName: 'Claude',
        currentActionSummary: '整理任务',
        startedAt: '2026-12-24T10:00:00.000Z',
        lastHeartbeatAt: '2026-12-24T10:00:00.000Z',
        expiresAt: '2026-12-24T10:05:00.000Z',
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      });
    });

    const toggleBtn = screen.getByRole('button', { name: /切换到深色模式|切换到浅色模式/ });
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(document.querySelectorAll('.ant-message-warning').length).toBeGreaterThan(0);
    });
    expect(document.querySelectorAll('.ant-message-info').length).toBe(0);
  });

  it('EXT-4: App + SpectatorModeBanner handles POST_BATCH_CONFLICT on recent receipt undo via PaperModal confirmation and { force: true } retry', async () => {
    let leaseCallback: ((state: ExternalAgentLeaseState) => void) | undefined;
    const undoBatchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        batchId: 'batch-app-conflict',
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
        errorMessage: '检测到后续修改，如确认覆盖，请传入 force: true 重试。',
      })
      .mockResolvedValueOnce({
        ok: true,
        batchId: 'batch-app-conflict',
      });

    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      externalAgentGetLeaseState: vi.fn(async () => ({
        mode: 'active_write_lease',
        leaseId: 'lease-ext4',
        batchId: 'batch-app-conflict',
        clientId: 'codex',
        clientDisplayName: 'OpenAI Codex',
        currentActionSummary: '更新任务',
        startedAt: '2026-12-24T10:00:00.000Z',
        lastHeartbeatAt: '2026-12-24T10:00:00.000Z',
        expiresAt: '2026-12-24T10:05:00.000Z',
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      })),
      externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
        leaseCallback = cb;
        return () => undefined;
      }),
      externalAgentSubscribeHubUpdated: vi.fn(() => () => undefined),
      externalAgentListAuditBatches: vi.fn(async () => [
        {
          batchId: 'batch-app-conflict',
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          status: 'committed',
          startedAt: '2026-12-24T10:00:00.000Z',
          committedAt: '2026-12-24T10:00:02.000Z',
          summary: '更新任务',
          hasFullSnapshot: true,
          entries: [{ seq: 1 }],
          affectedCollections: ['tasks'],
          affectedPaths: [],
          undoAvailable: true,
        },
      ]),
      externalAgentUndoBatch: undoBatchMock,
    };

    render(<App />);
    await screen.findByTestId('spectator-mode-banner');

    // Lease transitions to idle -> receipt banner appears
    await act(async () => {
      leaseCallback?.({
        mode: 'idle',
        leaseId: null,
        batchId: null,
        clientId: null,
        clientDisplayName: null,
        currentActionSummary: null,
        startedAt: null,
        lastHeartbeatAt: null,
        expiresAt: null,
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      });
    });

    const undoBtn = await screen.findByTestId('spectator-banner-undo-receipt');
    fireEvent.click(undoBtn);

    const confirmModal = await screen.findByTestId('spectator-banner-force-undo-modal');
    expect(confirmModal).toHaveTextContent('检测到后续新修改');
    expect(document.body.textContent).not.toContain('force: true');
    expect(undoBatchMock).toHaveBeenCalledWith('batch-app-conflict');

    fireEvent.click(screen.getByTestId('spectator-banner-force-undo-confirm'));
    await waitFor(() => {
      expect(undoBatchMock).toHaveBeenCalledWith('batch-app-conflict', { force: true });
      expect(screen.queryByTestId('spectator-banner-force-undo-modal')).not.toBeInTheDocument();
      expect(screen.queryByTestId('spectator-mode-banner')).not.toBeInTheDocument();
    });
  });

  it('T01-11: reads isFocusActive via ref without rebinding global focus start listeners and skips orphaned 5s undo failure timer after unmount', async () => {
    const addListenerSpy = vi.spyOn(window, 'addEventListener');
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener');
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    let leaseCallback: ((state: ExternalAgentLeaseState) => void) | undefined;
    let rejectUndo!: (error: Error) => void;
    const undoBatchMock = vi.fn(
      () =>
        new Promise((_, reject) => {
          rejectUndo = reject;
        }),
    );

    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      externalAgentGetLeaseState: vi.fn(async () => ({
        mode: 'active_write_lease',
        leaseId: 'lease-t01-11',
        batchId: 'batch-t01-11',
        clientId: 'codex',
        clientDisplayName: 'OpenAI Codex',
        currentActionSummary: '更新任务',
        startedAt: '2026-12-25T10:00:00.000Z',
        lastHeartbeatAt: '2026-12-25T10:00:00.000Z',
        expiresAt: '2026-12-25T10:05:00.000Z',
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      })),
      externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
        leaseCallback = cb;
        return () => undefined;
      }),
      externalAgentSubscribeHubUpdated: vi.fn(() => () => undefined),
      externalAgentListAuditBatches: vi.fn(async () => [
        {
          batchId: 'batch-t01-11',
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          status: 'committed',
          startedAt: '2026-12-25T10:00:00.000Z',
          committedAt: '2026-12-25T10:00:02.000Z',
          summary: '更新任务',
          hasFullSnapshot: true,
          entries: [{ seq: 1 }],
          affectedCollections: ['tasks'],
          affectedPaths: [],
          undoAvailable: true,
        },
      ]),
      externalAgentUndoBatch: undoBatchMock,
    };

    const { unmount } = render(<App />);
    await screen.findByTestId('daily-summary-page');
    await screen.findByTestId('spectator-mode-banner');

    const countFocusStartRegistrations = () =>
      addListenerSpy.mock.calls.filter(
        ([eventName]) => eventName === 'start-focus-task' || eventName === 'start-focus-habit',
      ).length;
    const countFocusStartRemovals = () =>
      removeListenerSpy.mock.calls.filter(
        ([eventName]) => eventName === 'start-focus-task' || eventName === 'start-focus-habit',
      ).length;

    expect(countFocusStartRegistrations()).toBe(2);
    expect(countFocusStartRemovals()).toBe(0);

    // Toggle focus active true -> false -> true: listeners must NOT rebind
    act(() => {
      window.dispatchEvent(new CustomEvent('focus-timer-status', { detail: { isActive: true } }));
    });
    act(() => {
      window.dispatchEvent(new CustomEvent('start-focus-task', { detail: { id: 'blocked-task', title: 'Blocked' } }));
    });
    expect(localStorage.getItem('pendingFocusTaskId')).toBeNull();
    expect(countFocusStartRegistrations()).toBe(2);
    expect(countFocusStartRemovals()).toBe(0);

    act(() => {
      window.dispatchEvent(new CustomEvent('focus-timer-status', { detail: { isActive: false } }));
    });
    act(() => {
      window.dispatchEvent(new CustomEvent('start-focus-task', { detail: { id: 'allowed-task', title: 'Allowed' } }));
    });
    expect(localStorage.getItem('pendingFocusTaskId')).toBe('allowed-task');
    expect(countFocusStartRegistrations()).toBe(2);
    expect(countFocusStartRemovals()).toBe(0);

    // Transition lease to idle -> receipt banner appears -> click undo -> unmount before reject
    await act(async () => {
      leaseCallback?.({
        mode: 'idle',
        leaseId: null,
        batchId: null,
        clientId: null,
        clientDisplayName: null,
        currentActionSummary: null,
        startedAt: null,
        lastHeartbeatAt: null,
        expiresAt: null,
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      });
    });

    fireEvent.click(await screen.findByTestId('spectator-banner-undo-receipt'));
    await waitFor(() => {
      expect(undoBatchMock).toHaveBeenCalledTimes(1);
    });
    const timerCountBeforeUnmount = setTimeoutSpy.mock.calls.filter(([, delay]) => delay === 5_000).length;

    unmount();

    await act(async () => {
      rejectUndo(new Error('network error after unmount'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const timerCountAfterReject = setTimeoutSpy.mock.calls.filter(([, delay]) => delay === 5_000).length;
    expect(timerCountAfterReject).toBe(timerCountBeforeUnmount);
  });

  it('allows manually expanding the main app sidebar in narrow viewport (<1024px) even when wide preference is collapsed', async () => {
    const originalWidth = window.innerWidth;
    localStorage.setItem('sidebarCollapsed', 'true');
    Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true, writable: true });

    try {
      render(<App />);
      await screen.findByTestId('daily-summary-page');
      const toggle = screen.getByTestId('sidebar-collapse-toggle');

      // 窄视口初始收起
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      // 窄视口点击展开：即便宽屏默认 collapsed=true 也应能临时展开，且不污染 localStorage
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(localStorage.getItem('sidebarCollapsed')).toBe('true');

      // 拉回宽屏 (>= 1024px)：重置窄屏临时展开，恢复原本宽屏收起偏好
      Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true, writable: true });
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(localStorage.getItem('sidebarCollapsed')).toBe('true');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true, writable: true });
    }
  });

  it('auto-collapses global sidebar at 960px without polluting wide pref, and collapses manual narrow expand on navigation or Escape', async () => {
    const originalWidth = window.innerWidth;
    localStorage.setItem('sidebarCollapsed', 'false');
    Object.defineProperty(window, 'innerWidth', { value: 960, configurable: true, writable: true });

    try {
      render(<App />);
      await screen.findByTestId('daily-summary-page');
      await waitForSidebarMenuToSettle();
      const toggle = screen.getByTestId('sidebar-collapse-toggle');

      // 960px (< 1024px) 自动收起，不污染宽屏偏好
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(localStorage.getItem('sidebarCollapsed')).toBe('false');

      // 手动展开后点击任务管理切页 -> 自动收起
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(screen.getByTestId('sidebar-nav-2'));
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      // 手动展开后点击 AI 助手切页 -> 自动收起
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(screen.getByTestId('sidebar-nav-11'));
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      // 手动展开后按 Escape -> 自动收起，不污染 wide pref
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(localStorage.getItem('sidebarCollapsed')).toBe('false');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true, writable: true });
    }
  });

  it('portals AppMemoryCenterHost SectionErrorBoundary to document.body and allows dismissing it via 关闭', async () => {
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    memoryCenterShouldThrow = true;

    try {
      render(<App />);
      await screen.findByTestId('daily-summary-page');

      fireEvent.keyDown(window, { key: ',', ctrlKey: true });
      const openMemoryBtn = await screen.findByTestId('mock-open-memory-center');
      fireEvent.click(openMemoryBtn);

      const errorTitle = await screen.findByText('记忆中心暂时无法显示');
      const alertNode = errorTitle.closest('[role="alert"]');
      expect(alertNode).not.toBeNull();
      expect(alertNode?.parentElement).toBe(document.body);

      fireEvent.click(within(alertNode as HTMLElement).getByRole('button', { name: '关闭' }));
      await waitFor(() => {
        expect(screen.queryByText('记忆中心暂时无法显示')).not.toBeInTheDocument();
      });
    } finally {
      consoleErrSpy.mockRestore();
    }
  });

  it('restores focus to the trigger button when closing the global AI drawer back to the same page', async () => {
    render(<App />);
    await screen.findByTestId('daily-summary-page');
    await waitForSidebarMenuToSettle();

    fireEvent.click(await screen.findByTestId('sidebar-nav-4'));
    await screen.findByTestId('statistics-page');

    const floatTrigger = await screen.findByTestId('global-ai-float-button');
    floatTrigger.focus();
    expect(document.activeElement).toBe(floatTrigger);

    fireEvent.click(floatTrigger);
    await screen.findByTestId('ai-assistant-page');

    const closeDrawerBtn = screen.getByTestId('ai-drawer-close-button');
    closeDrawerBtn.focus();
    await act(async () => {
      fireEvent.click(closeDrawerBtn);
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(floatTrigger);
    });
  });

  it('drops stale weekly reflection check results when a newer DB update supersedes an in-flight check', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 3, 23, 10, 0, 0));

    const { getDB } = await import('./services/db');
    const getDbMock = vi.mocked(getDB);

    let resolveStaleGetDb!: (value: Awaited<ReturnType<typeof getDB>>) => void;
    const baseDb = {
      tasks: [],
      habits: [],
      reflectionLetters: [] as Array<{ id: string }>,
      settings: {
        general: { username: 'User', theme: 'emerald' },
        schedule: { dayStartHour: 0 },
        interface: { showSplashScreen: false, closeAction: 'ask', buttonSfxEnabled: true },
        focus: { sounds: { volume: 50 } },
        ai: {
          weeklyReflectionSchedule: { enabled: true, weekday: 4, hour: 1, lastPromptedDate: null },
        },
      },
    } as unknown as Awaited<ReturnType<typeof getDB>>;

    getDbMock
      .mockImplementationOnce(
        () => new Promise<Awaited<ReturnType<typeof getDB>>>((resolve) => {
          resolveStaleGetDb = resolve;
        }),
      )
      .mockResolvedValueOnce({
        ...baseDb,
        reflectionLetters: [{ id: 'letter-1' }] as unknown as Awaited<ReturnType<typeof getDB>>['reflectionLetters'],
      });

    isWeeklyReflectionDueMock.mockImplementation((_schedule: unknown, _today: unknown, letters: unknown) => {
      return !Array.isArray(letters) || letters.length === 0;
    });

    render(<App />);
    await screen.findByTestId('daily-summary-page');

    // Trigger initial reflection check (call 1 to getDB, stays pending)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    await waitFor(() => {
      expect(typeof resolveStaleGetDb).toBe('function');
    });

    // Fire newer DB update indicating a reflection letter was written (call 2 resolves immediately with letter)
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'reflectionLetters' } }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Now resolve the stale earlier getDB with empty reflectionLetters -> must NOT resurrect the banner
    await act(async () => {
      resolveStaleGetDb(baseDb);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByTestId('weekly-reflection-due-banner')).toBeNull();
  });

  it('UI-01 & UI-08: preserves receipt across same-batch rolling_back, restores on conflict/failure, and guards undefined undo result', async () => {
    let leaseCallback: ((state: ExternalAgentLeaseState) => void) | undefined;
    let resolveConflictUndo!: (res: unknown) => void;
    let resolveFailUndo!: (res: unknown) => void;
    const undoBatchMock = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveConflictUndo = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFailUndo = resolve; }))
      .mockResolvedValueOnce(undefined);

    const buildLease = (overrides: Partial<ExternalAgentLeaseState> = {}): ExternalAgentLeaseState => ({
      mode: 'idle',
      leaseId: null,
      batchId: null,
      clientId: null,
      clientDisplayName: null,
      currentActionSummary: null,
      startedAt: null,
      lastHeartbeatAt: null,
      expiresAt: null,
      readCountActive: 0,
      deferredFocusCount: 0,
      deferredFocusItems: [],
      dirtySourceIds: [],
      lastError: null,
      ...overrides,
    });

    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      externalAgentGetLeaseState: vi.fn(async () =>
        buildLease({
          mode: 'active_write_lease',
          leaseId: 'lease-ui01',
          batchId: 'batch-ui01',
          clientId: 'codex',
          clientDisplayName: 'OpenAI Codex',
          currentActionSummary: '更新任务',
        }),
      ),
      externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
        leaseCallback = cb;
        return () => undefined;
      }),
      externalAgentSubscribeHubUpdated: vi.fn(() => () => undefined),
      externalAgentListAuditBatches: vi.fn(async () => [
        {
          batchId: 'batch-ui01',
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          status: 'committed',
          startedAt: '2026-12-30T08:00:00.000Z',
          committedAt: '2026-12-30T08:00:02.000Z',
          summary: '更新任务',
          hasFullSnapshot: true,
          entries: [{ seq: 1 }],
          affectedCollections: ['tasks'],
          affectedPaths: [],
          undoAvailable: true,
        },
      ]),
      externalAgentUndoBatch: undoBatchMock,
    };

    render(<App />);
    await screen.findByTestId('spectator-mode-banner');

    // Transition to idle -> receipt appears
    await act(async () => {
      leaseCallback?.(buildLease({ mode: 'idle' }));
    });
    const undoBtn = await screen.findByTestId('spectator-banner-undo-receipt');

    // 1) Non-force undo triggers rolling_back for same batchId, then resolves with POST_BATCH_CONFLICT
    fireEvent.click(undoBtn);
    await waitFor(() => {
      expect(undoBatchMock).toHaveBeenCalledTimes(1);
    });
    act(() => {
      leaseCallback?.(buildLease({ mode: 'rolling_back', batchId: 'batch-ui01', clientId: 'codex' }));
    });
    expect(screen.getByTestId('spectator-mode-banner')).toHaveAttribute('data-lease-mode', 'rolling_back');

    await act(async () => {
      resolveConflictUndo({
        ok: false,
        batchId: 'batch-ui01',
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
      });
      leaseCallback?.(buildLease({ mode: 'idle' }));
      await Promise.resolve();
    });

    // Receipt MUST still be preserved and force-undo modal MUST be open
    expect(await screen.findByTestId('spectator-banner-force-undo-modal')).toBeInTheDocument();
    expect(screen.getByTestId('spectator-mode-banner')).toHaveAttribute('data-lease-mode', 'recent_receipt');

    // 2) Forced undo triggers rolling_back then fails with non-conflict error -> receipt restored
    fireEvent.click(screen.getByTestId('spectator-banner-force-undo-confirm'));
    await waitFor(() => {
      expect(undoBatchMock).toHaveBeenCalledTimes(2);
    });
    act(() => {
      leaseCallback?.(buildLease({ mode: 'rolling_back', batchId: 'batch-ui01', clientId: 'codex' }));
    });
    await act(async () => {
      resolveFailUndo({
        ok: false,
        batchId: 'batch-ui01',
        errorMessage: '还原快照失败',
      });
      leaseCallback?.(buildLease({ mode: 'idle' }));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId('spectator-mode-banner')).toHaveAttribute('data-lease-mode', 'recent_receipt');
      expect(document.querySelectorAll('.ant-message-error').length).toBeGreaterThan(0);
    });

    // 3) UI-08: undefined result shows error toast, no success toast, keeps receipt
    const successCountBefore = document.querySelectorAll('.ant-message-success').length;
    fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
    await waitFor(() => {
      expect(undoBatchMock).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId('spectator-mode-banner')).toHaveAttribute('data-lease-mode', 'recent_receipt');
    });
    expect(document.querySelectorAll('.ant-message-success').length).toBe(successCountBefore);
  });
});
