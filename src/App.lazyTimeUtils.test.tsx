import { act, render, screen } from '@testing-library/react';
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
  vi.doMock('./utils/timeUtils', () => {
    throw new Error('timeUtils should not be imported during initial App shell render');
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

describe('App titlebar date formatting bootstrap', () => {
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

  it('renders the initial shell without importing the full timeUtils module', async () => {
    mockAppDependencies();

    const { default: App } = await import('./App');

    render(<App />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(await screen.findByAltText('LifeManager Logo', {}, { timeout: 5000 })).toBeInTheDocument();
    expect((await screen.findAllByText('每日总结', {}, { timeout: 5000 })).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('周历面板', {}, { timeout: 5000 })).length).toBeGreaterThan(0);
  });
});
