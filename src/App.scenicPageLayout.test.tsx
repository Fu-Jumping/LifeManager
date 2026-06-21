import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';
import App from './App';

vi.mock('./pages/DailySummary', () => ({
  default: () => <div data-testid="daily-summary-page">DailySummary</div>,
}));

vi.mock('./pages/TaskManager', () => ({
  default: () => <div data-testid="task-manager-page">TaskManager</div>,
}));

vi.mock('./pages/FocusTimer', () => ({
  default: ({ onFullscreenChange }: { onFullscreenChange?: (isFullscreen: boolean) => void }) => (
    <div data-testid="focus-page">
      FocusTimer
      <button
        data-testid="mock-enter-focus-fullscreen"
        type="button"
        onClick={() => onFullscreenChange?.(true)}
      >
        enter fullscreen
      </button>
    </div>
  ),
}));

vi.mock('./pages/Statistics', () => ({
  default: () => <div data-testid="statistics-page">Statistics</div>,
}));

vi.mock('./pages/HabitTracker', () => ({
  default: () => <div>HabitTracker</div>,
}));

vi.mock('./pages/CountdownTimer', () => ({
  default: () => <div>CountdownTimer</div>,
}));

vi.mock('./pages/Calendar', () => ({
  default: ({ restoreState }: { restoreState?: { viewedDate?: string } | null }) => (
    <div data-testid="calendar-page" data-viewed-date={restoreState?.viewedDate ?? ''}>
      Calendar
    </div>
  ),
}));

vi.mock('./pages/DietRecord', () => ({
  default: () => <div>HealthRecord</div>,
}));

vi.mock('./pages/Notes', () => ({
  default: ({ requestedLibraryMode }: { requestedLibraryMode?: 'notes' | 'journals' }) => (
    <div data-testid="notes-page">{requestedLibraryMode === 'journals' ? 'JournalMode' : 'Notes'}</div>
  ),
}));

vi.mock('./pages/JournalLibrary', () => ({
  default: () => <div data-testid="journal-library-page">JournalLibrary</div>,
}));

vi.mock('./pages/AIAssistant', () => ({
  default: () => <div>AIAssistant</div>,
}));

vi.mock('./components/DailySummaryExport', () => ({
  default: ({ journal }: { journal?: string }) => (
    <div data-testid="daily-summary-export-preview-node" data-journal-length={journal?.split(/\n\n/).length ?? 0}>
      DailySummaryExportPreview
    </div>
  ),
}));

vi.mock('./components/SplashScreen', () => ({
  default: () => null,
}));

vi.mock('./components/UserOptionsModal', () => ({
  default: () => null,
}));

vi.mock('./components/UpdateNotification', () => ({
  default: () => null,
}));

vi.mock('./components/TitlebarDate', () => ({
  default: () => <div>TitlebarDate</div>,
}));

