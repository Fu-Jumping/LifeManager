// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrowserWindow as ElectronBrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import { mergeSettings } from '../../src/shared/settings';
import {
  resetIpcSenderRegistryForTests,
} from '../ipcSenderGuard';
import { createExportArtifactRegistry } from './exportArtifactRegistry';
import {
  cleanupAllExportWindows,
  createSummaryExportService,
  isUrlAllowedInLocalOnlyExport,
  stripRemoteMarkdownImagesForLocalOnly,
  SUMMARY_EXPORT_ERROR_CHANNEL,
  SUMMARY_EXPORT_GET_JOB_CHANNEL,
  SUMMARY_EXPORT_RESULT_CHANNEL,
  type SummaryExportRenderJobPayload,
} from './summaryExportService';

// Valid 1x1 non-black PNG data URL
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BASE64}`;
const VALID_THUMB_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

class FakeIpcMain {
  handlers = new Map<string, (...args: unknown[]) => unknown>();
  listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  handle(channel: string, handler: (...args: unknown[]) => unknown) {
    this.handlers.set(channel, handler);
  }

  removeHandler(channel: string) {
    this.handlers.delete(channel);
  }

  on(channel: string, listener: (...args: unknown[]) => void) {
    if (!this.listeners.has(channel)) {
      this.listeners.set(channel, new Set());
    }
    this.listeners.get(channel)!.add(listener);
  }

  removeListener(channel: string, listener: (...args: unknown[]) => void) {
    this.listeners.get(channel)?.delete(listener);
  }

  emit(channel: string, ...args: unknown[]) {
    for (const listener of Array.from(this.listeners.get(channel) ?? [])) {
      listener(...args);
    }
  }

  async invoke(channel: string, event: unknown, ...args: unknown[]) {
    const handler = this.handlers.get(channel);
    if (!handler) throw new Error(`No handler for ${channel}`);
    return await handler(event, ...args);
  }
}

class FakeWebContents extends EventEmitter {
  id: number;
  url = '';
  destroyed = false;
  zoomFactors: number[] = [];
  zoomLimits: Array<[number, number]> = [];
  beforeRequestHandler:
    | ((details: { url: string; webContentsId?: number }, cb: (res: { cancel?: boolean }) => void) => void)
    | null = null;
  session: {
    webRequest: {
      onBeforeRequest: (
        handler:
          | ((details: { url: string; webContentsId?: number }, cb: (res: { cancel?: boolean }) => void) => void)
          | null,
      ) => void;
    };
  };

  constructor(id: number) {
    super();
    this.id = id;
    this.session = {
      webRequest: {
        onBeforeRequest: (handler) => {
          this.beforeRequestHandler = handler;
        },
      },
    };
  }

  getURL() {
    return this.url;
  }

  isDestroyed() {
    return this.destroyed;
  }

  setZoomFactor(factor: number) {
    this.zoomFactors.push(factor);
  }

  setVisualZoomLevelLimits(min: number, max: number) {
    this.zoomLimits.push([min, max]);
  }

  setWindowOpenHandler() {
    // noop
  }
}

class FakeBrowserWindow extends EventEmitter {
  options: BrowserWindowConstructorOptions;
  webContents: FakeWebContents;
  destroyed = false;

  constructor(id: number, options: BrowserWindowConstructorOptions) {
    super();
    this.options = options;
    this.webContents = new FakeWebContents(id);
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.webContents.destroyed = true;
    this.emit('closed');
  }
}

const createBaseDBData = (): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [
    {
      id: 'f1',
      date: '2026-12-25',
      duration: 60,
      tag: '开发',
      startTime: '2026-12-25T09:00:00.000Z',
      endTime: '2026-12-25T10:00:00.000Z',
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
      deletedAt: null,
    },
  ],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-12-25': {
      date: '2026-12-25',
      lifeLog:
        '本地图 ![本地](C:\\Users\\demo\\diary.png) 与远端图 ![远端](https://evil.example/a.png) 与 UNC ![unc](\\\\server\\share\\x.png)',
      updatedAt: '2026-12-25T18:00:00.000Z',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [
    {
      id: 'd1',
      date: '2026-12-25',
      time: '12:15',
      type: 'lunch',
      name: '午饭',
      image: 'C:\\Users\\demo\\meal.jpg',
      tags: ['homemade'],
      createdAt: '2026-12-25T12:00:00.000Z',
      updatedAt: '2026-12-25T12:00:00.000Z',
    },
    {
      id: 'd2',
      date: '2026-12-25',
      time: '18:30',
      type: 'dinner',
      name: '晚饭',
      image: 'https://evil.example/meal.png',
      tags: ['restaurant'],
      createdAt: '2026-12-25T18:30:00.000Z',
      updatedAt: '2026-12-25T18:30:00.000Z',
    },
  ],
  dietFavorites: [],
  waterRecords: [],
  aiMemoryCards: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: mergeSettings({
    general: {
      theme: 'sky',
    },
    interface: {
      themeAccent: 'sky',
      colorModePref: 'dark',
    },
  }),
});

describe('summaryExportService (AI-06 / AI-07 / AI-08)', () => {
  const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
  let rootDir: string;
  let userDataDir: string;
  let exportDir: string;
  let nextWinId = 100;

  beforeEach(() => {
    process.env.VITE_DEV_SERVER_URL = 'http://127.0.0.1:5173';
    resetIpcSenderRegistryForTests();
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-sum-export-svc-'));
    userDataDir = path.join(rootDir, 'userdata');
    exportDir = path.join(rootDir, 'exports');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(exportDir, { recursive: true });
    nextWinId = 100;
  });

  afterEach(() => {
    cleanupAllExportWindows();
    resetIpcSenderRegistryForTests();
    if (prevDevUrl === undefined) {
      delete process.env.VITE_DEV_SERVER_URL;
    } else {
      process.env.VITE_DEV_SERVER_URL = prevDevUrl;
    }
    if (rootDir && fs.existsSync(rootDir)) {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('enforces all AI-06 window security & zoom guards, pre-authorizes local media, writes non-overwriting PNG, and registers artifact', async () => {
    const ipc = new FakeIpcMain();
    const registry = createExportArtifactRegistry({ getUserDataDir: () => userDataDir });
    const createdWindows: FakeBrowserWindow[] = [];
    const authorizeMediaPaths = vi.fn(async (paths: readonly string[]) => [...paths]);
    const deliveredPayloads: SummaryExportRenderJobPayload[] = [];

    const service = createSummaryExportService({
      getDBData: createBaseDBData,
      getUserDataDir: () => userDataDir,
      getResolvedThemeAndColorMode: () => ({ theme: 'sunset', colorMode: 'dark' }),
      artifactRegistry: registry,
      ipcMain: ipc as unknown as Parameters<typeof createSummaryExportService>[0]['ipcMain'],
      authorizeMediaPaths,
      createThumbnailDataUrl: (_buf, rendererThumb) => rendererThumb ?? VALID_THUMB_DATA_URL,
      validateRenderedPng: () => ({ ok: true, width: 2160, height: 3200 }),
      now: () => new Date('2026-12-25T19:00:00.000Z'),
      createBrowserWindow: (opts) => {
        const win = new FakeBrowserWindow(nextWinId++, opts);
        createdWindows.push(win);
        return win as unknown as ElectronBrowserWindow;
      },
      loadExportWindow: async (win, query) => {
        const fakeWin = win as unknown as FakeBrowserWindow;
        fakeWin.webContents.url = `http://127.0.0.1:5173/?summary-export=1&jobId=${query.jobId}`;
        fakeWin.webContents.emit('did-finish-load');

        const event = { sender: fakeWin.webContents, senderFrame: { parent: null } };
        const delivered = (await ipc.invoke(
          SUMMARY_EXPORT_GET_JOB_CHANNEL,
          event,
          query.jobId,
        )) as SummaryExportRenderJobPayload;
        deliveredPayloads.push(delivered);

        ipc.emit(SUMMARY_EXPORT_RESULT_CHANNEL, event, {
          jobId: query.jobId,
          dataUrl: VALID_PNG_DATA_URL,
          width: 2160,
          height: 3200,
          thumbnailDataUrl: VALID_THUMB_DATA_URL,
        });
      },
    });

    const firstRes = await service.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: exportDir,
      caller: 'internal-ai',
    });

    expect(firstRes.ok).toBe(true);
    if (!firstRes.ok || firstRes.degraded) throw new Error('expected non-degraded success');

    // 1. Window constructed without parent & with strict sandbox options
    expect(createdWindows).toHaveLength(1);
    const win = createdWindows[0]!;
    expect(win.options.parent).toBeUndefined();
    expect(win.options.show).toBe(false);
    expect(win.options.skipTaskbar).toBe(true);
    expect(win.options.focusable).toBe(false);
    expect(win.options.paintWhenInitiallyHidden).toBe(true);
    expect(win.options.width).toBe(1120);
    expect(win.options.height).toBe(900);
    expect(win.options.webPreferences?.sandbox).toBe(true);
    expect(win.options.webPreferences?.contextIsolation).toBe(true);
    expect(win.options.webPreferences?.nodeIntegration).toBe(false);

    // 2. Zoom factor forced to 1 before & after did-finish-load
    expect(win.webContents.zoomFactors.length).toBeGreaterThanOrEqual(2);
    expect(win.webContents.zoomFactors.every((z) => z === 1)).toBe(true);

    // 3. Explicit resolved theme & colorMode injected
    const deliveredPayload = deliveredPayloads[0];
    expect(deliveredPayload?.theme).toBe('sunset');
    expect(deliveredPayload?.colorMode).toBe('dark');

    // 4. Local media pre-authorized (UNC and https filtered out)
    expect(authorizeMediaPaths).toHaveBeenCalledTimes(1);
    const authorizedInput = authorizeMediaPaths.mock.calls[0]![0];
    expect(authorizedInput).toContain('C:/Users/demo/diary.png');
    expect(authorizedInput).toContain('C:/Users/demo/meal.jpg');
    expect(authorizedInput.some((p) => p.includes('evil.example') || p.includes('server'))).toBe(false);

    // 5. Window destroyed & no active job after completion
    expect(win.isDestroyed()).toBe(true);
    expect(service.hasActiveJob()).toBe(false);

    // 6. Artifact saved on disk & registered in whitelist with matching SHA-256
    expect(fs.existsSync(firstRes.resolvedOutputPath)).toBe(true);
    expect(firstRes.artifact.width).toBe(2160);
    expect(firstRes.artifact.height).toBe(3200);
    expect(firstRes.artifact.thumbnailDataUrl).toBe(VALID_THUMB_DATA_URL);
    const verifyRes = await registry.verifyFileMatchesArtifact(firstRes.artifact.artifactId);
    expect(verifyRes.ok).toBe(true);

    // 7. Second export to same dir must NOT overwrite first PNG (creates "(2)" suffix)
    const secondRes = await service.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: exportDir,
      caller: 'internal-ai',
    });
    expect(secondRes.ok).toBe(true);
    if (!secondRes.ok || secondRes.degraded) throw new Error('expected second success');
    expect(secondRes.resolvedOutputPath).not.toBe(firstRes.resolvedOutputPath);
    expect(secondRes.fileName).toContain('(2).png');
    expect(fs.existsSync(firstRes.resolvedOutputPath)).toBe(true);
    expect(fs.existsSync(secondRes.resolvedOutputPath)).toBe(true);
  });

  it('blocks all external HTTP/HTTPS requests for export window in localOnly mode while keeping local dev/media & main window untouched', async () => {
    expect(isUrlAllowedInLocalOnlyExport('https://evil.example/track.png', 'http://127.0.0.1:5173')).toBe(false);
    expect(isUrlAllowedInLocalOnlyExport('http://example.com/a.png', 'http://127.0.0.1:5173')).toBe(false);
    expect(isUrlAllowedInLocalOnlyExport('http://127.0.0.1:5173/index.html?summary-export=1', 'http://127.0.0.1:5173')).toBe(true);
    expect(isUrlAllowedInLocalOnlyExport('lifemanager-file://C/Users/demo/meal.jpg', null)).toBe(true);
    expect(isUrlAllowedInLocalOnlyExport('file:///C:/app/dist/index.html', null)).toBe(true);
    expect(stripRemoteMarkdownImagesForLocalOnly('A ![x](https://evil.example/a.png) B ![y](C:/a.png)')).toBe(
      'A [已省略网络图片：x] B ![y](C:/a.png)',
    );

    const ipc = new FakeIpcMain();
    const registry = createExportArtifactRegistry({ getUserDataDir: () => userDataDir });
    const capturedWins: FakeBrowserWindow[] = [];
    const observedPayloads: SummaryExportRenderJobPayload[] = [];
    let blockedRemoteInWindow = false;
    let allowedMainWindowRequest = false;

    const service = createSummaryExportService({
      getDBData: createBaseDBData,
      getUserDataDir: () => userDataDir,
      artifactRegistry: registry,
      ipcMain: ipc as unknown as Parameters<typeof createSummaryExportService>[0]['ipcMain'],
      validateRenderedPng: () => ({ ok: true, width: 1080, height: 1600 }),
      createThumbnailDataUrl: () => VALID_THUMB_DATA_URL,
      now: () => new Date('2026-12-25T19:00:00.000Z'),
      createBrowserWindow: (opts) => {
        const win = new FakeBrowserWindow(nextWinId++, opts);
        capturedWins.push(win);
        return win as unknown as ElectronBrowserWindow;
      },
      loadExportWindow: async (win, query) => {
        const fakeWin = win as unknown as FakeBrowserWindow;
        fakeWin.webContents.url = `http://127.0.0.1:5173/?summary-export=1&jobId=${query.jobId}`;
        const event = { sender: fakeWin.webContents, senderFrame: { parent: null } };

        // Probe webRequest blocker while export is active
        fakeWin.webContents.beforeRequestHandler?.(
          { url: 'https://evil.example/leak.png', webContentsId: fakeWin.webContents.id },
          (res) => {
            blockedRemoteInWindow = res.cancel === true;
          },
        );
        fakeWin.webContents.beforeRequestHandler?.(
          { url: 'https://api.openai.com/v1/chat', webContentsId: 99999 },
          (res) => {
            allowedMainWindowRequest = res.cancel !== true;
          },
        );

        const observed = (await ipc.invoke(
          SUMMARY_EXPORT_GET_JOB_CHANNEL,
          event,
          query.jobId,
        )) as SummaryExportRenderJobPayload;
        observedPayloads.push(observed);

        ipc.emit(SUMMARY_EXPORT_RESULT_CHANNEL, event, {
          jobId: query.jobId,
          dataUrl: VALID_PNG_DATA_URL,
          width: 1080,
          height: 1600,
        });
      },
    });

    const res = await service.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: exportDir,
      localOnly: true,
      caller: 'internal-ai',
    });

    expect(res.ok).toBe(true);
    expect(blockedRemoteInWindow).toBe(true);
    expect(allowedMainWindowRequest).toBe(true);
    // Blocker uninstalled in finally
    expect(capturedWins[0]?.webContents.beforeRequestHandler).toBeNull();
    // Remote URLs stripped from payload
    const observedPayload = observedPayloads[0];
    expect(observedPayload?.localOnly).toBe(true);
    if (observedPayload?.payload.template === 'daily') {
      expect(observedPayload.payload.payload.journal).not.toContain('https://evil.example');
      expect(observedPayload.payload.payload.journal).toContain('[已省略网络图片：远端]');
      expect(observedPayload.payload.payload.dietRecords[0]?.image).toBe('C:\\Users\\demo\\meal.jpg');
      expect(observedPayload.payload.payload.dietRecords[1]?.image).toBeUndefined();
    }
  });

  it('retries once with offscreen:true on render crash and degrades honestly to SVG+JSON when allowHeadlessDegrade is true (AI-07)', async () => {
    const ipc = new FakeIpcMain();
    const registry = createExportArtifactRegistry({ getUserDataDir: () => userDataDir });
    const offscreenFlags: Array<boolean> = [];

    // Case 1: Attempt 1 crashes, Attempt 2 (offscreen: true) succeeds
    let attempt = 0;
    const serviceRecover = createSummaryExportService({
      getDBData: createBaseDBData,
      getUserDataDir: () => userDataDir,
      artifactRegistry: registry,
      ipcMain: ipc as unknown as Parameters<typeof createSummaryExportService>[0]['ipcMain'],
      validateRenderedPng: () => ({ ok: true, width: 1080, height: 1400 }),
      createThumbnailDataUrl: () => VALID_THUMB_DATA_URL,
      now: () => new Date('2026-12-25T19:00:00.000Z'),
      createBrowserWindow: (opts) => {
        offscreenFlags.push(Boolean(opts.webPreferences?.offscreen));
        return new FakeBrowserWindow(nextWinId++, opts) as unknown as ElectronBrowserWindow;
      },
      loadExportWindow: async (win, query) => {
        const fakeWin = win as unknown as FakeBrowserWindow;
        fakeWin.webContents.url = `http://127.0.0.1:5173/?summary-export=1&jobId=${query.jobId}`;
        attempt += 1;
        if (attempt === 1) {
          fakeWin.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
          return;
        }
        const event = { sender: fakeWin.webContents, senderFrame: { parent: null } };
        ipc.emit(SUMMARY_EXPORT_RESULT_CHANNEL, event, {
          jobId: query.jobId,
          dataUrl: VALID_PNG_DATA_URL,
          width: 1080,
          height: 1400,
        });
      },
    });

    const recoveredRes = await serviceRecover.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: exportDir,
      allowHeadlessDegrade: true,
      caller: 'external-bridge',
    });

    expect(recoveredRes.ok).toBe(true);
    expect(recoveredRes.ok && recoveredRes.degraded).toBe(false);
    expect(offscreenFlags).toEqual([false, true]);

    // Case 2: Both normal and offscreen fail -> honest degraded SVG + payload, NO PNG written
    const degradeDir = path.join(rootDir, 'degrade-exports');
    fs.mkdirSync(degradeDir, { recursive: true });
    const degradeOffscreenFlags: Array<boolean> = [];
    const serviceDegrade = createSummaryExportService({
      getDBData: createBaseDBData,
      getUserDataDir: () => userDataDir,
      artifactRegistry: registry,
      ipcMain: ipc as unknown as Parameters<typeof createSummaryExportService>[0]['ipcMain'],
      now: () => new Date('2026-12-25T19:00:00.000Z'),
      createBrowserWindow: (opts) => {
        degradeOffscreenFlags.push(Boolean(opts.webPreferences?.offscreen));
        return new FakeBrowserWindow(nextWinId++, opts) as unknown as ElectronBrowserWindow;
      },
      loadExportWindow: async (win, query) => {
        const fakeWin = win as unknown as FakeBrowserWindow;
        fakeWin.webContents.url = `http://127.0.0.1:5173/?summary-export=1&jobId=${query.jobId}`;
        const event = { sender: fakeWin.webContents, senderFrame: { parent: null } };
        ipc.emit(SUMMARY_EXPORT_ERROR_CHANNEL, event, {
          jobId: query.jobId,
          errorCode: 'RENDERER_CRASHED',
          errorMessage: '无可用图形上下文',
        });
      },
    });

    const degradedRes = await serviceDegrade.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: degradeDir,
      allowHeadlessDegrade: true,
      caller: 'external-bridge',
    });

    expect(degradeOffscreenFlags).toEqual([false, true]);
    expect(degradedRes.ok).toBe(true);
    if (!degradedRes.ok || !degradedRes.degraded) throw new Error('expected degraded result');
    expect(degradedRes.degradedReason).toContain('无可用图形上下文');
    expect(degradedRes.payload.template).toBe('daily');
    expect(degradedRes.fallbackSvg).toContain('<svg ');
    expect(degradedRes.fallbackSvg).toContain('2026-12-25');
    // Must NOT forge any PNG on disk
    expect(fs.readdirSync(degradeDir)).toEqual([]);
  });

  it('serializes concurrent exports, exposes hasActiveJob(), and supports timeout & AbortSignal cancellation', async () => {
    const ipc = new FakeIpcMain();
    const registry = createExportArtifactRegistry({ getUserDataDir: () => userDataDir });
    const activeOrder: string[] = [];
    let releaseFirst: (() => void) | null = null;
    let jobCounter = 0;

    const service = createSummaryExportService({
      getDBData: createBaseDBData,
      getUserDataDir: () => userDataDir,
      artifactRegistry: registry,
      ipcMain: ipc as unknown as Parameters<typeof createSummaryExportService>[0]['ipcMain'],
      validateRenderedPng: () => ({ ok: true, width: 1080, height: 1200 }),
      createThumbnailDataUrl: () => VALID_THUMB_DATA_URL,
      loadTimeoutMs: 500,
      renderTimeoutMs: 500,
      now: () => new Date('2026-12-25T19:00:00.000Z'),
      createBrowserWindow: (opts) => new FakeBrowserWindow(nextWinId++, opts) as unknown as ElectronBrowserWindow,
      loadExportWindow: async (win, query) => {
        const fakeWin = win as unknown as FakeBrowserWindow;
        fakeWin.webContents.url = `http://127.0.0.1:5173/?summary-export=1&jobId=${query.jobId}`;
        const index = ++jobCounter;
        activeOrder.push(`start-${index}`);
        if (index === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        activeOrder.push(`end-${index}`);
        const event = { sender: fakeWin.webContents, senderFrame: { parent: null } };
        ipc.emit(SUMMARY_EXPORT_RESULT_CHANNEL, event, {
          jobId: query.jobId,
          dataUrl: VALID_PNG_DATA_URL,
          width: 1080,
          height: 1200,
        });
      },
    });

    const p1 = service.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: exportDir,
      caller: 'internal-ai',
    });
    const p2 = service.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: exportDir,
      caller: 'internal-ai',
    });

    // Wait for first job to start
    await vi.waitFor(() => {
      expect(releaseFirst).not.toBeNull();
    });
    expect(service.hasActiveJob()).toBe(true);
    expect(activeOrder).toEqual(['start-1']);

    releaseFirst!();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(activeOrder).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
    expect(service.hasActiveJob()).toBe(false);

    // Pre-aborted signal returns ABORTED immediately
    const ac = new AbortController();
    ac.abort();
    const abortRes = await service.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: exportDir,
      caller: 'internal-ai',
      signal: ac.signal,
    });
    expect(abortRes.ok).toBe(false);
    if (!abortRes.ok) expect(abortRes.errorCode).toBe('ABORTED');
  });

  it('rejects restricted windows and invalid/sensitive output directories before launching any hidden window', async () => {
    const ipc = new FakeIpcMain();
    const registry = createExportArtifactRegistry({ getUserDataDir: () => userDataDir });
    const createWinSpy = vi.fn();

    const service = createSummaryExportService({
      getDBData: createBaseDBData,
      getUserDataDir: () => userDataDir,
      artifactRegistry: registry,
      ipcMain: ipc as unknown as Parameters<typeof createSummaryExportService>[0]['ipcMain'],
      createBrowserWindow: createWinSpy,
      now: () => new Date('2026-12-25T19:00:00.000Z'), // Friday
    });

    // Mid-week weekly export is restricted
    const restrictedRes = await service.exportSummaryImage({
      template: 'weekly',
      date: '2026-12-25',
      outputDir: exportDir,
      caller: 'internal-ai',
    });
    expect(restrictedRes.ok).toBe(false);
    if (!restrictedRes.ok) {
      expect(restrictedRes.errorCode).toBe('WINDOW_RESTRICTED');
      expect(restrictedRes.window?.suggestedFallback?.template).toBe('range');
    }

    // Drive root / userDataDir outputDir rejected
    const badDirRes = await service.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: userDataDir,
      caller: 'internal-ai',
    });
    expect(badDirRes.ok).toBe(false);
    if (!badDirRes.ok) {
      expect(badDirRes.errorCode).toBe('INVALID_EXPORT_DIR');
    }

    expect(createWinSpy).not.toHaveBeenCalled();
  });

  it('prevents window respawn after cleanupAll(), uses isolated memory partition, strips obfuscated/ref remote images, and blocks SMB file://host', async () => {
    const {
      isUrlAllowedInLocalOnlyExport,
      sanitizeExportPayloadForLocalOnly,
      stripRemoteMarkdownImagesForLocalOnly,
    } = await import('./summaryExportService');

    expect(isUrlAllowedInLocalOnlyExport('file://evil.example/share/a.png', null)).toBe(false);
    expect(isUrlAllowedInLocalOnlyExport('file:///C:/Users/demo/meal.png', null)).toBe(true);

    const obfuscated = [
      '![obf](https&#x3a;//evil.example/a.png)',
      '![ctrl](ht&#x09;tps://evil.example/b.png)',
      '![ctrl2](<ht\ttps://evil.example/b2.png>)',
      '![bs1](\\\\evil.example/bs1.png)',
      '![bs2](\\/evil.example/bs2.png)',
      '![bs3](/\\evil.example/bs3.png)',
      '<img\n  src="https://evil.example/multi.png"\n  alt="multi"\n>',
      '`![keep-code](https://evil.example/code.png)`',
      '![ref][r1]',
      '![ref2][r2]',
      '[r1]: https://evil.example/c.png',
      '[r2]:\n  https://evil.example/c2.png',
    ].join('\n');
    const stripped = stripRemoteMarkdownImagesForLocalOnly(obfuscated);
    expect(stripped).toContain('`![keep-code](https://evil.example/code.png)`');
    expect(stripped.replace('`![keep-code](https://evil.example/code.png)`', '')).not.toContain('evil.example');
    expect(stripped).toContain('[已省略网络图片：obf]');
    expect(stripped).toContain('[已省略网络图片：ctrl]');
    expect(stripped).toContain('[已省略网络图片：ctrl2]');
    expect(stripped).toContain('[已省略网络图片：bs1]');
    expect(stripped).toContain('[已省略网络图片：bs2]');
    expect(stripped).toContain('[已省略网络图片：bs3]');
    expect(stripped).toContain('[已省略网络图片：ref]');
    expect(stripped).toContain('[已省略网络图片：ref2]');

    const sanitizedWeekly = sanitizeExportPayloadForLocalOnly({
      template: 'weekly',
      window: {
        allowed: true,
        template: 'weekly',
        startDate: '2026-12-21',
        endDate: '2026-12-27',
        fileNameToken: '2026-W52',
      },
      payload: {
        reviewContent: '![a](https://evil.example/1.png)',
        nextWeekPlan: '',
        stats: { totalFocus: 0, avgFocus: 0, completionRate: '0%' },
        habits: [],
        activeProjectCount: 0,
        usedSnapshotFallback: false,
        mediaPaths: [],
        aiReflection: {
          observations: [
            {
              dimension: '专注',
              status: '偏低',
              text: '![obs](https://evil.example/obs.png)',
              evidence: '<img\n  src="https://evil.example/ev.png">',
            },
          ],
          encouragement: '![enc](https://evil.example/enc.png)',
        },
      },
    } as unknown as Parameters<typeof sanitizeExportPayloadForLocalOnly>[0]);
    if (sanitizedWeekly.template === 'weekly') {
      expect(sanitizedWeekly.payload.aiReflection?.encouragement).not.toContain('evil.example');
      expect(sanitizedWeekly.payload.aiReflection?.observations[0]?.text).not.toContain('evil.example');
      expect(sanitizedWeekly.payload.aiReflection?.observations[0]?.evidence).not.toContain('evil.example');
    }

    const ipc = new FakeIpcMain();
    const registry = createExportArtifactRegistry({ getUserDataDir: () => userDataDir });
    const partitions: string[] = [];
    const seenColorModes: string[] = [];
    const protoRegistered = vi.fn();
    let triggerClose: (() => void) | null = null;
    const baseDb = createBaseDBData();
    baseDb.settings = {
      ...(baseDb.settings ?? {}),
      general: { ...(baseDb.settings?.general ?? {}), theme: 'dark' },
      interface: { ...(baseDb.settings?.interface ?? {}), colorModePref: 'light' },
    } as DBData['settings'];

    const service = createSummaryExportService({
      getDBData: () => baseDb,
      getUserDataDir: () => userDataDir,
      artifactRegistry: registry,
      ipcMain: ipc as unknown as Parameters<typeof createSummaryExportService>[0]['ipcMain'],
      registerProtocolForSession: protoRegistered,
      createBrowserWindow: (opts) => {
        partitions.push(String(opts.webPreferences?.partition ?? ''));
        const w = new FakeBrowserWindow(nextWinId++, opts);
        triggerClose = () => w.emit('closed');
        return w as unknown as ElectronBrowserWindow;
      },
      loadExportWindow: async (win, query) => {
        const fakeWin = win as unknown as FakeBrowserWindow;
        fakeWin.webContents.url = `http://127.0.0.1:5173/?summary-export=1&jobId=${query.jobId}`;
        const observed = (await ipc.invoke(
          SUMMARY_EXPORT_GET_JOB_CHANNEL,
          { sender: fakeWin.webContents, senderFrame: { parent: null } },
          query.jobId,
        )) as SummaryExportRenderJobPayload;
        seenColorModes.push(observed.colorMode);
        // Never emit result so cleanupAll() interrupts the in-flight attempt
      },
    });

    const pending = service.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: exportDir,
      caller: 'internal-ai',
    });

    await vi.waitFor(() => {
      expect(triggerClose).not.toBeNull();
    });
    expect(partitions[0]).toMatch(/^summary-export-/);
    expect(partitions[0]).not.toMatch(/^persist:/);
    expect(protoRegistered).toHaveBeenCalledTimes(1);
    expect(seenColorModes[0]).toBe('light');

    service.cleanupAll();
    const res = await pending;
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errorCode).toBe('ABORTED');
    expect(partitions).toHaveLength(1);

    const afterDispose = await service.exportSummaryImage({
      template: 'daily',
      date: '2026-12-25',
      outputDir: exportDir,
      caller: 'internal-ai',
    });
    expect(afterDispose.ok).toBe(false);
    if (!afterDispose.ok) expect(afterDispose.errorCode).toBe('ABORTED');
    expect(partitions).toHaveLength(1);
  });
});
