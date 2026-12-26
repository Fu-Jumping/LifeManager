import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, Course, CourseException, DBData, ReflectionLetter, Semester, Task, WeeklyReview } from './types';
import { DEFAULT_SETTINGS } from './shared/settings';
import { createCalendarCommands } from './commands/calendar';
import type { CalendarRepository } from './repositories/calendarRepository';
import { resolveActiveCourseSessionsForWeek } from './pages/Calendar/utils';
import SemesterConfigModal from './pages/Calendar/components/SemesterConfigModal';
import CourseEditModal from './pages/Calendar/components/CourseEditModal';
import CourseDetailModal from './pages/Calendar/components/CourseDetailModal';
import CalendarInspector from './pages/Calendar/components/CalendarInspector';
import WeeklyReviewModal from './pages/Calendar/components/WeeklyReviewModal';
import WeeklyReflectionLauncherModal from './pages/Calendar/components/WeeklyReflectionLauncherModal';
import WeekView from './pages/Calendar/components/WeekView';
import { getDB } from './services/db';
import { saveWeeklyReview } from './commands/weeklyReviews';
import { listActiveReflectionLetters } from './commands/reflectionLetters';
import { readSettingsSnapshot } from './services/settingsSnapshot';
import { appRepository } from './repositories/appRepository';

