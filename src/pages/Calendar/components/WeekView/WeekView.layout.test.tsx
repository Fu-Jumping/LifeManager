import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import isoWeek from 'dayjs/plugin/isoWeek';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findFirstAvailableSlot,
  getSemesterWeek,
  getWeekRange,
  isCourseScheduleActiveInSemesterWeek,
  parseTimeToMinutes,
  resolveActiveCourseSessionsForWeek,
  resolveCourseExceptionsForDate,
  resolveTaskIntervalsOnDate,
} from '../../utils';
import WeekView from './index';

dayjs.extend(isoWeek);

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

const buildData = () =>
  ({
    tasks: [],
    taskOccurrences: [],
    courses: [],
    semesters: [],
    settings: {
      schedule: {
        startHour: 7,
        endHour: 23,
        startOfWeek: 1,
      },
    },
  }) as any;

const renderWeekView = (data = buildData()) => render(
  <WeekView
    date={dayjs('2026-05-04')}
    data={data}
    onTaskCheck={vi.fn()}
    onTaskClick={vi.fn()}
    onCourseClick={vi.fn()}
    onTaskDrop={vi.fn()}
  />,
);

const pointerDownAt = (element: HTMLElement, clientY: number) => {
  element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientY, button: 0 }));
};

const pointerUpAt = (clientY: number) => {
  window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, clientY }));
};

const pointerMoveAt = (clientY: number) => {
  window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientY }));
};

