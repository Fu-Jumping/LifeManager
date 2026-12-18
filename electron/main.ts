// electron/main.ts
import * as electron from 'electron';
import type { BrowserWindow as ElectronBrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';
import path from 'path';
import { fileURLToPath } from 'url';
import { setupAiSecretStore } from './ai/secretStore';
import { setupAIRunCancellation } from './ai/runCancellation';
import { setupAIStreamBridge } from './ai/streamBridge';
import { setupAIWebSearch } from './ai/webSearch';
import { setupAICoach } from './ai/coach';
import { setupAIFreeformChat } from './ai/freeformChat';
import { setupAIRecallAnswer } from './ai/recallAnswer';
import { setupAIReflection } from './ai/reflection';
import { setupAIAgent } from './ai/agentIpc';
import { setupAIMemory } from './ai/memoryIpc';
import { setupAIModelDiscovery } from './ai/modelDiscovery';
import { setupAIInputParsing } from './ai/parseInput';
import { setupAIProviderValidation } from './ai/providerValidation';
import { createBackupService } from './backup/backupService';
import {
  getMainDB,
  getMainSqliteDatabase,
  normalizeImportedDBSnapshot,
  replaceAllDBData,
  setupDB,
  swapMainSqliteFile,
  updateMainDBUiZoomFactor,
} from './db';
import {
  getJournalRoot,
  reconcileJournalLibraryMirror,
  setupJournalLibraryHandlers,
} from './journalLibrary';
import {
  getNotesRoot,
  isMarkdownFileName,
  setupNotesHandlers,
} from './notes';
import {
  createFtsIndexRepository,
  type FtsNoteIndexInput,
} from './storage/ftsIndexRepository';
import { FOCUS_FLOATING_WINDOW_DISPLAY_KEY } from './focusFloatingWindow';
import type { BackupRendererPrefs, BackupSafeStorePrefs } from '../src/types/backup';
import { UPDATES_ENABLED } from './features';
import {
  DEFAULT_ZOOM_FACTOR,
  MAX_ZOOM_FACTOR,
  MIN_ZOOM_FACTOR,
  getZoomAction,
  nextZoomFactor,
  normalizeZoomFactor,
} from './zoom';
import fs from 'fs';
import Store from 'electron-store';
import { Readable } from 'stream';
import {
  addAuthorizedMediaRoots,
  clampThumbnailSize,
  collectAuthorizedMediaRoots,
  createMediaThumbnailCacheKey,
  getFixedMediaRoots,
  isPathAllowedByRoots,
  listMediaFilesRecursive,
  isTrustedMediaSender,
  MEDIA_THUMBNAIL_FAILURE_TTL_MS,
  readAuthorizedMediaRoots,
  resolveLifemanagerRequestPath,
} from './mediaAccess';
import {
  MAX_SAVE_IMAGE_BASE64_LENGTH,
  normalizeSavedImageExtension,
  saveImageToDefaultPath,
  writeBase64ImageFile,
} from './saveImage';
import { createNotificationManager, type FocusReminderStatePayload } from './notifications';
import { createTrayManager, type CloseAction } from './trayManager';
import { installSafeMainProcessLogging } from './safeMainProcessLogging';
import { registerSingleInstanceGuard } from './singleInstance';
import {
  createFocusSessionRuntime,
  type FocusSessionIdlePreviewInput,
  type FocusSessionRuntime,
} from './focusSessionRuntime';
import { createMainProcessFocusSessionCommands } from './focusSessionCommandAdapter';
import {
  createFocusFloatingWindowManager,
  type FocusFloatingWindowManager,
} from './focusFloatingWindow';
import { DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS } from '../src/focus-floating/focusFloatingDisplaySettings';
import { resolveStartupAppearance } from '../src/shared/startupTheme';
import type { StartupSnapshot, StartupThemeSnapshot } from '../src/types';
import type {
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../src/shared/focusSessionTypes';
import type {
  FocusFloatingDisplaySettings,
  FocusFloatingWindowDelta,
  FocusFloatingWindowResizeDelta,
} from '../src/types';

const { app, BrowserWindow, ipcMain, protocol, nativeImage, dialog, screen } = electron;

// 隔离验收/自动化场景：在 app ready 之前把 userData 与 documents 重定向到临时目录。
// 未设置 LM_USER_DATA_DIR 时保持正式路径；正式启动不受影响。
const isolatedUserDataDir = process.env.LM_USER_DATA_DIR?.trim();
if (isolatedUserDataDir) {
  app.setPath('userData', isolatedUserDataDir);
  app.setPath('documents', path.join(isolatedUserDataDir, 'Documents'));
}

installSafeMainProcessLogging();

const isMainStartupTraceEnabled = process.env.LM_STARTUP_TRACE === '1';
const markMainStartupTrace = (mark: string, detail?: string) => {
  if (!isMainStartupTraceEnabled) return;

  const timestamp = performance.now();
  console.log(`[startup-trace] ${mark}`, Math.round(timestamp * 10) / 10, detail ?? '');
  try {
    performance.mark(mark);
  } catch {
    // Performance marks are best-effort telemetry only.
  }
};

const store = new Store({ projectName: 'lifemanager' });
const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (UPDATES_ENABLED) {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
}

let windowIpcRegistered = false;
let focusIpcRegistered = false;
let backupIpcRegistered = false;
let mainWindow: ElectronBrowserWindow | null = null;
let notificationManager: ReturnType<typeof createNotificationManager> | null = null;
let trayManager: ReturnType<typeof createTrayManager> | null = null;
let focusSessionRuntime: FocusSessionRuntime | null = null;
let focusFloatingWindowManager: FocusFloatingWindowManager | null = null;
let focusQuitConfirmInFlight = false;
let focusQuitConfirmed = false;
let lastFocusCompletionNotificationKey: string | null = null;
const pendingThumbnailBuffers = new Map<string, Promise<Buffer | null>>();

type RestoreMainWindowResult = {
  window: ElectronBrowserWindow | null;
  recreated: boolean;
};

const restoreMainWindow = (): RestoreMainWindowResult => {
  let wasRecreated = false;

  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow();
    wasRecreated = true;
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    return { window: null, recreated: wasRecreated };
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (wasRecreated || !mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
  return { window: mainWindow, recreated: wasRecreated };
};

const revealMainWindow = (): RestoreMainWindowResult => {
  if (trayManager) {
    const result = trayManager.showMainWindow() as RestoreMainWindowResult | undefined;
    return result ?? restoreMainWindow();
  }

  return restoreMainWindow();
};

type NotificationTargetPage = 'daily-summary' | 'focus-timer';

const revealPageInMainWindow = (page: NotificationTargetPage) => {
  const { window: targetWindow, recreated } = revealMainWindow();
  if (!targetWindow || targetWindow.isDestroyed()) return;

  const openPage = () => {
    if (!targetWindow.isDestroyed()) {
      targetWindow.webContents.send('lifemanager:open-page', page);
    }
  };

  if (recreated) {
    targetWindow.webContents.once('did-finish-load', openPage);
    return;
  }

  openPage();
};

const revealFocusTimerInMainWindow = () => {
  revealPageInMainWindow('focus-timer');
};

const getAppIconPath = () => (
  app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.join(__dirname, '..', 'build', 'icon.ico')
);

const createJpegThumbnailBuffer = async (filePath: string, thumbSize: number) => {
  if ((process.platform === 'win32' || process.platform === 'darwin') && typeof nativeImage.createThumbnailFromPath === 'function') {
    try {
      const thumbnail = await nativeImage.createThumbnailFromPath(filePath, { width: thumbSize, height: thumbSize });
      if (!thumbnail.isEmpty()) {
        return thumbnail.toJPEG(75);
      }
    } catch {
      // Fall back to the legacy synchronous path only on thumbnail API failure.
    }
  }

  try {
    const image = nativeImage.createFromPath(filePath);
    if (image.isEmpty()) {
      return null;
    }

    const size = image.getSize();
    const scale = Math.min(thumbSize / size.width, thumbSize / size.height, 1);
    const resized = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: 'good',
    });
    return resized.toJPEG(75);
  } catch {
    return null;
  }
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lifemanager-file',
    privileges: {
      standard: true,
      secure: true,
      corsEnabled: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

function registerWindowIpc () {
  if (windowIpcRegistered) return;
  windowIpcRegistered = true;

  ipcMain.on('window-control:minimize', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    window?.minimize();
  });

  ipcMain.on('window-control:toggle-maximize', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window?.isMaximized()) {
      window.unmaximize();
    } else {
      window?.maximize();
    }
  });

  ipcMain.on('window-control:close', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    window?.close();
  });

  ipcMain.handle('window-control:set-fullscreen', (event, enabled?: boolean) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) {
      return false;
    }

    const nextFullscreen = enabled === true;
    window.setFullScreen(nextFullscreen);
    focusFloatingWindowManager?.setMainFullscreen(nextFullscreen);
    return window.isFullScreen();
  });
}

