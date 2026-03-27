import type {
  AppSettings,
  AppSettingsPatch,
  DeviceSettings,
  NormalizedSettings,
  UserSettings,
  UserSettingsEnvelope,
  UserSettingsPath,
  UserSettingsPathOperation,
  UserSettingsPathOperations,
  UserSettingsPathUpdatedAt,
  UserSettingsSyncMetadata,
  UserSettingsSyncMetadataPatch,
} from '../types';

export const USER_SETTINGS_PATHS: UserSettingsPath[] = [
  'general.username',
  'general.avatar',
  'general.theme',
  'general.signature',
  'general.greetings',
  'companion.useCustomName',
  'companion.customName',
  'companion.tone',
  'companion.nameUsage',
  'companion.lateNightCare',
  'companion.focusCare',
  'schedule.startHour',
  'schedule.endHour',
  'schedule.startOfWeek',
  'schedule.dayStartHour',
  'schedule.timeFormat',
  'schedule.dateFormat',
  'schedule.dateSeparator',
  'focus.defaultDuration',
  'focus.allowManualEntry',
  'focus.sounds.enabled',
  'notifications.dailySummary.enabled',
  'notifications.dailySummary.time',
  'notifications.focusReminder.enabled',
  'notifications.focusReminder.interval',
  'diet.dailyWaterGoal',
];

export const DEFAULT_USER_SETTINGS: UserSettings = {
  general: {
    username: 'User',
    avatar: undefined,
    theme: 'auto',
    signature: 'To be a better self',
    greetings: {},
  },
  companion: {
    useCustomName: false,
    customName: '',
    tone: 'gentle',
    nameUsage: 'balanced',
    lateNightCare: true,
    focusCare: true,
  },
  schedule: {
    startHour: 7,
    endHour: 23,
    startOfWeek: 1,
    dayStartHour: 0,
    timeFormat: '24h',
    dateFormat: 'YYYY-MM-DD',
    dateSeparator: '-',
  },
  focus: {
    defaultDuration: 25,
    allowManualEntry: true,
    sounds: {
      enabled: true,
    },
  },
  notifications: {
    dailySummary: {
      enabled: true,
      time: '21:00',
    },
    focusReminder: {
      enabled: true,
      interval: 120,
    },
  },
  diet: {
    dailyWaterGoal: 2000,
  },
};

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  general: {
    exportPath: undefined,
  },
  focus: {
    sounds: {
      volume: 50,
    },
  },
  interface: {
    showSplashScreen: true,
    buttonSfxEnabled: true,
    closeAction: 'ask',
  },
  sync: {
    serverBaseUrl: undefined,
  },
};

export const createDefaultUserSettingsPathUpdatedAt = (): UserSettingsPathUpdatedAt =>
  Object.fromEntries(USER_SETTINGS_PATHS.map((path) => [path, null])) as UserSettingsPathUpdatedAt;

export const createDefaultUserSettingsPathOperations = (): UserSettingsPathOperations =>
  Object.fromEntries(USER_SETTINGS_PATHS.map((path) => [path, null])) as UserSettingsPathOperations;

const normalizeUserSettingsPathUpdatedAt = (
  value?: Partial<UserSettingsPathUpdatedAt>,
): UserSettingsPathUpdatedAt => {
  const normalized = createDefaultUserSettingsPathUpdatedAt();

  USER_SETTINGS_PATHS.forEach((path) => {
    const nextValue = value?.[path];
    normalized[path] =
      nextValue === null || typeof nextValue === 'string' ? nextValue : normalized[path];
  });

  return normalized;
};

const isUserSettingsPathOperation = (
  value: unknown,
): value is UserSettingsPathOperation => value === 'upsert' || value === 'delete';

const normalizeUserSettingsPathOperations = (
  value?: Partial<UserSettingsPathOperations>,
): UserSettingsPathOperations => {
  const normalized = createDefaultUserSettingsPathOperations();

  USER_SETTINGS_PATHS.forEach((path) => {
    const nextValue = value?.[path];
    normalized[path] =
      nextValue === null || isUserSettingsPathOperation(nextValue)
        ? nextValue
        : normalized[path];
  });

  return normalized;
};

