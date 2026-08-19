import { DEFAULT_SETTINGS, normalizeSettings } from '../shared/settings';
import type { AppSettings } from '../types';
import { readRawDbSnapshot } from './dbSnapshot';

export const readSettingsSnapshot = async (): Promise<AppSettings> => {
  const data = await readRawDbSnapshot();
  if (!data) {
    return DEFAULT_SETTINGS;
  }

  return normalizeSettings(data.settings).settings;
};
