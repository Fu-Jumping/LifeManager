// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const handlers = new Map<string, (...args: any[]) => Promise<any>>();

const ipcMainMock = {
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
  removeHandler: vi.fn((channel: string) => {
    handlers.delete(channel);
  }),
};

const fsMock = {
  access: vi.fn(),
  mkdir: vi.fn(),
  readdir: vi.fn(),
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
    journals: {} as Record<string, {
      date: string;
      lifeLog: string;
      showInLibrary?: boolean;
      mood?: string;
      starred?: boolean;
      updatedAt?: string;
    }>,
    settings: undefined as { schedule?: { dayStartHour?: number } } | undefined,
  },
  write: vi.fn(async () => {}),
};

const enqueueMainDBWriteMock = vi.fn(<T>(task: () => Promise<T>) => task());
const broadcastDBUpdatedMock = vi.fn();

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
  enqueueMainDBWrite: enqueueMainDBWriteMock,
  broadcastDBUpdated: broadcastDBUpdatedMock,
}));

describe('journalLibrary dayStartHour 0..12 normalization and lease guard', () => {
  let savedJournalRootEnv: string | undefined;

  beforeEach(() => {
    savedJournalRootEnv = process.env.LM_JOURNAL_ROOT;
    delete process.env.LM_JOURNAL_ROOT;
    handlers.clear();
    ipcMainMock.handle.mockClear();
    ipcMainMock.removeHandler.mockClear();
    fsMock.access.mockReset();
    fsMock.mkdir.mockReset();
    fsMock.writeFile.mockReset();
    journalsState.write.mockClear();
    journalsState.data.journals = {};
    journalsState.data.settings = undefined;
    enqueueMainDBWriteMock.mockClear();
    broadcastDBUpdatedMock.mockClear();
  });

  afterEach(async () => {
    if (savedJournalRootEnv !== undefined) {
      process.env.LM_JOURNAL_ROOT = savedJournalRootEnv;
    } else {
      delete process.env.LM_JOURNAL_ROOT;
    }
    try {
      const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
      resetIpcSenderRegistryForTests();
    } catch {
      // ignore
    }
    vi.useRealTimers();
    vi.resetModules();
  });

  it('normalizes dayStartHour into 0..12 when resolving logical today date', async () => {
    const mod = await import('./journalLibrary');

    // dayStartHour = 4 -> 02:30 belongs to previous day, 04:00 belongs to current day
    expect(mod.resolveLogicalTodayDate(dayjs('2026-12-18T02:30:00'), 4)).toBe('2026-12-17');
    expect(mod.resolveLogicalTodayDate(dayjs('2026-12-18T04:00:00'), 4)).toBe('2026-12-18');

    // Legacy dayStartHour = 18 is clamped to 12 -> 11:30 belongs to previous day, 12:30 belongs to current day
    expect(mod.resolveLogicalTodayDate(dayjs('2026-12-18T11:30:00'), 18)).toBe('2026-12-17');
    expect(mod.resolveLogicalTodayDate(dayjs('2026-12-18T12:30:00'), 18)).toBe('2026-12-18');

    // Negative and NaN values clamp to 0
    expect(mod.resolveLogicalTodayDate(dayjs('2026-12-18T00:30:00'), -4)).toBe('2026-12-18');
    expect(mod.resolveLogicalTodayDate(dayjs('2026-12-18T00:30:00'), Number.NaN)).toBe('2026-12-18');
  });

  it('clamps configured DB dayStartHour > 12 to 12 during IPC read-dir and upsert-entry', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T11:30:00'));

    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();
    journalsState.data.settings = { schedule: { dayStartHour: 18 } };

    const readDir = handlers.get('journal-library:read-dir')!;
    const beforeNoon = await readDir({});
    expect(beforeNoon.todayDate).toBe('2026-12-17');

    vi.setSystemTime(new Date('2026-12-18T12:30:00'));
    const afterNoon = await readDir({});
    expect(afterNoon.todayDate).toBe('2026-12-18');
  });

  it('blocks write IPC handlers when external write lease guard rejects, while keeping read IPC open', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();
    const { registerMainWindowSender } = await import('./ipcSenderGuard');
    const mainSender = { getURL: () => pathToFileURL(path.resolve('dist/index.html')).href, isDestroyed: () => false };
    registerMainWindowSender(mainSender);
    const mainEv = { sender: mainSender, senderFrame: { parent: null } };

    journalsState.data.journals = {
      '2026-12-18': { date: '2026-12-18', lifeLog: 'existing' },
    };

    const blockedChannels: string[] = [];
    mod.setExternalWriteLeaseGuard((channel) => {
      blockedChannels.push(channel);
      throw new Error('外部 AI 正在协同整理记录，当前处于只读观战模式，暂不能保存日记修改。');
    });

    const writeRes = await handlers.get('journal-library:write-file')!(
      mainEv,
      path.join('C:\\Documents\\青竹\\Journals', '2026', '2026-12', '2026-12-18.md'),
      'blocked edit',
    );
    expect(writeRes.success).toBe(false);
    expect(writeRes.error).toContain('只读观战模式');

    const upsertRes = await handlers.get('journal-library:upsert-entry')!(mainEv, {
      date: '2026-12-18',
      lifeLog: 'blocked edit',
    });
    expect(upsertRes.success).toBe(false);
    expect(upsertRes.error).toContain('只读观战模式');

    const updateMetaRes = await handlers.get('journal-library:update-meta')!(mainEv, {
      date: '2026-12-18',
      mood: '平静',
    });
    expect(updateMetaRes.success).toBe(false);
    expect(updateMetaRes.error).toContain('只读观战模式');

    expect(blockedChannels).toEqual([
      'journal-library:write-file',
      'journal-library:upsert-entry',
      'journal-library:update-meta',
    ]);
    expect(journalsState.write).not.toHaveBeenCalled();

    // Read IPC still works
    const readDirRes = await handlers.get('journal-library:read-dir')!(mainEv);
    expect(readDirRes.success).toBe(true);

    // Clearing guard restores write
    mod.setExternalWriteLeaseGuard(null);
    const allowedRes = await handlers.get('journal-library:update-meta')!(mainEv, {
      date: '2026-12-18',
      mood: '开心',
    });
    expect(allowedRes.success).toBe(true);
  });
});
