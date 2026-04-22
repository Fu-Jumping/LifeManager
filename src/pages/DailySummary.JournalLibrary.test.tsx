import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DailySummary from './DailySummary';
import { DB_UPDATED_EVENT, getDB, updateDB } from '../services/db';

const upsertEntryMock = vi.fn();
const RealDate = Date;

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => ({
    readDir: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    search: vi.fn(),
    getRoot: vi.fn(),
    openRoot: vi.fn(),
    openPath: vi.fn(),
    reveal: vi.fn(),
    upsertEntry: upsertEntryMock,
  }),
}));

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => 'Test Quote',
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    placeholder,
  }: {
    value: string;
    onChange: (value?: string) => void;
    placeholder?: string;
  }) => (
    <textarea
      aria-label="今日记录编辑器"
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

vi.mock('../components/DailySummaryExport', () => ({
  default: () => <div data-testid="daily-summary-export" />,
}));

vi.mock('../components/Diet/DailyDietOverview', () => ({
  default: () => <div data-testid="daily-diet-overview" />,
}));

const buildDB = (overrides: Record<string, unknown> = {}) => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-03-18': {
      date: '2026-03-18',
      lifeLog: '已有内容',
      tomorrowPlan: '保留明日计划',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  settings: {
    general: {},
    schedule: {
      dayStartHour: 0,
    },
    focus: {},
    notifications: {},
    interface: {},
    diet: {},
  },
  ...overrides,
});

const getPrimaryEditor = async () => {
  const editors = await screen.findAllByRole('textbox', { name: '今日记录编辑器' });
  return editors[0];
};

