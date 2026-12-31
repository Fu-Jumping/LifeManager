import { buildNormalizedSleepNapKey } from './wellnessTrends';
import { v4 as uuidv4 } from 'uuid';
import type {
  SleepImportBatchResult,
  SleepImportConflict,
  SleepImportRowDraft,
  SleepImportVendor,
  SleepNapSession,
  SleepQuality,
  SleepRecord,
  SleepRecordSource,
} from '../types';
import { buildLocalDate, formatLogicalDate, isValidCalendarDate, parseHourMinute } from '../utils/logicalDate';
import { isSoftDeleted } from '../utils/syncFilters';
import { compareSleepRecordPriority, hasMainNightSleepRecord } from './wellnessTrends';

export const MAX_SLEEP_NIGHT_AWAKENINGS = 20;
export const MAX_UNCLOSED_QUOTE_CHARS = 4096;
export const MAX_UNCLOSED_QUOTE_LINES = 20;
export const MAX_TOTAL_REWIND_CHARS = 512 * 1024;

export interface DecodedCsvText {
  text: string;
  encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030';
}

export const decodeCsvBuffer = (buffer: ArrayBuffer): DecodedCsvText => {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes),
      encoding: 'utf-8',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(bytes),
      encoding: 'utf-16le',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder('utf-16be').decode(bytes),
      encoding: 'utf-16be',
    };
  }

  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      encoding: 'utf-8',
    };
  } catch {
    try {
      return {
        text: new TextDecoder('gb18030').decode(bytes),
        encoding: 'gb18030',
      };
    } catch {
      return {
        text: new TextDecoder('utf-8').decode(bytes),
        encoding: 'utf-8',
      };
    }
  }
};

