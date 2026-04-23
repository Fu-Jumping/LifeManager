import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from './App';

vi.mock('./pages/DailySummary', () => ({
  default: ({
    onOpenAIAssistant,
  }: {
    onOpenAIAssistant?: (request: {
      source: string;
      currentPage: string;
      sourceLabel: string;
      description: string;
      initialIntent?: string;
      suggestedInput?: string;
      contextSummary?: string;
      activeDate?: string;
    }) => void;
  }) => (
    <div>
      <div>DailySummary</div>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'daily-summary',
          currentPage: 'daily-summary',
          sourceLabel: '每日总结',
          description: '把今天的记录整理成任务、今日总结和明日计划',
          suggestedInput: 'daily summary seed',
          contextSummary: '当前日期：2026-04-18',
        })}
      >
        DailySummary AI Capture
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'daily-summary',
          currentPage: 'daily-summary',
          sourceLabel: '每日总结',
          description: '把今天的记录整理成任务、今日总结和明日计划',
          suggestedInput: 'daily summary wrap up seed',
          contextSummary: '当前日期：2026-04-18；当前入口：晚间收口',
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
  }: {
    onOpenAIAssistant?: (request: {
      source: string;
      currentPage: string;
      sourceLabel: string;
      description: string;
      initialIntent?: string;
      suggestedInput?: string;
      contextSummary?: string;
    }) => void;
  }) => (
    <div>
      <div>TaskManager</div>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'task-manager',
          currentPage: 'task-manager',
          sourceLabel: '任务管理',
          description: '把零散想法整理成可执行任务',
          suggestedInput: 'task manager seed',
          contextSummary: '当前视图：列表视图',
        })}
      >
        TaskManager AI Capture
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'task-manager',
          currentPage: 'task-manager',
          sourceLabel: '任务管理',
          description: '把零散想法整理成可执行任务',
          suggestedInput: 'task manager overdue seed',
          contextSummary: '当前视图：列表视图；当前入口：逾期清债',
        })}
      >
        TaskManager AI Overdue
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'task-manager',
          currentPage: 'task-manager',
          sourceLabel: '任务管理',
          description: '把零散想法整理成可执行任务',
          suggestedInput: 'task manager study seed',
          contextSummary: '当前视图：列表视图；当前入口：学习推进',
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
  }: {
    onOpenAIAssistant?: (request: {
      source: string;
      currentPage: string;
      sourceLabel: string;
      description: string;
      initialIntent?: string;
      suggestedInput?: string;
      contextSummary?: string;
    }) => void;
  }) => (
    <div>
      <div>Calendar</div>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'calendar',
          currentPage: 'calendar',
          sourceLabel: '周历面板',
          description: '围绕本周安排和回顾整理内容',
          suggestedInput: 'calendar seed',
          contextSummary: '当前周：2026-04-13 至 2026-04-19',
        })}
      >
        Calendar AI Weekly
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'calendar',
          currentPage: 'calendar',
          sourceLabel: '周历面板',
          description: '围绕本周安排和回顾整理内容',
          initialIntent: 'coach',
          suggestedInput: 'calendar coach seed',
          contextSummary: '当前周：2026-04-13 至 2026-04-19；当前入口：学业陪跑',
        })}
      >
        Calendar AI Coach
      </button>
    </div>
  ),
}));

vi.mock('./pages/DietRecord', () => ({
  default: ({
    onOpenAIAssistant,
  }: {
    onOpenAIAssistant?: (request: {
      source: string;
      currentPage: string;
      sourceLabel: string;
      description: string;
      initialIntent?: string;
      suggestedInput?: string;
      contextSummary?: string;
    }) => void;
  }) => (
    <div>
      <div>DietRecord</div>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'diet-record',
          currentPage: 'diet-record',
          sourceLabel: '饮食记录',
          description: '围绕当天饮食、饮水和健康线索补记内容',
          initialIntent: 'parse',
          suggestedInput: 'diet record parse seed',
          contextSummary: '所选日期：2026-04-19；当前入口：AI 补记',
          activeDate: '2026-04-19',
        })}
      >
        DietRecord AI Parse
      </button>
      <button
        type="button"
        onClick={() => onOpenAIAssistant?.({
          source: 'diet-record',
          currentPage: 'diet-record',
          sourceLabel: '饮食记录',
          description: '围绕近期饮食、饮水和健康线索做本地回看',
          initialIntent: 'recall',
          suggestedInput: 'diet record recall seed',
          contextSummary: '所选日期：2026-04-19；当前入口：健康回看',
          activeDate: '2026-04-19',
        })}
      >
        DietRecord AI Recall
      </button>
    </div>
  ),
}));

