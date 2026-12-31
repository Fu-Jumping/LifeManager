import type { DBData, Task, TaskOccurrenceRecord, TaskStatus } from '../types';
import {
  diffCalendarDaysUtc,
  isValidCalendarDate,
  parsePureCalendarDateParts,
  parseStrictDateInput,
  type ParsedCalendarDateParts,
} from '../utils/logicalDate';

type SnapshotLike = Pick<DBData, 'tasks' | 'taskOccurrences'> & {
  settings?: DBData['settings'];
};

const resolveSnapshotStartOfWeek = (
  snapshot: SnapshotLike,
  explicit?: 0 | 1,
): 0 | 1 => ((explicit ?? snapshot.settings?.schedule?.startOfWeek) === 0 ? 0 : 1);

type ResolveTasksForDateRangeOptions = {
  startDate: string;
  endDate: string;
  startOfWeek?: 0 | 1;
};

type MigrationResult = {
  changed: boolean;
  tasks: Task[];
  taskOccurrences: TaskOccurrenceRecord[];
};

const ACTIVE_TASK_STATUSES: TaskStatus[] = ['todo', 'completed', 'blocked', 'in_review'];
export const MAX_RECURRING_RANGE_DAYS = 3660;
export const MAX_RECURRING_INTERVAL = 3650;

export const buildTaskOccurrenceRecordId = (
  taskId: string,
  occurrenceDate: string,
): string => `${taskId}:${occurrenceDate}`;

const normalizeOccurrenceRecords = (
  taskOccurrences?: TaskOccurrenceRecord[],
): TaskOccurrenceRecord[] => taskOccurrences ?? [];

const shouldUseOverride = <T>(
  override: T | null | undefined,
  fallback: T | undefined,
): T | undefined => {
  if (override === null) {
    return undefined;
  }

  return override ?? fallback;
};

const resolveOccurrenceStatus = (
  _baseStatus: TaskStatus,
  occurrence?: TaskOccurrenceRecord,
): TaskStatus | 'skipped' => {
  const override = occurrence?.statusOverride;
  if (override === 'skipped') {
    return 'skipped';
  }
  if (override && ACTIVE_TASK_STATUSES.includes(override)) {
    return override;
  }
  return 'todo';
};

const resolveOccurrenceEffectiveDate = (
  occurrenceDate: string,
  occurrence?: TaskOccurrenceRecord,
): string => occurrence?.effectiveDate ?? occurrenceDate;

const buildOccurrenceTaskView = (
  task: Task,
  occurrenceDate: string,
  occurrence?: TaskOccurrenceRecord,
): Task => {
  const effectiveDate = resolveOccurrenceEffectiveDate(occurrenceDate, occurrence);
  const status = resolveOccurrenceStatus(task.status, occurrence);

  return {
    ...task,
    id: buildTaskOccurrenceRecordId(task.id, occurrenceDate),
    title: shouldUseOverride(occurrence?.titleOverride, task.title) ?? task.title,
    description:
      occurrence?.descriptionOverride === null
        ? ''
        : shouldUseOverride(occurrence?.descriptionOverride, task.description),
    status: status === 'skipped' ? 'todo' : status,
    planDate: effectiveDate,
    startDate: effectiveDate,
    endDate: undefined,
    dateMode: 'single',
    startTime: shouldUseOverride(occurrence?.startTimeOverride, task.startTime),
    endTime: shouldUseOverride(occurrence?.endTimeOverride, task.endTime),
    scene: shouldUseOverride(occurrence?.sceneOverride, task.scene),
    quadrant: shouldUseOverride(occurrence?.quadrantOverride, task.quadrant),
    estimatedTime: shouldUseOverride(occurrence?.estimatedTimeOverride, task.estimatedTime),
    color: shouldUseOverride(occurrence?.colorOverride, task.color),
    recurringRule: undefined,
    parentTaskId: undefined,
    occurrenceMeta: {
      taskId: task.id,
      occurrenceDate,
      effectiveDate,
      source: 'resolved-recurring-occurrence',
    },
  };
};

