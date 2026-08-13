import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockAppDependencies = () => {
  vi.doMock('./pages/DailySummary', () => ({
    default: () => <div data-testid="daily-summary-page">DailySummary</div>,
  }));
  vi.doMock('./pages/TaskManager', () => ({ default: () => <div>TaskManager</div> }));
  vi.doMock('./pages/FocusTimer', () => ({ default: () => <div>FocusTimer</div> }));
  vi.doMock('./pages/Statistics', () => ({ default: () => <div>Statistics</div> }));
  vi.doMock('./pages/HabitTracker', () => ({ default: () => <div>HabitTracker</div> }));
  vi.doMock('./pages/CountdownTimer', () => ({ default: () => <div>CountdownTimer</div> }));
  vi.doMock('./pages/Calendar', () => ({ default: () => <div>Calendar</div> }));
  vi.doMock('./pages/DietRecord', () => ({ default: () => <div>DietRecord</div> }));
  vi.doMock('./pages/Notes', () => ({ default: () => <div>Notes</div> }));
  vi.doMock('./pages/JournalLibrary', () => ({ default: () => <div>JournalLibrary</div> }));
  vi.doMock('./pages/ProjectCompanion', () => ({ default: () => <div>ProjectCompanion</div> }));
  vi.doMock('./components/SplashScreen', () => ({ default: () => null }));
  vi.doMock('./components/UserOptionsModal', () => ({ default: () => null }));
  vi.doMock('./components/UpdateNotification', () => ({ default: () => null }));
  vi.doMock('./components/TitlebarDate', () => ({ default: () => <div>TitlebarDate</div> }));
  vi.doMock('./services/taskScheduler', () => ({
    checkRecurringTasks: vi.fn().mockResolvedValue(undefined),
  }));
  vi.doMock('./services/db', () => {
    throw new Error('services/db should not be imported during initial App shell render');
  });
  vi.doMock('@hello-pangea/dnd', () => ({
    DragDropContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Droppable: ({ children }: { children: (provided: any) => React.ReactNode }) =>
      children({
        innerRef: vi.fn(),
        droppableProps: {},
        placeholder: null,
      }),
    Draggable: ({ children }: { children: (provided: any, snapshot: any) => React.ReactNode }) =>
      children(
        {
          innerRef: vi.fn(),
          draggableProps: { style: {} },
          dragHandleProps: {},
        },
        { isDragging: false },
      ),
  }));
};

describe('App settings snapshot bootstrap', () => {
  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn().mockResolvedValue({
        settings: {
          general: {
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
      getStartupThemeSnapshot: vi.fn(() => ({
        userTheme: 'sky',
        theme: 'sky',
        backgroundColor: '#F0FDF4',
        colorScheme: 'light',
      })),
    };
  });

  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    document.body.innerHTML = '';
    (window as typeof window & { electronAPI?: unknown }).electronAPI = undefined;
  });

  it('renders the initial shell without importing the full db service module', async () => {
    mockAppDependencies();

    const { default: App } = await import('./App');

    render(<App />);

    expect(await screen.findByTestId('daily-summary-page')).toBeInTheDocument();
    expect(screen.getAllByText('每日总结').length).toBeGreaterThan(0);
  });

  it('keeps the startup theme snapshot before the async settings read resolves', async () => {
    mockAppDependencies();

    (window as typeof window & { electronAPI?: Window['electronAPI'] }).electronAPI = {
      ...(window as typeof window & { electronAPI?: Window['electronAPI'] }).electronAPI,
      dbRead: vi.fn(() => new Promise(() => {})),
      getStartupThemeSnapshot: vi.fn(() => ({
        userTheme: 'sky',
        theme: 'sky',
        backgroundColor: '#F0FDF4',
        colorScheme: 'light',
      })),
    };

    const { default: App } = await import('./App');

    const view = render(<App />);

    expect(document.documentElement).toHaveAttribute('data-theme', 'sky');
    expect(document.body).toHaveAttribute('data-theme', 'sky');
    expect(document.documentElement.style.backgroundColor).toBe('rgb(240, 253, 244)');
    expect(document.body.style.backgroundColor).toBe('rgb(240, 253, 244)');

    expect(await screen.findByTestId('daily-summary-page')).toBeInTheDocument();
    view.unmount();
  });
});
