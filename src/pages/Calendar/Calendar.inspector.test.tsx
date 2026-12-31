import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import CalendarInspector from './components/CalendarInspector';
import CalendarLeftRail from './components/CalendarLeftRail';
import {
  DEFAULT_CALENDAR_TASK_MINUTES,
  classifyCrossDayClockRange,
  findFirstAvailableSlot,
  isCrossDayClockRange,
  resolveCourseSessionAnchorForWeek,
  resolveQuickSlotMinStartMinutes,
} from './utils';
import { createCalendarCommands } from '../../commands/calendar';
import type { Course, CourseException, CourseSchedule, Task } from '../../types';

const schedule = {
  id: 'schedule-1',
  dayOfWeek: 1,
  startTime: '08:00',
  endTime: '10:00',
  weekType: 'all',
  location: 'A101',
  startWeek: 1,
  endWeek: 18,
} as CourseSchedule;

const course = {
  id: 'course-1',
  name: '软件工程',
  color: '#5B8DEF',
  teacher: '陈老师',
  defaultLocation: '博学楼',
  schedule: [schedule],
} as unknown as Course;

const task = {
  id: 'task-1',
  title: '完成课程作业',
  status: 'todo',
  dateMode: 'single',
  startDate: '2026-05-04',
  planDate: '2026-05-04',
  startTime: '14:00',
  endTime: '15:00',
  color: '#E5A24A',
  scene: 'study',
  estimatedTime: 60,
} as Task;

const backlogTask = {
  id: 'task-2',
  title: '待排任务',
  status: 'todo',
  dateMode: 'single',
  scene: 'life',
  estimatedTime: 30,
} as Task;

const weekDays = Array.from({ length: 7 }, (_, index) => dayjs('2026-05-04').add(index, 'day'));

const buildProps = (overrides: Partial<React.ComponentProps<typeof CalendarInspector>> = {}) => ({
  open: true,
  weekDays,
  weekNum: 9,
  startHour: 8,
  endHour: 22,
  logicalToday: dayjs('2026-05-03'),
  courses: [course],
  weekTasks: [task],
  allTasks: [task, backlogTask],
  courseExceptions: [],
  layers: { courses: true, study: true, work: true, life: true },
  selected: { type: 'summary' as const },
  onClose: vi.fn(),
  onSelect: vi.fn(),
  onCourseEdit: vi.fn(),
  onCourseDetail: vi.fn(),
  onCourseUpdate: vi.fn(),
  onToggleCourseSkip: vi.fn(),
  onStartFocusCourse: vi.fn(),
  onTaskEdit: vi.fn(),
  onTaskOpen: vi.fn(),
  onTaskCheck: vi.fn(),
  onTaskRename: vi.fn(),
  onTaskSceneChange: vi.fn(),
  onTaskUnslot: vi.fn(),
  onStartFocus: vi.fn(),
  onQuickSchedule: vi.fn(),
  onOpenWeeklyReview: vi.fn(),
  onOpenAIAssistant: vi.fn(),
  ...overrides,
});

const renderInspector = (overrides: Partial<React.ComponentProps<typeof CalendarInspector>> = {}) => {
  const props = buildProps(overrides);
  const result = render(<CalendarInspector {...props} />);
  return { ...result, props };
};