export interface SleepCsvParseResult {
  drafts: SleepImportRowDraft[];
  totalRowCount: number;
  skippedCount: number;
  invalidRowCount: number;
  futureRowCount: number;
  zeroDurationCount: number;
  skippedRowNumbers: number[];
  warnings: string[];
}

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
  let totalRewoundChars = 0;
  let rewindBudgetExhausted = false;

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
    totalRewoundChars += Math.max(0, index - quoteStartIndex);
    if (totalRewoundChars >= MAX_TOTAL_REWIND_CHARS) {
      rewindBudgetExhausted = true;
    }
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
      if (
        rewindBudgetExhausted
        || index - quoteStartIndex > MAX_UNCLOSED_QUOTE_CHARS
        || currentLine - quoteStartLine > MAX_UNCLOSED_QUOTE_LINES
        || totalRewoundChars + (index - quoteStartIndex) > MAX_TOTAL_REWIND_CHARS
      ) {
        index = rewindUnclosedQuote() + 1;
        continue;
      }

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
      if (atFieldStart && !rewindBudgetExhausted) {
        currentField = '';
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

    if ((char === ' ' || char === '\t') && atFieldStart) {
      currentField += char;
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

import {
  sanitizeSleepMemo,
} from '../shared/sleepSanitize';

export const MAX_SLEEP_CSV_ROWS = 5000;
export const MAX_SLEEP_NAPS_PER_DAY = 12;

const normalizeCsvHeaders = (rawHeaders: string[]): string[] => {
  const seenCounts = new Map<string, number>();
  const usedNames = new Set<string>();
  return rawHeaders.map((raw, index) => {
    const base = raw.trim() || `列${index + 1}`;
    let count = (seenCounts.get(base) ?? 0) + 1;
    let candidate = count === 1 ? base : `${base} (${count})`;
    while (usedNames.has(candidate)) {
      count += 1;
      candidate = `${base} (${count})`;
    }
    seenCounts.set(base, count);
    usedNames.add(candidate);
    return candidate;
  });
};

export const parseCsvTable = (csvText: string): ParsedCsvTable => {
  const { records, warnings } = parseCsvRecords(csvText);
  if (records.length < 2) {
    return { headers: [], rows: [], warnings };
  }

  const headers = normalizeCsvHeaders(records[0]);
  const rawDataRows = records.slice(1);
  const allWarnings = [...warnings];
  const cappedRows = rawDataRows.length > MAX_SLEEP_CSV_ROWS
    ? rawDataRows.slice(0, MAX_SLEEP_CSV_ROWS)
    : rawDataRows;
  if (rawDataRows.length > MAX_SLEEP_CSV_ROWS) {
    allWarnings.push(`CSV 数据超过 ${MAX_SLEEP_CSV_ROWS} 行，已仅截取前 ${MAX_SLEEP_CSV_ROWS} 行解析（共 ${rawDataRows.length} 行）`);
  }
  const rows = cappedRows.map((values) => {
    const row: Record<string, string> = {};
    headers.forEach((header, headerIndex) => {
      row[header] = values[headerIndex] ?? '';
    });
    return row;
  });

  return { headers, rows, warnings: allWarnings };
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
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(trimmed);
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
  const isoNormalized = trimmed.includes(' ') ? trimmed.replace(' ', 'T') : trimmed;
  const parsedMs = Date.parse(isoNormalized);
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

interface ParsedDateTimeInstant {
  ms: number;
  date: string;
  time: string;
}

const parseTimeWithOptionalSeconds = (timeText: string): { hour: number; minute: number; second: number } | null => {
  const trimmed = timeText.trim();
  const parsed = parseHourMinute(trimmed, { allow24: true });
  if (!parsed) {
    return null;
  }
  const secondMatch = /^\d{1,2}:\d{2}:(\d{2})$/.exec(trimmed);
  const second = secondMatch ? Number(secondMatch[1]) : 0;
  return { hour: parsed.hour, minute: parsed.minute, second };
};

const parseDateTimeInstant = (value?: string): ParsedDateTimeInstant | null => {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const unixDate = parseUnixTimestampToLocalDate(trimmed);
  if (unixDate) {
    return {
      ms: unixDate.getTime(),
      date: formatLocalDate(unixDate),
      time: formatLocalTime(unixDate),
    };
  }

  const isoDate = parseIsoWithOffset(trimmed);
  if (isoDate) {
    return {
      ms: isoDate.getTime(),
      date: formatLocalDate(isoDate),
      time: formatLocalTime(isoDate),
    };
  }

  const sepDateTimeMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[T\s]+(\d{1,2}:\d{2}(?::\d{2})?)(?:\.\d{1,6})?$/.exec(trimmed);
  if (sepDateTimeMatch) {
    const normalizedYmd = normalizeDateParts(
      Number(sepDateTimeMatch[1]),
      Number(sepDateTimeMatch[2]),
      Number(sepDateTimeMatch[3]),
    );
    if (!normalizedYmd) {
      return null;
    }
    const timeParts = parseTimeWithOptionalSeconds(sepDateTimeMatch[4]);
    if (!timeParts) {
      return null;
    }
    const localDate = buildLocalDate(
      Number(sepDateTimeMatch[1]),
      Number(sepDateTimeMatch[2]) - 1,
      Number(sepDateTimeMatch[3]),
      timeParts.hour,
      timeParts.minute,
      timeParts.second,
    );
    return {
      ms: localDate.getTime(),
      date: formatLocalDate(localDate),
      time: formatLocalTime(localDate),
    };
  }

  const cnDateTimeMatch = /^(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}:\d{2}(?::\d{2})?)(?:\.\d{1,6})?$/.exec(trimmed);
  if (cnDateTimeMatch) {
    const normalizedYmd = normalizeDateParts(
      Number(cnDateTimeMatch[1]),
      Number(cnDateTimeMatch[2]),
      Number(cnDateTimeMatch[3]),
    );
    if (!normalizedYmd) {
      return null;
    }
    const timeParts = parseTimeWithOptionalSeconds(cnDateTimeMatch[4]);
    if (!timeParts) {
      return null;
    }
    const localDate = buildLocalDate(
      Number(cnDateTimeMatch[1]),
      Number(cnDateTimeMatch[2]) - 1,
      Number(cnDateTimeMatch[3]),
      timeParts.hour,
      timeParts.minute,
      timeParts.second,
    );
    return {
      ms: localDate.getTime(),
      date: formatLocalDate(localDate),
      time: formatLocalTime(localDate),
    };
  }

  return null;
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

  const sepDateTimeMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}:\d{2}(?::\d{2})?)(?:\.\d{1,6})?)?$/.exec(trimmed);
  if (sepDateTimeMatch) {
    const normalized = normalizeDateParts(
      Number(sepDateTimeMatch[1]),
      Number(sepDateTimeMatch[2]),
      Number(sepDateTimeMatch[3]),
    );
    if (!normalized) {
      return null;
    }
    if (sepDateTimeMatch[4]) {
      const timeParts = parseTimeWithOptionalSeconds(sepDateTimeMatch[4]);
      if (!timeParts) {
        return null;
      }
      if (timeParts.hour === 24) {
        const rolled = buildLocalDate(
          Number(sepDateTimeMatch[1]),
          Number(sepDateTimeMatch[2]) - 1,
          Number(sepDateTimeMatch[3]),
          24,
          0,
          0,
        );
        return formatLocalDate(rolled);
      }
    }
    return normalized;
  }

  const cnDateTimeMatch = /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2}:\d{2}(?::\d{2})?)(?:\.\d{1,6})?)?$/.exec(trimmed);
  if (cnDateTimeMatch) {
    const normalized = normalizeDateParts(
      Number(cnDateTimeMatch[1]),
      Number(cnDateTimeMatch[2]),
      Number(cnDateTimeMatch[3]),
    );
    if (!normalized) {
      return null;
    }
    if (cnDateTimeMatch[4]) {
      const timeParts = parseTimeWithOptionalSeconds(cnDateTimeMatch[4]);
      if (!timeParts) {
        return null;
      }
      if (timeParts.hour === 24) {
        const rolled = buildLocalDate(
          Number(cnDateTimeMatch[1]),
          Number(cnDateTimeMatch[2]) - 1,
          Number(cnDateTimeMatch[3]),
          24,
          0,
          0,
        );
        return formatLocalDate(rolled);
      }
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

  const instant = parseDateTimeInstant(trimmed);
  if (instant) {
    return instant.time;
  }

  const parsed = parseHourMinute(trimmed, { allow24: true });
  return parsed ? `${pad2(parsed.hour % 24)}:${pad2(parsed.minute)}` : null;
};

const parseOptionalNumber = (value?: string): number | undefined => {
  if (!value || value.trim().length === 0) {
    return undefined;
  }
  const number = Number(value.trim());
  return Number.isFinite(number) ? number : undefined;
};

export const sanitizeScaleValue = (number: unknown): 1 | 2 | 3 | 4 | 5 | undefined => {
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > 5) {
    return undefined;
  }
  return number as 1 | 2 | 3 | 4 | 5;
};