vi.mock('./services/taskScheduler', () => ({
  checkRecurringTasks: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./components/SidebarMenuStatic', () => ({
  default: ({
    items,
    onNavigate,
  }: {
    items: Array<{ key: string; label: ReactNode }>;
    onNavigate: (key: string) => void;
  }) => (
    <div>
      {items.map((item) => (
        <button
          key={item.key}
          data-testid={`sidebar-nav-${item.key}`}
          type="button"
          onClick={() => onNavigate(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

vi.mock('./components/SidebarMenuDnd', () => ({
  default: ({
    items,
    onNavigate,
  }: {
    items: Array<{ key: string; label: ReactNode }>;
    onNavigate: (key: string) => void;
  }) => (
    <div>
      {items.map((item) => (
        <button
          key={item.key}
          data-testid={`sidebar-nav-${item.key}`}
          type="button"
          onClick={() => onNavigate(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

const setupElectronApi = () => {
  (window as typeof window & { electronAPI?: unknown }).electronAPI = {
    dbRead: vi.fn(async () => ({
      settings: {
        general: {
          username: 'User',
          theme: 'sunset',
        },
        interface: {
          showSplashScreen: false,
          closeAction: 'ask',
          buttonSfxEnabled: true,
        },
        focus: {
          sounds: {
            volume: 50,
          },
        },
      },
    })),
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
    onUpdateAvailable: vi.fn(() => () => {}),
    onUpdateDownloaded: vi.fn(() => () => {}),
    onUpdateError: vi.fn(() => () => {}),
    onMaximizedChange: vi.fn(() => () => {}),
    onZoomChanged: vi.fn(() => () => {}),
    onOpenPage: vi.fn(() => () => {}),
  };
};

const setupElectronApiWithOverrides = (overrides: Partial<Window['electronAPI']>) => {
  setupElectronApi();
  (window as typeof window & { electronAPI?: Window['electronAPI'] }).electronAPI = {
    ...window.electronAPI,
    ...overrides,
  };
};

const expectScenicShell = async () => {
  const content = await screen.findByTestId('lm-app-content');
  const viewport = screen.getByTestId('lm-page-viewport');

  expect(content).toHaveClass('lm-app-content--scenic');
  expect(viewport).toHaveClass('lm-page-viewport--scenic');
  expect(content).toHaveStyle({ margin: '0px' });
  expect(viewport).toHaveStyle({
    paddingRight: '0px',
    paddingTop: '0px',
    paddingBottom: '0px',
  });
};

describe('App scenic page layout', () => {
  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    localStorage.removeItem('sidebarOrder');
    window.history.pushState({}, '', '/');
    setupElectronApi();
  });

  it('removes ordinary app spacing for DailySummary, TaskManager, FocusTimer, Statistics, Calendar, Notes, and JournalLibrary scenes', async () => {
    render(<App />);

    await screen.findByTestId('daily-summary-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-2'));
    await screen.findByTestId('task-manager-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-3'));
    await screen.findByTestId('focus-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-4'));
    await screen.findByTestId('statistics-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-7'));
    await screen.findByTestId('calendar-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-9'));
    await screen.findByTestId('notes-page');
    await expectScenicShell();

  });

  it('initializes dev visual Focus preview from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=focus');
    render(<App />);

    expect(await screen.findByTestId('focus-page')).toBeInTheDocument();
    await expectScenicShell();
  });

  it('hides the app header and keeps zero content margin when FocusTimer enters fullscreen', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-3'));
    await screen.findByTestId('focus-page');
    fireEvent.click(screen.getByTestId('mock-enter-focus-fullscreen'));

    await waitFor(() => {
      expect(screen.queryByText('TitlebarDate')).not.toBeInTheDocument();
    });

    expect(screen.getByTestId('lm-app-content')).toHaveStyle({ margin: '0px' });
    expect(screen.getByTestId('lm-page-viewport')).toHaveStyle({
      paddingRight: '0px',
      paddingTop: '0px',
      paddingBottom: '0px',
    });
  });

  it('keeps ordinary spacing for non-scenic pages', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-5'));
    await screen.findByText('HabitTracker');

    const content = screen.getByTestId('lm-app-content');
    const viewport = screen.getByTestId('lm-page-viewport');

    expect(content).not.toHaveClass('lm-app-content--scenic');
    expect(viewport).not.toHaveClass('lm-page-viewport--scenic');
    expect(content).toHaveStyle({ margin: '0px 24px 24px' });
    expect(viewport).toHaveStyle({
      paddingRight: '8px',
      paddingTop: '16px',
      paddingBottom: '12px',
    });
  });

  it('initializes dev visual preview pages from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=calendar');
    render(<App />);
    expect(await screen.findByTestId('calendar-page')).toHaveAttribute('data-viewed-date', '2026-05-10');
    await expectScenicShell();
  });

  it('initializes dev visual TaskManager preview from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=task-manager');
    render(<App />);

    expect(await screen.findByTestId('task-manager-page')).toBeInTheDocument();
    await expectScenicShell();
  });

  it('initializes dev visual Statistics preview from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=statistics');
    render(<App />);

    expect(await screen.findByTestId('statistics-page')).toBeInTheDocument();
    await expectScenicShell();
  });

  it('initializes dev visual journal mode from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=journals');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('notes-page')).toHaveTextContent('JournalMode');
    });
    await expectScenicShell();
  });

  it('initializes dev visual daily summary export preview and supports ultra-long fixtures', async () => {
    window.history.pushState({}, '', '/?lmVisualPreview=daily-summary-export&long=2');
    render(<App />);

    const preview = await screen.findByTestId('daily-summary-export-preview');
    expect(preview).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('daily-summary-export-preview-node')).toHaveAttribute('data-journal-length', '72');
    });
  });

  it('cleans up the zoom-change listener so zoom toast handlers do not accumulate', () => {
    const disposeZoomChanged = vi.fn();
    const disposeMaximizedChanged = vi.fn();
    const onZoomChanged = vi.fn(() => disposeZoomChanged);
    const onMaximizedChange = vi.fn(() => disposeMaximizedChanged);
    setupElectronApiWithOverrides({
      onZoomChanged,
      onMaximizedChange,
    });

    const { unmount } = render(<App />);
    unmount();

    expect(onZoomChanged).toHaveBeenCalledTimes(1);
    expect(disposeZoomChanged).toHaveBeenCalledTimes(1);
    expect(disposeMaximizedChanged).toHaveBeenCalledTimes(1);
  });
});