export const normalizeUserSettingsSyncMetadata = (
  metadata?: UserSettingsSyncMetadataPatch,
): UserSettingsSyncMetadata => ({
  userSettingsPathUpdatedAt: normalizeUserSettingsPathUpdatedAt(
    metadata?.userSettingsPathUpdatedAt,
  ),
  userSettingsPathOperations: normalizeUserSettingsPathOperations(
    metadata?.userSettingsPathOperations,
  ),
});

export const DEFAULT_SETTINGS: AppSettings = {
  general: {
    ...DEFAULT_USER_SETTINGS.general,
    ...DEFAULT_DEVICE_SETTINGS.general,
  },
  companion: {
    ...DEFAULT_USER_SETTINGS.companion,
  },
  schedule: {
    ...DEFAULT_USER_SETTINGS.schedule,
  },
  focus: {
    ...DEFAULT_USER_SETTINGS.focus,
    sounds: {
      ...DEFAULT_USER_SETTINGS.focus.sounds,
      ...DEFAULT_DEVICE_SETTINGS.focus.sounds,
    },
  },
  notifications: {
    ...DEFAULT_USER_SETTINGS.notifications,
  },
  interface: {
    ...DEFAULT_DEVICE_SETTINGS.interface,
  },
  diet: {
    ...DEFAULT_USER_SETTINGS.diet,
  },
  sync: {
    ...DEFAULT_DEVICE_SETTINGS.sync,
  },
  syncMetadata: normalizeUserSettingsSyncMetadata(),
};

const normalizeSyncServerBaseUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : undefined;
};

export const mergeSettingsWithBase = (base: AppSettings, settings?: AppSettingsPatch): AppSettings => ({
  ...base,
  ...settings,
  general: {
    ...base.general,
    ...settings?.general,
  },
  companion: {
    ...base.companion,
    ...settings?.companion,
  },
  schedule: {
    ...base.schedule,
    ...settings?.schedule,
  },
  focus: {
    ...base.focus,
    ...settings?.focus,
    sounds: {
      ...base.focus.sounds,
      ...settings?.focus?.sounds,
    },
  },
  notifications: {
    ...base.notifications,
    ...settings?.notifications,
    dailySummary: {
      ...base.notifications.dailySummary,
      ...settings?.notifications?.dailySummary,
    },
    focusReminder: {
      ...base.notifications.focusReminder,
      ...settings?.notifications?.focusReminder,
    },
  },
  interface: {
    ...base.interface,
    ...settings?.interface,
  },
  diet: {
    ...base.diet,
    ...settings?.diet,
  },
  sync: {
    ...base.sync,
    ...settings?.sync,
    serverBaseUrl: normalizeSyncServerBaseUrl(
      settings?.sync?.serverBaseUrl ?? base.sync?.serverBaseUrl,
    ),
  },
  syncMetadata: normalizeUserSettingsSyncMetadata({
    userSettingsPathUpdatedAt: {
      ...base.syncMetadata?.userSettingsPathUpdatedAt,
      ...settings?.syncMetadata?.userSettingsPathUpdatedAt,
    },
    userSettingsPathOperations: {
      ...base.syncMetadata?.userSettingsPathOperations,
      ...settings?.syncMetadata?.userSettingsPathOperations,
    },
  }),
});

export const mergeSettings = (settings?: AppSettingsPatch): AppSettings =>
  mergeSettingsWithBase(DEFAULT_SETTINGS, settings);

export const mergeSettingsPatch = (
  base: AppSettingsPatch | AppSettings,
  settings?: AppSettingsPatch,
): AppSettings => mergeSettingsWithBase(mergeSettings(base), settings);