vi.mock('./pages/Notes', () => ({
  default: () => <div>Notes</div>,
}));

vi.mock('./pages/JournalLibrary', () => ({
  default: () => <div>JournalLibrary</div>,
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
    } | null;
    onOpenSettings?: () => void;
    onReturnToSource?: (currentPage?: string) => void;
  }) => (
    <div>
      <div>AIAssistantPage</div>
      <div data-testid="ai-entry-source">{entryContext?.sourceLabel ?? 'none'}</div>
      <div data-testid="ai-entry-description">{entryContext?.description ?? 'none'}</div>
      <div data-testid="ai-entry-intent">{entryContext?.initialIntent ?? 'none'}</div>
      <div data-testid="ai-entry-input">{entryContext?.suggestedInput ?? 'none'}</div>
      <div data-testid="ai-entry-summary">{entryContext?.contextSummary ?? 'none'}</div>
      <div data-testid="ai-entry-active-date">{entryContext?.activeDate ?? 'none'}</div>
      <button type="button" onClick={() => onOpenSettings?.()}>
        Open AI Settings
      </button>
      <button type="button" onClick={() => onReturnToSource?.(entryContext?.currentPage)}>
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
  }: {
    visible?: boolean;
    initialTab?: string;
  }) => (
    visible ? <div data-testid="user-options-modal">{initialTab ?? 'profile'}</div> : null
  ),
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
    items: Array<{ key: string; label: React.ReactNode }>;
    onNavigate: (key: string) => void;
  }) => (
    <div>
      {items.map((item) => (
        <button key={item.key} type="button" onClick={() => onNavigate(item.key)}>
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
    items: Array<{ key: string; label: React.ReactNode }>;
    onNavigate: (key: string) => void;
  }) => (
    <div>
      {items.map((item) => (
        <button key={item.key} type="button" onClick={() => onNavigate(item.key)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

describe('App AI assistant navigation', () => {
  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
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
  });

  it('opens the dedicated AI assistant page from the sidebar', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'AI 助手' }));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('none');
  });

  it('passes daily-summary scene context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'DailySummary AI Capture' }));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('每日总结');
    expect(screen.getByTestId('ai-entry-description')).toHaveTextContent('把今天的记录整理成任务、今日总结和明日计划');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('daily summary seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('当前日期：2026-04-18');
  });

  it('passes daily-summary wrap-up context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'DailySummary AI Wrap' }));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('daily summary wrap up seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('当前入口：晚间收口');
  });

  it('passes task-manager scene context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '任务管理' }));
    fireEvent.click(await screen.findByRole('button', { name: 'TaskManager AI Capture' }));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('任务管理');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('task manager seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('当前视图：列表视图');
  });

  it('passes task-manager overdue context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '任务管理' }));
    fireEvent.click(await screen.findByRole('button', { name: 'TaskManager AI Overdue' }));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('task manager overdue seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('当前入口：逾期清债');
  });

  it('passes calendar scene context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '周历面板' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Calendar AI Weekly' }));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('周历面板');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('calendar seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('当前周：2026-04-13 至 2026-04-19');
  });

  it('passes calendar coach context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '周历面板' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Calendar AI Coach' }));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-intent')).toHaveTextContent('coach');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('calendar coach seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('当前入口：学业陪跑');
  });

  it('passes diet-record recall context into the AI assistant', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '饮食记录' }));
    fireEvent.click(await screen.findByRole('button', { name: 'DietRecord AI Recall' }));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('饮食记录');
    expect(screen.getByTestId('ai-entry-intent')).toHaveTextContent('recall');
    expect(screen.getByTestId('ai-entry-input')).toHaveTextContent('diet record recall seed');
    expect(screen.getByTestId('ai-entry-summary')).toHaveTextContent('所选日期：2026-04-19');
    expect(screen.getByTestId('ai-entry-active-date')).toHaveTextContent('2026-04-19');
  });

  it('opens user options directly on the AI settings tab from the AI assistant page', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'AI 助手' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open AI Settings' }));

    expect(await screen.findByTestId('user-options-modal')).toHaveTextContent('ai');
  });

  it('returns from the AI assistant back to the originating business page', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'DailySummary AI Capture' }));
    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Return To Source' }));

    expect(await screen.findByText('DailySummary')).toBeInTheDocument();
  });

  it('returns from the AI assistant back to the diet-record page', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '饮食记录' }));
    fireEvent.click(await screen.findByRole('button', { name: 'DietRecord AI Parse' }));
    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Return To Source' }));

    expect(await screen.findByText('DietRecord')).toBeInTheDocument();
  });
});
