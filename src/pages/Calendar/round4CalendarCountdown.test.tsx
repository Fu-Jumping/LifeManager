import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import type { DBData } from '../../types';
import { isCourseVisibleInSemester } from '../../shared/courseVisibility';
import { buildCalendarAIContextSummary } from '../../shared/ai/entryContextSummary';
import {
  computeWrappedEndTime,
  findFirstAvailableSlot,
  formatEdgeMinutes,
  formatMinutesToHHMM,
  getSemesterWeek,
  isCourseScheduleActiveInSemesterWeek,
  normalizeSemesterTotalWeeks,
  pickActiveCurrentSemester,
} from './utils';
import { clearActiveTaskDragPayload, getActiveTaskDragPayload, setActiveTaskDragPayload } from './utils/taskDragState';
import { getCountdownMetrics, getCountdownProgressSummary, parseCountdownTarget } from '../../services/countdownMetrics';
import WeekView from './components/WeekView';

const buildMinimalDb = (): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  journals: {},
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  countdowns: [],
  settings: {
    general: { username: '测试用户', theme: 'light', language: 'zh-CN', dateFormat: 'YYYY-MM-DD' },
    schedule: { startOfWeek: 1, startHour: 8, endHour: 22, timeFormat: '24h', dayStartHour: 0 },
    focus: { defaultDuration: 25, breakDuration: 5, longBreakDuration: 15, sessionsBeforeLongBreak: 4, autoStartBreak: false, autoStartFocus: false, whiteNoiseEnabled: false, whiteNoiseType: 'rain', whiteNoiseVolume: 0.5, completionSoundEnabled: true, completionSoundVolume: 0.8 },
    notifications: { enabled: true, focusEnd: true, taskReminder: true, habitReminder: true, waterReminder: false, waterInterval: 60 },
  } as unknown as DBData['settings'],
});

