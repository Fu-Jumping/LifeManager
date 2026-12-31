import {
  mergeSettingsWithBase,
  normalizeSettings,
} from '../shared/settings';
import {
  DEFAULT_FOCUS_LOCK_SETTINGS,
  normalizeFocusLockSettings,
  type FocusLockSettings,
  type FocusLockSettingsPatch,
} from '../shared/focusLockTypes';
import type {
  AppSettings,
  AppSettingsPatch,
  DeviceSettings,
  NormalizedSettings,
  UserSettings,
  WeeklyReflectionScheduleSettings,
} from '../types';
import {
  settingsRepository,
  type SettingsRepository,
} from '../repositories/settingsRepository';
import { updateDB } from '../services/db';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { enqueueCollectionOp } from '../utils/commandQueue';

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

type UserFocusPatch = Omit<DeepPartial<UserSettings['focus']>, 'lock'> & {
  lock?: FocusLockSettingsPatch;
};

export type UserSettingsPatch = Omit<DeepPartial<UserSettings>, 'focus'> & {
  focus?: UserFocusPatch;
};

type DeviceAIPatch = Omit<DeepPartial<DeviceSettings['ai']>, 'weeklyReflectionSchedule'> & {
  weeklyReflectionSchedule?: Partial<WeeklyReflectionScheduleSettings>;
};

export type DeviceSettingsPatch = Omit<DeepPartial<DeviceSettings>, 'ai'> & {
  ai?: DeviceAIPatch;
};

type SettingsSavePatch = Omit<AppSettingsPatch, 'ai'> & {
  ai?: Omit<NonNullable<AppSettingsPatch['ai']>, 'weeklyReflectionSchedule'> & {
    weeklyReflectionSchedule?: Partial<WeeklyReflectionScheduleSettings>;
  };
};

export interface SettingsCommands {
  saveSettings: (settings: AppSettingsPatch) => Promise<NormalizedSettings>;
  updateUserSettings: (settings: UserSettingsPatch) => Promise<NormalizedSettings>;
  updateDeviceSettings: (settings: DeviceSettingsPatch) => Promise<NormalizedSettings>;
}

const hasOwn = (obj: object | undefined | null, key: string): boolean =>
  Boolean(obj && Object.prototype.hasOwnProperty.call(obj, key));

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isDeepEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => isDeepEqual(item, right[index]));
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftEntries = Object.entries(left).filter(([, value]) => value !== undefined);
    const rightEntries = Object.entries(right).filter(([, value]) => value !== undefined);
    if (leftEntries.length !== rightEntries.length) {
      return false;
    }
    return leftEntries.every(([key, value]) => hasOwn(right, key) && isDeepEqual(value, right[key]));
  }
  return false;
};

const pickDefinedFromNormalized = <T extends Record<string, unknown>>(
  raw: Record<string, unknown> | undefined,
  normalized: T,
  allowedKeys: readonly (keyof T & string)[],
  nullableKeys: ReadonlySet<string> = new Set(),
  clearableStringKeys: ReadonlySet<string> = new Set(),
): Partial<T> | undefined => {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const picked: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (!hasOwn(raw, key)) {
      continue;
    }
    const rawValue = raw[key];
    if (rawValue === undefined) {
      continue;
    }
    const normalizedValue = normalized[key];
    if (normalizedValue !== undefined || (nullableKeys.has(key) && normalizedValue === null)) {
      picked[key] = normalizedValue;
    } else if (clearableStringKeys.has(key) && typeof rawValue === 'string') {
      picked[key] = '';
    }
  }
  return Object.keys(picked).length > 0 ? (picked as Partial<T>) : undefined;
};

const diffFlatSection = <T extends Record<string, unknown>>(
  current: T,
  next: T,
  keys: readonly (keyof T & string)[],
  clearableStringKeys: ReadonlySet<string> = new Set(),
): Partial<T> | undefined => {
  const diff: Record<string, unknown> = {};
  for (const key of keys) {
    if (!isDeepEqual(current[key], next[key])) {
      if (next[key] !== undefined) {
        diff[key] = next[key];
      } else if (clearableStringKeys.has(key) && current[key] !== undefined) {
        diff[key] = '';
      }
    }
  }
  return Object.keys(diff).length > 0 ? (diff as Partial<T>) : undefined;
};

