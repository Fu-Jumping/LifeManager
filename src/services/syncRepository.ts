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
  FocusLog,
  Habit,
  HabitRecord,
  Task,
  UserSettingsPathOperation,
  UserSettingsPath,
  UserSettingsPathOperations,
  UserSettingsPathUpdatedAt,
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

const cloneSnapshot = <T>(value: T): T => structuredClone(value);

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
    case 'focus.sounds.enabled':
      return settings.focus.sounds.enabled;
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
    case 'focus.sounds.enabled':
      return DEFAULT_USER_SETTINGS.focus.sounds.enabled;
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
    default:
      return null;
  }
};

const setSettingsPathValue = (
  settings: AppSettings,
  path: UserSettingsPath,
  value: unknown,
): void => {
  switch (path) {
    case 'general.username':
      settings.general.username = value as AppSettings['general']['username'];
      return;
    case 'general.avatar':
      settings.general.avatar = value as AppSettings['general']['avatar'];
      return;
    case 'general.theme':
      settings.general.theme = value as AppSettings['general']['theme'];
      return;
    case 'general.signature':
      settings.general.signature = value as AppSettings['general']['signature'];
      return;
    case 'general.greetings':
      settings.general.greetings = value as AppSettings['general']['greetings'];
      return;
    case 'companion.useCustomName':
      settings.companion.useCustomName =
        value as AppSettings['companion']['useCustomName'];
      return;
    case 'companion.customName':
      settings.companion.customName =
        value as AppSettings['companion']['customName'];
      return;
    case 'companion.tone':
      settings.companion.tone = value as AppSettings['companion']['tone'];
      return;
    case 'companion.nameUsage':
      settings.companion.nameUsage =
        value as AppSettings['companion']['nameUsage'];
      return;
    case 'companion.lateNightCare':
      settings.companion.lateNightCare =
        value as AppSettings['companion']['lateNightCare'];
      return;
    case 'companion.focusCare':
      settings.companion.focusCare =
        value as AppSettings['companion']['focusCare'];
      return;
    case 'schedule.startHour':
      settings.schedule.startHour = value as AppSettings['schedule']['startHour'];
      return;
    case 'schedule.endHour':
      settings.schedule.endHour = value as AppSettings['schedule']['endHour'];
      return;
    case 'schedule.startOfWeek':
      settings.schedule.startOfWeek =
        value as AppSettings['schedule']['startOfWeek'];
      return;
    case 'schedule.dayStartHour':
      settings.schedule.dayStartHour =
        value as AppSettings['schedule']['dayStartHour'];
      return;
    case 'schedule.timeFormat':
      settings.schedule.timeFormat =
        value as AppSettings['schedule']['timeFormat'];
      return;
    case 'schedule.dateFormat':
      settings.schedule.dateFormat =
        value as AppSettings['schedule']['dateFormat'];
      return;
    case 'schedule.dateSeparator':
      settings.schedule.dateSeparator =
        value as AppSettings['schedule']['dateSeparator'];
      return;
    case 'focus.defaultDuration':
      settings.focus.defaultDuration =
        value as AppSettings['focus']['defaultDuration'];
      return;
    case 'focus.allowManualEntry':
      settings.focus.allowManualEntry =
        value as AppSettings['focus']['allowManualEntry'];
      return;
    case 'focus.sounds.enabled':
      settings.focus.sounds.enabled =
        value as AppSettings['focus']['sounds']['enabled'];
      return;
    case 'notifications.dailySummary.enabled':
      settings.notifications.dailySummary.enabled =
        value as AppSettings['notifications']['dailySummary']['enabled'];
      return;
    case 'notifications.dailySummary.time':
      settings.notifications.dailySummary.time =
        value as AppSettings['notifications']['dailySummary']['time'];
      return;
    case 'notifications.focusReminder.enabled':
      settings.notifications.focusReminder.enabled =
        value as AppSettings['notifications']['focusReminder']['enabled'];
      return;
    case 'notifications.focusReminder.interval':
      settings.notifications.focusReminder.interval =
        value as AppSettings['notifications']['focusReminder']['interval'];
      return;
    case 'diet.dailyWaterGoal':
      settings.diet.dailyWaterGoal =
        value as AppSettings['diet']['dailyWaterGoal'];
      return;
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

const shouldApplyIncomingRecord = (
  currentUpdatedAt: string | null,
  incomingUpdatedAt: string,
  operation: SyncRecordEnvelope['operation'],
): boolean => {
  if (!currentUpdatedAt) {
    return true;
  }

  if (incomingUpdatedAt > currentUpdatedAt) {
    return true;
  }

  if (incomingUpdatedAt < currentUpdatedAt) {
    return false;
  }

  return operation === 'delete';
};

const applyToEntityList = <T extends SyncableEntity>(
  list: T[],
  envelope: SyncRecordEnvelope<T>,
  onDelete?: (item: T, deletedAt: string) => T,
): { list: T[]; applied: boolean } => {
  const index = list.findIndex((item) => item.id === envelope.recordId);
  const current = index >= 0 ? list[index] : null;
  const incomingUpdatedAt = resolveUpdatedAt(
    envelope.updatedAt,
    envelope.deletedAt ?? null,
  );
  const currentUpdatedAt = current
    ? resolveUpdatedAt(current.updatedAt, current.deletedAt ?? null)
    : null;

  if (
    !shouldApplyIncomingRecord(
      currentUpdatedAt,
      incomingUpdatedAt,
      envelope.operation,
    )
  ) {
    return { list, applied: false };
  }

  if (envelope.operation === 'delete') {
    if (!current) {
      return { list, applied: false };
    }

    const deletedAt = envelope.deletedAt ?? envelope.updatedAt;
    if (current.deletedAt === deletedAt && current.updatedAt === envelope.updatedAt) {
      return { list, applied: false };
    }

    const nextItem = onDelete
      ? onDelete(current, deletedAt)
      : ({
          ...current,
          deletedAt,
          updatedAt: envelope.updatedAt,
        } as T);
    const nextList = [...list];
    nextList[index] = nextItem;
    return { list: nextList, applied: true };
  }

  if (!envelope.payload) {
    return { list, applied: false };
  }

  if (!current) {
    return { list: [...list, envelope.payload], applied: true };
  }

  const nextList = [...list];
  nextList[index] = envelope.payload;
  return { list: nextList, applied: true };
};

const applyJournalEnvelope = (
  journals: DBData['journals'],
  envelope: SyncRecordEnvelope<DailyJournal>,
): { journals: DBData['journals']; applied: boolean } => {
  const current = journals[envelope.recordId];
  const currentUpdatedAt = current?.updatedAt ?? null;

  if (
    !shouldApplyIncomingRecord(
      currentUpdatedAt,
      envelope.updatedAt,
      envelope.operation,
    )
  ) {
    return { journals, applied: false };
  }

  if (envelope.operation === 'delete') {
    if (!current) {
      return { journals, applied: false };
    }

    const nextJournals = { ...journals };
    delete nextJournals[envelope.recordId];
    return { journals: nextJournals, applied: true };
  }

  if (!envelope.payload) {
    return { journals, applied: false };
  }

  return {
    journals: {
      ...journals,
      [envelope.recordId]: envelope.payload,
    },
    applied: true,
  };
};

const isUserSettingsPath = (value: string): value is UserSettingsPath =>
  USER_SETTINGS_PATHS.includes(value as UserSettingsPath);

const applyUserSettingsEnvelope = (
  settings: AppSettings,
  envelope: SyncRecordEnvelope<SettingsRecordPayload>,
): { settings: AppSettings; applied: boolean } => {
  if (!isUserSettingsPath(envelope.recordId)) {
    return { settings, applied: false };
  }

  const currentUpdatedAt =
    settings.syncMetadata?.userSettingsPathUpdatedAt?.[envelope.recordId] ?? null;
  const currentOperation =
    settings.syncMetadata?.userSettingsPathOperations?.[envelope.recordId] ?? null;
  if (
    !shouldApplyIncomingRecord(
      currentUpdatedAt,
      envelope.updatedAt,
      envelope.operation,
    )
  ) {
    return { settings, applied: false };
  }

  if (envelope.operation !== 'delete' && !envelope.payload) {
    return { settings, applied: false };
  }

  const currentValue = getSettingsPathValue(settings, envelope.recordId);
  const nextSettings = mergeSettings(cloneSnapshot(settings));
  const nextValue =
    envelope.operation === 'delete'
      ? getDefaultSettingsPathValue(envelope.recordId)
      : envelope.payload?.value;

  if (
    currentUpdatedAt === envelope.updatedAt &&
    currentOperation === envelope.operation &&
    isSamePathValue(currentValue, nextValue)
  ) {
    return { settings, applied: false };
  }

  setSettingsPathValue(nextSettings, envelope.recordId, nextValue);
  const nextPathUpdatedAt: UserSettingsPathUpdatedAt = {
    ...nextSettings.syncMetadata!.userSettingsPathUpdatedAt,
    [envelope.recordId]: envelope.updatedAt,
  };
  const nextPathOperations: UserSettingsPathOperations = {
    ...nextSettings.syncMetadata!.userSettingsPathOperations,
    [envelope.recordId]: envelope.operation,
  };
  nextSettings.syncMetadata = {
    userSettingsPathUpdatedAt: nextPathUpdatedAt,
    userSettingsPathOperations: nextPathOperations,
  };

  return {
    settings: nextSettings,
    applied: true,
  };
};

export const createSyncRepository = (
  deps: { appRepo?: AppRepository } = {},
): SyncRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    prepareOutboxItems: async ({ deviceId, cursor, pullEchoes, limit }) => {
      const snapshot = await appRepo.readSnapshot();
      const items = [
        ...snapshot.tasks.map((task) => serializeEntity('tasks', task, deviceId)),
        ...snapshot.habits.map((habit) =>
          serializeEntity('habits', habit, deviceId),
        ),
        ...snapshot.habitRecords.map((record) =>
          serializeEntity('habitRecords', record, deviceId),
        ),
        ...snapshot.focusLogs.map((log) =>
          serializeEntity('focusLogs', log, deviceId),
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

      const snapshot = await appRepo.readSnapshot();
      const nextSnapshot = cloneSnapshot(snapshot);
      let appliedCount = 0;

      [...records]
        .sort((left, right) =>
          compareSyncPosition(
            {
              updatedAt: left.updatedAt,
              recordId: left.recordId,
              idempotencyKey: left.idempotencyKey,
            },
            {
              updatedAt: right.updatedAt,
              recordId: right.recordId,
              idempotencyKey: right.idempotencyKey,
            },
          ),
        )
        .forEach((record) => {
          switch (record.domain) {
            case 'tasks': {
              const result = applyToEntityList<Task>(
                nextSnapshot.tasks,
                record as SyncRecordEnvelope<Task>,
              );
              nextSnapshot.tasks = result.list;
              if (result.applied) {
                appliedCount += 1;
              }
              return;
            }
            case 'habits': {
              const result = applyToEntityList<Habit>(
                nextSnapshot.habits,
                record as SyncRecordEnvelope<Habit>,
                (item, deletedAt) => ({
                  ...item,
                  archived: true,
                  deletedAt,
                  updatedAt: record.updatedAt,
                }),
              );
              nextSnapshot.habits = result.list;
              if (result.applied) {
                appliedCount += 1;
              }
              return;
            }
            case 'habitRecords': {
              const result = applyToEntityList<HabitRecord>(
                nextSnapshot.habitRecords,
                record as SyncRecordEnvelope<HabitRecord>,
              );
              nextSnapshot.habitRecords = result.list;
              if (result.applied) {
                appliedCount += 1;
              }
              return;
            }
            case 'focusLogs': {
              const result = applyToEntityList<FocusLog>(
                nextSnapshot.focusLogs,
                record as SyncRecordEnvelope<FocusLog>,
              );
              nextSnapshot.focusLogs = result.list;
              if (result.applied) {
                appliedCount += 1;
              }
              return;
            }
            case 'journals': {
              const result = applyJournalEnvelope(
                nextSnapshot.journals,
                record as SyncRecordEnvelope<DailyJournal>,
              );
              nextSnapshot.journals = result.journals;
              if (result.applied) {
                appliedCount += 1;
              }
              return;
            }
            case 'userSettings': {
              const result = applyUserSettingsEnvelope(
                nextSnapshot.settings ?? mergeSettings({}),
                record as SyncRecordEnvelope<SettingsRecordPayload>,
              );
              nextSnapshot.settings = result.settings;
              if (result.applied) {
                appliedCount += 1;
              }
              return;
            }
          }
        });

      const persistedSnapshot =
        appliedCount > 0
          ? await appRepo.replaceSnapshot(nextSnapshot)
          : snapshot;

      return {
        appliedCount,
        snapshot: persistedSnapshot,
      };
    },
  };
};

export const syncRepository = createSyncRepository();
