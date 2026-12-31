// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const browserWindowInstances: BrowserWindowMock[] = [];
let capturedSecondInstanceHandler: ((commandLine?: string[], workingDirectory?: string) => void) | null = null;
let capturedTrayRestoreMainWindow: (() => void) | null = null;
let currentUserDataDir = '';
const mockStoreData = new Map<string, unknown>();
let onHeadersReceivedCallback:
  | ((
      details: { url: string; resourceType: string; responseHeaders?: Record<string, string | string[]> },
      callback: (res: { responseHeaders?: Record<string, string | string[]> }) => void,
    ) => void)
  | null = null;

const trayManagerInstance = {
  attachWindow: vi.fn(),
  handleWindowClose: vi.fn(async () => {}),
  showMainWindow: vi.fn(() => capturedTrayRestoreMainWindow?.()),
  markQuitting: vi.fn(),
  cancelQuit: vi.fn(),
  setExternalAgentNotice: vi.fn(),
  destroyTray: vi.fn(() => {
    trayManagerInstance.dispose();
  }),
  dispose: vi.fn(),
};

const createTrayManagerMock = vi.fn((options: { restoreMainWindow?: () => void }) => {
  capturedTrayRestoreMainWindow = options.restoreMainWindow ?? null;
  return trayManagerInstance;
});

const registerSingleInstanceGuardMock = vi.fn((
  _app: unknown,
  onSecondInstance: (commandLine?: string[], workingDirectory?: string) => void,
) => {
  capturedSecondInstanceHandler = onSecondInstance;
  return true;
});

const appMock = {
  whenReady: vi.fn(() => Promise.resolve()),
  on: vi.fn(),
  quit: vi.fn(),
  relaunch: vi.fn(),
  setPath: vi.fn(),
  setAppUserModelId: vi.fn(),
  requestSingleInstanceLock: vi.fn(() => true),
  getAppPath: vi.fn(() => 'E:\\project\\code\\LifeManager'),
  getPath: vi.fn((name: string) => {
    if (name === 'userData') return currentUserDataDir || 'C:\\UserData';
    return currentUserDataDir ? path.join(currentUserDataDir, 'Documents') : 'C:\\Documents';
  }),
  getVersion: vi.fn(() => '2.3.0'),
  isPackaged: false,
};

const ipcMainMock = {
  on: vi.fn(),
  handle: vi.fn(),
  removeHandler: vi.fn(),
};

const protocolMock = {
  registerSchemesAsPrivileged: vi.fn(),
  handle: vi.fn(),
};

const dialogMock = {
  showMessageBox: vi.fn(async () => ({ response: 0 })),
  showErrorBox: vi.fn(),
  showSaveDialog: vi.fn(async () => ({ canceled: true, filePath: '' })),
  showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] as string[] })),
};

const shellMock = {
  openPath: vi.fn(async () => ''),
  openExternal: vi.fn(async () => {}),
};

const resizeSpy = vi.fn();
const toJpegSpy = vi.fn((_q?: number) => Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
const toPngSpy = vi.fn(() => Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
let mockImageSize = { width: 4000, height: 2000 };

const nativeImageMock = {
  createThumbnailFromPath: vi.fn(async () => ({
    isEmpty: () => false,
    toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  })),
  createFromPath: vi.fn(() => ({
    isEmpty: () => false,
    getSize: () => ({ width: 100, height: 100 }),
    resize: () => ({ toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]) }),
  })),
  createFromBuffer: vi.fn((buf: Buffer) => ({
    isEmpty: () => !buf || buf.byteLength === 0,
    getSize: () => mockImageSize,
    resize: (opts: { width: number; height: number; quality?: string }) => {
      resizeSpy(opts);
      return {
        toJPEG: (q?: number) => {
          toJpegSpy(q);
          return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
        },
        toPNG: () => {
          toPngSpy();
          return Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
        },
      };
    },
    toJPEG: (q?: number) => {
      toJpegSpy(q);
      return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
    },
    toPNG: () => {
      toPngSpy();
      return Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    },
  })),
};

const screenMock = {
  on: vi.fn(),
  off: vi.fn(),
  removeListener: vi.fn(),
  getAllDisplays: vi.fn(() => [
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    },
  ]),
  getPrimaryDisplay: vi.fn(() => ({
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  })),
  getDisplayMatching: vi.fn(() => ({
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  })),
};

let throwOnBrowserWindowConstruct = false;

class BrowserWindowMock {
  static getAllWindows = vi.fn(() => browserWindowInstances);
  static fromWebContents = vi.fn((sender: unknown) =>
    browserWindowInstances.find((win) => win.webContents === sender) ?? null,
  );

