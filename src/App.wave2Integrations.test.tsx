import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusPersistErrorPayload } from './types/electronApi';

const mockFlags = vi.hoisted(() => ({
  throwTaskManager: false,
  throwUpdateNotification: false,
  throwUserOptionsModal: false,
  throwSidebarDnd: false,
  throwSplashScreen: false,
  throwAIDrawer: false,
  resolveSidebarDndPromise: null as (() => void) | null,
  delaySidebarDndMount: false,
}));

vi.mock('./pages/DailySummary', () => ({
  default: ({
    onAIContextStateChange,
  }: {
    onAIContextStateChange?: (ctx: { date: string; summary: string } | null) => void;
  }) => (
    <div data-testid="daily-summary-page">
      DailySummary
      <button
        type="button"
        data-testid="emit-daily-ai-context"
        onClick={() => onAIContextStateChange?.({
          date: '2026-03-17',
          summary: '当前日期：2026-03-17；昨日复盘已写 12 字',
        })}
      >
        Emit Daily Context
      </button>
    </div>
  ),
}));

vi.mock('./pages/TaskManager', () => ({
  default: ({
    onAIContextStateChange,
  }: {
    onAIContextStateChange?: (ctx: {
      activeView: 'table' | 'kanban' | 'quadrant' | 'calendar' | 'gantt' | 'progress';
      activeDate: string;
      contextSummary: string;
    } | null) => void;
  }) => {
    if (mockFlags.throwTaskManager) {
      throw new Error('task-manager-render-boom');
    }
    return (
      <div data-testid="task-manager-page">
        TaskManager
        <button
          type="button"
          data-testid="emit-task-manager-ai-context"
          onClick={() => onAIContextStateChange?.({
            activeView: 'kanban',
            activeDate: '2026-04-20',
            contextSummary: '当前视图：看板视图；未完成任务 3 项',
          })}
        >
          Emit Task Context
        </button>
      </div>
    );
  },
}));

vi.mock('./pages/FocusTimer', () => ({
  default: ({
    onFullscreenChange,
  }: {
    onFullscreenChange?: (next: boolean) => void;
  }) => (
    <div data-testid="focus-page">
      FocusTimer
      <button
        type="button"
        data-testid="enter-focus-fullscreen-btn"
        onClick={() => onFullscreenChange?.(true)}
      >
        Enter Focus Fullscreen
      </button>
    </div>
  ),
}));

vi.mock('./pages/Statistics', () => ({ default: () => <div data-testid="statistics-page">Statistics</div> }));
vi.mock('./pages/Calendar', () => ({
  default: ({
    onOpenAIAssistant,
  }: {
    onOpenAIAssistant?: (request: any) => void;
  }) => (
    <div data-testid="calendar-page">
      Calendar
      <button
        type="button"
        data-testid="calendar-open-coach-drawer"
        onClick={() =>
          onOpenAIAssistant?.({
            source: 'calendar',
            currentPage: 'calendar',
            sourceLabel: '周历规划',
            description: '周历教练',
            initialIntent: 'coach',
            suggestedInput: 'calendar coach custom seed',
            contextSummary: 'calendar context',
            activeDate: '2026-05-10',
            sourceState: { viewedDate: '2026-05-10' },
          })
        }
      >
        Open Calendar Coach
      </button>
    </div>
  ),
}));
vi.mock('./pages/DietRecord', () => ({ default: () => <div data-testid="diet-record-page">DietRecord</div> }));
vi.mock('./pages/Notes', () => ({ default: () => <div data-testid="notes-page">Notes</div> }));
vi.mock('./pages/ProjectCompanion', () => ({ default: () => <div data-testid="project-companion-page">ProjectCompanion</div> }));

