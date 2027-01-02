import { normalizeDayStartHour, parseHourMinute } from '../utils/logicalDate';
import { MAX_WATER_GOAL_ML, MIN_WATER_GOAL_ML } from '../commands/waterModel';
import type {
  AppSettings,
  AppSettingsPatch,
  DeviceSettings,
  NormalizedSettings,
  UserSettings,
} from '../types';
import {
  getAIProviderPreset,
} from './ai/providerPresets';
import { normalizeAIReplyLength } from './ai/modelRuntimeSettings';
import {
  DEFAULT_FOCUS_LOCK_SETTINGS,
  normalizeFocusLockSettings,
} from './focusLockTypes';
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

export { DEFAULT_FOCUS_LOCK_SETTINGS, normalizeFocusLockSettings } from './focusLockTypes';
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
    lock: normalizeFocusLockSettings(DEFAULT_FOCUS_LOCK_SETTINGS),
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
  ai: {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: undefined,
    // 真流式（runId 关联 delta 通道）落地后默认开启；关闭时回退整段行为。
    enableStreaming: true,
    allowWellnessWrites: true,
    autoLowRiskWrites: true,
    allowLocalRecordsRead: true,
    notesReadOnly: false,
    outboundPolicy: 'query-only',
    replyLength: 'detailed',
    lastValidatedAt: null,
    lastValidation: null,
    weeklyReflectionSchedule: {
      enabled: false,
      weekday: 'sunday',
      lastPromptedDate: null,
    },
  },
};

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
  ai: {
    ...DEFAULT_DEVICE_SETTINGS.ai,
  },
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

const AI_OUTBOUND_POLICY_VALUES = new Set<'local-only' | 'query-only' | 'confirm-local'>([
  'local-only',
  'query-only',
  'confirm-local',
]);

const normalizeBoolean = (value: unknown, fallback = false): boolean =>
  typeof value === 'boolean' ? value : fallback;

const isInSet = <T extends string>(value: unknown, allowed: ReadonlySet<T>): value is T =>
  typeof value === 'string' && allowed.has(value as T);

const normalizeStringRecord = (
  value: unknown,
  fallback: Record<string, string> = {},
): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...fallback };
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return { ...fallback };
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      result[key] = entry;
    }
  }
  return result;
};

const DATE_FORMAT_VALUES = new Set<AppSettings['schedule']['dateFormat']>([
  'YYYY-MM-DD',
  'YYYY年MM月DD日',
  'MM/DD/YYYY',
  'DD.MM.YYYY',
]);

const DATE_SEPARATOR_VALUES = new Set<AppSettings['schedule']['dateSeparator']>([
  '-',
  '/',
  '.',
]);

const COMPANION_TONE_VALUES = new Set<AppSettings['companion']['tone']>([
  'gentle',
  'calm',
  'light',
]);

const COMPANION_NAME_USAGE_VALUES = new Set<AppSettings['companion']['nameUsage']>([
  'balanced',
  'always',
  'minimal',
]);

const FOCUS_CLOCK_MODE_VALUES = new Set<AppSettings['focus']['display']['clockMode']>([
  'timer',
  'clock',
  'both',
]);

const FOCUS_CLOCK_HOUR_CYCLE_VALUES = new Set<AppSettings['focus']['display']['clockHourCycle']>([
  '24h',
  '12h',
]);

const FOCUS_TIME_SIZE_VALUES = new Set<AppSettings['focus']['display']['timeSize']>([
  'compact',
  'normal',
  'large',
]);

const INTERFACE_CLOSE_ACTION_VALUES = new Set<AppSettings['interface']['closeAction']>([
  'ask',
  'quit',
  'tray',
]);

export const normalizeHHmmTime = (value: unknown, fallback: string): string => {
  if (typeof value !== 'string') {
    return fallback;
  }

  const parsed = parseHourMinute(value, { allow24: false });
  if (!parsed) {
    return fallback;
  }

  return `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`;
};

