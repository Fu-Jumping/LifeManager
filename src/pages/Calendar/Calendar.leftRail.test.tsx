import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import CalendarLeftRail from './components/CalendarLeftRail';
import type { Course, Semester, Task } from '../../types';

const courses = [
  {
    id: 'course-1',
    name: '软件工程',
    color: '#5B8DEF',
    teacher: '陈老师',
    schedule: [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00', weekType: 'all', startWeek: 1, endWeek: 18 }],
  },
] as unknown as Course[];

const unslottedTask = {
  id: 'task-1',
  title: '整理课程笔记',
  status: 'todo',
  dateMode: 'single',
  estimatedTime: 45,
  scene: 'study',
  createdAt: '2026-05-01T00:00:00.000Z',
  updatedAt: '2026-05-02T00:00:00.000Z',
} as Task;

const timedTask = {
  id: 'task-2',
  title: '已完成任务',
  status: 'completed',
  dateMode: 'single',
  startDate: '2026-05-04',
  startTime: '09:00',
  endTime: '10:00',
  scene: 'life',
} as Task;

const renderRail = (overrides: Partial<React.ComponentProps<typeof CalendarLeftRail>> = {}) => {
  const props: React.ComponentProps<typeof CalendarLeftRail> = {
    open: true,
    month: dayjs('2026-05-01'),
    startOfWeek: 1,
    weekNum: 9,
    weekDays: Array.from({ length: 7 }, (_, index) => dayjs('2026-05-04').add(index, 'day')),
    courses,
    weekTasks: [unslottedTask, timedTask],
    backlogTasks: [unslottedTask],
    layers: { courses: true, study: true, work: true, life: true },
    quickSchedulingTaskId: null,
    onMonthChange: vi.fn(),
    onSelectDate: vi.fn(),
    onToggleLayer: vi.fn(),
    onResetLayers: vi.fn(),
    onBacklogClick: vi.fn(),
    onQuickSchedule: vi.fn(),
    onCreateBacklogTask: vi.fn(),
    ...overrides,
  };

  const result = render(<CalendarLeftRail {...props} />);
  return { ...result, props };
};

describe('CalendarLeftRail', () => {
  it('renders a real mini month, four layers, backlog tasks and footer stats', () => {
    const { container } = renderRail();

    expect(container.querySelector('#cal-left-rail')).toBeVisible();
    expect(screen.getByText('2026 年 5 月')).toBeInTheDocument();
    expect(container.querySelectorAll('[data-testid^="calendar-mini-day-"]')).toHaveLength(42);
    expect(screen.getByRole('checkbox', { name: '大学课程图层' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '学习图层' })).toBeChecked();
    expect(screen.getAllByRole('checkbox')).toHaveLength(4);
    expect(screen.getByText('整理课程笔记')).toBeInTheDocument();
    expect(container.querySelector('.cal-rail-foot')).toHaveTextContent('1 节课');
    expect(container.querySelector('.cal-rail-foot')).toHaveTextContent('1/2 含全天完成');
    expect(container.querySelector('.cal-rail-foot')).toHaveTextContent('1 待排');
  });

  it('forwards month navigation, date selection, layer toggles and backlog actions', () => {
    const onMonthChange = vi.fn();
    const onSelectDate = vi.fn();
    const onToggleLayer = vi.fn();
    const onResetLayers = vi.fn();
    const onBacklogClick = vi.fn();
    const onQuickSchedule = vi.fn();
    const onCreateBacklogTask = vi.fn();
    renderRail({
      onMonthChange,
      onSelectDate,
      onToggleLayer,
      onResetLayers,
      onBacklogClick,
      onQuickSchedule,
      onCreateBacklogTask,
    });

    fireEvent.click(screen.getByRole('button', { name: '上个月' }));
    expect(onMonthChange.mock.calls[0][0].format('YYYY-MM')).toBe('2026-04');

    fireEvent.click(screen.getByRole('button', { name: '下个月' }));
    expect(onMonthChange.mock.calls[1][0].format('YYYY-MM')).toBe('2026-06');

    fireEvent.click(screen.getByTestId('calendar-mini-day-2026-05-12'));
    expect(onSelectDate).toHaveBeenCalledWith('2026-05-12');

    fireEvent.click(screen.getByRole('checkbox', { name: '大学课程图层' }));
    expect(onToggleLayer).toHaveBeenCalledWith('courses');

    fireEvent.click(screen.getByRole('button', { name: '全选' }));
    expect(onResetLayers).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('整理课程笔记'));
    expect(onBacklogClick).toHaveBeenCalledWith(unslottedTask);

    fireEvent.click(screen.getByRole('button', { name: '快捷排入空档' }));
    expect(onQuickSchedule).toHaveBeenCalledWith(unslottedTask);

    fireEvent.click(screen.getByRole('button', { name: '新建待排任务' }));
    expect(onCreateBacklogTask).toHaveBeenCalledTimes(1);
  });

  it('aligns the mini month to a Sunday week start', () => {
    const { container } = renderRail({ startOfWeek: 0 });
    expect(container.querySelector('.cal-mini-dows')?.textContent).toBe('日一二三四五六');
    expect(screen.getByTestId('calendar-mini-day-2026-04-26')).toBeInTheDocument();
  });

  it('hides itself without leaving a rail footprint when collapsed', () => {
    renderRail({ open: false });
    expect(document.querySelector('#cal-left-rail')).not.toBeVisible();
  });

  it('deducts cancelled course exceptions from layer count and footer count', () => {
    const { container } = renderRail({
      courseExceptions: [
        {
          id: 'exc-cancel-1',
          courseId: 'course-1',
          originalDate: '2026-05-04',
          type: 'cancel',
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    expect(container.querySelector('.cal-layer__count')).toHaveTextContent('0');
    expect(container.querySelector('.cal-rail-foot')).toHaveTextContent('0 节课');
  });

  it('computes mini-month dots from allTasks (including recurring) and per-row semester weeks', () => {
    const recurringTask = {
      id: 'task-rec-1',
      title: '每日背单词',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      scene: 'study',
    } as unknown as Task;
    const semester = {
      id: 'sem-1',
      name: '2026 春',
      startDate: '2026-05-04',
      totalWeeks: 2,
      isCurrent: true,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      deletedAt: null,
    };
    const twoWeekCourse = {
      id: 'course-2w',
      name: '短学期课',
      color: '#5B8DEF',
      schedule: [{ dayOfWeek: 2, startTime: '10:00', endTime: '12:00', weekType: 'all', startWeek: 1, endWeek: 1 }],
    } as unknown as Course;

    renderRail({
      courses: [twoWeekCourse],
      currentSemester: semester,
      weekTasks: [],
      allTasks: [recurringTask],
    });

    // 非本周的 5 月 15 日也应有循环任务圆点
    expect(screen.getByTestId('calendar-mini-day-2026-05-15')).toHaveClass('is-has-item');
    // 第 1 周周二（5月5日）有课，第 2 周周二（5月12日）不在 1-1 周且无该日外单独任务 -> 仅判断课程行周次逻辑（5月12日因每日循环仍有任务点，故用仅课程场景再验证）
    const { container } = renderRail({
      courses: [twoWeekCourse],
      currentSemester: semester,
      weekTasks: [],
      allTasks: [],
    });
    expect(container.querySelectorAll('[data-testid="calendar-mini-day-2026-05-05"].is-has-item')).toHaveLength(1);
    expect(container.querySelectorAll('[data-testid="calendar-mini-day-2026-05-12"].is-has-item')).toHaveLength(0);
  });

  it('deducts hidden layers from footer course and task counts while keeping backlog count', () => {
    const { container } = renderRail({
      layers: { courses: false, study: true, work: true, life: false },
    });

    expect(container.querySelector('.cal-rail-foot')).toHaveTextContent('0 节课');
    expect(container.querySelector('.cal-rail-foot')).toHaveTextContent('0/1 含全天完成');
    expect(container.querySelector('.cal-rail-foot')).toHaveTextContent('1 待排');
  });

  it('CAL-02 & CAL-08: counts weekly courses without active semester, respects semester totalWeeks, and excludes recurring/progress from backlog', () => {
    const shortCourse = {
      id: 'course-short',
      name: '短周数课程',
      color: '#5B8DEF',
      schedule: [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00', weekType: 'all', startWeek: 1, endWeek: 1 }],
    } as unknown as Course;
    const deletedSemester = {
      id: 'sem-deleted',
      name: '已删学期',
      startDate: '2026-05-04',
      totalWeeks: 1,
      isCurrent: true,
      createdAt: '',
      updatedAt: '',
      deletedAt: '2026-05-01T00:00:00.000Z',
    };
    const recurringUnslotted = {
      ...unslottedTask,
      id: 'rec-unslotted',
      title: '循环母版',
      dateMode: 'recurring',
    } as Task;
    const progressUnslotted = {
      ...unslottedTask,
      id: 'prog-unslotted',
      title: '进度母版',
      dateMode: 'progress',
    } as Task;

    const { container, rerender } = renderRail({
      weekNum: 0,
      courses: [shortCourse],
      currentSemester: deletedSemester,
      backlogTasks: [unslottedTask, recurringUnslotted, progressUnslotted],
    });

    // 无有效学期 -> 课程每周生效且仅保留普通待排任务
    expect(container.querySelector('.cal-layer__count')).toHaveTextContent('1');
    expect(container.querySelector('.cal-rail-foot')).toHaveTextContent('1 节课');
    expect(container.querySelector('.cal-rail-foot')).toHaveTextContent('1 待排');
    expect(screen.queryByText('循环母版')).not.toBeInTheDocument();
    expect(screen.queryByText('进度母版')).not.toBeInTheDocument();

    // 已配置学期 totalWeeks=2 且当前第 3 周，即使课程 endWeek=10 也不应计入或标点
    rerender(
      <CalendarLeftRail
        open
        month={dayjs('2026-05-01')}
        startOfWeek={1}
        weekNum={3}
        weekDays={Array.from({ length: 7 }, (_, index) => dayjs('2026-05-18').add(index, 'day'))}
        courses={[{
          id: 'course-over',
          name: '超学期课程',
          color: '#5B8DEF',
          schedule: [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00', weekType: 'all', startWeek: 1, endWeek: 10 }],
        } as unknown as Course]}
        weekTasks={[]}
        backlogTasks={[]}
        allTasks={[]}
        currentSemester={{ ...deletedSemester, id: 'sem-active', totalWeeks: 2, deletedAt: null }}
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
    expect(container.querySelector('.cal-layer__count')).toHaveTextContent('0');
    expect(screen.getByTestId('calendar-mini-day-2026-05-18')).not.toHaveClass('is-has-item');
  });

  it('differentiates courses vs work colors, sets aria-current on today, guards backlog quick-button keydown, and cleans dragging class on unmount', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 5, 12));
    try {
      const onBacklogClick = vi.fn();
      const { container, unmount } = renderRail({ onBacklogClick });

      const layerLabels = Array.from(container.querySelectorAll<HTMLElement>('.cal-layer'));
      expect(layerLabels[0].getAttribute('style')).toContain('#3d6cb9');
      expect(layerLabels[2].getAttribute('style')).toContain('#c97a2b');

      expect(screen.getByTestId('calendar-mini-day-2026-05-05')).toHaveAttribute('aria-current', 'date');
      expect(screen.getByTestId('calendar-mini-day-2026-05-06')).not.toHaveAttribute('aria-current');

      const quickBtn = screen.getByRole('button', { name: '快捷排入空档' });
      fireEvent.keyDown(quickBtn, { key: 'Enter' });
      expect(onBacklogClick).not.toHaveBeenCalled();

      const card = container.querySelector('.cal-backlog-card')!;
      fireEvent.dragStart(card, { dataTransfer: { effectAllowed: '', setData: vi.fn() } });
      expect(document.body).toHaveClass('is-cal-dragging');
      expect(card).toHaveClass('is-dragging');

      // 全局 window drop 兜底清理拖拽样式（模拟卡片投放后立即卸载未触发 dragend）
      fireEvent(window, new Event('drop'));
      expect(document.body).not.toHaveClass('is-cal-dragging');
      expect(card).not.toHaveClass('is-dragging');

      fireEvent.dragStart(card, { dataTransfer: { effectAllowed: '', setData: vi.fn() } });
      expect(document.body).toHaveClass('is-cal-dragging');
      unmount();
      expect(document.body).not.toHaveClass('is-cal-dragging');
    } finally {
      vi.useRealTimers();
    }
  });

  it('CAL-18: uses the same default duration (45 min) for backlog card metadata and drag payload when estimatedTime is unset', () => {
    const noEstimateTask = {
      ...unslottedTask,
      id: 'task-no-est',
      title: '无预估时长任务',
      estimatedTime: undefined,
    } as Task;
    const { container } = renderRail({ backlogTasks: [noEstimateTask], weekTasks: [noEstimateTask] });

    expect(screen.getByText(/学习 · 45 分钟/)).toBeInTheDocument();

    const store = new Map<string, string>();
    const card = container.querySelector('.cal-backlog-card')!;
    fireEvent.dragStart(card, {
      dataTransfer: {
        effectAllowed: '',
        setData: (type: string, value: string) => store.set(type, value),
      },
    });
    const payload = JSON.parse(store.get('application/x-lifemanager-task') || '{}');
    expect(payload.duration).toBe(45);
  });

  it('TM-48: shows course dots for non-current semester months when allCourses is provided', () => {
    const springSemester: Semester = {
      id: 'sem-spring',
      name: '2026 春',
      startDate: '2026-03-02',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    };
    const autumnSemester: Semester = {
      id: 'sem-autumn',
      name: '2026 秋',
      startDate: '2026-09-07',
      totalWeeks: 16,
      isCurrent: false,
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    };
    const springCourse: Course = {
      id: 'course-spring',
      name: '高等数学',
      color: '#4E79A7',
      semesterId: 'sem-spring',
      schedule: [{
        id: 'sch-spring',
        dayOfWeek: 1,
        startTime: '08:00',
        endTime: '09:40',
        weekType: 'all',
        startWeek: 1,
        endWeek: 16,
      }],
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    };
    const autumnCourse: Course = {
      id: 'course-autumn',
      name: '计算机网络',
      color: '#59A14F',
      semesterId: 'sem-autumn',
      schedule: [{
        id: 'sch-autumn',
        dayOfWeek: 1,
        startTime: '10:00',
        endTime: '11:40',
        weekType: 'all',
        startWeek: 1,
        endWeek: 16,
      }],
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    };

    renderRail({
      month: dayjs('2026-09-01'),
      courses: [springCourse],
      allCourses: [springCourse, autumnCourse],
      currentSemester: springSemester,
      semesters: [springSemester, autumnSemester],
    });

    const targetCell = screen.getByTestId('calendar-mini-day-2026-09-07');
    expect(targetCell).toHaveClass('is-has-item');
  });
});
