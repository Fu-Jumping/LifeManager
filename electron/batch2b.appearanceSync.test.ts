import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../src/types';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import {
  createFocusFloatingWindowManager,
} from './focusFloatingWindow';
import { resetIpcSenderRegistryForTests } from './ipcSenderGuard';

const tempDirs: string[] = [];

const createTempDir = async (prefix: string): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  vi.restoreAllMocks();
  vi.resetModules();
  resetIpcSenderRegistryForTests();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('Wave 2 Batch 2B — Multi-Window Appearance Sync (Main & Preload, AUD-181)', () => {
  describe('focusFloatingWindow syncBackgroundColor & warm-paper fallback', () => {
    it('defaults background color to #FBF9F6 (not #6BAB84) and syncs live window background via syncBackgroundColor()', async () => {
      let currentBg = '';
      const setBackgroundColorCalls: string[] = [];
      let destroyed = false;

      class FakeBrowserWindow {
        options: Record<string, unknown>;
        webContents = {
          isDestroyed: () => destroyed,
          send: vi.fn(),
          getURL: () => 'http://127.0.0.1:5173/?focusFloating=1',
          setWindowOpenHandler: vi.fn(),
          on: vi.fn(),
        };
        private listeners = new Map<string, Array<(...args: unknown[]) => void>>();
        private bounds = { x: 100, y: 100, width: 260, height: 128 };

        constructor(options: Record<string, unknown>) {
          this.options = options;
        }

        isDestroyed = () => destroyed;
        isVisible = () => true;
        show = vi.fn();
        hide = vi.fn();
        focus = vi.fn();
        destroy = vi.fn(() => {
          destroyed = true;
        });
        setAlwaysOnTop = vi.fn();
        setVisibleOnAllWorkspaces = vi.fn();
        setBounds = vi.fn((next: typeof this.bounds) => {
          this.bounds = { ...next };
        });
        getBounds = () => ({ ...this.bounds });
        getContentBounds = () => ({ ...this.bounds });
        setContentSize = vi.fn((w: number, h: number) => {
          this.bounds.width = w;
          this.bounds.height = h;
        });
        setMinimumSize = vi.fn();
        setMaximumSize = vi.fn();
        setBackgroundColor = vi.fn((color: string) => {
          setBackgroundColorCalls.push(color);
        });
        on = vi.fn((evt: string, fn: (...args: unknown[]) => void) => {
          const list = this.listeners.get(evt) ?? [];
          list.push(fn);
          this.listeners.set(evt, list);
        });
        once = vi.fn((evt: string, fn: (...args: unknown[]) => void) => {
          if (evt === 'ready-to-show') {
            fn();
          }
        });
      }

      const storeMap = new Map<string, unknown>();
      let createdWin: FakeBrowserWindow | null = null;
      const BrowserWindowSpy = function (this: unknown, options: Record<string, unknown>) {
        createdWin = new FakeBrowserWindow(options);
        return createdWin;
      } as unknown as new (options: Record<string, unknown>) => FakeBrowserWindow;

      const manager = createFocusFloatingWindowManager({
        BrowserWindowCtor: BrowserWindowSpy as never,
        screen: {
          getPrimaryDisplay: () => ({
            bounds: { x: 0, y: 0, width: 1920, height: 1080 },
            workArea: { x: 0, y: 0, width: 1920, height: 1040 },
          }),
          getAllDisplays: () => [
            {
              bounds: { x: 0, y: 0, width: 1920, height: 1080 },
              workArea: { x: 0, y: 0, width: 1920, height: 1040 },
            },
          ],
        },
        store: {
          get: (key: string) => storeMap.get(key),
          set: (key: string, val: unknown) => {
            storeMap.set(key, val);
          },
        },
        loadWindowUrl: async () => undefined,
        revealMainWindow: () => undefined,
        getBackgroundColor: () => currentBg,
        iconPath: 'icon.ico',
        preloadPath: 'preload.mjs',
      });

      // Safe no-op before window is created
      expect(() => manager.syncBackgroundColor()).not.toThrow();

      await manager.show();
      expect(createdWin).not.toBeNull();
      expect((createdWin as unknown as FakeBrowserWindow).options.backgroundColor).toBe('#FBF9F6');

      currentBg = '#161513';
      manager.syncBackgroundColor();
      expect(setBackgroundColorCalls).toContain('#161513');

      currentBg = '';
      manager.syncBackgroundColor();
      expect(setBackgroundColorCalls[setBackgroundColorCalls.length - 1]).toBe('#FBF9F6');

      manager.dispose();
      // Safe no-op after disposal/destroy
      expect(() => manager.syncBackgroundColor()).not.toThrow();
    });
  });

  describe('preload API exposure for main vs focusFloating window', () => {
    const loadPreloadWithSearch = async (search: string) => {
      vi.resetModules();
      const exposed = new Map<string, Record<string, unknown>>();
      const ipcListeners = new Map<string, Array<(...args: unknown[]) => void>>();
      const sendCalls: Array<{ channel: string; args: unknown[] }> = [];
      const sendSyncCalls: Array<{ channel: string; args: unknown[] }> = [];
      let syncReturnValue: unknown = null;

      vi.doMock('electron', () => ({
        contextBridge: {
          exposeInMainWorld: vi.fn((key: string, api: Record<string, unknown>) => {
            exposed.set(key, api);
          }),
        },
        ipcRenderer: {
          invoke: vi.fn(async () => undefined),
          send: vi.fn((channel: string, ...args: unknown[]) => {
            sendCalls.push({ channel, args });
          }),
          sendSync: vi.fn((channel: string, ...args: unknown[]) => {
            sendSyncCalls.push({ channel, args });
            return syncReturnValue;
          }),
          on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
            const list = ipcListeners.get(channel) ?? [];
            list.push(listener);
            ipcListeners.set(channel, list);
          }),
          removeListener: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
            const list = ipcListeners.get(channel) ?? [];
            ipcListeners.set(
              channel,
              list.filter((fn) => fn !== listener),
            );
          }),
        },
        webUtils: {
          getPathForFile: vi.fn((file: { path?: string }) => file?.path ?? ''),
        },
      }));

      (globalThis as Record<string, unknown>).window = {
        location: { search },
      };

      await import('./preload');

      return {
        electronAPI: exposed.get('electronAPI') ?? {},
        sendCalls,
        sendSyncCalls,
        ipcListeners,
        setSyncReturnValue: (val: unknown) => {
          syncReturnValue = val;
        },
        emitIpc: (channel: string, payload: unknown) => {
          for (const listener of ipcListeners.get(channel) ?? []) {
            listener({}, payload);
          }
        },
      };
    };

    afterEach(() => {
      delete (globalThis as Record<string, unknown>).window;
    });

    it('exposes getTempColorModeOverride & subscribeTempColorModeOverride on focusFloating without syncTempColorModeOverride', async () => {
      const ctx = await loadPreloadWithSearch('?focusFloating=1');
      expect(typeof ctx.electronAPI.getTempColorModeOverride).toBe('function');
      expect(typeof ctx.electronAPI.subscribeTempColorModeOverride).toBe('function');
      expect(ctx.electronAPI.syncTempColorModeOverride).toBeUndefined();

      ctx.setSyncReturnValue({ colorMode: 'dark', pref: 'system' });
      const current = (ctx.electronAPI.getTempColorModeOverride as () => unknown)();
      expect(current).toEqual({ colorMode: 'dark', pref: 'system' });
      expect(ctx.sendSyncCalls).toEqual([{ channel: 'appearance:temp-override-get', args: [] }]);

      const received: unknown[] = [];
      const unsub = (
        ctx.electronAPI.subscribeTempColorModeOverride as (cb: (val: unknown) => void) => () => void
      )((val) => received.push(val));

      ctx.emitIpc('appearance:temp-override-changed', { colorMode: 'light', pref: 'schedule' });
      expect(received).toEqual([{ colorMode: 'light', pref: 'schedule' }]);
      unsub();
      ctx.emitIpc('appearance:temp-override-changed', null);
      expect(received).toHaveLength(1);
    });

    it('exposes syncTempColorModeOverride on main window electronAPI', async () => {
      const ctx = await loadPreloadWithSearch('');
      expect(typeof ctx.electronAPI.syncTempColorModeOverride).toBe('function');
      expect(typeof ctx.electronAPI.getTempColorModeOverride).toBe('function');
      expect(typeof ctx.electronAPI.subscribeTempColorModeOverride).toBe('function');

      (ctx.electronAPI.syncTempColorModeOverride as (val: unknown) => void)({
        colorMode: 'dark',
        pref: 'schedule',
      });
      expect(ctx.sendCalls).toEqual([
        {
          channel: 'appearance:temp-override-sync',
          args: [{ colorMode: 'dark', pref: 'schedule' }],
        },
      ]);
    });
  });

  describe('main process appearance override state, sender guards, and lifecycle sync', () => {
    it('tracks in-memory override, incorporates it into startup snapshot, enforces sender guards, and syncs floating background on lifecycle events', async () => {
      vi.resetModules();
      const userDataDir = await createTempDir('lm-aud181-main-');

      const ipcOnHandlers = new Map<string, (...args: unknown[]) => void>();
      const ipcHandleHandlers = new Map<string, (...args: unknown[]) => unknown>();
      const nativeThemeListeners = new Map<string, Array<() => void>>();
      const mockNativeTheme = {
        shouldUseDarkColors: false,
        on: vi.fn((event: string, listener: () => void) => {
          const list = nativeThemeListeners.get(event) ?? [];
          list.push(listener);
          nativeThemeListeners.set(event, list);
        }),
        off: vi.fn(),
        removeListener: vi.fn(),
      };

      const mainWebContentsSent: Array<{ channel: string; payload: unknown }> = [];
      const floatingWebContentsSent: Array<{ channel: string; payload: unknown }> = [];
      const floatingBgHistory: string[] = [];

      const mainWebContents = {
        id: 1,
        isDestroyed: () => false,
        getURL: () => 'http://127.0.0.1:5173/',
        send: vi.fn((channel: string, payload: unknown) => {
          mainWebContentsSent.push({ channel, payload });
        }),
        on: vi.fn(),
        once: vi.fn(),
        setZoomFactor: vi.fn(),
        getZoomFactor: vi.fn(() => 1),
        setWindowOpenHandler: vi.fn(),
        openDevTools: vi.fn(),
      };

      const floatingWebContents = {
        id: 2,
        isDestroyed: () => false,
        getURL: () => 'http://127.0.0.1:5173/?focusFloating=1',
        send: vi.fn((channel: string, payload: unknown) => {
          floatingWebContentsSent.push({ channel, payload });
        }),
        on: vi.fn(),
        setWindowOpenHandler: vi.fn(),
      };

      const floatingWindowInstance = {
        id: 20,
        isDestroyed: () => false,
        isVisible: () => true,
        webContents: floatingWebContents,
        setBackgroundColor: vi.fn((color: string) => {
          floatingBgHistory.push(color);
        }),
        show: vi.fn(),
        hide: vi.fn(),
        focus: vi.fn(),
        destroy: vi.fn(),
        setAlwaysOnTop: vi.fn(),
        setVisibleOnAllWorkspaces: vi.fn(),
        setBounds: vi.fn(),
        getBounds: () => ({ x: 10, y: 10, width: 260, height: 128 }),
        getContentBounds: () => ({ x: 10, y: 10, width: 260, height: 128 }),
        setContentSize: vi.fn(),
        setMinimumSize: vi.fn(),
        setMaximumSize: vi.fn(),
        on: vi.fn(),
        once: vi.fn(),
      };

      const mainWindowInstance = {
        id: 10,
        isDestroyed: () => false,
        isVisible: () => true,
        isMinimized: () => false,
        isFullScreen: () => false,
        webContents: mainWebContents,
        show: vi.fn(),
        hide: vi.fn(),
        focus: vi.fn(),
        destroy: vi.fn(),
        restore: vi.fn(),
        setFullScreen: vi.fn(),
        getBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
        setBounds: vi.fn(),
        setMinimumSize: vi.fn(),
        setMenuBarVisibility: vi.fn(),
        on: vi.fn(),
        once: vi.fn(),
        loadURL: vi.fn(async () => undefined),
        loadFile: vi.fn(async () => undefined),
      };

      const defaultSettings = structuredClone(DEFAULT_SETTINGS);
      let dbData: DBData = {
        tasks: [],
        focusLogs: [],
        dailyStats: [],
        habits: [],
        habitRecords: [],
        sleepRecords: [],
        dietRecords: [],
        dietFavorites: [],
        waterRecords: [],
        journals: {},
        weeklyReviews: [],
        reflectionLetters: [],
        progressRecords: [],
        countdowns: [],
        courses: [],
        courseExceptions: [],
        semesters: [],
        settings: {
          ...defaultSettings,
          general: { ...defaultSettings.general, theme: 'emerald' },
          schedule: { ...defaultSettings.schedule, dayStartHour: 0 },
          interface: {
            ...defaultSettings.interface,
            colorModePref: 'system',
            themeAccent: 'emerald',
            showSplashScreen: true,
          },
        },
      };

      let capturedHooks: {
        onDbCollectionsWritten?: (changedKeys: Array<keyof DBData>) => void;
        onSqliteSwapped?: () => void;
        onDatabaseCleared?: () => void;
      } = {};
      let capturedFloatingGetBg: (() => string) | undefined;

      const storeData = new Map<string, unknown>();
      let appReadyPromiseResolve: (() => void) | null = null;
      const readyDone = new Promise<void>((resolve) => {
        appReadyPromiseResolve = resolve;
      });

      const FakeBrowserWindowCtor = vi.fn(function (
        this: unknown,
        options?: Record<string, unknown>,
      ) {
        if (options && String(options.title ?? '').includes('悬浮')) {
          return floatingWindowInstance;
        }
        return mainWindowInstance;
      }) as unknown as {
        new (options?: Record<string, unknown>): typeof mainWindowInstance;
        fromWebContents: (wc: unknown) => typeof mainWindowInstance | null;
        getAllWindows: () => Array<typeof mainWindowInstance>;
      };
      FakeBrowserWindowCtor.fromWebContents = (wc: unknown) => {
        if (wc === mainWebContents) return mainWindowInstance;
        if (wc === floatingWebContents) return floatingWindowInstance as never;
        return null;
      };
      FakeBrowserWindowCtor.getAllWindows = () => [mainWindowInstance, floatingWindowInstance as never];

      const appEventHandlers = new Map<string, Array<(...args: unknown[]) => void>>();

      vi.doMock('electron', () => ({
        app: {
          isPackaged: false,
          getAppPath: () => process.cwd(),
          getPath: (name: string) => {
            if (name === 'userData') return userDataDir;
            return path.join(userDataDir, name);
          },
          getVersion: () => '2.3.0',
          setPath: vi.fn(),
          setAppUserModelId: vi.fn(),
          requestSingleInstanceLock: () => true,
          whenReady: () => Promise.resolve().then(() => {
            setTimeout(() => appReadyPromiseResolve?.(), 50);
          }),
          on: vi.fn((evt: string, fn: (...args: unknown[]) => void) => {
            const list = appEventHandlers.get(evt) ?? [];
            list.push(fn);
            appEventHandlers.set(evt, list);
          }),
          quit: vi.fn(),
          relaunch: vi.fn(),
        },
        BrowserWindow: FakeBrowserWindowCtor,
        ipcMain: {
          on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
            ipcOnHandlers.set(channel, listener);
          }),
          handle: vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
            ipcHandleHandlers.set(channel, listener);
          }),
          removeHandler: vi.fn((channel: string) => {
            ipcHandleHandlers.delete(channel);
          }),
        },
        protocol: {
          registerSchemesAsPrivileged: vi.fn(),
          handle: vi.fn(),
        },
        nativeImage: {
          createFromPath: vi.fn(() => ({ isEmpty: () => true })),
          createFromBuffer: vi.fn(() => ({ isEmpty: () => true })),
        },
        dialog: {
          showMessageBox: vi.fn(async () => ({ response: 0 })),
          showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
        },
        screen: {
          getPrimaryDisplay: () => ({
            bounds: { x: 0, y: 0, width: 1920, height: 1080 },
            workArea: { x: 0, y: 0, width: 1920, height: 1040 },
          }),
          getAllDisplays: () => [
            {
              bounds: { x: 0, y: 0, width: 1920, height: 1080 },
              workArea: { x: 0, y: 0, width: 1920, height: 1040 },
            },
          ],
          on: vi.fn(),
          off: vi.fn(),
        },
        powerMonitor: {
          on: vi.fn(),
          off: vi.fn(),
        },
        session: {
          defaultSession: {
            webRequest: { onHeadersReceived: vi.fn() },
            setPermissionRequestHandler: vi.fn(),
          },
        },
        nativeTheme: mockNativeTheme,
        shell: { openExternal: vi.fn(), openPath: vi.fn(), showItemInFolder: vi.fn() },
        Menu: { buildFromTemplate: vi.fn(() => ({})), setApplicationMenu: vi.fn() },
        Tray: vi.fn(),
        Notification: vi.fn(),
        safeStorage: { isEncryptionAvailable: () => false },
      }));

      vi.doMock('electron-updater', () => ({
        autoUpdater: {
          on: vi.fn(),
          removeListener: vi.fn(),
          autoDownload: false,
          checkForUpdates: vi.fn(async () => undefined),
        },
      }));

      vi.doMock('./safeStore', () => ({
        getSharedConfigStore: () => ({
          get: (k: string) => storeData.get(k),
          set: (k: string, v: unknown) => {
            storeData.set(k, v);
          },
          delete: (k: string) => {
            storeData.delete(k);
          },
        }),
      }));

      vi.doMock('./singleInstance', () => ({
        registerSingleInstanceGuard: () => true,
      }));

      vi.doMock('./db', () => ({
        setupDB: vi.fn(async () => undefined),
        getMainDB: vi.fn(() => ({
          get data() {
            return dbData;
          },
          write: vi.fn(async () => undefined),
        })),
        getMainDBGeneration: vi.fn(() => 1),
        getMainSqliteDatabase: vi.fn(() => null),
        isBackupOperationInFlight: vi.fn(() => false),
        assertNoBackupInFlight: vi.fn(),
        mutateMainDB: vi.fn(async () => undefined),
        replaceAllDBData: vi.fn(async () => undefined),
        runWithMainDBWriteLock: vi.fn(async <T>(fn: () => Promise<T>) => fn()),
        setBackupOperationInFlight: vi.fn(),
        setDbLifecycleHooks: vi.fn((hooks: typeof capturedHooks) => {
          capturedHooks = hooks;
        }),
        setExternalWriteLeaseGuard: vi.fn(),
        broadcastAllDBCollections: vi.fn(),
        clearV2Tables: vi.fn(),
        consumeStartupRecoveryNotice: vi.fn(() => null),
        normalizeImportedDBSnapshot: vi.fn((s: unknown) => s),
        swapMainSqliteFile: vi.fn(async () => undefined),
        updateMainDBUiZoomFactor: vi.fn(async () => 1),
      }));

      vi.doMock('./focusFloatingWindow', () => ({
        FOCUS_FLOATING_WINDOW_DISPLAY_KEY: 'focusFloatingWindow.display',
        createFocusFloatingWindowManager: vi.fn((deps: { getBackgroundColor?: () => string }) => {
          capturedFloatingGetBg = deps.getBackgroundColor;
          return {
            show: vi.fn(async () => floatingWindowInstance),
            hide: vi.fn(),
            toggle: vi.fn(async () => true),
            revealMainWindow: vi.fn(),
            setMainFullscreen: vi.fn(),
            getDisplaySettings: vi.fn(() => ({})),
            reloadDisplaySettingsFromStore: vi.fn(() => ({})),
            updateDisplaySettings: vi.fn(() => ({})),
            moveByDelta: vi.fn(() => false),
            resizeByDelta: vi.fn(() => false),
            getDebugSnapshot: vi.fn(() => ({})),
            getWindow: vi.fn(() => floatingWindowInstance),
            isVisible: vi.fn(() => true),
            syncBackgroundColor: vi.fn(() => {
              const color = capturedFloatingGetBg?.() || '#FBF9F6';
              floatingWindowInstance.setBackgroundColor(color);
            }),
            dispose: vi.fn(),
          };
        }),
      }));

      vi.doMock('./notes', () => ({
        cleanupAllExportWindows: vi.fn(),
        cleanupNotesWatcher: vi.fn(),
        drainNotesRootQueue: vi.fn(async () => undefined),
        getNotesRoot: vi.fn(() => path.join(userDataDir, 'notes')),
        resetNotesFtsInitialized: vi.fn(),
        resolveAuthorizedExportNoteMediaPaths: vi.fn(() => []),
        setExternalWriteLeaseGuard: vi.fn(),
        setupNotesHandlers: vi.fn(),
        syncAllNotesFtsBestEffort: vi.fn(async () => undefined),
      }));

      vi.doMock('./journalLibrary', () => ({
        drainJournalMirrorQueue: vi.fn(async () => undefined),
        getJournalRoot: vi.fn(() => path.join(userDataDir, 'journals')),
        reconcileJournalLibraryMirror: vi.fn(async () => undefined),
        setExternalWriteLeaseGuard: vi.fn(),
        setupJournalLibraryHandlers: vi.fn(),
        syncJournalMirror: vi.fn(async () => undefined),
      }));

      vi.doMock('./ai/secretStore', () => ({
        getAiSecretStore: vi.fn(() => ({})),
        setupAiSecretStore: vi.fn(),
      }));
      vi.doMock('./ai/runCancellation', () => ({
        cancelAllAIRuns: vi.fn(),
        setupAIRunCancellation: vi.fn(),
      }));
      vi.doMock('./ai/streamBridge', () => ({ setupAIStreamBridge: vi.fn() }));
      vi.doMock('./ai/webSearch', () => ({ setupAIWebSearch: vi.fn() }));
      vi.doMock('./ai/modelDiscovery', () => ({ setupAIModelDiscovery: vi.fn() }));
      vi.doMock('./ai/providerValidation', () => ({ setupAIProviderValidation: vi.fn() }));
      vi.doMock('./ai/memoryIpc', () => ({
        resetSharedAIMemoryCache: vi.fn(),
        setExternalWriteLeaseGuard: vi.fn(),
        setupAIMemory: vi.fn(),
      }));
      vi.doMock('./ai/agentIpc', () => ({
        getSharedAIAgentService: vi.fn(() => ({
          hasActiveRun: () => false,
          resetAfterDatabaseChange: vi.fn(),
          getToolBus: () => ({ listDefinitions: () => [], getTool: () => undefined }),
        })),
        setExternalWriteLeaseGuard: vi.fn(),
        setupAIAgent: vi.fn(),
      }));
      vi.doMock('./ai/memory/sleepTimeConsolidator', () => ({
        consolidateOfflineMemories: vi.fn(async () => undefined),
      }));
      vi.doMock('./ai/reflection', () => ({
        generateReflectionLetterWithAI: vi.fn(async () => ({})),
      }));
      vi.doMock('./backup/backupService', () => ({
        createBackupService: vi.fn(() => ({})),
      }));
      vi.doMock('./trayManager', () => ({
        createTrayManager: vi.fn(() => ({
          attachWindow: vi.fn(),
          setExternalAgentNotice: vi.fn(),
          markQuitting: vi.fn(),
          destroyTray: vi.fn(),
          dispose: vi.fn(),
        })),
      }));
      vi.doMock('./notifications', () => ({
        createNotificationManager: vi.fn(() => ({
          startDailySummaryScheduler: vi.fn(),
          updateFocusReminderState: vi.fn(),
          dispose: vi.fn(),
        })),
      }));
      vi.doMock('./external/bridgeServer', () => ({
        createExternalBridgeServer: vi.fn(() => ({
          start: vi.fn(async () => ({ startedAt: '2026-12-26T00:00:00.000Z', port: 43211 })),
          stop: vi.fn(async () => undefined),
          setMode: vi.fn(),
          getMode: vi.fn(() => 'gui'),
          getPort: vi.fn(() => 43211),
          getAuthManager: vi.fn(),
        })),
        defaultClassifyToolRisk: vi.fn(() => 'R0'),
      }));

      process.env.VITE_DEV_SERVER_URL = 'http://127.0.0.1:5173';
      try {
        await import('./main');
        await readyDone;

        // Register floating window as trusted auxiliary sender so assertTrustedMainOrFloatingSender accepts it
        const { registerAuxiliaryWindowSender } = await import('./ipcSenderGuard');
        registerAuxiliaryWindowSender(floatingWebContents, 'focus-floating');

        const syncOverrideHandler = ipcOnHandlers.get('appearance:temp-override-sync');
        const getOverrideHandler = ipcOnHandlers.get('appearance:temp-override-get');
        const getThemeSnapshotHandler = ipcOnHandlers.get('app:get-startup-theme-snapshot');

        expect(syncOverrideHandler).toBeTypeOf('function');
        expect(getOverrideHandler).toBeTypeOf('function');
        expect(getThemeSnapshotHandler).toBeTypeOf('function');

        const mainEvent = { sender: mainWebContents, senderFrame: { parent: null } };
        const floatingEvent: {
          sender: typeof floatingWebContents;
          senderFrame: { parent: null };
          returnValue?: unknown;
        } = { sender: floatingWebContents, senderFrame: { parent: null } };

        // 1. Floating window must NOT be allowed to call appearance:temp-override-sync
        syncOverrideHandler!(floatingEvent, { colorMode: 'dark', pref: 'system' });
        const getEventAfterUnauthorized: typeof floatingEvent = { ...floatingEvent };
        getOverrideHandler!(getEventAfterUnauthorized);
        expect(getEventAfterUnauthorized.returnValue).toBeNull();

        // 2. Main window sets temp override -> broadcasts to floating, reflects in getOverride & startup snapshot, and syncs bg color
        syncOverrideHandler!(mainEvent, { colorMode: 'dark', pref: 'system' });

        const getEvent: typeof floatingEvent = { ...floatingEvent };
        getOverrideHandler!(getEvent);
        expect(getEvent.returnValue).toEqual({ colorMode: 'dark', pref: 'system' });

        const snapEvent: typeof floatingEvent = { ...floatingEvent };
        getThemeSnapshotHandler!(snapEvent);
        expect((snapEvent.returnValue as { colorMode?: string }).colorMode).toBe('dark');
        expect(floatingBgHistory[floatingBgHistory.length - 1]).toBe('#161513');
        expect(
          floatingWebContentsSent.some(
            (m) => m.channel === 'appearance:temp-override-changed' && (m.payload as { colorMode?: string })?.colorMode === 'dark',
          ),
        ).toBe(true);

        // 3. Changing settings.interface.colorModePref from 'system' -> 'light' reconciles stale override and syncs bg color to #FBF9F6
        const baseSettings = dbData.settings ?? structuredClone(DEFAULT_SETTINGS);
        dbData = {
          ...dbData,
          settings: {
            ...baseSettings,
            interface: {
              ...baseSettings.interface,
              colorModePref: 'light',
            },
          },
        };
        capturedHooks.onDbCollectionsWritten?.(['settings']);

        const getEventAfterSettingsChange: typeof floatingEvent = { ...floatingEvent };
        getOverrideHandler!(getEventAfterSettingsChange);
        expect(getEventAfterSettingsChange.returnValue).toBeNull();
        expect(floatingBgHistory[floatingBgHistory.length - 1]).toBe('#FBF9F6');

        // 4. nativeTheme 'updated' syncs background color when in system mode
        dbData = {
          ...dbData,
          settings: {
            ...baseSettings,
            interface: {
              ...baseSettings.interface,
              colorModePref: 'system',
            },
          },
        };
        mockNativeTheme.shouldUseDarkColors = true;
        for (const fn of nativeThemeListeners.get('updated') ?? []) {
          fn();
        }
        expect(floatingBgHistory[floatingBgHistory.length - 1]).toBe('#161513');

        // 5. onSqliteSwapped and onDatabaseCleared trigger background sync & stale override reconciliation
        mockNativeTheme.shouldUseDarkColors = false;
        dbData = {
          ...dbData,
          settings: {
            ...baseSettings,
            interface: {
              ...baseSettings.interface,
              colorModePref: 'light',
            },
          },
        };
        capturedHooks.onSqliteSwapped?.();
        expect(floatingBgHistory[floatingBgHistory.length - 1]).toBe('#FBF9F6');

        capturedHooks.onDatabaseCleared?.();
        expect(floatingBgHistory[floatingBgHistory.length - 1]).toBe('#FBF9F6');
      } finally {
        delete process.env.VITE_DEV_SERVER_URL;
      }
    });
  });
});
