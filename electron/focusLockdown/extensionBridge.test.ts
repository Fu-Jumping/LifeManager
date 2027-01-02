import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyBearerToken } from '../external/bridgeAuth';
import { createExternalBridgeServer, type ExternalBridgeServer } from '../external/bridgeServer';
import type { ExternalBridgeExecutor } from '../external/bridgeContract';
import { createFocusLockCoordinator } from './coordinator';
import {
  EXTENSION_REQUIRED_FILES,
  FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME,
  FOCUS_LOCK_EXTENSION_README_NAME,
  exportFocusLockExtensionBundle,
  resolveBundledFocusExtensionDir,
} from './extensionBundleService';

const createMockExecutor = (): ExternalBridgeExecutor => ({
  getStatus: vi.fn(async () => ({
    running: true,
    mode: 'gui' as const,
    host: '127.0.0.1' as const,
    port: 0,
    startedAt: null,
    idleTimeoutMs: 0,
    recentBatches: [],
    protocolVersion: '1',
    clientPolicies: {} as never,
    leaseState: { active: false } as never,
  })),
  getLeaseState: vi.fn(() => ({ active: false }) as never),
  executeTool: vi.fn(async () => ({
    ok: true,
    toolName: 'task.create',
    riskLevel: 'R1' as const,
    undoAvailable: false,
  })),
  beginBatch: vi.fn(async () => ({ ok: true, batchId: 'b1' })),
  commitBatch: vi.fn(async () => ({ ok: true, batchId: 'b1' })),
  undoBatch: vi.fn(async () => ({ ok: true, batchId: 'b1' })),
});

const occupyPort = (port = 0): Promise<{ server: net.Server; port: number }> =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Failed to resolve bound port'));
        return;
      }
      resolve({ server: srv, port: addr.port });
    });
  });

const closeNetServer = (srv: net.Server): Promise<void> =>
  new Promise((resolve) => {
    srv.close(() => resolve());
  });

const writeCompleteExtensionFixture = (dir: string, marker: string): void => {
  fs.mkdirSync(dir, { recursive: true });
  for (const fileName of EXTENSION_REQUIRED_FILES) {
    const destPath = path.join(dir, fileName);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, `// fixture:${marker}:${fileName}\n`, 'utf8');
  }
};

