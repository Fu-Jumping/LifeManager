import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createJournalCommands } from '../commands/journals';
import { getJournalLibraryAPI } from './journalLibrary';

describe('getJournalLibraryAPI', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.history.pushState({}, '', '/');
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
      }),
    ).resolves.toMatchObject({
      success: true,
      journal: {
        date: '2026-03-18',
        lifeLog: 'hello',
      },
    });

    expect(console.warn).not.toHaveBeenCalled();
  });

  it('uses the deterministic Figma journal fixture in dev visual preview even when the Electron API exists', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=journals');
    (window as unknown as { journalLibraryAPI?: unknown }).journalLibraryAPI = {
      readDir: vi.fn(async () => ({ success: true, data: [] })),
    };

    const api = getJournalLibraryAPI();

    await expect(api.readDir()).resolves.toMatchObject({
      success: true,
      rootPath: 'G:/LifeManager/FigmaJournalsPreview',
    });
    await expect(api.readFile('G:/LifeManager/FigmaJournalsPreview/2026/2026-05-10.md')).resolves.toMatchObject({
      success: true,
      content: expect.stringContaining('阶段性复盘'),
    });
    await expect(api.search('复盘')).resolves.toMatchObject({
      success: true,
      results: [
        expect.objectContaining({
          path: 'G:/LifeManager/FigmaJournalsPreview/2026/2026-05-10.md',
        }),
      ],
    });
  });

  it('exposes a command boundary that delegates journal upsert to repository', async () => {
    const repositoryResult = {
      success: true as const,
      journal: {
        date: '2026-03-19',
        lifeLog: 'Life log',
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
    };

    await expect(commands.upsertJournalEntry(payload)).resolves.toEqual(repositoryResult);
    expect(upsertEntry).toHaveBeenCalledWith(payload);
  });
});
