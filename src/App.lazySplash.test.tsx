import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

const mockAppDependencies = (showSplashScreen = true) => {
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
  vi.doMock('./components/UserOptionsModal', () => ({ default: () => null }));
  vi.doMock('./components/UpdateNotification', () => ({ default: () => null }));
  vi.doMock('./services/db', () => ({
    DB_UPDATED_EVENT: 'lifemanager:db-updated',
    getDB: vi.fn().mockResolvedValue({
      settings: {
        general: {
          theme: 'sunset',
        },
        interface: {
          showSplashScreen,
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
  }));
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

describe('App lazy splash loading', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    cleanup();
    vi.resetModules();
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    document.body.innerHTML = '';
    (window as unknown as { electronAPI?: unknown }).electronAPI = undefined;
  });

  it('does not import SplashScreen when the splash has already been shown in this session', async () => {
    sessionStorage.setItem('splashShown', 'true');
    mockAppDependencies(true);

    vi.doMock('./components/SplashScreen', () => {
      throw new Error('SplashScreen should not be imported after the session already showed it');
    });

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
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

    const { default: App } = await import('./App');

    render(<App />);

    expect(await screen.findByTestId('daily-summary-page', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('does not import SplashScreen when the startup snapshot disables splash', async () => {
    mockAppDependencies(true);

    vi.doMock('./components/SplashScreen', () => {
      throw new Error('SplashScreen should not be imported when the startup snapshot disabled it');
    });

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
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

    const { default: App } = await import('./App');

    render(<App />);

    expect(await screen.findByTestId('daily-summary-page', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('imports SplashScreen when the session has not shown it yet', async () => {
    mockAppDependencies(true);

    vi.doMock('./components/SplashScreen', () => ({
      default: () => <div data-testid="app-splash-screen">SplashScreen</div>,
    }));

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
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

    const { default: App } = await import('./App');

    render(<App />);

    expect(await screen.findByTestId('app-splash-screen', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('AUD-033: releases boot splash and enters the main app when lazy SplashScreen stalls > 2000ms', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockAppDependencies(true);

      const neverResolvingPromise = new Promise<{ default: React.ComponentType<any> }>(() => undefined);
      vi.doMock('./components/SplashScreen', () => {
        throw neverResolvingPromise;
      });

      const releaseBootSplash = vi.fn();
      vi.doMock('./startup/bootSplashBridge', () => ({
        releaseBootSplash,
      }));

      const markMounted = vi.fn();
      (window as unknown as { __lmMarkRendererMounted?: () => void }).__lmMarkRendererMounted = markMounted;

      (window as unknown as { electronAPI?: unknown }).electronAPI = {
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

      const { default: App } = await import('./App');
      const { act } = await import('@testing-library/react');
      render(<App />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });

      expect(releaseBootSplash).toHaveBeenCalled();
      expect(markMounted).toHaveBeenCalled();
      expect(sessionStorage.getItem('splashShown')).toBe('true');
      expect(await screen.findByTestId('daily-summary-page')).toBeInTheDocument();
    } finally {
      delete (window as unknown as { __lmMarkRendererMounted?: () => void }).__lmMarkRendererMounted;
      vi.useRealTimers();
    }
  });
});
