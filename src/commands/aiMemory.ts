import { v4 as uuidv4 } from 'uuid';
import {
  aiMemoryRepository,
  type AIMemoryRepository,
} from '../repositories/aiMemoryRepository';
import {
  normalizeAIMemoryCardUpdatePatch,
  normalizeAIMemoryDraft,
} from '../shared/ai/schemas';
import type {
  AIMemoryCard,
  AIMemoryCardUpdatePatch,
  AIMemoryDraft,
} from '../types/ai';

export interface AIMemoryCommands {
  confirmMemoryDraft: (draft: AIMemoryDraft, nowIso?: string) => Promise<AIMemoryCard>;
  saveMemoryDraftAsPending: (draft: AIMemoryDraft, nowIso?: string) => Promise<AIMemoryCard>;
  updateMemoryCard: (
    id: string,
    patch: AIMemoryCardUpdatePatch,
    nowIso?: string,
  ) => Promise<AIMemoryCard>;
  activateMemoryCard: (id: string, nowIso?: string) => Promise<AIMemoryCard>;
  archiveMemoryCard: (id: string, nowIso?: string) => Promise<AIMemoryCard>;
  deleteMemoryCard: (id: string, nowIso?: string) => Promise<AIMemoryCard>;
  touchMemoryCardUsage: (id: string, nowIso?: string) => Promise<AIMemoryCard>;
}

const sortCards = (cards: AIMemoryCard[]): AIMemoryCard[] =>
  [...cards].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

const ensureExistingCard = (
  cards: AIMemoryCard[],
  id: string,
): AIMemoryCard => {
  const card = cards.find((item) => item.id === id && !item.deletedAt);
  if (!card) {
    throw new Error('Memory card not found');
  }

  return card;
};

const createCardFromDraft = (
  draft: AIMemoryDraft,
  status: AIMemoryCard['status'],
  id: string,
  nowIso: string,
): AIMemoryCard => ({
  ...draft,
  id,
  status,
  createdAt: nowIso,
  updatedAt: nowIso,
  deletedAt: null,
  lastConfirmedAt: status === 'active' ? nowIso : null,
  lastUsedAt: null,
});

export const createAIMemoryCommands = (
  deps: {
    repository?: AIMemoryRepository;
    createId?: () => string;
  } = {},
): AIMemoryCommands => {
  const repository = deps.repository ?? aiMemoryRepository;
  const createId = deps.createId ?? uuidv4;

  return {
    confirmMemoryDraft: async (draft, nowIso = new Date().toISOString()) => {
      const normalizedDraft = normalizeAIMemoryDraft(draft);
      if (!normalizedDraft) {
        throw new Error('Invalid memory draft');
      }
      const cards = await repository.readAll();
      const nextCard = createCardFromDraft(normalizedDraft, 'active', createId(), nowIso);
      await repository.writeAll(sortCards([...cards, nextCard]));
      return nextCard;
    },
    saveMemoryDraftAsPending: async (draft, nowIso = new Date().toISOString()) => {
      const normalizedDraft = normalizeAIMemoryDraft(draft);
      if (!normalizedDraft) {
        throw new Error('Invalid memory draft');
      }
      const cards = await repository.readAll();
      const nextCard = createCardFromDraft(normalizedDraft, 'pending', createId(), nowIso);
      await repository.writeAll(sortCards([...cards, nextCard]));
      return nextCard;
    },
    updateMemoryCard: async (id, patch, nowIso = new Date().toISOString()) => {
      const rawPatchKeys = Object.keys((patch ?? {}) as Record<string, unknown>);
      if (rawPatchKeys.some((key) => key !== 'title' && key !== 'summary')) {
        throw new Error('Only title and summary can be updated');
      }
      const normalizedPatch = normalizeAIMemoryCardUpdatePatch(patch);
      if (!normalizedPatch) {
        throw new Error('Invalid memory update patch');
      }

      const cards = await repository.readAll();
      const current = ensureExistingCard(cards, id);
      const nextCard: AIMemoryCard = {
        ...current,
        ...normalizedPatch,
        updatedAt: nowIso,
      };
      await repository.writeAll(sortCards(cards.map((card) => (card.id === id ? nextCard : card))));
      return nextCard;
    },
    activateMemoryCard: async (id, nowIso = new Date().toISOString()) => {
      const cards = await repository.readAll();
      const current = ensureExistingCard(cards, id);
      const nextCard: AIMemoryCard = {
        ...current,
        status: 'active',
        updatedAt: nowIso,
        lastConfirmedAt: nowIso,
      };
      await repository.writeAll(sortCards(cards.map((card) => (card.id === id ? nextCard : card))));
      return nextCard;
    },
    archiveMemoryCard: async (id, nowIso = new Date().toISOString()) => {
      const cards = await repository.readAll();
      const current = ensureExistingCard(cards, id);
      const nextCard: AIMemoryCard = {
        ...current,
        status: 'archived',
        updatedAt: nowIso,
      };
      await repository.writeAll(sortCards(cards.map((card) => (card.id === id ? nextCard : card))));
      return nextCard;
    },
    deleteMemoryCard: async (id, nowIso = new Date().toISOString()) => {
      const cards = await repository.readAll();
      const current = ensureExistingCard(cards, id);
      const nextCard: AIMemoryCard = {
        ...current,
        updatedAt: nowIso,
        deletedAt: nowIso,
      };
      await repository.writeAll(sortCards(cards.map((card) => (card.id === id ? nextCard : card))));
      return nextCard;
    },
    touchMemoryCardUsage: async (id, nowIso = new Date().toISOString()) => {
      const cards = await repository.readAll();
      const current = ensureExistingCard(cards, id);
      const nextCard: AIMemoryCard = {
        ...current,
        updatedAt: nowIso,
        lastUsedAt: nowIso,
      };
      await repository.writeAll(sortCards(cards.map((card) => (card.id === id ? nextCard : card))));
      return nextCard;
    },
  };
};

const defaultAIMemoryCommands = createAIMemoryCommands();

export const confirmMemoryDraft = defaultAIMemoryCommands.confirmMemoryDraft;
export const saveMemoryDraftAsPending = defaultAIMemoryCommands.saveMemoryDraftAsPending;
export const updateMemoryCard = defaultAIMemoryCommands.updateMemoryCard;
export const activateMemoryCard = defaultAIMemoryCommands.activateMemoryCard;
export const archiveMemoryCard = defaultAIMemoryCommands.archiveMemoryCard;
export const deleteMemoryCard = defaultAIMemoryCommands.deleteMemoryCard;
export const touchMemoryCardUsage = defaultAIMemoryCommands.touchMemoryCardUsage;
