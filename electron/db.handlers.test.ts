// @vitest-environment node
// electron/db.handlers.test.ts —— 6 个 db:* IPC 通道装配与 db:updated 广播的回归测试。
//
// S3（SQLite 迁移，docs/plans/2026-10-18-storage-sqlite-migration-plan.md §8.3）：
// 主缝从 vi.mock('lowdb/node') 换为 vi.mock('./storage/sqliteStore')——
// SqliteStore.open 返回内存 fake store（{ data, write } 鸭子形状，与 lowdb 句柄结构兼容），
// setupDB 在 mock 缝上走 SQLite 后端分支，不再依赖统一回退分支。
// vi.mock('lowdb/node') 仅作为统一回退分支的护栏保留（意外落入回退时写入命中 mock
// 而非真实文件系统），并由断言证明主流程不再触发它。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...args: any[]) => Promise<any>>();
const browserWindowInstances: BrowserWindowMock[] = [];

const ipcMainMock = {
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
};

class BrowserWindowMock {
  static getAllWindows = vi.fn(() => browserWindowInstances);

  webContents = {
    send: vi.fn(),
  };
  isDestroyed = vi.fn(() => false);

  constructor() {
    browserWindowInstances.push(this);
  }
}

const appMock = {
  getPath: vi.fn((name: string) => {
    if (name === 'userData') {
      return 'C:\\Users\\sky\\AppData\\Roaming\\lifemanager';
    }

    return 'C:\\Users\\sky';
  }),
};

// SQLite 存储缝（S3 主缝）：SqliteStore.open 直接返回内存 fake store，
// 不触碰真实文件系统；fresh 分支会向其种入 createInitialData()。
const fakeStore = {
  data: undefined as any,
  write: vi.fn(async () => undefined),
};

const sqliteOpenMock = vi.fn(() => fakeStore);

// lowdb 缝（保留为回退护栏，非主缝）：主流程不应再触达，见新增断言。
const fakeDb = {
  data: undefined as any,
  write: vi.fn(async () => undefined),
};

const jsonFilePresetMock = vi.fn(async (_dbPath: string, initialData: unknown) => {
  fakeDb.data = structuredClone(initialData);
  return fakeDb;
});

vi.mock('electron', () => ({
  app: appMock,
  BrowserWindow: BrowserWindowMock,
  ipcMain: ipcMainMock,
}));

vi.mock('./storage/sqliteStore', () => ({
  SqliteStore: {
    open: sqliteOpenMock,
  },
}));

vi.mock('lowdb/node', () => ({
  JSONFilePreset: jsonFilePresetMock,
}));

// 临时目录仅用于让 fs.existsSync(lifemanager.db) 真实命中分支①；open 已被 mock，文件内容不被读取。
const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 下句柄可能延迟释放，清理失败不作为测试失败依据
    }
  }
});

