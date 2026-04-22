// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';

const handlers = new Map<string, (...args: any[]) => Promise<any>>();

const ipcMainMock = Object.assign({
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
  removeHandler: vi.fn((channel: string) => {
    handlers.delete(channel);
  }),
}, {});

const fsMock = {
  access: vi.fn(),
  mkdir: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  unlink: vi.fn(),
  rmdir: vi.fn(),
  rm: vi.fn(),
  stat: vi.fn(),
};

const shellMock = {
  openPath: vi.fn(),
  showItemInFolder: vi.fn(),
};

const journalsState = {
  data: {
    journals: {} as Record<string, { date: string; lifeLog: string; tomorrowPlan: string; showInLibrary?: boolean }>,
  },
  write: vi.fn(async () => {}),
};

vi.mock('node:fs/promises', () => ({
  default: fsMock,
}));

vi.mock('electron', () => {
  const electronMock = {
    app: {
      getPath: vi.fn((name: string) => {
        if (name === 'documents') return 'C:\\Documents';
        return 'C:\\UserData';
      }),
    },
    ipcMain: ipcMainMock,
    shell: shellMock,
  };

  return {
    ...electronMock,
    default: electronMock,
  };
});

vi.mock('./db', () => ({
  getMainDB: () => journalsState,
}));

