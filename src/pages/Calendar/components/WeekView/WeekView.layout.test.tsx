import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

describe('WeekView paper layout', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses transient scrollbars and synchronizes header and all-day padding compensation', () => {
    renderWeekView();

    expect(screen.getByTestId('week-view-shell')).toHaveClass('week-view-shell');
    const scrollArea = screen.getByTestId('week-view-time-grid-scroll');
    expect(scrollArea).toHaveClass('transient-scrollbars');

    const allDayScrollAreas = document.querySelectorAll('.week-view-all-day-cell__scroll');
    expect(allDayScrollAreas).toHaveLength(7);
    allDayScrollAreas.forEach((area) => {
      expect(area).toHaveClass('transient-scrollbars');
      expect(area.getAttribute('style') || '').toContain('overflow-x: hidden');
    });

    Object.defineProperty(scrollArea, 'offsetWidth', { configurable: true, value: 500 });
    Object.defineProperty(scrollArea, 'clientWidth', { configurable: true, value: 484 });
    fireEvent.scroll(scrollArea, { target: { scrollTop: 32 } });

    expect(screen.getByTestId('week-view-header-days').getAttribute('style')).toContain('padding-right: 16px');
    expect(screen.getByTestId('week-view-all-day-days').getAttribute('style')).toContain('padding-right: 16px');
  });

  it('keeps full titles available when all-day task labels are visually truncated', () => {
    const longTitle = '形式化方法看尽可能推进';
    const data = buildData();
    data.tasks = [{
      id: 'long-all-day-task', title: longTitle, status: 'todo', dateMode: 'single',
      startDate: '2026-05-04', planDate: '2026-05-04',
      createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-01T00:00:00.000Z',
    }];

    renderWeekView(data);
    const taskTitle = screen.getByText(longTitle);
    const taskChip = taskTitle.closest('.week-view-all-day-task');
    expect(taskTitle).toHaveAttribute('title', longTitle);
    expect(taskChip).toHaveAttribute('title', longTitle);
    expect(taskChip).toHaveAttribute('aria-label', longTitle);
    expect(taskChip?.getAttribute('style')).toContain('--calendar-task-accent:');
  });

  it('renders seven paper weekday headers and a text all-day label without images', () => {
    const { container } = renderWeekView();
    const headers = screen.getAllByTestId('calendar-paper-weekday-header');
    expect(headers).toHaveLength(7);
    expect(headers.map((header) => header.getAttribute('data-calendar-weekday-key'))).toEqual([
      'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
    ]);
    headers.forEach((header) => {
      expect(header).toHaveClass('week-view-day-header');
      expect(header).not.toHaveAttribute('data-figma-coordinate-frame');
    });
    expect(screen.getAllByTestId('calendar-paper-date-badge')).toHaveLength(7);
    expect(screen.getByText('全天')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[class*="calendar-figma-"]')).toBeNull();
    expect(container.querySelector('[data-figma-calendar-plaque]')).toBeNull();
  });

  it('moves the all-day toggle between the row and header when collapsed', () => {
    renderWeekView();
    const allDayRow = screen.getByTestId('week-view-all-day-row');
    const toggle = screen.getByTestId('week-view-all-day-toggle');

    expect(allDayRow).toHaveAttribute('data-all-day-collapsed', 'false');
    expect(allDayRow.getAttribute('style')).toContain('min-height: 124px');
    expect(allDayRow.getAttribute('style')).toContain('max-height: 132px');
    expect(toggle.closest('.week-view-all-day-label')).toBeTruthy();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(toggle);
    const collapsedToggle = screen.getByTestId('week-view-all-day-toggle');
    expect(allDayRow).toHaveAttribute('data-all-day-collapsed', 'true');
    expect(allDayRow.getAttribute('style')).toContain('min-height: 0px');
    expect(allDayRow.getAttribute('style')).toContain('max-height: 0px');
    expect(collapsedToggle.closest('.week-view-corner')).toBeTruthy();
    expect(collapsedToggle).toHaveClass('week-view-all-day-toggle--header');
    expect(collapsedToggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(collapsedToggle);
    expect(allDayRow).toHaveAttribute('data-all-day-collapsed', 'false');
    expect(screen.getByTestId('week-view-all-day-toggle').closest('.week-view-all-day-label')).toBeTruthy();
  });

  it('uses WeekView-specific warm-gray grid hooks and paper block accent variables', () => {
    const data = buildData();
    data.courses = [{
      id: 'course-1', name: '软件工程', color: '#5B8DEF', teacher: '陈老师',
      defaultLocation: '博学楼', schedule: [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00', weekType: 'all', location: 'A101' }],
    }];
    data.tasks = [{
      id: 'task-1', title: '完成练习', color: '#E5A24A', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '14:00', endTime: '15:00',
    }];
    const { container } = renderWeekView(data);

    const cells = container.querySelectorAll('.week-view-all-day-cell');
    expect(cells).toHaveLength(7);
    cells.forEach((cell, index) => {
      if (index < 6) expect(cell.getAttribute('style')).toContain('var(--week-view-grid-line)');
    });
    container.querySelectorAll('.week-view-time-grid__hour-line').forEach((line) => {
      expect(line.getAttribute('style')).toContain('var(--week-view-grid-line)');
    });
    const columns = container.querySelectorAll('.week-view-time-grid__day');
    expect(columns).toHaveLength(7);
    columns.forEach((column, index) => {
      if (index < 6) expect(column.getAttribute('style')).toContain('var(--week-view-grid-line-strong)');
    });
    expect(container.querySelector('.week-view-course-block')?.getAttribute('style')).toContain('--calendar-course-accent: #5B8DEF');
    expect(container.querySelector('.week-view-task-block')?.getAttribute('style')).toContain('--calendar-task-accent: #E5A24A');
  });

  it.each([
    [new Date(2026, 4, 27, 12), 2],
    [new Date(2026, 4, 25, 12), 0],
  ])('marks only the real current date with the paper accent', (now, expectedIndex) => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    render(
      <WeekView date={dayjs(now).startOf('isoWeek')} data={buildData()} onTaskCheck={vi.fn()} onTaskClick={vi.fn()} onCourseClick={vi.fn()} onTaskDrop={vi.fn()} />,
    );
    const badges = screen.getAllByTestId('calendar-paper-date-badge');
    const today = badges.filter((badge) => badge.getAttribute('aria-current') === 'date');
    expect(today).toHaveLength(1);
    expect(badges[expectedIndex]).toHaveClass('is-today');
    expect(badges[expectedIndex]).toHaveAttribute('aria-current', 'date');
  });

  it('does not mark a date when today is outside the visible week', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 27, 12));
    render(
      <WeekView date={dayjs('2026-06-01')} data={buildData()} onTaskCheck={vi.fn()} onTaskClick={vi.fn()} onCourseClick={vi.fn()} onTaskDrop={vi.fn()} />,
    );
    screen.getAllByTestId('calendar-paper-date-badge').forEach((badge) => {
      expect(badge).not.toHaveClass('is-today');
      expect(badge).not.toHaveAttribute('aria-current');
    });
  });

  it('does not show the current-time line when today is outside the visible week', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 27, 12));
    render(
      <WeekView date={dayjs('2026-06-01')} data={buildData()} onTaskCheck={vi.fn()} onTaskClick={vi.fn()} onCourseClick={vi.fn()} onTaskDrop={vi.fn()} />,
    );
    expect(screen.queryByTestId('calendar-paper-current-time')).not.toBeInTheDocument();
  });

  it('shows the current-time line when the visible week contains today', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 27, 12));
    render(
      <WeekView date={dayjs('2026-05-25')} data={buildData()} onTaskCheck={vi.fn()} onTaskClick={vi.fn()} onCourseClick={vi.fn()} onTaskDrop={vi.fn()} />,
    );
    expect(screen.getByTestId('calendar-paper-current-time')).toBeInTheDocument();
  });

  it('exposes named focus and edit actions on hover', () => {
    const data = buildData();
    data.tasks = [{
      id: 'focus-task', title: '开始专注任务', color: '#5B8DEF', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '08:00', endTime: '09:00',
    }];
    const onStartFocus = vi.fn();
    const onTaskEdit = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onTaskEdit={onTaskEdit}
        onStartFocus={onStartFocus}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const task = container.querySelector<HTMLElement>('.week-view-task-block')!;
    fireEvent.mouseEnter(task);
    fireEvent.click(screen.getByRole('button', { name: '开始专注' }));
    fireEvent.click(screen.getByRole('button', { name: '编辑详情' }));

    expect(onStartFocus).toHaveBeenCalledWith(data.tasks[0]);
    expect(onTaskEdit).toHaveBeenCalledWith(data.tasks[0]);
  });

  it('clamps bottom resize to the configured final hour', () => {
    const data = buildData();
    data.tasks = [{
      id: 'resize-boundary-task', title: '边界任务', color: '#E5A24A', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '20:00', endTime: '21:00',
    }];
    const onTaskResize = vi.fn();
    render(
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

    const resizeHandles = document.querySelectorAll<HTMLElement>('.week-view-task-block div[style*="cursor: ns-resize"]');
    expect(resizeHandles).toHaveLength(2);
    fireEvent.mouseDown(resizeHandles[1], { clientY: 100 });
    fireEvent.mouseUp(document, { clientY: 500 });

    expect(onTaskResize).toHaveBeenCalledWith('resize-boundary-task', '20:00', '22:45');
  });

  it('clamps top resize to the configured first hour while preserving the bottom edge', () => {
    const data = buildData();
    data.tasks = [{
      id: 'resize-top-task', title: '顶部边界任务', status: 'todo', dateMode: 'single',
      startDate: '2026-05-05', planDate: '2026-05-05', startTime: '08:00', endTime: '10:00',
    }];
    const onTaskResize = vi.fn();
    render(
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

    const topHandle = document.querySelector<HTMLElement>('.week-view-task-block div[style*="cursor: ns-resize"]');
    expect(topHandle).not.toBeNull();
    fireEvent.mouseDown(topHandle!, { clientY: 100 });
    fireEvent.mouseUp(document, { clientY: -500 });

    expect(onTaskResize).toHaveBeenCalledWith('resize-top-task', '07:00', '10:00');
  });

  it('fills the configured inclusive final hour with exactly two half-hour drop slots per hour', () => {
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
    const grid = container.querySelector<HTMLElement>('.week-view-time-grid');
    const dayColumns = container.querySelectorAll('.week-view-time-grid__day');
    expect(grid?.style.height).toBe('960px');
    expect(dayColumns).toHaveLength(7);
    dayColumns.forEach((column) => {
      const slots = [...column.children] as HTMLElement[];
      expect(slots).toHaveLength(32);
      expect(slots.reduce((height, slot) => height + Number.parseFloat(slot.style.height), 0)).toBe(960);
      expect(slots.at(-1)?.style.height).toBe('30px');
    });
  });

  it('defines flat paper surfaces, warm-gray grids and no greenhouse decoration', () => {
    const css = nodeFs.readFileSync('src/pages/Calendar/calendar-paper.css', 'utf8');
    expect(css).toContain('.calendar-paper-page');
    expect(css).toContain('max-width: 1500px');
    expect(css).toContain('.week-view-day-header__paper');
    expect(css).toContain('var(--lm-paper-bg');
    expect(css).toContain('var(--lm-paper-line');
    expect(css).toContain('--calendar-course-accent');
    expect(css).toContain('--calendar-task-accent');
    const backdropFilters = [...css.matchAll(/backdrop-filter:\s*([^;]+);/gi)].map((match) => match[1].trim());
    expect(backdropFilters.length).toBeGreaterThan(0);
    expect(backdropFilters.every((value) => value === 'none')).toBe(true);
    expect(css).not.toMatch(/background(?:-image)?:[^;]*url\(/i);
    expect(css).not.toContain('calendar-figma-');
    // 负向守卫：确认已删除的温室素材路径不再出现。
    expect(css).not.toContain('figma-greenhouse/calendar');
  });
});
