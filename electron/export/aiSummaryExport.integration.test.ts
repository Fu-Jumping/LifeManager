// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { BrowserWindow as ElectronBrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import { mergeSettings } from '../../src/shared/settings';
import { ensureSchema } from '../storage/schema';
import { resetIpcSenderRegistryForTests } from '../ipcSenderGuard';
import { isAllowedAppNavigation } from '../windowNavigationGuard';
import type { AgentStepRequest, AgentStepSuccess } from '../ai/agentToolTypes';
import type { AIProviderRegistry } from '../ai/providerRegistry';
import { createAIAgentService } from '../ai/agentRuntimeService';
import { createExternalAuditStore } from '../external/auditStore';
import { createBridgeAuthManager } from '../external/bridgeAuth';
import { createExternalBridgeServer, type ExternalBridgeServer } from '../external/bridgeServer';
import { createExternalAgentLeaseManager, type ExternalAgentLeaseManager } from '../external/leaseManager';
import { createFocusDeferralTray } from '../external/focusDeferralTray';
import { createMcpHttpHandler, type McpHttpHandler } from '../external/mcpServer';
import type { BatchUndoManager } from '../external/batchUndoManager';
import type { ExternalSnapshotService } from '../external/snapshotService';
import { createExportArtifactRegistry } from './exportArtifactRegistry';
import {
  cleanupAllExportWindows,
  createSummaryExportService,
  SUMMARY_EXPORT_ERROR_CHANNEL,
  SUMMARY_EXPORT_GET_JOB_CHANNEL,
  SUMMARY_EXPORT_RESULT_CHANNEL,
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
}

class FakeWebContents extends EventEmitter {
  id: number;
  url = '';
  destroyed = false;
  session = {
    webRequest: {
      onBeforeRequest: () => undefined,
    },
  };

  constructor(id: number) {
    super();
    this.id = id;
  }

  getURL() {
    return this.url;
  }

  isDestroyed() {
    return this.destroyed;
  }

  setZoomFactor() {
    // noop
  }

  setVisualZoomLevelLimits() {
    // noop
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

const createBaseDbData = (exportPath = ''): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: '完成 Wave 3A 总装集成',
      status: 'completed',
      planDate: '2026-12-25',
      isDailyPlan: true,
      timeSpent: 45,
      createdAt: '2026-12-25T08:00:00+08:00',
      updatedAt: '2026-12-25T11:30:00+08:00',
      quadrant: 'q1',
    },
  ],
  taskOccurrences: [],
  progressRecords: [],
  focusLogs: [
    {
      id: 'focus-1',
      date: '2026-12-25',
      duration: 45,
      tag: '开发',
      startTime: '2026-12-25T09:00:00+08:00',
      endTime: '2026-12-25T09:45:00+08:00',
      content: '主进程接线',
    },
  ],
  dailyStats: [],
  journals: {
    '2026-12-25': {
      date: '2026-12-25',
      lifeLog: '今天完成了总结图导出的端到端集成验证。',
      updatedAt: '2026-12-25T18:00:00+08:00',
    },
  },
  weeklyReviews: [],
  reflectionLetters: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  countdowns: [],
  habits: [],
  habitRecords: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: {
    ...mergeSettings(undefined),
    general: {
      ...mergeSettings(undefined).general,
      exportPath,
    },
  },
});

const createSequentialProviderRegistry = (
  responses: Array<(req: AgentStepRequest) => AgentStepSuccess>,
): AIProviderRegistry => {
  let stepIdx = 0;
  return {
    get: () => ({
      kind: 'openai-compatible',
      listModels: async () => [],
      validateConnection: async () => ({ surface: 'responses', message: 'ok' }),
      parseInput: async () => ({ surface: 'responses', message: 'ok', rawResult: {} }),
      runChat: async () => ({ surface: 'responses', message: 'ok', text: 'ok' }),
      runAgentStep: async (request) => {
        const handler = responses[Math.min(stepIdx, responses.length - 1)]!;
        stepIdx += 1;
        return handler(request);
      },
    }),
  };
};

