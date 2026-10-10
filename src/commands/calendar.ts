import { v4 as uuidv4 } from 'uuid';
import type { Course, CourseException, Semester } from '../types';
import {
  calendarRepository,
  type CalendarRepository,
} from '../repositories/calendarRepository';

export interface SaveCourseResult {
  course: Course;
  courses: Course[];
  created: boolean;
}

export interface SaveCourseExceptionResult {
  courseException: CourseException;
  courseExceptions: CourseException[];
  created: boolean;
}

export interface SaveSemesterConfigInput {
  id?: string;
  name: string;
  startDate: string;
  totalWeeks: number;
  isCurrent?: boolean;
  deletedAt?: string | null;
}

export interface SaveSemesterConfigResult {
  semester: Semester;
  semesters: Semester[];
  created: boolean;
}

export interface SoftDeleteCourseResult {
  changed: boolean;
  course?: Course;
  courses?: Course[];
}

export interface SoftDeleteSemesterResult {
  changed: boolean;
  semester?: Semester;
  semesters?: Semester[];
}

export interface SoftDeleteCourseExceptionResult {
  changed: boolean;
  courseException?: CourseException;
  courseExceptions?: CourseException[];
}

export interface CalendarCommands {
  getCurrentSemester: () => Promise<Semester | undefined>;
  saveCourse: (course: Course, nowIso?: string) => Promise<SaveCourseResult>;
  softDeleteCourse: (courseId: string, nowIso?: string) => Promise<SoftDeleteCourseResult>;
  softDeleteSemester: (semesterId: string, nowIso?: string) => Promise<SoftDeleteSemesterResult>;
  saveCourseException: (
    courseException: Omit<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'> &
      Partial<Pick<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'>>,
    nowIso?: string,
  ) => Promise<SaveCourseExceptionResult>;
  softDeleteCourseException: (
    courseExceptionId: string,
    nowIso?: string,
  ) => Promise<SoftDeleteCourseExceptionResult>;
  saveSemesterConfig: (
    input: SaveSemesterConfigInput,
    nowIso?: string,
  ) => Promise<SaveSemesterConfigResult>;
}

const pickCurrentSemester = (semesters: Semester[]): Semester | undefined => {
  const activeSemesters = semesters.filter((semester) => !semester.deletedAt);
  return activeSemesters.find((semester) => semester.isCurrent) ?? activeSemesters[0];
};

const normalizeCourseForSave = (
  course: Course,
  nowIso: string,
  existingCourse?: Course,
): Course => ({
  ...(existingCourse ?? {}),
  ...course,
  createdAt: course.createdAt ?? existingCourse?.createdAt ?? nowIso,
  updatedAt: nowIso,
  // 与 wellness 保存命令同一约定：显式传入 deletedAt（含 null）时按传入值清写，
  // 供“快照恢复”类撤销路径清除软删标记。
  deletedAt: course.deletedAt !== undefined
    ? course.deletedAt
    : existingCourse?.deletedAt ?? null,
});

const normalizeCourseExceptionForSave = (
  courseException: Omit<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'> &
    Partial<Pick<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'>>,
  nowIso: string,
  existingCourseException?: CourseException,
): CourseException => ({
  ...(existingCourseException ?? {}),
  ...courseException,
  createdAt: courseException.createdAt ?? existingCourseException?.createdAt ?? nowIso,
  updatedAt: nowIso,
  deletedAt: courseException.deletedAt ?? existingCourseException?.deletedAt ?? null,
});

