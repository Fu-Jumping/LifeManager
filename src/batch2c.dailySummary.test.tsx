import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, Habit, SleepRecord, Task } from './types';
import { DEFAULT_SETTINGS } from './shared/settings';
import { buildHomeSummaryModel } from './pages/home/homeModel';
import HomeSleepCard from './pages/home/HomeSleepCard';
import HomeHero from './pages/home/HomeHero';
import TomorrowPlanningModal from './components/TomorrowPlanningModal';
import StatExportModal from './pages/Statistics/components/StatExportModal';
import DailySummary from './pages/DailySummary';
import { getDB } from './services/db';
import { patchTask } from './commands/tasks';
import { incrementHabitRecord } from './commands/habits';

vi.mock('./services/db', async () => {
  const actual = await vi.importActual<typeof import('./services/db')>('./services/db');
  return {
    ...actual,
    getDB: vi.fn(),
  };
});

vi.mock('./commands/tasks', async () => {
  const actual = await vi.importActual<typeof import('./commands/tasks')>('./commands/tasks');
  return {
    ...actual,
    saveTask: vi.fn(async (task: Task) => ({ task, tasks: [task], created: false })),
    patchTask: vi.fn(async (taskId: string, updater: (latest: Task) => Task | null) => {
      const latest = makeTask({ id: taskId, timeSpent: 45 });
      const updated = updater(latest);
      return { changed: Boolean(updated), task: updated ?? latest, tasks: [updated ?? latest] };
    }),
  };
});

vi.mock('./commands/habits', async () => {
  const actual = await vi.importActual<typeof import('./commands/habits')>('./commands/habits');
  return {
    ...actual,
    incrementHabitRecord: vi.fn(async () => ({ records: [] })),
  };
});

const makeBaseDB = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  progressRecords: [],
  taskOccurrences: [],
  settings: DEFAULT_SETTINGS,
  ...overrides,
});

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: 'Task 1',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  ...overrides,
});

const renderWithApp = (ui: React.ReactElement) => render(<AntdApp>{ui}</AntdApp>);