describe('electron db IPC handlers', () => {
  beforeEach(() => {
    handlers.clear();
    browserWindowInstances.length = 0;
    BrowserWindowMock.getAllWindows.mockClear();
    ipcMainMock.handle.mockClear();
    appMock.getPath.mockClear();
    fakeStore.data = undefined;
    fakeStore.write.mockClear();
    sqliteOpenMock.mockClear();
    fakeDb.data = undefined;
    fakeDb.write.mockClear();
    jsonFilePresetMock.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('does not emit a per-update debug log when db:update writes a collection', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const mod = await import('./db');

    await mod.setupDB();

    const updateHandler = handlers.get('db:update');
    expect(updateHandler).toBeTruthy();

    logSpy.mockClear();

    await updateHandler!(
      {},
      'courses',
      [],
    );

    expect(fakeStore.write).toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('broadcasts db:update changes to other renderer windows through the main process', async () => {
    const mainWindow = new BrowserWindowMock();
    const floatingWindow = new BrowserWindowMock();
    const mod = await import('./db');

    await mod.setupDB();

    const updateHandler = handlers.get('db:update');
    expect(updateHandler).toBeTruthy();

    await updateHandler!(
      { sender: mainWindow.webContents },
      'settings',
      {
        ...fakeStore.data.settings,
        focus: {
          ...fakeStore.data.settings.focus,
          display: {
            ...fakeStore.data.settings.focus.display,
            clockMode: 'clock',
            timeSize: 'large',
          },
        },
      },
    );

    expect(mainWindow.webContents.send).not.toHaveBeenCalledWith('db:updated', expect.anything());
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'settings',
      value: expect.objectContaining({
        focus: expect.objectContaining({
          display: expect.objectContaining({
            clockMode: 'clock',
            timeSize: 'large',
          }),
        }),
      }),
    });
  });

  it('seeds a fresh directory through SqliteStore.open without the legacy JSON fallback', async () => {
    const mod = await import('./db');

    await mod.setupDB();

    // fresh 目录（mock userData 下无 db.json / lifemanager.db）走 SqliteStore.open（分支③）
    expect(sqliteOpenMock).toHaveBeenCalledTimes(1);
    expect(sqliteOpenMock).toHaveBeenCalledWith(
      'C:\\Users\\sky\\AppData\\Roaming\\lifemanager\\lifemanager.db',
    );

    // 不再依赖统一回退分支：lowdb 缝零触达
    expect(jsonFilePresetMock).not.toHaveBeenCalled();
    expect(fakeDb.write).not.toHaveBeenCalled();

    // fresh 种入语义保持（对齐旧 JSONFilePreset 第二参数）：三个 starter habits + 空业务集合
    expect(fakeStore.data).toBeTruthy();
    expect(fakeStore.data.habits.map((habit: { title: string }) => habit.title)).toEqual([
      '早起',
      '运动',
      '阅读',
    ]);
    expect(fakeStore.data.tasks).toEqual([]);
    expect(fakeStore.data.journals).toEqual({});

    // 种入恰好写一次；启动 normalize diff 不额外触发——fresh 分支无条件种入
    // createInitialData()，实测其为自规范化形状（normalizeStoredDBSnapshot 产物
    // JSON 相等），diff 重写不触发。「normalize diff 恰触发一次 write」的写语义
    // 由下一个用例在分支①上构造差异单独验证。
    expect(fakeStore.write).toHaveBeenCalledTimes(1);
  });

  it('writes exactly once when the startup normalize diff detects shape drift', async () => {
    // 分支①（已有 lifemanager.db）：SqliteStore.open 返回预置快照、不种入，
    // 因此启动 normalize diff 是唯一的写点——「恰触发一次 write」可被精确断言。
    // （fresh 分支会无条件覆盖 data 为 createInitialData() 且实测自规范化，
    // diff 在 fresh 场景恒不触发，无法在该分支上构造差异。）
    const dir = mkdtempSync(path.join(tmpdir(), 'lm-db-handlers-'));
    tempDirs.push(dir);
    writeFileSync(path.join(dir, 'lifemanager.db'), '', 'utf8');

    appMock.getPath.mockImplementationOnce((name: string) =>
      name === 'userData' ? dir : path.dirname(dir),
    );

    const iso = '2026-10-18T08:00:00.000Z';
    sqliteOpenMock.mockImplementationOnce(() => {
      // 预置「未规范化」快照：task 缺 dateMode/startDate/quadrant，多数集合键缺席
      fakeStore.data = {
        tasks: [
          {
            id: 'task-1',
            title: '未规范任务',
            status: 'todo',
            planDate: '2026-10-18',
            createdAt: iso,
            updatedAt: iso,
          },
        ],
        habits: [],
        journals: {},
        settings: { general: { theme: 'emerald' } },
      } as any;
      return fakeStore;
    });

    const mod = await import('./db');

    await mod.setupDB();

    expect(sqliteOpenMock).toHaveBeenCalledTimes(1);
    // diff 写语义在 SQLite 缝上验证，依旧不落入回退分支
    expect(jsonFilePresetMock).not.toHaveBeenCalled();

    // normalize diff 检出形状差异（tasks 补 dateMode/startDate/quadrant、缺键补齐、settings 全量合并）
    // → 恰触发一次 write，且写回的是规范化产物
    expect(fakeStore.write).toHaveBeenCalledTimes(1);
    expect(fakeStore.data.tasks).toHaveLength(1);
    expect(fakeStore.data.tasks[0].dateMode).toBe('single');
    expect(fakeStore.data.tasks[0].startDate).toBe('2026-10-18');
    expect(fakeStore.data.tasks[0].quadrant).toBe('q2');
    expect(fakeStore.data.settings.general.theme).toBe('emerald');
  });
});
