import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { act, useState, type ReactNode } from 'react';
import App from './App';

const advanceSharedGreenhouseTransition = async () => {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 900));
  });
};

type MockLaunchRequest = {
  source: string;
  currentPage: string;
  sourceLabel: string;
  description: string;
  initialIntent?: string;
  suggestedInput?: string;
  contextSummary?: string;
  activeDate?: string;
  sourceState?: unknown;
};

vi.mock('./pages/DailySummary', () => ({
  default: ({
    onOpenAIAssistant,
    restoreState,
  }: {
    onOpenAIAssistant?: (request: MockLaunchRequest) => void;
    restoreState?: { activeDate: string } | null;
  }) => (
    <div>
      <div>DailySummary</div>
      <div data-testid="daily-summary-restore-active-date">{restoreState?.activeDate ?? 'none'}</div>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'daily-summary',
          currentPage: 'daily-summary',
          sourceLabel: 'Daily Summary',
          description: 'Capture daily summary context',
          suggestedInput: 'daily summary seed',
          contextSummary: 'active date: 2026-04-18',
          activeDate: '2026-04-18',
          sourceState: {
            activeDate: '2026-04-18',
          },
        })}
      >
        DailySummary AI Capture
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'daily-summary',
          currentPage: 'daily-summary',
          sourceLabel: 'Daily Summary',
          description: 'Wrap up daily summary context',
          suggestedInput: 'daily summary wrap up seed',
          contextSummary: 'active date: 2026-04-18; entry: wrap-up',
          activeDate: '2026-04-18',
          sourceState: {
            activeDate: '2026-04-18',
          },
        })}
      >
        DailySummary AI Wrap
      </button>
    </div>
  ),
}));

vi.mock('./pages/TaskManager', () => ({
  default: ({
    onOpenAIAssistant,
    restoreState,
  }: {
    onOpenAIAssistant?: (request: MockLaunchRequest) => void;
    restoreState?: { activeView: string; activeDate: string } | null;
  }) => (
    <div>
      <div>TaskManager</div>
      <div data-testid="task-manager-restore-view">{restoreState?.activeView ?? 'none'}</div>
      <div data-testid="task-manager-restore-date">{restoreState?.activeDate ?? 'none'}</div>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'task-manager',
          currentPage: 'task-manager',
          sourceLabel: 'Task Manager',
          description: 'Capture task manager context',
          suggestedInput: 'task manager seed',
          contextSummary: 'view: table',
          sourceState: {
            activeView: 'table',
            activeDate: '2026-04-18',
          },
        })}
      >
        TaskManager AI Capture
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'task-manager',
          currentPage: 'task-manager',
          sourceLabel: 'Task Manager',
          description: 'Capture overdue task manager context',
          suggestedInput: 'task manager overdue seed',
          contextSummary: 'view: table; entry: overdue',
          sourceState: {
            activeView: 'table',
            activeDate: '2026-04-18',
          },
        })}
      >
        TaskManager AI Overdue
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'task-manager',
          currentPage: 'task-manager',
          sourceLabel: 'Task Manager',
          description: 'Capture study task manager context',
          suggestedInput: 'task manager study seed',
          contextSummary: 'view: table; entry: study',
          sourceState: {
            activeView: 'table',
            activeDate: '2026-04-18',
          },
        })}
      >
        TaskManager AI Study
      </button>
    </div>
  ),
}));

vi.mock('./pages/FocusTimer', () => ({
  default: () => <div>FocusTimer</div>,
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
  default: ({
    onOpenAIAssistant,
    restoreState,
  }: {
    onOpenAIAssistant?: (request: MockLaunchRequest) => void;
    restoreState?: { viewedDate: string } | null;
  }) => (
    <div>
      <div>Calendar</div>
      <div data-testid="calendar-restore-viewed-date">{restoreState?.viewedDate ?? 'none'}</div>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'calendar',
          currentPage: 'calendar',
          sourceLabel: 'Calendar',
          description: 'Capture calendar weekly context',
          suggestedInput: 'calendar seed',
          activeDate: '2026-04-13',
          contextSummary: 'week: 2026-04-13 to 2026-04-19',
          sourceState: {
            viewedDate: '2026-04-13',
          },
        })}
      >
        Calendar AI Weekly
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'calendar',
          currentPage: 'calendar',
          sourceLabel: 'Calendar',
          description: 'Capture calendar coach context',
          initialIntent: 'coach',
          suggestedInput: 'calendar coach seed',
          activeDate: '2026-04-13',
          contextSummary: 'week: 2026-04-13 to 2026-04-19; entry: coach',
          sourceState: {
            viewedDate: '2026-04-13',
          },
        })}
      >
        Calendar AI Coach
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'weekly-review',
          currentPage: 'weekly-review',
          sourceLabel: 'Weekly Review',
          description: 'Capture weekly review context',
          suggestedInput: 'weekly review seed',
          activeDate: '2026-04-13',
          contextSummary: 'reviewed week start: 2026-04-13',
          sourceState: {
            weekStartDate: '2026-04-13',
          },
        })}
      >
        WeeklyReview AI Entry
      </button>
    </div>
  ),
}));

