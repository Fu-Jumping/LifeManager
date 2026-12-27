import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Course, CourseException, ReflectionLetter, Semester, Task } from '../../types';
import CalendarPage from './index';
import CalendarInspector from './components/CalendarInspector';
import WeeklyReviewModal from './components/WeeklyReviewModal';
import WeeklyReflectionLauncherModal from './components/WeeklyReflectionLauncherModal';
import { resolveActiveCourseSessionsForWeek } from './utils';

const {
  listActiveReflectionLettersMock,
  undoReflectionLetterActionMock,
  saveTaskMock,
} = vi.hoisted(() => ({
  listActiveReflectionLettersMock: vi.fn<() => Promise<ReflectionLetter[]>>(async () => []),
  undoReflectionLetterActionMock: vi.fn<() => Promise<{ ok: boolean; conflict?: boolean; reason?: string; taskId?: string }>>(async () => ({ ok: true })),
  saveTaskMock: vi.fn(async (task: Task) => ({ task, tasks: [task], created: false })),
}));

vi.mock('../../commands/reflectionLetters', () => ({
  listActiveReflectionLetters: listActiveReflectionLettersMock,
  updateReflectionLetterAction: vi.fn(async () => ({ changed: true })),
  getReflectionLetterByWeek: vi.fn(async () => undefined),
  saveReflectionLetter: vi.fn(),
  softDeleteReflectionLetter: vi.fn(),
}));

vi.mock('../../services/reflectionActionBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/reflectionActionBridge')>();
  return {
    ...actual,
    undoReflectionLetterAction: undoReflectionLetterActionMock,
  };
});

vi.mock('../../commands/tasks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../commands/tasks')>();
  return {
    ...actual,
    saveTask: saveTaskMock,
  };
});

vi.mock('../../commands/settings', () => ({
  updateDeviceSettings: vi.fn(async () => ({})),
  saveSettings: vi.fn(),
  updateUserSettings: vi.fn(),
}));

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const buildBaseDb = (overrides: Record<string, unknown> = {}) => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  reflectionLetters: [],
  aiMemoryCards: [],
  settings: {
    general: { username: 'Tester' },
    schedule: {
      startHour: 0,
      endHour: 22,
      startOfWeek: 1,
      dayStartHour: 0,
      timeFormat: '24h',
      dateFormat: 'YYYY-MM-DD',
      dateSeparator: '-',
    },
  },
  ...overrides,
});

