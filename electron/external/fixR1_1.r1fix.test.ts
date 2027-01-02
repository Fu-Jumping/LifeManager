// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
} from '../../src/shared/externalAgentTypes';
import { createExternalBridgeServer } from './bridgeServer';
import {
  applyExternalClientInstall,
  detectExternalClientTargets,
  planExternalClientInstall,
  runExternalAgentDiagnostics,
} from './clientInstaller';
import { createFocusDeferralTray } from './focusDeferralTray';
import { createMcpHttpHandler } from './mcpServer';
import { hasExplicitTierCFlagDeep } from './riskEngine';
import { redactBridgeStatusSnapshot } from './statusRedaction';

const tempDirs: string[] = [];
const activeServers: Array<{ stop?: () => Promise<void>; close?: (cb?: () => void) => void }> = [];

const makeTempDir = async (prefix: string): Promise<string> => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const EMPTY_LEASE: ExternalAgentLeaseState = {
  mode: 'idle',
  leaseId: null,
  batchId: null,
  clientId: null,
  readCountActive: 0,
  deferredFocusCount: 0,
};

const EMPTY_CLIENT_POLICIES = {} as ExternalBridgeStatusSnapshot['clientPolicies'];

const makeStatus = (): ExternalBridgeStatusSnapshot => ({
  running: true,
  mode: 'headless',
  host: '127.0.0.1',
  port: 0,
  protocolVersion: '1.0.0',
  startedAt: '2026-12-30T00:00:00.000Z',
  idleTimeoutMs: 60000,
  leaseState: EMPTY_LEASE,
  clientPolicies: EMPTY_CLIENT_POLICIES,
  recentBatches: [],
  recentAuditEntries: [],
});

