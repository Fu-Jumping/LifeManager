import type { ReflectionLetter } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface ReflectionLetterRepository {
  readAll: () => Promise<ReflectionLetter[]>;
  writeAll: (letters: ReflectionLetter[]) => Promise<ReflectionLetter[]>;
}

export const createReflectionLetterRepository = (
  deps: { appRepo?: AppRepository } = {},
): ReflectionLetterRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readAll: async () => (await appRepo.readCollection('reflectionLetters')) ?? [],
    writeAll: async (letters) => {
      await appRepo.writeCollection('reflectionLetters', letters);
      return letters;
    },
  };
};

export const reflectionLetterRepository = createReflectionLetterRepository();