const parseOptionalScaleValue = (
  value: string | undefined,
): 1 | 2 | 3 | 4 | 5 | undefined => sanitizeScaleValue(parseOptionalNumber(value));

const sanitizeNonNegativeInt = (number: unknown): number | undefined => {
  if (typeof number !== 'number' || !Number.isFinite(number) || number < 0) {
    return undefined;
  }
  return Math.round(number);
};

export const sanitizeNightAwakenings = (number: unknown): number | undefined => {
  const sanitized = sanitizeNonNegativeInt(number);
  if (sanitized === undefined) {
    return undefined;
  }
  return Math.min(MAX_SLEEP_NIGHT_AWAKENINGS, sanitized);
};

const parseOptionalNightAwakenings = (value?: string): number | undefined =>
  sanitizeNightAwakenings(parseOptionalNumber(value));

export const isDaytimeNapDraft = (draft: SleepImportRowDraft, durationMinutes: number): boolean => {
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes >= 240) {
    return false;
  }
  const bedParsed = parseHourMinute(draft.bedTime, { allow24: true });
  const wakeParsed = parseHourMinute(draft.wakeTime, { allow24: true });
  if (!bedParsed || !wakeParsed) {
    return false;
  }
  const bedMinutes = bedParsed.totalMinutes % 1440;
  const wakeMinutes = wakeParsed.totalMinutes % 1440;
  return (
    bedMinutes >= 9 * 60
    && bedMinutes <= 20 * 60
    && wakeMinutes > bedMinutes
    && wakeMinutes <= 21 * 60
  );
};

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
  const bedParsed = parseHourMinute(bedTime, { allow24: true });
  const wakeParsed = parseHourMinute(wakeTime, { allow24: true });
  if (!bedParsed || !wakeParsed) {
    return Number.NaN;
  }
  const bedTotal = bedParsed.totalMinutes % 1440;
  const wakeTotal = wakeParsed.totalMinutes % 1440;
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