describe('Wave 3A: AI summary export end-to-end integration', () => {
  const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
  const tempDirs: string[] = [];
  const openDbs: Database.Database[] = [];
  const runningServers: ExternalBridgeServer[] = [];
  const activeLeaseManagers: ExternalAgentLeaseManager[] = [];
  const activeMcpHandlers: McpHttpHandler[] = [];

  const makeTempDir = (prefix: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    cleanupAllExportWindows();
    resetIpcSenderRegistryForTests();
    if (prevDevUrl === undefined) {
      delete process.env.VITE_DEV_SERVER_URL;
    } else {
      process.env.VITE_DEV_SERVER_URL = prevDevUrl;
    }
    while (activeMcpHandlers.length > 0) {
      activeMcpHandlers.pop()?.close();
    }
    while (runningServers.length > 0) {
      await runningServers.pop()?.stop();
    }
    while (activeLeaseManagers.length > 0) {
      activeLeaseManagers.pop()?.dispose();
    }
    while (openDbs.length > 0) {
      try {
        openDbs.pop()?.close();
      } catch {
        // ignore
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    vi.restoreAllMocks();
  });

  const createWiredExportService = (opts: {
    getDBData: () => DBData;
    userDataDir: string;
    simulateRenderCrash?: boolean;
  }) => {
    process.env.VITE_DEV_SERVER_URL = 'http://127.0.0.1:5173';
    const ipc = new FakeIpcMain();
    const registry = createExportArtifactRegistry({
      getUserDataDir: () => opts.userDataDir,
      now: () => new Date('2026-12-25T19:00:00.000Z'),
    });
    let nextWinId = 100;
    const service = createSummaryExportService({
      getDBData: opts.getDBData,
      getUserDataDir: () => opts.userDataDir,
      getResolvedThemeAndColorMode: () => ({ theme: 'emerald', colorMode: 'light' }),
      artifactRegistry: registry,
      ipcMain: ipc as unknown as Parameters<typeof createSummaryExportService>[0]['ipcMain'],
      createBrowserWindow: (winOpts) =>
        new FakeBrowserWindow(nextWinId++, winOpts) as unknown as ElectronBrowserWindow,
      loadExportWindow: async (win, query) => {
        const fakeWin = win as unknown as FakeBrowserWindow;
        fakeWin.webContents.url = `http://127.0.0.1:5173/?summary-export=1&jobId=${encodeURIComponent(query.jobId)}`;
        const ipcEvent = { sender: fakeWin.webContents, senderFrame: { parent: null } };
        queueMicrotask(() => {
          fakeWin.webContents.emit('did-finish-load');
          if (opts.simulateRenderCrash) {
            ipc.emit(
              SUMMARY_EXPORT_ERROR_CHANNEL,
              ipcEvent,
              {
                jobId: query.jobId,
                errorCode: 'RENDERER_CRASHED',
                errorMessage: '无头环境 GPU 合成器不可用',
              },
            );
            return;
          }
          const getPayloadHandler = ipc.handlers.get(SUMMARY_EXPORT_GET_JOB_CHANNEL);
          expect(getPayloadHandler).toBeTypeOf('function');
          ipc.emit(
            SUMMARY_EXPORT_RESULT_CHANNEL,
            ipcEvent,
            {
              jobId: query.jobId,
              dataUrl: VALID_PNG_DATA_URL,
              width: 1080,
              height: 1920,
              thumbnailDataUrl: VALID_THUMB_DATA_URL,
            },
          );
        });
      },
      authorizeMediaPaths: async () => [],
      validateRenderedPng: () => ({ ok: true, width: 1080, height: 1920 }),
      createThumbnailDataUrl: (_buf, fallback) => fallback || VALID_THUMB_DATA_URL,
      now: () => new Date('2026-12-25T19:00:00.000Z'),
    });

    return { registry, service };
  };

  it('Internal AI Tier A: auto-exports PNG with exportArtifact trace and safely deletes PNG on undo', async () => {
    const userDataDir = makeTempDir('lm-w3a-ud-');
    const exportDir = makeTempDir('lm-w3a-exp-');
    const managedDefaultDir = path.join(makeTempDir('lm-w3a-docs-'), '青竹', 'Exports');
    const dbData = createBaseDbData(exportDir);
    const sqlite = new Database(':memory:');
    openDbs.push(sqlite);
    ensureSchema(sqlite);

    const { registry, service } = createWiredExportService({
      getDBData: () => dbData,
      userDataDir,
    });

    const providerRegistry = createSequentialProviderRegistry([
      () => ({
        surface: 'chat-completions',
        message: 'ok',
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'call-export-a',
            name: 'summary.export_image',
            argumentsRaw: JSON.stringify({ template: 'daily', date: '2026-12-25' }),
          },
        ],
        usage: { promptTokens: 100, completionTokens: 20 },
      }),
      () => ({
        surface: 'chat-completions',
        message: 'ok',
        text: '已经为你导出 2026-12-25 的每日总结图。',
        finishReason: 'stop',
        toolCalls: [],
        usage: { promptTokens: 120, completionTokens: 30 },
      }),
    ]);

    const agentService = createAIAgentService({
      getSnapshot: () => dbData,
      getSqliteDatabase: () => sqlite,
      getApiKey: () => 'test-key',
      registry: providerRegistry,
      summaryExportService: service,
      exportArtifactRegistry: registry,
      getUserDataDir: () => userDataDir,
      getDefaultManagedExportDir: () => managedDefaultDir,
      getResolvedThemeAndColorMode: () => ({ theme: 'emerald', colorMode: 'light' }),
      isHeadlessMode: () => false,
      now: () => '2026-12-25T19:00:00+08:00',
      onStreamDelta: () => undefined,
    });

    const runResult = await agentService.run({
      runId: 'run-tier-a',
      sessionId: 'sess-tier-a',
      assistantMessageId: 'msg-tier-a',
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      input: '帮我导出今天的每日总结图',
      nowIso: '2026-12-25T19:00:00+08:00',
    });

    expect(runResult.ok).toBe(true);
    expect(runResult.status).toBe('completed');
    const exportTrace = runResult.toolTrace.find((item) => item.toolName === 'summary.export_image');
    expect(exportTrace).toBeDefined();
    expect(exportTrace?.status).toBe('succeeded');
    expect(exportTrace?.exportArtifact).toBeDefined();
    expect(exportTrace?.exportArtifact?.template).toBe('daily');
    expect(exportTrace?.exportArtifact?.templateLabel).toBe('每日总结');
    expect(exportTrace?.exportArtifact?.rangeLabel).toBe('2026-12-25');
    expect(exportTrace?.exportArtifact?.thumbnailDataUrl).toBe(VALID_THUMB_DATA_URL);
    expect(exportTrace?.undoToken).toBeTruthy();

    const exportedFilePath = exportTrace!.exportArtifact!.filePath;
    const artifactId = exportTrace!.exportArtifact!.artifactId;
    expect(path.dirname(exportedFilePath)).toBe(path.resolve(exportDir));
    expect(fs.existsSync(exportedFilePath)).toBe(true);
    expect(registry.getById(artifactId)).not.toBeNull();

    // Execute safe undo via agentService.undo
    const undoRes = await agentService.undo({
      undoToken: exportTrace!.undoToken!,
      toolName: 'summary.export_image',
    });
    expect(undoRes.ok).toBe(true);
    expect(fs.existsSync(exportedFilePath)).toBe(false);
    expect(registry.getById(artifactId)).toBeNull();
  });

  it('Internal AI Tier B: pauses for approval when exportPath is empty or incognito, then exports on resume', async () => {
    const userDataDir = makeTempDir('lm-w3a-ud-b-');
    const managedDefaultDir = path.join(makeTempDir('lm-w3a-docs-b-'), '青竹', 'Exports');
    const dbData = createBaseDbData(''); // 未配置 exportPath -> Tier B
    const sqlite = new Database(':memory:');
    openDbs.push(sqlite);
    ensureSchema(sqlite);

    const { registry, service } = createWiredExportService({
      getDBData: () => dbData,
      userDataDir,
    });

    const providerRegistry = createSequentialProviderRegistry([
      () => ({
        surface: 'chat-completions',
        message: 'ok',
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'call-export-b',
            name: 'summary.export_image',
            argumentsRaw: JSON.stringify({ template: 'daily', date: '2026-12-25' }),
          },
        ],
        usage: { promptTokens: 100, completionTokens: 20 },
      }),
      () => ({
        surface: 'chat-completions',
        message: 'ok',
        text: '已确认并导出每日总结图到默认目录。',
        finishReason: 'stop',
        toolCalls: [],
        usage: { promptTokens: 120, completionTokens: 30 },
      }),
    ]);

    const agentService = createAIAgentService({
      getSnapshot: () => dbData,
      getSqliteDatabase: () => sqlite,
      getApiKey: () => 'test-key',
      registry: providerRegistry,
      summaryExportService: service,
      exportArtifactRegistry: registry,
      getUserDataDir: () => userDataDir,
      getDefaultManagedExportDir: () => managedDefaultDir,
      getResolvedThemeAndColorMode: () => ({ theme: 'emerald', colorMode: 'light' }),
      isHeadlessMode: () => false,
      now: () => '2026-12-25T19:00:00+08:00',
      onStreamDelta: () => undefined,
    });

    const firstRun = await agentService.run({
      runId: 'run-tier-b',
      sessionId: 'sess-tier-b',
      assistantMessageId: 'msg-tier-b',
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      input: '帮我导出今天的总结图',
      nowIso: '2026-12-25T19:00:00+08:00',
    });

    expect(firstRun.status).toBe('awaiting_approval');
    expect(firstRun.pendingActions).toHaveLength(1);
    const pendingDraft = firstRun.pendingActions![0]!;
    expect(pendingDraft.toolName).toBe('summary.export_image');
    expect(pendingDraft.exportPreview).toBeDefined();
    expect(pendingDraft.exportPreview?.template).toBe('daily');
    expect(pendingDraft.exportPreview?.targetDir).toBe(path.resolve(managedDefaultDir));
    expect(pendingDraft.exportPreview?.expectedFileName).toMatch(/\.png$/);
    expect(fs.existsSync(managedDefaultDir)).toBe(false);

    const resumed = await agentService.resume({
      runId: 'run-tier-b',
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      approvedToolCallIds: [pendingDraft.toolCallId],
      nowIso: '2026-12-25T19:01:00+08:00',
    });

    expect(resumed.ok).toBe(true);
    expect(resumed.status).toBe('completed');
    const exportTrace = resumed.toolTrace.find(
      (item) => item.toolName === 'summary.export_image' && item.status === 'succeeded',
    );
    expect(exportTrace?.exportArtifact).toBeDefined();
    expect(fs.existsSync(exportTrace!.exportArtifact!.filePath)).toBe(true);
    expect(path.dirname(exportTrace!.exportArtifact!.filePath)).toBe(path.resolve(managedDefaultDir));

    // Incognito mode with valid exportPath also forces Tier B
    const validExportDir = makeTempDir('lm-w3a-incog-exp-');
    const dbDataWithDir = createBaseDbData(validExportDir);
    const incogProvider = createSequentialProviderRegistry([
      () => ({
        surface: 'chat-completions',
        message: 'ok',
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'call-export-incog',
            name: 'summary.export_image',
            argumentsRaw: JSON.stringify({ template: 'daily', date: '2026-12-25' }),
          },
        ],
        usage: { promptTokens: 80, completionTokens: 20 },
      }),
    ]);
    const incogAgent = createAIAgentService({
      getSnapshot: () => dbDataWithDir,
      getSqliteDatabase: () => sqlite,
      getApiKey: () => 'test-key',
      registry: incogProvider,
      summaryExportService: service,
      exportArtifactRegistry: registry,
      getUserDataDir: () => userDataDir,
      getDefaultManagedExportDir: () => managedDefaultDir,
      now: () => '2026-12-25T19:05:00+08:00',
      onStreamDelta: () => undefined,
    });

    const incogRun = await incogAgent.run({
      runId: 'run-incog-b',
      sessionId: 'incognito:sess-1',
      assistantMessageId: 'msg-incog-1',
      incognito: true,
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      input: '导出今天的总结图',
      nowIso: '2026-12-25T19:05:00+08:00',
    });

    expect(incogRun.status).toBe('awaiting_approval');
    expect(incogRun.pendingActions?.[0]?.exportPreview?.reason).toContain('无痕');
  });

  it('External AI export scope: rejects when allowExport=false, executes without write lease/snapshot & audits when allowExport=true, and degrades honestly in headless failure', async () => {
    const userDataDir = makeTempDir('lm-w3a-ext-ud-');
    const exportDir = makeTempDir('lm-w3a-ext-exp-');
    const managedDefaultDir = path.join(makeTempDir('lm-w3a-ext-docs-'), '青竹', 'Exports');
    const dbData = createBaseDbData(exportDir);

    const { registry, service } = createWiredExportService({
      getDBData: () => dbData,
      userDataDir,
    });

    const agentService = createAIAgentService({
      getSnapshot: () => dbData,
      getSqliteDatabase: () => null,
      summaryExportService: service,
      exportArtifactRegistry: registry,
      getUserDataDir: () => userDataDir,
      getDefaultManagedExportDir: () => managedDefaultDir,
      getResolvedThemeAndColorMode: () => ({ theme: 'emerald', colorMode: 'light' }),
      isHeadlessMode: () => false,
      now: () => '2026-12-25T19:00:00+08:00',
    });

    const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
    const captureSnapshotSpy = vi.fn();
    const beginBatchSpy = vi.fn();
    const snapshotService = {
      captureSnapshot: captureSnapshotSpy,
      restoreSnapshot: vi.fn(),
      deleteSnapshot: vi.fn(),
      getSnapshotPath: vi.fn(),
      recordPostBatchWatermark: vi.fn(),
      checkPostBatchConflict: vi.fn(),
    } as unknown as ExternalSnapshotService;
    const batchUndoManager = {
      beginBatch: beginBatchSpy,
      recordMutation: vi.fn(),
      commitBatch: vi.fn(),
      rollbackBatch: vi.fn(),
      undoBatch: vi.fn(),
      getBatch: vi.fn(),
      listBatches: vi.fn(async () => []),
    } as unknown as BatchUndoManager;
    const focusDeferralTray = createFocusDeferralTray({
      persistFocusSession: async () => undefined,
      persistPath: path.join(userDataDir, 'tray.json'),
    });

    let sawWriteLeaseDuringExport = false;
    let humanEditThrewDuringExport = false;

    const leaseManager = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray,
      getDBData: () => dbData,
      getUserDataDir: () => userDataDir,
      getDefaultManagedExportDir: () => managedDefaultDir,
      executeToolCall: async (call, ctx) => {
        if (leaseManager.isWriteLeaseActive()) {
          sawWriteLeaseDuringExport = true;
        }
        try {
          leaseManager.assertCanHumanEdit('test-human-edit');
        } catch {
          humanEditThrewDuringExport = true;
        }
        return agentService.getToolBus().executeToolCall(call, ctx);
      },
      getToolMeta: (name) => {
        const tool = agentService.getToolBus().getTool(name);
        return tool
          ? { readOnly: tool.readOnly || tool.riskTier === 'read', riskTier: tool.riskTier, internalOnly: tool.internalOnly === true }
          : undefined;
      },
      now: () => '2026-12-25T19:00:00+08:00',
    });
    activeLeaseManagers.push(leaseManager);

    const authManager = createBridgeAuthManager({
      initialPolicies: {
        claude: { enabled: true, scope: 'read', allowExport: false },
      },
    });
    const mcpHandler = createMcpHttpHandler({
      executor: leaseManager,
      listToolDefinitions: () => agentService.getToolBus().listDefinitions(),
      getTool: (name) => agentService.getToolBus().getTool(name),
      resolveClientPolicy: (clientId) => authManager.getClientPolicy(clientId),
    });
    activeMcpHandlers.push(mcpHandler);

    const server = createExternalBridgeServer({
      userDataDir,
      port: 0,
      mode: 'gui',
      authManager,
      executor: leaseManager,
      mcpHandler: (req, res, ctx) =>
        mcpHandler.handleHttpRequest(req, res, {
          clientId: ctx.clientId,
          scope: ctx.scope,
          allowExport: ctx.allowExport,
          allowedGroups: ctx.allowedGroups,
          tokenType: ctx.tokenType,
        }),
    });
    runningServers.push(server);
    const started = await server.start();

    // 1. Default allowExport=false -> HTTP 403 EXPORT_SCOPE_REQUIRED
    const deniedRes = await fetch(`${started.baseUrl}/v1/tools/call`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${started.token}`,
        'Content-Type': 'application/json',
        'X-LM-Client-Id': 'claude',
      },
      body: JSON.stringify({
        toolName: 'summary.export_image',
        args: { template: 'daily', date: '2026-12-25' },
      }),
    });
    expect(deniedRes.status).toBe(403);
    const deniedJson = (await deniedRes.json()) as { ok: boolean; errorCode?: string };
    expect(deniedJson.ok).toBe(false);
    expect(deniedJson.errorCode).toBe('EXPORT_SCOPE_REQUIRED');

    // 2. Enable allowExport=true while keeping scope='read'
    authManager.updateClientPolicy('claude', { allowExport: true });

    // 2a. Narrowing header X-LM-Export-Scope: 0 still blocks
    const narrowedRes = await fetch(`${started.baseUrl}/v1/tools/call`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${started.token}`,
        'Content-Type': 'application/json',
        'X-LM-Client-Id': 'claude',
        'X-LM-Export-Scope': '0',
      },
      body: JSON.stringify({
        toolName: 'summary.export_image',
        args: { template: 'daily', date: '2026-12-25' },
      }),
    });
    expect(narrowedRes.status).toBe(403);
    expect(((await narrowedRes.json()) as { errorCode?: string }).errorCode).toBe('EXPORT_SCOPE_REQUIRED');

    // 2b. Dry-run succeeds with willRequireLease=false and writes no file
    const dryRunRes = await fetch(`${started.baseUrl}/v1/tools/call`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${started.token}`,
        'Content-Type': 'application/json',
        'X-LM-Client-Id': 'claude',
      },
      body: JSON.stringify({
        toolName: 'summary.export_image',
        args: { template: 'daily', date: '2026-12-25' },
        context: { dryRun: true },
      }),
    });
    expect(dryRunRes.status).toBe(200);
    const dryRunJson = (await dryRunRes.json()) as {
      ok: boolean;
      dryRunSummary?: { willRequireLease: boolean; affectedPaths: string[] };
    };
    expect(dryRunJson.ok).toBe(true);
    expect(dryRunJson.dryRunSummary?.willRequireLease).toBe(false);
    expect(dryRunJson.dryRunSummary?.affectedPaths[0]).toContain('.png');
    expect(fs.readdirSync(exportDir)).toHaveLength(0);

    // 2c. Real external export succeeds on scope='read' with allowExport=true, ZERO write lease / snapshot
    const exportRes = await fetch(`${started.baseUrl}/v1/tools/call`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${started.token}`,
        'Content-Type': 'application/json',
        'X-LM-Client-Id': 'claude',
      },
      body: JSON.stringify({
        toolName: 'summary.export_image',
        args: { template: 'daily', date: '2026-12-25' },
      }),
    });
    expect(exportRes.status).toBe(200);
    const exportJson = (await exportRes.json()) as {
      ok: boolean;
      outcome?: { kind: string; data?: { resolvedOutputPath?: string; sha256?: string; byteSize?: number } };
    };
    expect(exportJson.ok).toBe(true);
    expect(exportJson.outcome?.kind).toBe('ok');
    const savedPath = exportJson.outcome?.data?.resolvedOutputPath ?? '';
    expect(fs.existsSync(savedPath)).toBe(true);
    expect(captureSnapshotSpy).not.toHaveBeenCalled();
    expect(beginBatchSpy).not.toHaveBeenCalled();
    expect(sawWriteLeaseDuringExport).toBe(false);
    expect(humanEditThrewDuringExport).toBe(false);
    expect(leaseManager.getLeaseState().mode).toBe('idle');
    expect(leaseManager.getLeaseState().readCountActive).toBe(0);

    // Audit log contains structured export metadata
    const audits = await auditStore.listAuditEntries(20);
    const exportAudit = audits.find(
      (entry) => entry.toolName === 'summary.export_image' && entry.outcome === 'ok',
    );
    expect(exportAudit).toBeDefined();
    expect(exportAudit?.clientId).toBe('claude');
    expect(exportAudit?.batchId).toBeNull();
    expect(exportAudit?.meta).toMatchObject({
      template: 'daily',
      dateRange: '2026-12-25',
      resolvedOutputPath: savedPath,
      degraded: false,
    });
    expect(exportAudit?.meta?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((exportAudit?.meta?.byteSize ?? 0)).toBeGreaterThan(0);

    // 3. Headless render failure degrades honestly to JSON + SVG with meta.degraded=true
    const headlessUserData = makeTempDir('lm-w3a-hl-ud-');
    const headlessExportDir = makeTempDir('lm-w3a-hl-exp-');
    const headlessDbData = createBaseDbData(headlessExportDir);
    const { registry: hlReg, service: hlService } = createWiredExportService({
      getDBData: () => headlessDbData,
      userDataDir: headlessUserData,
      simulateRenderCrash: true,
    });
    const hlAgent = createAIAgentService({
      getSnapshot: () => headlessDbData,
      getSqliteDatabase: () => null,
      summaryExportService: hlService,
      exportArtifactRegistry: hlReg,
      getUserDataDir: () => headlessUserData,
      getDefaultManagedExportDir: () => managedDefaultDir,
      isHeadlessMode: () => true,
      now: () => '2026-12-25T19:00:00+08:00',
    });
    const hlAuditStore = createExternalAuditStore({ getUserDataDir: () => headlessUserData });
    const hlLease = createExternalAgentLeaseManager({
      auditStore: hlAuditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray: createFocusDeferralTray({
        persistFocusSession: async () => undefined,
        persistPath: path.join(headlessUserData, 'tray.json'),
      }),
      getDBData: () => headlessDbData,
      executeToolCall: (call, ctx) => hlAgent.getToolBus().executeToolCall(call, ctx),
      now: () => '2026-12-25T19:00:00+08:00',
    });
    activeLeaseManagers.push(hlLease);

    const degradedResp = await hlLease.executeExportTool({
      toolName: 'summary.export_image',
      args: { template: 'daily', date: '2026-12-25' },
      context: { clientId: 'codex', scope: 'read', allowExport: true },
    });
    expect(degradedResp.ok).toBe(true);
    expect(degradedResp.outcome?.kind).toBe('ok');
    if (degradedResp.outcome?.kind === 'ok') {
      const data = degradedResp.outcome.data as {
        degraded?: boolean;
        fallbackSvg?: string;
        payload?: unknown;
      };
      expect(data.degraded).toBe(true);
      expect(data.fallbackSvg).toContain('<svg');
      expect(data.payload).toBeDefined();
    }
    expect(fs.readdirSync(headlessExportDir)).toHaveLength(0);
    const hlAudits = await hlAuditStore.listAuditEntries(5);
    expect(hlAudits[0]?.meta?.degraded).toBe(true);
  });

  it('windowNavigationGuard: blocks ?summary-export=1 on main window and isolates summary-export window', () => {
    const origins = new Set(['http://127.0.0.1:5173']);
    const files = new Set<string>();

    // Main window rejects ?summary-export=1
    expect(
      isAllowedAppNavigation('http://127.0.0.1:5173/?summary-export=1&jobId=123', origins, files, undefined, true),
    ).toBe(false);
    expect(
      isAllowedAppNavigation('http://127.0.0.1:5173/', origins, files, undefined, true),
    ).toBe(true);

    // Summary-export window permits ?summary-export=1&jobId=123 and rejects switching aux mode
    expect(
      isAllowedAppNavigation(
        'http://127.0.0.1:5173/?summary-export=1&jobId=123',
        origins,
        files,
        { 'summary-export': '1' },
      ),
    ).toBe(true);
    expect(
      isAllowedAppNavigation(
        'http://127.0.0.1:5173/?summary-export=1&notes-export=1',
        origins,
        files,
        { 'summary-export': '1' },
      ),
    ).toBe(false);
    expect(
      isAllowedAppNavigation(
        'http://127.0.0.1:5173/',
        origins,
        files,
        { 'summary-export': '1' },
      ),
    ).toBe(false);
  });
});
