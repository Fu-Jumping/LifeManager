import { normalizeDailyWaterRecord } from '../commands/waterModel';
import type {
  Course,
  CourseException,
  DBData,
  DietFavorite,
  DietRecord,
  Semester,
  SleepRecord,
  WeeklyReview,
} from '../types';

const EPOCH_ISO = '1970-01-01T00:00:00.000Z';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}(?::\d{2})?$/;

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

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const toDayStartIso = (date: string | undefined): string =>
  isNonEmptyString(date) && DATE_PATTERN.test(date.trim())
    ? `${date.trim()}T00:00:00.000Z`
    : EPOCH_ISO;

const toDateTimeIso = (
  date: string | undefined,
  time: string | undefined,
  fallback: string,
): string => {
  if (!isNonEmptyString(date) || !DATE_PATTERN.test(date.trim())) {
    return fallback;
  }

  const normalizedTime =
    isNonEmptyString(time) && TIME_PATTERN.test(time.trim())
      ? time.trim().slice(0, 5)
      : '00:00';

  return `${date.trim()}T${normalizedTime}:00.000Z`;
};

const normalizeCourse = (course: Partial<Course>): Course => {
  const createdAt = course.createdAt ?? EPOCH_ISO;
  return {
    id: course.id ?? '',
    name: course.name ?? '',
    teacher: course.teacher,
    color: course.color ?? '#1677ff',
    defaultLocation: course.defaultLocation,
    schedule: Array.isArray(course.schedule) ? course.schedule : [],
    semesterId: course.semesterId ?? '',
    createdAt,
    updatedAt: course.updatedAt ?? createdAt,
    deletedAt: course.deletedAt ?? null,
  };
};

const normalizeCourseException = (
  exception: Partial<CourseException>,
): CourseException => {
  const createdAt =
    exception.createdAt ?? toDayStartIso(exception.originalDate);
  return {
    id: exception.id ?? '',
    courseId: exception.courseId ?? '',
    originalDate: exception.originalDate ?? '1970-01-01',
    type: exception.type ?? 'note',
    newStartTime: exception.newStartTime,
    newEndTime: exception.newEndTime,
    newLocation: exception.newLocation,
    reason: exception.reason,
    note: exception.note,
    createdAt,
    updatedAt: exception.updatedAt ?? createdAt,
    deletedAt: exception.deletedAt ?? null,
  };
};

const normalizeSemester = (semester: Partial<Semester>): Semester => {
  const createdAt = semester.createdAt ?? toDayStartIso(semester.startDate);
  return {
    id: semester.id ?? '',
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
  return {
    id: review.id ?? '',
    startDate: review.startDate ?? '1970-01-01',
    endDate: review.endDate ?? review.startDate ?? '1970-01-01',
    content: review.content ?? '',
    nextWeekPlan: review.nextWeekPlan,
    statsSnapshot: review.statsSnapshot,
    createdAt,
    updatedAt: review.updatedAt ?? createdAt,
    deletedAt: review.deletedAt ?? null,
  };
};

const normalizeSleepRecord = (record: Partial<SleepRecord>): SleepRecord => {
  const createdAt = record.createdAt ?? toDayStartIso(record.date);
  return {
    id: record.id ?? '',
    date: record.date ?? '1970-01-01',
    bedTime: record.bedTime ?? '00:00',
    wakeTime: record.wakeTime ?? '00:00',
    duration:
      typeof record.duration === 'number' && Number.isFinite(record.duration)
        ? record.duration
        : 0,
    quality: record.quality ?? 3,
    tags: Array.isArray(record.tags) ? record.tags : [],
    memo: record.memo,
    createdAt,
    updatedAt: record.updatedAt ?? createdAt,
    deletedAt: record.deletedAt ?? null,
  };
};

const normalizeDietRecord = (record: Partial<DietRecord>): DietRecord => {
  const createdAt =
    record.createdAt ??
    toDateTimeIso(record.date, record.time, toDayStartIso(record.date));
  return {
    id: record.id ?? '',
    date: record.date ?? '1970-01-01',
    time: record.time ?? '00:00',
    type: record.type ?? 'snack',
    name: record.name ?? '',
    image: record.image,
    icon: record.icon,
    icons: record.icons,
    tags: Array.isArray(record.tags) ? record.tags : [],
    feeling: record.feeling,
    cost: record.cost,
    healthScore: record.healthScore,
    createdAt,
    updatedAt: record.updatedAt ?? createdAt,
    deletedAt: record.deletedAt ?? null,
  };
};

const normalizeDietFavorite = (
  favorite: Partial<DietFavorite>,
): DietFavorite => {
  const createdAt = favorite.createdAt ?? EPOCH_ISO;
  return {
    id: favorite.id ?? '',
    name: favorite.name ?? '',
    icons: Array.isArray(favorite.icons) ? favorite.icons.filter(isNonEmptyString) : [],
    tags: Array.isArray(favorite.tags) ? favorite.tags : [],
    feeling: favorite.feeling,
    createdAt,
    updatedAt: favorite.updatedAt ?? favorite.lastUsedAt ?? createdAt,
    deletedAt: favorite.deletedAt ?? null,
    lastUsedAt: favorite.lastUsedAt ?? null,
  };
};

export const normalizeExpandedSyncCollections = (
  snapshot: Partial<DBData>,
  defaultWaterGoal = 2000,
): Pick<DBData, ExpandedSyncCollectionKey> => ({
  courses: Array.isArray(snapshot.courses)
    ? snapshot.courses.map((course) => normalizeCourse(course))
    : [],
  courseExceptions: Array.isArray(snapshot.courseExceptions)
    ? snapshot.courseExceptions.map((exception) =>
        normalizeCourseException(exception),
      )
    : [],
  semesters: Array.isArray(snapshot.semesters)
    ? snapshot.semesters.map((semester) => normalizeSemester(semester))
    : [],
  weeklyReviews: Array.isArray(snapshot.weeklyReviews)
    ? snapshot.weeklyReviews.map((review) => normalizeWeeklyReview(review))
    : [],
  sleepRecords: Array.isArray(snapshot.sleepRecords)
    ? snapshot.sleepRecords.map((record) => normalizeSleepRecord(record))
    : [],
  dietRecords: Array.isArray(snapshot.dietRecords)
    ? snapshot.dietRecords.map((record) => normalizeDietRecord(record))
    : [],
  dietFavorites: Array.isArray(snapshot.dietFavorites)
    ? snapshot.dietFavorites.map((favorite) => normalizeDietFavorite(favorite))
    : [],
  waterRecords: Array.isArray(snapshot.waterRecords)
    ? snapshot.waterRecords.map((record) =>
        normalizeDailyWaterRecord(record as any, defaultWaterGoal),
      )
    : [],
});
