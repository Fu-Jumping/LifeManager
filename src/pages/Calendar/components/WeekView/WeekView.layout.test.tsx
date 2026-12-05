import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import isoWeek from 'dayjs/plugin/isoWeek';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSemesterWeek, getWeekRange } from '../../utils';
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
    unmount();

    render(
      <WeekView date={dayjs('2026-05-25')} data={buildData()} onTaskCheck={vi.fn()} onTaskClick={vi.fn()} onCourseClick={vi.fn()} onTaskDrop={vi.fn()} />,
    );
    expect(screen.getByTestId('calendar-paper-current-time')).toBeInTheDocument();
    expect(document.querySelector('.cal-now-pill')).toHaveTextContent('12:00');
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
});