const compareTaskViews = (left: Task, right: Task): number =>
  (left.planDate ?? '').localeCompare(right.planDate ?? '')
  || (left.startTime ?? '').localeCompare(right.startTime ?? '')
  || (left.occurrenceMeta?.occurrenceDate ?? '').localeCompare(right.occurrenceMeta?.occurrenceDate ?? '')
  || left.id.localeCompare(right.id);

const formatUtcPartsYmd = (utcDate: Date): string => {
  const year = String(utcDate.getUTCFullYear()).padStart(4, '0');
  const month = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utcDate.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const resolveCalendarParts = (
  input: string,
): { ymd: string; parts: ParsedCalendarDateParts } | null => {
  if (typeof input !== 'string') {
    return null;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const parts = parsePureCalendarDateParts(input);
    return parts ? { ymd: input, parts } : null;
  }

  const parsed = parseStrictDateInput(input);
  if (!parsed) {
    return null;
  }
  const ymd = parsed.format('YYYY-MM-DD');
  const parts = parsePureCalendarDateParts(ymd);
  return parts ? { ymd, parts } : null;
};

const addUtcCalendarDays = (parts: ParsedCalendarDateParts, days: number): string => {
  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return formatUtcPartsYmd(utcDate);
};

const getUtcDayOfWeek = (parts: ParsedCalendarDateParts): number =>
  new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();

const getUtcDaysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

const getUtcWeekStartYmd = (
  parts: ParsedCalendarDateParts,
  startOfWeek: 0 | 1,
): string => {
  const dayOfWeek = getUtcDayOfWeek(parts);
  const offset = (dayOfWeek - startOfWeek + 7) % 7;
  return addUtcCalendarDays(parts, -offset);
};

export const matchesRecurringTaskOnDate = (
  task: Task,
  date: string,
  options?: { startOfWeek?: 0 | 1 },
): boolean => {
  const { recurringRule } = task;
  const anchorStart = task.startDate || task.planDate;
  if (task.deletedAt || task.archived || task.dateMode !== 'recurring' || !recurringRule || !anchorStart) {
    return false;
  }

  const targetResolved = resolveCalendarParts(date);
  const startResolved = resolveCalendarParts(anchorStart);
  if (!targetResolved || !startResolved) {
    return false;
  }

  const diffDays = diffCalendarDaysUtc(startResolved.ymd, targetResolved.ymd);
  if (diffDays === null || diffDays < 0) {
    return false;
  }

  if (task.endDate && isValidCalendarDate(task.endDate)) {
    const endDiff = diffCalendarDaysUtc(targetResolved.ymd, task.endDate);
    if (endDiff === null || endDiff < 0) {
      return false;
    }
  }

  if (recurringRule.until) {
    if (!isValidCalendarDate(recurringRule.until)) {
      return false;
    }
    const untilDiff = diffCalendarDaysUtc(targetResolved.ymd, recurringRule.until);
    if (untilDiff === null || untilDiff < 0) {
      return false;
    }
  }

  const rawInterval = recurringRule.interval;
  const interval = typeof rawInterval === 'number' && Number.isFinite(rawInterval)
    ? Math.min(MAX_RECURRING_INTERVAL, Math.max(1, Math.floor(rawInterval)))
    : 1;

  if (recurringRule.frequency === 'daily') {
    return diffDays % interval === 0;
  }

  if (recurringRule.frequency === 'weekly') {
    const startOfWeek: 0 | 1 = options?.startOfWeek === 0 ? 0 : 1;
    const startWeekYmd = getUtcWeekStartYmd(startResolved.parts, startOfWeek);
    const targetWeekYmd = getUtcWeekStartYmd(targetResolved.parts, startOfWeek);
    const weekDayDiff = diffCalendarDaysUtc(startWeekYmd, targetWeekYmd);
    const diffWeeks = weekDayDiff === null ? -1 : Math.round(weekDayDiff / 7);
    if (diffWeeks < 0 || diffWeeks % interval !== 0) {
      return false;
    }

    const targetDayOfWeek = getUtcDayOfWeek(targetResolved.parts);
    if (recurringRule.byDay?.length) {
      const normalizedDays = recurringRule.byDay.map((day) => (day === 7 ? 0 : day));
      return normalizedDays.includes(targetDayOfWeek);
    }

    return targetDayOfWeek === getUtcDayOfWeek(startResolved.parts);
  }

  if (recurringRule.frequency === 'monthly') {
    const diffMonths =
      (targetResolved.parts.year - startResolved.parts.year) * 12
      + (targetResolved.parts.month - startResolved.parts.month);
    if (diffMonths < 0 || diffMonths % interval !== 0) {
      return false;
    }
    return (
      targetResolved.parts.day
      === Math.min(
        startResolved.parts.day,
        getUtcDaysInMonth(targetResolved.parts.year, targetResolved.parts.month),
      )
    );
  }

  if (recurringRule.frequency === 'yearly') {
    const diffYears = targetResolved.parts.year - startResolved.parts.year;
    if (diffYears < 0 || diffYears % interval !== 0) {
      return false;
    }
    return (
      targetResolved.parts.month === startResolved.parts.month
      && targetResolved.parts.day
        === Math.min(
          startResolved.parts.day,
          getUtcDaysInMonth(targetResolved.parts.year, targetResolved.parts.month),
        )
    );
  }

  return false;
};

export const resolveTasksForDateRange = (
  snapshot: SnapshotLike,
  options: ResolveTasksForDateRangeOptions,
): Task[] => {
  const startResolved = resolveCalendarParts(options.startDate);
  const endResolved = resolveCalendarParts(options.endDate);
  if (!startResolved || !endResolved) {
    return [];
  }

  const rawTotalRangeDays = diffCalendarDaysUtc(startResolved.ymd, endResolved.ymd);
  if (rawTotalRangeDays === null || rawTotalRangeDays < 0) {
    return [];
  }
  const totalRangeDays = Math.min(rawTotalRangeDays, MAX_RECURRING_RANGE_DAYS);

  const normalizedOccurrences = normalizeOccurrenceRecords(snapshot.taskOccurrences)
    .filter((record) => !record.deletedAt);
  const occurrencesById = new Map(
    normalizedOccurrences.map((record) => [record.id, record] as const),
  );
  const recurringTasks = snapshot.tasks.filter(
    (task) => task.dateMode === 'recurring' && task.recurringRule && !task.deletedAt && !task.archived,
  );
  const recurringTaskById = new Map(
    recurringTasks.map((task) => [task.id, task] as const),
  );
  const resolved: Task[] = [];
  const emittedIds = new Set<string>();

  const resolvedStartOfWeek = resolveSnapshotStartOfWeek(snapshot, options.startOfWeek);
  recurringTasks.forEach((task) => {
    const anchorStart = task.startDate || task.planDate;
    if (!anchorStart) {
      return;
    }

    let minOffset = 0;
    let maxOffset = totalRangeDays;

    const taskStartResolved = resolveCalendarParts(anchorStart);
    if (!taskStartResolved) {
      return;
    }
    const startOffset = diffCalendarDaysUtc(startResolved.ymd, taskStartResolved.ymd);
    if (startOffset === null) {
      return;
    }
    if (startOffset > minOffset) {
      minOffset = startOffset;
    }

    if (task.endDate) {
      const taskEndResolved = resolveCalendarParts(task.endDate);
      if (taskEndResolved) {
        const endOffset = diffCalendarDaysUtc(startResolved.ymd, taskEndResolved.ymd);
        if (endOffset !== null && endOffset < maxOffset) {
          maxOffset = endOffset;
        }
      }
    }

    if (task.recurringRule?.until) {
      if (!isValidCalendarDate(task.recurringRule.until)) {
        return;
      }
      const untilOffset = diffCalendarDaysUtc(startResolved.ymd, task.recurringRule.until);
      if (untilOffset !== null && untilOffset < maxOffset) {
        maxOffset = untilOffset;
      }
    }

    if (minOffset > maxOffset) {
      return;
    }

    for (let offset = minOffset; offset <= maxOffset; offset += 1) {
      const occurrenceDate = addUtcCalendarDays(startResolved.parts, offset);
      if (matchesRecurringTaskOnDate(task, occurrenceDate, { startOfWeek: resolvedStartOfWeek })) {
        const occurrence = occurrencesById.get(
          buildTaskOccurrenceRecordId(task.id, occurrenceDate),
        );
        const status = resolveOccurrenceStatus(task.status, occurrence);
        const effectiveDate = resolveOccurrenceEffectiveDate(occurrenceDate, occurrence);
        if (
          status !== 'skipped'
          && isValidCalendarDate(effectiveDate)
          && !isOccurrenceSuppressedByUntil(task, status, effectiveDate)
          && effectiveDate >= startResolved.ymd
          && effectiveDate <= endResolved.ymd
        ) {
          const view = buildOccurrenceTaskView(task, occurrenceDate, occurrence);
          if (!emittedIds.has(view.id)) {
            emittedIds.add(view.id);
            resolved.push(view);
          }
        }
      }
    }
  });

  normalizedOccurrences.forEach((occurrence) => {
    if (!occurrence.effectiveDate || !isValidCalendarDate(occurrence.effectiveDate)) {
      return;
    }

    if (!isValidCalendarDate(occurrence.occurrenceDate)) {
      return;
    }

    if (occurrence.effectiveDate < startResolved.ymd || occurrence.effectiveDate > endResolved.ymd) {
      return;
    }

    const task = recurringTaskById.get(occurrence.taskId);
    if (!task) {
      return;
    }

    const status = resolveOccurrenceStatus(task.status, occurrence);
    if (status === 'skipped') {
      return;
    }

    if (isOccurrenceSuppressedByUntil(task, status, occurrence.effectiveDate)) {
      return;
    }

    const occurrenceId = buildTaskOccurrenceRecordId(task.id, occurrence.occurrenceDate);
    if (emittedIds.has(occurrenceId)) {
      return;
    }

    emittedIds.add(occurrenceId);
    resolved.push(buildOccurrenceTaskView(task, occurrence.occurrenceDate, occurrence));
  });

  return resolved.sort(compareTaskViews);
};

function isOccurrenceSuppressedByUntil(
  task: Task,
  status: Task['status'] | 'skipped',
  effectiveDate: string,
): boolean {
  const until = task.recurringRule?.until;
  if (!until) {
    return false;
  }
  if (!isValidCalendarDate(until)) {
    return true;
  }
  return status !== 'completed' && effectiveDate > until;
}

export const resolveTasksForDate = (
  snapshot: SnapshotLike,
  date: string,
  options?: { startOfWeek?: 0 | 1 },
): Task[] => resolveTasksForDateRange(snapshot, {
  startDate: date,
  endDate: date,
  startOfWeek: options?.startOfWeek,
});

export const resolveRecurringOccurrenceTask = (
  snapshot: SnapshotLike,
  taskId: string,
  occurrenceDate: string,
  options?: { startOfWeek?: 0 | 1 },
): Task | undefined => {
  if (!isValidCalendarDate(occurrenceDate)) {
    return undefined;
  }

  const task = snapshot.tasks.find(
    (item) =>
      item.id === taskId
      && item.dateMode === 'recurring'
      && item.recurringRule
      && !item.deletedAt
      && !item.archived,
  );
  if (!task) {
    return undefined;
  }

  const occurrence = normalizeOccurrenceRecords(snapshot.taskOccurrences).find(
    (item) => item.id === buildTaskOccurrenceRecordId(taskId, occurrenceDate) && !item.deletedAt,
  );

  const status = resolveOccurrenceStatus(task.status, occurrence);
  if (status === 'skipped') {
    return undefined;
  }

  const effectiveDate = resolveOccurrenceEffectiveDate(occurrenceDate, occurrence);
  if (!isValidCalendarDate(effectiveDate)) {
    return undefined;
  }

  if (isOccurrenceSuppressedByUntil(task, status, effectiveDate)) {
    return undefined;
  }

  if (
    !occurrence?.effectiveDate
    && !matchesRecurringTaskOnDate(task, occurrenceDate, {
      startOfWeek: resolveSnapshotStartOfWeek(snapshot, options?.startOfWeek),
    })
  ) {
    return undefined;
  }

  return buildOccurrenceTaskView(task, occurrenceDate, occurrence);
};

const buildOccurrenceFromLegacyTask = (
  parentTask: Task,
  legacyTask: Task,
): TaskOccurrenceRecord | null => {
  const occurrenceDate = legacyTask.startDate;
  if (!occurrenceDate) {
    return null;
  }

  const record: TaskOccurrenceRecord = {
    id: buildTaskOccurrenceRecordId(parentTask.id, occurrenceDate),
    taskId: parentTask.id,
    occurrenceDate,
    createdAt: legacyTask.createdAt,
    updatedAt: legacyTask.updatedAt,
  };

  if (legacyTask.planDate && legacyTask.planDate !== occurrenceDate) {
    record.effectiveDate = legacyTask.planDate;
  }

  if (legacyTask.deletedAt) {
    record.statusOverride = 'skipped';
  } else if (legacyTask.status !== 'todo') {
    record.statusOverride = legacyTask.status;
  }

  if (legacyTask.title !== parentTask.title) {
    record.titleOverride = legacyTask.title;
  }

  if ((legacyTask.description ?? '') !== (parentTask.description ?? '')) {
    record.descriptionOverride = legacyTask.description?.length
      ? legacyTask.description
      : null;
  }

  if ((legacyTask.startTime ?? '') !== (parentTask.startTime ?? '')) {
    record.startTimeOverride = legacyTask.startTime ?? null;
  }

  if ((legacyTask.endTime ?? '') !== (parentTask.endTime ?? '')) {
    record.endTimeOverride = legacyTask.endTime ?? null;
  }

  if ((legacyTask.scene ?? null) !== (parentTask.scene ?? null)) {
    record.sceneOverride = legacyTask.scene ?? null;
  }

  if ((legacyTask.quadrant ?? null) !== (parentTask.quadrant ?? null)) {
    record.quadrantOverride = legacyTask.quadrant ?? null;
  }

  if ((legacyTask.estimatedTime ?? null) !== (parentTask.estimatedTime ?? null)) {
    record.estimatedTimeOverride = legacyTask.estimatedTime ?? null;
  }

  if ((legacyTask.color ?? null) !== (parentTask.color ?? null)) {
    record.colorOverride = legacyTask.color ?? null;
  }

  return record;
};

export const migrateLegacyRecurringTaskInstances = (
  snapshot: SnapshotLike,
): MigrationResult => {
  const recurringTasks = snapshot.tasks.filter(
    (task) => task.dateMode === 'recurring' && task.recurringRule && !task.deletedAt && !task.archived,
  );
  const recurringTaskMap = new Map(recurringTasks.map((task) => [task.id, task] as const));
  const existingOccurrences = normalizeOccurrenceRecords(snapshot.taskOccurrences);
  const nextOccurrences = [...existingOccurrences];
  const migratedChildTaskIds = new Set<string>();

  snapshot.tasks.forEach((task) => {
    if (!task.parentTaskId) {
      return;
    }

    const parentTask = recurringTaskMap.get(task.parentTaskId);
    if (!parentTask) {
      return;
    }

    const nextRecord = buildOccurrenceFromLegacyTask(parentTask, task);
    if (!nextRecord) {
      return;
    }

    const existingIndex = nextOccurrences.findIndex((item) => item.id === nextRecord.id);
    if (existingIndex >= 0) {
      nextOccurrences[existingIndex] = {
        ...nextOccurrences[existingIndex],
        ...nextRecord,
      };
    } else {
      nextOccurrences.push(nextRecord);
    }
    migratedChildTaskIds.add(task.id);
  });

  if (migratedChildTaskIds.size === 0) {
    return {
      changed: false,
      tasks: snapshot.tasks,
      taskOccurrences: existingOccurrences,
    };
  }

  return {
    changed: true,
    tasks: snapshot.tasks.filter((task) => !migratedChildTaskIds.has(task.id)),
    taskOccurrences: nextOccurrences.sort((left, right) => left.id.localeCompare(right.id)),
  };
};
