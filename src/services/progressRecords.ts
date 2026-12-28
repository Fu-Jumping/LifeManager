import type { DBData, ProgressRecord, ProgressUnitType, Task } from '../types';
import { clampDaysCount } from '../utils/dayCountProgress';
import { resolveProjectStartDate, syncProjectTask } from './projectRules';

export function getUnitTypeForTask(task: Task): ProgressUnitType {
  const cfg = task.progressConfig;
  if (!cfg) return 'count';
  if (cfg.type === 'time') return cfg.unit === '天' ? 'day' : 'minute';
  if (cfg.unit === '天') return 'day';
  return 'count';
}

export function sumTaskProgress(taskId: string, records: ProgressRecord[], unitType: ProgressUnitType): number {
  return records
    .filter(r => r.taskId === taskId && r.unitType === unitType && !r.deletedAt && Number.isFinite(r.delta))
    .reduce((acc, cur) => acc + cur.delta, 0);
}

export function migrateLegacyTaskLogsToRecords(db: DBData): DBData {
  const tasks = db.tasks || [];
  const existing = db.progressRecords || [];
  const existingIds = new Set(existing.map(r => r.id));
  const added: ProgressRecord[] = [];

  tasks.forEach((t) => {
    if (t.dateMode !== 'progress') return;
    const logs = t.progressConfig?.logs || [];
    if (!Array.isArray(logs) || logs.length === 0) return;

    const unitType = getUnitTypeForTask(t);
    const cfg = t.progressConfig;
    const seenTimestampCounts = new Map<string, number>();
    logs.forEach((log) => {
      const tsKey = String(log.timestamp);
      const occIdx = seenTimestampCounts.get(tsKey) ?? 0;
      seenTimestampCounts.set(tsKey, occIdx + 1);
      const legacyId = `${t.id}:${tsKey}`;
      const id = `${legacyId}:${occIdx}`;
      if (occIdx === 0 && existingIds.has(legacyId)) return;
      if (existingIds.has(id)) return;
      const rawValue: unknown = log.value;
      const numericValue = typeof rawValue === 'number'
        ? rawValue
        : (typeof rawValue === 'string' && rawValue.trim() !== '' ? Number(rawValue) : Number.NaN);
      if (!Number.isFinite(numericValue)) return;
      const delta = unitType === 'minute' && cfg?.type === 'time' && cfg.unit === '小时'
        ? Math.round(numericValue * 60)
        : numericValue;
      if (!Number.isFinite(delta)) return;
      existingIds.add(id);
      const parsedTimestamp = new Date(log.timestamp as string | number | Date).getTime();
      const safeCreatedAt = Number.isFinite(parsedTimestamp)
        ? new Date(parsedTimestamp).toISOString()
        : (t.updatedAt || t.createdAt || '1970-01-01T00:00:00.000Z');
      added.push({
        id,
        taskId: t.id,
        date: log.date,
        unitType,
        delta,
        source: 'import',
        createdAt: safeCreatedAt,
      });
    });
  });

  if (added.length === 0) return db;
  return { ...db, progressRecords: [...existing, ...added] };
}

/**
 * 计算任务处于回收站期间（deletedAtMs 之后）非专注来源的 day/count 进度流水净变化。
 * 删除后新增记 +delta；删除前存在而在删除期间被软删（例如“撤销”轻提示）记 -delta。
 */
export function computeNonFocusProgressDeltaWhileDeleted(
  records: readonly ProgressRecord[],
  taskId: string,
  unitType: 'day' | 'count',
  deletedAtMs: number,
): number {
  if (!Number.isFinite(deletedAtMs)) {
    return 0;
  }
  return records
    .filter((record) => record.taskId === taskId && record.unitType === unitType && record.source !== 'focus')
    .reduce((sum, record) => {
      const delta = Number.isFinite(Number(record.delta)) ? Number(record.delta) : 0;
      if (delta === 0) {
        return sum;
      }
      const createdMs = record.createdAt ? Date.parse(record.createdAt) : Number.NaN;
      const recDeletedMs = record.deletedAt ? Date.parse(record.deletedAt) : Number.NaN;
      if (!record.deletedAt && Number.isFinite(createdMs) && createdMs > deletedAtMs) {
        return sum + delta;
      }
      if (
        record.deletedAt
        && Number.isFinite(recDeletedMs)
        && recDeletedMs > deletedAtMs
        && (!Number.isFinite(createdMs) || createdMs <= deletedAtMs)
      ) {
        return sum - delta;
      }
      return sum;
    }, 0);
}

/**
 * 统一的“软删项目进度记录后回退项目数值”纯函数（前后端与 AI 端共用）。
 * 按当前值扣减被删记录的 delta，保留无对应流水的历史初始进度基线，并钳制在安全上限内。
 */
export function computeRevertedProjectTaskForDeletedProgressRecord(params: {
  owner: Task;
  deletedRecord: ProgressRecord;
  effectiveDate: string;
  dayStartHour: number;
  nowIso: string;
  maxSafeProgressValue: number;
}): Task | null {
  const { owner, deletedRecord, effectiveDate, dayStartHour, nowIso, maxSafeProgressValue } = params;
  if (!owner.progressConfig || owner.dateMode !== 'progress') {
    return null;
  }
  const ownerUnitType = getUnitTypeForTask(owner);
  const delta = Number.isFinite(Number(deletedRecord.delta)) ? Number(deletedRecord.delta) : 0;
  if (deletedRecord.unitType !== ownerUnitType || delta === 0) {
    return null;
  }

  let nextOwner: Task = owner;
  if (ownerUnitType === 'minute') {
    const rawCurrent = Math.round(owner.timeSpent || 0);
    const currentMinutes = Number.isFinite(rawCurrent) ? Math.max(0, rawCurrent) : 0;
    const revertedMinutes = Math.min(maxSafeProgressValue, Math.max(0, currentMinutes - delta));
    nextOwner = {
      ...owner,
      timeSpent: revertedMinutes,
      progressConfig: {
        ...owner.progressConfig,
        currentCount: revertedMinutes,
      },
      updatedAt: nowIso,
    };
  } else if (ownerUnitType === 'day') {
    const startDate = resolveProjectStartDate(owner, dayStartHour);
    const rawCurrentDays = Math.round(owner.progressConfig.currentCount || 0);
    const currentDays = Number.isFinite(rawCurrentDays) ? Math.max(0, rawCurrentDays) : 0;
    const revertedDays = clampDaysCount(
      Math.min(maxSafeProgressValue, Math.max(0, currentDays - delta)),
      startDate,
      effectiveDate,
    );
    nextOwner = {
      ...owner,
      progressConfig: {
        ...owner.progressConfig,
        currentCount: revertedDays,
      },
      updatedAt: nowIso,
    };
  } else {
    const rawCurrentCount = Math.round(owner.progressConfig.currentCount || 0);
    const currentCount = Number.isFinite(rawCurrentCount) ? Math.max(0, rawCurrentCount) : 0;
    const revertedCount = Math.min(maxSafeProgressValue, Math.max(0, currentCount - delta));
    nextOwner = {
      ...owner,
      progressConfig: {
        ...owner.progressConfig,
        currentCount: revertedCount,
      },
      updatedAt: nowIso,
    };
  }

  return syncProjectTask(nextOwner, effectiveDate, dayStartHour).task;
}
