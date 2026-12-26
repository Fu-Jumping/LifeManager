import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message as antdMessage } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInitialExternalAgentLeaseState,
  resetExternalAgentLeaseStateForTests,
} from './services/externalAgentLeaseState';
import { registerGlobalToastHandler, showGlobalToast, type GlobalToastPayload } from './services/globalToast';
import { useTransientScrollbar } from './hooks/useTransientScrollbar';
import { DEFAULT_SETTINGS } from './shared/settings';
import type { BatchUndoRecord, ExternalAgentLeaseState } from './shared/externalAgentTypes';
import type { ElectronAPI } from './types/electronApi';
import type { StartupSnapshot } from './types';
import {
  safeSessionStorageGetItem,
  safeSessionStorageRemoveItem,
  safeSessionStorageSetItem,
} from './utils/storage';

const fs = process.getBuiltinModule('fs');
const path = process.getBuiltinModule('path');
const repoRoot = process.cwd();

vi.mock('./pages/DailySummary', () => ({
  default: () => <div data-testid="mock-daily-summary" />,
}));
vi.mock('./components/SplashScreen', () => ({
  default: ({ onFinish }: { onFinish?: () => void }) => (
    <div data-testid="mock-splash" onClick={onFinish} />
  ),
}));
vi.mock('./components/UserOptionsModal', () => ({
  default: () => null,
}));
vi.mock('./components/UpdateNotification', () => ({
  default: () => null,
}));
vi.mock('./components/GlobalOverlayScrollbars', () => ({
  GlobalOverlayScrollbars: () => null,
}));
vi.mock('./components/SidebarMenuDnd', () => ({
  default: () => <div data-testid="mock-sidebar-dnd" />,
}));
vi.mock('./services/settingsSnapshot', () => ({
  readSettingsSnapshot: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
}));
vi.mock('./services/focusCompletionReminder', () => ({
  subscribeFocusCompletionReminder: vi.fn(() => () => {}),
}));
vi.mock('./startup/startupPreload', () => ({
  scheduleStartupPreload: vi.fn(() => () => {}),
}));

import App from './App';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function buildCommittedBatch(
  batchId: string,
  summary: string,
  entryCount = 1,
): BatchUndoRecord {
  return {
    batchId,
    clientId: 'codex',
    scope: 'write_r1',
    status: 'committed',
    startedAt: '2026-12-26T10:00:00.000Z',
    committedAt: '2026-12-26T10:00:05.000Z',
    undoneAt: null,
    summary,
    snapshotDir: null,
    hasFullSnapshot: true,
    entries: Array.from({ length: entryCount }, (_, index) => ({
      seq: index + 1,
      toolName: 'task_create',
      riskLevel: 'R1',
      summary: `${summary}-${index + 1}`,
      executedAt: '2026-12-26T10:00:02.000Z',
    })),
    affectedCollections: ['tasks'],
    affectedPaths: [],
    undoAvailable: true,
  };
}

