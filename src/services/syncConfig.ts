import { settingsRepository, type SettingsRepository } from '../repositories/settingsRepository';

export interface SyncServerConfig {
  serverBaseUrl: string | null;
}

export const createSyncConfigService = (
  deps: { settingsRepo?: SettingsRepository } = {},
) => {
  const settingsRepo = deps.settingsRepo ?? settingsRepository;

  return {
    readServerConfig: async (): Promise<SyncServerConfig> => {
      const settings = await settingsRepo.read();

      return {
        serverBaseUrl: settings.sync.serverBaseUrl ?? null,
      };
    },
  };
};

export const syncConfigService = createSyncConfigService();