describe('CalendarInspector', () => {
  it('renders a real week overview from supplied days, courses and tasks', () => {
    const { container } = renderInspector();

    expect(container.querySelector('#cal-inspector')).toHaveClass('is-open');
    expect(screen.getByText('本周概览')).toBeInTheDocument();
    expect(screen.getByText('5/4 – 5/10 排期汇总')).toBeInTheDocument();
    expect(screen.getByText('本周课节')).toBeInTheDocument();
    expect(screen.getByText('定时日程完成')).toBeInTheDocument();
    expect(screen.getByText('总排期')).toBeInTheDocument();
    expect(screen.getByText('每日时长分布')).toBeInTheDocument();
    expect(screen.getByText('本周分类时长')).toBeInTheDocument();
    expect(container.querySelectorAll('.cal-ov-bar')).toHaveLength(7);
    expect(container.querySelectorAll('.cal-ov-mix-row')).toHaveLength(4);
    expect(container.querySelector('.cal-insp-body')).toHaveTextContent('3.0h');
    expect(container.querySelector('.cal-insp-body')).toHaveTextContent('0/1');
  });

  it('opens the course detail and forwards real course actions', () => {
    const onCourseDetail = vi.fn();
    const onCourseEdit = vi.fn();
    renderInspector({ selected: { type: 'course', id: 'course-1' }, onCourseDetail, onCourseEdit });

    expect(screen.getByText('课程详情')).toBeInTheDocument();
    expect(screen.getAllByText('软件工程').length).toBeGreaterThan(0);
    expect(screen.getByText('陈老师')).toBeInTheDocument();
    expect(screen.getByText('A101')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '完整详情' }));
    expect(onCourseDetail).toHaveBeenCalledWith(course);

    fireEvent.click(screen.getByRole('button', { name: '编辑课程' }));
    expect(onCourseEdit).toHaveBeenCalledWith(course);
  });

  it('opens the task detail and forwards focus, edit, completion and quick scheduling', () => {
    const onStartFocus = vi.fn();
    const onTaskEdit = vi.fn();
    const onTaskCheck = vi.fn();
    const onTaskOpen = vi.fn();
    const onQuickSchedule = vi.fn();
    const { rerender } = renderInspector({
      selected: { type: 'task', id: 'task-1' },
      onStartFocus,
      onTaskEdit,
      onTaskCheck,
      onTaskOpen,
      onQuickSchedule,
    });

    expect(screen.getByText('已排时段')).toBeInTheDocument();
    expect(screen.getByDisplayValue('完成课程作业')).toBeInTheDocument();
    expect(screen.getAllByText('学习').length).toBeGreaterThan(0);
    expect(screen.getByTestId('cal-insp-task-date')).toHaveTextContent('2026-05-04');
    const taskTime = screen.getByTestId('cal-insp-task-time');
    expect(taskTime).toHaveTextContent(/14:00/);
    expect(taskTime).toHaveTextContent(/15:00/);

    fireEvent.click(screen.getByRole('button', { name: '开始专注' }));
    expect(onStartFocus).toHaveBeenCalledWith(task);

    fireEvent.click(screen.getByRole('button', { name: '编辑任务' }));
    expect(onTaskEdit).toHaveBeenCalledWith(task);

    fireEvent.click(screen.getByRole('button', { name: '标记完成' }));
    expect(onTaskCheck).toHaveBeenCalledWith('task-1', true);

    fireEvent.click(screen.getByRole('button', { name: '完整详情' }));
    expect(onTaskOpen).toHaveBeenCalledWith(task);

    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'task-2' },
      weekTasks: [backlogTask],
      onQuickSchedule,
    })} />);
    fireEvent.click(screen.getByRole('button', { name: /排入 05\/04/ }));
    expect(onQuickSchedule).toHaveBeenCalledWith(backlogTask);
  });

  it('forwards close, weekly review and AI analysis actions', () => {
    const onClose = vi.fn();
    const onOpenWeeklyReview = vi.fn();
    const onOpenAIAssistant = vi.fn();
    renderInspector({ onClose, onOpenWeeklyReview, onOpenAIAssistant });

    fireEvent.click(screen.getByRole('button', { name: '收起面板' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '打开本周总结' }));
    expect(onOpenWeeklyReview).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'AI 分析本周' }));
    expect(onOpenAIAssistant).toHaveBeenCalledTimes(1);
  });

  it('marks itself hidden when closed but keeps the prototype shell in the workbench', () => {
    const { container } = renderInspector({ open: false });
    const inspector = container.querySelector('#cal-inspector');
    expect(inspector).not.toBeNull();
    expect(inspector).not.toHaveClass('is-open');
    expect(inspector).toHaveAttribute('aria-hidden', 'true');
  });

  it('finds selected non-current-week or undated backlog tasks from allTasks instead of falling back to summary', () => {
    const offWeekTask = {
      id: 'task-off-week',
      title: '下周待办',
      status: 'todo',
      dateMode: 'single',
      startDate: '2026-06-01',
      planDate: '2026-06-01',
      scene: 'study',
      estimatedTime: 40,
    } as Task;
    renderInspector({
      selected: { type: 'task', id: 'task-off-week' },
      weekTasks: [task],
      allTasks: [task, backlogTask, offWeekTask],
    });

    expect(screen.getByText('待排任务')).toBeInTheDocument();
    expect(screen.getByDisplayValue('下周待办')).toBeInTheDocument();
    expect(screen.queryByText(/排期汇总/)).not.toBeInTheDocument();
  });

  it('excludes cancelled course sessions from week summary counts, hours and quick slot busy times', () => {
    const mondayCancel = {
      id: 'exc-1',
      courseId: 'course-1',
      originalDate: '2026-05-04',
      type: 'cancel' as const,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      deletedAt: null,
    };

    const { rerender } = renderInspector({
      selected: { type: 'summary' },
      courseExceptions: [mondayCancel],
    });

    const stats = document.querySelector('.cal-ov-stats');
    expect(stats).toHaveTextContent('0本周课节');
    expect(stats).toHaveTextContent('1.0h总排期');

    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'task-2' },
      weekTasks: [backlogTask],
      courseExceptions: [mondayCancel],
    })} />);
    // 周一 08:00-10:00 课程已调休，空档推荐应从 08:00 起推荐而不是跳过到 10:00
    expect(screen.getByRole('button', { name: /排入 05\/04 08:00–08:30/ })).toBeInTheDocument();
  });

  it('CAL-02: activates courses when no semester is configured and excludes out-of-range semester weeks', () => {
    const shortCourse = {
      ...course,
      schedule: [{ ...schedule, startWeek: 1, endWeek: 2 }],
    } as Course;
    const { rerender } = renderInspector({
      selected: { type: 'summary' },
      weekNum: 0,
      courses: [shortCourse],
      weekTasks: [],
      allTasks: [],
      currentSemester: undefined,
    });

    expect(document.querySelector('.cal-ov-stats')).toHaveTextContent('1本周课节');
    expect(document.querySelector('.cal-ov-stats')).toHaveTextContent('2.0h总排期');

    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'summary' },
      weekNum: 5,
      courses: [{ ...course, schedule: [{ ...schedule, startWeek: 1, endWeek: 10 }] }],
      weekTasks: [],
      allTasks: [],
      currentSemester: {
        id: 'sem-1', name: '短学期', startDate: '2026-04-06', totalWeeks: 4, isCurrent: true,
        createdAt: '', updatedAt: '', deletedAt: null,
      },
    })} />);
    expect(document.querySelector('.cal-ov-stats')).toHaveTextContent('0本周课节');
    expect(document.querySelector('.cal-ov-stats')).toHaveTextContent('0.0h总排期');
  });

  it('CAL-04 & CAL-12: computes overnight split durations and multi-day range durations in mix aligned with totalMins', () => {
    const overnightTask = {
      id: 'overnight-1',
      title: '跨夜作业',
      status: 'todo',
      dateMode: 'single',
      startDate: '2026-05-06',
      planDate: '2026-05-06',
      startTime: '22:00',
      endTime: '02:00',
      scene: 'study',
    } as Task;
    const rangeTask = {
      id: 'range-1',
      title: '连续三天值班',
      status: 'todo',
      dateMode: 'range',
      startDate: '2026-05-04',
      endDate: '2026-05-06',
      startTime: '14:00',
      endTime: '15:00',
      scene: 'internship',
    } as Task;

    renderInspector({
      selected: { type: 'summary' },
      courses: [],
      weekTasks: [overnightTask, rangeTask],
      allTasks: [overnightTask, rangeTask],
    });

    // 跨夜 4.0h + 连续三天每天 1h = 3.0h -> 共 7.0h
    expect(document.querySelector('.cal-ov-stats')).toHaveTextContent('7.0h总排期');
    const mixText = document.querySelector('.cal-ov-mix')?.textContent ?? '';
    expect(mixText).toContain('学习4.0h');
    expect(mixText).toContain('工作3.0h');
  });

  it('CAL-07: considers hidden-layer tasks when recommending quick slots and shows full notice when day is booked', () => {
    const hiddenStudyTask = {
      ...task,
      id: 'hidden-study',
      startDate: '2026-05-04',
      startTime: '10:00',
      endTime: '12:00',
      scene: 'study',
    } as Task;

    const { rerender } = renderInspector({
      selected: { type: 'task', id: 'task-2' },
      layers: { courses: true, study: false, work: true, life: true },
      weekTasks: [hiddenStudyTask, backlogTask],
      allTasks: [hiddenStudyTask, backlogTask],
    });

    // 08:00-10:00 被课程占用，10:00-12:00 被隐藏的学习图层占用 -> 必须跳过到 12:00
    expect(screen.getByRole('button', { name: /排入 05\/04 12:00–12:30/ })).toBeInTheDocument();

    const fullDayTask = {
      ...task,
      id: 'full-day',
      startDate: '2026-05-04',
      startTime: '08:00',
      endTime: '22:00',
    } as Task;
    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'task-2' },
      weekTasks: [fullDayTask, backlogTask],
      allTasks: [fullDayTask, backlogTask],
    })} />);
    expect(screen.getByRole('button', { name: '当日已排满' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /排入 05\/04/ })).not.toBeInTheDocument();

    // 当目标日为逻辑今天且剩余时段已排满时，按 D-07 显示「今日剩余时段已排满」
    const lateEveningNow = dayjs('2026-05-04 21:45');
    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'task-2' },
      logicalToday: dayjs('2026-05-04'),
      now: lateEveningNow,
      weekTasks: [backlogTask],
      allTasks: [backlogTask],
    })} />);
    expect(screen.getByRole('button', { name: '今日剩余时段已排满' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /排入 05\/04/ })).not.toBeInTheDocument();
  });

  it('CAL-09: excludes soft-deleted linked tasks from course detail inspector', () => {
    const deletedLinked = { ...task, id: 'deleted-linked', title: '已删关联任务', deletedAt: '2026-05-01T00:00:00.000Z' } as Task;
    const activeLinked = { ...task, id: 'active-linked', title: '有效关联任务' } as Task;
    const courseWithLinks = { ...course, linkedTaskIds: ['deleted-linked', 'active-linked'] } as Course;

    renderInspector({
      selected: { type: 'course', id: 'course-1' },
      courses: [courseWithLinks],
      allTasks: [deletedLinked, activeLinked],
    });

    expect(screen.getByText('有效关联任务')).toBeInTheDocument();
    expect(screen.queryByText('已删关联任务')).not.toBeInTheDocument();
  });

  it('resolves course exceptions, formats unconfigured week label, guards IME/Escape, matches club scene chip, gates cal-insp-kind, and includes prior-day overnight recurring summary', () => {
    const onTaskRename = vi.fn();
    const overnightPrevRecurring = {
      id: 'prev-rec-overnight',
      title: '跨周日通宵例行',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-05-03',
      startTime: '22:00',
      endTime: '02:00',
      recurringRule: { frequency: 'daily', interval: 1 },
      scene: 'club',
    } as unknown as Task;

    const { rerender } = renderInspector({
      selected: { type: 'course', id: 'course-1' },
      weekNum: 0,
      currentSemester: undefined,
      courseExceptions: [
        {
          id: 'exc-mod',
          courseId: 'course-1',
          originalDate: '2026-05-04',
          type: 'modify',
          newStartTime: '15:00',
          newEndTime: '17:00',
          newLocation: 'C303',
          createdAt: '',
          updatedAt: '',
          deletedAt: null,
        },
        {
          id: 'exc-note',
          courseId: 'course-1',
          originalDate: '2026-05-04',
          type: 'note',
          note: '带实验报告',
          createdAt: '',
          updatedAt: '',
          deletedAt: null,
        },
      ],
    });

    expect(screen.getByText('本周')).toBeInTheDocument();
    expect(screen.queryByText('第 0 周')).not.toBeInTheDocument();
    expect(screen.getByText('已调课（15:00–17:00）')).toBeInTheDocument();
    expect(screen.getByText('C303')).toBeInTheDocument();
    expect(screen.getByText('课程长期备注')).toBeInTheDocument();
    expect(screen.getByText('本节课堂备注')).toBeInTheDocument();
    expect(screen.getByText('带实验报告')).toBeInTheDocument();

    // 已删除课程时 cal-insp-kind 回退为「本周概览」
    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'course', id: 'missing-course' },
      weekTasks: [],
      allTasks: [overnightPrevRecurring],
      courses: [],
    })} />);
    expect(document.querySelector('#cal-insp-kind')).toHaveTextContent('本周概览');
    // 上周日 22:00-02:00 跨夜循环任务在周一截出 00:00-02:00 = 2.0h
    expect(document.querySelector('.cal-ov-stats')).toHaveTextContent('2.0h');

    // club 场景匹配工作 chip，Escape preventDefault，IME Enter 不触发 rename
    const clubTask = { ...task, id: 'club-1', scene: 'club' as const };
    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'club-1' },
      weekTasks: [clubTask],
      allTasks: [clubTask],
      onTaskRename,
    })} />);
    expect(screen.getByRole('button', { name: '工作' })).toHaveClass('is-on');
    const titleInput = screen.getByLabelText('日程标题');
    fireEvent.change(titleInput, { target: { value: '临时修改' } });
    fireEvent.keyDown(titleInput, { key: 'Enter', keyCode: 229, isComposing: true });
    expect(onTaskRename).not.toHaveBeenCalled();

    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    fireEvent(titleInput, escEvent);
    expect(escEvent.defaultPrevented).toBe(true);
    expect(titleInput).toHaveValue('完成课程作业');
  });

  it('CAL-13: opens prior-day overnight recurring task detail and counts it in overview completion total', () => {
    const overnightPrevRecurring = {
      id: 'prev-rec-overnight',
      title: '跨周日通宵例行',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-05-03',
      startTime: '22:00',
      endTime: '02:00',
      recurringRule: { frequency: 'daily', interval: 1 },
      scene: 'club',
    } as unknown as Task;

    const { rerender } = renderInspector({
      selected: { type: 'summary' },
      weekTasks: [],
      allTasks: [overnightPrevRecurring],
      courses: [],
    });
    expect(document.querySelector('.cal-ov-stats')).toHaveTextContent('0/1定时日程完成');
    expect(document.querySelector('.cal-ov-stats')).toHaveTextContent('2.0h总排期');

    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'prev-rec-overnight:2026-05-03' },
      weekTasks: [],
      allTasks: [overnightPrevRecurring],
      courses: [],
    })} />);
    expect(screen.getByDisplayValue('跨周日通宵例行')).toBeInTheDocument();
  });

  it('CAL-15 & CAL-18: formats times in 12h AM/PM and disables skip button on inactive course week', () => {
    const oddCourse = {
      ...course,
      schedule: [{ ...schedule, weekType: 'odd' as const, startWeek: 1, endWeek: 16 }],
    } as Course;
    const semester = {
      id: 'sem-1',
      name: '2026 春',
      startDate: '2026-04-27',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };

    const { rerender } = renderInspector({
      selected: { type: 'course', id: 'course-1' },
      courses: [oddCourse],
      currentSemester: semester,
      weekNum: 2,
      timeFormat: '12h',
    });
    expect(screen.getByText('本周无课')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '本周调休' })).toBeDisabled();
    expect(screen.getAllByText(/08:00 AM/).length).toBeGreaterThanOrEqual(2);

    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'task-1' },
      timeFormat: '12h',
    })} />);
    const taskTime = screen.getByTestId('cal-insp-task-time');
    expect(taskTime).toHaveTextContent(/02:00 PM/);
    expect(taskTime).toHaveTextContent(/03:00 PM/);
  });

  it('CALFOC-1: matches per-slot originalStartTime exceptions in Inspector, forwards originalStartTime on skip toggle, supports cross-day makeup weeks, and aligns LeftRail & calendar commands', async () => {
    const morningSlot: CourseSchedule = {
      id: 'slot-am',
      dayOfWeek: 1,
      startTime: '08:00',
      endTime: '09:40',
      weekType: 'all',
      location: 'A101',
      startWeek: 1,
      endWeek: 2,
    };
    const afternoonSlot: CourseSchedule = {
      id: 'slot-pm',
      dayOfWeek: 1,
      startTime: '14:00',
      endTime: '15:40',
      weekType: 'all',
      location: 'A202',
      startWeek: 1,
      endWeek: 2,
    };
    const multiCourse = {
      ...course,
      id: 'course-multi',
      schedule: [morningSlot, afternoonSlot],
    } as Course;
    const semester = {
      id: 'sem-2w',
      name: '短学期',
      startDate: '2026-05-04',
      totalWeeks: 2,
      isCurrent: true,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const exceptions: CourseException[] = [
      {
        id: 'exc-cancel-am',
        courseId: 'course-multi',
        originalDate: '2026-05-04',
        originalStartTime: '08:00',
        type: 'cancel',
        reason: '早课停课',
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
      },
      {
        id: 'exc-mod-pm',
        courseId: 'course-multi',
        originalDate: '2026-05-04',
        originalStartTime: '14:00',
        type: 'modify',
        newDate: '2026-05-05',
        newStartTime: '10:00',
        newEndTime: '11:40',
        newLocation: 'B303',
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
      },
      {
        id: 'exc-makeup-w3',
        courseId: 'course-multi',
        originalDate: '2026-05-11',
        originalStartTime: '08:00',
        type: 'modify',
        newDate: '2026-05-18',
        newStartTime: '09:00',
        newEndTime: '10:40',
        newLocation: 'C108',
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
      },
    ];

    const onToggleCourseSkip = vi.fn();
    const { rerender, unmount } = renderInspector({
      selected: { type: 'course', id: 'course-multi', scheduleId: 'slot-pm', sessionDate: '2026-05-04' },
      courses: [multiCourse],
      currentSemester: semester,
      weekNum: 1,
      courseExceptions: exceptions,
      onToggleCourseSkip,
    });

    // 选中下午节次：看到调课信息，不受早课 cancel 污染，点击本周调休携带 originalStartTime='14:00'
    expect(screen.getByText('已调课（05/05 10:00–11:40）')).toBeInTheDocument();
    expect(screen.getByText('B303')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '本周调休' }));
    expect(onToggleCourseSkip).toHaveBeenCalledWith(multiCourse, '2026-05-04', false, undefined, '14:00');

    // 学期外补课周（Week 3）：调入课程仍判定为本周有课，状态显示已调课且可操作调休
    const week3Days = Array.from({ length: 7 }, (_, i) => dayjs('2026-05-18').add(i, 'day'));
    rerender(<CalendarInspector {...buildProps({
      weekDays: week3Days,
      weekNum: 3,
      currentSemester: semester,
      selected: { type: 'course', id: 'course-multi', scheduleId: 'slot-am', sessionDate: '2026-05-11' },
      courses: [multiCourse],
      courseExceptions: exceptions,
      onToggleCourseSkip,
    })} />);
    expect(screen.getByText('已调课（05/18 09:00–10:40）')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '本周调休' })).not.toBeDisabled();
    unmount();

    // CalendarLeftRail：周一下午已移到周二、早课已取消 -> 周一不再有课点，周二出现课点，周三补课周出现课点
    const { container: railContainer, unmount: unmountRail } = render(
      <CalendarLeftRail
        open
        month={dayjs('2026-05-01')}
        startOfWeek={1}
        weekNum={1}
        weekDays={weekDays}
        courses={[multiCourse]}
        weekTasks={[]}
        backlogTasks={[]}
        allTasks={[]}
        currentSemester={semester}
        courseExceptions={exceptions}
        layers={{ courses: true, study: true, work: true, life: true }}
        onMonthChange={vi.fn()}
        onSelectDate={vi.fn()}
        onToggleLayer={vi.fn()}
        onResetLayers={vi.fn()}
        onBacklogClick={vi.fn()}
        onQuickSchedule={vi.fn()}
        onCreateBacklogTask={vi.fn()}
      />,
    );
    expect(railContainer.querySelector('.cal-layer__count')).toHaveTextContent('1');
    expect(screen.getByTestId('calendar-mini-day-2026-05-04')).not.toHaveClass('is-has-item');
    expect(screen.getByTestId('calendar-mini-day-2026-05-05')).toHaveClass('is-has-item');
    expect(screen.getByTestId('calendar-mini-day-2026-05-18')).toHaveClass('is-has-item');
    unmountRail();

    // commands/calendar.ts：同日不同 originalStartTime 的保存与软删互不覆盖/误删
    const storedExceptions: CourseException[] = [];
    const commands = createCalendarCommands({
      calendarRepository: {
        readCourses: async () => [multiCourse],
        writeCourses: async (next) => next,
        readCourseExceptions: async () => storedExceptions,
        writeCourseExceptions: async (next) => {
          storedExceptions.splice(0, storedExceptions.length, ...next);
          return next;
        },
        readSemesters: async () => [semester],
        writeSemesters: async (next) => next,
      },
    });

    await commands.saveCourseException({
      id: 'ex-am',
      courseId: 'course-multi',
      originalDate: '2026-05-04',
      originalStartTime: '08:00',
      type: 'cancel',
      reason: '早课停课',
    }, '2026-05-01T00:00:00.000Z');
    await commands.saveCourseException({
      id: 'ex-pm',
      courseId: 'course-multi',
      originalDate: '2026-05-04',
      originalStartTime: '14:00',
      type: 'cancel',
      reason: '下午停课',
    }, '2026-05-01T00:01:00.000Z');

    expect(storedExceptions.filter((item) => !item.deletedAt).map((item) => item.id)).toEqual(['ex-am', 'ex-pm']);

    await commands.softDeleteCourseException('ex-am', '2026-05-01T00:02:00.000Z');
    const activeAfterDelete = storedExceptions.filter((item) => !item.deletedAt);
    expect(activeAfterDelete.map((item) => item.id)).toEqual(['ex-pm']);
  });

  it('CALFOC-9: clamps totalWeeks <= 0 to default 16 consistently across CalendarInspector week status and course schedule activity', () => {
    const zeroWeekSemester = {
      id: 'sem-zero',
      name: '异常零周学期',
      startDate: '2026-05-04',
      totalWeeks: 0,
      isCurrent: true,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const longCourse = {
      ...course,
      schedule: [{ ...schedule, startWeek: 1, endWeek: 25 }],
    } as Course;

    const { rerender } = renderInspector({
      selected: { type: 'course', id: 'course-1' },
      courses: [longCourse],
      currentSemester: zeroWeekSemester,
      weekNum: 16,
    });
    expect(screen.getByText('第 16 周')).toBeInTheDocument();
    expect(screen.getByText('正常行课')).toBeInTheDocument();

    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'course', id: 'course-1' },
      courses: [longCourse],
      currentSemester: zeroWeekSemester,
      weekNum: 17,
    })} />);
    expect(screen.getByText('学期外')).toBeInTheDocument();
    expect(screen.getByText('本周无课')).toBeInTheDocument();
  });

  it('CAL-1: ignores stale sessionDate from a previous week when inspecting another week while keeping cross-week makeup anchored', () => {
    const onToggleCourseSkip = vi.fn();
    const semester = {
      id: 'sem-1',
      name: '2026 春',
      startDate: '2026-05-04',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const week1Cancel: CourseException = {
      id: 'exc-w1-cancel',
      courseId: 'course-1',
      originalDate: '2026-05-04',
      originalStartTime: '08:00',
      type: 'cancel',
      reason: '第一周调休',
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const week2Days = Array.from({ length: 7 }, (_, i) => dayjs('2026-05-11').add(i, 'day'));

    renderInspector({
      weekDays: week2Days,
      weekNum: 2,
      currentSemester: semester,
      selected: { type: 'course', id: 'course-1', scheduleId: 'schedule-1', sessionDate: '2026-05-04' },
      courseExceptions: [week1Cancel],
      onToggleCourseSkip,
    });

    // Week 2 should NOT display Week 1's cancel status; clicking 本周调休 must target Week 2 (2026-05-11)
    expect(screen.getByText('第 2 周')).toBeInTheDocument();
    expect(screen.getByText('正常行课')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '本周调休' }));
    expect(onToggleCourseSkip).toHaveBeenCalledWith(course, '2026-05-11', false, undefined, '08:00');
  });

  it('CAL-11: resolves synthetic rescheduled-in course sessions (exception-slot-*) in CalendarInspector and anchor helper', () => {
    const onToggleCourseSkip = vi.fn();
    const semester = {
      id: 'sem-2w',
      name: '短学期',
      startDate: '2026-05-04',
      totalWeeks: 2,
      isCurrent: true,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const noSlotCourse = {
      ...course,
      id: 'course-syn',
      schedule: [],
    } as unknown as Course;
    const makeupException: CourseException = {
      id: 'ex-syn',
      courseId: 'course-syn',
      originalDate: '2026-05-04',
      originalStartTime: '08:00',
      type: 'modify',
      newDate: '2026-05-18',
      newStartTime: '15:00',
      newEndTime: '16:40',
      newLocation: 'D404',
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const week3Days = Array.from({ length: 7 }, (_, i) => dayjs('2026-05-18').add(i, 'day'));

    renderInspector({
      weekDays: week3Days,
      weekNum: 3,
      currentSemester: semester,
      courses: [noSlotCourse],
      courseExceptions: [makeupException],
      selected: {
        type: 'course',
        id: 'course-syn',
        scheduleId: 'exception-slot-ex-syn',
        sessionDate: '2026-05-04',
      },
      onToggleCourseSkip,
    });

    expect(screen.queryByText('未设置上课时段')).not.toBeInTheDocument();
    expect(screen.queryByText('本周无课')).not.toBeInTheDocument();
    expect(screen.getByText('已调课（05/18 15:00–16:40）')).toBeInTheDocument();
    expect(screen.getByText('D404')).toBeInTheDocument();
    const skipBtn = screen.getByRole('button', { name: '本周调休' });
    expect(skipBtn).toBeEnabled();
    fireEvent.click(skipBtn);
    expect(onToggleCourseSkip).toHaveBeenCalledWith(noSlotCourse, '2026-05-04', false, undefined, '08:00');

    // Anchor helper also resolves non-null schedule so CourseDetailModal opens cleanly
    const anchor = resolveCourseSessionAnchorForWeek({
      course: noSlotCourse,
      scheduleId: 'exception-slot-ex-syn',
      sessionDate: '2026-05-04',
      weekDays: week3Days,
      weekNum: 3,
      courseExceptions: [makeupException],
      semester,
    });
    expect(anchor.schedule?.id).toBe('exception-slot-ex-syn');
    expect(anchor.schedule?.startTime).toBe('08:00');
    expect(anchor.sessionDate?.format('YYYY-MM-DD')).toBe('2026-05-04');
  });

  it('CAL-7: blocks elapsed slots on logicalToday after midnight before dayStartHour instead of recommending yesterday morning', () => {
    // dayStartHour=4, wall clock 2026-05-05 01:30 -> logicalToday is 2026-05-04
    const afterMidnight = dayjs('2026-05-05 01:30');
    const minStart = resolveQuickSlotMinStartMinutes({
      dateStr: '2026-05-04',
      logicalTodayStr: '2026-05-04',
      now: afterMidnight,
      startHour: 8,
    });
    expect(minStart).toBe(24 * 60);
    expect(findFirstAvailableSlot({
      dateStr: '2026-05-04',
      durationMinutes: 45,
      startHour: 8,
      endHour: 22,
      courseSessions: [],
      tasks: [],
      minStartMinutes: minStart,
    })).toBeNull();

    // wallDate < logicalTodayStr leaves search unbounded from startHour
    expect(resolveQuickSlotMinStartMinutes({
      dateStr: '2026-05-04',
      logicalTodayStr: '2026-05-04',
      now: dayjs('2026-05-03 23:00'),
      startHour: 8,
    })).toBeUndefined();

    renderInspector({
      selected: { type: 'task', id: 'task-2' },
      dayStartHour: 4,
      logicalToday: dayjs('2026-05-04'),
      now: afterMidnight,
    });
    expect(screen.getByRole('button', { name: '今日剩余时段已排满' })).toBeInTheDocument();
  });

  it('CAL-18: displays and quick-schedules the same default duration when backlog task has no estimatedTime', () => {
    const noEstimateBacklog = {
      id: 'task-no-est',
      title: '无预估待排',
      status: 'todo',
      dateMode: 'single',
      scene: 'life',
      quadrant: 'q3',
      timeSpent: 0,
    } as Task;
    renderInspector({
      selected: { type: 'task', id: 'task-no-est' },
      courses: [],
      weekTasks: [],
      allTasks: [noEstimateBacklog],
      logicalToday: dayjs('2026-05-04'),
      now: dayjs('2026-05-04 07:00'),
    });

    expect(screen.getByText(`预计 ${DEFAULT_CALENDAR_TASK_MINUTES} 分钟`)).toBeInTheDocument();
    expect(screen.getByText(`${DEFAULT_CALENDAR_TASK_MINUTES} 分钟`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /排入 05\/04 08:00–08:45/ })).toBeInTheDocument();
  });

  it('T09-08: targets a regular backlog task planned future/current date within the active week before falling back to today', () => {
    const plannedWedTask = {
      id: 'task-wed-planned',
      title: '周三待排',
      status: 'todo',
      dateMode: 'single',
      planDate: '2026-05-06',
      startDate: '2026-05-06',
      estimatedTime: 30,
      scene: 'study',
    } as Task;
    const mondayFullTask = {
      ...task,
      id: 'mon-full',
      startDate: '2026-05-04',
      startTime: '08:00',
      endTime: '22:00',
    } as Task;

    renderInspector({
      selected: { type: 'task', id: 'task-wed-planned' },
      courses: [],
      weekTasks: [mondayFullTask, plannedWedTask],
      allTasks: [mondayFullTask, plannedWedTask],
      logicalToday: dayjs('2026-05-04'),
      now: dayjs('2026-05-04 09:00'),
    });

    // 今天周一已满，但周三计划日空闲 -> 按钮应推荐周三 05/06
    expect(screen.getByRole('button', { name: /排入 05\/06 08:00–08:30/ })).toBeInTheDocument();
  });

  it('T09-10: uses all-day copy ("设为全天" / "全天事项") for recurring and progress tasks instead of backlog wording', () => {
    const onTaskUnslot = vi.fn();
    const timedProgressTask = {
      id: 'progress-timed',
      title: '论文推进',
      status: 'todo',
      dateMode: 'progress',
      startDate: '2026-05-04',
      endDate: '2026-05-20',
      startTime: '09:00',
      endTime: '10:00',
      scene: 'study',
    } as Task;
    const alldayRecurringTask = {
      id: 'rec-1:2026-05-04',
      title: '每日背单词',
      status: 'todo',
      dateMode: 'single',
      startDate: '2026-05-04',
      planDate: '2026-05-04',
      scene: 'study',
      occurrenceMeta: {
        taskId: 'rec-1',
        occurrenceDate: '2026-05-04',
        effectiveDate: '2026-05-04',
        source: 'resolved-recurring-occurrence',
      },
    } as Task;

    const { rerender } = renderInspector({
      selected: { type: 'task', id: 'progress-timed' },
      weekTasks: [timedProgressTask],
      allTasks: [timedProgressTask],
      onTaskUnslot,
    });

    const unslotProgressBtn = screen.getByRole('button', { name: '设为全天' });
    expect(screen.queryByRole('button', { name: '移回待排' })).not.toBeInTheDocument();
    fireEvent.click(unslotProgressBtn);
    expect(onTaskUnslot).toHaveBeenCalledWith(timedProgressTask);

    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'rec-1:2026-05-04' },
      weekTasks: [alldayRecurringTask],
      allTasks: [alldayRecurringTask],
    })} />);
    expect(document.querySelector('#cal-insp-kind')).toHaveTextContent('全天事项');

    // 普通单日已排任务仍显示“移回待排”
    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'task-1' },
    })} />);
    expect(screen.getByRole('button', { name: '移回待排' })).toBeInTheDocument();
  });

  it('LM-080 (Q9): detects crossing midnight and dayStartHour, allows overnight time saves, and shows 次日 badge', async () => {
    expect(isCrossDayClockRange('23:00', '01:00', 0)).toBe(true);
    expect(isCrossDayClockRange('03:00', '05:00', 4)).toBe(true);
    expect(isCrossDayClockRange('09:00', '10:00', 4)).toBe(false);

    const onTaskDateTimeUpdate = vi.fn(async () => true);
    const overnightTask = {
      ...task,
      id: 'task-overnight',
      startTime: '23:00',
      endTime: '01:00',
    };

    renderInspector({
      selected: { type: 'task', id: 'task-overnight' },
      weekTasks: [overnightTask],
      allTasks: [overnightTask],
      dayStartHour: 4,
      onTaskDateTimeUpdate,
    });

    fireEvent.click(screen.getByTestId('cal-insp-time-btn'));
    expect(screen.getByTestId('cal-insp-cross-day-badge')).toHaveTextContent('次日');

    const startInput = screen.getByLabelText('开始时间') as HTMLInputElement;
    const endInput = screen.getByLabelText('结束时间') as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: '23:30' } });
    fireEvent.change(endInput, { target: { value: '00:30' } });
    expect(screen.getByTestId('cal-insp-cross-day-badge')).toHaveTextContent('次日');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(onTaskDateTimeUpdate).toHaveBeenCalledWith(
      overnightTask,
      expect.objectContaining({ startTime: '23:30', endTime: '00:30' }),
    );
  });

  it('TM-50: distinguishes same-day logical boundary crossing (跨换日点) from overnight (次日)', () => {
    expect(classifyCrossDayClockRange('23:00', '01:00', 4)).toEqual({
      isOvernight: true,
      crossesLogicalDayBoundary: false,
    });
    expect(classifyCrossDayClockRange('03:00', '05:00', 4)).toEqual({
      isOvernight: false,
      crossesLogicalDayBoundary: true,
    });

    const logicalCrossingTask = {
      ...task,
      id: 'task-logical-crossing',
      startTime: '03:00',
      endTime: '05:00',
    };

    renderInspector({
      selected: { type: 'task', id: 'task-logical-crossing' },
      weekTasks: [logicalCrossingTask],
      allTasks: [logicalCrossingTask],
      dayStartHour: 4,
      onTaskDateTimeUpdate: vi.fn(async () => true),
    });

    fireEvent.click(screen.getByTestId('cal-insp-time-btn'));
    expect(screen.getByTestId('cal-insp-cross-day-badge')).toHaveTextContent('跨换日点');
  });

  it('R4: ignores stale Task A schedule save settlement after switching to Task B so Task B editor and save lock are preserved', async () => {
    const taskA: Task = { ...task, id: 'task-race-a', title: '任务A', startTime: '09:00', endTime: '10:00' };
    const taskB: Task = { ...task, id: 'task-race-b', title: '任务B', startTime: '14:00', endTime: '15:00' };
    let resolveSaveA!: (value: boolean) => void;
    let resolveSaveB!: (value: boolean) => void;
    const onTaskDateTimeUpdate = vi.fn((target: Task) => (
      target.id === 'task-race-a'
        ? new Promise<boolean>((resolve) => { resolveSaveA = resolve; })
        : new Promise<boolean>((resolve) => { resolveSaveB = resolve; })
    ));

    const { rerender } = renderInspector({
      selected: { type: 'task', id: 'task-race-a' },
      weekTasks: [taskA, taskB],
      allTasks: [taskA, taskB],
      onTaskDateTimeUpdate,
    });

    // Start saving Task A time
    fireEvent.click(screen.getByTestId('cal-insp-time-btn'));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(onTaskDateTimeUpdate).toHaveBeenCalledTimes(1);

    // Switch to Task B before Task A resolves, then start saving Task B
    rerender(<CalendarInspector {...buildProps({
      selected: { type: 'task', id: 'task-race-b' },
      weekTasks: [taskA, taskB],
      allTasks: [taskA, taskB],
      onTaskDateTimeUpdate,
    })} />);
    fireEvent.click(screen.getByTestId('cal-insp-time-btn'));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(onTaskDateTimeUpdate).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();

    // Task A resolves while Task B save is still pending -> Task B editor must remain open & locked
    await act(async () => {
      resolveSaveA(true);
      await Promise.resolve();
    });
    expect(screen.getByLabelText('开始时间')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();

    // Task B resolves -> editor closes cleanly
    await act(async () => {
      resolveSaveB(true);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByLabelText('开始时间')).not.toBeInTheDocument();
    });
  });
});
