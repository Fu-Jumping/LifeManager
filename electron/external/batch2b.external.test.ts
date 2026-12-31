import { createHash } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { BridgeDiscoveryRecord } from '../../src/shared/externalAgentTypes';
import { createExternalAuditStore } from './auditStore';
import { createBatchUndoManager } from './batchUndoManager';
import { createExternalBridgeServer } from './bridgeServer';
import type { BridgeToolExecutionContext, ExternalBridgeExecutor } from './bridgeContract';
import { resolveCliEntryPath, resolvePackagedAppExecutable, resolvePackageRoot } from './cliPaths';
import {
  BRIDGE_PROTOCOL_VERSION,
  readBridgeDiscoveryFile as readDiscoveryStrict,
  writeBridgeDiscoveryFile,
} from './discovery';
import { createFocusDeferralTray } from './focusDeferralTray';
import { createExternalAgentLeaseManager } from './leaseManager';
import { CLI_EXIT_CODES, runCli } from './lmCli';
import {
  ensureBridgeOnline,
  probeBridgeHealth,
  readBridgeDiscoveryFile as readProxyDiscoveryFile,
  runMcpStdioProxy,
} from './mcpStdioProxy';
import { createExternalSnapshotService } from './snapshotService';

const tempDirs: string[] = [];

const createTempDir = async (prefix: string): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const createEmptyDBData = (): DBData => ({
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
  settings: structuredClone(DEFAULT_SETTINGS),
});

