// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const browserWindowInstances: BrowserWindowMock[] = [];
let capturedSecondInstanceHandler: ((commandLine?: string[], workingDirectory?: string) => void) | null = null;
let capturedTrayRestoreMainWindow: (() => void) | null = null;
let capturedTrayGetCloseAction: (() => unknown) | null = null;
let capturedTraySaveCloseAction: ((action: 'tray' | 'quit') => Promise<boolean | void> | boolean | void) | null = null;
let capturedTrayConfirmCloseAction:
  | (() => Promise<{ action: 'quit' | 'tray'; remember: boolean } | null>)
  | null = null;
let currentUserDataDir = '';
let capturedDbWriteGuard: ((channel: string) => void) | null = null;
let capturedNotesWriteGuard: ((channel: string) => void) | null = null;
let capturedJournalWriteGuard: ((channel: string) => void) | null = null;
let capturedDbLifecycleHooks: Record<string, (...args: any[]) => any> = {};
let mockBackupOperationInFlight = false;
let mockMainDBGeneration = 0;
const mockStoreData = new Map<string, unknown>();

const trayManagerInstance = {
  attachWindow: vi.fn(),
  handleWindowClose: vi.fn(async () => {}),
  showMainWindow: vi.fn(() => {
    return capturedTrayRestoreMainWindow?.();
  }),
  markQuitting: vi.fn(),
  cancelQuit: vi.fn(),
  setExternalAgentNotice: vi.fn(),
  destroyTray: vi.fn(() => {
    trayManagerInstance.dispose();
  }),
  dispose: vi.fn(),
};

const createTrayManagerMock = vi.fn((options: {
  restoreMainWindow?: () => void;
  getCloseAction?: () => unknown;
  saveCloseAction?: (action: 'tray' | 'quit') => Promise<boolean | void> | boolean | void;
  confirmCloseAction?: () => Promise<{ action: 'quit' | 'tray'; remember: boolean } | null>;
}) => {
  capturedTrayRestoreMainWindow = options.restoreMainWindow ?? null;
  capturedTrayGetCloseAction = options.getCloseAction ?? null;
  capturedTraySaveCloseAction = options.saveCloseAction ?? null;
  capturedTrayConfirmCloseAction = options.confirmCloseAction ?? null;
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
  setPath: vi.fn(),
  setAppUserModelId: vi.fn(),
  requestSingleInstanceLock: vi.fn(() => true),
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
  showMessageBox: vi.fn(),
  showErrorBox: vi.fn(),
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn(),
};

const shellMock = {
  openPath: vi.fn(async () => ''),
  openExternal: vi.fn(async () => {}),
  showItemInFolder: vi.fn(),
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

class BrowserWindowMock {
  static getAllWindows = vi.fn(() => browserWindowInstances);
  static fromWebContents = vi.fn();

  id = browserWindowInstances.length + 1;
  currentUrl = 'http://localhost:5173/';
  webContents = {
    send: vi.fn(),
    setZoomFactor: vi.fn(),
    setZoomLevel: vi.fn(),
    getZoomFactor: vi.fn(() => 1),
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
    this.currentUrl = `file:///${filePath.replace(/\\/g, '/')}`;
  });
  setMenuBarVisibility = vi.fn();
  isDestroyed = vi.fn(() => false);
  isMinimized = vi.fn(() => false);
  isFullScreen = vi.fn(() => false);
  setFullScreen = vi.fn((enabled: boolean) => {
    this.isFullScreen.mockReturnValue(enabled);
  });
  setAlwaysOnTop = vi.fn();
  setClosable = vi.fn();
  setMinimizable = vi.fn();
  setSkipTaskbar = vi.fn();
  isMaximized = vi.fn(() => false);
  maximize = vi.fn();
  unmaximize = vi.fn();
  destroy = vi.fn();
  bounds: { x: number; y: number; width: number; height: number };
  contentBounds: { x: number; y: number; width: number; height: number };
  getBounds = vi.fn(() => this.bounds);
  getContentBounds = vi.fn(() => this.contentBounds);
  setBounds = vi.fn((bounds: { x: number; y: number; width: number; height: number }) => {
    this.bounds = { ...bounds };
    this.contentBounds = { ...bounds };
  });
  setSize = vi.fn((width: number, height: number) => {
    this.bounds = { ...this.bounds, width, height };
    this.contentBounds = { ...this.contentBounds, width, height };
  });
  setContentSize = vi.fn((width: number, height: number) => {
    this.bounds = { ...this.bounds, width, height };
    this.contentBounds = { ...this.contentBounds, width, height };
  });
  setContentBounds = vi.fn((bounds: { x: number; y: number; width: number; height: number }) => {
    this.bounds = { ...bounds };
    this.contentBounds = { ...bounds };
  });
  setPosition = vi.fn((x: number, y: number) => {
    this.bounds = { ...this.bounds, x, y };
    this.contentBounds = { ...this.contentBounds, x, y };
  });
  restore = vi.fn();
  isVisible = vi.fn(() => true);
  show = vi.fn();
  hide = vi.fn();
  focus = vi.fn();
  close = vi.fn(() => {
    const closeListener = this.on.mock.calls.find(([eventName]) => eventName === 'close')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    closeListener?.({ preventDefault: vi.fn() });
  });

  constructor(public options: Record<string, unknown>) {
    this.bounds = {
      x: Number(options.x ?? 100),
      y: Number(options.y ?? 100),
      width: Number(options.width ?? 260),
      height: Number(options.height ?? 128),
    };
    this.contentBounds = { ...this.bounds };
    browserWindowInstances.push(this);
  }
}

const powerMonitorMock = {
  on: vi.fn(),
  off: vi.fn(),
  removeListener: vi.fn(),
};

const sessionPermissionRequestHandlerMock = vi.fn();
const sessionHeadersReceivedMock = vi.fn();
const sessionMock = {
  defaultSession: {
    setPermissionRequestHandler: sessionPermissionRequestHandlerMock,
    webRequest: {
      onHeadersReceived: sessionHeadersReceivedMock,
    },
  },
};

const fakeAppMenu = { id: 'default-menu' };
const menuMock = {
  getApplicationMenu: vi.fn(() => fakeAppMenu),
  setApplicationMenu: vi.fn(),
};

vi.mock('electron', () => {
  const electronMock = {
    app: appMock,
    BrowserWindow: BrowserWindowMock,
    ipcMain: ipcMainMock,
    Menu: menuMock,
    protocol: protocolMock,
    nativeImage: nativeImageMock,
    nativeTheme: {
      shouldUseDarkColors: false,
    },
    dialog: dialogMock,
    shell: shellMock,
    screen: screenMock,
    powerMonitor: powerMonitorMock,
    session: sessionMock,
  };

  return {
    ...electronMock,
    default: electronMock,
  };
});

vi.mock('electron-updater', () => ({
  autoUpdater: {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    on: vi.fn(),
    removeListener: vi.fn(),
    checkForUpdatesAndNotify: vi.fn(),
    checkForUpdates: vi.fn(),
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

vi.mock('./ai/secretStore', () => ({
  setupAiSecretStore: vi.fn(),
}));

const {
  setupAIStreamBridgeMock,
  setupAIWebSearchMock,
  setupAIAgentMock,
  getSharedAIAgentServiceMock,
  setupAIMemoryMock,
  resetSharedAIMemoryCacheMock,
} = vi.hoisted(() => ({
  setupAIStreamBridgeMock: vi.fn(),
  setupAIWebSearchMock: vi.fn(),
  setupAIAgentMock: vi.fn(),
  getSharedAIAgentServiceMock: vi.fn<() => {
    hasActiveRun: () => boolean;
    resetAfterDatabaseChange: () => void;
  } | null>(() => null),
  setupAIMemoryMock: vi.fn(),
  resetSharedAIMemoryCacheMock: vi.fn(),
}));

vi.mock('./ai/streamBridge', () => ({
  setupAIStreamBridge: setupAIStreamBridgeMock,
}));

vi.mock('./ai/webSearch', () => ({
  setupAIWebSearch: setupAIWebSearchMock,
}));

vi.mock('./ai/modelDiscovery', () => ({
  setupAIModelDiscovery: vi.fn(),
}));

vi.mock('./ai/providerValidation', () => ({
  setupAIProviderValidation: vi.fn(),
}));

vi.mock('./ai/agentIpc', () => ({
  setupAIAgent: setupAIAgentMock,
  getSharedAIAgentService: getSharedAIAgentServiceMock,
  setExternalWriteLeaseGuard: vi.fn(),
}));

vi.mock('./ai/memoryIpc', () => ({
  setupAIMemory: setupAIMemoryMock,
  resetSharedAIMemoryCache: resetSharedAIMemoryCacheMock,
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
    interface: {},
    diet: { dailyWaterGoal: 2000 },
    schedule: { dayStartHour: 0 },
  },
});

const defaultMainDb = {
  data: createDefaultMainDbData(),
  write: vi.fn(async () => {}),
};

const broadcastAllDBCollectionsMock = vi.fn();
const broadcastDBUpdatedMock = vi.fn();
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
  getMainDBGeneration: vi.fn(() => mockMainDBGeneration),
  mutateMainDB: mutateMainDBMock,
  runWithMainDBWriteLock: vi.fn(async <T>(task: () => Promise<T>) => task()),
  clearV2Tables: vi.fn(),
  setDbLifecycleHooks: vi.fn((hooks: Record<string, (...args: any[]) => any>) => {
    capturedDbLifecycleHooks = hooks;
  }),
  broadcastDBUpdated: broadcastDBUpdatedMock,
  broadcastAllDBCollections: broadcastAllDBCollectionsMock,
  setExternalWriteLeaseGuard: vi.fn((guard: ((channel: string) => void) | null) => {
    capturedDbWriteGuard = guard;
  }),
  setBackupOperationInFlight: vi.fn((active: boolean) => {
    mockBackupOperationInFlight = active;
  }),
  isBackupOperationInFlight: vi.fn(() => mockBackupOperationInFlight),
  assertNoBackupInFlight: vi.fn(() => {
    if (mockBackupOperationInFlight) {
      throw new Error('正在执行备份或恢复操作，请等待完成后再试');
    }
  }),
  consumeStartupRecoveryNotice: vi.fn(() => null),
  normalizeImportedDBSnapshot: vi.fn((raw: unknown) => raw),
  normalizeStoredDBSnapshot: vi.fn((raw: unknown) => raw),
  replaceAllDBData: vi.fn(async (_db: unknown, snapshot: unknown) => {
    defaultMainDb.data = snapshot as typeof defaultMainDb.data;
    mockMainDBGeneration += 1;
    return snapshot;
  }),
  setupDB: vi.fn(async () => {}),
  swapMainSqliteFile: vi.fn(async () => {
    mockMainDBGeneration += 1;
  }),
  updateMainDBUiZoomFactor: vi.fn(async () => null),
}));

vi.mock('./journalLibrary', () => ({
  getJournalRoot: vi.fn(() => (currentUserDataDir ? path.join(currentUserDataDir, 'Journals') : 'C:\\Documents\\青竹\\Journals')),
  reconcileJournalLibraryMirror: vi.fn(async () => ({ removedFiles: 0, writtenFiles: 0 })),
  syncJournalMirror: vi.fn(async () => ''),
  drainJournalMirrorQueue: vi.fn(async () => {}),
  setExternalWriteLeaseGuard: vi.fn((guard: ((channel: string) => void) | null) => {
    capturedJournalWriteGuard = guard;
  }),
  setupJournalLibraryHandlers: vi.fn(),
}));

vi.mock('./notes', () => ({
  cleanupAllExportWindows: vi.fn(),
  cleanupNotesWatcher: vi.fn(),
  collectNotesForFts: vi.fn(async () => []),
  getNotesRoot: vi.fn(() => (currentUserDataDir ? path.join(currentUserDataDir, 'Notes') : 'C:\\Documents\\青竹\\Notes')),
  isMarkdownFileName: vi.fn((name: string) => name.toLowerCase().endsWith('.md')),
  resetNotesFtsInitialized: vi.fn(),
  resolveAuthorizedExportNoteMediaPaths: vi.fn((_noteFilePath: string, candidatePaths: readonly string[]) => [...candidatePaths]),
  syncAllNotesFtsBestEffort: vi.fn(async () => {}),
  drainNotesRootQueue: vi.fn(async () => {}),
  setExternalWriteLeaseGuard: vi.fn((guard: ((channel: string) => void) | null) => {
    capturedNotesWriteGuard = guard;
  }),
  setupNotesHandlers: vi.fn(),
}));

vi.mock('./features', () => ({
  UPDATES_ENABLED: false,
}));

vi.mock('./zoom', () => ({
  DEFAULT_ZOOM_FACTOR: 1.1,
  MIN_ZOOM_FACTOR: 0.5,
  MAX_ZOOM_FACTOR: 2,
  normalizeZoomFactor: vi.fn((value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 1.1;
    return Math.round(Math.min(2, Math.max(0.5, value)) * 100) / 100;
  }),
  getZoomAction: vi.fn(() => null),
  nextZoomFactor: vi.fn((_current: number) => 1.1),
}));

const tickDailySummaryReminderMock = vi.fn();

vi.mock('./notifications', () => ({
  createNotificationManager: vi.fn(() => ({
    startDailySummaryScheduler: vi.fn(),
    tickDailySummaryReminder: tickDailySummaryReminderMock,
    syncFocusReminderState: vi.fn(),
    syncFocusSessionSnapshot: vi.fn(),
    dispose: vi.fn(),
  })),
}));

vi.mock('./trayManager', () => ({
  createTrayManager: createTrayManagerMock,
}));

vi.mock('./safeMainProcessLogging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./safeMainProcessLogging')>();
  return {
    ...actual,
    installSafeMainProcessLogging: vi.fn(),
    sanitizeErrorTextForRenderer: vi.fn((err: unknown, fallback = '检查更新失败，请稍后重试') =>
      err instanceof Error ? err.message : fallback,
    ),
    sanitizePathForLog: vi.fn((targetPath: string) => targetPath),
    sanitizeUrlForLog: vi.fn((rawUrl: string) => rawUrl),
  };
});

vi.mock('./singleInstance', () => ({
  registerSingleInstanceGuard: registerSingleInstanceGuardMock,
}));

vi.mock('../src/shared/startupTheme', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/startupTheme')>();
  return {
    ...actual,
    buildStartupThemeSnapshot: vi.fn(() => ({
      backgroundColor: '#ffffff',
    })),
    buildStartupSnapshot: vi.fn((_value: unknown, showSplashScreen: boolean) => ({
      backgroundColor: '#ffffff',
      showSplashScreen,
    })),
    resolveStartupAppearance: vi.fn((
      settingsLike?: {
        general?: { theme?: string | null } | null;
        interface?: { colorModePref?: string | null; themeAccent?: string | null } | null;
      } | null,
      _now?: Date,
      systemPrefersDark = false,
    ) => {
      const colorModePref = settingsLike?.interface?.colorModePref
        ?? (settingsLike?.general?.theme === 'dark'
          ? 'dark'
          : (settingsLike?.general?.theme === 'system' ? 'system' : 'light'));
      const colorMode = colorModePref === 'dark' || (colorModePref === 'system' && systemPrefersDark)
        ? 'dark'
        : 'light';
      const theme = settingsLike?.interface?.themeAccent || 'emerald';
      return {
        userTheme: theme,
        theme,
        backgroundColor: colorMode === 'dark' ? '#161513' : '#ffffff',
        colorScheme: colorMode,
        colorMode,
        colorModePref,
        themePref: 'manual',
        themeTimeAuto: false,
        themeAccent: theme,
      };
    }),
  };
});

vi.mock('./mediaAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./mediaAccess')>();
  return {
    ...actual,
    addAuthorizedMediaGrants: vi.fn(() => ({ version: 2, roots: [], files: [] })),
    addAuthorizedMediaRoots: vi.fn(() => []),
    authorizeMediaFilesForSession: vi.fn((paths: string[]) => paths),
    authorizeMediaFilesForSessionAsync: vi.fn(async (paths: string[]) => paths),
    clearAuthorizedMediaGrants: vi.fn(),
    clearSessionAuthorizedMediaFiles: vi.fn(),
    clearSessionAuthorizedMediaFilesWithinDir: vi.fn(),
    clampThumbnailSize: vi.fn((size: number) => size),
    collectAuthorizedMediaGrants: vi.fn(() => ({ roots: [], files: [] })),
    collectAuthorizedMediaRoots: vi.fn(() => []),
    createMediaThumbnailCacheKey: vi.fn(() => 'thumb-key'),
    extractNotesExportFilePathFromUrl: actual.extractNotesExportFilePathFromUrl,
    getFixedMediaRoots: vi.fn(() => []),
    isAllowedLifemanagerMediaExtension: vi.fn(() => true),
    isMediaRequestAuthorized: vi.fn(() => true),
    isNotesExportSenderUrl: actual.isNotesExportSenderUrl,
    isPathAllowedByRoots: vi.fn(() => true),
    isSensitiveMediaPath: actual.isSensitiveMediaPath,
    isSupportedMediaFilePath: actual.isSupportedMediaFilePath,
    listMediaFilesRecursive: vi.fn(async () => []),
    isTrustedMediaSender: vi.fn(() => true),
    MEDIA_THUMBNAIL_FAILURE_TTL_MS: 1000,
    parseHttpByteRange: vi.fn(() => null),
    pruneMissingAuthorizedMediaGrants: vi.fn(() => ({ version: 2, roots: [], files: [] })),
    readAuthorizedMediaGrants: vi.fn(() => ({ version: 2, roots: [], files: [] })),
    readAuthorizedMediaRoots: vi.fn(() => []),
    resolveLifemanagerRequestPath: vi.fn(() => 'C:\\file.png'),
    revokeAuthorizedMediaGrantsWithinDir: vi.fn(() => ({ version: 2, roots: [], files: [] })),
  };
});

vi.mock('./saveImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./saveImage')>();
  return {
    MAX_SAVE_IMAGE_BASE64_LENGTH: actual.MAX_SAVE_IMAGE_BASE64_LENGTH,
    validateExportDirectory: vi.fn(actual.validateExportDirectory),
    saveImageToDefaultPath: vi.fn(),
    saveImageToDialogPath: vi.fn(),
    writeBase64ImageFile: vi.fn(),
  };
});

const originalArgv = [...process.argv];

const mainEvent = (win?: BrowserWindowMock) => ({
  sender: (win ?? browserWindowInstances[0])?.webContents,
  senderFrame: { parent: null },
});

