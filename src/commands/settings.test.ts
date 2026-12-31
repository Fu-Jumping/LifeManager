import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeSettings, mergeSettingsPatch, normalizeSettings } from '../shared/settings';
import { createSettingsCommands } from './settings';
import { resetRawDbSnapshotForTests } from '../services/dbSnapshot';
import type { AppSettings, AppSettingsPatch } from '../types';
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

  describe('real desktop window.electronAPI.dbUpdate path (PR1-1 & PR1-2)', () => {
    const originalElectronAPI = (window as { electronAPI?: Window['electronAPI'] }).electronAPI;

    afterEach(() => {
      resetRawDbSnapshotForTests();
      if (originalElectronAPI === undefined) {
        delete (window as { electronAPI?: Window['electronAPI'] }).electronAPI;
      } else {
        (window as { electronAPI?: Window['electronAPI'] }).electronAPI = originalElectronAPI;
      }
      vi.restoreAllMocks();
    });

    it('emits explicit empty-string clears for exportPath, ai.baseUrl, and ai.model and persists across SQLite JSON round-trip', async () => {
      let storedSettingsJson = JSON.stringify(
        mergeSettings({
          general: { username: '小满', exportPath: 'D:\\Exports' },
          ai: {
            providerPreset: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4.1-mini',
          },
        }),
      );

      const dbRead = vi.fn(async () => ({
        settings: mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch),
      }));
      const dbUpdate = vi.fn(async (key: string, value: unknown) => {
        if (key === 'settings') {
          const current = mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch);
          const next = normalizeSettings(
            mergeSettingsPatch(current, value as AppSettingsPatch),
          ).settings;
          storedSettingsJson = JSON.stringify(next);
        }
        return {
          settings: mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch),
        };
      });

      (window as { electronAPI?: unknown }).electronAPI = {
        dbRead,
        dbUpdate,
      };
      resetRawDbSnapshotForTests();

      const commands = createSettingsCommands();

      // 1. Clear general.exportPath ("恢复默认")
      const afterClearExport = await commands.saveSettings({ general: { exportPath: '' } });
      expect(dbUpdate).toHaveBeenLastCalledWith('settings', { general: { exportPath: '' } });
      expect(afterClearExport.settings.general.exportPath).toBeUndefined();
      expect(mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch).general.exportPath).toBeUndefined();

      // 2. Clear ai.model and ai.baseUrl on openai preset
      const afterClearAi = await commands.saveSettings({ ai: { baseUrl: '', model: '   ' } });
      expect(dbUpdate).toHaveBeenLastCalledWith('settings', { ai: { baseUrl: '', model: '' } });
      expect(afterClearAi.settings.ai.baseUrl).toBeUndefined();
      expect(afterClearAi.settings.ai.model).toBeUndefined();
      const afterAiReload = mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch);
      expect(afterAiReload.ai.baseUrl).toBeUndefined();
      expect(afterAiReload.ai.model).toBeUndefined();

      // 3. Switch to custom-openai-compatible (empty baseUrl + model) from populated state
      await commands.saveSettings({
        ai: { providerPreset: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
      });
      const afterSwitchCustom = await commands.saveSettings({
        ai: {
          providerPreset: 'custom-openai-compatible',
          baseUrl: '',
          model: '',
          lastValidatedAt: null,
          lastValidation: null,
        },
      });
      expect(dbUpdate).toHaveBeenLastCalledWith('settings', {
        ai: {
          providerPreset: 'custom-openai-compatible',
          baseUrl: '',
          model: '',
          lastValidatedAt: null,
          lastValidation: null,
        },
      });
      expect(afterSwitchCustom.settings.ai.providerPreset).toBe('custom-openai-compatible');
      expect(afterSwitchCustom.settings.ai.baseUrl).toBeUndefined();
      expect(afterSwitchCustom.settings.ai.model).toBeUndefined();
      const reloadedCustom = mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch);
      expect(reloadedCustom.ai.baseUrl).toBeUndefined();
      expect(reloadedCustom.ai.model).toBeUndefined();

      // 4. Full-settings snapshot diff path also emits '' when clearing clearable string keys
      await commands.saveSettings({
        general: { exportPath: 'E:\\Backup' },
        ai: { providerPreset: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1' },
      });
      const currentFull = mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch);
      const clearedFull: AppSettings = {
        ...currentFull,
        general: { ...currentFull.general, exportPath: '' },
        ai: { ...currentFull.ai, baseUrl: '', model: '' },
      };
      const afterFullDiff = await commands.saveSettings(clearedFull);
      expect(dbUpdate).toHaveBeenLastCalledWith('settings', {
        general: { exportPath: '' },
        ai: { baseUrl: '', model: '' },
      });
      expect(afterFullDiff.settings.general.exportPath).toBeUndefined();
      expect(afterFullDiff.settings.ai.baseUrl).toBeUndefined();
      expect(afterFullDiff.settings.ai.model).toBeUndefined();
    });

    it('persists all 5 AI permission and search switches on partial and full-settings saves (AI-001)', async () => {
      let storedSettingsJson = JSON.stringify(
        mergeSettings({
          general: { username: '小满' },
          ai: {
            providerPreset: 'openai',
            autoLowRiskWrites: true,
            allowLocalRecordsRead: true,
            notesReadOnly: false,
            outboundPolicy: 'query-only',
            enableWebSearch: false,
          },
        }),
      );

      const dbRead = vi.fn(async () => ({
        settings: mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch),
      }));
      const dbUpdate = vi.fn(async (key: string, value: unknown) => {
        if (key === 'settings') {
          const current = mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch);
          const next = normalizeSettings(
            mergeSettingsPatch(current, value as AppSettingsPatch),
          ).settings;
          storedSettingsJson = JSON.stringify(next);
        }
        return {
          settings: mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch),
        };
      });

      (window as { electronAPI?: unknown }).electronAPI = {
        dbRead,
        dbUpdate,
      };
      resetRawDbSnapshotForTests();

      const commands = createSettingsCommands();

      const partialSaved = await commands.saveSettings({
        ai: {
          autoLowRiskWrites: false,
          allowLocalRecordsRead: false,
          notesReadOnly: true,
          outboundPolicy: 'local-only',
          enableWebSearch: true,
        },
      });
      expect(dbUpdate).toHaveBeenLastCalledWith('settings', {
        ai: {
          autoLowRiskWrites: false,
          allowLocalRecordsRead: false,
          notesReadOnly: true,
          outboundPolicy: 'local-only',
          enableWebSearch: true,
        },
      });
      expect(partialSaved.settings.ai).toMatchObject({
        autoLowRiskWrites: false,
        allowLocalRecordsRead: false,
        notesReadOnly: true,
        outboundPolicy: 'local-only',
        enableWebSearch: true,
      });

      const reloaded = mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch);
      expect(reloaded.ai).toMatchObject({
        autoLowRiskWrites: false,
        allowLocalRecordsRead: false,
        notesReadOnly: true,
        outboundPolicy: 'local-only',
        enableWebSearch: true,
      });

      const fullDiffPayload: AppSettings = {
        ...reloaded,
        ai: {
          ...reloaded.ai,
          autoLowRiskWrites: true,
          allowLocalRecordsRead: true,
          notesReadOnly: false,
          outboundPolicy: 'confirm-local',
          enableWebSearch: false,
        },
      };
      const fullSaved = await commands.saveSettings(fullDiffPayload);
      expect(dbUpdate).toHaveBeenLastCalledWith('settings', {
        ai: {
          autoLowRiskWrites: true,
          allowLocalRecordsRead: true,
          notesReadOnly: false,
          outboundPolicy: 'confirm-local',
          enableWebSearch: false,
        },
      });
      expect(fullSaved.settings.ai).toMatchObject({
        autoLowRiskWrites: true,
        allowLocalRecordsRead: true,
        notesReadOnly: false,
        outboundPolicy: 'confirm-local',
        enableWebSearch: false,
      });
    });

    it('emits explicit empty-string clear for general.avatar and replaces general.greetings across SQLite JSON round-trip', async () => {
      let storedSettingsJson = JSON.stringify(
        mergeSettings({
          general: {
            username: '小满',
            avatar: 'data:image/png;base64,custom-avatar',
            greetings: { morning: '自定义早安' },
          },
        }),
      );

      const dbRead = vi.fn(async () => ({
        settings: mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch),
      }));
      const dbUpdate = vi.fn(async (key: string, value: unknown) => {
        if (key === 'settings') {
          const current = mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch);
          const next = normalizeSettings(
            mergeSettingsPatch(current, value as AppSettingsPatch),
          ).settings;
          storedSettingsJson = JSON.stringify(next);
        }
        return {
          settings: mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch),
        };
      });

      (window as { electronAPI?: unknown }).electronAPI = {
        dbRead,
        dbUpdate,
      };
      resetRawDbSnapshotForTests();

      const commands = createSettingsCommands();

      // Partial patch with avatar: '' and greetings: {} clears both persisted fields
      const clearedPartial = await commands.saveSettings({
        general: { avatar: '', greetings: {} },
      });
      expect(dbUpdate).toHaveBeenLastCalledWith('settings', {
        general: { avatar: '', greetings: {} },
      });
      expect(clearedPartial.settings.general.avatar).toBeUndefined();
      expect(clearedPartial.settings.general.greetings).toEqual({});
      const reloadedPartial = mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch);
      expect(reloadedPartial.general.avatar).toBeUndefined();
      expect(reloadedPartial.general.greetings).toEqual({});

      // Full-settings diff path also emits avatar: '' when resetting from populated avatar to undefined
      await commands.saveSettings({
        general: { avatar: 'data:image/png;base64,second-avatar' },
      });
      const currentFull = mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch);
      const resetFull: AppSettings = {
        ...currentFull,
        general: { ...currentFull.general, avatar: undefined },
      };
      const clearedFull = await commands.saveSettings(resetFull);
      expect(dbUpdate).toHaveBeenLastCalledWith('settings', {
        general: { avatar: '' },
      });
      expect(clearedFull.settings.general.avatar).toBeUndefined();
      expect(mergeSettings(JSON.parse(storedSettingsJson) as AppSettingsPatch).general.avatar).toBeUndefined();
    });
  });
});
