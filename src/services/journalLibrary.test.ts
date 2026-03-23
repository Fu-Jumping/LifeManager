import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createJournalCommands } from '../commands/journals';
import { getJournalLibraryAPI } from './journalLibrary';

describe('getJournalLibraryAPI', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    delete (window as Window & { journalLibraryAPI?: unknown }).journalLibraryAPI;
    vi.restoreAllMocks();
  });

  it('returns a safe browser fallback when journalLibraryAPI is missing', async () => {
    delete (window as Window & { journalLibraryAPI?: unknown }).journalLibraryAPI;

    const api = getJournalLibraryAPI();

    await expect(api.readDir()).resolves.toEqual({
      success: true,
      data: [],
    });
    await expect(api.readFile('2026-03-18.md')).resolves.toEqual({
      success: true,
      content: '',
    });
    await expect(api.search('today')).resolves.toEqual({
      success: true,
      results: [],
    });
    await expect(api.getRoot()).resolves.toBe('');
    await expect(
      api.upsertEntry({
        date: '2026-03-18',
        lifeLog: 'hello',
        tomorrowPlan: 'world',
      }),
    ).resolves.toMatchObject({
      success: true,
      journal: {
        date: '2026-03-18',
        lifeLog: 'hello',
        tomorrowPlan: 'world',
      },
    });

    expect(console.warn).not.toHaveBeenCalled();
  });

  it('exposes a command boundary that delegates journal upsert to repository', async () => {
    const repositoryResult = {
      success: true as const,
      journal: {
        date: '2026-03-19',
        lifeLog: 'Life log',
        tomorrowPlan: 'Tomorrow',
      },
      journals: {},
      filePath: '/journals/2026-03/2026-03-19.md',
    };
    const upsertEntry = vi.fn(async () => repositoryResult);
    const commands = createJournalCommands({
      journalRepository: {
        readAll: async () => ({}),
        upsertEntry,
      },
    });

    const payload = {
      date: '2026-03-19',
      lifeLog: 'Life log',
      tomorrowPlan: 'Tomorrow',
    };

    await expect(commands.upsertJournalEntry(payload)).resolves.toEqual(repositoryResult);
    expect(upsertEntry).toHaveBeenCalledWith(payload);
  });
});
