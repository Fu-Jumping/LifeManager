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
import {
  getAIProviderPreset,
} from './ai/providerPresets';
import {
  DEFAULT_POMODORO_SETTINGS,
  normalizePomodoroSettings,
} from './pomodoroSettings';
import {
  isColorModePreference,
  isResolvedThemeMode,
  normalizeColorModePreference,
  normalizeThemeAccent,
} from './startupTheme';
import type {
  AIConnectionValidationErrorCode,
  AIConnectionValidationResult,
  AIProviderCapabilityCheck,
  AIProviderCapabilityChecks,
  AIProviderCapabilities,
  AIProviderEndpointTier,
  AIProviderKind,
  AIProviderPreset,
  AIProviderReadiness,
  AIValidationSurface,
} from './ai/providerTypes';

export const DEFAULT_UI_ZOOM_FACTOR = 1.1;
export const MIN_UI_ZOOM_FACTOR = 0.5;
export const MAX_UI_ZOOM_FACTOR = 2;

export const normalizeUiZoomFactor = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_UI_ZOOM_FACTOR;
  }
  const clamped = Math.min(MAX_UI_ZOOM_FACTOR, Math.max(MIN_UI_ZOOM_FACTOR, value));
  return Math.round(clamped * 100) / 100;
};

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
  'focus.pomodoro',
  'focus.sounds.enabled',
  'focus.display.clockMode',
  'focus.display.clockHourCycle',
  'focus.display.showClockSeconds',
  'focus.display.fontFamily',
  'focus.display.timeSize',
  'notifications.dailySummary.enabled',
  'notifications.dailySummary.time',
  'notifications.focusReminder.enabled',
  'notifications.focusReminder.interval',
  'diet.dailyWaterGoal',
  'dailySummary.sections.sleep',
  'dailySummary.sections.focus',
  'dailySummary.sections.diet',
  'dailySummary.sections.journal',
  'dailySummary.sections.tasks',
  'dailySummary.sections.projectProgress',
  'dailySummary.sections.habits',
  'dailySummary.sections.tomorrowTasks',
];

export const DEFAULT_DAILY_SUMMARY_SECTIONS: AppSettings['dailySummary']['sections'] = {
  sleep: true,
  focus: true,
  diet: true,
  journal: true,
  tasks: true,
  projectProgress: true,
  habits: true,
  tomorrowTasks: true,
};

export const DEFAULT_FOCUS_DISPLAY_SETTINGS: AppSettings['focus']['display'] = {
  clockMode: 'timer',
  clockHourCycle: '24h',
  showClockSeconds: false,
  fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
  timeSize: 'normal',
};

export { DEFAULT_POMODORO_SETTINGS, normalizePomodoroSettings } from './pomodoroSettings';