const GENERAL_CLEARABLE_STRING_KEYS = new Set(['avatar', 'exportPath']);
const AI_CLEARABLE_STRING_KEYS = new Set(['baseUrl', 'model']);

type AIScalarKey = Exclude<keyof AppSettings['ai'], 'weeklyReflectionSchedule'>;
// 编译期全键守卫：AppSettings['ai'] 新增或删减非嵌套键时立即报错，防止保存白名单静默漏掉开关。
const AI_SCALAR_KEY_MAP: Record<AIScalarKey, true> = {
  providerPreset: true,
  baseUrl: true,
  model: true,
  enableStreaming: true,
  allowWellnessWrites: true,
  autoLowRiskWrites: true,
  allowLocalRecordsRead: true,
  notesReadOnly: true,
  enableWebSearch: true,
  outboundPolicy: true,
  replyLength: true,
  lastValidatedAt: true,
  lastValidation: true,
};
const AI_SCALAR_KEYS = Object.keys(AI_SCALAR_KEY_MAP) as readonly AIScalarKey[];
const AI_NULLABLE_SCALAR_KEYS = new Set(['lastValidatedAt', 'lastValidation']);

type WeeklyReflectionScheduleKey = keyof WeeklyReflectionScheduleSettings;
const WEEKLY_REFLECTION_SCHEDULE_KEY_MAP: Record<WeeklyReflectionScheduleKey, true> = {
  enabled: true,
  weekday: true,
  lastPromptedDate: true,
};
const WEEKLY_REFLECTION_SCHEDULE_KEYS = Object.keys(
  WEEKLY_REFLECTION_SCHEDULE_KEY_MAP,
) as readonly WeeklyReflectionScheduleKey[];

type FocusLockKey = keyof FocusLockSettings;
// 编译期全键守卫：FocusLockSettings 新增或删减键时立即报错，防止桌面端保存白名单静默漏掉字段。
const FOCUS_LOCK_KEY_MAP: Record<FocusLockKey, true> = {
  defaultMode: true,
  emergencyUnlockMode: true,
  cooldownSeconds: true,
  minReasonLength: true,
  holdSeconds: true,
  gracePeriodSeconds: true,
  pauseDuringBreak: true,
  appListMode: true,
  minimizeBlockedApp: true,
  appRules: true,
  siteListMode: true,
  siteRules: true,
  siteAllowExceptions: true,
};
const FOCUS_LOCK_KEYS = Object.keys(FOCUS_LOCK_KEY_MAP) as readonly FocusLockKey[];

const cloneFocusLockPatch = (
  lock: FocusLockSettingsPatch,
): FocusLockSettingsPatch => ({
  ...(lock.defaultMode !== undefined ? { defaultMode: lock.defaultMode } : {}),
  ...(lock.emergencyUnlockMode !== undefined ? { emergencyUnlockMode: lock.emergencyUnlockMode } : {}),
  ...(lock.cooldownSeconds !== undefined ? { cooldownSeconds: lock.cooldownSeconds } : {}),
  ...(lock.minReasonLength !== undefined ? { minReasonLength: lock.minReasonLength } : {}),
  ...(lock.holdSeconds !== undefined ? { holdSeconds: lock.holdSeconds } : {}),
  ...(lock.gracePeriodSeconds !== undefined ? { gracePeriodSeconds: lock.gracePeriodSeconds } : {}),
  ...(lock.pauseDuringBreak !== undefined ? { pauseDuringBreak: lock.pauseDuringBreak } : {}),
  ...(lock.appListMode !== undefined ? { appListMode: lock.appListMode } : {}),
  ...(lock.minimizeBlockedApp !== undefined ? { minimizeBlockedApp: lock.minimizeBlockedApp } : {}),
  ...(lock.appRules !== undefined
    ? { appRules: Array.isArray(lock.appRules) ? lock.appRules.map((item) => ({ ...item })) : lock.appRules }
    : {}),
  ...(lock.siteListMode !== undefined ? { siteListMode: lock.siteListMode } : {}),
  ...(lock.siteRules !== undefined
    ? { siteRules: Array.isArray(lock.siteRules) ? lock.siteRules.map((item) => ({ ...item })) : lock.siteRules }
    : {}),
  ...(lock.siteAllowExceptions !== undefined
    ? {
        siteAllowExceptions: Array.isArray(lock.siteAllowExceptions)
          ? lock.siteAllowExceptions.map((item) => ({ ...item }))
          : lock.siteAllowExceptions,
      }
    : {}),
});