describe('Round 4 Slice C — Calendar & Countdown Integrity', () => {
  it('C-05: isCourseVisibleInSemester hides courses belonging to soft-deleted semesters', () => {
    const activeSem = { id: 's-1', name: '当前学期', startDate: '2026-09-07', totalWeeks: 20, isCurrent: true, createdAt: '', updatedAt: '' };
    const deletedSem = { id: 's-old', name: '旧学期', startDate: '2026-02-23', totalWeeks: 16, isCurrent: false, deletedAt: '2026-08-01T00:00:00.000Z', createdAt: '', updatedAt: '' };
    const makeCourse = (semesterId: string) => ({
      id: `course-${semesterId}`,
      name: '课程',
      color: '#1677ff',
      schedule: [],
      semesterId,
      createdAt: '',
      updatedAt: '',
    });
    expect(isCourseVisibleInSemester(makeCourse('s-1'), activeSem, [activeSem, deletedSem])).toBe(true);
    expect(isCourseVisibleInSemester(makeCourse('s-old'), activeSem, [activeSem, deletedSem])).toBe(false);
    expect(isCourseVisibleInSemester(makeCourse('s-old'), undefined, [deletedSem])).toBe(false);
  });

  it('C-06: getSemesterWeek delegates to resolveSemesterWeekNumber and summary hides non-positive week numbers', () => {
    const sem = { id: 's-1', name: '秋季学期', startDate: '2026-09-07', totalWeeks: 20, isCurrent: true, createdAt: '', updatedAt: '' };
    expect(getSemesterWeek(dayjs('2026-08-31'), sem, 1)).toBe(0);
    expect(getSemesterWeek(dayjs('2026-09-07'), sem, 1)).toBe(1);
    const outOfTerm = buildCalendarAIContextSummary({
      weekStart: '2026-08-31',
      weekEnd: '2026-09-06',
      semesterName: '秋季学期',
      currentWeekNumber: 0,
      weeklyCourseCount: 0,
      weeklyTaskCount: 0,
      studyTaskCount: 0,
      upcomingAcademicDeadlines: [],
      hasWeeklyReview: false,
    });
    expect(outOfTerm).not.toContain('第 0 周');
  });

  it('C-09: formatMinutesToHHMM guards non-finite input and computeWrappedEndTime clamps extreme durations', () => {
    expect(formatMinutesToHHMM(Number.NaN)).toBe('00:00');
    expect(formatMinutesToHHMM(Number.POSITIVE_INFINITY)).toBe('00:00');
    expect(computeWrappedEndTime('09:00', 10000)).toBe('08:59');
    expect(computeWrappedEndTime('23:00', 60)).toBe('23:59');
    expect(formatEdgeMinutes(1440)).toBe('24:00');
    expect(
      findFirstAvailableSlot({
        dateStr: '2026-05-04',
        durationMinutes: 60,
        startHour: 23,
        endHour: 24,
        courseSessions: [],
        tasks: [],
      }),
    ).toEqual({ date: '2026-05-04', start: '23:00', end: '24:00' });
  });

  it('C-11/C-12: parseCountdownTarget rejects impossible calendar dates, future progress with bad span is 0, and dayStartHour shifts today', () => {
    expect(parseCountdownTarget('2026-02-30').isValid()).toBe(false);
    expect(parseCountdownTarget('2026-02-30T10:00:00').isValid()).toBe(false);
    expect(parseCountdownTarget('2026-12-20').isValid()).toBe(true);

    const summary = getCountdownProgressSummary('2026-12-25', '2026-12-20', {
      now: '2026-12-19T12:00:00',
      isAllDay: true,
    });
    expect(summary.progress).toBe(0);

    // 凌晨 02:00 且 dayStartHour=4，逻辑日仍为 2026-12-19，因此目标 2026-12-19 仍视为今天。
    const metrics = getCountdownMetrics('2026-12-19', dayjs('2026-12-20 02:00:00'), true, 4);
    expect(metrics.isToday).toBe(true);
    expect(metrics.isPast).toBe(false);
  });

  it('C-16: taskDragState shares drag payload and WeekView ignores arbitrary external text/plain drops', () => {
    setActiveTaskDragPayload({ taskId: 't-1', duration: 30, title: '复习高数' });
    expect(getActiveTaskDragPayload()).toEqual({ taskId: 't-1', duration: 30, title: '复习高数' });
    clearActiveTaskDragPayload();
    expect(getActiveTaskDragPayload()).toBeNull();

    const onTaskMove = vi.fn();
    const onTaskDrop = vi.fn();
    render(
      <WeekView
        date={dayjs('2026-12-14')}
        data={buildMinimalDb()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={onTaskDrop}
        onTaskMove={onTaskMove}
      />,
    );
    const lanes = screen.getAllByTestId('calendar-day-lane');
    fireEvent.drop(lanes[0], {
      clientY: 100,
      dataTransfer: {
        types: ['text/plain'],
        getData: (type: string) => (type === 'text/plain' ? 'random-external-text' : ''),
      },
    });
    expect(onTaskMove).not.toHaveBeenCalled();
    expect(onTaskDrop).not.toHaveBeenCalled();
  });

  it('CALFOC-9: pickActiveCurrentSemester sorts fallback by startDate DESC and clamps totalWeeks <= 0 to 16', () => {
    const sem2024 = { id: 's-2024', name: '2024 秋', startDate: '2024-09-02', totalWeeks: 18, isCurrent: false, createdAt: '', updatedAt: '' };
    const sem2025 = { id: 's-2025', name: '2025 秋', startDate: '2025-09-01', totalWeeks: 0, isCurrent: false, createdAt: '', updatedAt: '' };
    const semDeleted = { id: 's-2026', name: '2026 秋', startDate: '2026-09-07', totalWeeks: 18, isCurrent: false, deletedAt: '2026-09-10T00:00:00.000Z', createdAt: '', updatedAt: '' };

    expect(pickActiveCurrentSemester([sem2024, sem2025, semDeleted])?.id).toBe('s-2025');
    expect(normalizeSemesterTotalWeeks(0)).toBe(16);
    expect(normalizeSemesterTotalWeeks(-4)).toBe(16);

    const schedule = { id: 'sch-1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all' as const, startWeek: 1, endWeek: 25 };
    expect(isCourseScheduleActiveInSemesterWeek(schedule, 1, sem2025)).toBe(true);
    expect(isCourseScheduleActiveInSemesterWeek(schedule, 16, sem2025)).toBe(true);
    expect(isCourseScheduleActiveInSemesterWeek(schedule, 17, sem2025)).toBe(false);
  });
});
