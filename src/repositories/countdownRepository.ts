import type { Countdown } from '../types';
import { isActiveSyncEntity } from '../utils/syncFilters';
import { appRepository, type AppRepository } from './appRepository';

import type { DBUpdateOptions } from '../types/electronApi';

export interface CountdownRepository {
  readAll: () => Promise<Countdown[]>;
  readAllRaw: () => Promise<Countdown[]>;
  writeAll: (countdowns: Countdown[], options?: DBUpdateOptions) => Promise<Countdown[]>;
  findById: (countdownId: string) => Promise<Countdown | undefined>;
}

export const createCountdownRepository = (
  deps: { appRepo?: AppRepository } = {},
): CountdownRepository => {
  const appRepo = deps.appRepo ?? appRepository;
  const readAllRaw = async (): Promise<Countdown[]> =>
    (await appRepo.readCollection('countdowns')) ?? [];

  return {
    readAll: async () => (await readAllRaw()).filter(isActiveSyncEntity),
    readAllRaw,
    writeAll: async (countdowns, options) => {
      await (options !== undefined
        ? appRepo.writeCollection('countdowns', countdowns, options)
        : appRepo.writeCollection('countdowns', countdowns));
      return countdowns;
    },
    findById: async (countdownId) => {
      const countdowns = await readAllRaw();
      return countdowns.find(
        (countdown) => countdown.id === countdownId && isActiveSyncEntity(countdown),
      );
    },
  };
};

export const countdownRepository = createCountdownRepository();
