import type { DBData, ProgressRecord, ProgressUnitType, Task } from '../types';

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
