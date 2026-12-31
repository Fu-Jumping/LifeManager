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

  it('CAL-15: replacing a same-slot modify exception does not leak stale optional payload fields', async () => {
    const { state, repo } = createInMemoryCalendarRepo({
      courses: [],
      courseExceptions: [
        {
          id: 'exc-old',
          courseId: 'course-1',
          originalDate: '2026-04-06',
          originalStartTime: '08:00',
          type: 'modify',
          newDate: '2026-04-10',
          newStartTime: '14:00',
          newEndTime: '15:30',
          newLocation: 'B202',
          reason: '临时调课',
          note: '旧备注',
          createdAt: '2026-04-01T08:00:00.000Z',
          updatedAt: '2026-04-01T08:00:00.000Z',
          deletedAt: null,
        },
      ],
      semesters: [],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });

    const saved = await commands.saveCourseException(
      {
        id: 'exc-new',
        courseId: 'course-1',
        originalDate: '2026-04-06',
        originalStartTime: '08:00',
        type: 'modify',
        newStartTime: '10:00',
        newEndTime: '11:30',
      },
      '2026-04-02T09:00:00.000Z',
    );

    expect(saved.created).toBe(false);
    expect(saved.courseException).toEqual({
      id: 'exc-old',
      courseId: 'course-1',
      originalDate: '2026-04-06',
      originalStartTime: '08:00',
      type: 'modify',
      newStartTime: '10:00',
      newEndTime: '11:30',
      createdAt: '2026-04-01T08:00:00.000Z',
      updatedAt: '2026-04-02T09:00:00.000Z',
      deletedAt: null,
    });
    expect(state.courseExceptions[0]?.newDate).toBeUndefined();
    expect(state.courseExceptions[0]?.newLocation).toBeUndefined();
    expect(state.courseExceptions[0]?.reason).toBeUndefined();
    expect(state.courseExceptions[0]?.note).toBeUndefined();
  });

  it('T09-02: rejects overlapping active semester ranges, allows self-edit & deleted/adjacent ranges, and switches current semester', async () => {
    const sem1: Semester = {
      id: 'sem-1',
      name: '2025 秋',
      startDate: '2025-09-01',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2025-09-01T00:00:00.000Z',
      deletedAt: null,
    };
    const deletedSem: Semester = {
      id: 'sem-deleted',
      name: '已删旧学期',
      startDate: '2025-10-01',
      totalWeeks: 10,
      isCurrent: false,
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2025-09-01T00:00:00.000Z',
      deletedAt: '2025-09-05T00:00:00.000Z',
    };
    const { state, repo } = createInMemoryCalendarRepo({
      courses: [],
      courseExceptions: [],
      semesters: [sem1, deletedSem],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });

    // 1. 重叠的新学期被拦截
    await expect(
      commands.saveSemesterConfig({
        name: '冲突学期',
        startDate: '2025-11-01',
        totalWeeks: 12,
      }, '2025-10-01T00:00:00.000Z'),
    ).rejects.toThrow(/与「2025 秋」（2025-09-01 至 2025-12-21）重叠/);

    // 2. 编辑自身不报错
    const selfUpdated = await commands.saveSemesterConfig({
      id: 'sem-1',
      name: '2025 秋（更新）',
      startDate: '2025-09-01',
      totalWeeks: 16,
    }, '2025-10-01T01:00:00.000Z');
    expect(selfUpdated.semester.name).toBe('2025 秋（更新）');

    // 3. 紧邻（2025-12-22 起）以及曾被软删学期的日期区间允许创建
    const sem2 = await commands.saveSemesterConfig({
      id: 'sem-2',
      name: '2026 春',
      startDate: '2025-12-22',
      totalWeeks: 16,
      isCurrent: false,
    }, '2025-12-01T00:00:00.000Z');
    expect(sem2.created).toBe(true);
    expect(state.semesters.find((s) => s.id === 'sem-1')?.isCurrent).toBe(true);

    // 4. setCurrentSemester 切换默认当前学期
    const switched = await commands.setCurrentSemester('sem-2', '2026-01-01T00:00:00.000Z');
    expect(switched.changed).toBe(true);
    expect(state.semesters.find((s) => s.id === 'sem-2')?.isCurrent).toBe(true);
    expect(state.semesters.find((s) => s.id === 'sem-1')?.isCurrent).toBe(false);
  });

  it('LM-024: updateCourseWithExceptionReconciliation reconciles exceptions and rolls back courses on fallback write failure', async () => {
    const initialCourse = {
      id: 'c-atomic',
      name: '高数',
      color: '#10b981',
      semesterId: 'sem-1',
      schedule: [
        { id: 'slot-1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all' as const, startWeek: 1, endWeek: 16 },
      ],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const { state, repo } = createInMemoryCalendarRepo({
      courses: [initialCourse],
      courseExceptions: [
        {
          id: 'exc-1',
          courseId: 'c-atomic',
          originalDate: '2026-03-02',
          originalStartTime: '08:00',
          type: 'cancel',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          deletedAt: null,
        },
      ],
      semesters: [
        {
          id: 'sem-1',
          name: '2026 春',
          startDate: '2026-03-02',
          totalWeeks: 16,
          isCurrent: true,
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          deletedAt: null,
        },
      ],
    });
    const failingRepo = {
      ...repo,
      writeCourseExceptions: async () => {
        throw new Error('exceptions write failed');
      },
    };
    const commands = createCalendarCommands({ calendarRepository: failingRepo });

    await expect(
      commands.updateCourseWithExceptionReconciliation(
        {
          ...initialCourse,
          schedule: [
            { id: 'slot-1', dayOfWeek: 1, startTime: '10:00', endTime: '11:40', weekType: 'all', startWeek: 1, endWeek: 16 },
          ],
        },
        '2026-03-05T00:00:00.000Z',
      ),
    ).rejects.toThrow('exceptions write failed');

    // 写调休记录失败后，课程必须恢复为修改前的时间 08:00
    expect(state.courses[0]?.schedule[0]?.startTime).toBe('08:00');
  });

  it('LM-085: rejects blank course names and malformed schedule slots in saveCourse', async () => {
    const { repo } = createInMemoryCalendarRepo({
      courses: [],
      courseExceptions: [],
      semesters: [],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });
    const baseCourse: Course = {
      id: 'c-invalid',
      name: '编译原理',
      color: '#1677ff',
      schedule: [
        { id: 's1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 16 },
      ],
      semesterId: 'sem-1',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };

    await expect(commands.saveCourse({ ...baseCourse, name: '   ' })).rejects.toThrow();
    await expect(
      commands.saveCourse({
        ...baseCourse,
        schedule: [{ ...baseCourse.schedule[0], dayOfWeek: 8 }],
      }),
    ).rejects.toThrow();
    await expect(
      commands.saveCourse({
        ...baseCourse,
        schedule: [{ ...baseCourse.schedule[0], startTime: '10:00', endTime: '09:00' }],
      }),
    ).rejects.toThrow();
    await expect(
      commands.saveCourse({
        ...baseCourse,
        schedule: [{ ...baseCourse.schedule[0], weekType: 'invalid' as 'all' }],
      }),
    ).rejects.toThrow();
  });

  it('trims leading and trailing whitespace from course names on save and reconciliation update', async () => {
    const now = '2026-04-16T08:00:00.000Z';
    const { state, repo } = createInMemoryCalendarRepo({
      courses: [],
      courseExceptions: [],
      semesters: [],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });
    const baseCourse: Course = {
      id: 'c-trim',
      name: '  线性代数  ',
      color: '#1677ff',
      schedule: [
        { id: 's1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 16 },
      ],
      semesterId: 'sem-1',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const saved = await commands.saveCourse(baseCourse, now);
    expect(saved.course.name).toBe('线性代数');
    expect(state.courses[0]?.name).toBe('线性代数');

    const updated = await commands.updateCourseWithExceptionReconciliation(
      { ...saved.course, name: '  高等代数  ' },
      '2026-04-16T09:00:00.000Z',
    );
    expect(updated.course.name).toBe('高等代数');
    expect(state.courses[0]?.name).toBe('高等代数');
  });

  it('R4: cascades softDeleteSemester to semester courses & exceptions, cascades softDeleteCourse to exceptions, and rejects orphan saves', async () => {
    const sem1: Semester = {
      id: 'sem-cascade-1',
      name: '2026 春',
      startDate: '2026-03-02',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const sem2: Semester = {
      id: 'sem-cascade-2',
      name: '2026 秋',
      startDate: '2026-09-07',
      totalWeeks: 16,
      isCurrent: false,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const c1: Course = {
      id: 'course-sem1',
      name: '春季高数',
      color: '#1677ff',
      semesterId: 'sem-cascade-1',
      schedule: [{ id: 's1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 16 }],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const c2: Course = {
      id: 'course-sem2',
      name: '秋季物理',
      color: '#10b981',
      semesterId: 'sem-cascade-2',
      schedule: [{ id: 's2', dayOfWeek: 2, startTime: '10:00', endTime: '11:40', weekType: 'all', startWeek: 1, endWeek: 16 }],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const ex1: CourseException = {
      id: 'ex-sem1',
      courseId: 'course-sem1',
      originalDate: '2026-03-09',
      type: 'cancel',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const ex2: CourseException = {
      id: 'ex-sem2',
      courseId: 'course-sem2',
      originalDate: '2026-09-08',
      type: 'note',
      note: '带教材',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };

    const { state, repo } = createInMemoryCalendarRepo({
      courses: [c1, c2],
      courseExceptions: [ex1, ex2],
      semesters: [sem1, sem2],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });

    // 1. Deleting sem-cascade-1 cascades soft-delete to c1 & ex1 without touching sem2/c2/ex2
    const delSemAt = '2026-04-01T08:00:00.000Z';
    const semRes = await commands.softDeleteSemester('sem-cascade-1', delSemAt);
    expect(semRes.changed).toBe(true);
    expect(state.courses.find((c) => c.id === 'course-sem1')?.deletedAt).toBe(delSemAt);
    expect(state.courseExceptions.find((e) => e.id === 'ex-sem1')?.deletedAt).toBe(delSemAt);
    expect(state.courses.find((c) => c.id === 'course-sem2')?.deletedAt).toBeNull();
    expect(state.courseExceptions.find((e) => e.id === 'ex-sem2')?.deletedAt).toBeNull();

    // 2. Saving a course bound to soft-deleted semester is rejected
    await expect(
      commands.saveCourse({
        ...c1,
        id: 'course-orphan',
        deletedAt: null,
      }),
    ).rejects.toThrow('所属学期已被删除');

    // 3. Adding an active exception to a soft-deleted course or with invalid date is rejected
    await expect(
      commands.saveCourseException({
        id: 'ex-orphan',
        courseId: 'course-sem1',
        originalDate: '2026-03-16',
        type: 'cancel',
      }),
    ).rejects.toThrow('该课程已被删除');
    await expect(
      commands.saveCourseException({
        id: 'ex-bad-date',
        courseId: 'course-sem2',
        originalDate: '2026-02-31',
        type: 'cancel',
      }),
    ).rejects.toThrow('调课原日期格式无效');

    // 4. softDeleteCourse cascades soft-delete to course's active exceptions
    const delCourseAt = '2026-04-02T08:00:00.000Z';
    const delCourseRes = await commands.softDeleteCourse('course-sem2', delCourseAt);
    expect(delCourseRes.changed).toBe(true);
    expect(state.courseExceptions.find((e) => e.id === 'ex-sem2')?.deletedAt).toBe(delCourseAt);
  });

  it('does not delete an active sibling course exception when softDeleteCourseException is called on an already soft-deleted record', async () => {
    const deletedSibling: CourseException = {
      id: 'ex-old',
      courseId: 'course-1',
      originalDate: '2026-03-09',
      originalStartTime: '08:00',
      type: 'cancel',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-02T00:00:00.000Z',
      deletedAt: '2026-03-02T00:00:00.000Z',
    };
    const activeSibling: CourseException = {
      id: 'ex-new',
      courseId: 'course-1',
      originalDate: '2026-03-09',
      originalStartTime: '08:00',
      type: 'cancel',
      createdAt: '2026-03-03T00:00:00.000Z',
      updatedAt: '2026-03-03T00:00:00.000Z',
      deletedAt: null,
    };

    const { state, repo } = createInMemoryCalendarRepo({
      courses: [],
      courseExceptions: [deletedSibling, activeSibling],
      semesters: [],
    });
    const commands = createCalendarCommands({ calendarRepository: repo });

    const res = await commands.softDeleteCourseException('ex-old', '2026-03-10T08:00:00.000Z');
    expect(res.changed).toBe(false);
    expect(res.courseException?.id).toBe('ex-old');
    expect(state.courseExceptions.find((e) => e.id === 'ex-new')?.deletedAt).toBeNull();

    const missingRes = await commands.softDeleteCourseException('ex-missing', '2026-03-10T08:01:00.000Z');
    expect(missingRes.changed).toBe(false);
    expect(missingRes.courseException).toBeUndefined();
    expect(state.courseExceptions.find((e) => e.id === 'ex-new')?.deletedAt).toBeNull();
  });
});
