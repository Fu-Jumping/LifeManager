import { v4 as uuidv4 } from 'uuid';
import type { Course, CourseException, DBData, Semester } from '../types';
import {
  calendarRepository,
  type CalendarRepository,
} from '../repositories/calendarRepository';
import { appRepository } from '../repositories/appRepository';
import { isValidCalendarDate, parseHourMinute } from '../utils/logicalDate';
import { doSemesterDateRangesOverlap, getSemesterDateRange } from '../shared/courseVisibility';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { isDBGenerationConflictError } from '../services/db';
import { enqueueCollectionOp, enqueueCollectionOps } from '../utils/commandQueue';
import {
  hasCourseScheduleMigrationCandidate,
  planCourseExceptionReconciliation,
} from '../pages/Calendar/utils';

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
  updateCourseWithExceptionReconciliation: (
    course: Course,
    nowIso?: string,
    options?: {
      rejectIfDeleted?: boolean;
      fallbackSemesters?: Semester[];
      currentSemester?: Semester | null;
    },
  ) => Promise<SaveCourseResult>;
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

  const validateCourseScheduleSlots = (schedule: Course['schedule']): void => {
    if (!Array.isArray(schedule)) {
      throw new Error('课程安排格式无效');
    }
    for (const slot of schedule) {
      if (!slot || typeof slot !== 'object' || Array.isArray(slot)) {
        throw new Error('课程安排条目格式无效');
      }
      if (
        typeof slot.dayOfWeek !== 'number'
        || !Number.isInteger(slot.dayOfWeek)
        || slot.dayOfWeek < 1
        || slot.dayOfWeek > 7
      ) {
        throw new Error('课程星期必须为 1–7 的整数');
      }
      const startParsed = parseHourMinute(slot.startTime, { allow24: false });
      const endParsed = parseHourMinute(slot.endTime, { allow24: true });
      if (!startParsed || !endParsed || endParsed.totalMinutes <= startParsed.totalMinutes) {
        throw new Error('课程起止时间无效');
      }
      if (
        typeof slot.startWeek !== 'number'
        || !Number.isInteger(slot.startWeek)
        || slot.startWeek < 1
        || typeof slot.endWeek !== 'number'
        || !Number.isInteger(slot.endWeek)
        || slot.endWeek < slot.startWeek
      ) {
        throw new Error('课程周次范围无效');
      }
      if (slot.weekType !== 'all' && slot.weekType !== 'odd' && slot.weekType !== 'even') {
        throw new Error('课程单双周类型无效');
      }
    }
  };

  const saveCourse = (
    course: Course,
    nowIso = new Date().toISOString(),
    options?: { rejectIfDeleted?: boolean },
  ): Promise<SaveCourseResult> => enqueueCollectionOp('courses', async () => {
    if (typeof course?.name !== 'string') {
      throw new Error('课程名称必须为字符串');
    }
    const trimmedName = course.name.trim();
    if (!trimmedName) {
      throw new Error('课程名称不能为空');
    }
    validateCourseScheduleSlots(course.schedule);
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
    const resolvedSemesterId =
      course.semesterId ??
      existingCourse?.semesterId ??
      currentSemester?.id ??
      'default';
    if (
      !course.deletedAt
      && resolvedSemesterId
      && resolvedSemesterId !== 'default'
      && semesters.some((semester) => semester.id === resolvedSemesterId && Boolean(semester.deletedAt))
    ) {
      throw new Error('所属学期已被删除，请重新选择有效学期');
    }
    const normalizedCourse = normalizeCourseForSave(
      {
        ...course,
        name: trimmedName,
        semesterId: resolvedSemesterId,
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
  ): Promise<SoftDeleteCourseResult> => enqueueCollectionOps(['courseExceptions', 'courses'], async () => {
    const canUseAtomicWrite =
      !deps.calendarRepository
      && typeof appRepository.readSnapshot === 'function'
      && typeof appRepository.writeCollections === 'function'
      && typeof window !== 'undefined'
      && typeof window.electronAPI?.dbWrite === 'function';

    const computeDelete = (courses: Course[], courseExceptions: CourseException[]) => {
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

      let exceptionsChanged = false;
      const nextCourseExceptions = changed
        ? courseExceptions.map((exception) => {
            if (exception.deletedAt || exception.courseId !== courseId) {
              return exception;
            }
            exceptionsChanged = true;
            return {
              ...exception,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
          })
        : courseExceptions;

      return {
        changed,
        updatedCourse,
        nextCourses,
        exceptionsChanged,
        nextCourseExceptions,
      };
    };

    if (canUseAtomicWrite) {
      for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
        invalidateRawDbSnapshot();
        const [snapshot, genSnap] = await Promise.all([
          appRepository.readSnapshot(),
          window.electronAPI?.dbGetGenerations?.(),
        ]);
        const courses = Array.isArray(snapshot.courses) ? snapshot.courses : [];
        const courseExceptions = Array.isArray(snapshot.courseExceptions) ? snapshot.courseExceptions : [];
        const result = computeDelete(courses, courseExceptions);
        if (!result.changed) {
          return {
            changed: false,
            course: result.updatedCourse,
            courses,
          };
        }
        const patch: Partial<DBData> = {
          courses: result.nextCourses,
          ...(result.exceptionsChanged ? { courseExceptions: result.nextCourseExceptions } : {}),
        };
        const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
        for (const key of ['courses', 'courseExceptions'] as const) {
          const gen = genSnap?.collectionGenerations?.[key];
          if (typeof gen === 'number') {
            expectedGenerations[key] = gen;
          }
        }
        try {
          await appRepository.writeCollections!(patch, {
            ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
            conflictMode: 'reject',
          });
          return {
            changed: true,
            course: result.updatedCourse,
            courses: result.nextCourses,
          };
        } catch (error) {
          if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS) {
            continue;
          }
          throw error;
        }
      }
      throw new Error('删除课程与调课记录并发冲突重试失败');
    }

    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const [courses, courseExceptions] = await Promise.all([
      repository.readCourses(),
      repository.readCourseExceptions(),
    ]);
    const result = computeDelete(courses, courseExceptions);
    if (result.changed) {
      await repository.writeCourses(result.nextCourses);
      if (result.exceptionsChanged) {
        try {
          await repository.writeCourseExceptions(result.nextCourseExceptions);
        } catch (error) {
          await repository.writeCourses(courses).catch(() => undefined);
          throw error;
        }
      }
    }

    return {
      changed: result.changed,
      course: result.updatedCourse,
      courses: result.changed ? result.nextCourses : courses,
    };
  });

  const isSingleSlotExceptionType = (type: CourseException['type']) =>
    type === 'cancel' || type === 'note' || type === 'modify';

  const applyCourseExceptionUpsertInMemory = (
    courseExceptions: CourseException[],
    courseException: Omit<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'> &
      Partial<Pick<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'>>,
    nowIso: string,
  ): {
    courseException: CourseException;
    courseExceptions: CourseException[];
    created: boolean;
  } => {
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
    return {
      courseException: normalizedCourseException,
      courseExceptions: nextCourseExceptions,
      created,
    };
  };

  const MAX_CONFLICT_ATTEMPTS = 3;

  const reconcileCourseWithExceptions = (params: {
    courses: Course[];
    courseExceptions: CourseException[];
    semesters: Semester[];
    startOfWeek: 0 | 1;
    course: Course;
    nowIso: string;
    rejectIfDeleted?: boolean;
    fallbackSemesters?: Semester[];
    currentSemester?: Semester | null;
  }) => {
    const {
      courses,
      courseExceptions,
      semesters,
      startOfWeek,
      course,
      nowIso,
      rejectIfDeleted,
      fallbackSemesters,
      currentSemester: currentSemesterHint,
    } = params;
    const existingCourse = courses.find((item) => item.id === course.id);
    if (rejectIfDeleted && existingCourse?.deletedAt) {
      throw new Error('该课程已被删除');
    }
    const pickedSemester = pickCurrentSemester(semesters);
    const resolvedSemesterId =
      course.semesterId
      ?? existingCourse?.semesterId
      ?? pickedSemester?.id
      ?? 'default';
    if (
      !course.deletedAt
      && resolvedSemesterId
      && resolvedSemesterId !== 'default'
      && semesters.some((semester) => semester.id === resolvedSemesterId && Boolean(semester.deletedAt))
    ) {
      throw new Error('所属学期已被删除，请重新选择有效学期');
    }
    const normalizedCourse = normalizeCourseForSave(
      {
        ...course,
        name: course.name.trim(),
        semesterId: resolvedSemesterId,
      },
      nowIso,
      existingCourse,
    );
    const created = !existingCourse;
    const nextCourses = existingCourse
      ? courses.map((item) => (item.id === normalizedCourse.id ? normalizedCourse : item))
      : [...courses, normalizedCourse];

    let nextCourseExceptions = courseExceptions;
    let exceptionsChanged = false;
    const oldSchedules = existingCourse?.schedule ?? [];
    if (
      existingCourse
      && hasCourseScheduleMigrationCandidate(oldSchedules, normalizedCourse.schedule)
      && courseExceptions.some((item) => !item.deletedAt && item.courseId === normalizedCourse.id)
    ) {
      const loadedSemesters = semesters.length > 0
        ? semesters
        : (fallbackSemesters && fallbackSemesters.length > 0
          ? fallbackSemesters
          : (currentSemesterHint ? [currentSemesterHint] : []));
      const effectiveCurrent = currentSemesterHint ?? pickedSemester;
      const applicableSemester = effectiveCurrent
        && !effectiveCurrent.deletedAt
        && (
          !normalizedCourse.semesterId
          || normalizedCourse.semesterId === 'default'
          || normalizedCourse.semesterId === effectiveCurrent.id
        )
        ? effectiveCurrent
        : undefined;
      const { updates, deleteIds } = planCourseExceptionReconciliation({
        courseId: normalizedCourse.id,
        oldSchedules,
        newSchedules: normalizedCourse.schedule,
        courseExceptions,
        semester: applicableSemester,
        semesters: loadedSemesters,
        courseSemesterId: normalizedCourse.semesterId,
        startOfWeek,
      });
      if (updates.length > 0 || deleteIds.length > 0) {
        let working = courseExceptions;
        for (const updatedException of updates) {
          working = applyCourseExceptionUpsertInMemory(working, updatedException, nowIso).courseExceptions;
        }
        if (deleteIds.length > 0) {
          const deleteSet = new Set(deleteIds);
          working = working.map((item) => (
            deleteSet.has(item.id) && !item.deletedAt
              ? { ...item, updatedAt: nowIso, deletedAt: nowIso }
              : item
          ));
        }
        nextCourseExceptions = working;
        exceptionsChanged = true;
      }
    }

    return {
      normalizedCourse,
      nextCourses,
      created,
      nextCourseExceptions,
      exceptionsChanged,
    };
  };

  // LM-024: 跨集合原子更新课程与调休/调课记录，杜绝先改课程后写调休失败造成课表错位，也不静默吞错
  const updateCourseWithExceptionReconciliation: CalendarCommands['updateCourseWithExceptionReconciliation'] = (
    course,
    nowIso = new Date().toISOString(),
    options,
  ) => enqueueCollectionOps(['courses', 'courseExceptions'], async () => {
    if (typeof course?.name !== 'string') {
      throw new Error('课程名称必须为字符串');
    }
    const trimmedName = course.name.trim();
    if (!trimmedName) {
      throw new Error('课程名称不能为空');
    }
    validateCourseScheduleSlots(course.schedule);

    const canUseAtomicWrite =
      !deps.calendarRepository
      && typeof appRepository.readSnapshot === 'function'
      && typeof appRepository.writeCollections === 'function'
      && typeof window !== 'undefined'
      && typeof window.electronAPI?.dbWrite === 'function';

    if (canUseAtomicWrite) {
      for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
        invalidateRawDbSnapshot();
        const [snapshot, genSnap] = await Promise.all([
          appRepository.readSnapshot(),
          window.electronAPI?.dbGetGenerations?.(),
        ]);
        const courses = Array.isArray(snapshot.courses) ? snapshot.courses : [];
        const courseExceptions = Array.isArray(snapshot.courseExceptions) ? snapshot.courseExceptions : [];
        const semesters = Array.isArray(snapshot.semesters) ? snapshot.semesters : [];
        const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;

        const reconciled = reconcileCourseWithExceptions({
          courses,
          courseExceptions,
          semesters,
          startOfWeek,
          course,
          nowIso,
          rejectIfDeleted: options?.rejectIfDeleted,
          fallbackSemesters: options?.fallbackSemesters,
          currentSemester: options?.currentSemester,
        });

        const patch: Partial<DBData> = {
          courses: reconciled.nextCourses,
          ...(reconciled.exceptionsChanged
            ? { courseExceptions: reconciled.nextCourseExceptions }
            : {}),
        };
        const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
        for (const key of ['courses', 'courseExceptions'] as const) {
          const gen = genSnap?.collectionGenerations?.[key];
          if (typeof gen === 'number') {
            expectedGenerations[key] = gen;
          }
        }

        try {
          await appRepository.writeCollections!(patch, {
            ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
            conflictMode: 'reject',
          });
          return {
            course: reconciled.normalizedCourse,
            courses: reconciled.nextCourses,
            created: reconciled.created,
          };
        } catch (error) {
          if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS) {
            continue;
          }
          throw error;
        }
      }
      throw new Error('课程与调休记录并发冲突重试失败');
    }

    // 降级路径（注入自定义 calendarRepository 或无原子写接口）：写调休失败时回滚课程
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const [courses, courseExceptions, semesters, settings] = await Promise.all([
      repository.readCourses(),
      repository.readCourseExceptions(),
      repository.readSemesters(),
      !deps.calendarRepository ? appRepository.readCollection('settings') : Promise.resolve(undefined),
    ]);
    const startOfWeek: 0 | 1 = settings?.schedule?.startOfWeek === 0 ? 0 : 1;
    const reconciled = reconcileCourseWithExceptions({
      courses,
      courseExceptions,
      semesters,
      startOfWeek,
      course,
      nowIso,
      rejectIfDeleted: options?.rejectIfDeleted,
      fallbackSemesters: options?.fallbackSemesters,
      currentSemester: options?.currentSemester,
    });

    await repository.writeCourses(reconciled.nextCourses);
    if (reconciled.exceptionsChanged) {
      try {
        await repository.writeCourseExceptions(reconciled.nextCourseExceptions);
      } catch (error) {
        await repository.writeCourses(courses).catch(() => undefined);
        throw error;
      }
    }

    return {
      course: reconciled.normalizedCourse,
      courses: reconciled.nextCourses,
      created: reconciled.created,
    };
  });

  const saveCourseException = (
    courseException: Omit<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'> &
      Partial<Pick<CourseException, 'createdAt' | 'updatedAt' | 'deletedAt'>>,
    nowIso = new Date().toISOString(),
  ): Promise<SaveCourseExceptionResult> => enqueueCollectionOps(['courseExceptions', 'courses'], async () => {
    if (!isValidCalendarDate(courseException.originalDate)) {
      throw new Error('调课原日期格式无效');
    }
    if (courseException.newDate && !isValidCalendarDate(courseException.newDate)) {
      throw new Error('调课目标日期格式无效');
    }
    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const [courseExceptions, courses] = await Promise.all([
      repository.readCourseExceptions(),
      !courseException.deletedAt ? repository.readCourses() : Promise.resolve([] as Course[]),
    ]);
    if (
      !courseException.deletedAt
      && courses.some((item) => item.id === courseException.courseId && Boolean(item.deletedAt))
    ) {
      throw new Error('该课程已被删除，无法添加调课或备注记录');
    }
    const result = applyCourseExceptionUpsertInMemory(courseExceptions, courseException, nowIso);
    await repository.writeCourseExceptions(result.courseExceptions);
    return result;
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
    if (!target || target.deletedAt) {
      return {
        changed: false,
        courseException: target,
        courseExceptions,
      };
    }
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
  ): Promise<SoftDeleteSemesterResult> => enqueueCollectionOps(['courseExceptions', 'courses', 'semesters'], async () => {
    const canUseAtomicWrite =
      !deps.calendarRepository
      && typeof appRepository.readSnapshot === 'function'
      && typeof appRepository.writeCollections === 'function'
      && typeof window !== 'undefined'
      && typeof window.electronAPI?.dbWrite === 'function';

    const computeDelete = (
      semesters: Semester[],
      courses: Course[],
      courseExceptions: CourseException[],
    ) => {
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

      let coursesChanged = false;
      const semesterCourseIds = new Set<string>();
      const nextCourses = changed
        ? courses.map((course) => {
            if (course.semesterId !== semesterId) {
              return course;
            }
            semesterCourseIds.add(course.id);
            if (course.deletedAt) {
              return course;
            }
            coursesChanged = true;
            return {
              ...course,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
          })
        : courses;

      let exceptionsChanged = false;
      const nextCourseExceptions = changed && semesterCourseIds.size > 0
        ? courseExceptions.map((exception) => {
            if (exception.deletedAt || !semesterCourseIds.has(exception.courseId)) {
              return exception;
            }
            exceptionsChanged = true;
            return {
              ...exception,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
          })
        : courseExceptions;

      return {
        changed,
        updatedSemester,
        nextSemesters,
        coursesChanged,
        nextCourses,
        exceptionsChanged,
        nextCourseExceptions,
      };
    };

    if (canUseAtomicWrite) {
      for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
        invalidateRawDbSnapshot();
        const [snapshot, genSnap] = await Promise.all([
          appRepository.readSnapshot(),
          window.electronAPI?.dbGetGenerations?.(),
        ]);
        const semesters = Array.isArray(snapshot.semesters) ? snapshot.semesters : [];
        const courses = Array.isArray(snapshot.courses) ? snapshot.courses : [];
        const courseExceptions = Array.isArray(snapshot.courseExceptions) ? snapshot.courseExceptions : [];
        const result = computeDelete(semesters, courses, courseExceptions);
        if (!result.changed) {
          return {
            changed: false,
            semester: result.updatedSemester,
            semesters,
          };
        }
        const patch: Partial<DBData> = {
          semesters: result.nextSemesters,
          ...(result.coursesChanged ? { courses: result.nextCourses } : {}),
          ...(result.exceptionsChanged ? { courseExceptions: result.nextCourseExceptions } : {}),
        };
        const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
        for (const key of ['semesters', 'courses', 'courseExceptions'] as const) {
          const gen = genSnap?.collectionGenerations?.[key];
          if (typeof gen === 'number') {
            expectedGenerations[key] = gen;
          }
        }
        try {
          await appRepository.writeCollections!(patch, {
            ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
            conflictMode: 'reject',
          });
          return {
            changed: true,
            semester: result.updatedSemester,
            semesters: result.nextSemesters,
          };
        } catch (error) {
          if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS) {
            continue;
          }
          throw error;
        }
      }
      throw new Error('删除学期与关联课程并发冲突重试失败');
    }

    if (!deps.calendarRepository) {
      invalidateRawDbSnapshot();
    }
    const [semesters, courses, courseExceptions] = await Promise.all([
      repository.readSemesters(),
      repository.readCourses(),
      repository.readCourseExceptions(),
    ]);
    const result = computeDelete(semesters, courses, courseExceptions);

    if (result.changed) {
      await repository.writeSemesters(result.nextSemesters);
      if (result.coursesChanged) {
        try {
          await repository.writeCourses(result.nextCourses);
        } catch (error) {
          await repository.writeSemesters(semesters).catch(() => undefined);
          throw error;
        }
      }
      if (result.exceptionsChanged) {
        try {
          await repository.writeCourseExceptions(result.nextCourseExceptions);
        } catch (error) {
          if (result.coursesChanged) {
            await repository.writeCourses(courses).catch(() => undefined);
          }
          await repository.writeSemesters(semesters).catch(() => undefined);
          throw error;
        }
      }
    }

    return {
      changed: result.changed,
      semester: result.updatedSemester,
      semesters: result.changed ? result.nextSemesters : semesters,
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
    updateCourseWithExceptionReconciliation,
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
export const updateCourseWithExceptionReconciliation =
  defaultCalendarCommands.updateCourseWithExceptionReconciliation;
export const patchCourse = defaultCalendarCommands.patchCourse;
export const softDeleteCourse = defaultCalendarCommands.softDeleteCourse;
export const softDeleteSemester = defaultCalendarCommands.softDeleteSemester;
export const setCurrentSemester = defaultCalendarCommands.setCurrentSemester;
export const saveCourseException = defaultCalendarCommands.saveCourseException;
export const softDeleteCourseException =
  defaultCalendarCommands.softDeleteCourseException;
export const saveSemesterConfig = defaultCalendarCommands.saveSemesterConfig;
