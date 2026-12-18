import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_UPDATED_EVENT } from './services/dbEvents';
import { resetRawDbSnapshotForTests } from './services/dbSnapshot';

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
const isWeeklyReflectionDueMock = vi.fn(() => false);
const markWeeklyReflectionPromptedMock = vi.fn((schedule: unknown) => schedule);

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
  default: ({ entryContext }: { entryContext?: unknown }) => {
    latestAIAssistantEntry = entryContext;
    return <div data-testid="ai-assistant-page">AIAssistant</div>;
  },
}));
vi.mock('./components/SplashScreen', () => ({ default: () => null }));
vi.mock('./components/UserOptionsModal', () => ({ default: () => null }));
vi.mock('./components/UpdateNotification', () => ({ default: () => null }));
vi.mock('./services/taskScheduler', () => ({ checkRecurringTasks: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./startup/startupPreload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./startup/startupPreload')>()),
  scheduleStartupPreload: vi.fn(() => () => undefined),
}));
vi.mock('./services/weeklyReflectionSchedule', () => ({
  isWeeklyReflectionDue: (...args: unknown[]) => isWeeklyReflectionDueMock(...args),
  markWeeklyReflectionPrompted: (...args: unknown[]) => markWeeklyReflectionPromptedMock(...args),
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
  let dbSubscribedCallback: ((payload: { key: any; value: any }) => void) | undefined;
  const dbUnsubscribeMock = vi.fn();

  beforeEach(() => {
    resetRawDbSnapshotForTests();
    statisticsConsumedCallbacks.length = 0;
    healthRecordContextTrigger = undefined;
    latestAIAssistantEntry = null;
    isWeeklyReflectionDueMock.mockReset().mockReturnValue(false);
    markWeeklyReflectionPromptedMock.mockReset().mockImplementation((s) => s);
    dbSubscribedCallback = undefined;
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
      dbSubscribeUpdated: vi.fn((cb) => {
        dbSubscribedCallback = cb;
        return dbUnsubscribeMock;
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
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    sessionStorage.clear();
    localStorage.clear();
  });

  it('FOC-02/SHELL-04/JNL-01: subscribes dbSubscribeUpdated, dispatches DB_UPDATED_EVENT, and unsubscribes on unmount', async () => {
    const dbListener = vi.fn();
    window.addEventListener(DB_UPDATED_EVENT, dbListener);

    const { unmount } = render(<App />);
    await screen.findByTestId('daily-summary-page');

    expect(dbSubscribedCallback).toBeTypeOf('function');
    act(() => {
      dbSubscribedCallback?.({ key: 'tasks', value: [{ id: 't1' }] });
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

  it('SLP-12 & NOTE-09: enforces transient scrollbar theme adaptability and print/export viewport unlock CSS', () => {
    const sharedCss = nodeFs.readFileSync('src/styles/paper-prototype-shared.css', 'utf8');
    const indexCss = nodeFs.readFileSync('src/index.css', 'utf8');

    expect(sharedCss).toContain('.scroll-hint-y:not(.transient-scrollbars)');
    expect(indexCss).toContain('--lm-scrollbar-thumb: var(--lm-paper-line-strong);');
    expect(indexCss).not.toContain('rgba(15, 23, 42, 0.34)');
    expect(indexCss).toContain('@media print');
    expect(indexCss).toContain('[data-testid="notes-export-root"]');
    expect(indexCss).toContain('overflow: visible !important;');
  });
});
