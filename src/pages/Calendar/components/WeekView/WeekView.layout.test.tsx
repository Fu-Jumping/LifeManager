import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WeekView from './index';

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

describe('WeekView layout alignment', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses transient scrollbar on time-grid area and syncs top row padding compensation', () => {
    render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    expect(screen.getByTestId('week-view-shell')).toHaveClass('week-view-shell');

    const scrollArea = screen.getByTestId('week-view-time-grid-scroll');
    expect(scrollArea).toHaveClass('transient-scrollbars');

    const allDayScrollAreas = document.querySelectorAll('.week-view-all-day-cell__scroll');
    expect(allDayScrollAreas).toHaveLength(7);
    allDayScrollAreas.forEach((area) => {
      expect(area).toHaveClass('transient-scrollbars');
      expect(area.getAttribute('style') || '').toContain('overflow-x: hidden');
    });

    Object.defineProperty(scrollArea, 'offsetWidth', {
      configurable: true,
      value: 500,
    });
    Object.defineProperty(scrollArea, 'clientWidth', {
      configurable: true,
      value: 484,
    });

    fireEvent.scroll(scrollArea, { target: { scrollTop: 32 } });

    const headerDays = screen.getByTestId('week-view-header-days');
    const allDayDays = screen.getByTestId('week-view-all-day-days');

    expect(headerDays.getAttribute('style') || '').toContain('padding-right: 16px');
    expect(allDayDays.getAttribute('style') || '').toContain('padding-right: 16px');
  });

  it('keeps full titles available when all-day task labels are visually truncated', () => {
    const longTitle = '形式化方法看尽可能推进';
    const data = buildData();
    data.tasks = [
      {
        id: 'long-all-day-task',
        title: longTitle,
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];

    render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const taskTitle = screen.getByText(longTitle);
    const taskChip = taskTitle.closest('.week-view-all-day-task');

    expect(taskTitle).toHaveAttribute('title', longTitle);
    expect(taskChip).toHaveAttribute('title', longTitle);
    expect(taskChip).toHaveAttribute('aria-label', longTitle);
  });

  it('renders Figma botanical weekday headers and the all-day hanging sign', () => {
    render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const dayFrames = screen.getAllByTestId('calendar-figma-day-header-frame');
    expect(dayFrames).toHaveLength(7);
    dayFrames.forEach((frame) => {
      expect(frame).toHaveClass('week-view-day-header__figma-frame');
    });

    const dayDecor = screen.getAllByTestId('calendar-figma-day-header-decor');
    expect(dayDecor).toHaveLength(5);
    expect(dayDecor.map((image) => image.getAttribute('src') || '')).toEqual([
      expect.stringContaining('mpj7mav3-qk04rg6.png'),
      expect.stringContaining('mpj7mav3-oe2792c.png'),
      expect.stringContaining('mpj7mav3-83fvojr.png'),
      expect.stringContaining('mpj7mav3-83fvojr.png'),
      expect.stringContaining('mpj7mav3-ehvtidc.png'),
    ]);
    dayDecor.forEach((image) => {
      expect(image).toHaveAttribute('src', expect.not.stringContaining('.figma'));
      expect(image).toHaveAttribute('src', expect.stringContaining('mpj7mav3-'));
    });

    const dateBadges = screen.getAllByTestId('calendar-figma-date-badge');
    expect(dateBadges).toHaveLength(7);
    expect(dateBadges.map((badge) => badge.getAttribute('data-calendar-weekday-key'))).toEqual([
      'monday',
      'tuesday',
      'wednesday',
      'thursday',
      'friday',
      'saturday',
      'sunday',
    ]);
    expect(dateBadges[0]).toHaveClass('week-view-date-badge--monday');
    expect(dateBadges[1]).toHaveClass('week-view-date-badge--tuesday');
    expect(dateBadges[2]).toHaveClass('week-view-date-badge--wednesday');
    expect(dateBadges[3]).toHaveClass('week-view-date-badge--thursday');
    expect(dateBadges[4]).toHaveClass('week-view-date-badge--friday');
    expect(dateBadges[5]).toHaveClass('week-view-date-badge--saturday');
    expect(dateBadges[6]).toHaveClass('week-view-date-badge--sunday');
    expect(dateBadges[0]).not.toHaveClass('week-view-date-badge--center');
    expect(dateBadges[3]).not.toHaveClass('week-view-date-badge--center');
    expect(dateBadges[6]).not.toHaveClass('week-view-date-badge--center');
    dateBadges.forEach((badge) => {
      expect(badge).toHaveAttribute('data-figma-calendar-desk-calendar', 'true');
      expect(badge.getAttribute('style') || '').not.toContain('.figma');
    });

    const datePlaques = screen.getAllByTestId('calendar-figma-date-plaque');
    expect(datePlaques).toHaveLength(7);
    datePlaques.forEach((plaque) => {
      expect(plaque.tagName).toBe('IMG');
      expect(plaque).toHaveAttribute('data-figma-calendar-plaque', 'true');
      expect(plaque).toHaveAttribute('src', expect.not.stringContaining('.figma'));
      expect(plaque).toHaveAttribute('src', expect.stringContaining('derived/desk-calendar-normal.png'));
      expect(plaque.getAttribute('style') || '').not.toContain('background-position');
      expect(plaque.getAttribute('style') || '').not.toContain('background-size');
    });

    const shelfBackings = screen.getAllByTestId('calendar-figma-date-shelf');
    expect(shelfBackings).toHaveLength(2);
    expect(shelfBackings[0]).toHaveClass('week-view-date-badge__shelf--thursday');
    expect(shelfBackings[1]).toHaveClass('week-view-date-badge__shelf--sunday');
    shelfBackings.forEach((shelf) => {
      expect(shelf.tagName).toBe('IMG');
      expect(shelf).toHaveAttribute('src', expect.not.stringContaining('.figma'));
      expect(shelf).toHaveAttribute('src', expect.stringContaining('derived/desk-shelf-short.png'));
      expect(shelf.getAttribute('style') || '').not.toContain('background-position');
      expect(shelf.getAttribute('style') || '').not.toContain('background-size');
    });

    expect(screen.getByTestId('week-view-all-day-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByText('全天事项')).not.toBeInTheDocument();
    expect(screen.getByTestId('calendar-figma-all-day-sign')).toHaveAttribute(
      'src',
      expect.stringContaining('mpj7mav3-skahejg.png'),
    );
  });

  it('moves the all-day toggle between the all-day row and the weekday header when collapsed', () => {
    render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const allDayRow = screen.getByTestId('week-view-all-day-row');
    const toggle = screen.getByTestId('week-view-all-day-toggle');
    const expandedStyle = allDayRow.getAttribute('style') || '';

    expect(allDayRow).toHaveAttribute('data-all-day-collapsed', 'false');
    expect(expandedStyle).toContain('min-height: 124px');
    expect(expandedStyle).toContain('max-height: 132px');
    expect(expandedStyle).toContain('transition: max-height 180ms ease');
    expect(toggle.closest('.week-view-all-day-label')).toBeTruthy();
    expect(toggle.closest('.week-view-corner')).toBeFalsy();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('calendar-figma-all-day-sign')).toBeInTheDocument();

    fireEvent.click(toggle);

    const collapsedToggle = screen.getByTestId('week-view-all-day-toggle');
    const collapsedStyle = allDayRow.getAttribute('style') || '';
    expect(allDayRow).toHaveAttribute('data-all-day-collapsed', 'true');
    expect(collapsedStyle).toContain('min-height: 0px');
    expect(collapsedStyle).toContain('max-height: 0px');
    expect(collapsedStyle).toContain('border-bottom: 0px solid transparent');
    expect(collapsedStyle).toContain('overflow: hidden');
    expect(screen.getAllByTestId('week-view-all-day-toggle')).toHaveLength(1);
    expect(collapsedToggle.closest('.week-view-corner')).toBeTruthy();
    expect(collapsedToggle.closest('.week-view-all-day-label')).toBeFalsy();
    expect(collapsedToggle).toHaveClass('week-view-all-day-toggle--header');
    expect(collapsedToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('calendar-figma-all-day-sign')).not.toBeInTheDocument();

    fireEvent.click(collapsedToggle);

    const expandedToggle = screen.getByTestId('week-view-all-day-toggle');
    expect(allDayRow).toHaveAttribute('data-all-day-collapsed', 'false');
    expect(screen.getAllByTestId('week-view-all-day-toggle')).toHaveLength(1);
    expect(expandedToggle.closest('.week-view-all-day-label')).toBeTruthy();
    expect(expandedToggle.closest('.week-view-corner')).toBeFalsy();
    expect(expandedToggle).not.toHaveClass('week-view-all-day-toggle--header');
    expect(expandedToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('calendar-figma-all-day-sign')).toBeInTheDocument();
  });

  it('uses WeekView-specific stronger grid line hooks for the all-day row and time grid', () => {
    render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const allDayCells = document.querySelectorAll('.week-view-all-day-cell');
    expect(allDayCells).toHaveLength(7);
    allDayCells.forEach((cell, index) => {
      if (index < 6) {
        expect(cell.getAttribute('style') || '').toContain('var(--week-view-grid-line)');
      }
    });

    const hourLines = document.querySelectorAll('.week-view-time-grid__hour-line');
    expect(hourLines.length).toBeGreaterThan(0);
    hourLines.forEach((line) => {
      expect(line.getAttribute('style') || '').toContain('var(--week-view-grid-line)');
    });

    const dayColumns = document.querySelectorAll('.week-view-time-grid__day');
    expect(dayColumns).toHaveLength(7);
    dayColumns.forEach((column, index) => {
      if (index < 6) {
        expect(column.getAttribute('style') || '').toContain('var(--week-view-grid-line-strong)');
      }
    });
  });

  it('moves the green desk calendar with the real current date instead of hard-coding Thursday', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 27, 12));

    render(
      <WeekView
        date={dayjs('2026-05-25')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const dateBadges = screen.getAllByTestId('calendar-figma-date-badge');
    const datePlaques = screen.getAllByTestId('calendar-figma-date-plaque');
    const todayBadges = dateBadges.filter((badge) => (
      badge.getAttribute('data-figma-calendar-today') === 'true'
    ));

    expect(todayBadges).toHaveLength(1);
    expect(dateBadges[2]).toHaveAttribute('data-figma-calendar-today', 'true');
    expect(dateBadges[2]).toHaveAttribute('aria-current', 'date');
    expect(dateBadges[2]).toHaveClass('is-today');
    expect(datePlaques[2]).toHaveAttribute('src', expect.stringContaining('derived/desk-calendar-today.png'));
    expect(datePlaques[3]).toHaveAttribute('src', expect.stringContaining('derived/desk-calendar-normal.png'));
    expect(dateBadges[3]).toHaveAttribute('data-figma-calendar-today', 'false');
    expect(dateBadges[3]).toHaveClass('week-view-date-badge--thursday');
    expect(dateBadges[3]).toHaveClass('week-view-date-badge--on-shelf');
  });

  it('can highlight Monday as today without moving Monday onto the Thursday shelf layout', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 12));

    render(
      <WeekView
        date={dayjs('2026-05-25')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const dateBadges = screen.getAllByTestId('calendar-figma-date-badge');
    const datePlaques = screen.getAllByTestId('calendar-figma-date-plaque');

    expect(dateBadges[0]).toHaveAttribute('data-figma-calendar-today', 'true');
    expect(dateBadges[0]).toHaveClass('week-view-date-badge--monday');
    expect(dateBadges[0]).not.toHaveClass('week-view-date-badge--thursday');
    expect(dateBadges[0]).not.toHaveClass('week-view-date-badge--on-shelf');
    expect(datePlaques[0]).toHaveAttribute('src', expect.stringContaining('derived/desk-calendar-today.png'));
    expect(dateBadges[3]).toHaveAttribute('data-figma-calendar-today', 'false');
    expect(datePlaques[3]).toHaveAttribute('src', expect.stringContaining('derived/desk-calendar-normal.png'));
  });

  it('does not render a green desk calendar when today is outside the visible week', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 27, 12));

    render(
      <WeekView
        date={dayjs('2026-06-01')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const dateBadges = screen.getAllByTestId('calendar-figma-date-badge');
    const datePlaques = screen.getAllByTestId('calendar-figma-date-plaque');

    dateBadges.forEach((badge) => {
      expect(badge).toHaveAttribute('data-figma-calendar-today', 'false');
      expect(badge).not.toHaveClass('is-today');
      expect(badge).not.toHaveAttribute('aria-current');
    });
    datePlaques.forEach((plaque) => {
      expect(plaque).toHaveAttribute('src', expect.stringContaining('derived/desk-calendar-normal.png'));
    });
  });

  it('keeps the weekday Figma coordinate frame fixed-size and scales it as one group', () => {
    render(
      <WeekView
        date={dayjs('2026-05-25')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const dayFrames = screen.getAllByTestId('calendar-figma-day-header-frame');
    expect(dayFrames).toHaveLength(7);
    dayFrames.forEach((frame) => {
      const dayHeader = frame.closest('.week-view-day-header');
      expect(dayHeader?.getAttribute('style') || '').toContain('overflow: hidden');
      expect(dayHeader?.getAttribute('style') || '').not.toContain('min-height: 106px');
      expect(frame).toHaveAttribute('data-figma-coordinate-frame', 'fixed-206x94');
      expect(frame.getAttribute('style') || '').toContain('width: 206px');
      expect(frame.getAttribute('style') || '').toContain('height: 94px');
    });
  });

  it('aligns the calendar board bottom with the DailySummary stone-wall contract', () => {
    const css = nodeFs.readFileSync('src/styles/greenhouse.css', 'utf8');

    expect(css).toContain('--greenhouse-stone-top-offset: clamp(124px, 14.5vh, 168px)');
    expect(css).toContain('--calendar-greenhouse-stone-top-offset: var(--greenhouse-stone-top-offset)');
    expect(css).toContain('padding: 10px var(--greenhouse-page-inset) var(--calendar-greenhouse-stone-top-offset)');
  });

  it('uses greenhouse condensation glass on the calendar toolbar and week board only', () => {
    const css = nodeFs.readFileSync('src/styles/greenhouse.css', 'utf8');

    expect(css).toContain('--greenhouse-glass-condensation-mist');
    expect(css).toContain('condensation-mist.png');
    expect(css).toContain('condensation-droplets.png');
    expect(css).toContain('condensation-streaks.png');
    expect(css).toContain('--calendar-glass-mist-position-toolbar');
    expect(css).toContain('--calendar-glass-mist-position-board');
    expect(css).toContain('--calendar-glass-droplet-position-board');
    expect(css).toContain('--calendar-glass-streak-position-board');
    expect(css).toMatch(/\.calendar-figma-toolbar\s*{[\s\S]*var\(--calendar-glass-mist-position-toolbar\)[\s\S]*backdrop-filter: blur\(var\(--calendar-glass-blur\)\)/);
    expect(css).toMatch(/\.calendar-figma-toolbar::after\s*{[\s\S]*mix-blend-mode: screen/);
    expect(css).toMatch(/\.calendar-figma-week-board\s*{[\s\S]*var\(--calendar-glass-droplet-position-board\)[\s\S]*inset 0 2px 0 var\(--calendar-glass-top-highlight\)/);
    expect(css).toMatch(/\.calendar-figma-week-board::before\s*{[\s\S]*inset: 7px/);
    expect(css).toMatch(/\.calendar-figma-week-board::after\s*{[\s\S]*mix-blend-mode: screen/);
    expect(css).toMatch(/\.calendar-figma-action\.ant-btn::after[\s\S]*radial-gradient\(circle/);
    expect(css).toMatch(/\.calendar-figma-action\.ant-btn:active::after[\s\S]*opacity: 1/);
    expect(css).toMatch(/\.week-view-all-day-toggle::after[\s\S]*radial-gradient\(circle/);

    const courseBlockRule = css.match(/\.week-view-course-block\s*{[\s\S]*?}/)?.[0] ?? '';
    const taskBlockRule = css.match(/\.week-view-task-block,\s*[\s\S]*?\.week-view-all-day-task\s*{[\s\S]*?}/)?.[0] ?? '';
    expect(courseBlockRule).not.toContain('condensation-');
    expect(courseBlockRule).not.toContain('backdrop-filter');
    expect(taskBlockRule).not.toContain('condensation-');
    expect(taskBlockRule).not.toContain('backdrop-filter');
  });
});
