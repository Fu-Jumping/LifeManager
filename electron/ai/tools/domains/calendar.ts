import {
  doSemesterDateRangesOverlap,
  isCourseVisibleInSemester,
} from '../../../../src/shared/courseVisibility';
import { COURSE_EXCEPTION_ACTION_LABELS } from '../../../../src/shared/ai/userFacingCopy';
import { selectActiveSemesterForRead } from '../sharedCourseSchedule';
import {
  isCountdownAllDay,
  normalizeAllDayTargetDate,
} from '../../../../src/services/countdownMetrics';
import type {
  Countdown,
  Course,
  CourseException,
  CourseSchedule,
  Semester,
} from '../../../../src/types';
import { containsSensitiveCredential } from '../../memory/memoryGuards';
import {
  blockedOutcome,
  buildObjectSchema,
  isNonEmptyString,
  isPlainRecord,
  isValidIsoDate,
  normalizeClockTime,
  toMinutesOfDay,
  VALID_COURSE_EXCEPTION_TYPES,
  VALID_COURSE_WEEK_TYPES,
} from '../sharedToolUtils';
import type { AgentRegisteredTool } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

export const createCalendarWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { buildWriteTool, defineSoftDeleteTool } = factory;

  const courseUpsertTool = buildWriteTool({
    name: 'course.upsert',
    description: '新建或更新课程',
    label: '新建/更新课程',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['location'],
    parameters: buildObjectSchema(['name'], {
      courseId: { type: 'string' },
      semesterId: { type: 'string' },
      name: { type: 'string' },
      teacher: { type: ['string', 'null'] },
      defaultLocation: { type: ['string', 'null'] },
      color: { type: 'string' },
      note: { type: ['string', 'null'] },
      linkedTaskIds: { type: 'array', items: { type: 'string' } },
      schedule: { type: 'array' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.name)) {
        return { ok: false, error: 'course.upsert 缺少有效 name' };
      }
      if (args.courseId !== undefined && !isNonEmptyString(args.courseId)) {
        return { ok: false, error: 'course.upsert courseId 不能为空字符串' };
      }
      if (args.semesterId !== undefined && !isNonEmptyString(args.semesterId)) {
        return { ok: false, error: 'course.upsert semesterId 不能为空字符串' };
      }

      let schedule: Array<Omit<CourseSchedule, 'id'> & { id?: string }> | undefined;
      if (args.schedule !== undefined) {
        if (!Array.isArray(args.schedule)) {
          return { ok: false, error: 'course.upsert schedule 必须为数组' };
        }
        schedule = [];
        for (const slot of args.schedule) {
          if (!isPlainRecord(slot)) {
            return { ok: false, error: 'schedule 槽位必须为对象' };
          }
          if (
            typeof slot.dayOfWeek !== 'number'
            || !Number.isInteger(slot.dayOfWeek)
            || slot.dayOfWeek < 1
            || slot.dayOfWeek > 7
          ) {
            return { ok: false, error: 'schedule.dayOfWeek 必须为 1~7 的整数' };
          }
          const startTime = normalizeClockTime(slot.startTime);
          const endTime = normalizeClockTime(slot.endTime, { allow24: true });
          if (!startTime || !endTime || toMinutesOfDay(startTime) >= toMinutesOfDay(endTime)) {
            return { ok: false, error: 'schedule 起止时间必须有效且 startTime < endTime' };
          }
          if (
            slot.weekType !== undefined
            && (typeof slot.weekType !== 'string'
              || !(VALID_COURSE_WEEK_TYPES as readonly string[]).includes(slot.weekType))
          ) {
            return { ok: false, error: 'schedule.weekType 仅支持 all|odd|even' };
          }
          if (
            slot.startWeek !== undefined
            && (typeof slot.startWeek !== 'number' || !Number.isInteger(slot.startWeek) || slot.startWeek <= 0)
          ) {
            return { ok: false, error: 'schedule.startWeek 必须为正整数' };
          }
          if (
            slot.endWeek !== undefined
            && (typeof slot.endWeek !== 'number' || !Number.isInteger(slot.endWeek) || slot.endWeek <= 0)
          ) {
            return { ok: false, error: 'schedule.endWeek 必须为正整数' };
          }
          if (
            typeof slot.startWeek === 'number'
            && typeof slot.endWeek === 'number'
            && slot.endWeek < slot.startWeek
          ) {
            return { ok: false, error: 'schedule.endWeek 不能小于 startWeek' };
          }
          schedule.push({
            ...(isNonEmptyString(slot.id) ? { id: slot.id.trim() } : {}),
            dayOfWeek: slot.dayOfWeek,
            startTime,
            endTime,
            ...(isNonEmptyString(slot.location) ? { location: slot.location.trim() } : {}),
            weekType: (slot.weekType as CourseSchedule['weekType'] | undefined) ?? 'all',
            startWeek: (slot.startWeek as number | undefined) ?? 1,
            ...(slot.endWeek !== undefined ? { endWeek: slot.endWeek as number } : {}),
          } as Omit<CourseSchedule, 'id'> & { id?: string; endWeek?: number });
        }
      }

      let linkedTaskIds: string[] | undefined;
      if (args.linkedTaskIds !== undefined) {
        if (!Array.isArray(args.linkedTaskIds) || !args.linkedTaskIds.every((id) => typeof id === 'string')) {
          return { ok: false, error: 'course.upsert linkedTaskIds 必须为字符串数组' };
        }
        linkedTaskIds = Array.from(
          new Set(args.linkedTaskIds.map((id) => id.trim()).filter(Boolean)),
        );
        if (linkedTaskIds.length > 3) {
          return { ok: false, error: '每门课程最多关联 3 条任务' };
        }
      }

      const rawDefaultLocation = args.defaultLocation !== undefined ? args.defaultLocation : args.location;
      if (args.teacher !== undefined && args.teacher !== null && typeof args.teacher !== 'string') {
        return { ok: false, error: 'course.upsert teacher 必须为字符串或 null' };
      }
      if (rawDefaultLocation !== undefined && rawDefaultLocation !== null && typeof rawDefaultLocation !== 'string') {
        return { ok: false, error: 'course.upsert defaultLocation/location 必须为字符串或 null' };
      }
      if (args.note !== undefined && args.note !== null && typeof args.note !== 'string') {
        return { ok: false, error: 'course.upsert note 必须为字符串或 null' };
      }

      const normNullable = (v: unknown): string | null =>
        v === null || (typeof v === 'string' && v.trim() === '') ? null : (v as string).trim();

      return {
        ok: true,
        normalized: {
          name: args.name.trim(),
          ...(isNonEmptyString(args.courseId) ? { courseId: args.courseId.trim() } : {}),
          ...(isNonEmptyString(args.semesterId) ? { semesterId: args.semesterId.trim() } : {}),
          ...(args.teacher !== undefined ? { teacher: normNullable(args.teacher) } : {}),
          ...(rawDefaultLocation !== undefined ? { defaultLocation: normNullable(rawDefaultLocation) } : {}),
          ...(isNonEmptyString(args.color) ? { color: args.color.trim() } : {}),
          ...(args.note !== undefined ? { note: normNullable(args.note) } : {}),
          ...(linkedTaskIds !== undefined ? { linkedTaskIds } : {}),
          ...(schedule !== undefined ? { schedule } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const semesters = (snapshot.semesters ?? []).filter((s) => !s.deletedAt);
      let targetSemester: Semester | undefined;
      if (args.semesterId) {
        targetSemester = semesters.find((s) => s.id === args.semesterId);
        if (!targetSemester) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'not_found',
              `未找到指定学期：${args.semesterId as string}`,
              true,
            ),
          };
        }
      } else {
        targetSemester = semesters.find((s) => s.isCurrent) ?? semesters[0];
        if (!targetSemester) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'not_found',
              '未找到可用学期，请先创建或指定有效学期',
              true,
            ),
          };
        }
      }

      const courses = snapshot.courses ?? [];
      let existing: Course | undefined;
      if (args.courseId) {
        existing = courses.find((c) => c.id === args.courseId && !c.deletedAt);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到课程：${args.courseId as string}`, true),
          };
        }
      } else {
        const name = (args.name as string).trim();
        existing = courses.find(
          (c) => !c.deletedAt && c.semesterId === targetSemester.id && c.name.trim() === name,
        );
      }

      const resolvedSemesterId = args.semesterId
        ? targetSemester.id
        : (existing?.semesterId ?? targetSemester.id);
      const resolvedSemester =
        semesters.find((s) => s.id === resolvedSemesterId) ?? targetSemester;
      const defaultTotalWeeks = Math.min(52, Math.max(1, resolvedSemester.totalWeeks || 16));
      const rawScheduleForCheck = args.schedule as
        | Array<Omit<CourseSchedule, 'id' | 'endWeek'> & { id?: string; endWeek?: number }>
        | undefined;
      if (rawScheduleForCheck) {
        for (const slot of rawScheduleForCheck) {
          const resolvedEndWeek = slot.endWeek !== undefined ? slot.endWeek : defaultTotalWeeks;
          if (resolvedEndWeek < slot.startWeek || resolvedEndWeek > 52) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                `课程周次范围无效（${slot.startWeek}-${resolvedEndWeek}），需满足 startWeek <= endWeek 且不超过 52 周。`,
                true,
              ),
            };
          }
        }
      }

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'courses', entityId: existing.id }] : [],
          targetCount: 1,
          overwritesExisting: Boolean(existing),
          label: existing ? '更新课程' : '新建课程',
          summary: `${existing ? '更新' : '创建'}课程「${args.name as string}」`,
          mutate: (draft, nowIso, makeId) => {
            const list = draft.courses ?? [];
            const idx = existing ? list.findIndex((c) => c.id === existing.id) : -1;
            const prev = idx >= 0 ? list[idx] : undefined;

            const rawSchedule = args.schedule as
              | Array<Omit<CourseSchedule, 'id' | 'endWeek'> & { id?: string; endWeek?: number }>
              | undefined;
            const nextSchedule: CourseSchedule[] = rawSchedule
              ? rawSchedule.map((slot) => ({
                  ...slot,
                  id: slot.id ?? makeId(),
                  endWeek: slot.endWeek !== undefined ? slot.endWeek : defaultTotalWeeks,
                }))
              : prev?.schedule ?? [];

            const course: Course = {
              id: prev?.id ?? makeId(),
              name: args.name as string,
              ...(args.teacher !== undefined
                ? (typeof args.teacher === 'string' && args.teacher ? { teacher: args.teacher } : {})
                : prev?.teacher !== undefined
                  ? { teacher: prev.teacher }
                  : {}),
              color: (args.color as string | undefined) ?? prev?.color ?? '#10b981',
              ...(args.defaultLocation !== undefined
                ? (typeof args.defaultLocation === 'string' && args.defaultLocation ? { defaultLocation: args.defaultLocation } : {})
                : prev?.defaultLocation !== undefined
                  ? { defaultLocation: prev.defaultLocation }
                  : {}),
              schedule: nextSchedule,
              semesterId: resolvedSemesterId,
              ...(args.note !== undefined
                ? (typeof args.note === 'string' && args.note ? { note: args.note } : {})
                : prev?.note !== undefined
                  ? { note: prev.note }
                  : {}),
              ...(args.linkedTaskIds !== undefined
                ? { linkedTaskIds: args.linkedTaskIds as string[] }
                : prev?.linkedTaskIds !== undefined
                  ? { linkedTaskIds: prev.linkedTaskIds }
                  : {}),
              createdAt: prev?.createdAt ?? nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };

            draft.courses = idx >= 0
              ? list.map((item, i) => (i === idx ? course : item))
              : [...list, course];

            return {
              changedKeys: ['courses'],
              data: { course },
              summary: `已${prev ? '更新' : '创建'}课程「${course.name}」`,
              undoToken: serializeTypedUndoToken(
                prev
                  ? { kind: 'snapshot-restore', domain: 'courses', previousSnapshot: prev }
                  : { kind: 'create-rollback', domain: 'courses', entityId: course.id },
              ),
              mutatedCollections: ['courses'],
            };
          },
        },
      };
    },
  });

  const courseSoftDeleteTool = defineSoftDeleteTool<'courses', Course>({
    name: 'course.softDelete',
    description: '软删除课程',
    label: '删除课程',
    collection: 'courses',
    resultKey: 'course',
    parameters: buildObjectSchema(['courseId'], {
      courseId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.courseId)) {
        return { ok: false, error: 'course.softDelete 缺少有效 courseId' };
      }
      return { ok: true, normalized: { courseId: args.courseId.trim() } };
    },
    resolveTarget: (args, snapshot) => {
      const courseId = args.courseId as string;
      const target = (snapshot.courses ?? []).find((c) => c.id === courseId && !c.deletedAt);
      if (!target) {
        return { ok: false, outcome: blockedOutcome('not_found', `未找到课程：${courseId}`, true) };
      }
      return { ok: true, target };
    },
    buildSummary: (target) => `删除课程「${target.name}」`,
    buildDoneSummary: (target) => `已删除课程「${target.name}」`,
  });

  const courseSetExceptionTool = buildWriteTool({
    name: 'course.setException',
    description: '设置课程单次调课（支持跨日与同日多时段）、停课或备注',
    label: '设置调课/停课',
    defaultRiskTier: 'tier_b',
    acceptedArgAliases: ['type', 'originalDate'],
    parameters: buildObjectSchema(['date', 'action'], {
      courseId: { type: 'string' },
      courseName: { type: 'string' },
      date: { type: 'string' },
      originalStartTime: { type: 'string', description: '同日多节同名课时用于精准指定原上课开始时刻（HH:MM）' },
      action: { type: 'string', enum: [...VALID_COURSE_EXCEPTION_TYPES] },
      newDate: { type: 'string', description: '跨日调课时的目标新日期（YYYY-MM-DD）' },
      newStartTime: { type: 'string' },
      newEndTime: { type: 'string' },
      newLocation: { type: 'string' },
      reason: { type: 'string' },
      note: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.courseId) && !isNonEmptyString(args.courseName)) {
        return { ok: false, error: 'course.setException 缺少有效 courseId 或 courseName' };
      }
      const rawDate = args.date ?? args.originalDate;
      if (!isValidIsoDate(rawDate)) {
        return { ok: false, error: 'course.setException date 必须为 YYYY-MM-DD' };
      }
      const rawAction = args.action ?? args.type;
      if (
        typeof rawAction !== 'string'
        || !(VALID_COURSE_EXCEPTION_TYPES as readonly string[]).includes(rawAction)
      ) {
        return { ok: false, error: 'course.setException action 必须为 cancel|modify|note' };
      }
      const originalStartTime = args.originalStartTime !== undefined
        ? normalizeClockTime(args.originalStartTime)
        : undefined;
      if (args.originalStartTime !== undefined && !originalStartTime) {
        return { ok: false, error: 'originalStartTime 必须为有效 HH:MM' };
      }
      if (args.newDate !== undefined && !isValidIsoDate(args.newDate)) {
        return { ok: false, error: 'newDate 必须为 YYYY-MM-DD' };
      }
      const newDate = typeof args.newDate === 'string' ? args.newDate.trim() : undefined;
      const newStartTime = args.newStartTime !== undefined
        ? normalizeClockTime(args.newStartTime)
        : undefined;
      if (args.newStartTime !== undefined && !newStartTime) {
        return { ok: false, error: 'newStartTime 必须为有效 HH:MM' };
      }
      const newEndTime = args.newEndTime !== undefined
        ? normalizeClockTime(args.newEndTime, { allow24: true })
        : undefined;
      if (args.newEndTime !== undefined && !newEndTime) {
        return { ok: false, error: 'newEndTime 必须为有效 HH:MM' };
      }
      if (rawAction === 'modify') {
        const hasPartialTime = (newStartTime !== undefined) !== (newEndTime !== undefined);
        if (hasPartialTime) {
          return {
            ok: false,
            error: '调课 modify 操作必须同时提供 newStartTime 与 newEndTime，避免产生跨夜异常时段',
          };
        }
        if (
          !newDate
          && !newStartTime
          && !newEndTime
          && !isNonEmptyString(args.newLocation)
          && !isNonEmptyString(args.note)
          && !isNonEmptyString(args.reason)
        ) {
          return { ok: false, error: '调课 modify 操作至少需提供一项变更内容（日期/时间/地点/备注）' };
        }
      }
      if (newStartTime && newEndTime && toMinutesOfDay(newStartTime) >= toMinutesOfDay(newEndTime)) {
        return { ok: false, error: 'newStartTime 必须早于 newEndTime' };
      }

      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.courseId) ? { courseId: args.courseId.trim() } : {}),
          ...(isNonEmptyString(args.courseName) ? { courseName: args.courseName.trim() } : {}),
          date: rawDate.trim(),
          ...(originalStartTime ? { originalStartTime } : {}),
          action: rawAction,
          ...(newDate ? { newDate } : {}),
          ...(newStartTime ? { newStartTime } : {}),
          ...(newEndTime ? { newEndTime } : {}),
          ...(isNonEmptyString(args.newLocation) ? { newLocation: args.newLocation.trim() } : {}),
          ...(isNonEmptyString(args.reason) ? { reason: args.reason.trim() } : {}),
          ...(isNonEmptyString(args.note) ? { note: args.note.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const currentSemester = selectActiveSemesterForRead(snapshot.semesters ?? []);
      const allActiveCourses = (snapshot.courses ?? []).filter((c) =>
        isCourseVisibleInSemester(c, null, snapshot.semesters ?? []),
      );
      const currentSemesterCourses = currentSemester
        ? allActiveCourses.filter((c) => isCourseVisibleInSemester(c, currentSemester, snapshot.semesters ?? []))
        : allActiveCourses;
      const courseId = args.courseId as string | undefined;
      let course = courseId ? allActiveCourses.find((c) => c.id === courseId) : undefined;

      if (!course) {
        const lookupName = (args.courseName as string | undefined) ?? courseId;
        if (!lookupName) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              'course.setException 缺少有效 courseId 或 courseName',
              true,
            ),
          };
        }

        const lowerLookup = lookupName.toLowerCase();
        const searchPool = currentSemesterCourses.length > 0 ? currentSemesterCourses : allActiveCourses;
        const pickMatches = (pool: readonly Course[]) => {
          const exact = pool.filter((c) => c.name.trim().toLowerCase() === lowerLookup);
          if (exact.length > 0) return exact;
          return pool.filter((c) => c.name.toLowerCase().includes(lowerLookup));
        };
        let matches = pickMatches(searchPool);
        if (matches.length === 0 && searchPool !== allActiveCourses) {
          matches = pickMatches(allActiveCourses);
        }
        if (matches.length === 1) {
          course = matches[0];
        } else if (matches.length > 1) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `命中多门相似课程（${matches.map((c) => c.name).join('、')}），请先调用 records.query({ collection: "courses" }) 获取并指定准确的 courseId。`,
              true,
            ),
          };
        } else {
          return {
            ok: false,
            outcome: blockedOutcome(
              'not_found',
              `未找到课程「${lookupName}」，请先调用 records.query({ collection: "courses" }) 查看现有课程。`,
              true,
            ),
          };
        }
      }

      const date = args.date as string;
      const originalStartTime = args.originalStartTime as string | undefined;
      const action = args.action as CourseException['type'];
      const actionLabel = COURSE_EXCEPTION_ACTION_LABELS[action] ?? '课程调整';
      const slotKey = originalStartTime ?? '';
      const isSameSlot = (item: CourseException): boolean =>
        !item.deletedAt
        && item.courseId === course.id
        && item.originalDate === date
        && (item.originalStartTime ?? '') === slotKey;
      const conflictingTypes: ReadonlySet<CourseException['type']> =
        action === 'cancel' || action === 'modify'
          ? new Set<CourseException['type']>(['cancel', 'modify'])
          : new Set<CourseException['type']>(['note']);
      const existingMatches = (snapshot.courseExceptions ?? []).filter(
        (item) => isSameSlot(item) && conflictingTypes.has(item.type),
      );
      const existingSameType = existingMatches.find((item) => item.type === action);
      const supersededExceptions = existingMatches.filter((item) => item.id !== existingSameType?.id);

      const detailParts: string[] = [];
      if (originalStartTime) detailParts.push(`原 ${originalStartTime} 节`);
      if (typeof args.newDate === 'string' && args.newDate !== date) detailParts.push(`改至 ${args.newDate}`);
      if (typeof args.newStartTime === 'string' && typeof args.newEndTime === 'string') {
        detailParts.push(`${args.newStartTime}-${args.newEndTime}`);
      }
      if (typeof args.newLocation === 'string') detailParts.push(args.newLocation);
      const detailSuffix = detailParts.length > 0 ? `（${detailParts.join('，')}）` : '';

      return {
        ok: true,
        plan: {
          versionRefs: [
            { collection: 'courses', entityId: course.id },
            ...existingMatches.map((item) => ({ collection: 'courseExceptions' as const, entityId: item.id })),
          ],
          targetCount: 1,
          label: '设置调课或停课',
          summary: `为课程「${course.name}」在 ${date} 登记${actionLabel}${detailSuffix}`,
          mutate: (draft, nowIso, makeId) => {
            const list = draft.courseExceptions ?? [];
            const prevIdx = existingSameType
              ? list.findIndex((item) => !item.deletedAt && item.id === existingSameType.id)
              : list.findIndex((item) => isSameSlot(item) && item.type === action);
            const prev = prevIdx >= 0 ? list[prevIdx] : undefined;
            const supersededIds = new Set(supersededExceptions.map((item) => item.id));
            const previousSuperseded: CourseException[] = [];
            const exception: CourseException = {
              ...(prev ?? {}),
              id: prev?.id ?? makeId(),
              courseId: course.id,
              originalDate: date,
              ...(originalStartTime !== undefined ? { originalStartTime } : {}),
              type: action,
              ...(args.newDate !== undefined ? { newDate: args.newDate as string } : {}),
              ...(args.newStartTime !== undefined ? { newStartTime: args.newStartTime as string } : {}),
              ...(args.newEndTime !== undefined ? { newEndTime: args.newEndTime as string } : {}),
              ...(args.newLocation !== undefined ? { newLocation: args.newLocation as string } : {}),
              ...(args.reason !== undefined ? { reason: args.reason as string } : {}),
              ...(args.note !== undefined ? { note: args.note as string } : {}),
              createdAt: prev?.createdAt ?? nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };
            const updatedList = list.map((item, i) => {
              if (i === prevIdx) return exception;
              if (supersededIds.has(item.id) && !item.deletedAt) {
                previousSuperseded.push(structuredClone(item));
                return { ...item, updatedAt: nowIso, deletedAt: nowIso };
              }
              return item;
            });
            draft.courseExceptions = prevIdx >= 0 ? updatedList : [...updatedList, exception];
            const undoSnapshots: CourseException[] = [
              ...(prev ? [structuredClone(prev)] : []),
              ...previousSuperseded,
            ];
            return {
              changedKeys: ['courseExceptions'],
              data: { courseException: exception },
              summary: `已为课程「${course.name}」设置 ${date} 调课/停课例外${detailSuffix}`,
              undoToken: serializeTypedUndoToken(
                previousSuperseded.length > 0
                  ? {
                      kind: 'batch-snapshot-restore',
                      domain: 'courseExceptions',
                      previousSnapshots: undoSnapshots,
                      ...(prev ? {} : { createdIds: [exception.id] }),
                    }
                  : prev
                    ? {
                        kind: 'snapshot-restore',
                        domain: 'courseExceptions',
                        previousSnapshot: prev,
                      }
                    : {
                        kind: 'create-rollback',
                        domain: 'courseExceptions',
                        entityId: exception.id,
                      },
              ),
              mutatedCollections: ['courseExceptions'],
            };
          },
        },
      };
    },
  });

  const courseExceptionSoftDeleteTool = defineSoftDeleteTool<'courseExceptions', CourseException>({
    name: 'courseException.soft_delete',
    description: '软删除课程例外记录',
    label: '删除课程例外',
    collection: 'courseExceptions',
    resultKey: 'courseException',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema(['exceptionId'], {
      exceptionId: { type: 'string' },
    }),
    validateArgs: (args) => {
      const rawId = args.exceptionId ?? args.id;
      if (!isNonEmptyString(rawId)) {
        return { ok: false, error: 'courseException.soft_delete 缺少有效 exceptionId' };
      }
      return { ok: true, normalized: { exceptionId: rawId.trim() } };
    },
    resolveTarget: (args, snapshot) => {
      const exceptionId = args.exceptionId as string;
      const target = (snapshot.courseExceptions ?? []).find((e) => e.id === exceptionId && !e.deletedAt);
      if (!target) {
        return { ok: false, outcome: blockedOutcome('not_found', `未找到课程例外记录：${exceptionId}`, true) };
      }
      return { ok: true, target };
    },
    buildSummary: (target, snapshot) => {
      const courseName = (snapshot.courses ?? []).find((c) => c.id === target.courseId)?.name;
      const actionLabel = COURSE_EXCEPTION_ACTION_LABELS[target.type] ?? '课程例外';
      return courseName
        ? `取消「${courseName}」在 ${target.originalDate} 的${actionLabel}记录`
        : `删除 ${target.originalDate} 的${actionLabel}记录`;
    },
    buildDoneSummary: (target, snapshot) => {
      const courseName = (snapshot.courses ?? []).find((c) => c.id === target.courseId)?.name;
      const actionLabel = COURSE_EXCEPTION_ACTION_LABELS[target.type] ?? '课程例外';
      return courseName
        ? `已取消「${courseName}」在 ${target.originalDate} 的${actionLabel}记录`
        : `已删除 ${target.originalDate} 的${actionLabel}记录`;
    },
  });

  const semesterUpsertTool = buildWriteTool({
    name: 'semester.upsert',
    description: '新建或更新学期配置（新建时无需提供已有编号）',
    label: '配置学期',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['name', 'startDate', 'totalWeeks'], {
      semesterId: { type: 'string', description: '仅更新已有学期时传真实 ID，新建时必须省略' },
      name: { type: 'string' },
      startDate: { type: 'string' },
      totalWeeks: { type: 'number' },
      isCurrent: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.name)) {
        return { ok: false, error: 'semester.upsert 缺少有效 name' };
      }
      if (!isValidIsoDate(args.startDate)) {
        return { ok: false, error: 'semester.upsert startDate 必须为 YYYY-MM-DD' };
      }
      if (
        typeof args.totalWeeks !== 'number'
        || !Number.isInteger(args.totalWeeks)
        || args.totalWeeks <= 0
        || args.totalWeeks > 52
      ) {
        return { ok: false, error: 'semester.upsert totalWeeks 必须为 1–52 的正整数' };
      }
      if (args.semesterId !== undefined && !isNonEmptyString(args.semesterId)) {
        return { ok: false, error: 'semester.upsert semesterId 不能为空字符串' };
      }
      if (args.isCurrent !== undefined && typeof args.isCurrent !== 'boolean') {
        return { ok: false, error: 'semester.upsert isCurrent 必须为布尔值' };
      }

      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.semesterId) ? { semesterId: args.semesterId.trim() } : {}),
          name: args.name.trim(),
          startDate: args.startDate.trim(),
          totalWeeks: args.totalWeeks,
          ...(args.isCurrent !== undefined ? { isCurrent: args.isCurrent } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const semesters = snapshot.semesters ?? [];
      let existing: Semester | undefined;
      if (args.semesterId) {
        existing = semesters.find((s) => s.id === args.semesterId && !s.deletedAt);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到学期：${args.semesterId as string}`, true),
          };
        }
      } else {
        existing = semesters.find(
          (s) => !s.deletedAt && s.name.trim() === (args.name as string),
        );
      }

      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const candidateRange = {
        startDate: args.startDate as string,
        totalWeeks: args.totalWeeks as number,
      };
      const overlapping = semesters.find(
        (s) =>
          !s.deletedAt
          && s.id !== existing?.id
          && doSemesterDateRangesOverlap(candidateRange, s, startOfWeek),
      );
      if (overlapping) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'conflict',
            `学期时间范围与现有学期「${overlapping.name}」（${overlapping.startDate} 起 ${overlapping.totalWeeks} 周）重叠，请调整开始日期或总周数。`,
            true,
          ),
        };
      }

      const willBeCurrent = args.isCurrent !== undefined
        ? args.isCurrent === true
        : (existing ? existing.isCurrent : true);
      const versionRefs: Array<{
        collection: 'semesters';
        entityId: string;
        role?: 'primary' | 'side_effect';
      }> = [];
      if (existing) {
        versionRefs.push({ collection: 'semesters', entityId: existing.id });
      }
      if (willBeCurrent) {
        for (const item of semesters) {
          if (!item.deletedAt && item.isCurrent && item.id !== existing?.id) {
            versionRefs.push({ collection: 'semesters', entityId: item.id, role: 'side_effect' });
          }
        }
      }

      return {
        ok: true,
        plan: {
          versionRefs,
          targetCount: 1,
          label: existing ? '更新学期' : '新建学期',
          summary: `${existing ? '更新' : '创建'}学期「${args.name as string}」`,
          mutate: (draft, nowIso, makeId) => {
            const list = draft.semesters ?? [];
            const liveExisting = existing
              ? list.find((s) => s.id === existing.id && !s.deletedAt)
              : undefined;
            const liveExistingSnapshot = liveExisting ? structuredClone(liveExisting) : undefined;
            const isCurrent = args.isCurrent !== undefined
              ? args.isCurrent === true
              : (liveExisting ? liveExisting.isCurrent : true);
            const targetId = liveExisting?.id ?? makeId();
            const semester: Semester = {
              id: targetId,
              name: args.name as string,
              startDate: args.startDate as string,
              totalWeeks: args.totalWeeks as number,
              isCurrent,
              createdAt: liveExisting?.createdAt ?? nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };

            const previousSemesters: Semester[] = [];
            if (liveExistingSnapshot) {
              previousSemesters.push(liveExistingSnapshot);
            }
            const nextSemesters = list.map((item) => {
              if (item.id === targetId) {
                return semester;
              }
              if (isCurrent && item.isCurrent && !item.deletedAt) {
                previousSemesters.push(structuredClone(item));
                return { ...item, isCurrent: false, updatedAt: nowIso };
              }
              return item;
            });
            if (!liveExisting) {
              nextSemesters.push(semester);
            }
            draft.semesters = nextSemesters;

            return {
              changedKeys: ['semesters'],
              data: { semester },
              summary: `已${liveExistingSnapshot ? '更新' : '创建'}学期「${semester.name}」`,
              undoToken: serializeTypedUndoToken(
                liveExistingSnapshot
                  ? {
                      kind: 'snapshot-restore',
                      domain: 'semesters',
                      previousSnapshot: liveExistingSnapshot,
                      previousSemesters,
                    }
                  : {
                      kind: 'create-rollback',
                      domain: 'semesters',
                      entityId: semester.id,
                      previousSemesters,
                    },
              ),
              mutatedCollections: ['semesters'],
            };
          },
        },
      };
    },
  });

  const semesterSoftDeleteTool = buildWriteTool({
    name: 'semester.soft_delete',
    description: '软删除学期配置',
    label: '删除学期',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['semesterId'], {
      semesterId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.semesterId)) {
        return { ok: false, error: 'semester.soft_delete 缺少有效 semesterId' };
      }
      return { ok: true, normalized: { semesterId: args.semesterId.trim() } };
    },
    prepare: (args, snapshot) => {
      const semesterId = args.semesterId as string;
      const target = (snapshot.semesters ?? []).find((s) => s.id === semesterId && !s.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到学期：${semesterId}`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'semesters', entityId: target.id }],
          targetCount: 1,
          label: '删除学期',
          summary: `删除学期「${target.name}」`,
          mutate: (draft, nowIso) => {
            const list = draft.semesters ?? [];
            const idx = list.findIndex((s) => s.id === target.id && !s.deletedAt);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, semesterId: target.id },
                summary: `学期已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prevTarget = structuredClone(list[idx]);
            const deleted: Semester = {
              ...prevTarget,
              isCurrent: false,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
            const previousSemesters: Semester[] = [prevTarget];
            let promotedSemester: Semester | undefined;
            let promotedId: string | undefined;
            if (prevTarget.isCurrent) {
              const remainingActive = list.filter((s) => s.id !== prevTarget.id && !s.deletedAt);
              const alreadyHasCurrent = remainingActive.some((s) => s.isCurrent);
              if (!alreadyHasCurrent && remainingActive.length > 0) {
                const candidate = [...remainingActive].sort((a, b) => {
                  const startDiff = (b.startDate ?? '').localeCompare(a.startDate ?? '');
                  if (startDiff !== 0) return startDiff;
                  const updDiff = (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
                  if (updDiff !== 0) return updDiff;
                  return (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
                })[0]!;
                promotedId = candidate.id;
                previousSemesters.push(structuredClone(candidate));
              }
            }
            draft.semesters = list.map((item) => {
              if (item.id === deleted.id) return deleted;
              if (promotedId && item.id === promotedId) {
                promotedSemester = { ...item, isCurrent: true, updatedAt: nowIso };
                return promotedSemester;
              }
              return item;
            });
            return {
              changedKeys: ['semesters'],
              data: { semester: deleted, ...(promotedSemester ? { promotedSemester } : {}) },
              summary: promotedSemester
                ? `已删除学期「${deleted.name}」，并自动切换「${promotedSemester.name}」为当前学期`
                : `已删除学期「${deleted.name}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'restore-soft-delete',
                domain: 'semesters',
                previousSnapshot: prevTarget,
                previousSemesters,
              }),
              mutatedCollections: ['semesters'],
            };
          },
        },
      };
    },
  });

  const countdownUpsertTool = buildWriteTool({
    name: 'countdown.upsert',
    description: '新建或更新倒计时（新建时无需提供已有编号）',
    label: '新建/更新倒计时',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['title', 'targetDate'], {
      countdownId: { type: 'string', description: '仅更新已有倒计时时传真实 ID，新建时必须省略' },
      title: { type: 'string' },
      targetDate: { type: 'string' },
      isAllDay: { type: 'boolean' },
      repeatYearly: { type: 'boolean' },
      category: { type: 'string' },
      color: { type: ['string', 'null'] },
      motto: { type: ['string', 'null'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.title)) {
        return { ok: false, error: 'countdown.upsert 缺少有效 title' };
      }
      const rawTargetDate = typeof args.targetDate === 'string' ? args.targetDate.trim() : '';
      const isDateOnly = isValidIsoDate(rawTargetDate);
      const isDateTime = /^(\d{4}-\d{2}-\d{2})\s+(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(rawTargetDate)
        && isValidIsoDate(rawTargetDate.slice(0, 10));
      if (!isDateOnly && !isDateTime) {
        return { ok: false, error: 'countdown.upsert targetDate 必须为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm[:ss]' };
      }
      if (args.countdownId !== undefined && !isNonEmptyString(args.countdownId)) {
        return { ok: false, error: 'countdown.upsert countdownId 不能为空字符串' };
      }
      if (args.isAllDay !== undefined && typeof args.isAllDay !== 'boolean') {
        return { ok: false, error: 'countdown.upsert isAllDay 必须为布尔值' };
      }
      if (args.repeatYearly !== undefined && typeof args.repeatYearly !== 'boolean') {
        return { ok: false, error: 'countdown.upsert repeatYearly 必须为布尔值' };
      }
      if (args.color !== undefined && args.color !== null && typeof args.color !== 'string') {
        return { ok: false, error: 'countdown.upsert color 必须为字符串或 null' };
      }
      if (args.motto !== undefined && args.motto !== null && typeof args.motto !== 'string') {
        return { ok: false, error: 'countdown.upsert motto 必须为字符串或 null' };
      }
      const normNullable = (v: unknown): string | null =>
        v === null || (typeof v === 'string' && v.trim() === '') ? null : (v as string).trim();
      const resolvedTargetDate = isCountdownAllDay(rawTargetDate, args.isAllDay as boolean | undefined)
        ? normalizeAllDayTargetDate(rawTargetDate) || rawTargetDate
        : rawTargetDate;
      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.countdownId) ? { countdownId: args.countdownId.trim() } : {}),
          title: args.title.trim(),
          targetDate: resolvedTargetDate,
          ...(args.isAllDay !== undefined ? { isAllDay: args.isAllDay } : {}),
          ...(args.repeatYearly !== undefined ? { repeatYearly: args.repeatYearly } : {}),
          ...(isNonEmptyString(args.category) ? { category: args.category.trim() } : {}),
          ...(args.color !== undefined ? { color: normNullable(args.color) } : {}),
          ...(args.motto !== undefined ? { motto: normNullable(args.motto) } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      if (
        containsSensitiveCredential(`${args.title as string}\n${(args.motto as string | undefined) ?? ''}`).matched
      ) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入倒计时。',
            false,
          ),
        };
      }
      const countdowns = snapshot.countdowns ?? [];
      let existing: Countdown | undefined;
      if (args.countdownId) {
        existing = countdowns.find((c) => c.id === args.countdownId && !(c as { deletedAt?: string | null }).deletedAt);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'not_found',
              `未找到倒计时：${args.countdownId as string}`,
              true,
            ),
          };
        }
      } else {
        existing = countdowns.find(
          (c) => !(c as { deletedAt?: string | null }).deletedAt && c.title.trim() === (args.title as string),
        );
      }

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'countdowns', entityId: existing.id }] : [],
          targetCount: 1,
          overwritesExisting: Boolean(existing),
          label: existing ? '更新倒计时' : '新建倒计时',
          summary: `${existing ? '更新' : '创建'}倒计时「${args.title as string}」`,
          mutate: (draft, nowIso, makeId) => {
            const list = draft.countdowns ?? [];
            const idx = existing ? list.findIndex((c) => c.id === existing.id) : -1;
            const prev = idx >= 0 ? list[idx] : undefined;
            const resolvedIsAllDay = args.isAllDay !== undefined
              ? (args.isAllDay as boolean)
              : isCountdownAllDay(args.targetDate as string, prev?.isAllDay);
            const normalizedTargetDate = resolvedIsAllDay
              ? (normalizeAllDayTargetDate(args.targetDate as string) || (args.targetDate as string))
              : (args.targetDate as string);

            const countdown: Countdown = {
              id: prev?.id ?? makeId(),
              title: args.title as string,
              targetDate: normalizedTargetDate,
              isAllDay: resolvedIsAllDay,
              ...(args.repeatYearly !== undefined
                ? { repeatYearly: args.repeatYearly as boolean }
                : prev?.repeatYearly !== undefined
                  ? { repeatYearly: prev.repeatYearly }
                  : {}),
              category: (args.category as string | undefined) ?? prev?.category ?? 'Other',
              ...(args.color !== undefined
                ? (typeof args.color === 'string' && args.color ? { color: args.color } : {})
                : prev?.color !== undefined
                  ? { color: prev.color }
                  : {}),
              ...(args.motto !== undefined
                ? (typeof args.motto === 'string' && args.motto ? { motto: args.motto } : {})
                : prev?.motto !== undefined
                  ? { motto: prev.motto }
                  : {}),
              createdAt: prev?.createdAt ?? nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };

            draft.countdowns = idx >= 0
              ? list.map((item, i) => (i === idx ? countdown : item))
              : [...list, countdown];

            return {
              changedKeys: ['countdowns'],
              data: { countdown },
              summary: `已${prev ? '更新' : '创建'}倒计时「${countdown.title}」`,
              undoToken: serializeTypedUndoToken(
                prev
                  ? { kind: 'snapshot-restore', domain: 'countdowns', previousSnapshot: prev }
                  : { kind: 'create-rollback', domain: 'countdowns', entityId: countdown.id },
              ),
              mutatedCollections: ['countdowns'],
            };
          },
        },
      };
    },
  });

  const countdownSoftDeleteTool = buildWriteTool({
    name: 'countdown.softDelete',
    description: '删除倒计时',
    label: '删除倒计时',
    defaultRiskTier: 'tier_b',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema(['countdownId'], {
      countdownId: { type: 'string' },
    }),
    validateArgs: (args) => {
      const rawId = args.countdownId ?? args.id;
      if (!isNonEmptyString(rawId)) {
        return { ok: false, error: 'countdown.softDelete 缺少有效 countdownId' };
      }
      return { ok: true, normalized: { countdownId: rawId.trim() } };
    },
    prepare: (args, snapshot) => {
      const countdownId = args.countdownId as string;
      const target = (snapshot.countdowns ?? []).find((c) => c.id === countdownId && !c.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到倒计时：${countdownId}`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'countdowns', entityId: target.id }],
          targetCount: 1,
          label: '删除倒计时',
          summary: `删除倒计时「${target.title}」`,
          mutate: (draft, writeNowIso) => {
            const list = draft.countdowns ?? [];
            const idx = list.findIndex((c) => c.id === countdownId && !c.deletedAt);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, countdownId },
                summary: `倒计时已不存在：${countdownId}`,
                mutatedCollections: [],
              };
            }
            const prev = structuredClone(list[idx]);
            const deleted: Countdown = {
              ...prev,
              updatedAt: writeNowIso,
              deletedAt: writeNowIso,
            };
            draft.countdowns = list.map((c, i) => (i === idx ? deleted : c));
            return {
              changedKeys: ['countdowns'],
              data: { countdown: deleted },
              summary: `已删除倒计时「${prev.title}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'countdowns',
                previousSnapshot: prev,
              }),
              mutatedCollections: ['countdowns'],
            };
          },
        },
      };
    },
  });

  return [
    courseUpsertTool,
    courseSoftDeleteTool,
    courseSetExceptionTool,
    courseExceptionSoftDeleteTool,
    semesterUpsertTool,
    semesterSoftDeleteTool,
    countdownUpsertTool,
    countdownSoftDeleteTool,
  ];
};
