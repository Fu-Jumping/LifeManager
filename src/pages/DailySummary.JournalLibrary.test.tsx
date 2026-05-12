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

  it('does not render legacy AI entries in daily summary even when pending memory cards exist', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({
        tasks: [
          {
            id: 'task-today-open',
            title: '完成实验报告',
            status: 'todo',
            isDailyPlan: true,
            planDate: '2026-03-18',
            timeSpent: 0,
            createdAt: '2026-03-18T08:00:00.000Z',
            updatedAt: '2026-03-18T08:00:00.000Z',
          },
          {
            id: 'task-today-done',
            title: '整理课堂笔记',
            status: 'completed',
            isDailyPlan: true,
            planDate: '2026-03-18',
            timeSpent: 0,
            createdAt: '2026-03-18T08:10:00.000Z',
            updatedAt: '2026-03-18T08:10:00.000Z',
          },
          {
            id: 'task-tomorrow',
            title: '找导师确认选题',
            status: 'todo',
            isDailyPlan: true,
            planDate: '2026-03-19',
            timeSpent: 0,
            createdAt: '2026-03-18T08:20:00.000Z',
            updatedAt: '2026-03-18T08:20:00.000Z',
          },
          {
            id: 'project-1',
            title: '毕业设计收尾',
            status: 'in_progress',
            dateMode: 'progress',
            progressConfig: {
              type: 'count',
              current: 2,
              total: 5,
              unit: '章',
            },
            createdAt: '2026-03-10T08:00:00.000Z',
            updatedAt: '2026-03-18T08:00:00.000Z',
          },
        ],
        focusLogs: [
          {
            id: 'focus-1',
            date: '2026-03-18',
            startTime: '09:00',
            endTime: '10:00',
            duration: 60,
            tag: '实验报告',
            createdAt: '2026-03-18T09:00:00.000Z',
            updatedAt: '2026-03-18T10:00:00.000Z',
          },
          {
            id: 'focus-2',
            date: '2026-03-18',
            startTime: '14:00',
            endTime: '14:30',
            duration: 30,
            tag: '课程复盘',
            createdAt: '2026-03-18T14:00:00.000Z',
            updatedAt: '2026-03-18T14:30:00.000Z',
          },
        ],
        sleepRecords: [
          {
            id: 'sleep-1',
            date: '2026-03-18',
            bedTime: '23:30',
            wakeTime: '07:00',
            duration: 450,
            quality: 4,
            tags: ['reading', 'meditation'],
            sleepLatencyMinutes: 18,
            nightAwakenings: 1,
            wakeEnergy: 4,
            naps: [
              {
                id: 'nap-1',
                startTime: '13:10',
                endTime: '13:40',
                duration: 30,
                note: '午休恢复',
              },
            ],
            createdAt: '2026-03-18T07:00:00.000Z',
            updatedAt: '2026-03-18T07:00:00.000Z',
          },
        ],
        dietRecords: [
          {
            id: 'diet-1',
            date: '2026-03-18',
            time: '08:10',
            type: 'breakfast',
            name: '豆浆和三明治',
            tags: ['canteen'],
            feeling: 'perfect',
            cost: 9,
            createdAt: '2026-03-18T08:10:00.000Z',
            updatedAt: '2026-03-18T08:10:00.000Z',
          },
          {
            id: 'diet-2',
            date: '2026-03-18',
            time: '12:20',
            type: 'lunch',
            name: '鸡胸肉沙拉',
            tags: ['high-protein', 'homemade'],
            feeling: 'light',
            createdAt: '2026-03-18T12:20:00.000Z',
            updatedAt: '2026-03-18T12:20:00.000Z',
          },
        ],
        waterRecords: [
          {
            id: 'water-1',
            date: '2026-03-18',
            amount: 1600,
            goal: 2200,
            goalUpdatedAt: '2026-03-18T08:00:00.000Z',
            intakes: [
              {
                intakeId: 'water-intake-1',
                time: '09:30',
                amount: 500,
                createdAt: '2026-03-18T09:30:00.000Z',
                updatedAt: '2026-03-18T09:30:00.000Z',
              },
              {
                intakeId: 'water-intake-2',
                time: '14:30',
                amount: 1100,
                createdAt: '2026-03-18T14:30:00.000Z',
                updatedAt: '2026-03-18T14:30:00.000Z',
              },
            ],
            createdAt: '2026-03-18T08:00:00.000Z',
            updatedAt: '2026-03-18T14:30:00.000Z',
          },
        ],
        habits: [
          {
            id: 'habit-1',
            title: '早起拉伸',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-03-01T08:00:00.000Z',
          },
          {
            id: 'habit-2',
            title: '晚间阅读',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-03-01T08:00:00.000Z',
          },
        ],
        habitRecords: [
          {
            id: 'habit-record-1',
            habitId: 'habit-1',
            date: '2026-03-18',
            value: 1,
            completed: true,
            createdAt: '2026-03-18T07:30:00.000Z',
            updatedAt: '2026-03-18T07:30:00.000Z',
          },
        ],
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

    await screen.findByTestId('daily-summary-export-button');

    expect(screen.queryByTestId('daily-summary-pending-memory-reminder')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-pending-memory-ai-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('daily-summary-topbar-ai-button')).toBeInTheDocument();
  });

  it('opens the AI assistant with the current daily summary context and active date', async () => {
    const onOpenAIAssistant = vi.fn();

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({
        tasks: [
          {
            id: 'task-today-open',
            title: '完成实验报告',
            status: 'todo',
            isDailyPlan: true,
            planDate: '2026-03-18',
            timeSpent: 0,
            createdAt: '2026-03-18T08:00:00.000Z',
            updatedAt: '2026-03-18T08:00:00.000Z',
          },
          {
            id: 'task-today-done',
            title: '整理课堂笔记',
            status: 'completed',
            isDailyPlan: true,
            planDate: '2026-03-18',
            timeSpent: 0,
            createdAt: '2026-03-18T08:10:00.000Z',
            updatedAt: '2026-03-18T08:10:00.000Z',
          },
          {
            id: 'task-tomorrow',
            title: '找导师确认选题',
            status: 'todo',
            isDailyPlan: true,
            planDate: '2026-03-19',
            timeSpent: 0,
            createdAt: '2026-03-18T08:20:00.000Z',
            updatedAt: '2026-03-18T08:20:00.000Z',
          },
          {
            id: 'project-1',
            title: '毕业设计收尾',
            status: 'in_progress',
            dateMode: 'progress',
            progressConfig: {
              type: 'count',
              current: 2,
              total: 5,
              unit: '章',
            },
            createdAt: '2026-03-10T08:00:00.000Z',
            updatedAt: '2026-03-18T08:00:00.000Z',
          },
        ],
        focusLogs: [
          {
            id: 'focus-1',
            date: '2026-03-18',
            startTime: '09:00',
            endTime: '10:00',
            duration: 60,
            tag: '实验报告',
            createdAt: '2026-03-18T09:00:00.000Z',
            updatedAt: '2026-03-18T10:00:00.000Z',
          },
          {
            id: 'focus-2',
            date: '2026-03-18',
            startTime: '14:00',
            endTime: '14:30',
            duration: 30,
            tag: '课程复盘',
            createdAt: '2026-03-18T14:00:00.000Z',
            updatedAt: '2026-03-18T14:30:00.000Z',
          },
        ],
        sleepRecords: [
          {
            id: 'sleep-1',
            date: '2026-03-18',
            bedTime: '23:30',
            wakeTime: '07:00',
            duration: 450,
            quality: 4,
            tags: ['reading', 'meditation'],
            sleepLatencyMinutes: 18,
            nightAwakenings: 1,
            wakeEnergy: 4,
            naps: [
              {
                id: 'nap-1',
                startTime: '13:10',
                endTime: '13:40',
                duration: 30,
                note: '午休恢复',
              },
            ],
            createdAt: '2026-03-18T07:00:00.000Z',
            updatedAt: '2026-03-18T07:00:00.000Z',
          },
        ],
        dietRecords: [
          {
            id: 'diet-1',
            date: '2026-03-18',
            time: '08:10',
            type: 'breakfast',
            name: '豆浆和三明治',
            tags: ['canteen'],
            feeling: 'perfect',
            cost: 9,
            createdAt: '2026-03-18T08:10:00.000Z',
            updatedAt: '2026-03-18T08:10:00.000Z',
          },
          {
            id: 'diet-2',
            date: '2026-03-18',
            time: '12:20',
            type: 'lunch',
            name: '鸡胸肉沙拉',
            tags: ['high-protein', 'homemade'],
            feeling: 'light',
            createdAt: '2026-03-18T12:20:00.000Z',
            updatedAt: '2026-03-18T12:20:00.000Z',
          },
        ],
        waterRecords: [
          {
            id: 'water-1',
            date: '2026-03-18',
            amount: 1600,
            goal: 2200,
            goalUpdatedAt: '2026-03-18T08:00:00.000Z',
            intakes: [
              {
                intakeId: 'water-intake-1',
                time: '09:30',
                amount: 500,
                createdAt: '2026-03-18T09:30:00.000Z',
                updatedAt: '2026-03-18T09:30:00.000Z',
              },
              {
                intakeId: 'water-intake-2',
                time: '14:30',
                amount: 1100,
                createdAt: '2026-03-18T14:30:00.000Z',
                updatedAt: '2026-03-18T14:30:00.000Z',
              },
            ],
            createdAt: '2026-03-18T08:00:00.000Z',
            updatedAt: '2026-03-18T14:30:00.000Z',
          },
        ],
        habits: [
          {
            id: 'habit-1',
            title: '早起拉伸',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-03-01T08:00:00.000Z',
          },
          {
            id: 'habit-2',
            title: '晚间阅读',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-03-01T08:00:00.000Z',
          },
        ],
        habitRecords: [
          {
            id: 'habit-record-1',
            habitId: 'habit-1',
            date: '2026-03-18',
            value: 1,
            completed: true,
            createdAt: '2026-03-18T07:30:00.000Z',
            updatedAt: '2026-03-18T07:30:00.000Z',
          },
        ],
      }),
    );

    render(
      <AntdApp>
        <DailySummary onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('daily-summary-topbar-ai-button'));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '整理今日记录、今日总结和任务安排',
      initialIntent: 'parse',
      activeDate: '2026-03-18',
      sourceState: {
        activeDate: '2026-03-18',
      },
    }));
    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      contextSummary: '当前日期：2026-03-18；今日任务完成 1/2；明日已排任务 1 项；睡眠：23:30-07:00，450 分钟，质量不错，标签：阅读 / 冥想，入睡耗时 18 分钟，夜醒 1 次，起床精力不错，午睡：13:10-13:40（30 分钟）；饮食：已记录 2 餐，重点：早餐 豆浆和三明治（正好 / 食堂 / ￥9） / 午餐 鸡胸肉沙拉（好吃 / 高蛋白 / 自制/家常）；饮水：1600/2200 ml，已记录 2 次；专注：2 次，共 90 分钟，重点：实验报告 / 课程复盘；习惯：完成 1/2 项，待完成：晚间阅读；项目进度：进行中 1 项，重点：毕业设计收尾；今日记录已写 4 字',
    }));
  });
});
