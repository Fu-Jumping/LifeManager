import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import {
  hasCoveringReflectionLetter,
  isWeeklyReflectionDue,
} from './services/weeklyReflectionSchedule';
import {
  createInitialExternalAgentLeaseState,
  getExternalAgentLeaseState,
  setExternalAgentLeaseState,
} from './services/externalAgentLeaseState';
import { dispatchDBUpdated } from './services/dbEvents';
import { showGlobalToast } from './services/globalToast';
import { ErrorBoundary, SectionErrorBoundary } from './components/ErrorBoundary';
import type { DBData } from './types';

const fsModule = process.getBuiltinModule('fs');
const pathModule = process.getBuiltinModule('path');

const readWorkspaceFile = (relPath: string): string => {
  if (!fsModule || !pathModule) {
    throw new Error('Node builtin fs/path unavailable');
  }
  return fsModule.readFileSync(pathModule.resolve(process.cwd(), relPath), 'utf8');
};

const {
  mockFocusFullscreenSetter,
  mockMockFocusToggle,
  mockNotificationApi,
} = vi.hoisted(() => ({
  mockFocusFullscreenSetter: { current: null as null | ((v: boolean) => void) },
  mockMockFocusToggle: { enabled: false },
  mockNotificationApi: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    destroy: vi.fn(),
  },
}));

vi.mock('./pages/DailySummary', () => ({
  default: () => <div data-testid="mock-daily-summary">DailySummary</div>,
}));

vi.mock('./pages/FocusTimer', async () => {
  const actual = await vi.importActual<typeof import('./pages/FocusTimer')>('./pages/FocusTimer');
  return {
    ...actual,
    default: function MockOrActualFocusTimer(props: { onFullscreenChange?: (v: boolean) => void }) {
      mockFocusFullscreenSetter.current = props.onFullscreenChange ?? null;
      if (!mockMockFocusToggle.enabled) {
        return <actual.default {...props} />;
      }
      return (
        <div data-testid="mock-focus-timer">
          <button
            type="button"
            data-testid="mock-enter-focus-fullscreen"
            onClick={() => props.onFullscreenChange?.(true)}
          >
            Enter Fullscreen
          </button>
          <button
            type="button"
            data-testid="mock-exit-focus-fullscreen"
            onClick={() => props.onFullscreenChange?.(false)}
          >
            Exit Fullscreen
          </button>
        </div>
      );
    },
  };
});

vi.mock('./pages/AIAssistant', () => ({
  default: ({ surfaceMode }: { surfaceMode?: string }) => (
    <div data-testid={`mock-ai-assistant-${surfaceMode ?? 'page'}`}>AIAssistant</div>
  ),
}));

vi.mock('./components/UserOptionsModal', () => ({
  default: ({ visible, onClose }: { visible: boolean; onClose: () => void }) =>
    visible ? (
      <div data-testid="mock-user-options-modal" role="dialog" aria-modal="true">
        <button type="button" onClick={onClose}>
          Close Options
        </button>
      </div>
    ) : null,
}));

const createMinimalDB = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  journals: {},
  weeklyReviews: [],
  reflectionLetters: [],
  dietRecords: [],
  waterRecords: [],
  sleepRecords: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  countdowns: [],
  settings: {
    ai: {
      weeklyReflectionSchedule: {
        enabled: false,
        weekday: 'sunday',
        lastPromptedDate: null,
      },
    },
  } as unknown as DBData['settings'],
  ...overrides,
});

