import { mergeWaterRecords, normalizeDailyWaterRecord } from '../commands/waterModel';
import { buildLocalDate, isValidCalendarDate, resolveLogicalDateTime } from '../utils/logicalDate';
import {
  sanitizeSleepDurationMinutes,
  sanitizeSleepLatencyForDuration,
  sanitizeSleepMemo,
} from './sleepSanitize';
import type {
  Course,
  CourseException,
  DBData,
  DietFavorite,
  DietRecord,
  FoodSource,
  Semester,
  SleepNapSession,
  SleepRecord,
  SleepRecordSource,
  WeeklyReview,
} from '../types';

const EPOCH_ISO = '1970-01-01T00:00:00.000Z';

export const EXPANDED_SYNC_COLLECTION_KEYS = [
  'courses',
  'courseExceptions',
  'semesters',
  'weeklyReviews',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'waterRecords',
] as const;

export type ExpandedSyncCollectionKey =
  (typeof EXPANDED_SYNC_COLLECTION_KEYS)[number];

export const MAX_DIET_CALORIES = 20_000;
export const MAX_DIET_COST = 100_000;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];

const normalizeFoodSourceArray = (value: unknown): FoodSource[] =>
  normalizeStringArray(value) as FoodSource[];

const normalizeEntityId = (value: unknown): string | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  return undefined;
};

const isSleepRecordSource = (value: unknown): value is SleepRecordSource =>
  value === 'manual'
  || value === 'import-huawei'
  || value === 'import-xiaomi'
  || value === 'import-mapped'
  || value === 'sync';

const omitUndefinedFields = <T extends Record<string, unknown>>(value: T): T => (
  Object.fromEntries(
    Object.entries(value).filter(([, fieldValue]) => fieldValue !== undefined),
  ) as T
);

const normalizeOptionalNonNegativeInteger = (
  value: unknown,
): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    return undefined;
  }

  return value;
};

const normalizeOptionalScale1To5 = (
  value: unknown,
): 1 | 2 | 3 | 4 | 5 | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return undefined;
  }

  if (value < 1 || value > 5) {
    return undefined;
  }

  return value as 1 | 2 | 3 | 4 | 5;
};

const normalizeOptionalWakeEnergy = (
  value: unknown,
): 1 | 2 | 3 | 4 | 5 | undefined => normalizeOptionalScale1To5(value);

const MAX_SLEEP_NIGHT_AWAKENINGS = 20;
const MAX_SLEEP_NAP_DURATION_MINUTES = 360;

const normalizeSleepNapSession = (
  nap: Partial<SleepNapSession>,
  index: number,
): SleepNapSession => {
  const startTime = isNonEmptyString(nap.startTime) ? nap.startTime : '00:00';
  const endTime = isNonEmptyString(nap.endTime) ? nap.endTime : '00:00';

  return omitUndefinedFields({
    id: normalizeEntityId(nap.id) ?? `nap-${index}`,
    startTime,
    endTime,
    duration:
      typeof nap.duration === 'number' && Number.isFinite(nap.duration)
        ? Math.min(MAX_SLEEP_NAP_DURATION_MINUTES, Math.max(0, Math.round(nap.duration)))
        : 0,
    note: sanitizeSleepMemo(nap.note),
    source: isSleepRecordSource(nap.source) ? nap.source : 'manual',
  });
};

const toDayStartIso = (date: string | undefined): string =>
  isNonEmptyString(date) && isValidCalendarDate(date.trim())
    ? `${date.trim()}T00:00:00.000Z`
    : EPOCH_ISO;