vi.mock('./pages/AIAssistant', () => ({
  default: ({
    surfaceMode,
    entryContext,
    onReturnToSource,
  }: {
    surfaceMode?: string;
    entryContext?: {
      source?: string;
      sourceLabel?: string;
      initialIntent?: string;
      suggestedInput?: string;
      currentPage?: string;
      contextSummary?: string;
      activeDate?: string;
    } | null;
    onReturnToSource?: (entryContext?: unknown) => void;
  }) => {
    if (surfaceMode === 'drawer' && mockFlags.throwAIDrawer) {
      throw new Error('ai-drawer-boom');
    }
    return (
      <div data-testid={`ai-page-${surfaceMode ?? 'workbench'}`}>
        <div data-testid={`ai-entry-source-${surfaceMode ?? 'workbench'}`}>
          {entryContext?.sourceLabel ?? 'none'}
        </div>
        <div data-testid={`ai-entry-intent-${surfaceMode ?? 'workbench'}`}>
          {entryContext?.initialIntent ?? 'none'}
        </div>
        <div data-testid={`ai-entry-input-${surfaceMode ?? 'workbench'}`}>
          {entryContext?.suggestedInput ?? ''}
        </div>
        <div data-testid={`ai-entry-page-${surfaceMode ?? 'workbench'}`}>
          {entryContext?.currentPage ?? 'none'}
        </div>
        <div data-testid={`ai-entry-summary-${surfaceMode ?? 'workbench'}`}>
          {entryContext?.contextSummary ?? ''}
        </div>
        <div data-testid={`ai-entry-active-date-${surfaceMode ?? 'workbench'}`}>
          {entryContext?.activeDate ?? ''}
        </div>
        <button
          type="button"
          data-testid={`ai-return-source-${surfaceMode ?? 'workbench'}`}
          onClick={() => onReturnToSource?.(entryContext)}
        >
          Return To Source
        </button>
      </div>
    );
  },
}));

vi.mock('./components/SplashScreen', () => ({
  default: () => {
    if (mockFlags.throwSplashScreen) {
      throw new Error('splash-boom');
    }
    return <div data-testid="mock-splash-screen">SplashScreen</div>;
  },
}));

vi.mock('./components/UpdateNotification', () => ({
  default: ({ isFocusFullscreen }: { isFocusFullscreen?: boolean }) => {
    if (mockFlags.throwUpdateNotification) {
      throw new Error('update-notification-boom');
    }
    return (
      <div
        data-testid="mock-update-notification"
        data-focus-fullscreen={String(Boolean(isFocusFullscreen))}
      />
    );
  },
}));

vi.mock('./components/UserOptionsModal', () => ({
  default: ({ visible }: { visible?: boolean }) => {
    if (visible && mockFlags.throwUserOptionsModal) {
      throw new Error('user-options-boom');
    }
    return visible ? <div data-testid="user-options-modal">Options</div> : null;
  },
}));

vi.mock('./components/SidebarMenuDnd', () => ({
  default: ({
    items,
    onNavigate,
  }: {
    items: Array<{ key: string; label: ReactNode }>;
    onNavigate: (key: string) => void;
  }) => {
    if (mockFlags.throwSidebarDnd) {
      throw new Error('sidebar-dnd-boom');
    }
    if (mockFlags.delaySidebarDndMount) {
      throw new Promise<void>((resolve) => {
        mockFlags.resolveSidebarDndPromise = () => {
          mockFlags.delaySidebarDndMount = false;
          resolve();
        };
      });
    }
    return (
      <div data-testid="sidebar-menu-dnd-root">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            data-sidebar-key={item.key}
            data-testid={`sidebar-nav-${item.key}`}
            onClick={() => onNavigate(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
    );
  },
}));

vi.mock('./startup/startupPreload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./startup/startupPreload')>()),
  scheduleStartupPreload: vi.fn(() => () => undefined),
}));

import App from './App';

