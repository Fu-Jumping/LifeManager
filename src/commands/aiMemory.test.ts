import { describe, expect, it, vi } from 'vitest';
import { createAIMemoryCommands } from './aiMemory';
import type { AIMemoryCard } from '../types/ai';

describe('aiMemory commands', () => {
  const validSourceRef = {
    sourceType: 'weeklyReview' as const,
    sourceId: 'review-1',
    label: '2026-04-08 ~ 2026-04-14 weekly review',
  };

  it('stores a reviewed memory draft as an active memory card', async () => {
    const existingCards: AIMemoryCard[] = [];
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => existingCards),
        writeAll,
      },
      createId: () => 'memory-active-1',
    });

    const result = await commands.confirmMemoryDraft(
      {
        kind: 'effective_method',
        title: 'Plan first, then execute',
        summary: 'Execution quality improves when the task is broken down first.',
        confidence: 0.78,
        riskLevel: 'low',
        sourceRefs: [
          {
            sourceType: 'weeklyReview',
            sourceId: 'review-1',
            label: '2026-04-08 ~ 2026-04-14 weekly review',
          },
        ],
      },
      '2026-04-18T10:00:00.000Z',
    );

    expect(result).toMatchObject({
      id: 'memory-active-1',
      status: 'active',
      title: 'Plan first, then execute',
      lastConfirmedAt: '2026-04-18T10:00:00.000Z',
    });
    expect(writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'memory-active-1',
        status: 'active',
      }),
    ]);
  });

  it('stores an AI memory draft as pending without promoting it to active', async () => {
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => []),
        writeAll,
      },
      createId: () => 'memory-pending-1',
    });

    const result = await commands.saveMemoryDraftAsPending(
      {
        kind: 'routine',
        title: 'Weekly planning on Monday afternoon',
        summary: 'The user tends to arrange the week on Monday afternoon.',
        confidence: 0.64,
        riskLevel: 'medium',
        sourceRefs: [
          {
            sourceType: 'weeklyReview',
            sourceId: 'review-1',
            label: '2026-04-08 ~ 2026-04-14 weekly review',
          },
        ],
      },
      '2026-04-18T10:00:00.000Z',
    );

    expect(result).toMatchObject({
      id: 'memory-pending-1',
      status: 'pending',
      lastConfirmedAt: null,
    });
    expect(writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'memory-pending-1',
        status: 'pending',
      }),
    ]);
  });

  it('promotes a pending memory card to active through the command boundary', async () => {
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => [
          {
            id: 'memory-1',
            kind: 'stable_constraint',
            status: 'pending',
            title: 'No heavy work at night',
            summary: 'Energy declines at night.',
            confidence: 0.88,
            riskLevel: 'low',
            sourceRefs: [],
            createdAt: '2026-04-18T09:00:00.000Z',
            updatedAt: '2026-04-18T09:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: null,
            lastUsedAt: null,
          },
        ]),
        writeAll,
      },
    });

    const result = await commands.activateMemoryCard(
      'memory-1',
      '2026-04-18T11:00:00.000Z',
    );

    expect(result).toMatchObject({
      id: 'memory-1',
      status: 'active',
      lastConfirmedAt: '2026-04-18T11:00:00.000Z',
    });
    expect(writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'memory-1',
        status: 'active',
      }),
    ]);
  });

  it('updates an existing memory card through the command boundary', async () => {
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => [
          {
            id: 'memory-1',
            kind: 'stable_constraint',
            status: 'active',
            title: 'No heavy work at night',
            summary: 'Energy declines at night.',
            confidence: 0.88,
            riskLevel: 'low',
            sourceRefs: [],
            createdAt: '2026-04-18T09:00:00.000Z',
            updatedAt: '2026-04-18T09:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: '2026-04-18T09:30:00.000Z',
            lastUsedAt: null,
          },
        ]),
        writeAll,
      },
    });

    const result = await commands.updateMemoryCard(
      'memory-1',
      {
        title: 'Heavy work should stop before 23:00',
        summary: 'Late heavy work consistently causes energy collapse.',
      },
      '2026-04-18T12:00:00.000Z',
    );

    expect(result).toMatchObject({
      id: 'memory-1',
      title: 'Heavy work should stop before 23:00',
      summary: 'Late heavy work consistently causes energy collapse.',
      updatedAt: '2026-04-18T12:00:00.000Z',
      lastConfirmedAt: '2026-04-18T09:30:00.000Z',
    });
    expect(writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'memory-1',
        title: 'Heavy work should stop before 23:00',
        summary: 'Late heavy work consistently causes energy collapse.',
      }),
    ]);
  });

  it('archives an existing memory card without deleting it', async () => {
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => [
          {
            id: 'memory-1',
            kind: 'effective_method',
            status: 'active',
            title: 'Break the task down before starting',
            summary: 'A quick outline reduces execution friction.',
            confidence: 0.81,
            riskLevel: 'low',
            sourceRefs: [],
            createdAt: '2026-04-18T09:00:00.000Z',
            updatedAt: '2026-04-18T09:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: '2026-04-18T09:30:00.000Z',
            lastUsedAt: '2026-04-18T10:00:00.000Z',
          },
        ]),
        writeAll,
      },
    });

    const result = await commands.archiveMemoryCard(
      'memory-1',
      '2026-04-18T13:00:00.000Z',
    );

    expect(result).toMatchObject({
      id: 'memory-1',
      status: 'archived',
      updatedAt: '2026-04-18T13:00:00.000Z',
      deletedAt: null,
      lastConfirmedAt: '2026-04-18T09:30:00.000Z',
      lastUsedAt: '2026-04-18T10:00:00.000Z',
    });
    expect(writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'memory-1',
        status: 'archived',
        deletedAt: null,
      }),
    ]);
  });

  it('marks an existing memory card as deleted with a tombstone timestamp', async () => {
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => [
          {
            id: 'memory-1',
            kind: 'recurring_blocker',
            status: 'pending',
            title: 'Gets stuck on the first step',
            summary: 'Often delays starting large assignments.',
            confidence: 0.69,
            riskLevel: 'medium',
            sourceRefs: [],
            createdAt: '2026-04-18T08:00:00.000Z',
            updatedAt: '2026-04-18T08:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: null,
            lastUsedAt: null,
          },
        ]),
        writeAll,
      },
    });

    const result = await commands.deleteMemoryCard(
      'memory-1',
      '2026-04-18T14:00:00.000Z',
    );

    expect(result).toMatchObject({
      id: 'memory-1',
      updatedAt: '2026-04-18T14:00:00.000Z',
      deletedAt: '2026-04-18T14:00:00.000Z',
      status: 'pending',
    });
    expect(writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'memory-1',
        deletedAt: '2026-04-18T14:00:00.000Z',
      }),
    ]);
  });

  it('touches memory usage without changing confirmation state', async () => {
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => [
          {
            id: 'memory-1',
            kind: 'academic_context',
            status: 'active',
            title: 'Exam review works best in the morning',
            summary: 'Morning review produces higher retention.',
            confidence: 0.87,
            riskLevel: 'low',
            sourceRefs: [],
            createdAt: '2026-04-18T07:00:00.000Z',
            updatedAt: '2026-04-18T07:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: '2026-04-18T07:30:00.000Z',
            lastUsedAt: null,
          },
        ]),
        writeAll,
      },
    });

    const result = await commands.touchMemoryCardUsage(
      'memory-1',
      '2026-04-18T15:00:00.000Z',
    );

    expect(result).toMatchObject({
      id: 'memory-1',
      status: 'active',
      updatedAt: '2026-04-18T15:00:00.000Z',
      lastUsedAt: '2026-04-18T15:00:00.000Z',
      lastConfirmedAt: '2026-04-18T07:30:00.000Z',
      deletedAt: null,
    });
    expect(writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'memory-1',
        lastUsedAt: '2026-04-18T15:00:00.000Z',
      }),
    ]);
  });

  it('rejects invalid memory drafts at the command boundary', async () => {
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => []),
        writeAll,
      },
      createId: () => 'memory-invalid-1',
    });

    await expect(commands.confirmMemoryDraft({
      kind: 'effective_method',
      title: '  ',
      summary: 'valid summary',
      confidence: 0.8,
      riskLevel: 'low',
      sourceRefs: [validSourceRef],
    })).rejects.toThrow('Invalid memory draft');

    await expect(commands.saveMemoryDraftAsPending({
      kind: 'effective_method',
      title: 'valid title',
      summary: 'valid summary',
      confidence: 1.2,
      riskLevel: 'low',
      sourceRefs: [validSourceRef],
    })).rejects.toThrow('Invalid memory draft');
    expect(writeAll).not.toHaveBeenCalled();
  });

  it('normalizes memory draft text and deduplicates sourceRefs by sourceType and sourceId', async () => {
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => []),
        writeAll,
      },
      createId: () => 'memory-normalized-1',
    });

    const result = await commands.confirmMemoryDraft({
      kind: 'routine',
      title: '  Weekly planning on Monday afternoon  ',
      summary: '  The user tends to arrange the week on Monday afternoon.  ',
      confidence: 0.64,
      riskLevel: 'medium',
      sourceRefs: [
        {
          sourceType: 'weeklyReview',
          sourceId: 'review-1',
          label: '  Review label  ',
        },
        {
          sourceType: 'weeklyReview',
          sourceId: 'review-1',
          label: '  Duplicate should be removed  ',
        },
      ],
    }, '2026-04-18T10:00:00.000Z');

    expect(result.title).toBe('Weekly planning on Monday afternoon');
    expect(result.summary).toBe('The user tends to arrange the week on Monday afternoon.');
    expect(result.sourceRefs).toHaveLength(1);
    expect(result.sourceRefs[0]).toMatchObject({
      sourceType: 'weeklyReview',
      sourceId: 'review-1',
      label: 'Review label',
    });
  });

  it('only allows updating title and summary in updateMemoryCard', async () => {
    const writeAll = vi.fn(async (cards: AIMemoryCard[]) => cards);
    const commands = createAIMemoryCommands({
      repository: {
        readAll: vi.fn(async () => [
          {
            id: 'memory-1',
            kind: 'stable_constraint',
            status: 'active',
            title: 'No heavy work at night',
            summary: 'Energy declines at night.',
            confidence: 0.88,
            riskLevel: 'low',
            sourceRefs: [validSourceRef],
            createdAt: '2026-04-18T09:00:00.000Z',
            updatedAt: '2026-04-18T09:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: '2026-04-18T09:30:00.000Z',
            lastUsedAt: null,
          },
        ]),
        writeAll,
      },
    });

    await expect(commands.updateMemoryCard(
      'memory-1',
      {
        kind: 'effective_method',
      } as unknown as Parameters<typeof commands.updateMemoryCard>[1],
      '2026-04-18T12:00:00.000Z',
    )).rejects.toThrow('Only title and summary can be updated');

    await expect(commands.updateMemoryCard(
      'memory-1',
      {
        title: '   ',
      },
      '2026-04-18T12:00:00.000Z',
    )).rejects.toThrow('Invalid memory update patch');
    expect(writeAll).not.toHaveBeenCalled();
  });
});
