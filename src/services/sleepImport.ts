import { v4 as uuidv4 } from 'uuid';
import type {
  SleepImportBatchResult,
  SleepImportConflict,
  SleepImportRowDraft,
  SleepImportVendor,
  SleepQuality,
  SleepRecord,
  SleepRecordSource,
} from '../types';

export interface ParsedCsvTable {
  headers: string[];
  rows: Record<string, string>[];
}

export interface SleepImportColumnMapping {
  date: string;
  bedTime: string;
  wakeTime: string;
  quality?: string;
  memo?: string;
  sleepLatencyMinutes?: string;
  nightAwakenings?: string;
  wakeEnergy?: string;
}

const normalizeHeader = (value: string): string =>
  value.trim().toLowerCase().replace(/\s+/g, '');

const parseCsvLine = (line: string): string[] => {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];

    if (char === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ',' && !inQuotes) {
      values.push(current.trim());
      current = '';
      continue;
    }

    current += char;
  }

  values.push(current.trim());
  return values;
};

export const parseCsvTable = (csvText: string): ParsedCsvTable => {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) {
    return { headers: [], rows: [] };
  }

  const headers = parseCsvLine(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const row: Record<string, string> = {};
    headers.forEach((header, headerIndex) => {
      row[header] = values[headerIndex] ?? '';
    });
    return row;
  });

  return { headers, rows };
};

const normalizeDate = (value?: string): string | null => {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  const directMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const slashMatch = trimmed.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  const dotMatch = trimmed.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})$/);
  const match = directMatch ?? slashMatch ?? dotMatch;
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    !Number.isInteger(year)
    || !Number.isInteger(month)
    || !Number.isInteger(day)
    || month < 1
    || month > 12
    || day < 1
    || day > 31
  ) {
    return null;
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year
    || probe.getUTCMonth() !== month - 1
    || probe.getUTCDate() !== day
  ) {
    return null;
  }

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

const normalizeTime = (value?: string): string | null => {
  if (!value) {
    return null;
  }

  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) {
    return null;
  }

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (
    !Number.isInteger(hour)
    || !Number.isInteger(minute)
    || hour < 0
    || hour > 23
    || minute < 0
    || minute > 59
  ) {
    return null;
  }

  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

const parseOptionalNumber = (value?: string): number | undefined => {
  if (!value || value.trim().length === 0) {
    return undefined;
  }
  const number = Number(value.trim());
  return Number.isFinite(number) ? number : undefined;
};

const parseOptionalScaleValue = (
  value: string | undefined,
): 1 | 2 | 3 | 4 | 5 | undefined => {
  const number = parseOptionalNumber(value);
  if (!number) {
    return undefined;
  }
  if (number < 1 || number > 5) {
    return undefined;
  }
  return number as 1 | 2 | 3 | 4 | 5;
};

const resolveDurationMinutes = (bedTime: string, wakeTime: string): number => {
  const [bedHour, bedMinute] = bedTime.split(':').map(Number);
  const [wakeHour, wakeMinute] = wakeTime.split(':').map(Number);
  const bedTotal = bedHour * 60 + bedMinute;
  const wakeTotal = wakeHour * 60 + wakeMinute;
  const rawDiff = wakeTotal - bedTotal;
  return rawDiff < 0 ? rawDiff + 24 * 60 : rawDiff;
};

const findColumn = (headers: string[], candidates: string[]): string | null => {
  const normalizedHeaderMap = new Map(
    headers.map((header) => [normalizeHeader(header), header] as const),
  );
  for (const candidate of candidates) {
    const found = normalizedHeaderMap.get(normalizeHeader(candidate));
    if (found) {
      return found;
    }
  }
  return null;
};

const vendorMappings: Record<
  Exclude<SleepImportVendor, 'mapped'>,
  {
    date: string[];
    bedTime: string[];
    wakeTime: string[];
    quality: string[];
    memo: string[];
    sleepLatencyMinutes: string[];
    nightAwakenings: string[];
    wakeEnergy: string[];
  }