const toDateTimeIso = (
  date: string | undefined,
  time: string | undefined,
  fallback: string,
  dayStartHour = 0,
): string => {
  if (!isNonEmptyString(date) || !isValidCalendarDate(date.trim())) {
    return fallback;
  }

  const trimmedDate = date.trim();
  if (isNonEmptyString(time)) {
    const resolved = resolveLogicalDateTime(trimmedDate, time.trim(), dayStartHour, 'logical');
    if (resolved.isValid()) {
      return resolved.toDate().toISOString();
    }
  }
  const [year, month, day] = trimmedDate.split('-').map(Number);

  return buildLocalDate(year, month - 1, day, 0, 0, 0, 0).toISOString();
};

const normalizeCourse = (course: Partial<Course>): Course => {
  const createdAt = course.createdAt ?? EPOCH_ISO;
  const linkedTaskIds = Array.isArray(course.linkedTaskIds)
    ? course.linkedTaskIds
        .map((taskId) => normalizeEntityId(taskId))
        .filter((taskId): taskId is string => taskId !== undefined)
    : undefined;
  return omitUndefinedFields({
    id: normalizeEntityId(course.id) ?? '',
    name: course.name ?? '',
    teacher: course.teacher,
    color: course.color ?? '#1677ff',
    defaultLocation: course.defaultLocation,
    schedule: Array.isArray(course.schedule)
      ? (course.schedule.filter(isPlainRecord) as Course['schedule'])
      : [],
    semesterId: normalizeEntityId(course.semesterId) ?? '',
    note: typeof course.note === 'string' ? course.note : undefined,
    linkedTaskIds,
    createdAt,
    updatedAt: course.updatedAt ?? createdAt,
    deletedAt: course.deletedAt ?? null,
  });
};

const normalizeCourseException = (
  exception: Partial<CourseException>,
): CourseException => {
  const createdAt =
    exception.createdAt ?? toDayStartIso(exception.originalDate);
  return omitUndefinedFields({
    id: normalizeEntityId(exception.id) ?? '',
    courseId: normalizeEntityId(exception.courseId) ?? '',
    originalDate: exception.originalDate ?? '1970-01-01',
    originalStartTime: exception.originalStartTime,
    newDate: exception.newDate,
    type: exception.type ?? 'note',
    newStartTime: exception.newStartTime,
    newEndTime: exception.newEndTime,
    newLocation: exception.newLocation,
    reason: exception.reason,
    note: exception.note,
    createdAt,
    updatedAt: exception.updatedAt ?? createdAt,
    deletedAt: exception.deletedAt ?? null,
  });
};

const normalizeSemester = (semester: Partial<Semester>): Semester => {
  const createdAt = semester.createdAt ?? toDayStartIso(semester.startDate);
  return {
    id: normalizeEntityId(semester.id) ?? '',
    name: semester.name ?? '',
    startDate: semester.startDate ?? '1970-01-01',
    totalWeeks:
      typeof semester.totalWeeks === 'number' && Number.isFinite(semester.totalWeeks)
        ? semester.totalWeeks
        : 0,
    isCurrent: semester.isCurrent ?? false,
    createdAt,
    updatedAt: semester.updatedAt ?? createdAt,
    deletedAt: semester.deletedAt ?? null,
  };
};

const normalizeWeeklyReview = (review: Partial<WeeklyReview>): WeeklyReview => {
  const createdAt = review.createdAt ?? toDayStartIso(review.startDate);
  return omitUndefinedFields({
    id: normalizeEntityId(review.id) ?? '',
    startDate: review.startDate ?? '1970-01-01',
    endDate: review.endDate ?? review.startDate ?? '1970-01-01',
    content: review.content ?? '',
    nextWeekPlan: review.nextWeekPlan,
    statsSnapshot: review.statsSnapshot,
    createdAt,
    updatedAt: review.updatedAt ?? createdAt,
    deletedAt: review.deletedAt ?? null,
  });
};

