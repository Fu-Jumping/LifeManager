// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const browserWindowInstances: BrowserWindowMock[] = [];
let capturedSecondInstanceHandler: (() => void) | null = null;

const trayManagerInstance = {
  attachWindow: vi.fn(),
  handleWindowClose: vi.fn(async () => {}),
  showMainWindow: vi.fn(() => {
    const win = browserWindowInstances[0];
    if (!win) return;
    if (win.isMinimized()) {
      win.restore();
    }
    if (!win.isVisible()) {
      win.show();
    }
    win.focus();
  }),
  markQuitting: vi.fn(),
  dispose: vi.fn(),
};

const createTrayManagerMock = vi.fn(() => trayManagerInstance);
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
  isPackaged: false,
};

const ipcMainMock = {
  on: vi.fn(),
  handle: vi.fn(),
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

class BrowserWindowMock {
  static getAllWindows = vi.fn(() => browserWindowInstances);
  static fromWebContents = vi.fn();

  id = browserWindowInstances.length + 1;
  webContents = {
    send: vi.fn(),
    setZoomFactor: vi.fn(),
    setZoomLevel: vi.fn(),
    getZoomFactor: vi.fn(() => 1),
    on: vi.fn(),
    openDevTools: vi.fn(),
  };
  on = vi.fn();
  loadURL = vi.fn(async () => {});
  loadFile = vi.fn(async () => {});
  setMenuBarVisibility = vi.fn();
  isDestroyed = vi.fn(() => false);
  isMinimized = vi.fn(() => false);
  isFullScreen = vi.fn(() => false);
  setFullScreen = vi.fn((enabled: boolean) => {
    this.isFullScreen.mockReturnValue(enabled);
  });
  restore = vi.fn();
  isVisible = vi.fn(() => true);
  show = vi.fn();
  focus = vi.fn();

  constructor(public options: Record<string, unknown>) {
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
    dialog: dialogMock,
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

vi.mock('./authSession', () => ({
  setupAuthSession: vi.fn(async () => {}),
}));

vi.mock('./ai/secretStore', () => ({
  setupAiSecretStore: vi.fn(),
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

vi.mock('./db', () => ({
  getMainDB: vi.fn(() => ({
    data: {
      settings: {
        general: {},
        interface: {},
      },
    },
    write: vi.fn(async () => {}),
  })),
  setupDB: vi.fn(async () => {}),
}));

vi.mock('./syncState', () => ({
  setupSyncState: vi.fn(async () => {}),
}));

vi.mock('./journalLibrary', () => ({
  setupJournalLibraryHandlers: vi.fn(),
}));

vi.mock('./notes', () => ({
  setupNotesHandlers: vi.fn(),
}));

vi.mock('./features', () => ({
  UPDATES_ENABLED: false,
}));

vi.mock('./zoom', () => ({
  getZoomAction: vi.fn(() => null),
  nextZoomFactor: vi.fn((_current: number) => 1),
}));

vi.mock('./notifications', () => ({
  createNotificationManager: vi.fn(() => ({
    startDailySummaryScheduler: vi.fn(),
    syncFocusReminderState: vi.fn(),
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
      frame: false,
      titleBarStyle: 'hidden',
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
});
