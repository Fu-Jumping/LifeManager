import {
  mergeWaterRecords,
  normalizeDailyWaterRecord,
} from '../commands/waterModel';
import {
  DEFAULT_USER_SETTINGS,
  USER_SETTINGS_PATHS,
  isSamePathValue,
  mergeSettings,
  normalizePomodoroSettings,
} from '../shared/settings';
import type {
  AppSettings,
  Course,
  CourseException,
  DailyJournal,
  DailyWater,
  DBData,
  DietFavorite,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  Semester,
  SleepRecord,
  TaskOccurrenceRecord,
  Task,
  UserSettingsPath,
  UserSettingsPathOperations,
  UserSettingsPathUpdatedAt,
  WeeklyReview,
} from '../types';
import type { SyncApplyResult, SyncRecordEnvelope } from '../types/sync';

type SyncableEntity = {
  id: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

type SettingsRecordPayload = {
  value: unknown;
};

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
    case 'focus.pomodoro':
      settings.focus.pomodoro = normalizePomodoroSettings(value);
      return;
    case 'focus.sounds.enabled':
      settings.focus.sounds.enabled =
        value as AppSettings['focus']['sounds']['enabled'];
      return;
    case 'focus.display.clockMode':
      settings.focus.display.clockMode =
        value as AppSettings['focus']['display']['clockMode'];
      return;
    case 'focus.display.clockHourCycle':
      settings.focus.display.clockHourCycle =
        value as AppSettings['focus']['display']['clockHourCycle'];
      return;
    case 'focus.display.showClockSeconds':
      settings.focus.display.showClockSeconds =
        value as AppSettings['focus']['display']['showClockSeconds'];
      return;
    case 'focus.display.fontFamily':
      settings.focus.display.fontFamily =
        value as AppSettings['focus']['display']['fontFamily'];
      return;
    case 'focus.display.timeSize':
      settings.focus.display.timeSize =
        value as AppSettings['focus']['display']['timeSize'];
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
    case 'dailySummary.sections.sleep':
      settings.dailySummary.sections.sleep =
        value as AppSettings['dailySummary']['sections']['sleep'];
      return;
    case 'dailySummary.sections.focus':
      settings.dailySummary.sections.focus =
        value as AppSettings['dailySummary']['sections']['focus'];
      return;
    case 'dailySummary.sections.diet':
      settings.dailySummary.sections.diet =
        value as AppSettings['dailySummary']['sections']['diet'];
      return;
    case 'dailySummary.sections.journal':
      settings.dailySummary.sections.journal =
        value as AppSettings['dailySummary']['sections']['journal'];
      return;
    case 'dailySummary.sections.tasks':
      settings.dailySummary.sections.tasks =
        value as AppSettings['dailySummary']['sections']['tasks'];
      return;
    case 'dailySummary.sections.projectProgress':
      settings.dailySummary.sections.projectProgress =
        value as AppSettings['dailySummary']['sections']['projectProgress'];
      return;
    case 'dailySummary.sections.habits':
      settings.dailySummary.sections.habits =
        value as AppSettings['dailySummary']['sections']['habits'];
      return;
    case 'dailySummary.sections.tomorrowTasks':
      settings.dailySummary.sections.tomorrowTasks =
        value as AppSettings['dailySummary']['sections']['tomorrowTasks'];
      return;
  }
};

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

const areWaterRecordsEqual = (left: DailyWater, right: DailyWater): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

const sortWaterRecords = (records: DailyWater[]): DailyWater[] =>
  [...records].sort(
    (left, right) =>
      left.date.localeCompare(right.date) || left.id.localeCompare(right.id),
  );

const cloneSleepNaps = (
  naps: SleepRecord['naps'] | undefined,
): SleepRecord['naps'] => Array.isArray(naps) ? naps.map((nap) => ({ ...nap })) : [];

