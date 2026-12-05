import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  applyUserSettingsPathMetadata,
  normalizeSettings,
} from './settings';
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

describe('shared settings sync metadata', () => {
  it('normalizes legacy theme values while keeping valid soil accent in merged settings', () => {
    expect(normalizeSettings({ general: { theme: 'soil' } }).settings.general.theme).toBe('soil');
    expect(normalizeSettings({ general: { theme: 'dark' } }).settings.general.theme).toBe('emerald');
    expect(normalizeSettings({ general: { theme: 'auto' } }).settings.general.theme).toBe('emerald');
    expect(normalizeSettings({ general: { theme: 'system' } }).settings.general.theme).toBe('emerald');
  });

  it('keeps active accent values in user settings metadata', () => {
    const normalized = normalizeSettings({ general: { theme: 'sunset' } });

    expect(normalized.userSettings.general.theme).toBe('sunset');
  });

  it('keeps 4x6 appearance fields device-local in interface settings without polluting USER_SETTINGS_PATHS', async () => {
    const { USER_SETTINGS_PATHS } = await import('./settings');
    expect(USER_SETTINGS_PATHS).not.toContain('interface.colorModePref');
    expect(USER_SETTINGS_PATHS).not.toContain('interface.themeAccent');
    expect(USER_SETTINGS_PATHS).not.toContain('interface.themeTimeAuto');
    expect(USER_SETTINGS_PATHS).not.toContain('interface.uiZoomFactor');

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
    expect(normalized.userSettings.interface).toBeUndefined();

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

  it('normalizes user/device settings split with a full path metadata envelope', () => {
    const validation = createValidationResult();
    const normalized = normalizeSettings({
      general: {
        username: 'Sky',
        theme: 'light',
        exportPath: 'C:\\Exports',
      },
      sync: {
        serverBaseUrl: ' https://sync.example.com/api/ ',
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
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T09:00:00.000Z',
        },
        userSettingsPathOperations: {
          'general.username': 'upsert',
        },
      },
    });

    expect(normalized.userSettings.general.username).toBe('Sky');
    expect(normalized.userSettings.focus.defaultDuration).toBe(45);
    expect(normalized.deviceSettings.general.exportPath).toBe('C:\\Exports');
    expect(normalized.deviceSettings.sync.serverBaseUrl).toBe(
      'https://sync.example.com/api',
    );
    expect(normalized.deviceSettings.ai).toEqual({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      enableStreaming: true,
      allowWellnessWrites: true,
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
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathUpdatedAt['general.username']).toBe(
      '2026-03-23T09:00:00.000Z',
    );
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathUpdatedAt['focus.defaultDuration']).toBeNull();
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathOperations['general.username']).toBe(
      'upsert',
    );
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathOperations['focus.defaultDuration']).toBeNull();
  });

  it('normalizes focus display settings as syncable user settings', () => {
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

  it('tracks focus display settings as independent user settings paths', () => {
    const before = normalizeSettings({}).settings;
    const after = applyUserSettingsPathMetadata(before, {
      focus: {
        display: {
          clockMode: 'both',
          clockHourCycle: '12h',
          showClockSeconds: true,
          fontFamily: "'Georgia', 'Times New Roman', serif",
          timeSize: 'large',
        },
      },
    }, '2026-06-06T03:00:00.000Z');

    expect(after.focus.display).toEqual({
      clockMode: 'both',
      clockHourCycle: '12h',
      showClockSeconds: true,
      fontFamily: "'Georgia', 'Times New Roman', serif",
      timeSize: 'large',
    });
    expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.clockMode']).toBe(
      '2026-06-06T03:00:00.000Z',
    );
    expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.clockHourCycle']).toBe(
      '2026-06-06T03:00:00.000Z',
    );
    expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.showClockSeconds']).toBe(
      '2026-06-06T03:00:00.000Z',
    );
    expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.fontFamily']).toBe(
      '2026-06-06T03:00:00.000Z',
    );
    expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.timeSize']).toBe(
      '2026-06-06T03:00:00.000Z',
    );
    expect(after.syncMetadata?.userSettingsPathOperations?.['focus.display.clockMode']).toBe('upsert');
    expect(after.syncMetadata?.userSettingsPathOperations?.['focus.display.clockHourCycle']).toBe('upsert');
    expect(after.syncMetadata?.userSettingsPathOperations?.['focus.display.showClockSeconds']).toBe('upsert');
    expect(after.syncMetadata?.userSettingsPathOperations?.['focus.display.fontFamily']).toBe('upsert');
    expect(after.syncMetadata?.userSettingsPathOperations?.['focus.display.timeSize']).toBe('upsert');
  });

  it('updates metadata only for changed syncable user settings paths', () => {
    const before = normalizeSettings({
      general: {
        username: DEFAULT_USER_SETTINGS.general.username,
        theme: 'auto',
        exportPath: 'C:\\Exports',
      },
    }).settings;

    const afterUserChange = applyUserSettingsPathMetadata(
      before,
      {
        general: {
          username: 'Sky',
        },
      },
      '2026-03-23T10:00:00.000Z',
    );

    expect(afterUserChange.general.username).toBe('Sky');
    expect(afterUserChange.syncMetadata?.userSettingsPathUpdatedAt?.['general.username']).toBe(
      '2026-03-23T10:00:00.000Z',
    );
    expect(afterUserChange.syncMetadata?.userSettingsPathUpdatedAt?.['general.theme']).toBeNull();
    expect(afterUserChange.syncMetadata?.userSettingsPathOperations?.['general.username']).toBe(
      'upsert',
    );
    expect(afterUserChange.syncMetadata?.userSettingsPathOperations?.['general.theme']).toBeNull();

    const afterDeviceChange = applyUserSettingsPathMetadata(
      afterUserChange,
      {
        general: {
          exportPath: 'D:\\Exports',
        },
        sync: {
          serverBaseUrl: 'https://sync-2.example.com/api/',
        },
        interface: {
          closeAction: 'tray',
        },
      },
      '2026-03-23T11:00:00.000Z',
    );

    expect(afterDeviceChange.general.exportPath).toBe('D:\\Exports');
    expect(afterDeviceChange.sync?.serverBaseUrl).toBe(
      'https://sync-2.example.com/api',
    );
    expect(afterDeviceChange.interface.closeAction).toBe('tray');
    expect(afterDeviceChange.ai).toEqual({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: undefined,
      // 流式开关默认开启（真流式落地后设置语义成立）。
      enableStreaming: true,
      allowWellnessWrites: true,
      lastValidatedAt: null,
      lastValidation: null,
      weeklyReflectionSchedule: {
        enabled: false,
        weekday: 'sunday',
        lastPromptedDate: null,
      },
    });
    expect(afterDeviceChange.syncMetadata?.userSettingsPathUpdatedAt?.['general.username']).toBe(
      '2026-03-23T10:00:00.000Z',
    );
    expect(afterDeviceChange.syncMetadata?.userSettingsPathUpdatedAt?.['notifications.dailySummary.time']).toBeNull();
    expect(afterDeviceChange.syncMetadata?.userSettingsPathOperations?.['general.username']).toBe(
      'upsert',
    );
    expect(afterDeviceChange.syncMetadata?.userSettingsPathOperations?.['notifications.dailySummary.time']).toBeNull();
  });

  it('marks a previously deleted user settings path as an upsert after a local restore edit', () => {
    const before = normalizeSettings({
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T10:30:00.000Z',
        },
        userSettingsPathOperations: {
          'general.username': 'delete',
        },
      },
    }).settings;

    const afterRestore = applyUserSettingsPathMetadata(
      before,
      {
        general: {
          username: 'Sky',
        },
      },
      '2026-03-23T11:00:00.000Z',
    );

    expect(afterRestore.general.username).toBe('Sky');
    expect(afterRestore.syncMetadata?.userSettingsPathUpdatedAt?.['general.username']).toBe(
      '2026-03-23T11:00:00.000Z',
    );
    expect(afterRestore.syncMetadata?.userSettingsPathOperations?.['general.username']).toBe(
      'upsert',
    );
  });

  it('marks a local reset to the default user settings value as a delete tombstone', () => {
    const before = normalizeSettings({
      general: {
        username: 'Sky',
      },
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T10:30:00.000Z',
        },
        userSettingsPathOperations: {
          'general.username': 'upsert',
        },
      },
    }).settings;

    const afterReset = applyUserSettingsPathMetadata(
      before,
      {
        general: {
          username: DEFAULT_USER_SETTINGS.general.username,
        },
      },
      '2026-03-23T11:00:00.000Z',
    );

    expect(afterReset.general.username).toBe(DEFAULT_USER_SETTINGS.general.username);
    expect(afterReset.syncMetadata?.userSettingsPathUpdatedAt?.['general.username']).toBe(
      '2026-03-23T11:00:00.000Z',
    );
    expect(afterReset.syncMetadata?.userSettingsPathOperations?.['general.username']).toBe(
      'delete',
    );
  });

  it('keeps AI settings fully local and outside the user settings envelope', () => {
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

    const afterAiChange = applyUserSettingsPathMetadata(
      before,
      {
        ai: {
          providerPreset: 'deepseek',
          baseUrl: ' https://api.deepseek.com/ ',
          model: 'deepseek-chat',
          enableStreaming: false,
          allowWellnessWrites: false,
          lastValidatedAt: '2026-03-23T12:30:00.000Z',
          lastValidation: validation,
        },
      },
      '2026-03-23T13:00:00.000Z',
    );

    const normalized = normalizeSettings(afterAiChange);

    expect(normalized.deviceSettings.ai).toEqual({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      enableStreaming: false,
      allowWellnessWrites: false,
      lastValidatedAt: '2026-03-23T12:30:00.000Z',
      lastValidation: validation,
      weeklyReflectionSchedule: {
        enabled: false,
        weekday: 'sunday',
        lastPromptedDate: null,
      },
    });
    expect(normalized.userSettings).not.toHaveProperty('ai');
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathUpdatedAt['general.username']).toBeNull();
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathOperations['general.username']).toBeNull();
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
});