vi.mock('./pages/DietRecord', () => {
  const MockDietRecord = ({
    onOpenAIAssistant,
    restoreState,
    onAIContextStateChange,
  }: {
    onOpenAIAssistant?: (request: MockLaunchRequest) => void;
    restoreState?: { selectedDate: string; activeSection?: 'sleep' | 'diet' } | null;
    onAIContextStateChange?: (state: { selectedDate: string; activeSection: 'sleep' | 'diet' }) => void;
  }) => {
    const [contextState, setContextState] = useState({
      selectedDate: restoreState?.selectedDate ?? '2026-04-19',
      activeSection: restoreState?.activeSection ?? 'diet',
    });
    const publishContextState = (nextState: { selectedDate: string; activeSection: 'sleep' | 'diet' }) => {
      setContextState(nextState);
      onAIContextStateChange?.(nextState);
    };
    const openHealthRecordAssistant = (intent: 'parse' | 'recall') => {
      onOpenAIAssistant?.({
        source: 'health-record',
        currentPage: 'health-record',
        sourceLabel: 'Health Record',
        description: `Capture health record ${intent} context`,
        initialIntent: intent,
        suggestedInput: `health record ${intent} seed for ${contextState.selectedDate}`,
        contextSummary: `selected date: ${contextState.selectedDate}; section: ${contextState.activeSection}; entry: ${intent}`,
        activeDate: contextState.selectedDate,
        sourceState: contextState,
      });
    };

    return (
      <div>
        <div>HealthRecord</div>
        <div data-testid="diet-record-restore-selected-date">{restoreState?.selectedDate ?? 'none'}</div>
        <div data-testid="diet-record-restore-active-section">{restoreState?.activeSection ?? 'none'}</div>
        <button
          type="button"
          onClick={() => publishContextState({
            selectedDate: '2026-04-21',
            activeSection: 'sleep',
          })}
        >
          HealthRecord Set Sleep Context
        </button>
        <button type="button" onClick={() => openHealthRecordAssistant('parse')}>
          HealthRecord AI Parse
        </button>
        <button type="button" onClick={() => openHealthRecordAssistant('recall')}>
          HealthRecord AI Recall
        </button>
      </div>
    );
  };

  return {
    default: MockDietRecord,
  };
});

vi.mock('./pages/Notes', () => ({
  default: () => <div>Notes</div>,
}));

vi.mock('./pages/JournalLibrary', () => ({
  default: () => <div>JournalLibrary</div>,
}));

vi.mock('./pages/ProjectCompanion', () => ({
  default: () => <div>ProjectCompanion</div>,
}));

vi.mock('./pages/AIAssistant', () => ({
  default: ({
    entryContext,
    onOpenSettings,
    onReturnToSource,
  }: {
    entryContext?: {
      sourceLabel?: string;
      description?: string;
      initialIntent?: string;
      suggestedInput?: string;
      contextSummary?: string;
      currentPage?: string;
      activeDate?: string;
      sourceState?: unknown;
    } | null;
    onOpenSettings?: () => void;
    onReturnToSource?: (entryContext?: {
      currentPage?: string;
      sourceState?: unknown;
    } | null) => void;
  }) => (
    <div data-testid="mock-ai-assistant-page">
      <div>AIAssistantPage</div>
      <div data-testid="ai-entry-source">{entryContext?.sourceLabel ?? 'none'}</div>
      <div data-testid="ai-entry-description">{entryContext?.description ?? 'none'}</div>
      <div data-testid="ai-entry-intent">{entryContext?.initialIntent ?? 'none'}</div>
      <div data-testid="ai-entry-input">{entryContext?.suggestedInput ?? 'none'}</div>
      <div data-testid="ai-entry-summary">{entryContext?.contextSummary ?? 'none'}</div>
      <div data-testid="ai-entry-active-date">{entryContext?.activeDate ?? 'none'}</div>
      <div data-testid="ai-entry-source-state">{JSON.stringify(entryContext?.sourceState ?? null)}</div>
      <button type="button" onClick={() => onOpenSettings?.()}>
        Open AI Settings
      </button>
      <button type="button" onClick={() => onReturnToSource?.(entryContext)}>
        Return To Source
      </button>
    </div>
  ),
}));