const buildUserSettings = (settings: AppSettings): UserSettings => ({
  general: {
    username: settings.general.username,
    avatar: settings.general.avatar,
    theme: settings.general.theme,
    signature: settings.general.signature,
    greetings: settings.general.greetings,
  },
  companion: { ...settings.companion },
  schedule: { ...settings.schedule },
  focus: {
    defaultDuration: settings.focus.defaultDuration,
    allowManualEntry: settings.focus.allowManualEntry,
    sounds: {
      enabled: settings.focus.sounds.enabled,
    },
  },
  notifications: {
    dailySummary: { ...settings.notifications.dailySummary },
    focusReminder: { ...settings.notifications.focusReminder },
  },
  diet: {
    dailyWaterGoal: settings.diet.dailyWaterGoal,
  },
});

const buildDeviceSettings = (settings: AppSettings): DeviceSettings => ({
  general: {
    exportPath: settings.general.exportPath,
  },
  focus: {
    sounds: {
      volume: settings.focus.sounds.volume,
    },
  },
  interface: {
    showSplashScreen: settings.interface.showSplashScreen,
    buttonSfxEnabled: settings.interface.buttonSfxEnabled,
    closeAction: settings.interface.closeAction,
  },
  sync: {
    serverBaseUrl: settings.sync.serverBaseUrl,
  },
});

const getUserSettingsPathValue = (settings: UserSettings, path: UserSettingsPath): unknown => {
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

export const isSamePathValue = (left: unknown, right: unknown): boolean => {
  if (left === right) {
    return true;
  }

  if (
    left !== null &&
    right !== null &&
    typeof left === 'object' &&
    typeof right === 'object'
  ) {
    return JSON.stringify(left) === JSON.stringify(right);
  }

  return false;
};

export const applyUserSettingsPathMetadata = (
  previousSettings?: AppSettingsPatch,
  nextSettings?: AppSettingsPatch,
  nowIso = new Date().toISOString(),
): AppSettings => {
  const previousMerged = mergeSettings(previousSettings);
  const nextMerged = mergeSettingsWithBase(previousMerged, nextSettings);
  const previousUserSettings = buildUserSettings(previousMerged);
  const nextUserSettings = buildUserSettings(nextMerged);
  const nextPathUpdatedAt = {
    ...previousMerged.syncMetadata?.userSettingsPathUpdatedAt,
  } as UserSettingsPathUpdatedAt;
  const nextPathOperations = {
    ...previousMerged.syncMetadata?.userSettingsPathOperations,
  } as UserSettingsPathOperations;

  USER_SETTINGS_PATHS.forEach((path) => {
    const nextValue = getUserSettingsPathValue(nextUserSettings, path);
    const didChange = !isSamePathValue(
      getUserSettingsPathValue(previousUserSettings, path),
      nextValue,
    );

    nextPathUpdatedAt[path] = didChange
      ? nowIso
      : previousMerged.syncMetadata?.userSettingsPathUpdatedAt?.[path] ?? null;
    nextPathOperations[path] = didChange
      ? (isSamePathValue(
          nextValue,
          getUserSettingsPathValue(DEFAULT_USER_SETTINGS, path),
        )
          ? 'delete'
          : 'upsert')
      : previousMerged.syncMetadata?.userSettingsPathOperations?.[path] ?? null;
  });

  return mergeSettingsWithBase(nextMerged, {
    syncMetadata: {
      userSettingsPathUpdatedAt: nextPathUpdatedAt,
      userSettingsPathOperations: nextPathOperations,
    },
  });
};

export const normalizeSettings = (settings?: AppSettingsPatch): NormalizedSettings => {
  const merged = mergeSettings(settings);
  const userSettings = buildUserSettings(merged);
  const deviceSettings = buildDeviceSettings(merged);
  const userSettingsEnvelope: UserSettingsEnvelope = {
    values: userSettings,
    metadata: normalizeUserSettingsSyncMetadata(merged.syncMetadata),
  };

  return {
    settings: merged,
    userSettings,
    deviceSettings,
    userSettingsEnvelope,
  };
};
