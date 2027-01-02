// @vitest-environment node
// electron/db.handlers.test.ts —— 6 个 db:* IPC 通道装配与 db:updated 广播的回归测试。
//
// S3（SQLite 迁移，docs/plans/2026-10-18-storage-sqlite-migration-plan.md §8.3）：
// 主缝从 vi.mock('lowdb/node') 换为 vi.mock('./storage/sqliteStore')——
// SqliteStore.open 返回内存 fake store（{ data, write } 鸭子形状，与 lowdb 句柄结构兼容），
// setupDB 在 mock 缝上走 SQLite 后端分支，不再依赖统一回退分支。
// vi.mock('lowdb/node') 仅作为统一回退分支的护栏保留（意外落入回退时写入命中 mock
// 而非真实文件系统），并由断言证明主流程不再触发它。
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
    getURL: vi.fn(() => 'http://localhost:5173/'),
    isDestroyed: vi.fn(() => false),
  };
  isDestroyed = vi.fn(() => false);

  constructor() {
    browserWindowInstances.push(this);
  }
}

const appMock = {
  getPath: vi.fn<(name: string) => string>((name: string) => {
    if (name === 'userData') {
      return 'C:\\Users\\sky\\AppData\\Roaming\\lifemanager';
    }

    return 'C:\\Users\\sky';
  }),
  getVersion: vi.fn(() => '2.3.0-test'),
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

let prevDevServerUrl: string | undefined;

const registerAndCreateMainEvent = async (
  win?: BrowserWindowMock,
  ...otherMainWindows: BrowserWindowMock[]
) => {
  const senderGuard = await import('./ipcSenderGuard');
  const sender = win?.webContents ?? {
    getURL: () => 'http://localhost:5173/',
    isDestroyed: () => false,
  };
  senderGuard.registerMainWindowSender(sender);
  for (const other of otherMainWindows) {
    senderGuard.registerAuxiliaryWindowSender(other.webContents, 'main' as never);
  }
  return { sender, senderFrame: { parent: null } };
};

describe('electron db IPC handlers', () => {
  beforeEach(async () => {
    prevDevServerUrl = process.env.VITE_DEV_SERVER_URL;
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173/';
    const senderGuard = await import('./ipcSenderGuard');
    senderGuard.resetIpcSenderRegistryForTests();
    handlers.clear();
    browserWindowInstances.length = 0;
    BrowserWindowMock.getAllWindows.mockClear();
    ipcMainMock.handle.mockClear();
    appMock.getPath.mockReset();
    appMock.getPath.mockImplementation((name: string) =>
      name === 'userData' ? 'C:\\Users\\sky\\AppData\\Roaming\\lifemanager' : 'C:\\Users\\sky',
    );
    appMock.getVersion.mockClear();
    fakeStore.data = undefined;
    fakeStore.write.mockReset();
    fakeStore.write.mockImplementation(async () => undefined);
    sqliteOpenMock.mockReset();
    sqliteOpenMock.mockImplementation(() => fakeStore);
    fakeDb.data = undefined;
    fakeDb.write.mockReset();
    fakeDb.write.mockImplementation(async () => undefined);
    jsonFilePresetMock.mockClear();
  });

  afterEach(async () => {
    try {
      const senderGuard = await import('./ipcSenderGuard');
      senderGuard.resetIpcSenderRegistryForTests();
    } catch {
      // ignore
    }
    if (prevDevServerUrl === undefined) {
      delete process.env.VITE_DEV_SERVER_URL;
    } else {
      process.env.VITE_DEV_SERVER_URL = prevDevServerUrl;
    }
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

    const mainEvent = await registerAndCreateMainEvent();
    await updateHandler!(
      mainEvent,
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

    const mainEvent = await registerAndCreateMainEvent(mainWindow, floatingWindow);
    await updateHandler!(
      mainEvent,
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
    writeFileSync(path.join(dir, 'lifemanager.db'), 'sqlite-mock-stub', 'utf8');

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

  it('registers db:chat-read and db:chat-mutate and broadcasts db:updated only for changed collection keys', async () => {
    const mainWindow = new BrowserWindowMock();
    const floatingWindow = new BrowserWindowMock();
    const mod = await import('./db');

    await mod.setupDB();

    const chatReadHandler = handlers.get('db:chat-read');
    const chatMutateHandler = handlers.get('db:chat-mutate');
    expect(chatReadHandler).toBeTruthy();
    expect(chatMutateHandler).toBeTruthy();

    const now = '2026-06-01T09:00:00.000Z';
    fakeStore.write.mockClear();

    const mainEvent = await registerAndCreateMainEvent(mainWindow, floatingWindow);
    const saveSessionRes = await chatMutateHandler!(
      mainEvent,
      {
        type: 'saveSession',
        session: {
          id: 'session-1',
          title: '新对话',
          source: 'ai-assistant',
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
        },
      },
    );

    expect(saveSessionRes.changedKeys).toEqual(['aiChatSessions']);
    expect(fakeStore.write).toHaveBeenCalledTimes(1);
    expect(mainWindow.webContents.send).not.toHaveBeenCalledWith('db:updated', expect.anything());
    expect(floatingWindow.webContents.send).toHaveBeenCalledTimes(1);
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'aiChatSessions',
      value: [expect.objectContaining({ id: 'session-1', title: '新对话' })],
    });

    floatingWindow.webContents.send.mockClear();
    fakeStore.write.mockClear();

    // 重复保存相同会话（无实际变更）：不写盘、不广播 db:updated
    const noopRes = await chatMutateHandler!(
      mainEvent,
      {
        type: 'saveSession',
        session: {
          id: 'session-1',
          title: '新对话',
          source: 'ai-assistant',
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
        },
      },
    );
    expect(noopRes.changedKeys).toEqual([]);
    expect(fakeStore.write).not.toHaveBeenCalled();
    expect(floatingWindow.webContents.send).not.toHaveBeenCalled();

    // 追加消息后清空上下文：只广播实际变化的 aiChatSessions 与 aiChatMessages
    await chatMutateHandler!(
      mainEvent,
      {
        type: 'appendMessage',
        message: {
          id: 'msg-1',
          sessionId: 'session-1',
          role: 'user',
          createdAt: now,
          status: 'complete',
          blocks: [{ kind: 'text', text: '测试消息' }],
        },
      },
    );
    floatingWindow.webContents.send.mockClear();

    const clearCtxRes = await chatMutateHandler!(
      mainEvent,
      {
        type: 'markContextCleared',
        sessionId: 'session-1',
        clearedAt: '2026-06-01T10:00:00.000Z',
      },
    );
    expect(clearCtxRes.changedKeys).toEqual(['aiChatSessions', 'aiChatMessages']);
    expect(floatingWindow.webContents.send).toHaveBeenCalledTimes(2);
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'aiChatSessions',
      value: expect.arrayContaining([
        expect.objectContaining({
          id: 'session-1',
          contextClearedAt: '2026-06-01T10:00:00.000Z',
        }),
      ]),
    });
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'aiChatMessages',
      value: expect.arrayContaining([
        expect.objectContaining({
          id: 'msg-1',
          contextExcluded: true,
        }),
      ]),
    });

    await expect(chatReadHandler!({}, { target: 'activeSessions' })).rejects.toThrow(/未授权/);
    const activeSessions = await chatReadHandler!(mainEvent, { target: 'activeSessions' });
    const sessionMessages = await chatReadHandler!(mainEvent, { target: 'messages', sessionId: 'session-1' });
    expect(activeSessions).toHaveLength(1);
    expect(sessionMessages).toHaveLength(1);
    expect(sessionMessages[0].contextExcluded).toBe(true);
  });

  it('keeps db:replace-all and db:clear-all compatible and serialized with db:chat-mutate', async () => {
    const mod = await import('./db');
    await mod.setupDB();

    const chatReadHandler = handlers.get('db:chat-read')!;
    const chatMutateHandler = handlers.get('db:chat-mutate')!;
    const replaceAllHandler = handlers.get('db:replace-all')!;
    const clearAllHandler = handlers.get('db:clear-all')!;

    let activeWrites = 0;
    let maxConcurrentWrites = 0;
    const writeOrder: string[] = [];

    fakeStore.write.mockImplementation(async () => {
      activeWrites += 1;
      maxConcurrentWrites = Math.max(maxConcurrentWrites, activeWrites);
      writeOrder.push(`write:${fakeStore.data.aiChatSessions?.length ?? 0}`);
      await new Promise((resolve) => setTimeout(resolve, 15));
      activeWrites -= 1;
    });

    const mainEvent = await registerAndCreateMainEvent();
    const now = '2026-06-01T09:00:00.000Z';
    const mutatePromise = chatMutateHandler(
      mainEvent,
      {
        type: 'saveSession',
        session: {
          id: 'before-replace',
          title: '旧会话',
          source: 'ai-assistant',
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
        },
      },
    );
    const replacePromise = replaceAllHandler(
      mainEvent,
      {
        tasks: [],
        habits: [],
        aiChatSessions: [
          {
            id: 'imported-session',
            title: '导入恢复会话',
            source: 'ai-assistant',
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
          },
        ],
      },
    );

    await Promise.all([mutatePromise, replacePromise]);
    expect(maxConcurrentWrites).toBe(1);
    expect(writeOrder).toEqual(['write:1', 'write:1']);

    const afterReplace = await chatReadHandler(mainEvent, { target: 'sessions' });
    expect(afterReplace.map((session: { id: string }) => session.id)).toEqual(['imported-session']);

    await clearAllHandler(mainEvent, { keepSettings: true });
    const afterClear = await chatReadHandler(mainEvent, { target: 'sessions' });
    expect(afterClear).toEqual([]);
  });

  it('AUD-086: db:clear-all passes event.sender to broadcastAllDBCollections so initiating window receives no duplicate broadcast', async () => {
    const mainWindow = new BrowserWindowMock();
    const floatingWindow = new BrowserWindowMock();
    const mod = await import('./db');
    await mod.setupDB();

    const clearAllHandler = handlers.get('db:clear-all')!;
    const mainEvent = await registerAndCreateMainEvent(mainWindow, floatingWindow);
    mainWindow.webContents.send.mockClear();
    floatingWindow.webContents.send.mockClear();

    await clearAllHandler(mainEvent, { keepSettings: false });

    expect(mainWindow.webContents.send).not.toHaveBeenCalled();
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'tasks',
      value: [],
    });
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'settings',
      value: undefined,
    });
    // XV-01: broadcastAllDBCollections also sends full-refresh sentinel { key: 'all', value: null } to main windows
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'all',
      value: null,
    });
  });

  it('exports enqueueMainDBWrite and broadcastDBUpdated for external main-process serialization', async () => {
    const mainWindow = new BrowserWindowMock();
    const floatingWindow = new BrowserWindowMock();
    const mod = await import('./db');
    await mod.setupDB();

    let activeTasks = 0;
    let maxConcurrent = 0;
    const order: number[] = [];

    await Promise.all([
      mod.enqueueMainDBWrite(async () => {
        activeTasks += 1;
        maxConcurrent = Math.max(maxConcurrent, activeTasks);
        await new Promise((resolve) => setTimeout(resolve, 10));
        order.push(1);
        activeTasks -= 1;
      }),
      mod.enqueueMainDBWrite(async () => {
        activeTasks += 1;
        maxConcurrent = Math.max(maxConcurrent, activeTasks);
        order.push(2);
        activeTasks -= 1;
      }),
    ]);

    expect(maxConcurrent).toBe(1);
    expect(order).toEqual([1, 2]);

    mod.broadcastDBUpdated(null, 'journals', { '2026-06-05': { date: '2026-06-05', lifeLog: 'ok' } });
    expect(mainWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'journals',
      value: { '2026-06-05': { date: '2026-06-05', lifeLog: 'ok' } },
    });
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'journals',
      value: { '2026-06-05': { date: '2026-06-05', lifeLog: 'ok' } },
    });
  });

  it('IPC-07: trims db:read and db:updated by window role (focusFloating gets settings only; overlay/notes-export receive no db:updated)', async () => {
    const senderGuard = await import('./ipcSenderGuard');
    const mainWindow = new BrowserWindowMock();
    const floatingWindow = new BrowserWindowMock();
    floatingWindow.webContents.getURL.mockReturnValue('http://localhost:5173/?focusFloating=1');
    const overlayWindow = new BrowserWindowMock();
    overlayWindow.webContents.getURL.mockReturnValue('http://localhost:5173/?focusLockOverlay=1');
    const exportWindow = new BrowserWindowMock();
    exportWindow.webContents.getURL.mockReturnValue('http://localhost:5173/?notes-export=1&filePath=a.md');
    const summaryExportWindow = new BrowserWindowMock();
    summaryExportWindow.webContents.getURL.mockReturnValue('http://localhost:5173/?summary-export=1&jobId=j1');

    senderGuard.registerMainWindowSender(mainWindow.webContents);
    senderGuard.registerAuxiliaryWindowSender(floatingWindow.webContents, 'focus-floating');
    senderGuard.registerAuxiliaryWindowSender(overlayWindow.webContents, 'focus-lock-overlay');
    senderGuard.registerAuxiliaryWindowSender(exportWindow.webContents, 'notes-export');
    senderGuard.registerAuxiliaryWindowSender(summaryExportWindow.webContents, 'summary-export');

    const mod = await import('./db');
    await mod.setupDB();
    fakeStore.data.journals = { '2026-06-05': { date: '2026-06-05', lifeLog: '私密日记' } };
    fakeStore.data.aiChatMessages = [{ id: 'm1', content: '私密对话' }];
    fakeStore.data.reflectionLetters = [{ id: 'r1', title: '私密回顾' }];

    const readHandler = handlers.get('db:read')!;
    const floatingSnapshot = await readHandler({
      sender: floatingWindow.webContents,
      senderFrame: { parent: null },
    });
    expect(Object.keys(floatingSnapshot)).toEqual(['settings']);
    expect(floatingSnapshot).not.toHaveProperty('journals');
    expect(floatingSnapshot).not.toHaveProperty('aiChatMessages');
    expect(floatingSnapshot).not.toHaveProperty('reflectionLetters');

    const mainSnapshot = await readHandler({
      sender: mainWindow.webContents,
      senderFrame: { parent: null },
    });
    expect(mainSnapshot).toHaveProperty('journals');

    mainWindow.webContents.send.mockClear();
    floatingWindow.webContents.send.mockClear();
    overlayWindow.webContents.send.mockClear();
    exportWindow.webContents.send.mockClear();
    summaryExportWindow.webContents.send.mockClear();

    mod.broadcastDBUpdated(null, 'journals', fakeStore.data.journals);
    expect(mainWindow.webContents.send).toHaveBeenCalledTimes(1);
    expect(floatingWindow.webContents.send).not.toHaveBeenCalled();
    expect(overlayWindow.webContents.send).not.toHaveBeenCalled();
    expect(exportWindow.webContents.send).not.toHaveBeenCalled();
    expect(summaryExportWindow.webContents.send).not.toHaveBeenCalled();

    mod.broadcastDBUpdated(null, 'settings', fakeStore.data.settings);
    expect(mainWindow.webContents.send).toHaveBeenCalledTimes(2);
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'settings',
      value: fakeStore.data.settings,
    });
    expect(overlayWindow.webContents.send).not.toHaveBeenCalled();
    expect(exportWindow.webContents.send).not.toHaveBeenCalled();
    expect(summaryExportWindow.webContents.send).not.toHaveBeenCalled();
  });

  it('passes dayStartHour logical today to project migration/sync so pre-boundary hours do not activate next-day projects (TASK-04)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-11T01:30:00'));

    const mod = await import('./db');
    const normalized = mod.normalizeStoredDBSnapshot({
      tasks: [
        {
          id: 'proj-tomorrow',
          title: '明日启动项目',
          status: 'todo',
          dateMode: 'progress',
          startDate: '2026-05-11',
          progressConfig: { type: 'count', unit: '页', targetCount: 10, currentCount: 0 },
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-05-10T10:00:00.000Z',
          updatedAt: '2026-05-10T10:00:00.000Z',
        } as any,
      ],
      settings: {
        schedule: {
          startHour: 7,
          endHour: 23,
          startOfWeek: 1,
          dayStartHour: 4,
          timeFormat: '24h',
          dateFormat: 'YYYY-MM-DD',
          dateSeparator: '-',
        },
      } as any,
    });

    // dayStartHour=4，05-11 01:30 仍属逻辑日 05-10，因此 startDate=05-11 的项目不得提前变为 in_progress
    expect(normalized.tasks[0]?.projectMeta?.status).toBe('not_started');
    vi.useRealTimers();
  });

  it('purges deleted tasks older than 7 days on setupDB load, keeping recent or invalid deletedAt safely (TASK-13, D-11)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lm-db-purge-'));
    tempDirs.push(dir);
    writeFileSync(path.join(dir, 'lifemanager.db'), 'sqlite-mock-stub', 'utf8');
    appMock.getPath.mockImplementationOnce((name: string) =>
      name === 'userData' ? dir : path.dirname(dir),
    );

    const nowMs = Date.parse('2026-12-19T12:00:00.000Z');
    fakeStore.write.mockImplementation(async () => undefined);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(nowMs);

    sqliteOpenMock.mockImplementationOnce(() => {
      fakeStore.data = {
        tasks: [
          { id: 't-active', title: '正常任务', status: 'todo', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null },
          { id: 't-expired', title: '超 7 天任务', status: 'todo', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: '2026-12-11T11:59:59.000Z' },
          { id: 't-exact-7d', title: '刚好 7 天任务', status: 'todo', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: '2026-12-12T12:00:00.000Z' },
          { id: 't-invalid', title: '非法删除时间', status: 'todo', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: 'not-a-date' },
        ],
        habits: [],
        journals: {},
      } as any;
      return fakeStore;
    });

    const mod = await import('./db');
    await mod.setupDB();

    expect(fakeStore.data.tasks.map((t: { id: string }) => t.id)).toEqual([
      't-active',
      't-exact-7d',
      't-invalid',
    ]);
    expect(fakeStore.write).toHaveBeenCalledTimes(1);

    // 幂等性校验：再次清理不应再删除任何条目
    const secondPurge = mod.purgeExpiredDeletedTasks(fakeStore.data.tasks, nowMs);
    expect(secondPurge.purgedCount).toBe(0);
    expect(secondPurge.tasks).toHaveLength(3);

    vi.useRealTimers();
  });

  it('sanitizes invalid progressConfig total/currentCount and cleans orphaned task dependents during snapshot normalization (RC-6)', async () => {
    const mod = await import('./db');
    const nowIso = '2026-12-22T08:00:00.000Z';

    const normalized = mod.normalizeStoredDBSnapshot({
      tasks: [
        {
          id: 'task-dirty-1',
          title: '脏进度任务 A',
          status: 'todo',
          dateMode: 'progress',
          startDate: '2026-12-22',
          progressConfig: {
            type: 'count',
            total: null as unknown as number,
            unit: '章',
            currentCount: 5,
          },
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'task-dirty-2',
          title: '脏进度任务 B',
          status: 'todo',
          dateMode: 'progress',
          startDate: '2026-12-22',
          progressConfig: {
            type: 'count',
            total: -10,
            unit: '题',
            currentCount: -2,
          },
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
      progressRecords: [
        {
          id: 'pr-valid',
          taskId: 'task-dirty-1',
          date: '2026-12-22',
          unitType: 'count',
          delta: 1,
          createdAt: nowIso,
        },
        {
          id: 'pr-orphan',
          taskId: 'task-gone-forever',
          date: '2026-12-22',
          unitType: 'count',
          delta: 2,
          createdAt: nowIso,
        },
      ],
      taskOccurrences: [
        {
          id: 'occ-valid',
          taskId: 'task-dirty-1',
          occurrenceDate: '2026-12-22',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'occ-orphan',
          taskId: 'task-gone-forever',
          occurrenceDate: '2026-12-22',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
      courses: [
        {
          id: 'course-1',
          name: '高等数学',
          color: '#1688be',
          semesterId: 'sem-1',
          schedule: [],
          linkedTaskIds: ['task-dirty-1', 'task-gone-forever'],
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
      dietRecords: [
        {
          id: 'diet-cal-keep',
          date: '2026-12-22',
          time: '12:00',
          type: 'lunch',
          name: '牛肉饭',
          tags: [],
          calories: 650,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
    });

    expect(normalized.tasks.find((t) => t.id === 'task-dirty-1')?.progressConfig).toMatchObject({
      total: 5,
      currentCount: 5,
    });
    expect(normalized.tasks.find((t) => t.id === 'task-dirty-2')?.progressConfig).toMatchObject({
      total: 1,
      currentCount: 0,
    });
    expect(normalized.progressRecords?.map((r) => r.id)).toEqual(['pr-valid']);
    expect(normalized.taskOccurrences?.map((r) => r.id)).toEqual(['occ-valid']);
    expect(normalized.courses[0]?.linkedTaskIds).toEqual(['task-dirty-1']);
    expect(normalized.dietRecords[0]?.calories).toBe(650);
  });

  it('restores previous in-memory db.data when db:clear-all fails on db.write() so subsequent saves preserve all prior data (STOR-1)', async () => {
    const mainWindow = new BrowserWindowMock();
    const floatingWindow = new BrowserWindowMock();
    const mod = await import('./db');
    await mod.setupDB();

    const readHandler = handlers.get('db:read')!;
    const updateHandler = handlers.get('db:update')!;
    const clearAllHandler = handlers.get('db:clear-all')!;
    const onDatabaseCleared = vi.fn();
    mod.setDbLifecycleHooks({ onDatabaseCleared });

    const mainEvent = await registerAndCreateMainEvent(mainWindow);
    const iso = '2026-12-24T08:00:00.000Z';
    await updateHandler(mainEvent, 'tasks', [
      {
        id: 'task-preserve-1',
        title: '重要任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      },
    ]);
    await updateHandler(mainEvent, 'journals', {
      '2026-12-24': { date: '2026-12-24', lifeLog: '今天很有收获', updatedAt: iso },
    });

    const snapshotBeforeClear = await readHandler({});
    floatingWindow.webContents.send.mockClear();
    fakeStore.write.mockRejectedValueOnce(new Error('SQLITE_FULL: database or disk is full'));

    await expect(clearAllHandler(mainEvent, { keepSettings: false })).rejects.toThrow(/SQLITE_FULL/);

    expect(onDatabaseCleared).not.toHaveBeenCalled();
    expect(floatingWindow.webContents.send).not.toHaveBeenCalled();
    expect(await readHandler({})).toEqual(snapshotBeforeClear);

    // Subsequent unrelated save must still persist all prior data instead of an emptied snapshot
    await mod.updateMainDBUiZoomFactor(1.1);
    const snapshotAfterFollowup = await readHandler({});
    expect(snapshotAfterFollowup.tasks.map((t: { id: string }) => t.id)).toEqual(['task-preserve-1']);
    expect(snapshotAfterFollowup.habits).toHaveLength(3);
    expect(snapshotAfterFollowup.journals['2026-12-24']?.lifeLog).toBe('今天很有收获');
    expect(snapshotAfterFollowup.settings?.interface.uiZoomFactor).toBe(1.1);
  });

  it('restores previous in-memory db.data when db:update, db:write, or updateMainDBUiZoomFactor fail on db.write() (STOR-1)', async () => {
    const mainWindow = new BrowserWindowMock();
    const floatingWindow = new BrowserWindowMock();
    const mod = await import('./db');
    await mod.setupDB();

    const readHandler = handlers.get('db:read')!;
    const updateHandler = handlers.get('db:update')!;
    const writeHandler = handlers.get('db:write')!;
    const mainEvent = await registerAndCreateMainEvent(mainWindow);
    const iso = '2026-12-24T08:00:00.000Z';

    await updateHandler(mainEvent, 'tasks', [
      {
        id: 'task-clean',
        title: '初始任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      },
    ]);
    const initialZoom = (await readHandler({})).settings?.interface.uiZoomFactor ?? 1;

    // 1) db:update failure (e.g., UNIQUE constraint) must roll back in-memory tasks and skip broadcast
    floatingWindow.webContents.send.mockClear();
    fakeStore.write.mockRejectedValueOnce(
      new Error('SQLITE_CONSTRAINT_UNIQUE: UNIQUE constraint failed: tasks.ext_id'),
    );
    await expect(
      updateHandler(mainEvent, 'tasks', [
        { id: 'dup-id', title: '重复1', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: iso, updatedAt: iso },
        { id: 'dup-id', title: '重复2', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: iso, updatedAt: iso },
      ]),
    ).rejects.toThrow(/SQLITE_CONSTRAINT_UNIQUE/);
    expect(floatingWindow.webContents.send).not.toHaveBeenCalled();
    expect((await readHandler({})).tasks.map((t: { id: string }) => t.id)).toEqual(['task-clean']);

    // 2) db:write failure must roll back in-memory snapshot
    fakeStore.write.mockRejectedValueOnce(new Error('SQLITE_BUSY: database is locked'));
    await expect(writeHandler(mainEvent, { tasks: [], habits: [] })).rejects.toThrow(/SQLITE_BUSY/);
    expect((await readHandler({})).tasks.map((t: { id: string }) => t.id)).toEqual(['task-clean']);
    expect((await readHandler({})).habits).toHaveLength(3);

    // 3) updateMainDBUiZoomFactor failure must roll back in-memory settings and skip broadcast
    floatingWindow.webContents.send.mockClear();
    fakeStore.write.mockRejectedValueOnce(new Error('SQLITE_BUSY: database is locked'));
    await expect(mod.updateMainDBUiZoomFactor(1.3)).rejects.toThrow(/SQLITE_BUSY/);
    expect(floatingWindow.webContents.send).not.toHaveBeenCalled();
    expect((await readHandler({})).settings?.interface.uiZoomFactor).toBe(initialZoom);

    // 4) Subsequent valid save succeeds and preserves all unpoisoned prior state
    await updateHandler(mainEvent, 'journals', {
      '2026-12-24': { date: '2026-12-24', lifeLog: '后续正常写入', updatedAt: iso },
    });
    const afterRecovery = await readHandler({});
    expect(afterRecovery.tasks.map((t: { id: string }) => t.id)).toEqual(['task-clean']);
    expect(afterRecovery.habits).toHaveLength(3);
    expect(afterRecovery.settings?.interface.uiZoomFactor).toBe(initialZoom);
    expect(afterRecovery.journals['2026-12-24']?.lifeLog).toBe('后续正常写入');
  });

  it('CORE-7: enforces assertMainWindowSender on db:write, db:update, and db:chat-mutate, validates collection keys, and broadcasts db:updated on db:write', async () => {
    const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
    const senderGuard = await import('./ipcSenderGuard');
    try {
      senderGuard.resetIpcSenderRegistryForTests();
      const mainWindow = new BrowserWindowMock();
      const secondMainWindow = new BrowserWindowMock();
      const floatingWindow = new BrowserWindowMock();
      const mainSender = Object.assign(mainWindow.webContents, {
        getURL: () => 'http://localhost:5173/',
        isDestroyed: () => false,
      });
      secondMainWindow.webContents.getURL.mockReturnValue('http://localhost:5173/');
      const auxSender = Object.assign(floatingWindow.webContents, {
        getURL: () => 'http://localhost:5173/?focusFloating=1',
        isDestroyed: () => false,
      });
      const foreignSender = {
        getURL: () => 'https://evil.example/',
        isDestroyed: () => false,
      };

      senderGuard.registerMainWindowSender(mainSender);
      senderGuard.registerAuxiliaryWindowSender(secondMainWindow.webContents, 'main' as never);
      senderGuard.registerAuxiliaryWindowSender(auxSender);

      const mod = await import('./db');
      await mod.setupDB();

      const writeHandler = handlers.get('db:write')!;
      const updateHandler = handlers.get('db:update')!;
      const chatMutateHandler = handlers.get('db:chat-mutate')!;

      // Auxiliary, foreign, and subframe senders must be blocked on all three write IPCs
      for (const badEvent of [
        { sender: auxSender, senderFrame: { parent: null } },
        { sender: foreignSender, senderFrame: { parent: null } },
        { sender: mainSender, senderFrame: { parent: {} } },
      ]) {
        await expect(writeHandler(badEvent, { tasks: [] })).rejects.toThrow(/未授权|子框架/);
        await expect(updateHandler(badEvent, 'tasks', [])).rejects.toThrow(/未授权|子框架/);
        await expect(
          chatMutateHandler(badEvent, { type: 'deleteSession', sessionId: 's1' }),
        ).rejects.toThrow(/未授权|子框架/);
      }

      // Invalid collection keys and non-object payloads must be rejected
      await expect(
        updateHandler({ sender: mainSender, senderFrame: { parent: null } }, 'invalidCollection' as any, []),
      ).rejects.toThrow(/Invalid DB collection key/);
      await expect(
        writeHandler({ sender: mainSender, senderFrame: { parent: null } }, { unknownKey: [] } as any),
      ).rejects.toThrow(/Invalid DB collection key/);
      await expect(
        writeHandler({ sender: mainSender, senderFrame: { parent: null } }, null as any),
      ).rejects.toThrow(/Invalid DB payload/);

      // Authorized main window db:write succeeds and broadcasts db:updated to other main-role windows only (not sender or focusFloating)
      mainWindow.webContents.send.mockClear();
      secondMainWindow.webContents.send.mockClear();
      floatingWindow.webContents.send.mockClear();
      const iso = '2026-12-24T09:00:00.000Z';
      const written = await writeHandler(
        { sender: mainSender, senderFrame: { parent: null } },
        {
          tasks: [
            {
              id: 'task-written-1',
              title: '通过 db:write 写入',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              createdAt: iso,
              updatedAt: iso,
            },
          ],
          courses: [],
        },
      );

      expect(written.tasks.map((t: { id: string }) => t.id)).toEqual(['task-written-1']);
      expect(mainWindow.webContents.send).not.toHaveBeenCalledWith('db:updated', expect.anything());
      expect(floatingWindow.webContents.send).not.toHaveBeenCalledWith('db:updated', expect.anything());
      expect(secondMainWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
        key: 'tasks',
        value: expect.arrayContaining([expect.objectContaining({ id: 'task-written-1' })]),
      });
      expect(secondMainWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
        key: 'courses',
        value: [],
      });
    } finally {
      senderGuard.resetIpcSenderRegistryForTests();
      if (prevDevUrl === undefined) delete process.env.VITE_DEV_SERVER_URL;
      else process.env.VITE_DEV_SERVER_URL = prevDevUrl;
    }
  });

  it('T03-01: refuses to fall back to blank db.json when existing lifemanager.db fails with lock or permission/readonly errors', async () => {
    for (const openErr of [
      Object.assign(new Error('SQLITE_BUSY: database is locked'), { code: 'SQLITE_BUSY' }),
      Object.assign(new Error('SQLITE_READONLY: attempt to write a readonly database'), { code: 'SQLITE_READONLY' }),
      Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
    ]) {
      vi.resetModules();
      handlers.clear();
      jsonFilePresetMock.mockClear();

      const dir = mkdtempSync(path.join(tmpdir(), 'lm-t0301-no-fallback-'));
      tempDirs.push(dir);
      const sqlitePath = path.join(dir, 'lifemanager.db');
      const jsonPath = path.join(dir, 'db.json');
      writeFileSync(sqlitePath, 'existing-sqlite-bytes', 'utf8');

      appMock.getPath.mockImplementation((name: string) =>
        name === 'userData' ? dir : path.dirname(dir),
      );
      sqliteOpenMock.mockImplementation(() => {
        throw openErr;
      });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      try {
        const mod = await import('./db');
        await expect(mod.setupDB()).rejects.toThrow();
        expect(jsonFilePresetMock).not.toHaveBeenCalled();
        expect(existsSync(jsonPath)).toBe(false);
        expect(readdirSync(dir).filter((f) => f.includes('corrupt-'))).toEqual([]);
      } finally {
        sqliteOpenMock.mockImplementation(() => fakeStore);
        appMock.getPath.mockImplementation((name: string) =>
          name === 'userData' ? 'C:\\Users\\sky\\AppData\\Roaming\\lifemanager' : 'C:\\Users\\sky',
        );
        errorSpy.mockRestore();
      }
    }
  });

  it('T03-01: attempts re-migration from existing db.json when corrupted lifemanager.db is archived', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lm-t0301-remigrate-'));
    tempDirs.push(dir);
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const jsonPath = path.join(dir, 'db.json');
    writeFileSync(sqlitePath, 'corrupt-db-bytes', 'utf8');
    writeFileSync(jsonPath, JSON.stringify({ tasks: [], habits: [] }), 'utf8');

    appMock.getPath.mockImplementation((name: string) =>
      name === 'userData' ? dir : path.dirname(dir),
    );
    sqliteOpenMock.mockImplementationOnce(() => {
      throw Object.assign(new Error('SQLITE_NOTADB: file is not a database'), { code: 'SQLITE_NOTADB' });
    });

    const migrateMock = vi.fn(async () => {
      fakeStore.data = { tasks: [{ id: 'recovered-from-json', title: 'Recovered', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z' }], habits: [], journals: {} };
      return fakeStore;
    });
    const archiveMock = vi.fn((target: string) => `${target}.corrupt-mock`);
    vi.doMock('./storage/jsonMigrator', () => ({
      migrateJsonToSqlite: migrateMock,
      archiveCorruptSqliteFile: archiveMock,
    }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      const mod = await import('./db');
      await mod.setupDB();
      expect(archiveMock).toHaveBeenCalledWith(sqlitePath);
      expect(migrateMock).toHaveBeenCalledWith(jsonPath, sqlitePath, expect.any(Object));
      expect(fakeStore.data.tasks.map((t: { id: string }) => t.id)).toEqual(['recovered-from-json']);
    } finally {
      vi.doUnmock('./storage/jsonMigrator');
      errorSpy.mockRestore();
    }
  });

  it('T03-02: db:write merges settings patch, tracks monotonic per-collection generations, and guards stale writes', async () => {
    const mod = await import('./db');
    await mod.setupDB();
    const mainEvent = await registerAndCreateMainEvent();

    const writeHandler = handlers.get('db:write')!;
    const updateHandler = handlers.get('db:update')!;
    const getGenerationsHandler = handlers.get('db:get-generations')!;

    expect(mod.getCollectionGeneration('settings')).toBe(0);
    expect(mod.getCollectionGeneration('tasks')).toBe(0);

    // 1) db:write on settings merges via mergeSettingsPatch instead of blind overwrite
    await updateHandler(mainEvent, 'settings', {
      general: { username: 'Sky', theme: 'soil' },
      schedule: { dayStartHour: 4 },
    });
    expect(mod.getCollectionGeneration('settings')).toBe(1);
    expect(mod.getCollectionGeneration('tasks')).toBe(0);

    const afterPatch = await writeHandler(mainEvent, {
      settings: { general: { username: 'SkyUpdated' } } as any,
    });
    expect(afterPatch.settings.general.username).toBe('SkyUpdated');
    expect(afterPatch.settings.general.theme).toBe('soil');
    expect(afterPatch.settings.schedule.dayStartHour).toBe(4);
    expect(mod.getCollectionGeneration('settings')).toBe(2);

    // 2) Stale expectedGeneration rejects with DB_GENERATION_CONFLICT
    const gensBeforeTasks = await getGenerationsHandler();
    expect(gensBeforeTasks.collectionGenerations.settings).toBe(2);
    expect(gensBeforeTasks.collectionGenerations.tasks).toBe(0);

    const iso1 = '2026-12-25T08:00:00.000Z';
    const iso2 = '2026-12-25T09:00:00.000Z';
    await updateHandler(
      mainEvent,
      'tasks',
      [{ id: 't-concurrent', title: '并发新增', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: iso1, updatedAt: iso1 }],
      { expectedGeneration: 0 },
    );
    expect(mod.getCollectionGeneration('tasks')).toBe(1);

    await expect(
      updateHandler(
        mainEvent,
        'tasks',
        [{ id: 't-stale', title: '过期覆写', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: iso2, updatedAt: iso2 }],
        { expectedGeneration: 0 },
      ),
    ).rejects.toThrow(/并发更新冲突/);

    // 3) conflictMode: 'merge-by-id' merges concurrent additions instead of dropping them
    const merged = await updateHandler(
      mainEvent,
      'tasks',
      [{ id: 't-stale', title: '合并新增', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: iso2, updatedAt: iso2 }],
      { expectedGeneration: 0, conflictMode: 'merge-by-id' },
    );
    expect(merged.tasks.map((t: { id: string }) => t.id)).toEqual(['t-concurrent', 't-stale']);
    expect(mod.getCollectionGeneration('tasks')).toBe(2);
  });

  it('T03-04: serializes prepareForDestructiveChange inside enqueueDBWrite and continues post-clear hooks if clearV2Tables throws', async () => {
    const mod = await import('./db');
    await mod.setupDB();
    const mainEvent = await registerAndCreateMainEvent();

    const clearAllHandler = handlers.get('db:clear-all')!;
    const replaceAllHandler = handlers.get('db:replace-all')!;
    const events: string[] = [];

    const reconcileJournalMirror = vi.fn(async () => {
      events.push('reconcile');
    });
    const purgeExternalUndoHistory = vi.fn(async () => {
      events.push('purgeUndo');
    });
    const clearFocusDeferralTray = vi.fn(() => {
      events.push('clearTray');
    });
    const onDatabaseCleared = vi.fn(() => {
      events.push('onDatabaseCleared');
    });
    const prepareForDestructiveChange = vi.fn(async (reason: string) => {
      events.push(`prepare:${reason}`);
    });

    mod.setDbLifecycleHooks({
      prepareForDestructiveChange,
      reconcileJournalMirror,
      purgeExternalUndoHistory,
      clearFocusDeferralTray,
      onDatabaseCleared,
    });

    // Attach fake sqliteDb whose pragma throws inside clearV2Tables
    (fakeStore as any).getDatabase = () => ({
      open: true,
      pragma: () => {
        throw new Error('simulated v2 pragma error');
      },
      prepare: () => ({ all: () => [] }),
    });

    // Enqueue a prior write so we prove prepareForDestructiveChange waits for the DB write lock
    const priorWrite = mod.enqueueMainDBWrite(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      events.push('priorWriteDone');
    });
    const clearPromise = clearAllHandler(mainEvent, { keepSettings: true });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await Promise.all([priorWrite, clearPromise]);
      expect(events.indexOf('priorWriteDone')).toBeLessThan(events.indexOf('prepare:clear-all'));
      expect(reconcileJournalMirror).toHaveBeenCalledTimes(1);
      expect(purgeExternalUndoHistory).toHaveBeenCalledTimes(1);
      expect(clearFocusDeferralTray).toHaveBeenCalledTimes(1);
      expect(onDatabaseCleared).toHaveBeenCalledTimes(1);

      events.length = 0;
      await replaceAllHandler(mainEvent, { tasks: [], habits: [] });
      expect(events).toContain('prepare:replace-all');
      expect(reconcileJournalMirror).toHaveBeenCalledTimes(2);
      expect(purgeExternalUndoHistory).toHaveBeenCalledTimes(2);
      expect(clearFocusDeferralTray).toHaveBeenCalledTimes(2);
      expect(onDatabaseCleared).toHaveBeenCalledTimes(2);
    } finally {
      delete (fakeStore as any).getDatabase;
      errorSpy.mockRestore();
    }
  });
});