vi.mock('./components/SplashScreen', () => ({
  default: () => null,
}));

vi.mock('./components/UserOptionsModal', () => ({
  default: ({
    visible,
    initialTab,
    onClose,
  }: {
    visible?: boolean;
    initialTab?: string;
    onClose?: () => void;
  }) => (
    visible ? (
      <div data-testid="user-options-modal">
        <div>{initialTab ?? 'profile'}</div>
        <button type="button" onClick={() => onClose?.()}>
          Close User Options
        </button>
      </div>
    ) : null
  ),
}));

vi.mock('./components/UpdateNotification', () => ({
  default: () => null,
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

describe('App AI assistant navigation', () => {
  const findPageAction = (name: string) =>
    screen.findByRole('button', { name }, { timeout: 10000 });

  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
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
  });

  it('opens the dedicated AI assistant page from the sidebar', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-11'));
    // AI 页已加入共享温室背景集合：从每日总结切换有约 900ms 的背景过渡，等待页面挂载。
    await advanceSharedGreenhouseTransition();

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('每日总结');
  });

  it('passes daily-summary scene context and sourceState into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await findPageAction('DailySummary AI Capture'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('Daily Summary');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('daily summary seed');
    expect(screen.getByTestId('ai-entry-active-date')).toHaveTextContent('2026-04-18');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"activeDate":"2026-04-18"');
  });

  it('passes daily-summary wrap-up context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await findPageAction('DailySummary AI Wrap'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('daily summary wrap up seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('entry: wrap-up');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"activeDate":"2026-04-18"');
  });

  it('passes task-manager scene context and sourceState into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-2'));
    fireEvent.click(await findPageAction('TaskManager AI Capture'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('Task Manager');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('task manager seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('view: table');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"activeView":"table"');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"activeDate":"2026-04-18"');
  });

  it('passes task-manager overdue context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-2'));
    fireEvent.click(await findPageAction('TaskManager AI Overdue'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('task manager overdue seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('entry: overdue');
  });

  it('passes calendar scene context and sourceState into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-7'));
    fireEvent.click(await findPageAction('Calendar AI Weekly'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('Calendar');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('calendar seed');
    expect(screen.getByTestId('ai-entry-active-date')).toHaveTextContent('2026-04-13');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"viewedDate":"2026-04-13"');
  });

  it('passes calendar coach context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-7'));
    fireEvent.click(await findPageAction('Calendar AI Coach'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-intent')).toHaveTextContent('coach');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('calendar coach seed');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"viewedDate":"2026-04-13"');
  });

  it('passes weekly-review scene context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-7'));
    fireEvent.click(await findPageAction('WeeklyReview AI Entry'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('Weekly Review');
    expect(screen.getByTestId('ai-entry-active-date')).toHaveTextContent('2026-04-13');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"weekStartDate":"2026-04-13"');
  });

  it('passes health-record recall context and sourceState into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-8'));
    fireEvent.click(await findPageAction('HealthRecord AI Recall'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('Health Record');
    expect(screen.getByTestId('ai-entry-intent')).toHaveTextContent('recall');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('health record recall seed');
    expect(screen.getByTestId('ai-entry-active-date')).toHaveTextContent('2026-04-19');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"selectedDate":"2026-04-19"');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"activeSection":"diet"');
  });

  it('opens user options directly on the AI settings tab from the AI assistant page', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-11'));
    fireEvent.click(await findPageAction('Open AI Settings'));

    expect(await screen.findByTestId('user-options-modal')).toHaveTextContent('ai');
  });

  it('closes the AI drawer before opening settings and preserves the current AI session context', async () => {
    render(<App />);

    fireEvent.click(await findPageAction('DailySummary AI Capture'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('daily summary seed');

    expect(screen.queryByTestId('ai-drawer-settings-button')).toBeNull();
    fireEvent.click(await findPageAction('Open AI Settings'));

    expect(await screen.findByTestId('user-options-modal')).toHaveTextContent('ai');
    await waitFor(() => {
      const page = screen.queryByTestId('mock-ai-assistant-page');
      if (page) {
        expect(page).not.toBeVisible();
      } else {
        expect(page).toBeNull();
      }
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close User Options' }));

    await waitFor(() => {
      expect(screen.queryByTestId('user-options-modal')).not.toBeInTheDocument();
    });
    const pageAfterSettings = screen.queryByTestId('mock-ai-assistant-page');
    if (pageAfterSettings) {
      expect(pageAfterSettings).not.toBeVisible();
    } else {
      expect(pageAfterSettings).toBeNull();
    }

    fireEvent.click(await findPageAction('DailySummary AI Wrap'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('daily summary wrap up seed');

    fireEvent.click(screen.getByTestId('ai-drawer-close-button'));

    await waitFor(() => {
      const pageAfterClose = screen.queryByTestId('mock-ai-assistant-page');
      if (pageAfterClose) {
        expect(pageAfterClose).not.toBeVisible();
      } else {
        expect(pageAfterClose).toBeNull();
      }
    });

    fireEvent.click(await findPageAction('DailySummary AI Capture'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('daily summary seed');
    expect(screen.queryByTestId('user-options-modal')).not.toBeInTheDocument();
  });

  it('returns from the AI assistant back to the originating business page', async () => {
    render(<App />);

    fireEvent.click(await findPageAction('DailySummary AI Capture'));
    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Return To Source' }));

    await waitFor(() => {
      expect(screen.getByTestId('daily-summary-restore-active-date')).toHaveTextContent('2026-04-18');
    });
  });

  it('returns from the AI assistant back to the health-record page', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-8'));
    fireEvent.click(await findPageAction('HealthRecord AI Parse'));
    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Return To Source' }));

    await waitFor(() => {
      expect(screen.getByTestId('diet-record-restore-selected-date')).toHaveTextContent('2026-04-19');
      expect(screen.getByTestId('diet-record-restore-active-section')).toHaveTextContent('diet');
    });
  });

  it('uses the live health-record context from the contextual AI entry', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-8'));
    fireEvent.click(await findPageAction('HealthRecord Set Sleep Context'));
    fireEvent.click(await findPageAction('HealthRecord AI Recall'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('Health Record');
    expect(screen.getByTestId('ai-entry-intent')).toHaveTextContent('recall');
    expect(screen.getByTestId('ai-entry-active-date')).toHaveTextContent('2026-04-21');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('2026-04-21');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('section: sleep');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"selectedDate":"2026-04-21"');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"activeSection":"sleep"');
  });

  it('uses a coach-friendly calendar prompt from the contextual AI entry', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-7'));
    expect(screen.queryByTestId('global-ai-float-button')).not.toBeInTheDocument();
    fireEvent.click(await findPageAction('Calendar AI Coach'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('Calendar');
    expect(screen.getByTestId('ai-entry-intent')).toHaveTextContent('coach');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('calendar coach seed');
    expect(screen.getByTestId('ai-entry-source-state')).toHaveTextContent('"viewedDate"');
  });

  it('returns from the AI assistant back to the task-manager page with its source state', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-2'));
    fireEvent.click(await findPageAction('TaskManager AI Study'));
    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Return To Source' }));

    await waitFor(() => {
      expect(screen.getByTestId('task-manager-restore-view')).toHaveTextContent('table');
      expect(screen.getByTestId('task-manager-restore-date')).toHaveTextContent('2026-04-18');
    });
  });

  it('returns from the AI assistant back to the calendar page with the viewed date restored', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-7'));
    fireEvent.click(await findPageAction('Calendar AI Weekly'));
    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Return To Source' }));

    await waitFor(() => {
      expect(screen.getByTestId('calendar-restore-viewed-date')).toHaveTextContent('2026-04-13');
    });
  });

  it('returns from the AI assistant back to the calendar page after weekly-review entry with the reviewed week restored', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-7'));
    fireEvent.click(await findPageAction('WeeklyReview AI Entry'));
    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Return To Source' }));

    await waitFor(() => {
      expect(screen.getByTestId('calendar-restore-viewed-date')).toHaveTextContent('2026-04-13');
    });
  });
});
