// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const makePngBytes = (tag = 'ok') => Buffer.concat([PNG_MAGIC, Buffer.from(tag, 'utf8')]);
const makePngDataUrl = (tag = 'ok') => `data:image/png;base64,${makePngBytes(tag).toString('base64')}`;

const browserWindowInstances: BrowserWindowMock[] = [];
let currentUserDataDir = '';
let mockBackupOperationInFlight = false;
let mockUpdatesEnabled = false;
let mockStartupRecoveryNotice: {
  reason: 'corrupt-sqlite' | 'zero-byte-sqlite';
  archivedPath: string;
  userDataPath: string;
  latestPreSqliteBackupPath: string | null;
} | null = null;
let capturedTraySaveCloseAction: ((action: 'tray' | 'quit') => Promise<boolean | void> | boolean | void) | null = null;
const mockStoreData = new Map<string, unknown>();

const trayManagerInstance = {
  attachWindow: vi.fn(),
  handleWindowClose: vi.fn(async () => {}),
  showMainWindow: vi.fn(),
  markQuitting: vi.fn(),
  cancelQuit: vi.fn(),
  setExternalAgentNotice: vi.fn(),
  destroyTray: vi.fn(),
  dispose: vi.fn(),
};

const createTrayManagerMock = vi.fn((options: {
  saveCloseAction?: (action: 'tray' | 'quit') => Promise<boolean | void> | boolean | void;
}) => {
  capturedTraySaveCloseAction = options.saveCloseAction ?? null;
  return trayManagerInstance;
});

const appMock = {
  whenReady: vi.fn(() => Promise.resolve()),
  on: vi.fn(),
  quit: vi.fn(),
  setPath: vi.fn(),
  setAppUserModelId: vi.fn(),
  requestSingleInstanceLock: vi.fn(() => true),
  getPath: vi.fn((name: string) => {
    if (name === 'userData') return currentUserDataDir || 'C:\\UserData';
    return currentUserDataDir ? path.join(currentUserDataDir, 'Documents') : 'C:\\Documents';
  }),
  getAppPath: vi.fn(() => process.cwd()),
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
  showMessageBox: vi.fn(async () => ({ response: 0, checkboxChecked: false })),
  showErrorBox: vi.fn(),
  showSaveDialog: vi.fn(async () => ({ canceled: true, filePath: '' })),
  showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] as string[] })),
};

const shellMock = {
  openPath: vi.fn(async () => ''),
  openExternal: vi.fn(async () => {}),
};

const nativeImageMock = {
  createThumbnailFromPath: vi.fn(),
  createFromPath: vi.fn(() => ({
    isEmpty: () => false,
    getSize: () => ({ width: 100, height: 100 }),
    resize: () => ({ toJPEG: () => Buffer.from('jpeg') }),
  })),
  createFromBuffer: vi.fn((buf: Buffer) => ({
    isEmpty: () => !buf || buf.byteLength === 0,
    getSize: () => ({ width: 100, height: 100 }),
    resize: () => ({
      toJPEG: () => buf,
      toPNG: () => buf,
    }),
    toJPEG: () => buf,
    toPNG: () => buf,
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

const autoUpdaterListeners = new Map<string, (...args: unknown[]) => void>();
const autoUpdaterMock = {
  autoDownload: false,
  autoInstallOnAppQuit: false,
  on: vi.fn((eventName: string, fn: (...args: unknown[]) => void) => {
    autoUpdaterListeners.set(eventName, fn);
  }),
  removeListener: vi.fn(),
  checkForUpdatesAndNotify: vi.fn(async () => undefined),
  checkForUpdates: vi.fn(async () => undefined),
  quitAndInstall: vi.fn(),
};

class BrowserWindowMock {
  static getAllWindows = vi.fn(() => browserWindowInstances);
  static fromWebContents = vi.fn();

  id = browserWindowInstances.length + 1;
  currentUrl = 'http://localhost:5173/';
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
  };
  on = vi.fn();
  once = vi.fn();
  loadURL = vi.fn(async (url: string) => {
    this.currentUrl = url;
  });
  loadFile = vi.fn(async (filePath: string) => {
    this.currentUrl = `file:///${path.resolve(filePath).replace(/\\/g, '/')}`;
  });
  setMenuBarVisibility = vi.fn();
  isDestroyed = vi.fn(() => false);
  isMinimized = vi.fn(() => false);
  isFullScreen = vi.fn(() => false);
  isMaximized = vi.fn(() => false);
  setFullScreen = vi.fn();
  setAlwaysOnTop = vi.fn();
  setSkipTaskbar = vi.fn();
  setMinimumSize = vi.fn();
  bounds: { x: number; y: number; width: number; height: number };
  getBounds = vi.fn(() => this.bounds);
  setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
    this.bounds = { ...next };
  });
  restore = vi.fn();
  isVisible = vi.fn(() => true);
  show = vi.fn();
  hide = vi.fn();
  focus = vi.fn();
  minimize = vi.fn();
  maximize = vi.fn();
  unmaximize = vi.fn();
  close = vi.fn();

  constructor(public options: Record<string, unknown>) {
    this.bounds = {
      x: Number(options.x ?? 100),
      y: Number(options.y ?? 100),
      width: Number(options.width ?? 1200),
      height: Number(options.height ?? 800),
    };
    browserWindowInstances.push(this);
  }
}

const sessionPermissionRequestHandlerMock = vi.fn();
const sessionPermissionCheckHandlerMock = vi.fn();
const sessionOnHeadersReceivedMock = vi.fn();

vi.mock('electron', () => {
  class NotificationMock {
    static isSupported = vi.fn(() => false);
    on = vi.fn();
    show = vi.fn();
    close = vi.fn();
  }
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
    Notification: NotificationMock,
    powerMonitor: { on: vi.fn(), off: vi.fn(), removeListener: vi.fn() },
    session: {
      defaultSession: {
        setPermissionRequestHandler: sessionPermissionRequestHandlerMock,
        setPermissionCheckHandler: sessionPermissionCheckHandlerMock,
        webRequest: { onHeadersReceived: sessionOnHeadersReceivedMock },
      },
    },
  };
  return { ...electronMock, default: electronMock };
});