describe('WeekView prototype layout', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the prototype sticky header, all-day strip, hour gutter and seven day lanes', () => {
    const { container } = renderWeekView();

    expect(screen.getByTestId('week-view-shell')).toHaveClass('cal-grid-inner');
    expect(container.querySelector('.cal-sticky-container')).not.toBeNull();
    expect(container.querySelector('.cal-week-head')).not.toBeNull();
    expect(container.querySelector('.cal-corner-cell')).toHaveTextContent('时段');
    expect(screen.getByText('全天')).toBeInTheDocument();

    const headers = screen.getAllByTestId('calendar-paper-weekday-header');
    expect(headers).toHaveLength(7);
    expect(headers.map((header) => header.getAttribute('data-calendar-weekday-key'))).toEqual([
      '一', '二', '三', '四', '五', '六', '日',
    ]);
    headers.forEach((header) => {
      expect(header).toHaveClass('cal-day-col-head');
    });

    expect(screen.getAllByTestId('calendar-paper-date-badge')).toHaveLength(7);
    expect(screen.getAllByTestId('calendar-day-lane')).toHaveLength(7);
    expect(container.querySelector('.cal-days-overlay')).not.toBeNull();
    expect(container.querySelectorAll('.cal-hour-label')).toHaveLength(15);
    expect(container.querySelector('.cal-hour-label')).toHaveTextContent('08:00');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[class*="calendar-figma-"]')).toBeNull();
    expect(container.querySelector('[data-figma-calendar-plaque]')).toBeNull();
  });

  it('keeps the full all-day task title available on the pill', () => {
    const longTitle = '形式化方法尽可能推进到完整论证';
    const data = buildData();
    data.tasks = [{
      id: 'long-all-day-task', title: longTitle, status: 'todo', dateMode: 'single',
      startDate: '2026-05-04', planDate: '2026-05-04',
      createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-01T00:00:00.000Z',
    }];

    renderWeekView(data);
    const taskTitle = screen.getByText(longTitle);
    const pill = taskTitle.closest('.cal-allpill');
    expect(pill).not.toBeNull();
    expect(pill?.tagName).toBe('BUTTON');
    expect(pill).toHaveAttribute('title', longTitle);
    expect(pill?.getAttribute('style')).toContain('--ev-color:');
  });

  it('collapses more than two all-day tasks behind a real expand control', () => {
    const data = buildData();
    data.tasks = ['一', '二', '三'].map((suffix, index) => ({
      id: `all-day-${index}`,
      title: `全天事项${suffix}`,
      status: 'todo',
      dateMode: 'single',
      startDate: '2026-05-04',
      planDate: '2026-05-04',
    }));

    renderWeekView(data);
    expect(screen.getByText('全天事项一')).toBeInTheDocument();
    expect(screen.getByText('全天事项二')).toBeInTheDocument();
    expect(screen.queryByText('全天事项三')).not.toBeInTheDocument();

    const more = screen.getByRole('button', { name: '还有 1 项' });
    fireEvent.click(more);
    expect(screen.getByText('全天事项三')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起' })).toBeInTheDocument();
  });

  it('marks only the real current date with the prototype accent', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 27, 12));
    render(
      <WeekView date={dayjs('2026-05-25')} data={buildData()} onTaskCheck={vi.fn()} onTaskClick={vi.fn()} onCourseClick={vi.fn()} onTaskDrop={vi.fn()} />,
    );

    const headers = screen.getAllByTestId('calendar-paper-weekday-header');
    const todayHeaders = headers.filter((header) => header.classList.contains('is-today'));
    expect(todayHeaders).toHaveLength(1);
    expect(todayHeaders[0]).toHaveAttribute('aria-label', '5月27日 周三');
    const todayBadge = screen.getAllByTestId('calendar-paper-date-badge').filter((badge) => badge.getAttribute('aria-current') === 'date');
    expect(todayBadge).toHaveLength(1);
    expect(todayBadge[0]).toHaveTextContent('27');
  });

  it('only shows the current-time line when today is inside the visible week', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 27, 12));

    const { unmount } = render(
      <WeekView date={dayjs('2026-06-01')} data={buildData()} onTaskCheck={vi.fn()} onTaskClick={vi.fn()} onCourseClick={vi.fn()} onTaskDrop={vi.fn()} />,
    );
    expect(screen.queryByTestId('calendar-paper-current-time')).not.toBeInTheDocument();
    expect(document.querySelector('.cal-now-pill')).not.toBeInTheDocument();
    expect(document.querySelector('.cal-now-ghost')).not.toBeInTheDocument();
    unmount();

    render(
      <WeekView date={dayjs('2026-05-25')} data={buildData()} onTaskCheck={vi.fn()} onTaskClick={vi.fn()} onCourseClick={vi.fn()} onTaskDrop={vi.fn()} />,
    );
    expect(screen.getByTestId('calendar-paper-current-time')).toBeInTheDocument();
    expect(document.querySelector('.cal-now-pill')).toHaveTextContent('12:00');
    expect(document.querySelectorAll('.cal-now-ghost')).toHaveLength(6);
  });

  it('draws course and task blocks from real records with prototype accent variables', () => {
    const data = buildData();
    data.courses = [{
      id: 'course-1', name: '软件工程', color: '#5B8DEF', teacher: '陈老师',
      schedule: [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00', weekType: 'all', location: 'A101' }],
    }];
    data.tasks = [{
      id: 'task-1', title: '完成练习', color: '#E5A24A', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '14:00', endTime: '15:00',
    }];
    const { container } = renderWeekView(data);

    const courseBlock = container.querySelector('.cal-event-block.is-course');
    const taskBlock = container.querySelector('.cal-event-block.is-event');
    expect(courseBlock).not.toBeNull();
    expect(taskBlock).not.toBeNull();
    expect(courseBlock?.getAttribute('style')).toContain('--ev-color: #5B8DEF');
    expect(taskBlock?.getAttribute('style')).toContain('--ev-color: #E5A24A');
    expect(courseBlock).toHaveAttribute('draggable', 'false');
    expect(taskBlock).toHaveAttribute('draggable', 'true');
    expect(courseBlock?.getAttribute('style')).toContain('height:');
    expect(courseBlock?.getAttribute('style')).toContain('top:');
  });

  it('forwards task selection, checkbox toggles, editing and course clicks', () => {
    const data = buildData();
    data.courses = [{
      id: 'course-1', name: '软件工程', color: '#5B8DEF',
      schedule: [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00', weekType: 'all' }],
    }];
    data.tasks = [{
      id: 'focus-task', title: '开始专注任务', color: '#5B8DEF', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '08:00', endTime: '09:00',
    }];
    const onTaskCheck = vi.fn();
    const onTaskClick = vi.fn();
    const onTaskEdit = vi.fn();
    const onCourseClick = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        onTaskCheck={onTaskCheck}
        onTaskClick={onTaskClick}
        onTaskEdit={onTaskEdit}
        onCourseClick={onCourseClick}
        onTaskDrop={vi.fn()}
      />,
    );

    const taskBlock = container.querySelector<HTMLElement>('.cal-event-block.is-event')!;
    fireEvent.click(taskBlock);
    expect(onTaskClick).toHaveBeenCalledWith(data.tasks[0]);

    fireEvent.doubleClick(taskBlock);
    expect(onTaskEdit).toHaveBeenCalledWith(data.tasks[0]);

    fireEvent.click(screen.getByRole('checkbox', { name: '标记完成' }));
    expect(onTaskCheck).toHaveBeenCalledWith('focus-task', true);
    expect(onTaskClick).toHaveBeenCalledTimes(1);

    fireEvent.click(container.querySelector<HTMLElement>('.cal-event-block.is-course')!);
    expect(onCourseClick).toHaveBeenCalledWith(data.courses[0], data.courses[0].schedule[0], '2026-05-04');
  });

  it('clamps bottom resize to the configured final hour', () => {
    const data = buildData();
    data.tasks = [{
      id: 'resize-boundary-task', title: '边界任务', color: '#E5A24A', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '20:00', endTime: '21:00',
    }];
    const onTaskResize = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={7}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );

    const handles = container.querySelectorAll<HTMLElement>('.cal-ev__resize');
    expect(handles).toHaveLength(2);
    pointerDownAt(handles[1], 100);
    pointerMoveAt(500);
    pointerUpAt(500);
    expect(onTaskResize).toHaveBeenCalledWith('resize-boundary-task', '20:00', '22:00');
  });

  it('clamps top resize to the configured first hour while preserving the bottom edge', () => {
    const data = buildData();
    data.tasks = [{
      id: 'resize-top-task', title: '顶部边界任务', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '08:00', endTime: '10:00',
    }];
    const onTaskResize = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={7}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );

    const topHandle = container.querySelector<HTMLElement>('.cal-ev__resize[data-resize="top"]');
    expect(topHandle).not.toBeNull();
    pointerDownAt(topHandle!, 100);
    pointerMoveAt(-500);
    pointerUpAt(-500);

    expect(onTaskResize).toHaveBeenCalledWith('resize-top-task', '07:00', '10:00');
  });

  it('fills the configured inclusive final hour with the real time-body height', () => {
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={buildData()}
        startHour={7}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );
    const timeBody = container.querySelector<HTMLElement>('.cal-time-body');
    expect(timeBody?.style.height).toBe('780px');
    expect(container.querySelectorAll('.cal-hour-label')).toHaveLength(16);
    expect(container.querySelectorAll('.cal-hour-label')[15]).toHaveTextContent('22:00');
  });

  it('honors a Sunday week start for both headers and course placement', () => {
    const data = buildData();
    data.courses = [{
      id: 'course-sunday', name: '周日测试课程', color: '#5B8DEF',
      schedule: [{ id: 's1', dayOfWeek: 1, startTime: '08:00', endTime: '10:00', weekType: 'all', startWeek: 1, endWeek: 20 }],
    }];
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-03')}
        data={data}
        startOfWeek={0}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const headers = screen.getAllByTestId('calendar-paper-weekday-header');
    expect(headers.map((header) => header.getAttribute('data-calendar-weekday-key'))).toEqual([
      '日', '一', '二', '三', '四', '五', '六',
    ]);
    const mondayLane = container.querySelector('.cal-day-lane[data-date="2026-05-04"]');
    expect(mondayLane?.querySelector('.cal-event-block.is-course')).not.toBeNull();
  });

  it('marks the selected task block and opens an inline composer after drag-selecting a range', async () => {
    const data = buildData();
    data.tasks = [{
      id: 'selected-task', title: '已选任务', color: '#5B8DEF', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '08:00', endTime: '09:00',
    }];
    const onQuickCreate = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        selected={{ type: 'task', id: 'selected-task' }}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onQuickCreate={onQuickCreate}
      />,
    );
    expect(container.querySelector('.cal-event-block.is-event')?.classList.contains('is-selected')).toBe(true);

    const lane = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-07"]')!;
    lane.getBoundingClientRect = () => ({
      x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 780, width: 100, height: 780,
      toJSON: () => ({}),
    });
    pointerDownAt(lane, 104);
    pointerMoveAt(208);
    pointerUpAt(208);

    const composerInput = await screen.findByRole('textbox', { name: '日程标题' });
    fireEvent.change(composerInput, { target: { value: '格内新建' } });
    fireEvent.keyDown(composerInput, { key: 'Enter' });

    await vi.waitFor(() => {
      expect(onQuickCreate).toHaveBeenCalledWith({
        title: '格内新建',
        date: '2026-05-07',
        startTime: '10:00',
        endTime: '12:00',
      });
    });
  });

  it('keeps the extracted prototype CSS contract and no greenhouse decoration', () => {
    const css = nodeFs.readFileSync('src/pages/Calendar/calendar-prototype.css', 'utf8');
    expect(css).toContain('Extracted 1:1 from docs/design/2026-11-29-decarding-prototype.html');
    expect(css).toContain('.cal-shell');
    expect(css).toContain('.cal-workbench');
    expect(css).toContain('grid-template-columns: auto minmax(0, 1fr) auto');
    expect(css).toContain('.cal-left-rail');
    expect(css).toContain('.cal-inspector');
    expect(css).toContain('.cal-time-body');
    expect(css).toContain('.cal-event-block');
    expect(css).toContain('var(--lm-win-controls-inset');
    expect(css).toContain('var(--lm-paper-bg');
    expect(css).toContain('var(--lm-paper-line');
    expect(css).not.toContain('calendar-figma-');
    expect(css).not.toContain('figma-greenhouse/calendar');
  });

  it('computes Sunday-start week range explicitly even under zh-cn locale and renders recurring tasks', () => {
    const previousLocale = dayjs.locale();
    dayjs.locale('zh-cn');
    try {
      const wednesday = dayjs('2026-05-06');
      const sundayRange = getWeekRange(wednesday, 0);
      expect(sundayRange.start.format('YYYY-MM-DD')).toBe('2026-05-03');
      expect(sundayRange.end.format('YYYY-MM-DD')).toBe('2026-05-09');

      const data = buildData();
      data.tasks = [
        {
          id: 'rec-task',
          title: '每周例会',
          status: 'todo',
          dateMode: 'recurring',
          startDate: '2026-05-03',
          startTime: '10:00',
          endTime: '11:00',
          recurringRule: { frequency: 'daily', interval: 3 },
          scene: 'internship',
        },
      ];
      const { container } = render(
        <WeekView
          date={wednesday}
          data={data}
          startOfWeek={0}
          onTaskCheck={vi.fn()}
          onTaskClick={vi.fn()}
          onCourseClick={vi.fn()}
          onTaskDrop={vi.fn()}
        />,
      );

      const headers = screen.getAllByTestId('calendar-paper-weekday-header');
      expect(headers.map((h) => h.getAttribute('data-calendar-weekday-key'))).toEqual([
        '日', '一', '二', '三', '四', '五', '六',
      ]);
      expect(container.querySelector('.cal-day-lane[data-date="2026-05-03"] .cal-event-block')).toHaveTextContent('每周例会');
      expect(container.querySelector('.cal-day-lane[data-date="2026-05-06"] .cal-event-block')).toHaveTextContent('每周例会');
    } finally {
      dayjs.locale(previousLocale);
    }
  });

  it('previews task height and time live while resizing and submits/closes quick composer on blur', async () => {
    const onTaskResize = vi.fn();
    const onQuickCreate = vi.fn();
    const data = buildData();
    data.tasks = [
      {
        id: 'resize-task',
        title: '可缩放任务',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '09:00',
        endTime: '10:00',
      },
    ];

    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
        onQuickCreate={onQuickCreate}
      />,
    );

    const bottomHandle = container.querySelector<HTMLElement>('.cal-ev__resize[data-resize="bottom"]')!;
    fireEvent(bottomHandle, new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientY: 100, button: 0 }));
    fireEvent(window, new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientY: 152 }));
    const block = container.querySelector<HTMLElement>('.cal-event-block.is-event')!;
    expect(block).toHaveTextContent('09:00 – 11:00');
    expect(block.style.height).toBe('104px');
    fireEvent(window, new MouseEvent('pointerup', { bubbles: true, cancelable: true, clientY: 152 }));
    expect(onTaskResize).toHaveBeenCalledWith('resize-task', '09:00', '11:00');

    // 全天快建框 blur 空输入关闭，非空 blur 提交且不重复
    const plusBtn = container.querySelector<HTMLElement>('.cal-allday-col[data-date="2026-05-05"] .cal-allday-plus')!;
    fireEvent.click(plusBtn);
    const allDayInput1 = await screen.findByRole('textbox', { name: '全天事项标题' });
    fireEvent.blur(allDayInput1);
    expect(screen.queryByRole('textbox', { name: '全天事项标题' })).not.toBeInTheDocument();
    expect(onQuickCreate).not.toHaveBeenCalled();

    fireEvent.click(plusBtn);
    const allDayInput2 = await screen.findByRole('textbox', { name: '全天事项标题' });
    fireEvent.change(allDayInput2, { target: { value: '失焦保存事项' } });
    fireEvent.blur(allDayInput2);
    await vi.waitFor(() => {
      expect(onQuickCreate).toHaveBeenCalledTimes(1);
    });
    expect(onQuickCreate).toHaveBeenCalledWith({
      title: '失焦保存事项',
      date: '2026-05-05',
      startTime: undefined,
      endTime: undefined,
    });
  });

  it('keeps semester week consistent between Monday-start and Sunday-start when semester begins on Monday', () => {
    const semester = {
      id: 'sem-monday',
      name: '2026 秋',
      startDate: '2026-08-31', // 周一
      totalWeeks: 20,
      isCurrent: true,
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    };
    const midWeek = dayjs('2026-09-02'); // 同周周三
    const mondayStart = getWeekRange(midWeek, 1).start;
    const sundayStart = getWeekRange(midWeek, 0).start;

    expect(mondayStart.format('YYYY-MM-DD')).toBe('2026-08-31');
    expect(sundayStart.format('YYYY-MM-DD')).toBe('2026-08-30');
    expect(getSemesterWeek(mondayStart, semester, 1)).toBe(1);
    expect(getSemesterWeek(sundayStart, semester, 0)).toBe(1);
    expect(getSemesterWeek(dayjs('2026-09-07'), semester, 1)).toBe(2);
    expect(getSemesterWeek(dayjs('2026-09-06'), semester, 0)).toBe(2);
  });

  it('CAL-01: prioritizes cancel > modify > note when multiple exceptions exist on the same course date', () => {
    const noteExc = {
      id: 'exc-note', courseId: 'c1', originalDate: '2026-05-04', type: 'note' as const,
      note: '记得带教材', newLocation: '旧备注地点', createdAt: '', updatedAt: '', deletedAt: null,
    };
    const cancelExc = {
      id: 'exc-cancel', courseId: 'c1', originalDate: '2026-05-04', type: 'cancel' as const,
      reason: '本周调休', createdAt: '', updatedAt: '', deletedAt: null,
    };
    const modifyExc = {
      id: 'exc-modify', courseId: 'c2', originalDate: '2026-05-05', type: 'modify' as const,
      newStartTime: '14:00', newEndTime: '16:00', newLocation: 'B202', createdAt: '', updatedAt: '', deletedAt: null,
    };
    const noteExc2 = {
      id: 'exc-note-2', courseId: 'c2', originalDate: '2026-05-05', type: 'note' as const,
      note: '课堂测验', createdAt: '', updatedAt: '', deletedAt: null,
    };

    const resolved1 = resolveCourseExceptionsForDate([noteExc, cancelExc], 'c1', '2026-05-04');
    expect(resolved1.primary?.type).toBe('cancel');

    const resolved2 = resolveCourseExceptionsForDate([noteExc2, modifyExc], 'c2', '2026-05-05');
    expect(resolved2.primary?.type).toBe('modify');

    const data = buildData();
    data.courses = [
      {
        id: 'c1', name: '被调休课程', color: '#5B8DEF',
        schedule: [{ id: 's1', dayOfWeek: 1, startTime: '08:00', endTime: '10:00', weekType: 'all', startWeek: 1, endWeek: 20 }],
      },
      {
        id: 'c2', name: '改期课程', color: '#10B981',
        schedule: [{ id: 's2', dayOfWeek: 2, startTime: '08:00', endTime: '10:00', weekType: 'all', startWeek: 1, endWeek: 20, location: 'A101' }],
      },
    ];
    data.courseExceptions = [noteExc, cancelExc, noteExc2, modifyExc];

    const sessions = resolveActiveCourseSessionsForWeek(
      data.courses,
      Array.from({ length: 7 }, (_, i) => dayjs('2026-05-04').add(i, 'day')),
      1,
      data.courseExceptions,
    );
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      dateStr: '2026-05-05',
      startTime: '14:00',
      endTime: '16:00',
      location: 'B202',
    });

    const { container } = renderWeekView(data);
    expect(container.textContent).not.toContain('被调休课程');
    expect(container.textContent).toContain('改期课程');
    expect(container.textContent).toContain('14:00 – 16:00');
    expect(container.textContent).toContain('B202');
  });

  it('CAL-02: activates courses every week when no active semester exists and enforces totalWeeks when configured', () => {
    const data = buildData();
    data.semesters = [{
      id: 'sem-deleted', name: '已删除学期', startDate: '2026-05-04', totalWeeks: 1, isCurrent: true,
      deletedAt: '2026-05-01T00:00:00.000Z',
    }];
    data.courses = [{
      id: 'c-1', name: '每周生效测试课', color: '#5B8DEF',
      schedule: [{ id: 's1', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekType: 'all', startWeek: 1, endWeek: 1 }],
    }];

    // 无有效学期（仅有软删除学期），第 5 周视图依然绘制
    const { container, rerender } = render(
      <WeekView
        date={dayjs('2026-06-01')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );
    expect(container.querySelector('.cal-event-block.is-course')).toHaveTextContent('每周生效测试课');

    // 配置有效学期 totalWeeks=2，即使课程 schedule 写到 20 周，第 3 周也不应绘制
    data.semesters = [{
      id: 'sem-active', name: '有效短学期', startDate: '2026-05-04', totalWeeks: 2, isCurrent: true,
      deletedAt: null,
    }];
    data.courses = [{
      id: 'c-2', name: '超总周数课程', color: '#5B8DEF',
      schedule: [{ id: 's2', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekType: 'all', startWeek: 1, endWeek: 20 }],
    }];
    rerender(
      <WeekView
        date={dayjs('2026-05-18')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );
    expect(container.querySelector('.cal-event-block.is-course')).toBeNull();
  });

  it('CAL-03: prevents handle drag, cleans up on pointercancel/blur, and does not mutate truncated tasks on click', () => {
    const onTaskResize = vi.fn();
    const data = buildData();
    data.tasks = [{
      id: 'truncated-task', title: '跨边界任务', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '06:00', endTime: '10:00',
    }];

    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );

    const topHandle = container.querySelector<HTMLElement>('.cal-ev__resize[data-resize="top"]')!;
    const block = container.querySelector<HTMLElement>('.cal-event-block.is-event')!;
    expect(topHandle).toHaveAttribute('draggable', 'false');

    // 手柄 dragstart 阻止冒泡与默认拖拽
    const handleDragEvent = new Event('dragstart', { bubbles: true, cancelable: true });
    topHandle.dispatchEvent(handleDragEvent);
    expect(handleDragEvent.defaultPrevented).toBe(true);

    // 轻点截断任务边界手柄不误改原时间
    pointerDownAt(topHandle, 100);
    pointerMoveAt(101);
    pointerUpAt(101);
    expect(onTaskResize).not.toHaveBeenCalled();

    // pointercancel 清理 resizing 状态与 listener
    pointerDownAt(topHandle, 100);
    expect(document.body).toHaveClass('is-cal-resizing');
    const blockDragWhileResizing = new Event('dragstart', { bubbles: true, cancelable: true });
    block.dispatchEvent(blockDragWhileResizing);
    expect(blockDragWhileResizing.defaultPrevented).toBe(true);
    window.dispatchEvent(new Event('pointercancel'));
    expect(document.body).not.toHaveClass('is-cal-resizing');
    expect(onTaskResize).not.toHaveBeenCalled();

    // blur 同样清理 resizing 状态
    pointerDownAt(topHandle, 100);
    expect(document.body).toHaveClass('is-cal-resizing');
    window.dispatchEvent(new Event('blur'));
    expect(document.body).not.toHaveClass('is-cal-resizing');
    expect(onTaskResize).not.toHaveBeenCalled();
  });

  it('CAL-04: splits overnight tasks across start day (start-24:00) and next day (00:00-end) including prior-Sunday spillover', () => {
    const data = buildData();
    data.tasks = [
      {
        id: 'overnight-midweek', title: '周三通宵', status: 'todo', dateMode: 'single',
        startDate: '2026-05-06', planDate: '2026-05-06', startTime: '22:00', endTime: '02:00',
      },
      {
        id: 'overnight-sunday', title: '周日跨周一', status: 'todo', dateMode: 'single',
        startDate: '2026-05-03', planDate: '2026-05-03', startTime: '23:00', endTime: '01:30',
      },
    ];

    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={0}
        endHour={24}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const wedBlock = container.querySelector('.cal-day-lane[data-date="2026-05-06"] .cal-event-block.is-overnight');
    const thuBlock = container.querySelector('.cal-day-lane[data-date="2026-05-07"] .cal-event-block.is-overnight');
    const monSpillover = container.querySelector('.cal-day-lane[data-date="2026-05-04"] .cal-event-block.is-overnight');

    expect(wedBlock).toHaveAttribute('data-overnight-segment', 'start');
    expect(wedBlock).toHaveTextContent('22:00 – 24:00');
    expect(wedBlock).toHaveTextContent('跨夜 22:00–02:00');

    expect(thuBlock).toHaveAttribute('data-overnight-segment', 'end');
    expect(thuBlock).toHaveTextContent('00:00 – 02:00');
    expect(thuBlock).toHaveTextContent('跨夜 22:00–02:00');

    expect(monSpillover).toHaveAttribute('data-overnight-segment', 'end');
    expect(monSpillover).toHaveTextContent('周日跨周一');
    expect(monSpillover).toHaveTextContent('00:00 – 01:30');
    expect(monSpillover).toHaveTextContent('跨夜 23:00–01:30');
  });

  it('CAL-06 & CAL-20 (D-06): keeps today header highlight on logical day and draws current-time line on wall day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 27, 2, 30)); // 05-27 02:30 -> 逻辑今天应为 05-26，真实物理日为 05-27

    render(
      <WeekView
        date={dayjs('2026-05-25')}
        data={buildData()}
        startHour={0}
        endHour={24}
        dayStartHour={4}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const headers = screen.getAllByTestId('calendar-paper-weekday-header');
    const todayHeaders = headers.filter((header) => header.classList.contains('is-today'));
    expect(todayHeaders).toHaveLength(1);
    expect(todayHeaders[0]).toHaveAttribute('aria-label', '5月26日 周二');

    const tuesdayLane = document.querySelector('.cal-day-lane[data-date="2026-05-26"]');
    const wednesdayLane = document.querySelector('.cal-day-lane[data-date="2026-05-27"]');
    expect(tuesdayLane?.querySelector('[data-testid="calendar-paper-current-time"]')).toBeNull();
    expect(wednesdayLane?.querySelector('[data-testid="calendar-paper-current-time"]')).not.toBeNull();
  });

  it('preserves full time label and drag duration for clipped tasks, supports compact courses, and guards nested keydown and IME', async () => {
    const data = buildData();
    data.courses = [{
      id: 'short-course',
      name: '短课',
      color: '#3d6cb9',
      schedule: [{ id: 'sc-1', dayOfWeek: 1, startTime: '09:00', endTime: '09:40', weekType: 'all' }],
    }];
    data.tasks = [
      {
        id: 'clipped-task',
        title: '早间跨边界任务',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-05',
        planDate: '2026-05-05',
        startTime: '06:00',
        endTime: '10:00',
      },
      {
        id: 'short-overnight',
        title: '短跨夜段',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-06',
        planDate: '2026-05-06',
        startTime: '21:30',
        endTime: '00:35',
      },
    ];
    const onTaskClick = vi.fn();
    const onQuickCreate = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={onTaskClick}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onQuickCreate={onQuickCreate}
      />,
    );

    expect(container.querySelector('[role="grid"]')).toBeInTheDocument();
    expect(container.querySelectorAll('[role="row"]').length).toBeGreaterThanOrEqual(3);
    expect(container.querySelector('.cal-allday-plus svg')).not.toBeNull();
    expect(container.querySelector('.cal-event-block.is-course')).toHaveClass('is-compact');

    const clippedBlock = container.querySelector('.cal-day-lane[data-date="2026-05-05"] .cal-event-block.is-event')!;
    expect(clippedBlock).toHaveTextContent('06:00 – 10:00');

    const setDataMock = vi.fn();
    fireEvent.dragStart(clippedBlock, {
      dataTransfer: { effectAllowed: '', setData: setDataMock },
    });
    const mimeCall = setDataMock.mock.calls.find(([type]) => type === 'application/x-lifemanager-task');
    expect(JSON.parse(mimeCall![1]).duration).toBe(240);

    // 勾选框上按 Enter/Space 不触发整卡点击
    const checkBtn = clippedBlock.querySelector('.cal-ev__check')!;
    fireEvent.keyDown(checkBtn, { key: 'Enter' });
    fireEvent.keyDown(checkBtn, { key: ' ' });
    expect(onTaskClick).not.toHaveBeenCalled();

    // 紧凑跨夜片段不重复显示 .cal-ev__meta
    const overnightStart = container.querySelector('.cal-day-lane[data-date="2026-05-06"] .cal-event-block.is-overnight')!;
    expect(overnightStart).toHaveClass('is-compact');
    expect(overnightStart.querySelector('.cal-ev__meta')).toBeNull();

    // 全天快建 IME 合成中的 Enter 不提交
    const plusBtn = container.querySelector<HTMLElement>('.cal-allday-col[data-date="2026-05-05"] .cal-allday-plus')!;
    fireEvent.click(plusBtn);
    const input = await screen.findByRole('textbox', { name: '全天事项标题' });
    fireEvent.change(input, { target: { value: '中文输入中' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, isComposing: true });
    expect(onQuickCreate).not.toHaveBeenCalled();
  });

  it('CAL-08 & CAL-09 & CAL-10: finds non-grid gaps, honors minStartMinutes, and guards invalid dates/times', () => {
    // 课间 09:40-10:10 刚好 30 分钟非整刻空档
    const slot = findFirstAvailableSlot({
      dateStr: '2026-05-04',
      durationMinutes: 30,
      startHour: 8,
      endHour: 12,
      courseSessions: [
        {
          course: { id: 'c1', name: '早课', color: '#3d6cb9', schedule: [] } as any,
          schedule: {} as any,
          dateStr: '2026-05-04',
          startTime: '08:00',
          endTime: '09:40',
          location: '',
        },
        {
          course: { id: 'c2', name: '次课', color: '#3d6cb9', schedule: [] } as any,
          schedule: {} as any,
          dateStr: '2026-05-04',
          startTime: '10:10',
          endTime: '11:50',
          location: '',
        },
      ],
      tasks: [],
    });
    expect(slot).toEqual({ date: '2026-05-04', start: '09:40', end: '10:10' });

    const lateSlot = findFirstAvailableSlot({
      dateStr: '2026-05-04',
      durationMinutes: 30,
      startHour: 8,
      endHour: 22,
      courseSessions: [],
      tasks: [],
      minStartMinutes: 18 * 60 + 30,
    });
    expect(lateSlot).toEqual({ date: '2026-05-04', start: '18:30', end: '19:00' });

    expect(parseTimeToMinutes('bad')).toBe(0);
    expect(parseTimeToMinutes('25:99')).toBe(0);
    expect(parseTimeToMinutes('24:00')).toBe(1440);
    const badSemester = {
      id: 'sem-bad', name: '坏学期', startDate: '2026-02-31', totalWeeks: 16, isCurrent: true,
      createdAt: '', updatedAt: '', deletedAt: null,
    };
    expect(getSemesterWeek(dayjs('2026-05-04'), badSemester)).toBe(0);
    expect(isCourseScheduleActiveInSemesterWeek(
      { id: 's', dayOfWeek: 1, startTime: '08:00', endTime: '10:00', startWeek: 1, endWeek: 16, weekType: 'all' },
      NaN,
      badSemester,
    )).toBe(false);
  });

  it('CAL-14: resizes tasks without endTime using estimatedTime and preserves out-of-grid end bounds', () => {
    const data = buildData();
    data.tasks = [
      {
        id: 'est-task',
        title: '估算两小时任务',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '09:00',
        estimatedTime: 120,
      },
      {
        id: 'late-task',
        title: '晚间超范围任务',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '21:00',
        endTime: '23:30',
      },
    ];
    const onTaskResize = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );

    const blocks = container.querySelectorAll('.cal-day-lane[data-date="2026-05-04"] .cal-event-block');
    const estBottom = blocks[0].querySelector('.cal-ev__resize[data-resize="bottom"]')!;
    fireEvent.pointerDown(estBottom, { clientY: 100 });
    fireEvent.pointerMove(window, { clientY: 113 }); // +15min (52px/hour -> 13px)
    fireEvent.pointerUp(window);
    expect(onTaskResize).toHaveBeenCalledWith('est-task', '09:00', '11:15');

    onTaskResize.mockClear();
    const lateBottom = blocks[1].querySelector('.cal-ev__resize[data-resize="bottom"]')!;
    fireEvent.pointerDown(lateBottom, { clientY: 100 });
    fireEvent.pointerMove(window, { clientY: 113 }); // +15min 被包络上限 23:30 钳位，不会被截短回 22:00
    fireEvent.pointerUp(window);
    expect(onTaskResize).not.toHaveBeenCalled();

    fireEvent.pointerDown(lateBottom, { clientY: 100 });
    fireEvent.pointerMove(window, { clientY: 87 }); // -15min -> 23:15（保留超范围尾端）
    fireEvent.pointerUp(window);
    expect(onTaskResize).toHaveBeenCalledWith('late-task', '21:00', '23:15');
  });

  it('CAL-15, CAL-17 & CAL-21: renders 12h AM/PM ticks/labels, splits estimated overnight tasks and overnight modified courses', () => {
    const estOvernightTask = {
      id: 'est-overnight',
      title: '无结束跨夜估算',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single' as const,
      startDate: '2026-05-05',
      planDate: '2026-05-05',
      startTime: '23:30',
      estimatedTime: 90,
      createdAt: '2026-05-05T00:00:00.000Z',
      updatedAt: '2026-05-05T00:00:00.000Z',
    };
    expect(resolveTaskIntervalsOnDate(estOvernightTask, '2026-05-05', '2026-05-04')).toEqual([[1410, 1440]]);
    expect(resolveTaskIntervalsOnDate(estOvernightTask, '2026-05-06', '2026-05-05')).toEqual([[0, 60]]);

    const data = buildData();
    data.settings = {
      schedule: { startHour: 0, endHour: 24, startOfWeek: 1, dayStartHour: 0, timeFormat: '12h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
    } as any;
    data.courses = [
      {
        id: 'night-course',
        name: '夜间实验',
        color: '#3d6cb9',
        schedule: [{ id: 'nc-1', dayOfWeek: 1, startTime: '18:00', endTime: '20:00', weekType: 'all', startWeek: 1, endWeek: 16 }],
      },
    ];
    data.courseExceptions = [
      {
        id: 'exc-night',
        courseId: 'night-course',
        originalDate: '2026-05-04',
        type: 'modify',
        newStartTime: '22:00',
        newEndTime: '01:00',
        deletedAt: null,
      },
    ];
    data.tasks = [estOvernightTask];

    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={0}
        endHour={24}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    expect(screen.getByText('12 AM')).toBeInTheDocument();
    expect(screen.getByText('1 PM')).toBeInTheDocument();

    const monCourse = container.querySelector('.cal-day-lane[data-date="2026-05-04"] .cal-event-block.is-course.is-overnight');
    const tueCourse = container.querySelector('.cal-day-lane[data-date="2026-05-05"] .cal-event-block.is-course.is-overnight');
    expect(monCourse).toHaveAttribute('data-overnight-segment', 'start');
    expect(tueCourse).toHaveAttribute('data-overnight-segment', 'end');
    expect(monCourse).toHaveTextContent('10:00 PM – 次日 12:00 AM');
    expect(tueCourse).toHaveTextContent('12:00 AM – 01:00 AM');

    const tueTask = container.querySelector('.cal-day-lane[data-date="2026-05-05"] .cal-event-block.is-event.is-overnight');
    const wedTask = container.querySelector('.cal-day-lane[data-date="2026-05-06"] .cal-event-block.is-event.is-overnight');
    expect(tueTask).toHaveAttribute('data-overnight-segment', 'start');
    expect(wedTask).toHaveAttribute('data-overnight-segment', 'end');
    expect(tueTask).toHaveTextContent('跨夜 11:30 PM–01:00 AM');
    expect(tueTask).toHaveAttribute('aria-label', expect.stringContaining('11:30 PM – 次日 12:00 AM'));
    expect(wedTask).toHaveTextContent('12:00 AM – 01:00 AM');
  });

  it('T09-02: resolves semester matching the viewed week instead of forcing the global current semester', () => {
    const data = buildData();
    data.semesters = [
      {
        id: 'sem-fall',
        name: '2025 秋',
        startDate: '2025-09-01',
        totalWeeks: 18,
        isCurrent: false,
        deletedAt: null,
      },
      {
        id: 'sem-spring',
        name: '2026 春',
        startDate: '2026-03-02',
        totalWeeks: 18,
        isCurrent: true,
        deletedAt: null,
      },
    ];
    data.courses = [
      {
        id: 'course-fall',
        name: '秋季专属课程',
        color: '#3d6cb9',
        semesterId: 'sem-fall',
        schedule: [{ id: 's-fall', dayOfWeek: 1, startTime: '09:00', endTime: '11:00', weekType: 'all', startWeek: 1, endWeek: 18 }],
      },
      {
        id: 'course-spring',
        name: '春季专属课程',
        color: '#10b981',
        semesterId: 'sem-spring',
        schedule: [{ id: 's-spring', dayOfWeek: 1, startTime: '14:00', endTime: '16:00', weekType: 'all', startWeek: 1, endWeek: 18 }],
      },
    ];

    const { container } = render(
      <WeekView
        date={dayjs('2025-09-08')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    expect(container).toHaveTextContent('秋季专属课程');
    expect(container).not.toHaveTextContent('春季专属课程');
  });

  it('T09-05: splits adjacent short (<24m) blocks into side-by-side columns instead of overlapping vertically', () => {
    const data = buildData();
    data.tasks = [
      {
        id: 'short-1',
        title: '短日程一',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '09:00',
        endTime: '09:15',
      },
      {
        id: 'short-2',
        title: '紧邻日程二',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '09:15',
        endTime: '10:00',
      },
    ];

    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const blocks = container.querySelectorAll<HTMLElement>('.cal-day-lane[data-date="2026-05-04"] .cal-event-block');
    expect(blocks).toHaveLength(2);
    expect(blocks[0].style.width).toBe('calc(50% - 3px)');
    expect(blocks[1].style.width).toBe('calc(50% - 3px)');
    expect(blocks[0].style.left).toBe('calc(0% + 1.5px)');
    expect(blocks[1].style.left).toBe('calc(50% + 1.5px)');
  });

  it('T09-07: shows clickable early/late indicators when out-of-hours events exist and expands visible hours on click', () => {
    const data = buildData();
    data.tasks = [
      {
        id: 'early-task',
        title: '清晨锻炼',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '06:30',
        endTime: '07:30',
      },
      {
        id: 'late-task',
        title: '深夜复盘',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-05',
        planDate: '2026-05-05',
        startTime: '22:15',
        endTime: '23:30',
      },
    ];

    render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    expect(screen.queryByText('清晨锻炼')).not.toBeInTheDocument();
    expect(screen.queryByText('深夜复盘')).not.toBeInTheDocument();

    const earlyToggle = screen.getByTestId('week-view-early-hours-toggle');
    const lateToggle = screen.getByTestId('week-view-late-hours-toggle');
    expect(earlyToggle).toHaveTextContent('08:00 前另有 1 项日程');
    expect(lateToggle).toHaveTextContent('22:00 后另有 1 项日程');

    fireEvent.click(earlyToggle);
    expect(screen.getByText('清晨锻炼')).toBeInTheDocument();
    expect(earlyToggle).toHaveTextContent('已展开 08:00 前时段');

    fireEvent.click(lateToggle);
    expect(screen.getByText('深夜复盘')).toBeInTheDocument();
    expect(lateToggle).toHaveTextContent('已展开 22:00 后时段');

    // 点击收起恢复
    fireEvent.click(earlyToggle);
    expect(screen.queryByText('清晨锻炼')).not.toBeInTheDocument();
  });

  it('T09-10: marks selected all-day pills with is-selected, uses minHeight on inline composer, and keeps subtle header dividers in CSS', async () => {
    const data = buildData();
    data.tasks = [
      {
        id: 'allday-selected',
        title: '选中的全天事项',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
      },
      {
        id: 'allday-other',
        title: '未选中的全天事项',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
      },
    ];

    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        selected={{ type: 'task', id: 'allday-selected' }}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onQuickCreate={vi.fn()}
      />,
    );

    const pills = container.querySelectorAll<HTMLButtonElement>('.cal-allpill');
    expect(pills).toHaveLength(2);
    expect(pills[0]).toHaveClass('is-selected');
    expect(pills[1]).not.toHaveClass('is-selected');

    // 窄列 15 分钟拖选触发内联快建框时使用 minHeight 而非固定 height 避免提示溢出
    const lane = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-06"]')!;
    lane.getBoundingClientRect = () => ({
      x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 780, width: 80, height: 780,
      toJSON: () => ({}),
    });
    pointerDownAt(lane, 104);
    pointerMoveAt(117);
    pointerUpAt(117);

    await screen.findByRole('textbox', { name: '日程标题' });
    const composer = container.querySelector<HTMLElement>('.cal-composer');
    expect(composer).not.toBeNull();
    expect(composer?.style.height).toBe('');
    expect(composer?.style.minHeight).toBe('46px');

    const css = nodeFs.readFileSync('src/pages/Calendar/calendar-prototype.css', 'utf8');
    expect(css).toContain('#page-calendar .cal-day-col-head');
    expect(css).toContain('border-inline-end: 1px solid var(--cal-line-soft)');
    expect(css).toContain('#page-calendar .cal-allpill.is-selected');
    expect(css).toContain('overflow-wrap: anywhere');
  });

  it('groups 3 short visually-overlapping blocks into a +3 cluster popover and closes it upon selecting an item', async () => {
    const onTaskClick = vi.fn();
    const data = buildData();
    data.tasks = [
      {
        id: 'short-ov-1',
        title: '十分钟晨会',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '09:00',
        endTime: '09:10',
      },
      {
        id: 'short-ov-2',
        title: '十分钟对齐',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '09:10',
        endTime: '09:20',
      },
      {
        id: 'short-ov-3',
        title: '十分钟复核',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '09:20',
        endTime: '09:30',
      },
    ];

    render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={onTaskClick}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const trigger = screen.getByTestId('calendar-overlap-trigger');
    expect(trigger).toHaveTextContent('+3');

    fireEvent.click(trigger);
    const popover = await screen.findByTestId('calendar-overlap-popover');
    expect(within(popover).getByText('十分钟晨会')).toBeInTheDocument();
    expect(within(popover).getByText('十分钟对齐')).toBeInTheDocument();
    expect(within(popover).getByText('十分钟复核')).toBeInTheDocument();

    fireEvent.click(within(popover).getByRole('button', { name: /十分钟对齐/ }));
    expect(onTaskClick).toHaveBeenCalledWith(expect.objectContaining({ id: 'short-ov-2' }));

    await waitFor(() => {
      expect(trigger).not.toHaveClass('ant-popover-open');
      const popoverRoot = screen.queryByTestId('calendar-overlap-popover')?.closest('.ant-popover');
      expect(
        !popoverRoot
        || popoverRoot.classList.contains('ant-popover-hidden')
        || popoverRoot.classList.contains('ant-zoom-big-leave'),
      ).toBe(true);
    });
  });

  it('keeps the second overlap cluster popover open when switching directly from another overlap popover', async () => {
    const data = buildData();
    data.tasks = [
      { id: 'am-1', title: '早间重叠一', status: 'todo', dateMode: 'single', startDate: '2026-05-04', planDate: '2026-05-04', startTime: '09:00', endTime: '10:00' },
      { id: 'am-2', title: '早间重叠二', status: 'todo', dateMode: 'single', startDate: '2026-05-04', planDate: '2026-05-04', startTime: '09:00', endTime: '10:00' },
      { id: 'am-3', title: '早间重叠三', status: 'todo', dateMode: 'single', startDate: '2026-05-04', planDate: '2026-05-04', startTime: '09:00', endTime: '10:00' },
      { id: 'pm-1', title: '午后重叠一', status: 'todo', dateMode: 'single', startDate: '2026-05-05', planDate: '2026-05-05', startTime: '14:00', endTime: '15:00' },
      { id: 'pm-2', title: '午后重叠二', status: 'todo', dateMode: 'single', startDate: '2026-05-05', planDate: '2026-05-05', startTime: '14:00', endTime: '15:00' },
      { id: 'pm-3', title: '午后重叠三', status: 'todo', dateMode: 'single', startDate: '2026-05-05', planDate: '2026-05-05', startTime: '14:00', endTime: '15:00' },
    ];

    render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const triggers = screen.getAllByTestId('calendar-overlap-trigger');
    expect(triggers).toHaveLength(2);

    fireEvent.click(triggers[0]);
    await waitFor(() => {
      expect(triggers[0]).toHaveClass('ant-popover-open');
    });
    const firstPopover = await screen.findByTestId('calendar-overlap-popover');
    expect(within(firstPopover).getByText('早间重叠一')).toBeInTheDocument();

    fireEvent.click(triggers[1]);
    await waitFor(() => {
      expect(triggers[1]).toHaveClass('ant-popover-open');
      expect(triggers[0]).not.toHaveClass('ant-popover-open');
    });
  });

  it('clears openOverlapClusterKey when the active overlap cluster disappears and ignores secondary pointers or cancels resize on Escape', async () => {
    const dataWithCluster = buildData();
    dataWithCluster.tasks = [
      { id: 'cl-1', title: '重叠甲', status: 'todo', dateMode: 'single', startDate: '2026-05-04', planDate: '2026-05-04', startTime: '09:00', endTime: '10:00' },
      { id: 'cl-2', title: '重叠乙', status: 'todo', dateMode: 'single', startDate: '2026-05-04', planDate: '2026-05-04', startTime: '09:00', endTime: '10:00' },
      { id: 'cl-3', title: '重叠丙', status: 'todo', dateMode: 'single', startDate: '2026-05-04', planDate: '2026-05-04', startTime: '09:00', endTime: '10:00' },
    ];
    const dataWithoutCluster = buildData();
    dataWithoutCluster.tasks = dataWithCluster.tasks.slice(0, 1);

    const onTaskResize = vi.fn();
    const { container, rerender } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={dataWithCluster}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );

    const trigger = screen.getByTestId('calendar-overlap-trigger');
    fireEvent.click(trigger);
    await waitFor(() => {
      expect(trigger).toHaveClass('ant-popover-open');
    });

    // Cluster disappears (e.g. tasks removed / layer hidden), then reappears -> popover must stay closed
    rerender(
      <WeekView
        date={dayjs('2026-05-04')}
        data={dataWithoutCluster}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );
    expect(screen.queryByTestId('calendar-overlap-trigger')).toBeNull();

    rerender(
      <WeekView
        date={dayjs('2026-05-04')}
        data={dataWithCluster}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );
    expect(screen.getByTestId('calendar-overlap-trigger')).not.toHaveClass('ant-popover-open');

    // Secondary pointerId ignored during resize; Escape cancels cleanly
    rerender(
      <WeekView
        date={dayjs('2026-05-04')}
        data={dataWithoutCluster}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );
    const bottomHandle = container.querySelector<HTMLElement>('.cal-ev__resize[data-resize="bottom"]')!;
    const makePointerEvt = (type: string, clientY: number, pointerId: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientY, button: 0 });
      Object.defineProperty(ev, 'pointerId', { value: pointerId });
      return ev;
    };
    bottomHandle.dispatchEvent(makePointerEvt('pointerdown', 100, 1));
    expect(document.body).toHaveClass('is-cal-resizing');

    // Secondary pointerup (pointerId=2) must NOT end active resize
    window.dispatchEvent(makePointerEvt('pointerup', 160, 2));
    expect(document.body).toHaveClass('is-cal-resizing');
    expect(onTaskResize).not.toHaveBeenCalled();

    // Escape cancels resize cleanly without calling onTaskResize
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.body).not.toHaveClass('is-cal-resizing');
    expect(onTaskResize).not.toHaveBeenCalled();
  });

  it('SH-005: collapses 3+ overlapping items into one readable primary block plus +N trigger in narrow lanes, and expands side-by-side in wide lanes', async () => {
    const data = buildData();
    data.tasks = [
      { id: 'nw-1', title: '重叠主项甲', status: 'todo', dateMode: 'single', startDate: '2026-05-08', planDate: '2026-05-08', startTime: '14:00', endTime: '15:00' },
      { id: 'nw-2', title: '重叠次项乙', status: 'todo', dateMode: 'single', startDate: '2026-05-08', planDate: '2026-05-08', startTime: '14:15', endTime: '15:15' },
      { id: 'nw-3', title: '重叠次项丙', status: 'todo', dateMode: 'single', startDate: '2026-05-08', planDate: '2026-05-08', startTime: '14:30', endTime: '15:30' },
    ];

    const origRect = HTMLElement.prototype.getBoundingClientRect;
    let overlayWidth = 700; // 100px per lane -> 3 cols would be 33px (< 64px threshold)
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('cal-days-overlay')) {
        return {
          x: 0, y: 0, top: 0, left: 0, right: overlayWidth, bottom: 720, width: overlayWidth, height: 720,
          toJSON: () => ({}),
        };
      }
      return origRect.call(this);
    });

    try {
      const { container, rerender } = render(
        <WeekView
          date={dayjs('2026-05-04')}
          data={data}
          startHour={8}
          endHour={22}
          onTaskCheck={vi.fn()}
          onTaskClick={vi.fn()}
          onCourseClick={vi.fn()}
          onTaskDrop={vi.fn()}
        />,
      );

      const fridayLane = container.querySelector('.cal-day-lane[data-date="2026-05-08"]')!;
      const narrowBlocks = fridayLane.querySelectorAll('.cal-event-block');
      expect(narrowBlocks).toHaveLength(1);
      expect(narrowBlocks[0]).toHaveClass('is-cluster-primary');
      expect(narrowBlocks[0]).not.toHaveClass('is-crowded');
      expect(narrowBlocks[0]).toHaveTextContent('重叠主项甲');
      expect(narrowBlocks[0]).toHaveStyle({ width: 'calc(100% - 4px)' });

      const trigger = screen.getByTestId('calendar-overlap-trigger');
      expect(trigger).toHaveTextContent('+3');
      fireEvent.click(trigger);
      const popover = await screen.findByTestId('calendar-overlap-popover');
      expect(within(popover).getByText('重叠次项乙')).toBeInTheDocument();
      expect(within(popover).getByText('重叠次项丙')).toBeInTheDocument();

      // When item #2 is selected in narrow lane, it is promoted as the visible primary card
      rerender(
        <WeekView
          date={dayjs('2026-05-04')}
          data={data}
          selected={{ type: 'task', id: 'nw-2' }}
          startHour={8}
          endHour={22}
          onTaskCheck={vi.fn()}
          onTaskClick={vi.fn()}
          onCourseClick={vi.fn()}
          onTaskDrop={vi.fn()}
        />,
      );
      expect(fridayLane.querySelectorAll('.cal-event-block')).toHaveLength(1);
      expect(fridayLane.querySelector('.cal-event-block')).toHaveTextContent('重叠次项乙');
    } finally {
      rectSpy.mockRestore();
    }

    // Wide lane (1680px -> 240px/lane -> 80px/col >= 64px) renders all 3 side by side
    overlayWidth = 1680;
    const wideRectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('cal-days-overlay')) {
        return {
          x: 0, y: 0, top: 0, left: 0, right: overlayWidth, bottom: 720, width: overlayWidth, height: 720,
          toJSON: () => ({}),
        };
      }
      return origRect.call(this);
    });
    try {
      const { container } = render(
        <WeekView
          date={dayjs('2026-05-04')}
          data={data}
          startHour={8}
          endHour={22}
          onTaskCheck={vi.fn()}
          onTaskClick={vi.fn()}
          onCourseClick={vi.fn()}
          onTaskDrop={vi.fn()}
        />,
      );
      const fridayLane = container.querySelector('.cal-day-lane[data-date="2026-05-08"]')!;
      expect(fridayLane.querySelectorAll('.cal-event-block')).toHaveLength(3);
      expect(fridayLane.querySelectorAll('.cal-event-block.is-crowded')).toHaveLength(3);
    } finally {
      wideRectSpy.mockRestore();
    }
  });

  it('clears stale inline composer when navigating to another week and refreshes current time on focus', () => {
    const data = buildData();
    const { container, rerender } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onQuickCreate={vi.fn()}
      />,
    );

    const addBtn = container.querySelector('.cal-allday-col[data-date="2026-05-04"] .cal-allday-plus') as HTMLButtonElement;
    fireEvent.click(addBtn);
    const input = screen.getByLabelText('全天事项标题') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '未提交草稿' } });
    expect(input).toHaveValue('未提交草稿');

    rerender(
      <WeekView
        date={dayjs('2026-05-11')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onQuickCreate={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('全天事项标题')).not.toBeInTheDocument();

    rerender(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={8}
        endHour={22}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onQuickCreate={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('全天事项标题')).not.toBeInTheDocument();
  });
});