const FULL_SETTINGS_SECTION_KEYS = [
  'general',
  'schedule',
  'focus',
  'notifications',
  'interface',
  'diet',
  'dailySummary',
] as const;

const isFullSettingsPayload = (patch: SettingsSavePatch): boolean =>
  FULL_SETTINGS_SECTION_KEYS.every((key) => isPlainObject(patch[key]));

const buildExplicitNormalizedPatch = (
  rawPatch: SettingsSavePatch,
  merged: AppSettings,
): SettingsSavePatch => {
  const result: SettingsSavePatch = {};

  const general = pickDefinedFromNormalized(
    rawPatch.general as Record<string, unknown> | undefined,
    merged.general as unknown as Record<string, unknown>,
    ['username', 'avatar', 'theme', 'signature', 'greetings', 'exportPath'],
    undefined,
    GENERAL_CLEARABLE_STRING_KEYS,
  );
  if (general) {
    result.general = general as AppSettingsPatch['general'];
  }

  const companion = pickDefinedFromNormalized(
    rawPatch.companion as Record<string, unknown> | undefined,
    merged.companion as unknown as Record<string, unknown>,
    ['useCustomName', 'customName', 'tone', 'nameUsage', 'lateNightCare', 'focusCare'],
  );
  if (companion) {
    result.companion = companion as AppSettingsPatch['companion'];
  }

  const schedule = pickDefinedFromNormalized(
    rawPatch.schedule as Record<string, unknown> | undefined,
    merged.schedule as unknown as Record<string, unknown>,
    ['startHour', 'endHour', 'startOfWeek', 'dayStartHour', 'timeFormat', 'dateFormat', 'dateSeparator'],
  );
  if (schedule) {
    result.schedule = schedule as AppSettingsPatch['schedule'];
  }

  if (isPlainObject(rawPatch.focus)) {
    const focusPatch: NonNullable<AppSettingsPatch['focus']> = {};
    if (hasOwn(rawPatch.focus, 'defaultDuration') && rawPatch.focus.defaultDuration !== undefined) {
      focusPatch.defaultDuration = merged.focus.defaultDuration;
    }
    if (hasOwn(rawPatch.focus, 'allowManualEntry') && rawPatch.focus.allowManualEntry !== undefined) {
      focusPatch.allowManualEntry = merged.focus.allowManualEntry;
    }
    const pomodoro = pickDefinedFromNormalized(
      rawPatch.focus.pomodoro as Record<string, unknown> | undefined,
      merged.focus.pomodoro as unknown as Record<string, unknown>,
      ['enabled', 'rounds', 'sets', 'shortBreakMinutes', 'longBreakMinutes', 'autoStartNext'],
    );
    if (pomodoro) {
      focusPatch.pomodoro = pomodoro as NonNullable<AppSettingsPatch['focus']>['pomodoro'];
    }
    const sounds = pickDefinedFromNormalized(
      rawPatch.focus.sounds as Record<string, unknown> | undefined,
      merged.focus.sounds as unknown as Record<string, unknown>,
      ['enabled', 'volume'],
    );
    if (sounds) {
      focusPatch.sounds = sounds as NonNullable<AppSettingsPatch['focus']>['sounds'];
    }
    const display = pickDefinedFromNormalized(
      rawPatch.focus.display as Record<string, unknown> | undefined,
      merged.focus.display as unknown as Record<string, unknown>,
      ['clockMode', 'clockHourCycle', 'showClockSeconds', 'fontFamily', 'timeSize'],
    );
    if (display) {
      focusPatch.display = display as NonNullable<AppSettingsPatch['focus']>['display'];
    }
    if (isPlainObject(rawPatch.focus.lock)) {
      const normalizedMergedLock = normalizeFocusLockSettings(
        merged.focus.lock,
        DEFAULT_FOCUS_LOCK_SETTINGS,
      );
      const lock = pickDefinedFromNormalized(
        rawPatch.focus.lock as Record<string, unknown>,
        normalizedMergedLock as unknown as Record<string, unknown>,
        FOCUS_LOCK_KEYS,
      );
      if (lock) {
        focusPatch.lock = cloneFocusLockPatch(lock as FocusLockSettingsPatch);
      }
    }
    if (Object.keys(focusPatch).length > 0) {
      result.focus = focusPatch;
    }
  }

  if (isPlainObject(rawPatch.notifications)) {
    const notificationsPatch: NonNullable<AppSettingsPatch['notifications']> = {};
    const dailySummary = pickDefinedFromNormalized(
      rawPatch.notifications.dailySummary as Record<string, unknown> | undefined,
      merged.notifications.dailySummary as unknown as Record<string, unknown>,
      ['enabled', 'time'],
    );
    if (dailySummary) {
      notificationsPatch.dailySummary =
        dailySummary as NonNullable<AppSettingsPatch['notifications']>['dailySummary'];
    }
    const focusReminder = pickDefinedFromNormalized(
      rawPatch.notifications.focusReminder as Record<string, unknown> | undefined,
      merged.notifications.focusReminder as unknown as Record<string, unknown>,
      ['enabled', 'interval'],
    );
    if (focusReminder) {
      notificationsPatch.focusReminder =
        focusReminder as NonNullable<AppSettingsPatch['notifications']>['focusReminder'];
    }
    if (Object.keys(notificationsPatch).length > 0) {
      result.notifications = notificationsPatch;
    }
  }

  const iface = pickDefinedFromNormalized(
    rawPatch.interface as Record<string, unknown> | undefined,
    merged.interface as unknown as Record<string, unknown>,
    [
      'showSplashScreen',
      'buttonSfxEnabled',
      'closeAction',
      'colorModePref',
      'themeAccent',
      'themeTimeAuto',
      'uiZoomFactor',
    ],
  );
  if (iface) {
    result.interface = iface as AppSettingsPatch['interface'];
  }

  const diet = pickDefinedFromNormalized(
    rawPatch.diet as Record<string, unknown> | undefined,
    merged.diet as unknown as Record<string, unknown>,
    ['dailyWaterGoal'],
  );
  if (diet) {
    result.diet = diet as AppSettingsPatch['diet'];
  }

  if (isPlainObject(rawPatch.dailySummary)) {
    const sections = pickDefinedFromNormalized(
      rawPatch.dailySummary.sections as Record<string, unknown> | undefined,
      merged.dailySummary.sections as unknown as Record<string, unknown>,
      ['sleep', 'focus', 'diet', 'journal', 'tasks', 'projectProgress', 'habits', 'tomorrowTasks'],
    );
    const hasJournalTemplates = hasOwn(rawPatch.dailySummary, 'journalTemplates')
      && rawPatch.dailySummary.journalTemplates !== undefined
      && merged.dailySummary.journalTemplates !== undefined;
    if (sections || hasJournalTemplates) {
      result.dailySummary = {
        ...(sections ? { sections: sections as NonNullable<AppSettingsPatch['dailySummary']>['sections'] } : {}),
        ...(hasJournalTemplates ? { journalTemplates: merged.dailySummary.journalTemplates } : {}),
      };
    }
  }

  if (isPlainObject(rawPatch.ai)) {
    const aiPatch = pickDefinedFromNormalized(
      rawPatch.ai as Record<string, unknown>,
      merged.ai as unknown as Record<string, unknown>,
      AI_SCALAR_KEYS,
      AI_NULLABLE_SCALAR_KEYS,
      AI_CLEARABLE_STRING_KEYS,
    ) as NonNullable<AppSettingsPatch['ai']> | undefined;

    const mergedReflection = merged.ai.weeklyReflectionSchedule;
    const weeklyReflectionSchedule = mergedReflection
      ? pickDefinedFromNormalized(
          rawPatch.ai.weeklyReflectionSchedule as Record<string, unknown> | undefined,
          mergedReflection as unknown as Record<string, unknown>,
          WEEKLY_REFLECTION_SCHEDULE_KEYS,
          new Set(['lastPromptedDate']),
        )
      : undefined;

    if (aiPatch || weeklyReflectionSchedule) {
      result.ai = {
        ...(aiPatch ?? {}),
        ...(weeklyReflectionSchedule
          ? {
              weeklyReflectionSchedule:
                weeklyReflectionSchedule as Partial<WeeklyReflectionScheduleSettings>,
            }
          : {}),
      };
    }
  }

  return result;
};

