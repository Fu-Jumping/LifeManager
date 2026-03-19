import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
});
