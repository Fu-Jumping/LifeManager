import type { Task, TaskOccurrenceRecord } from '../types';
import { isValidCalendarDate } from '../utils/logicalDate';
import { matchesRecurringTaskOnDate } from '../services/recurringTasks';

const normalizeByDay = (byDay?: number[]): string => (
  Array.isArray(byDay)
    ? [...new Set(byDay.map((day) => (day === 7 ? 0 : day)))].sort((a, b) => a - b).join(',')
    : ''
);

export const hasRecurringScheduleChanged = (prev: Task, next: Task): boolean => (
  (prev.startDate || prev.planDate || '') !== (next.startDate || next.planDate || '')
  || prev.recurringRule?.frequency !== next.recurringRule?.frequency
  || Math.max(1, Math.floor(prev.recurringRule?.interval || 1))
    !== Math.max(1, Math.floor(next.recurringRule?.interval || 1))
  || (prev.recurringRule?.until ?? '') !== (next.recurringRule?.until ?? '')
  || normalizeByDay(prev.recurringRule?.byDay) !== normalizeByDay(next.recurringRule?.byDay)
);

export interface ReconcileRecurringOccurrencesInput {
  previousTask: Task;
  nextTask: Task;
  taskOccurrences: readonly TaskOccurrenceRecord[];
  startOfWeek: 0 | 1;
  logicalToday: string;
  nowIso: string;
}

export interface ReconcileRecurringOccurrencesResult {
  changed: boolean;
  nextTaskOccurrences: TaskOccurrenceRecord[];
  previousChangedOccurrences: TaskOccurrenceRecord[];
}

/**
 * 统一对账周期任务规则变更后的单日实例（UI 与 AI/MCP 共用）：
 * 1. 从周期模式切换为非周期模式时，软删除该模板全部未删除实例；
 * 2. 仍为周期模式且规则变动时：
 *    - 未改期且不再命中新规则的实例：已完成者固定 effectiveDate 保留历史打卡，未完成者软删除；
 *    - 已改期但落在提前的新 until 之后、尚未完成且不早于逻辑今日的实例：软删除避免遗留幽灵日程。
 */
export const reconcileRecurringOccurrencesForTaskChange = ({
  previousTask,
  nextTask,
  taskOccurrences,
  startOfWeek,
  logicalToday,
  nowIso,
}: ReconcileRecurringOccurrencesInput): ReconcileRecurringOccurrencesResult => {
  if (
    previousTask.dateMode !== 'recurring'
    || Boolean(previousTask.occurrenceMeta)
    || Boolean(nextTask.occurrenceMeta)
    || taskOccurrences.length === 0
    || (nextTask.dateMode === 'recurring' && !hasRecurringScheduleChanged(previousTask, nextTask))
  ) {
    return {
      changed: false,
      nextTaskOccurrences: taskOccurrences as TaskOccurrenceRecord[],
      previousChangedOccurrences: [],
    };
  }

  let changed = false;
  const previousChangedOccurrences: TaskOccurrenceRecord[] = [];
  const nextTaskOccurrences = taskOccurrences.map((record) => {
    if (record.deletedAt || record.taskId !== nextTask.id) {
      return record;
    }
    if (nextTask.dateMode !== 'recurring') {
      changed = true;
      previousChangedOccurrences.push(structuredClone(record));
      return {
        ...record,
        updatedAt: nowIso,
        deletedAt: nowIso,
      };
    }
    if (
      !record.effectiveDate
      && !matchesRecurringTaskOnDate(nextTask, record.occurrenceDate, { startOfWeek })
    ) {
      changed = true;
      previousChangedOccurrences.push(structuredClone(record));
      if (record.statusOverride === 'completed') {
        return {
          ...record,
          effectiveDate: record.occurrenceDate,
          updatedAt: nowIso,
        };
      }
      return {
        ...record,
        updatedAt: nowIso,
        deletedAt: nowIso,
      };
    }
    if (
      record.effectiveDate
      && nextTask.recurringRule?.until
      && isValidCalendarDate(nextTask.recurringRule.until)
      && record.effectiveDate > nextTask.recurringRule.until
      && record.statusOverride !== 'completed'
      && record.effectiveDate >= logicalToday
    ) {
      changed = true;
      previousChangedOccurrences.push(structuredClone(record));
      return {
        ...record,
        updatedAt: nowIso,
        deletedAt: nowIso,
      };
    }
    return record;
  });

  return {
    changed,
    nextTaskOccurrences,
    previousChangedOccurrences,
  };
};
