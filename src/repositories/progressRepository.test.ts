// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProgressRepository } from './progressRepository';

describe('progressRepository', () => {
  it('returns an empty array when progress records are absent from the snapshot', async () => {
    const repository = createProgressRepository({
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
});
