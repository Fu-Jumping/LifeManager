import { DEFAULT_SETTINGS, normalizeSettings } from '../shared/settings';
import type { AppSettings, DBData } from '../types';

export const readSettingsSnapshot = async (): Promise<AppSettings> => {
  if (!window.electronAPI?.dbRead) {
    return DEFAULT_SETTINGS;
  }

  const data = (await window.electronAPI.dbRead()) as Partial<DBData> | undefined;
  return normalizeSettings(data?.settings).settings;
};
