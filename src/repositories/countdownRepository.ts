import type { Countdown } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface CountdownRepository {
  readAll: () => Promise<Countdown[]>;
  writeAll: (countdowns: Countdown[]) => Promise<Countdown[]>;
  findById: (countdownId: string) => Promise<Countdown | undefined>;
}

export const createCountdownRepository = (
  deps: { appRepo?: AppRepository } = {},
): CountdownRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readAll: async () => ((await appRepo.readCollection('countdowns')) ?? []).filter((c) => !c.deletedAt),
    writeAll: async (countdowns) => {
      await appRepo.writeCollection('countdowns', countdowns);
      return countdowns;
    },
    findById: async (countdownId) => {
      const countdowns = (await appRepo.readCollection('countdowns')) ?? [];
      return countdowns.find((countdown) => countdown.id === countdownId && !countdown.deletedAt);
    },
  };
};

export const countdownRepository = createCountdownRepository();