const broadcastFocusSessionSnapshot = (snapshot: FocusSessionSnapshot) => {
  const targets = [
    mainWindow,
    focusFloatingWindowManager?.getWindow() ?? null,
  ];
  const sentWindowIds = new Set<number>();

  targets.forEach((targetWindow) => {
    if (!targetWindow || targetWindow.isDestroyed() || sentWindowIds.has(targetWindow.id)) {
      return;
    }

    sentWindowIds.add(targetWindow.id);
    targetWindow.webContents.send('focus-session:snapshot', snapshot);
  });

  notificationManager?.syncFocusSessionSnapshot(snapshot);
  notifyFocusSessionCompleted(snapshot);
};

const getFocusCompletionNotificationTarget = (): ElectronBrowserWindow | null => {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    return mainWindow;
  }

  const floatingWindow = focusFloatingWindowManager?.getWindow() ?? null;
  if (floatingWindow && !floatingWindow.isDestroyed() && floatingWindow.isVisible()) {
    return floatingWindow;
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow;
  }

  return null;
};

const notifyFocusSessionCompleted = (snapshot: FocusSessionSnapshot) => {
  if (snapshot.status !== 'completed' || snapshot.lastEvent !== 'completed') return;

  const eventKey = `${snapshot.startedAtMs ?? 'unknown'}:${snapshot.completedAtMs ?? 'completed'}`;
  if (lastFocusCompletionNotificationKey === eventKey) return;
  lastFocusCompletionNotificationKey = eventKey;

  const targetWindow = getFocusCompletionNotificationTarget();
  if (!targetWindow || targetWindow.isDestroyed()) return;

  targetWindow.webContents.send('focus-session:completed', snapshot);
};

