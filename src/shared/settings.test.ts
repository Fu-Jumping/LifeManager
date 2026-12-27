import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  mergeSettings,
  mergeSettingsWithBase,
  normalizeSettings,
} from './settings';
import type { AppSettingsPatch } from '../types';
import type { AIConnectionValidationResult } from './ai/providerTypes';

const createValidationResult = (
  overrides: Partial<AIConnectionValidationResult> = {},
): AIConnectionValidationResult => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  endpointTier: 'official',
  surface: 'responses',
  readiness: 'green',
  capabilities: {
    structuredOutputs: true,
    toolCalling: true,
    streaming: true,
    multiTurn: true,
    chineseStable: true,
  },
  capabilityChecks: {
    structuredOutputs: {
      available: true,
      level: 'verified',
      detail: '已通过最小结构化解析探测',
    },
    toolCalling: {
      available: true,
      level: 'inferred',
      detail: '当前按 Responses 主链能力处理，尚未单独做工具调用探测',
    },
    streaming: {
      available: true,
      level: 'preset',
      detail: '当前按 provider preset 能力处理，连接测试未单独拉起流式响应',
    },
    multiTurn: {
      available: true,
      level: 'preset',
      detail: '当前按 provider preset 能力处理，连接测试未单独验证多轮会话',
    },
    chineseStable: {
      available: true,
      level: 'preset',
      detail: '当前按 provider preset 能力处理，连接测试未单独验证中文稳定性',
    },
  },
  testedAt: '2026-03-23T09:05:00.000Z',
  latencyMs: 120,
  message: 'validated',
  error: null,
  secretVersion: 1,
  warnings: [],
  ...overrides,
});