describe('DailySummary journal library integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();

    const fixed = new RealDate(2026, 2, 18, 12, 0, 0);
    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return fixed;
        }
        return new RealDate(...args);
      }

      static now() {
        return fixed.getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(buildDB());
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(buildDB());
    upsertEntryMock.mockResolvedValue({
      success: true,
      journal: {
        date: '2026-03-18',
        lifeLog: '已有内容',
        tomorrowPlan: '保留明日计划',
      },
      journals: buildDB().journals,
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
    });
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('renders the journal-library entry beside the date controls in the daily summary top bar', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const topBarActions = await screen.findByTestId('daily-summary-topbar-primary-controls');
    const dateControls = await screen.findByTestId('daily-summary-date-controls');
    const journalActions = await screen.findByTestId('daily-summary-journal-actions');
    const button = await screen.findByTestId('daily-summary-topbar-journal-button');

    expect(topBarActions).toContainElement(dateControls);
    expect(topBarActions).toContainElement(button);
    expect(journalActions).not.toContainElement(button);
    expect(button).toHaveTextContent('查看日记库');
  });

  it('renders 查看日记库 and navigates to the journal library', async () => {
    const onNavigate = vi.fn();

    render(
      <AntdApp>
        <DailySummary onNavigate={onNavigate} />
      </AntdApp>,
    );

    const button = await screen.findByTestId('daily-summary-topbar-journal-button');
    fireEvent.click(button);

    expect(onNavigate).toHaveBeenCalledWith('10');
  });

  it('renders the 查看日记库 entry as a filled outline pill button', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const button = await screen.findByTestId('daily-summary-topbar-journal-button');
    const inlineStyle = button.getAttribute('style') || '';

    expect(inlineStyle).toContain('border-radius: 999px');
    expect(inlineStyle).toContain('height: 40px');
    expect(inlineStyle).toContain('border: 1px solid rgba(255, 255, 255, 0.45)');
    expect(inlineStyle).toContain('background: rgba(255, 255, 255, 0.16)');
    expect(inlineStyle).toContain('padding-inline: 16px');
  });

  it('uses responsive header layouts for 今日记录 and 明日计划 controls', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const journalHeader = await screen.findByTestId('daily-summary-journal-header');
    const journalActions = screen.getByTestId('daily-summary-journal-actions');
    const tomorrowHeader = screen.getByTestId('daily-summary-tomorrow-header');
    const tomorrowActions = screen.getByTestId('daily-summary-tomorrow-actions');
    const startPlanningButton = screen.getByRole('button', { name: /开始计划/ });
    const journalTitleWrapper = journalHeader.closest('.ant-card-head-title');
    const tomorrowTitleWrapper = tomorrowHeader.closest('.ant-card-head-title');

    expect(journalHeader.getAttribute('style') || '').toContain('flex-wrap: wrap');
    expect(journalActions.getAttribute('style') || '').toContain('justify-content: flex-end');
    expect(journalActions.getAttribute('style') || '').toContain('flex-wrap: wrap');
    expect(journalTitleWrapper?.getAttribute('style') || '').toContain('white-space: normal');
    expect(journalTitleWrapper?.getAttribute('style') || '').toContain('overflow: visible');

    expect(tomorrowHeader.getAttribute('style') || '').toContain('flex-wrap: wrap');
    expect(tomorrowActions).toContainElement(startPlanningButton);
    expect(tomorrowTitleWrapper?.getAttribute('style') || '').toContain('white-space: normal');
    expect(tomorrowTitleWrapper?.getAttribute('style') || '').toContain('overflow: visible');
  });

  it('persists lifeLog through journalLibraryAPI.upsertEntry', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await getPrimaryEditor();
    fireEvent.change(editor, { target: { value: '新的今日记录' } });

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith({
        date: '2026-03-18',
        lifeLog: '新的今日记录',
        tomorrowPlan: '保留明日计划',
      });
    });

    expect(updateDB).not.toHaveBeenCalledWith('journals', expect.anything());
  });

  it('persists tomorrowPlan text through journalLibraryAPI.upsertEntry', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const tomorrowPlanInput = await screen.findByTestId('daily-summary-tomorrow-plan-input');
    fireEvent.change(tomorrowPlanInput, { target: { value: '- [ ] 跑步\n自由想法' } });

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith({
        date: '2026-03-18',
        lifeLog: '已有内容',
        tomorrowPlan: '- [ ] 跑步\n自由想法',
      });
    });

    expect(updateDB).not.toHaveBeenCalledWith('journals', expect.anything());
  });

  it('creates today journal through journalLibraryAPI.upsertEntry when missing', async () => {
    localStorage.setItem('dailyJournalTemplate', '模板内容');
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({ journals: {} }),
    );

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith({
        date: '2026-03-18',
        lifeLog: '模板内容',
        tomorrowPlan: '',
      });
    });

    expect(updateDB).not.toHaveBeenCalledWith('journals', expect.anything());
  });

  it('refreshes the editor when journals DB updates arrive from outside', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await getPrimaryEditor();
    expect(editor).toHaveValue('已有内容');

    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'journals',
            value: {
              '2026-03-18': {
                date: '2026-03-18',
                lifeLog: '来自日记库的新内容',
                tomorrowPlan: '保留明日计划',
              },
            },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('来自日记库的新内容');
    });
  });

  it('shows pending-memory reminder in daily summary when pending memory cards exist', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({
        aiMemoryCards: [
          {
            id: 'memory-1',
            status: 'pending',
            title: '早课前要留出20分钟缓冲',
            summary: '避免早课迟到',
            kind: 'routine',
            confidence: 0.7,
            riskLevel: 'medium',
            sourceRefs: [],
            createdAt: '2026-03-18T08:00:00.000Z',
            updatedAt: '2026-03-18T08:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: null,
            lastUsedAt: null,
          },
        ],
      }),
    );

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    expect(await screen.findByTestId('daily-summary-pending-memory-reminder')).toBeInTheDocument();
    expect(screen.getByTestId('daily-summary-pending-memory-ai-button')).toBeInTheDocument();
  });

  it('opens AI with pending-memory context from the daily summary reminder', async () => {
    const onOpenAIAssistant = vi.fn();
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({
        aiMemoryCards: [
          {
            id: 'memory-2',
            status: 'pending',
            title: '晚间只安排轻任务',
            summary: '避免高强度任务拖延',
            kind: 'stable_constraint',
            confidence: 0.8,
            riskLevel: 'low',
            sourceRefs: [],
            createdAt: '2026-03-18T08:00:00.000Z',
            updatedAt: '2026-03-18T08:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: null,
            lastUsedAt: null,
          },
        ],
      }),
    );

    render(
      <AntdApp>
        <DailySummary onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('daily-summary-pending-memory-ai-button'));

    expect(onOpenAIAssistant).toHaveBeenCalledTimes(1);
    const firstRequest = onOpenAIAssistant.mock.calls[0][0];
    expect(firstRequest).toEqual(expect.objectContaining({
      source: 'daily-summary',
      currentPage: 'daily-summary',
    }));
    expect(firstRequest.suggestedInput).toContain('待确认记忆');
    expect(firstRequest.contextSummary).toContain('当前入口：待确认记忆补全');
    expect(firstRequest.contextSummary).toContain('待确认记忆');
  });
});
