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
import { formatLogicalDate, isValidCalendarDate, parseHourMinute } from '../utils/logicalDate';

export interface ParsedCsvTable {
  headers: string[];
  rows: Record<string, string>[];
  warnings?: string[];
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

const isClosingQuoteDelimiter = (input: string, startIndex: number): boolean => {
  let pos = startIndex;
  while (pos < input.length && (input[pos] === ' ' || input[pos] === '\t')) {
    pos += 1;
  }
  return pos >= input.length || input[pos] === ',' || input[pos] === '\r' || input[pos] === '\n';
};

const parseCsvRecords = (csvText: string): { records: string[][]; warnings: string[] } => {
  const input = csvText.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  const warnings: string[] = [];
  const warnedLines = new Set<number>();
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let atFieldStart = true;
  let quoteStartIndex = -1;
  let quoteStartLine = 1;
  let hasNewlineInQuotedField = false;
  let currentLine = 1;

  const pushField = () => {
    currentRow.push(currentField.trim());
    currentField = '';
    atFieldStart = true;
  };

  const pushRowIfNonEmpty = () => {
    if (currentRow.some((cell) => cell.length > 0)) {
      records.push(currentRow);
    }
    currentRow = [];
  };

  const rewindUnclosedQuote = (): number => {
    if (!warnedLines.has(quoteStartLine)) {
      warnedLines.add(quoteStartLine);
      warnings.push(`第 ${quoteStartLine} 行存在未闭合的双引号，已按逐行方式恢复解析，请检查预览结果`);
    }
    const resumeFrom = quoteStartIndex;
    currentField = '"';
    inQuotes = false;
    atFieldStart = false;
    hasNewlineInQuotedField = false;
    currentLine = quoteStartLine;
    quoteStartIndex = -1;
    return resumeFrom;
  };

  let index = 0;
  while (index <= input.length) {
    if (index === input.length) {
      if (inQuotes) {
        index = rewindUnclosedQuote() + 1;
        continue;
      }
      break;
    }

    const char = input[index];

    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          currentField += '"';
          index += 2;
          continue;
        }
        if (isClosingQuoteDelimiter(input, index + 1)) {
          inQuotes = false;
          quoteStartIndex = -1;
          hasNewlineInQuotedField = false;
          index += 1;
          continue;
        }
        if (hasNewlineInQuotedField) {
          index = rewindUnclosedQuote() + 1;
          continue;
        }
        currentField += '"';
        index += 1;
        continue;
      }

      if (char === '\r') {
        hasNewlineInQuotedField = true;
        if (input[index + 1] !== '\n') {
          currentLine += 1;
        }
        currentField += char;
        index += 1;
        continue;
      }

      if (char === '\n') {
        hasNewlineInQuotedField = true;
        currentLine += 1;
        currentField += char;
        index += 1;
        continue;
      }

      currentField += char;
      index += 1;
      continue;
    }

    if (char === '"') {
      if (atFieldStart) {
        inQuotes = true;
        atFieldStart = false;
        quoteStartIndex = index;
        quoteStartLine = currentLine;
        hasNewlineInQuotedField = false;
      } else {
        currentField += '"';
        atFieldStart = false;
      }
      index += 1;
      continue;
    }

    if (char === ',') {
      pushField();
      index += 1;
      continue;
    }

    if (char === '\r' || char === '\n') {
      if (char === '\r' && input[index + 1] === '\n') {
        index += 1;
      }
      currentLine += 1;
      pushField();
      pushRowIfNonEmpty();
      index += 1;
      continue;
    }

    currentField += char;
    atFieldStart = false;
    index += 1;
  }

  pushField();
  pushRowIfNonEmpty();
  return { records, warnings };
};

const normalizeCsvHeaders = (rawHeaders: string[]): string[] => {
  const seenCounts = new Map<string, number>();
  return rawHeaders.map((raw, index) => {
    const base = raw.trim() || `列${index + 1}`;
    const count = (seenCounts.get(base) ?? 0) + 1;
    seenCounts.set(base, count);
    return count === 1 ? base : `${base} (${count})`;
  });
};

