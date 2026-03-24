import { normalizeSettings } from '../shared/settings';
import type { AppSettings, DBData } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface SettingsRepository {
  read: () => Promise<AppSettings>;
  write: (settings: AppSettings) => Promise<AppSettings>;
}

export const createSettingsRepository = (
  deps: { appRepo?: AppRepository } = {},
): SettingsRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    read: async () => normalizeSettings(await appRepo.readCollection('settings')).settings,
    write: async (settings) => {
      const snapshot = await appRepo.writeCollection('settings', settings as DBData['settings']);
      return normalizeSettings(snapshot.settings).settings;
    },
  };
};

export const settingsRepository = createSettingsRepository();