const broadcastFocusFloatingDisplaySettings = (
  settings: FocusFloatingDisplaySettings,
) => {
  const targets = [
    mainWindow,
    focusFloatingWindowManager?.getWindow() ?? null,
  ];
  const sentWindowIds = new Set<number>();

  targets.forEach((targetWindow) => {
    if (!targetWindow || targetWindow.isDestroyed() || sentWindowIds.has(targetWindow.id)) {
      return;
    }

    sentWindowIds.add(targetWindow.id);
    targetWindow.webContents.send('focus-floating:display-settings', settings);
  });
};

const loadRendererWindowUrl = async (
  targetWindow: ElectronBrowserWindow,
  params: Record<string, string>,
) => {
  if (process.env.VITE_DEV_SERVER_URL) {
    const url = new URL(process.env.VITE_DEV_SERVER_URL);
    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });
    await targetWindow.loadURL(url.toString());
    return;
  }

  await targetWindow.loadFile('dist/index.html', { query: params });
};

const setupFocusSessionRuntime = () => {
  const focusCommands = createMainProcessFocusSessionCommands();
  focusSessionRuntime = createFocusSessionRuntime({
    addFocusSession: focusCommands.addFocusSession,
    emitSnapshot: broadcastFocusSessionSnapshot,
  });
};

const setupFocusFloatingWindowManager = () => {
  focusFloatingWindowManager = createFocusFloatingWindowManager({
    BrowserWindowCtor: BrowserWindow,
    screen,
    store,
    loadWindowUrl: loadRendererWindowUrl,
    revealMainWindow: revealFocusTimerInMainWindow,
    onDisplaySettingsChanged: broadcastFocusFloatingDisplaySettings,
    iconPath: getAppIconPath(),
    preloadPath: path.join(__dirname, 'preload.mjs'),
  });
};

function registerFocusIpc () {
  if (focusIpcRegistered) return;
  focusIpcRegistered = true;

  ipcMain.handle('focus-session:get-snapshot', () => focusSessionRuntime?.getSnapshot() ?? null);
  ipcMain.handle('focus-session:set-idle-preview', (_event, preview: FocusSessionIdlePreviewInput) =>
    focusSessionRuntime?.setIdlePreview(preview) ?? null);
  ipcMain.handle('focus-session:start', async (_event, input: FocusSessionStartInput) =>
    focusSessionRuntime?.start(input));
  ipcMain.handle('focus-session:pause', () => focusSessionRuntime?.pause());
  ipcMain.handle('focus-session:resume', () => focusSessionRuntime?.resume());
  ipcMain.handle('focus-session:stop', async (_event, options: FocusSessionStopOptions) =>
    focusSessionRuntime?.stop(options));
  ipcMain.handle('focus-floating:show', async () => Boolean(await focusFloatingWindowManager?.show()));
  ipcMain.handle('focus-floating:hide', () => {
    focusFloatingWindowManager?.hide();
    return false;
  });
  ipcMain.handle('focus-floating:toggle', async () =>
    focusFloatingWindowManager?.toggle() ?? false);
  ipcMain.handle('focus-floating:reveal-main', () => {
    focusFloatingWindowManager?.revealMainWindow();
    return true;
  });
  ipcMain.handle('focus-floating:get-display-settings', () =>
    focusFloatingWindowManager?.getDisplaySettings() ?? DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS);
  ipcMain.handle('focus-floating:get-debug-snapshot', () =>
    focusFloatingWindowManager?.getDebugSnapshot() ?? {
      displaySettings: DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
      windowBounds: null,
      contentBounds: null,
      visible: false,
      destroyed: true,
      pendingProgrammaticResize: null,
      url: null,
    });
  ipcMain.handle('focus-floating:update-display-settings', (_event, patch: Partial<FocusFloatingDisplaySettings>) => {
    const settings = focusFloatingWindowManager?.updateDisplaySettings(patch) ?? DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS;
    return settings;
  });
  ipcMain.handle('focus-floating:move-by-delta', (
    _event,
    delta: FocusFloatingWindowDelta,
  ) =>
    focusFloatingWindowManager?.moveByDelta(delta) ?? false);
  ipcMain.handle('focus-floating:resize-by-delta', (
    _event,
    delta: FocusFloatingWindowResizeDelta,
  ) =>
    focusFloatingWindowManager?.resizeByDelta(delta) ?? false);
}

const getStartupThemeSnapshot = (): StartupThemeSnapshot => {
  const settings = getMainDB().data.settings;
  return resolveStartupAppearance(
    settings,
    new Date(),
    Boolean(electron.nativeTheme?.shouldUseDarkColors),
  );
};

const getStartupSnapshot = (): StartupSnapshot => {
  const dbData = getMainDB().data;
  return {
    ...getStartupThemeSnapshot(),
    showSplashScreen: dbData.settings?.interface?.showSplashScreen !== false,
  };
};

function registerStartupSnapshotIpc () {
  ipcMain.on('app:get-startup-theme-snapshot', (event) => {
    try {
      event.returnValue = getStartupThemeSnapshot();
    } catch {
      event.returnValue = null;
    }
  });

  ipcMain.on('app:get-startup-snapshot', (event) => {
    try {
      event.returnValue = getStartupSnapshot();
    } catch {
      event.returnValue = null;
    }
  });
}

const getPersistedUiZoomFactor = (): number => {
  try {
    return normalizeZoomFactor(getMainDB().data.settings?.interface?.uiZoomFactor);
  } catch {
    return DEFAULT_ZOOM_FACTOR;
  }
};

