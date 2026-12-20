import dayjs from 'dayjs';
import type { DBData, Task, TaskOccurrenceRecord, TaskStatus } from '../types';
import { isValidCalendarDate } from '../utils/logicalDate';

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

const NULLISH_DELETED = [undefined, null] as const;

const ACTIVE_TASK_STATUSES: TaskStatus[] = ['todo', 'completed', 'blocked', 'in_review'];

export const buildTaskOccurrenceRecordId = (
  taskId: string,
  occurrenceDate: string,
): string => `${taskId}:${occurrenceDate}`;

const isDeleted = (value?: string | null): boolean => !NULLISH_DELETED.includes(value as never);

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
  baseStatus: TaskStatus,
  occurrence?: TaskOccurrenceRecord,
): TaskStatus | 'skipped' => {
  const override = occurrence?.statusOverride;
  if (override === 'skipped') {
    return 'skipped';
  }
  if (override && ACTIVE_TASK_STATUSES.includes(override)) {
    return override;
  }
  return baseStatus;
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

const getWeekStart = (date: dayjs.Dayjs, startOfWeek: 0 | 1): dayjs.Dayjs => {
  const offset = (date.day() - startOfWeek + 7) % 7;
  return date.subtract(offset, 'day').startOf('day');
};

export const matchesRecurringTaskOnDate = (
  task: Task,
  date: string,
  options?: { startOfWeek?: 0 | 1 },
): boolean => {
  const { recurringRule, startDate } = task;
  if (task.deletedAt || task.dateMode !== 'recurring' || !recurringRule || !startDate) {
    return false;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(date) && !isValidCalendarDate(date)) {
    return false;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(startDate) && !isValidCalendarDate(startDate)) {
    return false;
  }

  const target = dayjs(date).startOf('day');
  const start = dayjs(startDate).startOf('day');
  if (!target.isValid() || !start.isValid() || target.isBefore(start, 'day')) {
    return false;
  }

  if (recurringRule.until) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(recurringRule.until) && !isValidCalendarDate(recurringRule.until)) {
      return false;
    }
    const until = dayjs(recurringRule.until).startOf('day');
    if (until.isValid() && target.isAfter(until, 'day')) {
      return false;
    }
  }

  const interval = Math.max(1, Math.floor(recurringRule.interval || 1));

  if (recurringRule.frequency === 'daily') {
    return target.diff(start, 'day') % interval === 0;
  }

  if (recurringRule.frequency === 'weekly') {
    const startOfWeek: 0 | 1 = options?.startOfWeek === 0 ? 0 : 1;
    const diffWeeks = Math.round(
      getWeekStart(target, startOfWeek).diff(getWeekStart(start, startOfWeek), 'day') / 7,
    );
    if (diffWeeks < 0 || diffWeeks % interval !== 0) {
      return false;
    }

    if (recurringRule.byDay?.length) {
      const normalizedDays = recurringRule.byDay.map((day) => (day === 7 ? 0 : day));
      return normalizedDays.includes(target.day());
    }

    return target.day() === start.day();
  }

  if (recurringRule.frequency === 'monthly') {
    const diffMonths =
      (target.year() - start.year()) * 12 + (target.month() - start.month());
    if (diffMonths < 0 || diffMonths % interval !== 0) {
      return false;
    }
    return target.date() === Math.min(start.date(), target.daysInMonth());
  }

  if (recurringRule.frequency === 'yearly') {
    const diffYears = target.year() - start.year();
    if (diffYears < 0 || diffYears % interval !== 0) {
      return false;
    }
    return (
      target.month() === start.month()
      && target.date() === Math.min(start.date(), target.daysInMonth())
    );
  }

  return false;
};

export const resolveTasksForDateRange = (
  snapshot: SnapshotLike,
  options: ResolveTasksForDateRangeOptions,
): Task[] => {
  const normalizedOccurrences = normalizeOccurrenceRecords(snapshot.taskOccurrences)
    .filter((record) => !record.deletedAt);
  const occurrencesById = new Map(
    normalizedOccurrences
      .filter((record) => !record.deletedAt)
      .map((record) => [record.id, record] as const),
  );
  const resolved: Task[] = [];
  const start = dayjs(options.startDate);
  const end = dayjs(options.endDate);

  const resolvedStartOfWeek = resolveSnapshotStartOfWeek(snapshot, options.startOfWeek);
  snapshot.tasks
    .filter((task) => task.dateMode === 'recurring' && task.recurringRule && !task.deletedAt)
    .forEach((task) => {
      let cursor = start.clone();
      while (cursor.isBefore(end, 'day') || cursor.isSame(end, 'day')) {
        const occurrenceDate = cursor.format('YYYY-MM-DD');
        if (matchesRecurringTaskOnDate(task, occurrenceDate, { startOfWeek: resolvedStartOfWeek })) {
          const occurrence = occurrencesById.get(
            buildTaskOccurrenceRecordId(task.id, occurrenceDate),
          );
          const status = resolveOccurrenceStatus(task.status, occurrence);
          const effectiveDate = resolveOccurrenceEffectiveDate(occurrenceDate, occurrence);
          if (
            status !== 'skipped'
            && effectiveDate >= options.startDate
            && effectiveDate <= options.endDate
          ) {
            resolved.push(buildOccurrenceTaskView(task, occurrenceDate, occurrence));
          }
        }
        cursor = cursor.add(1, 'day');
      }
    });

  normalizedOccurrences.forEach((occurrence) => {
    if (!occurrence.effectiveDate) {
      return;
    }

    if (occurrence.effectiveDate < options.startDate || occurrence.effectiveDate > options.endDate) {
      return;
    }

    const task = snapshot.tasks.find(
      (item) =>
        item.id === occurrence.taskId
        && item.dateMode === 'recurring'
        && item.recurringRule
        && !item.deletedAt,
    );

    if (!task) {
      return;
    }

    if (!matchesRecurringTaskOnDate(task, occurrence.occurrenceDate, { startOfWeek: resolvedStartOfWeek })) {
      return;
    }

    const status = resolveOccurrenceStatus(task.status, occurrence);
    if (status === 'skipped') {
      return;
    }

    const occurrenceId = buildTaskOccurrenceRecordId(task.id, occurrence.occurrenceDate);
    if (resolved.some((item) => item.id === occurrenceId)) {
      return;
    }

    resolved.push(buildOccurrenceTaskView(task, occurrence.occurrenceDate, occurrence));
  });

  return resolved.sort(compareTaskViews);
};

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
  const task = snapshot.tasks.find(
    (item) =>
      item.id === taskId
      && item.dateMode === 'recurring'
      && item.recurringRule
      && !item.deletedAt,
  );
  if (!task) {
    return undefined;
  }

  const occurrence = normalizeOccurrenceRecords(snapshot.taskOccurrences).find(
    (item) => item.id === buildTaskOccurrenceRecordId(taskId, occurrenceDate) && !item.deletedAt,
  );

  if (occurrence?.statusOverride === 'skipped') {
    return undefined;
  }

  if (
    !occurrence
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
  } else if (legacyTask.status !== parentTask.status) {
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
    (task) => task.dateMode === 'recurring' && task.recurringRule && !task.deletedAt,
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
