import {
  mergeSettingsWithBase,
  normalizeSettings,
} from '../shared/settings';
import type {
  AppSettings,
  AppSettingsPatch,
  DeviceSettings,
  NormalizedSettings,
  UserSettings,
} from '../types';
import {
  settingsRepository,
  type SettingsRepository,
} from '../repositories/settingsRepository';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { enqueueCollectionOp } from '../utils/commandQueue';

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export interface SettingsCommands {
  saveSettings: (settings: AppSettingsPatch) => Promise<NormalizedSettings>;
  updateUserSettings: (settings: DeepPartial<UserSettings>) => Promise<NormalizedSettings>;
  updateDeviceSettings: (settings: DeepPartial<DeviceSettings>) => Promise<NormalizedSettings>;
}

const toUserSettingsPatch = (settings: DeepPartial<UserSettings>): AppSettingsPatch => ({
  ...(settings.general ? { general: { ...settings.general } } : {}),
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
        },
      }
    : {}),
});

const toDeviceSettingsPatch = (settings: DeepPartial<DeviceSettings>): AppSettingsPatch => ({
  ...(settings.general ? { general: { ...settings.general } } : {}),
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

export const createSettingsCommands = (
  deps: { settingsRepo?: SettingsRepository } = {},
): SettingsCommands => {
  const settingsRepo = deps.settingsRepo ?? settingsRepository;

  const saveSettings = (
    settings: AppSettingsPatch,
  ): Promise<NormalizedSettings> => enqueueCollectionOp('settings', async () => {
    invalidateRawDbSnapshot();
    const currentSettings = await settingsRepo.read();
    const nextSettings = mergeSettingsWithBase(currentSettings, settings);
    const savedSettings = await settingsRepo.write(nextSettings);
    invalidateRawDbSnapshot();
    return normalizeSettings(savedSettings);
  });

  return {
    saveSettings,
    updateUserSettings: async (settings) => saveSettings(toUserSettingsPatch(settings)),
    updateDeviceSettings: async (settings) => saveSettings(toDeviceSettingsPatch(settings)),
  };
};

const defaultSettingsCommands = createSettingsCommands();

export const saveSettings = defaultSettingsCommands.saveSettings;
export const updateUserSettings = defaultSettingsCommands.updateUserSettings;
export const updateDeviceSettings = defaultSettingsCommands.updateDeviceSettings;
