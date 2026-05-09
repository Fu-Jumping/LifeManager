import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import WeekView from './index';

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

    const scrollArea = screen.getByTestId('week-view-time-grid-scroll');
    expect(scrollArea).toHaveClass('transient-scrollbars');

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
});