describe('Calendar Batch 1C black-box regressions', () => {
  const RealDate = Date;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.Date = RealDate;
    delete (window as { electronAPI?: unknown }).electronAPI;
  });

  it('AUD-037: resolves cross-semester Sunday overnight course in CalendarInspector & CalendarPage.handleQuickSchedule, and resolves cross-semester modify(newDate) via origSemester', async () => {
    const semA: Semester = {
      id: 'sem-a',
      name: '学期 A',
      startDate: '2026-02-02',
      totalWeeks: 2,
      isCurrent: false,
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    };
    const semB: Semester = {
      id: 'sem-b',
      name: '学期 B',
      startDate: '2026-02-16',
      totalWeeks: 2,
      isCurrent: true,
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    };

    const overnightCourse: Course = {
      id: 'course-overnight',
      name: '跨夜实验课',
      color: '#5B8DEF',
      semesterId: 'sem-a',
      schedule: [
        {
          id: 'sched-sun-night',
          dayOfWeek: 0, // 周日
          startTime: '23:00',
          endTime: '01:00',
          weekType: 'all',
          location: '实验楼',
          startWeek: 2,
          endWeek: 2,
        },
      ],
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    };

    // 1) Cross-semester modify(newDate): Sem A Week 2 (2026-02-09) -> Sem B Week 1 (2026-02-16)
    const week2OnlyCourse: Course = {
      id: 'course-w2',
      name: '第2周专题课',
      color: '#2A8851',
      semesterId: 'default',
      schedule: [
        {
          id: 'sched-mon-w2',
          dayOfWeek: 1,
          startTime: '10:00',
          endTime: '11:30',
          weekType: 'all',
          location: 'B202',
          startWeek: 2,
          endWeek: 2,
        },
      ],
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    };
    const crossModify: CourseException = {
      id: 'ex-cross-sem',
      courseId: 'course-w2',
      originalDate: '2026-02-09', // Sem A Week 2
      type: 'modify',
      newDate: '2026-02-16', // Sem B Week 1
      newStartTime: '14:00',
      newEndTime: '15:30',
      createdAt: '2026-02-05T00:00:00.000Z',
      updatedAt: '2026-02-05T00:00:00.000Z',
    };
    const semBWeekDays = Array.from({ length: 7 }, (_, i) => dayjs('2026-02-16').add(i, 'day'));
    const movedSessions = resolveActiveCourseSessionsForWeek(
      [week2OnlyCourse],
      semBWeekDays,
      1,
      [crossModify],
      semB,
      [semA, semB],
      1,
    );
    expect(movedSessions).toHaveLength(1);
    expect(movedSessions[0]).toMatchObject({
      dateStr: '2026-02-16',
      startTime: '14:00',
      endTime: '15:30',
      isRescheduledIn: true,
    });

    // 2) CalendarInspector on Sem B Week 1 (2026-02-16) sees Sem A's Sunday (2026-02-15) 23:00-01:00 overnight course and skips 00:00-01:00
    const unscheduledTask: Task = {
      id: 'task-unscheduled',
      title: '待排任务',
      status: 'todo',
      dateMode: 'single',
      estimatedTime: 30,
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-02-16T00:00:00.000Z',
      updatedAt: '2026-02-16T00:00:00.000Z',
    };

    const { unmount } = render(
      <AntdApp>
        <CalendarInspector
          open
          weekDays={semBWeekDays}
          weekNum={1}
          startHour={0}
          endHour={22}
          logicalToday={dayjs('2026-02-16')}
          now={dayjs('2026-02-16T00:00:00')}
          courses={[]}
          allCourses={[overnightCourse]}
          currentSemester={semB}
          semesters={[semA, semB]}
          weekTasks={[]}
          allTasks={[unscheduledTask]}
          courseExceptions={[]}
          layers={{ courses: true, study: true, work: true, life: true }}
          selected={{ type: 'task', id: 'task-unscheduled' }}
          onClose={vi.fn()}
          onSelect={vi.fn()}
          onCourseEdit={vi.fn()}
          onCourseDetail={vi.fn()}
          onCourseUpdate={vi.fn()}
          onToggleCourseSkip={vi.fn()}
          onStartFocusCourse={vi.fn()}
          onTaskEdit={vi.fn()}
          onTaskOpen={vi.fn()}
          onTaskCheck={vi.fn()}
          onTaskRename={vi.fn()}
          onTaskSceneChange={vi.fn()}
          onTaskUnslot={vi.fn()}
          onStartFocus={vi.fn()}
          onQuickSchedule={vi.fn()}
          onOpenWeeklyReview={vi.fn()}
          onOpenAIAssistant={vi.fn()}
        />
      </AntdApp>,
    );

    // 周一 00:00-01:00 被前晚跨夜课占用，快速排期避开 00:00，推荐 01:00–01:30
    expect(await screen.findByText(/01:00\s*–\s*01:30/)).toBeInTheDocument();
    unmount();

    // 3) CalendarPage.handleQuickSchedule on 2026-02-16 00:00 also avoids 00:00-01:00
    class SemBDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(2026, 1, 16, 0, 0, 0);
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }
      static now() {
        return new RealDate(2026, 1, 16, 0, 0, 0).getTime();
      }
    }
    globalThis.Date = SemBDate as unknown as DateConstructor;

    const db = buildBaseDb({
      semesters: [semA, semB],
      courses: [overnightCourse],
      tasks: [unscheduledTask],
    });
    (window as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, val: unknown) => {
        (db as Record<string, unknown>)[key] = val;
        return db;
      }),
    };

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    // 从左侧待排区点「快捷排入空档」
    const quickBtn = await screen.findByRole('button', { name: '快捷排入空档' });
    fireEvent.click(quickBtn);

    await waitFor(() => expect(saveTaskMock).toHaveBeenCalledTimes(1));
    const scheduledTask = saveTaskMock.mock.calls[0][0];
    expect(scheduledTask.planDate).toBe('2026-02-16');
    expect(scheduledTask.startTime).toBe('01:00');
    expect(scheduledTask.endTime).toBe('01:30');
  });

  it('AUD-046: advances CalendarPage on first midnight rollover with dayStartHour=0, and protects dirty WeeklyReviewModal draft when external startDate changes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 2026-05-10 23:59:50 (周日) -> 跨零点后进入 2026-05-11 (周一，下一周)
    vi.setSystemTime(new Date(2026, 4, 10, 23, 59, 50));

    const db = buildBaseDb();
    (window as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, val: unknown) => {
        (db as Record<string, unknown>)[key] = val;
        return db;
      }),
    };

    const { unmount } = render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    // 初始加载在 2026-05-04 ~ 2026-05-10 周，打开「本周概览」确认当前周范围
    await waitFor(() => {
      expect(document.getElementById('cal-month-title')).toHaveTextContent('2026 年 5 月');
    });
    fireEvent.click(screen.getByRole('button', { name: '本周概览' }));
    expect(await screen.findByText(/5\/4\s*–\s*5\/10/)).toBeInTheDocument();

    // 跨过第一次午夜到 2026-05-11 00:00:25 -> 周范围自动滚动到 5/11 – 5/17
    await act(async () => {
      vi.advanceTimersByTime(35_000);
    });
    await waitFor(() => {
      expect(screen.getByText(/5\/11\s*–\s*5\/17/)).toBeInTheDocument();
    });
    unmount();
    vi.useRealTimers();

    // 2) WeeklyReviewModal 有未保存草稿时，外部 startDate 变更应弹二次确认而非静默覆写
    const { rerender } = render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={vi.fn()}
          startDate={dayjs('2026-05-11')}
          endDate={dayjs('2026-05-17')}
        />
      </AntdApp>,
    );

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: /保\s*存/ })).not.toBeDisabled();
    });
    fireEvent.click(within(dialog).getByRole('tab', { name: '下周计划' }));
    const notesTextarea = await within(dialog).findByTestId('weekly-review-plan-notes');
    fireEvent.change(notesTextarea, { target: { value: '未保存的重要周回顾草稿' } });
    await waitFor(() => {
      expect(notesTextarea).toHaveValue('未保存的重要周回顾草稿');
    });

    rerender(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={vi.fn()}
          startDate={dayjs('2026-05-04')}
          endDate={dayjs('2026-05-10')}
        />
      </AntdApp>,
    );

    const continueBtn = await screen.findByRole('button', { name: '继续编辑' });
    fireEvent.click(continueBtn);

    // 保留原周草稿，未被清空覆盖
    expect(within(dialog).getByTestId('weekly-review-plan-notes')).toHaveValue('未保存的重要周回顾草稿');
  });

  it('AUD-059: WeeklyReflectionLauncherModal opens confirm dialog on undo conflict and invokes undoReflectionLetterAction with force: true', async () => {
    const confirmedLetter: ReflectionLetter = {
      id: 'letter-conf',
      weekStart: '2026-03-02',
      weekEnd: '2026-03-08',
      generatedAt: '2026-03-08T20:00:00.000Z',
      observations: [
        {
          dimension: 'task',
          text: '上周任务完成稳定。',
          dataStatus: 'sufficient',
          evidence: ['任务记录'],
        },
      ],
      suggestedAction: {
        title: '整理英语错题',
        status: 'confirmed',
        confirmedTaskId: 'task-created-from-letter',
      },
      encouragement: '继续加油。',
      privacyLevel: 'S1-local',
      derivedFrom: ['tasks'],
      createdAt: '2026-03-08T20:00:00.000Z',
      updatedAt: '2026-03-08T20:00:00.000Z',
      deletedAt: null,
    };

    listActiveReflectionLettersMock.mockResolvedValue([confirmedLetter]);
    undoReflectionLetterActionMock
      .mockResolvedValueOnce({
        ok: false,
        conflict: true,
        reason: '任务已被用户改过标题',
      })
      .mockResolvedValueOnce({
        ok: true,
      });

    (window as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => buildBaseDb()),
      dbUpdate: vi.fn(async () => buildBaseDb()),
    };

    render(
      <AntdApp>
        <WeeklyReflectionLauncherModal
          visible
          onClose={vi.fn()}
          viewedWeekStart="2026-03-02"
          viewedWeekEnd="2026-03-08"
          viewedDate="2026-03-09"
          dayStartHour={0}
          onOpenHandwrittenReview={vi.fn()}
        />
      </AntdApp>,
    );

    await screen.findByTestId('weekly-reflection-launcher-modal');
    fireEvent.click(await screen.findByTestId('weekly-reflection-letter-view-letter-conf'));

    const undoBtn = await screen.findByTestId('weekly-reflection-undo-action');
    fireEvent.click(undoBtn);

    expect((await screen.findAllByText('任务已被手动修改，确认强制撤销？')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '仍要撤销' }));

    await waitFor(() => {
      expect(undoReflectionLetterActionMock).toHaveBeenCalledTimes(2);
    });
    expect(undoReflectionLetterActionMock).toHaveBeenNthCalledWith(
      2,
      confirmedLetter,
      undefined,
      { force: true, dayStartHour: 0 },
    );
  });
});