  id = browserWindowInstances.length + 1;
  currentUrl = 'http://localhost:5173/';
  maximized = false;
  webContents = {
    send: vi.fn(),
    setZoomFactor: vi.fn(),
    setZoomLevel: vi.fn(),
    getZoomFactor: vi.fn(() => 1.1),
    getURL: vi.fn(() => this.currentUrl),
    isLoadingMainFrame: vi.fn(() => false),
    isLoading: vi.fn(() => false),
    on: vi.fn(),
    once: vi.fn(),
    openDevTools: vi.fn(),
    isDestroyed: vi.fn(() => false),
  };
  on = vi.fn();
  once = vi.fn();
  loadURL = vi.fn(async (url: string) => {
    this.currentUrl = url;
  });
  loadFile = vi.fn(async (filePath: string, opts?: { query?: Record<string, string> }) => {
    const query = opts?.query ? `?${new URLSearchParams(opts.query).toString()}` : '';
    this.currentUrl = `file:///E:/project/code/LifeManager/${filePath.replace(/\\/g, '/')}${query}`;
  });
  setMenuBarVisibility = vi.fn();
  isDestroyed = vi.fn(() => false);
  isMinimized = vi.fn(() => false);
  isFullScreen = vi.fn(() => false);
  setFullScreen = vi.fn((enabled: boolean) => {
    this.isFullScreen.mockReturnValue(enabled);
  });
  isMaximized = vi.fn(() => this.maximized);
  maximize = vi.fn(() => {
    this.maximized = true;
  });
  unmaximize = vi.fn(() => {
    this.maximized = false;
  });
  minimize = vi.fn();
  setAlwaysOnTop = vi.fn();
  setSkipTaskbar = vi.fn();
  bounds = { x: 100, y: 100, width: 1200, height: 800 };
  contentBounds = { x: 100, y: 100, width: 1200, height: 800 };
  getBounds = vi.fn(() => this.bounds);
  getContentBounds = vi.fn(() => this.contentBounds);
  setBounds = vi.fn((b: typeof this.bounds) => {
    this.bounds = { ...b };
    this.contentBounds = { ...b };
  });
  setSize = vi.fn();
  setMinimumSize = vi.fn();
  setContentSize = vi.fn();
  setContentBounds = vi.fn();
  setPosition = vi.fn();
  restore = vi.fn();
  isVisible = vi.fn(() => true);
  show = vi.fn();
  hide = vi.fn();
  focus = vi.fn();
  close = vi.fn();

  constructor(public options: Record<string, unknown>) {
    if (throwOnBrowserWindowConstruct) {
      throw new Error('Simulated BrowserWindow creation failure');
    }
    browserWindowInstances.push(this);
  }
}

const sessionMock = {
  defaultSession: {
    setPermissionRequestHandler: vi.fn(),
    webRequest: {
      onHeadersReceived: vi.fn((cb) => {
        onHeadersReceivedCallback = cb;
      }),
    },
  },
};

vi.mock('electron', () => {
  const electronMock = {
    app: appMock,
    BrowserWindow: BrowserWindowMock,
    ipcMain: ipcMainMock,
    protocol: protocolMock,
    nativeImage: nativeImageMock,
    nativeTheme: { shouldUseDarkColors: false },
    dialog: dialogMock,
    shell: shellMock,
    screen: screenMock,
    powerMonitor: { on: vi.fn(), off: vi.fn(), removeListener: vi.fn() },
    session: sessionMock,
  };
  return { ...electronMock, default: electronMock };
});

vi.mock('electron-updater', () => ({
  autoUpdater: {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    on: vi.fn(),
    removeListener: vi.fn(),
    checkForUpdatesAndNotify: vi.fn(async () => undefined),
    checkForUpdates: vi.fn(async () => undefined),
    quitAndInstall: vi.fn(),
  },
}));

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn((key: string) => mockStoreData.get(key));
    set = vi.fn((key: string, value: unknown) => {
      mockStoreData.set(key, value);
    });
    delete = vi.fn((key: string) => {
      mockStoreData.delete(key);
    });
  },
}));

vi.mock('./safeStore', () => ({
  getSharedConfigStore: vi.fn(() => ({
    get: vi.fn((key: string) => mockStoreData.get(key)),
    set: vi.fn((key: string, value: unknown) => {
      mockStoreData.set(key, value);
    }),
    delete: vi.fn((key: string) => {
      mockStoreData.delete(key);
    }),
  })),
}));

vi.mock('./ai/secretStore', () => ({
  setupAiSecretStore: vi.fn(),
  getAiSecretStore: vi.fn(() => ({ readApiKey: () => '' })),
}));
vi.mock('./ai/runCancellation', () => ({
  cancelAllAIRuns: vi.fn(),
  setupAIRunCancellation: vi.fn(),
}));
vi.mock('./ai/streamBridge', () => ({ setupAIStreamBridge: vi.fn() }));
vi.mock('./ai/webSearch', () => ({ setupAIWebSearch: vi.fn() }));
vi.mock('./ai/modelDiscovery', () => ({ setupAIModelDiscovery: vi.fn() }));
vi.mock('./ai/providerValidation', () => ({ setupAIProviderValidation: vi.fn() }));
vi.mock('./ai/agentIpc', () => ({
  setupAIAgent: vi.fn(() => ({
    hasActiveRun: () => false,
    resetAfterDatabaseChange: vi.fn(),
    getToolBus: () => ({ listDefinitions: () => [], getTool: () => undefined }),
  })),
  getSharedAIAgentService: vi.fn(() => null),
  setExternalWriteLeaseGuard: vi.fn(),
}));
vi.mock('./ai/memoryIpc', () => ({
  setupAIMemory: vi.fn(),
  resetSharedAIMemoryCache: vi.fn(),
  setExternalWriteLeaseGuard: vi.fn(),
}));