vi.mock('./components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    readOnly,
    placeholder,
  }: {
    value: string;
    onChange: (val?: string) => void;
    readOnly?: boolean;
    placeholder?: string;
  }) => (
    <textarea
      data-testid="mock-markdown-editor"
      value={value}
      readOnly={readOnly}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

vi.mock('./services/db', async () => {
  const actual = await vi.importActual<typeof import('./services/db')>('./services/db');
  return {
    ...actual,
    getDB: vi.fn(),
  };
});

vi.mock('./commands/weeklyReviews', async () => {
  const actual = await vi.importActual<typeof import('./commands/weeklyReviews')>('./commands/weeklyReviews');
  return {
    ...actual,
    saveWeeklyReview: vi.fn(),
  };
});

vi.mock('./commands/reflectionLetters', async () => {
  const actual = await vi.importActual<typeof import('./commands/reflectionLetters')>('./commands/reflectionLetters');
  return {
    ...actual,
    listActiveReflectionLetters: vi.fn(),
  };
});

vi.mock('./services/settingsSnapshot', async () => {
  const actual = await vi.importActual<typeof import('./services/settingsSnapshot')>('./services/settingsSnapshot');
  return {
    ...actual,
    readSettingsSnapshot: vi.fn(),
  };
});

vi.mock('./commands/calendar', async () => {
  const actual = await vi.importActual<typeof import('./commands/calendar')>('./commands/calendar');
  return {
    ...actual,
    saveSemesterConfig: vi.fn(actual.saveSemesterConfig),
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

const makeCourse = (overrides: Partial<Course> = {}): Course => ({
  id: 'course-1',
  name: 'Distributed Systems',
  color: '#10b981',
  schedule: [
    {
      id: 'slot-1',
      dayOfWeek: 4, // Thursday (2026-12-10)
      startTime: '08:00',
      endTime: '09:30',
      weekType: 'all',
      startWeek: 1,
      endWeek: 16,
    },
  ],
  semesterId: 'sem-1',
  createdAt: '2026-09-01T08:00:00.000Z',
  updatedAt: '2026-09-01T08:00:00.000Z',
  ...overrides,
});

const makeSemester = (overrides: Partial<Semester> = {}): Semester => ({
  id: 'sem-1',
  name: '2026 Autumn',
  startDate: '2026-09-02',
  totalWeeks: 16,
  isCurrent: true,
  createdAt: '2026-09-01T08:00:00.000Z',
  updatedAt: '2026-09-01T08:00:00.000Z',
  ...overrides,
});

const renderWithApp = (ui: React.ReactElement) => render(<AntdApp>{ui}</AntdApp>);

describe('Batch 2C Calendar & Courses (AUD-073, AUD-074, AUD-150, AUD-151, AUD-178, AUD-184, AUD-185)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('AUD-073: WeeklyReviewModal locks editors during load/save and preserves concurrent post-save edits', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-10T10:00:00'));

    let resolveGetDb!: (value: DBData) => void;
    vi.mocked(getDB).mockReturnValueOnce(
      new Promise<DBData>((resolve) => {
        resolveGetDb = resolve;
      }),
    );

    const existingReview: WeeklyReview = {
      id: 'rev-1',
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      content: 'Initial review',
      nextWeekPlan: '补充说明：\nInitial notes',
      createdAt: '2026-12-07T08:00:00.000Z',
      updatedAt: '2026-12-07T08:00:00.000Z',
    };

    renderWithApp(
      <WeeklyReviewModal
        visible={true}
        onCancel={vi.fn()}
        startDate={dayjs('2026-12-07')}
        endDate={dayjs('2026-12-13')}
      />,
    );

    // While loading === true, MarkdownEditor must be readOnly
    const mdEditor = screen.getByTestId('mock-markdown-editor') as HTMLTextAreaElement;
    expect(mdEditor.readOnly).toBe(true);

    // Switch to 下周计划 tab and check DSTextarea disabled while loading
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: '下周计划' }));
    });
    const planNotes = screen.getByTestId('weekly-review-plan-notes') as HTMLTextAreaElement;
    expect(planNotes.disabled).toBe(true);

    // Resolve getDB
    await act(async () => {
      resolveGetDb(makeBaseDB({ weeklyReviews: [existingReview] }));
    });

    await waitFor(() => {
      expect((screen.getByTestId('mock-markdown-editor') as HTMLTextAreaElement).readOnly).toBe(false);
      expect((screen.getByTestId('weekly-review-plan-notes') as HTMLTextAreaElement).disabled).toBe(false);
    });

    // Edit plan notes and trigger slow save
    await act(async () => {
      fireEvent.change(screen.getByTestId('weekly-review-plan-notes'), {
        target: { value: 'Edited plan notes' },
      });
    });

    let resolveSave!: (value: { review: WeeklyReview; reviews: WeeklyReview[]; created: boolean }) => void;
    vi.mocked(saveWeeklyReview).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSave = resolve;
      }),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /保存/ }));
    });

    // While saving === true, editors must be locked
    expect((screen.getByTestId('mock-markdown-editor') as HTMLTextAreaElement).readOnly).toBe(true);
    expect((screen.getByTestId('weekly-review-plan-notes') as HTMLTextAreaElement).disabled).toBe(true);

    await act(async () => {
      resolveSave({
        review: {
          ...existingReview,
          nextWeekPlan: '补充说明：\nEdited plan notes',
          updatedAt: '2026-12-10T10:05:00.000Z',
        },
        reviews: [
          {
            ...existingReview,
            nextWeekPlan: '补充说明：\nEdited plan notes',
            updatedAt: '2026-12-10T10:05:00.000Z',
          },
        ],
        created: false,
      });
    });

    await waitFor(() => {
      expect((screen.getByTestId('weekly-review-plan-notes') as HTMLTextAreaElement).disabled).toBe(false);
      expect((screen.getByTestId('weekly-review-plan-notes') as HTMLTextAreaElement).value).toBe('Edited plan notes');
    });
  });

  it('AUD-074: WeeklyReflectionLauncherModal guards stale async snapshots, disables controls while loading, and tracks logicalToday', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-10T10:00:00'));

    let resolveLetters1!: (letters: ReflectionLetter[]) => void;
    let resolveSettings1!: (settings: AppSettings) => void;

    vi.mocked(listActiveReflectionLetters).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveLetters1 = resolve;
      }),
    );
    vi.mocked(readSettingsSnapshot).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSettings1 = resolve;
      }),
    );

    const { rerender } = renderWithApp(
      <WeeklyReflectionLauncherModal
        visible={true}
        onClose={vi.fn()}
        viewedWeekStart="2026-12-07"
        viewedWeekEnd="2026-12-13"
        viewedDate="2026-12-10"
        dayStartHour={0}
        onOpenAIAssistant={vi.fn()}
        onOpenHandwrittenReview={vi.fn()}
      />,
    );

    // While loading & settingsLoading, launch button & schedule switch must be disabled
    expect(screen.getByTestId('weekly-reflection-launch-conversation')).toBeDisabled();
    expect(screen.getByTestId('weekly-reflection-schedule-switch')).toBeDisabled();

    // Close modal before first async resolves
    rerender(
      <AntdApp>
        <WeeklyReflectionLauncherModal
          visible={false}
          onClose={vi.fn()}
          viewedWeekStart="2026-12-07"
          viewedWeekEnd="2026-12-13"
          viewedDate="2026-12-10"
          dayStartHour={0}
          onOpenAIAssistant={vi.fn()}
          onOpenHandwrittenReview={vi.fn()}
        />
      </AntdApp>,
    );

    // Reopen with fresh responses
    const freshLetter: ReflectionLetter = {
      id: 'letter-fresh',
      weekStart: '2026-12-04',
      weekEnd: '2026-12-10',
      generatedAt: '2026-12-10T09:00:00.000Z',
      observations: [],
      suggestedAction: { title: 'Fresh Action', status: 'suggested' },
      encouragement: 'Keep going',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
    };
    const staleLetter: ReflectionLetter = {
      ...freshLetter,
      id: 'letter-stale',
      weekStart: '2026-11-27',
      weekEnd: '2026-12-03',
    };

    vi.mocked(listActiveReflectionLetters).mockResolvedValueOnce([freshLetter]);
    vi.mocked(readSettingsSnapshot).mockResolvedValueOnce({
      ...DEFAULT_SETTINGS,
      ai: {
        ...DEFAULT_SETTINGS.ai,
        weeklyReflectionSchedule: { enabled: true, weekday: 'saturday' },
      },
    });

    rerender(
      <AntdApp>
        <WeeklyReflectionLauncherModal
          visible={true}
          onClose={vi.fn()}
          viewedWeekStart="2026-12-07"
          viewedWeekEnd="2026-12-13"
          viewedDate="2026-12-10"
          dayStartHour={0}
          onOpenAIAssistant={vi.fn()}
          onOpenHandwrittenReview={vi.fn()}
        />
      </AntdApp>,
    );

    // Resolve stale calls AFTER reopen
    await act(async () => {
      resolveLetters1([staleLetter]);
      resolveSettings1({
        ...DEFAULT_SETTINGS,
        ai: {
          ...DEFAULT_SETTINGS.ai,
          weeklyReflectionSchedule: { enabled: false, weekday: 'monday' },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('weekly-reflection-letter-view-letter-fresh')).toBeInTheDocument();
      expect(screen.queryByTestId('weekly-reflection-letter-view-letter-stale')).not.toBeInTheDocument();
      expect(screen.getByTestId('weekly-reflection-launch-conversation')).not.toBeDisabled();
      expect(screen.getByTestId('weekly-reflection-schedule-switch')).toHaveAttribute('aria-checked', 'true');
    });
  });

  it('AUD-150: calendar commands use startOfWeek without appRepository bleed, and SemesterConfigModal suggests next week cleanly', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-10T10:00:00'));

    const readCollectionSpy = vi.spyOn(appRepository, 'readCollection');
    let semesters: Semester[] = [
      makeSemester({ id: 'sem-1', startDate: '2026-09-02', totalWeeks: 16 }),
    ];
    const mockRepo: CalendarRepository = {
      readCourses: async () => [],
      writeCourses: async (c) => c,
      readCourseExceptions: async () => [],
      writeCourseExceptions: async (ex) => ex,
      readSemesters: async () => semesters,
      writeSemesters: async (s) => {
        semesters = s;
        return s;
      },
    };

    const cmds = createCalendarCommands({ calendarRepository: mockRepo });
    // 2026-09-02 (Wed) with startOfWeek=1 spans 2026-08-31..2026-12-20; 2026-12-18 falls inside week 16 -> overlap!
    await expect(
      cmds.saveSemesterConfig({
        name: 'Conflict Semester',
        startDate: '2026-12-18',
        totalWeeks: 16,
        startOfWeek: 1,
      }),
    ).rejects.toThrow();
    expect(readCollectionSpy).not.toHaveBeenCalled();

    // Modal test: legacy semester with totalWeeks = 0 & invalid startDate -> displays 16 周;
    // valid semester 2026-09-02 (16w) -> 新建学期 suggests 2026-12-21 (no skipped week!)
    const validSem = makeSemester({ id: 'sem-valid', name: 'Valid Sem', startDate: '2026-09-02', totalWeeks: 16, isCurrent: true });
    const legacySem = makeSemester({ id: 'sem-legacy', name: 'Legacy Sem', startDate: 'invalid-date', totalWeeks: 0, isCurrent: false });

    renderWithApp(
      <SemesterConfigModal
        visible={true}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        currentSemester={validSem}
        semesters={[validSem, legacySem]}
        startOfWeek={1}
        dayStartHour={0}
      />,
    );

    expect(screen.getByTestId('semester-row-sem-legacy')).toHaveTextContent('16 周');

    await act(async () => {
      fireEvent.click(screen.getByTestId('semester-create-new-btn'));
    });

    // Suggested startDate should be 2026-12-21 (Monday right after 2026-12-20, not 2026-12-28!)
    const startInput = screen.getByPlaceholderText('请选择开始日期') as HTMLInputElement;
    expect(startInput.value).toBe('2026-12-21');
  });

  it('AUD-151: WeekView detects cross-boundary early & late events and expands full grid on toggle', async () => {
    const dbData = makeBaseDB({
      tasks: [
        makeTask({
          id: 'early-task',
          title: 'Early Cross',
          dateMode: 'single',
          planDate: '2026-12-10',
          startDate: '2026-12-10',
          startTime: '06:00',
          endTime: '08:00',
        }),
        makeTask({
          id: 'late-task',
          title: 'Late Cross',
          dateMode: 'single',
          planDate: '2026-12-10',
          startDate: '2026-12-10',
          startTime: '21:30',
          endTime: '23:30',
        }),
      ],
    });

    renderWithApp(
      <WeekView
        date={dayjs('2026-12-10')}
        data={dbData}
        startHour={7}
        endHour={23}
        startOfWeek={1}
        logicalToday={dayjs('2026-12-10')}
        now={dayjs('2026-12-10T10:00:00')}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const earlyToggle = screen.getByTestId('week-view-early-hours-toggle');
    const lateToggle = screen.getByTestId('week-view-late-hours-toggle');
    expect(earlyToggle).toHaveTextContent('另有 1 项日程');
    expect(lateToggle).toHaveTextContent('另有 1 项日程');

    await act(async () => {
      fireEvent.click(earlyToggle);
      fireEvent.click(lateToggle);
    });

    expect(screen.getByText('06:00')).toBeInTheDocument();
    expect(screen.getByText('24:00')).toBeInTheDocument();
  });

  it('AUD-178: mutually excludes cancel/modify course exceptions while keeping note, dedupes legacy multi-slot move, and labels whole-day exceptions', async () => {
    let exceptions: CourseException[] = [
      {
        id: 'ex-note',
        courseId: 'c1',
        originalDate: '2026-12-10',
        originalStartTime: '08:00',
        type: 'note',
        note: 'Bring textbook',
        createdAt: '2026-12-01T08:00:00.000Z',
        updatedAt: '2026-12-01T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'ex-modify',
        courseId: 'c1',
        originalDate: '2026-12-10',
        originalStartTime: '08:00',
        type: 'modify',
        newDate: '2026-12-11',
        newStartTime: '14:00',
        newEndTime: '15:30',
        createdAt: '2026-12-01T08:00:00.000Z',
        updatedAt: '2026-12-01T08:00:00.000Z',
        deletedAt: null,
      },
    ];

    const mockRepo: CalendarRepository = {
      readCourses: async () => [],
      writeCourses: async (c) => c,
      readCourseExceptions: async () => exceptions,
      writeCourseExceptions: async (next) => {
        exceptions = next;
        return next;
      },
      readSemesters: async () => [],
      writeSemesters: async (s) => s,
    };
    const cmds = createCalendarCommands({ calendarRepository: mockRepo });

    // Saving cancel over active modify must soft-delete ex-modify while keeping ex-note active
    await cmds.saveCourseException(
      {
        id: 'ex-cancel',
        courseId: 'c1',
        originalDate: '2026-12-10',
        originalStartTime: '08:00',
        type: 'cancel',
      },
      '2026-12-02T08:00:00.000Z',
    );
    expect(exceptions.find((e) => e.id === 'ex-modify')?.deletedAt).toBeTruthy();
    expect(exceptions.find((e) => e.id === 'ex-cancel')?.deletedAt).toBeNull();
    expect(exceptions.find((e) => e.id === 'ex-note')?.deletedAt).toBeNull();

    // Saving modify back over active cancel must soft-delete ex-cancel while keeping ex-note active
    await cmds.saveCourseException(
      {
        id: 'ex-modify-2',
        courseId: 'c1',
        originalDate: '2026-12-10',
        originalStartTime: '08:00',
        type: 'modify',
        newDate: '2026-12-12',
        newStartTime: '10:00',
        newEndTime: '11:30',
      },
      '2026-12-03T08:00:00.000Z',
    );
    expect(exceptions.find((e) => e.id === 'ex-cancel')?.deletedAt).toBeTruthy();
    expect(exceptions.find((e) => e.id === 'ex-modify-2')?.deletedAt).toBeNull();
    expect(exceptions.find((e) => e.id === 'ex-note')?.deletedAt).toBeNull();

    // Legacy !originalStartTime modify on course with 2 slots on Thursday (2026-12-10) moving to Friday 14:00 emits single deduped block
    const multiSlotCourse = makeCourse({
      id: 'c-multi',
      schedule: [
        { id: 's1', dayOfWeek: 4, startTime: '08:00', endTime: '09:30', weekType: 'all', startWeek: 1, endWeek: 16 },
        { id: 's2', dayOfWeek: 4, startTime: '10:00', endTime: '11:30', weekType: 'all', startWeek: 1, endWeek: 16 },
      ],
    });
    const legacyModify: CourseException = {
      id: 'ex-legacy-whole',
      courseId: 'c-multi',
      originalDate: '2026-12-10',
      type: 'modify',
      newDate: '2026-12-11',
      newStartTime: '14:00',
      newEndTime: '15:30',
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
      deletedAt: null,
    };
    const weekDays = Array.from({ length: 7 }, (_, i) => dayjs('2026-12-07').add(i, 'day'));
    const sessions = resolveActiveCourseSessionsForWeek(
      [multiSlotCourse],
      weekDays,
      1,
      [legacyModify],
      makeSemester({ startDate: '2026-12-07' }),
    );
    const movedSessions = sessions.filter((s) => s.dateStr === '2026-12-11' && s.startTime === '14:00');
    expect(movedSessions).toHaveLength(1);

    // CourseEditModal renders "整日该课程" when !originalStartTime
    renderWithApp(
      <CourseEditModal
        visible={true}
        course={multiSlotCourse}
        courseExceptions={[legacyModify]}
        semesters={[makeSemester()]}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );
    expect(screen.getByTestId('course-edit-exception-row-ex-legacy-whole')).toHaveTextContent('整日该课程');
  });

  it('AUD-184: CalendarInspector sorts week tasks first without 80-item truncation, preserves soft-deleted linkedTaskIds, and CourseDetailModal separates slot tasks cap at 3', async () => {
    const weekDays = Array.from({ length: 7 }, (_, i) => dayjs('2026-12-07').add(i, 'day'));
    const nonWeekTasks = Array.from({ length: 90 }, (_, idx) =>
      makeTask({
        id: `other-task-${idx}`,
        title: `Other Task ${idx}`,
        planDate: '2026-12-25',
        startDate: '2026-12-25',
        updatedAt: '2026-12-05T08:00:00.000Z',
      }),
    );
    const currentWeekPast80 = makeTask({
      id: 'week-task-99',
      title: 'Week Task Past 80',
      planDate: '2026-12-10',
      startDate: '2026-12-10',
      updatedAt: '2026-12-01T08:00:00.000Z',
    });
    const softDeletedLinked = makeTask({
      id: 'linked-deleted',
      title: 'Deleted Linked',
      deletedAt: '2026-12-09T08:00:00.000Z',
    });
    const activeLinked = makeTask({
      id: 'linked-active',
      title: 'Active Linked',
      planDate: '2026-12-10',
      startDate: '2026-12-10',
    });
    const allTasks = [...nonWeekTasks, currentWeekPast80, softDeletedLinked, activeLinked];

    const course = makeCourse({
      id: 'course-1',
      linkedTaskIds: ['linked-deleted', 'linked-active'],
    });
    const onCourseUpdate = vi.fn();

    renderWithApp(
      <CalendarInspector
        open={true}
        weekDays={weekDays}
        weekNum={1}
        startHour={7}
        endHour={23}
        logicalToday={dayjs('2026-12-10')}
        now={dayjs('2026-12-10T10:00:00')}
        courses={[course]}
        weekTasks={[currentWeekPast80, activeLinked]}
        allTasks={allTasks}
        courseExceptions={[]}
        layers={{
          courses: true,
          study: true,
          work: true,
          life: true,
        }}
        selected={{ type: 'course', id: 'course-1', scheduleId: 'slot-1', sessionDate: '2026-12-10' }}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        onCourseEdit={vi.fn()}
        onCourseDetail={vi.fn()}
        onCourseUpdate={onCourseUpdate}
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
      />,
    );

    const select = screen.getByLabelText('选择要关联的任务') as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value).filter(Boolean);
    // Current-week task beyond index 80 must be present and prioritized first!
    expect(optionValues).toContain('week-task-99');
    expect(optionValues[0]).toBe('week-task-99');
    expect(optionValues.length).toBeGreaterThan(80);

    // Adding 'week-task-99' must retain soft-deleted 'linked-deleted' in linkedTaskIds
    await act(async () => {
      fireEvent.change(select, { target: { value: 'week-task-99' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '添加' }));
    });
    expect(onCourseUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        linkedTaskIds: ['linked-deleted', 'linked-active', 'week-task-99'],
      }),
    );

    // CourseDetailModal: 3 cross-day linkedTaskIds must NOT block adding a slot task (slot cap is 3 separately)
    const crossDayLinked = [
      makeTask({ id: 'cl-1', title: 'Linked 1', planDate: '2026-12-20', startDate: '2026-12-20' }),
      makeTask({ id: 'cl-2', title: 'Linked 2', planDate: '2026-12-21', startDate: '2026-12-21' }),
      makeTask({ id: 'cl-3', title: 'Linked 3', planDate: '2026-12-22', startDate: '2026-12-22' }),
    ];
    const onAddTask = vi.fn();
    renderWithApp(
      <CourseDetailModal
        visible={true}
        onCancel={vi.fn()}
        course={makeCourse({ linkedTaskIds: ['cl-1', 'cl-2', 'cl-3'] })}
        schedule={course.schedule[0]}
        date="2026-12-10"
        exceptions={[]}
        tasks={crossDayLinked}
        onEditCourse={vi.fn()}
        onAddTask={onAddTask}
        onRefresh={vi.fn()}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId('course-detail-add-task'));
    });
    expect(onAddTask).toHaveBeenCalledTimes(1);
  });

  it('AUD-185: WeekView sets title tooltips, applies is-crowded on 3+ overlaps, and hides unselected micro resize handles in CSS', () => {
    const dbData = makeBaseDB({
      tasks: [
        makeTask({ id: 'ov-1', title: 'Overlap 1', planDate: '2026-12-10', startDate: '2026-12-10', startTime: '10:00', endTime: '11:00' }),
        makeTask({ id: 'ov-2', title: 'Overlap 2', planDate: '2026-12-10', startDate: '2026-12-10', startTime: '10:00', endTime: '11:00' }),
        makeTask({ id: 'ov-3', title: 'Overlap 3', planDate: '2026-12-10', startDate: '2026-12-10', startTime: '10:00', endTime: '11:00' }),
        makeTask({ id: 'micro-1', title: 'Micro 15m', planDate: '2026-12-11', startDate: '2026-12-11', startTime: '12:00', endTime: '12:15' }),
      ],
    });

    const { container } = renderWithApp(
      <WeekView
        date={dayjs('2026-12-10')}
        data={dbData}
        startHour={7}
        endHour={23}
        startOfWeek={1}
        logicalToday={dayjs('2026-12-10')}
        now={dayjs('2026-12-10T10:00:00')}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const blocks = Array.from(container.querySelectorAll('.cal-event-block'));
    expect(blocks.length).toBe(4);
    expect(blocks.every((b) => Boolean(b.getAttribute('title')))).toBe(true);
    const crowdedBlocks = blocks.filter((b) => b.classList.contains('is-crowded'));
    expect(crowdedBlocks).toHaveLength(3);

    const fs = process.getBuiltinModule('fs');
    const path = process.getBuiltinModule('path');
    const cssText = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/Calendar/calendar-prototype.css'),
      'utf8',
    );
    expect(cssText).toMatch(/\.cal-event-block\.is-crowded/);
    expect(cssText).toMatch(/\.cal-event-block\.is-micro:not\(\.is-selected\)\s*\.cal-ev__resize\s*\{[^}]*display:\s*none;/);
    expect(cssText).toMatch(/\.cal-event-block\.is-micro\.is-selected\s*\.cal-ev__resize\s*\{[^}]*block-size:\s*3px;/);
  });
});