export const normalizeScheduleSettings = (
  schedule: Partial<AppSettings['schedule']> | undefined,
  fallback?: AppSettings['schedule'],
): AppSettings['schedule'] => {
  const base = fallback ?? DEFAULT_USER_SETTINGS.schedule;
  const startOfWeek: 0 | 1 =
    schedule?.startOfWeek === 0 || schedule?.startOfWeek === 1
      ? schedule.startOfWeek
      : (base.startOfWeek === 0 || base.startOfWeek === 1 ? base.startOfWeek : 1);

  const isValidStartHour = (val: unknown): val is number =>
    typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 23;
  const isValidEndHour = (val: unknown): val is number =>
    typeof val === 'number' && Number.isInteger(val) && val >= 1 && val <= 24;

  const baseStartHour = isValidStartHour(base.startHour) ? base.startHour : DEFAULT_USER_SETTINGS.schedule.startHour;
  const baseEndHour = isValidEndHour(base.endHour) ? base.endHour : DEFAULT_USER_SETTINGS.schedule.endHour;

  let startHour = isValidStartHour(schedule?.startHour) ? schedule.startHour : baseStartHour;
  let endHour = isValidEndHour(schedule?.endHour) ? schedule.endHour : baseEndHour;

  if (startHour >= endHour) {
    if (baseStartHour < baseEndHour) {
      startHour = baseStartHour;
      endHour = baseEndHour;
    } else {
      startHour = DEFAULT_USER_SETTINGS.schedule.startHour;
      endHour = DEFAULT_USER_SETTINGS.schedule.endHour;
    }
  }

  const timeFormat: AppSettings['schedule']['timeFormat'] =
    schedule?.timeFormat === '12h' || schedule?.timeFormat === '24h'
      ? schedule.timeFormat
      : (base.timeFormat === '12h' || base.timeFormat === '24h' ? base.timeFormat : DEFAULT_USER_SETTINGS.schedule.timeFormat);

  const dateFormat: AppSettings['schedule']['dateFormat'] = isInSet(schedule?.dateFormat, DATE_FORMAT_VALUES)
    ? schedule.dateFormat
    : (isInSet(base.dateFormat, DATE_FORMAT_VALUES)
      ? base.dateFormat
      : DEFAULT_USER_SETTINGS.schedule.dateFormat);

  const dateSeparator: AppSettings['schedule']['dateSeparator'] = isInSet(
    schedule?.dateSeparator,
    DATE_SEPARATOR_VALUES,
  )
    ? schedule.dateSeparator
    : (isInSet(base.dateSeparator, DATE_SEPARATOR_VALUES)
      ? base.dateSeparator
      : DEFAULT_USER_SETTINGS.schedule.dateSeparator);

  return {
    ...base,
    ...omitUndefinedProps(schedule),
    startOfWeek,
    startHour,
    endHour,
    dayStartHour: resolveSafeDayStartHour(schedule?.dayStartHour, base.dayStartHour),
    timeFormat,
    dateFormat,
    dateSeparator,
  };
};

const REFLECTION_SCHEDULE_WEEKDAY_VALUES = new Set(['monday', 'friday', 'saturday', 'sunday']);

const omitUndefinedProps = <T extends object | undefined>(
  value: T,
): Partial<NonNullable<T>> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) {
      clean[k] = v;
    }
  }
  return clean as Partial<NonNullable<T>>;
};