describe('App Wave 2C-2 integrations', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockFlags.throwTaskManager = false;
    mockFlags.throwUpdateNotification = false;
    mockFlags.throwUserOptionsModal = false;
    mockFlags.throwSidebarDnd = false;
    mockFlags.throwSplashScreen = false;
    mockFlags.throwAIDrawer = false;
    mockFlags.resolveSidebarDndPromise = null;
    mockFlags.delaySidebarDndMount = false;
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    localStorage.removeItem('sidebarOrder');

    (window as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn().mockResolvedValue({
        settings: {
          general: { username: 'User', theme: 'sunset' },
          interface: { showSplashScreen: false, closeAction: 'ask', buttonSfxEnabled: true },
          focus: { sounds: { volume: 50 } },
        },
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
      consumePendingOpenPage: vi.fn().mockResolvedValue(null),
      onFocusPersistError: vi.fn(() => () => {}),
      getStartupSnapshot: vi.fn(() => ({
        userTheme: 'sunset',
        theme: 'sunset',
        backgroundColor: '#FBF9F6',
        colorScheme: 'light',
        showSplashScreen: false,
      })),
    };
  });

  afterEach(() => {
    cleanup();
    consoleErrorSpy.mockRestore();
    sessionStorage.clear();
    localStorage.clear();
    document.body.innerHTML = '';
    (window as { electronAPI?: unknown }).electronAPI = undefined;
  });

  it('T01-01: isolates subpage render crash inside PageErrorBoundary without breaking sidebar or titlebar, and recovers on retry or navigation', async () => {
    mockFlags.throwTaskManager = true;

    render(<App />);
    await screen.findByTestId('daily-summary-page');
    await screen.findByTestId('sidebar-menu-dnd-root', {}, { timeout: 3000 });

    fireEvent.click(screen.getByTestId('sidebar-nav-2'));

    const fallback = await screen.findByTestId('lm-error-boundary-fallback');
    expect(fallback).toHaveAttribute('data-error-boundary-variant', 'page');
    expect(screen.getByTestId('lm-shell-titlebar')).toBeInTheDocument();
    expect(screen.getByTestId('lm-app-sidebar')).toBeInTheDocument();

    // Retry recovers when underlying error clears
    mockFlags.throwTaskManager = false;
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    expect(await screen.findByTestId('task-manager-page')).toBeInTheDocument();

    // Switching back to DailySummary also resets the error boundary cleanly
    mockFlags.throwTaskManager = true;
    fireEvent.click(screen.getByTestId('sidebar-nav-1'));
    await screen.findByTestId('daily-summary-page');
    fireEvent.click(screen.getByTestId('sidebar-nav-2'));
    await screen.findByTestId('lm-error-boundary-fallback');
    fireEvent.click(screen.getByRole('button', { name: '返回每日总结' }));
    expect(await screen.findByTestId('daily-summary-page')).toBeInTheDocument();
  });

  it('T01-01: isolates lazy shell widget crashes (SplashScreen, UpdateNotification, SidebarMenuDnd, UserOptionsModal, AI drawer)', async () => {
    sessionStorage.removeItem('splashShown');
    (window as { electronAPI?: any }).electronAPI.getStartupSnapshot = vi.fn(() => ({
      userTheme: 'sunset',
      theme: 'sunset',
      backgroundColor: '#FBF9F6',
      colorScheme: 'light',
      showSplashScreen: true,
    }));
    const bootSplash = document.createElement('div');
    bootSplash.id = 'lm-boot-splash';
    document.body.appendChild(bootSplash);

    mockFlags.throwSplashScreen = true;
    mockFlags.throwUpdateNotification = true;
    mockFlags.throwSidebarDnd = true;
    mockFlags.throwUserOptionsModal = true;
    mockFlags.throwAIDrawer = true;

    render(<App />);

    // Shell remains alive; SplashScreen released boot splash; SidebarMenuDnd fell back to static menu
    expect(await screen.findByTestId('daily-summary-page')).toBeInTheDocument();
    await waitFor(() => {
      expect(bootSplash).toHaveClass('lm-boot-splash--hiding');
    });
    expect(screen.getByTestId('sidebar-nav-7')).toBeInTheDocument();

    // UserOptionsModal crash shows recoverable section boundary instead of crashing shell
    fireEvent.click(screen.getByTestId('lm-sidebar-user-entry'));
    await waitFor(() => {
      expect(screen.getByText('设置面板暂时无法显示')).toBeInTheDocument();
    });
    mockFlags.throwUserOptionsModal = false;
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    expect(await screen.findByTestId('user-options-modal')).toBeInTheDocument();

    // AI drawer crash is isolated inside the drawer without breaking the shell
    fireEvent.click(screen.getByTestId('global-ai-float-button'));
    await waitFor(() => {
      expect(screen.getByText('AI 助手暂时无法显示')).toBeInTheDocument();
    });
    expect(screen.getByTestId('daily-summary-page')).toBeInTheDocument();
  });

  it('T01-04 & T08-05: consumes pendingOpenPage on mount, collapses AI drawer on jump & focus fullscreen, and shows focus persist error warning toast', async () => {
    let openPageHandler: ((page: 'daily-summary' | 'focus-timer') => void) | undefined;
    let focusPersistErrorHandler: ((payload: FocusPersistErrorPayload) => void) | undefined;

    (window as { electronAPI?: any }).electronAPI.consumePendingOpenPage = vi
      .fn()
      .mockResolvedValue('focus-timer');
    (window as { electronAPI?: any }).electronAPI.onOpenPage = vi.fn((cb) => {
      openPageHandler = cb;
      return () => undefined;
    });
    (window as { electronAPI?: any }).electronAPI.onFocusPersistError = vi.fn((cb) => {
      focusPersistErrorHandler = cb;
      return () => undefined;
    });

    render(<App />);

    // Initial mount consumes pendingOpenPage -> lands on FocusTimer ('3')
    expect(await screen.findByTestId('focus-page')).toBeInTheDocument();

    // Open AI drawer, then trigger focus fullscreen -> AI drawer collapses
    fireEvent.click(screen.getByTestId('global-ai-float-button'));
    await screen.findByTestId('ai-page-drawer');
    expect(document.querySelector('.ant-drawer-open')).not.toBeNull();

    fireEvent.click(screen.getByTestId('enter-focus-fullscreen-btn'));
    await waitFor(() => {
      expect(document.querySelector('.ant-drawer-open')).toBeNull();
    });

    // Exit back to daily-summary via onOpenPage, open AI drawer, and verify onOpenPage collapses drawer too
    act(() => {
      openPageHandler?.('daily-summary');
    });
    expect(await screen.findByTestId('daily-summary-page')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('global-ai-float-button'));
    await screen.findByTestId('ai-page-drawer');
    expect(document.querySelector('.ant-drawer-open')).not.toBeNull();

    act(() => {
      openPageHandler?.('focus-timer');
    });
    expect(await screen.findByTestId('focus-page')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.querySelector('.ant-drawer-open')).toBeNull();
    });

    // Focus persist error surfaces a visible warning toast
    act(() => {
      focusPersistErrorHandler?.({
        message: 'SQLITE_BUSY: database is locked',
        timestamp: '2026-12-25T05:00:00.000Z',
        snapshot: {
          seq: 1,
          status: 'completed',
          mode: 'pomodoro',
          customMinutes: 25,
          initialTimeSeconds: 1500,
          remainingSeconds: 0,
          elapsedSeconds: 1500,
          selection: { type: 'custom', label: '自由专注' },
          cycle: null,
          lastStopSaved: false,
        } as unknown as import('./shared/focusSessionTypes').FocusSessionSnapshot,
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/后台专注保存失败/)).toBeInTheDocument();
    });
  });

  it('T01-06: preserves active sidebar focus when swapping from SidebarMenuStatic to SidebarMenuDnd', async () => {
    mockFlags.delaySidebarDndMount = true;

    render(<App />);
    await screen.findByTestId('daily-summary-page');

    const staticCalendarNav = screen.getByTestId('sidebar-nav-7');
    act(() => {
      staticCalendarNav.focus();
    });
    expect(document.activeElement).toBe(staticCalendarNav);

    // Wait for sidebarMenuInteractive=true (AUD-032: 1200ms idle swap) to suspend on delayed SidebarMenuDnd
    await waitFor(
      () => {
        expect(typeof mockFlags.resolveSidebarDndPromise).toBe('function');
      },
      { timeout: 3000 },
    );

    // Resolve lazy SidebarMenuDnd swap
    await act(async () => {
      mockFlags.resolveSidebarDndPromise?.();
      await Promise.resolve();
    });

    const dndRoot = await screen.findByTestId('sidebar-menu-dnd-root', {}, { timeout: 3000 });
    const dndCalendarNav = screen.getByTestId('sidebar-nav-7');
    expect(dndRoot).toContainElement(dndCalendarNav);
    expect(document.activeElement).toBe(dndCalendarNav);
  });

  it('T14-02: separates drawer entryContext from full-page AI workbench entry state', async () => {
    render(<App />);
    await screen.findByTestId('daily-summary-page');
    await screen.findByTestId('sidebar-menu-dnd-root', {}, { timeout: 3000 });

    // Open AI drawer from Calendar ('7') with custom coach launch request
    fireEvent.click(screen.getByTestId('sidebar-nav-7'));
    await screen.findByTestId('calendar-page');
    fireEvent.click(screen.getByTestId('calendar-open-coach-drawer'));

    expect(await screen.findByTestId('ai-entry-source-drawer')).toHaveTextContent('周历规划');
    expect(screen.getByTestId('ai-entry-intent-drawer')).toHaveTextContent('coach');
    expect(screen.getByTestId('ai-entry-input-drawer')).toHaveTextContent('calendar coach custom seed');

    // Close drawer, navigate to TaskManager ('2'), then open full AI workbench via sidebar ('11')
    fireEvent.click(screen.getByTestId('ai-drawer-close-button'));
    await waitFor(() => {
      expect(document.querySelector('.ant-drawer-open')).toBeNull();
    });

    fireEvent.click(screen.getByTestId('sidebar-nav-2'));
    await screen.findByTestId('task-manager-page');

    fireEvent.click(screen.getByTestId('sidebar-nav-11'));
    await screen.findByTestId('ai-page-workbench');

    expect(screen.getByTestId('ai-entry-source-workbench')).toHaveTextContent('任务管理');
    expect(screen.getByTestId('ai-entry-intent-workbench')).not.toHaveTextContent('coach');
    expect(screen.getByTestId('ai-entry-input-workbench')).not.toHaveTextContent('calendar coach custom seed');
    expect(screen.getByTestId('ai-entry-page-workbench')).toHaveTextContent('task-manager');

    // Also verify staying on Calendar after opening & closing coach drawer, then clicking sidebar '11'
    fireEvent.click(screen.getByTestId('sidebar-nav-7'));
    await screen.findByTestId('calendar-page');
    fireEvent.click(screen.getByTestId('calendar-open-coach-drawer'));
    expect(await screen.findByTestId('ai-entry-input-drawer')).toHaveTextContent('calendar coach custom seed');

    fireEvent.click(screen.getByTestId('ai-drawer-close-button'));
    await waitFor(() => {
      expect(document.querySelector('.ant-drawer-open')).toBeNull();
    });

    fireEvent.click(screen.getByTestId('sidebar-nav-11'));
    await screen.findByTestId('ai-page-workbench');
    expect(screen.getByTestId('ai-entry-input-workbench')).not.toHaveTextContent('calendar coach custom seed');
  });

  it('T01-07: passes isFocusFullscreen to UpdateNotification', async () => {
    render(<App />);
    await screen.findByTestId('daily-summary-page');
    const updatePill = await screen.findByTestId('mock-update-notification');
    expect(updatePill).toHaveAttribute('data-focus-fullscreen', 'false');

    fireEvent.click(screen.getByTestId('sidebar-nav-3'));
    await screen.findByTestId('focus-page');
    fireEvent.click(screen.getByTestId('enter-focus-fullscreen-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('mock-update-notification')).toHaveAttribute('data-focus-fullscreen', 'true');
    });
  });

  it('T05-03 & T14-04: syncs live DailySummary and TaskManager AI context to global float button and returns from workbench to pages 3, 4, 9, 12', async () => {
    render(<App />);
    await screen.findByTestId('daily-summary-page');
    await screen.findByTestId('sidebar-menu-dnd-root', {}, { timeout: 3000 });

    // DailySummary live context -> global AI float button
    fireEvent.click(screen.getByTestId('emit-daily-ai-context'));
    fireEvent.click(screen.getByTestId('global-ai-float-button'));
    expect(await screen.findByTestId('ai-entry-active-date-drawer')).toHaveTextContent('2026-03-17');
    expect(screen.getByTestId('ai-entry-summary-drawer')).toHaveTextContent('昨日复盘已写 12 字');

    fireEvent.click(screen.getByTestId('ai-drawer-close-button'));
    await waitFor(() => {
      expect(document.querySelector('.ant-drawer-open')).toBeNull();
    });

    // TaskManager live context -> global AI float button
    fireEvent.click(screen.getByTestId('sidebar-nav-2'));
    await screen.findByTestId('task-manager-page');
    fireEvent.click(screen.getByTestId('emit-task-manager-ai-context'));
    fireEvent.click(screen.getByTestId('global-ai-float-button'));
    expect(await screen.findByTestId('ai-entry-active-date-drawer')).toHaveTextContent('2026-04-20');
    expect(screen.getByTestId('ai-entry-summary-drawer')).toHaveTextContent('当前视图：看板视图；未完成任务 3 项');

    fireEvent.click(screen.getByTestId('ai-drawer-close-button'));
    await waitFor(() => {
      expect(document.querySelector('.ant-drawer-open')).toBeNull();
    });

    // Return from AI workbench to pages 3, 4, 9, 12
    const pageCases: Array<{ navKey: string; expectedPageTestId: string }> = [
      { navKey: '3', expectedPageTestId: 'focus-page' },
      { navKey: '4', expectedPageTestId: 'statistics-page' },
      { navKey: '9', expectedPageTestId: 'notes-page' },
      { navKey: '12', expectedPageTestId: 'project-companion-page' },
    ];

    for (const { navKey, expectedPageTestId } of pageCases) {
      fireEvent.click(screen.getByTestId(`sidebar-nav-${navKey}`));
      await screen.findByTestId(expectedPageTestId);
      fireEvent.click(screen.getByTestId('sidebar-nav-11'));
      await screen.findByTestId('ai-page-workbench');
      expect(screen.getByTestId('ai-entry-page-workbench')).toHaveTextContent(navKey);
      fireEvent.click(screen.getByTestId('ai-return-source-workbench'));
      expect(await screen.findByTestId(expectedPageTestId)).toBeInTheDocument();
    }
  });

  it('T14-12: resumes 5s receipt auto-collapse timer when cancelling force-undo conflict modal in App', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let leaseCallback: ((state: any) => void) | undefined;
    const undoBatchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      batchId: 'batch-cancel-app',
      conflict: true,
      errorCode: 'POST_BATCH_CONFLICT',
    });

    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      externalAgentGetLeaseState: vi.fn(async () => ({
        mode: 'active_write_lease',
        leaseId: 'lease-cancel',
        batchId: 'batch-cancel-app',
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
      externalAgentSubscribeLeaseState: vi.fn((cb: (state: any) => void) => {
        leaseCallback = cb;
        return () => undefined;
      }),
      externalAgentSubscribeHubUpdated: vi.fn(() => () => undefined),
      externalAgentListAuditBatches: vi.fn(async () => [
        {
          batchId: 'batch-cancel-app',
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

    try {
      render(<App />);
      await screen.findByTestId('spectator-mode-banner');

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
      await screen.findByTestId('spectator-banner-force-undo-modal');

      fireEvent.click(screen.getByRole('button', { name: '取消' }));
      expect(screen.getByTestId('spectator-banner-force-undo-modal')).toHaveClass('paper-modal__shell--closing');
      expect(screen.getByTestId('spectator-mode-banner')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(screen.queryByTestId('spectator-banner-force-undo-modal')).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3400);
      });
      expect(screen.getByTestId('spectator-mode-banner')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      expect(screen.queryByTestId('spectator-mode-banner')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