function installMockElectronApi(db: DBData, extras: Record<string, unknown> = {}) {
  const dbSubscribeUpdated = vi.fn(() => vi.fn());
  const dbUpdate = vi.fn(async (key: keyof DBData, value: unknown) => ({
    ...db,
    [key]: value,
  }));

  const api = {
    getDB: vi.fn(async () => db),
    dbRead: vi.fn(async () => db),
    dbGetAll: vi.fn(async () => db),
    dbUpdate,
    dbWrite: vi.fn(async (patch: Partial<DBData>) => ({ ...db, ...patch })),
    dbSubscribeUpdated,
    windowIsMaximized: vi.fn(async () => false),
    windowOnMaximizedChanged: vi.fn(() => vi.fn()),
    windowMinimize: vi.fn(),
    windowToggleMaximize: vi.fn(),
    windowClose: vi.fn(),
    focusOnSessionChanged: vi.fn(() => vi.fn()),
    focusGetSessionSnapshot: vi.fn(async () => null),
    externalAgentGetLeaseState: vi.fn(async () => getExternalAgentLeaseState()),
    externalAgentSubscribeLeaseState: vi.fn(() => vi.fn()),
    externalAgentListAuditBatches: vi.fn(async () => []),
    externalAgentReportDirtyState: vi.fn(async () => ({ ok: true })),
    startupGetReadiness: vi.fn(async () => ({ ready: true })),
    ...extras,
  };

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: api,
  });

  return { api, dbSubscribeUpdated, dbUpdate };
}