const applyMainWindowZoomFactor = (
  targetWindow: ElectronBrowserWindow | null,
  factor: number,
  options?: { notify?: boolean; silent?: boolean },
): number => {
  const normalized = normalizeZoomFactor(factor);
  if (targetWindow && !targetWindow.isDestroyed()) {
    targetWindow.webContents.setZoomFactor(normalized);
    if (options?.notify) {
      targetWindow.webContents.send('lifemanager:zoom-changed', {
        factor: normalized,
        percent: Math.round(normalized * 100),
        ...(options.silent ? { silent: true } : {}),
      });
    }
  }
  return normalized;
};

const persistUiZoomFactor = async (
  targetWindow: ElectronBrowserWindow | null,
  factor: number,
  options?: { silent?: boolean },
): Promise<number> => {
  const normalized = applyMainWindowZoomFactor(targetWindow, factor, {
    notify: true,
    silent: options?.silent,
  });
  await updateMainDBUiZoomFactor(normalized);
  return normalized;
};

function createWindow () {
  const icon = getAppIconPath();
  const startupThemeSnapshot = getStartupThemeSnapshot();

  // Disable security warnings in development (optional, to reduce noise)
  if (process.env.NODE_ENV === 'development') {
    process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';
  }
  
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 1180,
    minHeight: 860,
    show: false,
    backgroundColor: startupThemeSnapshot.backgroundColor,
    hasShadow: true,
    roundedCorners: true,
    thickFrame: true,
    frame: false,
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    }
  });

  win.setMenuBarVisibility(false);

  const fallbackShowTimer = setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) {
      win.show();
    }
  }, 3000);
  (fallbackShowTimer as unknown as { unref?: () => void }).unref?.();

  win.once('ready-to-show', () => {
    markMainStartupTrace('lm:main:ready-to-show');
    clearTimeout(fallbackShowTimer);
    if (!win.isDestroyed()) {
      win.show();
    }
  });

  win.on('maximize', () => {
    win.webContents.send('window-maximized-state', true);
  });

  win.on('unmaximize', () => {
    win.webContents.send('window-maximized-state', false);
  });

  const ZOOM_STEP = 0.1;

  const applyPersistedZoom = () => {
    applyMainWindowZoomFactor(win, getPersistedUiZoomFactor());
  };

  applyPersistedZoom();

  win.webContents.on('did-finish-load', () => {
    markMainStartupTrace('lm:main:did-finish-load');
    applyPersistedZoom();
  });

  win.webContents.on('did-navigate', () => {
    applyPersistedZoom();
  });

  win.webContents.on('did-navigate-in-page', () => {
    applyPersistedZoom();
  });

  win.webContents.on('before-input-event', (event, input) => {
    const action = getZoomAction({
      type: input.type,
      key: input.key,
      code: (input as unknown as { code?: string }).code,
      control: input.control,
      meta: input.meta,
      shift: input.shift,
    });

    if (!action) return;

    event.preventDefault();
    const current = win.webContents.getZoomFactor();
    const next = nextZoomFactor(current, action, ZOOM_STEP, MIN_ZOOM_FACTOR, MAX_ZOOM_FACTOR);
    void persistUiZoomFactor(win, next).catch((error) => {
      console.error('Failed to persist uiZoomFactor after shortcut:', error);
    });
  });

  if (UPDATES_ENABLED) {
    autoUpdater.on('update-available', (info) => {
      win.webContents.send('update-available', info);
    });

    autoUpdater.on('update-not-available', (info) => {
      win.webContents.send('update-not-available', info);
    });

    autoUpdater.on('error', (err) => {
      win.webContents.send('update-error', err.toString());
    });

    autoUpdater.on('download-progress', (progressObj) => {
      win.webContents.send('download-progress', progressObj);
    });

    autoUpdater.on('update-downloaded', (info) => {
      win.webContents.send('update-downloaded', info);
    });
  }

  markMainStartupTrace('lm:main:renderer-load-start');

  if (process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL).catch((e) => {
      console.error('Failed to load VITE_DEV_SERVER_URL', e);
    });
    // Open the DevTools.
    win.webContents.openDevTools()
  } else {
    void win.loadFile('dist/index.html').catch((e) => {
      console.error('Failed to load dist/index.html', e);
    });
  }

  win.on('closed', () => {
    clearTimeout(fallbackShowTimer);
    if (mainWindow?.id === win.id) {
      mainWindow = null;
    }
  });

  trayManager?.attachWindow(win);
  win.on('close', (event) => {
    void trayManager?.handleWindowClose(event, win);
  });

  mainWindow = win;
  return win;
}

const acquiredSingleInstanceLock = registerSingleInstanceGuard(app, revealMainWindow);