const mergeSleepEnhancedFields = (
  current: SleepRecord | null,
  incoming: SleepRecord,
  updatedAt: string,
): SleepRecord => {
  if (!current) {
    return {
      ...incoming,
      sleepLatencyMinutes: incoming.sleepLatencyMinutes,
      nightAwakenings: incoming.nightAwakenings,
      wakeEnergy: incoming.wakeEnergy,
      naps: cloneSleepNaps(incoming.naps),
      source: incoming.source ?? 'sync',
      sourceUpdatedAt: incoming.sourceUpdatedAt ?? updatedAt,
    };
  }

  return {
    ...incoming,
    sleepLatencyMinutes: current.sleepLatencyMinutes ?? incoming.sleepLatencyMinutes,
    nightAwakenings: current.nightAwakenings ?? incoming.nightAwakenings,
    wakeEnergy: current.wakeEnergy ?? incoming.wakeEnergy,
    naps: current.naps ? cloneSleepNaps(current.naps) : cloneSleepNaps(incoming.naps),
    source: current.source ?? incoming.source ?? 'manual',
    sourceUpdatedAt:
      current.sourceUpdatedAt
      ?? incoming.sourceUpdatedAt
      ?? current.updatedAt
      ?? updatedAt,
  };
};

const applySleepRecordEnvelope = (
  records: SleepRecord[],
  envelope: SyncRecordEnvelope<SleepRecord>,
): { list: SleepRecord[]; applied: boolean } => {
  const index = records.findIndex((record) => record.id === envelope.recordId);
  const current = index >= 0 ? records[index] : null;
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
    return { list: records, applied: false };
  }

  if (envelope.operation === 'delete') {
    if (!current) {
      return { list: records, applied: false };
    }

    const deletedAt = envelope.deletedAt ?? envelope.updatedAt;
    if (current.deletedAt === deletedAt && current.updatedAt === envelope.updatedAt) {
      return { list: records, applied: false };
    }

    const nextRecords = [...records];
    nextRecords[index] = {
      ...current,
      deletedAt,
      updatedAt: envelope.updatedAt,
    };
    return { list: nextRecords, applied: true };
  }

  if (!envelope.payload) {
    return { list: records, applied: false };
  }

  const mergedRecord = mergeSleepEnhancedFields(
    current,
    envelope.payload,
    envelope.updatedAt,
  );
  if (!current) {
    return { list: [...records, mergedRecord], applied: true };
  }

  const nextRecords = [...records];
  nextRecords[index] = mergedRecord;
  return { list: nextRecords, applied: true };
};

