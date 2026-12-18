// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const browserWindowInstances: BrowserWindowMock[] = [];
let capturedSecondInstanceHandler: (() => void) | null = null;
let capturedTrayRestoreMainWindow: (() => void) | null = null;

const trayManagerInstance = {
  attachWindow: vi.fn(),
  handleWindowClose: vi.fn(async () => {}),
  showMainWindow: vi.fn(() => {
    return capturedTrayRestoreMainWindow?.();
  }),
  markQuitting: vi.fn(),
  cancelQuit: vi.fn(),
  dispose: vi.fn(),
};

const createTrayManagerMock = vi.fn((options: { restoreMainWindow?: () => void }) => {
  capturedTrayRestoreMainWindow = options.restoreMainWindow ?? null;
  return trayManagerInstance;
});
const registerSingleInstanceGuardMock = vi.fn((_app: unknown, restoreMainWindow: () => void) => {
  capturedSecondInstanceHandler = restoreMainWindow;
  return true;
});

const appMock = {
  whenReady: vi.fn(() => Promise.resolve()),
  on: vi.fn(),
  quit: vi.fn(),
  setAppUserModelId: vi.fn(),
  requestSingleInstanceLock: vi.fn(() => true),
  getPath: vi.fn((name: string) => {
    if (name === 'userData') return 'C:\\UserData';
    return 'C:\\Documents';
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
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn(),
};

const nativeImageMock = {
  createThumbnailFromPath: vi.fn(),
  createFromPath: vi.fn(() => ({
    isEmpty: () => false,
    getSize: () => ({ width: 100, height: 100 }),
    resize: () => ({ toJPEG: () => Buffer.from('jpeg') }),
  })),
};

const screenMock = {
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
};

class BrowserWindowMock {
  static getAllWindows = vi.fn(() => browserWindowInstances);
  static fromWebContents = vi.fn();

  id = browserWindowInstances.length + 1;
  webContents = {
    send: vi.fn(),
    setZoomFactor: vi.fn(),
    setZoomLevel: vi.fn(),
    getZoomFactor: vi.fn(() => 1),
    getURL: vi.fn(() => 'http://localhost:5173/?focusFloating=1'),
    on: vi.fn(),
    once: vi.fn(),
    openDevTools: vi.fn(),
  };
  on = vi.fn();
  once = vi.fn();
  loadURL = vi.fn(async () => {});
  loadFile = vi.fn(async () => {});
  setMenuBarVisibility = vi.fn();
  isDestroyed = vi.fn(() => false);
  isMinimized = vi.fn(() => false);
  isFullScreen = vi.fn(() => false);
  setFullScreen = vi.fn((enabled: boolean) => {
    this.isFullScreen.mockReturnValue(enabled);
  });
  setAlwaysOnTop = vi.fn();
  setSkipTaskbar = vi.fn();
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

vi.mock('electron', () => {
  const electronMock = {
    app: appMock,
    BrowserWindow: BrowserWindowMock,
    ipcMain: ipcMainMock,
    protocol: protocolMock,
    nativeImage: nativeImageMock,
    nativeTheme: {
      shouldUseDarkColors: false,
    },
    dialog: dialogMock,
    screen: screenMock,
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
    checkForUpdatesAndNotify: vi.fn(),
    checkForUpdates: vi.fn(),
    quitAndInstall: vi.fn(),
  },
}));

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
  },
}));

vi.mock('./ai/secretStore', () => ({
  setupAiSecretStore: vi.fn(),
}));

const {
  setupAIStreamBridgeMock,
  setupAIWebSearchMock,
  setupAIAgentMock,
  setupAIMemoryMock,
} = vi.hoisted(() => ({
  setupAIStreamBridgeMock: vi.fn(),
  setupAIWebSearchMock: vi.fn(),
  setupAIAgentMock: vi.fn(),
  setupAIMemoryMock: vi.fn(),
}));

vi.mock('./ai/streamBridge', () => ({
  setupAIStreamBridge: setupAIStreamBridgeMock,
}));

vi.mock('./ai/webSearch', () => ({
  setupAIWebSearch: setupAIWebSearchMock,
}));

vi.mock('./ai/coach', () => ({
  setupAICoach: vi.fn(),
}));

vi.mock('./ai/modelDiscovery', () => ({
  setupAIModelDiscovery: vi.fn(),
}));

vi.mock('./ai/parseInput', () => ({
  setupAIInputParsing: vi.fn(),
}));

vi.mock('./ai/providerValidation', () => ({
  setupAIProviderValidation: vi.fn(),
}));

vi.mock('./ai/agentIpc', () => ({
  setupAIAgent: setupAIAgentMock,
}));

vi.mock('./ai/memoryIpc', () => ({
  setupAIMemory: setupAIMemoryMock,
}));