if (acquiredSingleInstanceLock) {
  app.whenReady().then(async () => {
  markMainStartupTrace('lm:main:app-ready');
  await setupDB();
  markMainStartupTrace('lm:main:db-ready');

  const mediaRootsPath = path.join(app.getPath('userData'), 'media-roots.json');
  const readExtraRoots = () => readAuthorizedMediaRoots(mediaRootsPath);
  const addExtraRoots = (roots: string[]) => addAuthorizedMediaRoots(mediaRootsPath, roots);

  registerStartupSnapshotIpc();
  setupLifemanagerFileProtocol(readExtraRoots);
  registerWindowIpc();
  registerFocusIpc();
  registerBackupIpc();
  const createdWindow = createWindow();
  markMainStartupTrace('lm:main:window-created');

  setupAiSecretStore();
  setupAIRunCancellation();
  setupAIStreamBridge({ getWindow: () => mainWindow });
  setupAIWebSearch();
  setupAIModelDiscovery();
  setupAIProviderValidation();
  setupAIInputParsing();
  setupAICoach();
  setupAIFreeformChat();
  setupAIRecallAnswer();
  setupAIReflection();
  setupAIAgent();
  setupAIMemory();
  app.setAppUserModelId('com.lifemanager.app');

  notificationManager = createNotificationManager({
    getSettings: () => getMainDB().data.settings,
    openPage: revealPageInMainWindow,
  });
  notificationManager.startDailySummaryScheduler();

  trayManager = createTrayManager({
    getCloseAction: () => getMainDB().data.settings.interface.closeAction ?? 'ask',
    saveCloseAction: async (action: Exclude<CloseAction, 'ask'>) => {
      const db = getMainDB();
      db.data.settings = {
        ...db.data.settings,
        interface: {
          ...db.data.settings.interface,
          closeAction: action,
        },
      };
      await db.write();
    },
    confirmCloseAction: async () => {
      const result = await dialog.showMessageBox(mainWindow ?? undefined, {
        type: 'question',
        buttons: ['退出程序', '隐藏到系统托盘并继续提醒'],
        defaultId: 1,
        cancelId: 1,
        title: '关闭 LifeManager',
        message: '关闭窗口后，你希望 LifeManager 如何处理？',
        detail: '选择“隐藏到系统托盘并继续提醒”后，应用会继续在后台运行，并保留系统提醒。',
        checkboxLabel: '记住我的选择，可在用户选项中修改',
        noLink: true,
      });

      if (result.response !== 0 && result.response !== 1) {
        return null;
      }

      return {
        action: result.response === 0 ? 'quit' : 'tray',
        remember: result.checkboxChecked,
      };
    },
    quitApp: () => app.quit(),
    restoreMainWindow,
    iconPath: getAppIconPath(),
  });

  if (mainWindow && !mainWindow.isDestroyed()) {
    trayManager.attachWindow(mainWindow);
  }

  setupJournalLibraryHandlers();
  setupNotesHandlers();
  setupFocusSessionRuntime();
  setupFocusFloatingWindowManager();

  ipcMain.handle('media:select', async (event, opts?: { kind?: 'background' | 'audio'; mode?: 'files' | 'folder'; defaultPath?: string }) => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    if (!isTrustedMediaSender(senderWindow?.id, mainWindow?.id)) {
      throw new Error('Unauthorized media selection sender');
    }

    const kind = opts?.kind === 'audio' ? 'audio' : 'background';
    const mode = opts?.mode === 'folder' ? 'folder' : 'files';
    const defaultPath = typeof opts?.defaultPath === 'string' && opts.defaultPath.length > 0 ? opts.defaultPath : undefined;

    if (mode === 'folder') {
      const res = await dialog.showOpenDialog({
        properties: ['openDirectory'],
        defaultPath,
      });
      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true, filePaths: [], baseDir: null as string | null };
      }
      const baseDir = res.filePaths[0];
      const filePaths = await listMediaFilesRecursive(baseDir, kind);
      addExtraRoots(collectAuthorizedMediaRoots({ filePaths, baseDir }));
      return { canceled: false, filePaths, baseDir };
    }

    const filters = kind === 'audio'
      ? [
          { name: '音频文件', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'] },
          { name: '所有文件', extensions: ['*'] },
        ]
      : [
          { name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
          { name: '所有文件', extensions: ['*'] },
        ];

    const res = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters,
      defaultPath,
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true, filePaths: [], baseDir: null as string | null };
    }
    addExtraRoots(collectAuthorizedMediaRoots({ filePaths: res.filePaths, baseDir: null }));
    return { canceled: false, filePaths: res.filePaths, baseDir: null as string | null };
  });

  ipcMain.handle('media:authorize-paths', async (event, filePaths?: string[]) => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    if (!isTrustedMediaSender(senderWindow?.id, mainWindow?.id)) {
      throw new Error('Unauthorized media authorization sender');
    }

    const paths = Array.isArray(filePaths)
      ? filePaths.filter((filePath): filePath is string => typeof filePath === 'string' && filePath.trim().length > 0)
      : [];

    if (paths.length === 0) {
      return readExtraRoots();
    }

    return addExtraRoots(collectAuthorizedMediaRoots({ filePaths: paths, baseDir: null }));
  });

  ipcMain.handle('dialog:save-image', async (_, { data, fileName, defaultPath: explicitDefaultPath }) => {
    try {
      if (typeof data !== 'string' || data.length > MAX_SAVE_IMAGE_BASE64_LENGTH) {
        throw new Error('导出图片数据过大，无法保存');
      }

      if (explicitDefaultPath && typeof explicitDefaultPath === 'string' && explicitDefaultPath.length > 0) {
        return await saveImageToDefaultPath({
          data,
          fileName,
          defaultPath: explicitDefaultPath,
        });
      }

      const lastPath = store.get('lastExportPath');
      const defaultDialogPath = lastPath ? path.join(lastPath as string, fileName) : fileName;

      const { canceled, filePath: dialogPath } = await dialog.showSaveDialog({
        defaultPath: defaultDialogPath,
        filters: [
          { name: '图片文件', extensions: ['png'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });

      if (canceled || !dialogPath) {
        return { canceled: true };
      }

      // The payload is always a PNG; keep the file extension consistent even when
      // the user types another one into the save dialog.
      const normalizedFilePath = normalizeSavedImageExtension(dialogPath);
      await writeBase64ImageFile(normalizedFilePath, data);
      store.set('lastExportPath', path.dirname(normalizedFilePath));
      return { canceled: false, filePath: normalizedFilePath };
    } catch (error) {
      console.error('Failed to save image:', error);
      throw error;
    }
  });

  ipcMain.handle('app:get-version', () => {
    return app.getVersion();
  });

  ipcMain.handle('app:get-zoom-factor', () => {
    return getPersistedUiZoomFactor();
  });

  ipcMain.handle(
    'app:set-zoom-factor',
    async (_event, factor: unknown, options?: { silent?: boolean }) => {
      const target = typeof factor === 'number' ? factor : DEFAULT_ZOOM_FACTOR;
      return persistUiZoomFactor(mainWindow, target, options);
    },
  );

  // Auto Update IPC
  ipcMain.handle('update:check', async () => {
    if (!UPDATES_ENABLED) return { ok: false, disabled: true };
    return autoUpdater.checkForUpdates();
  });

  ipcMain.handle('update:quit-and-install', () => {
    if (!UPDATES_ENABLED) return { ok: false, disabled: true };
    autoUpdater.quitAndInstall();
    return { ok: true };
  });

  ipcMain.on('lifemanager:focus-reminder-sync', (_event, payload: FocusReminderStatePayload) => {
    notificationManager?.syncFocusReminderState(payload);
  });

  function registerBackupIpc() {
    if (backupIpcRegistered) return;
    backupIpcRegistered = true;

    const WEB_SEARCH_CONFIG_KEY = 'ai.webSearch.config';
    const NOTES_META_DIR = '.lifemanager';
    const NOTES_META_FILE = 'note-meta.json';

    const formatBackupTimestamp = (date: Date = new Date()): string => {
      const pad = (value: number) => String(value).padStart(2, '0');
      return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    };

    const collectNotesForFts = async (notesRoot: string): Promise<FtsNoteIndexInput[]> => {
      const tagsByPosixRel = new Map<string, string[]>();
      const metaPath = path.join(notesRoot, NOTES_META_DIR, NOTES_META_FILE);
      try {
        const metaRaw = await fs.promises.readFile(metaPath, 'utf-8');
        const parsedMeta = JSON.parse(metaRaw) as { docs?: Record<string, { tags?: unknown }> };
        if (parsedMeta?.docs && typeof parsedMeta.docs === 'object') {
          for (const [docKey, metaEntry] of Object.entries(parsedMeta.docs)) {
            const posixKey = docKey.replace(/\\/g, '/');
            const tags = Array.isArray(metaEntry?.tags)
              ? metaEntry.tags.filter((tag): tag is string => typeof tag === 'string')
              : [];
            tagsByPosixRel.set(posixKey, tags);
          }
        }
      } catch {
        // note-meta.json is optional; proceed with empty tags.
      }

      const collected: FtsNoteIndexInput[] = [];
      const walk = async (currentDir: string) => {
        let entries: fs.Dirent[];
        try {
          entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
          const fullPath = path.join(currentDir, entry.name);
          if (entry.isDirectory()) {
            await walk(fullPath);
            continue;
          }
          if (!entry.isFile() || !isMarkdownFileName(entry.name)) continue;
          try {
            const content = await fs.promises.readFile(fullPath, 'utf-8');
            const relPosix = path.relative(notesRoot, fullPath).split(path.sep).join('/');
            collected.push({
              notePath: relPosix,
              title: entry.name.replace(/\.md$/i, ''),
              content,
              tags: tagsByPosixRel.get(relPosix) ?? [],
            });
          } catch {
            // Skip unreadable markdown files during rebuild.
          }
        }
      };

      await walk(notesRoot);
      return collected;
    };

    const backupService = createBackupService({
      getUserDataDir: () => app.getPath('userData'),
      getNotesRoot,
      getAppVersion: () => app.getVersion(),
      getSqliteDatabase: getMainSqliteDatabase,
      getLegacySnapshot: () => getMainDB().data,
      normalizeSnapshot: normalizeImportedDBSnapshot,
      swapMainSqliteFile,
      replaceAllLegacySnapshot: async (snapshot) => {
        await replaceAllDBData(getMainDB(), snapshot);
      },
      reconcileJournalMirror: async () => {
        await reconcileJournalLibraryMirror(getJournalRoot(), getMainDB().data.journals || {});
      },
      syncFtsAfterRestore: async () => {
        const sqliteDb = getMainSqliteDatabase();
        if (!sqliteDb) return;
        const ftsRepo = createFtsIndexRepository(sqliteDb);
        ftsRepo.syncRecordsFromSnapshot(getMainDB().data);
        const notes = await collectNotesForFts(getNotesRoot());
        ftsRepo.syncNotesBatch(notes);
      },
      readSafeStorePrefs: () => ({
        aiWebSearchConfig: store.get(WEB_SEARCH_CONFIG_KEY),
        focusFloatingWindowDisplay: store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY),
      }),
      writeSafeStorePrefs: (prefs: BackupSafeStorePrefs) => {
        if (prefs.aiWebSearchConfig !== undefined) {
          store.set(WEB_SEARCH_CONFIG_KEY, prefs.aiWebSearchConfig);
        }
        if (prefs.focusFloatingWindowDisplay !== undefined) {
          store.set(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, prefs.focusFloatingWindowDisplay);
        }
      },
    });

    const resolveTargetBackupPath = async (
      defaultDir: string | undefined,
      extension: 'zip' | 'json',
    ): Promise<string | null> => {
      const fileName = `lifemanager-backup-${formatBackupTimestamp()}.${extension}`;
      const normalizedDefaultDir = typeof defaultDir === 'string' ? defaultDir.trim() : '';
      if (normalizedDefaultDir) {
        return path.join(path.resolve(normalizedDefaultDir), fileName);
      }

      const lastPath = store.get('lastExportPath');
      const defaultDialogPath =
        typeof lastPath === 'string' && lastPath.trim()
          ? path.join(lastPath, fileName)
          : fileName;
      const filterName = extension === 'zip' ? 'LifeManager 完整备份包' : 'JSON 备份文件';
      const { canceled, filePath: dialogPath } = await dialog.showSaveDialog({
        defaultPath: defaultDialogPath,
        filters: [
          { name: filterName, extensions: [extension] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });
      if (canceled || !dialogPath) {
        return null;
      }

      const expectedSuffix = `.${extension}`;
      const resolvedPath = dialogPath.toLowerCase().endsWith(expectedSuffix)
        ? dialogPath
        : `${dialogPath}${expectedSuffix}`;
      store.set('lastExportPath', path.dirname(resolvedPath));
      return resolvedPath;
    };

    ipcMain.handle(
      'backup:export-package',
      async (
        _event,
        options?: { defaultDir?: string; rendererPrefs?: BackupRendererPrefs },
      ) => {
        const targetPath = await resolveTargetBackupPath(options?.defaultDir, 'zip');
        if (!targetPath) {
          return { canceled: true, secretsExcluded: true as const };
        }
        return backupService.exportBackupPackage({
          targetPath,
          rendererPrefs: options?.rendererPrefs,
        });
      },
    );

    ipcMain.handle(
      'backup:export-json',
      async (_event, options?: { defaultDir?: string }) => {
        const targetPath = await resolveTargetBackupPath(options?.defaultDir, 'json');
        if (!targetPath) {
          return { canceled: true, secretsExcluded: true as const };
        }
        return backupService.exportJsonSnapshot({ targetPath });
      },
    );

    ipcMain.handle('backup:pick-and-inspect', async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [
          { name: 'LifeManager 备份文件', extensions: ['zip', 'json'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });
      if (canceled || !Array.isArray(filePaths) || filePaths.length === 0) {
        return null;
      }
      return backupService.inspectBackupFile(filePaths[0]);
    });

    ipcMain.handle(
      'backup:restore-package',
      async (_event, payload: { filePath: string }) => {
        const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : '';
        if (!filePath) {
          throw new Error('请选择有效的备份文件路径');
        }
        return backupService.restoreBackupFile(filePath);
      },
    );
  }

  function setupLifemanagerFileProtocol (readExtraRootsForProtocol: () => string[]) {
  protocol.handle('lifemanager-file', async (request) => {
    try {
      const contentTypeForExt = (ext: string) => {
        const e = ext.toLowerCase();
        return e === '.png' ? 'image/png'
          : (e === '.jpg' || e === '.jpeg') ? 'image/jpeg'
          : e === '.webp' ? 'image/webp'
          : e === '.gif' ? 'image/gif'
          : e === '.bmp' ? 'image/bmp'
          : e === '.svg' ? 'image/svg+xml'
          : e === '.mp3' ? 'audio/mpeg'
          : e === '.wav' ? 'audio/wav'
          : e === '.ogg' ? 'audio/ogg'
          : e === '.m4a' ? 'audio/mp4'
          : e === '.flac' ? 'audio/x-flac'
          : e === '.aac' ? 'audio/aac'
          : 'application/octet-stream';
      };

      // Export pipeline (html2canvas) reloads local media with crossOrigin='anonymous',
      // so CORS-mode responses must carry an Access-Control-Allow-Origin header.
      // Only echo the app's own origins: file:// pages send 'null', the Vite dev server
      // is localhost/127.0.0.1. Never use '*' — that would let any website canvas-read
      // files inside the authorized media roots.
      const isAllowedCorsOrigin = (origin: string | null) => {
        if (!origin) {
          return false;
        }
        return origin === 'null' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      };

      const withCorsHeaders = (headers: Record<string, string>) => {
        const origin = request.headers.get('origin');
        if (isAllowedCorsOrigin(origin)) {
          headers['Access-Control-Allow-Origin'] = origin as string;
          headers['Vary'] = 'Origin';
        }
        return headers;
      };

      const u = new URL(request.url);
      const resolved = resolveLifemanagerRequestPath(request.url);
      
      const allowedRoots = [
        ...getFixedMediaRoots({ userData: app.getPath('userData') }),
        ...readExtraRootsForProtocol(),
      ];

      if (!isPathAllowedByRoots(resolved, allowedRoots)) {
        console.error('Access denied or file not found:', resolved);
        return new Response('Access Denied', { status: 403, headers: withCorsHeaders({}) });
      }

      const thumb = u.searchParams.get('thumb');
      const thumbSize = clampThumbnailSize(parseInt(u.searchParams.get('size') || '128', 10));

      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(resolved);
      } catch (e) {
        console.error('File stat failed:', resolved, e);
        return new Response('Not Found', { status: 404, headers: withCorsHeaders({}) });
      }

      // Generate real thumbnail using nativeImage
      if (thumb === '1') {
        try {
          const cacheDir = path.join(app.getPath('userData'), 'thumb-cache');
          await fs.promises.mkdir(cacheDir, { recursive: true });

          const cacheKey = createMediaThumbnailCacheKey({
            filePath: resolved,
            size: thumbSize,
            mtimeMs: stat.mtimeMs,
            fileSize: stat.size,
          });
          const cachePath = path.join(cacheDir, `${cacheKey}.jpg`);
          const failurePath = path.join(cacheDir, `${cacheKey}.failed.json`);

          try {
            const cached = await fs.promises.readFile(cachePath);
            return new Response(cached, {
              status: 200,
              headers: withCorsHeaders({
                'Content-Type': 'image/jpeg',
                'Content-Length': String(cached.byteLength),
                'Cache-Control': 'public, max-age=31536000, immutable',
              }),
            });
          } catch {
            // Cache miss, continue.
          }

          let shouldAttemptThumbnail = true;
          try {
            const failure = JSON.parse(await fs.promises.readFile(failurePath, 'utf-8')) as { failedAt?: number };
            if (typeof failure.failedAt === 'number' && Date.now() - failure.failedAt < MEDIA_THUMBNAIL_FAILURE_TTL_MS) {
              shouldAttemptThumbnail = false;
            } else {
              await fs.promises.rm(failurePath, { force: true });
            }
          } catch {
            // No recent failure marker.
          }

          if (shouldAttemptThumbnail) {
            let thumbnailPromise = pendingThumbnailBuffers.get(cachePath);
            if (!thumbnailPromise) {
              thumbnailPromise = (async () => {
                const jpegBuf = await createJpegThumbnailBuffer(resolved, thumbSize);
                if (jpegBuf) {
                  await fs.promises.writeFile(cachePath, jpegBuf);
                  await fs.promises.rm(failurePath, { force: true });
                  return jpegBuf;
                }

                await fs.promises.writeFile(failurePath, JSON.stringify({ failedAt: Date.now() }), 'utf-8');
                return null;
              })().finally(() => {
                pendingThumbnailBuffers.delete(cachePath);
              });
              pendingThumbnailBuffers.set(cachePath, thumbnailPromise);
            }

            const jpegBuf = await thumbnailPromise;
            if (jpegBuf) {
              return new Response(jpegBuf, {
                status: 200,
                headers: withCorsHeaders({
                  'Content-Type': 'image/jpeg',
                  'Content-Length': String(jpegBuf.byteLength),
                  'Cache-Control': 'public, max-age=31536000, immutable',
                }),
              });
            }
          }
          // If nativeImage failed, fall through to serve original
        } catch (thumbErr) {
          // Fall through to serve original file
        }
      }

      if (!stat.isFile()) {
        return new Response('Not Found', { status: 404 });
      }

      const ext = path.extname(resolved).toLowerCase();
      const contentType = contentTypeForExt(ext);

      // Universal Range Support (essential for audio/video)
      const size = stat.size;
      const range = request.headers.get('range');
      
      if (range) {
        const parts = range.replace(/bytes=/, "").split("-");
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : size - 1;
        const chunksize = (end - start) + 1;
        const stream = fs.createReadStream(resolved, { start, end });

        return new Response(Readable.toWeb(stream) as any, {
          status: 206,
          headers: withCorsHeaders({
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunksize),
            'Content-Type': contentType,
            'Cache-Control': 'no-cache', // Media often works better without aggressive caching during dev/debug
          }),
        });
      } else {
        const stream = fs.createReadStream(resolved);
        const isImage = contentType.startsWith('image/');
        return new Response(Readable.toWeb(stream) as any, {
          status: 200,
          headers: withCorsHeaders({
            'Content-Length': String(size),
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Cache-Control': isImage ? 'public, max-age=86400' : 'public, max-age=3600',
          }),
        });
      }
    } catch (e) {
      console.error('Protocol handler error:', request.url, e);
      return new Response('Internal Server Error', { status: 500 });
    }
  });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  // Check for updates on startup
  if (app.isPackaged && UPDATES_ENABLED) {
    autoUpdater.checkForUpdatesAndNotify().catch((err) => {
      console.error('Failed to check for updates:', err);
    });
  }
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  const focusSnapshot = focusSessionRuntime?.getSnapshot();
  const hasRunningFocusSession = focusSnapshot?.status === 'running' || focusSnapshot?.status === 'paused';

  if (hasRunningFocusSession && !focusQuitConfirmed) {
    event.preventDefault();
    if (focusQuitConfirmInFlight) return;

    focusQuitConfirmInFlight = true;
    void dialog.showMessageBox(mainWindow ?? undefined, {
      type: 'question',
      buttons: ['退出并结束专注', '取消'],
      defaultId: 1,
      cancelId: 1,
      title: '退出 LifeManager',
      message: '当前有进行中的专注计时，确定要退出吗？',
      detail: '退出会结束当前这次专注；选择取消可继续计时。',
      noLink: true,
    }).then(async (result) => {
      if (result.response !== 0) {
        trayManager?.cancelQuit();
        return;
      }

      await focusSessionRuntime?.stop({ save: true });
      focusQuitConfirmed = true;
      app.quit();
    }).finally(() => {
      focusQuitConfirmInFlight = false;
    });
    return;
  }

  trayManager?.markQuitting();
  notificationManager?.dispose();
  notificationManager = null;
  focusSessionRuntime?.dispose();
  focusSessionRuntime = null;
  focusFloatingWindowManager?.dispose();
  focusFloatingWindowManager = null;
  trayManager?.dispose();
  trayManager = null;
});
