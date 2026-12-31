import type { ReflectionLetter } from '../types';
import { appRepository, type AppRepository } from './appRepository';

import type { DBUpdateOptions } from '../types/electronApi';

export interface ReflectionLetterRepository {
  readAll: () => Promise<ReflectionLetter[]>;
  writeAll: (letters: ReflectionLetter[], options?: DBUpdateOptions) => Promise<ReflectionLetter[]>;
}

export const createReflectionLetterRepository = (
  deps: { appRepo?: AppRepository } = {},
): ReflectionLetterRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readAll: async () => (await appRepo.readCollection('reflectionLetters')) ?? [],
    writeAll: async (letters, options) => {
      await (options !== undefined
        ? appRepo.writeCollection('reflectionLetters', letters, options)
        : appRepo.writeCollection('reflectionLetters', letters));
      return letters;
    },
  };
};

export const reflectionLetterRepository = createReflectionLetterRepository();