describe('main window bootstrap', () => {
  beforeAll(async () => {
    currentUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-main-warmup-'));
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      const beforeQuitCalls = appMock.on.mock.calls.filter(([eventName]) => eventName === 'before-quit');
      for (const [, listener] of beforeQuitCalls) {
        if (typeof listener === 'function') {
          (listener as (event: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      if (currentUserDataDir) {
        fs.rmSync(currentUserDataDir, { recursive: true, force: true });
        currentUserDataDir = '';
      }
    }
  }, 60_000);

  beforeEach(() => {
    browserWindowInstances.length = 0;
    vi.clearAllMocks();
    vi.resetModules();
    capturedSecondInstanceHandler = null;
    capturedTrayRestoreMainWindow = null;
    capturedTrayGetCloseAction = null;
    capturedTraySaveCloseAction = null;
    capturedTrayConfirmCloseAction = null;
    capturedDbWriteGuard = null;
    capturedNotesWriteGuard = null;
    capturedJournalWriteGuard = null;
    capturedDbLifecycleHooks = {};
    mockBackupOperationInFlight = false;
    mockMainDBGeneration = 0;
    mockStoreData.clear();
    getSharedAIAgentServiceMock.mockReturnValue(null);
    defaultMainDb.data = createDefaultMainDbData();
    currentUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-main-test-'));
    process.argv = [...originalArgv];
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
  });

  afterEach(async () => {
    const win = browserWindowInstances[0];
    const stopHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:stop')?.[1] as
      | ((event: unknown, options: { save: boolean }) => Promise<unknown>)
      | undefined;
    if (stopHandler && win && !win.isDestroyed()) {
      await stopHandler(mainEvent(win), { save: false }).catch(() => {});
    }
    const beforeQuitCalls = appMock.on.mock.calls.filter(([eventName]) => eventName === 'before-quit');
    for (const [, listener] of beforeQuitCalls) {
      if (typeof listener === 'function') {
        (listener as (event: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
    process.argv = [...originalArgv];
    if (currentUserDataDir) {
      fs.rmSync(currentUserDataDir, { recursive: true, force: true });
      currentUserDataDir = '';
    }
  });

  it('creates the main window with global minimum size constraints', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    expect(browserWindowInstances).toHaveLength(1);
    expect(browserWindowInstances[0]?.options).toEqual(expect.objectContaining({
      width: 1200,
      height: 800,
      minWidth: 960,
      minHeight: 680,
      show: false,
      hasShadow: true,
      roundedCorners: true,
      thickFrame: true,
      frame: false,
      titleBarStyle: 'hidden',
    }));
    expect(browserWindowInstances[0]?.options).not.toHaveProperty('transparent', true);
    expect(browserWindowInstances[0]?.options).not.toHaveProperty('backgroundMaterial', 'acrylic');
  }, 60_000);

  it('reveals the hidden main window when ready-to-show fires', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const win = browserWindowInstances[0];
    expect(win?.options).toHaveProperty('show', false);

    const readyToShowListener = win?.once.mock.calls.find(([eventName]) => eventName === 'ready-to-show')?.[1] as
      | (() => void)
      | undefined;
    expect(readyToShowListener).toBeTruthy();

    readyToShowListener?.();

    expect(win?.show).toHaveBeenCalledTimes(1);
  });

  it('registers the AI stream bridge bound to the main window and the web search handlers', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    // streamBridge 以主窗口读取器装配（每次发送时取，避免缓存已销毁实例）。
    expect(setupAIStreamBridgeMock).toHaveBeenCalledTimes(1);
    const bridgeDeps = setupAIStreamBridgeMock.mock.calls[0]?.[0] as {
      getWindow: () => unknown;
    };
    expect(typeof bridgeDeps?.getWindow).toBe('function');

    // 联网搜索、Agent 与记忆中心处理器均在启动期注册。
    expect(setupAIWebSearchMock).toHaveBeenCalledTimes(1);
    expect(setupAIAgentMock).toHaveBeenCalledTimes(1);
    expect(setupAIMemoryMock).toHaveBeenCalledTimes(1);
  });

  it('registers the startup snapshot and theme IPC channels before window creation', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    expect(ipcMainMock.on).toHaveBeenCalledWith('app:get-startup-theme-snapshot', expect.any(Function));
    expect(ipcMainMock.on).toHaveBeenCalledWith('app:get-startup-snapshot', expect.any(Function));
    expect(protocolMock.handle).toHaveBeenCalledWith('lifemanager-file', expect.any(Function));

    const snapshotHandler = ipcMainMock.on.mock.calls.find(
      ([channel]) => channel === 'app:get-startup-snapshot',
    )?.[1] as
      | ((event: { sender: unknown; senderFrame: { parent: null }; returnValue: unknown }) => void)
      | undefined;
    const event = {
      sender: browserWindowInstances[0]?.webContents,
      senderFrame: { parent: null },
      returnValue: undefined,
    } as { sender: unknown; senderFrame: { parent: null }; returnValue: unknown };

    snapshotHandler?.(event);

    expect(event.returnValue).toEqual(expect.objectContaining({
      showSplashScreen: true,
    }));
  });

  it('attaches the created window to the tray manager and delegates window close handling', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const win = browserWindowInstances[0];
    const closeListener = win?.on.mock.calls.find(([eventName]) => eventName === 'close')?.[1] as
      | ((event: unknown) => void)
      | undefined;
    const closeEvent = { preventDefault: vi.fn() };

    expect(createTrayManagerMock).toHaveBeenCalledTimes(1);
    expect(trayManagerInstance.attachWindow).toHaveBeenCalledWith(win);

    closeListener?.(closeEvent);

    expect(trayManagerInstance.handleWindowClose).toHaveBeenCalledWith(closeEvent, win);
  });

  it('marks quitting and disposes the tray manager during before-quit', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | (() => void)
      | undefined;

    beforeQuitListener?.();

    expect(trayManagerInstance.markQuitting).toHaveBeenCalledTimes(1);
    expect(trayManagerInstance.dispose).toHaveBeenCalledTimes(1);
  });

  it('restores a minimized and hidden main window when the second instance callback fires', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const win = browserWindowInstances[0];
    win?.isMinimized.mockReturnValue(true);
    win?.isVisible.mockReturnValue(false);

    capturedSecondInstanceHandler?.();

    expect(registerSingleInstanceGuardMock).toHaveBeenCalledTimes(1);
    expect(trayManagerInstance.showMainWindow).toHaveBeenCalledTimes(1);
    expect(win?.restore).toHaveBeenCalledTimes(1);
    expect(win?.show).toHaveBeenCalledTimes(1);
    expect(win?.focus).toHaveBeenCalledTimes(1);
  });

  it('recreates the main window from the second instance callback when the previous main window was closed', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const firstWindow = browserWindowInstances[0];
    const closedListener = firstWindow?.on.mock.calls.find(([eventName]) => eventName === 'closed')?.[1] as
      | (() => void)
      | undefined;
    closedListener?.();

    capturedSecondInstanceHandler?.();

    expect(browserWindowInstances).toHaveLength(2);
    expect(browserWindowInstances[1]?.show).toHaveBeenCalledTimes(1);
    expect(browserWindowInstances[1]?.focus).toHaveBeenCalledTimes(1);
  });

  it('waits for a recreated main window to load before opening FocusTimer from the floating reveal action', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const firstWindow = browserWindowInstances[0]!;
    const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:show')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;
    await showFloatingHandler?.(mainEvent(firstWindow));
    const floatingWindow = browserWindowInstances[1]!;

    const closedListener = firstWindow.on.mock.calls.find(([eventName]) => eventName === 'closed')?.[1] as
      | (() => void)
      | undefined;
    closedListener?.();

    const revealHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:reveal-main')?.[1] as
      | ((event: unknown) => boolean)
      | undefined;
    revealHandler?.(mainEvent(floatingWindow));

    const recreated = browserWindowInstances[2];
    expect(recreated).toBeTruthy();
    expect(recreated?.show).toHaveBeenCalledTimes(1);
    expect(recreated?.focus).toHaveBeenCalledTimes(1);
    expect(recreated?.webContents.send).not.toHaveBeenCalledWith('lifemanager:open-page', 'focus-timer');

    const didFinishLoadListener = recreated?.webContents.once.mock.calls.find(([eventName]) => eventName === 'did-finish-load')?.[1] as
      | (() => void)
      | undefined;
    expect(didFinishLoadListener).toBeTruthy();

    didFinishLoadListener?.();

    expect(recreated?.webContents.send).toHaveBeenCalledWith('lifemanager:open-page', 'focus-timer');
  });

  it('waits for a recreated main window to load before opening a page from a system notification click', async () => {
    await import('./main');
    const { createNotificationManager } = await import('./notifications');
    await Promise.resolve();
    await Promise.resolve();

    const firstWindow = browserWindowInstances[0];
    const closedListener = firstWindow?.on.mock.calls.find(([eventName]) => eventName === 'closed')?.[1] as
      | (() => void)
      | undefined;
    closedListener?.();

    const notificationOptions = vi.mocked(createNotificationManager).mock.calls[0]?.[0] as
      | { openPage?: (page: 'daily-summary' | 'focus-timer') => void }
      | undefined;
    notificationOptions?.openPage?.('daily-summary');

    const recreated = browserWindowInstances[1];
    expect(recreated).toBeTruthy();
    expect(recreated?.show).toHaveBeenCalledTimes(1);
    expect(recreated?.focus).toHaveBeenCalledTimes(1);
    expect(recreated?.webContents.send).not.toHaveBeenCalledWith('lifemanager:open-page', 'daily-summary');

    const didFinishLoadListener = recreated?.webContents.once.mock.calls.find(([eventName]) => eventName === 'did-finish-load')?.[1] as
      | (() => void)
      | undefined;
    expect(didFinishLoadListener).toBeTruthy();

    didFinishLoadListener?.();

    expect(recreated?.webContents.send).toHaveBeenCalledWith('lifemanager:open-page', 'daily-summary');
  });

  it('registers a native fullscreen IPC handler for the renderer focus scene', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const win = browserWindowInstances[0];
    BrowserWindowMock.fromWebContents.mockReturnValue(win);
    const handler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'window-control:set-fullscreen')?.[1] as
      | ((event: { sender: unknown; senderFrame?: { parent: unknown } }, enabled: boolean) => boolean)
      | undefined;

    expect(handler).toBeTruthy();

    const enterResult = handler?.({ sender: win?.webContents, senderFrame: { parent: null } }, true);
    expect(win?.setFullScreen).toHaveBeenCalledWith(true);
    expect(enterResult).toBe(true);

    const exitResult = handler?.({ sender: win?.webContents, senderFrame: { parent: null } }, false);
    expect(win?.setFullScreen).toHaveBeenCalledWith(false);
    expect(exitResult).toBe(false);
  });

  it('registers focus session and floating window IPC handlers', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    expect(ipcMainMock.handle.mock.calls.map(([channel]) => channel)).toEqual(expect.arrayContaining([
      'focus-session:get-snapshot',
      'focus-session:set-idle-preview',
      'focus-session:start',
      'focus-session:pause',
      'focus-session:resume',
      'focus-session:stop',
      'focus-floating:show',
      'focus-floating:hide',
      'focus-floating:toggle',
      'focus-floating:reveal-main',
      'focus-floating:get-display-settings',
      'focus-floating:get-debug-snapshot',
      'focus-floating:update-display-settings',
      'focus-floating:move-by-delta',
      'focus-floating:resize-by-delta',
    ]));
  });

  it('serves and updates focus floating display settings through IPC', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const getDisplaySettingsHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'focus-floating:get-display-settings',
    )?.[1] as
      | ((_event: unknown) => unknown)
      | undefined;
    const updateDisplaySettingsHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'focus-floating:update-display-settings',
    )?.[1] as
      | ((_event: unknown, patch: unknown) => unknown)
      | undefined;

    expect(getDisplaySettingsHandler?.(mainEvent())).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
    expect(updateDisplaySettingsHandler?.(mainEvent(), {
      layoutPreset: 'bar',
      showTargetName: false,
    })).toEqual({
      layoutPreset: 'bar',
      showTargetName: false,
      width: 320,
      height: 72,
    });
    expect(browserWindowInstances[0]?.webContents.send).toHaveBeenCalledWith(
      'focus-floating:display-settings',
      {
        layoutPreset: 'bar',
        showTargetName: false,
        width: 320,
        height: 72,
      },
    );
    expect(getDisplaySettingsHandler?.(mainEvent())).toEqual({
      layoutPreset: 'bar',
      showTargetName: false,
      width: 320,
      height: 72,
    });
  });

  it('serves focus floating debug snapshots through IPC', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:show')?.[1] as
      | ((_event: unknown) => Promise<unknown>)
      | undefined;
    const getDebugSnapshotHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'focus-floating:get-debug-snapshot',
    )?.[1] as
      | ((_event: unknown) => unknown)
      | undefined;
    const updateDisplaySettingsHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'focus-floating:update-display-settings',
    )?.[1] as
      | ((_event: unknown, patch: unknown) => unknown)
      | undefined;

    await showFloatingHandler?.(mainEvent());
    updateDisplaySettingsHandler?.(mainEvent(), { width: 220, height: 72 });

    expect(getDebugSnapshotHandler?.(mainEvent())).toEqual({
      displaySettings: {
        layoutPreset: 'standard',
        showTargetName: true,
        width: 220,
        height: 72,
      },
      windowBounds: expect.objectContaining({
        width: 220,
        height: 72,
      }),
      contentBounds: expect.objectContaining({
        width: 220,
        height: 72,
      }),
      visible: true,
      destroyed: false,
      pendingProgrammaticResize: expect.any(Object),
      url: 'http://localhost:5173/?focusFloating=1',
    });
  });

  it('moves the focus floating window through the custom move IPC handler', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:show')?.[1] as
      | ((_event: unknown) => Promise<unknown>)
      | undefined;
    const moveByDeltaHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:move-by-delta')?.[1] as
      | ((_event: unknown, delta: unknown) => unknown)
      | undefined;

    await showFloatingHandler?.(mainEvent());
    const floating = browserWindowInstances[1];
    floating?.webContents.send.mockClear();

    expect(moveByDeltaHandler).toBeTruthy();
    const moved = moveByDeltaHandler?.(mainEvent(), { deltaX: 30, deltaY: 20 });

    expect(moved).toBe(true);
    expect(floating?.setPosition).toHaveBeenCalledWith(1660, 908);
    expect(floating?.setBounds).not.toHaveBeenCalledWith({
      x: 1660,
      y: 908,
      width: 260,
      height: 128,
    });
    expect(floating?.webContents.send).not.toHaveBeenCalledWith(
      'focus-floating:display-settings',
      expect.anything(),
    );
  });

  it('resizes the focus floating window through the edge resize IPC handler', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:show')?.[1] as
      | ((_event: unknown) => Promise<unknown>)
      | undefined;
    const resizeByDeltaHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:resize-by-delta')?.[1] as
      | ((_event: unknown, delta: unknown) => unknown)
      | undefined;

    await showFloatingHandler?.(mainEvent());
    const main = browserWindowInstances[0];
    const floating = browserWindowInstances[1];
    if (floating) {
      floating.bounds = { x: 100, y: 100, width: 260, height: 128 };
      floating.webContents.send.mockClear();
    }
    main?.webContents.send.mockClear();

    expect(resizeByDeltaHandler).toBeTruthy();
    const resized = resizeByDeltaHandler?.(mainEvent(), { edge: 'se', deltaX: 60, deltaY: 52 });

    expect(resized).toBe(true);
    expect(floating?.setContentBounds).toHaveBeenCalledWith({
      x: 100,
      y: 100,
      width: 320,
      height: 180,
    });
    expect(main?.webContents.send).toHaveBeenCalledWith(
      'focus-floating:display-settings',
      {
        layoutPreset: 'standard',
        showTargetName: true,
        width: 320,
        height: 180,
      },
    );
    expect(floating?.webContents.send).toHaveBeenCalledWith(
      'focus-floating:display-settings',
      {
        layoutPreset: 'standard',
        showTargetName: true,
        width: 320,
        height: 180,
      },
    );
  });

  it('broadcasts focus session snapshots to renderer windows after session actions', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const win = browserWindowInstances[0];
    const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;

    await startHandler?.(mainEvent(), {
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });

    expect(win?.webContents.send).toHaveBeenCalledWith('focus-session:snapshot', expect.objectContaining({
      status: 'running',
      displayTime: '00:00',
    }));
  });

  it('syncs focus idle preview through focus-session:set-idle-preview without starting a session', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const win = browserWindowInstances[0];
    const setIdlePreviewHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'focus-session:set-idle-preview',
    )?.[1] as
      | ((event: unknown, preview: unknown) => { status?: string; mode?: string; displayTime?: string })
      | undefined;

    expect(setIdlePreviewHandler).toBeTruthy();

    const snapshot = setIdlePreviewHandler?.(mainEvent(win), {
      mode: 'pomodoro',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '阅读' },
    });

    expect(snapshot).toEqual(expect.objectContaining({
      status: 'idle',
      mode: 'pomodoro',
      displayTime: '25:00',
      selection: { type: 'custom', label: '阅读' },
    }));
    expect(win?.webContents.send).toHaveBeenCalledWith('focus-session:snapshot', expect.objectContaining({
      status: 'idle',
      mode: 'pomodoro',
      displayTime: '25:00',
    }));
  });

  it('syncs focus session snapshots into the system notification manager', async () => {
    await import('./main');
    const { createNotificationManager } = await import('./notifications');
    await Promise.resolve();
    await Promise.resolve();

    const notificationManager = vi.mocked(createNotificationManager).mock.results[0]?.value as
      | { syncFocusSessionSnapshot?: ReturnType<typeof vi.fn> }
      | undefined;
    const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;

    await startHandler?.(mainEvent(), {
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });

    expect(notificationManager?.syncFocusSessionSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      status: 'running',
      displayTime: '00:00',
    }));
  });

  it('sends a completed focus notification to the main window when it is visible', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const main = browserWindowInstances[0];
    const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const stopHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:stop')?.[1] as
      | ((event: unknown, options: unknown) => Promise<unknown>)
      | undefined;
    const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:show')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;

    await showFloatingHandler?.(mainEvent(main));
    const floating = browserWindowInstances[1];

    await startHandler?.(mainEvent(main), {
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });
    await stopHandler?.(mainEvent(main), { save: false, completed: true });

    expect(main?.webContents.send).toHaveBeenCalledWith('focus-session:completed', expect.objectContaining({
      status: 'completed',
      lastEvent: 'completed',
    }));
    expect(floating?.webContents.send).not.toHaveBeenCalledWith('focus-session:completed', expect.anything());
  });

  it('falls back to the floating window for completed focus notification when the main window is hidden', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const main = browserWindowInstances[0];
    main?.isVisible.mockReturnValue(false);

    const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const stopHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:stop')?.[1] as
      | ((event: unknown, options: unknown) => Promise<unknown>)
      | undefined;
    const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:show')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;

    await showFloatingHandler?.(mainEvent(main));
    const floating = browserWindowInstances[1];

    await startHandler?.(mainEvent(main), {
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });
    await stopHandler?.(mainEvent(main), { save: false, completed: true });

    expect(main?.webContents.send).not.toHaveBeenCalledWith('focus-session:completed', expect.anything());
    expect(floating?.webContents.send).toHaveBeenCalledWith('focus-session:completed', expect.objectContaining({
      status: 'completed',
      lastEvent: 'completed',
    }));
  });

  it('CALFOC-8: routes completed focus notification to visible floating window when main window is minimized (Windows isVisible=true) and syncs OS fullscreen events to renderer', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const main = browserWindowInstances[0];
    // Simulate Windows Electron behavior: minimized window still reports isVisible() === true
    main?.isVisible.mockReturnValue(true);
    main?.isMinimized.mockReturnValue(true);

    const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const stopHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:stop')?.[1] as
      | ((event: unknown, options: unknown) => Promise<unknown>)
      | undefined;
    const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:show')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;

    await showFloatingHandler?.(mainEvent(main));
    const floating = browserWindowInstances[1];

    await startHandler?.(mainEvent(main), {
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '最小化主窗完成提醒' },
      soundsEnabled: true,
    });
    await stopHandler?.(mainEvent(main), { save: false, completed: true });

    expect(main?.webContents.send).not.toHaveBeenCalledWith('focus-session:completed', expect.anything());
    expect(floating?.webContents.send).toHaveBeenCalledWith('focus-session:completed', expect.objectContaining({
      status: 'completed',
      lastEvent: 'completed',
    }));

    // Verify OS enter-full-screen / leave-full-screen syncs window-fullscreen-state to main renderer
    const enterFsListener = main?.on.mock.calls.find(([eventName]) => eventName === 'enter-full-screen')?.[1] as
      | (() => void)
      | undefined;
    const leaveFsListener = main?.on.mock.calls.find(([eventName]) => eventName === 'leave-full-screen')?.[1] as
      | (() => void)
      | undefined;
    expect(enterFsListener).toBeTruthy();
    expect(leaveFsListener).toBeTruthy();

    enterFsListener?.();
    expect(main?.webContents.send).toHaveBeenCalledWith('window-fullscreen-state', true);

    leaveFsListener?.();
    expect(main?.webContents.send).toHaveBeenCalledWith('window-fullscreen-state', false);
  });

  it('falls back to the hidden main window for completed focus notification when no visible window exists', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const main = browserWindowInstances[0];
    main?.isVisible.mockReturnValue(false);

    const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const stopHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:stop')?.[1] as
      | ((event: unknown, options: unknown) => Promise<unknown>)
      | undefined;
    const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:show')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;
    const hideFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:hide')?.[1] as
      | ((event: unknown) => unknown)
      | undefined;

    await showFloatingHandler?.(mainEvent(main));
    const floating = browserWindowInstances[1];
    floating?.isVisible.mockReturnValue(false);
    hideFloatingHandler?.(mainEvent(main));

    await startHandler?.(mainEvent(main), {
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });
    await stopHandler?.(mainEvent(main), { save: false, completed: true });

    expect(main?.webContents.send).toHaveBeenCalledWith('focus-session:completed', expect.objectContaining({
      status: 'completed',
      lastEvent: 'completed',
    }));
    expect(floating?.webContents.send).not.toHaveBeenCalledWith('focus-session:completed', expect.anything());
  });

  it('prompts before quitting while a focus session is running', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    const beforeQuitEvent = { preventDefault: vi.fn() };
    dialogMock.showMessageBox.mockResolvedValue({ response: 1 });

    await startHandler?.(mainEvent(), {
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });
    beforeQuitListener?.(beforeQuitEvent);
    await Promise.resolve();

    expect(beforeQuitEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(dialogMock.showMessageBox).toHaveBeenCalledWith(browserWindowInstances[0], expect.objectContaining({
      buttons: ['退出并结束专注', '取消'],
      defaultId: 1,
      cancelId: 1,
    }));
    expect(trayManagerInstance.markQuitting).not.toHaveBeenCalled();
    expect(appMock.quit).not.toHaveBeenCalled();
  });

  it('restores quit interception after cancelling the focus quit confirmation', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const win = browserWindowInstances[0];
    const closeListener = win?.on.mock.calls.find(([eventName]) => eventName === 'close')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    const beforeQuitEvent = { preventDefault: vi.fn() };
    dialogMock.showMessageBox.mockResolvedValue({ response: 1 });

    await startHandler?.(mainEvent(), {
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });
    beforeQuitListener?.(beforeQuitEvent);
    await Promise.resolve();
    await Promise.resolve();

    const closeEvent = { preventDefault: vi.fn() };
    closeListener?.(closeEvent);

    expect(beforeQuitEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(trayManagerInstance.cancelQuit).toHaveBeenCalledTimes(1);
    expect(trayManagerInstance.handleWindowClose).toHaveBeenCalledWith(closeEvent, win);
    expect(trayManagerInstance.markQuitting).not.toHaveBeenCalled();
    expect(appMock.quit).not.toHaveBeenCalled();
  });

  it('ends the running focus session and retries quit when the quit confirmation is accepted', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const startHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    const beforeQuitEvent = { preventDefault: vi.fn() };
    dialogMock.showMessageBox.mockResolvedValue({ response: 0 });

    await startHandler?.(mainEvent(), {
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });
    beforeQuitListener?.(beforeQuitEvent);

    expect(beforeQuitEvent.preventDefault).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(appMock.quit).toHaveBeenCalledTimes(1);
    });
  });

  it('uses dark warm charcoal #161513 background on BrowserWindow and startup snapshot IPC when dark appearance is active', async () => {
    const dbMod = await import('./db');
    const getMainDbMock = vi.mocked(dbMod.getMainDB);
    const defaultDb = getMainDbMock();

    getMainDbMock.mockReturnValue({
      data: {
        settings: {
          general: { theme: 'soil' },
          interface: { colorModePref: 'dark', themeAccent: 'soil', showSplashScreen: true },
        },
      },
      write: vi.fn(async () => {}),
    } as unknown as ReturnType<typeof dbMod.getMainDB>);

    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      expect(browserWindowInstances[0]?.options).toEqual(expect.objectContaining({
        backgroundColor: '#161513',
      }));

      const snapshotHandler = ipcMainMock.on.mock.calls.find(
        ([channel]) => channel === 'app:get-startup-snapshot',
      )?.[1] as
        | ((event: { returnValue: unknown }) => void)
        | undefined;
      const event = { ...mainEvent(), returnValue: undefined } as {
        sender: unknown;
        senderFrame: { parent: null };
        returnValue: unknown;
      };

      snapshotHandler?.(event);

      expect(event.returnValue).toEqual(expect.objectContaining({
        backgroundColor: '#161513',
        colorMode: 'dark',
        colorScheme: 'dark',
        theme: 'soil',
        showSplashScreen: true,
      }));
    } finally {
      getMainDbMock.mockReturnValue(defaultDb);
    }
  });

  it('applies 110% default zoom on startup and persists zoom changes via IPC', async () => {
    const dbMod = await import('./db');
    const updateZoomMock = vi.mocked(dbMod.updateMainDBUiZoomFactor);
    updateZoomMock.mockClear();

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const main = browserWindowInstances[0];
    expect(main?.webContents.setZoomFactor).toHaveBeenCalledWith(1.1);

    const getZoomHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'app:get-zoom-factor')?.[1] as
      | ((event?: unknown) => number)
      | undefined;
    const setZoomHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'app:set-zoom-factor')?.[1] as
      | ((event: unknown, factor: number, options?: { silent?: boolean }) => Promise<number>)
      | undefined;

    expect(getZoomHandler?.(mainEvent(main))).toBe(1.1);

    const result = await setZoomHandler?.(mainEvent(main), 1.2, { silent: true });
    expect(result).toBe(1.2);
    expect(main?.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.2);
    expect(main?.webContents.send).toHaveBeenCalledWith('lifemanager:zoom-changed', {
      factor: 1.2,
      percent: 120,
      silent: true,
    });
    expect(updateZoomMock).toHaveBeenCalledWith(1.2);
  });

  it('skips GUI window creation in --headless-bridge mode and promotes cleanly on GUI second-instance launch', async () => {
    process.argv = [...originalArgv, '--headless-bridge'];

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    expect(browserWindowInstances).toHaveLength(0);
    expect(createTrayManagerMock).not.toHaveBeenCalled();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });

    const headlessDiscovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      mode: string;
      port: number;
      token: string;
    };
    expect(headlessDiscovery.mode).toBe('headless');
    expect(headlessDiscovery.port).toBeGreaterThan(0);

    // A second --headless-bridge invocation keeps headless mode
    capturedSecondInstanceHandler?.(['LifeManager.exe', '--headless-bridge'], 'D:\\work');
    await Promise.resolve();
    expect(browserWindowInstances).toHaveLength(0);

    // A normal GUI invocation promotes headless -> gui
    capturedSecondInstanceHandler?.(['LifeManager.exe'], 'D:\\work');
    await vi.waitFor(() => {
      expect(browserWindowInstances).toHaveLength(1);
    });

    expect(createTrayManagerMock).toHaveBeenCalledTimes(1);
    expect(trayManagerInstance.attachWindow).toHaveBeenCalledWith(browserWindowInstances[0]);
    const promotedDiscovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      mode: string;
    };
    expect(promotedDiscovery.mode).toBe('gui');
  });

  it('registers external-agent IPC handlers, enforces write lease guard on human writes, and broadcasts refresh on force abort', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    expect(ipcMainMock.handle.mock.calls.map(([channel]) => channel)).toEqual(expect.arrayContaining([
      'external-agent:get-status',
      'external-agent:get-lease-state',
      'external-agent:force-abort-lease',
      'external-agent:report-dirty-state',
      'external-agent:approve-deferred-write',
      'external-agent:generate-client-config',
      'external-agent:detect-clients',
      'external-agent:preview-client-install',
      'external-agent:install-client-config',
      'external-agent:open-client-config-dir',
      'external-agent:run-diagnostics',
      'external-agent:list-audit-batches',
      'external-agent:undo-batch',
      'external-agent:update-client-policy',
      'external-agent:flush-focus-tray',
    ]));

    expect(capturedDbWriteGuard).toBeTypeOf('function');
    expect(capturedNotesWriteGuard).toBeTypeOf('function');
    expect(capturedJournalWriteGuard).toBeTypeOf('function');

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      port: number;
      token: string;
    };

    const getStatusHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'external-agent:get-status')?.[1] as
      | ((_e?: unknown) => Promise<{ running: boolean; port: number | null }>)
      | undefined;
    const genConfigHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'external-agent:generate-client-config')?.[1] as
      | ((_e: unknown, opts: { clientId: string; transport?: string }) => { clientId: string; content: string })
      | undefined;
    const forceAbortHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'external-agent:force-abort-lease')?.[1] as
      | ((_e?: unknown) => Promise<{ ok: boolean; restored: boolean }>)
      | undefined;

    const status = await getStatusHandler?.(mainEvent());
    expect(status?.running).toBe(true);
    expect(status?.port).toBe(discovery.port);

    const snippet = genConfigHandler?.(mainEvent(), { clientId: 'codex', transport: 'http' });
    expect(snippet?.clientId).toBe('codex');
    expect(snippet?.content).toContain(String(discovery.port));

    // Before lease, human edit guard passes
    expect(() => capturedDbWriteGuard?.('db:update')).not.toThrow();

    // Acquire write lease via bridge HTTP /v1/batch/begin
    const beginRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'codex',
      },
      body: JSON.stringify({ summary: '测试协同写入' }),
    });
    const beginJson = (await beginRes.json()) as { ok: boolean; batchId: string };
    expect(beginRes.status).toBe(200);
    expect(beginJson.ok).toBe(true);

    // Active write lease blocks human writes across db / notes / journalLibrary
    expect(() => capturedDbWriteGuard?.('db:update')).toThrow(/观战模式/);
    expect(() => capturedNotesWriteGuard?.('notes:write-file')).toThrow(/观战模式/);
    expect(() => capturedJournalWriteGuard?.('journal-library:write-file')).toThrow(/观战模式/);
    expect(trayManagerInstance.setExternalAgentNotice).toHaveBeenCalledWith('AI 正在协同整理记录');
    expect(browserWindowInstances[0]?.webContents.send).toHaveBeenCalledWith(
      'external-agent:lease-changed',
      expect.objectContaining({ mode: 'active_write_lease', batchId: beginJson.batchId }),
    );

    // Force abort restores snapshot, broadcasts full DB/Notes/Journal refresh, and unblocks human writes
    broadcastAllDBCollectionsMock.mockClear();
    browserWindowInstances[0]?.webContents.send.mockClear();
    const abortRes = await forceAbortHandler?.(mainEvent());
    expect(abortRes).toEqual(expect.objectContaining({ ok: true, restored: true }));
    expect(() => capturedDbWriteGuard?.('db:update')).not.toThrow();
    expect(broadcastAllDBCollectionsMock).toHaveBeenCalledWith(null);
    expect(browserWindowInstances[0]?.webContents.send).toHaveBeenCalledWith('notes:changed');
    expect(browserWindowInstances[0]?.webContents.send).toHaveBeenCalledWith('journal-library:changed');
    expect(trayManagerInstance.setExternalAgentNotice).toHaveBeenLastCalledWith(null);
  });

  it('defers focus completion into Pending Tray during active write lease and flushes upon commit', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      port: number;
      token: string;
    };

    const startHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
      | ((_e: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const stopHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:stop')?.[1] as
      | ((_e: unknown, opts: unknown) => Promise<unknown>)
      | undefined;
    const getLeaseHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'external-agent:get-lease-state')?.[1] as
      | ((_e?: unknown) => { mode: string; deferredFocusCount: number })
      | undefined;

    await startHandler?.(mainEvent(), {
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '阅读技术书' },
      soundsEnabled: false,
    });

    const beginRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'antigravity',
      },
      body: JSON.stringify({ summary: '整理今日任务' }),
    });
    const beginJson = (await beginRes.json()) as { ok: boolean; batchId: string };
    expect(beginJson.ok).toBe(true);

    mutateMainDBMock.mockClear();
    await stopHandler?.(mainEvent(), { save: true, completed: true });

    // Buffered into Pending Tray instead of racing main DB
    expect(mutateMainDBMock).not.toHaveBeenCalled();
    expect(defaultMainDb.data.focusLogs).toHaveLength(0);
    expect(getLeaseHandler?.(mainEvent())?.deferredFocusCount).toBe(1);
    expect(trayManagerInstance.setExternalAgentNotice).toHaveBeenCalledWith(
      'AI 正在协同整理记录 · 专注完成已暂存待入库',
    );

    // Committing batch releases lease and automatically flushes Pending Tray
    const commitRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'antigravity',
      },
      body: JSON.stringify({ batchId: beginJson.batchId }),
    });
    expect(commitRes.status).toBe(200);

    await vi.waitFor(() => {
      expect(getLeaseHandler?.(mainEvent())?.mode).toBe('idle');
      expect(getLeaseHandler?.(mainEvent())?.deferredFocusCount).toBe(0);
    });
    expect(defaultMainDb.data.focusLogs).toHaveLength(1);
    expect(defaultMainDb.data.dailyStats).toHaveLength(1);
    expect(trayManagerInstance.setExternalAgentNotice).toHaveBeenLastCalledWith(null);
  });

  it('stops the external bridge server and cleans bridge-discovery.json during before-quit', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });

    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    beforeQuitListener?.({ preventDefault: vi.fn() });

    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(false);
    });
  });

  it('triggers daily summary reminder check on powerMonitor resume and cleans up listener on before-quit (FOC-07)', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const resumeCall = powerMonitorMock.on.mock.calls.find(([eventName]) => eventName === 'resume');
    expect(resumeCall).toBeTruthy();
    const resumeHandler = resumeCall?.[1] as (() => void) | undefined;

    resumeHandler?.();
    expect(tickDailySummaryReminderMock).toHaveBeenCalledTimes(1);

    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    beforeQuitListener?.({ preventDefault: vi.fn() });
    expect(powerMonitorMock.off).toHaveBeenCalledWith('resume', resumeHandler);
  });

  it('reclaims active write lease and flushes deferred focus tray before quitting on before-quit', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      port: number;
      token: string;
    };

    const startHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
      | ((_e: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const stopHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:stop')?.[1] as
      | ((_e: unknown, opts: unknown) => Promise<unknown>)
      | undefined;
    const getLeaseHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'external-agent:get-lease-state')?.[1] as
      | ((_e?: unknown) => { mode: string; deferredFocusCount: number })
      | undefined;

    await startHandler?.(mainEvent(), {
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '退出前专注' },
      soundsEnabled: false,
    });

    const beginRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'antigravity',
      },
      body: JSON.stringify({ summary: '退出前活跃租约' }),
    });
    expect(((await beginRes.json()) as { ok: boolean }).ok).toBe(true);

    await stopHandler?.(mainEvent(), { save: true, completed: true });
    expect(getLeaseHandler?.(mainEvent())?.deferredFocusCount).toBe(1);
    expect(defaultMainDb.data.focusLogs).toHaveLength(0);

    appMock.quit.mockClear();
    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    const preventDefaultSpy = vi.fn();
    beforeQuitListener?.({ preventDefault: preventDefaultSpy });

    expect(preventDefaultSpy).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(defaultMainDb.data.focusLogs).toHaveLength(1);
      expect(appMock.quit).toHaveBeenCalledTimes(1);
    }, { timeout: 5000 });
    expect(getLeaseHandler?.(mainEvent())?.mode).toBe('idle');
  });

  it('does not quit on window-all-closed when running in headless bridge mode', async () => {
    const originalArgv = process.argv;
    process.argv = [...originalArgv, '--headless-bridge'];
    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
      await vi.waitFor(() => {
        expect(fs.existsSync(discoveryPath)).toBe(true);
      });

      appMock.quit.mockClear();
      const allClosedListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'window-all-closed')?.[1] as
        | (() => void)
        | undefined;
      allClosedListener?.();
      expect(appMock.quit).not.toHaveBeenCalled();

      const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
        | ((event: { preventDefault: () => void }) => void)
        | undefined;
      beforeQuitListener?.({ preventDefault: vi.fn() });
    } finally {
      process.argv = originalArgv;
    }
  });

  it('blocks backup export/restore IPC channels while an external write lease is active (K-2)', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      port: number;
      token: string;
    };

    const beginRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'antigravity',
      },
      body: JSON.stringify({ summary: '备份拦截测试租约' }),
    });
    expect(((await beginRes.json()) as { ok: boolean }).ok).toBe(true);

    const exportPkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-package')?.[1] as
      | ((_e: unknown, opts?: unknown) => Promise<unknown>)
      | undefined;
    const exportJsonHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-json')?.[1] as
      | ((_e: unknown, opts?: unknown) => Promise<unknown>)
      | undefined;
    const restorePkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:restore-package')?.[1] as
      | ((_e: unknown, payload: { filePath: string }) => Promise<unknown>)
      | undefined;

    dialogMock.showSaveDialog.mockClear();
    await expect(exportPkgHandler?.(mainEvent(), {})).rejects.toThrow(/只读观战模式/);
    await expect(exportJsonHandler?.(mainEvent(), {})).rejects.toThrow(/只读观战模式/);
    await expect(restorePkgHandler?.(mainEvent(), { filePath: path.join(currentUserDataDir, 'fake.zip') })).rejects.toThrow(/只读观战模式/);
    expect(dialogMock.showSaveDialog).not.toHaveBeenCalled();

    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    beforeQuitListener?.({ preventDefault: vi.fn() });
  });

  it('safely falls back to ask when settings.interface is missing in tray getCloseAction', async () => {
    const dbMod = await import('./db');
    const getMainDbMock = vi.mocked(dbMod.getMainDB);
    getMainDbMock.mockReturnValue({
      data: { ...createDefaultMainDbData(), settings: undefined as unknown as ReturnType<typeof createDefaultMainDbData>['settings'] },
      write: vi.fn(async () => {}),
    } as never);

    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      expect(capturedTrayGetCloseAction).toBeTypeOf('function');
      expect(capturedTrayGetCloseAction?.()).toBe('ask');
    } finally {
      getMainDbMock.mockImplementation(() => defaultMainDb as unknown as ReturnType<typeof dbMod.getMainDB>);
    }
  });

  it('persists tray closeAction through mutateMainDB while preserving sibling interface settings', async () => {
    defaultMainDb.data.settings = {
      ...defaultMainDb.data.settings,
      interface: { themeAccent: 'soil', showSplashScreen: false } as never,
    };

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    mutateMainDBMock.mockClear();
    await capturedTraySaveCloseAction?.('tray');

    expect(mutateMainDBMock).toHaveBeenCalledTimes(1);
    expect((defaultMainDb.data.settings.interface as Record<string, unknown>).closeAction).toBe('tray');
    expect((defaultMainDb.data.settings.interface as Record<string, unknown>).themeAccent).toBe('soil');
    expect((defaultMainDb.data.settings.interface as Record<string, unknown>).showSplashScreen).toBe(false);
  });

  it('skips persisting tray closeAction without throwing while an external write lease is active', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      port: number;
      token: string;
    };

    const beginRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'antigravity',
      },
      body: JSON.stringify({ summary: '托盘关闭偏好避让测试' }),
    });
    expect(((await beginRes.json()) as { ok: boolean }).ok).toBe(true);

    mutateMainDBMock.mockClear();
    await expect(capturedTraySaveCloseAction?.('tray')).resolves.toBe(false);
    expect(mutateMainDBMock).not.toHaveBeenCalled();

    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    beforeQuitListener?.({ preventDefault: vi.fn() });
  });

  it('applies window zoom visually but skips DB write while an external write lease is active (N-4)', async () => {
    const dbMod = await import('./db');
    const updateZoomMock = vi.mocked(dbMod.updateMainDBUiZoomFactor);
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      port: number;
      token: string;
    };

    const beginRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'antigravity',
      },
      body: JSON.stringify({ summary: '观战期缩放避让写库测试' }),
    });
    expect(((await beginRes.json()) as { ok: boolean }).ok).toBe(true);

    const setZoomHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'app:set-zoom-factor')?.[1] as
      | ((_e: unknown, factor: number) => Promise<number>)
      | undefined;
    expect(setZoomHandler).toBeTypeOf('function');

    updateZoomMock.mockClear();
    const win = browserWindowInstances[0];
    win.webContents.setZoomFactor.mockClear();
    await setZoomHandler?.(mainEvent(win), 1.25);

    expect(win.webContents.setZoomFactor).toHaveBeenCalled();
    expect(updateZoomMock).not.toHaveBeenCalled();

    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    beforeQuitListener?.({ preventDefault: vi.fn() });
  });

  it('does not access destroyed BrowserWindow webContents or id when closed event fires', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const win = browserWindowInstances[0]!;
    const closedListener = win.on.mock.calls.find(([eventName]) => eventName === 'closed')?.[1] as
      | (() => void)
      | undefined;
    expect(closedListener).toBeTypeOf('function');

    // Simulate real Electron 40 native behavior: by the time 'closed' fires, win is destroyed
    // and reading win.webContents or win.id throws TypeError: Object has been destroyed.
    win.isDestroyed = vi.fn(() => true);
    Object.defineProperty(win, 'webContents', {
      configurable: true,
      get: () => {
        throw new TypeError('Object has been destroyed');
      },
    });
    Object.defineProperty(win, 'id', {
      configurable: true,
      get: () => {
        throw new TypeError('Object has been destroyed');
      },
    });

    expect(() => closedListener!()).not.toThrow();

    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    beforeQuitListener?.({ preventDefault: vi.fn() });
  });

  it('STOR-4: does not hold backup lock during OS save/open dialogs and defers+flushes focus completions during actual backup IO', async () => {
    const dbMod = await import('./db');
    const runWithLockMock = vi.mocked(dbMod.runWithMainDBWriteLock);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const exportPkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-package')?.[1] as
      | ((event: { sender: unknown }, opts?: unknown) => Promise<unknown>)
      | undefined;
    const pickInspectHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:pick-and-inspect')?.[1] as
      | ((event: { sender: unknown }) => Promise<unknown>)
      | undefined;
    const startHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
      | ((_e: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const stopHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:stop')?.[1] as
      | ((_e: unknown, opts: unknown) => Promise<unknown>)
      | undefined;

    // 1) Save dialog open: backup lock MUST remain false so focus completion persists immediately
    let resolveSaveDialog!: (res: { canceled: boolean; filePath: string }) => void;
    dialogMock.showSaveDialog.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveSaveDialog = resolve;
      }),
    );

    const exportDuringDialog = exportPkgHandler!(mainEvent(mainWin), {});
    await Promise.resolve();
    expect(mockBackupOperationInFlight).toBe(false);

    await startHandler!(mainEvent(mainWin), {
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '弹窗期间专注' },
      soundsEnabled: false,
    });
    await stopHandler!(mainEvent(mainWin), { save: true, completed: true });
    expect(defaultMainDb.data.focusLogs).toHaveLength(1);

    resolveSaveDialog({ canceled: true, filePath: '' });
    await expect(exportDuringDialog).resolves.toMatchObject({ canceled: true });
    expect(mockBackupOperationInFlight).toBe(false);

    // 2) Open dialog during pick-and-inspect: backup lock MUST remain false
    let resolveOpenDialog!: (res: { canceled: boolean; filePaths: string[] }) => void;
    dialogMock.showOpenDialog.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveOpenDialog = resolve;
      }),
    );
    const pickDuringDialog = pickInspectHandler!(mainEvent(mainWin));
    await Promise.resolve();
    expect(mockBackupOperationInFlight).toBe(false);
    resolveOpenDialog({ canceled: true, filePaths: [] });
    await expect(pickDuringDialog).resolves.toBeNull();

    // 3) Actual export IO: lock IS held, and a focus completion is deferred to tray and flushed upon completion
    let releaseBackupIo!: () => void;
    runWithLockMock.mockImplementationOnce(async (task) => {
      await new Promise<void>((resolve) => {
        releaseBackupIo = resolve;
      });
      return task();
    });

    const exportDir = path.join(currentUserDataDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    const exportIoPromise = exportPkgHandler!(mainEvent(mainWin), { defaultDir: exportDir });
    await vi.waitFor(() => {
      expect(mockBackupOperationInFlight).toBe(true);
    });

    await startHandler!(mainEvent(mainWin), {
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '备份IO期间专注' },
      soundsEnabled: false,
    });
    await stopHandler!(mainEvent(mainWin), { save: true, completed: true });
    // Deferred instead of failing or dropping
    expect(defaultMainDb.data.focusLogs).toHaveLength(1);

    releaseBackupIo();
    await exportIoPromise;
    expect(mockBackupOperationInFlight).toBe(false);
    await vi.waitFor(() => {
      expect(defaultMainDb.data.focusLogs).toHaveLength(2);
    });
  });

  it('STOR-5: blocks external bridge write lease acquisition while backupOperationInFlight is true', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      port: number;
      token: string;
    };

    mockBackupOperationInFlight = true;
    const blockedRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'codex',
      },
      body: JSON.stringify({ summary: '备份期间外部写入尝试' }),
    });
    const blockedJson = (await blockedRes.json()) as { ok: boolean; error?: string; errorMessage?: string };
    expect(blockedJson.ok).toBe(false);
    expect(String(blockedJson.errorMessage ?? blockedJson.error ?? '')).toContain('备份或恢复');

    mockBackupOperationInFlight = false;
    const allowedRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'codex',
      },
      body: JSON.stringify({ summary: '备份结束后外部写入' }),
    });
    const allowedJson = (await allowedRes.json()) as { ok: boolean; batchId: string };
    expect(allowedJson.ok).toBe(true);
  });

  it('STOR-8/AIBE-4/STOR-5: backup:restore-package drains AI runs, stops active focus timer, purges undo/tray, resets caches/daily guard, and reloads floating display settings', async () => {
    const notesMod = await import('./notes');
    const resetNotesFtsMock = vi.mocked(notesMod.resetNotesFtsInitialized);

    // Seed restored floating display settings in store before exporting backup package
    mockStoreData.set('focusFloatingWindow.display', {
      layoutPreset: 'bar',
      showTargetName: false,
      width: 320,
      height: 72,
    });

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const exportPkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-package')?.[1] as
      | ((event: { sender: unknown }, opts?: unknown) => Promise<{ filePath: string }>)
      | undefined;
    const pickInspectHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:pick-and-inspect')?.[1] as
      | ((event: { sender: unknown }) => Promise<{ valid: boolean }>)
      | undefined;
    const restorePkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:restore-package')?.[1] as
      | ((event: { sender: unknown }, payload: { filePath: string }) => Promise<{ ok: boolean }>)
      | undefined;
    const startFocusHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
      | ((_e: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const getFocusSnapshotHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:get-snapshot')?.[1] as
      | ((_e: unknown) => { status: string; selection: unknown })
      | undefined;
    const updateFloatingHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:update-display-settings')?.[1] as
      | ((_e: unknown, patch: unknown) => unknown)
      | undefined;
    const getFloatingHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:get-display-settings')?.[1] as
      | ((_e: unknown) => unknown)
      | undefined;

    const exportDir = path.join(currentUserDataDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    const exported = await exportPkgHandler!(mainEvent(mainWin), { defaultDir: exportDir });
    expect(fs.existsSync(exported.filePath)).toBe(true);

    // Mutate runtime state AFTER backup: change floating settings, seed undo/tray files, daily guard, active focus, active AI run
    updateFloatingHandler!(mainEvent(mainWin), { layoutPreset: 'standard', showTargetName: true, width: 260, height: 128 });
    expect(getFloatingHandler!(mainEvent(mainWin))).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
    mockStoreData.set('ai.lastMemoryConsolidatedDate', '2026-12-24');

    const undoDir = path.join(currentUserDataDir, 'bridge-undo', 'stale-batch');
    fs.mkdirSync(undoDir, { recursive: true });
    fs.writeFileSync(path.join(undoDir, 'meta.json'), '{}', 'utf-8');
    const trayFile = path.join(currentUserDataDir, 'focus-deferral-tray.json');
    fs.writeFileSync(trayFile, JSON.stringify([{ id: 'stale', enqueuedAt: '2026-12-24T00:00:00Z', focusLog: {} }]), 'utf-8');

    await startFocusHandler!(mainEvent(mainWin), {
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'task', taskId: 'pre-restore-task', label: '旧任务专注' },
      soundsEnabled: false,
    });
    expect(getFocusSnapshotHandler!(mainEvent(mainWin)).status).toBe('running');

    let aiActive = true;
    const resetAfterDatabaseChangeMock = vi.fn();
    getSharedAIAgentServiceMock.mockReturnValue({
      hasActiveRun: () => {
        const current = aiActive;
        aiActive = false;
        return current;
      },
      resetAfterDatabaseChange: resetAfterDatabaseChangeMock,
    });

    // Pick & inspect, then restore
    dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [exported.filePath] });
    const inspected = await pickInspectHandler!(mainEvent(mainWin));
    expect(inspected.valid).toBe(true);

    resetNotesFtsMock.mockClear();
    resetSharedAIMemoryCacheMock.mockClear();

    mockStoreData.set('focusSession.recoveryDraft', { version: 1, savedAtMs: Date.now() });
    mockStoreData.set('focusLock.earlyExitLog', [{ id: 'exit-old', reason: 'stale' }]);

    const restored = await restorePkgHandler!(mainEvent(mainWin), { filePath: exported.filePath });
    expect(restored.ok).toBe(true);

    // Verify all STOR-5 / STOR-8 / AIBE-4 / AIBE-5 / LM-052 invariants
    expect(mockStoreData.get('focusSession.recoveryDraft')).toBeUndefined();
    expect(mockStoreData.get('focusLock.earlyExitLog')).toBeUndefined();
    expect(getFocusSnapshotHandler!(mainEvent(mainWin)).status).toBe('idle');
    expect(getFocusSnapshotHandler!(mainEvent(mainWin)).selection).toBeNull();
    expect(fs.existsSync(path.join(currentUserDataDir, 'bridge-undo'))).toBe(false);
    expect(fs.existsSync(trayFile)).toBe(false);
    expect(mockStoreData.get('ai.lastMemoryConsolidatedDate')).toBeUndefined();
    expect(resetNotesFtsMock).toHaveBeenCalled();
    expect(resetSharedAIMemoryCacheMock).toHaveBeenCalled();
    expect(resetAfterDatabaseChangeMock).toHaveBeenCalled();
    expect(getFloatingHandler!(mainEvent(mainWin))).toEqual({
      layoutPreset: 'bar',
      showTargetName: false,
      width: 320,
      height: 72,
    });

    // Also verify dbLifecycleHooks wired for db:clear-all / db:replace-all
    expect(typeof capturedDbLifecycleHooks.prepareForDestructiveChange).toBe('function');
    expect(typeof capturedDbLifecycleHooks.clearFocusDeferralTray).toBe('function');
    expect(typeof capturedDbLifecycleHooks.purgeExternalUndoHistory).toBe('function');
  });

  it('SHELL-5: before-quit prevents premature exit and awaits in-flight backup operation before calling app.quit()', async () => {
    const dbMod = await import('./db');
    const runWithLockMock = vi.mocked(dbMod.runWithMainDBWriteLock);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const exportPkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-package')?.[1] as
      | ((event: { sender: unknown }, opts?: unknown) => Promise<unknown>)
      | undefined;

    let releaseBackup!: () => void;
    runWithLockMock.mockImplementationOnce(async (task) => {
      await new Promise<void>((resolve) => {
        releaseBackup = resolve;
      });
      return task();
    });

    const exportDir = path.join(currentUserDataDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    const exportPromise = exportPkgHandler!(mainEvent(mainWin), { defaultDir: exportDir });
    await vi.waitFor(() => {
      expect(mockBackupOperationInFlight).toBe(true);
    });

    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    appMock.quit.mockClear();
    const preventDefault = vi.fn();
    beforeQuitListener!({ preventDefault });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(appMock.quit).not.toHaveBeenCalled();

    releaseBackup();
    await exportPromise;
    await vi.waitFor(() => {
      expect(appMock.quit).toHaveBeenCalledTimes(1);
    });
  });

  it('SHELL-5: before-quit prevents premature exit and awaits pending debounced zoom save before calling app.quit()', async () => {
    const dbMod = await import('./db');
    const zoomMod = await import('./zoom');
    const updateZoomMock = vi.mocked(dbMod.updateMainDBUiZoomFactor);
    const getZoomActionMock = vi.mocked(zoomMod.getZoomAction);
    const nextZoomFactorMock = vi.mocked(zoomMod.nextZoomFactor);

    let resolveZoomSave!: () => void;
    updateZoomMock.mockImplementationOnce(
      () => new Promise<null>((resolve) => {
        resolveZoomSave = () => resolve(null);
      }),
    );
    getZoomActionMock.mockReturnValueOnce('zoomIn');
    nextZoomFactorMock.mockReturnValueOnce(1.2);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const beforeInputListener = mainWin.webContents.on.mock.calls.find(
      ([eventName]) => eventName === 'before-input-event',
    )?.[1] as ((event: { preventDefault: () => void }, input: Record<string, unknown>) => void) | undefined;
    expect(beforeInputListener).toBeTypeOf('function');

    beforeInputListener!({ preventDefault: vi.fn() }, {
      type: 'keyDown',
      key: '=',
      code: 'Equal',
      control: true,
      meta: false,
      shift: false,
      isAutoRepeat: false,
    });
    await Promise.resolve();

    // Immediately fire before-quit while 300ms debounce timer has not fired yet
    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    appMock.quit.mockClear();
    const preventDefault = vi.fn();
    beforeQuitListener!({ preventDefault });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(updateZoomMock).toHaveBeenCalledWith(1.2);
    expect(appMock.quit).not.toHaveBeenCalled();

    resolveZoomSave();
    await vi.waitFor(() => {
      expect(appMock.quit).toHaveBeenCalledTimes(1);
    });
  });

  it('NOTES-2: before-quit runs main-to-renderer flush handshake when renderer subscribed and exits after ack', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const subListener = ipcMainMock.on.mock.calls.find(
      ([channel]) => channel === 'app:before-quit-flush-subscription',
    )?.[1] as ((event: { sender: unknown }, subscribed: boolean) => void) | undefined;
    const doneListener = ipcMainMock.on.mock.calls.find(
      ([channel]) => channel === 'app:before-quit-flush-done',
    )?.[1] as ((event: { sender: unknown }, requestId: string) => void) | undefined;
    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;

    expect(subListener).toBeTypeOf('function');
    expect(doneListener).toBeTypeOf('function');

    // Register main window renderer flush subscriber
    subListener!(mainEvent(mainWin), true);

    appMock.quit.mockClear();
    mainWin.webContents.send.mockClear();
    const preventDefault = vi.fn();
    beforeQuitListener!({ preventDefault });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(appMock.quit).not.toHaveBeenCalled();

    const flushReqCall = mainWin.webContents.send.mock.calls.find(
      ([channel]) => channel === 'app:before-quit-flush-request',
    );
    expect(flushReqCall).toBeTruthy();
    const requestId = flushReqCall?.[1] as string;
    expect(typeof requestId).toBe('string');

    // Wrong requestId or wrong sender must be ignored
    doneListener!(mainEvent(mainWin), 'wrong-request-id');
    doneListener!({ sender: {} }, requestId);
    await Promise.resolve();
    expect(appMock.quit).not.toHaveBeenCalled();

    // Matching ack resolves handshake and triggers app.quit()
    doneListener!(mainEvent(mainWin), requestId);
    await vi.waitFor(() => {
      expect(appMock.quit).toHaveBeenCalledTimes(1);
    });
  });

  it('NOTES-2: before-quit triggers renderer flush on dirty state and bounds wait with timeout if renderer hangs', async () => {
    vi.useFakeTimers();
    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      const reportDirtyHandler = ipcMainMock.handle.mock.calls.find(
        ([channel]) => channel === 'external-agent:report-dirty-state',
      )?.[1] as ((event: { sender: unknown }, report: unknown) => void) | undefined;
      const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
        | ((event: { preventDefault: () => void }) => void)
        | undefined;

      reportDirtyHandler!(mainEvent(mainWin), {
        dirtySourceIds: ['notes-editor'],
        isDirty: true,
        updatedAt: '2026-12-24T12:00:00.000Z',
      });

      appMock.quit.mockClear();
      mainWin.webContents.send.mockClear();
      const preventDefault = vi.fn();
      beforeQuitListener!({ preventDefault });

      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(mainWin.webContents.send).toHaveBeenCalledWith(
        'app:before-quit-flush-request',
        expect.any(String),
      );
      expect(appMock.quit).not.toHaveBeenCalled();

      // Advance past the 2s bounded timeout without renderer ack -> app.quit() still fires cleanly
      await vi.advanceTimersByTimeAsync(2_050);
      expect(appMock.quit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('NOTES-5: media:authorize-paths passes allowNotesExport sender metadata to isTrustedMediaSender while dialog/media pickers remain main-window-only', async () => {
    const mediaMod = await import('./mediaAccess');
    const isTrustedMock = vi.mocked(mediaMod.isTrustedMediaSender);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const exportWin = new BrowserWindowMock({ show: false });
    exportWin.webContents.getURL.mockReturnValue('http://localhost:5173/?notes-export=1&filePath=a.md');
    BrowserWindowMock.fromWebContents.mockReturnValue(exportWin);

    const authorizeHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'media:authorize-paths',
    )?.[1] as ((event: { sender: unknown; senderFrame?: { parent?: unknown } }, paths?: string[]) => Promise<unknown>) | undefined;
    const selectDirHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'dialog:select-directory',
    )?.[1] as ((event: { sender: unknown; senderFrame?: { parent?: unknown } }, opts?: unknown) => Promise<unknown>) | undefined;

    isTrustedMock.mockClear();
    await authorizeHandler!(
      { sender: exportWin.webContents, senderFrame: { parent: null } },
      ['C:\\Pics\\resized\\a.png'],
    );
    expect(isTrustedMock).toHaveBeenCalledWith(
      exportWin.id,
      mainWin.id,
      expect.objectContaining({
        allowNotesExport: true,
        senderUrl: 'http://localhost:5173/?notes-export=1&filePath=a.md',
        isMainFrame: true,
        isPackaged: false,
      }),
    );

    isTrustedMock.mockClear();
    dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await selectDirHandler!({ sender: exportWin.webContents, senderFrame: { parent: null } }, {});
    expect(isTrustedMock).toHaveBeenCalledWith(
      exportWin.id,
      mainWin.id,
      expect.objectContaining({
        senderUrl: 'http://localhost:5173/?notes-export=1&filePath=a.md',
        isMainFrame: true,
        isPackaged: false,
      }),
    );
  });

  it('SHELL-9: confirmCloseAction adds an explicit 取消 button bound to cancelId 2 so Esc/X returns null without hiding to tray or persisting closeAction', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    expect(capturedTrayConfirmCloseAction).toBeTypeOf('function');

    // Escape / dialog X / 取消 -> response: 2 must return null even if checkboxChecked is true
    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 2, checkboxChecked: true });
    const cancelledResult = await capturedTrayConfirmCloseAction!();
    expect(cancelledResult).toBeNull();
    expect(dialogMock.showMessageBox).toHaveBeenCalledWith(
      browserWindowInstances[0],
      expect.objectContaining({
        buttons: ['退出程序', '隐藏到系统托盘并继续提醒', '取消'],
        defaultId: 1,
        cancelId: 2,
      }),
    );

    // Button 0 -> quit
    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 0, checkboxChecked: false });
    await expect(capturedTrayConfirmCloseAction!()).resolves.toEqual({
      action: 'quit',
      remember: false,
    });

    // Button 1 -> tray
    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 1, checkboxChecked: true });
    await expect(capturedTrayConfirmCloseAction!()).resolves.toEqual({
      action: 'tray',
      remember: true,
    });
  });

  it('SHELL-7: automatically flushes persisted leftover focus-deferral-tray.json items into DB on startup', async () => {
    const trayFile = path.join(currentUserDataDir, 'focus-deferral-tray.json');
    fs.writeFileSync(
      trayFile,
      JSON.stringify([
        {
          id: 'leftover-focus-1',
          enqueuedAt: '2026-12-24T08:00:00.000Z',
          summary: '崩溃残留专注',
          focusLog: {
            date: '2026-12-24',
            startTime: '07:30',
            endTime: '07:55',
            duration: 25,
            tag: '崩溃残留专注',
          },
        },
      ]),
      'utf-8',
    );

    await import('./main');

    await vi.waitFor(() => {
      expect(defaultMainDb.data.focusLogs).toHaveLength(1);
    });
    expect(defaultMainDb.data.focusLogs[0]).toEqual(
      expect.objectContaining({
        date: '2026-12-24',
        duration: 25,
        tag: '崩溃残留专注',
      }),
    );

    await vi.waitFor(() => {
      expect(fs.existsSync(trayFile)).toBe(false);
    });

    const getLeaseHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'external-agent:get-lease-state',
    )?.[1] as ((event: { sender: unknown }) => { mode: string; deferredFocusCount: number }) | undefined;
    expect(getLeaseHandler!(mainEvent())).toEqual(
      expect.objectContaining({
        mode: 'idle',
        deferredFocusCount: 0,
      }),
    );
  });

  it('SHELL-7: retains failed startup deferred focus items, broadcasts idle deferredFocusCount to renderer/tray, and retries automatically', async () => {
    vi.useFakeTimers();
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const trayFile = path.join(currentUserDataDir, 'focus-deferral-tray.json');
      fs.writeFileSync(
        trayFile,
        JSON.stringify([
          {
            id: 'leftover-focus-retry',
            enqueuedAt: '2026-12-24T09:00:00.000Z',
            summary: '待重试专注',
            focusLog: {
              date: '2026-12-24',
              startTime: '08:30',
              endTime: '08:55',
              duration: 25,
              tag: '待重试专注',
            },
          },
        ]),
        'utf-8',
      );

      // Fail first startup flush attempt, succeed on retry
      mutateMainDBMock.mockRejectedValueOnce(new Error('SQLITE_BUSY: startup transient'));

      await import('./main');
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      const getLeaseHandler = ipcMainMock.handle.mock.calls.find(
        ([channel]) => channel === 'external-agent:get-lease-state',
      )?.[1] as ((event: { sender: unknown }) => { mode: string; deferredFocusCount: number }) | undefined;

      expect(defaultMainDb.data.focusLogs).toHaveLength(0);
      expect(getLeaseHandler!(mainEvent(mainWin))).toEqual(
        expect.objectContaining({
          mode: 'idle',
          deferredFocusCount: 1,
        }),
      );
      expect(trayManagerInstance.setExternalAgentNotice).toHaveBeenCalledWith(
        expect.stringContaining('专注完成已暂存待入库'),
      );
      expect(mainWin.webContents.send).toHaveBeenCalledWith(
        'external-agent:lease-changed',
        expect.objectContaining({
          mode: 'idle',
          deferredFocusCount: 1,
        }),
      );

      // Advance past the 10s retry window -> automatic retry flushes cleanly into DB
      await vi.advanceTimersByTimeAsync(10_050);

      expect(defaultMainDb.data.focusLogs).toHaveLength(1);
      expect(getLeaseHandler!(mainEvent(mainWin))).toEqual(
        expect.objectContaining({
          mode: 'idle',
          deferredFocusCount: 0,
        }),
      );
      expect(mainWin.webContents.send).toHaveBeenCalledWith(
        'external-agent:lease-changed',
        expect.objectContaining({
          mode: 'idle',
          deferredFocusCount: 0,
        }),
      );
    } finally {
      consoleErrSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('CORE-8: backup restore deletes absent safe-store prefs and rolls back mid-restore failures cleanly', async () => {
    const journalMod = await import('./journalLibrary');
    const reconcileMock = vi.mocked(journalMod.reconcileJournalLibraryMirror);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const exportPkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-package')?.[1] as
      | ((event: { sender: unknown }, opts?: unknown) => Promise<{ filePath: string }>)
      | undefined;
    const pickInspectHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:pick-and-inspect')?.[1] as
      | ((event: { sender: unknown }) => Promise<{ valid: boolean }>)
      | undefined;
    const restorePkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:restore-package')?.[1] as
      | ((event: { sender: unknown }, payload: { filePath: string }) => Promise<{ ok: boolean }>)
      | undefined;
    const getFloatingHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:get-display-settings')?.[1] as
      | ((event: unknown) => { layoutPreset: string; showTargetName: boolean; width: number; height: number })
      | undefined;

    const exportDir = path.join(currentUserDataDir, 'exports-core8');
    fs.mkdirSync(exportDir, { recursive: true });

    // 1. Export a backup where neither ai.webSearch.config nor focusFloatingWindow.display is set
    expect(mockStoreData.get('ai.webSearch.config')).toBeUndefined();
    expect(mockStoreData.get('focusFloatingWindow.display')).toBeUndefined();
    const emptyPrefsBackup = await exportPkgHandler!(mainEvent(mainWin), { defaultDir: exportDir });

    // 2. Populate both prefs in live store and export a second backup that HAS both prefs
    mockStoreData.set('ai.webSearch.config', { enabled: true, endpoint: 'https://api.tavily.com/search' });
    mockStoreData.set('focusFloatingWindow.display', {
      layoutPreset: 'bar',
      showTargetName: false,
      width: 320,
      height: 72,
    });
    const populatedPrefsBackup = await exportPkgHandler!(mainEvent(mainWin), { defaultDir: exportDir });

    // 3. Restoring the backup without prefs must DELETE both keys and reload default floating display settings
    dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [emptyPrefsBackup.filePath] });
    expect((await pickInspectHandler!(mainEvent(mainWin))).valid).toBe(true);
    await restorePkgHandler!(mainEvent(mainWin), { filePath: emptyPrefsBackup.filePath });
    expect(mockStoreData.has('ai.webSearch.config')).toBe(false);
    expect(mockStoreData.has('focusFloatingWindow.display')).toBe(false);
    expect(getFloatingHandler!(mainEvent(mainWin))).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });

    // 4. Mid-restore failure when restoring populatedPrefsBackup onto an unset store must roll back by deleting both keys
    dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [populatedPrefsBackup.filePath] });
    expect((await pickInspectHandler!(mainEvent(mainWin))).valid).toBe(true);
    reconcileMock.mockRejectedValueOnce(new Error('disk error during journal mirror reconcile'));
    await expect(
      restorePkgHandler!(mainEvent(mainWin), { filePath: populatedPrefsBackup.filePath }),
    ).rejects.toThrow(/disk error during journal mirror reconcile/);

    expect(mockStoreData.has('ai.webSearch.config')).toBe(false);
    expect(mockStoreData.has('focusFloatingWindow.display')).toBe(false);
    expect(getFloatingHandler!(mainEvent(mainWin))).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
  });

  it('CORE-10: defers lifemanager:open-page until did-finish-load when initial main window is still loading', async () => {
    await import('./main');
    const { createNotificationManager } = await import('./notifications');
    await Promise.resolve();
    await Promise.resolve();

    const initialWin = browserWindowInstances[0]!;
    initialWin.webContents.isLoadingMainFrame.mockReturnValue(true);
    initialWin.webContents.send.mockClear();
    initialWin.webContents.once.mockClear();

    const notificationOptions = vi.mocked(createNotificationManager).mock.calls[0]?.[0] as
      | { openPage?: (page: 'daily-summary' | 'focus-timer') => void }
      | undefined;
    notificationOptions?.openPage?.('daily-summary');

    // Window was NOT recreated, yet isLoadingMainFrame() === true must defer open-page
    expect(browserWindowInstances).toHaveLength(1);
    expect(initialWin.webContents.send).not.toHaveBeenCalledWith('lifemanager:open-page', 'daily-summary');

    const didFinishLoadListener = initialWin.webContents.once.mock.calls.find(
      ([eventName]) => eventName === 'did-finish-load',
    )?.[1] as (() => void) | undefined;
    expect(didFinishLoadListener).toBeTypeOf('function');

    didFinishLoadListener?.();
    expect(initialWin.webContents.send).toHaveBeenCalledWith('lifemanager:open-page', 'daily-summary');

    // Also verify isLoading() === true alone defers open-page
    initialWin.webContents.isLoadingMainFrame.mockReturnValue(false);
    initialWin.webContents.isLoading.mockReturnValue(true);
    initialWin.webContents.send.mockClear();
    initialWin.webContents.once.mockClear();

    notificationOptions?.openPage?.('focus-timer');
    expect(initialWin.webContents.send).not.toHaveBeenCalledWith('lifemanager:open-page', 'focus-timer');
    const secondListener = initialWin.webContents.once.mock.calls.find(
      ([eventName]) => eventName === 'did-finish-load',
    )?.[1] as (() => void) | undefined;
    expect(secondListener).toBeTypeOf('function');
    secondListener?.();
    expect(initialWin.webContents.send).toHaveBeenCalledWith('lifemanager:open-page', 'focus-timer');
  });

  it('EXT-4: external-agent:undo-batch IPC accepts optional { force: true } to resolve POST_BATCH_CONFLICT', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      port: number;
      token: string;
    };

    const undoHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'external-agent:undo-batch')?.[1] as
      | ((
          _event: unknown,
          batchId: string,
          options?: { force?: boolean },
        ) => Promise<{ ok: boolean; conflict?: boolean; errorCode?: string; batchId: string }>)
      | undefined;
    expect(undoHandler).toBeTypeOf('function');

    // Begin & commit a batch via bridge HTTP
    const beginRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'codex',
      },
      body: JSON.stringify({ summary: 'EXT-4 IPC 强制撤销测试' }),
    });
    const beginJson = (await beginRes.json()) as { ok: boolean; batchId: string };
    expect(beginJson.ok).toBe(true);

    const commitRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'codex',
      },
      body: JSON.stringify({ batchId: beginJson.batchId }),
    });
    expect((await commitRes.json()).ok).toBe(true);

    // Mutate DB after commit so post-batch watermark drifts
    const { mutateMainDB } = await import('./db');
    await mutateMainDB((draft) => {
      draft.tasks.push({
        id: 'ext4-manual-after-commit',
        title: '批后手动编辑',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-24T10:00:00.000Z',
        updatedAt: '2026-12-24T10:00:00.000Z',
      });
      return { changedKeys: ['tasks'], result: undefined };
    });

    const senderEvent = mainEvent(browserWindowInstances[0]!);

    // First call without force returns POST_BATCH_CONFLICT
    const conflictRes = await undoHandler!(senderEvent, beginJson.batchId);
    expect(conflictRes).toMatchObject({
      ok: false,
      conflict: true,
      errorCode: 'POST_BATCH_CONFLICT',
    });

    // Retry with { force: true } succeeds
    const forcedRes = await undoHandler!(senderEvent, beginJson.batchId, { force: true });
    expect(forcedRes.ok).toBe(true);
  });

  it('T02-01 & T08-01: enforces assertMainWindowSender on privileged handlers and executes focus-log:mutate atomically', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const floatingShowHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:show')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;
    await floatingShowHandler?.(mainEvent(mainWin));
    const floatingWin = browserWindowInstances[1]!;

    const setZoomHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'app:set-zoom-factor')?.[1] as
      | ((event: unknown, factor: number) => Promise<number>)
      | undefined;
    const updateCheckHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'update:check')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;
    const updateInstallHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'update:quit-and-install')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;
    const focusStartHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const focusPreviewHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:set-idle-preview')?.[1] as
      | ((event: unknown, preview: unknown) => unknown)
      | undefined;
    const focusMutateHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-log:mutate')?.[1] as
      | ((event: unknown, req: unknown) => Promise<unknown>)
      | undefined;
    const selectDirHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'dialog:select-directory')?.[1] as
      | ((event: unknown, opts?: unknown) => Promise<unknown>)
      | undefined;
    const mediaSelectHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'media:select')?.[1] as
      | ((event: unknown, opts?: unknown) => Promise<unknown>)
      | undefined;

    const auxEvent = { sender: floatingWin.webContents, senderFrame: { parent: null } };
    const subframeEvent = { sender: mainWin.webContents, senderFrame: { parent: {} } };

    for (const badEvent of [auxEvent, subframeEvent]) {
      await expect(setZoomHandler!(badEvent, 1.2)).rejects.toThrow(/未授权|子框架/);
      await expect(updateCheckHandler!(badEvent)).rejects.toThrow(/未授权|子框架/);
      await expect(updateInstallHandler!(badEvent)).rejects.toThrow(/未授权|子框架/);
      await expect(
        focusStartHandler!(badEvent, { mode: 'stopwatch', customMinutes: 25, initialTimeSeconds: 0, selection: { type: 'custom', label: 'x' }, soundsEnabled: false }),
      ).rejects.toThrow(/未授权|子框架/);
      expect(() => focusPreviewHandler!(badEvent, { mode: 'stopwatch' })).toThrow(/未授权|子框架/);
      await expect(
        focusMutateHandler!(badEvent, { action: 'delete', recordId: 'f1' }),
      ).rejects.toThrow(/未授权|子框架/);
    }

    await expect(selectDirHandler!(subframeEvent, {})).rejects.toThrow(/subframe/);
    await expect(mediaSelectHandler!(subframeEvent, {})).rejects.toThrow(/subframe/);

    // Authorized main window call to focus-log:mutate atomically writes focusLogs + dailyStats
    mutateMainDBMock.mockClear();
    const res = await focusMutateHandler!(
      { sender: mainWin.webContents, senderFrame: { parent: null } },
      {
        action: 'add',
        log: {
          date: '2026-12-25',
          startTime: '09:00',
          endTime: '09:25',
          duration: 25,
          tag: '原子专注写入',
        },
      },
    );
    expect(res).toEqual({ action: 'add', ok: true });
    expect(mutateMainDBMock).toHaveBeenCalledTimes(1);
    expect(defaultMainDb.data.focusLogs).toHaveLength(1);
    expect(defaultMainDb.data.dailyStats).toEqual([{ date: '2026-12-25', focusDuration: 25 }]);
  });

  it('T02-02: media:authorize-paths uses session-only authorization without writing media-roots.json and protocol validates with isMediaRequestAuthorized', async () => {
    const mediaMod = await import('./mediaAccess');
    const authSessionMock = vi.mocked(mediaMod.authorizeMediaFilesForSessionAsync);
    const addRootsMock = vi.mocked(mediaMod.addAuthorizedMediaRoots);
    const isAuthorizedReqMock = vi.mocked(mediaMod.isMediaRequestAuthorized);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    BrowserWindowMock.fromWebContents.mockReturnValue(mainWin);
    mainWin.webContents.getURL.mockReturnValue('http://localhost:5173/');
    const authorizeHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'media:authorize-paths')?.[1] as
      | ((event: { sender: unknown; senderFrame?: { parent: unknown } }, paths?: string[]) => Promise<string[]>)
      | undefined;

    addRootsMock.mockClear();
    authSessionMock.mockClear();
    const authorized = await authorizeHandler!(mainEvent(mainWin), ['D:\\Photos\\cover.png']);
    expect(authSessionMock).toHaveBeenCalledWith(['D:\\Photos\\cover.png'], {
      userDataDir: currentUserDataDir,
      allowSvg: false,
    });
    expect(addRootsMock).not.toHaveBeenCalled();
    expect(authorized).toEqual(['D:\\Photos\\cover.png']);

    const protocolHandler = protocolMock.handle.mock.calls.find(([scheme]) => scheme === 'lifemanager-file')?.[1] as
      | ((req: { url: string; headers: Headers }) => Promise<Response>)
      | undefined;
    expect(protocolHandler).toBeTypeOf('function');

    isAuthorizedReqMock.mockReturnValueOnce(false);
    const denied = await protocolHandler!({
      url: 'lifemanager-file:///C:/Users/secret.db',
      headers: new Headers(),
    });
    expect(denied.status).toBe(403);
    expect(isAuthorizedReqMock).toHaveBeenCalled();
  });

  it('T02-03: does not initialize config store when registerSingleInstanceGuard fails to acquire lock', async () => {
    registerSingleInstanceGuardMock.mockReturnValueOnce(false);
    const storeSpy = vi.spyOn(await import('./safeStore'), 'getSharedConfigStore');

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    expect(registerSingleInstanceGuardMock).toHaveBeenCalledTimes(1);
    expect(storeSpy).not.toHaveBeenCalled();
    expect(browserWindowInstances).toHaveLength(0);
  });

  it('T02-04: update:quit-and-install flushes focus/renderer/zoom, marks tray quitting without interactive loops, and calls autoUpdater.quitAndInstall', async () => {
    vi.doMock('./features', () => ({ UPDATES_ENABLED: true }));
    try {
      const updaterMod = await import('electron-updater');
      const dbMod = await import('./db');
      const zoomMod = await import('./zoom');
      vi.mocked(zoomMod.getZoomAction).mockReturnValueOnce('zoomIn');
      vi.mocked(zoomMod.nextZoomFactor).mockReturnValueOnce(1.3);

      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      const subListener = ipcMainMock.on.mock.calls.find(([c]) => c === 'app:before-quit-flush-subscription')?.[1] as
        | ((e: { sender: unknown }, subscribed: boolean) => void)
        | undefined;
      const doneListener = ipcMainMock.on.mock.calls.find(([c]) => c === 'app:before-quit-flush-done')?.[1] as
        | ((e: { sender: unknown }, requestId: string) => void)
        | undefined;
      const startHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
        | ((e: unknown, input: unknown) => Promise<unknown>)
        | undefined;
      const beforeInputListener = mainWin.webContents.on.mock.calls.find(([e]) => e === 'before-input-event')?.[1] as
        | ((e: { preventDefault: () => void }, input: Record<string, unknown>) => void)
        | undefined;
      const quitAndInstallHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'update:quit-and-install')?.[1] as
        | ((e: unknown) => Promise<{ ok: boolean; reason?: string; notDownloaded?: boolean }>)
        | undefined;
      const updateDownloadedListener = vi.mocked(updaterMod.autoUpdater.on).mock.calls.find(
        ([eventName]) => eventName === 'update-downloaded',
      )?.[1] as ((info: unknown) => void) | undefined;

      // IPC-02: reject before update-downloaded fires
      const notReadyRes = await quitAndInstallHandler!(mainEvent(mainWin));
      expect(notReadyRes).toMatchObject({ ok: false, notDownloaded: true, reason: 'notDownloaded' });
      expect(updaterMod.autoUpdater.quitAndInstall).not.toHaveBeenCalled();

      updateDownloadedListener?.({ version: '2.9.0' });

      subListener!(mainEvent(mainWin), true);
      await startHandler!(mainEvent(mainWin), {
        mode: 'custom',
        customMinutes: 25,
        initialTimeSeconds: 1500,
        selection: { type: 'custom', label: '更新前专注' },
        soundsEnabled: false,
      });
      beforeInputListener!({ preventDefault: vi.fn() }, {
        type: 'keyDown',
        key: '=',
        code: 'Equal',
        control: true,
        meta: false,
        shift: false,
        isAutoRepeat: false,
      });

      mainWin.webContents.send.mockImplementation((channel: string, reqId: unknown) => {
        if (channel === 'app:before-quit-flush-request' && typeof reqId === 'string') {
          queueMicrotask(() => doneListener!(mainEvent(mainWin), reqId));
        }
      });

      dialogMock.showMessageBox.mockClear();
      const res = await quitAndInstallHandler!(mainEvent(mainWin));

      expect(res).toEqual({ ok: true });
      expect(dialogMock.showMessageBox).not.toHaveBeenCalled();
      expect(vi.mocked(dbMod.updateMainDBUiZoomFactor)).toHaveBeenCalledWith(1.3);
      expect(trayManagerInstance.markQuitting).toHaveBeenCalledTimes(1);
      expect(updaterMod.autoUpdater.quitAndInstall).toHaveBeenCalledTimes(1);
    } finally {
      vi.doMock('./features', () => ({ UPDATES_ENABLED: false }));
    }
  });

  it('T03-01: offers retry and open-data-dir dialog when setupDB fails on startup instead of falling back', async () => {
    const dbMod = await import('./db');
    const setupDbMock = vi.mocked(dbMod.setupDB);
    setupDbMock
      .mockRejectedValueOnce(Object.assign(new Error('SQLITE_BUSY: locked'), { code: 'SQLITE_BUSY' }))
      .mockResolvedValueOnce(undefined);

    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 0 }); // Retry -> succeeds on 2nd try

    await import('./main');
    await vi.waitFor(() => {
      expect(setupDbMock).toHaveBeenCalledTimes(2);
    });
    expect(browserWindowInstances).toHaveLength(1);
    expect(appMock.quit).not.toHaveBeenCalled();

    // Now verify "Open data dir & quit" (response: 1) when persistent error occurs
    vi.resetModules();
    browserWindowInstances.length = 0;
    appMock.quit.mockClear();
    shellMock.openPath.mockClear();
    const dbMod2 = await import('./db');
    vi.mocked(dbMod2.setupDB).mockRejectedValueOnce(new Error('EACCES: permission denied'));
    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 1 });

    await import('./main');
    await vi.waitFor(() => {
      expect(shellMock.openPath).toHaveBeenCalledWith(currentUserDataDir);
      expect(appMock.quit).toHaveBeenCalledTimes(1);
    });
    expect(browserWindowInstances).toHaveLength(0);
  });

  it('T08-02: recovers leftover focusSession.recoveryDraft on startup, flushes on powerMonitor shutdown, avoids hidden parent dialog, and keeps tray alive until final quit', async () => {
    // 1) Seed leftover recoveryDraft in electron-store before startup
    mockStoreData.set('focusSession.recoveryDraft', {
      version: 1,
      savedAtMs: Date.parse('2026-12-25T08:25:00.000Z'),
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '断电恢复专注' },
      status: 'running',
      startedAtMs: Date.parse('2026-12-25T08:00:00.000Z'),
      startedDate: '2026-12-25',
      startedTime: '08:00',
      elapsedMs: 15 * 60_000,
      cumulativeFocusMs: 0,
      cycle: null,
      segments: [
        {
          startMs: Date.parse('2026-12-25T08:00:00.000Z'),
          endMs: Date.parse('2026-12-25T08:15:00.000Z'),
        },
      ],
    });

    await import('./main');
    await vi.waitFor(() => {
      expect(defaultMainDb.data.focusLogs).toHaveLength(1);
    });
    expect(defaultMainDb.data.focusLogs[0]).toEqual(
      expect.objectContaining({
        date: '2026-12-25',
        duration: 15,
        tag: '断电恢复专注',
      }),
    );
    expect(mockStoreData.has('focusSession.recoveryDraft')).toBe(false);

    // 2) Hidden mainWindow uses top-level dialog.showMessageBox(options) without hidden parent
    const mainWin = browserWindowInstances[0]!;
    mainWin.isVisible.mockReturnValue(false);
    const startHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
      | ((e: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const beforeQuitListener = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
      | ((e: { preventDefault: () => void }) => void)
      | undefined;

    await startHandler!(mainEvent(mainWin), {
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '托盘隐藏时专注' },
      soundsEnabled: false,
    });
    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 1 }); // Cancel
    const cancelEvent = { preventDefault: vi.fn() };
    beforeQuitListener!(cancelEvent);
    await Promise.resolve();
    await Promise.resolve();

    expect(dialogMock.showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({ title: '退出 青竹' }),
    );
    // Must NOT pass hidden mainWin as first argument!
    expect(dialogMock.showMessageBox.mock.calls[0]?.[0]).not.toBe(mainWin);
    expect(trayManagerInstance.cancelQuit).toHaveBeenCalledTimes(1);
    expect(trayManagerInstance.destroyTray).not.toHaveBeenCalled();

    // 3) powerMonitor shutdown flushes active session cleanly
    const shutdownCall = powerMonitorMock.on.mock.calls.find(([e]) => e === 'shutdown');
    expect(shutdownCall).toBeTruthy();
    const shutdownHandler = shutdownCall?.[1] as ((e?: { preventDefault?: () => void }) => void) | undefined;
    const stopHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:stop')?.[1] as
      | ((e: unknown, opts: { save: boolean }) => Promise<unknown>)
      | undefined;
    await stopHandler!(mainEvent(mainWin), { save: false });

    let fakeWallMs = Date.parse('2026-12-25T10:00:00.000Z');
    let fakePerfMs = 10_000;
    const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeWallMs);
    const perfNowSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakePerfMs);
    try {
      await startHandler!(mainEvent(mainWin), {
        mode: 'stopwatch',
        customMinutes: 25,
        initialTimeSeconds: 0,
        selection: { type: 'custom', label: '关机前自动落库专注' },
        soundsEnabled: false,
      });
      fakeWallMs += 125_000;
      fakePerfMs += 125_000;
      const shutdownPrevent = vi.fn();
      appMock.quit.mockClear();
      shutdownHandler?.({ preventDefault: shutdownPrevent });
      expect(shutdownPrevent).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => {
        expect(defaultMainDb.data.focusLogs).toHaveLength(2);
        expect(appMock.quit).toHaveBeenCalledTimes(1);
      });
      expect(defaultMainDb.data.focusLogs[1]).toEqual(
        expect.objectContaining({
          tag: '关机前自动落库专注',
          duration: 2,
        }),
      );
    } finally {
      dateNowSpy.mockRestore();
      perfNowSpy.mockRestore();
    }
  });

  it('T01-04: stores pendingOpenPage on window recreation/loading and consumes+clears it via app:consume-pending-open-page', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const firstWindow = browserWindowInstances[0]!;
    const consumeHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'app:consume-pending-open-page',
    )?.[1] as ((event: { sender: unknown; senderFrame?: { parent?: unknown } }) => string | null) | undefined;
    expect(consumeHandler).toBeTypeOf('function');

    // Initially null
    expect(consumeHandler!({ sender: firstWindow.webContents, senderFrame: { parent: null } })).toBeNull();

    // Non-main-window or subframe sender is rejected
    const floatingShowHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:show')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;
    await floatingShowHandler?.(mainEvent(firstWindow));
    const floatingWin = browserWindowInstances[1]!;
    expect(() => consumeHandler!({ sender: floatingWin.webContents, senderFrame: { parent: null } })).toThrow(/未授权/);
    expect(() => consumeHandler!({ sender: firstWindow.webContents, senderFrame: { parent: {} } })).toThrow(/子框架/);

    // Close main window and trigger focus-floating:reveal-main
    const closedListener = firstWindow.on.mock.calls.find(([e]) => e === 'closed')?.[1] as (() => void) | undefined;
    closedListener?.();

    const revealHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'focus-floating:reveal-main',
    )?.[1] as ((event: unknown) => boolean) | undefined;
    revealHandler?.(mainEvent(floatingWin));

    const recreated = browserWindowInstances[2]!;
    expect(recreated).toBeTruthy();

    // Even before did-finish-load, renderer mounting late can consume pendingOpenPage once and clear it
    expect(consumeHandler!({ sender: recreated.webContents, senderFrame: { parent: null } })).toBe('focus-timer');
    expect(consumeHandler!({ sender: recreated.webContents, senderFrame: { parent: null } })).toBeNull();
  });

  it('T04-01: lifemanager-file protocol always includes Vary: Origin regardless of Origin header', async () => {
    const mediaMod = await import('./mediaAccess');
    const sampleImg = path.join(currentUserDataDir, 'sample.png');
    fs.writeFileSync(sampleImg, Buffer.from([137, 80, 78, 71]));
    vi.mocked(mediaMod.resolveLifemanagerRequestPath).mockReturnValue(sampleImg);
    vi.mocked(mediaMod.isMediaRequestAuthorized).mockReturnValue(true);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const protocolHandler = protocolMock.handle.mock.calls.find(([s]) => s === 'lifemanager-file')?.[1] as
      | ((req: { url: string; headers: Headers }) => Promise<Response>)
      | undefined;
    expect(protocolHandler).toBeTypeOf('function');

    // 1. No Origin header -> still includes Vary: Origin, no Access-Control-Allow-Origin
    const noOriginRes = await protocolHandler!({
      url: 'lifemanager-file:///sample.png',
      headers: new Headers(),
    });
    expect(noOriginRes.status).toBe(200);
    expect(noOriginRes.headers.get('Vary')).toBe('Origin');
    expect(noOriginRes.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // 2. Allowed Origin header -> includes both Vary: Origin and Access-Control-Allow-Origin
    const corsRes = await protocolHandler!({
      url: 'lifemanager-file:///sample.png',
      headers: new Headers({ Origin: 'http://localhost:5173' }),
    });
    expect(corsRes.status).toBe(200);
    expect(corsRes.headers.get('Vary')).toBe('Origin');
    expect(corsRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    // 3. Disallowed Origin on 403 -> still includes Vary: Origin without ACAO
    vi.mocked(mediaMod.isMediaRequestAuthorized).mockReturnValueOnce(false);
    const deniedRes = await protocolHandler!({
      url: 'lifemanager-file:///secret.png',
      headers: new Headers({ Origin: 'https://evil.example' }),
    });
    expect(deniedRes.status).toBe(403);
    expect(deniedRes.headers.get('Vary')).toBe('Origin');
    expect(deniedRes.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // 4. RC-10: Packaged file:// origin ('file://' and 'null') both receive ACAO; dev origin rejected when packaged
    const prevPackaged = appMock.isPackaged;
    appMock.isPackaged = true;
    try {
      const fileOriginRes = await protocolHandler!({
        url: 'lifemanager-file:///sample.png',
        headers: new Headers({ Origin: 'file://' }),
      });
      expect(fileOriginRes.status).toBe(200);
      expect(fileOriginRes.headers.get('Access-Control-Allow-Origin')).toBe('file://');

      const nullOriginRes = await protocolHandler!({
        url: 'lifemanager-file:///sample.png',
        headers: new Headers({ Origin: 'null' }),
      });
      expect(nullOriginRes.status).toBe(200);
      expect(nullOriginRes.headers.get('Access-Control-Allow-Origin')).toBe('null');

      const packagedDevOriginRes = await protocolHandler!({
        url: 'lifemanager-file:///sample.png',
        headers: new Headers({ Origin: 'http://localhost:5173' }),
      });
      expect(packagedDevOriginRes.status).toBe(200);
      expect(packagedDevOriginRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
    } finally {
      appMock.isPackaged = prevPackaged;
    }

    // 5. RC-07 & RC-11: dialog:save-image returns structured PAYLOAD_TOO_LARGE, and dialog:validate-export-dir validates drive root vs writable folder
    const saveImageHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'dialog:save-image')?.[1] as
      | ((event: unknown, payload: unknown) => Promise<Record<string, unknown>>)
      | undefined;
    const validateDirHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'dialog:validate-export-dir')?.[1] as
      | ((event: unknown, dirPath: unknown) => Promise<Record<string, unknown>>)
      | undefined;
    expect(saveImageHandler).toBeTypeOf('function');
    expect(validateDirHandler).toBeTypeOf('function');

    const oversizedPayload = 'data:image/png;base64,' + 'A'.repeat(70 * 1024 * 1024 + 16);
    const oversizedRes = await saveImageHandler!(mainEvent(), {
      data: oversizedPayload,
      fileName: 'huge.png',
    });
    expect(oversizedRes).toMatchObject({
      canceled: true,
      success: false,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });

    const driveRootRes = await validateDirHandler!(mainEvent(), 'D:\\');
    expect(driveRootRes).toMatchObject({
      valid: false,
      errorCode: 'INVALID_EXPORT_DIR',
      errorMessage: expect.stringMatching(/磁盘根目录/),
    });

    const okExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-validate-export-dir-'));
    try {
      const okRes = await validateDirHandler!(mainEvent(), okExportDir);
      expect(okRes).toEqual({
        valid: true,
        normalizedPath: path.resolve(okExportDir),
      });
    } finally {
      fs.rmSync(okExportDir, { recursive: true, force: true });
    }
  });

  it('T04-04: validates backup defaultDir before packaging and falls back to Save-As when missing, non-dir, or unwritable', async () => {
    const dbMod = await import('./db');
    const runWithLockMock = vi.mocked(dbMod.runWithMainDBWriteLock);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const exportPkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-package')?.[1] as
      | ((event: { sender: unknown }, opts?: { defaultDir?: string }) => Promise<{ canceled: boolean; filePath?: string }>)
      | undefined;
    const exportJsonHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-json')?.[1] as
      | ((event: { sender: unknown }, opts?: { defaultDir?: string }) => Promise<{ canceled: boolean; filePath?: string }>)
      | undefined;

    // 1. Missing defaultDir -> prompts, does NOT package before Save-As, falls back to Save-As when accepted
    const missingDir = path.join(currentUserDataDir, 'does-not-exist');
    const fallbackZipPath = path.join(currentUserDataDir, 'manual-fallback.zip');
    runWithLockMock.mockClear();
    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 0 });
    dialogMock.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: fallbackZipPath });

    const missingRes = await exportPkgHandler!(mainEvent(mainWin), { defaultDir: missingDir });
    expect(dialogMock.showMessageBox).toHaveBeenCalledTimes(1);
    expect(dialogMock.showSaveDialog).toHaveBeenCalledTimes(1);
    expect(missingRes.canceled).toBe(false);
    expect(missingRes.filePath).toBe(fallbackZipPath);
    expect(fs.existsSync(missingDir)).toBe(false);

    // 2. User cancels prompt when defaultDir is a file -> cancels immediately without packaging or Save-As
    const fileInsteadOfDir = path.join(currentUserDataDir, 'not-a-dir.txt');
    fs.writeFileSync(fileInsteadOfDir, 'x', 'utf-8');
    runWithLockMock.mockClear();
    dialogMock.showMessageBox.mockClear();
    dialogMock.showSaveDialog.mockClear();
    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 1 });

    const cancelledRes = await exportJsonHandler!(mainEvent(mainWin), { defaultDir: fileInsteadOfDir });
    expect(cancelledRes.canceled).toBe(true);
    expect(dialogMock.showSaveDialog).not.toHaveBeenCalled();
    expect(runWithLockMock).not.toHaveBeenCalled();

    // 3. Unwritable directory (probe open fails with EACCES) -> prompts & falls back to Save-As
    const unwritableDir = path.join(currentUserDataDir, 'acl-readonly-dir');
    fs.mkdirSync(unwritableDir, { recursive: true });
    const fallbackJsonPath = path.join(currentUserDataDir, 'manual-fallback.json');
    const openSpy = vi.spyOn(fs.promises, 'open').mockRejectedValueOnce(
      Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
    );
    dialogMock.showMessageBox.mockResolvedValueOnce({ response: 0 });
    dialogMock.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: fallbackJsonPath });

    try {
      const unwritableRes = await exportJsonHandler!(mainEvent(mainWin), { defaultDir: unwritableDir });
      expect(dialogMock.showSaveDialog).toHaveBeenCalledTimes(1);
      expect(unwritableRes.canceled).toBe(false);
      expect(unwritableRes.filePath).toBe(fallbackJsonPath);
    } finally {
      openSpy.mockRestore();
    }

    // 4. Valid writable directory -> cleans up probe file and exports directly without dialogs
    const validDir = path.join(currentUserDataDir, 'valid-backup-dir');
    fs.mkdirSync(validDir, { recursive: true });
    dialogMock.showMessageBox.mockClear();
    dialogMock.showSaveDialog.mockClear();
    const okRes = await exportPkgHandler!(mainEvent(mainWin), { defaultDir: validDir });
    expect(okRes.canceled).toBe(false);
    expect(dialogMock.showMessageBox).not.toHaveBeenCalled();
    expect(dialogMock.showSaveDialog).not.toHaveBeenCalled();
    expect(fs.readdirSync(validDir).some((n) => n.startsWith('.lm-write-probe-'))).toBe(false);
  });

  it('T08-05: broadcasts lifemanager:focus-persist-error on unhandled persist failure and flushes pending persistence on resume & before-quit', async () => {
    vi.resetModules();
    const runtimeCapture: {
      deps: {
        onPersistError?: (error: unknown, snapshot: unknown) => void;
        flushPendingPersistence?: () => Promise<number>;
      } | null;
    } = { deps: null };
    const flushPendingMock = vi.fn(async () => 1);
    let pendingCount = 0;

    vi.doMock('./focusSessionRuntime', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./focusSessionRuntime')>();
      return {
        ...actual,
        createFocusSessionRuntime: vi.fn((deps) => {
          runtimeCapture.deps = deps;
          const real = actual.createFocusSessionRuntime(deps);
          return {
            ...real,
            flushPendingPersistence: async () => {
              pendingCount = 0;
              return flushPendingMock();
            },
            getPendingPersistenceCount: () => pendingCount,
          };
        }),
      };
    });

    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:show')?.[1] as
        | ((event: unknown) => Promise<unknown>)
        | undefined;
      await showFloatingHandler?.(mainEvent(mainWin));
      const floatingWin = browserWindowInstances[1]!;

      mainWin.webContents.send.mockClear();
      floatingWin.webContents.send.mockClear();

      // 1. onPersistError broadcasts to main and floating windows
      const fakeSnap = { status: 'paused', mode: 'pomodoro' };
      runtimeCapture.deps?.onPersistError?.(new Error('SQLITE_FULL: disk full'), fakeSnap);
      expect(mainWin.webContents.send).toHaveBeenCalledWith(
        'lifemanager:focus-persist-error',
        expect.objectContaining({
          message: 'SQLITE_FULL: disk full',
          snapshot: fakeSnap,
        }),
      );
      expect(floatingWin.webContents.send).toHaveBeenCalledWith(
        'lifemanager:focus-persist-error',
        expect.objectContaining({
          message: 'SQLITE_FULL: disk full',
          snapshot: fakeSnap,
        }),
      );

      // 2. powerMonitor resume flushes pending persistence
      const resumeCall = powerMonitorMock.on.mock.calls.find(([e]) => e === 'resume');
      expect(resumeCall).toBeTruthy();
      const resumeHandler = resumeCall?.[1] as (() => void) | undefined;
      pendingCount = 1;
      resumeHandler?.();
      await vi.waitFor(() => {
        expect(flushPendingMock).toHaveBeenCalledTimes(1);
      });

      // 3. before-quit flushes pending persistence before calling app.quit()
      flushPendingMock.mockClear();
      pendingCount = 1;
      const beforeQuitListener = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
        | ((e: { preventDefault: () => void }) => void)
        | undefined;
      const preventDefault = vi.fn();
      appMock.quit.mockClear();
      beforeQuitListener!({ preventDefault });
      expect(preventDefault).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => {
        expect(flushPendingMock).toHaveBeenCalledTimes(1);
        expect(appMock.quit).toHaveBeenCalledTimes(1);
      });
    } finally {
      vi.doUnmock('./focusSessionRuntime');
    }
  });

  it('T11-04: media:save-managed-file validates non-SVG safe image, copies atomically to userData/media/diet, authorizes session, and rejects invalid/sensitive inputs', async () => {
    const mediaMod = await import('./mediaAccess');
    const authSessionMock = vi.mocked(mediaMod.authorizeMediaFilesForSession);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const floatingShowHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:show')?.[1] as
      | ((event: unknown) => Promise<unknown>)
      | undefined;
    await floatingShowHandler?.(mainEvent(mainWin));
    const floatingWin = browserWindowInstances[1]!;

    const saveManagedHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'media:save-managed-file',
    )?.[1] as
      | ((event: { sender: unknown; senderFrame?: { parent?: unknown } }, input: unknown) => Promise<{ filePath: string; url: string }>)
      | undefined;
    expect(saveManagedHandler).toBeTypeOf('function');

    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-diet-src-'));
    try {
      const validJpg = path.join(sourceDir, 'lunch.jpg');
      fs.writeFileSync(validJpg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));

      const svgFile = path.join(sourceDir, 'vector.svg');
      fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf-8');

      const sensitiveImg = path.join(currentUserDataDir, 'secrets.png');
      fs.writeFileSync(sensitiveImg, Buffer.from([137, 80, 78, 71]));

      // Rejects non-main-window & subframe senders
      await expect(
        saveManagedHandler!({ sender: floatingWin.webContents, senderFrame: { parent: null } }, { sourcePath: validJpg, category: 'diet' }),
      ).rejects.toThrow(/未授权/);
      await expect(
        saveManagedHandler!({ sender: mainWin.webContents, senderFrame: { parent: {} } }, { sourcePath: validJpg, category: 'diet' }),
      ).rejects.toThrow(/子框架/);

      // Rejects SVG, missing, unsupported category, and sensitive userData paths
      await expect(
        saveManagedHandler!({ sender: mainWin.webContents, senderFrame: { parent: null } }, { sourcePath: svgFile, category: 'diet' }),
      ).rejects.toThrow(/PNG\/JPG/);
      await expect(
        saveManagedHandler!({ sender: mainWin.webContents, senderFrame: { parent: null } }, { sourcePath: path.join(sourceDir, 'missing.png'), category: 'diet' }),
      ).rejects.toThrow(/不存在/);
      await expect(
        saveManagedHandler!({ sender: mainWin.webContents, senderFrame: { parent: null } }, { sourcePath: validJpg, category: 'avatar' }),
      ).rejects.toThrow(/分类/);
      await expect(
        saveManagedHandler!({ sender: mainWin.webContents, senderFrame: { parent: null } }, { sourcePath: sensitiveImg, category: 'diet' }),
      ).rejects.toThrow(/敏感/);

      // Valid image copies into <userData>/media/diet/<hash>.jpg, authorizes session, and returns lifemanager-file:// URL
      authSessionMock.mockClear();
      const res = await saveManagedHandler!(
        { sender: mainWin.webContents, senderFrame: { parent: null } },
        { sourcePath: validJpg, category: 'diet', maxDimension: 1600, quality: 0.85 },
      );

      const expectedDietDir = path.join(currentUserDataDir, 'media', 'diet');
      expect(path.dirname(res.filePath)).toBe(expectedDietDir);
      expect(path.extname(res.filePath)).toBe('.jpg');
      expect(fs.existsSync(res.filePath)).toBe(true);
      expect(fs.readFileSync(res.filePath)).toEqual(fs.readFileSync(validJpg));
      expect(res.url).toMatch(/^lifemanager-file:\/\//);
      expect(authSessionMock).toHaveBeenCalledWith(
        [res.filePath],
        { userDataDir: currentUserDataDir, allowSvg: false },
      );
    } finally {
      fs.rmSync(sourceDir, { recursive: true, force: true });
    }
  });

  it('T01-05: clamps main window initial dimensions and minimum constraints to small/high-DPI workAreaSize', async () => {
    const cases = [
      { label: '1366x768 @ 100%', workAreaSize: { width: 1366, height: 728 }, expected: { width: 1200, height: 728, minWidth: 960, minHeight: 680 } },
      { label: '1366x768 @ 125% DPI', workAreaSize: { width: 1092, height: 582 }, expected: { width: 1092, height: 582, minWidth: 960, minHeight: 582 } },
      { label: '1366x768 @ 150% DPI', workAreaSize: { width: 910, height: 485 }, expected: { width: 910, height: 485, minWidth: 910, minHeight: 485 } },
    ];

    for (const testCase of cases) {
      vi.resetModules();
      browserWindowInstances.length = 0;
      screenMock.getPrimaryDisplay.mockReturnValueOnce({
        id: 1,
        bounds: { x: 0, y: 0, width: testCase.workAreaSize.width, height: testCase.workAreaSize.height },
        workArea: { x: 0, y: 0, ...testCase.workAreaSize },
        workAreaSize: testCase.workAreaSize,
      } as never);

      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const opts = browserWindowInstances[0]?.options as Record<string, number>;
      expect(opts, testCase.label).toEqual(expect.objectContaining(testCase.expected));
      expect(opts.width).toBeLessThanOrEqual(testCase.workAreaSize.width);
      expect(opts.height).toBeLessThanOrEqual(testCase.workAreaSize.height);
      expect(opts.minWidth).toBeLessThanOrEqual(opts.width);
      expect(opts.minHeight).toBeLessThanOrEqual(opts.height);

      const beforeQuitListener = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
        | ((e: { preventDefault: () => void }) => void)
        | undefined;
      beforeQuitListener?.({ preventDefault: vi.fn() });
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  });

  it('T02-08: registers defaultSession permission request handler denying web permissions and clears 3s fallback timer on hide', async () => {
    vi.useFakeTimers();
    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      // 1) Permission handler denies unnecessary web permissions
      expect(sessionPermissionRequestHandlerMock).toHaveBeenCalledTimes(1);
      const handler = sessionPermissionRequestHandlerMock.mock.calls[0]?.[0] as
        | ((wc: unknown, permission: string, callback: (granted: boolean) => void) => void)
        | undefined;
      expect(handler).toBeTypeOf('function');
      for (const perm of ['media', 'geolocation', 'notifications', 'midi', 'openExternal']) {
        const cb = vi.fn();
        handler!({}, perm, cb);
        expect(cb).toHaveBeenCalledWith(false);
      }

      // 2) Hiding main window before ready-to-show clears the 3s fallbackShowTimer
      const win = browserWindowInstances[0]!;
      win.isVisible.mockReturnValue(false);
      win.show.mockClear();
      const hideListener = win.on.mock.calls.find(([e]) => e === 'hide')?.[1] as (() => void) | undefined;
      expect(hideListener).toBeTypeOf('function');
      hideListener!();

      await vi.advanceTimersByTimeAsync(3500);
      expect(win.show).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('T01-08: creates focus floating window with dark #161513 backgroundColor when dark mode is active', async () => {
    const dbMod = await import('./db');
    const getMainDbMock = vi.mocked(dbMod.getMainDB);
    const defaultDb = getMainDbMock();

    getMainDbMock.mockReturnValue({
      data: {
        ...createDefaultMainDbData(),
        settings: {
          general: { theme: 'soil' },
          interface: { colorModePref: 'dark', themeAccent: 'soil', showSplashScreen: true },
        } as never,
      },
      write: vi.fn(async () => {}),
    } as ReturnType<typeof dbMod.getMainDB>);

    try {
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const showFloatingHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:show')?.[1] as
        | ((event: unknown) => Promise<unknown>)
        | undefined;
      await showFloatingHandler?.(mainEvent());

      const floatingWin = browserWindowInstances[1]!;
      expect(floatingWin.options).toEqual(expect.objectContaining({
        backgroundColor: '#161513',
      }));
    } finally {
      getMainDbMock.mockReturnValue(defaultDb);
    }
  });

  it('T02-05 & T02-06: blocks second-instance/activate mid-quit via isQuitPipelineInFlight, spares export windows on cancel, and drains queues on irreversible quit', async () => {
    const notesMod = await import('./notes');
    const journalMod = await import('./journalLibrary');
    const cleanupExportMock = vi.mocked(notesMod.cleanupAllExportWindows);
    const drainNotesMock = vi.mocked(notesMod.drainNotesRootQueue);
    const drainJournalMock = vi.mocked(journalMod.drainJournalMirrorQueue);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const startHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
      | ((_e: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const beforeQuitListener = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
      | ((e: { preventDefault: () => void }) => void)
      | undefined;
    const activateListener = appMock.on.mock.calls.find(([e]) => e === 'activate')?.[1] as
      | (() => void)
      | undefined;

    await startHandler!(mainEvent(mainWin), {
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '退出拦截测试' },
      soundsEnabled: false,
    });

    // Simulate closed main window + pending quit dialog
    mainWin.isDestroyed.mockReturnValue(true);
    let resolveConfirm!: (res: { response: number }) => void;
    dialogMock.showMessageBox.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveConfirm = resolve;
      }),
    );

    cleanupExportMock.mockClear();
    const cancelableQuitEvent = { preventDefault: vi.fn() };
    beforeQuitListener!(cancelableQuitEvent);
    expect(cancelableQuitEvent.preventDefault).toHaveBeenCalledTimes(1);

    // While confirmation is in flight, export windows MUST NOT be cleaned up and second-instance/activate MUST NOT recreate windows
    expect(cleanupExportMock).not.toHaveBeenCalled();
    const windowCountBefore = browserWindowInstances.length;
    capturedSecondInstanceHandler?.(['LifeManager.exe'], 'D:\\work');
    activateListener?.();
    expect(browserWindowInstances).toHaveLength(windowCountBefore);

    // User cancels quit -> export windows still untouched, and quit pipeline guard clears
    resolveConfirm({ response: 1 });
    await vi.waitFor(() => {
      expect(trayManagerInstance.cancelQuit).toHaveBeenCalledTimes(1);
    });
    expect(cleanupExportMock).not.toHaveBeenCalled();

    // After cancel, activate can recreate window again
    activateListener?.();
    expect(browserWindowInstances.length).toBeGreaterThan(windowCountBefore);

    // Stop focus session and trigger irreversible quit
    const activeWin = browserWindowInstances[browserWindowInstances.length - 1]!;
    const stopHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:stop')?.[1] as
      | ((_e: unknown, opts: { save: boolean }) => Promise<unknown>)
      | undefined;
    await stopHandler!(mainEvent(activeWin), { save: false });

    let resolveNotesDrain!: () => void;
    let resolveJournalDrain!: () => void;
    drainNotesMock.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveNotesDrain = resolve; }),
    );
    drainJournalMock.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveJournalDrain = resolve; }),
    );

    appMock.quit.mockClear();
    const finalQuitEvent = { preventDefault: vi.fn() };
    beforeQuitListener!(finalQuitEvent);

    expect(finalQuitEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(cleanupExportMock).toHaveBeenCalledTimes(1);
    expect(drainNotesMock).toHaveBeenCalledTimes(1);
    expect(drainJournalMock).toHaveBeenCalledTimes(1);

    // Mid-final-drain: second-instance & activate remain blocked
    const countDuringDrain = browserWindowInstances.length;
    capturedSecondInstanceHandler?.(['LifeManager.exe'], 'D:\\work');
    activateListener?.();
    expect(browserWindowInstances).toHaveLength(countDuringDrain);

    resolveNotesDrain();
    resolveJournalDrain();
    await vi.waitFor(() => {
      expect(appMock.quit).toHaveBeenCalledTimes(1);
    });

    // will-quit also safely invokes cleanupAllExportWindows
    const willQuitListener = appMock.on.mock.calls.find(([e]) => e === 'will-quit')?.[1] as
      | (() => void)
      | undefined;
    willQuitListener?.();
    expect(cleanupExportMock).toHaveBeenCalledTimes(2);
  });

  it('T11-04: backup:export-package and backup:restore-package include <userData>/media via getUserDataDir', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const exportPkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-package')?.[1] as
      | ((event: { sender: unknown }, opts?: unknown) => Promise<{ canceled: boolean; filePath: string }>)
      | undefined;
    const pickInspectHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:pick-and-inspect')?.[1] as
      | ((event: { sender: unknown }) => Promise<{ valid: boolean }>)
      | undefined;
    const restorePkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:restore-package')?.[1] as
      | ((event: { sender: unknown }, payload: { filePath: string }) => Promise<{ ok: boolean }>)
      | undefined;

    const dietMediaDir = path.join(currentUserDataDir, 'media', 'diet');
    fs.mkdirSync(dietMediaDir, { recursive: true });
    const mealPhotoPath = path.join(dietMediaDir, 'meal-sample.jpg');
    const photoBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22, 0x33]);
    fs.writeFileSync(mealPhotoPath, photoBytes);

    const exportDir = path.join(currentUserDataDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    const exported = await exportPkgHandler!(mainEvent(mainWin), { defaultDir: exportDir });
    expect(exported.canceled).toBe(false);

    // Delete local media file and restore from backup package
    fs.rmSync(mealPhotoPath, { force: true });
    expect(fs.existsSync(mealPhotoPath)).toBe(false);

    dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [exported.filePath] });
    const inspected = await pickInspectHandler!(mainEvent(mainWin));
    expect(inspected.valid).toBe(true);

    const restored = await restorePkgHandler!(mainEvent(mainWin), { filePath: exported.filePath });
    expect(restored.ok).toBe(true);
    expect(fs.existsSync(mealPhotoPath)).toBe(true);
    expect(fs.readFileSync(mealPhotoPath)).toEqual(photoBytes);
  });

  it('AUD-012: refuses update:quit-and-install on backup timeout, prompts on before-quit backup timeout, skips quit hooks without lock, and persists pendingUiZoomFactor fallback across quit/startup', async () => {
    // 1. Without single-instance lock -> must NOT register window-all-closed / before-quit / will-quit
    registerSingleInstanceGuardMock.mockReturnValueOnce(false);
    await import('./main');
    await Promise.resolve();
    expect(appMock.on.mock.calls.some(([e]) => e === 'before-quit' || e === 'will-quit' || e === 'window-all-closed')).toBe(false);

    // 2. With lock + pendingUiZoomFactor in store from previous quit -> restores on startup & deletes store key
    vi.resetModules();
    appMock.on.mockClear();
    mockStoreData.set('interface.pendingUiZoomFactor', 1.35);
    const dbMod1 = await import('./db');
    const updateZoomMock1 = vi.mocked(dbMod1.updateMainDBUiZoomFactor);
    updateZoomMock1.mockResolvedValueOnce({ interface: { uiZoomFactor: 1.35 } } as any);

    await import('./main');
    await vi.waitFor(() => {
      expect(updateZoomMock1).toHaveBeenCalledWith(1.35);
    });
    expect(mockStoreData.has('interface.pendingUiZoomFactor')).toBe(false);

    // 3. Blocked zoom save during quit falls back to electron-store & exits cleanly without infinite loop
    vi.resetModules();
    appMock.on.mockClear();
    ipcMainMock.handle.mockClear();
    browserWindowInstances.length = 0;
    const dbMod2 = await import('./db');
    const zoomMod2 = await import('./zoom');
    vi.mocked(dbMod2.updateMainDBUiZoomFactor).mockResolvedValue(null);
    vi.mocked(zoomMod2.getZoomAction).mockReturnValueOnce('zoomIn');
    vi.mocked(zoomMod2.nextZoomFactor).mockReturnValueOnce(1.4);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const beforeInputListener = mainWin.webContents.on.mock.calls.find(
      ([eventName]) => eventName === 'before-input-event',
    )?.[1] as ((event: { preventDefault: () => void }, input: Record<string, unknown>) => void) | undefined;
    beforeInputListener!({ preventDefault: vi.fn() }, {
      type: 'keyDown',
      key: '=',
      code: 'Equal',
      control: true,
      meta: false,
      shift: false,
      isAutoRepeat: false,
    });
    await Promise.resolve();

    const beforeQuit = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    appMock.quit.mockClear();
    beforeQuit!({ preventDefault: vi.fn() });
    await vi.waitFor(() => {
      expect(mockStoreData.get('interface.pendingUiZoomFactor')).toBe(1.4);
      expect(appMock.quit).toHaveBeenCalledTimes(1);
    });

    // 4. Backup timeout on update:quit-and-install -> blockedByBackup: true, cancels quit; before-quit timeout -> prompts & honors '继续等待'
    vi.resetModules();
    vi.useFakeTimers();
    appMock.on.mockClear();
    ipcMainMock.handle.mockClear();
    browserWindowInstances.length = 0;
    vi.doMock('./features', () => ({ UPDATES_ENABLED: true }));
    try {
      const dbMod3 = await import('./db');
      const runWithLockMock = vi.mocked(dbMod3.runWithMainDBWriteLock);
      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const win3 = browserWindowInstances[0]!;
      const exportHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-package')?.[1] as
        | ((event: { sender: unknown }, opts?: unknown) => Promise<unknown>)
        | undefined;
      const updateInstallHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'update:quit-and-install')?.[1] as
        | ((event: { sender: unknown }) => Promise<{ ok: boolean; blockedByBackup?: boolean; reason?: string; error?: string }>)
        | undefined;
      const updaterMod3 = await import('electron-updater');
      const updateDownloadedListener3 = vi.mocked(updaterMod3.autoUpdater.on).mock.calls.find(
        ([eventName]) => eventName === 'update-downloaded',
      )?.[1] as ((info: unknown) => void) | undefined;
      updateDownloadedListener3?.({ version: '2.9.0' });

      let releaseBackup!: () => void;
      runWithLockMock.mockImplementationOnce(async (task) => {
        await new Promise<void>((resolve) => {
          releaseBackup = resolve;
        });
        return task();
      });

      const exportDir = path.join(currentUserDataDir, 'exports-aud012');
      fs.mkdirSync(exportDir, { recursive: true });
      const exportPromise = exportHandler!(mainEvent(win3), { defaultDir: exportDir });
      await vi.waitFor(() => {
        expect(mockBackupOperationInFlight).toBe(true);
      });

      // update:quit-and-install times out -> refuses install & calls cancelQuit
      const installPromise = updateInstallHandler!(mainEvent(win3));
      await vi.advanceTimersByTimeAsync(31_000);
      const installRes = await installPromise;
      expect(installRes).toMatchObject({ ok: false, blockedByBackup: true, reason: 'blockedByBackup' });
      expect(installRes.error).toBeTruthy();
      expect(trayManagerInstance.cancelQuit).toHaveBeenCalled();

      // before-quit times out -> prompts user; choosing '继续等待' (0) cancels quit cleanly
      const beforeQuit3 = appMock.on.mock.calls.find(([e]) => e === 'before-quit')?.[1] as
        | ((event: { preventDefault: () => void }) => void)
        | undefined;
      dialogMock.showMessageBox.mockResolvedValueOnce({ response: 0 });
      appMock.quit.mockClear();
      trayManagerInstance.cancelQuit.mockClear();
      beforeQuit3!({ preventDefault: vi.fn() });
      await vi.advanceTimersByTimeAsync(31_000);
      await vi.waitFor(() => {
        expect(dialogMock.showMessageBox).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            title: '备份或恢复正在进行',
            buttons: ['继续等待', '强制退出（有损坏风险）'],
          }),
        );
        expect(trayManagerInstance.cancelQuit).toHaveBeenCalled();
      });
      expect(appMock.quit).not.toHaveBeenCalled();

      releaseBackup();
      await exportPromise;
    } finally {
      vi.doUnmock('./features');
      vi.useRealTimers();
    }
  });

  it('AUD-008 & AUD-013 & AUD-026: clearManagedMediaDir clears <userData>/media only, writeSafeStorePrefs rolls back on partial failure, and media:authorize-paths enforces export-window boundary', async () => {
    const notesMod = await import('./notes');
    const resolveExportMediaMock = vi.mocked(notesMod.resolveAuthorizedExportNoteMediaPaths);
    const mediaMod = await import('./mediaAccess');
    const authSessionMock = vi.mocked(mediaMod.authorizeMediaFilesForSessionAsync);

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    // 1. AUD-008: clearManagedMediaDir removes <userData>/media files while keeping notes/ & backups/
    const mediaFile = path.join(currentUserDataDir, 'media', 'diet', 'pic.jpg');
    const notesFile = path.join(currentUserDataDir, 'Notes', 'keep.md');
    const backupFile = path.join(currentUserDataDir, 'backups', 'keep.zip');
    fs.mkdirSync(path.dirname(mediaFile), { recursive: true });
    fs.mkdirSync(path.dirname(notesFile), { recursive: true });
    fs.mkdirSync(path.dirname(backupFile), { recursive: true });
    fs.writeFileSync(mediaFile, 'img');
    fs.writeFileSync(notesFile, '# keep');
    fs.writeFileSync(backupFile, 'zip');

    await capturedDbLifecycleHooks.clearManagedMediaDir?.();
    expect(fs.existsSync(mediaFile)).toBe(false);
    expect(fs.existsSync(notesFile)).toBe(true);
    expect(fs.existsSync(backupFile)).toBe(true);

    // LM-053: keepSettings: true revokes only managed media dir grants, false clears all
    const clearAllSessionMock = vi.mocked(mediaMod.clearSessionAuthorizedMediaFiles);
    const clearWithinMock = vi.mocked(mediaMod.clearSessionAuthorizedMediaFilesWithinDir);
    const clearAllGrantsMock = vi.mocked(mediaMod.clearAuthorizedMediaGrants);
    const revokeWithinMock = vi.mocked(mediaMod.revokeAuthorizedMediaGrantsWithinDir);
    clearAllSessionMock.mockClear();
    clearWithinMock.mockClear();
    clearAllGrantsMock.mockClear();
    revokeWithinMock.mockClear();

    await capturedDbLifecycleHooks.clearManagedMediaDir?.({ keepSettings: true });
    expect(clearWithinMock).toHaveBeenCalledWith(path.join(currentUserDataDir, 'media'));
    expect(revokeWithinMock).toHaveBeenCalledWith(
      path.join(currentUserDataDir, 'media-roots.json'),
      path.join(currentUserDataDir, 'media'),
    );
    expect(clearAllSessionMock).not.toHaveBeenCalled();
    expect(clearAllGrantsMock).not.toHaveBeenCalled();

    await capturedDbLifecycleHooks.clearManagedMediaDir?.({ keepSettings: false });
    expect(clearAllSessionMock).toHaveBeenCalledTimes(1);
    expect(clearAllGrantsMock).toHaveBeenCalledTimes(1);

    // 2. AUD-026: auxiliary notes-export=1 window filters media through resolveAuthorizedExportNoteMediaPaths and rejects missing filePath
    const authorizeHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'media:authorize-paths')?.[1] as
      | ((event: { sender: unknown }, paths?: string[]) => Promise<string[]>)
      | undefined;

    const exportNotePath = path.join(currentUserDataDir, 'Notes', 'report.md');
    const allowedPic = path.join(currentUserDataDir, 'Notes', 'assets', 'ok.png');
    const outsidePic = 'C:\\Windows\\secret.png';

    const missingFilePathSender = {
      getURL: () => 'http://localhost:5173/?notes-export=1',
    };
    BrowserWindowMock.fromWebContents.mockReturnValueOnce({ id: 99, webContents: missingFilePathSender });
    await expect(authorizeHandler!({ sender: missingFilePathSender, senderFrame: { parent: null } } as never, [allowedPic])).rejects.toThrow(
      /Unauthorized media authorization export context/,
    );

    const exportSender = {
      getURL: () => `http://localhost:5173/?notes-export=1&filePath=${encodeURIComponent(exportNotePath)}`,
    };
    BrowserWindowMock.fromWebContents.mockReturnValueOnce({ id: 99, webContents: exportSender });
    resolveExportMediaMock.mockReturnValueOnce([allowedPic]);
    authSessionMock.mockClear();

    const authorized = await authorizeHandler!({ sender: exportSender, senderFrame: { parent: null } } as never, [allowedPic, outsidePic]);
    expect(resolveExportMediaMock).toHaveBeenCalledWith(exportNotePath, [allowedPic, outsidePic]);
    expect(authSessionMock).toHaveBeenCalledWith([allowedPic], {
      userDataDir: currentUserDataDir,
      allowSvg: false,
    });
    expect(authorized).toEqual([allowedPic]);

    // 3. AUD-013: writeSafeStorePrefs rolls back first key (ai.webSearch.config) if second key throws
    const mainWin = browserWindowInstances[0]!;
    const exportPkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:export-package')?.[1] as
      | ((event: { sender: unknown }, opts?: unknown) => Promise<{ filePath: string }>)
      | undefined;
    const pickInspectHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:pick-and-inspect')?.[1] as
      | ((event: { sender: unknown }) => Promise<{ valid: boolean }>)
      | undefined;
    const restorePkgHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'backup:restore-package')?.[1] as
      | ((event: { sender: unknown }, payload: { filePath: string }) => Promise<{ ok: boolean }>)
      | undefined;

    const exportDir = path.join(currentUserDataDir, 'exports-aud013');
    fs.mkdirSync(exportDir, { recursive: true });
    mockStoreData.set('ai.webSearch.config', { enabled: true, endpoint: 'https://api.tavily.com/search' });
    mockStoreData.set('focusFloatingWindow.display', {
      layoutPreset: 'bar',
      showTargetName: false,
      width: 320,
      height: 72,
    });
    const backupPkg = await exportPkgHandler!(mainEvent(mainWin), { defaultDir: exportDir });

    // Restore original store values, then fail on the second key inside writeSafeStorePrefs
    mockStoreData.set('ai.webSearch.config', { enabled: false });
    mockStoreData.set('focusFloatingWindow.display', {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
    dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [backupPkg.filePath] });
    expect((await pickInspectHandler!(mainEvent(mainWin))).valid).toBe(true);

    const origSet = mockStoreData.set.bind(mockStoreData);
    let failSecondKey = true;
    const setSpy = vi.spyOn(mockStoreData, 'set').mockImplementation((k: string, v: unknown) => {
      if (failSecondKey && k === 'focusFloatingWindow.display') {
        failSecondKey = false;
        throw new Error('Simulated store write failure on second key');
      }
      return origSet(k, v);
    });
    try {
      await expect(
        restorePkgHandler!(mainEvent(mainWin), { filePath: backupPkg.filePath }),
      ).rejects.toThrow(/Simulated store write failure on second key/);
      expect(mockStoreData.get('ai.webSearch.config')).toEqual({ enabled: false, provider: 'tavily' });
      expect(mockStoreData.get('focusFloatingWindow.display')).toEqual({
        layoutPreset: 'standard',
        showTargetName: true,
        width: 260,
        height: 128,
      });
    } finally {
      setSpy.mockRestore();
    }
  });

  it('FocusLock Batch 1: allows overlay snapshot IPC, blocks start re-entry disarm & native escapes, restores menu/fullscreen, handles fail-open crash/shutdown, CSP, and recovery notice', async () => {
    const { registerAuxiliaryWindowSender } = await import('./ipcSenderGuard');

    // 蓝图体验 3: 预埋未完成恢复草稿，启动后通过 consume-recovery-notice 一次性消费
    mockStoreData.set('focusSession.recoveryDraft', {
      version: 1,
      savedAtMs: Date.now() - 60_000,
      hasActiveSession: true,
      mode: 'pomodoro',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '断电前深度写作' },
      status: 'running',
      startedAtMs: Date.now() - 10 * 60_000,
      startedDate: '2026-12-27',
      startedTime: '17:00',
      elapsedMs: 9 * 60_000,
      cumulativeFocusMs: 9 * 60_000,
      cycle: null,
      segments: [],
    });

    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const mainEv = mainEvent(mainWin);

    // 1. P0-2: 遮罩窗可合法调用 focus-session:get-snapshot 与 app:get-startup-theme-snapshot
    const overlaySender = {
      getURL: () => 'http://localhost:5173/?focusLockOverlay=1&overlayKind=nudge',
      isDestroyed: () => false,
    };
    registerAuxiliaryWindowSender(overlaySender, 'focus-lock-overlay');
    const overlayEv = { sender: overlaySender, senderFrame: { parent: null } };

    const getFocusSnapHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:get-snapshot')?.[1] as
      | ((event: unknown) => unknown)
      | undefined;
    expect(getFocusSnapHandler!(overlayEv)).toBeTruthy();

    const getThemeSnapHandler = ipcMainMock.on.mock.calls.find(([c]) => c === 'app:get-startup-theme-snapshot')?.[1] as
      | ((event: { sender: unknown; senderFrame: { parent: null }; returnValue?: unknown }) => void)
      | undefined;
    const syncThemeEv = { sender: overlaySender, senderFrame: { parent: null }, returnValue: undefined as unknown };
    getThemeSnapHandler!(syncThemeEv);
    expect(syncThemeEv.returnValue).toBeTruthy();

    // 2. 蓝图体验 3: 一次性消费启动恢复提示
    const consumeRecoveryHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-lock:consume-recovery-notice')?.[1] as
      | ((event: unknown) => Promise<{ selectionLabel?: string; focusedMinutes: number } | null>)
      | undefined;
    const notice1 = await consumeRecoveryHandler!(mainEv);
    expect(notice1).toMatchObject({ selectionLabel: '断电前深度写作', focusedMinutes: 9 });
    const notice2 = await consumeRecoveryHandler!(mainEv);
    expect(notice2).toBeNull();

    // 3. P2-2: ?focusLockOverlay=1 最小 CSP（不含 https:/http:/file:）
    const headersListener = sessionHeadersReceivedMock.mock.calls[0]?.[0] as
      | ((details: { resourceType: string; url: string; responseHeaders?: Record<string, string[]> }, cb: (res: { responseHeaders?: Record<string, string[]> }) => void) => void)
      | undefined;
    expect(headersListener).toBeTypeOf('function');
    let overlayCsp = '';
    headersListener!(
      { resourceType: 'mainFrame', url: 'http://localhost:5173/?focusLockOverlay=1', responseHeaders: {} },
      (res) => {
        overlayCsp = res.responseHeaders?.['Content-Security-Policy']?.[0] ?? '';
      },
    );
    expect(overlayCsp).toContain("img-src 'self' data:");
    expect(overlayCsp).not.toContain('https:');
    expect(overlayCsp).not.toContain('lifemanager-file:');

    // 4. P0-4: focus-session:start 校验 lockMode 白名单，且运行中重入传 lockMode='off' 不可撤锁
    const startHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    const getLockSnapHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-lock:get-snapshot')?.[1] as
      | ((event: unknown) => { active: boolean; enforcing: boolean; mode: string })
      | undefined;

    await expect(startHandler!(mainEv, {
      mode: 'pomodoro',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '测试' },
      lockMode: 'invalid-mode',
    })).rejects.toThrow(/锁定模式/);

    menuMock.setApplicationMenu.mockClear();
    await startHandler!(mainEv, {
      mode: 'pomodoro',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '离屏锁屏任务' },
      lockMode: 'offscreen',
    });

    expect(getLockSnapHandler!(mainEv)).toMatchObject({ active: true, enforcing: true, mode: 'offscreen' });
    expect(capturedDbLifecycleHooks.isFocusLockActive?.()).toBe(true);
    expect(menuMock.setApplicationMenu).toHaveBeenCalledWith(null);
    if (process.platform !== 'darwin') {
      expect(mainWin.setFullScreen).toHaveBeenCalledWith(true);
    }

    // 重入 focus-session:start({ lockMode: 'off' }) 绝对不能撤锁
    await startHandler!(mainEv, {
      mode: 'pomodoro',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '绕过尝试' },
      lockMode: 'off',
    });
    expect(getLockSnapHandler!(mainEv)).toMatchObject({ active: true, enforcing: true, mode: 'offscreen' });

    // 5. P0-5 / P1-11: 离屏锁屏期间拦截系统文件弹窗、悬浮窗 show/toggle、toggle-maximize，并在退全屏/最小化时拉回
    const mediaSelectHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'media:select')?.[1] as
      | ((event: unknown, opts: unknown) => Promise<unknown>)
      | undefined;
    const selectDirHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'dialog:select-directory')?.[1] as
      | ((event: unknown, opts?: unknown) => Promise<unknown>)
      | undefined;
    const saveImageHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'dialog:save-image')?.[1] as
      | ((event: unknown, payload: unknown) => Promise<unknown>)
      | undefined;
    BrowserWindowMock.fromWebContents.mockReturnValue(mainWin);
    await expect(mediaSelectHandler!(mainEv, { kind: 'audio', mode: 'files' })).rejects.toThrow(/离屏锁屏/);
    await expect(selectDirHandler!(mainEv, {})).rejects.toThrow(/离屏锁屏/);
    await expect(
      saveImageHandler!(mainEv, { data: 'data:image/png;base64,AA==', fileName: 'a.png' }),
    ).resolves.toMatchObject({
      canceled: true,
      success: false,
      errorCode: 'FOCUS_LOCKED',
      errorMessage: expect.stringMatching(/离屏锁屏/),
    });

    const floatingShowHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:show')?.[1] as
      | ((event: unknown) => Promise<boolean>)
      | undefined;
    const floatingToggleHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-floating:toggle')?.[1] as
      | ((event: unknown) => Promise<boolean>)
      | undefined;
    expect(await floatingShowHandler!(mainEv)).toBe(false);
    expect(await floatingToggleHandler!(mainEv)).toBe(false);

    const toggleMaximizeHandler = ipcMainMock.on.mock.calls.find(([c]) => c === 'window-control:toggle-maximize')?.[1] as
      | ((event: unknown) => void)
      | undefined;
    mainWin.maximize.mockClear();
    mainWin.unmaximize.mockClear();
    toggleMaximizeHandler!(mainEv);
    expect(mainWin.maximize).not.toHaveBeenCalled();
    expect(mainWin.unmaximize).not.toHaveBeenCalled();

    // 模拟意外退出全屏与最小化 -> 立即拉回全屏置顶
    mainWin.isFullScreen.mockReturnValue(false);
    mainWin.setFullScreen.mockClear();
    const leaveFsHandler = mainWin.on.mock.calls.find(([ev]) => ev === 'leave-full-screen')?.[1] as (() => void) | undefined;
    leaveFsHandler?.();
    if (process.platform !== 'darwin') {
      expect(mainWin.setFullScreen).toHaveBeenCalledWith(true);
    }

    mainWin.isMinimized.mockReturnValue(true);
    mainWin.restore.mockClear();
    const minimizeHandler = mainWin.on.mock.calls.find(([ev]) => ev === 'minimize')?.[1] as (() => void) | undefined;
    minimizeHandler?.();
    expect(mainWin.restore).toHaveBeenCalled();
    mainWin.isMinimized.mockReturnValue(false);

    // 6. focus-lock:reveal-main({ openUnlockModal: true }) 发送 focus-lock:open-unlock-modal
    const revealMainHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-lock:reveal-main')?.[1] as
      | ((event: unknown, opts?: unknown) => boolean)
      | undefined;
    mainWin.webContents.send.mockClear();
    expect(revealMainHandler!(overlayEv, { openUnlockModal: true })).toBe(true);
    expect(mainWin.webContents.send).toHaveBeenCalledWith('lifemanager:open-page', 'focus-timer');
    expect(mainWin.webContents.send).toHaveBeenCalledWith('focus-lock:open-unlock-modal');

    // 7. P0-6: render-process-gone 崩溃触发 fail-open 撤锁、恢复应用菜单与 Windows 退全屏
    mainWin.isFullScreen.mockReturnValue(true);
    mainWin.setFullScreen.mockClear();
    menuMock.setApplicationMenu.mockClear();
    const renderGoneHandler = mainWin.webContents.on.mock.calls.find(([ev]) => ev === 'render-process-gone')?.[1] as
      | ((event: unknown, details: { reason: string }) => void)
      | undefined;
    expect(renderGoneHandler).toBeTypeOf('function');
    renderGoneHandler!({}, { reason: 'crashed' });

    expect(getLockSnapHandler!(mainEv).active).toBe(false);
    expect(capturedDbLifecycleHooks.isFocusLockActive?.()).toBe(false);
    expect(menuMock.setApplicationMenu).toHaveBeenCalledWith(fakeAppMenu);
    if (process.platform !== 'darwin') {
      expect(mainWin.setFullScreen).toHaveBeenCalledWith(false);
    }

    // 8. P1-7: 配对码旋转更新 token
    const getPairingHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-lock:get-extension-pairing')?.[1] as
      | ((event: unknown) => { token: string })
      | undefined;
    const rotateHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-lock:rotate-extension-token')?.[1] as
      | ((event: unknown) => { token: string; connected: boolean })
      | undefined;
    const tokenBefore = getPairingHandler!(mainEv).token;
    const rotated = rotateHandler!(mainEv);
    expect(rotated.token).not.toBe(tokenBefore);
    expect(rotated.connected).toBe(false);

    // 9. P0-6: 系统关机 shutdown 释放锁定并让 before-quit 无条件放行
    const armHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-lock:arm')?.[1] as
      | ((event: unknown, mode: string) => { active: boolean })
      | undefined;
    expect(armHandler!(mainEv, 'offscreen').active).toBe(true);

    const shutdownHandler = powerMonitorMock.on.mock.calls.find(([ev]) => ev === 'shutdown')?.[1] as
      | ((event?: { preventDefault?: () => void }) => void)
      | undefined;
    expect(shutdownHandler).toBeTypeOf('function');
    shutdownHandler!({ preventDefault: vi.fn() });
    expect(getLockSnapHandler!(mainEv).active).toBe(false);

    const beforeQuitListener = appMock.on.mock.calls.find(([ev]) => ev === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    const quitEv = { preventDefault: vi.fn() };
    beforeQuitListener!(quitEv);
    // 已安全撤锁，不会因 focusLockCoordinator 触发 trayManager.cancelQuit
    expect(trayManagerInstance.cancelQuit).not.toHaveBeenCalled();
  });

  it('pins userData to <appData>/lifemanager in normal mode and redirects both paths in isolated mode', async () => {
    const { configureAppUserDataPath } = await import('./main');
    const calls: Array<[string, string]> = [];
    const targetApp = {
      getPath: (name: 'appData' | 'userData' | 'documents') => {
        if (name === 'appData') return 'C:\\Users\\demo\\AppData\\Roaming';
        if (name === 'userData') return 'C:\\Users\\demo\\AppData\\Roaming\\青竹';
        return 'C:\\Users\\demo\\Documents';
      },
      setPath: (name: 'userData' | 'documents', value: string) => {
        calls.push([name, value]);
      },
    };

    const pinned = configureAppUserDataPath(targetApp);
    expect(pinned).toBe(path.join('C:\\Users\\demo\\AppData\\Roaming', 'lifemanager'));
    expect(calls).toEqual([
      ['userData', path.join('C:\\Users\\demo\\AppData\\Roaming', 'lifemanager')],
    ]);

    calls.length = 0;
    const isolated = configureAppUserDataPath(targetApp, { isolatedDir: 'C:\\Temp\\iso-lm' });
    expect(isolated).toBe('C:\\Temp\\iso-lm');
    expect(calls).toEqual([
      ['userData', 'C:\\Temp\\iso-lm'],
      ['documents', path.join('C:\\Temp\\iso-lm', 'Documents')],
    ]);
  });

  it('IPC-04, IPC-05 & IPC-12: handles unsigned macOS manual download, classified sanitized update:check errors, media AVIF/path limits, and dialog title validation', async () => {
    vi.doMock('./features', () => ({ UPDATES_ENABLED: true }));
    const originalPlatform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    try {
      const updaterMod = await import('electron-updater');
      vi.mocked(updaterMod.autoUpdater.checkForUpdates).mockRejectedValueOnce(
        new Error('HTTP 403 API rate limit exceeded at C:\\secret\\token.txt'),
      );

      await import('./main');
      await Promise.resolve();
      await Promise.resolve();

      const mainWin = browserWindowInstances[0]!;
      const mainEv = mainEvent(mainWin);

      // Unsigned macOS disables autoDownload/autoInstallOnAppQuit
      expect(updaterMod.autoUpdater.autoDownload).toBe(false);
      expect(updaterMod.autoUpdater.autoInstallOnAppQuit).toBe(false);

      const checkHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'update:check')?.[1] as
        | ((e: unknown) => Promise<{ ok: boolean; errorCode?: string; error?: string; manualDownloadRequired?: boolean }>)
        | undefined;
      const quitHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'update:quit-and-install')?.[1] as
        | ((e: unknown) => Promise<{ ok: boolean; manualDownloadRequired?: boolean; reason?: string; downloadUrl?: string }>)
        | undefined;

      const safeLogMod = await import('./safeMainProcessLogging');
      const rateLimitRes = await checkHandler!(mainEv);
      expect(rateLimitRes.ok).toBe(false);
      expect(rateLimitRes.errorCode).toBe('rate-limit');
      expect(safeLogMod.sanitizeErrorTextForRenderer).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'HTTP 403 API rate limit exceeded at C:\\secret\\token.txt' }),
        expect.any(String),
      );

      vi.mocked(updaterMod.autoUpdater.checkForUpdates).mockResolvedValueOnce({
        updateInfo: { version: '9.9.9' },
      } as never);
      const macUpdateRes = await checkHandler!(mainEv);
      expect(macUpdateRes).toMatchObject({
        ok: true,
        manualDownloadRequired: true,
      });

      const macQuitRes = await quitHandler!(mainEv);
      expect(macQuitRes).toMatchObject({
        ok: false,
        manualDownloadRequired: true,
        reason: 'manualDownloadRequired',
      });
      expect(macQuitRes.downloadUrl).toContain('/releases/latest');

      // IPC-12: media:revoke-grant enforces MAX_MEDIA_PATH_LENGTH
      const revokeHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'media:revoke-grant')?.[1] as
        | ((e: unknown, targetPath: string) => unknown)
        | undefined;
      expect(() => revokeHandler!(mainEv, 'a'.repeat(5000))).toThrow(/无效的媒体授权路径/);

      // IPC-12: dialog:select-directory validates opts.title control chars and length
      const selectDirHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'dialog:select-directory')?.[1] as
        | ((e: unknown, opts?: { title?: string }) => Promise<unknown>)
        | undefined;
      await expect(selectDirHandler!(mainEv, { title: 'bad\ntitle' })).rejects.toThrow(/控制字符/);
      await expect(selectDirHandler!(mainEv, { title: 't'.repeat(121) })).rejects.toThrow(/超出限制/);
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
      vi.doMock('./features', () => ({ UPDATES_ENABLED: false }));
    }
  });

  it('Wave 3A: wires ai:open-export-artifact / ai:reveal-export-artifact whitelist IPC (tamper & focus-lock guards) and external-agent:update-client-policy allowExport', async () => {
    const mainMod = await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const mainWin = browserWindowInstances[0]!;
    const mainEv = mainEvent(mainWin);

    const openArtifactHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'ai:open-export-artifact',
    )?.[1] as ((e: unknown, artifactId: unknown) => Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }>) | undefined;
    const revealArtifactHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'ai:reveal-export-artifact',
    )?.[1] as ((e: unknown, artifactId: unknown) => Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }>) | undefined;
    const updatePolicyHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'external-agent:update-client-policy',
    )?.[1] as ((e: unknown, clientId: unknown, patch: unknown) => { allowExport?: boolean }) | undefined;

    expect(openArtifactHandler).toBeTypeOf('function');
    expect(revealArtifactHandler).toBeTypeOf('function');
    expect(updatePolicyHandler).toBeTypeOf('function');

    // 1. Non-main-window sender rejected
    const foreignEv = { sender: { id: 999999, getURL: () => 'https://evil.example/' } };
    await expect(openArtifactHandler!(foreignEv, 'exp_1')).rejects.toThrow();
    await expect(revealArtifactHandler!(foreignEv, 'exp_1')).rejects.toThrow();

    // 2. Register a real PNG file in export-artifacts-registry.json inside currentUserDataDir
    const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-main-exp-art-'));
    try {
      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      const pngPath = path.join(exportDir, 'daily_2026-12-25.png');
      fs.writeFileSync(pngPath, pngBytes);
      const { createHash } = await import('node:crypto');
      const sha256 = createHash('sha256').update(pngBytes).digest('hex');
      fs.writeFileSync(
        path.join(currentUserDataDir, 'export-artifacts-registry.json'),
        JSON.stringify({
          version: 1,
          entries: [
            {
              artifactId: 'exp_live_main_1',
              filePath: pngPath,
              sha256,
              byteSize: pngBytes.byteLength,
              createdAt: '2026-12-25T19:00:00.000Z',
            },
          ],
        }),
      );

      shellMock.openPath.mockClear();
      shellMock.showItemInFolder.mockClear();

      // 2a. Rejects arbitrary path or invalid id
      const badPathRes = await openArtifactHandler!(mainEv, pngPath);
      expect(badPathRes.ok).toBe(false);
      expect(badPathRes.errorCode).toBe('NOT_FOUND');
      expect(shellMock.openPath).not.toHaveBeenCalled();

      const emptyIdRes = await openArtifactHandler!(mainEv, '');
      expect(emptyIdRes.ok).toBe(false);
      expect(emptyIdRes.errorCode).toBe('INVALID_ARTIFACT_ID');

      // 2b. Opens and reveals verified registered PNG
      const openOk = await openArtifactHandler!(mainEv, 'exp_live_main_1');
      expect(openOk.ok).toBe(true);
      expect(shellMock.openPath).toHaveBeenCalledWith(fs.realpathSync(pngPath));

      const revealOk = await revealArtifactHandler!(mainEv, 'exp_live_main_1');
      expect(revealOk.ok).toBe(true);
      expect(shellMock.showItemInFolder).toHaveBeenCalledWith(fs.realpathSync(pngPath));

      // 2c. Rejects tampered file on disk
      fs.writeFileSync(pngPath, Buffer.concat([pngBytes, Buffer.from([0xde, 0xad])]));
      const tamperedRes = await openArtifactHandler!(mainEv, 'exp_live_main_1');
      expect(tamperedRes.ok).toBe(false);
      expect(['SIZE_MISMATCH', 'HASH_MISMATCH']).toContain(tamperedRes.errorCode);
      expect(shellMock.openPath).toHaveBeenCalledTimes(1);

      // 2d. Blocks under offscreen focus lock via handleExportArtifactIpcAction
      const lockedRes = await mainMod.handleExportArtifactIpcAction({
        action: 'open',
        artifactId: 'exp_live_main_1',
        checkFocusLockAllowed: () => ({ allowed: false, reason: '离屏锁屏期间禁止打开外部文件' }),
        registry: { verifyFileMatchesArtifact: vi.fn() },
        getUserDataDir: () => currentUserDataDir,
        openPath: shellMock.openPath,
        showItemInFolder: shellMock.showItemInFolder,
      });
      expect(lockedRes.ok).toBe(false);
      expect(lockedRes.errorCode).toBe('FOCUS_LOCKED');
    } finally {
      fs.rmSync(exportDir, { recursive: true, force: true });
    }

    // 3. external-agent:update-client-policy validates & persists allowExport
    const enabledPolicy = updatePolicyHandler!(mainEv, 'claude', { allowExport: true });
    expect(enabledPolicy.allowExport).toBe(true);
    const disabledPolicy = updatePolicyHandler!(mainEv, 'claude', { allowExport: false });
    expect(disabledPolicy.allowExport).toBe(false);
    expect(() => updatePolicyHandler!(mainEv, 'claude', { allowExport: 'yes' })).toThrow(/allowExport/);
  });

  it('RW-08 / RW-10 / RW-11 / RW-12: validates dirty state & config generation before issuing tokens and rejects deferred write on destructive DB change', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    const discoveryPath = path.join(currentUserDataDir, 'bridge-discovery.json');
    await vi.waitFor(() => {
      expect(fs.existsSync(discoveryPath)).toBe(true);
    });
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf-8')) as {
      port: number;
      token: string;
    };

    const mainEv = mainEvent();
    const reportDirtyHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'external-agent:report-dirty-state',
    )?.[1] as ((e: unknown, report: unknown) => void) | undefined;
    const genConfigHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'external-agent:generate-client-config',
    )?.[1] as ((e: unknown, opts: Record<string, unknown>) => { content: string }) | undefined;
    const updatePolicyHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'external-agent:update-client-policy',
    )?.[1] as ((e: unknown, clientId: string, patch: Record<string, unknown>) => { allowedGroups?: string[] }) | undefined;
    const getLeaseHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'external-agent:get-lease-state',
    )?.[1] as ((e: unknown) => { mode: string; dirtySourceIds?: string[] }) | undefined;
    const getStatusHandler = ipcMainMock.handle.mock.calls.find(
      ([c]) => c === 'external-agent:get-status',
    )?.[1] as ((e: unknown) => Promise<{ running: boolean; port: number | null }>) | undefined;

    expect(reportDirtyHandler).toBeTypeOf('function');
    expect(genConfigHandler).toBeTypeOf('function');
    expect(updatePolicyHandler).toBeTypeOf('function');
    expect(getLeaseHandler).toBeTypeOf('function');
    expect(getStatusHandler).toBeTypeOf('function');

    // RW-12: running is true only when bridge port is a number
    expect(await getStatusHandler!(mainEv)).toMatchObject({ running: true, port: discovery.port });

    // RW-11: report-dirty-state validates shape and filters/caps dirtySourceIds
    expect(() => reportDirtyHandler!(mainEv, null)).toThrow(/脏状态上报参数无效/);
    expect(() => reportDirtyHandler!(mainEv, { isDirty: 'yes', dirtySourceIds: [] })).toThrow(/isDirty/);
    expect(() => reportDirtyHandler!(mainEv, { isDirty: true, dirtySourceIds: 'bad' })).toThrow(/dirtySourceIds/);
    const oversizedIds = [
      'valid-1',
      123,
      'x'.repeat(129),
      ...Array.from({ length: 70 }, (_, idx) => `src-${idx}`),
    ];
    reportDirtyHandler!(mainEv, { isDirty: true, dirtySourceIds: oversizedIds });
    const leaseAfterDirty = getLeaseHandler!(mainEv);
    expect(leaseAfterDirty.dirtySourceIds).toHaveLength(64);
    expect(leaseAfterDirty.dirtySourceIds?.[0]).toBe('valid-1');
    expect(leaseAfterDirty.dirtySourceIds?.every((id) => typeof id === 'string' && id.length <= 128)).toBe(true);
    reportDirtyHandler!(mainEv, { isDirty: false, dirtySourceIds: [] });

    // RW-10: generate-client-config validates bridgeUrl BEFORE issuing token and intersects allowedGroups
    updatePolicyHandler!(mainEv, 'codex', { allowedGroups: ['notes', 'core'] });
    const storedBeforeBad = mockStoreData.get('externalAgentClientPolicies');
    expect(() =>
      genConfigHandler!(mainEv, {
        clientId: 'codex',
        transport: 'http',
        bridgeUrl: 'https://evil.example/mcp',
      }),
    ).toThrow(/回环地址/);
    expect(mockStoreData.get('externalAgentClientPolicies')).toEqual(storedBeforeBad);

    expect(() =>
      genConfigHandler!(mainEv, {
        clientId: 'codex',
        transport: 'http',
        group: 'focus',
      }),
    ).toThrow(/无交集/);

    const validNarrowed = genConfigHandler!(mainEv, {
      clientId: 'codex',
      transport: 'http',
      group: 'notes',
    });
    expect(validNarrowed.content).toContain('group=notes');
    const tokenMatch = validNarrowed.content.match(/Bearer\s+([^\s"',]+)/);
    expect(tokenMatch?.[1]).toBeTruthy();
    // Token issued for narrowed group 'notes' must still be valid for notes.read, rejected for focus
    const allowedNotesRes = await fetch(`http://127.0.0.1:${discovery.port}/v1/tools/call`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenMatch![1]}`,
        'X-LM-Client-Id': 'codex',
      },
      body: JSON.stringify({ toolName: 'settings.get_public', args: {} }),
    });
    expect(allowedNotesRes.status).toBe(403);

    // RW-08: prepareForDestructiveChange rejects deferred_focus_active lease state
    const startHandler = ipcMainMock.handle.mock.calls.find(([c]) => c === 'focus-session:start')?.[1] as
      | ((_e: unknown, input: unknown) => Promise<unknown>)
      | undefined;
    await startHandler?.(mainEv, {
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '毁灭性变更测试' },
      soundsEnabled: false,
    });
    mockStoreData.set('externalFocusDeferralPolicy', 'confirm');
    const beginDeferred = await fetch(`http://127.0.0.1:${discovery.port}/v1/batch/begin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        'Content-Type': 'application/json',
        'X-Lifemanager-Client': 'antigravity',
      },
      body: JSON.stringify({ summary: '触发延后确认' }),
    });
    expect(beginDeferred.status).toBe(409);
    expect(getLeaseHandler!(mainEv).mode).toBe('deferred_focus_active');

    await capturedDbLifecycleHooks.prepareForDestructiveChange?.();
    expect(getLeaseHandler!(mainEv).mode).toBe('idle');

    // Clean up bridge server
    const beforeQuitListener = appMock.on.mock.calls.find(([eventName]) => eventName === 'before-quit')?.[1] as
      | ((event: { preventDefault: () => void }) => void)
      | undefined;
    beforeQuitListener?.({ preventDefault: vi.fn() });
  });
});