const deduplicateIds = <T extends { id: string }>(prefix: string, items: T[]): T[] => {
  const seen = new Set<string>();
  return items.map((item, index) => {
    const rawId: unknown = item.id;
    let baseId: string;
    if (typeof rawId === 'number' && Number.isFinite(rawId)) {
      baseId = String(rawId);
    } else if (typeof rawId === 'string' && rawId.trim().length > 0) {
      baseId = rawId;
    } else {
      baseId = `${prefix}-${index + 1}`;
    }
    let candidate = baseId;
    if (seen.has(candidate)) {
      let suffix = 2;
      while (seen.has(`${candidate}-dup-${suffix}`)) {
        suffix += 1;
      }
      candidate = `${candidate}-dup-${suffix}`;
    }
    seen.add(candidate);
    return candidate === rawId ? item : { ...item, id: candidate };
  });
};

const normalizeSleepRecord = (record: Partial<SleepRecord>): SleepRecord => {
  const createdAt = record.createdAt ?? toDayStartIso(record.date);
  const updatedAt = record.updatedAt ?? createdAt;
  const source = isSleepRecordSource(record.source) ? record.source : 'manual';
  const duration = sanitizeSleepDurationMinutes(record.duration);
  return omitUndefinedFields({
    id: normalizeEntityId(record.id) ?? '',
    date: record.date ?? '1970-01-01',
    bedTime: record.bedTime ?? '00:00',
    wakeTime: record.wakeTime ?? '00:00',
    duration,
    quality: normalizeOptionalScale1To5(record.quality) ?? 3,
    tags: normalizeStringArray(record.tags),
    memo: sanitizeSleepMemo(record.memo),
    sleepLatencyMinutes: sanitizeSleepLatencyForDuration(record.sleepLatencyMinutes, duration),
    nightAwakenings: (() => {
      const n = normalizeOptionalNonNegativeInteger(record.nightAwakenings);
      return n !== undefined ? Math.min(MAX_SLEEP_NIGHT_AWAKENINGS, n) : undefined;
    })(),
    wakeEnergy: normalizeOptionalWakeEnergy(record.wakeEnergy),
    naps: Array.isArray(record.naps)
      ? record.naps
          .filter(isPlainRecord)
          .map((nap, index) => normalizeSleepNapSession(nap as Partial<SleepNapSession>, index))
      : [],
    source,
    sourceUpdatedAt:
      isNonEmptyString(record.sourceUpdatedAt)
        ? record.sourceUpdatedAt
        : updatedAt,
    createdAt,
    updatedAt,
    deletedAt: record.deletedAt ?? null,
  });
};

export const normalizeDietCalories = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }

  return Math.min(MAX_DIET_CALORIES, Math.round(value));
};

export const normalizeDietCost = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }

  return Math.min(MAX_DIET_COST, Math.round(value * 100) / 100);
};

const normalizeDietRecord = (record: Partial<DietRecord>, dayStartHour = 0): DietRecord => {
  const createdAt =
    record.createdAt ??
    toDateTimeIso(record.date, record.time, toDayStartIso(record.date), dayStartHour);
  return omitUndefinedFields({
    id: normalizeEntityId(record.id) ?? '',
    date: record.date ?? '1970-01-01',
    time: record.time ?? '00:00',
    type: record.type ?? 'snack',
    name: record.name ?? '',
    image: record.image,
    icon: record.icon,
    icons: Array.isArray(record.icons) ? record.icons.filter(isNonEmptyString) : undefined,
    tags: normalizeFoodSourceArray(record.tags),
    feeling: record.feeling,
    cost: normalizeDietCost(record.cost),
    calories: normalizeDietCalories(record.calories),
    healthScore: normalizeOptionalScale1To5(record.healthScore),
    createdAt,
    updatedAt: record.updatedAt ?? createdAt,
    deletedAt: record.deletedAt ?? null,
  });
};

export const resolveDietFavoriteIcons = (
  favorite: Pick<Partial<DietFavorite>, 'icons'> & { icon?: unknown },
): string[] => {
  const icons = Array.isArray(favorite.icons) ? favorite.icons.filter(isNonEmptyString) : [];
  if (icons.length > 0) {
    return icons;
  }
  return isNonEmptyString(favorite.icon) ? [favorite.icon] : [];
};