const diffSettingsPatch = (
  current: AppSettings,
  next: AppSettings,
): AppSettingsPatch => {
  const diff: AppSettingsPatch = {};

  const general = diffFlatSection(
    current.general as unknown as Record<string, unknown>,
    next.general as unknown as Record<string, unknown>,
    ['username', 'avatar', 'theme', 'signature', 'greetings', 'exportPath'],
    GENERAL_CLEARABLE_STRING_KEYS,
  );
  if (general) {
    diff.general = general as AppSettingsPatch['general'];
  }

  const companion = diffFlatSection(
    current.companion as unknown as Record<string, unknown>,
    next.companion as unknown as Record<string, unknown>,
    ['useCustomName', 'customName', 'tone', 'nameUsage', 'lateNightCare', 'focusCare'],
  );
  if (companion) {
    diff.companion = companion as AppSettingsPatch['companion'];
  }

  const schedule = diffFlatSection(
    current.schedule as unknown as Record<string, unknown>,
    next.schedule as unknown as Record<string, unknown>,
    ['startHour', 'endHour', 'startOfWeek', 'dayStartHour', 'timeFormat', 'dateFormat', 'dateSeparator'],
  );
  if (schedule) {
    diff.schedule = schedule as AppSettingsPatch['schedule'];
  }

  const focusPatch: NonNullable<AppSettingsPatch['focus']> = {};
  if (!isDeepEqual(current.focus.defaultDuration, next.focus.defaultDuration)) {
    focusPatch.defaultDuration = next.focus.defaultDuration;
  }
  if (!isDeepEqual(current.focus.allowManualEntry, next.focus.allowManualEntry)) {
    focusPatch.allowManualEntry = next.focus.allowManualEntry;
  }
  const pomodoro = diffFlatSection(
    current.focus.pomodoro as unknown as Record<string, unknown>,
    next.focus.pomodoro as unknown as Record<string, unknown>,
    ['enabled', 'rounds', 'sets', 'shortBreakMinutes', 'longBreakMinutes', 'autoStartNext'],
  );
  if (pomodoro) {
    focusPatch.pomodoro = pomodoro as NonNullable<AppSettingsPatch['focus']>['pomodoro'];
  }
  const sounds = diffFlatSection(
    current.focus.sounds as unknown as Record<string, unknown>,
    next.focus.sounds as unknown as Record<string, unknown>,
    ['enabled', 'volume'],
  );
  if (sounds) {
    focusPatch.sounds = sounds as NonNullable<AppSettingsPatch['focus']>['sounds'];
  }
  const display = diffFlatSection(
    current.focus.display as unknown as Record<string, unknown>,
    next.focus.display as unknown as Record<string, unknown>,
    ['clockMode', 'clockHourCycle', 'showClockSeconds', 'fontFamily', 'timeSize'],
  );
  if (display) {
    focusPatch.display = display as NonNullable<AppSettingsPatch['focus']>['display'];
  }
  const currentLock = normalizeFocusLockSettings(current.focus.lock, DEFAULT_FOCUS_LOCK_SETTINGS);
  const nextLock = normalizeFocusLockSettings(next.focus.lock, DEFAULT_FOCUS_LOCK_SETTINGS);
  const lockDiff = diffFlatSection(
    currentLock as unknown as Record<string, unknown>,
    nextLock as unknown as Record<string, unknown>,
    FOCUS_LOCK_KEYS,
  );
  if (lockDiff) {
    focusPatch.lock = cloneFocusLockPatch(lockDiff as FocusLockSettingsPatch);
  }
  if (Object.keys(focusPatch).length > 0) {
    diff.focus = focusPatch;
  }

  const notificationsPatch: NonNullable<AppSettingsPatch['notifications']> = {};
  const dailySummaryNotif = diffFlatSection(
    current.notifications.dailySummary as unknown as Record<string, unknown>,
    next.notifications.dailySummary as unknown as Record<string, unknown>,
    ['enabled', 'time'],
  );
  if (dailySummaryNotif) {
    notificationsPatch.dailySummary =
      dailySummaryNotif as NonNullable<AppSettingsPatch['notifications']>['dailySummary'];
  }
  const focusReminder = diffFlatSection(
    current.notifications.focusReminder as unknown as Record<string, unknown>,
    next.notifications.focusReminder as unknown as Record<string, unknown>,
    ['enabled', 'interval'],
  );
  if (focusReminder) {
    notificationsPatch.focusReminder =
      focusReminder as NonNullable<AppSettingsPatch['notifications']>['focusReminder'];
  }
  if (Object.keys(notificationsPatch).length > 0) {
    diff.notifications = notificationsPatch;
  }

  const iface = diffFlatSection(
    current.interface as unknown as Record<string, unknown>,
    next.interface as unknown as Record<string, unknown>,
    [
      'showSplashScreen',
      'buttonSfxEnabled',
      'closeAction',
      'colorModePref',
      'themeAccent',
      'themeTimeAuto',
      'uiZoomFactor',
    ],
  );
  if (iface) {
    diff.interface = iface as AppSettingsPatch['interface'];
  }

  const diet = diffFlatSection(
    current.diet as unknown as Record<string, unknown>,
    next.diet as unknown as Record<string, unknown>,
    ['dailyWaterGoal'],
  );
  if (diet) {
    diff.diet = diet as AppSettingsPatch['diet'];
  }

  const sections = diffFlatSection(
    current.dailySummary.sections as unknown as Record<string, unknown>,
    next.dailySummary.sections as unknown as Record<string, unknown>,
    ['sleep', 'focus', 'diet', 'journal', 'tasks', 'projectProgress', 'habits', 'tomorrowTasks'],
  );
  const templatesChanged = !isDeepEqual(
    current.dailySummary.journalTemplates,
    next.dailySummary.journalTemplates,
  );
  if (sections || (templatesChanged && next.dailySummary.journalTemplates !== undefined)) {
    diff.dailySummary = {
      ...(sections ? { sections: sections as NonNullable<AppSettingsPatch['dailySummary']>['sections'] } : {}),
      ...(templatesChanged && next.dailySummary.journalTemplates !== undefined
        ? { journalTemplates: next.dailySummary.journalTemplates }
        : {}),
    };
  }

  const aiScalar = diffFlatSection(
    current.ai as unknown as Record<string, unknown>,
    next.ai as unknown as Record<string, unknown>,
    AI_SCALAR_KEYS,
    AI_CLEARABLE_STRING_KEYS,
  );
  const currentReflection = (current.ai.weeklyReflectionSchedule ?? {}) as Record<string, unknown>;
  const nextReflection = (next.ai.weeklyReflectionSchedule ?? {}) as Record<string, unknown>;
  const reflectionDiff = diffFlatSection(
    currentReflection,
    nextReflection,
    WEEKLY_REFLECTION_SCHEDULE_KEYS,
  );
  if (aiScalar || reflectionDiff) {
    diff.ai = {
      ...(aiScalar as NonNullable<AppSettingsPatch['ai']> | undefined),
      ...(reflectionDiff
        ? {
            weeklyReflectionSchedule:
              reflectionDiff as unknown as NonNullable<
                AppSettingsPatch['ai']
              >['weeklyReflectionSchedule'],
          }
        : {}),
    };
  }

  return diff;
};

