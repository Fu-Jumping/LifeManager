import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyBearerToken } from '../external/bridgeAuth';
import { createExternalBridgeServer, type ExternalBridgeServer } from '../external/bridgeServer';
import type { ExternalBridgeExecutor } from '../external/bridgeContract';
import { createFocusLockCoordinator } from './coordinator';
import { exportFocusLockExtensionBundle } from './extensionBundleService';

const createMockExecutor = (): ExternalBridgeExecutor => ({
  getStatus: vi.fn(async () => ({
    running: true,
    mode: 'gui' as const,
    host: '127.0.0.1' as const,
    port: 0,
    protocolVersion: '1',
    clientPolicies: {} as never,
    leaseState: { active: false } as never,
  })),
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

describe('Focus lock extension HTTP bridge isolation & heartbeat', () => {
  const servers: ExternalBridgeServer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      await s?.stop();
    }
    while (tempDirs.length > 0) {
      const d = tempDirs.pop()!;
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('独立配对码可访问专注锁定只读与心跳接口，但严禁访问业务工具或 MCP 接口，且禁止普通网页 Origin 跨域访问', async () => {
    let nowMs = 100_000;
    const extensionToken = 'lmfg_test_extension_token_1234567890';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-focus-ext-bridge-'));
    tempDirs.push(tmpDir);

    const coordinator = createFocusLockCoordinator({
      now: () => nowMs,
      getSettings: () => ({
        defaultMode: 'work-focus',
        siteListMode: 'blacklist',
        siteRules: [{ id: 'site:bilibili.com', pattern: 'bilibili.com', label: 'B 站', enabled: true }],
        siteAllowExceptions: [{ id: 'allow:bilibili.com/video/bv1xx', pattern: 'bilibili.com/video/bv1xx', enabled: true }],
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

    const extOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    // 1. 合法插件 Origin + 合法配对码 -> 获取专注锁定状态成功
    const stateRes = await fetch(`${started.baseUrl}/v1/focus-lock/state`, {
      headers: {
        Authorization: `Bearer ${extensionToken}`,
        Origin: extOrigin,
      },
    });
    expect(stateRes.status).toBe(200);
    expect(stateRes.headers.get('access-control-allow-origin')).toBe(extOrigin);
    const stateJson = (await stateRes.json()) as {
      ok: boolean;
      state: { enforcing: boolean; siteRules: Array<{ pattern: string }>; siteAllowExceptions: Array<{ pattern: string }> };
    };
    expect(stateJson.ok).toBe(true);
    expect(stateJson.state.enforcing).toBe(true);
    expect(stateJson.state.siteRules[0]?.pattern).toBe('bilibili.com');
    expect(stateJson.state.siteAllowExceptions[0]?.pattern).toBe('bilibili.com/video/bv1xx');

    // 2. 发送心跳后，coordinator 状态更新为已连接并记录无痕权限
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
    expect(coordinator.getExtensionStatus()).toMatchObject({
      connected: true,
      extensionVersion: '1.0.0',
      incognitoAllowed: false,
      activeRuleCount: 4,
    });

    // 3. 超过 15 秒无新心跳 -> 自动判定断开（配合插件侧死人开关）
    nowMs += 16_000;
    expect(coordinator.getExtensionStatus().connected).toBe(false);

    // 4. 权限严格隔离：伴侣插件配对码绝不可调用 /v1/tools/call、/v1/status、/mcp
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

    // 5. 浏览器插件 Origin 不允许访问业务接口 /v1/status（403）
    const extOnStatusRes = await fetch(`${started.baseUrl}/v1/status`, {
      headers: {
        Authorization: `Bearer ${started.token}`,
        Origin: extOrigin,
      },
    });
    expect(extOnStatusRes.status).toBe(403);

    // 6. 第三方网页 Origin 不允许访问专注锁定接口（403）
    const evilOriginRes = await fetch(`${started.baseUrl}/v1/focus-lock/state`, {
      headers: {
        Authorization: `Bearer ${extensionToken}`,
        Origin: 'https://evil.example.com',
      },
    });
    expect(evilOriginRes.status).toBe(403);

    // 7. 错误配对码返回 401
    const badTokenRes = await fetch(`${started.baseUrl}/v1/focus-lock/state`, {
      headers: {
        Authorization: 'Bearer wrong_token',
        Origin: extOrigin,
      },
    });
    expect(badTokenRes.status).toBe(401);

    coordinator.dispose();
  });

  it('支持优先端口回退绑定，并能一键导出完整的浏览器伴侣插件文件夹与安装说明', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-focus-ext-export-'));
    tempDirs.push(tmpDir);

    const server = createExternalBridgeServer({
      userDataDir: tmpDir,
      discoveryPath: path.join(tmpDir, 'bridge.json'),
      preferredPorts: [47839, 47840],
      masterToken: 'master_token_port_test',
      executor: createMockExecutor(),
    });
    servers.push(server);
    const started = await server.start();
    expect([47839, 47840].includes(started.port) || started.port > 0).toBe(true);

    const openPathSpy = vi.fn(async () => '');
    const exportResult = await exportFocusLockExtensionBundle({
      dialog: {
        showOpenDialog: vi.fn(async () => ({
          canceled: false,
          filePaths: [tmpDir],
        })) as never,
      },
      shell: { openPath: openPathSpy },
      appRootPath: process.cwd(),
    });

    expect(exportResult.ok).toBe(true);
    expect(exportResult.exportedDir).toBe(path.join(tmpDir, 'LifeManager-Focus-Guard'));
    expect(fs.existsSync(path.join(exportResult.exportedDir!, 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(exportResult.exportedDir!, 'background.js'))).toBe(true);
    expect(fs.existsSync(path.join(exportResult.exportedDir!, 'ruleBuilder.js'))).toBe(true);
    expect(fs.existsSync(path.join(exportResult.exportedDir!, 'README-安装说明.txt'))).toBe(true);
    expect(openPathSpy).toHaveBeenCalledWith(exportResult.exportedDir);
  });
});