const createTestSqliteDb = (dbPath: string): Database.Database => {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      updated_at TEXT
    );
  `);
  db.prepare('INSERT INTO tasks (id, title, updated_at) VALUES (?, ?, ?)').run(
    't1',
    'Initial Task',
    '2026-12-26T00:00:00.000Z',
  );
  return db;
};

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('Wave 2 Batch 2B — External Agent / MCP / CLI', () => {
  describe('AUD-075: auditStore 持久化与损坏恢复', () => {
    it('missing bridge-audit.json initializes empty v1 state and writes compact JSON without pretty-print', async () => {
      const userDataDir = await createTempDir('lm-aud075-empty-');
      const store = createExternalAuditStore({ getUserDataDir: () => userDataDir });

      expect(await store.listAuditEntries()).toEqual([]);
      expect(await store.listBatchRecords()).toEqual([]);

      await store.recordAuditEntry({
        id: 'audit-1',
        timestamp: '2026-12-26T10:00:00.000Z',
        clientId: 'lm-cli',
        scope: 'write_r1',
        toolName: 'task.create',
        riskLevel: 'R1',
        outcome: 'ok',
        summary: 'Created task',
        durationMs: 12,
      });

      const raw = await fs.readFile(store.getAuditFilePath(), 'utf-8');
      expect(raw.includes('\n  ')).toBe(false);
      const parsed = JSON.parse(raw) as { version: number; auditEntries: unknown[] };
      expect(parsed.version).toBe(1);
      expect(parsed.auditEntries).toHaveLength(1);
    });

    it('retries transient EBUSY on read and rejects without overwriting existing file when EACCES persists', async () => {
      const userDataDir = await createTempDir('lm-aud075-lock-');
      const auditPath = path.join(userDataDir, 'bridge-audit.json');
      const persistedPayload = JSON.stringify({
        version: 1,
        batches: [],
        auditEntries: [
          {
            id: 'existing-1',
            timestamp: '2026-12-26T09:00:00.000Z',
            clientId: 'lm-cli',
            scope: 'read',
            toolName: 'records.query',
            riskLevel: 'R0',
            status: 'ok',
            summary: 'Existing entry',
          },
        ],
      });
      await fs.writeFile(auditPath, persistedPayload, 'utf-8');

      const origReadFile = fs.readFile.bind(fs);
      let transientAttempts = 0;
      const readSpy = vi.spyOn(fs, 'readFile').mockImplementation(async (target, options) => {
        if (String(target) === auditPath && transientAttempts < 1) {
          transientAttempts += 1;
          const err = new Error('busy') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        }
        return origReadFile(target, options as Parameters<typeof fs.readFile>[1]);
      });

      const storeRetry = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const entries = await storeRetry.listAuditEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0]?.id).toBe('existing-1');
      readSpy.mockRestore();

      const eaccesSpy = vi.spyOn(fs, 'readFile').mockImplementation(async (target, options) => {
        if (String(target) === auditPath) {
          const err = new Error('permission denied') as NodeJS.ErrnoException;
          err.code = 'EACCES';
          throw err;
        }
        return origReadFile(target, options as Parameters<typeof fs.readFile>[1]);
      });

      const storeLocked = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      await expect(storeLocked.listAuditEntries()).rejects.toThrow();
      await expect(
        storeLocked.recordAuditEntry({
          id: 'should-not-overwrite',
          timestamp: '2026-12-26T10:05:00.000Z',
          clientId: 'lm-cli',
          scope: 'read',
          toolName: 'records.query',
          riskLevel: 'R0',
          outcome: 'ok',
          summary: 'Should fail',
          durationMs: 5,
        }),
      ).rejects.toThrow();

      eaccesSpy.mockRestore();
      const diskAfterFailure = await fs.readFile(auditPath, 'utf-8');
      expect(diskAfterFailure).toBe(persistedPayload);
    });

    it('backs up corrupted JSON to bridge-audit.json.corrupt-* before resetting to clean v1 JSON', async () => {
      const userDataDir = await createTempDir('lm-aud075-corrupt-');
      const auditPath = path.join(userDataDir, 'bridge-audit.json');
      const corruptBytes = '{broken json!!!';
      await fs.writeFile(auditPath, corruptBytes, 'utf-8');
      vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const store = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const batches = await store.listBatchRecords();
      expect(batches).toEqual([]);

      const files = await fs.readdir(userDataDir);
      const corruptBackup = files.find((name) => name.startsWith('bridge-audit.json.corrupt-'));
      expect(corruptBackup).toBeDefined();
      const backedUpContent = await fs.readFile(path.join(userDataDir, corruptBackup!), 'utf-8');
      expect(backedUpContent).toBe(corruptBytes);

      const cleanDisk = JSON.parse(await fs.readFile(auditPath, 'utf-8')) as {
        version: number;
        batches: unknown[];
        auditEntries: unknown[];
      };
      expect(cleanDisk).toEqual({ version: 1, batches: [], auditEntries: [] });
    });
  });

  describe('AUD-076: leaseManager 真实 undoAvailable 与失败回滚防重复补写', () => {
    it('reports real undoAvailable for auto-batch and explicit batch instead of hardcoding true', async () => {
      const userDataDir = await createTempDir('lm-aud076-undo-');
      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const snapshotService = createExternalSnapshotService({ getUserDataDir: () => userDataDir });
      const failingSnapshotService = {
        ...snapshotService,
        captureSnapshot: vi.fn(async (input) => ({
          snapshotDir: null,
          capturedAt: input.capturedAt ?? '2026-12-26T10:00:00.000Z',
          hasFullSnapshot: false,
        })),
      };
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService: failingSnapshotService,
      });
      const focusDeferralTray = createFocusDeferralTray({
        persistFocusSession: vi.fn(async () => undefined),
      });

      const leaseManager = createExternalAgentLeaseManager({
        auditStore,
        snapshotService: failingSnapshotService,
        batchUndoManager,
        focusDeferralTray,
        executeToolCall: vi.fn(async () => ({
          kind: 'ok' as const,
          data: {},
          summary: 'No undo token mutation',
          // deliberately omit undoToken
        })),
        getToolMeta: () => ({ readOnly: false, riskTier: 'tier_a' as const }),
      });

      try {
        // 1. Single-step auto-batch where snapshot failed and tool returned no undoToken
        const autoRes = await leaseManager.executeTool({
          toolName: 'task.create',
          args: { title: 'Test' },
          context: {
            clientId: 'lm-cli',
            scope: 'write_r1',
          },
        });
        expect(autoRes.ok).toBe(true);
        expect(autoRes.undoAvailable).toBe(false);

        // 2. Explicit batch with mixed tokenless and tokenized entries -> undoAvailable must reflect batch record (false)
        const batchBegin = await leaseManager.beginBatch({
          clientId: 'lm-cli',
          scope: 'write_r1',
          summary: 'Mixed batch',
        });
        expect(batchBegin.ok).toBe(true);

        const step1 = await leaseManager.executeTool({
          toolName: 'task.create',
          args: { title: 'Step 1' },
          context: {
            clientId: 'lm-cli',
            scope: 'write_r1',
            batchId: batchBegin.batchId,
          },
        });
        expect(step1.ok).toBe(true);
        expect(step1.undoAvailable).toBe(false);
      } finally {
        leaseManager.dispose();
      }
    });

    it('re-enqueues deferred focus items only when rollback succeeds (restored === true), never duplicating on rollback failure', async () => {
      const setupScenario = async (rollbackShouldSucceed: boolean) => {
        const userDataDir = await createTempDir('lm-aud076-rollback-');
        const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
        const baseSnapshotService = createExternalSnapshotService({ getUserDataDir: () => userDataDir });
        const snapshotService = {
          ...baseSnapshotService,
          restoreSnapshot: vi.fn(async (batchId: string) => {
            if (!rollbackShouldSucceed) {
              return {
                ok: false,
                batchId,
                restoredDb: false,
                restoredNotes: false,
                reconciledJournals: false,
                syncedFts: false,
                errorCode: 'SNAPSHOT_RESTORE_FAILED',
                errorMessage: 'Simulated restore failure',
              };
            }
            return {
              ok: true,
              batchId,
              restoredDb: true,
              restoredNotes: false,
              reconciledJournals: false,
              syncedFts: false,
            };
          }),
        };

        const batchUndoManager = createBatchUndoManager({
          auditStore,
          snapshotService,
        });
        vi.spyOn(batchUndoManager, 'commitBatch').mockRejectedValue(new Error('Commit crashed'));

        const persistedFocusLogs: Array<Record<string, unknown>> = [];
        const focusDeferralTray = createFocusDeferralTray({
          persistFocusSession: async (log) => {
            persistedFocusLogs.push(log as unknown as Record<string, unknown>);
          },
        });

        focusDeferralTray.enqueueFocusCompletion(
          {
            date: '2026-12-26',
            startTime: '08:00',
            endTime: '08:25',
            duration: 1500,
            tag: 'Deep work',
          },
          'Deferred focus',
        );

        const leaseManager = createExternalAgentLeaseManager({
          auditStore,
          snapshotService,
          batchUndoManager,
          focusDeferralTray,
          executeToolCall: vi.fn(async () => ({
            kind: 'ok' as const,
            data: {},
            summary: 'ok',
          })),
          getToolMeta: () => ({ readOnly: false, riskTier: 'tier_a' as const }),
        });

        try {
          const began = await leaseManager.beginBatch({
            clientId: 'lm-cli',
            scope: 'write_r2_trusted_snapshot',
            summary: 'Test commit fail',
          });
          expect(began.ok).toBe(true);

          const commitRes = await leaseManager.commitBatch(began.batchId, { clientId: 'lm-cli' });
          expect(commitRes.ok).toBe(false);
          return {
            persistedCount: persistedFocusLogs.length,
            pendingCount: focusDeferralTray.getPendingCount(),
          };
        } finally {
          leaseManager.dispose();
        }
      };

      // Rollback failed -> deferred focus items were ALREADY persisted before commitBatch failed,
      // so they must NOT be re-enqueued or flushed a second time.
      const failedRollback = await setupScenario(false);
      expect(failedRollback.persistedCount).toBe(1);
      expect(failedRollback.pendingCount).toBe(0);

      // Rollback succeeded -> DB rolled back to pre-batch state, so deferred focus items MUST be
      // re-enqueued and flushed once more (total 2 flushes: pre-commit + post-rollback).
      const succeededRollback = await setupScenario(true);
      expect(succeededRollback.persistedCount).toBe(2);
      expect(succeededRollback.pendingCount).toBe(0);
    });
  });

  describe('AUD-107, AUD-108, AUD-111: bridgeServer 上下文白名单、/health 鉴权与启动失败清理', () => {
    const createStubExecutor = (
      capturedContexts: BridgeToolExecutionContext[],
    ): ExternalBridgeExecutor => ({
      handlesAutoBatch: true,
      executeTool: async (request) => {
        capturedContexts.push(request.context);
        return {
          ok: true,
          toolName: request.toolName,
          riskLevel: 'R0',
          undoAvailable: false,
          outcome: { kind: 'ok', data: {}, summary: 'ok' },
        };
      },
      beginBatch: async () => ({ ok: true, batchId: 'b1' }),
      commitBatch: async (batchId) => ({ ok: true, batchId }),
      undoBatch: async (batchId) => ({ ok: true, batchId }),
      getStatus: () => ({
        running: true,
        mode: 'headless',
        host: '127.0.0.1',
        port: 0,
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        startedAt: '2026-12-26T00:00:00.000Z',
        idleTimeoutMs: 300_000,
        leaseState: {
          mode: 'idle',
          leaseId: null,
          batchId: null,
          clientId: null,
          clientDisplayName: null,
          currentActionSummary: null,
          startedAt: null,
          lastHeartbeatAt: null,
          expiresAt: null,
          readCountActive: 0,
          deferredFocusCount: 0,
          deferredFocusItems: [],
          dirtySourceIds: [],
          lastError: null,
        },
        clientPolicies: {} as never,
        recentBatches: [],
        recentAuditEntries: [],
      }),
      getLeaseState: () => ({
        mode: 'idle',
        leaseId: null,
        batchId: null,
        clientId: null,
        clientDisplayName: null,
        currentActionSummary: null,
        startedAt: null,
        lastHeartbeatAt: null,
        expiresAt: null,
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      }),
    });

    it('AUD-107: rejects malformed context types with 400 INVALID_ARGS and prevents external nowIso spoofing', async () => {
      const userDataDir = await createTempDir('lm-aud107-');
      const capturedContexts: BridgeToolExecutionContext[] = [];
      const server = createExternalBridgeServer({
        userDataDir,
        masterToken: 'test-token-107',
        defaultScope: 'write_r1',
        executor: createStubExecutor(capturedContexts),
      });

      const started = await server.start();
      try {
        const postToolCall = async (context: Record<string, unknown>) => {
          const res = await fetch(`${started.baseUrl}/v1/tools/call`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${started.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              toolName: 'records.query',
              args: { collection: 'tasks' },
              context,
            }),
          });
          return { status: res.status, body: (await res.json()) as { ok: boolean; errorCode?: string } };
        };

        const badBatchId = await postToolCall({ batchId: 123 });
        expect(badBatchId.status).toBe(400);
        expect(badBatchId.body.errorCode).toBe('INVALID_ARGS');

        const badNowIsoType = await postToolCall({ dryRun: true, nowIso: 123 });
        expect(badNowIsoType.status).toBe(400);
        expect(badNowIsoType.body.errorCode).toBe('INVALID_ARGS');

        const badDryRunType = await postToolCall({ dryRun: 'yes' });
        expect(badDryRunType.status).toBe(400);
        expect(badDryRunType.body.errorCode).toBe('INVALID_ARGS');

        const spoofNowIso = await postToolCall({ nowIso: '2099-01-01T00:00:00.000Z' });
        expect([200, 400]).toContain(spoofNowIso.status);
        if (spoofNowIso.status === 200) {
          expect(capturedContexts[capturedContexts.length - 1]?.nowIso).toBeUndefined();
        }
      } finally {
        await server.stop();
      }
    });

    it('AUD-108: /health validates optional Authorization header and returns structured metadata', async () => {
      const userDataDir = await createTempDir('lm-aud108-health-');
      const server = createExternalBridgeServer({
        userDataDir,
        masterToken: 'valid-health-token',
        executor: createStubExecutor([]),
      });
      const started = await server.start();
      try {
        const unauthRes = await fetch(`${started.baseUrl}/health`);
        expect(unauthRes.status).toBe(200);
        const unauthJson = (await unauthRes.json()) as {
          ok: boolean;
          status: string;
          protocolVersion: string;
          pid: number;
        };
        expect(unauthJson).toMatchObject({
          ok: true,
          status: 'ok',
          protocolVersion: BRIDGE_PROTOCOL_VERSION,
          pid: process.pid,
        });

        const badAuthRes = await fetch(`${started.baseUrl}/health`, {
          headers: { Authorization: 'Bearer wrong-token' },
        });
        expect(badAuthRes.status).toBe(401);

        const goodAuthRes = await fetch(`${started.baseUrl}/health`, {
          headers: { Authorization: `Bearer ${started.token}` },
        });
        expect(goodAuthRes.status).toBe(200);
      } finally {
        await server.stop();
      }
    });

    it('AUD-111: closes listening socket and resets state when discovery write fails during start()', async () => {
      const userDataDir = await createTempDir('lm-aud111-');
      // Point discoveryPath to an existing directory so writeBridgeDiscoveryFile throws EISDIR/EPERM
      const brokenDiscoveryPath = path.join(userDataDir, 'dir-as-discovery');
      await fs.mkdir(brokenDiscoveryPath, { recursive: true });
      // Also pre-create a file inside so rename over directory fails deterministically on all OSes
      await fs.writeFile(path.join(brokenDiscoveryPath, 'keep'), 'x', 'utf-8');

      const server = createExternalBridgeServer({
        userDataDir,
        discoveryPath: brokenDiscoveryPath,
        executor: createStubExecutor([]),
      });

      await expect(server.start()).rejects.toThrow();
      expect(server.getPort()).toBeNull();

      // Calling stop/start on a valid server afterwards must work cleanly without leaked sockets
      const validDiscovery = path.join(userDataDir, 'bridge-discovery.json');
      const server2 = createExternalBridgeServer({
        userDataDir,
        discoveryPath: validDiscovery,
        executor: createStubExecutor([]),
      });
      const started2 = await server2.start();
      expect(started2.port).toBeGreaterThan(0);
      await server2.stop();
    });
  });

  describe('AUD-108 & AUD-109: mcpStdioProxy 发现校验、并发锁与重放隔离', () => {
    it('AUD-108: readBridgeDiscoveryFile rejects pid <= 0 or whitespace token and probeBridgeHealth checks pid & status', async () => {
      const dir = await createTempDir('lm-aud108-proxy-');
      const discoveryPath = path.join(dir, 'bridge-discovery.json');

      const invalidRecords = [
        {
          pid: 0,
          port: 12345,
          host: '127.0.0.1',
          mode: 'headless',
          token: 'abc',
          protocolVersion: BRIDGE_PROTOCOL_VERSION,
          startedAt: '2026-12-26T00:00:00.000Z',
        },
        {
          pid: process.pid,
          port: 12345,
          host: '127.0.0.1',
          mode: 'headless',
          token: '   ',
          protocolVersion: BRIDGE_PROTOCOL_VERSION,
          startedAt: '2026-12-26T00:00:00.000Z',
        },
      ];

      for (const rec of invalidRecords) {
        await fs.writeFile(discoveryPath, JSON.stringify(rec), 'utf-8');
        expect(readDiscoveryStrict(discoveryPath)).toBeNull();
        expect(await readProxyDiscoveryFile(discoveryPath)).toBeNull();
      }

      const validRecord: BridgeDiscoveryRecord = {
        pid: process.pid,
        port: 43210,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok-1',
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        startedAt: '2026-12-26T00:00:00.000Z',
      };

      const wrongPidFetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            status: 'ok',
            protocolVersion: BRIDGE_PROTOCOL_VERSION,
            pid: process.pid + 99999,
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch;
      expect(await probeBridgeHealth(validRecord, wrongPidFetch)).toBe(false);

      const missingStatusFetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            protocolVersion: BRIDGE_PROTOCOL_VERSION,
            pid: process.pid,
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch;
      expect(await probeBridgeHealth(validRecord, missingStatusFetch)).toBe(false);

      const validHealthFetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            status: 'ok',
            protocolVersion: BRIDGE_PROTOCOL_VERSION,
            pid: process.pid,
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch;
      expect(await probeBridgeHealth(validRecord, validHealthFetch)).toBe(true);
    });

    it('AUD-108 & AUD-109: ensureBridgeOnline cleans stale discovery, avoids racing expired lock, and fails fast on EACCES lock', async () => {
      const dir = await createTempDir('lm-aud109-lock-');
      const discoveryPath = path.join(dir, 'bridge-discovery.json');
      const lockPath = path.join(dir, 'bridge-launch.lock');

      // Stale discovery file with dead PID
      writeBridgeDiscoveryFile(discoveryPath, {
        pid: 999999,
        port: 55555,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'stale-token',
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        startedAt: '2026-12-26T00:00:00.000Z',
      });

      // Expired lock file from dead PID
      await fs.writeFile(
        lockPath,
        JSON.stringify({ pid: 999999, startedAt: Date.now() - 120_000, token: 'old-lock' }),
        'utf-8',
      );

      let spawnCount = 0;
      const fakeSpawn = vi.fn(() => {
        spawnCount += 1;
        setTimeout(() => {
          writeBridgeDiscoveryFile(discoveryPath, {
            pid: process.pid,
            port: 55556,
            host: '127.0.0.1',
            mode: 'headless',
            token: 'fresh-token',
            protocolVersion: BRIDGE_PROTOCOL_VERSION,
            startedAt: '2026-12-26T00:00:00.000Z',
          });
        }, 30);
        return {
          pid: process.pid,
          on: vi.fn(),
          unref: vi.fn(),
          kill: vi.fn(),
        } as unknown as ReturnType<typeof import('node:child_process').spawn>;
      });

      const onlineFetch = vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes(':55556/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              status: 'ok',
              protocolVersion: BRIDGE_PROTOCOL_VERSION,
              pid: process.pid,
            }),
            { status: 200 },
          );
        }
        return new Response('down', { status: 503 });
      }) as unknown as typeof fetch;

      const [r1, r2] = await Promise.all([
        ensureBridgeOnline({
          discoveryPath,
          electronExecutable: 'node',
          appEntryPath: '',
          spawnFn: fakeSpawn as unknown as typeof import('node:child_process').spawn,
          fetchFn: onlineFetch,
          readyTimeoutMs: 3000,
          pollIntervalMs: 15,
          launchLockStaleMs: 1000,
          launchCooldownMs: 0,
        }),
        ensureBridgeOnline({
          discoveryPath,
          electronExecutable: 'node',
          appEntryPath: '',
          spawnFn: fakeSpawn as unknown as typeof import('node:child_process').spawn,
          fetchFn: onlineFetch,
          readyTimeoutMs: 3000,
          pollIntervalMs: 15,
          launchLockStaleMs: 1000,
          launchCooldownMs: 0,
        }),
      ]);

      expect(r1.port).toBe(55556);
      expect(r2.port).toBe(55556);
      expect(spawnCount).toBe(1);

      // EACCES on lockPath must fail immediately without sleeping 20s
      const eaccesDir = await createTempDir('lm-aud109-eacces-');
      const eaccesDiscovery = path.join(eaccesDir, 'bridge-discovery.json');
      const eaccesLock = path.join(eaccesDir, 'bridge-launch.lock');
      const origOpen = fs.open.bind(fs);
      const openSpy = vi.spyOn(fs, 'open').mockImplementation(async (target, flags, mode) => {
        if (String(target) === eaccesLock) {
          const err = new Error('permission denied') as NodeJS.ErrnoException;
          err.code = 'EACCES';
          throw err;
        }
        return origOpen(target, flags, mode);
      });

      const t0 = Date.now();
      await expect(
        ensureBridgeOnline({
          discoveryPath: eaccesDiscovery,
          electronExecutable: 'node',
          appEntryPath: '',
          spawnFn: fakeSpawn as unknown as typeof import('node:child_process').spawn,
          fetchFn: onlineFetch,
          readyTimeoutMs: 20_000,
          pollIntervalMs: 50,
          launchCooldownMs: 0,
        }),
      ).rejects.toThrow();
      expect(Date.now() - t0).toBeLessThan(2000);
      openSpy.mockRestore();
    });

    it('AUD-109: does not replay write tools/call on ECONNREFUSED or ENOENT message substring, while replaying read tools/list', async () => {
      const dir = await createTempDir('lm-aud109-replay-');
      const discoveryPath = path.join(dir, 'bridge-discovery.json');
      writeBridgeDiscoveryFile(discoveryPath, {
        pid: process.pid,
        port: 44444,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok-replay',
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        startedAt: '2026-12-26T00:00:00.000Z',
      });

      const postRequests: Array<{ method: string }> = [];
      let listAttempts = 0;

      const mockFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              status: 'ok',
              protocolVersion: BRIDGE_PROTOCOL_VERSION,
              pid: process.pid,
            }),
            { status: 200 },
          );
        }
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
        const rpcMethod = parsed.method ?? '';
        postRequests.push({ method: rpcMethod });

        if (rpcMethod === 'tools/list') {
          listAttempts += 1;
          if (listAttempts === 1) {
            const connErr = new Error('connect refused') as NodeJS.ErrnoException;
            connErr.code = 'ECONNREFUSED';
            throw connErr;
          }
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [] } }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        if (rpcMethod === 'tools/call') {
          // Case A: error.message contains ENOENT substring without code === 'ENOENT'
          // Case B: ECONNREFUSED on write tool
          const err = new Error('socket closed near ENOENT path') as NodeJS.ErrnoException;
          err.code = 'ECONNREFUSED';
          throw err;
        }

        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 0, result: {} }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as unknown as typeof fetch;

      const inputStream = new PassThrough();
      const outputStream = new PassThrough();
      const errorStream = new PassThrough();

      const outputs: string[] = [];
      outputStream.on('data', (chunk) => outputs.push(chunk.toString('utf8')));

      const proxyPromise = runMcpStdioProxy({
        discoveryPath,
        fetchFn: mockFetch,
        inputStream: inputStream as unknown as NodeJS.ReadableStream,
        outputStream: outputStream as unknown as NodeJS.WritableStream,
        errorStream: errorStream as unknown as NodeJS.WritableStream,
        launchCooldownMs: 0,
      });

      inputStream.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`);
      inputStream.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'task_create', arguments: { title: 'Write once' } },
        })}\n`,
      );
      inputStream.end();

      await proxyPromise;

      const listPosts = postRequests.filter((p) => p.method === 'tools/list');
      const callPosts = postRequests.filter((p) => p.method === 'tools/call');
      expect(listPosts).toHaveLength(2);
      expect(callPosts).toHaveLength(1);
    });
  });

  describe('AUD-110: lmCli 布尔参数、--undo 缺参、404 退出码与未知选项白名单', () => {
    it('parses --force false and --daily-plan false without treating false as true or positional', async () => {
      const userDataDir = await createTempDir('lm-aud110-bool-');
      const requests: Array<{ path: string; body: Record<string, unknown> }> = [];

      const fetchFn = vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        requests.push({ path: url.pathname, body });
        return new Response(JSON.stringify({ ok: true, batchId: 'b1', outcome: { kind: 'ok', summary: 'ok' } }), {
          status: 200,
        });
      }) as unknown as typeof fetch;

      const ensureBridgeOnlineMock = async (): Promise<BridgeDiscoveryRecord> => ({
        pid: process.pid,
        port: 41000,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok',
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        startedAt: '2026-12-26T00:00:00.000Z',
        userDataDir,
      });

      const exitUndo = await runCli(['batch', 'undo', '--force', 'false', 'b1', '--json'], {
        ensureBridgeOnline: ensureBridgeOnlineMock,
        fetchFn,
        stdout: () => undefined,
        stderr: () => undefined,
      });
      expect(exitUndo).toBe(CLI_EXIT_CODES.SUCCESS);
      expect(requests[0]?.path).toBe('/v1/batch/undo');
      expect(requests[0]?.body.batchId).toBe('b1');
      expect(requests[0]?.body.force).not.toBe(true);

      const exitCreate = await runCli(
        ['tasks', 'create', '--title', 'Check', '--daily-plan', 'false', '--json'],
        {
          ensureBridgeOnline: ensureBridgeOnlineMock,
          fetchFn,
          stdout: () => undefined,
          stderr: () => undefined,
        },
      );
      expect(exitCreate).toBe(CLI_EXIT_CODES.SUCCESS);
      const createArgs = (requests[1]?.body.args ?? {}) as Record<string, unknown>;
      expect(createArgs.title).toBe('Check');
      expect(createArgs.isDailyPlan).not.toBe(true);
    });

    it('rejects --undo without batchId, maps 404/BATCH_NOT_FOUND to INVALID_ARGS(2), and rejects unknown flags', async () => {
      const stderrChunks: string[] = [];
      const ensureBridgeOnlineMock = async (): Promise<BridgeDiscoveryRecord> => ({
        pid: process.pid,
        port: 41000,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok',
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        startedAt: '2026-12-26T00:00:00.000Z',
      });

      const codeMissingUndo1 = await runCli(['--undo'], {
        ensureBridgeOnline: ensureBridgeOnlineMock,
        stdout: () => undefined,
        stderr: (t) => stderrChunks.push(t),
      });
      expect(codeMissingUndo1).toBe(CLI_EXIT_CODES.INVALID_ARGS);

      const codeMissingUndo2 = await runCli(['--undo', '--force'], {
        ensureBridgeOnline: ensureBridgeOnlineMock,
        stdout: () => undefined,
        stderr: (t) => stderrChunks.push(t),
      });
      expect(codeMissingUndo2).toBe(CLI_EXIT_CODES.INVALID_ARGS);

      const fetchNotFound = vi.fn(async () =>
        new Response(
          JSON.stringify({ ok: false, errorCode: 'BATCH_NOT_FOUND', errorMessage: 'not found' }),
          { status: 404 },
        ),
      ) as unknown as typeof fetch;

      const codeNotFound = await runCli(['batch', 'undo', 'missing-id'], {
        ensureBridgeOnline: ensureBridgeOnlineMock,
        fetchFn: fetchNotFound,
        stdout: () => undefined,
        stderr: (t) => stderrChunks.push(t),
      });
      expect(codeNotFound).toBe(CLI_EXIT_CODES.INVALID_ARGS);

      const codeUnknownFlag = await runCli(['tasks', 'list', '--stats', 'todo'], {
        ensureBridgeOnline: ensureBridgeOnlineMock,
        fetchFn: fetchNotFound,
        stdout: () => undefined,
        stderr: (t) => stderrChunks.push(t),
      });
      expect(codeUnknownFlag).toBe(CLI_EXIT_CODES.INVALID_ARGS);
    });
  });

  describe('AUD-112: cliPaths app.asar.unpacked 打包边界不穿透到外层源码仓', () => {
    it('stops at app.asar.unpacked containing bin/lm.mjs instead of walking up to outer lifemanager package.json', async () => {
      const rootDir = await createTempDir('lm-aud112-');
      await fs.writeFile(
        path.join(rootDir, 'package.json'),
        JSON.stringify({ name: 'lifemanager', version: '2.3.0' }),
        'utf-8',
      );

      const winUnpackedDir = path.join(rootDir, 'release', '2.3.0', 'win-unpacked');
      const unpackedDir = path.join(winUnpackedDir, 'resources', 'app.asar.unpacked');
      const distCliFile = path.join(unpackedDir, 'dist-cli', 'mcpStdioProxy.js');
      await fs.mkdir(path.join(unpackedDir, 'bin'), { recursive: true });
      await fs.mkdir(path.dirname(distCliFile), { recursive: true });
      await fs.writeFile(path.join(unpackedDir, 'bin', 'lm.mjs'), '#!/usr/bin/env node\n', 'utf-8');
      await fs.writeFile(distCliFile, '// stub\n', 'utf-8');

      const exeName =
        process.platform === 'win32'
          ? 'LifeManager.exe'
          : process.platform === 'darwin'
            ? path.join('MacOS', 'LifeManager')
            : 'lifemanager';
      const exePath = path.join(winUnpackedDir, exeName);
      await fs.mkdir(path.dirname(exePath), { recursive: true });
      await fs.writeFile(exePath, 'stub', 'utf-8');

      const resolvedRoot = resolvePackageRoot(pathToFileURL(distCliFile).href);
      expect(path.resolve(resolvedRoot)).toBe(path.resolve(unpackedDir));
      expect(resolveCliEntryPath(pathToFileURL(distCliFile).href)).toBe(
        path.join(unpackedDir, 'bin', 'lm.mjs'),
      );
      expect(resolvePackagedAppExecutable(resolvedRoot)).toBe(exePath);
    });

    it('EXT-01: prefers sibling app.asar.unpacked/bin/lm.mjs even when app.asar/bin/lm.mjs appears to exist', async () => {
      const rootDir = await createTempDir('lm-ext01-asar-');
      const resourcesDir = path.join(rootDir, 'resources');
      const asarDir = path.join(resourcesDir, 'app.asar');
      const unpackedDir = path.join(resourcesDir, 'app.asar.unpacked');
      const mainEntryFile = path.join(asarDir, 'dist-electron', 'main.js');

      await fs.mkdir(path.join(asarDir, 'bin'), { recursive: true });
      await fs.mkdir(path.dirname(mainEntryFile), { recursive: true });
      await fs.mkdir(path.join(unpackedDir, 'bin'), { recursive: true });
      await fs.writeFile(path.join(asarDir, 'bin', 'lm.mjs'), '#!/usr/bin/env node\n', 'utf-8');
      await fs.writeFile(path.join(unpackedDir, 'bin', 'lm.mjs'), '#!/usr/bin/env node\n', 'utf-8');
      await fs.writeFile(mainEntryFile, '// stub\n', 'utf-8');

      expect(path.resolve(resolvePackageRoot(pathToFileURL(mainEntryFile).href))).toBe(
        path.resolve(unpackedDir),
      );
      expect(resolveCliEntryPath(pathToFileURL(mainEntryFile).href)).toBe(
        path.join(unpackedDir, 'bin', 'lm.mjs'),
      );

      // 若同级 app.asar.unpacked/bin/lm.mjs 不存在，则回退保持既有 app.asar 路径
      await fs.rm(path.join(unpackedDir, 'bin', 'lm.mjs'));
      expect(path.resolve(resolvePackageRoot(pathToFileURL(mainEntryFile).href))).toBe(
        path.resolve(asarDir),
      );
    });
  });

  describe('AUD-122 & AUD-123: snapshotService 流式哈希、CAS 去重与失败原子清理', () => {
    it('AUD-122: streams notes watermark hash, deduplicates via CAS without hardlinking live notes, and skips redundant db-snapshot.json', async () => {
      const userDataDir = await createTempDir('lm-aud122-user-');
      const notesRoot = await createTempDir('lm-aud122-notes-');
      const dbPath = path.join(userDataDir, 'live.db');
      const db = createTestSqliteDb(dbPath);
      const dbData = createEmptyDBData();

      try {
        const bigPayload = Buffer.alloc(1_200_000, 'A');
        const notePath = path.join(notesRoot, 'large.md');
        await fs.writeFile(notePath, bigPayload);
        await fs.mkdir(path.join(notesRoot, '.lifemanager', 'trash'), { recursive: true });
        await fs.writeFile(path.join(notesRoot, '.lifemanager', 'trash', 'trashed.md'), 'old trash', 'utf-8');

        const expectedHash = createHash('sha256')
          .update('files:2\n', 'utf8')
          .update(`file:.lifemanager/trash/trashed.md\0${Buffer.byteLength('old trash')}\0`, 'utf8')
          .update('old trash', 'utf8')
          .update('\n', 'utf8')
          .update(`file:large.md\0${bigPayload.length}\0`, 'utf8')
          .update(bigPayload)
          .update('\n', 'utf8')
          .update('hasNoteMeta:false\n', 'utf8')
          .digest('hex');

        const service = createExternalSnapshotService({
          getUserDataDir: () => userDataDir,
          getSqliteDatabase: () => db,
          getDBData: () => dbData,
          swapMainSqliteFile: async () => undefined,
          getNotesRoot: () => notesRoot,
        });

        const watermark = await service.computePostBatchWatermark();
        expect(watermark.notesHash).toBe(expectedHash);

        await service.captureSnapshot({ batchId: 'b1', clientId: 'lm-cli' });
        await service.captureSnapshot({ batchId: 'b2', clientId: 'lm-cli' });

        // db-snapshot.json should be omitted when SQLite + swapMainSqliteFile are available
        expect(fsSync.existsSync(path.join(service.getSnapshotDir('b1'), 'db-snapshot.json'))).toBe(false);

        const snap1Note = path.join(service.getSnapshotDir('b1'), 'notes', 'large.md');
        const snap2Note = path.join(service.getSnapshotDir('b2'), 'notes', 'large.md');
        const liveStat = await fs.stat(notePath);
        const snap1Stat = await fs.stat(snap1Note);
        const snap2Stat = await fs.stat(snap2Note);

        // Live file must NOT share inode with snapshot/CAS; mutating live file must never corrupt snapshot
        expect(snap1Stat.ino).not.toBe(liveStat.ino);
        expect(snap2Stat.ino).toBe(snap1Stat.ino);

        await fs.writeFile(notePath, 'MUTATED_LIVE_CONTENT', 'utf-8');
        const preservedSnapBytes = await fs.readFile(snap1Note);
        expect(preservedSnapBytes.equals(bigPayload)).toBe(true);
      } finally {
        db.close();
      }
    });

    it('AUD-123: cleans partial snapshot on capture error, ignores incomplete dirs during prune, and deletes aborted dirty-draft snapshot', async () => {
      const userDataDir = await createTempDir('lm-aud123-user-');
      const notesRoot = await createTempDir('lm-aud123-notes-');
      await fs.writeFile(path.join(notesRoot, 'note.md'), 'hello', 'utf-8');

      // 1. Prune must remove incomplete dir without evicting valid snapshots
      const serviceMax3 = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        maxSnapshots: 3,
      });

      await serviceMax3.captureSnapshot({ batchId: 'v1', capturedAt: '2026-12-26T01:00:00.000Z' });
      await serviceMax3.captureSnapshot({ batchId: 'v2', capturedAt: '2026-12-26T02:00:00.000Z' });
      const incompleteDir = serviceMax3.getSnapshotDir('incomplete-orphan');
      await fs.mkdir(incompleteDir, { recursive: true });
      await fs.writeFile(path.join(incompleteDir, 'notes.tmp'), 'partial', 'utf-8');
      await serviceMax3.captureSnapshot({ batchId: 'v3', capturedAt: '2026-12-26T03:00:00.000Z' });

      expect(fsSync.existsSync(incompleteDir)).toBe(false);
      expect(await serviceMax3.hasSnapshot('v1')).toBe(true);
      expect(await serviceMax3.hasSnapshot('v2')).toBe(true);
      expect(await serviceMax3.hasSnapshot('v3')).toBe(true);

      // 2. Capture failure removes partial snapshot dir
      const throwingService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => {
          throw new Error('Notes root unavailable');
        },
      });
      await expect(throwingService.captureSnapshot({ batchId: 'broken-cap' })).rejects.toThrow();
      expect(fsSync.existsSync(throwingService.getSnapshotDir('broken-cap'))).toBe(false);

      // 3. LeaseManager dirtySourceIds abort removes newly captured snapshot
      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService: serviceMax3,
      });
      const focusDeferralTray = createFocusDeferralTray({
        persistFocusSession: async () => undefined,
      });
      const leaseManager = createExternalAgentLeaseManager({
        auditStore,
        snapshotService: serviceMax3,
        batchUndoManager,
        focusDeferralTray,
        executeToolCall: async () => ({ kind: 'ok', data: {}, summary: 'ok' }),
        getToolMeta: () => ({ readOnly: false, riskTier: 'tier_a' as const }),
      });

      try {
        leaseManager.reportDirtyState({
          isDirty: true,
          dirtySourceIds: ['notes-editor'],
          updatedAt: '2026-12-26T04:00:00.000Z',
        });
        const beginBlocked = await leaseManager.beginBatch({
          clientId: 'lm-cli',
          scope: 'write_r2_trusted_snapshot',
          summary: 'Blocked by dirty draft',
        });
        expect(beginBlocked.ok).toBe(false);
        expect(fsSync.existsSync(serviceMax3.getSnapshotDir(beginBlocked.batchId))).toBe(false);
      } finally {
        leaseManager.dispose();
      }
    });

    it('AUD-123 / LU-14: restoreSnapshot places rollbackDir in private .restore-staging under snapshotsRoot, cleans up on backup failure, and rolls back if cleanNotesDirectory fails', async () => {
      const userDataDir = await createTempDir('lm-aud123-restore-user-');
      const notesRoot = await createTempDir('lm-aud123-restore-notes-');
      await fs.writeFile(path.join(notesRoot, 'a.md'), 'original snapshot text', 'utf-8');

      const service = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
      });
      await service.captureSnapshot({ batchId: 'r-batch', capturedAt: '2026-12-26T05:00:00.000Z' });

      // Mutate live notesRoot
      await fs.writeFile(path.join(notesRoot, 'a.md'), 'current live text', 'utf-8');
      await fs.writeFile(path.join(notesRoot, 'extra.md'), 'extra live file', 'utf-8');

      const createdRollbackDirs: string[] = [];
      const origMkdir = fs.mkdir.bind(fs);
      const stagingRoot = path.join(service.getSnapshotsRootDir(), '.restore-staging');
      const mkdirSpy = vi.spyOn(fs, 'mkdir').mockImplementation(async (target, options) => {
        const s = String(target);
        if (s.startsWith(stagingRoot + path.sep) && path.dirname(s) === stagingRoot) {
          createdRollbackDirs.push(s);
        }
        return origMkdir(target, options as Parameters<typeof fs.mkdir>[1]);
      });

      // Failure during cleanNotesDirectory (after touchedNotesRoot = true) must roll back live notesRoot & delete rollbackDir
      // Specifically: if a.md is already unlinked before extra.md throws a persistent EBUSY error,
      // rollback must restore BOTH a.md and extra.md from rollbackDir without permanent deletion.
      const origUnlink = fs.unlink.bind(fs);
      const unlinkSpy = vi.spyOn(fs, 'unlink').mockImplementation(async (target) => {
        const s = String(target);
        if (s.startsWith(notesRoot) && s.endsWith('extra.md')) {
          const err = new Error('locked file') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        }
        return origUnlink(target);
      });

      await expect(service.restoreSnapshot('r-batch', { force: true })).rejects.toThrow();
      expect(createdRollbackDirs.length).toBeGreaterThan(0);
      expect(createdRollbackDirs[0]!.startsWith(stagingRoot + path.sep)).toBe(true);
      expect(path.dirname(createdRollbackDirs[0]!)).toBe(stagingRoot);
      expect(path.dirname(createdRollbackDirs[0]!)).not.toBe(os.tmpdir());
      expect(fsSync.existsSync(createdRollbackDirs[0]!)).toBe(false);
      // Rollback restored 'current live text' for a.md even though cleanNotesDirectory deleted a.md before failing on extra.md
      expect(await fs.readFile(path.join(notesRoot, 'a.md'), 'utf-8')).toBe('current live text');
      expect(await fs.readFile(path.join(notesRoot, 'extra.md'), 'utf-8')).toBe('extra live file');

      mkdirSpy.mockRestore();
      unlinkSpy.mockRestore();
    });

    it('captures and restores notes whose filenames start with double dots (..todo.md)', async () => {
      const userDataDir = await createTempDir('lm-snap-dotdot-user-');
      const notesRoot = await createTempDir('lm-snap-dotdot-notes-');
      const dotDotNotePath = path.join(notesRoot, '..todo.md');
      await fs.writeFile(dotDotNotePath, '# Original double-dot note', 'utf-8');

      const service = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
      });
      await service.captureSnapshot({ batchId: 'dotdot-batch', capturedAt: '2026-12-26T06:00:00.000Z' });

      await fs.writeFile(dotDotNotePath, '# Mutated content', 'utf-8');
      await fs.writeFile(path.join(notesRoot, 'extra.md'), '# Extra', 'utf-8');

      const restored = await service.restoreSnapshot('dotdot-batch', { force: true });
      expect(restored.ok).toBe(true);
      expect(restored.restoredNotes).toBe(true);
      expect(await fs.readFile(dotDotNotePath, 'utf-8')).toBe('# Original double-dot note');
      expect(fsSync.existsSync(path.join(notesRoot, 'extra.md'))).toBe(false);
    });

    it('only treats root .lifemanager as internal metadata and leaves nested sub/.lifemanager untouched on capture and restore', async () => {
      const userDataDir = await createTempDir('lm-snap-nested-meta-user-');
      const notesRoot = await createTempDir('lm-snap-nested-meta-notes-');
      const normalNotePath = path.join(notesRoot, 'a.md');
      const nestedMetaPath = path.join(notesRoot, 'sub', '.lifemanager', 'note-meta.json');
      const nestedTrashPath = path.join(notesRoot, 'sub', '.lifemanager', 'trash', 'kept.md');
      await fs.mkdir(path.dirname(nestedTrashPath), { recursive: true });
      await fs.writeFile(normalNotePath, '# Original note', 'utf-8');
      await fs.writeFile(nestedMetaPath, '{"nested":true}', 'utf-8');
      await fs.writeFile(nestedTrashPath, '# Keep nested trash', 'utf-8');

      const service = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
      });
      // Root has no .lifemanager/note-meta.json; nested sub/.lifemanager must NOT trigger ENOENT
      await expect(
        service.captureSnapshot({ batchId: 'nested-meta-batch', capturedAt: '2026-12-26T07:00:00.000Z' }),
      ).resolves.toBeDefined();

      await fs.writeFile(normalNotePath, '# Mutated note', 'utf-8');

      const restored = await service.restoreSnapshot('nested-meta-batch', { force: true });
      expect(restored.ok).toBe(true);
      expect(await fs.readFile(normalNotePath, 'utf-8')).toBe('# Original note');
      expect(await fs.readFile(nestedMetaPath, 'utf-8')).toBe('{"nested":true}');
      expect(await fs.readFile(nestedTrashPath, 'utf-8')).toBe('# Keep nested trash');
    });

    it('returns SNAPSHOT_CORRUPTED without touching live notes when declared SQLite or JSON DB snapshot file is missing', async () => {
      // 1. SQLite-backed snapshot missing lifemanager.db
      const userDataDir1 = await createTempDir('lm-snap-missing-sqlite-user-');
      const notesRoot1 = await createTempDir('lm-snap-missing-sqlite-notes-');
      const dbPath1 = path.join(userDataDir1, 'live.db');
      const liveSqlite = new Database(dbPath1);
      liveSqlite.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
      await fs.writeFile(path.join(notesRoot1, 'a.md'), '# Original note', 'utf-8');

      const swapMainSqliteFile = vi.fn(async () => undefined);
      try {
        const service1 = createExternalSnapshotService({
          getUserDataDir: () => userDataDir1,
          getSqliteDatabase: () => liveSqlite,
          swapMainSqliteFile,
          getNotesRoot: () => notesRoot1,
        });
        const captured1 = await service1.captureSnapshot({
          batchId: 'missing-sqlite-batch',
          capturedAt: '2026-12-30T08:00:00.000Z',
        });

        expect(captured1.snapshotDir).toBeTruthy();
        await fs.writeFile(path.join(notesRoot1, 'a.md'), '# Live edited note', 'utf-8');
        await fs.rm(path.join(captured1.snapshotDir!, 'lifemanager.db'), { force: true });

        const res1 = await service1.restoreSnapshot('missing-sqlite-batch', { force: true });
        expect(res1.ok).toBe(false);
        expect(res1.errorCode).toBe('SNAPSHOT_CORRUPTED');
        expect(res1.restoredDb).toBe(false);
        expect(res1.restoredNotes).toBe(false);
        expect(swapMainSqliteFile).not.toHaveBeenCalled();
        expect(await fs.readFile(path.join(notesRoot1, 'a.md'), 'utf-8')).toBe('# Live edited note');
      } finally {
        liveSqlite.close();
      }

      // 2. JSON-only snapshot missing db-snapshot.json
      const userDataDir2 = await createTempDir('lm-snap-missing-json-user-');
      const notesRoot2 = await createTempDir('lm-snap-missing-json-notes-');
      await fs.writeFile(path.join(notesRoot2, 'b.md'), '# Original json note', 'utf-8');
      const setDBData = vi.fn(async () => undefined);
      const service2 = createExternalSnapshotService({
        getUserDataDir: () => userDataDir2,
        getDBData: () => createEmptyDBData(),
        setDBData,
        getNotesRoot: () => notesRoot2,
      });
      const captured2 = await service2.captureSnapshot({
        batchId: 'missing-json-batch',
        capturedAt: '2026-12-30T09:00:00.000Z',
      });

      expect(captured2.snapshotDir).toBeTruthy();
      await fs.writeFile(path.join(notesRoot2, 'b.md'), '# Live json edited', 'utf-8');
      await fs.rm(path.join(captured2.snapshotDir!, 'db-snapshot.json'), { force: true });

      const res2 = await service2.restoreSnapshot('missing-json-batch', { force: true });
      expect(res2.ok).toBe(false);
      expect(res2.errorCode).toBe('SNAPSHOT_CORRUPTED');
      expect(res2.restoredDb).toBe(false);
      expect(res2.restoredNotes).toBe(false);
      expect(setDBData).not.toHaveBeenCalled();
      expect(await fs.readFile(path.join(notesRoot2, 'b.md'), 'utf-8')).toBe('# Live json edited');

      // 3. SQLite-only snapshot (hasSqliteBackup=true, hasJsonSnapshot=false) missing lifemanager.db
      // must STILL fail closed with SNAPSHOT_CORRUPTED even when neither SQLite dep is injected.
      const userDataDir3 = await createTempDir('lm-snap-missing-sqlite-nodeps-user-');
      const notesRoot3 = await createTempDir('lm-snap-missing-sqlite-nodeps-notes-');
      const dbPath3 = path.join(userDataDir3, 'live.db');
      const liveSqlite3 = new Database(dbPath3);
      liveSqlite3.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
      await fs.writeFile(path.join(notesRoot3, 'c.md'), '# Original note c', 'utf-8');
      try {
        const captureSvc3 = createExternalSnapshotService({
          getUserDataDir: () => userDataDir3,
          getSqliteDatabase: () => liveSqlite3,
          getNotesRoot: () => notesRoot3,
        });
        const captured3 = await captureSvc3.captureSnapshot({
          batchId: 'missing-sqlite-nodeps-batch',
          capturedAt: '2026-12-30T10:00:00.000Z',
        });
        await fs.writeFile(path.join(notesRoot3, 'c.md'), '# Live edited note c', 'utf-8');
        await fs.rm(path.join(captured3.snapshotDir!, 'lifemanager.db'), { force: true });

        const restoreSvcNoSqliteDeps = createExternalSnapshotService({
          getUserDataDir: () => userDataDir3,
          getNotesRoot: () => notesRoot3,
        });
        const res3 = await restoreSvcNoSqliteDeps.restoreSnapshot('missing-sqlite-nodeps-batch', { force: true });
        expect(res3.ok).toBe(false);
        expect(res3.errorCode).toBe('SNAPSHOT_CORRUPTED');
        expect(res3.restoredDb).toBe(false);
        expect(res3.restoredNotes).toBe(false);
        expect(await fs.readFile(path.join(notesRoot3, 'c.md'), 'utf-8')).toBe('# Live edited note c');
      } finally {
        liveSqlite3.close();
      }
    });
  });
});
