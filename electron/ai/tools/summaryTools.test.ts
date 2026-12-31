// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSummaryExportPayload } from '../../../src/shared/summaryAggregation';
import { mergeSettings } from '../../../src/shared/settings';
import type { DBData, Task } from '../../../src/types';
import type { AgentExportArtifact, AgentToolTraceItem } from '../../../src/types/aiAgent';
import type {
  SummaryExportRequest,
  SummaryExportResult,
  SummaryExportService,
} from '../../export/summaryExportService';
import { executeToolCallBatch } from '../agent/toolExecutor';
import type { AgentLoopDeps, LoopExecutionState } from '../agent/runPreflight';
import { createAgentToolRegistry } from './toolRegistry';
import { createSummaryTools } from './summaryTools';
import { parseTypedUndoToken } from './undoTypes';

const NOW_ISO = '2026-12-25T15:30:00.000Z';
const tempDirs: string[] = [];

const makeTempDir = async (prefix: string): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
});

const createSeedDb = (overrides?: {
  exportPath?: string;
  allowLocalRecordsRead?: boolean;
  autoLowRiskWrites?: boolean;
  outboundPolicy?: 'local-only' | 'query-only' | 'confirm-local';
}): DBData => {
  const settings = mergeSettings({
    general: {
      username: '测试用户',
      theme: 'emerald',
      exportPath: overrides?.exportPath ?? '',
    },
    schedule: {
      dayStartHour: 4,
      startOfWeek: 1,
    },
    ai: {
      allowLocalRecordsRead: overrides?.allowLocalRecordsRead ?? true,
      autoLowRiskWrites: overrides?.autoLowRiskWrites ?? true,
      outboundPolicy: overrides?.outboundPolicy ?? 'query-only',
    },
  });

  return {
    tasks: [
      {
        id: 't-1',
        title: '完成总结导图联调',
        status: 'completed',
        scene: 'study',
        quadrant: 'q1',
        planDate: '2026-12-25',
        startDate: '2026-12-25',
        dateMode: 'single',
        isDailyPlan: true,
        timeSpent: 45,
        createdAt: '2026-12-25T08:00:00.000Z',
        updatedAt: '2026-12-25T10:00:00.000Z',
      } as Task,
    ],
    habits: [],
    habitRecords: [],
    focusLogs: [
      {
        id: 'f-1',
        date: '2026-12-25',
        duration: 2700,
        startTime: '2026-12-25T09:00:00.000Z',
        endTime: '2026-12-25T09:45:00.000Z',
        tag: '开发',
        taskId: 't-1',
      },
    ],
    progressRecords: [],
    countdowns: [],
    journals: {
      '2026-12-25': {
        date: '2026-12-25',
        lifeLog: '今天把共享聚合层和导出工具完整接通了，心情很踏实。',
        showInLibrary: true,
        updatedAt: '2026-12-25T14:00:00.000Z',
      },
    },
    dailyStats: [],
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [],
    sleepRecords: [],
    dietRecords: [],
    dietFavorites: [],
    waterRecords: [],
    reflectionLetters: [],
    settings,
  };
};

const createMockArtifact = (
  outputDir: string,
  fileName = '每日总结_2026-12-25.png',
): { artifact: AgentExportArtifact; sha256: string; byteSize: number } => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
  const sha256 = createHash('sha256').update(pngBytes).digest('hex');
  const filePath = path.join(outputDir, fileName);
  return {
    sha256,
    byteSize: pngBytes.byteLength,
    artifact: {
      artifactId: 'art-001',
      template: 'daily',
      templateLabel: '每日总结',
      rangeLabel: '2026-12-25',
      fileName,
      filePath,
      dirDisplayPath: outputDir,
      width: 1080,
      height: 1920,
      byteSize: pngBytes.byteLength,
      thumbnailDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      createdAt: NOW_ISO,
    },
  };
};