const parseDraftRowsWithStats = (
  rows: Record<string, string>[],
  mapping: SleepImportColumnMapping,
  source: SleepRecordSource,
  dayStartHour = 0,
): SleepCsvParseResult => {
  const drafts: SleepImportRowDraft[] = [];
  const skippedRowNumbers: number[] = [];
  let invalidRowCount = 0;
  let futureRowCount = 0;
  let zeroDurationCount = 0;
  const maxDate = formatLogicalDate(undefined, dayStartHour);

  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const rawDateValue = mapping.date ? row[mapping.date] : undefined;
    const hasRawDateText = Boolean(rawDateValue && rawDateValue.trim());
    const bedInstant = parseDateTimeInstant(row[mapping.bedTime]);
    const wakeInstant = parseDateTimeInstant(row[mapping.wakeTime]);
    const date = hasRawDateText ? normalizeDate(rawDateValue) : (wakeInstant?.date ?? null);
    const bedTime = bedInstant ? bedInstant.time : normalizeTime(row[mapping.bedTime]);
    const wakeTime = wakeInstant ? wakeInstant.time : normalizeTime(row[mapping.wakeTime]);
    if (!date || !bedTime || !wakeTime || date < MIN_SLEEP_IMPORT_DATE) {
      invalidRowCount += 1;
      skippedRowNumbers.push(rowNumber);
      return;
    }
    if (date > maxDate) {
      futureRowCount += 1;
      skippedRowNumbers.push(rowNumber);
      return;
    }
    if (bedInstant && wakeInstant) {
      const diffMs = wakeInstant.ms - bedInstant.ms;
      if (!Number.isFinite(diffMs) || diffMs < 0 || diffMs > 1440 * 60_000) {
        invalidRowCount += 1;
        skippedRowNumbers.push(rowNumber);
        return;
      }
      if (diffMs === 0) {
        zeroDurationCount += 1;
        skippedRowNumbers.push(rowNumber);
        return;
      }
    }
    const durationMinutes = resolveDurationMinutes(bedTime, wakeTime);
    if (!Number.isFinite(durationMinutes) || bedTime === wakeTime || durationMinutes <= 0) {
      zeroDurationCount += 1;
      skippedRowNumbers.push(rowNumber);
      return;
    }

    const quality = parseOptionalScaleValue(mapping.quality ? row[mapping.quality] : undefined) as SleepQuality | undefined;
    const rawLatency = sanitizeNonNegativeInt(parseOptionalNumber(
      mapping.sleepLatencyMinutes ? row[mapping.sleepLatencyMinutes] : undefined,
    ));

    drafts.push({
      date,
      bedTime,
      wakeTime,
      quality,
      memo: mapping.memo ? sanitizeSleepMemo(row[mapping.memo]) : undefined,
      sleepLatencyMinutes: sanitizeSleepLatency(rawLatency, durationMinutes),
      nightAwakenings: parseOptionalNightAwakenings(
        mapping.nightAwakenings ? row[mapping.nightAwakenings] : undefined,
      ),
      wakeEnergy: parseOptionalScaleValue(mapping.wakeEnergy ? row[mapping.wakeEnergy] : undefined),
      source,
    });
  });

  const skippedCount = skippedRowNumbers.length;
  const warnings: string[] = [];
  if (skippedCount > 0) {
    const reasons: string[] = [];
    if (invalidRowCount > 0) reasons.push(`日期或时间无效 ${invalidRowCount} 行`);
    if (futureRowCount > 0) reasons.push(`未来日期 ${futureRowCount} 行`);
    if (zeroDurationCount > 0) reasons.push(`起止同刻/零时长 ${zeroDurationCount} 行`);
    const sampleLines = skippedRowNumbers.slice(0, 5).join('、');
    const moreLines = skippedRowNumbers.length > 5 ? ` 等 ${skippedRowNumbers.length} 行` : ' 行';
    warnings.push(`已过滤 ${skippedCount} 行无法导入的数据（${reasons.join('，')}；第 ${sampleLines}${moreLines}）`);
  }

  return {
    drafts,
    totalRowCount: rows.length,
    skippedCount,
    invalidRowCount,
    futureRowCount,
    zeroDurationCount,
    skippedRowNumbers,
    warnings,
  };
};

export const parseVendorSleepCsvWithStats = (
  vendor: Exclude<SleepImportVendor, 'mapped'>,
  table: ParsedCsvTable,
  dayStartHour = 0,
): SleepCsvParseResult | null => {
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

  if (!mapping.bedTime || !mapping.wakeTime) {
    return null;
  }
  if (!mapping.date) {
    const hasWakeDate = table.rows.some((row) => parseDateTimeInstant(row[mapping.wakeTime]) !== null);
    if (!hasWakeDate) {
      return null;
    }
  }

  const source = vendor === 'huawei' ? 'import-huawei' : 'import-xiaomi';
  return parseDraftRowsWithStats(table.rows, mapping, source, dayStartHour);
};

export const parseVendorSleepCsv = (
  vendor: Exclude<SleepImportVendor, 'mapped'>,
  table: ParsedCsvTable,
  dayStartHour = 0,
): SleepImportRowDraft[] | null => {
  const result = parseVendorSleepCsvWithStats(vendor, table, dayStartHour);
  return result && result.drafts.length > 0 ? result.drafts : null;
};