const defaultMainDb = {
  data: {
    tasks: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    progressRecords: [],
    countdowns: [],
    journals: {},
    dailyStats: [],
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [],
    sleepRecords: [],
    dietRecords: [],
    waterRecords: [],
    aiChatSessions: [],
    aiChatMessages: [],
    aiActionProposals: [],
    aiActionExecutions: [],
    aiAssistantProfiles: [],
    aiExternalToolConfigs: [],
    reflectionLetters: [],
    settings: {
      general: {},
      interface: {},
      diet: { dailyWaterGoal: 2000 },
      schedule: { dayStartHour: 0 },
    },
  },
  write: vi.fn(async () => {}),
};

vi.mock('./db', () => ({
  getMainDB: vi.fn(() => defaultMainDb),
  getMainSqliteDatabase: vi.fn(() => null),
  getMainDBGeneration: vi.fn(() => 0),
  mutateMainDB: vi.fn(async (mutator) => {
    const draft = structuredClone(defaultMainDb.data);
    const { result } = mutator(draft);
    defaultMainDb.data = draft;
    return result;
  }),
  runWithMainDBWriteLock: vi.fn(async <T>(task: () => Promise<T>) => task()),
  clearV2Tables: vi.fn(),
  setDbLifecycleHooks: vi.fn(),
  broadcastDBUpdated: vi.fn(),
  broadcastAllDBCollections: vi.fn(),
  setExternalWriteLeaseGuard: vi.fn(),
  setBackupOperationInFlight: vi.fn(),
  isBackupOperationInFlight: vi.fn(() => false),
  assertNoBackupInFlight: vi.fn(),
  consumeStartupRecoveryNotice: vi.fn(() => null),
  normalizeImportedDBSnapshot: vi.fn((r: unknown) => r),
  normalizeStoredDBSnapshot: vi.fn((r: unknown) => r),
  replaceAllDBData: vi.fn(async (_db: unknown, snap: unknown) => snap),
  setupDB: vi.fn(async () => {}),
  swapMainSqliteFile: vi.fn(async () => {}),
  updateMainDBUiZoomFactor: vi.fn(async () => null),
}));

vi.mock('./journalLibrary', () => ({
  getJournalRoot: vi.fn(() => path.join(currentUserDataDir || 'C:\\UserData', 'Journals')),
  reconcileJournalLibraryMirror: vi.fn(async () => ({ removedFiles: 0, writtenFiles: 0 })),
  syncJournalMirror: vi.fn(async () => ''),
  drainJournalMirrorQueue: vi.fn(async () => {}),
  setExternalWriteLeaseGuard: vi.fn(),
  setupJournalLibraryHandlers: vi.fn(),
}));

vi.mock('./notes', () => ({
  cleanupAllExportWindows: vi.fn(),
  cleanupNotesWatcher: vi.fn(),
  collectNotesForFts: vi.fn(async () => []),
  getNotesRoot: vi.fn(() => path.join(currentUserDataDir || 'C:\\UserData', 'Notes')),
  resetNotesFtsInitialized: vi.fn(),
  resolveAuthorizedExportNoteMediaPaths: vi.fn((_n: string, paths: readonly string[]) => [...paths]),
  syncAllNotesFtsBestEffort: vi.fn(async () => {}),
  drainNotesRootQueue: vi.fn(async () => {}),
  setExternalWriteLeaseGuard: vi.fn(),
  setupNotesHandlers: vi.fn(),
}));

vi.mock('./features', () => ({ UPDATES_ENABLED: false }));
vi.mock('./trayManager', () => ({ createTrayManager: createTrayManagerMock }));
vi.mock('./safeMainProcessLogging', () => ({
  installSafeMainProcessLogging: vi.fn(),
  sanitizeErrorTextForRenderer: vi.fn((err: unknown, fallback = '检查更新失败，请稍后重试') =>
    err instanceof Error ? err.message : fallback,
  ),
  sanitizePathForLog: vi.fn((targetPath: string) => targetPath),
  sanitizeUrlForLog: vi.fn((rawUrl: string) => rawUrl),
}));
vi.mock('./singleInstance', () => ({ registerSingleInstanceGuard: registerSingleInstanceGuardMock }));
vi.mock('./notifications', () => ({
  createNotificationManager: vi.fn(() => ({
    startDailySummaryScheduler: vi.fn(),
    tickDailySummaryReminder: vi.fn(),
    syncFocusReminderState: vi.fn(),
    syncFocusSessionSnapshot: vi.fn(),
    dispose: vi.fn(),
  })),
}));

