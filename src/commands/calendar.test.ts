import { describe, expect, it } from 'vitest';
import type { Course, CourseException, Semester } from '../types';
import { createCalendarCommands } from './calendar';

interface CalendarState {
  courses: Course[];
  courseExceptions: CourseException[];
  semesters: Semester[];
}

const createInMemoryCalendarRepo = (initial: CalendarState) => {
  const state: CalendarState = {
    courses: [...initial.courses],
    courseExceptions: [...initial.courseExceptions],
    semesters: [...initial.semesters],
  };

  return {
    state,
    repo: {
      readCourses: async () => state.courses,
      writeCourses: async (courses: Course[]) => {
        state.courses = courses;
        return courses;
      },
      readCourseExceptions: async () => state.courseExceptions,
      writeCourseExceptions: async (courseExceptions: CourseException[]) => {
        state.courseExceptions = courseExceptions;
        return courseExceptions;
      },
      readSemesters: async () => state.semesters,
      writeSemesters: async (semesters: Semester[]) => {
        state.semesters = semesters;
        return semesters;
      },
    },
  };
};

describe('calendar commands', () => {
  it('saves a course and refreshes updatedAt metadata', async () => {
    const now = '2026-04-16T08:00:00.000Z';
    const existingCourse: Course = {
      id: 'course-1',
      name: 'Linear Algebra',
      teacher: 'Prof. Li',
      color: '#1677ff',
      defaultLocation: 'A101',
      schedule: [],
      semesterId: 'semester-1',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const { state, repo } = createInMemoryCalendarRepo({
      courses: [existingCourse],
      courseExceptions: [],
      semesters: [],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });

    const result = await commands.saveCourse(
      {
        ...existingCourse,
        name: 'Advanced Linear Algebra',
      },
      now,
    );

    expect(result.created).toBe(false);
    expect(state.courses).toEqual([
      {
        ...existingCourse,
        name: 'Advanced Linear Algebra',
        updatedAt: now,
      },
    ]);
  });

  it('soft deletes a course with deletedAt tombstone metadata', async () => {
    const now = '2026-04-16T08:00:00.000Z';
    const course: Course = {
      id: 'course-1',
      name: 'Data Structures',
      color: '#10b981',
      schedule: [],
      semesterId: 'semester-1',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const { state, repo } = createInMemoryCalendarRepo({
      courses: [course],
      courseExceptions: [],
      semesters: [],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });

    const result = await commands.softDeleteCourse(course.id, now);

    expect(result.changed).toBe(true);
    expect(state.courses).toEqual([
      {
        ...course,
        updatedAt: now,
        deletedAt: now,
      },
    ]);
  });

  it('saves and soft deletes course exceptions with tombstone semantics', async () => {
    const now = '2026-04-16T08:00:00.000Z';
    const { state, repo } = createInMemoryCalendarRepo({
      courses: [],
      courseExceptions: [],
      semesters: [],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });

    const saveResult = await commands.saveCourseException(
      {
        id: 'exception-1',
        courseId: 'course-1',
        originalDate: '2026-04-16',
        type: 'note',
        note: 'Bring notes',
      },
      now,
    );

    expect(saveResult.created).toBe(true);
    expect(state.courseExceptions).toEqual([
      {
        id: 'exception-1',
        courseId: 'course-1',
        originalDate: '2026-04-16',
        type: 'note',
        note: 'Bring notes',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
    ]);

    const deleteResult = await commands.softDeleteCourseException(
      'exception-1',
      '2026-04-16T09:00:00.000Z',
    );

    expect(deleteResult.changed).toBe(true);
    expect(state.courseExceptions).toEqual([
      {
        id: 'exception-1',
        courseId: 'course-1',
        originalDate: '2026-04-16',
        type: 'note',
        note: 'Bring notes',
        createdAt: now,
        updatedAt: '2026-04-16T09:00:00.000Z',
        deletedAt: '2026-04-16T09:00:00.000Z',
      },
    ]);
  });

  it('saves semester config and switches current semester ownership', async () => {
    const now = '2026-04-16T08:00:00.000Z';
    const oldSemester: Semester = {
      id: 'semester-1',
      name: '2025-2026 First',
      startDate: '2025-09-01',
      totalWeeks: 20,
      isCurrent: true,
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2025-09-01T00:00:00.000Z',
      deletedAt: null,
    };
    const { state, repo } = createInMemoryCalendarRepo({
      courses: [],
      courseExceptions: [],
      semesters: [oldSemester],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });

    const result = await commands.saveSemesterConfig(
      {
        id: 'semester-2',
        name: '2025-2026 Second',
        startDate: '2026-02-23',
        totalWeeks: 20,
      },
      now,
    );

    expect(result.created).toBe(true);
    expect(state.semesters).toEqual([
      {
        ...oldSemester,
        isCurrent: false,
        updatedAt: now,
      },
      {
        id: 'semester-2',
        name: '2025-2026 Second',
        startDate: '2026-02-23',
        totalWeeks: 20,
        isCurrent: true,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
    ]);
  });

  it('CALFOC-9: softDeleteSemester promotes the newest remaining active semester (startDate DESC) when deleting the current semester', async () => {
    const sem2024: Semester = {
      id: 'sem-2024',
      name: '2024 秋',
      startDate: '2024-09-02',
      totalWeeks: 18,
      isCurrent: false,
      createdAt: '2024-09-01T00:00:00.000Z',
      updatedAt: '2024-09-01T00:00:00.000Z',
      deletedAt: null,
    };
    const sem2025: Semester = {
      id: 'sem-2025',
      name: '2025 秋',
      startDate: '2025-09-01',
      totalWeeks: 18,
      isCurrent: false,
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2025-09-01T00:00:00.000Z',
      deletedAt: null,
    };
    const sem2026: Semester = {
      id: 'sem-2026',
      name: '2026 秋',
      startDate: '2026-09-07',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      deletedAt: null,
    };
    const { state, repo } = createInMemoryCalendarRepo({
      courses: [],
      courseExceptions: [],
      semesters: [sem2024, sem2025, sem2026],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });

    const delNow = '2026-09-10T08:00:00.000Z';
    const result = await commands.softDeleteSemester('sem-2026', delNow);
    expect(result.changed).toBe(true);
    expect(state.semesters.find((s) => s.id === 'sem-2026')).toMatchObject({
      isCurrent: false,
      deletedAt: delNow,
    });
    expect(state.semesters.find((s) => s.id === 'sem-2025')).toMatchObject({
      isCurrent: true,
      updatedAt: delNow,
    });
    expect(state.semesters.find((s) => s.id === 'sem-2024')?.isCurrent).toBe(false);
    await expect(commands.getCurrentSemester()).resolves.toMatchObject({ id: 'sem-2025' });

    // Deleting a non-current semester does not change current ownership
    const delOld = await commands.softDeleteSemester('sem-2024', '2026-09-11T08:00:00.000Z');
    expect(delOld.changed).toBe(true);
    expect(state.semesters.find((s) => s.id === 'sem-2025')?.isCurrent).toBe(true);
  });
});
