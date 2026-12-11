import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from './App';

let openPageListener: ((page: 'daily-summary' | 'focus-timer') => void) | undefined;

vi.mock('./pages/DailySummary', () => ({
  default: () => <div>DailySummary</div>,
}));

vi.mock('./pages/TaskManager', () => ({
  default: () => <div>TaskManager</div>,
}));

vi.mock('./pages/FocusTimer', () => ({
  default: () => <div data-testid="focus-paper-scene">FocusTimer</div>,
}));

vi.mock('./pages/Statistics', () => ({
  default: () => <div>Statistics</div>,
}));

vi.mock('./pages/HabitTracker', () => ({
  default: () => <div>HabitTracker</div>,
}));

vi.mock('./pages/CountdownTimer', () => ({
  default: () => <div>CountdownTimer</div>,
}));

vi.mock('./pages/Calendar', () => ({
  default: () => <div>Calendar</div>,
}));

vi.mock('./pages/DietRecord', () => ({
  default: () => <div>DietRecord</div>,
}));

vi.mock('./pages/Notes', () => ({
  default: () => <div>Notes</div>,
}));

vi.mock('./pages/ProjectCompanion', () => ({
  default: () => <div>ProjectCompanion</div>,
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

vi.mock('./services/taskScheduler', () => ({
  checkRecurringTasks: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  updateDB: vi.fn(async (_key: string, value: unknown) => value),
  getDB: vi.fn().mockResolvedValue({
    settings: {
      general: {
        theme: 'sunset',
      },
      interface: {
        showSplashScreen: false,
        closeAction: 'ask',
      },
    },
  }),
}));

vi.mock('@hello-pangea/dnd', () => ({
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

const advanceSharedGreenhouseTransition = async () => {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 900));
  });
};

describe('App notification navigation', () => {
  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
    openPageListener = undefined;
    (window as any).electronAPI = {
      dbRead: vi.fn(),
      dbWrite: vi.fn(),
      dbUpdate: vi.fn(),
      getPathForFile: vi.fn(),
      minimize: vi.fn(),
      toggleMaximize: vi.fn(),
      close: vi.fn(),
      checkForUpdates: vi.fn(),
      quitAndInstall: vi.fn(),
      onUpdateAvailable: vi.fn(() => () => {}),
      onUpdateDownloaded: vi.fn(() => () => {}),
      onUpdateError: vi.fn(() => () => {}),
      onMaximizedChange: vi.fn(() => () => {}),
      onZoomChanged: vi.fn(() => () => {}),
      onOpenPage: vi.fn((callback: (page: 'daily-summary' | 'focus-timer') => void) => {
        openPageListener = callback;
        return () => {};
      }),
    };
  });

  it('shows FocusTimer when the main process requests focus-timer navigation', async () => {
    render(<App />);

    expect(await screen.findByText('DailySummary')).toBeVisible();
    expect(screen.queryByText('FocusTimer')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(openPageListener).toBeDefined();
    });

    act(() => {
      openPageListener?.('focus-timer');
    });
    await advanceSharedGreenhouseTransition();

    // 纸面专注页不再走共享温室过渡，改为立即切换；无论命中 mock 还是真实专注页均校验 data-page-key="3" 与 focus-paper-scene。
    await waitFor(() => {
      expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '3');
      expect(screen.getByTestId('focus-paper-scene')).toBeVisible();
    }, { timeout: 8000 });
  });
});
