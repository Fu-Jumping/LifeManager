// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const tempDirs: string[] = [];

const makeTempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lm-db-roundtrip-'));
  tempDirs.push(dir);
  return dir;
};

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => tmpdir()),
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => []),
  },
  ipcMain: {
    handle: vi.fn(),
  },
}));

vi.mock('lowdb/node', () => ({
  JSONFilePreset: vi.fn(),
}));

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 句柄延迟释放时忽略临时目录清理错误
    }
  }
});

describe('db persistence round-trip with real normalizeStoredDBSnapshot and SqliteStore', () => {
  it('preserves Course.note, Course.linkedTaskIds, DailyJournal.mood and DailyJournal.starred across snapshot normalization and restart', async () => {
    const { normalizeStoredDBSnapshot } = await import('./db');
    const { SqliteStore } = await import('./storage/sqliteStore');

    const dbPath = path.join(makeTempDir(), 'lifemanager.db');
    const nowIso = '2026-12-05T08:00:00.000Z';

    const initial = normalizeStoredDBSnapshot({
      tasks: [
        {
          id: 'task-1',
          title: '关联任务 1',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'task-2',
          title: '关联任务 2',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
      courses: [
        {
          id: 'course-rt-1',
          name: '形式化方法',
          color: '#1688be',
          teacher: '张教授',
          defaultLocation: '理学楼 201',
          semesterId: 'sem-1',
          note: '周三带实验报告',
          linkedTaskIds: ['task-1', 'task-2'],
          schedule: [
            {
              id: 'sch-1',
              dayOfWeek: 3,
              startTime: '10:00',
              endTime: '11:40',
              weekType: 'all',
              startWeek: 1,
              endWeek: 16,
            },
          ],
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
      ],
      journals: {
        '2026-12-05': {
          date: '2026-12-05',
          lifeLog: '# 2026-12-05\n\n完成回归验证。',
          showInLibrary: true,
          mood: '充实',
          starred: true,
          updatedAt: nowIso,
        },
      },
    });

    expect(initial.courses[0].note).toBe('周三带实验报告');
    expect(initial.courses[0].linkedTaskIds).toEqual(['task-1', 'task-2']);
    expect(initial.journals['2026-12-05']?.mood).toBe('充实');
    expect(initial.journals['2026-12-05']?.starred).toBe(true);

    const store1 = SqliteStore.open(dbPath);
    store1.data = initial;
    await store1.write();
    store1.close();

    // 模拟应用重启：重新打开 SQLite 库并再次执行启动归一化
    const store2 = SqliteStore.open(dbPath);
    const reloaded = normalizeStoredDBSnapshot(store2.data);
    store2.close();

    expect(reloaded.courses[0]).toEqual(
      expect.objectContaining({
        id: 'course-rt-1',
        note: '周三带实验报告',
        linkedTaskIds: ['task-1', 'task-2'],
      }),
    );
    expect(reloaded.journals['2026-12-05']).toEqual(
      expect.objectContaining({
        date: '2026-12-05',
        mood: '充实',
        starred: true,
        showInLibrary: true,
      }),
    );
  });

  it('strips dangerous prototype keys from journals and coerces missing lifeLog to empty string on normalization and SQLite round-trip', async () => {
    const { normalizeStoredDBSnapshot, normalizeUpdatedCollections } = await import('./db');
    const { SqliteStore } = await import('./storage/sqliteStore');

    const dbPath = path.join(makeTempDir(), 'lifemanager-proto.db');
    const craftedJournals = JSON.parse(
      '{"__proto__":{"date":"__proto__","lifeLog":"bad"},"constructor":{"date":"constructor","lifeLog":"bad"},"prototype":{"date":"prototype","lifeLog":"bad"},"2026-12-31":{"date":"2026-12-31","showInLibrary":true}}',
    );

    const normalized = normalizeStoredDBSnapshot({ journals: craftedJournals });
    expect(Object.keys(normalized.journals)).toEqual(['2026-12-31']);
    expect(Object.getPrototypeOf(normalized.journals)).toBe(Object.prototype);
    expect(normalized.journals['2026-12-31']?.lifeLog).toBe('');

    const partial = normalizeUpdatedCollections(
      { ...normalized, journals: craftedJournals },
      ['journals'],
    );
    expect(Object.keys(partial.journals)).toEqual(['2026-12-31']);
    expect(partial.journals['2026-12-31']?.lifeLog).toBe('');

    const store1 = SqliteStore.open(dbPath);
    store1.data = normalized;
    await store1.write();
    store1.close();

    const store2 = SqliteStore.open(dbPath);
    expect(Object.keys(store2.data.journals)).toEqual(['2026-12-31']);
    expect(store2.data.journals['2026-12-31']?.lifeLog).toBe('');
    store2.close();
  });
});
