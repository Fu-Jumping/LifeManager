import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCalendarCommands } from '../../../commands/calendar';
import type { CalendarRepository } from '../../../repositories/calendarRepository';
import { mergeSettings } from '../../../shared/settings';
import type {
  Course,
  CourseException,
  DBData,
  Semester,
  SleepRecord,
  Task,
  WeeklyReview,
} from '../../../types';
import WeeklySummaryExport from '../../../components/WeeklySummaryExport';
import { formatExportIsoWeekBadge } from '../../../components/summary-export/exportFormatters';
import CalendarPage from '../index';
import CalendarInspector from '../components/CalendarInspector';
import CalendarLeftRail from '../components/CalendarLeftRail';
import CourseEditModal from '../components/CourseEditModal';
import SemesterConfigModal from '../components/SemesterConfigModal';
import WeeklyReviewModal from '../components/WeeklyReviewModal';
import { planCourseExceptionReconciliation } from '../utils';

const ANCHOR_ISO = '2026-12-26T10:00:00';
const ANCHOR_DATE = '2026-12-26';

const createEmptyDb = (overrides: Partial<DBData> = {}): DBData => ({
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
  dietFavorites: [],
  waterRecords: [],
  settings: mergeSettings(undefined),
  ...overrides,
});

const {
  dbState,
  getDbMock,
  updateDbMock,
  writeDbMock,
  replaceAllDataMock,
  pendingWeeklyReviewUpdate,
  captureExportDomMock,
} = vi.hoisted(() => ({
  dbState: {
    current: null as DBData | null,
  },
  getDbMock: vi.fn<() => Promise<DBData>>(),
  updateDbMock: vi.fn<(key: keyof DBData, value: unknown) => Promise<DBData>>(),
  writeDbMock: vi.fn<(patch: Partial<DBData>) => Promise<DBData>>(),
  replaceAllDataMock: vi.fn<(snapshot: Partial<DBData>) => Promise<DBData>>(),
  pendingWeeklyReviewUpdate: {
    defer: false,
    resolve: null as ((db: DBData) => void) | null,
  },
  captureExportDomMock: vi.fn<(el: HTMLElement) => string>(),
}));

vi.mock('../../../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/db')>();
  return {
    ...actual,
    getDB: () => getDbMock(),
    updateDB: (key: keyof DBData, value: unknown) => updateDbMock(key, value),
    writeDB: (patch: Partial<DBData>) => writeDbMock(patch),
    replaceAllData: (snapshot: Partial<DBData>) => replaceAllDataMock(snapshot),
  };
});