describe('Batch 2G — App Shell, Routing, Error Boundaries, Update & Focus Sync', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockMockFocusToggle.enabled = false;
    mockFocusFullscreenSetter.current = null;
    sessionStorage.setItem('splashShown', 'true');
    localStorage.clear();
    setExternalAgentLeaseState(createInitialExternalAgentLeaseState());
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    delete process.env.LIFEMANAGER_UPDATES_ENABLED;
  });

  describe('AUD-070: Titlebar, Global AI Float & Texture Overlay Layering', () => {
    it('defines aligned z-index layers in CSS and removes inline zIndex: 38 on titlebar', async () => {
      const indexCss = readWorkspaceFile('src/index.css');
      const shellCss = readWorkspaceFile('src/styles/shell.css');
      const overlayCss = readWorkspaceFile('src/styles/paper-overlays.css');

      expect(indexCss).toMatch(/\.app-texture-overlay\s*\{[^}]*z-index:\s*965\s*;/s);
      expect(indexCss).toMatch(/\.app-texture-overlay\s*\{[^}]*pointer-events:\s*none\s*;/s);
      expect(shellCss).toMatch(/\.lm-shell-titlebar[^{]*\{[^}]*z-index:\s*960\s*;/s);
      expect(overlayCss).toMatch(/\.lm-global-ai-float\.ant-float-btn\s*\{[^}]*z-index:\s*940\s*;/s);

      installMockElectronApi(createMinimalDB());
      const { default: App } = await import('./App');
      render(<App />);

      const titlebar = await screen.findByTestId('lm-shell-titlebar');
      expect(titlebar.style.zIndex).not.toBe('38');

      const aiFloat = await screen.findByTestId('global-ai-float-button');
      expect(aiFloat.style.zIndex).toBe('940');
    });
  });

  describe('AUD-071: SplashScreen & UserOptionsModal Portal + Splash Toast Deferral', () => {
    it('portals SectionErrorBoundary fallback to document.body when portalFallback is true', () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const Boom = (): React.ReactElement => {
        throw new Error('options boom');
      };

      const { container } = render(
        <div data-testid="local-wrapper">
          <SectionErrorBoundary portalFallback style={{ zIndex: 1300 }}>
            <Boom />
          </SectionErrorBoundary>
        </div>,
      );

      const fallback = screen.getByTestId('lm-error-boundary-fallback');
      expect(fallback.parentElement).toBe(document.body);
      expect(container.contains(fallback)).toBe(false);
      expect(fallback.style.zIndex).toBe('1300');
      consoleErrorSpy.mockRestore();
    });

    it('portals SplashScreen to document.body and defers non-urgent global toasts until splash exits', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      sessionStorage.removeItem('splashShown');
      installMockElectronApi(createMinimalDB());

      const { default: App } = await import('./App');
      const { container } = render(<App />);

      const splash = await waitFor(() => screen.getByTestId('lm-splash-screen'));
      expect(splash.parentElement).toBe(document.body);
      expect(container.contains(splash)).toBe(false);

      act(() => {
        showGlobalToast({ type: 'info', content: '开屏期间延后提示' });
      });
      expect(screen.queryByText('开屏期间延后提示')).toBeNull();

      await act(async () => {
        fireEvent.keyDown(window, { key: 'Escape' });
        await vi.advanceTimersByTimeAsync(2800);
      });

      await waitFor(() => {
        expect(screen.queryByTestId('lm-splash-screen')).toBeNull();
      });
      await waitFor(() => {
        expect(screen.getByText('开屏期间延后提示')).toBeInTheDocument();
      });
    });
  });

  describe('AUD-072 & AUD-183: Weekly Reflection Banner, External Lease, Narrow Stack & Fullscreen Guards', () => {
    it('aligns hasCoveringReflectionLetter with rolling 7-day window in isWeeklyReflectionDue', () => {
      const today = '2026-12-27';
      const schedule = { enabled: true, weekday: 'sunday' as const, lastPromptedDate: null };

      const overlappingLetter = {
        id: 'l-overlap',
        weekStart: '2026-12-14',
        weekEnd: '2026-12-21',
        createdAt: '2026-12-21T10:00:00Z',
        updatedAt: '2026-12-21T10:00:00Z',
      };
      expect(hasCoveringReflectionLetter(today, [overlappingLetter as never])).toBe(true);
      expect(isWeeklyReflectionDue(schedule, today, [overlappingLetter as never])).toBe(false);

      const deletedLetter = { ...overlappingLetter, deletedAt: '2026-12-22T00:00:00Z' };
      expect(hasCoveringReflectionLetter(today, [deletedLetter as never])).toBe(false);
      expect(isWeeklyReflectionDue(schedule, today, [deletedLetter as never])).toBe(true);
    });

    it('skips updateDeviceSettings while external lease is active, stacks both banners, hides on focus fullscreen, and blocks Ctrl+,', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date('2026-12-27T10:00:00')); // Sunday
      mockMockFocusToggle.enabled = true;

      const db = createMinimalDB({
        settings: {
          ai: {
            weeklyReflectionSchedule: {
              enabled: true,
              weekday: 'sunday',
              lastPromptedDate: null,
            },
          },
        } as unknown as DBData['settings'],
      });

      const { dbUpdate } = installMockElectronApi(db);
      setExternalAgentLeaseState({
        ...createInitialExternalAgentLeaseState(),
        mode: 'active_write_lease',
        leaseId: 'lease-1',
        clientId: 'claude',
        currentActionSummary: '整理任务',
      });

      const { default: App } = await import('./App');
      render(<App />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_500);
      });

      const banner = await screen.findByTestId('weekly-reflection-due-banner');
      const stack = banner.closest('.lm-top-banners-stack');
      expect(stack).not.toBeNull();
      expect(stack?.querySelector('.spectator-mode-banner-anchor')).not.toBeNull();
      expect(dbUpdate).not.toHaveBeenCalled();

      // Navigate to FocusTimer and enter fullscreen
      const focusNav = screen.getByText('专注时钟');
      fireEvent.click(focusNav);
      const enterFullscreenBtn = await screen.findByTestId('mock-enter-focus-fullscreen');
      fireEvent.click(enterFullscreenBtn);

      await waitFor(() => {
        expect(screen.queryByTestId('weekly-reflection-due-banner')).toBeNull();
      });

      // AUD-183: Ctrl+, does NOT open UserOptionsModal while in focus fullscreen
      fireEvent.keyDown(window, { key: ',', ctrlKey: true });
      expect(screen.queryByTestId('mock-user-options-modal')).toBeNull();

      // Exit fullscreen -> banner returns & Ctrl+, works
      fireEvent.click(screen.getByTestId('mock-exit-focus-fullscreen'));
      await screen.findByTestId('weekly-reflection-due-banner');
      fireEvent.keyDown(window, { key: ',', ctrlKey: true });
      expect(await screen.findByTestId('mock-user-options-modal')).toBeInTheDocument();
    });

    it('patches only lastPromptedDate when idle and routes reflection launch on page 11 without opening AI drawer', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date('2026-12-27T10:00:00'));

      const db = createMinimalDB({
        settings: {
          ai: {
            weeklyReflectionSchedule: {
              enabled: true,
              weekday: 'sunday',
              lastPromptedDate: null,
            },
          },
        } as unknown as DBData['settings'],
      });
      const { dbUpdate } = installMockElectronApi(db);

      const { default: App } = await import('./App');
      render(<App />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_500);
      });

      await screen.findByTestId('weekly-reflection-due-banner');
      await waitFor(() => {
        expect(dbUpdate).toHaveBeenCalled();
      });

      const settingsCall = dbUpdate.mock.calls.find(([k]) => k === 'settings');
      expect(settingsCall).toBeDefined();
      const settingsPatch = settingsCall?.[1] as {
        ai?: { weeklyReflectionSchedule?: Record<string, unknown> };
      };
      expect(settingsPatch?.ai?.weeklyReflectionSchedule).toEqual({
        lastPromptedDate: '2026-12-27',
      });

      // Switch to AI Workbench (page 11) and launch reflection
      fireEvent.click(screen.getByText('AI 助手'));
      await screen.findByTestId('mock-ai-assistant-workbench');

      fireEvent.click(screen.getByTestId('weekly-reflection-due-launch'));
      expect(document.querySelector('.ant-drawer-open')).toBeNull();
    });
  });

  describe('AUD-089: ErrorBoundary Retry Limit, Chunk Load Failure, GlobalOverlayScrollbars Isolation & main.tsx Error Listener', () => {
    it('promotes window reload after 2 failures within 10s while preserving secondary navigation', () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const reloadSpy = vi.fn();
      const onSecondary = vi.fn();
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...window.location, reload: reloadSpy },
      });

      let shouldThrow = true;
      const Flaky = () => {
        if (shouldThrow) throw new Error('render crash');
        return <div data-testid="recovered">OK</div>;
      };

      render(
        <ErrorBoundary
          secondaryActionLabel="返回每日总结"
          onSecondaryAction={onSecondary}
        >
          <Flaky />
        </ErrorBoundary>,
      );

      // 1st failure: in-place retry available
      const retryBtn = screen.getByRole('button', { name: '重新加载' });
      fireEvent.click(retryBtn);

      // 2nd failure within 10s: in-place retry disabled/removed, window reload promoted
      expect(screen.queryByRole('button', { name: '重新加载' })).toBeNull();
      const reloadBtn = screen.getByRole('button', { name: '刷新窗口' });
      fireEvent.click(reloadBtn);
      expect(reloadSpy).toHaveBeenCalledTimes(1);

      // Secondary action remains functional
      fireEvent.click(screen.getByRole('button', { name: '返回每日总结' }));
      expect(onSecondary).toHaveBeenCalledTimes(1);

      shouldThrow = false;
      consoleErrorSpy.mockRestore();
    });

    it('immediately promotes window reload on chunk-load errors without infinite retry', () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const ChunkBoom = (): React.ReactElement => {
        throw new Error('Failed to fetch dynamically imported module: /assets/Foo.js');
      };

      render(
        <ErrorBoundary>
          <ChunkBoom />
        </ErrorBoundary>,
      );

      expect(screen.queryByRole('button', { name: '重新加载' })).toBeNull();
      expect(screen.getByRole('button', { name: '刷新窗口' })).toBeInTheDocument();
      consoleErrorSpy.mockRestore();
    });

    it('does not trip the 2-in-10s limit when resetKey or resetKeys change on the same commit a child crashes for the 1st time', () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let shouldThrow = true;

      const ModalBody: React.FC<{ open: boolean }> = ({ open }) => {
        if (open && shouldThrow) {
          throw new Error('sync open crash');
        }
        return <div data-testid="recovered-open">{open ? 'open' : 'closed'}</div>;
      };

      const Harness: React.FC = () => {
        const [open, setOpen] = React.useState(false);
        return (
          <>
            <button type="button" onClick={() => setOpen(true)}>
              open-modal
            </button>
            <SectionErrorBoundary resetKeys={[open, 'profile']} title="设置面板暂时无法显示">
              <ModalBody open={open} />
            </SectionErrorBoundary>
          </>
        );
      };

      render(<Harness />);
      fireEvent.click(screen.getByRole('button', { name: 'open-modal' }));

      expect(screen.getByText('设置面板暂时无法显示')).toBeInTheDocument();
      const retryBtn = screen.getByRole('button', { name: '重新加载' });
      expect(screen.queryByRole('button', { name: '刷新窗口' })).toBeNull();

      shouldThrow = false;
      fireEvent.click(retryBtn);
      expect(screen.getByTestId('recovered-open')).toHaveTextContent('open');

      consoleErrorSpy.mockRestore();
    });

    it('keeps App mounted when GlobalOverlayScrollbars throws and verifies main.tsx registers window error listener', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      vi.resetModules();
      vi.doMock('./components/GlobalOverlayScrollbars', () => ({
        GlobalOverlayScrollbars: () => {
          throw new Error('overlay scrollbar crash');
        },
      }));
      installMockElectronApi(createMinimalDB());
      const { default: IsolatedApp } = await import('./App');
      render(<IsolatedApp />);

      expect(await screen.findByTestId('lm-shell-titlebar')).toBeInTheDocument();
      vi.doUnmock('./components/GlobalOverlayScrollbars');

      // Verify main.tsx registers window 'error' diagnostic listener
      const mainSource = readWorkspaceFile('src/main.tsx');
      expect(mainSource).toMatch(/window\.addEventListener\(\s*['"]error['"]/);

      consoleErrorSpy.mockRestore();
    });
  });

  describe('AUD-136: UpdateNotification State Machine, IPC Safety & Pill Placement', () => {
    it('rejects NaN progress, ignores post-error/ready progress, restores ready notification after fullscreen, guards missing IPC hooks, and anchors pill on left', async () => {
      process.env.LIFEMANAGER_UPDATES_ENABLED = 'true';
      vi.resetModules();

      let onAvailableCb: ((info: { version?: string }) => void) | undefined;
      let onProgressCb: ((progress: { percent?: number }) => void) | undefined;
      let onDownloadedCb: ((info: { version?: string }) => void) | undefined;
      let onErrorCb: ((err: unknown) => void) | undefined;

      installMockElectronApi(createMinimalDB(), {
        onUpdateAvailable: vi.fn((cb) => {
          onAvailableCb = cb;
          return vi.fn();
        }),
        onDownloadProgress: vi.fn((cb) => {
          onProgressCb = cb;
          return vi.fn();
        }),
        onUpdateDownloaded: vi.fn((cb) => {
          onDownloadedCb = cb;
          return vi.fn();
        }),
        onUpdateError: vi.fn((cb) => {
          onErrorCb = cb;
          return vi.fn();
        }),
      });

      vi.doMock('antd', async () => {
        const actual = await vi.importActual<typeof import('antd')>('antd');
        return {
          ...actual,
          App: {
            ...actual.App,
            useApp: () => ({
              notification: mockNotificationApi,
              message: { info: vi.fn(), error: vi.fn(), warning: vi.fn(), success: vi.fn() },
              modal: { info: vi.fn(), confirm: vi.fn() },
            }),
          },
        };
      });

      const { default: UpdateNotification } = await import('./components/UpdateNotification');
      mockNotificationApi.success.mockClear();
      mockNotificationApi.error.mockClear();

      const { rerender } = render(
        <AntdApp>
          <UpdateNotification isFocusFullscreen={false} />
        </AntdApp>,
      );

      act(() => {
        onAvailableCb?.({ version: '2.5.0' });
        onProgressCb?.({ percent: Number.NaN });
      });

      const pill = await screen.findByTestId('update-notification-pill');
      expect(pill.textContent).not.toContain('NaN');
      expect(pill.style.left).toContain('--lm-sidebar-width');
      expect(pill.style.right).toBe('');

      // Complete download
      act(() => {
        onDownloadedCb?.({ version: '2.5.0' });
      });
      expect(mockNotificationApi.success).toHaveBeenCalledTimes(1);

      // Post-ready progress packet must be ignored
      act(() => {
        onProgressCb?.({ percent: 42 });
      });
      expect(screen.getByTestId('update-notification-pill').textContent).toContain('已就绪');

      // Enter & exit fullscreen -> restores ready notification
      rerender(
        <AntdApp>
          <UpdateNotification isFocusFullscreen={true} />
        </AntdApp>,
      );
      expect(screen.queryByTestId('update-notification-pill')).toBeNull();

      rerender(
        <AntdApp>
          <UpdateNotification isFocusFullscreen={false} />
        </AntdApp>,
      );
      expect(mockNotificationApi.success).toHaveBeenCalledTimes(2);

      // Post-error progress packet must be ignored
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      act(() => {
        onErrorCb?.(new Error('network down'));
        onProgressCb?.({ percent: 55 });
      });
      expect(screen.queryByTestId('update-notification-pill')).toBeNull();
      consoleErrorSpy.mockRestore();

      // Missing optional IPC hooks do not throw
      cleanup();
      installMockElectronApi(createMinimalDB(), {
        onUpdateAvailable: undefined,
        onDownloadProgress: undefined,
        onUpdateDownloaded: undefined,
        onUpdateError: undefined,
      });
      expect(() =>
        render(
          <AntdApp>
            <UpdateNotification isFocusFullscreen={false} />
          </AntdApp>,
        ),
      ).not.toThrow();

      vi.doUnmock('antd');
    });
  });

  describe('AUD-177: FocusTimer & useFocusTargets Single DB_UPDATED_EVENT Subscription', () => {
    it('does not register redundant electronAPI.dbSubscribeUpdated listeners in FocusTimer or useFocusTargets', async () => {
      const db = createMinimalDB();
      const { dbSubscribeUpdated } = installMockElectronApi(db);
      const { getDB } = await import('./services/db');
      await getDB();
      dbSubscribeUpdated.mockClear();

      const { useFocusTargets } = await vi.importActual<typeof import('./pages/focus-timer/useFocusTargets')>(
        './pages/focus-timer/useFocusTargets',
      );
      const { default: RealFocusTimer } = await vi.importActual<typeof import('./pages/FocusTimer')>(
        './pages/FocusTimer',
      );

      const TargetsProbe: React.FC = () => {
        const res = useFocusTargets({
          selection: null,
          onSelectionChange: vi.fn(),
          onRequestStartSelection: vi.fn(),
          rejectExternalStartIfBusy: () => false,
          onOpenTaskDetail: vi.fn(),
        });
        return <div data-testid="targets-loaded">{String(res.state.dbLoaded)}</div>;
      };

      render(
        <AntdApp>
          <TargetsProbe />
          <RealFocusTimer />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('targets-loaded').textContent).toBe('true');
      });

      expect(dbSubscribeUpdated).not.toHaveBeenCalled();

      // Verify DB_UPDATED_EVENT still propagates cleanly
      act(() => {
        dispatchDBUpdated('tasks', []);
      });
    });
  });
});