const buildMinimalSettingsPatch = (
  currentSettings: AppSettings,
  rawPatch: SettingsSavePatch,
  nextSettings: AppSettings,
): SettingsSavePatch =>
  isFullSettingsPayload(rawPatch)
    ? diffSettingsPatch(currentSettings, nextSettings)
    : buildExplicitNormalizedPatch(rawPatch, nextSettings);

const toUserSettingsPatch = (settings: UserSettingsPatch): AppSettingsPatch => ({
  ...(settings.general
    ? {
        general: {
          ...(settings.general.username !== undefined ? { username: settings.general.username } : {}),
          ...(settings.general.avatar !== undefined ? { avatar: settings.general.avatar } : {}),
          ...(settings.general.theme !== undefined ? { theme: settings.general.theme } : {}),
          ...(settings.general.signature !== undefined ? { signature: settings.general.signature } : {}),
          ...(settings.general.greetings !== undefined ? { greetings: settings.general.greetings } : {}),
        },
      }
    : {}),
  ...(settings.companion ? { companion: { ...settings.companion } } : {}),
  ...(settings.schedule ? { schedule: { ...settings.schedule } } : {}),
  ...(settings.focus
    ? {
        focus: {
          ...(settings.focus.defaultDuration !== undefined
            ? { defaultDuration: settings.focus.defaultDuration }
            : {}),
          ...(settings.focus.allowManualEntry !== undefined
            ? { allowManualEntry: settings.focus.allowManualEntry }
            : {}),
          ...(settings.focus.sounds && settings.focus.sounds.enabled !== undefined
            ? { sounds: { enabled: settings.focus.sounds.enabled } }
            : {}),
          ...(settings.focus.pomodoro
            ? { pomodoro: { ...settings.focus.pomodoro } }
            : {}),
          ...(settings.focus.lock
            ? { lock: cloneFocusLockPatch(settings.focus.lock) }
            : {}),
          ...(settings.focus.display
            ? { display: { ...settings.focus.display } }
            : {}),
        },
      }
    : {}),
  ...(settings.notifications
    ? {
        notifications: {
          ...(settings.notifications.dailySummary
            ? { dailySummary: { ...settings.notifications.dailySummary } }
            : {}),
          ...(settings.notifications.focusReminder
            ? { focusReminder: { ...settings.notifications.focusReminder } }
            : {}),
        },
      }
    : {}),
  ...(settings.diet ? { diet: { ...settings.diet } } : {}),
  ...(settings.dailySummary
    ? {
        dailySummary: {
          ...(settings.dailySummary.sections
            ? { sections: { ...settings.dailySummary.sections } }
            : {}),
          ...(settings.dailySummary.journalTemplates !== undefined
            ? { journalTemplates: settings.dailySummary.journalTemplates }
            : {}),
        },
      }
    : {}),
});

