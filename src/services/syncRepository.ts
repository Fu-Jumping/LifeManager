import {
  DEFAULT_USER_SETTINGS,
  USER_SETTINGS_PATHS,
  isSamePathValue,
  mergeSettings,
} from '../shared/settings';
import { appRepository, type AppRepository } from '../repositories/appRepository';
import type {
  AppSettings,
  DailyJournal,
  DBData,
  SleepRecord,
  UserSettingsPathOperation,
  UserSettingsPath,
} from '../types';
import {
  buildSyncIdempotencyKey,
  buildSyncPullEchoKey,
  compareSyncCursorPosition,
  type OutboxItem,
  type SyncCursor,
  type SyncPullEchoState,
  type SyncRecordEnvelope,
} from '../types/sync';

type SyncableEntity = {
  id: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

type SettingsRecordPayload = {
  value: unknown;
};

export interface PrepareOutboxItemsInput {
  deviceId: string;
  cursor: SyncCursor | null;
  pullEchoes?: SyncPullEchoState;
  limit?: number;
}

export interface ApplyPullRecordsResult {
  appliedCount: number;
  snapshot: DBData;
}

export interface SyncRepository {
  prepareOutboxItems: (
    input: PrepareOutboxItemsInput,
  ) => Promise<OutboxItem[]>;
  applyPullRecords: (
    records: SyncRecordEnvelope[],
  ) => Promise<ApplyPullRecordsResult>;
}

const compareSyncPosition = (
  left: { updatedAt: string; recordId: string; idempotencyKey: string },
  right: { updatedAt: string; recordId: string; idempotencyKey: string },
): number =>
  left.updatedAt.localeCompare(right.updatedAt) ||
  left.recordId.localeCompare(right.recordId) ||
  left.idempotencyKey.localeCompare(right.idempotencyKey);

const resolveUpdatedAt = (
  updatedAt?: string | null,
  deletedAt?: string | null,
): string => {
  if (deletedAt && (!updatedAt || deletedAt > updatedAt)) {
    return deletedAt;
  }

  return updatedAt ?? deletedAt ?? new Date(0).toISOString();
};

const isAfterCursor = (
  updatedAt: string,
  recordId: string,
  idempotencyKey: string,
  cursor: SyncCursor | null,
): boolean =>
  compareSyncCursorPosition(
    {
      updatedAfter: updatedAt,
      lastSeenId: recordId,
      lastSeenIdempotencyKey: idempotencyKey,
    },
    cursor,
  ) > 0;

const matchesPullEcho = (
  envelope: SyncRecordEnvelope,
  pullEchoes?: SyncPullEchoState,
): boolean => {
  if (!pullEchoes) {
    return false;
  }

  const pullEcho =
    pullEchoes[
      buildSyncPullEchoKey({
        domain: envelope.domain,
        recordId: envelope.recordId,
      })
    ];

  return Boolean(
    pullEcho &&
      pullEcho.updatedAt === envelope.updatedAt &&
      pullEcho.operation === envelope.operation &&
      (pullEcho.deletedAt ?? null) === (envelope.deletedAt ?? null),
  );
};

const getSettingsPathValue = (
  settings: AppSettings,
  path: UserSettingsPath,
): unknown => {
  switch (path) {
    case 'general.username':
      return settings.general.username;
    case 'general.avatar':
      return settings.general.avatar;
    case 'general.theme':
      return settings.general.theme;
    case 'general.signature':
      return settings.general.signature;
    case 'general.greetings':
      return settings.general.greetings;
    case 'companion.useCustomName':
      return settings.companion.useCustomName;
    case 'companion.customName':
      return settings.companion.customName;
    case 'companion.tone':
      return settings.companion.tone;
    case 'companion.nameUsage':
      return settings.companion.nameUsage;
    case 'companion.lateNightCare':
      return settings.companion.lateNightCare;
    case 'companion.focusCare':
      return settings.companion.focusCare;
    case 'schedule.startHour':
      return settings.schedule.startHour;
    case 'schedule.endHour':
      return settings.schedule.endHour;
    case 'schedule.startOfWeek':
      return settings.schedule.startOfWeek;
    case 'schedule.dayStartHour':
      return settings.schedule.dayStartHour;
    case 'schedule.timeFormat':
      return settings.schedule.timeFormat;
    case 'schedule.dateFormat':
      return settings.schedule.dateFormat;
    case 'schedule.dateSeparator':
      return settings.schedule.dateSeparator;
    case 'focus.defaultDuration':
      return settings.focus.defaultDuration;
    case 'focus.allowManualEntry':
      return settings.focus.allowManualEntry;
    case 'focus.pomodoro':
      return settings.focus.pomodoro;
    case 'focus.sounds.enabled':
      return settings.focus.sounds.enabled;
    case 'focus.display.clockMode':
      return settings.focus.display.clockMode;
    case 'focus.display.clockHourCycle':
      return settings.focus.display.clockHourCycle;
    case 'focus.display.showClockSeconds':
      return settings.focus.display.showClockSeconds;
    case 'focus.display.fontFamily':
      return settings.focus.display.fontFamily;
    case 'focus.display.timeSize':
      return settings.focus.display.timeSize;
    case 'notifications.dailySummary.enabled':
      return settings.notifications.dailySummary.enabled;
    case 'notifications.dailySummary.time':
      return settings.notifications.dailySummary.time;
    case 'notifications.focusReminder.enabled':
      return settings.notifications.focusReminder.enabled;
    case 'notifications.focusReminder.interval':
      return settings.notifications.focusReminder.interval;
    case 'diet.dailyWaterGoal':
      return settings.diet.dailyWaterGoal;
    case 'dailySummary.sections.sleep':
      return settings.dailySummary.sections.sleep;
    case 'dailySummary.sections.focus':
      return settings.dailySummary.sections.focus;
    case 'dailySummary.sections.diet':
      return settings.dailySummary.sections.diet;
    case 'dailySummary.sections.journal':
      return settings.dailySummary.sections.journal;
    case 'dailySummary.sections.tasks':
      return settings.dailySummary.sections.tasks;
    case 'dailySummary.sections.projectProgress':
      return settings.dailySummary.sections.projectProgress;
    case 'dailySummary.sections.habits':
      return settings.dailySummary.sections.habits;
    case 'dailySummary.sections.tomorrowTasks':
      return settings.dailySummary.sections.tomorrowTasks;
    default:
      return null;
  }
};

const getDefaultSettingsPathValue = (path: UserSettingsPath): unknown => {
  switch (path) {
    case 'general.username':
      return DEFAULT_USER_SETTINGS.general.username;
    case 'general.avatar':
      return DEFAULT_USER_SETTINGS.general.avatar;
    case 'general.theme':
      return DEFAULT_USER_SETTINGS.general.theme;
    case 'general.signature':
      return DEFAULT_USER_SETTINGS.general.signature;
    case 'general.greetings':
      return DEFAULT_USER_SETTINGS.general.greetings;
    case 'companion.useCustomName':
      return DEFAULT_USER_SETTINGS.companion.useCustomName;
    case 'companion.customName':
      return DEFAULT_USER_SETTINGS.companion.customName;
    case 'companion.tone':
      return DEFAULT_USER_SETTINGS.companion.tone;
    case 'companion.nameUsage':
      return DEFAULT_USER_SETTINGS.companion.nameUsage;
    case 'companion.lateNightCare':
      return DEFAULT_USER_SETTINGS.companion.lateNightCare;
    case 'companion.focusCare':
      return DEFAULT_USER_SETTINGS.companion.focusCare;
    case 'schedule.startHour':
      return DEFAULT_USER_SETTINGS.schedule.startHour;
    case 'schedule.endHour':
      return DEFAULT_USER_SETTINGS.schedule.endHour;
    case 'schedule.startOfWeek':
      return DEFAULT_USER_SETTINGS.schedule.startOfWeek;
    case 'schedule.dayStartHour':
      return DEFAULT_USER_SETTINGS.schedule.dayStartHour;
    case 'schedule.timeFormat':
      return DEFAULT_USER_SETTINGS.schedule.timeFormat;
    case 'schedule.dateFormat':
      return DEFAULT_USER_SETTINGS.schedule.dateFormat;
    case 'schedule.dateSeparator':
      return DEFAULT_USER_SETTINGS.schedule.dateSeparator;
    case 'focus.defaultDuration':
      return DEFAULT_USER_SETTINGS.focus.defaultDuration;
    case 'focus.allowManualEntry':
      return DEFAULT_USER_SETTINGS.focus.allowManualEntry;
    case 'focus.pomodoro':
      return DEFAULT_USER_SETTINGS.focus.pomodoro;
    case 'focus.sounds.enabled':
      return DEFAULT_USER_SETTINGS.focus.sounds.enabled;
    case 'focus.display.clockMode':
      return DEFAULT_USER_SETTINGS.focus.display.clockMode;
    case 'focus.display.clockHourCycle':
      return DEFAULT_USER_SETTINGS.focus.display.clockHourCycle;
    case 'focus.display.showClockSeconds':
      return DEFAULT_USER_SETTINGS.focus.display.showClockSeconds;
    case 'focus.display.fontFamily':
      return DEFAULT_USER_SETTINGS.focus.display.fontFamily;
    case 'focus.display.timeSize':
      return DEFAULT_USER_SETTINGS.focus.display.timeSize;
    case 'notifications.dailySummary.enabled':
      return DEFAULT_USER_SETTINGS.notifications.dailySummary.enabled;
    case 'notifications.dailySummary.time':
      return DEFAULT_USER_SETTINGS.notifications.dailySummary.time;
    case 'notifications.focusReminder.enabled':
      return DEFAULT_USER_SETTINGS.notifications.focusReminder.enabled;
    case 'notifications.focusReminder.interval':
      return DEFAULT_USER_SETTINGS.notifications.focusReminder.interval;
    case 'diet.dailyWaterGoal':
      return DEFAULT_USER_SETTINGS.diet.dailyWaterGoal;
    case 'dailySummary.sections.sleep':
      return DEFAULT_USER_SETTINGS.dailySummary.sections.sleep;
    case 'dailySummary.sections.focus':
      return DEFAULT_USER_SETTINGS.dailySummary.sections.focus;
    case 'dailySummary.sections.diet':
      return DEFAULT_USER_SETTINGS.dailySummary.sections.diet;
    case 'dailySummary.sections.journal':
      return DEFAULT_USER_SETTINGS.dailySummary.sections.journal;
    case 'dailySummary.sections.tasks':
      return DEFAULT_USER_SETTINGS.dailySummary.sections.tasks;
    case 'dailySummary.sections.projectProgress':
      return DEFAULT_USER_SETTINGS.dailySummary.sections.projectProgress;
    case 'dailySummary.sections.habits':
      return DEFAULT_USER_SETTINGS.dailySummary.sections.habits;
    case 'dailySummary.sections.tomorrowTasks':
      return DEFAULT_USER_SETTINGS.dailySummary.sections.tomorrowTasks;
    default:
      return null;
  }
};

const toEnvelope = <T>(
  domain: SyncRecordEnvelope<T>['domain'],
  recordId: string,
  payload: T | null,
  updatedAt: string,
  deviceId: string,
  deletedAt?: string | null,
): OutboxItem<T> => {
  const operation = deletedAt ? 'delete' : 'upsert';

  const envelope: SyncRecordEnvelope<T> = {
    domain,
    recordId,
    operation,
    payload: deletedAt ? null : payload,
    updatedAt,
    ...(deletedAt ? { deletedAt } : {}),
    deviceId,
    idempotencyKey: buildSyncIdempotencyKey({
      deviceId,
      domain,
      recordId,
      updatedAt,
      operation,
    }),
  };

  return {
    id: envelope.idempotencyKey,
    envelope,
  };
};

const serializeEntity = <T extends SyncableEntity>(
  domain: SyncRecordEnvelope<T>['domain'],
  entity: T,
  deviceId: string,
): OutboxItem<T> =>
  toEnvelope(
    domain,
    entity.id,
    entity,
    resolveUpdatedAt(entity.updatedAt, entity.deletedAt),
    deviceId,
    entity.deletedAt ?? null,
  );

type SyncSleepCorePayload = Omit<
  SleepRecord,
  'sleepLatencyMinutes' | 'nightAwakenings' | 'wakeEnergy' | 'naps' | 'source' | 'sourceUpdatedAt'
>;

const toSyncSleepCorePayload = (record: SleepRecord): SyncSleepCorePayload => ({
  id: record.id,
  date: record.date,
  bedTime: record.bedTime,
  wakeTime: record.wakeTime,
  duration: record.duration,
  quality: record.quality,
  tags: record.tags,
  memo: record.memo,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
  deletedAt: record.deletedAt ?? null,
});

const serializeJournal = (
  journal: DailyJournal,
  deviceId: string,
): OutboxItem<DailyJournal> =>
  toEnvelope(
    'journals',
    journal.date,
    journal,
    journal.updatedAt ?? new Date(0).toISOString(),
    deviceId,
  );

const serializeSettings = (
  settings: AppSettings,
  deviceId: string,
): OutboxItem<SettingsRecordPayload>[] =>
  USER_SETTINGS_PATHS.flatMap((path) => {
    const updatedAt =
      settings.syncMetadata?.userSettingsPathUpdatedAt?.[path] ?? null;
    if (!updatedAt) {
      return [];
    }

    const operation: UserSettingsPathOperation =
      settings.syncMetadata?.userSettingsPathOperations?.[path] ??
      (isSamePathValue(
        getSettingsPathValue(settings, path),
        getDefaultSettingsPathValue(path),
      )
        ? 'delete'
        : 'upsert');

    return [
      toEnvelope(
        'userSettings',
        path,
        operation === 'delete'
          ? null
          : {
              value: getSettingsPathValue(settings, path),
            },
        updatedAt,
        deviceId,
        operation === 'delete' ? updatedAt : null,
      ),
    ];
  });

export const createSyncRepository = (
  deps: { appRepo?: AppRepository } = {},
): SyncRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    prepareOutboxItems: async ({ deviceId, cursor, pullEchoes, limit }) => {
      const snapshot = await appRepo.readSnapshot();
      const items = [
        ...snapshot.tasks.map((task) => serializeEntity('tasks', task, deviceId)),
        ...(snapshot.taskOccurrences ?? []).map((record) =>
          serializeEntity('taskOccurrences', record, deviceId),
        ),
        ...snapshot.sleepRecords.map((record) =>
          serializeEntity(
            'sleepRecords',
            toSyncSleepCorePayload(record),
            deviceId,
          ),
        ),
        ...snapshot.dietRecords.map((record) =>
          serializeEntity('dietRecords', record, deviceId),
        ),
        ...(snapshot.dietFavorites ?? []).map((favorite) =>
          serializeEntity('dietFavorites', favorite, deviceId),
        ),
        ...snapshot.waterRecords.map((record) =>
          serializeEntity('waterRecords', record, deviceId),
        ),
        ...snapshot.habits.map((habit) =>
          serializeEntity('habits', habit, deviceId),
        ),
        ...snapshot.habitRecords.map((record) =>
          serializeEntity('habitRecords', record, deviceId),
        ),
        ...snapshot.focusLogs.map((log) =>
          serializeEntity('focusLogs', log, deviceId),
        ),
        ...snapshot.courses.map((record) =>
          serializeEntity('courses', record, deviceId),
        ),
        ...snapshot.courseExceptions.map((record) =>
          serializeEntity('courseExceptions', record, deviceId),
        ),
        ...snapshot.semesters.map((record) =>
          serializeEntity('semesters', record, deviceId),
        ),
        ...snapshot.weeklyReviews.map((record) =>
          serializeEntity('weeklyReviews', record, deviceId),
        ),
        ...Object.values(snapshot.journals).map((journal) =>
          serializeJournal(journal, deviceId),
        ),
        ...serializeSettings(snapshot.settings ?? mergeSettings({}), deviceId),
      ]
        .filter((item) =>
          isAfterCursor(
            item.envelope.updatedAt,
            item.envelope.recordId,
            item.envelope.idempotencyKey,
            cursor,
          ),
        )
        .filter((item) => !matchesPullEcho(item.envelope, pullEchoes))
        .sort((left, right) =>
          compareSyncPosition(
            {
              updatedAt: left.envelope.updatedAt,
              recordId: left.envelope.recordId,
              idempotencyKey: left.envelope.idempotencyKey,
            },
            {
              updatedAt: right.envelope.updatedAt,
              recordId: right.envelope.recordId,
              idempotencyKey: right.envelope.idempotencyKey,
            },
          ),
        );

      return typeof limit === 'number' && limit >= 0 ? items.slice(0, limit) : items;
    },
    applyPullRecords: async (records) => {
      if (records.length === 0) {
        const snapshot = await appRepo.readSnapshot();
        return {
          appliedCount: 0,
          snapshot,
        };
      }

      return appRepo.applySyncRecords(records);
    },
  };
};

export const syncRepository = createSyncRepository();
