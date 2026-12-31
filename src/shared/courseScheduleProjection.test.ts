import { describe, expect, it } from 'vitest';
import type { Course, CourseException, CourseSchedule, Semester } from '../types';
import {
  courseExceptionMatchesSlot,
  getIsoWeekdayFromDateStr,
  isCourseScheduleActiveInSemesterWeek,
  normalizeSemesterTotalWeeks,
  resolveCourseExceptionsForDate,
  resolveCourseSessionsForDate,
  resolveCourseSessionsForWeek,
  resolveSemesterForDate,
  weekdayMatchesSchedule,
} from './courseScheduleProjection';

const makeSemester = (overrides: Partial<Semester> & Pick<Semester, 'id' | 'startDate'>): Semester => ({
  name: overrides.id,
  totalWeeks: 16,
  isCurrent: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const makeSchedule = (overrides: Partial<CourseSchedule> & Pick<CourseSchedule, 'id' | 'dayOfWeek'>): CourseSchedule => ({
  startTime: '08:00',
  endTime: '09:30',
  location: 'A101',
  weekType: 'all',
  startWeek: 1,
  endWeek: 16,
  ...overrides,
});

const makeCourse = (overrides: Partial<Course> & Pick<Course, 'id' | 'name'>): Course => ({
  color: '#1677ff',
  defaultLocation: '默认教室',
  schedule: [],
  semesterId: 'default',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const makeException = (
  overrides: Partial<CourseException> & Pick<CourseException, 'id' | 'courseId' | 'originalDate' | 'type'>,
): CourseException => ({
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('courseScheduleProjection', () => {
  it('normalizes semester totalWeeks and handles Sunday 0/7 weekday matching', () => {
    expect(normalizeSemesterTotalWeeks(undefined)).toBe(16);
    expect(normalizeSemesterTotalWeeks(0)).toBe(16);
    expect(normalizeSemesterTotalWeeks(99)).toBe(52);
    expect(normalizeSemesterTotalWeeks(12.8)).toBe(12);

    expect(getIsoWeekdayFromDateStr('2026-04-12')).toBe(7); // Sunday
    expect(getIsoWeekdayFromDateStr('2026-04-13')).toBe(1); // Monday
    expect(getIsoWeekdayFromDateStr('2026-02-30')).toBeNull();

    expect(weekdayMatchesSchedule(0, 7)).toBe(true);
    expect(weekdayMatchesSchedule(7, 7)).toBe(true);
    expect(weekdayMatchesSchedule(1, 7)).toBe(false);
  });

  it('matches semesters by target date and prioritizes isCurrent then newest startDate on overlap', () => {
    const spring = makeSemester({
      id: 'spring-2026',
      startDate: '2026-02-23',
      totalWeeks: 16,
      isCurrent: false,
    });
    const summer = makeSemester({
      id: 'summer-2026',
      startDate: '2026-06-01',
      totalWeeks: 6,
      isCurrent: true,
    });
    const autumn = makeSemester({
      id: 'autumn-2026',
      startDate: '2026-06-01',
      totalWeeks: 16,
      isCurrent: false,
      updatedAt: '2026-06-02T00:00:00.000Z',
    });

    expect(resolveSemesterForDate([spring, summer], '2026-03-10', 1)?.id).toBe('spring-2026');
    expect(resolveSemesterForDate([spring, summer, autumn], '2026-06-10', 1)?.id).toBe('summer-2026');
    expect(resolveSemesterForDate([autumn, spring], '2026-06-10', 1)?.id).toBe('autumn-2026');
    expect(resolveSemesterForDate([], '2026-03-10', 1)).toBeUndefined();
  });

  it('does not hide odd/even courses when no semester is configured', () => {
    const oddSlot = makeSchedule({ id: 'odd', dayOfWeek: 1, weekType: 'odd', startWeek: 1, endWeek: 16 });
    const evenSlot = makeSchedule({ id: 'even', dayOfWeek: 1, weekType: 'even', startWeek: 1, endWeek: 16 });
    expect(isCourseScheduleActiveInSemesterWeek(oddSlot, 0, null)).toBe(true);
    expect(isCourseScheduleActiveInSemesterWeek(evenSlot, 0, undefined)).toBe(true);

    const sem = makeSemester({ id: 'sem-1', startDate: '2026-03-02', totalWeeks: 16, isCurrent: true });
    expect(isCourseScheduleActiveInSemesterWeek(oddSlot, 1, sem)).toBe(true);
    expect(isCourseScheduleActiveInSemesterWeek(oddSlot, 2, sem)).toBe(false);
    expect(isCourseScheduleActiveInSemesterWeek(evenSlot, 2, sem)).toBe(true);
    expect(isCourseScheduleActiveInSemesterWeek(evenSlot, 17, sem)).toBe(false);

    const oddCourse = makeCourse({ id: 'c-odd', name: '单周实验', schedule: [oddSlot] });
    const sessions = resolveCourseSessionsForDate({
      courses: [oddCourse],
      dateStr: '2026-03-02',
      semesters: [],
    });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.course.id).toBe('c-odd');
  });

  it('prefers exact originalStartTime exceptions over whole-day fallback and merges note.newLocation', () => {
    const course = makeCourse({
      id: 'c-multi',
      name: '高数',
      schedule: [
        makeSchedule({ id: 's1', dayOfWeek: 1, startTime: '08:00', endTime: '09:30', location: '101' }),
        makeSchedule({ id: 's2', dayOfWeek: 1, startTime: '14:00', endTime: '15:30', location: '102' }),
      ],
    });
    const exceptions: CourseException[] = [
      makeException({
        id: 'ex-exact-note',
        courseId: 'c-multi',
        originalDate: '2026-03-02',
        originalStartTime: '08:00',
        type: 'note',
        newLocation: '新实验楼 201',
        note: '换教室',
      }),
      makeException({
        id: 'ex-fallback-cancel',
        courseId: 'c-multi',
        originalDate: '2026-03-02',
        type: 'cancel',
      }),
      makeException({
        id: 'ex-exact-modify',
        courseId: 'c-multi',
        originalDate: '2026-03-02',
        originalStartTime: '08:00',
        type: 'modify',
        newStartTime: '',
        newEndTime: '',
        newLocation: '',
      }),
    ];

    expect(courseExceptionMatchesSlot(exceptions[0]!, '08:00')).toBe(true);
    expect(courseExceptionMatchesSlot(exceptions[0]!, '14:00')).toBe(false);
    expect(courseExceptionMatchesSlot(exceptions[1]!, '14:00')).toBe(true);

    const resolved08 = resolveCourseExceptionsForDate(exceptions, 'c-multi', '2026-03-02', '08:00');
    expect(resolved08.modify?.id).toBe('ex-exact-modify');
    expect(resolved08.note?.id).toBe('ex-exact-note');
    expect(resolved08.cancel?.id).toBe('ex-fallback-cancel');

    // Empty-string modify fields fall back to note.newLocation / schedule times
    const weekSessions = resolveCourseSessionsForDate({
      courses: [course],
      dateStr: '2026-03-02',
      courseExceptions: [exceptions[0]!, exceptions[2]!],
      semesters: [],
    });
    const morning = weekSessions.find((s) => s.schedule.id === 's1');
    expect(morning?.startTime).toBe('08:00');
    expect(morning?.endTime).toBe('09:30');
    expect(morning?.location).toBe('新实验楼 201');
  });

  it('prevents ghost 08:00-09:30 rescheduled courses and avoids duplicate emission for overridden modify', () => {
    const sem = makeSemester({ id: 'sem-1', startDate: '2026-03-02', totalWeeks: 16, isCurrent: true });
    const course = makeCourse({
      id: 'c-algo',
      name: '算法',
      semesterId: 'sem-1',
      schedule: [
        makeSchedule({ id: 'mon', dayOfWeek: 1, startTime: '10:00', endTime: '11:30', weekType: 'odd' }),
      ],
    });

    const ghostEx = makeException({
      id: 'ex-ghost',
      courseId: 'c-algo',
      originalDate: '2026-03-04', // Wednesday — no matching Monday slot
      type: 'modify',
      newDate: '2026-03-05',
      newStartTime: '15:00',
      newEndTime: '16:30',
    });
    const inactiveWeekEx = makeException({
      id: 'ex-even-week',
      courseId: 'c-algo',
      originalDate: '2026-03-09', // Week 2 (even), odd-only slot is inactive
      type: 'modify',
      newDate: '2026-03-05',
    });
    const staleModify = makeException({
      id: 'ex-stale',
      courseId: 'c-algo',
      originalDate: '2026-03-02',
      originalStartTime: '10:00',
      type: 'modify',
      newDate: '2026-03-06',
    });
    const latestModify = makeException({
      id: 'ex-latest',
      courseId: 'c-algo',
      originalDate: '2026-03-02',
      originalStartTime: '10:00',
      type: 'modify',
      newDate: '2026-03-06',
      newStartTime: '14:00',
      newEndTime: '15:30',
    });

    const sessions = resolveCourseSessionsForWeek({
      courses: [course],
      weekDates: ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'],
      courseExceptions: [ghostEx, inactiveWeekEx, staleModify, latestModify],
      semesters: [sem],
    });

    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.dateStr).toBe('2026-03-06');
    expect(sessions[0]?.startTime).toBe('14:00');
    expect(sessions[0]?.modifyException?.id).toBe('ex-latest');
    expect(sessions[0]?.isRescheduledIn).toBe(true);
  });

  it('supports synthetic rescheduled-in session only when course schedule is empty, and respects Sunday 0/7', () => {
    const emptyScheduleCourse = makeCourse({
      id: 'c-empty',
      name: '临时讲座',
      schedule: [],
    });
    const sundayCourse = makeCourse({
      id: 'c-sun',
      name: '周日研讨',
      schedule: [makeSchedule({ id: 'sun-slot', dayOfWeek: 0, startTime: '19:00', endTime: '20:30' })],
    });
    const moveEx = makeException({
      id: 'ex-empty-move',
      courseId: 'c-empty',
      originalDate: '2026-03-02',
      type: 'modify',
      newDate: '2026-03-08',
      newStartTime: '10:00',
      newEndTime: '11:00',
      newLocation: '报告厅',
    });

    const sundaySessions = resolveCourseSessionsForDate({
      courses: [emptyScheduleCourse, sundayCourse],
      dateStr: '2026-03-08',
      courseExceptions: [moveEx],
      semesters: [],
    });

    expect(sundaySessions).toHaveLength(2);
    expect(sundaySessions[0]?.course.id).toBe('c-empty');
    expect(sundaySessions[0]?.location).toBe('报告厅');
    expect(sundaySessions[0]?.isRescheduledIn).toBe(true);
    expect(sundaySessions[1]?.course.id).toBe('c-sun');
    expect(sundaySessions[1]?.startTime).toBe('19:00');
  });

  it('preserves cross-day modify(newDate) into a post-semester make-up week even when another semester has isCurrent=true', () => {
    const spring = makeSemester({
      id: 'spring-2026',
      startDate: '2026-02-23',
      totalWeeks: 16,
      isCurrent: false,
    });
    const autumn = makeSemester({
      id: 'autumn-2026',
      startDate: '2026-09-07',
      totalWeeks: 16,
      isCurrent: true,
    });
    const deletedSemester = makeSemester({
      id: 'deleted-sem',
      startDate: '2026-02-23',
      totalWeeks: 16,
      isCurrent: false,
      deletedAt: '2026-05-01T00:00:00.000Z',
    });

    const springCourse = makeCourse({
      id: 'c-spring',
      name: '春季编译原理',
      semesterId: 'spring-2026',
      schedule: [
        makeSchedule({ id: 'mon-1', dayOfWeek: 1, startTime: '08:00', endTime: '09:30', startWeek: 1, endWeek: 16 }),
      ],
    });
    const springEmptyCourse = makeCourse({
      id: 'c-spring-empty',
      name: '春季临时补课',
      semesterId: 'spring-2026',
      schedule: [],
    });
    const deletedSemCourse = makeCourse({
      id: 'c-deleted-sem',
      name: '已删学期课',
      semesterId: 'deleted-sem',
      schedule: [
        makeSchedule({ id: 'mon-del', dayOfWeek: 1, startTime: '10:00', endTime: '11:30', startWeek: 1, endWeek: 16 }),
      ],
    });

    const exceptions: CourseException[] = [
      makeException({
        id: 'ex-makeup',
        courseId: 'c-spring',
        originalDate: '2026-06-08', // spring Week 16 Monday
        originalStartTime: '08:00',
        type: 'modify',
        newDate: '2026-06-15', // post-semester make-up week (outside both semesters)
        newStartTime: '14:00',
        newEndTime: '15:30',
        newLocation: '补课教室 302',
      }),
      makeException({
        id: 'ex-makeup-empty',
        courseId: 'c-spring-empty',
        originalDate: '2026-06-08',
        type: 'modify',
        newDate: '2026-06-15',
        newStartTime: '16:00',
        newEndTime: '17:00',
      }),
      makeException({
        id: 'ex-deleted-sem',
        courseId: 'c-deleted-sem',
        originalDate: '2026-06-08',
        originalStartTime: '10:00',
        type: 'modify',
        newDate: '2026-06-15',
        newStartTime: '18:00',
        newEndTime: '19:30',
      }),
    ];

    // 1) AI / auto-semester single-date projection on make-up week
    const dailySessions = resolveCourseSessionsForDate({
      courses: [springCourse, springEmptyCourse, deletedSemCourse],
      dateStr: '2026-06-15',
      courseExceptions: exceptions,
      semesters: [spring, autumn, deletedSemester],
      startOfWeek: 1,
    });
    expect(dailySessions.map((s) => s.course.id)).toEqual(['c-spring', 'c-spring-empty']);
    expect(dailySessions[0]).toMatchObject({
      dateStr: '2026-06-15',
      originalDate: '2026-06-08',
      startTime: '14:00',
      endTime: '15:30',
      location: '补课教室 302',
      isRescheduledIn: true,
    });

    // 2) Calendar WeekView projection passing fallback currentSemester=autumn + full semesters list
    const weekSessions = resolveCourseSessionsForWeek({
      courses: [springCourse, springEmptyCourse, deletedSemCourse],
      weekDates: ['2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18', '2026-06-19', '2026-06-20', '2026-06-21'],
      courseExceptions: exceptions,
      semester: autumn,
      semesters: [spring, autumn, deletedSemester],
      startOfWeek: 1,
    });
    expect(weekSessions.map((s) => s.course.id)).toEqual(['c-spring', 'c-spring-empty']);

    // 3) Strict explicit semesterOverride WITHOUT semesters list continues to isolate non-matching semester courses
    const strictOverrideSessions = resolveCourseSessionsForDate({
      courses: [springCourse],
      dateStr: '2026-06-15',
      courseExceptions: exceptions,
      semester: autumn,
      startOfWeek: 1,
    });
    expect(strictOverrideSessions).toHaveLength(0);
  });

  it('honors explicit semester: null for rescheduled-in sessions even when semesters is passed, and trims whitespace-only exception overrides', () => {
    const sem: Semester = {
      id: 'sem-1',
      name: '2026 春',
      startDate: '2026-03-02',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const oddOnlyCourse = makeCourse({
      id: 'c-odd',
      name: '单周实验',
      semesterId: 'sem-1',
      defaultLocation: '默认教室A101',
      schedule: [
        {
          id: 's-odd',
          dayOfWeek: 1,
          startTime: '08:00',
          endTime: '09:40',
          location: '常规实验室B201',
          weekType: 'odd',
          startWeek: 1,
          endWeek: 16,
        },
      ],
    });
    // 2026-03-09 is Week 2 (even week in sem-1); under forced no-semester view (semester: null),
    // rescheduled-in sessions must also ignore semester odd/even filtering, and whitespace overrides fall back cleanly.
    const movedWithWhitespace = makeException({
      id: 'ex-ws',
      courseId: 'c-odd',
      originalDate: '2026-03-09',
      originalStartTime: '08:00',
      type: 'modify',
      newDate: '2026-03-10',
      newStartTime: '   ',
      newEndTime: '   ',
      newLocation: '   ',
    });

    const sessions = resolveCourseSessionsForWeek({
      courses: [oddOnlyCourse],
      weekDates: ['2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13', '2026-03-14', '2026-03-15'],
      courseExceptions: [movedWithWhitespace],
      semester: null,
      semesters: [sem],
      startOfWeek: 1,
    });

    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      dateStr: '2026-03-10',
      originalDate: '2026-03-09',
      startTime: '08:00',
      endTime: '09:40',
      location: '常规实验室B201',
      isRescheduledIn: true,
    });
  });
});
