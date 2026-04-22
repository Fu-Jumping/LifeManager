// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createAIMemoryRepository } from './aiMemoryRepository';
import type { AIMemoryCard } from '../types/ai';

describe('aiMemoryRepository', () => {
  it('returns an empty array when aiMemoryCards are absent from the snapshot', async () => {
    const repository = createAIMemoryRepository({
      appRepo: {
        readSnapshot: vi.fn(),
        readCollection: vi.fn(async () => undefined),
        writeCollection: vi.fn(),
        replaceSnapshot: vi.fn(),
        applySyncRecords: vi.fn(),
        updateCollection: vi.fn(),
      } as any,
    });

    await expect(repository.readAll()).resolves.toEqual([]);
  });

  it('writes aiMemoryCards through the app repository boundary', async () => {
    const writeCollection = vi.fn(async () => ({
      aiMemoryCards: [],
    }));
    const repository = createAIMemoryRepository({
      appRepo: {
        readSnapshot: vi.fn(),
        readCollection: vi.fn(async () => []),
        writeCollection,
        replaceSnapshot: vi.fn(),
        applySyncRecords: vi.fn(),
        updateCollection: vi.fn(),
      } as any,
    });
    const cards: AIMemoryCard[] = [
      {
        id: 'memory-1',
        kind: 'stable_constraint',
        status: 'active',
        title: 'No heavy work at night',
        summary: 'Avoid cognitively heavy work after 23:00.',
        confidence: 0.9,
        riskLevel: 'low',
        sourceRefs: [],
        createdAt: '2026-04-18T09:00:00.000Z',
        updatedAt: '2026-04-18T09:00:00.000Z',
        deletedAt: null,
        lastConfirmedAt: '2026-04-18T09:00:00.000Z',
        lastUsedAt: null,
      },
    ];

    await repository.writeAll(cards);

    expect(writeCollection).toHaveBeenCalledWith('aiMemoryCards', cards);
  });
});