describe('Focus lock extension HTTP bridge isolation & heartbeat', () => {
  const servers: ExternalBridgeServer[] = [];
  const rawServers: net.Server[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      await s?.stop();
    }
    while (rawServers.length > 0) {
      const s = rawServers.pop()!;
      await closeNetServer(s);
    }
    while (tempDirs.length > 0) {
      const d = tempDirs.pop()!;
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('独立配对码可访问专注锁定只读与心跳接口，严格隔离 Origin 正则、响应头、OPTIONS 预检与 405 方法拒绝', async () => {
    let nowMs = 100_000;
    const extensionToken = 'lmfg_test_extension_token_1234567890';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-focus-ext-bridge-'));
    tempDirs.push(tmpDir);

    const coordinator = createFocusLockCoordinator({
      now: () => nowMs,
      monotonicNow: () => nowMs,
      getSettings: () => ({
        defaultMode: 'work-focus',
        siteListMode: 'blacklist',
        siteRules: [{ id: 'site:bilibili.com', pattern: 'bilibili.com', label: 'B 站', enabled: true }],
        siteAllowExceptions: [{ id: 'allow:bilibili.com/video/BV1xx', pattern: 'bilibili.com/video/BV1xx', enabled: true }],
      }),
    });
    coordinator.armLock('work-focus');

    const server = createExternalBridgeServer({
      userDataDir: tmpDir,
      discoveryPath: path.join(tmpDir, 'bridge.json'),
      port: 0,
      masterToken: 'master_secret_token_xyz',
      executor: createMockExecutor(),
      focusLockBridge: {
        validateToken: (token) => verifyBearerToken(token, extensionToken),
        getState: () => coordinator.getBridgeStatePayload(),
        recordHeartbeat: (input) => coordinator.recordExtensionHeartbeat(input),
      },
    });
    servers.push(server);
    const started = await server.start();

    const extOrigin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

    // 1. OPTIONS 预检返回 204 并带 CORS 与 X-LifeManager-Bridge 标识头
    const preflightRes = await fetch(`${started.baseUrl}/v1/focus-lock/heartbeat`, {
      method: 'OPTIONS',
      headers: {
        Origin: extOrigin,
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get('access-control-allow-origin')).toBe(extOrigin);
    expect(preflightRes.headers.get('access-control-expose-headers')).toContain('X-LifeManager-Bridge');
    expect(preflightRes.headers.get('x-lifemanager-bridge')).toBe('focus-lock');

    // 2. 合法插件 Origin + 合法配对码 -> 获取专注锁定状态成功
    const stateRes = await fetch(`${started.baseUrl}/v1/focus-lock/state`, {
      headers: {
        Authorization: `Bearer ${extensionToken}`,
        Origin: extOrigin,
      },
    });
    expect(stateRes.status).toBe(200);
    expect(stateRes.headers.get('access-control-allow-origin')).toBe(extOrigin);
    expect(stateRes.headers.get('x-lifemanager-bridge')).toBe('focus-lock');
    const stateJson = (await stateRes.json()) as {
      ok: boolean;
      state: { enforcing: boolean; siteRules: Array<{ pattern: string }>; siteAllowExceptions: Array<{ pattern: string }> };
    };
    expect(stateJson.ok).toBe(true);
    expect(stateJson.state.enforcing).toBe(true);
    expect(stateJson.state.siteRules[0]?.pattern).toBe('bilibili.com');
    expect(stateJson.state.siteAllowExceptions[0]?.pattern).toBe('bilibili.com/video/BV1xx');

    // 3. 发送心跳后，coordinator 状态更新为已连接并记录无痕权限
    const hbRes = await fetch(`${started.baseUrl}/v1/focus-lock/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${extensionToken}`,
        Origin: extOrigin,
      },
      body: JSON.stringify({
        extensionVersion: '1.0.0',
        incognitoAllowed: false,
        activeRuleCount: 4,
      }),
    });
    expect(hbRes.status).toBe(200);
    expect(hbRes.headers.get('x-lifemanager-bridge')).toBe('focus-lock');
    expect(coordinator.getExtensionStatus()).toMatchObject({
      connected: true,
      extensionVersion: '1.0.0',
      incognitoAllowed: false,
      activeRuleCount: 4,
    });

    // 4. 不允许的 HTTP 方法返回 405
    const methodNotAllowedState = await fetch(`${started.baseUrl}/v1/focus-lock/state`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${extensionToken}`,
        Origin: extOrigin,
      },
    });
    expect(methodNotAllowedState.status).toBe(405);
    expect(methodNotAllowedState.headers.get('x-lifemanager-bridge')).toBe('focus-lock');

    const methodNotAllowedHeartbeat = await fetch(`${started.baseUrl}/v1/focus-lock/heartbeat`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${extensionToken}`,
        Origin: extOrigin,
      },
    });
    expect(methodNotAllowedHeartbeat.status).toBe(405);

    // 5. 超过 45 秒无新心跳 -> 自动判定断开（配合插件侧死人开关）
    nowMs += 46_000;
    expect(coordinator.getExtensionStatus().connected).toBe(false);

    // 6. 权限严格隔离：伴侣插件配对码绝不可调用 /v1/tools/call、/v1/status、/mcp
    const toolRes = await fetch(`${started.baseUrl}/v1/tools/call`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${extensionToken}`,
      },
      body: JSON.stringify({ toolName: 'focus.stop', args: {} }),
    });
    expect(toolRes.status).toBe(401);

    const statusRes = await fetch(`${started.baseUrl}/v1/status`, {
      headers: {
        Authorization: `Bearer ${extensionToken}`,
      },
    });
    expect(statusRes.status).toBe(401);

    const mcpRes = await fetch(`${started.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${extensionToken}`,
      },
    });
    expect(mcpRes.status).toBe(401);

    // 7. 浏览器插件 Origin 不允许访问业务接口 /v1/status（403）
    const extOnStatusRes = await fetch(`${started.baseUrl}/v1/status`, {
      headers: {
        Authorization: `Bearer ${started.token}`,
        Origin: extOrigin,
      },
    });
    expect(extOnStatusRes.status).toBe(403);

    // 8. 非法 Origin（普通网页、大写扩展 ID、超出 a-p 范围的扩展 ID）均返回 403
    for (const invalidOrigin of [
      'https://evil.example.com',
      'chrome-extension://AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'chrome-extension://qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
      'chrome-extension://abcd',
    ]) {
      const badOriginRes = await fetch(`${started.baseUrl}/v1/focus-lock/state`, {
        headers: {
          Authorization: `Bearer ${extensionToken}`,
          Origin: invalidOrigin,
        },
      });
      expect(badOriginRes.status).toBe(403);
    }

    // 9. 错误配对码返回 401 并携带 X-LifeManager-Bridge 头以区分非本软件端口占用
    const badTokenRes = await fetch(`${started.baseUrl}/v1/focus-lock/state`, {
      headers: {
        Authorization: 'Bearer wrong_token',
        Origin: extOrigin,
      },
    });
    expect(badTokenRes.status).toBe(401);
    expect(badTokenRes.headers.get('x-lifemanager-bridge')).toBe('focus-lock');

    coordinator.dispose();
  });

  it('真实占用优先端口时精确回退到下一个优先端口，全部占满时回退随机端口', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-focus-ext-ports-'));
    tempDirs.push(tmpDir);

    // 占用 port1，释放 port2，验证首选端口被占时精确回退到 preferredPorts[1]
    const blocker1 = await occupyPort(0);
    rawServers.push(blocker1.server);
    const probe2 = await occupyPort(0);
    const port2 = probe2.port;
    await closeNetServer(probe2.server);

    const server1 = createExternalBridgeServer({
      userDataDir: tmpDir,
      discoveryPath: path.join(tmpDir, 'bridge-1.json'),
      preferredPorts: [blocker1.port, port2],
      masterToken: 'master_token_fallback_1',
      executor: createMockExecutor(),
    });
    servers.push(server1);
    const started1 = await server1.start();
    expect(started1.port).toBe(port2);

    // 此时 blocker1.port 与 port2（正被 server1 占用）均被占满 -> server2 必须回退到随机端口
    const server2 = createExternalBridgeServer({
      userDataDir: tmpDir,
      discoveryPath: path.join(tmpDir, 'bridge-2.json'),
      preferredPorts: [blocker1.port, port2],
      masterToken: 'master_token_fallback_2',
      executor: createMockExecutor(),
    });
    servers.push(server2);
    const started2 = await server2.start();
    expect(started2.port).toBeGreaterThan(0);
    expect(started2.port).not.toBe(blocker1.port);
    expect(started2.port).not.toBe(port2);
  });

  it('扩展导出：区分开发态/打包态源目录、支持取消、原地更新不套娃并清理陈旧文件', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-focus-ext-export-'));
    tempDirs.push(tmpDir);

    // 1. 源目录解析：开发态优先 extensions/focus-guard-chromium（跳过残缺/旧 dist-extension），打包态仅查 resourcesPath
    const fakeAppRoot = path.join(tmpDir, 'fake-repo');
    const fakeResources = path.join(tmpDir, 'fake-resources');
    const devSourceDir = path.join(fakeAppRoot, 'extensions', 'focus-guard-chromium');
    const staleDistDir = path.join(fakeAppRoot, 'dist-extension', 'focus-guard-chromium');
    const packagedDir = path.join(fakeResources, 'focus-guard-extension');

    writeCompleteExtensionFixture(staleDistDir, 'stale-dist');
    writeCompleteExtensionFixture(devSourceDir, 'fresh-dev');
    writeCompleteExtensionFixture(packagedDir, 'packaged');

    expect(await resolveBundledFocusExtensionDir(fakeResources, fakeAppRoot, false)).toBe(devSourceDir);
    expect(await resolveBundledFocusExtensionDir(fakeResources, fakeAppRoot, true)).toBe(packagedDir);

    // 打包态下 resources 缺失必要文件时不得回退到 dev 目录
    fs.rmSync(path.join(packagedDir, 'popup.js'));
    expect(await resolveBundledFocusExtensionDir(fakeResources, fakeAppRoot, true)).toBeNull();

    // 2. 用户取消选择文件夹 -> 返回 canceled 且不打开资源管理器
    const openPathSpy = vi.fn(async () => '');
    const cancelResult = await exportFocusLockExtensionBundle({
      dialog: {
        showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) as never,
      },
      shell: { openPath: openPathSpy },
      appRootPath: process.cwd(),
      isPackaged: false,
    });
    expect(cancelResult).toEqual({ ok: false, canceled: true });
    expect(openPathSpy).not.toHaveBeenCalled();

    // 3. 首次导出到父目录：生成 Qingzhu-Focus-Guard 且 README 含端口与自定义端口说明
    const exportParent = path.join(tmpDir, 'export-target');
    fs.mkdirSync(exportParent, { recursive: true });
    const firstExport = await exportFocusLockExtensionBundle({
      dialog: {
        showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [exportParent] })) as never,
      },
      shell: { openPath: openPathSpy },
      appRootPath: process.cwd(),
      isPackaged: false,
    });

    const expectedTargetDir = path.join(exportParent, FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME);
    expect(firstExport).toEqual({ ok: true, exportedDir: expectedTargetDir });
    expect(openPathSpy).toHaveBeenCalledWith(expectedTargetDir);
    for (const fileName of EXTENSION_REQUIRED_FILES) {
      expect(fs.existsSync(path.join(expectedTargetDir, fileName))).toBe(true);
    }
    const readmeText = fs.readFileSync(
      path.join(expectedTargetDir, FOCUS_LOCK_EXTENSION_README_NAME),
      'utf8',
    );
    expect(readmeText).toContain('47831–47835');
    expect(readmeText).toContain('自定义本地端口');

    // 4. 在已有导出目录里放入用户个人文件/子目录，并直接选中该目录本身二次导出 -> 原地更新不套娃 + 严格保留名单外文件并提示
    const personalFile = path.join(expectedTargetDir, 'legacy-obsolete.js');
    const personalNestedDir = path.join(expectedTargetDir, 'old-subdir');
    fs.writeFileSync(personalFile, 'user-note', 'utf8');
    fs.mkdirSync(personalNestedDir, { recursive: true });
    fs.writeFileSync(path.join(personalNestedDir, 'junk.txt'), 'keep-me', 'utf8');

    const inPlaceExport = await exportFocusLockExtensionBundle({
      dialog: {
        showOpenDialog: vi.fn(async () => ({
          canceled: false,
          filePaths: [expectedTargetDir],
        })) as never,
      },
      shell: { openPath: openPathSpy },
      appRootPath: process.cwd(),
      isPackaged: false,
    });

    expect(inPlaceExport).toMatchObject({
      ok: true,
      exportedDir: expectedTargetDir,
      preservedEntries: expect.arrayContaining(['legacy-obsolete.js', 'old-subdir']),
    });
    expect(inPlaceExport.warning).toContain('legacy-obsolete.js');
    expect(inPlaceExport.warning).toContain('old-subdir');
    expect(fs.existsSync(path.join(expectedTargetDir, FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME))).toBe(false);
    expect(fs.existsSync(personalFile)).toBe(true);
    expect(fs.readFileSync(personalFile, 'utf8')).toBe('user-note');
    expect(fs.existsSync(path.join(personalNestedDir, 'junk.txt'))).toBe(true);
    for (const fileName of EXTENSION_REQUIRED_FILES) {
      expect(fs.existsSync(path.join(expectedTargetDir, fileName))).toBe(true);
    }

    // 5. 选中历史遗留的 LifeManager-Focus-Guard 文件夹同样原地覆盖更新不套娃，且不删除用户已有文件
    const legacyDir = path.join(exportParent, 'LifeManager-Focus-Guard');
    fs.mkdirSync(legacyDir, { recursive: true });
    const legacyUserFile = path.join(legacyDir, 'old-manifest-backup.txt');
    fs.writeFileSync(legacyUserFile, 'keep-backup', 'utf8');
    const legacyUpdate = await exportFocusLockExtensionBundle({
      dialog: {
        showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [legacyDir] })) as never,
      },
      shell: { openPath: openPathSpy },
      appRootPath: process.cwd(),
      isPackaged: false,
    });
    expect(legacyUpdate).toMatchObject({
      ok: true,
      exportedDir: legacyDir,
      preservedEntries: ['old-manifest-backup.txt'],
    });
    expect(legacyUpdate.warning).toContain('old-manifest-backup.txt');
    expect(fs.existsSync(path.join(legacyDir, FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME))).toBe(false);
    expect(fs.existsSync(legacyUserFile)).toBe(true);
    expect(fs.existsSync(path.join(legacyDir, 'manifest.json'))).toBe(true);
  });
});