vi.mock('../../../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    readOnly,
  }: {
    value?: string;
    onChange?: (val?: string) => void;
    readOnly?: boolean;
  }) => (
    <textarea
      aria-label="本周复盘编辑器"
      value={value ?? ''}
      readOnly={Boolean(readOnly)}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

vi.mock('../../../utils/exportRender', () => ({
  waitForExportContainerReady: async (ref: { current: HTMLElement | null }) => {
    if (!ref.current) {
      throw new Error('Export container not ready');
    }
    return ref.current;
  },
}));

vi.mock('../../../utils/exportCapture', () => ({
  buildExportHtml2CanvasOptions: () => ({}),
  captureElementToPngDataUrl: async (element: HTMLElement) => {
    captureExportDomMock(element);
    return 'data:image/png;base64,mock';
  },
}));

vi.mock('../../../services/mediaAuthorization', () => ({
  authorizeLocalMarkdownMedia: vi.fn(async () => undefined),
}));

const makeSemester = (overrides: Partial<Semester> & Pick<Semester, 'id' | 'name' | 'startDate'>): Semester => ({
  totalWeeks: 16,
  isCurrent: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const makeCourse = (overrides: Partial<Course> & Pick<Course, 'id' | 'name'>): Course => ({
  color: '#1677ff',
  schedule: [],
  semesterId: 'default',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const makeException = (
  overrides: Partial<CourseException> & Pick<CourseException, 'id' | 'courseId' | 'originalDate' | 'type'>,
): CourseException => ({
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const makeTask = (overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => ({
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

describe('Batch 3C — Calendar & Courses', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(ANCHOR_ISO));
    localStorage.clear();
    dbState.current = createEmptyDb();
    pendingWeeklyReviewUpdate.defer = false;
    pendingWeeklyReviewUpdate.resolve = null;
    vi.clearAllMocks();

    getDbMock.mockImplementation(async () => dbState.current ?? createEmptyDb());
    updateDbMock.mockImplementation(async (key, value) => {
      const next = {
        ...(dbState.current ?? createEmptyDb()),
        [key]: value,
      };
      if (key === 'weeklyReviews' && pendingWeeklyReviewUpdate.defer) {
        return new Promise<DBData>((resolve) => {
          pendingWeeklyReviewUpdate.resolve = (resolvedDb) => {
            dbState.current = resolvedDb;
            resolve(resolvedDb);
          };
        }).then(() => next);
      }
      dbState.current = next;
      return next;
    });
    writeDbMock.mockImplementation(async (patch) => {
      const next = {
        ...(dbState.current ?? createEmptyDb()),
        ...patch,
      };
      dbState.current = next;
      return next;
    });
    replaceAllDataMock.mockImplementation(async (snapshot) => {
      const next = createEmptyDb(snapshot);
      dbState.current = next;
      return next;
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  describe('AUD-207: multi-semester & multi-slot course exception reconciliation', () => {
    it('reconciles a default-semester exception belonging to Semester A while Semester B is current', () => {
      const semA = makeSemester({
        id: 'sem-a',
        name: '2025-2026 第二学期',
        startDate: '2026-03-02',
        totalWeeks: 16,
        isCurrent: false,
      });
      const semB = makeSemester({
        id: 'sem-b',
        name: '2026-2027 第一学期',
        startDate: '2026-09-07',
        totalWeeks: 16,
        isCurrent: true,
      });

      const oldSlots = [
        {
          id: 'slot-1',
          dayOfWeek: 1,
          startTime: '08:00',
          endTime: '09:30',
          weekType: 'all' as const,
          startWeek: 1,
          endWeek: 16,
        },
      ];
      const movedTimeSlots = [
        {
          ...oldSlots[0],
          startTime: '09:00',
          endTime: '10:30',
        },
      ];
      const movedDaySlots = [
        {
          ...oldSlots[0],
          dayOfWeek: 2,
        },
      ];
      // 2026-03-09 is Week 2 Monday of Semester A (before Semester B starts)
      const exSemA = makeException({
        id: 'ex-sem-a',
        courseId: 'course-default',
        originalDate: '2026-03-09',
        originalStartTime: '08:00',
        type: 'modify',
        newDate: '2026-03-11',
        newStartTime: '14:00',
        newEndTime: '15:30',
      });

      const timeMovePlan = planCourseExceptionReconciliation({
        courseId: 'course-default',
        oldSchedules: oldSlots,
        newSchedules: movedTimeSlots,
        courseExceptions: [exSemA],
        semester: semB,
        semesters: [semA, semB],
        courseSemesterId: 'default',
        startOfWeek: 1,
      });
      expect(timeMovePlan.deleteIds).toEqual([]);
      expect(timeMovePlan.updates).toHaveLength(1);
      expect(timeMovePlan.updates[0]?.originalStartTime).toBe('09:00');

      const dayMovePlan = planCourseExceptionReconciliation({
        courseId: 'course-default',
        oldSchedules: oldSlots,
        newSchedules: movedDaySlots,
        courseExceptions: [exSemA],
        semester: semB,
        semesters: [semA, semB],
        courseSemesterId: 'default',
        startOfWeek: 1,
      });
      expect(dayMovePlan.updates).toEqual([]);
      expect(dayMovePlan.deleteIds).toEqual(['ex-sem-a']);
    });

    it('checks all matching same-day slots for legacy exceptions lacking originalStartTime', () => {
      const semB = makeSemester({
        id: 'sem-b',
        name: '2026-2027 第一学期',
        startDate: '2026-09-07',
        totalWeeks: 16,
        isCurrent: true,
      });
      const slotMorning = {
        id: 'slot-morning',
        dayOfWeek: 1,
        startTime: '08:00',
        endTime: '09:30',
        weekType: 'all' as const,
        startWeek: 1,
        endWeek: 16,
      };
      const slotAfternoon = {
        id: 'slot-afternoon',
        dayOfWeek: 1,
        startTime: '14:00',
        endTime: '15:30',
        weekType: 'all' as const,
        startWeek: 1,
        endWeek: 16,
      };
      const legacyEx = makeException({
        id: 'ex-legacy',
        courseId: 'course-multi',
        originalDate: '2026-09-14',
        type: 'cancel',
      });

      const narrowedPlan = planCourseExceptionReconciliation({
        courseId: 'course-multi',
        oldSchedules: [slotMorning, slotAfternoon],
        newSchedules: [slotAfternoon],
        courseExceptions: [legacyEx],
        semester: semB,
        semesters: [semB],
        courseSemesterId: semB.id,
        startOfWeek: 1,
      });
      expect(narrowedPlan.deleteIds).toEqual([]);
      expect(narrowedPlan.updates).toHaveLength(1);
      expect(narrowedPlan.updates[0]?.originalStartTime).toBe('14:00');

      const deletedPlan = planCourseExceptionReconciliation({
        courseId: 'course-multi',
        oldSchedules: [slotMorning, slotAfternoon],
        newSchedules: [{ ...slotMorning, dayOfWeek: 2 }],
        courseExceptions: [legacyEx],
        semester: semB,
        semesters: [semB],
        courseSemesterId: semB.id,
        startOfWeek: 1,
      });
      expect(deletedPlan.updates).toEqual([]);
      expect(deletedPlan.deleteIds).toEqual(['ex-legacy']);
    });

    it('loads all semesters in CourseEditModal to reconcile a default-semester course exception from an earlier semester', async () => {
      const semA = makeSemester({
        id: 'sem-a',
        name: '2025-2026 第二学期',
        startDate: '2026-03-02',
        totalWeeks: 16,
        isCurrent: false,
      });
      const semB = makeSemester({
        id: 'sem-b',
        name: '2026-2027 第一学期',
        startDate: '2026-09-07',
        totalWeeks: 16,
        isCurrent: true,
      });
      const course = makeCourse({
        id: 'course-sem-a',
        name: '离散数学',
        semesterId: 'default',
        schedule: [
          {
            id: 'slot-mon',
            dayOfWeek: 1,
            startTime: '08:00',
            endTime: '09:30',
            weekType: 'all',
            startWeek: 1,
            endWeek: 16,
          },
          {
            id: 'slot-wed',
            dayOfWeek: 3,
            startTime: '10:00',
            endTime: '11:30',
            weekType: 'all',
            startWeek: 1,
            endWeek: 16,
          },
        ],
      });
      const exSemA = makeException({
        id: 'ex-sem-a-modal',
        courseId: course.id,
        originalDate: '2026-03-09',
        originalStartTime: '08:00',
        type: 'cancel',
      });

      dbState.current = createEmptyDb({
        semesters: [semA, semB],
        courses: [course],
        courseExceptions: [exSemA],
      });

      const onSuccess = vi.fn();
      render(
        <AntdApp>
          <CourseEditModal
            visible
            course={course}
            courseExceptions={[exSemA]}
            semesters={[semA, semB]}
            onCancel={() => undefined}
            onSuccess={onSuccess}
          />
        </AntdApp>,
      );

      const removeFirstSlotBtn = await screen.findByTestId('course-edit-remove-schedule-0');
      fireEvent.click(removeFirstSlotBtn);
      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledTimes(1);
      });

      const storedEx = dbState.current?.courseExceptions.find((item) => item.id === exSemA.id);
      expect(storedEx?.deletedAt).toBeTruthy();
    });
  });

  describe('AUD-232: WeeklyReviewModal sleep dedupe & self-write DB_UPDATED_EVENT guard', () => {
    it('deduplicates weekly sleep records by date in weekly review stats', async () => {
      // Anchor to Sunday 2026-12-27 so isCurrentWeek && isEndOfWeek exports the current week (12-21..12-27)
      vi.setSystemTime(new Date('2026-12-27T10:00:00'));
      const olderSleep: SleepRecord = {
        id: 'sleep-old',
        date: '2026-12-21',
        bedTime: '01:00',
        wakeTime: '05:00',
        duration: 240,
        quality: 2,
        tags: [],
        createdAt: '2026-12-21T06:00:00.000Z',
        updatedAt: '2026-12-21T06:00:00.000Z',
      };
      const newerSleep: SleepRecord = {
        id: 'sleep-new',
        date: '2026-12-21',
        bedTime: '00:00',
        wakeTime: '08:00',
        duration: 480,
        quality: 5,
        tags: [],
        createdAt: '2026-12-21T09:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
      };

      dbState.current = createEmptyDb({
        sleepRecords: [olderSleep, newerSleep],
      });

      let capturedHtml = '';
      captureExportDomMock.mockImplementation((el) => {
        capturedHtml = el.textContent ?? '';
        return capturedHtml;
      });

      render(
        <AntdApp>
          <WeeklyReviewModal
            visible
            startDate={dayjs('2026-12-21')}
            endDate={dayjs('2026-12-27')}
            onCancel={() => undefined}
          />
        </AntdApp>,
      );

      const exportBtn = await screen.findByTestId('weekly-review-export-button');
      fireEvent.click(exportBtn);

      await waitFor(() => {
        expect(captureExportDomMock).toHaveBeenCalledTimes(1);
      });

      expect(capturedHtml).toContain('8h');
      expect(capturedHtml).toContain('5.0 分');
      expect(capturedHtml).not.toContain('6h');
      expect(capturedHtml).not.toContain('3.5 分');
    });

    it('ignores DB_UPDATED_EVENT while handleSave is actively saving', async () => {
      const existingReview: WeeklyReview = {
        id: 'rev-1',
        startDate: '2026-12-21',
        endDate: '2026-12-27',
        content: '初始复盘内容',
        nextWeekPlan: '',
        createdAt: '2026-12-21T10:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
      };
      dbState.current = createEmptyDb({
        weeklyReviews: [existingReview],
      });

      render(
        <AntdApp>
          <WeeklyReviewModal
            visible
            startDate={dayjs('2026-12-21')}
            endDate={dayjs('2026-12-27')}
            onCancel={() => undefined}
          />
        </AntdApp>,
      );

      const editor = await screen.findByLabelText('本周复盘编辑器');
      await waitFor(() => {
        expect((editor as HTMLTextAreaElement).value).toBe('初始复盘内容');
      });

      fireEvent.change(editor, { target: { value: '正在保存的新内容' } });
      pendingWeeklyReviewUpdate.defer = true;

      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(pendingWeeklyReviewUpdate.resolve).not.toBeNull();
      });
      const callsWhileSaving = getDbMock.mock.calls.length;

      // Dispatch both targeted weeklyReviews broadcast and full-refresh broadcast while saving is in-flight
      act(() => {
        window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
          detail: {
            key: 'weeklyReviews',
            value: [{ ...existingReview, id: 'rev-other', content: '外部旧内容' }],
          },
        }));
        window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
          detail: { key: 'all' },
        }));
      });

      expect((editor as HTMLTextAreaElement).value).toBe('正在保存的新内容');
      expect(getDbMock.mock.calls.length).toBe(callsWhileSaving);
      expect(screen.queryByText(/本周回顾记录已更新|原周回顾记录已被外部删除/)).not.toBeInTheDocument();

      await act(async () => {
        pendingWeeklyReviewUpdate.resolve?.({
          ...(dbState.current ?? createEmptyDb()),
          weeklyReviews: [{ ...existingReview, content: '正在保存的新内容' }],
        });
      });

      await waitFor(() => {
        expect(screen.getByText('保存成功')).toBeInTheDocument();
      });
      expect((editor as HTMLTextAreaElement).value).toBe('正在保存的新内容');
    });
  });

  describe('AUD-233: ISO week badge across year boundaries & Sunday start', () => {
    it('computes isoWeekYear and Sunday-start week midpoints accurately', () => {
      expect(formatExportIsoWeekBadge('2024-12-30')).toBe('2025 年 第 1 周');
      expect(formatExportIsoWeekBadge('2026-12-27', { endDate: '2027-01-02', startOfWeek: 0 })).toBe('2026 年 第 53 周');
      expect(formatExportIsoWeekBadge('2025-12-28', { endDate: '2026-01-03', startOfWeek: 0 })).toBe('2026 年 第 1 周');
    });

    it('renders the Sunday-start cross-year badge inside WeeklySummaryExport', () => {
      render(
        <WeeklySummaryExport
          startDate="2026-12-27"
          endDate="2027-01-02"
          startOfWeek={0}
          stats={{
            totalFocus: 120,
            avgFocus: 17,
            completionRate: '100%',
          }}
          dailyFocus={[]}
          tagDistribution={[]}
          habits={[]}
          reviewContent=""
          nextWeekPlan=""
        />,
      );

      expect(screen.getByText('2026 年 第 53 周')).toBeInTheDocument();
    });
  });

  describe('AUD-234: dynamic semester default name & left-rail / inspector summary alignment', () => {
    it('computes dynamic default semester name from anchored date instead of hardcoding 2025-2026', async () => {
      vi.setSystemTime(new Date('2026-12-26T10:00:00'));
      const { unmount } = render(
        <AntdApp>
          <SemesterConfigModal
            visible
            semesters={[]}
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );

      const fallInput = await screen.findByLabelText('学期名称');
      expect((fallInput as HTMLInputElement).value).toBe('2026-2027 第一学期');
      unmount();

      vi.setSystemTime(new Date('2027-03-10T10:00:00'));
      render(
        <AntdApp>
          <SemesterConfigModal
            visible
            semesters={[]}
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );

      const springInput = await screen.findByLabelText('学期名称');
      expect((springInput as HTMLInputElement).value).toBe('2026-2027 第二学期');
    });

    it('aligns left-rail course count (excluding prevOvernightSessions) with inspector and differentiates completion scope labels', () => {
      const weekDays = Array.from({ length: 7 }, (_, i) => dayjs('2026-12-21').add(i, 'day'));
      const semester = makeSemester({
        id: 'sem-1',
        name: '2026-2027 第一学期',
        startDate: '2026-09-07',
        totalWeeks: 20,
        isCurrent: true,
      });
      const course = makeCourse({
        id: 'course-overnight',
        name: '夜间实验',
        semesterId: semester.id,
        schedule: [
          {
            id: 'slot-sun-night',
            dayOfWeek: 7,
            startTime: '23:00',
            endTime: '01:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          },
          {
            id: 'slot-tue',
            dayOfWeek: 2,
            startTime: '09:00',
            endTime: '10:30',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          },
        ],
      });
      // Sunday 2026-12-20 is week 15, Monday 2026-12-21..Sunday 2026-12-27 is week 16.
      // Note: slot-sun-night occurs on BOTH 2026-12-20 (prevOvernight) AND 2026-12-27 (this week's Sunday).
      // So current week has 2 course sessions (Tue + Sun), while prevOvernightSessions would add a 3rd if included.
      const layers = { courses: true, study: true, work: true, life: true };
      const allDayTask = makeTask({
        id: 'task-all-day',
        title: '全天任务',
        status: 'completed',
        planDate: '2026-12-22',
        startDate: '2026-12-22',
      });
      const timedTask = makeTask({
        id: 'task-timed',
        title: '定时任务',
        status: 'todo',
        planDate: '2026-12-22',
        startDate: '2026-12-22',
        startTime: '14:00',
        endTime: '15:00',
      });

      const { container } = render(
        <AntdApp>
          <div>
            <CalendarLeftRail
              open
              month={dayjs('2026-12-01')}
              startOfWeek={1}
              logicalToday={dayjs(ANCHOR_DATE)}
              weekNum={16}
              weekDays={weekDays}
              courses={[course]}
              weekTasks={[allDayTask, timedTask]}
              backlogTasks={[]}
              currentSemester={semester}
              semesters={[semester]}
              layers={layers}
              onMonthChange={() => undefined}
              onSelectDate={() => undefined}
              onToggleLayer={() => undefined}
              onResetLayers={() => undefined}
              onBacklogClick={() => undefined}
              onQuickSchedule={() => undefined}
              onCreateBacklogTask={() => undefined}
            />
            <CalendarInspector
              open
              weekDays={weekDays}
              weekNum={16}
              startHour={8}
              endHour={22}
              currentSemester={semester}
              semesters={[semester]}
              startOfWeek={1}
              logicalToday={dayjs(ANCHOR_DATE)}
              now={dayjs(ANCHOR_ISO)}
              courses={[course]}
              weekTasks={[allDayTask, timedTask]}
              allTasks={[allDayTask, timedTask]}
              courseExceptions={[]}
              layers={layers}
              selected={{ type: 'summary' }}
              onClose={() => undefined}
              onSelect={() => undefined}
              onCourseEdit={() => undefined}
              onCourseDetail={() => undefined}
              onCourseUpdate={() => undefined}
              onToggleCourseSkip={() => undefined}
              onStartFocusCourse={() => undefined}
              onTaskEdit={() => undefined}
              onTaskOpen={() => undefined}
              onTaskCheck={() => undefined}
              onTaskRename={() => undefined}
              onTaskSceneChange={() => undefined}
              onTaskUnslot={() => undefined}
              onStartFocus={() => undefined}
              onQuickSchedule={() => undefined}
              onOpenWeeklyReview={() => undefined}
            />
          </div>
        </AntdApp>,
      );

      const railFoot = container.querySelector('#cal-rail-foot') as HTMLElement;
      expect(railFoot).toHaveTextContent('2 节课');
      expect(railFoot).toHaveTextContent('1/2 含全天完成');
      expect(screen.getByText('本周课节').parentElement).toHaveTextContent('2');
      expect(screen.getByText('定时日程完成').parentElement).toHaveTextContent('0/1');
    });
  });

  describe('AUD-272: quick-schedule in a past week targets logicalToday instead of past Monday', () => {
    it('Inspector quick slot targets logicalToday and avoids today conflicts when viewing a past week', () => {
      const pastWeekDays = Array.from({ length: 7 }, (_, i) => dayjs('2026-12-14').add(i, 'day'));
      const todaySemester = makeSemester({
        id: 'sem-now',
        name: '2026-2027 第一学期',
        startDate: '2026-09-07',
        totalWeeks: 20,
        isCurrent: true,
      });
      // Saturday course on 2026-12-26 08:00-10:00 (today), and task 10:00-11:00
      const todayCourse = makeCourse({
        id: 'course-sat',
        name: '周六研讨课',
        semesterId: todaySemester.id,
        schedule: [
          {
            id: 'slot-sat',
            dayOfWeek: 6,
            startTime: '08:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          },
        ],
      });
      const todayTask = makeTask({
        id: 'task-today-10',
        title: '今日占坑任务',
        planDate: '2026-12-26',
        startDate: '2026-12-26',
        startTime: '10:00',
        endTime: '11:00',
      });
      const backlogTask = makeTask({
        id: 'task-backlog-past-week',
        title: '待排复盘任务',
        estimatedTime: 60,
      });

      render(
        <AntdApp>
          <CalendarInspector
            open
            weekDays={pastWeekDays}
            weekNum={15}
            startHour={8}
            endHour={22}
            currentSemester={todaySemester}
            semesters={[todaySemester]}
            allCourses={[todayCourse]}
            startOfWeek={1}
            logicalToday={dayjs(ANCHOR_DATE)}
            now={dayjs('2026-12-26T07:30:00')}
            courses={[todayCourse]}
            weekTasks={[]}
            allTasks={[todayTask, backlogTask]}
            courseExceptions={[]}
            layers={{ courses: true, study: true, work: true, life: true }}
            selected={{ type: 'task', id: backlogTask.id }}
            onClose={() => undefined}
            onSelect={() => undefined}
            onCourseEdit={() => undefined}
            onCourseDetail={() => undefined}
            onCourseUpdate={() => undefined}
            onToggleCourseSkip={() => undefined}
            onStartFocusCourse={() => undefined}
            onTaskEdit={() => undefined}
            onTaskOpen={() => undefined}
            onTaskCheck={() => undefined}
            onTaskRename={() => undefined}
            onTaskSceneChange={() => undefined}
            onTaskUnslot={() => undefined}
            onStartFocus={() => undefined}
            onQuickSchedule={() => undefined}
            onOpenWeeklyReview={() => undefined}
          />
        </AntdApp>,
      );

      expect(screen.getByRole('button', { name: /排入今天 11:00–12:00/ })).toBeInTheDocument();
    });

    it('CalendarPage quick-schedule from a past week schedules onto logicalToday avoiding today conflicts', async () => {
      vi.setSystemTime(new Date('2026-12-26T07:30:00'));
      const todaySemester = makeSemester({
        id: 'sem-now',
        name: '2026-2027 第一学期',
        startDate: '2026-09-07',
        totalWeeks: 20,
        isCurrent: true,
      });
      const todayCourse = makeCourse({
        id: 'course-sat-page',
        name: '周六早课',
        semesterId: todaySemester.id,
        schedule: [
          {
            id: 'slot-sat-page',
            dayOfWeek: 6,
            startTime: '08:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          },
        ],
      });
      const todayTask = makeTask({
        id: 'task-today-busy',
        title: '今日上午已排',
        planDate: '2026-12-26',
        startDate: '2026-12-26',
        startTime: '10:00',
        endTime: '11:00',
      });
      const backlogTask = makeTask({
        id: 'task-backlog-page',
        title: '编译原理作业',
        estimatedTime: 60,
      });

      dbState.current = createEmptyDb({
        semesters: [todaySemester],
        courses: [todayCourse],
        tasks: [todayTask, backlogTask],
        settings: mergeSettings({
          schedule: {
            dayStartHour: 0,
            startHour: 8,
            endHour: 22,
            startOfWeek: 1,
          },
        }),
      });

      render(
        <AntdApp>
          <CalendarPage />
        </AntdApp>,
      );

      const prevWeekBtn = await screen.findByTestId('calendar-prev-week-button');
      fireEvent.click(prevWeekBtn);

      await waitFor(() => {
        expect(screen.getByText(/12\/14/)).toBeInTheDocument();
      });

      const backlogSection = screen.getByLabelText('待排任务');
      const quickBtn = within(backlogSection).getByRole('button', { name: '快捷排入空档' });
      fireEvent.click(quickBtn);

      await waitFor(() => {
        const updated = dbState.current?.tasks.find((item) => item.id === backlogTask.id);
        expect(updated?.planDate).toBe('2026-12-26');
        expect(updated?.startTime).toBe('11:00');
        expect(updated?.endTime).toBe('12:00');
      });
    });
  });

  describe('AUD-273: patchCourse no-op skips writeCourses & avoids update toast', () => {
    it('returns changed: false without calling writeCourses when updater returns exact existingCourse', async () => {
      const existing = makeCourse({
        id: 'course-noop',
        name: '操作系统',
        note: '闭卷考试',
      });
      const writeCoursesSpy = vi.fn(async (courses: Course[]) => courses);
      const repo: CalendarRepository = {
        readCourses: async () => [existing],
        writeCourses: writeCoursesSpy,
        readCourseExceptions: async () => [],
        writeCourseExceptions: async (exs) => exs,
        readSemesters: async () => [],
        writeSemesters: async (sems) => sems,
      };
      const cmds = createCalendarCommands({ calendarRepository: repo });

      const result = await cmds.patchCourse(existing.id, (course) => course, '2026-12-26T10:00:00.000Z');
      expect(result.changed).toBe(false);
      expect(result.course).toBe(existing);
      expect(writeCoursesSpy).not.toHaveBeenCalled();
    });

    it('CalendarInspector saving an unchanged course note returns latest without emitting update toast', async () => {
      const course = makeCourse({
        id: 'course-note-noop',
        name: '计算机网络',
        note: '带计算器',
        semesterId: 'default',
        schedule: [
          {
            id: 'slot-1',
            dayOfWeek: 6,
            startTime: '09:00',
            endTime: '10:30',
            weekType: 'all',
            startWeek: 1,
            endWeek: 16,
          },
        ],
      });
      dbState.current = createEmptyDb({
        courses: [course],
      });

      const weekDays = Array.from({ length: 7 }, (_, i) => dayjs('2026-12-21').add(i, 'day'));
      const onCoursePatch = vi.fn(async (courseId: string, updater: (latest: Course) => Course) => {
        const result = updater(course);
        expect(result).toBe(course);
        expect(courseId).toBe(course.id);
      });

      render(
        <AntdApp>
          <CalendarInspector
            open
            weekDays={weekDays}
            weekNum={1}
            startHour={8}
            endHour={22}
            startOfWeek={1}
            logicalToday={dayjs(ANCHOR_DATE)}
            now={dayjs(ANCHOR_ISO)}
            courses={[course]}
            weekTasks={[]}
            allTasks={[]}
            courseExceptions={[]}
            layers={{ courses: true, study: true, work: true, life: true }}
            selected={{ type: 'course', id: course.id, scheduleId: 'slot-1', sessionDate: '2026-12-26' }}
            onClose={() => undefined}
            onSelect={() => undefined}
            onCourseEdit={() => undefined}
            onCourseDetail={() => undefined}
            onCourseUpdate={() => undefined}
            onCoursePatch={onCoursePatch}
            onToggleCourseSkip={() => undefined}
            onStartFocusCourse={() => undefined}
            onTaskEdit={() => undefined}
            onTaskOpen={() => undefined}
            onTaskCheck={() => undefined}
            onTaskRename={() => undefined}
            onTaskSceneChange={() => undefined}
            onTaskUnslot={() => undefined}
            onStartFocus={() => undefined}
            onQuickSchedule={() => undefined}
            onOpenWeeklyReview={() => undefined}
          />
        </AntdApp>,
      );

      fireEvent.click(screen.getByRole('button', { name: '保存备注' }));
      expect(onCoursePatch).toHaveBeenCalledTimes(1);
      expect(updateDbMock).not.toHaveBeenCalled();
      expect(screen.queryByText('课程信息已更新')).not.toBeInTheDocument();
    });
  });
});