export const DEFAULT_USER_SETTINGS: UserSettings = {
  general: {
    username: '用户',
    avatar: undefined,
    theme: 'emerald',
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
    pomodoro: { ...DEFAULT_POMODORO_SETTINGS },
    sounds: {
      enabled: true,
    },
    display: { ...DEFAULT_FOCUS_DISPLAY_SETTINGS },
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
  dailySummary: {
    sections: { ...DEFAULT_DAILY_SUMMARY_SECTIONS },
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
    colorModePref: 'light',
    themeAccent: 'emerald',
    themeTimeAuto: false,
    uiZoomFactor: DEFAULT_UI_ZOOM_FACTOR,
  },
  sync: {
    serverBaseUrl: undefined,
  },
  ai: {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: undefined,
    // 真流式（runId 关联 delta 通道）落地后默认开启；关闭时回退整段行为。
    enableStreaming: true,
    allowWellnessWrites: true,
    lastValidatedAt: null,
    lastValidation: null,
    weeklyReflectionSchedule: {
      enabled: false,
      weekday: 'sunday',
      lastPromptedDate: null,
    },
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
  dailySummary: {
    ...DEFAULT_USER_SETTINGS.dailySummary,
    sections: {
      ...DEFAULT_USER_SETTINGS.dailySummary.sections,
    },
  },
  sync: {
    ...DEFAULT_DEVICE_SETTINGS.sync,
  },
  ai: {
    ...DEFAULT_DEVICE_SETTINGS.ai,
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

const normalizeOptionalString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const normalizeNullableString = (value: unknown): string | null | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const AI_PROVIDER_PRESET_VALUES = new Set<AIProviderPreset>([
  'openai',
  'azure-openai',
  'deepseek',
  'dashscope-qwen',
  'gemini-openai',
  'moonshot-kimi',
  'siliconflow',
  'zhipu',
  'new-api',
  'custom-openai-compatible',
]);

const AI_PROVIDER_KIND_VALUES = new Set<AIProviderKind>([
  'openai-compatible',
  'azure-openai',
]);

const AI_PROVIDER_ENDPOINT_TIER_VALUES = new Set<AIProviderEndpointTier>([
  'official',
  'gateway',
  'custom',
]);

const AI_PROVIDER_READINESS_VALUES = new Set<AIProviderReadiness>([
  'green',
  'yellow',
  'red',
]);

const AI_VALIDATION_SURFACE_VALUES = new Set<AIValidationSurface>([
  'responses',
  'chat-completions',
]);

const AI_CONNECTION_VALIDATION_ERROR_CODE_VALUES = new Set<AIConnectionValidationErrorCode>([
  'missing-api-key',
  'missing-base-url',
  'missing-model',
  'timeout',
  'network',
  'unauthorized',
  'forbidden',
  'not-found',
  'rate-limit',
  'bad-request',
  'server-error',
  'unknown',
]);

const normalizeAIProviderPreset = (value: unknown): AIProviderPreset =>
  typeof value === 'string' && AI_PROVIDER_PRESET_VALUES.has(value as AIProviderPreset)
    ? value as AIProviderPreset
    : DEFAULT_DEVICE_SETTINGS.ai.providerPreset;

const normalizeAIBaseUrl = (value: unknown): string | undefined => {
  const normalized = normalizeOptionalString(value);
  return normalized?.replace(/\/+$/, '') || undefined;
};

const normalizeBoolean = (value: unknown, fallback = false): boolean =>
  typeof value === 'boolean' ? value : fallback;

const REFLECTION_SCHEDULE_WEEKDAY_VALUES = new Set(['monday', 'friday', 'saturday', 'sunday']);

const normalizeWeeklyReflectionSchedule = (
  value: AppSettings['ai']['weeklyReflectionSchedule'],
): AppSettings['ai']['weeklyReflectionSchedule'] => {
  if (!value || typeof value !== 'object') {
    return DEFAULT_DEVICE_SETTINGS.ai.weeklyReflectionSchedule;
  }

  return {
    enabled: normalizeBoolean(value.enabled, false),
    weekday:
      typeof value.weekday === 'string'
        && REFLECTION_SCHEDULE_WEEKDAY_VALUES.has(value.weekday)
        ? value.weekday
        : DEFAULT_DEVICE_SETTINGS.ai.weeklyReflectionSchedule!.weekday,
    lastPromptedDate:
      typeof value.lastPromptedDate === 'string' && value.lastPromptedDate.trim()
        ? value.lastPromptedDate
        : null,
  };
};

const normalizeNonNegativeNumber = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;

const normalizeNonNegativeInteger = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;

const cloneCapabilities = (
  capabilities: AIProviderCapabilities,
): AIProviderCapabilities => ({ ...capabilities });

const normalizeAIProviderKind = (value: unknown): AIProviderKind | undefined =>
  typeof value === 'string' && AI_PROVIDER_KIND_VALUES.has(value as AIProviderKind)
    ? value as AIProviderKind
    : undefined;

const normalizeAIProviderEndpointTier = (value: unknown): AIProviderEndpointTier | undefined =>
  typeof value === 'string' && AI_PROVIDER_ENDPOINT_TIER_VALUES.has(value as AIProviderEndpointTier)
    ? value as AIProviderEndpointTier
    : undefined;

const normalizeAIProviderReadiness = (value: unknown): AIProviderReadiness | undefined =>
  typeof value === 'string' && AI_PROVIDER_READINESS_VALUES.has(value as AIProviderReadiness)
    ? value as AIProviderReadiness
    : undefined;

const normalizeAIValidationSurface = (value: unknown): AIValidationSurface | undefined =>
  typeof value === 'string' && AI_VALIDATION_SURFACE_VALUES.has(value as AIValidationSurface)
    ? value as AIValidationSurface
    : undefined;

const normalizeAIConnectionValidationErrorCode = (
  value: unknown,
): AIConnectionValidationErrorCode | undefined =>
  typeof value === 'string'
  && AI_CONNECTION_VALIDATION_ERROR_CODE_VALUES.has(value as AIConnectionValidationErrorCode)
    ? value as AIConnectionValidationErrorCode
    : undefined;

const normalizeAIProviderCapabilities = (
  value: unknown,
  fallback: AIProviderCapabilities,
): AIProviderCapabilities => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return cloneCapabilities(fallback);
  }

  const record = value as Partial<AIProviderCapabilities>;
  return {
    structuredOutputs: normalizeBoolean(record.structuredOutputs, fallback.structuredOutputs),
    toolCalling: normalizeBoolean(record.toolCalling, fallback.toolCalling),
    streaming: normalizeBoolean(record.streaming, fallback.streaming),
    multiTurn: normalizeBoolean(record.multiTurn, fallback.multiTurn),
    chineseStable: normalizeBoolean(record.chineseStable, fallback.chineseStable),
  };
};

const normalizeAIProviderCapabilityCheckLevel = (
  value: unknown,
): AIProviderCapabilityCheck['level'] | undefined =>
  value === 'verified'
  || value === 'inferred'
  || value === 'preset'
  || value === 'unverified'
  || value === 'limited'
  || value === 'unsupported'
    ? value
    : undefined;

const normalizeAIProviderCapabilityChecks = (
  value: unknown,
  fallback: AIProviderCapabilities,
): AIProviderCapabilityChecks => {
  const fallbackChecks: AIProviderCapabilityChecks = {
    structuredOutputs: {
      available: fallback.structuredOutputs,
      level: fallback.structuredOutputs ? 'preset' : 'unsupported',
      detail: fallback.structuredOutputs
        ? '当前按 provider preset 能力处理，连接测试尚未验证结构化解析'
        : '当前 provider preset 不宣称支持严格结构化输出',
    },
    toolCalling: {
      available: fallback.toolCalling,
      level: fallback.toolCalling ? 'preset' : 'unsupported',
      detail: fallback.toolCalling
        ? '当前按 provider preset 能力处理，连接测试尚未验证工具调用'
        : '当前 provider preset 不宣称支持工具调用',
    },
    streaming: {
      available: fallback.streaming,
      level: fallback.streaming ? 'preset' : 'unsupported',
      detail: fallback.streaming
        ? '当前按 provider preset 能力处理，连接测试未单独拉起流式响应'
        : '当前 provider preset 不宣称支持流式输出',
    },
    multiTurn: {
      available: fallback.multiTurn,
      level: fallback.multiTurn ? 'preset' : 'unsupported',
      detail: fallback.multiTurn
        ? '当前按 provider preset 能力处理，连接测试未单独验证多轮会话'
        : '当前 provider preset 不宣称支持多轮上下文',
    },
    chineseStable: {
      available: fallback.chineseStable,
      level: fallback.chineseStable ? 'preset' : 'unsupported',
      detail: fallback.chineseStable
        ? '当前按 provider preset 能力处理，连接测试未单独验证中文稳定性'
        : '当前 provider preset 不宣称支持中文稳定性',
    },
  };

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return fallbackChecks;
  }

  const record = value as Partial<Record<keyof AIProviderCapabilityChecks, Partial<AIProviderCapabilityCheck>>>;

  return {
    structuredOutputs: {
      available: normalizeBoolean(record.structuredOutputs?.available, fallbackChecks.structuredOutputs.available),
      level: normalizeAIProviderCapabilityCheckLevel(record.structuredOutputs?.level) ?? fallbackChecks.structuredOutputs.level,
      detail: normalizeOptionalString(record.structuredOutputs?.detail) ?? fallbackChecks.structuredOutputs.detail,
    },
    toolCalling: {
      available: normalizeBoolean(record.toolCalling?.available, fallbackChecks.toolCalling.available),
      level: normalizeAIProviderCapabilityCheckLevel(record.toolCalling?.level) ?? fallbackChecks.toolCalling.level,
      detail: normalizeOptionalString(record.toolCalling?.detail) ?? fallbackChecks.toolCalling.detail,
    },
    streaming: {
      available: normalizeBoolean(record.streaming?.available, fallbackChecks.streaming.available),
      level: normalizeAIProviderCapabilityCheckLevel(record.streaming?.level) ?? fallbackChecks.streaming.level,
      detail: normalizeOptionalString(record.streaming?.detail) ?? fallbackChecks.streaming.detail,
    },
    multiTurn: {
      available: normalizeBoolean(record.multiTurn?.available, fallbackChecks.multiTurn.available),
      level: normalizeAIProviderCapabilityCheckLevel(record.multiTurn?.level) ?? fallbackChecks.multiTurn.level,
      detail: normalizeOptionalString(record.multiTurn?.detail) ?? fallbackChecks.multiTurn.detail,
    },
    chineseStable: {
      available: normalizeBoolean(record.chineseStable?.available, fallbackChecks.chineseStable.available),
      level: normalizeAIProviderCapabilityCheckLevel(record.chineseStable?.level) ?? fallbackChecks.chineseStable.level,
      detail: normalizeOptionalString(record.chineseStable?.detail) ?? fallbackChecks.chineseStable.detail,
    },
  };
};

const normalizeAIConnectionValidationResult = (
  value: unknown,
): AIConnectionValidationResult | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Partial<AIConnectionValidationResult>;
  const providerPreset = normalizeAIProviderPreset(record.providerPreset);
  const preset = getAIProviderPreset(providerPreset);
  const fallbackCapabilities = preset?.capabilities ?? {
    structuredOutputs: false,
    toolCalling: false,
    streaming: false,
    multiTurn: false,
    chineseStable: false,
  };
  const testedAt = normalizeOptionalString(record.testedAt);
  const message = normalizeOptionalString(record.message);

  if (!testedAt || !message) {
    return null;
  }

  const ok = normalizeBoolean(record.ok);

  return {
    ok,
    providerPreset,
    providerKind: normalizeAIProviderKind(record.providerKind) ?? preset?.kind ?? 'openai-compatible',
    endpointTier: normalizeAIProviderEndpointTier(record.endpointTier) ?? preset?.endpointTier ?? 'official',
    normalizedBaseUrl: normalizeAIBaseUrl(record.normalizedBaseUrl) ?? '',
    normalizedModel: normalizeOptionalString(record.normalizedModel) ?? '',
    secretVersion: normalizeNonNegativeInteger(record.secretVersion),
    surface: normalizeAIValidationSurface(record.surface) ?? 'responses',
    readiness: normalizeAIProviderReadiness(record.readiness) ?? (ok ? preset?.readiness ?? 'green' : 'red'),
    capabilities: normalizeAIProviderCapabilities(record.capabilities, fallbackCapabilities),
    capabilityChecks: normalizeAIProviderCapabilityChecks(record.capabilityChecks, fallbackCapabilities),
    testedAt,
    latencyMs: normalizeNonNegativeNumber(record.latencyMs),
    message,
    warnings: Array.isArray(record.warnings)
      ? record.warnings
          .map((item) => normalizeOptionalString(item))
          .filter((item): item is string => Boolean(item))
      : [],
    error: ok
      ? null
      : {
          code: normalizeAIConnectionValidationErrorCode(record.error?.code) ?? 'unknown',
          statusCode:
            typeof record.error?.statusCode === 'number' && Number.isFinite(record.error.statusCode)
              ? record.error.statusCode
              : undefined,
          retryable: normalizeBoolean(record.error?.retryable),
          message: normalizeOptionalString(record.error?.message) ?? message,
        },
  };
};