describe('shared settings normalization', () => {
  it('normalizes legacy theme values while keeping valid soil accent in merged settings', () => {
    expect(normalizeSettings({ general: { theme: 'soil' } }).settings.general.theme).toBe('soil');
    expect(normalizeSettings({ general: { theme: 'dark' } }).settings.general.theme).toBe('emerald');
    expect(normalizeSettings({ general: { theme: 'auto' } }).settings.general.theme).toBe('emerald');
    expect(normalizeSettings({ general: { theme: 'system' } }).settings.general.theme).toBe('emerald');
  });

  it('keeps active accent values in user settings', () => {
    const normalized = normalizeSettings({ general: { theme: 'sunset' } });

    expect(normalized.userSettings.general.theme).toBe('sunset');
  });

  it('keeps 4x6 appearance fields device-local in interface settings', () => {
    const normalized = normalizeSettings({
      interface: {
        colorModePref: 'schedule',
        themeAccent: 'soil',
        themeTimeAuto: true,
        uiZoomFactor: 1.2,
      },
    });

    expect(normalized.deviceSettings.interface.colorModePref).toBe('schedule');
    expect(normalized.deviceSettings.interface.themeAccent).toBe('soil');
    expect(normalized.deviceSettings.interface.themeTimeAuto).toBe(true);
    expect(normalized.deviceSettings.interface.uiZoomFactor).toBe(1.2);
    expect(normalized.settings.interface.colorModePref).toBe('schedule');
    expect(normalized.settings.interface.themeAccent).toBe('soil');
    expect(normalized.settings.interface.themeTimeAuto).toBe(true);
    expect(normalized.settings.interface.uiZoomFactor).toBe(1.2);
    expect(normalized.userSettings).not.toHaveProperty('interface');

    expect(normalizeSettings({}).settings.interface.uiZoomFactor).toBe(1.1);
    expect(normalizeSettings({ interface: { uiZoomFactor: 0.2 } }).settings.interface.uiZoomFactor).toBe(0.5);
    expect(normalizeSettings({ interface: { uiZoomFactor: 3.4 } }).settings.interface.uiZoomFactor).toBe(2);

    const migratedDark = normalizeSettings({ general: { theme: 'dark' } });
    expect(migratedDark.deviceSettings.interface.colorModePref).toBe('dark');
    expect(migratedDark.settings.general.theme).toBe('emerald');

    const migratedAuto = normalizeSettings({ general: { theme: 'auto' } });
    expect(migratedAuto.deviceSettings.interface.themeTimeAuto).toBe(true);
    expect(migratedAuto.settings.general.theme).toBe('emerald');
  });

  it('normalizes user/device settings split', () => {
    const validation = createValidationResult();
    const normalized = normalizeSettings({
      general: {
        username: 'Sky',
        theme: 'light',
        exportPath: 'C:\\Exports',
      },
      focus: {
        defaultDuration: 45,
        allowManualEntry: false,
        sounds: {
          enabled: false,
          volume: 30,
        },
      },
      ai: {
        providerPreset: 'openai',
        baseUrl: ' https://api.openai.com/v1/ ',
        model: 'gpt-4.1-mini',
        enableStreaming: true,
        lastValidatedAt: '2026-03-23T09:05:00.000Z',
        lastValidation: validation,
      },
    });

    expect(normalized.userSettings.general.username).toBe('Sky');
    expect(normalized.userSettings.focus.defaultDuration).toBe(45);
    expect(normalized.deviceSettings.general.exportPath).toBe('C:\\Exports');
    expect(normalized.deviceSettings.ai).toEqual({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      enableStreaming: true,
      allowWellnessWrites: true,
      autoLowRiskWrites: true,
      allowLocalRecordsRead: true,
      notesReadOnly: false,
      outboundPolicy: 'query-only',
      replyLength: 'detailed',
      lastValidatedAt: '2026-03-23T09:05:00.000Z',
      lastValidation: validation,
      weeklyReflectionSchedule: {
        enabled: false,
        weekday: 'sunday',
        lastPromptedDate: null,
      },
    });
    expect(normalized.deviceSettings.ai.lastValidation?.endpointTier).toBe('official');
    expect(normalized.deviceSettings.ai.lastValidation?.capabilityChecks?.structuredOutputs).toMatchObject({
      available: true,
      level: 'verified',
    });
    expect(normalized.deviceSettings.focus.sounds.volume).toBe(30);
    expect(normalized.userSettings).not.toHaveProperty('ai');
  });

  it('normalizes focus display settings', () => {
    const normalized = normalizeSettings({});

    expect(normalized.settings.focus.display).toEqual({
      clockMode: 'timer',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
      timeSize: 'normal',
    });
    expect(normalized.userSettings.focus.display).toEqual(normalized.settings.focus.display);
  });

  it('merges focus display settings overrides cleanly', () => {
    const before = normalizeSettings({}).settings;
    const after = mergeSettingsWithBase(before, {
      focus: {
        display: {
          clockMode: 'both',
          clockHourCycle: '12h',
          showClockSeconds: true,
          fontFamily: "'Georgia', 'Times New Roman', serif",
          timeSize: 'large',
        },
      },
    });

    expect(after.focus.display).toEqual({
      clockMode: 'both',
      clockHourCycle: '12h',
      showClockSeconds: true,
      fontFamily: "'Georgia', 'Times New Roman', serif",
      timeSize: 'large',
    });
  });

  it('keeps AI settings in deviceSettings and outside userSettings', () => {
    const validation = createValidationResult({
      providerPreset: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      normalizedModel: 'deepseek-chat',
      testedAt: '2026-03-23T12:30:00.000Z',
    });
    const before = normalizeSettings({
      general: {
        username: 'Sky',
      },
    }).settings;

    const afterAiChange = mergeSettingsWithBase(before, {
      ai: {
        providerPreset: 'deepseek',
        baseUrl: ' https://api.deepseek.com/ ',
        model: 'deepseek-chat',
        enableStreaming: false,
        allowWellnessWrites: false,
        lastValidatedAt: '2026-03-23T12:30:00.000Z',
        lastValidation: validation,
      },
    });

    const normalized = normalizeSettings(afterAiChange);

    expect(normalized.deviceSettings.ai).toEqual({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      enableStreaming: false,
      allowWellnessWrites: false,
      autoLowRiskWrites: true,
      allowLocalRecordsRead: true,
      notesReadOnly: false,
      outboundPolicy: 'query-only',
      replyLength: 'detailed',
      lastValidatedAt: '2026-03-23T12:30:00.000Z',
      lastValidation: validation,
      weeklyReflectionSchedule: {
        enabled: false,
        weekday: 'sunday',
        lastPromptedDate: null,
      },
    });
    expect(normalized.userSettings).not.toHaveProperty('ai');
  });

  it('defaults replyLength to detailed and accepts valid concise/balanced/detailed overrides', () => {
    expect(normalizeSettings({}).deviceSettings.ai.replyLength).toBe('detailed');
    expect(normalizeSettings({ ai: { replyLength: 'concise' } }).deviceSettings.ai.replyLength).toBe('concise');
    expect(normalizeSettings({ ai: { replyLength: 'balanced' } }).deviceSettings.ai.replyLength).toBe('balanced');
    expect(normalizeSettings({ ai: { replyLength: 'invalid' as never } }).deviceSettings.ai.replyLength).toBe('detailed');
  });

  it('strips legacy sync and syncMetadata keys when merging raw DB settings', () => {
    const rawLegacySettings = {
      general: {
        username: 'LegacyUser',
      },
      sync: {
        serverBaseUrl: 'https://sync.example.com/api',
      },
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T09:00:00.000Z',
        },
        userSettingsPathOperations: {
          'general.username': 'upsert',
        },
      },
    } as unknown as AppSettingsPatch;

    const merged = mergeSettings(rawLegacySettings);
    expect(merged.general.username).toBe('LegacyUser');
    expect('sync' in merged).toBe(false);
    expect('syncMetadata' in merged).toBe(false);

    const legacyBase = {
      ...DEFAULT_SETTINGS,
      sync: { serverBaseUrl: 'https://legacy.example.com' },
      syncMetadata: { userSettingsPathUpdatedAt: {}, userSettingsPathOperations: {} },
    } as unknown as typeof DEFAULT_SETTINGS;

    const mergedWithBase = mergeSettingsWithBase(legacyBase, rawLegacySettings);
    expect(mergedWithBase.general.username).toBe('LegacyUser');
    expect('sync' in mergedWithBase).toBe(false);
    expect('syncMetadata' in mergedWithBase).toBe(false);

    const normalized = normalizeSettings(rawLegacySettings);
    expect('sync' in normalized.settings).toBe(false);
    expect('syncMetadata' in normalized.settings).toBe(false);
    expect('sync' in normalized.deviceSettings).toBe(false);
  });

  it('treats ai.lastValidatedAt as a compatibility mirror of lastValidation.testedAt', () => {
    const validation = createValidationResult({
      testedAt: '2026-03-23T14:00:00.000Z',
    });

    const normalized = normalizeSettings({
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        lastValidatedAt: '2026-03-20T09:00:00.000Z',
        lastValidation: validation,
      },
    });

    expect(normalized.deviceSettings.ai.lastValidation).toEqual(validation);
    expect(normalized.deviceSettings.ai.lastValidatedAt).toBe('2026-03-23T14:00:00.000Z');
    expect(normalized.settings.ai.lastValidatedAt).toBe('2026-03-23T14:00:00.000Z');
  });

  it('clamps schedule.dayStartHour into 0..12 across mergeSettings, mergeSettingsWithBase, and normalizeSettings', () => {
    expect(mergeSettings({ schedule: { dayStartHour: 18 } }).schedule.dayStartHour).toBe(12);
    expect(mergeSettings({ schedule: { dayStartHour: -3 } }).schedule.dayStartHour).toBe(0);
    expect(mergeSettings({ schedule: { dayStartHour: Number.NaN } }).schedule.dayStartHour).toBe(0);
    expect(mergeSettings({ schedule: { dayStartHour: 5.9 } }).schedule.dayStartHour).toBe(5);

    const legacyBase = {
      ...DEFAULT_SETTINGS,
      schedule: {
        ...DEFAULT_SETTINGS.schedule,
        dayStartHour: 20,
      },
    };
    expect(mergeSettingsWithBase(legacyBase).schedule.dayStartHour).toBe(12);
    expect(normalizeSettings({ schedule: { dayStartHour: 23 } }).settings.schedule.dayStartHour).toBe(12);
    expect(normalizeSettings({ schedule: { dayStartHour: 23 } }).userSettings.schedule.dayStartHour).toBe(12);
  });

  it('normalizes schedule fields, dailySummary time, and preserves weeklyReflectionSchedule.lastPromptedDate', () => {
    const invalidSchedule = mergeSettings({
      schedule: {
        startOfWeek: 3 as 0 | 1,
        startHour: 22,
        endHour: 8,
      },
      notifications: {
        dailySummary: { enabled: true, time: 'Invalid Date' },
      },
    });
    expect(invalidSchedule.schedule.startOfWeek).toBe(1);
    expect(invalidSchedule.schedule.startHour).toBe(7);
    expect(invalidSchedule.schedule.endHour).toBe(23);
    expect(invalidSchedule.notifications.dailySummary.time).toBe('21:00');

    const paddedTime = mergeSettings({
      notifications: {
        dailySummary: { enabled: true, time: '9:05' },
      },
    });
    expect(paddedTime.notifications.dailySummary.time).toBe('09:05');

    const baseWithPrompted = mergeSettings({
      ai: {
        weeklyReflectionSchedule: {
          enabled: true,
          weekday: 'sunday',
          lastPromptedDate: '2026-05-10',
        },
      },
    });
    const updatedWithoutDate = mergeSettingsWithBase(baseWithPrompted, {
      ai: {
        weeklyReflectionSchedule: {
          enabled: false,
          weekday: 'saturday',
        },
      },
    });
    expect(updatedWithoutDate.ai.weeklyReflectionSchedule).toEqual({
      enabled: false,
      weekday: 'saturday',
      lastPromptedDate: '2026-05-10',
    });

    const clearedExplicitly = mergeSettingsWithBase(baseWithPrompted, {
      ai: {
        weeklyReflectionSchedule: {
          enabled: true,
          weekday: 'sunday',
          lastPromptedDate: null,
        },
      },
    });
    expect(clearedExplicitly.ai.weeklyReflectionSchedule?.lastPromptedDate).toBeNull();
  });

  it('clears general.exportPath, ai.baseUrl, and ai.model only when explicitly given empty strings', () => {
    const base = mergeSettingsWithBase(mergeSettings({}), {
      general: { exportPath: 'D:\\Exports' },
      ai: {
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      },
    });

    const preserved = mergeSettingsWithBase(base, {
      general: { exportPath: undefined },
      ai: { baseUrl: undefined, model: undefined },
    });
    expect(preserved.general.exportPath).toBe('D:\\Exports');
    expect(preserved.ai.baseUrl).toBe('https://api.deepseek.com/v1');
    expect(preserved.ai.model).toBe('deepseek-chat');

    const cleared = mergeSettingsWithBase(base, {
      general: { exportPath: '   ' },
      ai: { baseUrl: '', model: '   ' },
    });
    expect(cleared.general.exportPath).toBeUndefined();
    expect(cleared.ai.baseUrl).toBeUndefined();
    expect(cleared.ai.model).toBeUndefined();
  });

  it('PR1-2: never resurrects default OpenAI baseUrl after normalizeSettings or JSON/SQLite round-trip', () => {
    // Fresh DB & partial AI patches without explicit providerPreset/baseUrl keep OpenAI default.
    expect(mergeSettings(undefined).ai.baseUrl).toBe('https://api.openai.com/v1');
    expect(normalizeSettings({}).settings.ai.baseUrl).toBe('https://api.openai.com/v1');
    expect(mergeSettings({ ai: { replyLength: 'concise' } }).ai.baseUrl).toBe('https://api.openai.com/v1');

    // Switching to custom-openai-compatible with cleared baseUrl/model must survive normalize + JSON round-trip.
    const initial = normalizeSettings({}).settings;
    const customCleared = mergeSettingsWithBase(initial, {
      general: { exportPath: '' },
      ai: {
        providerPreset: 'custom-openai-compatible',
        baseUrl: '',
        model: '',
      },
    });
    expect(normalizeSettings(customCleared).settings.ai.baseUrl).toBeUndefined();
    const customJsonRoundTrip = JSON.parse(JSON.stringify(customCleared)) as AppSettingsPatch;
    const customRehydrated = normalizeSettings(customJsonRoundTrip).settings;
    expect(customRehydrated.ai.providerPreset).toBe('custom-openai-compatible');
    expect(customRehydrated.ai.baseUrl).toBeUndefined();
    expect(customRehydrated.ai.model).toBeUndefined();
    expect(customRehydrated.general.exportPath).toBeUndefined();

    // Manually clearing baseUrl while keeping providerPreset === 'openai' must also survive JSON/SQLite round-trip.
    const openaiCleared = mergeSettingsWithBase(initial, {
      ai: { baseUrl: '' },
    });
    expect(normalizeSettings(openaiCleared).settings.ai.baseUrl).toBeUndefined();
    const openaiJsonRoundTrip = JSON.parse(JSON.stringify(openaiCleared)) as AppSettingsPatch;
    const openaiRehydrated = normalizeSettings(openaiJsonRoundTrip).settings;
    expect(openaiRehydrated.ai.providerPreset).toBe('openai');
    expect(openaiRehydrated.ai.baseUrl).toBeUndefined();
  });
});