describe('journal library backend', () => {
  beforeEach(() => {
    handlers.clear();
    ipcMainMock.handle.mockClear();
    ipcMainMock.removeHandler.mockClear();
    fsMock.access.mockReset();
    fsMock.mkdir.mockReset();
    fsMock.readFile.mockReset();
    fsMock.writeFile.mockReset();
    fsMock.unlink.mockReset();
    fsMock.rmdir.mockReset();
    fsMock.rm.mockReset();
    fsMock.stat.mockReset();
    shellMock.openPath.mockReset();
    shellMock.showItemInFolder.mockReset();
    journalsState.write.mockClear();
    journalsState.data.journals = {};
  });

  afterEach(() => {
    vi.resetModules();
  });

  it('stores a non-empty journal under YYYY/YYYY-MM/YYYY-MM-DD.md', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\LifeManager\\Journals';

    expect(mod.getJournalMirrorPath(root, '2026-03-18')).toBe(
      path.join(root, '2026', '2026-03', '2026-03-18.md'),
    );
  });

  it('writes the raw lifeLog body to the mirror file', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\LifeManager\\Journals';

    await mod.syncJournalMirror(root, '2026-03-18', 'line 1\n\n- item');

    expect(fsMock.mkdir).toHaveBeenCalledWith(path.join(root, '2026', '2026-03'), { recursive: true });
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      path.join(root, '2026', '2026-03', '2026-03-18.md'),
      'line 1\n\n- item',
      'utf-8',
    );
  });

  it('deletes the mirror file when lifeLog becomes empty', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\LifeManager\\Journals';

    await mod.syncJournalMirror(root, '2026-03-18', '');

    expect(fsMock.unlink).toHaveBeenCalledWith(path.join(root, '2026', '2026-03', '2026-03-18.md'));
    expect(fsMock.writeFile).not.toHaveBeenCalled();
  });

  it('keeps an empty mirror file when the journal is explicitly visible in the library', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\LifeManager\\Journals';

    await mod.syncJournalMirror(root, '2026-03-18', '', { showInLibrary: true });

    expect(fsMock.mkdir).toHaveBeenCalledWith(path.join(root, '2026', '2026-03'), { recursive: true });
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      path.join(root, '2026', '2026-03', '2026-03-18.md'),
      '',
      'utf-8',
    );
    expect(fsMock.unlink).not.toHaveBeenCalled();
  });

  it('builds a newest-first year-month-day tree using non-empty or explicitly visible journals', async () => {
    const mod = await import('./journalLibrary');

    const tree = mod.buildJournalTree({
      '2026-03-18': { date: '2026-03-18', lifeLog: 'today', tomorrowPlan: '' },
      '2025-01-01': { date: '2025-01-01', lifeLog: 'old', tomorrowPlan: '' },
      '2026-02-01': { date: '2026-02-01', lifeLog: 'month', tomorrowPlan: '' },
      '2026-03-17': { date: '2026-03-17', lifeLog: 'yesterday', tomorrowPlan: '' },
      '2026-03-21': { date: '2026-03-21', lifeLog: '', tomorrowPlan: '', showInLibrary: true },
      '2026-03-19': { date: '2026-03-19', lifeLog: '   ', tomorrowPlan: '' },
    });

    expect(tree.map((node) => node.title)).toEqual(['2026', '2025']);
    expect(tree[0]?.children?.map((node) => node.title)).toEqual(['2026-03', '2026-02']);
    expect(tree[0]?.children?.[0]?.children?.map((node) => node.title)).toEqual([
      '2026-03-21.md',
      '2026-03-18.md',
      '2026-03-17.md',
    ]);
  });

  it('searches date titles before content excerpts and ignores empty journals', async () => {
    const mod = await import('./journalLibrary');

    const results = mod.searchJournalEntries(
      {
        '2026-03-18': { date: '2026-03-18', lifeLog: 'today body', tomorrowPlan: '' },
        '2026-03-11': { date: '2026-03-11', lifeLog: 'contains body keyword', tomorrowPlan: '' },
        '2026-02-01': { date: '2026-02-01', lifeLog: '   ', tomorrowPlan: '' },
      },
      '03-1',
      { limit: 10 },
    );

    expect(results).toEqual([
      expect.objectContaining({ title: '2026-03-18.md', matchType: 'title' }),
      expect.objectContaining({ title: '2026-03-11.md', matchType: 'title' }),
    ]);

    const contentResults = mod.searchJournalEntries(
      {
        '2026-03-18': { date: '2026-03-18', lifeLog: 'today body', tomorrowPlan: '' },
        '2026-03-11': { date: '2026-03-11', lifeLog: 'contains body keyword', tomorrowPlan: '' },
      },
      'keyword',
      { limit: 10 },
    );

    expect(contentResults).toEqual([
      expect.objectContaining({ title: '2026-03-11.md', matchType: 'content' }),
    ]);
  });

  it('reads an explicitly visible empty journal file through the IPC handler', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    journalsState.data.journals = {
      '2026-03-18': { date: '2026-03-18', lifeLog: '', tomorrowPlan: '', showInLibrary: true },
    };

    const handler = handlers.get('journal-library:read-file');
    expect(handler).toBeTruthy();

    const result = await handler!(
      {},
      path.join('C:\\Documents\\LifeManager\\Journals', '2026', '2026-03', '2026-03-18.md'),
    );

    expect(result).toEqual({ success: true, content: '' });
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      path.join('C:\\Documents\\LifeManager\\Journals', '2026', '2026-03', '2026-03-18.md'),
      '',
      'utf-8',
    );
  });

  it('keeps a journal visible when it is cleared through the journal library write handler', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    journalsState.data.journals = {
      '2026-03-18': {
        date: '2026-03-18',
        lifeLog: 'today body',
        tomorrowPlan: '',
      },
    };

    const handler = handlers.get('journal-library:write-file');
    expect(handler).toBeTruthy();

    const filePath = path.join(
      'C:\\Documents\\LifeManager\\Journals',
      '2026',
      '2026-03',
      '2026-03-18.md',
    );
    const result = await handler!({}, filePath, '');

    expect(result).toEqual({ success: true });
    expect(journalsState.data.journals['2026-03-18']).toEqual(
      expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '',
        tomorrowPlan: '',
        showInLibrary: true,
      }),
    );
    expect(fsMock.writeFile).toHaveBeenCalledWith(filePath, '', 'utf-8');
    expect(fsMock.unlink).not.toHaveBeenCalled();
  });
});