const toDeviceSettingsPatch = (settings: DeviceSettingsPatch): SettingsSavePatch => ({
  ...(settings.general && settings.general.exportPath !== undefined
    ? { general: { exportPath: settings.general.exportPath } }
    : {}),
  ...(settings.focus
    ? {
        focus: {
          ...(settings.focus.sounds && settings.focus.sounds.volume !== undefined
            ? { sounds: { volume: settings.focus.sounds.volume } }
            : {}),
        },
      }
    : {}),
  ...(settings.interface ? { interface: { ...settings.interface } } : {}),
  ...(settings.ai ? { ai: { ...settings.ai } } : {}),
});

const isCompleteSettingsSnapshot = (value: unknown): value is AppSettings =>
  isPlainObject(value)
  && isPlainObject(value.general)
  && isPlainObject(value.interface)
  && isPlainObject(value.schedule);

const resolveAppSettingsPatch = (
  currentSettings: AppSettings,
  settings: AppSettingsPatch | DeviceSettingsPatch | SettingsSavePatch,
): AppSettingsPatch => {
  const focusWithClonedLock = (settings as AppSettingsPatch).focus?.lock
    ? {
        ...(settings as AppSettingsPatch).focus,
        lock: cloneFocusLockPatch((settings as AppSettingsPatch).focus!.lock!),
      }
    : (settings as AppSettingsPatch).focus;
  if (!settings.ai) {
    return {
      ...(settings as AppSettingsPatch),
      ...(focusWithClonedLock ? { focus: focusWithClonedLock } : {}),
      ai: undefined,
    };
  }
  const { weeklyReflectionSchedule, ...restAi } = settings.ai;
  if (!weeklyReflectionSchedule) {
    return {
      ...(settings as AppSettingsPatch),
      ...(focusWithClonedLock ? { focus: focusWithClonedLock } : {}),
      ai: restAi as NonNullable<AppSettingsPatch['ai']>,
    };
  }
  return {
    ...(settings as AppSettingsPatch),
    ...(focusWithClonedLock ? { focus: focusWithClonedLock } : {}),
    ai: {
      ...(restAi as NonNullable<AppSettingsPatch['ai']>),
      weeklyReflectionSchedule: {
        enabled:
          weeklyReflectionSchedule.enabled
          ?? currentSettings.ai?.weeklyReflectionSchedule?.enabled
          ?? false,
        weekday:
          weeklyReflectionSchedule.weekday
          ?? currentSettings.ai?.weeklyReflectionSchedule?.weekday
          ?? 'sunday',
        lastPromptedDate:
          weeklyReflectionSchedule.lastPromptedDate !== undefined
            ? weeklyReflectionSchedule.lastPromptedDate
            : (currentSettings.ai?.weeklyReflectionSchedule?.lastPromptedDate ?? null),
      },
    },
  };
};