export const createCalendarCommands = (
  deps: { calendarRepository?: CalendarRepository } = {},
): CalendarCommands => {
  const repository = deps.calendarRepository ?? calendarRepository;

  const saveCourse = async (
    course: Course,
    nowIso = new Date().toISOString(),
  ): Promise<SaveCourseResult> => {
    const [courses, semesters] = await Promise.all([
      repository.readCourses(),
      repository.readSemesters(),
    ]);
    const existingCourse = courses.find((item) => item.id === course.id);
    const currentSemester = pickCurrentSemester(semesters);
    const normalizedCourse = normalizeCourseForSave(
      {
        ...course,
        semesterId:
          course.semesterId ??
          existingCourse?.semesterId ??
          currentSemester?.id ??
          'default',
      },
      nowIso,
      existingCourse,
    );

    const created = !existingCourse;
    const nextCourses = existingCourse
      ? courses.map((item) => (item.id === normalizedCourse.id ? normalizedCourse : item))
      : [...courses, normalizedCourse];

    await repository.writeCourses(nextCourses);

    return {
      course: normalizedCourse,
      courses: nextCourses,
      created,
    };
  };

  const softDeleteCourse = async (
    courseId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteCourseResult> => {
    const courses = await repository.readCourses();
    let changed = false;
    let updatedCourse: Course | undefined;

    const nextCourses = courses.map((course) => {
      if (course.id !== courseId) {
        return course;
      }

      updatedCourse = course.deletedAt
        ? course
        : {
            ...course,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
      changed = !course.deletedAt;
      return updatedCourse;
    });

    if (changed) {
      await repository.writeCourses(nextCourses);
    }

    return {
      changed,
      course: updatedCourse,
      courses: changed ? nextCourses : courses,
    };
  };

  const saveCourseException = async (
    courseException: Omit<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'> &
      Partial<Pick<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'>>,
    nowIso = new Date().toISOString(),
  ): Promise<SaveCourseExceptionResult> => {
    const courseExceptions = await repository.readCourseExceptions();
    const existingCourseException = courseExceptions.find(
      (item) => item.id === courseException.id,
    );
    const normalizedCourseException = normalizeCourseExceptionForSave(
      courseException,
      nowIso,
      existingCourseException,
    );
    const created = !existingCourseException;
    const nextCourseExceptions = existingCourseException
      ? courseExceptions.map((item) =>
          item.id === normalizedCourseException.id ? normalizedCourseException : item,
        )
      : [...courseExceptions, normalizedCourseException];

    await repository.writeCourseExceptions(nextCourseExceptions);

    return {
      courseException: normalizedCourseException,
      courseExceptions: nextCourseExceptions,
      created,
    };
  };

  const softDeleteCourseException = async (
    courseExceptionId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteCourseExceptionResult> => {
    const courseExceptions = await repository.readCourseExceptions();
    let changed = false;
    let updatedCourseException: CourseException | undefined;

    const nextCourseExceptions = courseExceptions.map((courseException) => {
      if (courseException.id !== courseExceptionId) {
        return courseException;
      }

      updatedCourseException = courseException.deletedAt
        ? courseException
        : {
            ...courseException,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
      changed = !courseException.deletedAt;
      return updatedCourseException;
    });

    if (changed) {
      await repository.writeCourseExceptions(nextCourseExceptions);
    }

    return {
      changed,
      courseException: updatedCourseException,
      courseExceptions: changed ? nextCourseExceptions : courseExceptions,
    };
  };

  const saveSemesterConfig = async (
    input: SaveSemesterConfigInput,
    nowIso = new Date().toISOString(),
  ): Promise<SaveSemesterConfigResult> => {
    const semesters = await repository.readSemesters();
    const targetId = input.id ?? uuidv4();
    const existingSemester = semesters.find((semester) => semester.id === targetId);
    const shouldBeCurrent = input.isCurrent ?? true;
    const normalizedSemester: Semester = {
      ...(existingSemester ?? {}),
      id: targetId,
      name: input.name,
      startDate: input.startDate,
      totalWeeks: input.totalWeeks,
      isCurrent: shouldBeCurrent,
      createdAt: existingSemester?.createdAt ?? nowIso,
      updatedAt: nowIso,
      // 与 wellness 保存命令同一约定：显式传入 deletedAt（含 null）时按传入值清写。
      deletedAt: input.deletedAt !== undefined
        ? input.deletedAt
        : existingSemester?.deletedAt ?? null,
    };

    const nextSemesters = semesters.map((semester) => {
      if (semester.id === targetId) {
        return normalizedSemester;
      }

      if (shouldBeCurrent && semester.isCurrent) {
        return {
          ...semester,
          isCurrent: false,
          updatedAt: nowIso,
        };
      }

      return semester;
    });

    if (!existingSemester) {
      if (shouldBeCurrent) {
        for (let index = 0; index < nextSemesters.length; index += 1) {
          const semester = nextSemesters[index];
          if (!semester.isCurrent) {
            continue;
          }

          nextSemesters[index] = {
            ...semester,
            isCurrent: false,
            updatedAt: nowIso,
          };
        }
      }
      nextSemesters.push(normalizedSemester);
    }

    await repository.writeSemesters(nextSemesters);

    return {
      semester: normalizedSemester,
      semesters: nextSemesters,
      created: !existingSemester,
    };
  };

  const softDeleteSemester = async (
    semesterId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteSemesterResult> => {
    const semesters = await repository.readSemesters();
    let changed = false;
    let updatedSemester: Semester | undefined;

    const nextSemesters = semesters.map((semester) => {
      if (semester.id !== semesterId || semester.deletedAt) {
        return semester;
      }

      changed = true;
      updatedSemester = {
        ...semester,
        isCurrent: false,
        updatedAt: nowIso,
        deletedAt: nowIso,
      };
      return updatedSemester;
    });

    if (changed) {
      await repository.writeSemesters(nextSemesters);
    }

    return {
      changed,
      semester: updatedSemester,
      semesters: changed ? nextSemesters : semesters,
    };
  };

  return {
    getCurrentSemester: async () => {
      const semesters = await repository.readSemesters();
      return pickCurrentSemester(semesters);
    },
    saveCourse,
    softDeleteCourse,
    softDeleteSemester,
    saveCourseException,
    softDeleteCourseException,
    saveSemesterConfig,
  };
};

const defaultCalendarCommands = createCalendarCommands();

export const getCurrentSemester = defaultCalendarCommands.getCurrentSemester;
export const saveCourse = defaultCalendarCommands.saveCourse;
export const softDeleteCourse = defaultCalendarCommands.softDeleteCourse;
export const softDeleteSemester = defaultCalendarCommands.softDeleteSemester;
export const saveCourseException = defaultCalendarCommands.saveCourseException;
export const softDeleteCourseException =
  defaultCalendarCommands.softDeleteCourseException;
export const saveSemesterConfig = defaultCalendarCommands.saveSemesterConfig;