describe('summaryTools (summary.get_export_payload & summary.export_image)', () => {
  it('summary.get_export_payload returns 100% parity payload, window status, and read-only hasExportPath without leaking raw path', async () => {
    const validDir = await makeTempDir('lm-summary-read-');
    const db = createSeedDb({ exportPath: validDir });
    const bus = createAgentToolRegistry(createSummaryTools({ getSnapshot: () => db, now: () => NOW_ISO }));

    const outcome = await bus.executeToolCall(
      { id: 'c1', name: 'summary.get_export_payload', args: { template: 'daily', date: '2026-12-25' } },
      { runId: 'r1', sessionId: 's1', nowIso: NOW_ISO, userInput: '汇总今天数据' },
    );

    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;

    const expected = buildSummaryExportPayload(db, { template: 'daily', date: '2026-12-25' }, { nowIso: NOW_ISO });
    const data = outcome.data as {
      template: string;
      window: { allowed: boolean; startDate: string };
      payload: unknown;
      hasExportPath: boolean;
    };

    expect(data.template).toBe('daily');
    expect(data.window).toEqual(expected.window);
    expect(data.payload).toEqual(expected.payload);
    expect(data.hasExportPath).toBe(true);
    expect(JSON.stringify(data)).not.toContain(validDir);

    // Mid-week Friday (2026-12-25, startOfWeek=1 -> Mon..Sun): weekly export is restricted with suggestedFallback
    const weeklyOutcome = await bus.executeToolCall(
      { id: 'c2', name: 'summary.get_export_payload', args: { template: 'weekly', date: '2026-12-25' } },
      { runId: 'r1', sessionId: 's1', nowIso: NOW_ISO, userInput: '看本周汇总' },
    );
    expect(weeklyOutcome.kind).toBe('ok');
    if (weeklyOutcome.kind === 'ok') {
      const wData = weeklyOutcome.data as {
        window: { allowed: boolean; suggestedFallback?: { template: string; startDate: string; endDate: string } };
      };
      expect(wData.window.allowed).toBe(false);
      expect(wData.window.suggestedFallback).toEqual({
        template: 'range',
        startDate: '2026-12-21',
        endDate: '2026-12-25',
      });
    }
  });

  it('blocks both summary tools when settings.ai.allowLocalRecordsRead is false', async () => {
    const validDir = await makeTempDir('lm-summary-priv-');
    const db = createSeedDb({ exportPath: validDir, allowLocalRecordsRead: false });
    const exportMock = vi.fn();
    const service: SummaryExportService = {
      exportSummaryImage: exportMock,
      hasActiveJob: () => false,
      cleanupAll: () => {},
    };
    const bus = createAgentToolRegistry(
      createSummaryTools({ getSnapshot: () => db, summaryExportService: service, now: () => NOW_ISO }),
    );

    const readOut = await bus.executeToolCall(
      { id: 'c1', name: 'summary.get_export_payload', args: { template: 'daily', date: '2026-12-25' } },
      { runId: 'r1', sessionId: 's1', nowIso: NOW_ISO, userInput: '汇总今天' },
    );
    expect(readOut.kind).toBe('blocked');
    if (readOut.kind === 'blocked') {
      expect(readOut.code).toBe('permission_denied');
    }

    const expOut = await bus.executeToolCall(
      { id: 'c2', name: 'summary.export_image', args: { template: 'daily', date: '2026-12-25' } },
      { runId: 'r1', sessionId: 's1', nowIso: NOW_ISO, userInput: '导出今天总结图' },
    );
    expect(expOut.kind).toBe('blocked');
    if (expOut.kind === 'blocked') {
      expect(expOut.code).toBe('permission_denied');
    }
    expect(exportMock).not.toHaveBeenCalled();
  });

  it('rejects any arbitrary disk path arguments (outputPath / dirPath / filePath / savePath / dir / path)', async () => {
    const validDir = await makeTempDir('lm-summary-sec-');
    const db = createSeedDb({ exportPath: validDir });
    const exportMock = vi.fn();
    const tools = createSummaryTools({
      getSnapshot: () => db,
      summaryExportService: {
        exportSummaryImage: exportMock,
        hasActiveJob: () => false,
        cleanupAll: () => {},
      },
      now: () => NOW_ISO,
    });
    const bus = createAgentToolRegistry(tools);

    for (const badKey of ['outputPath', 'dirPath', 'filePath', 'savePath', 'targetDir', 'dir', 'path']) {
      const outcome = await bus.executeToolCall(
        {
          id: `bad-${badKey}`,
          name: 'summary.export_image',
          args: { template: 'daily', date: '2026-12-25', [badKey]: 'C:\\Windows\\System32' },
        },
        { runId: 'r1', sessionId: 's1', nowIso: NOW_ISO, userInput: '导出图片到指定目录' },
      );
      expect(outcome.kind).toBe('blocked');
      if (outcome.kind === 'blocked') {
        expect(outcome.code).toBe('invalid_args');
        expect(outcome.message).toContain('严禁');
      }
    }
    expect(exportMock).not.toHaveBeenCalled();
  });

  it('blocks summary.export_image when export window is restricted and returns structured suggestedFallback', async () => {
    const validDir = await makeTempDir('lm-summary-win-');
    const db = createSeedDb({ exportPath: validDir });
    const exportMock = vi.fn();
    const bus = createAgentToolRegistry(
      createSummaryTools({
        getSnapshot: () => db,
        summaryExportService: {
          exportSummaryImage: exportMock,
          hasActiveJob: () => false,
          cleanupAll: () => {},
        },
        now: () => NOW_ISO,
      }),
    );

    // 2026-12-25 is Friday; current week is 2026-12-21..2026-12-27 -> restricted
    const outcome = await bus.executeToolCall(
      { id: 'w1', name: 'summary.export_image', args: { template: 'weekly', date: '2026-12-25' } },
      { runId: 'r1', sessionId: 's1', nowIso: NOW_ISO, userInput: '导出本周总结图' },
    );

    expect(outcome.kind).toBe('blocked');
    if (outcome.kind === 'blocked') {
      expect(outcome.code).toBe('invalid_args');
      expect(outcome.recoverable).toBe(true);
      expect(outcome.message).toContain('range');
      expect(outcome.details?.suggestedFallback).toEqual({
        template: 'range',
        startDate: '2026-12-21',
        endDate: '2026-12-25',
      });
    }
    expect(exportMock).not.toHaveBeenCalled();
  });

  it('executes Tier A automatically when exportPath is valid and non-incognito, returning artifact, undoToken, and compact LLM data', async () => {
    const validDir = await makeTempDir('lm-summary-tiera-');
    const db = createSeedDb({ exportPath: validDir, outboundPolicy: 'local-only' });
    const { artifact, sha256, byteSize } = createMockArtifact(validDir);
    const capturedRequests: SummaryExportRequest[] = [];
    const service: SummaryExportService = {
      exportSummaryImage: async (req): Promise<SummaryExportResult> => {
        capturedRequests.push(req);
        return {
          ok: true,
          degraded: false,
          artifact,
          sha256,
          resolvedOutputPath: artifact.filePath,
          fileName: artifact.fileName,
          width: artifact.width,
          height: artifact.height,
          byteSize,
          window: {
            allowed: true,
            template: 'daily',
            startDate: '2026-12-25',
            endDate: '2026-12-25',
            effectiveEndDate: '2026-12-25',
            fileNameToken: '2026-12-25',
          },
        };
      },
      hasActiveJob: () => false,
      cleanupAll: () => {},
    };
    const bus = createAgentToolRegistry(
      createSummaryTools({
        getSnapshot: () => db,
        summaryExportService: service,
        getResolvedThemeAndColorMode: () => ({ theme: 'sunrise', colorMode: 'dark' }),
        now: () => NOW_ISO,
      }),
    );

    const outcome = await bus.executeToolCall(
      { id: 'call-exp-1', name: 'summary.export_image', args: { template: 'daily', date: '2026-12-25' } },
      { runId: 'r1', sessionId: 's1', nowIso: NOW_ISO, userInput: '导出今天总结图', incognito: false },
    );

    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;

    expect(capturedRequests).toHaveLength(1);
    expect(capturedRequests[0]?.outputDir).toBe(validDir);
    expect(capturedRequests[0]?.theme).toBe('sunrise');
    expect(capturedRequests[0]?.colorMode).toBe('dark');
    expect(capturedRequests[0]?.localOnly).toBe(true);
    expect(capturedRequests[0]?.caller).toBe('internal-ai');

    // Full artifact (with thumbnailDataUrl) returned on exportArtifact
    expect(outcome.exportArtifact).toEqual(artifact);
    // Compact LLM data strips huge base64 thumbnailDataUrl
    expect(JSON.stringify(outcome.data)).not.toContain(artifact.thumbnailDataUrl);

    // Undo token matches Contract C
    expect(outcome.undoToken).toBeTruthy();
    const parsedToken = parseTypedUndoToken(outcome.undoToken!);
    expect(parsedToken).toEqual({
      version: 2,
      domain: 'exportArtifacts',
      kind: 'export-image-delete',
      artifactId: artifact.artifactId,
      filePath: artifact.filePath,
      expectedSha256: sha256,
      expectedByteSize: byteSize,
    });
  });

  it('triggers Tier B approval preview when exportPath is missing, incognito is true, or requireConfirmation is true, and executes upon approval', async () => {
    const managedDir = path.join(await makeTempDir('lm-summary-managed-'), '青竹', 'Exports');
    const validDir = await makeTempDir('lm-summary-valid-');
    const exportMock = vi.fn(async (req: SummaryExportRequest): Promise<SummaryExportResult> => {
      const { artifact, sha256, byteSize } = createMockArtifact(req.outputDir);
      return {
        ok: true,
        degraded: false,
        artifact,
        sha256,
        resolvedOutputPath: artifact.filePath,
        fileName: artifact.fileName,
        width: artifact.width,
        height: artifact.height,
        byteSize,
        window: {
          allowed: true,
          template: 'daily',
          startDate: '2026-12-25',
          endDate: '2026-12-25',
          effectiveEndDate: '2026-12-25',
          fileNameToken: '2026-12-25',
        },
      };
    });
    const service: SummaryExportService = {
      exportSummaryImage: exportMock,
      hasActiveJob: () => false,
      cleanupAll: () => {},
    };

    // Case 1: missing exportPath -> Tier B with managed fallback preview
    const dbNoPath = createSeedDb({ exportPath: '' });
    const busNoPath = createAgentToolRegistry(
      createSummaryTools({
        getSnapshot: () => dbNoPath,
        summaryExportService: service,
        getDefaultManagedExportDir: () => managedDir,
        now: () => NOW_ISO,
      }),
    );

    const pendingOut = await busNoPath.executeToolCall(
      { id: 'call-b1', name: 'summary.export_image', args: { template: 'daily', date: '2026-12-25' } },
      { runId: 'r-b1', sessionId: 's1', nowIso: NOW_ISO, userInput: '导出今天总结图' },
    );
    expect(pendingOut.kind).toBe('needs_approval');
    if (pendingOut.kind !== 'needs_approval') return;
    expect(pendingOut.draft.riskTier).toBe('tier_b');
    expect(pendingOut.draft.exportPreview).toEqual(
      expect.objectContaining({
        template: 'daily',
        templateLabel: '每日总结',
        rangeLabel: '2026-12-25',
        targetDir: managedDir,
        expectedFileName: '每日总结_2026-12-25.png',
      }),
    );
    expect(pendingOut.draft.summary).toContain(managedDir);
    expect(exportMock).not.toHaveBeenCalled();

    // Resume with approval -> creates managed dir & executes export
    const approvedOut = await busNoPath.executeToolCall(
      { id: 'call-b1', name: 'summary.export_image', args: pendingOut.draft.args },
      {
        runId: 'r-b1',
        sessionId: 's1',
        nowIso: NOW_ISO,
        userInput: '导出今天总结图',
        approvedToolCallIds: new Set(['call-b1']),
      },
    );
    expect(approvedOut.kind).toBe('ok');
    expect(exportMock).toHaveBeenCalledTimes(1);
    expect(exportMock.mock.calls[0]?.[0].outputDir).toBe(managedDir);

    // Case 2: valid exportPath but incognito=true -> Tier B
    const dbValid = createSeedDb({ exportPath: validDir });
    const busValid = createAgentToolRegistry(
      createSummaryTools({
        getSnapshot: () => dbValid,
        summaryExportService: service,
        getDefaultManagedExportDir: () => managedDir,
        now: () => NOW_ISO,
      }),
    );
    const incogOut = await busValid.executeToolCall(
      { id: 'call-incog', name: 'summary.export_image', args: { template: 'daily', date: '2026-12-25' } },
      { runId: 'r-inc', sessionId: 'incognito:1', nowIso: NOW_ISO, userInput: '导出今天总结图', incognito: true },
    );
    expect(incogOut.kind).toBe('needs_approval');
    if (incogOut.kind === 'needs_approval') {
      expect(incogOut.draft.exportPreview?.targetDir).toBe(validDir);
      expect(incogOut.draft.exportPreview?.reason).toContain('无痕');
    }

    // Case 3: external caller bypasses internal HITL card and falls back to managed dir cleanly
    const extOut = await busNoPath.executeToolCall(
      { id: 'call-ext', name: 'summary.export_image', args: { template: 'daily', date: '2026-12-25' } },
      {
        runId: 'r-ext',
        sessionId: 'ext',
        nowIso: NOW_ISO,
        userInput: 'summary.export_image',
        externalClientId: 'codex',
        externalAllowExport: true,
      },
    );
    expect(extOut.kind).toBe('ok');
    expect(exportMock).toHaveBeenCalledTimes(2);
    expect(exportMock.mock.calls[1]?.[0].caller).toBe('external-bridge');
    expect(exportMock.mock.calls[1]?.[0].allowHeadlessDegrade).toBe(true);
  });

  it('returns honest degraded JSON/SVG result without undoToken or exportArtifact in headless degrade mode', async () => {
    const validDir = await makeTempDir('lm-summary-degrade-');
    const db = createSeedDb({ exportPath: validDir });
    const payload = buildSummaryExportPayload(db, { template: 'daily', date: '2026-12-25' }, { nowIso: NOW_ISO });
    const service: SummaryExportService = {
      exportSummaryImage: async (): Promise<SummaryExportResult> => ({
        ok: true,
        degraded: true,
        degradedReason: '无头环境缺少图形合成器',
        payload,
        fallbackSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        window: payload.window,
      }),
      hasActiveJob: () => false,
      cleanupAll: () => {},
    };
    const bus = createAgentToolRegistry(
      createSummaryTools({
        getSnapshot: () => db,
        summaryExportService: service,
        isHeadlessMode: () => true,
        now: () => NOW_ISO,
      }),
    );

    const outcome = await bus.executeToolCall(
      { id: 'call-deg', name: 'summary.export_image', args: { template: 'daily', date: '2026-12-25' } },
      {
        runId: 'r-deg',
        sessionId: 'ext',
        nowIso: NOW_ISO,
        userInput: '导出今日总结图',
        externalClientId: 'claude',
      },
    );

    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.undoToken).toBeUndefined();
    expect(outcome.exportArtifact).toBeUndefined();
    expect((outcome.data as { degraded: boolean; fallbackSvg?: string }).degraded).toBe(true);
    expect((outcome.data as { fallbackSvg?: string }).fallbackSvg).toContain('<svg');
  });

  it('propagates exportArtifact into AgentToolTraceItem through executeToolCallBatch', async () => {
    const validDir = await makeTempDir('lm-summary-trace-');
    const db = createSeedDb({ exportPath: validDir });
    const { artifact, sha256, byteSize } = createMockArtifact(validDir);
    const bus = createAgentToolRegistry(
      createSummaryTools({
        getSnapshot: () => db,
        summaryExportService: {
          exportSummaryImage: async () => ({
            ok: true,
            degraded: false,
            artifact,
            sha256,
            resolvedOutputPath: artifact.filePath,
            fileName: artifact.fileName,
            width: artifact.width,
            height: artifact.height,
            byteSize,
            window: {
              allowed: true,
              template: 'daily',
              startDate: '2026-12-25',
              endDate: '2026-12-25',
              effectiveEndDate: '2026-12-25',
              fileNameToken: '2026-12-25',
            },
          }),
          hasActiveJob: () => false,
          cleanupAll: () => {},
        },
        now: () => NOW_ISO,
      }),
    );

    const toolTrace: AgentToolTraceItem[] = [];
    const emittedDeltas: Array<{ kind: string; payload: string }> = [];
    const state: LoopExecutionState = {
      runId: 'run-trace-1',
      sessionId: 'sess-trace-1',
      nowIso: NOW_ISO,
      userInput: '帮我导出今天的总结图',
      incognito: false,
      toolTrace,
      readCache: new Map(),
      recentCallSignatures: [],
      repairAttemptsByTool: new Map(),
      consecutiveFailureCount: 0,
      forceFinalAnswer: false,
    };

    const batchRes = await executeToolCallBatch({
      normalizedToolCalls: [
        {
          id: 'tc-export-1',
          name: 'summary.export_image',
          argumentsRaw: JSON.stringify({ template: 'daily', date: '2026-12-25' }),
        },
      ],
      step: 1,
      state,
      deps: { toolBus: bus } as unknown as AgentLoopDeps,
      allowedToolsSet: undefined,
      effectiveSignal: undefined,
      emitDelta: (kind, payload) => {
        emittedDeltas.push({ kind, payload });
      },
    });

    expect(batchRes.aborted).toBe(false);
    expect(batchRes.pendingActions).toHaveLength(0);
    expect(toolTrace).toHaveLength(1);
    expect(toolTrace[0]?.status).toBe('succeeded');
    expect(toolTrace[0]?.exportArtifact).toEqual(artifact);
    expect(toolTrace[0]?.undoToken).toBeTruthy();

    const resultDelta = emittedDeltas.find((d) => d.kind === 'tool-call-result');
    expect(resultDelta).toBeTruthy();
    expect(JSON.parse(resultDelta!.payload).exportArtifact).toEqual(artifact);
  });
});