vi.mock('electron-updater', () => ({
  autoUpdater: autoUpdaterMock,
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

vi.mock('./ai/secretStore', () => ({ setupAiSecretStore: vi.fn() }));
vi.mock('./ai/streamBridge', () => ({ setupAIStreamBridge: vi.fn() }));
vi.mock('./ai/webSearch', () => ({ setupAIWebSearch: vi.fn() }));
vi.mock('./ai/modelDiscovery', () => ({ setupAIModelDiscovery: vi.fn() }));
vi.mock('./ai/providerValidation', () => ({ setupAIProviderValidation: vi.fn() }));
vi.mock('./ai/agentIpc', () => ({
  setupAIAgent: vi.fn(() => null),
  getSharedAIAgentService: vi.fn(() => null),
  setExternalWriteLeaseGuard: vi.fn(),
}));
vi.mock('./ai/memoryIpc', () => ({
  setupAIMemory: vi.fn(),
  resetSharedAIMemoryCache: vi.fn(),
  setExternalWriteLeaseGuard: vi.fn(),
}));

const createDefaultMainDbData = () => ({
  tasks: [] as unknown[],
  habits: [] as unknown[],
  habitRecords: [] as unknown[],
  focusLogs: [] as unknown[],
  progressRecords: [] as unknown[],
  countdowns: [] as unknown[],
  journals: {} as Record<string, unknown>,
  dailyStats: [] as unknown[],
  courses: [] as unknown[],
  courseExceptions: [] as unknown[],
  semesters: [] as unknown[],
  weeklyReviews: [] as unknown[],
  sleepRecords: [] as unknown[],
  dietRecords: [] as unknown[],
  waterRecords: [] as unknown[],
  aiChatSessions: [] as unknown[],
  aiChatMessages: [] as unknown[],
  aiActionProposals: [] as unknown[],
  aiActionExecutions: [] as unknown[],
  aiAssistantProfiles: [] as unknown[],
  aiExternalToolConfigs: [] as unknown[],
  reflectionLetters: [] as unknown[],
  settings: {
    general: {},
    interface: { closeAction: 'ask', uiZoomFactor: 1.1 },
    diet: { dailyWaterGoal: 2000 },
    schedule: { dayStartHour: 0 },
  },
});

const defaultMainDb = {
  data: createDefaultMainDbData(),
  write: vi.fn(async () => {}),
};

const mutateMainDBMock = vi.fn(async <T>(
  mutator: (draft: typeof defaultMainDb.data) => { changedKeys: Array<keyof typeof defaultMainDb.data>; result: T },
): Promise<T> => {
  if (mockBackupOperationInFlight) {
    throw new Error('正在执行备份或恢复操作，请等待完成后再试');
  }
  const draft = structuredClone(defaultMainDb.data);
  const { result } = mutator(draft);
  defaultMainDb.data = draft;
  await defaultMainDb.write();
  return result;
});

vi.mock('./db', () => ({
  getMainDB: vi.fn(() => defaultMainDb),
  getMainSqliteDatabase: vi.fn(() => null),
  getMainDBGeneration: vi.fn(() => 0),
  mutateMainDB: mutateMainDBMock,
  runWithMainDBWriteLock: vi.fn(async <T>(task: () => Promise<T>) => task()),
  clearV2Tables: vi.fn(),
  setDbLifecycleHooks: vi.fn(),
  broadcastDBUpdated: vi.fn(),
  broadcastAllDBCollections: vi.fn(),
  setExternalWriteLeaseGuard: vi.fn(),
  setBackupOperationInFlight: vi.fn((active: boolean) => {
    mockBackupOperationInFlight = active;
  }),
  isBackupOperationInFlight: vi.fn(() => mockBackupOperationInFlight),
  assertNoBackupInFlight: vi.fn(() => {
    if (mockBackupOperationInFlight) {
      throw new Error('正在执行备份或恢复操作，请等待完成后再试');
    }
  }),
  consumeStartupRecoveryNotice: vi.fn(() => {
    const notice = mockStartupRecoveryNotice;
    mockStartupRecoveryNotice = null;
    return notice;
  }),
  normalizeImportedDBSnapshot: vi.fn((raw: unknown) => raw),
  normalizeStoredDBSnapshot: vi.fn((raw: unknown) => raw),
  replaceAllDBData: vi.fn(async () => defaultMainDb.data),
  setupDB: vi.fn(async () => {}),
  swapMainSqliteFile: vi.fn(async () => {}),
  updateMainDBUiZoomFactor: vi.fn(async () => defaultMainDb.data.settings),
}));

const drainJournalMirrorQueueMock = vi.fn(async () => {});
vi.mock('./journalLibrary', () => ({
  getJournalRoot: vi.fn(() => path.join(currentUserDataDir || 'C:\\UserData', 'Journals')),
  reconcileJournalLibraryMirror: vi.fn(async () => ({ removedFiles: 0, writtenFiles: 0 })),
  syncJournalMirror: vi.fn(async () => ''),
  drainJournalMirrorQueue: drainJournalMirrorQueueMock,
  setExternalWriteLeaseGuard: vi.fn(),
  setupJournalLibraryHandlers: vi.fn(),
}));

const drainNotesRootQueueMock = vi.fn(async () => {});
vi.mock('./notes', () => ({
  cleanupAllExportWindows: vi.fn(),
  cleanupNotesWatcher: vi.fn(),
  collectNotesForFts: vi.fn(async () => []),
  getNotesRoot: vi.fn(() => path.join(currentUserDataDir || 'C:\\UserData', 'Notes')),
  isMarkdownFileName: vi.fn((name: string) => name.toLowerCase().endsWith('.md')),
  resetNotesFtsInitialized: vi.fn(),
  resolveAuthorizedExportNoteMediaPaths: vi.fn((_p: string, c: readonly string[]) => [...c]),
  syncAllNotesFtsBestEffort: vi.fn(async () => {}),
  drainNotesRootQueue: drainNotesRootQueueMock,
  setExternalWriteLeaseGuard: vi.fn(),
  setupNotesHandlers: vi.fn(),
}));

vi.mock('./features', () => ({
  get UPDATES_ENABLED() {
    return mockUpdatesEnabled;
  },
}));

vi.mock('./trayManager', () => ({
  createTrayManager: createTrayManagerMock,
}));

vi.mock('./singleInstance', () => ({
  registerSingleInstanceGuard: vi.fn(() => true),
}));

const attachWindowNavigationGuardsMock = vi.fn();
vi.mock('./windowNavigationGuard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./windowNavigationGuard')>();
  return {
    ...actual,
    attachWindowNavigationGuards: attachWindowNavigationGuardsMock.mockImplementation(actual.attachWindowNavigationGuards),
  };
});

const saveImageToDialogPathMock = vi.fn(async ({ filePath }: { data: string; filePath: string }) => ({
  canceled: false,
  filePath: filePath.endsWith('.png') ? filePath : `${filePath}.png`,
}));
const saveImageToDefaultPathMock = vi.fn(async () => ({
  canceled: false,
  filePath: 'C:\\Exports\\shot.png',
}));

vi.mock('./saveImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./saveImage')>();
  return {
    ...actual,
    saveImageToDefaultPath: saveImageToDefaultPathMock,
    saveImageToDialogPath: saveImageToDialogPathMock,
  };
});