export const parseMappedSleepCsvWithStats = (
  table: ParsedCsvTable,
  mapping: SleepImportColumnMapping,
  dayStartHour = 0,
): SleepCsvParseResult => parseDraftRowsWithStats(table.rows, mapping, 'import-mapped', dayStartHour);

export const parseMappedSleepCsv = (
  table: ParsedCsvTable,
  mapping: SleepImportColumnMapping,
  dayStartHour = 0,
): SleepImportRowDraft[] => parseMappedSleepCsvWithStats(table, mapping, dayStartHour).drafts;

const buildNapDedupKey = (
  nap: Pick<SleepNapSession, 'startTime' | 'endTime' | 'duration'>,
): string => buildNormalizedSleepNapKey(nap);

const mergeDeduplicatedNaps = (
  existingNaps: readonly SleepNapSession[] | undefined,
  draftNaps: readonly SleepNapSession[],
): { naps: SleepNapSession[] | undefined; changed: boolean } => {
  if (draftNaps.length === 0) {
    return { naps: existingNaps as SleepNapSession[] | undefined, changed: false };
  }
  const baseNaps = Array.isArray(existingNaps) ? existingNaps : [];
  const seen = new Set(baseNaps.map(buildNapDedupKey));
  const added: SleepNapSession[] = [];
  for (const nap of draftNaps) {
    const key = buildNapDedupKey(nap);
    if (!seen.has(key)) {
      seen.add(key);
      added.push(nap);
    }
  }
  if (added.length === 0) {
    return { naps: existingNaps as SleepNapSession[] | undefined, changed: false };
  }
  const merged = [...baseNaps, ...added].slice(0, MAX_SLEEP_NAPS_PER_DAY);
  if (merged.length === baseNaps.length) {
    return { naps: existingNaps as SleepNapSession[] | undefined, changed: false };
  }
  return {
    naps: merged,
    changed: true,
  };
};

const reuseExistingNapsForReimport = (
  existingNaps: readonly SleepNapSession[] | undefined,
  draftNaps: readonly SleepNapSession[],
): SleepNapSession[] => {
  const baseNaps = Array.isArray(existingNaps) ? existingNaps : [];
  const usedIndices = new Set<number>();
  return draftNaps.map((nap) => {
    const matchIndex = baseNaps.findIndex(
      (exNap, index) =>
        !usedIndices.has(index)
        && exNap.startTime === nap.startTime
        && exNap.endTime === nap.endTime
        && exNap.duration === nap.duration
        && (exNap.note ?? '') === (nap.note ?? ''),
    );
    if (matchIndex >= 0) {
      usedIndices.add(matchIndex);
      const matched = baseNaps[matchIndex]!;
      return {
        ...nap,
        id: matched.id,
        source: nap.source ?? matched.source,
      };
    }
    return nap;
  });
};

const areSleepNapsEqual = (
  left: readonly SleepNapSession[] | undefined,
  right: readonly SleepNapSession[] | undefined,
): boolean => {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  if (a.length !== b.length) {
    return false;
  }
  return a.every((item, index) => {
    const other = b[index]!;
    return (
      item.id === other.id
      && item.startTime === other.startTime
      && item.endTime === other.endTime
      && item.duration === other.duration
      && (item.note ?? '') === (other.note ?? '')
      && (item.source ?? '') === (other.source ?? '')
    );
  });
};

export interface ApplySleepImportBatchResult {
  savedRecords: SleepRecord[];
  nextRecords: SleepRecord[];
  result: SleepImportBatchResult;
}