const resolveSafeDayStartHour = (candidate: unknown, fallback: number): number =>
  typeof candidate === 'number' && Number.isFinite(candidate)
    ? normalizeDayStartHour(candidate)
    : normalizeDayStartHour(fallback);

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

  const baseGreetings = normalizeStringRecord(base.general.greetings, {});
  const greetings = settings?.general?.greetings !== undefined
    ? normalizeStringRecord(settings.general.greetings, baseGreetings)
    : baseGreetings;

  return {
    general: {
      ...base.general,
      ...omitUndefinedProps(settings?.general),
      username:
        typeof settings?.general?.username === 'string'
          ? settings.general.username
          : (typeof base.general.username === 'string'
            ? base.general.username
            : DEFAULT_USER_SETTINGS.general.username),
      avatar: settings?.general?.avatar !== undefined
        ? normalizeOptionalString(settings.general.avatar)
        : normalizeOptionalString(base.general.avatar),
      signature:
        typeof settings?.general?.signature === 'string'
          ? settings.general.signature
          : (typeof base.general.signature === 'string'
            ? base.general.signature
            : DEFAULT_USER_SETTINGS.general.signature),
      greetings,
      exportPath: settings?.general?.exportPath !== undefined
        ? normalizeOptionalString(settings.general.exportPath)
        : normalizeOptionalString(base.general.exportPath),
      theme: normalizeThemeAccent(settings?.general?.theme ?? base.general.theme),
    },
    companion: {
      ...base.companion,
      ...omitUndefinedProps(settings?.companion),
      useCustomName: normalizeBoolean(
        settings?.companion?.useCustomName,
        normalizeBoolean(base.companion.useCustomName, DEFAULT_USER_SETTINGS.companion.useCustomName),
      ),
      customName:
        typeof settings?.companion?.customName === 'string'
          ? settings.companion.customName
          : (typeof base.companion.customName === 'string'
            ? base.companion.customName
            : DEFAULT_USER_SETTINGS.companion.customName),
      tone: isInSet(settings?.companion?.tone, COMPANION_TONE_VALUES)
        ? settings.companion.tone
        : (isInSet(base.companion.tone, COMPANION_TONE_VALUES)
          ? base.companion.tone
          : DEFAULT_USER_SETTINGS.companion.tone),
      nameUsage: isInSet(settings?.companion?.nameUsage, COMPANION_NAME_USAGE_VALUES)
        ? settings.companion.nameUsage
        : (isInSet(base.companion.nameUsage, COMPANION_NAME_USAGE_VALUES)
          ? base.companion.nameUsage
          : DEFAULT_USER_SETTINGS.companion.nameUsage),
      lateNightCare: normalizeBoolean(
        settings?.companion?.lateNightCare,
        normalizeBoolean(base.companion.lateNightCare, DEFAULT_USER_SETTINGS.companion.lateNightCare),
      ),
      focusCare: normalizeBoolean(
        settings?.companion?.focusCare,
        normalizeBoolean(base.companion.focusCare, DEFAULT_USER_SETTINGS.companion.focusCare),
      ),
    },
    schedule: normalizeScheduleSettings(settings?.schedule, base.schedule),
    focus: {
      ...base.focus,
      ...omitUndefinedProps(settings?.focus),
      defaultDuration:
        typeof settings?.focus?.defaultDuration === 'number' && Number.isFinite(settings.focus.defaultDuration)
          ? Math.min(360, Math.max(1, Math.round(settings.focus.defaultDuration)))
          : Math.min(360, Math.max(1, Math.round(base.focus.defaultDuration))),
      allowManualEntry: normalizeBoolean(
        settings?.focus?.allowManualEntry,
        normalizeBoolean(base.focus.allowManualEntry, DEFAULT_USER_SETTINGS.focus.allowManualEntry),
      ),
      pomodoro: normalizePomodoroSettings({
        ...base.focus.pomodoro,
        ...omitUndefinedProps(settings?.focus?.pomodoro),
      }),
      lock: normalizeFocusLockSettings(
        settings?.focus?.lock,
        normalizeFocusLockSettings(base.focus.lock, DEFAULT_FOCUS_LOCK_SETTINGS),
      ),
      sounds: {
        ...base.focus.sounds,
        ...omitUndefinedProps(settings?.focus?.sounds),
        enabled: normalizeBoolean(
          settings?.focus?.sounds?.enabled,
          normalizeBoolean(base.focus.sounds.enabled, DEFAULT_USER_SETTINGS.focus.sounds.enabled),
        ),
        volume:
          typeof settings?.focus?.sounds?.volume === 'number' && Number.isFinite(settings.focus.sounds.volume)
            ? Math.min(100, Math.max(0, Math.round(settings.focus.sounds.volume)))
            : Math.min(100, Math.max(0, Math.round(base.focus.sounds.volume))),
      },
      display: {
        ...DEFAULT_FOCUS_DISPLAY_SETTINGS,
        ...omitUndefinedProps(base.focus.display),
        ...omitUndefinedProps(settings?.focus?.display),
        clockMode: isInSet(settings?.focus?.display?.clockMode, FOCUS_CLOCK_MODE_VALUES)
          ? settings.focus.display.clockMode
          : (isInSet(base.focus.display?.clockMode, FOCUS_CLOCK_MODE_VALUES)
            ? base.focus.display.clockMode
            : DEFAULT_FOCUS_DISPLAY_SETTINGS.clockMode),
        clockHourCycle: isInSet(settings?.focus?.display?.clockHourCycle, FOCUS_CLOCK_HOUR_CYCLE_VALUES)
          ? settings.focus.display.clockHourCycle
          : (isInSet(base.focus.display?.clockHourCycle, FOCUS_CLOCK_HOUR_CYCLE_VALUES)
            ? base.focus.display.clockHourCycle
            : DEFAULT_FOCUS_DISPLAY_SETTINGS.clockHourCycle),
        showClockSeconds: normalizeBoolean(
          settings?.focus?.display?.showClockSeconds,
          normalizeBoolean(base.focus.display?.showClockSeconds, DEFAULT_FOCUS_DISPLAY_SETTINGS.showClockSeconds),
        ),
        fontFamily:
          normalizeOptionalString(settings?.focus?.display?.fontFamily)
          ?? normalizeOptionalString(base.focus.display?.fontFamily)
          ?? DEFAULT_FOCUS_DISPLAY_SETTINGS.fontFamily,
        timeSize: isInSet(settings?.focus?.display?.timeSize, FOCUS_TIME_SIZE_VALUES)
          ? settings.focus.display.timeSize
          : (isInSet(base.focus.display?.timeSize, FOCUS_TIME_SIZE_VALUES)
            ? base.focus.display.timeSize
            : DEFAULT_FOCUS_DISPLAY_SETTINGS.timeSize),
      },
    },
    notifications: {
      ...base.notifications,
      ...omitUndefinedProps(settings?.notifications),
      dailySummary: (() => {
        const fallbackTime = normalizeHHmmTime(
          base.notifications.dailySummary.time,
          DEFAULT_USER_SETTINGS.notifications.dailySummary.time,
        );
        const mergedTime = settings?.notifications?.dailySummary?.time !== undefined
          ? normalizeHHmmTime(settings.notifications.dailySummary.time, fallbackTime)
          : fallbackTime;
        return {
          ...base.notifications.dailySummary,
          ...omitUndefinedProps(settings?.notifications?.dailySummary),
          enabled: normalizeBoolean(
            settings?.notifications?.dailySummary?.enabled,
            normalizeBoolean(
              base.notifications.dailySummary.enabled,
              DEFAULT_USER_SETTINGS.notifications.dailySummary.enabled,
            ),
          ),
          time: mergedTime,
        };
      })(),
      focusReminder: {
        ...base.notifications.focusReminder,
        ...omitUndefinedProps(settings?.notifications?.focusReminder),
        enabled: normalizeBoolean(
          settings?.notifications?.focusReminder?.enabled,
          normalizeBoolean(
            base.notifications.focusReminder.enabled,
            DEFAULT_USER_SETTINGS.notifications.focusReminder.enabled,
          ),
        ),
        interval:
          typeof settings?.notifications?.focusReminder?.interval === 'number'
          && Number.isFinite(settings.notifications.focusReminder.interval)
            ? Math.min(480, Math.max(1, Math.round(settings.notifications.focusReminder.interval)))
            : Math.min(480, Math.max(1, Math.round(base.notifications.focusReminder.interval))),
      },
    },
    interface: {
      ...base.interface,
      ...omitUndefinedProps(settings?.interface),
      showSplashScreen: normalizeBoolean(
        settings?.interface?.showSplashScreen,
        normalizeBoolean(base.interface.showSplashScreen, DEFAULT_DEVICE_SETTINGS.interface.showSplashScreen),
      ),
      buttonSfxEnabled: normalizeBoolean(
        settings?.interface?.buttonSfxEnabled,
        normalizeBoolean(base.interface.buttonSfxEnabled, DEFAULT_DEVICE_SETTINGS.interface.buttonSfxEnabled),
      ),
      closeAction: isInSet(settings?.interface?.closeAction, INTERFACE_CLOSE_ACTION_VALUES)
        ? settings.interface.closeAction
        : (isInSet(base.interface.closeAction, INTERFACE_CLOSE_ACTION_VALUES)
          ? base.interface.closeAction
          : DEFAULT_DEVICE_SETTINGS.interface.closeAction),
      colorModePref,
      themeAccent,
      themeTimeAuto,
      uiZoomFactor,
    },
    diet: {
      ...base.diet,
      ...omitUndefinedProps(settings?.diet),
      dailyWaterGoal:
        typeof settings?.diet?.dailyWaterGoal === 'number' && Number.isFinite(settings.diet.dailyWaterGoal)
          ? Math.min(MAX_WATER_GOAL_ML, Math.max(MIN_WATER_GOAL_ML, Math.round(settings.diet.dailyWaterGoal)))
          : Math.min(MAX_WATER_GOAL_ML, Math.max(MIN_WATER_GOAL_ML, Math.round(base.diet.dailyWaterGoal))),
    },
    dailySummary: {
      ...base.dailySummary,
      ...omitUndefinedProps(settings?.dailySummary),
      sections: {
        sleep: normalizeBoolean(
          settings?.dailySummary?.sections?.sleep,
          normalizeBoolean(base.dailySummary.sections?.sleep, DEFAULT_DAILY_SUMMARY_SECTIONS.sleep),
        ),
        focus: normalizeBoolean(
          settings?.dailySummary?.sections?.focus,
          normalizeBoolean(base.dailySummary.sections?.focus, DEFAULT_DAILY_SUMMARY_SECTIONS.focus),
        ),
        diet: normalizeBoolean(
          settings?.dailySummary?.sections?.diet,
          normalizeBoolean(base.dailySummary.sections?.diet, DEFAULT_DAILY_SUMMARY_SECTIONS.diet),
        ),
        journal: normalizeBoolean(
          settings?.dailySummary?.sections?.journal,
          normalizeBoolean(base.dailySummary.sections?.journal, DEFAULT_DAILY_SUMMARY_SECTIONS.journal),
        ),
        tasks: normalizeBoolean(
          settings?.dailySummary?.sections?.tasks,
          normalizeBoolean(base.dailySummary.sections?.tasks, DEFAULT_DAILY_SUMMARY_SECTIONS.tasks),
        ),
        projectProgress: normalizeBoolean(
          settings?.dailySummary?.sections?.projectProgress,
          normalizeBoolean(
            base.dailySummary.sections?.projectProgress,
            DEFAULT_DAILY_SUMMARY_SECTIONS.projectProgress,
          ),
        ),
        habits: normalizeBoolean(
          settings?.dailySummary?.sections?.habits,
          normalizeBoolean(base.dailySummary.sections?.habits, DEFAULT_DAILY_SUMMARY_SECTIONS.habits),
        ),
        tomorrowTasks: normalizeBoolean(
          settings?.dailySummary?.sections?.tomorrowTasks,
          normalizeBoolean(
            base.dailySummary.sections?.tomorrowTasks,
            DEFAULT_DAILY_SUMMARY_SECTIONS.tomorrowTasks,
          ),
        ),
      },
      ...(normalizePersistedJournalTemplateStore(
        settings?.dailySummary?.journalTemplates,
        base.dailySummary?.journalTemplates,
      )
        ? {
            journalTemplates: normalizePersistedJournalTemplateStore(
              settings?.dailySummary?.journalTemplates,
              base.dailySummary?.journalTemplates,
            ),
          }
        : {}),
    },
    ai: (() => {
      const hasExplicitLastValidation = Boolean(
        settings?.ai && Object.prototype.hasOwnProperty.call(settings.ai, 'lastValidation'),
      );
      const hasExplicitLastValidatedAt = Boolean(
        settings?.ai && Object.prototype.hasOwnProperty.call(settings.ai, 'lastValidatedAt'),
      );
      const rawLastValidation = hasExplicitLastValidation && settings?.ai?.lastValidation !== undefined
        ? settings.ai.lastValidation
        : base.ai?.lastValidation;
      const lastValidation = rawLastValidation === null
        ? null
        : normalizeAIConnectionValidationResult(rawLastValidation);
      const rawLastValidatedAt = hasExplicitLastValidatedAt && settings?.ai?.lastValidatedAt !== undefined
        ? settings.ai.lastValidatedAt
        : base.ai?.lastValidatedAt;
      const normalizedLastValidatedAt = rawLastValidatedAt === null
        ? null
        : (normalizeNullableString(rawLastValidatedAt) ?? null);

      const hasExplicitBaseUrl = Boolean(
        settings?.ai && Object.prototype.hasOwnProperty.call(settings.ai, 'baseUrl'),
      );
      const hasExplicitProviderPreset = Boolean(
        settings?.ai && Object.prototype.hasOwnProperty.call(settings.ai, 'providerPreset'),
      );
      const providerPreset = normalizeAIProviderPreset(
        settings?.ai?.providerPreset ?? base.ai?.providerPreset,
      );
      const shouldInheritDefaultBaseUrl = !isInitialFromDefault
        || settings?.ai === undefined
        || (
          providerPreset === 'openai'
          && !hasExplicitBaseUrl
          && !hasExplicitProviderPreset
        );

      return {
        ...base.ai,
        ...omitUndefinedProps(settings?.ai),
        providerPreset,
        baseUrl: settings?.ai?.baseUrl !== undefined
          ? normalizeAIBaseUrl(settings.ai.baseUrl)
          : (shouldInheritDefaultBaseUrl ? normalizeAIBaseUrl(base.ai?.baseUrl) : undefined),
        model: settings?.ai?.model !== undefined
          ? normalizeOptionalString(settings.ai.model)
          : normalizeOptionalString(base.ai?.model),
        enableStreaming:
          typeof settings?.ai?.enableStreaming === 'boolean'
            ? settings.ai.enableStreaming
            : (base.ai?.enableStreaming ?? DEFAULT_DEVICE_SETTINGS.ai.enableStreaming),
        allowWellnessWrites: normalizeBoolean(
          settings?.ai?.allowWellnessWrites,
          base.ai?.allowWellnessWrites ?? DEFAULT_DEVICE_SETTINGS.ai.allowWellnessWrites,
        ),
        autoLowRiskWrites: normalizeBoolean(
          settings?.ai?.autoLowRiskWrites,
          base.ai?.autoLowRiskWrites ?? DEFAULT_DEVICE_SETTINGS.ai.autoLowRiskWrites ?? true,
        ),
        allowLocalRecordsRead: normalizeBoolean(
          settings?.ai?.allowLocalRecordsRead,
          base.ai?.allowLocalRecordsRead ?? DEFAULT_DEVICE_SETTINGS.ai.allowLocalRecordsRead ?? true,
        ),
        notesReadOnly: normalizeBoolean(
          settings?.ai?.notesReadOnly,
          base.ai?.notesReadOnly ?? DEFAULT_DEVICE_SETTINGS.ai.notesReadOnly ?? false,
        ),
        ...(typeof settings?.ai?.enableWebSearch === 'boolean'
          ? { enableWebSearch: settings.ai.enableWebSearch }
          : (typeof base.ai?.enableWebSearch === 'boolean'
            ? { enableWebSearch: base.ai.enableWebSearch }
            : {})),
        outboundPolicy: isInSet(settings?.ai?.outboundPolicy, AI_OUTBOUND_POLICY_VALUES)
          ? settings.ai.outboundPolicy
          : (isInSet(base.ai?.outboundPolicy, AI_OUTBOUND_POLICY_VALUES)
            ? base.ai.outboundPolicy
            : 'query-only'),
        replyLength: normalizeAIReplyLength(
          settings?.ai?.replyLength,
          normalizeAIReplyLength(
            base.ai?.replyLength,
            DEFAULT_DEVICE_SETTINGS.ai.replyLength ?? 'detailed',
          ),
        ),
        // `lastValidatedAt` is kept for compatibility, but when a full validation snapshot exists
        // it must mirror the snapshot timestamp instead of drifting independently.
        lastValidatedAt: lastValidation?.testedAt ?? normalizedLastValidatedAt,
        lastValidation,
        weeklyReflectionSchedule: (() => {
          const baseSchedule = base.ai?.weeklyReflectionSchedule;
          const patchSchedule = settings?.ai?.weeklyReflectionSchedule;
          if (!baseSchedule && !patchSchedule) {
            return normalizeWeeklyReflectionSchedule(undefined);
          }
          const hasExplicitLastPrompted = Boolean(
            patchSchedule && Object.prototype.hasOwnProperty.call(patchSchedule, 'lastPromptedDate'),
          );
          return normalizeWeeklyReflectionSchedule({
            enabled: patchSchedule?.enabled ?? baseSchedule?.enabled ?? false,
            weekday: patchSchedule?.weekday ?? baseSchedule?.weekday ?? 'sunday',
            lastPromptedDate: hasExplicitLastPrompted
              ? (patchSchedule?.lastPromptedDate ?? null)
              : (baseSchedule?.lastPromptedDate ?? null),
          });
        })(),
      };
    })(),
  };
};

