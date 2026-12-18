import { describe, expect, it, vi } from 'vitest';
import { mergeSettings } from '../shared/settings';
import { createSettingsCommands } from './settings';
import type { AIConnectionValidationResult } from '../shared/ai/providerTypes';

const createValidationResult = (
  overrides: Partial<AIConnectionValidationResult> = {},
): AIConnectionValidationResult => ({
  ok: true,
  providerPreset: 'deepseek',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.deepseek.com',
  normalizedModel: 'deepseek-chat',
  surface: 'responses',
  readiness: 'green',
  capabilities: {
    structuredOutputs: true,
    toolCalling: true,
    streaming: true,
    multiTurn: true,
    chineseStable: true,
  },
  testedAt: '2026-04-17T10:00:00.000Z',
  latencyMs: 120,
  message: 'validated',
  error: null,
  secretVersion: 1,
  ...overrides,
});

describe('settings commands', () => {
  it('updates user settings without dropping device-local fields', async () => {
    const currentSettings = mergeSettings({
      general: {
        username: 'User',
        exportPath: 'C:\\Exports',
      },
      focus: {
        sounds: {
          enabled: true,
          volume: 30,
        },
      },
      interface: {
        closeAction: 'ask',
      },
    });

    const settingsRepo = {
      read: vi.fn(async () => currentSettings),
      write: vi.fn(async (settings) => settings),
    };

    const commands = createSettingsCommands({ settingsRepo });

    const result = await commands.updateUserSettings({
      general: {
        theme: 'sunset',
      },
      focus: {
        sounds: {
          enabled: false,
        },
      },
    });

    expect(settingsRepo.write).toHaveBeenCalledWith(
      expect.objectContaining({
        general: expect.objectContaining({
          username: 'User',
          theme: 'sunset',
          exportPath: 'C:\\Exports',
        }),
        focus: expect.objectContaining({
          sounds: expect.objectContaining({
            enabled: false,
            volume: 30,
          }),
        }),
        interface: expect.objectContaining({
          closeAction: 'ask',
        }),
      }),
    );
    expect(result.userSettings.general.theme).toBe('sunset');
    expect(result.deviceSettings.general.exportPath).toBe('C:\\Exports');
  });

  it('updates device settings without mutating user settings values', async () => {
    const currentSettings = mergeSettings({
      general: {
        username: 'Sky',
        theme: 'sunrise',
        exportPath: 'C:\\Exports',
      },
      focus: {
        defaultDuration: 45,
        sounds: {
          enabled: true,
          volume: 30,
        },
      },
      interface: {
        closeAction: 'ask',
      },
    });

    const settingsRepo = {
      read: vi.fn(async () => currentSettings),
      write: vi.fn(async (settings) => settings),
    };

    const commands = createSettingsCommands({ settingsRepo });

    const result = await commands.updateDeviceSettings({
      general: {
        exportPath: 'D:\\Exports',
      },
      interface: {
        closeAction: 'tray',
      },
    });

    expect(settingsRepo.write).toHaveBeenCalledWith(
      expect.objectContaining({
        general: expect.objectContaining({
          username: 'Sky',
          theme: 'sunrise',
          exportPath: 'D:\\Exports',
        }),
        focus: expect.objectContaining({
          defaultDuration: 45,
          sounds: expect.objectContaining({
            enabled: true,
            volume: 30,
          }),
        }),
        interface: expect.objectContaining({
          closeAction: 'tray',
        }),
      }),
    );
    expect(result.userSettings.general.username).toBe('Sky');
    expect(result.deviceSettings.general.exportPath).toBe('D:\\Exports');
    expect(result.settings.interface.closeAction).toBe('tray');
  });

  it('treats AI settings as device-local fields', async () => {
    const currentSettings = mergeSettings({
      general: {
        username: 'Sky',
      },
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        allowWellnessWrites: true,
        lastValidatedAt: null,
        lastValidation: null,
      },
    });

    const settingsRepo = {
      read: vi.fn(async () => currentSettings),
      write: vi.fn(async (settings) => settings),
    };

    const commands = createSettingsCommands({ settingsRepo });

    const result = await commands.updateDeviceSettings({
      ai: {
        providerPreset: 'deepseek',
        baseUrl: ' https://api.deepseek.com/ ',
        model: 'deepseek-chat',
        enableStreaming: true,
        allowWellnessWrites: false,
        lastValidatedAt: '2026-04-17T10:00:00.000Z',
        lastValidation: createValidationResult(),
      },
    });

    expect(settingsRepo.write).toHaveBeenCalledWith(
      expect.objectContaining({
        ai: expect.objectContaining({
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com',
          model: 'deepseek-chat',
          enableStreaming: true,
          allowWellnessWrites: false,
          lastValidatedAt: '2026-04-17T10:00:00.000Z',
          lastValidation: expect.objectContaining(createValidationResult()),
        }),
      }),
    );
    expect(result.deviceSettings.ai).toEqual(expect.objectContaining({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      enableStreaming: true,
      allowWellnessWrites: false,
      lastValidatedAt: '2026-04-17T10:00:00.000Z',
      lastValidation: expect.objectContaining(createValidationResult()),
    }));
    expect(result.userSettings).not.toHaveProperty('ai');
  });

  it('serializes concurrent settings updates so neither patch overwrites the other', async () => {
    let persisted = mergeSettings({
      general: {
        username: 'Sky',
        theme: 'emerald',
        exportPath: 'C:\\Old',
      },
      schedule: {
        dayStartHour: 0,
      },
    });

    const settingsRepo = {
      read: vi.fn(async () => {
        const snapshot = persisted;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return snapshot;
      }),
      write: vi.fn(async (next) => {
        persisted = next;
        return next;
      }),
    };

    const commands = createSettingsCommands({ settingsRepo });

    await Promise.all([
      commands.updateUserSettings({ schedule: { dayStartHour: 3 } }),
      commands.updateDeviceSettings({ general: { exportPath: 'D:\\New' } }),
    ]);

    expect(persisted.schedule.dayStartHour).toBe(3);
    expect(persisted.general.exportPath).toBe('D:\\New');
  });
});