export const parseCsvTable = (csvText: string): ParsedCsvTable => {
  const { records, warnings } = parseCsvRecords(csvText);
  if (records.length < 2) {
    return { headers: [], rows: [], warnings };
  }

  const headers = normalizeCsvHeaders(records[0]);
  const rows = records.slice(1).map((values) => {
    const row: Record<string, string> = {};
    headers.forEach((header, headerIndex) => {
      row[header] = values[headerIndex] ?? '';
    });
    return row;
  });

  return { headers, rows, warnings };
};

const MIN_UNIX_SECONDS = 946_684_800; // 2000-01-01T00:00:00Z
const MAX_UNIX_SECONDS = 4_102_444_800; // 2100-01-01T00:00:00Z
const MIN_UNIX_MS = MIN_UNIX_SECONDS * 1000;
const MAX_UNIX_MS = MAX_UNIX_SECONDS * 1000;

const pad2 = (value: number): string => String(value).padStart(2, '0');

const formatLocalDate = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

const formatLocalTime = (date: Date): string =>
  `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;

const parseUnixTimestampToLocalDate = (trimmed: string): Date | null => {
  if (!/^\d{10,13}$/.test(trimmed)) {
    return null;
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  let ms: number;
  if (trimmed.length === 10 && numeric >= MIN_UNIX_SECONDS && numeric <= MAX_UNIX_SECONDS) {
    ms = numeric * 1000;
  } else if (trimmed.length === 13 && numeric >= MIN_UNIX_MS && numeric <= MAX_UNIX_MS) {
    ms = numeric;
  } else {
    return null;
  }
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date;
};

const parseIsoWithOffset = (trimmed: string): Date | null => {
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(trimmed);
  if (!isoMatch) {
    return null;
  }
  const ymd = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  if (!isValidCalendarDate(ymd)) {
    return null;
  }
  const hour = Number(isoMatch[4]);
  const minute = Number(isoMatch[5]);
  const second = isoMatch[6] !== undefined ? Number(isoMatch[6]) : 0;
  if (hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) {
    return null;
  }
  return new Date(parsedMs);
};

const normalizeDateParts = (year: number, month: number, day: number): string | null => {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  const ymd = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
  return isValidCalendarDate(ymd) ? ymd : null;
};

const normalizeDate = (value?: string): string | null => {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const unixDate = parseUnixTimestampToLocalDate(trimmed);
  if (unixDate) {
    return formatLocalDate(unixDate);
  }

  const isoDate = parseIsoWithOffset(trimmed);
  if (isoDate) {
    return formatLocalDate(isoDate);
  }

  const sepDateTimeMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}:\d{2}(?::\d{2})?))?$/.exec(trimmed);
  if (sepDateTimeMatch) {
    const normalized = normalizeDateParts(
      Number(sepDateTimeMatch[1]),
      Number(sepDateTimeMatch[2]),
      Number(sepDateTimeMatch[3]),
    );
    if (!normalized) {
      return null;
    }
    if (sepDateTimeMatch[4] && !parseHourMinute(sepDateTimeMatch[4], { allow24: false })) {
      return null;
    }
    return normalized;
  }

  const cnDateTimeMatch = /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2}:\d{2}(?::\d{2})?))?$/.exec(trimmed);
  if (cnDateTimeMatch) {
    const normalized = normalizeDateParts(
      Number(cnDateTimeMatch[1]),
      Number(cnDateTimeMatch[2]),
      Number(cnDateTimeMatch[3]),
    );
    if (!normalized) {
      return null;
    }
    if (cnDateTimeMatch[4] && !parseHourMinute(cnDateTimeMatch[4], { allow24: false })) {
      return null;
    }
    return normalized;
  }

  return null;
};

const normalizeTime = (value?: string): string | null => {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const unixDate = parseUnixTimestampToLocalDate(trimmed);
  if (unixDate) {
    return formatLocalTime(unixDate);
  }

  const isoDate = parseIsoWithOffset(trimmed);
  if (isoDate) {
    return formatLocalTime(isoDate);
  }

  const dateTimeSepMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[T\s]+(\d{1,2}:\d{2}(?::\d{2})?)$/.exec(trimmed);
  if (dateTimeSepMatch) {
    if (!normalizeDateParts(Number(dateTimeSepMatch[1]), Number(dateTimeSepMatch[2]), Number(dateTimeSepMatch[3]))) {
      return null;
    }
    const parsed = parseHourMinute(dateTimeSepMatch[4], { allow24: false });
    return parsed ? `${pad2(parsed.hour)}:${pad2(parsed.minute)}` : null;
  }

  const dateTimeCnMatch = /^(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}:\d{2}(?::\d{2})?)$/.exec(trimmed);
  if (dateTimeCnMatch) {
    if (!normalizeDateParts(Number(dateTimeCnMatch[1]), Number(dateTimeCnMatch[2]), Number(dateTimeCnMatch[3]))) {
      return null;
    }
    const parsed = parseHourMinute(dateTimeCnMatch[4], { allow24: false });
    return parsed ? `${pad2(parsed.hour)}:${pad2(parsed.minute)}` : null;
  }

  const parsed = parseHourMinute(trimmed, { allow24: false });
  return parsed ? `${pad2(parsed.hour)}:${pad2(parsed.minute)}` : null;
};

const parseOptionalNumber = (value?: string): number | undefined => {
  if (!value || value.trim().length === 0) {
    return undefined;
  }
  const number = Number(value.trim());
  return Number.isFinite(number) ? number : undefined;
};

const sanitizeScaleValue = (number: number | undefined): 1 | 2 | 3 | 4 | 5 | undefined => {
  if (number === undefined || !Number.isInteger(number) || number < 1 || number > 5) {
    return undefined;
  }
  return number as 1 | 2 | 3 | 4 | 5;
};

const parseOptionalScaleValue = (
  value: string | undefined,
): 1 | 2 | 3 | 4 | 5 | undefined => sanitizeScaleValue(parseOptionalNumber(value));

const sanitizeNonNegativeInt = (number: number | undefined): number | undefined => {
  if (number === undefined || !Number.isFinite(number) || number < 0) {
    return undefined;
  }
  return Math.round(number);
};

const parseOptionalNonNegativeInt = (value?: string): number | undefined =>
  sanitizeNonNegativeInt(parseOptionalNumber(value));

const MIN_SLEEP_IMPORT_DATE = '2000-01-01';

const sanitizeSleepLatency = (
  value: number | undefined,
  durationMinutes: number,
): number | undefined => {
  const rounded = sanitizeNonNegativeInt(value);
  if (rounded === undefined || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return undefined;
  }
  return rounded < durationMinutes ? rounded : Math.max(0, durationMinutes - 1);
};

const resolveDurationMinutes = (bedTime: string, wakeTime: string): number => {
  const bedParsed = parseHourMinute(bedTime, { allow24: false });
  const wakeParsed = parseHourMinute(wakeTime, { allow24: false });
  if (!bedParsed || !wakeParsed) {
    return Number.NaN;
  }
  const bedTotal = bedParsed.hour * 60 + bedParsed.minute;
  const wakeTotal = wakeParsed.hour * 60 + wakeParsed.minute;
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
  const durationMinutes = resolveDurationMinutes(bedTime, wakeTime);
  if (
    !Number.isFinite(durationMinutes)
    || bedTime === wakeTime
    || durationMinutes <= 0
    || date < MIN_SLEEP_IMPORT_DATE
    || date > formatLogicalDate(undefined, 0)
  ) {
    return [];
  }

  const quality = parseOptionalScaleValue(mapping.quality ? row[mapping.quality] : undefined) as SleepQuality | undefined;
  const rawLatency = parseOptionalNonNegativeInt(
    mapping.sleepLatencyMinutes ? row[mapping.sleepLatencyMinutes] : undefined,
  );

  return [{
    date,
    bedTime,
    wakeTime,
    quality,
    memo: mapping.memo ? row[mapping.memo]?.trim() || undefined : undefined,
    sleepLatencyMinutes: sanitizeSleepLatency(rawLatency, durationMinutes),
    nightAwakenings: parseOptionalNonNegativeInt(
      mapping.nightAwakenings ? row[mapping.nightAwakenings] : undefined,
    ),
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

  const parsedNowMs = Date.parse(nowIso);
  const maxImportDate = formatLogicalDate(Number.isFinite(parsedNowMs) ? parsedNowMs : undefined, 0);

  const dedupedDraftsByDate = new Map<string, SleepImportRowDraft>();
  drafts.forEach((rawDraft) => {
    if (
      !rawDraft
      || !isValidCalendarDate(rawDraft.date)
      || rawDraft.date < MIN_SLEEP_IMPORT_DATE
      || rawDraft.date > maxImportDate
    ) {
      skipped += 1;
      return;
    }
    const draftDuration = resolveDurationMinutes(rawDraft.bedTime, rawDraft.wakeTime);
    if (
      !Number.isFinite(draftDuration)
      || rawDraft.bedTime === rawDraft.wakeTime
      || draftDuration <= 0
    ) {
      skipped += 1;
      return;
    }

    const draft: SleepImportRowDraft = {
      ...rawDraft,
      quality: sanitizeScaleValue(rawDraft.quality) as SleepQuality | undefined,
      sleepLatencyMinutes: sanitizeSleepLatency(rawDraft.sleepLatencyMinutes, draftDuration),
      nightAwakenings: sanitizeNonNegativeInt(rawDraft.nightAwakenings),
      wakeEnergy: sanitizeScaleValue(rawDraft.wakeEnergy),
    };

    const previous = dedupedDraftsByDate.get(draft.date);
    if (!previous) {
      dedupedDraftsByDate.set(draft.date, draft);
      return;
    }

    skipped += 1;
    const prevDuration = resolveDurationMinutes(previous.bedTime, previous.wakeTime);
    // 保留时长最长段为主睡眠（相同时取后行），并用另一行的可选元数据补齐缺项。
    const [primary, secondary] = draftDuration >= prevDuration
      ? [draft, previous]
      : [previous, draft];
    const primaryDuration = Math.max(draftDuration, prevDuration);
    dedupedDraftsByDate.set(draft.date, {
      ...secondary,
      ...primary,
      quality: primary.quality ?? secondary.quality,
      memo: primary.memo ?? secondary.memo,
      sleepLatencyMinutes: sanitizeSleepLatency(
        primary.sleepLatencyMinutes ?? secondary.sleepLatencyMinutes,
        primaryDuration,
      ),
      nightAwakenings: primary.nightAwakenings ?? secondary.nightAwakenings,
      wakeEnergy: primary.wakeEnergy ?? secondary.wakeEnergy,
      source: primary.source ?? secondary.source,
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
      const existingDuration = Number.isFinite(existing.duration) && existing.duration > 0
        ? existing.duration
        : resolveDurationMinutes(existing.bedTime, existing.wakeTime);
      const merged: SleepRecord = {
        ...existing,
        sleepLatencyMinutes: sanitizeSleepLatency(
          existing.sleepLatencyMinutes ?? draft.sleepLatencyMinutes,
          existingDuration,
        ),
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

    const nextDuration = resolveDurationMinutes(draft.bedTime, draft.wakeTime);
    const next: SleepRecord = {
      ...existing,
      bedTime: draft.bedTime,
      wakeTime: draft.wakeTime,
      duration: nextDuration,
      quality: draft.quality ?? existing.quality,
      memo: draft.memo ?? existing.memo,
      sleepLatencyMinutes: sanitizeSleepLatency(
        draft.sleepLatencyMinutes ?? existing.sleepLatencyMinutes,
        nextDuration,
      ),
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