describe('Batch 2C DailySummary & Home (AUD-137, AUD-138, AUD-139, AUD-140, AUD-152, AUD-153, AUD-154)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('AUD-137: keeps pure buildHomeSummaryModel deterministic and aligns planCount with logicalToday when provided', () => {
    const data = makeBaseDB({
      tasks: [
        makeTask({ id: 'for-today', title: 'Task for 12-10', planDate: '2026-12-10', startDate: '2026-12-10' }),
        makeTask({ id: 'for-tmrw-1', title: 'Tomorrow 1', planDate: '2026-12-11', startDate: '2026-12-11' }),
        makeTask({ id: 'for-tmrw-2', title: 'Tomorrow 2', planDate: '2026-12-11', startDate: '2026-12-11' }),
        makeTask({ id: 'for-tmrw-3', title: 'Tomorrow 3', planDate: '2026-12-11', startDate: '2026-12-11' }),
      ],
    });

    // Without nowMs or logicalToday, stays anchored to currentDate ('2026-12-09' -> tomorrow '2026-12-10' = 1)
    const pureYesterdayModel = buildHomeSummaryModel(data, '2026-12-09');
    expect(pureYesterdayModel.metrics.planCount).toBe(1);

    // With explicit logicalToday ('2026-12-10' -> tomorrow '2026-12-11' = 3)
    const syncedYesterdayModel = buildHomeSummaryModel(
      data,
      '2026-12-09',
      new Date('2026-12-10T10:00:00').getTime(),
      { logicalToday: '2026-12-10' },
    );
    expect(syncedYesterdayModel.metrics.planCount).toBe(3);
  });

  it('AUD-137 & AUD-140 & AUD-152 & AUD-153: DailySummary yesterday tomorrow-plan count, TaskInfoModal todayDate, water intakeCount, NaN guards & minute/powerResume updates', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-10T10:00:00'));

    let powerResumeHandler: (() => void) | null = null;
    const prevElectronApi = (window as { electronAPI?: unknown }).electronAPI;
    (window as { electronAPI?: unknown }).electronAPI = {
      onPowerResume: vi.fn((cb: () => void) => {
        powerResumeHandler = cb;
        return () => {
          powerResumeHandler = null;
        };
      }),
    };

    try {
      const habit: Habit = {
        id: 'habit-count-nan',
        title: 'Drink Tea',
        type: 'count',
        goal: 3,
        unit: '杯',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-12-01T08:00:00.000Z',
      };

      const dbData = makeBaseDB({
        tasks: [
          makeTask({ id: 'yest-task', title: 'Yesterday Task', planDate: '2026-12-09', startDate: '2026-12-09' }),
          makeTask({ id: 'today-task', title: 'Today Task', planDate: '2026-12-10', startDate: '2026-12-10' }),
          makeTask({ id: 'tmrw-1', title: 'Tomorrow 1', planDate: '2026-12-11', startDate: '2026-12-11' }),
          makeTask({ id: 'tmrw-2', title: 'Tomorrow 2', planDate: '2026-12-11', startDate: '2026-12-11' }),
          makeTask({ id: 'tmrw-3', title: 'Tomorrow 3', planDate: '2026-12-11', startDate: '2026-12-11' }),
        ],
        habits: [habit],
        habitRecords: [
          {
            id: 'hr-nan',
            habitId: habit.id,
            date: '2026-12-10',
            value: Number.NaN,
            completed: false,
            updatedAt: '2026-12-10T08:00:00.000Z',
          },
        ],
        focusLogs: [
          {
            id: 'fl-valid',
            date: '2026-12-10',
            startTime: '08:00',
            endTime: '08:30',
            duration: 30,
            tag: 'Work',
          },
          {
            id: 'fl-nan',
            date: '2026-12-10',
            startTime: '09:00',
            endTime: '09:10',
            duration: Number.NaN,
            tag: 'Work',
          },
          {
            id: 'fl-neg',
            date: '2026-12-10',
            startTime: '09:15',
            endTime: '09:25',
            duration: -10,
            tag: 'Work',
          },
        ],
        waterRecords: [
          {
            id: 'water-1',
            date: '2026-12-10',
            amount: 500,
            goal: 2000,
            goalUpdatedAt: '2026-12-10T08:00:00.000Z',
            createdAt: '2026-12-10T08:00:00.000Z',
            updatedAt: '2026-12-10T09:35:00.000Z',
            intakes: [
              {
                intakeId: 'in-1',
                amount: 250,
                time: '08:30',
                createdAt: '2026-12-10T08:30:00.000Z',
                updatedAt: '2026-12-10T08:30:00.000Z',
              },
              {
                intakeId: 'in-2',
                amount: 250,
                time: '09:30',
                createdAt: '2026-12-10T09:30:00.000Z',
                updatedAt: '2026-12-10T09:35:00.000Z',
                deletedAt: '2026-12-10T09:35:00.000Z',
              },
            ],
          },
        ],
      });

      vi.mocked(getDB).mockResolvedValue(dbData);
      const aiContextSpy = vi.fn();

      const { container } = renderWithApp(
        <DailySummary onAIContextStateChange={aiContextSpy} />,
      );

      await waitFor(() => {
        expect(screen.getByTestId('home-summary-hero')).toBeInTheDocument();
      });

      // AUD-140: waterRecord.intakes filters out soft-deleted intakes (1 active, not 2)
      await waitFor(() => {
        const lastCall = aiContextSpy.mock.calls.at(-1)?.[0];
        expect(lastCall?.summary).toContain('已记录 1 次');
      });

      // AUD-152: NaN & negative focus durations ignored -> 30min
      expect(screen.getByTestId('home-focus-card')).toHaveTextContent('30min');

      // AUD-152: habitRecord.value NaN -> +1 yields 1/3 (never NaN)
      vi.mocked(incrementHabitRecord).mockResolvedValueOnce({
        record: {
          id: 'hr-nan',
          habitId: habit.id,
          date: '2026-12-10',
          value: 1,
          completed: false,
        },
        records: [
          {
            id: 'hr-nan',
            habitId: habit.id,
            date: '2026-12-10',
            value: 1,
            completed: false,
          },
        ],
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId(`home-habit-plus-${habit.id}`));
      });
      expect(screen.getByTestId(`home-habit-${habit.id}`)).toHaveTextContent('1/3');
      expect(screen.getByTestId(`home-habit-${habit.id}`).textContent).not.toContain('NaN');

      // AUD-153: minute interval and onPowerResume update nowMs -> .lm-home-focus__now left% updates
      const nowMarkerBefore = container.querySelector('.lm-home-focus__now') as HTMLElement | null;
      expect(nowMarkerBefore).not.toBeNull();
      const leftBefore = nowMarkerBefore!.style.left;

      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      const leftAfterMinute = (container.querySelector('.lm-home-focus__now') as HTMLElement).style.left;
      expect(leftAfterMinute).not.toBe(leftBefore);

      // Simulate power resume jump
      vi.setSystemTime(new Date('2026-12-10T14:30:00'));
      await act(async () => {
        powerResumeHandler?.();
      });
      const leftAfterResume = (container.querySelector('.lm-home-focus__now') as HTMLElement).style.left;
      expect(leftAfterResume).not.toBe(leftAfterMinute);

      // AUD-137: switch to yesterday ('2026-12-09')
      await act(async () => {
        fireEvent.click(screen.getByTestId('home-summary-date-button'));
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('home-summary-view-yesterday'));
      });

      // Hero tomorrow plan badge still shows 3 (logicalToday + 1 = 2026-12-11), not 1
      await waitFor(() => {
        expect(screen.getByTestId('home-hero-tomorrow-plan')).toHaveTextContent('3');
      });

      // Open yesterday task in TaskInfoModal -> TM-46: overdue single task supports "推迟到明天" uniformly across entry points
      await act(async () => {
        fireEvent.click(screen.getByText('Yesterday Task'));
      });
      await waitFor(() => {
        expect(screen.getByTestId('task-info-paper-modal')).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: '推迟到明天' })).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
      });
      await waitFor(() => {
        expect(screen.queryByTestId('task-info-paper-modal')).toBeNull();
      });

      // Switch back to today ('2026-12-10') and verify Today Task postpones to '2026-12-11'
      await act(async () => {
        fireEvent.click(screen.getByTestId('home-summary-date-button'));
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('home-summary-view-today'));
      });
      await waitFor(() => {
        expect(screen.getByText('Today Task')).toBeInTheDocument();
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Today Task'));
      });
      await waitFor(() => {
        expect(screen.getByTestId('task-info-paper-modal')).toBeInTheDocument();
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '推迟到明天' }));
      });
      await waitFor(() => {
        expect(patchTask).toHaveBeenCalledWith('today-task', expect.any(Function));
      });
      const updater = vi.mocked(patchTask).mock.calls[0]?.[1];
      const patched = updater?.(makeTask({ id: 'today-task', planDate: '2026-12-10', timeSpent: 45 }));
      expect(patched).toEqual(expect.objectContaining({
        id: 'today-task',
        planDate: '2026-12-11',
        startDate: '2026-12-11',
        timeSpent: 45,
      }));
    } finally {
      (window as { electronAPI?: unknown }).electronAPI = prevElectronApi;
    }
  });

  it('AUD-140 & AUD-152: optimistic habit +1 uses latest updatedAt active record immediately while incrementHabitRecord is pending', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-10T10:00:00'));

    const habit: Habit = {
      id: 'habit-dup',
      title: 'Pushups',
      type: 'count',
      goal: 5,
      unit: '组',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-12-01T08:00:00.000Z',
    };

    const dbData = makeBaseDB({
      habits: [habit],
      habitRecords: [
        {
          id: 'hr-old',
          habitId: habit.id,
          date: '2026-12-10',
          value: 0,
          completed: false,
          updatedAt: '2026-12-10T07:00:00.000Z',
        },
        {
          id: 'hr-new',
          habitId: habit.id,
          date: '2026-12-10',
          value: 2,
          completed: false,
          updatedAt: '2026-12-10T09:00:00.000Z',
        },
      ],
    });

    vi.mocked(getDB).mockResolvedValue(dbData);

    let resolveIncrement!: (value: { record: DBData['habitRecords'][number]; records: DBData['habitRecords'] }) => void;
    vi.mocked(incrementHabitRecord).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveIncrement = resolve;
      }),
    );

    renderWithApp(<DailySummary />);

    await waitFor(() => {
      expect(screen.getByTestId(`home-habit-${habit.id}`)).toHaveTextContent('2/5');
    });

    // Click +1 while incrementHabitRecord is pending -> optimistic UI must immediately show 3/5 (not 1/5)
    await act(async () => {
      fireEvent.click(screen.getByTestId(`home-habit-plus-${habit.id}`));
    });
    expect(screen.getByTestId(`home-habit-${habit.id}`)).toHaveTextContent('3/5');

    await act(async () => {
      resolveIncrement({
        record: {
          id: 'hr-new',
          habitId: habit.id,
          date: '2026-12-10',
          value: 3,
          completed: false,
          updatedAt: '2026-12-10T10:00:00.000Z',
        },
        records: [
          dbData.habitRecords[0],
          {
            id: 'hr-new',
            habitId: habit.id,
            date: '2026-12-10',
            value: 3,
            completed: false,
            updatedAt: '2026-12-10T10:00:00.000Z',
          },
        ],
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId(`home-habit-${habit.id}`)).toHaveTextContent('3/5');
    });
  });

  it('AUD-138: HomeSleepCard displays "仅午睡记录" and hides 7-day trend arrow on nap-only days', () => {
    const napRecord: SleepRecord = {
      id: 'sleep-nap',
      date: '2026-12-10',
      bedTime: '',
      wakeTime: '',
      duration: 45,
      quality: 3,
      tags: [],
      naps: [{ id: 'nap-1', startTime: '13:00', endTime: '13:45', duration: 45 }],
      createdAt: '2026-12-10T14:00:00.000Z',
      updatedAt: '2026-12-10T14:00:00.000Z',
    };
    const pastNightRecords: SleepRecord[] = [
      {
        id: 's1',
        date: '2026-12-09',
        bedTime: '23:00',
        wakeTime: '06:30',
        duration: 450,
        quality: 4,
        tags: [],
        createdAt: '2026-12-09T07:00:00.000Z',
        updatedAt: '2026-12-09T07:00:00.000Z',
      },
      {
        id: 's2',
        date: '2026-12-08',
        bedTime: '23:00',
        wakeTime: '06:30',
        duration: 450,
        quality: 4,
        tags: [],
        createdAt: '2026-12-08T07:00:00.000Z',
        updatedAt: '2026-12-08T07:00:00.000Z',
      },
    ];

    const data = makeBaseDB({
      sleepRecords: [napRecord, ...pastNightRecords],
    });

    const model = buildHomeSummaryModel(data, '2026-12-10');
    const { container } = renderWithApp(
      <HomeSleepCard view={model.sleep} onOpenHealth={vi.fn()} />,
    );

    expect(screen.getByText('仅午睡记录')).toBeInTheDocument();
    expect(screen.queryByText('昨天无记录')).not.toBeInTheDocument();
    expect(container.querySelector('.lm-home-sleep__week-trend')).toBeNull();
  });

  it('AUD-139: TomorrowPlanningModal ignores invalid rollover targetDate="2026-02-30"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-10T10:00:00'));

    vi.mocked(getDB).mockResolvedValue(makeBaseDB());

    renderWithApp(
      <TomorrowPlanningModal
        visible={true}
        targetDate="2026-02-30"
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('tomorrow-planning-paper-modal')).toBeInTheDocument();
    });

    expect(await screen.findByText('明日计划 (2026-12-11)')).toBeInTheDocument();
    expect(screen.queryByText(/2026-03-02/)).not.toBeInTheDocument();
  });

  it('AUD-140: StatExportModal recomputes target when reopened', async () => {
    const nowDay1 = dayjs('2026-12-10');
    const { rerender } = renderWithApp(
      <StatExportModal
        open={false}
        rangeType="today"
        now={nowDay1}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    rerender(
      <AntdApp>
        <StatExportModal
          open={true}
          rangeType="today"
          now={dayjs('2026-12-11')}
          onConfirm={vi.fn()}
          onClose={vi.fn()}
        />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('stat-export-range')).toHaveTextContent('2026.12.11');
    });
  });

  it('AUD-154: HomeSummaryScene.css avoids fixed 36px sleep badge clipping & supports ellipsis with HomeHero tooltips', () => {
    const fs = process.getBuiltinModule('fs');
    const path = process.getBuiltinModule('path');
    const cssPath = path.resolve(process.cwd(), 'src/pages/home/HomeSummaryScene.css');
    const cssText = fs.readFileSync(cssPath, 'utf8');

    expect(cssText).toMatch(/\.lm-home-sleep__quality\s*\{[^}]*flex:\s*0\s+0\s+auto;/);
    expect(cssText).toMatch(/\.lm-home-sleep__quality\s*\{[^}]*min-width:\s*36px;/);
    expect(cssText).toMatch(/\.lm-home-metric__value\s*\{[^}]*display:\s*block;/);
    expect(cssText).toMatch(/\.lm-home-metric__value\s*\{[^}]*text-overflow:\s*ellipsis;/);
    expect(cssText).toMatch(/\.lm-home-metric__value\s*\{[^}]*overflow:\s*hidden;/);

    const { container } = renderWithApp(
      <HomeHero
        dateLabel="2026 年 12 月 10 日"
        weekdayLabel="星期四"
        weekLabel="第 50 周"
        currentDate="2026-12-10"
        pastDate="2026-12-08"
        viewMode="today"
        greetingTitle="早上好"
        quote="稳步前行"
        metrics={{
          focusMinutes: 7425,
          completedTasks: 12,
          totalTasks: 99,
          journalChars: 999999,
          planCount: 8,
        }}
        showTomorrowPlan={true}
        onSelectToday={vi.fn()}
        onSelectYesterday={vi.fn()}
        onSelectPast={vi.fn()}
        onOpenWeek={vi.fn()}
        onOpenTomorrowPlan={vi.fn()}
      />,
    );

    const metricValues = Array.from(container.querySelectorAll('.lm-home-metric__value'));
    expect(metricValues.length).toBeGreaterThanOrEqual(4);
    expect(metricValues.every((el) => Boolean(el.getAttribute('title')))).toBe(true);
  });
});
