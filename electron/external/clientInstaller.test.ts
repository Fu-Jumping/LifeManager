// @vitest-environment node
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import type {
  ExternalBridgeStatusSnapshot,
} from '../../src/shared/externalAgentTypes';
import { createReadTools } from '../ai/tools/readTools';
import { createAgentToolRegistry } from '../ai/tools/toolRegistry';
import type { ExternalBridgeExecutor } from './bridgeContract';
import {
  applyExternalClientInstall,
  detectExternalClientTargets,
  planExternalClientInstall,
  resolveExternalCliRuntime,
  runExternalAgentDiagnostics,
} from './clientInstaller';
import { createMcpHttpHandler } from './mcpServer';

const tempDirs: string[] = [];
const activeServers: http.Server[] = [];

const makeTempDir = async (prefix: string): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('clientInstaller', () => {
  it('resolveExternalCliRuntime uses electron_node in packaged mode and falls back from missing/old system node in dev mode', () => {
    const cliEntryPath = path.join(os.tmpdir(), 'fake-lm.mjs');
    const execPath = path.join(os.tmpdir(), 'Qingzhu.exe');

    const packaged = resolveExternalCliRuntime({
      isPackaged: true,
      execPath,
      cliEntryPath,
      probeNodeVersion: () => 'v22.10.0',
      fileExists: () => true,
    });
    expect(packaged.mode).toBe('electron_node');
    expect(packaged.command).toBe(execPath);
    expect(packaged.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });

    const devSystem = resolveExternalCliRuntime({
      isPackaged: false,
      execPath,
      cliEntryPath,
      probeNodeVersion: () => 'v22.10.0',
      fileExists: () => true,
    });
    expect(devSystem.mode).toBe('system_node');
    expect(devSystem.command).toBe('node');
    expect(devSystem.env).toEqual({});

    const devOldNode = resolveExternalCliRuntime({
      isPackaged: false,
      execPath,
      cliEntryPath,
      probeNodeVersion: () => 'v18.19.0',
      fileExists: () => true,
    });
    expect(devOldNode.mode).toBe('electron_node');
    expect(devOldNode.command).toBe(execPath);
    expect(devOldNode.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
  });

  it('detects all 6 targets, splits claude_code vs claude_desktop, handles Antigravity dual paths, and flags stale/parse_error states', async () => {
    const root = await makeTempDir('lm-detect-');
    const homeDir = path.join(root, 'home');
    const appDataDir = path.join(root, 'appdata');
    const cliEntryPath = path.join(root, 'bin', 'lm.mjs');
    const fakeExecPath = path.join(root, 'Qingzhu.exe');

    await fs.mkdir(path.dirname(cliEntryPath), { recursive: true });
    await fs.writeFile(cliEntryPath, '// cli', 'utf8');
    await fs.writeFile(fakeExecPath, 'exe', 'utf8');

    // Antigravity dual path: legacy contains lifemanager, primary does not -> prefers legacy
    const agPrimary = path.join(homeDir, '.gemini', 'config', 'mcp_config.json');
    const agLegacy = path.join(homeDir, '.gemini', 'antigravity', 'mcp_config.json');
    await fs.mkdir(path.dirname(agPrimary), { recursive: true });
    await fs.mkdir(path.dirname(agLegacy), { recursive: true });
    await fs.writeFile(agPrimary, JSON.stringify({ mcpServers: { other: { command: 'x' } } }), 'utf8');
    await fs.writeFile(
      agLegacy,
      JSON.stringify({
        mcpServers: {
          lifemanager: {
            command: fakeExecPath,
            args: [cliEntryPath, 'mcp-stdio', '--client', 'antigravity'],
            env: { ELECTRON_RUN_AS_NODE: '1' },
          },
        },
      }),
      'utf8',
    );

    // Codex with duplicate [mcp_servers.lifemanager] headers -> stale_path
    const codexPath = path.join(homeDir, '.codex', 'config.toml');
    await fs.mkdir(path.dirname(codexPath), { recursive: true });
    await fs.writeFile(
      codexPath,
      [
        '[mcp_servers.lifemanager]',
        'command = "node"',
        'args = ["C:\\\\old\\\\lm.mjs", "mcp-stdio"]',
        '',
        '[mcp_servers.lifemanager]',
        'command = "node"',
        'args = ["C:\\\\other\\\\lm.mjs", "mcp-stdio"]',
      ].join('\n'),
      'utf8',
    );

    // Claude Code present and unconfigured; Claude Desktop absent
    await fs.writeFile(path.join(homeDir, '.claude.json'), JSON.stringify({ projects: {} }), 'utf8');

    // Z Code with malformed JSON -> parse_error
    const zcodePath = path.join(homeDir, '.zcode', 'cli', 'config.json');
    await fs.mkdir(path.dirname(zcodePath), { recursive: true });
    await fs.writeFile(zcodePath, '{ invalid json', 'utf8');

    const targets = detectExternalClientTargets({
      homeDir,
      appDataDir,
      platform: 'win32',
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
    });
    expect(targets.map((t) => t.targetId)).toEqual([
      'antigravity',
      'codex',
      'claude_code',
      'claude_desktop',
      'workbuddy',
      'zcode',
    ]);

    const byId = new Map(targets.map((t) => [t.targetId, t]));
    expect(byId.get('antigravity')?.configPath).toBe(agLegacy);
    expect(byId.get('antigravity')?.status).toBe('configured');
    expect(byId.get('antigravity')?.alternatePaths).toEqual([agPrimary]);

    expect(byId.get('codex')?.status).toBe('stale_path');
    expect(byId.get('codex')?.statusDetail).toContain('重复');

    expect(byId.get('claude_code')?.status).toBe('not_configured');
    expect(byId.get('claude_code')?.clientId).toBe('claude');
    expect(byId.get('claude_desktop')?.status).toBe('not_installed');
    expect(byId.get('claude_desktop')?.configPath).toContain('Claude');

    expect(byId.get('workbuddy')?.status).toBe('not_installed');
    expect(byId.get('zcode')?.status).toBe('parse_error');

    // Legacy bare node flagged as stale_path in packaged mode even if script path matches
    await fs.writeFile(
      agLegacy,
      JSON.stringify({
        mcpServers: {
          lifemanager: {
            command: 'node',
            args: [cliEntryPath, 'mcp-stdio', '--client', 'antigravity'],
          },
        },
      }),
      'utf8',
    );
    const rechecked = detectExternalClientTargets({
      homeDir,
      appDataDir,
      platform: 'win32',
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
    });
    expect(rechecked.find((t) => t.targetId === 'antigravity')?.status).toBe('stale_path');
    expect(rechecked.find((t) => t.targetId === 'antigravity')?.usesLegacyNode).toBe(true);
  });

  it('safely backs up and merges Z Code JSON preserving hooks/plugins, and repairs Codex TOML removing duplicates without clobbering other servers', async () => {
    const root = await makeTempDir('lm-install-');
    const homeDir = path.join(root, 'home');
    const appDataDir = path.join(root, 'appdata');
    const cliEntryPath = path.join(root, 'bin', 'lm.mjs');
    const fakeExecPath = path.join(root, 'Qingzhu.exe');

    await fs.mkdir(path.dirname(cliEntryPath), { recursive: true });
    await fs.writeFile(cliEntryPath, '// cli', 'utf8');
    await fs.writeFile(fakeExecPath, 'exe', 'utf8');

    const zcodePath = path.join(homeDir, '.zcode', 'cli', 'config.json');
    await fs.mkdir(path.dirname(zcodePath), { recursive: true });
    await fs.writeFile(
      zcodePath,
      JSON.stringify(
        {
          hooks: { preCommit: 'echo ok' },
          plugins: ['my-plugin'],
          mcp: {
            servers: {
              other: { command: 'other-bin', args: [] },
            },
          },
        },
        null,
        2,
      ),
      'utf8',
    );

    const enabledCalls: string[] = [];
    const fixedNow = () => new Date(2026, 11, 30, 14, 30, 45);
    const zcodeResult = await applyExternalClientInstall('zcode', {
      homeDir,
      appDataDir,
      platform: process.platform,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
      now: fixedNow,
      currentPolicy: { enabled: false, scope: 'write_r2_trusted_snapshot' },
      onEnableClient: (cid) => {
        enabledCalls.push(cid);
      },
    });
    expect(zcodeResult.ok).toBe(true);
    expect(zcodeResult.enabledClient).toBe(true);
    expect(enabledCalls).toEqual(['zcode']);
    expect(zcodeResult.backupPath).toBe(`${zcodePath}.bak-20261230-143045`);

    const mergedZcode = JSON.parse(await fs.readFile(zcodePath, 'utf8')) as {
      hooks: { preCommit: string };
      plugins: string[];
      mcp: { servers: Record<string, { command: string; args: string[]; env?: Record<string, string> }> };
    };
    expect(mergedZcode.hooks).toEqual({ preCommit: 'echo ok' });
    expect(mergedZcode.plugins).toEqual(['my-plugin']);
    expect(mergedZcode.mcp.servers.other).toEqual({ command: 'other-bin', args: [] });
    expect(mergedZcode.mcp.servers.lifemanager.command).toBe(fakeExecPath);
    expect(mergedZcode.mcp.servers.lifemanager.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
    // P0-3: 不得硬编码 --allow-export=false
    expect(mergedZcode.mcp.servers.lifemanager.args.join(' ')).not.toContain('--allow-export');

    // Codex TOML with duplicate lifemanager sections + preserved other server
    const codexPath = path.join(homeDir, '.codex', 'config.toml');
    await fs.mkdir(path.dirname(codexPath), { recursive: true });
    await fs.writeFile(
      codexPath,
      [
        'model = "o3"',
        '',
        '[mcp_servers.lifemanager]',
        'command = "node"',
        'args = ["old/lm.mjs"]',
        '',
        '[mcp_servers.lifemanager.env]',
        'FOO = "bar"',
        '',
        '[mcp_servers.other]',
        'command = "other-mcp"',
        '',
        '[mcp_servers.lifemanager]',
        'command = "node"',
        'args = ["stale/lm.mjs"]',
      ].join('\n'),
      'utf8',
    );

    const codexPlan = planExternalClientInstall('codex', {
      homeDir,
      appDataDir,
      platform: process.platform,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
      currentPolicy: { enabled: true, scope: 'write_r2_trusted_snapshot' },
    });
    expect(codexPlan.action).toBe('repair');
    expect(codexPlan.canApply).toBe(true);
    expect(codexPlan.willAutoEnableClient).toBe(false);

    const codexRes = await applyExternalClientInstall('codex', {
      homeDir,
      appDataDir,
      platform: process.platform,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
      now: fixedNow,
      currentPolicy: { enabled: true, scope: 'write_r2_trusted_snapshot' },
    });
    expect(codexRes.ok).toBe(true);
    expect(codexRes.backupPath).toBe(`${codexPath}.bak-20261230-143045`);
    const mergedCodex = await fs.readFile(codexPath, 'utf8');
    expect(mergedCodex).toContain('model = "o3"');
    expect(mergedCodex).toContain('[mcp_servers.other]');
    expect(mergedCodex).toContain('command = "other-mcp"');
    expect(mergedCodex.match(/^\[mcp_servers\.lifemanager\]$/gm)).toHaveLength(1);
    expect(mergedCodex).toContain('ELECTRON_RUN_AS_NODE = "1"');
    expect(mergedCodex).not.toContain('--allow-export');
  });

  it('parses and preserves multiline TOML arrays in other sections and replaces multiline lifemanager args cleanly', async () => {
    const root = await makeTempDir('lm-toml-multiline-');
    const homeDir = path.join(root, 'home');
    const cliEntryPath = path.join(root, 'bin', 'lm.mjs');
    const fakeExecPath = path.join(root, 'Qingzhu.exe');
    await fs.mkdir(path.dirname(cliEntryPath), { recursive: true });
    await fs.writeFile(cliEntryPath, '// cli', 'utf8');
    await fs.writeFile(fakeExecPath, 'exe', 'utf8');

    const codexPath = path.join(homeDir, '.codex', 'config.toml');
    await fs.mkdir(path.dirname(codexPath), { recursive: true });
    const oldLmEscaped = path.join(root, 'old', 'lm.mjs').replace(/\\/g, '\\\\');
    const execEscaped = fakeExecPath.replace(/\\/g, '\\\\');
    await fs.writeFile(
      codexPath,
      [
        'model = "gpt-5"',
        '',
        '[mcp_servers.other]',
        'command = "uvx"',
        'args = [',
        '  "--from",',
        '  "some-pkg", # inline comment with [brackets]',
        '  "server",',
        ']',
        '',
        '[mcp_servers.lifemanager]',
        `command = "${execEscaped}"`,
        'args = [',
        `  "${oldLmEscaped}",`,
        '  "mcp-stdio",',
        '  "--client",',
        '  "codex",',
        ']',
      ].join('\n'),
      'utf8',
    );

    const detected = detectExternalClientTargets({
      homeDir,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
    });
    const codexTarget = detected.find((item) => item.targetId === 'codex')!;
    expect(codexTarget.status).toBe('stale_path');
    expect(codexTarget.detectedEntryPath).toBe(path.join(root, 'old', 'lm.mjs'));

    const res = await applyExternalClientInstall('codex', {
      homeDir,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
      currentPolicy: { enabled: true, scope: 'write_r2_trusted_snapshot' },
    });
    expect(res.ok).toBe(true);
    const merged = await fs.readFile(codexPath, 'utf8');
    expect(merged).toContain('"some-pkg", # inline comment with [brackets]');
    expect(merged).toContain('command = "uvx"');
    expect(merged.match(/^\[mcp_servers\.lifemanager\]$/gm)).toHaveLength(1);
    expect(merged).not.toContain(oldLmEscaped);
  });

  it('refuses malformed JSON without altering original file and refuses symlink targets', async () => {
    const root = await makeTempDir('lm-guard-');
    const homeDir = path.join(root, 'home');
    const cliEntryPath = path.join(root, 'bin', 'lm.mjs');
    const fakeExecPath = path.join(root, 'Qingzhu.exe');
    await fs.mkdir(path.dirname(cliEntryPath), { recursive: true });
    await fs.writeFile(cliEntryPath, '// cli', 'utf8');
    await fs.writeFile(fakeExecPath, 'exe', 'utf8');

    const badPath = path.join(homeDir, '.claude.json');
    await fs.mkdir(homeDir, { recursive: true });
    await fs.writeFile(badPath, '{not-json', 'utf8');
    const badRes = await applyExternalClientInstall('claude_code', {
      homeDir,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
    });
    expect(badRes.ok).toBe(false);
    expect(await fs.readFile(badPath, 'utf8')).toBe('{not-json');

    // Symlink target test (skip cleanly if OS forbids creating file symlinks without elevation)
    const realTarget = path.join(root, 'real.json');
    const workbuddyPath = path.join(homeDir, '.workbuddy', 'mcp.json');
    await fs.mkdir(path.dirname(workbuddyPath), { recursive: true });
    await fs.writeFile(realTarget, '{"mcpServers":{}}', 'utf8');
    let symlinkCreated = false;
    try {
      await fs.symlink(realTarget, workbuddyPath, 'file');
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      const symRes = await applyExternalClientInstall('workbuddy', {
        homeDir,
        isPackaged: true,
        execPath: fakeExecPath,
        cliEntryPath,
      });
      expect(symRes.ok).toBe(false);
      expect(symRes.errorMessage).toContain('符号链接');
    }
  });

  it('runExternalAgentDiagnostics performs real /health + /mcp handshake + tools/list + DELETE without leaking bearer token', async () => {
    const root = await makeTempDir('lm-diag-');
    const homeDir = path.join(root, 'home');
    const cliEntryPath = path.join(root, 'bin', 'lm.mjs');
    const fakeExecPath = path.join(root, 'Qingzhu.exe');
    await fs.mkdir(path.dirname(cliEntryPath), { recursive: true });
    await fs.writeFile(cliEntryPath, '// cli', 'utf8');
    await fs.writeFile(fakeExecPath, 'exe', 'utf8');

    const emptyDb = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
    } as DBData;
    const toolBus = createAgentToolRegistry(createReadTools({ getSnapshot: () => emptyDb }));
    const executor: ExternalBridgeExecutor = {
      beginBatch: vi.fn(),
      commitBatch: vi.fn(),
      undoBatch: vi.fn(),
      executeTool: vi.fn(),
      getStatus: () => ({} as ExternalBridgeStatusSnapshot),
      getLeaseState: () => ({
        mode: 'idle',
        leaseId: null,
        batchId: null,
        clientId: null,
        readCountActive: 0,
        deferredFocusCount: 0,
      }),
    };
    const mcpHandler = createMcpHttpHandler({
      executor,
      toolBus,
      defaultScope: 'read',
    });

    const server = http.createServer(async (req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            status: 'ok',
            protocolVersion: '2025-11-25',
            pid: process.pid,
          }),
        );
        return;
      }
      await mcpHandler.handleHttpRequest(req, res, { tokenType: 'master' });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected numeric port');
    }

    const secretToken = 'tok-super-secret-diag-12345';
    const result = await runExternalAgentDiagnostics({
      homeDir,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
      bridgeHost: '127.0.0.1',
      bridgePort: address.port,
      bridgeToken: secretToken,
      bridgeRunning: true,
    });

    expect(result.ok).toBe(true);
    expect(result.checks.map((c) => c.id)).toEqual([
      'runtime',
      'cli_bundle',
      'bridge_health',
      'mcp_handshake',
      'client_configs',
    ]);
    expect(result.checks.find((c) => c.id === 'runtime')?.status).toBe('pass');
    expect(result.checks.find((c) => c.id === 'cli_bundle')?.status).toBe('pass');
    expect(result.checks.find((c) => c.id === 'bridge_health')?.status).toBe('pass');
    expect(result.checks.find((c) => c.id === 'mcp_handshake')?.status).toBe('pass');
    expect(mcpHandler.getActiveSessionCount()).toBe(0);
    expect(JSON.stringify(result)).not.toContain(secretToken);
  });

  it('R2-5-10: aborts diagnostics /health when body stalls past timeoutMs after headers arrive and tolerates mock Responses without body.cancel', async () => {
    const root = await makeTempDir('lm-diag-timeout-');
    const homeDir = path.join(root, 'home');
    const cliEntryPath = path.join(root, 'bin', 'lm.mjs');
    const fakeExecPath = path.join(root, 'Qingzhu.exe');
    await fs.mkdir(path.dirname(cliEntryPath), { recursive: true });
    await fs.writeFile(cliEntryPath, '// cli', 'utf8');
    await fs.writeFile(fakeExecPath, 'exe', 'utf8');

    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.flushHeaders();
        // Intentionally leave body hanging past timeoutMs
        return;
      }
      res.writeHead(404);
      res.end();
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected numeric port');
    }

    const startedAt = Date.now();
    const timeoutResult = await runExternalAgentDiagnostics({
      homeDir,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
      bridgeHost: '127.0.0.1',
      bridgePort: address.port,
      bridgeToken: 'tok-timeout-test',
      bridgeRunning: true,
      timeoutMs: 120,
    });
    const elapsedMs = Date.now() - startedAt;
    expect(elapsedMs).toBeLessThan(3000);
    const healthCheck = timeoutResult.checks.find((c) => c.id === 'bridge_health');
    expect(healthCheck?.status).toBe('fail');
    expect(healthCheck?.summary).toBe('无法连接本地桥接');

    // Mock Response lacking body.cancel on non-ok response must not throw
    const mockFetch = vi.fn(async () => ({
      ok: false,
      status: 503,
      headers: new Headers(),
      json: async () => ({}),
    }) as unknown as Response);
    const mockResult = await runExternalAgentDiagnostics({
      homeDir,
      isPackaged: true,
      execPath: fakeExecPath,
      cliEntryPath,
      bridgeHost: '127.0.0.1',
      bridgePort: 12345,
      bridgeToken: 'tok-mock-no-cancel',
      bridgeRunning: true,
      fetchFn: mockFetch as unknown as typeof fetch,
      timeoutMs: 200,
    });
    expect(mockResult.checks.find((c) => c.id === 'bridge_health')).toMatchObject({
      status: 'fail',
      summary: 'HTTP 503',
    });
  });
});
