import { v4 as uuidv4 } from 'uuid';
import type { Course, CourseException, Semester } from '../types';
import {
  calendarRepository,
  type CalendarRepository,
} from '../repositories/calendarRepository';
import { appRepository } from '../repositories/appRepository';
import { isValidCalendarDate } from '../utils/logicalDate';
import { doSemesterDateRangesOverlap, getSemesterDateRange } from '../shared/courseVisibility';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { enqueueCollectionOp } from '../utils/commandQueue';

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
  startOfWeek?: 0 | 1;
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

export interface SetCurrentSemesterResult {
  changed: boolean;
  semester?: Semester;
  semesters: Semester[];
}

export interface SoftDeleteCourseExceptionResult {
  changed: boolean;
  courseException?: CourseException;
  courseExceptions?: CourseException[];
}

export interface PatchCourseResult {
  changed: boolean;
  course?: Course;
  courses: Course[];
}

export interface CalendarCommands {
  getCurrentSemester: () => Promise<Semester | undefined>;
  saveCourse: (course: Course, nowIso?: string, options?: { rejectIfDeleted?: boolean }) => Promise<SaveCourseResult>;
  patchCourse: (
    courseId: string,
    updater: (course: Course) => Course | null,
    nowIso?: string,
  ) => Promise<PatchCourseResult>;
  softDeleteCourse: (courseId: string, nowIso?: string) => Promise<SoftDeleteCourseResult>;
  softDeleteSemester: (semesterId: string, nowIso?: string) => Promise<SoftDeleteSemesterResult>;
  setCurrentSemester: (semesterId: string, nowIso?: string) => Promise<SetCurrentSemesterResult>;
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

const sortSemestersNewestFirst = (semesters: readonly Semester[]): Semester[] =>
  [...semesters].sort((left, right) => {
    const leftValid = isValidCalendarDate(left.startDate);
    const rightValid = isValidCalendarDate(right.startDate);
    if (leftValid !== rightValid) {
      return rightValid ? 1 : -1;
    }
    const dateCmp = String(right.startDate ?? '').localeCompare(String(left.startDate ?? ''));
    if (dateCmp !== 0) return dateCmp;
    return String(right.updatedAt ?? '').localeCompare(String(left.updatedAt ?? ''));
  });

const pickCurrentSemester = (semesters: Semester[]): Semester | undefined => {
  const activeSemesters = semesters.filter((semester) => !semester.deletedAt);
  if (activeSemesters.length === 0) {
    return undefined;
  }
  const currentSemesters = activeSemesters.filter((semester) => semester.isCurrent);
  const pool = currentSemesters.length > 0 ? currentSemesters : activeSemesters;
  return sortSemestersNewestFirst(pool)[0];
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

const getExceptionSlotKey = (
  item?: Pick<CourseException, 'originalStartTime'>,
): string => (typeof item?.originalStartTime === 'string' ? item.originalStartTime.trim() : '');

const normalizeCourseExceptionForSave = (
  courseException: Omit<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'> &
    Partial<Pick<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'>>,
  nowIso: string,
  existingCourseException?: CourseException,
): CourseException => {
  const normalized: CourseException = {
    ...courseException,
    id: courseException.id || existingCourseException?.id || uuidv4(),
    createdAt: courseException.createdAt ?? existingCourseException?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: courseException.deletedAt !== undefined
      ? courseException.deletedAt
      : existingCourseException?.deletedAt ?? null,
  };
  if (typeof normalized.originalStartTime === 'string') {
    const trimmed = normalized.originalStartTime.trim();
    if (trimmed) {
      normalized.originalStartTime = trimmed;
    } else {
      delete normalized.originalStartTime;
    }
  }
  if (typeof normalized.newDate === 'string') {
    const trimmed = normalized.newDate.trim();
    if (trimmed) {
      normalized.newDate = trimmed;
    } else {
      delete normalized.newDate;
    }
  }
  return normalized;
};

export const createCalendarCommands = (
  deps: { calendarRepository?: CalendarRepository } = {},
): CalendarCommands => {
  const repository = deps.calendarRepository ?? calendarRepository;

  const saveCourse = (
    course: Course,
    nowIso = new Date().toISOString(),
    options?: { rejectIfDeleted?: boolean },
  ): Promise<SaveCourseResult> => enqueueCollectionOp('courses', async () => {
    const trimmedName = course.name.trim();
    if (!trimmedName) {
      throw new Error('课程名称不能为空');
    }
    if (!Array.isArray(course.schedule)) {
      throw new Error('课程安排格式无效');
    }
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const [courses, semesters] = await Promise.all([
      repository.readCourses(),
      repository.readSemesters(),
    ]);
    const existingCourse = courses.find((item) => item.id === course.id);
    if (options?.rejectIfDeleted && existingCourse?.deletedAt) {
      throw new Error('该课程已被删除');
    }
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
  });

  const patchCourse = (
    courseId: string,
    updater: (course: Course) => Course | null,
    nowIso = new Date().toISOString(),
  ): Promise<PatchCourseResult> => enqueueCollectionOp('courses', async () => {
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const courses = await repository.readCourses();
    const existingCourse = courses.find((item) => item.id === courseId && !item.deletedAt);
    if (!existingCourse) {
      return { changed: false, courses };
    }
    const nextCourse = updater(existingCourse);
    if (!nextCourse || nextCourse === existingCourse) {
      return { changed: false, course: existingCourse, courses };
    }
    const patched = normalizeCourseForSave(
      { ...nextCourse, id: existingCourse.id },
      nowIso,
      existingCourse,
    );
    const nextCourses = courses.map((item) => (item.id === courseId ? patched : item));
    await repository.writeCourses(nextCourses);
    return {
      changed: true,
      course: patched,
      courses: nextCourses,
    };
  });

  const softDeleteCourse = (
    courseId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteCourseResult> => enqueueCollectionOp('courses', async () => {
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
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
  });

  const isSingleSlotExceptionType = (type: CourseException['type']) =>
    type === 'cancel' || type === 'note' || type === 'modify';

  const saveCourseException = (
    courseException: Omit<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'> &
      Partial<Pick<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'>>,
    nowIso = new Date().toISOString(),
  ): Promise<SaveCourseExceptionResult> => enqueueCollectionOp('courseExceptions', async () => {
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const courseExceptions = await repository.readCourseExceptions();
    const byId = courseExceptions.find(
      (item) => item.id === courseException.id,
    );
    const targetSlotKey = getExceptionSlotKey({
      originalStartTime: courseException.originalStartTime !== undefined
        ? courseException.originalStartTime
        : byId?.originalStartTime,
    });
    const sameSlotActive = isSingleSlotExceptionType(courseException.type) && !courseException.deletedAt
      ? courseExceptions.filter(
          (item) =>
            !item.deletedAt
            && item.courseId === courseException.courseId
            && item.originalDate === courseException.originalDate
            && item.type === courseException.type
            && getExceptionSlotKey(item) === targetSlotKey,
        )
      : [];
    const existingCourseException = byId ?? sameSlotActive[0];
    const resolvedId = existingCourseException?.id ?? courseException.id;
    const normalizedCourseException = normalizeCourseExceptionForSave(
      {
        ...courseException,
        id: resolvedId,
      },
      nowIso,
      existingCourseException,
    );
    const created = !existingCourseException;
    const duplicateSlotIds = new Set(
      normalizedCourseException.deletedAt == null
        ? sameSlotActive
            .filter((item) => item.id !== normalizedCourseException.id)
            .map((item) => item.id)
        : [],
    );
    const conflictingSchedulingType: CourseException['type'] | null =
      normalizedCourseException.deletedAt == null
      && (normalizedCourseException.type === 'cancel' || normalizedCourseException.type === 'modify')
        ? (normalizedCourseException.type === 'cancel' ? 'modify' : 'cancel')
        : null;
    const conflictingSchedulingIds = new Set(
      conflictingSchedulingType
        ? courseExceptions
            .filter(
              (item) =>
                item.id !== normalizedCourseException.id
                && !item.deletedAt
                && item.courseId === normalizedCourseException.courseId
                && item.originalDate === normalizedCourseException.originalDate
                && item.type === conflictingSchedulingType
                && getExceptionSlotKey(item) === targetSlotKey,
            )
            .map((item) => item.id)
        : [],
    );
    const softDeleteIds = new Set([...duplicateSlotIds, ...conflictingSchedulingIds]);
    const mappedCourseExceptions = courseExceptions.map((item) => {
      if (item.id === normalizedCourseException.id) {
        return normalizedCourseException;
      }
      if (softDeleteIds.has(item.id)) {
        return {
          ...item,
          updatedAt: nowIso,
          deletedAt: nowIso,
        };
      }
      return item;
    });
    const nextCourseExceptions = existingCourseException
      ? mappedCourseExceptions
      : [...mappedCourseExceptions, normalizedCourseException];

    await repository.writeCourseExceptions(nextCourseExceptions);

    return {
      courseException: normalizedCourseException,
      courseExceptions: nextCourseExceptions,
      created,
    };
  });

  const softDeleteCourseException = (
    courseExceptionId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteCourseExceptionResult> => enqueueCollectionOp('courseExceptions', async () => {
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const courseExceptions = await repository.readCourseExceptions();
    const target = courseExceptions.find((item) => item.id === courseExceptionId);
    const targetSlotKey = getExceptionSlotKey(target);
    const shouldDedupeSlot = Boolean(
      target && isSingleSlotExceptionType(target.type),
    );
    let changed = false;
    let updatedCourseException: CourseException | undefined;

    const nextCourseExceptions = courseExceptions.map((courseException) => {
      const isTarget = courseException.id === courseExceptionId;
      const isDuplicateActiveSlot = Boolean(
        shouldDedupeSlot
        && target
        && !courseException.deletedAt
        && courseException.courseId === target.courseId
        && courseException.originalDate === target.originalDate
        && courseException.type === target.type
        && getExceptionSlotKey(courseException) === targetSlotKey,
      );
      if (!isTarget && !isDuplicateActiveSlot) {
        return courseException;
      }

      if (courseException.deletedAt) {
        if (isTarget) {
          updatedCourseException = courseException;
        }
        return courseException;
      }

      const deleted = {
        ...courseException,
        updatedAt: nowIso,
        deletedAt: nowIso,
      };
      if (isTarget) {
        updatedCourseException = deleted;
      }
      changed = true;
      return deleted;
    });

    if (changed) {
      await repository.writeCourseExceptions(nextCourseExceptions);
    }

    return {
      changed,
      courseException: updatedCourseException,
      courseExceptions: changed ? nextCourseExceptions : courseExceptions,
    };
  });

  const saveSemesterConfig = (
    input: SaveSemesterConfigInput,
    nowIso = new Date().toISOString(),
  ): Promise<SaveSemesterConfigResult> => enqueueCollectionOp('semesters', async () => {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error('学期名称不能为空');
    }
    if (!isValidCalendarDate(input.startDate)) {
      throw new Error('学期开始日期无效（需要 YYYY-MM-DD 有效日期）');
    }
    if (!Number.isInteger(input.totalWeeks) || input.totalWeeks < 1 || input.totalWeeks > 52) {
      throw new Error('学期总周数必须是 1 到 52 之间的整数');
    }
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const semesters = await repository.readSemesters();
    const targetId = input.id ?? uuidv4();
    const existingSemester = semesters.find((semester) => semester.id === targetId);
    const nextDeletedAt = input.deletedAt !== undefined
      ? input.deletedAt
      : existingSemester?.deletedAt ?? null;
    const isSavedActive = nextDeletedAt == null;
    if (isSavedActive) {
      let effectiveStartOfWeek: 0 | 1 = input.startOfWeek === 0 ? 0 : 1;
      if (input.startOfWeek === undefined && !deps.calendarRepository) {
        try {
          const settings = await appRepository.readCollection('settings');
          if (settings?.schedule?.startOfWeek === 0 || settings?.schedule?.startOfWeek === 1) {
            effectiveStartOfWeek = settings.schedule.startOfWeek;
          }
        } catch {
          effectiveStartOfWeek = 1;
        }
      }
      const conflictingSemester = semesters.find(
        (semester) =>
          semester.id !== targetId
          && !semester.deletedAt
          && doSemesterDateRangesOverlap(
            { startDate: input.startDate, totalWeeks: input.totalWeeks },
            semester,
            effectiveStartOfWeek,
          ),
      );
      if (conflictingSemester) {
        const conflictRange = getSemesterDateRange(
          conflictingSemester.startDate,
          conflictingSemester.totalWeeks,
          effectiveStartOfWeek,
        );
        throw new Error(
          `学期时间范围与「${conflictingSemester.name}」${conflictRange ? `（${conflictRange.startDate} 至 ${conflictRange.endDate}）` : ''}重叠，请调整开始日期或总周数`,
        );
      }
    }
    const shouldBeCurrent = isSavedActive && (input.isCurrent ?? true);
    const normalizedSemester: Semester = {
      ...(existingSemester ?? {}),
      id: targetId,
      name: trimmedName,
      startDate: input.startDate,
      totalWeeks: input.totalWeeks,
      isCurrent: shouldBeCurrent,
      createdAt: existingSemester?.createdAt ?? nowIso,
      updatedAt: nowIso,
      // 与 wellness 保存命令同一约定：显式传入 deletedAt（含 null）时按传入值清写。
      deletedAt: nextDeletedAt,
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
  });

  const softDeleteSemester = (
    semesterId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteSemesterResult> => enqueueCollectionOp('semesters', async () => {
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const semesters = await repository.readSemesters();
    let changed = false;
    let deletedWasCurrent = false;
    let updatedSemester: Semester | undefined;

    let nextSemesters = semesters.map((semester) => {
      if (semester.id !== semesterId || semester.deletedAt) {
        return semester;
      }

      changed = true;
      deletedWasCurrent = Boolean(semester.isCurrent);
      updatedSemester = {
        ...semester,
        isCurrent: false,
        updatedAt: nowIso,
        deletedAt: nowIso,
      };
      return updatedSemester;
    });

    if (changed && deletedWasCurrent) {
      const remainingActive = nextSemesters.filter((semester) => !semester.deletedAt);
      const hasRemainingCurrent = remainingActive.some((semester) => semester.isCurrent);
      if (!hasRemainingCurrent && remainingActive.length > 0) {
        const promoted = sortSemestersNewestFirst(remainingActive)[0];
        if (promoted) {
          nextSemesters = nextSemesters.map((semester) =>
            semester.id === promoted.id
              ? {
                  ...semester,
                  isCurrent: true,
                  updatedAt: nowIso,
                }
              : semester,
          );
        }
      }
    }

    if (changed) {
      await repository.writeSemesters(nextSemesters);
    }

    return {
      changed,
      semester: updatedSemester,
      semesters: changed ? nextSemesters : semesters,
    };
  });

  const setCurrentSemester = (
    semesterId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SetCurrentSemesterResult> => enqueueCollectionOp('semesters', async () => {
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const semesters = await repository.readSemesters();
    const target = semesters.find((semester) => semester.id === semesterId && !semester.deletedAt);
    if (!target) {
      return { changed: false, semesters };
    }
    const hasOtherCurrent = semesters.some((semester) => semester.id !== semesterId && semester.isCurrent);
    if (target.isCurrent && !hasOtherCurrent) {
      return { changed: false, semester: target, semesters };
    }

    let updatedTarget: Semester = target;
    const nextSemesters = semesters.map((semester) => {
      if (semester.id === semesterId) {
        updatedTarget = {
          ...semester,
          isCurrent: true,
          updatedAt: nowIso,
        };
        return updatedTarget;
      }
      if (semester.isCurrent) {
        return {
          ...semester,
          isCurrent: false,
          updatedAt: nowIso,
        };
      }
      return semester;
    });

    await repository.writeSemesters(nextSemesters);
    return {
      changed: true,
      semester: updatedTarget,
      semesters: nextSemesters,
    };
  });

  return {
    getCurrentSemester: async () => {
      const semesters = await repository.readSemesters();
      return pickCurrentSemester(semesters);
    },
    saveCourse,
    patchCourse,
    softDeleteCourse,
    softDeleteSemester,
    setCurrentSemester,
    saveCourseException,
    softDeleteCourseException,
    saveSemesterConfig,
  };
};

const defaultCalendarCommands = createCalendarCommands();

export const getCurrentSemester = defaultCalendarCommands.getCurrentSemester;
export const saveCourse = defaultCalendarCommands.saveCourse;
export const patchCourse = defaultCalendarCommands.patchCourse;
export const softDeleteCourse = defaultCalendarCommands.softDeleteCourse;
export const softDeleteSemester = defaultCalendarCommands.softDeleteSemester;
export const setCurrentSemester = defaultCalendarCommands.setCurrentSemester;
export const saveCourseException = defaultCalendarCommands.saveCourseException;
export const softDeleteCourseException =
  defaultCalendarCommands.softDeleteCourseException;
export const saveSemesterConfig = defaultCalendarCommands.saveSemesterConfig;