vi.mock('./db', () => ({
  getMainDB: vi.fn(() => ({
    data: {
      journals: {},
      settings: {
        general: {},
        interface: {},
      },
    },
    write: vi.fn(async () => {}),
  })),
  getMainSqliteDatabase: vi.fn(() => null),
  normalizeImportedDBSnapshot: vi.fn((raw: unknown) => raw),
  replaceAllDBData: vi.fn(async (_db: unknown, snapshot: unknown) => snapshot),
  setupDB: vi.fn(async () => {}),
  swapMainSqliteFile: vi.fn(async () => {}),
  updateMainDBUiZoomFactor: vi.fn(async () => null),
}));

vi.mock('./journalLibrary', () => ({
  getJournalRoot: vi.fn(() => 'C:\\Documents\\LifeManager\\Journals'),
  reconcileJournalLibraryMirror: vi.fn(async () => ({ removedFiles: 0, writtenFiles: 0 })),
  setupJournalLibraryHandlers: vi.fn(),
}));

vi.mock('./notes', () => ({
  getNotesRoot: vi.fn(() => 'C:\\Documents\\LifeManager\\Notes'),
  isMarkdownFileName: vi.fn((name: string) => name.toLowerCase().endsWith('.md')),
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

vi.mock('./notifications', () => ({
  createNotificationManager: vi.fn(() => ({
    startDailySummaryScheduler: vi.fn(),
    syncFocusReminderState: vi.fn(),
    syncFocusSessionSnapshot: vi.fn(),
    dispose: vi.fn(),
  })),
}));

vi.mock('./trayManager', () => ({
  createTrayManager: createTrayManagerMock,
}));

vi.mock('./safeMainProcessLogging', () => ({
  installSafeMainProcessLogging: vi.fn(),
}));

vi.mock('./singleInstance', () => ({
  registerSingleInstanceGuard: registerSingleInstanceGuardMock,
}));

vi.mock('../src/shared/startupTheme', () => ({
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
}));

vi.mock('./mediaAccess', () => ({
  addAuthorizedMediaRoots: vi.fn(() => []),
  clampThumbnailSize: vi.fn((size: number) => size),
  collectAuthorizedMediaRoots: vi.fn(() => []),
  createMediaThumbnailCacheKey: vi.fn(() => 'thumb-key'),
  getFixedMediaRoots: vi.fn(() => []),
  isPathAllowedByRoots: vi.fn(() => true),
  listMediaFilesRecursive: vi.fn(async () => []),
  isTrustedMediaSender: vi.fn(() => true),
  MEDIA_THUMBNAIL_FAILURE_TTL_MS: 1000,
  readAuthorizedMediaRoots: vi.fn(() => []),
  resolveLifemanagerRequestPath: vi.fn(() => 'C:\\file.png'),
}));

vi.mock('./saveImage', () => ({
  saveImageToDefaultPath: vi.fn(),
  writeBase64ImageFile: vi.fn(),
}));

describe('main window bootstrap', () => {
  beforeEach(() => {
    browserWindowInstances.length = 0;
    vi.clearAllMocks();
    vi.resetModules();
    capturedSecondInstanceHandler = null;
    capturedTrayRestoreMainWindow = null;
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
  });

  it('creates the main window with global minimum size constraints', async () => {
    await import('./main');
    await Promise.resolve();
    await Promise.resolve();

    expect(browserWindowInstances).toHaveLength(1);
    expect(browserWindowInstances[0]?.options).toEqual(expect.objectContaining({
      width: 1200,
      height: 800,
      minWidth: 1180,
      minHeight: 860,
      show: false,
      hasShadow: true,
      roundedCorners: true,
      thickFrame: true,
      frame: false,
      titleBarStyle: 'hidden',
    }));
    expect(browserWindowInstances[0]?.options).not.toHaveProperty('transparent', true);
    expect(browserWindowInstances[0]?.options).not.toHaveProperty('backgroundMaterial', 'acrylic');
  });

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
      | ((event: { returnValue: unknown }) => void)
      | undefined;
    const event = { returnValue: undefined } as { returnValue: unknown };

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

    const firstWindow = browserWindowInstances[0];
    const closedListener = firstWindow?.on.mock.calls.find(([eventName]) => eventName === 'closed')?.[1] as
      | (() => void)
      | undefined;
    closedListener?.();

    const revealHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:reveal-main')?.[1] as
      | (() => boolean)
      | undefined;
    revealHandler?.();

    const recreated = browserWindowInstances[1];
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
      | ((event: { sender: unknown }, enabled: boolean) => boolean)
      | undefined;

    expect(handler).toBeTruthy();

    const enterResult = handler?.({ sender: win?.webContents }, true);
    expect(win?.setFullScreen).toHaveBeenCalledWith(true);
    expect(enterResult).toBe(true);

    const exitResult = handler?.({ sender: win?.webContents }, false);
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
      | (() => unknown)
      | undefined;
    const updateDisplaySettingsHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'focus-floating:update-display-settings',
    )?.[1] as
      | ((_event: unknown, patch: unknown) => unknown)
      | undefined;

    expect(getDisplaySettingsHandler?.()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
    expect(updateDisplaySettingsHandler?.({}, {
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
    expect(getDisplaySettingsHandler?.()).toEqual({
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
      | (() => Promise<unknown>)
      | undefined;
    const getDebugSnapshotHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'focus-floating:get-debug-snapshot',
    )?.[1] as
      | (() => unknown)
      | undefined;
    const updateDisplaySettingsHandler = ipcMainMock.handle.mock.calls.find(
      ([channel]) => channel === 'focus-floating:update-display-settings',
    )?.[1] as
      | ((_event: unknown, patch: unknown) => unknown)
      | undefined;

    await showFloatingHandler?.();
    updateDisplaySettingsHandler?.({}, { width: 220, height: 72 });

    expect(getDebugSnapshotHandler?.()).toEqual({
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
      | (() => Promise<unknown>)
      | undefined;
    const moveByDeltaHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:move-by-delta')?.[1] as
      | ((_event: unknown, delta: unknown) => unknown)
      | undefined;

    await showFloatingHandler?.();
    const floating = browserWindowInstances[1];
    floating?.webContents.send.mockClear();

    expect(moveByDeltaHandler).toBeTruthy();
    const moved = moveByDeltaHandler?.({}, { deltaX: 30, deltaY: 20 });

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
      | (() => Promise<unknown>)
      | undefined;
    const resizeByDeltaHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:resize-by-delta')?.[1] as
      | ((_event: unknown, delta: unknown) => unknown)
      | undefined;

    await showFloatingHandler?.();
    const main = browserWindowInstances[0];
    const floating = browserWindowInstances[1];
    if (floating) {
      floating.bounds = { x: 100, y: 100, width: 260, height: 128 };
      floating.webContents.send.mockClear();
    }
    main?.webContents.send.mockClear();

    expect(resizeByDeltaHandler).toBeTruthy();
    const resized = resizeByDeltaHandler?.({}, { edge: 'se', deltaX: 60, deltaY: 52 });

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

    await startHandler?.({}, {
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

    const snapshot = setIdlePreviewHandler?.({}, {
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

    await startHandler?.({}, {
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
      | (() => Promise<unknown>)
      | undefined;

    await showFloatingHandler?.();
    const floating = browserWindowInstances[1];

    await startHandler?.({}, {
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });
    await stopHandler?.({}, { save: false, completed: true });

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
      | (() => Promise<unknown>)
      | undefined;

    await showFloatingHandler?.();
    const floating = browserWindowInstances[1];

    await startHandler?.({}, {
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });
    await stopHandler?.({}, { save: false, completed: true });

    expect(main?.webContents.send).not.toHaveBeenCalledWith('focus-session:completed', expect.anything());
    expect(floating?.webContents.send).toHaveBeenCalledWith('focus-session:completed', expect.objectContaining({
      status: 'completed',
      lastEvent: 'completed',
    }));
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
      | (() => Promise<unknown>)
      | undefined;
    const hideFloatingHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'focus-floating:hide')?.[1] as
      | (() => unknown)
      | undefined;

    await showFloatingHandler?.();
    const floating = browserWindowInstances[1];
    floating?.isVisible.mockReturnValue(false);
    hideFloatingHandler?.();

    await startHandler?.({}, {
      mode: 'custom',
      customMinutes: 1,
      initialTimeSeconds: 60,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    });
    await stopHandler?.({}, { save: false, completed: true });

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

    await startHandler?.({}, {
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

    await startHandler?.({}, {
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

    await startHandler?.({}, {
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
    } as ReturnType<typeof dbMod.getMainDB>);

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
      const event = { returnValue: undefined } as { returnValue: unknown };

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
      | (() => number)
      | undefined;
    const setZoomHandler = ipcMainMock.handle.mock.calls.find(([channel]) => channel === 'app:set-zoom-factor')?.[1] as
      | ((event: unknown, factor: number, options?: { silent?: boolean }) => Promise<number>)
      | undefined;

    expect(getZoomHandler?.()).toBe(1.1);

    const result = await setZoomHandler?.({}, 1.2, { silent: true });
    expect(result).toBe(1.2);
    expect(main?.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.2);
    expect(main?.webContents.send).toHaveBeenCalledWith('lifemanager:zoom-changed', {
      factor: 1.2,
      percent: 120,
      silent: true,
    });
    expect(updateZoomMock).toHaveBeenCalledWith(1.2);
  });
});
