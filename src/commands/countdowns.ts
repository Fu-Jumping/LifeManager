import { v4 as uuidv4 } from 'uuid';
import type { Countdown } from '../types';
import {
  countdownRepository,
  type CountdownRepository,
} from '../repositories/countdownRepository';

export type CountdownSaveInput = Omit<Countdown, 'id' | 'createdAt'> & {
  id?: string;
  createdAt?: string;
};

export interface SaveCountdownResult {
  countdown: Countdown;
  countdowns: Countdown[];
  created: boolean;
}

export interface DeleteCountdownResult {
  changed: boolean;
  countdown?: Countdown;
  countdowns: Countdown[];
}

export interface CountdownCommands {
  saveCountdown: (input: CountdownSaveInput, nowIso?: string) => Promise<SaveCountdownResult>;
  createCountdown: (
    input: Omit<CountdownSaveInput, 'id' | 'createdAt'>,
    nowIso?: string,
  ) => Promise<SaveCountdownResult>;
  deleteCountdown: (countdownId: string) => Promise<DeleteCountdownResult>;
}

export const createCountdownCommands = (
  deps: { countdownRepo?: CountdownRepository } = {},
): CountdownCommands => {
  const repository = deps.countdownRepo ?? countdownRepository;

  return {
    saveCountdown: async (input, nowIso = new Date().toISOString()) => {
      const countdowns = await repository.readAll();
      const existingCountdown = input.id
        ? countdowns.find((countdown) => countdown.id === input.id)
        : undefined;
      const normalizedCountdown: Countdown = {
        ...(existingCountdown ?? {}),
        ...input,
        id: existingCountdown?.id ?? input.id ?? uuidv4(),
        createdAt: existingCountdown?.createdAt ?? input.createdAt ?? nowIso,
      };
      const nextCountdowns = existingCountdown
        ? countdowns.map((countdown) => (
          countdown.id === normalizedCountdown.id ? normalizedCountdown : countdown
        ))
        : [...countdowns, normalizedCountdown];

      await repository.writeAll(nextCountdowns);

      return {
        countdown: normalizedCountdown,
        countdowns: nextCountdowns,
        created: !existingCountdown,
      };
    },
    createCountdown: async (input, nowIso) => {
      const result = await createCountdownCommands({ countdownRepo: repository }).saveCountdown(
        input,
        nowIso,
      );
      return result;
    },
    deleteCountdown: async (countdownId) => {
      const countdowns = await repository.readAll();
      const countdown = countdowns.find((item) => item.id === countdownId);
      if (!countdown) {
        return { changed: false, countdowns };
      }

      const nextCountdowns = countdowns.filter((item) => item.id !== countdownId);
      await repository.writeAll(nextCountdowns);

      return {
        changed: true,
        countdown,
        countdowns: nextCountdowns,
      };
    },
  };
};

const defaultCountdownCommands = createCountdownCommands();

export const saveCountdown = defaultCountdownCommands.saveCountdown;
export const createCountdown = defaultCountdownCommands.createCountdown;
export const deleteCountdown = defaultCountdownCommands.deleteCountdown;
