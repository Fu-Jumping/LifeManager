import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import CalendarInspector from './components/CalendarInspector';
import type { Course, CourseSchedule, Task } from '../../types';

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
    expect(screen.getByText('日程完成')).toBeInTheDocument();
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
    expect(screen.getByRole('button', { name: '今日已排满' })).toBeInTheDocument();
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
});