const applyWaterRecordEnvelope = (
  records: DailyWater[],
  envelope: SyncRecordEnvelope<DailyWater>,
): { list: DailyWater[]; applied: boolean } => {
  const index = records.findIndex((record) => record.id === envelope.recordId);
  const current =
    index >= 0 ? normalizeDailyWaterRecord(records[index] as DailyWater) : null;

  if (envelope.operation !== 'delete' && !envelope.payload) {
    return { list: records, applied: false };
  }

  if (envelope.operation === 'delete' && !current) {
    return { list: records, applied: false };
  }

  const date =
    current?.date ??
    envelope.payload?.date ??
    (envelope.recordId.startsWith('water:')
      ? envelope.recordId.slice('water:'.length)
      : null);

  if (!date) {
    return { list: records, applied: false };
  }

  const defaultGoal = current?.goal ?? envelope.payload?.goal ?? 2000;
  const incomingRecord = normalizeDailyWaterRecord(
    envelope.operation === 'delete'
      ? {
          id: envelope.recordId,
          date,
          goal: current?.goal ?? defaultGoal,
          goalUpdatedAt: current?.goalUpdatedAt ?? envelope.updatedAt,
          intakes: current?.intakes ?? [],
          createdAt: current?.createdAt ?? envelope.updatedAt,
          updatedAt: envelope.updatedAt,
          deletedAt: envelope.deletedAt ?? envelope.updatedAt,
        }
      : {
          ...envelope.payload,
          id: envelope.recordId,
          date,
          updatedAt: envelope.updatedAt,
          deletedAt: envelope.deletedAt ?? envelope.payload?.deletedAt ?? null,
        },
    defaultGoal,
  );

  if (!current) {
    return {
      list: sortWaterRecords([...records, incomingRecord]),
      applied: true,
    };
  }

  const nextRecord = mergeWaterRecords(current, incomingRecord, defaultGoal);
  if (areWaterRecordsEqual(current, nextRecord)) {
    return { list: records, applied: false };
  }

  const nextRecords = [...records];
  nextRecords[index] = nextRecord;
  return {
    list: sortWaterRecords(nextRecords),
    applied: true,
  };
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

export const applySyncRecordsToSnapshot = (
  snapshot: DBData,
  records: SyncRecordEnvelope[],
): SyncApplyResult => {
  if (records.length === 0) {
    return {
      appliedCount: 0,
      snapshot,
    };
  }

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
        case 'taskOccurrences': {
          const result = applyToEntityList<TaskOccurrenceRecord>(
            nextSnapshot.taskOccurrences ?? [],
            record as SyncRecordEnvelope<TaskOccurrenceRecord>,
          );
          nextSnapshot.taskOccurrences = result.list;
          if (result.applied) {
            appliedCount += 1;
          }
          return;
        }
        case 'sleepRecords': {
          const result = applySleepRecordEnvelope(
            nextSnapshot.sleepRecords,
            record as SyncRecordEnvelope<SleepRecord>,
          );
          nextSnapshot.sleepRecords = result.list;
          if (result.applied) {
            appliedCount += 1;
          }
          return;
        }
        case 'dietRecords': {
          const result = applyToEntityList<DietRecord>(
            nextSnapshot.dietRecords,
            record as SyncRecordEnvelope<DietRecord>,
          );
          nextSnapshot.dietRecords = result.list;
          if (result.applied) {
            appliedCount += 1;
          }
          return;
        }
        case 'dietFavorites': {
          const result = applyToEntityList<DietFavorite>(
            nextSnapshot.dietFavorites ?? [],
            record as SyncRecordEnvelope<DietFavorite>,
          );
          nextSnapshot.dietFavorites = result.list;
          if (result.applied) {
            appliedCount += 1;
          }
          return;
        }
        case 'waterRecords': {
          const result = applyWaterRecordEnvelope(
            nextSnapshot.waterRecords,
            record as SyncRecordEnvelope<DailyWater>,
          );
          nextSnapshot.waterRecords = result.list;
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
        case 'courses': {
          const result = applyToEntityList<Course>(
            nextSnapshot.courses,
            record as SyncRecordEnvelope<Course>,
          );
          nextSnapshot.courses = result.list;
          if (result.applied) {
            appliedCount += 1;
          }
          return;
        }
        case 'courseExceptions': {
          const result = applyToEntityList<CourseException>(
            nextSnapshot.courseExceptions,
            record as SyncRecordEnvelope<CourseException>,
          );
          nextSnapshot.courseExceptions = result.list;
          if (result.applied) {
            appliedCount += 1;
          }
          return;
        }
        case 'semesters': {
          const result = applyToEntityList<Semester>(
            nextSnapshot.semesters,
            record as SyncRecordEnvelope<Semester>,
          );
          nextSnapshot.semesters = result.list;
          if (result.applied) {
            appliedCount += 1;
          }
          return;
        }
        case 'weeklyReviews': {
          const result = applyToEntityList<WeeklyReview>(
            nextSnapshot.weeklyReviews,
            record as SyncRecordEnvelope<WeeklyReview>,
          );
          nextSnapshot.weeklyReviews = result.list;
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

  return {
    appliedCount,
    snapshot: appliedCount > 0 ? nextSnapshot : snapshot,
  };
};