export const createSettingsCommands = (
  deps: { settingsRepo?: SettingsRepository } = {},
): SettingsCommands => {
  const settingsRepo = deps.settingsRepo ?? settingsRepository;
  const hasCustomRepo = Boolean(deps.settingsRepo);

  const saveSettingsInternal = (
    settings: SettingsSavePatch,
  ): Promise<NormalizedSettings> => enqueueCollectionOp('settings', async () => {
    invalidateRawDbSnapshot();
    const currentSettings = await settingsRepo.read();
    const nextSettings = mergeSettingsWithBase(
      currentSettings,
      resolveAppSettingsPatch(currentSettings, settings),
    );

    if (
      !hasCustomRepo
      && typeof window !== 'undefined'
      && typeof window.electronAPI?.dbUpdate === 'function'
    ) {
      const patchToPersist = buildMinimalSettingsPatch(currentSettings, settings, nextSettings);
      if (Object.keys(patchToPersist).length === 0) {
        invalidateRawDbSnapshot();
        return normalizeSettings(currentSettings);
      }

      const updatedSnapshot = await updateDB('settings', patchToPersist, {
        fallbackDispatchValue: nextSettings,
      });
      invalidateRawDbSnapshot();

      const returnedSettings = updatedSnapshot?.settings;
      if (isCompleteSettingsSnapshot(returnedSettings)) {
        return normalizeSettings(returnedSettings);
      }
      if (isPlainObject(returnedSettings)) {
        return normalizeSettings(
          mergeSettingsWithBase(nextSettings, returnedSettings as AppSettingsPatch),
        );
      }
      return normalizeSettings(nextSettings);
    }

    const savedSettings = await settingsRepo.write(nextSettings);
    invalidateRawDbSnapshot();
    return normalizeSettings(savedSettings);
  });

  return {
    saveSettings: (settings) => saveSettingsInternal(settings),
    updateUserSettings: async (settings) => saveSettingsInternal(toUserSettingsPatch(settings)),
    updateDeviceSettings: async (settings) => saveSettingsInternal(toDeviceSettingsPatch(settings)),
  };
};

const defaultSettingsCommands = createSettingsCommands();

export const saveSettings = defaultSettingsCommands.saveSettings;
export const updateUserSettings = defaultSettingsCommands.updateUserSettings;
export const updateDeviceSettings = defaultSettingsCommands.updateDeviceSettings;