const normalizePersistedJournalTemplateStore = (
  value: unknown,
  fallback?: AppSettings['dailySummary']['journalTemplates'],
): AppSettings['dailySummary']['journalTemplates'] => {
  const clonePresetOverrides = (
    overrides?: NonNullable<AppSettings['dailySummary']['journalTemplates']>['presetOverrides'],
  ) => {
    if (!overrides) return undefined;
    const entries = Object.entries(overrides);
    if (entries.length === 0) return undefined;
    const next: Record<string, { name: string; content: string; updatedAt: string }> = {};
    for (const [key, item] of entries) {
      next[key] = { ...item };
    }
    return next;
  };
  const cloneFallback = () => (
    fallback
      ? {
          version: (fallback.version === 2 ? 2 : 3) as 2 | 3,
          customTemplates: fallback.customTemplates.map((item) => ({ ...item, isPreset: false })),
          ...(clonePresetOverrides(fallback.presetOverrides)
            ? { presetOverrides: clonePresetOverrides(fallback.presetOverrides) }
            : {}),
          ...(fallback.hiddenPresetIds && fallback.hiddenPresetIds.length > 0
            ? { hiddenPresetIds: [...fallback.hiddenPresetIds] }
            : {}),
          ...(fallback.templateOrder && fallback.templateOrder.length > 0
            ? { templateOrder: [...fallback.templateOrder] }
            : {}),
          defaultTemplateId: fallback.defaultTemplateId,
          autoApplyOnNewDay: fallback.autoApplyOnNewDay === true,
          ...(fallback.migratedFromLegacy !== undefined ? { migratedFromLegacy: fallback.migratedFromLegacy } : {}),
          ...(fallback.updatedAt ? { updatedAt: fallback.updatedAt } : {}),
        }
      : undefined
  );
  if (value === undefined || !value || typeof value !== 'object' || Array.isArray(value)) {
    return cloneFallback();
  }
  const raw = value as Record<string, unknown>;
  const rawList = Array.isArray(raw.customTemplates) ? raw.customTemplates : [];
  const seenIds = new Set<string>();
  const customTemplates: NonNullable<AppSettings['dailySummary']['journalTemplates']>['customTemplates'] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || seenIds.has(id) || typeof item.content !== 'string') continue;
    seenIds.add(id);
    const name = typeof item.name === 'string' && item.name.trim().length > 0
      ? item.name.trim()
      : '未命名模板';
    const updatedAt = typeof item.updatedAt === 'string' && item.updatedAt.trim().length > 0
      ? item.updatedAt
      : new Date().toISOString();
    customTemplates.push({
      id,
      name,
      content: item.content,
      isPreset: false,
      updatedAt,
    });
  }

  let presetOverrides: Record<string, { name: string; content: string; updatedAt: string }> | undefined;
  if (raw.presetOverrides && typeof raw.presetOverrides === 'object' && !Array.isArray(raw.presetOverrides)) {
    const nextOverrides: Record<string, { name: string; content: string; updatedAt: string }> = {};
    for (const [rawKey, entry] of Object.entries(raw.presetOverrides as Record<string, unknown>)) {
      const key = rawKey.trim();
      if (!key || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.content !== 'string') continue;
      const name = typeof item.name === 'string' && item.name.trim().length > 0
        ? item.name.trim()
        : '未命名模板';
      const updatedAt = typeof item.updatedAt === 'string' && item.updatedAt.trim().length > 0
        ? item.updatedAt
        : new Date().toISOString();
      nextOverrides[key] = { name, content: item.content, updatedAt };
    }
    if (Object.keys(nextOverrides).length > 0) {
      presetOverrides = nextOverrides;
    }
  } else if (raw.presetOverrides === undefined && fallback?.presetOverrides) {
    presetOverrides = clonePresetOverrides(fallback.presetOverrides);
  }

  const normalizeStringList = (input: unknown, fallbackList?: string[]): string[] | undefined => {
    if (Array.isArray(input)) {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of input) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        out.push(trimmed);
      }
      return out.length > 0 ? out : undefined;
    }
    if (input === undefined && fallbackList && fallbackList.length > 0) {
      return [...fallbackList];
    }
    return undefined;
  };

  const hiddenPresetIds = normalizeStringList(raw.hiddenPresetIds, fallback?.hiddenPresetIds);
  const templateOrder = normalizeStringList(raw.templateOrder, fallback?.templateOrder);
  const hiddenSet = new Set(hiddenPresetIds ?? []);

  const rawDefaultId = typeof raw.defaultTemplateId === 'string' && raw.defaultTemplateId.trim().length > 0
    ? raw.defaultTemplateId.trim()
    : null;
  const defaultTemplateId = rawDefaultId && !hiddenSet.has(rawDefaultId) ? rawDefaultId : null;
  const autoApplyOnNewDay = typeof raw.autoApplyOnNewDay === 'boolean'
    ? raw.autoApplyOnNewDay
    : (fallback ? fallback.autoApplyOnNewDay === true : false);
  return {
    version: 3,
    customTemplates,
    ...(presetOverrides ? { presetOverrides } : {}),
    ...(hiddenPresetIds ? { hiddenPresetIds } : {}),
    ...(templateOrder ? { templateOrder } : {}),
    defaultTemplateId,
    autoApplyOnNewDay,
    ...(typeof raw.migratedFromLegacy === 'boolean'
      ? { migratedFromLegacy: raw.migratedFromLegacy }
      : (fallback?.migratedFromLegacy !== undefined ? { migratedFromLegacy: fallback.migratedFromLegacy } : {})),
    ...(typeof raw.updatedAt === 'string' && raw.updatedAt.trim().length > 0
      ? { updatedAt: raw.updatedAt }
      : (fallback?.updatedAt ? { updatedAt: fallback.updatedAt } : {})),
  };
};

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
    pomodoro: { ...settings.focus.pomodoro },
    lock: normalizeFocusLockSettings(settings.focus.lock, DEFAULT_FOCUS_LOCK_SETTINGS),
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
    ...(settings.dailySummary.journalTemplates
      ? { journalTemplates: settings.dailySummary.journalTemplates }
      : {}),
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
  ai: {
    ...settings.ai,
  },
});

export { normalizeAIReplyLength };

export const normalizeSettings = (settings?: AppSettingsPatch): NormalizedSettings => {
  const merged = mergeSettings(settings);
  const userSettings = buildUserSettings(merged);
  const deviceSettings = buildDeviceSettings(merged);

  return {
    settings: merged,
    userSettings,
    deviceSettings,
  };
};