export const applySleepImportBatch = (
  existingRecords: SleepRecord[],
  drafts: SleepImportRowDraft[],
  nowIso: string,
  options?: { dayStartHour?: number },
): ApplySleepImportBatchResult => {
  const nextRecords = [...existingRecords];
  const savedRecords: SleepRecord[] = [];
  const conflicts: SleepImportConflict[] = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;

  if (drafts.length === 0) {
    return {
      savedRecords,
      nextRecords,
      result: { created, updated, skipped: 1, conflicts },
    };
  }

  const parsedNowMs = Date.parse(nowIso);
  const maxImportDate = formatLogicalDate(
    Number.isFinite(parsedNowMs) ? parsedNowMs : undefined,
    options?.dayStartHour ?? 0,
  );

  interface GroupedImportDay {
    primary: SleepImportRowDraft | null;
    duration: number;
    naps: SleepNapSession[];
  }

  const groupedByDate = new Map<string, GroupedImportDay>();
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
    const normalizedBedTime = normalizeTime(rawDraft.bedTime) ?? rawDraft.bedTime;
    const normalizedWakeTime = normalizeTime(rawDraft.wakeTime) ?? rawDraft.wakeTime;
    const draftDuration = resolveDurationMinutes(normalizedBedTime, normalizedWakeTime);
    if (
      !Number.isFinite(draftDuration)
      || normalizedBedTime === normalizedWakeTime
      || draftDuration <= 0
    ) {
      skipped += 1;
      return;
    }

    const draft: SleepImportRowDraft = {
      ...rawDraft,
      bedTime: normalizedBedTime,
      wakeTime: normalizedWakeTime,
      memo: sanitizeSleepMemo(rawDraft.memo),
      quality: sanitizeScaleValue(rawDraft.quality) as SleepQuality | undefined,
      sleepLatencyMinutes: sanitizeSleepLatency(rawDraft.sleepLatencyMinutes, draftDuration),
      nightAwakenings: sanitizeNightAwakenings(rawDraft.nightAwakenings),
      wakeEnergy: sanitizeScaleValue(rawDraft.wakeEnergy),
    };

    const existingGroup = groupedByDate.get(draft.date);

    if (isDaytimeNapDraft(draft, draftDuration)) {
      const napSession: SleepNapSession = {
        id: uuidv4(),
        startTime: draft.bedTime,
        endTime: draft.wakeTime,
        duration: draftDuration,
        note: draft.memo,
        source: draft.source,
      };
      if (!existingGroup) {
        groupedByDate.set(draft.date, {
          primary: null,
          duration: 0,
          naps: [napSession],
        });
        return;
      }
      const napKey = buildNapDedupKey(napSession);
      const dupNap = existingGroup.naps.find((item) => buildNapDedupKey(item) === napKey);
      if (dupNap) {
        if (!dupNap.note && napSession.note) {
          dupNap.note = napSession.note;
        }
        skipped += 1;
        return;
      }
      if (existingGroup.naps.length >= MAX_SLEEP_NAPS_PER_DAY) {
        skipped += 1;
        return;
      }
      existingGroup.naps.push(napSession);
      return;
    }

    if (!existingGroup) {
      groupedByDate.set(draft.date, {
        primary: draft,
        duration: draftDuration,
        naps: [],
      });
      return;
    }

    if (existingGroup.primary === null) {
      existingGroup.primary = draft;
      existingGroup.duration = draftDuration;
      return;
    }

    skipped += 1;
    if (draftDuration >= existingGroup.duration) {
      existingGroup.primary = {
        ...existingGroup.primary,
        ...draft,
        quality: draft.quality ?? existingGroup.primary.quality,
        memo: draft.memo ?? existingGroup.primary.memo,
        sleepLatencyMinutes: sanitizeSleepLatency(
          draft.sleepLatencyMinutes ?? existingGroup.primary.sleepLatencyMinutes,
          draftDuration,
        ),
        nightAwakenings: draft.nightAwakenings ?? existingGroup.primary.nightAwakenings,
        wakeEnergy: draft.wakeEnergy ?? existingGroup.primary.wakeEnergy,
        source: draft.source ?? existingGroup.primary.source,
      };
      existingGroup.duration = draftDuration;
    } else {
      existingGroup.primary = {
        ...draft,
        ...existingGroup.primary,
        quality: existingGroup.primary.quality ?? draft.quality,
        memo: existingGroup.primary.memo ?? draft.memo,
        sleepLatencyMinutes: sanitizeSleepLatency(
          existingGroup.primary.sleepLatencyMinutes ?? draft.sleepLatencyMinutes,
          existingGroup.duration,
        ),
        nightAwakenings: existingGroup.primary.nightAwakenings ?? draft.nightAwakenings,
        wakeEnergy: existingGroup.primary.wakeEnergy ?? draft.wakeEnergy,
        source: existingGroup.primary.source ?? draft.source,
      };
    }
  });

  groupedByDate.forEach(({ primary: draft, duration, naps: draftNaps }, dateKey) => {
    if (draft === null && draftNaps.length === 0) {
      return;
    }

    let activeIndex = -1;
    for (let i = 0; i < nextRecords.length; i += 1) {
      const candidate = nextRecords[i];
      if (!candidate || isSoftDeleted(candidate.deletedAt) || candidate.date !== dateKey) {
        continue;
      }
      if (activeIndex < 0 || compareSleepRecordPriority(candidate, nextRecords[activeIndex]!) > 0) {
        activeIndex = i;
      }
    }

    if (activeIndex < 0) {
      const createdRecord: SleepRecord = draft === null
        ? {
            id: uuidv4(),
            date: dateKey,
            bedTime: '',
            wakeTime: '',
            duration: 0,
            quality: 3,
            tags: [],
            naps: draftNaps,
            source: draftNaps[0]?.source ?? 'import-mapped',
            sourceUpdatedAt: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
          }
        : {
            id: uuidv4(),
            date: dateKey,
            bedTime: draft.bedTime,
            wakeTime: draft.wakeTime,
            duration,
            quality: draft.quality ?? 3,
            tags: [],
            memo: draft.memo,
            sleepLatencyMinutes: draft.sleepLatencyMinutes,
            nightAwakenings: draft.nightAwakenings,
            wakeEnergy: draft.wakeEnergy,
            naps: draftNaps,
            source: draft.source ?? 'import-mapped',
            sourceUpdatedAt: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
          };
      nextRecords.push(createdRecord);
      savedRecords.push(createdRecord);
      created += 1;
      return;
    }

    const existing = nextRecords[activeIndex]!;
    const isManual = (existing.source ?? 'manual') === 'manual';
    if (isManual) {
      const shouldSupplementNightSleep = draft !== null && !hasMainNightSleepRecord(existing);
      const existingDuration = shouldSupplementNightSleep
        ? duration
        : (Number.isFinite(existing.duration) && existing.duration > 0
          ? existing.duration
          : resolveDurationMinutes(existing.bedTime, existing.wakeTime));
      const existingLatency = existing.sleepLatencyMinutes;
      const nextLatency = (existingLatency !== undefined && existingLatency !== null)
        ? (shouldSupplementNightSleep
          ? sanitizeSleepLatency(existingLatency, existingDuration)
          : existingLatency)
        : (draft !== null && draft.sleepLatencyMinutes !== undefined
          ? sanitizeSleepLatency(draft.sleepLatencyMinutes, existingDuration)
          : existingLatency);
      const existingAwakenings = existing.nightAwakenings;
      const nextAwakenings = (existingAwakenings !== undefined && existingAwakenings !== null)
        ? existingAwakenings
        : (draft !== null && draft.nightAwakenings !== undefined
          ? draft.nightAwakenings
          : existingAwakenings);
      const existingWakeEnergy = existing.wakeEnergy;
      const nextWakeEnergy = (existingWakeEnergy !== undefined && existingWakeEnergy !== null)
        ? existingWakeEnergy
        : (draft !== null && draft.wakeEnergy !== undefined
          ? draft.wakeEnergy
          : existingWakeEnergy);
      const existingMemo = existing.memo;
      const nextMemo = (existingMemo && existingMemo.trim().length > 0)
        ? existingMemo
        : (draft !== null && draft.memo !== undefined ? draft.memo : existingMemo);
      const { naps: nextNaps, changed: napsChanged } = mergeDeduplicatedNaps(
        existing.naps,
        draftNaps,
      );

      const hasFieldChange = shouldSupplementNightSleep
        || nextLatency !== existingLatency
        || nextAwakenings !== existingAwakenings
        || nextWakeEnergy !== existingWakeEnergy
        || nextMemo !== existingMemo
        || napsChanged;

      if (!hasFieldChange) {
        skipped += 1;
        return;
      }

      const merged: SleepRecord = {
        ...existing,
        ...(shouldSupplementNightSleep && draft !== null
          ? {
              bedTime: draft.bedTime,
              wakeTime: draft.wakeTime,
              duration,
              quality: draft.quality ?? existing.quality ?? 3,
            }
          : {}),
        sleepLatencyMinutes: nextLatency,
        nightAwakenings: nextAwakenings,
        wakeEnergy: nextWakeEnergy,
        memo: nextMemo,
        naps: nextNaps,
        source: 'manual',
        sourceUpdatedAt: existing.sourceUpdatedAt ?? existing.updatedAt,
        updatedAt: nowIso,
      };
      nextRecords[activeIndex] = merged;
      savedRecords.push(merged);
      conflicts.push({
        date: dateKey,
        existingRecordId: existing.id,
        reason: 'manual-priority-merge',
      });
      updated += 1;
      return;
    }

    if (draft === null) {
      const { naps: mergedNaps, changed: napsChanged } = mergeDeduplicatedNaps(
        existing.naps,
        draftNaps,
      );
      if (!napsChanged) {
        skipped += 1;
        return;
      }
      const updatedNapOnly: SleepRecord = {
        ...existing,
        naps: mergedNaps,
        source: existing.source ?? draftNaps[0]?.source ?? 'import-mapped',
        sourceUpdatedAt: nowIso,
        updatedAt: nowIso,
      };
      nextRecords[activeIndex] = updatedNapOnly;
      savedRecords.push(updatedNapOnly);
      updated += 1;
      return;
    }

    const incomingSources = new Set(draftNaps.map((nap) => nap.source ?? draft.source ?? 'import-mapped'));
    const existingNapsList = Array.isArray(existing.naps) ? existing.naps : [];
    const preservedOtherSourceNaps = existingNapsList.filter(
      (exNap) => !incomingSources.has(exNap.source ?? existing.source ?? 'import-mapped'),
    );
    const sameSourceExistingNaps = existingNapsList.filter(
      (exNap) => incomingSources.has(exNap.source ?? existing.source ?? 'import-mapped'),
    );
    const preservedKeys = new Set(preservedOtherSourceNaps.map(buildNapDedupKey));
    const reusedSameSource = draftNaps.length > 0
      ? reuseExistingNapsForReimport(sameSourceExistingNaps, draftNaps)
          .filter((nap) => !preservedKeys.has(buildNapDedupKey(nap)))
      : [];
    const nextNaps = (existingNapsList.length > 0 && draftNaps.length === 0)
      ? existing.naps
      : (draftNaps.length > 0
        ? [
            ...preservedOtherSourceNaps,
            ...reusedSameSource,
          ].slice(0, MAX_SLEEP_NAPS_PER_DAY)
        : (existing.naps ?? []));
    const nextBedTime = draft.bedTime;
    const nextWakeTime = draft.wakeTime;
    const nextDuration = duration;
    const nextQuality = draft.quality ?? existing.quality;
    const nextMemo = draft.memo ?? existing.memo;
    const nextLatency = draft.sleepLatencyMinutes !== undefined
      ? sanitizeSleepLatency(draft.sleepLatencyMinutes, duration)
      : (existing.sleepLatencyMinutes !== undefined && existing.sleepLatencyMinutes >= duration
        ? Math.max(0, duration - 1)
        : existing.sleepLatencyMinutes);
    const nextAwakenings = draft.nightAwakenings !== undefined
      ? draft.nightAwakenings
      : existing.nightAwakenings;
    const nextWakeEnergy = draft.wakeEnergy ?? existing.wakeEnergy;
    const nextSource = draft.source ?? existing.source ?? 'import-mapped';

    const hasSemanticChange =
      nextBedTime !== existing.bedTime
      || nextWakeTime !== existing.wakeTime
      || nextDuration !== existing.duration
      || nextQuality !== existing.quality
      || (nextMemo ?? undefined) !== (existing.memo ?? undefined)
      || (nextLatency ?? undefined) !== (existing.sleepLatencyMinutes ?? undefined)
      || (nextAwakenings ?? undefined) !== (existing.nightAwakenings ?? undefined)
      || (nextWakeEnergy ?? undefined) !== (existing.wakeEnergy ?? undefined)
      || nextSource !== existing.source
      || !areSleepNapsEqual(existing.naps, nextNaps);

    if (!hasSemanticChange) {
      skipped += 1;
      return;
    }

    const next: SleepRecord = {
      ...existing,
      bedTime: nextBedTime,
      wakeTime: nextWakeTime,
      duration: nextDuration,
      quality: nextQuality,
      memo: nextMemo,
      sleepLatencyMinutes: nextLatency,
      nightAwakenings: nextAwakenings,
      wakeEnergy: nextWakeEnergy,
      naps: nextNaps,
      source: nextSource,
      sourceUpdatedAt: nowIso,
      updatedAt: nowIso,
    };
    nextRecords[activeIndex] = next;
    savedRecords.push(next);
    updated += 1;
  });

  return {
    savedRecords,
    nextRecords,
    result: {
      created,
      updated,
      skipped,
      conflicts,
    },
  };
};

export const mergeSleepImportBatch = (
  existingRecords: SleepRecord[],
  drafts: SleepImportRowDraft[],
  nowIso: string,
  options?: { dayStartHour?: number },
): { records: SleepRecord[]; result: SleepImportBatchResult } => {
  const { savedRecords, result } = applySleepImportBatch(existingRecords, drafts, nowIso, options);
  return {
    records: savedRecords,
    result,
  };
};