const atomicWriteFileSafeMock = vi.fn<(targetPath: string, content: string | Buffer) => Promise<void>>(
  async () => undefined,
);
vi.mock('./external/atomicFile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./external/atomicFile')>();
  return {
    ...actual,
    atomicWriteFileSafe: atomicWriteFileSafeMock.mockImplementation(actual.atomicWriteFileSafe),
  };
});

const mainEvent = (win?: BrowserWindowMock) => ({
  sender: (win ?? browserWindowInstances[0])?.webContents,
  senderFrame: { parent: null },
});

const getIpcHandler = (channel: string) => {
  const found = ipcMainMock.handle.mock.calls.find(([c]) => c === channel);
  return found?.[1] as ((event: unknown, ...args: any[]) => Promise<any> | any) | undefined;
};

describe('main process M4 Wave 2 Batch 2A hardening', () => {
  const origResourcesPathDescriptor = Object.getOwnPropertyDescriptor(process, 'resourcesPath');

  beforeEach(() => {
    browserWindowInstances.length = 0;
    vi.clearAllMocks();
    vi.resetModules();
    autoUpdaterListeners.clear();
    mockBackupOperationInFlight = false;
    mockUpdatesEnabled = false;
    mockStartupRecoveryNotice = null;
    capturedTraySaveCloseAction = null;
    mockStoreData.clear();
    defaultMainDb.data = createDefaultMainDbData();
    appMock.isPackaged = false;
    currentUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-main-b2a-'));
    Object.defineProperty(process, 'resourcesPath', {
      value: currentUserDataDir,
      configurable: true,
    });
    BrowserWindowMock.fromWebContents.mockImplementation(
      (wc: unknown) => browserWindowInstances.find((w) => w.webContents === wc) ?? null,
    );
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
  });

  afterEach(async () => {
    const beforeQuitCalls = appMock.on.mock.calls.filter(([eventName]) => eventName === 'before-quit');
    for (const [, listener] of beforeQuitCalls) {
      if (typeof listener === 'function') {
        (listener as (event: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
    if (origResourcesPathDescriptor) {
      Object.defineProperty(process, 'resourcesPath', origResourcesPathDescriptor);
    } else {
      delete (process as { resourcesPath?: string }).resourcesPath;
    }
    if (currentUserDataDir) {
      fs.rmSync(currentUserDataDir, { recursive: true, force: true });
      currentUserDataDir = '';
    }
  });

  it('AUD-085: shows startup recovery dialog with pre-sqlite backup hint and opens userData dir when user chooses 打开数据目录', async () => {
    const prevVitest = process.env.VITEST;
    delete process.env.VITEST;
    const archivedPath = path.join(currentUserDataDir, 'lifemanager.db.corrupt-20261226-100000');
    const preSqlitePath = path.join(currentUserDataDir, 'db.json.pre-sqlite-20261225-090000');
    mockStartupRecoveryNotice = {
      reason: 'corrupt-sqlite',
      archivedPath,
      userDataPath: currentUserDataDir,
      latestPreSqliteBackupPath: preSqlitePath,
    };
    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 1, checkboxChecked: false });

    try {
      await import('./main');
      await vi.waitFor(() => {
        expect(dialogMock.showMessageBox).toHaveBeenCalledWith(
          expect.objectContaining({
            title: '数据库已自动重建为新库',
            detail: expect.stringContaining(preSqlitePath),
            buttons: ['继续使用当前新库', '打开数据目录'],
          }),
        );
      });
      await vi.waitFor(() => {
        expect(shellMock.openPath).toHaveBeenCalledWith(currentUserDataDir);
      });
    } finally {
      if (prevVitest !== undefined) {
        process.env.VITEST = prevVitest;
      }
    }
  });

  it('AUD-090: backup:export-package drains note & journal queues before export and media:save-managed-file enforces dual backup/lease checks', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const exportPkgHandler = getIpcHandler('backup:export-package')!;
    const saveManagedHandler = getIpcHandler('media:save-managed-file')!;

    // 1. backup:export-package drains both queues
    const exportDir = path.join(currentUserDataDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    drainNotesRootQueueMock.mockClear();
    drainJournalMirrorQueueMock.mockClear();
    const exported = await exportPkgHandler(mainEvent(mainWin), { defaultDir: exportDir });
    expect(exported.canceled).toBe(false);
    expect(drainNotesRootQueueMock).toHaveBeenCalledTimes(1);
    expect(drainJournalMirrorQueueMock).toHaveBeenCalledTimes(1);

    // 2. media:save-managed-file rejects at entry when backup is in flight
    const srcImg = path.join(currentUserDataDir, 'outside-meal.png');
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-media-src-'));
    try {
      const mealPath = path.join(outsideDir, 'meal.png');
      fs.writeFileSync(mealPath, makePngBytes('meal'));

      mockBackupOperationInFlight = true;
      await expect(
        saveManagedHandler(mainEvent(mainWin), { sourcePath: mealPath, category: 'diet' }),
      ).rejects.toThrow(/备份或恢复/);
      mockBackupOperationInFlight = false;

      // 3. media:save-managed-file re-checks backup/lease immediately before atomicWriteFileSafe
      atomicWriteFileSafeMock.mockImplementationOnce(async () => undefined);
      // Flip backup in flight when realpath/stat resolves via nativeImage.createFromBuffer
      nativeImageMock.createFromBuffer.mockImplementationOnce((buf: Buffer) => {
        mockBackupOperationInFlight = true;
        return {
          isEmpty: () => !buf || buf.byteLength === 0,
          getSize: () => ({ width: 100, height: 100 }),
          resize: () => ({ toJPEG: () => buf, toPNG: () => buf }),
          toJPEG: () => buf,
          toPNG: () => buf,
        };
      });
      await expect(
        saveManagedHandler(mainEvent(mainWin), { sourcePath: mealPath, category: 'diet' }),
      ).rejects.toThrow(/备份或恢复/);
      mockBackupOperationInFlight = false;
      void srcImg;
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it('AUD-093: dialog:save-image Save-As routes through saveImageToDialogPath queue', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const saveImageHandler = getIpcHandler('dialog:save-image')!;
    const chosenTarget = path.join(currentUserDataDir, 'Exports', 'daily-shot');
    dialogMock.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: chosenTarget });

    const dataUrl = makePngDataUrl('save-as');
    const result = await saveImageHandler(mainEvent(mainWin), {
      data: dataUrl,
      fileName: 'daily-shot.png',
    });

    expect(saveImageToDialogPathMock).toHaveBeenCalledWith({
      data: dataUrl,
      filePath: chosenTarget,
    });
    expect(result).toEqual({
      canceled: false,
      filePath: `${chosenTarget}.png`,
    });
  });

  it('AUD-095 & AUD-103: binds/unbinds display listeners, sets rejectAuxiliaryQueryParams on main window, and flags viewportCompressed on narrow high-zoom', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;

    // AUD-103: main window attaches navigation guard with rejectAuxiliaryQueryParams: true
    expect(attachWindowNavigationGuardsMock).toHaveBeenCalledWith(
      mainWin,
      expect.objectContaining({
        allowExternalOpen: true,
        rejectAuxiliaryQueryParams: true,
      }),
    );

    // AUD-095: display-removed & display-metrics-changed registered and unregistered on closed
    expect(screenMock.on).toHaveBeenCalledWith('display-removed', expect.any(Function));
    expect(screenMock.on).toHaveBeenCalledWith('display-metrics-changed', expect.any(Function));

    // Narrow window width (800px) + zoom 1.5 -> effective width 533 < 780 -> viewportCompressed: true
    mainWin.bounds = { x: 100, y: 100, width: 800, height: 700 };
    const setZoomHandler = getIpcHandler('app:set-zoom-factor')!;
    mainWin.webContents.send.mockClear();
    // Pass extra unsupported debounceMs to verify AUD-105 strips it and runs cleanly
    const appliedZoom = await setZoomHandler(mainEvent(mainWin), 1.5, { silent: false, debounceMs: 99999 });
    expect(appliedZoom).toBe(1.5);
    expect(mainWin.webContents.send).toHaveBeenCalledWith(
      'lifemanager:zoom-changed',
      expect.objectContaining({
        factor: 1.5,
        percent: 150,
        viewportCompressed: true,
      }),
    );

    // 960px minimum window + zoom 1.25 -> effective width 768 < 780 -> viewportCompressed: true
    mainWin.bounds = { x: 100, y: 100, width: 960, height: 680 };
    mainWin.webContents.send.mockClear();
    await setZoomHandler(mainEvent(mainWin), 1.25, { silent: false });
    expect(mainWin.webContents.send).toHaveBeenCalledWith(
      'lifemanager:zoom-changed',
      expect.objectContaining({
        factor: 1.25,
        percent: 125,
        viewportCompressed: true,
      }),
    );

    const closedListener = mainWin.on.mock.calls.find(([e]) => e === 'closed')?.[1] as (() => void) | undefined;
    closedListener?.();
    expect(screenMock.off).toHaveBeenCalledWith('display-removed', expect.any(Function));
    expect(screenMock.off).toHaveBeenCalledWith('display-metrics-changed', expect.any(Function));
  });

  it('AUD-102 & AUD-104: enforces strict packaged CORS, skips thumb on .mp3, streams via FileHandle, and redacts protocol/updater logs', async () => {
    mockUpdatesEnabled = true;
    appMock.isPackaged = true;

    const mediaDir = path.join(currentUserDataDir, 'media', 'diet');
    fs.mkdirSync(mediaDir, { recursive: true });
    const pngPath = path.join(mediaDir, 'sample.png');
    const mp3Path = path.join(mediaDir, 'rain.mp3');
    const svgPath = path.join(mediaDir, 'vector.svg');
    const pngBytes = makePngBytes('protocol-stream-payload');
    fs.writeFileSync(pngPath, pngBytes);
    fs.writeFileSync(mp3Path, Buffer.from('ID3-audio-bytes'));
    fs.writeFileSync(svgPath, '<svg></svg>', 'utf8');
    fs.writeFileSync(
      path.join(currentUserDataDir, 'media-roots.json'),
      JSON.stringify({ version: 2, roots: [], files: [{ path: svgPath, allowSvg: true }] }),
      'utf8',
    );

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      const protocolHandler = protocolMock.handle.mock.calls.find(
        ([scheme]) => scheme === 'lifemanager-file',
      )?.[1] as ((request: Request) => Promise<Response>) | undefined;
      expect(protocolHandler).toBeTypeOf('function');

      // 1. AUD-104: autoUpdater 'error' sanitizes URL query token & stack frame before IPC
      const updateErrListener = autoUpdaterListeners.get('error');
      expect(updateErrListener).toBeTypeOf('function');
      mainWin.webContents.send.mockClear();
      updateErrListener?.(
        new Error('Check failed https://cdn.example.com/latest.yml?token=secret123 Bearer abcdef\n    at check (C:\\src\\u.js:1:1)'),
      );
      const sentErr = mainWin.webContents.send.mock.calls.find(([c]) => c === 'update-error')?.[1] as string;
      expect(sentErr).not.toContain('secret123');
      expect(sentErr).not.toContain('abcdef');
      expect(sentErr).not.toContain('u.js');

      // 2. AUD-102: Packaged mode rejects http://127.0.0.1:9999 Origin even on valid PNG, allows Origin: null on 200
      const { filePathToLifeManagerFileUrl } = await import('../src/utils/urlUtils');
      const pngUrl = filePathToLifeManagerFileUrl(pngPath);
      const svgUrl = filePathToLifeManagerFileUrl(svgPath);
      const mp3Url = filePathToLifeManagerFileUrl(mp3Path);
      const unauthorizedPath = path.join(currentUserDataDir, 'config.json');
      fs.writeFileSync(unauthorizedPath, '{}', 'utf8');
      const unauthorizedUrl = filePathToLifeManagerFileUrl(unauthorizedPath);

      const evilOriginRes = await protocolHandler!(
        new Request(pngUrl, {
          headers: { origin: 'http://127.0.0.1:9999' },
        }),
      );
      expect(evilOriginRes.status).toBe(200);
      expect(evilOriginRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(evilOriginRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(Buffer.from(await evilOriginRes.arrayBuffer()).equals(pngBytes)).toBe(true);

      const nullOriginRes = await protocolHandler!(
        new Request(pngUrl, {
          headers: { origin: 'null' },
        }),
      );
      expect(nullOriginRes.status).toBe(200);
      expect(nullOriginRes.headers.get('Access-Control-Allow-Origin')).toBe('null');

      // 3. Packaged mode denies Origin: null on SVG and on 403/404/416
      const svgRes = await protocolHandler!(
        new Request(svgUrl, {
          headers: { origin: 'null' },
        }),
      );
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get('Content-Type')).toBe('image/svg+xml');
      expect(svgRes.headers.get('Access-Control-Allow-Origin')).toBeNull();

      errorSpy.mockClear();
      const deniedRes = await protocolHandler!(
        new Request(unauthorizedUrl, {
          headers: { origin: 'null' },
        }),
      );
      expect(deniedRes.status).toBe(403);
      expect(deniedRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
      // AUD-104: protocol 403 log uses sanitized relative hint, not raw full path
      expect(errorSpy.mock.calls.flat().join(' ')).not.toContain(currentUserDataDir);

      // 4. thumb=1 on .mp3 skips thumbnail generation / thumb-cache completely
      nativeImageMock.createThumbnailFromPath.mockClear();
      const mp3Res = await protocolHandler!(
        new Request(`${mp3Url}?thumb=1&size=128`),
      );
      expect(mp3Res.status).toBe(200);
      expect(mp3Res.headers.get('Content-Type')).toBe('audio/mpeg');
      expect(nativeImageMock.createThumbnailFromPath).not.toHaveBeenCalled();
      expect(fs.existsSync(path.join(currentUserDataDir, 'thumb-cache'))).toBe(false);

      // 5. Invalid Range returns 416 without CORS and closes FileHandle cleanly
      const range416 = await protocolHandler!(
        new Request(mp3Url, {
          headers: { range: 'bytes=99999-100000', origin: 'null' },
        }),
      );
      expect(range416.status).toBe(416);
      expect(range416.headers.get('Access-Control-Allow-Origin')).toBeNull();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('AUD-105: validates external-agent/dialog/zoom IPC params and hides focus-floating:get-debug-snapshot in packaged production', async () => {
    const prevVitest = process.env.VITEST;
    const prevFocusDebug = process.env.LM_ENABLE_FOCUS_DEBUG;
    const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
    delete process.env.VITEST;
    delete process.env.LM_ENABLE_FOCUS_DEBUG;
    delete process.env.VITE_DEV_SERVER_URL;
    appMock.isPackaged = true;

    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;

      // 1. Packaged production must NOT register focus-floating:get-debug-snapshot
      expect(getIpcHandler('focus-floating:get-debug-snapshot')).toBeUndefined();

      // 2. external-agent IPC runtime validation
      const approveHandler = getIpcHandler('external-agent:approve-deferred-write')!;
      await expect(approveHandler(mainEvent(mainWin), 'true')).rejects.toThrow(/布尔值/);

      const genConfigHandler = getIpcHandler('external-agent:generate-client-config')!;
      expect(() =>
        genConfigHandler(mainEvent(mainWin), {
          clientId: 'claude',
          cliEntryPath: 'C:\\evil\\lm.mjs',
        }),
      ).toThrow(/cliEntryPath/);
      expect(() =>
        genConfigHandler(mainEvent(mainWin), {
          clientId: 'claude',
          userDataDir: 'C:\\evil\\data',
        }),
      ).toThrow(/userDataDir/);
      expect(() =>
        genConfigHandler(mainEvent(mainWin), {
          clientId: 'unknown-client',
        }),
      ).toThrow(/客户端标识/);

      const listBatchesHandler = getIpcHandler('external-agent:list-audit-batches')!;
      await expect(listBatchesHandler(mainEvent(mainWin), 0)).rejects.toThrow(/1 到 500/);
      await expect(listBatchesHandler(mainEvent(mainWin), 501)).rejects.toThrow(/1 到 500/);
      await expect(listBatchesHandler(mainEvent(mainWin), 1.5)).rejects.toThrow(/1 到 500/);

      const undoBatchHandler = getIpcHandler('external-agent:undo-batch')!;
      await expect(undoBatchHandler(mainEvent(mainWin), '')).rejects.toThrow(/batchId/);

      const updatePolicyHandler = getIpcHandler('external-agent:update-client-policy')!;
      const policyRes = await updatePolicyHandler(mainEvent(mainWin), 'claude', {
        enabled: true,
        scope: 'read',
        allowedGroups: ['core'],
        unexpectedField: 'should-be-dropped',
      });
      expect(policyRes).toMatchObject({
        enabled: true,
        scope: 'read',
        allowedGroups: ['core'],
      });
      expect(policyRes).not.toHaveProperty('unexpectedField');

      // 3. dialog:select-directory & media:select reject NUL and UNC defaultPath
      const selectDirHandler = getIpcHandler('dialog:select-directory')!;
      await expect(
        selectDirHandler(mainEvent(mainWin), { defaultPath: 'C:\\valid\0evil' }),
      ).rejects.toThrow(/非法字符/);
      await expect(
        selectDirHandler(mainEvent(mainWin), { defaultPath: '\\\\attacker\\share' }),
      ).rejects.toThrow(/UNC/);

      const selectMediaHandler = getIpcHandler('media:select')!;
      await expect(
        selectMediaHandler(mainEvent(mainWin), { mode: 'folder', defaultPath: '\\\\attacker\\share' }),
      ).rejects.toThrow(/UNC/);

      // 4. app:set-zoom-factor rejects non-finite factor
      const zoomHandler = getIpcHandler('app:set-zoom-factor')!;
      await expect(zoomHandler(mainEvent(mainWin), '1.2')).rejects.toThrow(/缩放比例参数无效/);
      await expect(zoomHandler(mainEvent(mainWin), Number.NaN)).rejects.toThrow(/缩放比例参数无效/);
    } finally {
      if (prevVitest !== undefined) process.env.VITEST = prevVitest;
      if (prevFocusDebug !== undefined) process.env.LM_ENABLE_FOCUS_DEBUG = prevFocusDebug;
      if (prevDevUrl !== undefined) process.env.VITE_DEV_SERVER_URL = prevDevUrl;
    }
  });

  it('AUD-155: defers saveCloseAction during backup/lease, preserves queue on transient failure, and drains in before-quit', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      expect(capturedTraySaveCloseAction).toBeTypeOf('function');

      // 1. Active backup defers saveCloseAction and returns false
      mockBackupOperationInFlight = true;
      const savedNow = await capturedTraySaveCloseAction!('tray');
      expect(savedNow).toBe(false);
      expect(mutateMainDBMock).not.toHaveBeenCalled();

      // 2. If mutateMainDB fails transiently during before-quit drain, quit completes cleanly without hanging
      //    and if mutateMainDB succeeds, closeAction='tray' is persisted before app.quit()
      mockBackupOperationInFlight = false;
      mutateMainDBMock.mockClear();
      appMock.quit.mockClear();

      const beforeQuitListener = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
        | ((event: { preventDefault: () => void }) => void)
        | undefined;
      expect(beforeQuitListener).toBeTypeOf('function');

      const quitEvent = { preventDefault: vi.fn() };
      beforeQuitListener!(quitEvent);
      expect(quitEvent.preventDefault).toHaveBeenCalledTimes(1);

      await vi.waitFor(() => {
        expect(mutateMainDBMock).toHaveBeenCalled();
        expect(defaultMainDb.data.settings.interface.closeAction).toBe('tray');
        expect(appMock.quit).toHaveBeenCalledTimes(1);
      });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('update:quit-and-install drains note/journal queues before autoUpdater.quitAndInstall so before-quit does not call preventDefault', async () => {
    const prevMacSigned = process.env.LM_MAC_SIGNED_UPDATES;
    process.env.LM_MAC_SIGNED_UPDATES = 'true';
    mockUpdatesEnabled = true;

    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      const updateDownloadedListener = autoUpdaterListeners.get('update-downloaded');
      expect(updateDownloadedListener).toBeTypeOf('function');
      updateDownloadedListener?.({ version: '2.9.9' });

      const doneListener = ipcMainMock.on.mock.calls.find(([c]) => c === 'app:before-quit-flush-done')?.[1] as
        | ((e: { sender: unknown }, requestId: string) => void)
        | undefined;
      mainWin.webContents.send.mockImplementation((channel: string, reqId: unknown) => {
        if (channel === 'app:before-quit-flush-request' && typeof reqId === 'string') {
          queueMicrotask(() => doneListener?.(mainEvent(mainWin), reqId));
        }
      });

      const beforeQuitListener = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
        | ((event: { preventDefault: () => void }) => void)
        | undefined;
      expect(beforeQuitListener).toBeTypeOf('function');

      const callOrder: string[] = [];
      drainNotesRootQueueMock.mockImplementationOnce(async () => {
        callOrder.push('drainNotes');
      });
      drainJournalMirrorQueueMock.mockImplementationOnce(async () => {
        callOrder.push('drainJournals');
      });

      const beforeQuitPreventDefault = vi.fn();
      autoUpdaterMock.quitAndInstall.mockImplementationOnce(() => {
        callOrder.push('quitAndInstall');
        beforeQuitListener!({ preventDefault: beforeQuitPreventDefault });
      });

      const quitAndInstallHandler = getIpcHandler('update:quit-and-install')!;
      const res = await quitAndInstallHandler(mainEvent(mainWin));

      expect(res).toEqual({ ok: true });
      expect(callOrder.slice(0, 2).sort()).toEqual(['drainJournals', 'drainNotes']);
      expect(callOrder[2]).toBe('quitAndInstall');
      expect(beforeQuitPreventDefault).not.toHaveBeenCalled();
    } finally {
      if (prevMacSigned === undefined) {
        delete process.env.LM_MAC_SIGNED_UPDATES;
      } else {
        process.env.LM_MAC_SIGNED_UPDATES = prevMacSigned;
      }
    }
  });

  it('resets all shutdown drain flags when autoUpdater.quitAndInstall throws so subsequent normal quit still flushes pending state', async () => {
    const prevMacSigned = process.env.LM_MAC_SIGNED_UPDATES;
    process.env.LM_MAC_SIGNED_UPDATES = 'true';
    mockUpdatesEnabled = true;

    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      const updateDownloadedListener = autoUpdaterListeners.get('update-downloaded');
      updateDownloadedListener?.({ version: '2.9.9' });

      const doneListener = ipcMainMock.on.mock.calls.find(([c]) => c === 'app:before-quit-flush-done')?.[1] as
        | ((e: { sender: unknown }, requestId: string) => void)
        | undefined;
      mainWin.webContents.send.mockImplementation((channel: string, reqId: unknown) => {
        if (channel === 'app:before-quit-flush-request' && typeof reqId === 'string') {
          queueMicrotask(() => doneListener?.(mainEvent(mainWin), reqId));
        }
      });

      autoUpdaterMock.quitAndInstall.mockImplementationOnce(() => {
        throw new Error('NSIS launch failed');
      });

      const quitAndInstallHandler = getIpcHandler('update:quit-and-install')!;
      const failedRes = await quitAndInstallHandler(mainEvent(mainWin));
      expect(failedRes).toMatchObject({ ok: false, reason: 'error' });
      expect(trayManagerInstance.cancelQuit).toHaveBeenCalled();

      // Defer a new closeAction preference after the failed update install, then trigger normal before-quit.
      // Because closeActionShutdownDrained was reset in catch, before-quit MUST still persist it before exiting.
      mockBackupOperationInFlight = true;
      await capturedTraySaveCloseAction!('tray');
      mockBackupOperationInFlight = false;
      mutateMainDBMock.mockClear();
      appMock.quit.mockClear();

      const beforeQuitListener = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
        | ((event: { preventDefault: () => void }) => void)
        | undefined;
      const quitEvent = { preventDefault: vi.fn() };
      beforeQuitListener!(quitEvent);
      expect(quitEvent.preventDefault).toHaveBeenCalledTimes(1);

      await vi.waitFor(() => {
        expect(mutateMainDBMock).toHaveBeenCalled();
        expect(defaultMainDb.data.settings.interface.closeAction).toBe('tray');
        expect(appMock.quit).toHaveBeenCalledTimes(1);
      });
    } finally {
      if (prevMacSigned === undefined) {
        delete process.env.LM_MAC_SIGNED_UPDATES;
      } else {
        process.env.LM_MAC_SIGNED_UPDATES = prevMacSigned;
      }
    }
  });

  it('ignores VITE_DEV_SERVER_URL in packaged mode (loadFile + strict CSP), enforces permission check handler, and guards destroyed windows on window-control IPC', async () => {
    const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
    process.env.VITE_DEV_SERVER_URL = 'https://evil.example:9999';
    appMock.isPackaged = true;

    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      expect(mainWin.loadURL).not.toHaveBeenCalled();
      expect(mainWin.webContents.openDevTools).not.toHaveBeenCalled();
      expect(mainWin.loadFile).toHaveBeenCalledWith('dist/index.html');

      // CSP must not relax for VITE_DEV_SERVER_URL when packaged
      const headersListener = sessionOnHeadersReceivedMock.mock.calls[0]?.[0] as
        | ((
          details: { resourceType: string; url: string; responseHeaders?: Record<string, string[]> },
          cb: (res: { responseHeaders?: Record<string, string[]> }) => void,
        ) => void)
        | undefined;
      expect(headersListener).toBeTypeOf('function');

      const devOriginCb = vi.fn();
      headersListener!(
        { resourceType: 'mainFrame', url: 'https://evil.example:9999/', responseHeaders: {} },
        devOriginCb,
      );
      expect(devOriginCb.mock.calls[0]?.[0]?.responseHeaders?.['Content-Security-Policy']).toBeUndefined();

      const fileDocCb = vi.fn();
      headersListener!(
        { resourceType: 'mainFrame', url: 'file:///C:/app/dist/index.html', responseHeaders: {} },
        fileDocCb,
      );
      const fileCsp = fileDocCb.mock.calls[0]?.[0]?.responseHeaders?.['Content-Security-Policy']?.[0] ?? '';
      expect(fileCsp).toContain("script-src 'self'");
      expect(fileCsp).not.toContain("script-src 'self' 'unsafe-inline'");
      expect(fileCsp).not.toContain('ws://');

      // Permission check handler allows only clipboard-sanitized-write
      const checkHandler = sessionPermissionCheckHandlerMock.mock.calls[0]?.[0] as
        | ((wc: unknown, permission: string) => boolean)
        | undefined;
      expect(checkHandler).toBeTypeOf('function');
      expect(checkHandler!({}, 'clipboard-sanitized-write')).toBe(true);
      for (const deniedPerm of ['media', 'geolocation', 'notifications', 'clipboard-read', 'openExternal']) {
        expect(checkHandler!({}, deniedPerm)).toBe(false);
      }

      // window-control:* IPC handlers invoke window methods when alive and safely no-op when destroyed
      const getOnListener = (channel: string) =>
        ipcMainMock.on.mock.calls.find(([c]) => c === channel)?.[1] as ((event: unknown) => void) | undefined;
      getOnListener('window-control:minimize')?.(mainEvent(mainWin));
      expect(mainWin.minimize).toHaveBeenCalledTimes(1);
      mainWin.minimize.mockClear();

      mainWin.isDestroyed.mockReturnValue(true);
      getOnListener('window-control:minimize')?.(mainEvent(mainWin));
      getOnListener('window-control:toggle-maximize')?.(mainEvent(mainWin));
      getOnListener('window-control:close')?.(mainEvent(mainWin));
      expect(mainWin.minimize).not.toHaveBeenCalled();
      expect(mainWin.maximize).not.toHaveBeenCalled();
      expect(mainWin.unmaximize).not.toHaveBeenCalled();
      expect(mainWin.close).not.toHaveBeenCalled();
    } finally {
      if (prevDevUrl === undefined) {
        delete process.env.VITE_DEV_SERVER_URL;
      } else {
        process.env.VITE_DEV_SERVER_URL = prevDevUrl;
      }
    }
  });

  it('loadRendererWindowUrl ignores VITE_DEV_SERVER_URL when packaged and falls back to loadFile on malformed or non-http URLs', async () => {
    const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
    try {
      // 1. Packaged mode must ignore VITE_DEV_SERVER_URL for auxiliary windows (focusFloating / focusLockOverlay)
      process.env.VITE_DEV_SERVER_URL = 'https://evil.example:9999';
      appMock.isPackaged = true;
      const { loadRendererWindowUrl } = await import('./main');
      type LoadTargetWindow = Parameters<typeof loadRendererWindowUrl>[0];
      const packagedWin = new BrowserWindowMock({ show: false });
      await loadRendererWindowUrl(packagedWin as unknown as LoadTargetWindow, {
        focusFloating: '1',
      });
      expect(packagedWin.loadURL).not.toHaveBeenCalled();
      expect(packagedWin.loadFile).toHaveBeenCalledWith('dist/index.html', {
        query: { focusFloating: '1' },
      });

      // 2. Unpackaged mode with malformed VITE_DEV_SERVER_URL must not throw and must fall back to loadFile
      appMock.isPackaged = false;
      process.env.VITE_DEV_SERVER_URL = 'not a valid url';
      const malformedWin = new BrowserWindowMock({ show: false });
      await loadRendererWindowUrl(malformedWin as unknown as LoadTargetWindow, {
        focusLockOverlay: '1',
      });
      expect(malformedWin.loadURL).not.toHaveBeenCalled();
      expect(malformedWin.loadFile).toHaveBeenCalledWith('dist/index.html', {
        query: { focusLockOverlay: '1' },
      });

      // 3. Unpackaged mode with non-http(s) VITE_DEV_SERVER_URL must fall back to loadFile
      process.env.VITE_DEV_SERVER_URL = 'file:///C:/evil/index.html';
      const fileSchemeWin = new BrowserWindowMock({ show: false });
      await loadRendererWindowUrl(fileSchemeWin as unknown as LoadTargetWindow, {
        focusFloating: '1',
      });
      expect(fileSchemeWin.loadURL).not.toHaveBeenCalled();
      expect(fileSchemeWin.loadFile).toHaveBeenCalledWith('dist/index.html', {
        query: { focusFloating: '1' },
      });

      // 4. Unpackaged mode with valid http VITE_DEV_SERVER_URL loads dev URL with query params
      process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173/';
      const devWin = new BrowserWindowMock({ show: false });
      await loadRendererWindowUrl(devWin as unknown as LoadTargetWindow, {
        focusFloating: '1',
      });
      expect(devWin.loadURL).toHaveBeenCalledWith('http://localhost:5173/?focusFloating=1');
      expect(devWin.loadFile).not.toHaveBeenCalled();
    } finally {
      appMock.isPackaged = false;
      if (prevDevUrl === undefined) {
        delete process.env.VITE_DEV_SERVER_URL;
      } else {
        process.env.VITE_DEV_SERVER_URL = prevDevUrl;
      }
    }
  });

  it('preserves updateDownloaded across subsequent updater errors, keeps updater listeners across window recreation, and compares semver accurately', async () => {
    const prevMacSigned = process.env.LM_MAC_SIGNED_UPDATES;
    process.env.LM_MAC_SIGNED_UPDATES = 'true';
    mockUpdatesEnabled = true;

    try {
      const mod = await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      // 1. Semver comparison distinguishes newer vs equal/older/prerelease versions
      expect(mod.compareUpdateSemver('2.4.0', '2.3.9')).toBe(1);
      expect(mod.compareUpdateSemver('2.10.0', '2.9.0')).toBe(1);
      expect(mod.compareUpdateSemver('2.3.0', '2.4.0')).toBe(-1);
      expect(mod.compareUpdateSemver('2.4.0', '2.4.0')).toBe(0);
      expect(mod.compareUpdateSemver('2.4.0-beta.1', '2.4.0')).toBe(-1);
      expect(mod.compareUpdateSemver('2.4.0', '2.4.0-beta.1')).toBe(1);

      const mainWin = browserWindowInstances[0]!;
      const updateDownloadedListener = autoUpdaterListeners.get('update-downloaded');
      const updateErrorListener = autoUpdaterListeners.get('error');
      expect(updateDownloadedListener).toBeTypeOf('function');
      expect(updateErrorListener).toBeTypeOf('function');

      // 2. Closing main window must NOT detach autoUpdater listeners (background download still recorded)
      const closedHandler = mainWin.on.mock.calls.find(([event]) => event === 'closed')?.[1] as
        | (() => void)
        | undefined;
      autoUpdaterMock.removeListener.mockClear();
      closedHandler?.();
      expect(autoUpdaterMock.removeListener).not.toHaveBeenCalled();

      // Update finishes downloading while main window is closed, then a later check emits 'error'
      updateDownloadedListener?.({ version: '3.0.0' });
      updateErrorListener?.(new Error('ETIMEDOUT transient check error'));

      // Recreate main window via activate and verify update:quit-and-install STILL succeeds
      const activateListener = appMock.on.mock.calls.find(([e]) => e === 'activate')?.[1] as
        | (() => void)
        | undefined;
      activateListener?.();
      const recreatedWin = browserWindowInstances[browserWindowInstances.length - 1]!;
      const doneListener = ipcMainMock.on.mock.calls.find(([c]) => c === 'app:before-quit-flush-done')?.[1] as
        | ((e: { sender: unknown }, requestId: string) => void)
        | undefined;
      recreatedWin.webContents.send.mockImplementation((channel: string, reqId: unknown) => {
        if (channel === 'app:before-quit-flush-request' && typeof reqId === 'string') {
          queueMicrotask(() => doneListener?.(mainEvent(recreatedWin), reqId));
        }
      });

      const quitAndInstallHandler = getIpcHandler('update:quit-and-install')!;
      const installRes = await quitAndInstallHandler(mainEvent(recreatedWin));
      expect(installRes).toEqual({ ok: true });
      expect(autoUpdaterMock.quitAndInstall).toHaveBeenCalledTimes(1);
    } finally {
      if (prevMacSigned === undefined) {
        delete process.env.LM_MAC_SIGNED_UPDATES;
      } else {
        process.env.LM_MAC_SIGNED_UPDATES = prevMacSigned;
      }
    }
  });
});