const originalArgv = [...process.argv];
const originalDevUrl = process.env.VITE_DEV_SERVER_URL;

const findHandle = (channel: string) =>
  ipcMainMock.handle.mock.calls.find(([c]) => c === channel)?.[1] as
    | ((event: unknown, ...args: any[]) => any)
    | undefined;

const findOn = (channel: string) =>
  ipcMainMock.on.mock.calls.find(([c]) => c === channel)?.[1] as
    | ((event: any, ...args: any[]) => void)
    | undefined;

const ev = (sender: unknown, parent: unknown = null) => ({
  sender,
  senderFrame: { parent },
});

describe('Batch 1B M6 black-box wiring in electron/main.ts', () => {
  beforeEach(() => {
    browserWindowInstances.length = 0;
    vi.clearAllMocks();
    vi.resetModules();
    capturedSecondInstanceHandler = null;
    capturedTrayRestoreMainWindow = null;
    onHeadersReceivedCallback = null;
    throwOnBrowserWindowConstruct = false;
    mockImageSize = { width: 4000, height: 2000 };
    mockStoreData.clear();
    currentUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-m6-test-'));
    process.argv = [...originalArgv];
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
  });

  afterEach(async () => {
    const beforeQuitCalls = appMock.on.mock.calls.filter(([e]) => e === 'before-quit');
    for (const [, listener] of beforeQuitCalls) {
      if (typeof listener === 'function') {
        (listener as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
      }
    }
    const willQuitCalls = appMock.on.mock.calls.filter(([e]) => e === 'will-quit');
    for (const [, listener] of willQuitCalls) {
      if (typeof listener === 'function') {
        (listener as () => void)();
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
    process.argv = [...originalArgv];
    if (originalDevUrl === undefined) {
      delete process.env.VITE_DEV_SERVER_URL;
    } else {
      process.env.VITE_DEV_SERVER_URL = originalDevUrl;
    }
    if (currentUserDataDir) {
      fs.rmSync(currentUserDataDir, { recursive: true, force: true });
      currentUserDataDir = '';
    }
  });

  it('AUD-019: separates folder vs file media grants, guards list/revoke, prunes missing grants on startup, and enforces nosniff + SVG sandbox headers', async () => {
    const externalMediaBase = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-m6-extmedia-'));
    try {
      const mediaDir = path.join(externalMediaBase, 'custom-media');
      const nestedDir = path.join(mediaDir, 'nested');
      const fileOnlyDir = path.join(externalMediaBase, 'single-files');
      fs.mkdirSync(nestedDir, { recursive: true });
      fs.mkdirSync(fileOnlyDir, { recursive: true });

      const rootPng = path.join(nestedDir, 'bg.png');
      const siblingSecret = path.join(fileOnlyDir, 'secret-sibling.png');
      const pickedFile = path.join(fileOnlyDir, 'picked.png');
      const rootSvg = path.join(mediaDir, 'vector.svg');
      const staleMissing = path.join(fileOnlyDir, 'gone.png');
      fs.writeFileSync(rootPng, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0x00, 0x01]));
      fs.writeFileSync(siblingSecret, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      fs.writeFileSync(pickedFile, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      fs.writeFileSync(rootSvg, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');

      // Seed stale grant before startup so startup pruning runs
      const grantsPath = path.join(currentUserDataDir, 'media-roots.json');
      fs.writeFileSync(
        grantsPath,
        JSON.stringify({
          version: 2,
          roots: [],
          files: [{ path: staleMissing, allowSvg: false }],
        }),
        'utf-8',
      );

      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      const mediaSelect = findHandle('media:select')!;
      const listGrants = findHandle('media:list-grants')!;
      const revokeGrant = findHandle('media:revoke-grant')!;
      const protocolHandler = protocolMock.handle.mock.calls.find(([s]) => s === 'lifemanager-file')?.[1] as
        | ((req: { url: string; headers: Headers }) => Promise<Response>)
        | undefined;

      expect(listGrants(ev(mainWin.webContents))).toEqual({ version: 2, roots: [], files: [] });

      // Folder mode -> root grant only (allowSvg: false)
      dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [mediaDir] });
      await mediaSelect(ev(mainWin.webContents), { kind: 'background', mode: 'folder' });

      // File mode -> file grant only (sibling file in same dir remains inaccessible)
      dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [pickedFile] });
      await mediaSelect(ev(mainWin.webContents), { kind: 'background', mode: 'files' });

      const grants = listGrants(ev(mainWin.webContents));
      expect(grants.roots).toEqual([{ path: path.resolve(mediaDir), allowSvg: false }]);
      expect(grants.files).toEqual([{ path: path.resolve(pickedFile), allowSvg: false }]);

      const toUrl = (p: string) => `lifemanager-file:///${p.replace(/\\/g, '/')}`;

      // 200 OK includes nosniff
      const okRes = await protocolHandler!({ url: toUrl(rootPng), headers: new Headers() });
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

      // 206 Partial Content includes nosniff
      const rangeRes = await protocolHandler!({
        url: toUrl(rootPng),
        headers: new Headers({ Range: 'bytes=0-3' }),
      });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

      // Thumbnail 200 includes nosniff
      const thumbRes = await protocolHandler!({
        url: `${toUrl(rootPng)}?thumb=1&size=128`,
        headers: new Headers(),
      });
      expect(thumbRes.status).toBe(200);
      expect(thumbRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

      // Sibling file in file-only dir & SVG inside granted root -> 403 + nosniff
      for (const deniedPath of [siblingSecret, rootSvg]) {
        const deniedRes = await protocolHandler!({ url: toUrl(deniedPath), headers: new Headers() });
        expect(deniedRes.status).toBe(403);
        expect(deniedRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
      }

      // Missing file inside granted folder -> 404 + nosniff
      const missingInRootRes = await protocolHandler!({
        url: toUrl(path.join(mediaDir, 'does-not-exist.png')),
        headers: new Headers(),
      });
      expect(missingInRootRes.status).toBe(404);
      expect(missingInRootRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

      // SVG explicitly granted (e.g. legacy v2 allowSvg: true record) gets Content-Security-Policy: sandbox + nosniff
      fs.writeFileSync(
        grantsPath,
        JSON.stringify({
          version: 2,
          roots: [],
          files: [{ path: rootSvg, allowSvg: true }],
        }),
        'utf-8',
      );
      const svgRes = await protocolHandler!({ url: toUrl(rootSvg), headers: new Headers() });
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get('Content-Type')).toBe('image/svg+xml');
      expect(svgRes.headers.get('Content-Security-Policy')).toBe('sandbox');
      expect(svgRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

      // media:revoke-grant rejects unauthorized caller & revokes authorized grant
      expect(() => revokeGrant(ev(mainWin.webContents, {}), pickedFile)).toThrow(/子框架/);
      const afterRevoke = revokeGrant(ev(mainWin.webContents), rootSvg);
      expect(afterRevoke.files).toEqual([]);
    } finally {
      fs.rmSync(externalMediaBase, { recursive: true, force: true });
    }
  });

  it('AUD-020: strictly enforces main-only vs main-or-floating IPC channel matrix across invoke, send, and sendSync', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    await findHandle('focus-floating:show')!(ev(mainWin.webContents));
    const floatingWin = browserWindowInstances[1]!;
    floatingWin.currentUrl = 'http://localhost:5173/?focusFloating=1';

    const exportWin = new BrowserWindowMock({ show: false });
    exportWin.currentUrl = 'http://localhost:5173/?notes-export=1&filePath=note.md';

    const badSenders = [
      ev(mainWin.webContents, {}), // main-window subframe
      ev(exportWin.webContents, null), // notes-export window
    ];

    // 1) Main-only ipcMain.on handlers drop bad + floating senders safely
    const onHandlers = [
      'window-control:minimize',
      'window-control:toggle-maximize',
      'window-control:close',
    ] as const;
    for (const ch of onHandlers) {
      const fn = findOn(ch)!;
      for (const senderEv of [...badSenders, ev(floatingWin.webContents)]) {
        expect(() => fn(senderEv)).not.toThrow();
      }
    }
    expect(mainWin.minimize).not.toHaveBeenCalled();
    findOn('window-control:minimize')!(ev(mainWin.webContents));
    expect(mainWin.minimize).toHaveBeenCalledTimes(1);

    // 2) sendSync: app:get-startup-snapshot (main only) vs app:get-startup-theme-snapshot (main + floating)
    const getStartupSnap = findOn('app:get-startup-snapshot')!;
    const getThemeSnap = findOn('app:get-startup-theme-snapshot')!;

    for (const disallowedForMain of [...badSenders, ev(floatingWin.webContents)]) {
      const syncEv = { ...disallowedForMain, returnValue: 'sentinel' };
      getStartupSnap(syncEv);
      expect(syncEv.returnValue).toBeNull();
    }
    const okMainSync = { ...ev(mainWin.webContents), returnValue: undefined as unknown };
    getStartupSnap(okMainSync);
    expect(okMainSync.returnValue).toMatchObject({ colorMode: 'light' });

    for (const disallowedForBoth of badSenders) {
      const syncEv = { ...disallowedForBoth, returnValue: 'sentinel' };
      getThemeSnap(syncEv);
      expect(syncEv.returnValue).toBeNull();
    }
    const okFloatingSync = { ...ev(floatingWin.webContents), returnValue: undefined as unknown };
    getThemeSnap(okFloatingSync);
    expect(okFloatingSync.returnValue).toMatchObject({ colorMode: 'light' });

    // 3) Main-only handle channels reject floating, notes-export, and subframe
    const revokeToken = findHandle('external-agent:revoke-client-token')!;
    const listGrants = findHandle('media:list-grants')!;
    for (const rejected of [...badSenders, ev(floatingWin.webContents)]) {
      await expect(Promise.resolve().then(() => revokeToken(rejected, 'codex'))).rejects.toThrow(/未授权|子框架/);
      await expect(Promise.resolve().then(() => listGrants(rejected))).rejects.toThrow(/未授权|子框架/);
    }

    // 4) Main-or-floating handle channels accept floatingWin, reject badSenders
    const floatingAndFocusChannels: Array<{ ch: string; args: unknown[] }> = [
      { ch: 'focus-session:get-snapshot', args: [] },
      { ch: 'focus-session:pause', args: [] },
      { ch: 'focus-session:resume', args: [] },
      { ch: 'focus-session:stop', args: [{ save: false }] },
      { ch: 'focus-floating:get-display-settings', args: [] },
      { ch: 'focus-floating:get-debug-snapshot', args: [] },
      { ch: 'focus-floating:update-display-settings', args: [{}] },
      { ch: 'focus-floating:move-by-delta', args: [{ deltaX: 0, deltaY: 0 }] },
      { ch: 'focus-floating:resize-by-delta', args: [{ edge: 'right', deltaX: 0, deltaY: 0 }] },
      { ch: 'focus-floating:hide', args: [] },
      { ch: 'focus-floating:show', args: [] },
      { ch: 'focus-floating:toggle', args: [] },
      { ch: 'focus-floating:reveal-main', args: [] },
    ];
    for (const { ch, args } of floatingAndFocusChannels) {
      const handler = findHandle(ch)!;
      for (const bad of badSenders) {
        await expect(Promise.resolve().then(() => handler(bad, ...args))).rejects.toThrow(/未授权|子框架/);
      }
      await handler(ev(floatingWin.webContents), ...args);
    }
  });

  it('AUD-021: enforces media:authorize-paths batch/UNC guards and media:save-managed-file magic-byte + resize/quality bounds', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const authorizePaths = findHandle('media:authorize-paths')!;
    const saveManaged = findHandle('media:save-managed-file')!;

    // Missing senderFrame is rejected fail-closed by media:authorize-paths
    await expect(
      authorizePaths({ sender: mainWin.webContents }, [path.join(currentUserDataDir, 'missing-frame.png')]),
    ).rejects.toThrow(/Unauthorized media authorization sender/);

    // Batch > 200 rejected
    const overBatch = Array.from({ length: 201 }, (_, i) => path.join(currentUserDataDir, `p-${i}.png`));
    await expect(authorizePaths(ev(mainWin.webContents), overBatch)).rejects.toThrow(/200/);

    // RC-03: UNC/overlong paths in authorize-paths are skipped without FS access (never aborting valid siblings), while save-managed-file still rejects UNC
    const lstatSpy = vi.spyOn(fs.promises, 'lstat');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await expect(
        authorizePaths(ev(mainWin.webContents), ['\\\\fileserver\\share\\a.png', 'a'.repeat(5000)]),
      ).resolves.toEqual([]);
      await expect(
        saveManaged(ev(mainWin.webContents), { sourcePath: '\\\\fileserver\\share\\a.png', category: 'diet' }),
      ).rejects.toThrow(/网络路径/);
      expect(lstatSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      lstatSpy.mockRestore();
    }

    // Mixed batch: single UNC/overlong entry is skipped while valid local image is still authorized
    const mixDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-m6-mix-'));
    const warnMixSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const validImg = path.join(mixDir, 'ok.png');
      fs.writeFileSync(validImg, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const authorized = await authorizePaths(ev(mainWin.webContents), [
        '\\\\fileserver\\share\\bad.png',
        'x'.repeat(5000),
        validImg,
      ]);
      expect(authorized).toEqual([path.resolve(validImg)]);
    } finally {
      warnMixSpy.mockRestore();
      fs.rmSync(mixDir, { recursive: true, force: true });
    }

    // Spoofed .png file with HTML payload fails magic-byte check without writing managed media
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-m6-img-'));
    try {
      const spoofedPng = path.join(srcDir, 'evil.png');
      fs.writeFileSync(spoofedPng, '<script>alert(1)</script>', 'utf-8');
      await expect(
        saveManaged(ev(mainWin.webContents), { sourcePath: spoofedPng, category: 'diet' }),
      ).rejects.toThrow(/图像格式/);
      expect(fs.existsSync(path.join(currentUserDataDir, 'media', 'diet'))).toBe(false);

      // Valid JPEG 4000x2000 with maxDimension=1000 & quality=0.85 -> resizes to 1000x500 & calls toJPEG(85)
      const realJpg = path.join(srcDir, 'photo.jpg');
      fs.writeFileSync(realJpg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]));
      resizeSpy.mockClear();
      toJpegSpy.mockClear();
      const saved = await saveManaged(ev(mainWin.webContents), {
        sourcePath: realJpg,
        category: 'diet',
        maxDimension: 1000,
        quality: 0.85,
      });
      expect(resizeSpy).toHaveBeenCalledWith(expect.objectContaining({ width: 1000, height: 500 }));
      expect(toJpegSpy).toHaveBeenCalledWith(85);
      expect(fs.existsSync(saved.filePath)).toBe(true);
    } finally {
      fs.rmSync(srcDir, { recursive: true, force: true });
    }
  });

  it('AUD-022: attaches strict production vs dev-only CSP policies on mainFrame responses via onHeadersReceived', async () => {
    delete process.env.VITE_DEV_SERVER_URL;
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    expect(onHeadersReceivedCallback).toBeTypeOf('function');

    const runCsp = (url: string, resourceType = 'mainFrame', existing: Record<string, string | string[]> = {}) => {
      let result: Record<string, string | string[]> | undefined;
      onHeadersReceivedCallback!(
        { url, resourceType, responseHeaders: existing },
        (res) => {
          result = res.responseHeaders;
        },
      );
      return result;
    };

    // Production file:// documents strip unsafe-inline/ws from script-src and connect-src
    for (const docUrl of [
      'file:///E:/app/dist/index.html',
      'file:///E:/app/dist/index.html?notes-export=1&filePath=a.md',
      'file:///E:/app/dist/index.html?focusFloating=1',
    ]) {
      const headers = runCsp(docUrl, 'mainFrame', { 'content-security-policy': ['old-csp'] });
      const csp = String(headers?.['Content-Security-Policy']?.[0] ?? '');
      expect(headers?.['content-security-policy']).toBeUndefined();
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self';");
      expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
      expect(csp).not.toContain('ws://');
    }

    // Subresources & untrusted external origins are left untouched
    expect(runCsp('file:///E:/app/dist/assets/app.js', 'script', { 'X-Keep': '1' })).toEqual({ 'X-Keep': '1' });
    expect(runCsp('https://evil.example/page.html', 'mainFrame', { 'X-Keep': '1' })).toEqual({ 'X-Keep': '1' });

    // Dev server URL allows Vite preamble + HMR websocket only on matching origin
    vi.resetModules();
    onHeadersReceivedCallback = null;
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    let devHeaders: Record<string, string | string[]> | undefined;
    onHeadersReceivedCallback!(
      { url: 'http://localhost:5173/', resourceType: 'mainFrame', responseHeaders: {} },
      (res) => {
        devHeaders = res.responseHeaders;
      },
    );
    const devCsp = String(devHeaders?.['Content-Security-Policy']?.[0] ?? '');
    expect(devCsp).toContain("script-src 'self' 'unsafe-inline'");
    expect(devCsp).toContain('ws://localhost:*');
  });

  it('AUD-023: external-agent:generate-client-config issues scoped token persisted in store, and rotate/revoke update live HTTP auth', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as { port: number; token: string };
    const mainWin = browserWindowInstances[0]!;

    const genConfig = findHandle('external-agent:generate-client-config')!;
    const rotateToken = findHandle('external-agent:rotate-client-token')!;
    const revokeToken = findHandle('external-agent:revoke-client-token')!;

    const snippet = genConfig(ev(mainWin.webContents), { clientId: 'codex', transport: 'http' }) as { content: string };
    const match = snippet.content.match(/Bearer\s+([^\s"']+)/);
    expect(match).toBeTruthy();
    const issuedToken = match![1];
    expect(issuedToken).not.toBe(discovery.token);

    // Persisted in store under externalAgent.scopedTokens
    const persistedTokens = mockStoreData.get('externalAgent.scopedTokens') as Array<{
      clientId: string;
      tokenId: string;
      revoked?: boolean;
    }>;
    expect(Array.isArray(persistedTokens)).toBe(true);
    expect(persistedTokens.some((t) => t.clientId === 'codex' && !t.revoked)).toBe(true);

    // Issued token works against /v1/status
    const okRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/status`, {
      headers: { Authorization: `Bearer ${issuedToken}` },
    });
    expect(okRes.status).toBe(200);

    // Rotate invalidates previous token and activates new token immediately
    const rotated = rotateToken(ev(mainWin.webContents), 'codex') as { token: string };
    expect(rotated.token).toEqual(expect.any(String));
    expect(rotated.token).not.toBe(issuedToken);
    expect(rotated.token).not.toBe(discovery.token);

    const staleRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/status`, {
      headers: { Authorization: `Bearer ${issuedToken}` },
    });
    expect(staleRes.status).toBe(401);

    const rotatedRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/status`, {
      headers: { Authorization: `Bearer ${rotated.token}` },
    });
    expect(rotatedRes.status).toBe(200);

    // Revoke immediately blocks the rotated token
    revokeToken(ev(mainWin.webContents), 'codex');
    const revokedRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/status`, {
      headers: { Authorization: `Bearer ${rotated.token}` },
    });
    expect(revokedRes.status).toBe(401);
  });

  it('AUD-050: handles bridge-starting.json lock ownership, promotion rollback, bridge failure quit, and GUI relaunch on idle-exit collision', async () => {
    // 1. Non-lock holder never writes or deletes bridge-starting.json
    const startingPath = path.join(currentUserDataDir, 'bridge-starting.json');
    fs.writeFileSync(startingPath, JSON.stringify({ pid: 99999, phase: 'bridge-init' }), 'utf-8');
    registerSingleInstanceGuardMock.mockReturnValueOnce(false);
    await import('./main');
    await Promise.resolve();
    expect(JSON.parse(fs.readFileSync(startingPath, 'utf-8')).pid).toBe(99999);

    // 2. Promotion failure rolls bridge mode back to headless; failed bridgeServer.start() quits in headless mode
    vi.resetModules();
    browserWindowInstances.length = 0;
    appMock.quit.mockClear();
    fs.rmSync(startingPath, { force: true });
    process.argv = [...originalArgv, '--headless-bridge'];

    const startMock = vi.fn(async () => {
      throw new Error('EADDRINUSE simulated failure');
    });
    const setModeSpy = vi.fn();
    const getModeSpy = vi.fn(() => 'headless' as const);
    vi.doMock('./external/bridgeServer', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./external/bridgeServer')>();
      return {
        ...actual,
        createExternalBridgeServer: vi.fn(() => ({
          start: startMock,
          stop: vi.fn(async () => {}),
          getPort: () => null,
          setMode: setModeSpy,
          getMode: getModeSpy,
        })),
      };
    });

    try {
      await import('./main');
      await vi.waitFor(() => {
        expect(appMock.quit).toHaveBeenCalledTimes(1);
      });
      expect(fs.existsSync(startingPath)).toBe(false);
    } finally {
      vi.doUnmock('./external/bridgeServer');
    }

    // 3. Promotion failure keeps bridge mode headless instead of leaving GUI mode stuck
    vi.resetModules();
    browserWindowInstances.length = 0;
    process.argv = [...originalArgv, '--headless-bridge'];
    throwOnBrowserWindowConstruct = true;
    await import('./main');
    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    expect(fs.existsSync(startingPath)).toBe(false);

    capturedSecondInstanceHandler?.(['LifeManager.exe'], 'D:\\work');
    await Promise.resolve();
    const discovery3 = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as { port: number; token: string };
    const healthAfterFailedPromote = await fetch(`http://127.0.0.1:${discovery3.port}/health`);
    const healthJson = (await healthAfterFailedPromote.json()) as { mode?: string };
    expect(healthJson.mode).toBe('headless');
    throwOnBrowserWindowConstruct = false;

    // Quit cleanly from #3 before #4
    for (const [, l] of appMock.on.mock.calls.filter(([e]) => e === 'before-quit')) {
      (l as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    }
    for (const [, l] of appMock.on.mock.calls.filter(([e]) => e === 'will-quit')) {
      (l as () => void)();
    }
    await new Promise((r) => setTimeout(r, 30));

    // 4. Headless second-instance arriving during quit pipeline triggers app.relaunch without --headless-bridge
    vi.resetModules();
    appMock.on.mockClear();
    appMock.relaunch.mockClear();
    appMock.quit.mockClear();
    browserWindowInstances.length = 0;
    process.argv = ['LifeManager.exe', '--headless-bridge', '--foo'];

    await import('./main');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });

    const beforeQuit = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
      | ((e: { preventDefault: () => void }) => void)
      | undefined;
    const willQuit = appMock.on.mock.calls.find(([e]) => e === 'will-quit')?.[1] as (() => void) | undefined;

    // First enter quit pipeline -> second-instance arrives mid-quit -> will-quit relaunches GUI
    beforeQuit!({ preventDefault: vi.fn() });
    capturedSecondInstanceHandler?.(['LifeManager.exe'], 'D:\\work');
    willQuit!();

    expect(appMock.relaunch).toHaveBeenCalledWith({
      args: ['--foo'],
    });
  });

  it('does not treat a promoted headless-to-GUI instance as still headless during later quit', async () => {
    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    process.argv = ['LifeManager.exe', '--headless-bridge', '--foo'];

    await import('./main');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });

    // Promote from headless to GUI via second-instance
    capturedSecondInstanceHandler?.(['LifeManager.exe'], 'D:\\work');
    await vi.waitFor(() => {
      expect(browserWindowInstances.length).toBeGreaterThan(0);
    });

    const beforeQuit = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
      | ((e: { preventDefault: () => void }) => void)
      | undefined;
    const willQuit = appMock.on.mock.calls.find(([e]) => e === 'will-quit')?.[1] as (() => void) | undefined;

    appMock.relaunch.mockClear();
    beforeQuit!({ preventDefault: vi.fn() });
    capturedSecondInstanceHandler?.(['LifeManager.exe'], 'D:\\work');
    willQuit!();

    expect(appMock.relaunch).not.toHaveBeenCalled();
  });
});