afterEach(async () => {
  vi.restoreAllMocks();
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    if (srv.stop) {
      await srv.stop();
    } else if (srv.close) {
      await new Promise<void>((resolve) => srv.close!(() => resolve()));
    }
  }
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('fix-r1-1 regressions', () => {
  it('G13-07 & G13-35: focusDeferralTray clears quarantine, waits for quarantine chain, and archives corrupt files', async () => {
    const root = await makeTempDir('lm-r1-tray-');
    const persistPath = path.join(root, 'focus-deferral-tray.json');
    const quarantinePath = `${persistPath}.quarantine.json`;
    await fsp.writeFile(persistPath, '{bad json', 'utf8');
    await fsp.writeFile(quarantinePath, '{"not":"array"}', 'utf8');

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const tray = createFocusDeferralTray({
        persistPath,
        maxRetriesPerItem: 1,
        persistFocusSession: async () => {
          throw new Error('db locked');
        },
      });
      const filesAfterLoad = await fsp.readdir(root);
      expect(filesAfterLoad.some((name) => name.startsWith('focus-deferral-tray.json.corrupt-'))).toBe(true);
      expect(
        filesAfterLoad.some((name) => name.startsWith('focus-deferral-tray.json.quarantine.json.corrupt-')),
      ).toBe(true);

      tray.enqueueFocusCompletion({
        date: '2026-12-30',
        startTime: '08:00',
        endTime: '08:25',
        duration: 25,
        tag: '学习',
      });
      await tray.flushPendingFocusCompletions();
      await expect(fsp.access(quarantinePath)).resolves.toBeUndefined();

      tray.clear();
      await expect(tray.waitForPersistence?.()).resolves.toBe(true);
      await expect(fsp.access(quarantinePath)).rejects.toThrow();
    } finally {
      errSpy.mockRestore();
    }
  });

  it('G13-09, G13-34, G13-40: bridgeServer maps error statuses, redacts 500 errors, and rolls back mode on write failure', async () => {
    const root = await makeTempDir('lm-r1-bridge-');
    const discoveryPath = path.join(root, 'bridge-discovery.json');
    let nextCode = 'FOCUS_LOCKED';
    let throwSecret = false;

    const server = createExternalBridgeServer({
      discoveryPath,
      port: 0,
      masterToken: 'tok-r1-bridge-master',
      defaultScope: 'write_r2_trusted_snapshot',
      executor: {
        executeTool: async () => {
          if (throwSecret) {
            throw new Error('secret-internal-path C:\\Users\\alice\\db');
          }
          return {
            ok: false,
            toolName: 'task.create',
            riskLevel: 'R1',
            undoAvailable: false,
            errorCode: nextCode,
            errorMessage: nextCode,
          };
        },
        beginBatch: async () => ({ ok: false, batchId: '', errorCode: 'FOCUS_LOCKED' }),
        commitBatch: async () => ({ ok: false, batchId: '', errorCode: 'needs_approval' }),
        undoBatch: async () => ({ ok: false, batchId: '', errorCode: 'RESTORE_PATH_UNSAFE' }),
        getStatus: async () => makeStatus(),
        getLeaseState: async () => EMPTY_LEASE,
      },
    });
    activeServers.push(server);
    const started = await server.start();

    const callTool = async () =>
      fetch(`${started.baseUrl}/v1/tools/call`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${started.token}`,
          'X-LM-Client-Id': 'lm-cli',
        },
        body: JSON.stringify({ toolName: 'task.create', args: { title: 't' } }),
      });

    expect((await callTool()).status).toBe(409);
    nextCode = 'needs_approval';
    expect((await callTool()).status).toBe(409);
    nextCode = 'RESTORE_PATH_UNSAFE';
    expect((await callTool()).status).toBe(403);

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      throwSecret = true;
      const errRes = await callTool();
      expect(errRes.status).toBe(500);
      const errJson = (await errRes.json()) as { errorMessage?: string };
      expect(errJson.errorMessage).toBe('Internal bridge server error.');
    } finally {
      errSpy.mockRestore();
    }

    // Replace discovery file with a directory to force write failure during setMode
    await fsp.rm(discoveryPath, { force: true });
    await fsp.mkdir(discoveryPath);
    expect(server.getMode()).toBe('headless');
    expect(() => server.setMode('gui')).toThrow();
    expect(server.getMode()).toBe('headless');
  });

  it('G13-14, G13-16, G13-43, G13-49: clientInstaller TOML dotted keys, TOCTOU guard, URL/comment/node checks, and /health verification', async () => {
    const root = await makeTempDir('lm-r1-installer-');
    const homeDir = path.join(root, 'home');
    const codexDir = path.join(homeDir, '.codex');
    const codexPath = path.join(codexDir, 'config.toml');
    const cliEntryPath = path.join(root, 'bin', 'lm.mjs');
    const fakeExecPath = path.join(root, 'Qingzhu.exe');
    await fsp.mkdir(codexDir, { recursive: true });
    await fsp.mkdir(path.dirname(cliEntryPath), { recursive: true });
    await fsp.writeFile(cliEntryPath, '// cli', 'utf8');
    await fsp.writeFile(fakeExecPath, 'exe', 'utf8');

    // G13-14: dotted key followed by unrelated top-level key must not be swallowed
    await fsp.writeFile(
      codexPath,
      'mcp_servers.lifemanager.command = "node"\nmodel = "gpt-5"\n',
      'utf8',
    );
    const plan = planExternalClientInstall('codex', {
      homeDir,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
    });
    expect(plan.canApply).toBe(true);
    const sectionIdx = plan.mergedPreview.indexOf('[mcp_servers.lifemanager]');
    const modelIdx = plan.mergedPreview.indexOf('model = "gpt-5"');
    expect(modelIdx).toBeGreaterThanOrEqual(0);
    expect(sectionIdx).toBeGreaterThan(modelIdx);

    // G13-43: inline comment, node.exe detection, non-loopback HTTP URL rejected
    const quotedEntry = cliEntryPath.replace(/\\/g, '\\\\');
    await fsp.writeFile(
      codexPath,
      `[mcp_servers.lifemanager]\ncommand = "C:\\\\nodejs\\\\node.exe" # legacy\nargs = ["${quotedEntry}"] # entry\n`,
      'utf8',
    );
    const nodeTargets = detectExternalClientTargets({
      homeDir,
      platform: 'win32',
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
    });
    const codexNode = nodeTargets.find((t) => t.targetId === 'codex');
    expect(codexNode?.usesLegacyNode).toBe(true);
    expect(codexNode?.status).toBe('stale_path');

    await fsp.writeFile(
      codexPath,
      '[mcp_servers.lifemanager]\nurl = "http://evil.example.com/mcp"\n',
      'utf8',
    );
    const httpTargets = detectExternalClientTargets({
      homeDir,
      platform: 'win32',
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
    });
    expect(httpTargets.find((t) => t.targetId === 'codex')?.status).toBe('stale_path');

    // G13-16: TOCTOU modification between plan & write is rejected without overwriting
    await fsp.writeFile(codexPath, 'model = "gpt-5"\n', 'utf8');
    const origLstat = fsp.lstat.bind(fsp);
    const lstatSpy = vi.spyOn(fsp, 'lstat').mockImplementationOnce(async (target) => {
      await fsp.writeFile(String(target), 'model = "concurrent"\n', 'utf8');
      return origLstat(target);
    });
    const toctouRes = await applyExternalClientInstall('codex', {
      homeDir,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
    });
    lstatSpy.mockRestore();
    expect(toctouRes.ok).toBe(false);
    expect(toctouRes.errorMessage).toContain('已被修改');
    expect(await fsp.readFile(codexPath, 'utf8')).toBe('model = "concurrent"\n');

    // G13-49: /health missing protocolVersion/pid fails diagnostics and redacts token
    const fakeHealth = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, status: 'ok' }));
    });
    activeServers.push(fakeHealth);
    await new Promise<void>((resolve) => fakeHealth.listen(0, '127.0.0.1', resolve));
    const port = (fakeHealth.address() as AddressInfo).port;
    const secretToken = 'tok-r1-diag-secret';
    const diag = await runExternalAgentDiagnostics({
      homeDir,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
      bridgeHost: '127.0.0.1',
      bridgePort: port,
      bridgeToken: secretToken,
    });
    expect(diag.checks.find((c) => c.id === 'bridge_health')?.status).toBe('fail');
    expect(JSON.stringify(diag)).not.toContain(secretToken);
  });

  it('G13-18: statusRedaction strips resolvedOutputPath without export scope and converges group-filtered batch metadata', () => {
    const homeFile = path.join(os.homedir(), 'Pictures', 'summary.png');
    const baseStatus: ExternalBridgeStatusSnapshot = {
      ...makeStatus(),
      mode: 'gui',
      port: 4199,
      recentBatches: [
        {
          batchId: 'b-1',
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          status: 'committed',
          startedAt: '2026-12-30T00:00:00.000Z',
          summary: '创建任务并写入私密笔记',
          hasFullSnapshot: true,
          entries: [
            {
              seq: 1,
              toolName: 'task.create',
              riskLevel: 'R1',
              summary: '创建任务',
              executedAt: '2026-12-30T00:00:01.000Z',
              mutatedCollections: ['tasks'],
            },
            {
              seq: 2,
              toolName: 'notes.write',
              riskLevel: 'R2',
              summary: '写私密笔记',
              executedAt: '2026-12-30T00:00:02.000Z',
              mutatedCollections: ['notes'],
            },
          ],
          affectedCollections: ['tasks', 'notes'],
          affectedPaths: ['secret.md'],
          undoAvailable: true,
        },
      ],
      recentAuditEntries: [
        {
          id: 'aud-1',
          timestamp: '2026-12-30T00:00:03.000Z',
          clientId: 'codex',
          toolName: 'summary.export_image',
          riskLevel: 'R0',
          scope: 'write_r2_trusted_snapshot',
          outcome: 'ok',
          summary: '导出总结图',
          durationMs: 100,
          meta: {
            resolvedOutputPath: homeFile,
          },
        },
      ],
    };

    const noExport = redactBridgeStatusSnapshot(baseStatus, {
      clientId: 'codex',
      effectiveScope: 'write_r2_trusted_snapshot',
      allowExport: false,
      allowedGroups: ['core'],
    });
    expect(noExport.recentBatches[0]?.affectedCollections).toEqual(['tasks']);
    // R2-1-01: 跨组无 notes 权限时必须脱敏隐藏受限笔记路径
    expect(noExport.recentBatches[0]?.affectedPaths).toEqual([]);
    expect(noExport.recentBatches[0]?.summary).not.toContain('私密笔记');
    expect(noExport.recentAuditEntries[0]?.meta).not.toHaveProperty('resolvedOutputPath');

    const withExport = redactBridgeStatusSnapshot(baseStatus, {
      clientId: 'codex',
      effectiveScope: 'write_r2_trusted_snapshot',
      allowExport: true,
      allowedGroups: ['all'],
    });
    expect(withExport.recentAuditEntries[0]?.meta?.resolvedOutputPath).toMatch(/^~/);
    expect(withExport.recentBatches[0]?.affectedPaths).toEqual(['secret.md']);
  });

  it('G13-39: mcpServer narrows array x-lm-scope and x-lm-export-scope fail-closed', async () => {
    const handler = createMcpHttpHandler({
      defaultScope: 'write_r2_trusted_snapshot',
      listToolDefinitions: () => [
        {
          name: 'summary.export_image',
          description: 'export',
          parameters: { type: 'object', properties: {} },
        },
      ],
      executor: {
        executeTool: async () => ({
          ok: true,
          toolName: 'summary.export_image',
          riskLevel: 'R0',
          undoAvailable: false,
          outcome: { kind: 'ok', summary: 'ok', data: {} },
        }),
        beginBatch: async () => ({ ok: true, batchId: 'b1' }),
        commitBatch: async () => ({ ok: true, batchId: 'b1' }),
        undoBatch: async () => ({ ok: true, batchId: 'b1' }),
        getStatus: async () => makeStatus(),
        getLeaseState: async () => EMPTY_LEASE,
      },
    });

    const invoke = async (headers: Record<string, string | string[]>, bodyObj: unknown) => {
      const req = new PassThrough() as unknown as http.IncomingMessage;
      req.method = 'POST';
      req.url = '/mcp';
      req.headers = { 'content-type': 'application/json', ...headers };
      const chunks: Buffer[] = [];
      let ended = false;
      const res = {
        get writableEnded() {
          return ended;
        },
        destroyed: false,
        writeHead: vi.fn(),
        end: vi.fn((data?: string | Buffer) => {
          if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
          ended = true;
        }),
      } as unknown as http.ServerResponse;
      const promise = handler.handleHttpRequest(req, res, { allowExport: true });
      (req as unknown as PassThrough).end(JSON.stringify(bodyObj));
      await promise;
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        error?: { code?: number; data?: { errorCode?: string } };
        result?: { tools?: Array<{ name: string }> };
      };
    };

    const exportRes = await invoke(
      { 'x-lm-export-scope': ['1', '0'] },
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'summary_export_image', arguments: {} } },
    );
    expect(exportRes.error?.data?.errorCode).toBe('EXPORT_SCOPE_REQUIRED');

    const scopeRes = await invoke(
      { 'x-lm-scope': ['write_r2_trusted_snapshot', 'read'] },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    );
    expect(scopeRes.result?.tools?.some((t) => t.name === 'batch_begin')).toBe(false);
    handler.close();
  });

  it('G13-47: riskEngine hasExplicitTierCFlagDeep fails closed beyond maxDepth', () => {
    let deep: Record<string, unknown> = { hardDelete: true };
    for (let i = 0; i < 14; i += 1) {
      deep = { nested: deep };
    }
    expect(hasExplicitTierCFlagDeep(deep)).toBe(true);

    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(hasExplicitTierCFlagDeep(cyclic)).toBe(false);
  });
});