export const mergeSettingsWithBase = (base: AppSettings, settings?: AppSettingsPatch): AppSettings => {
  const rawGeneralTheme = settings?.general?.theme;
  const isInitialFromDefault = base === DEFAULT_SETTINGS;
  const colorModePref = isColorModePreference(settings?.interface?.colorModePref)
    ? settings.interface.colorModePref
    : (isInitialFromDefault
      && (rawGeneralTheme === 'dark' || rawGeneralTheme === 'light' || rawGeneralTheme === 'system')
      ? rawGeneralTheme
      : normalizeColorModePreference(base.interface?.colorModePref));
  const themeTimeAuto = typeof settings?.interface?.themeTimeAuto === 'boolean'
    ? settings.interface.themeTimeAuto
    : (isInitialFromDefault && rawGeneralTheme === 'auto'
      ? true
      : (typeof base.interface?.themeTimeAuto === 'boolean' ? base.interface.themeTimeAuto : false));
  const themeAccent = settings?.interface?.themeAccent !== undefined
    ? normalizeThemeAccent(settings.interface.themeAccent)
    : (rawGeneralTheme !== undefined && isResolvedThemeMode(rawGeneralTheme)
      ? rawGeneralTheme
      : normalizeThemeAccent(base.interface?.themeAccent));
  const uiZoomFactor = normalizeUiZoomFactor(
    settings?.interface?.uiZoomFactor ?? base.interface?.uiZoomFactor,
  );

  return {
    ...base,
    ...settings,
    general: {
      ...base.general,
      ...settings?.general,
      theme: normalizeThemeAccent(settings?.general?.theme ?? base.general.theme),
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
      pomodoro: normalizePomodoroSettings({
        ...base.focus.pomodoro,
        ...settings?.focus?.pomodoro,
      }),
      sounds: {
        ...base.focus.sounds,
        ...settings?.focus?.sounds,
      },
      display: {
        ...base.focus.display,
        ...settings?.focus?.display,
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
      colorModePref,
      themeAccent,
      themeTimeAuto,
      uiZoomFactor,
    },
    diet: {
      ...base.diet,
      ...settings?.diet,
    },
    dailySummary: {
      ...base.dailySummary,
      ...settings?.dailySummary,
      sections: {
        ...base.dailySummary.sections,
        ...settings?.dailySummary?.sections,
      },
    },
    sync: {
      ...base.sync,
      ...settings?.sync,
      serverBaseUrl: normalizeSyncServerBaseUrl(
        settings?.sync?.serverBaseUrl ?? base.sync?.serverBaseUrl,
      ),
    },
    ai: (() => {
      const lastValidation = normalizeAIConnectionValidationResult(
        settings?.ai?.lastValidation ?? base.ai?.lastValidation,
      );
      const normalizedLastValidatedAt =
        normalizeNullableString(settings?.ai?.lastValidatedAt ?? base.ai?.lastValidatedAt) ?? null;

      return {
        ...base.ai,
        ...settings?.ai,
        providerPreset: normalizeAIProviderPreset(
          settings?.ai?.providerPreset ?? base.ai?.providerPreset,
        ),
        baseUrl: normalizeAIBaseUrl(settings?.ai?.baseUrl ?? base.ai?.baseUrl),
        model: normalizeOptionalString(settings?.ai?.model ?? base.ai?.model),
        enableStreaming:
          settings?.ai?.enableStreaming ?? base.ai?.enableStreaming ?? DEFAULT_DEVICE_SETTINGS.ai.enableStreaming,
        allowWellnessWrites: normalizeBoolean(
          settings?.ai?.allowWellnessWrites,
          base.ai?.allowWellnessWrites ?? DEFAULT_DEVICE_SETTINGS.ai.allowWellnessWrites,
        ),
        // `lastValidatedAt` is kept for compatibility, but when a full validation snapshot exists
        // it must mirror the snapshot timestamp instead of drifting independently.
        lastValidatedAt: lastValidation?.testedAt ?? normalizedLastValidatedAt,
        lastValidation,
        weeklyReflectionSchedule: normalizeWeeklyReflectionSchedule(
          settings?.ai?.weeklyReflectionSchedule ?? base.ai?.weeklyReflectionSchedule,
        ),
      };
    })(),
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
  };
};

export const mergeSettings = (settings?: AppSettingsPatch): AppSettings =>
  mergeSettingsWithBase(DEFAULT_SETTINGS, settings);

export const mergeSettingsPatch = (
  base: AppSettingsPatch | AppSettings,
  settings?: AppSettingsPatch,
): AppSettings => mergeSettingsWithBase(mergeSettings(base), settings);

// Only values returned here participate in path-level sync metadata and cross-device merge.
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
    pomodoro: { ...settings.focus.pomodoro },
    sounds: {
      enabled: settings.focus.sounds.enabled,
    },
    display: { ...settings.focus.display },
  },
  notifications: {
    dailySummary: { ...settings.notifications.dailySummary },
    focusReminder: { ...settings.notifications.focusReminder },
  },
  diet: {
    dailyWaterGoal: settings.diet.dailyWaterGoal,
  },
  dailySummary: {
    sections: {
      ...settings.dailySummary.sections,
    },
  },
});

// Device settings stay local even though they share the same persisted settings object.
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
    colorModePref: settings.interface.colorModePref,
    themeAccent: settings.interface.themeAccent,
    themeTimeAuto: settings.interface.themeTimeAuto,
    uiZoomFactor: settings.interface.uiZoomFactor,
  },
  sync: {
    serverBaseUrl: settings.sync.serverBaseUrl,
  },
  ai: {
    ...settings.ai,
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
