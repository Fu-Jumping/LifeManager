import { appRepository, type AppRepository } from './appRepository';
import type { AIMemoryCard } from '../types/ai';

export interface AIMemoryRepository {
  readAll: () => Promise<AIMemoryCard[]>;
  writeAll: (cards: AIMemoryCard[]) => Promise<AIMemoryCard[]>;
}

export const createAIMemoryRepository = (
  deps: { appRepo?: AppRepository } = {},
): AIMemoryRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readAll: async () => (await appRepo.readCollection('aiMemoryCards')) ?? [],
    writeAll: async (cards) => {
      await appRepo.writeCollection('aiMemoryCards', cards);
      return cards;
    },
  };
};

export const aiMemoryRepository = createAIMemoryRepository();