function createBaseElectronApi(overrides: Partial<ElectronAPI> = {}): ElectronAPI {
  return {
    dbRead: vi.fn().mockResolvedValue({ settings: DEFAULT_SETTINGS }),
    dbWrite: vi.fn().mockResolvedValue({ settings: DEFAULT_SETTINGS }),
    dbUpdate: vi.fn().mockResolvedValue({ settings: DEFAULT_SETTINGS }),
    dbSubscribeUpdated: vi.fn(() => () => {}),
    getStartupSnapshot: vi.fn(
      (): StartupSnapshot => ({
        showSplashScreen: false,
        userTheme: 'emerald',
        theme: 'emerald',
        backgroundColor: '#FBF9F6',
        colorScheme: 'light',
        colorMode: 'light',
        colorModePref: 'light',
      }),
    ),
    getPathForFile: vi.fn(() => ''),
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
    onMaximizedChange: vi.fn(() => () => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    onFullscreenChange: vi.fn(() => () => {}),
    onZoomChanged: vi.fn(() => () => {}),
    onFocusPersistError: vi.fn(() => () => {}),
    onOpenPage: vi.fn(() => () => {}),
    consumePendingOpenPage: vi.fn().mockResolvedValue(null),
    focusSessionGetSnapshot: vi.fn().mockResolvedValue(null),
    focusSessionSubscribe: vi.fn(() => () => {}),
    externalAgentGetLeaseState: vi.fn().mockResolvedValue(createInitialExternalAgentLeaseState()),
    externalAgentSubscribeLeaseState: vi.fn(() => () => {}),
    externalAgentSubscribeHubUpdated: vi.fn(() => () => {}),
    externalAgentListAuditBatches: vi.fn().mockResolvedValue([]),
    checkForUpdates: vi.fn().mockResolvedValue(null),
    quitAndInstall: vi.fn().mockResolvedValue(undefined),
    onUpdateAvailable: vi.fn(() => () => {}),
    onUpdateDownloaded: vi.fn(() => () => {}),
    onUpdateError: vi.fn(() => () => {}),
    ...overrides,
  };
}

describe('Batch 3E App Shell & Routing Regressions (AUD-222, AUD-285, AUD-292)', () => {
  const originalSessionStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
  const originalElectronApi = window.electronAPI;
  const activeToastDisposers: Array<() => void> = [];

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetExternalAgentLeaseStateForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    while (activeToastDisposers.length > 0) {
      activeToastDisposers.pop()?.();
    }
    if (originalSessionStorageDescriptor) {
      Object.defineProperty(window, 'sessionStorage', originalSessionStorageDescriptor);
    }
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(window, 'localStorage', originalLocalStorageDescriptor);
    }
    window.electronAPI = originalElectronApi;
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetExternalAgentLeaseStateForTests();
  });

  describe('AUD-222: safeSessionStorage helpers', () => {
    it('reads, writes, and removes sessionStorage values cleanly', () => {
      expect(safeSessionStorageGetItem('batch3e-key')).toBeNull();
      expect(safeSessionStorageSetItem('batch3e-key', 'ready')).toBe(true);
      expect(safeSessionStorageGetItem('batch3e-key')).toBe('ready');
      expect(safeSessionStorageRemoveItem('batch3e-key')).toBe(true);
      expect(safeSessionStorageGetItem('batch3e-key')).toBeNull();
    });

    it('swallows SecurityError / QuotaExceededError and warns without throwing', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const securityError = new DOMException('Blocked', 'SecurityError');
      const quotaError = new DOMException('Full', 'QuotaExceededError');

      Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        value: {
          length: 0,
          clear: () => {},
          key: () => null,
          getItem: () => {
            throw securityError;
          },
          setItem: () => {
            throw quotaError;
          },
          removeItem: () => {
            throw securityError;
          },
        } satisfies Storage,
      });

      expect(safeSessionStorageGetItem('k')).toBeNull();
      expect(safeSessionStorageSetItem('k', 'v')).toBe(false);
      expect(safeSessionStorageRemoveItem('k')).toBe(false);
      expect(warnSpy).toHaveBeenCalledTimes(3);
    });

    it('survives throwing window.sessionStorage getter', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        get() {
          throw new DOMException('Disabled', 'SecurityError');
        },
      });

      expect(safeSessionStorageGetItem('k')).toBeNull();
      expect(safeSessionStorageSetItem('k', 'v')).toBe(false);
      expect(safeSessionStorageRemoveItem('k')).toBe(false);
      expect(warnSpy).toHaveBeenCalledTimes(3);
    });
  });

  describe('AUD-222: globalToast pre-mount queue & FIFO flush', () => {
    it('queues pre-mount toasts without calling static message.open and flushes in FIFO order', () => {
      const staticOpenSpy = vi.spyOn(antdMessage, 'open').mockImplementation(() => (() => {}) as never);
      const received: GlobalToastPayload[] = [];

      showGlobalToast({ type: 'info', content: 'first' });
      showGlobalToast({ type: 'success', content: 'second' });
      expect(staticOpenSpy).not.toHaveBeenCalled();

      const dispose = registerGlobalToastHandler((payload) => {
        received.push(payload);
      });
      activeToastDisposers.push(dispose);

      expect(received.map((item) => item.content)).toEqual(['first', 'second']);
      expect(staticOpenSpy).not.toHaveBeenCalled();

      showGlobalToast({ type: 'warning', content: 'third' });
      expect(received.map((item) => item.content)).toEqual(['first', 'second', 'third']);
    });

    it('deduplicates same-key items and caps pre-mount queue at 10 entries', () => {
      const received: GlobalToastPayload[] = [];

      showGlobalToast({ key: 'dup', content: 'old-dup' });
      showGlobalToast({ key: 'keep', content: 'middle' });
      showGlobalToast({ key: 'dup', content: 'new-dup' });

      for (let i = 1; i <= 10; i += 1) {
        showGlobalToast({ content: `overflow-${i}` });
      }

      const dispose = registerGlobalToastHandler((payload) => {
        received.push(payload);
      });
      activeToastDisposers.push(dispose);

      expect(received).toHaveLength(10);
      expect(received.map((item) => item.content)).toEqual([
        'overflow-1',
        'overflow-2',
        'overflow-3',
        'overflow-4',
        'overflow-5',
        'overflow-6',
        'overflow-7',
        'overflow-8',
        'overflow-9',
        'overflow-10',
      ]);
    });

    it('replaces older queued payload with same key at queue tail when under limit', () => {
      const received: GlobalToastPayload[] = [];

      showGlobalToast({ key: 'alpha', content: 'alpha-1' });
      showGlobalToast({ key: 'beta', content: 'beta-1' });
      showGlobalToast({ key: 'alpha', content: 'alpha-2' });

      const dispose = registerGlobalToastHandler((payload) => {
        received.push(payload);
      });
      activeToastDisposers.push(dispose);

      expect(received.map((item) => item.content)).toEqual(['beta-1', 'alpha-2']);
    });

    it('does not let a stale disposer clear a newer registered handler', () => {
      const firstCalls: string[] = [];
      const secondCalls: string[] = [];

      const disposeFirst = registerGlobalToastHandler((payload) => {
        firstCalls.push(payload.content);
      });
      const disposeSecond = registerGlobalToastHandler((payload) => {
        secondCalls.push(payload.content);
      });
      activeToastDisposers.push(disposeSecond);

      disposeFirst();
      showGlobalToast({ content: 'still-routed' });

      expect(firstCalls).toEqual([]);
      expect(secondCalls).toEqual(['still-routed']);
    });
  });

  describe('AUD-222: useTransientScrollbar stateless no-op', () => {
    it('keeps transient-scrollbars class without timers, is-scrolling, or extra re-renders', () => {
      const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
      const seenCallbacks: Array<{
        handleScroll: unknown;
        showScrollbar: unknown;
      }> = [];

      const ScrollProbe: React.FC<{ tick: number }> = ({ tick }) => {
        const { handleScroll, scrollbarClassName, showScrollbar } = useTransientScrollbar(12345);
        seenCallbacks.push({ handleScroll, showScrollbar });
        return (
          <div>
            <div
              data-testid="scroll-probe"
              data-tick={tick}
              className={scrollbarClassName}
              onScroll={handleScroll}
            />
            <button type="button" onClick={showScrollbar}>
              trigger
            </button>
          </div>
        );
      };

      const { rerender } = render(<ScrollProbe tick={1} />);
      const probe = screen.getByTestId('scroll-probe');
      expect(probe).toHaveClass('transient-scrollbars');
      expect(probe).not.toHaveClass('is-scrolling');
      expect(seenCallbacks).toHaveLength(1);

      setTimeoutSpy.mockClear();
      fireEvent.scroll(probe);
      fireEvent.click(screen.getByRole('button', { name: 'trigger' }));

      expect(probe).toHaveClass('transient-scrollbars');
      expect(probe).not.toHaveClass('is-scrolling');
      expect(seenCallbacks).toHaveLength(1);
      expect(setTimeoutSpy).not.toHaveBeenCalledWith(expect.any(Function), 12345);

      rerender(<ScrollProbe tick={2} />);
      expect(seenCallbacks).toHaveLength(2);
      expect(seenCallbacks[1].handleScroll).toBe(seenCallbacks[0].handleScroll);
      expect(seenCallbacks[1].showScrollbar).toBe(seenCallbacks[0].showScrollbar);
    });
  });

  describe('AUD-222, AUD-285 & AUD-292: App shell resilience, receipt ordering & maximize sync', () => {
    it('clears corrupted sidebarOrder JSON on mount and avoids bare storage calls in App.tsx', () => {
      window.localStorage.setItem('sidebarOrder', '{corrupted-json');
      window.electronAPI = createBaseElectronApi();

      render(<App />);

      expect(screen.getByTestId('lm-app-shell')).toBeInTheDocument();
      expect(window.localStorage.getItem('sidebarOrder')).toBeNull();

      const appSource = fs.readFileSync(path.join(repoRoot, 'src/App.tsx'), 'utf8');
      expect(appSource).not.toMatch(/\blocalStorage\.(getItem|setItem|removeItem)\b/);
      expect(appSource).not.toMatch(/\bsessionStorage\.(getItem|setItem|removeItem)\b/);
    });

    it('survives throwing localStorage/sessionStorage during App mount', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const securityError = new DOMException('Blocked', 'SecurityError');
      const throwingStorage: Storage = {
        length: 0,
        clear: () => {},
        key: () => null,
        getItem: () => {
          throw securityError;
        },
        setItem: () => {
          throw securityError;
        },
        removeItem: () => {
          throw securityError;
        },
      };
      Object.defineProperty(window, 'localStorage', { configurable: true, value: throwingStorage });
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: throwingStorage });
      window.electronAPI = createBaseElectronApi();

      expect(() => render(<App />)).not.toThrow();
      expect(screen.getByTestId('lm-app-shell')).toBeInTheDocument();
    });

    it('omits dead lm-app-shell--maximized class, uses 100dvh, and syncs initial isMaximized()', async () => {
      window.electronAPI = createBaseElectronApi({
        isMaximized: vi.fn().mockResolvedValue(true),
      });

      render(<App />);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: '向下还原' })).toBeInTheDocument();
      });

      const shell = screen.getByTestId('lm-app-shell');
      expect(shell).not.toHaveClass('lm-app-shell--maximized');
      expect(shell.style.height).toBe('100dvh');
    });

    it('ignores stale initial isMaximized() resolution after a live onMaximizedChange push arrives', async () => {
      let pushMaximized: ((isMax: boolean) => void) | null = null;
      const deferredMax = createDeferred<boolean>();

      window.electronAPI = createBaseElectronApi({
        isMaximized: vi.fn(() => deferredMax.promise),
        onMaximizedChange: vi.fn((callback) => {
          pushMaximized = callback;
          return () => {
            pushMaximized = null;
          };
        }),
      });

      render(<App />);
      expect(screen.getByRole('button', { name: '最大化' })).toBeInTheDocument();

      act(() => {
        pushMaximized?.(false);
      });

      await act(async () => {
        deferredMax.resolve(true);
        await deferredMax.promise;
      });

      expect(screen.getByRole('button', { name: '最大化' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '向下还原' })).not.toBeInTheDocument();
    });

    it('cancels stale completion receipt lookups via monotonic receiptSeq', async () => {
      let leaseListener: ((state: ExternalAgentLeaseState) => void) | null = null;
      const deferredA = createDeferred<BatchUndoRecord[]>();
      const deferredB = createDeferred<BatchUndoRecord[]>();
      let listCallCount = 0;

      window.electronAPI = createBaseElectronApi({
        externalAgentSubscribeLeaseState: vi.fn((listener) => {
          leaseListener = listener;
          return () => {
            leaseListener = null;
          };
        }),
        externalAgentListAuditBatches: vi.fn(() => {
          listCallCount += 1;
          return listCallCount === 1 ? deferredA.promise : deferredB.promise;
        }),
      });

      render(<App />);
      await waitFor(() => {
        expect(leaseListener).not.toBeNull();
      });

      const baseIdle = createInitialExternalAgentLeaseState();

      // Batch A active -> idle (starts in-flight lookup A)
      act(() => {
        leaseListener?.({
          ...baseIdle,
          mode: 'active_write_lease',
          leaseId: 'lease-a',
          batchId: 'batch-a',
          clientId: 'codex',
          currentActionSummary: '批次 A',
        });
      });
      act(() => {
        leaseListener?.(baseIdle);
      });

      // Batch B active -> idle (supersedes A with receiptSeq)
      act(() => {
        leaseListener?.({
          ...baseIdle,
          mode: 'active_write_lease',
          leaseId: 'lease-b',
          batchId: 'batch-b',
          clientId: 'codex',
          currentActionSummary: '批次 B',
        });
      });
      act(() => {
        leaseListener?.(baseIdle);
      });

      await act(async () => {
        deferredB.resolve([buildCommittedBatch('batch-b', '批次 B 完成', 2)]);
        await deferredB.promise;
      });

      expect(screen.getByTestId('spectator-banner-summary')).toHaveTextContent('批次 B 完成');
      expect(screen.getByTestId('spectator-banner-mutated-count')).toHaveTextContent('已改 2 条');

      await act(async () => {
        deferredA.resolve([buildCommittedBatch('batch-a', '过期批次 A', 1)]);
        await deferredA.promise;
      });

      expect(screen.getByTestId('spectator-banner-summary')).toHaveTextContent('批次 B 完成');
      expect(screen.queryByText('过期批次 A')).not.toBeInTheDocument();
    });

    it('wires window-control:is-maximized and did-finish-load window-maximized-state in Electron IPC', () => {
      const mainSource = fs.readFileSync(path.join(repoRoot, 'electron/main.ts'), 'utf8');
      const preloadSource = fs.readFileSync(path.join(repoRoot, 'electron/preload.ts'), 'utf8');
      const apiTypesSource = fs.readFileSync(path.join(repoRoot, 'src/types/electronApi.ts'), 'utf8');

      expect(mainSource).toContain("ipcMain.handle('window-control:is-maximized'");
      expect(mainSource).toMatch(/did-finish-load[\s\S]*?window-maximized-state/);
      expect(preloadSource).toContain("ipcRenderer.invoke('window-control:is-maximized')");
      expect(apiTypesSource).toMatch(/isMaximized\??:\s*\(\)\s*=>\s*Promise<boolean>/);
    });
  });
});