> = {
  huawei: {
    date: ['日期', '睡眠日期', 'date'],
    bedTime: ['入睡时间', '睡眠开始', '开始时间', 'bedtime', 'starttime'],
    wakeTime: ['起床时间', '睡眠结束', '结束时间', 'waketime', 'endtime'],
    quality: ['睡眠质量', '质量', '评分', 'quality', 'score'],
    memo: ['备注', 'note', 'memo'],
    sleepLatencyMinutes: ['入睡耗时', '入睡时长', 'latency', 'sleeplatencyminutes'],
    nightAwakenings: ['夜醒次数', '清醒次数', 'awakenings', 'nightawakenings'],
    wakeEnergy: ['起床精力', '精力', 'wakeenergy'],
  },
  xiaomi: {
    date: ['日期', 'date'],
    bedTime: ['入睡时间', '入睡', 'starttime', 'sleepstart'],
    wakeTime: ['醒来时间', '起床时间', 'endtime', 'sleepend'],
    quality: ['睡眠质量', '睡眠评分', 'quality', 'score'],
    memo: ['备注', '备注信息', 'note', 'memo'],
    sleepLatencyMinutes: ['入睡耗时', 'sleep_latency', 'latency'],
    nightAwakenings: ['夜醒次数', 'awakenings', 'wake_count'],
    wakeEnergy: ['起床精力', 'morning_energy', 'wakeenergy'],
  },
};

const parseDraftRows = (
  rows: Record<string, string>[],
  mapping: SleepImportColumnMapping,
  source: SleepRecordSource,
): SleepImportRowDraft[] => rows.flatMap((row) => {
  const date = normalizeDate(row[mapping.date]);
  const bedTime = normalizeTime(row[mapping.bedTime]);
  const wakeTime = normalizeTime(row[mapping.wakeTime]);
  if (!date || !bedTime || !wakeTime) {
    return [];
  }
  if (bedTime === wakeTime || resolveDurationMinutes(bedTime, wakeTime) <= 0) {
    return [];
  }

  const quality = parseOptionalScaleValue(mapping.quality ? row[mapping.quality] : undefined) as SleepQuality | undefined;

  return [{
    date,
    bedTime,
    wakeTime,
    quality,
    memo: mapping.memo ? row[mapping.memo]?.trim() || undefined : undefined,
    sleepLatencyMinutes: parseOptionalNumber(mapping.sleepLatencyMinutes ? row[mapping.sleepLatencyMinutes] : undefined),
    nightAwakenings: parseOptionalNumber(mapping.nightAwakenings ? row[mapping.nightAwakenings] : undefined),
    wakeEnergy: parseOptionalScaleValue(mapping.wakeEnergy ? row[mapping.wakeEnergy] : undefined),
    source,
  }];
});

export const parseVendorSleepCsv = (
  vendor: Exclude<SleepImportVendor, 'mapped'>,
  table: ParsedCsvTable,
): SleepImportRowDraft[] | null => {
  const mappingConfig = vendorMappings[vendor];
  const mapping: SleepImportColumnMapping = {
    date: findColumn(table.headers, mappingConfig.date) ?? '',
    bedTime: findColumn(table.headers, mappingConfig.bedTime) ?? '',
    wakeTime: findColumn(table.headers, mappingConfig.wakeTime) ?? '',
    quality: findColumn(table.headers, mappingConfig.quality) ?? undefined,
    memo: findColumn(table.headers, mappingConfig.memo) ?? undefined,
    sleepLatencyMinutes: findColumn(table.headers, mappingConfig.sleepLatencyMinutes) ?? undefined,
    nightAwakenings: findColumn(table.headers, mappingConfig.nightAwakenings) ?? undefined,
    wakeEnergy: findColumn(table.headers, mappingConfig.wakeEnergy) ?? undefined,
  };

  if (!mapping.date || !mapping.bedTime || !mapping.wakeTime) {
    return null;
  }

  const source = vendor === 'huawei' ? 'import-huawei' : 'import-xiaomi';
  const drafts = parseDraftRows(table.rows, mapping, source);
  return drafts.length > 0 ? drafts : null;
};