const normalizeDietFavorite = (
  favorite: Partial<DietFavorite> & { icon?: unknown },
): DietFavorite => {
  const createdAt = favorite.createdAt ?? EPOCH_ISO;
  return omitUndefinedFields({
    id: normalizeEntityId(favorite.id) ?? '',
    name: favorite.name ?? '',
    icons: resolveDietFavoriteIcons(favorite),
    tags: normalizeFoodSourceArray(favorite.tags),
    feeling: favorite.feeling,
    createdAt,
    updatedAt: favorite.updatedAt ?? favorite.lastUsedAt ?? createdAt,
    deletedAt: favorite.deletedAt ?? null,
    lastUsedAt: favorite.lastUsedAt ?? null,
  });
};

export const normalizeExpandedSyncCollections = (
  snapshot: Partial<DBData>,
  defaultWaterGoal = 2000,
  dayStartHour?: number,
): Pick<DBData, ExpandedSyncCollectionKey> => {
  const effectiveDayStartHour = dayStartHour ?? snapshot.settings?.schedule?.dayStartHour ?? 0;
  const normalizedWaterRaw = Array.isArray(snapshot.waterRecords)
    ? snapshot.waterRecords
        .filter(isPlainRecord)
        .map((record) => normalizeDailyWaterRecord(record as Parameters<typeof normalizeDailyWaterRecord>[0], defaultWaterGoal))
    : [];
  const waterByDate = new Map<string, ReturnType<typeof normalizeDailyWaterRecord>>();
  for (const record of normalizedWaterRaw) {
    const existing = waterByDate.get(record.date);
    if (!existing) {
      waterByDate.set(record.date, record);
    } else {
      waterByDate.set(record.date, mergeWaterRecords(existing, record, defaultWaterGoal));
    }
  }

  return {
    courses: deduplicateIds(
      'course',
      Array.isArray(snapshot.courses)
        ? snapshot.courses.filter(isPlainRecord).map((course) => normalizeCourse(course as Partial<Course>))
        : [],
    ),
    courseExceptions: deduplicateIds(
      'course-exc',
      Array.isArray(snapshot.courseExceptions)
        ? snapshot.courseExceptions
            .filter(isPlainRecord)
            .map((exception) => normalizeCourseException(exception as Partial<CourseException>))
        : [],
    ),
    semesters: deduplicateIds(
      'semester',
      Array.isArray(snapshot.semesters)
        ? snapshot.semesters.filter(isPlainRecord).map((semester) => normalizeSemester(semester as Partial<Semester>))
        : [],
    ),
    weeklyReviews: deduplicateIds(
      'weekly-review',
      Array.isArray(snapshot.weeklyReviews)
        ? snapshot.weeklyReviews
            .filter(isPlainRecord)
            .map((review) => normalizeWeeklyReview(review as Partial<WeeklyReview>))
        : [],
    ),
    sleepRecords: deduplicateIds(
      'sleep',
      Array.isArray(snapshot.sleepRecords)
        ? snapshot.sleepRecords.filter(isPlainRecord).map((record) => normalizeSleepRecord(record as Partial<SleepRecord>))
        : [],
    ),
    dietRecords: deduplicateIds(
      'diet',
      Array.isArray(snapshot.dietRecords)
        ? snapshot.dietRecords.filter(isPlainRecord).map((record) => normalizeDietRecord(record as Partial<DietRecord>, effectiveDayStartHour))
        : [],
    ),
    dietFavorites: deduplicateIds(
      'diet-fav',
      Array.isArray(snapshot.dietFavorites)
        ? snapshot.dietFavorites
            .filter(isPlainRecord)
            .map((favorite) => normalizeDietFavorite(favorite as Partial<DietFavorite>))
        : [],
    ),
    waterRecords: deduplicateIds('water', [...waterByDate.values()]),
  };
};
