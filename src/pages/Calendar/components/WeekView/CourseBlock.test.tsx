import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import CourseBlock from './CourseBlock';
import type { Course, CourseSchedule } from '../../../../types';

const schedule = (weekType: CourseSchedule['weekType']): CourseSchedule => ({
  dayOfWeek: 1,
  startTime: '08:00',
  endTime: '10:00',
  weekType,
  location: 'A101',
});

const course: Course = {
  id: 'course-1',
  name: '纸面课程',
  color: '#5B8DEF',
  teacher: '陈老师',
  defaultLocation: 'A101',
  schedule: [],
};

describe('CourseBlock paper colors', () => {
  it.each([
    [false, '单周'],
    [true, '双周'],
  ])('uses neutral week-type text while retaining the data accent (compact=%s)', (hasSubtasks, label) => {
    const { container } = render(
      <CourseBlock course={course} schedule={schedule(label === '单周' ? 'odd' : 'even')} height={90} top={0} width="14.28%" left="0" hasSubtasks={hasSubtasks} />,
    );

    const block = container.querySelector<HTMLElement>('.week-view-course-block')!;
    expect(block.style.getPropertyValue('--calendar-course-accent')).toBe('#5B8DEF');
    expect(block.getAttribute('style')).toContain('border-left: 4px solid var(--calendar-course-accent, #10b981)');
    expect(screen.getByText(label).style.color).toBe('var(--lm-paper-text-tertiary, #99948c)');
  });
});