export const parseMappedSleepCsv = (
  table: ParsedCsvTable,
  mapping: SleepImportColumnMapping,
): SleepImportRowDraft[] => parseDraftRows(table.rows, mapping, 'import-mapped');

export const mergeSleepImportBatch = (
  existingRecords: SleepRecord[],
  drafts: SleepImportRowDraft[],
  nowIso: string,
): { records: SleepRecord[]; result: SleepImportBatchResult } => {
  const records: SleepRecord[] = [];
  const conflicts: SleepImportConflict[] = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;

  const dedupedDraftsByDate = new Map<string, SleepImportRowDraft>();
  drafts.forEach((draft) => {
    if (draft.bedTime === draft.wakeTime || resolveDurationMinutes(draft.bedTime, draft.wakeTime) <= 0) {
      skipped += 1;
      return;
    }

    const previous = dedupedDraftsByDate.get(draft.date);
    if (!previous) {
      dedupedDraftsByDate.set(draft.date, draft);
      return;
    }

    skipped += 1;
    dedupedDraftsByDate.set(draft.date, {
      ...previous,
      ...draft,
      quality: draft.quality ?? previous.quality,
      memo: draft.memo ?? previous.memo,
      sleepLatencyMinutes: draft.sleepLatencyMinutes ?? previous.sleepLatencyMinutes,
      nightAwakenings: draft.nightAwakenings ?? previous.nightAwakenings,
      wakeEnergy: draft.wakeEnergy ?? previous.wakeEnergy,
      source: draft.source ?? previous.source,
    });
  });

  dedupedDraftsByDate.forEach((draft) => {
    const existing = existingRecords.find((record) => (
      !record.deletedAt && record.date === draft.date
    ));

    if (!existing) {
      records.push({
        id: uuidv4(),
        date: draft.date,
        bedTime: draft.bedTime,
        wakeTime: draft.wakeTime,
        duration: resolveDurationMinutes(draft.bedTime, draft.wakeTime),
        quality: draft.quality ?? 3,
        tags: [],
        memo: draft.memo,
        sleepLatencyMinutes: draft.sleepLatencyMinutes,
        nightAwakenings: draft.nightAwakenings,
        wakeEnergy: draft.wakeEnergy,
        naps: [],
        source: draft.source ?? 'import-mapped',
        sourceUpdatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      });
      created += 1;
      return;
    }

    const isManual = (existing.source ?? 'manual') === 'manual';
    if (isManual) {
      const merged: SleepRecord = {
        ...existing,
        sleepLatencyMinutes: existing.sleepLatencyMinutes ?? draft.sleepLatencyMinutes,
        nightAwakenings: existing.nightAwakenings ?? draft.nightAwakenings,
        wakeEnergy: existing.wakeEnergy ?? draft.wakeEnergy,
        memo: existing.memo ?? draft.memo,
        source: 'manual',
        sourceUpdatedAt: existing.sourceUpdatedAt ?? existing.updatedAt,
        updatedAt: nowIso,
      };
      records.push(merged);
      conflicts.push({
        date: draft.date,
        existingRecordId: existing.id,
        reason: 'manual-priority-merge',
      });
      updated += 1;
      return;
    }

    const next: SleepRecord = {
      ...existing,
      bedTime: draft.bedTime,
      wakeTime: draft.wakeTime,
      duration: resolveDurationMinutes(draft.bedTime, draft.wakeTime),
      quality: draft.quality ?? existing.quality,
      memo: draft.memo ?? existing.memo,
      sleepLatencyMinutes: draft.sleepLatencyMinutes ?? existing.sleepLatencyMinutes,
      nightAwakenings: draft.nightAwakenings ?? existing.nightAwakenings,
      wakeEnergy: draft.wakeEnergy ?? existing.wakeEnergy,
      source: draft.source ?? existing.source ?? 'import-mapped',
      sourceUpdatedAt: nowIso,
      updatedAt: nowIso,
    };
    records.push(next);
    updated += 1;
  });

  if (drafts.length === 0 && skipped === 0) {
    skipped += 1;
  }

  return {
    records,
    result: {
      created,
      updated,
      skipped,
      conflicts,
    },
  };
};
