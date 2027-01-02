import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type {
  BridgeDiscoveryRecord,
  BridgeScope,
  ExternalClientId,
  McpToolDomainGroup,
} from '../../src/shared/externalAgentTypes';

import { atomicWriteFileSafe } from './atomicFile';
import { resolvePackageRoot, resolvePackagedAppExecutable } from './cliPaths';
import {
  isProcessAlive,
  parseBridgeDiscoveryRecord,
  removeBridgeDiscoveryFile,
} from './discovery';
import { READ_ONLY_EXACT_TOOLS } from '../ai/tools/riskPolicy';
import { classifyExternalToolAccess } from './riskEngine';
import { isMcpBatchMetaToolName, resolveInternalToolName } from './toolNaming';

const DEFAULT_READY_TIMEOUT_MS = 25_000;
const DEFAULT_POLL_INTERVAL_MS = 150;
const DEFAULT_LAUNCH_COOLDOWN_MS = 15_000;
const DEFAULT_LAUNCH_LOCK_STALE_MS = 45_000;
const HEALTH_PROBE_TIMEOUT_MS = 3_000;
const HEALTH_PROBE_ALIVE_RETRIES = 2;
const HEALTH_PROBE_RETRY_DELAY_MS = 300;
const GRACEFUL_EXIT_WAIT_MS = 1_500;
const GRACEFUL_EXIT_POLL_MS = 100;
const MCP_REQUEST_TIMEOUT_MS = 60_000;
const MCP_DELETE_TIMEOUT_MS = 3_000;
const MAX_STDIN_BUFFER_BYTES = 16 * 1024 * 1024;
const MAX_MCP_RESPONSE_BYTES = 16 * 1024 * 1024;
const LAUNCH_LOCK_FILE = 'bridge-launch.lock';
const LAUNCH_COOLDOWN_FILE = 'bridge-launch-cooldown.json';
const BRIDGE_STARTING_FILE = 'bridge-starting.json';

export const formatUrlHost = (host: string): string => {
  const trimmed = host.trim() || '127.0.0.1';
  return trimmed.includes(':') && !trimmed.startsWith('[') ? `[${trimmed}]` : trimmed;
};

const PRE_CONNECT_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ENOENT',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const READ_ONLY_SAFE_RPC_METHODS = new Set([
  'initialize',
  'ping',
  'tools/list',
  'resources/list',
  'resources/read',
  'prompts/list',
  'prompts/get',
  'notifications/initialized',
  'initialized',
]);

const isAbortError = (error: unknown, depth = 0): boolean => {
  if (!error || typeof error !== 'object' || depth > 4) {
    return false;
  }
  if ('name' in error && (error as { name?: unknown }).name === 'AbortError') {
    return true;
  }
  if ('cause' in error && (error as { cause?: unknown }).cause !== error) {
    return isAbortError((error as { cause?: unknown }).cause, depth + 1);
  }
  return false;
};

const extractErrorCodes = (error: unknown, depth = 0): string[] => {
  if (!error || typeof error !== 'object' || depth > 4) {
    return [];
  }
  const codes: string[] = [];
  if ('code' in error && typeof (error as { code?: unknown }).code === 'string') {
    codes.push((error as { code: string }).code.toUpperCase());
  }
  if ('errors' in error && Array.isArray((error as { errors?: unknown }).errors)) {
    for (const sub of (error as { errors: unknown[] }).errors) {
      codes.push(...extractErrorCodes(sub, depth + 1));
    }
  }
  if ('cause' in error && (error as { cause?: unknown }).cause !== error) {
    codes.push(...extractErrorCodes((error as { cause?: unknown }).cause, depth + 1));
  }
  return codes;
};

const isPreConnectNetworkError = (error: unknown): boolean => {
  if (isAbortError(error)) {
    return false;
  }
  return extractErrorCodes(error).some((code) => PRE_CONNECT_ERROR_CODES.has(code));
};

const isSafeToReplayJsonRpcItem = (item: unknown): boolean => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return false;
  }
  const method =
    'method' in item && typeof (item as { method?: unknown }).method === 'string'
      ? (item as { method: string }).method.trim()
      : '';
  if (!method) {
    return false;
  }
  if (READ_ONLY_SAFE_RPC_METHODS.has(method)) {
    return true;
  }
  if (method === 'tools/call') {
    const params =
      'params' in item
      && item.params
      && typeof item.params === 'object'
      && !Array.isArray(item.params)
        ? (item.params as Record<string, unknown>)
        : {};
    const args =
      params.arguments
      && typeof params.arguments === 'object'
      && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};
    const meta =
      params._meta
      && typeof params._meta === 'object'
      && !Array.isArray(params._meta)
        ? (params._meta as Record<string, unknown>)
        : {};
    if (params.dryRun === true || meta.dryRun === true || args._dryRun === true) {
      return true;
    }
    const rawName = typeof params.name === 'string' ? params.name.trim() : '';
    if (!rawName || isMcpBatchMetaToolName(rawName)) {
      return false;
    }
    const resolvedName = resolveInternalToolName(rawName, READ_ONLY_EXACT_TOOLS);
    const access = classifyExternalToolAccess({ toolName: resolvedName, args });
    return access.riskLevel === 'R0' && !access.requiresExportScope;
  }
  return false;
};

const isSafeToReplayPayload = (payload: unknown): boolean =>
  Array.isArray(payload)
    ? payload.length > 0 && payload.every((item) => isSafeToReplayJsonRpcItem(item))
    : isSafeToReplayJsonRpcItem(payload);

const drainAndDiscardResponseBody = async (response: Response | null | undefined): Promise<void> => {
  if (!response) return;
  try {
    await response.body?.cancel?.();
  } catch {
    // Ignore body cancellation failures on discarded responses
  }
};

export const readResponseTextBounded = async (
  response: Response,
  maxBytes = MAX_MCP_RESPONSE_BYTES,
): Promise<string> => {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`本地桥接响应过大（超过 ${Math.round(maxBytes / (1024 * 1024))} MB 上限）`);
    }
    return text;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`本地桥接响应过大（超过 ${Math.round(maxBytes / (1024 * 1024))} MB 上限）`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks, total).toString('utf8');
};

export type SpawnFn = typeof spawn;

export interface BridgeConnectionOptions {
  discoveryPath?: string;
  userDataDir?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  spawnFn?: SpawnFn;
  sleepFn?: (ms: number) => Promise<void>;
  electronExecutable?: string;
  appEntryPath?: string;
  projectRoot?: string;
  readyTimeoutMs?: number;
  pollIntervalMs?: number;
  launchCooldownMs?: number;
  launchLockStaleMs?: number;
}

export interface McpStdioProxyOptions extends BridgeConnectionOptions {
  group?: McpToolDomainGroup;
  clientId?: ExternalClientId | string;
  scope?: BridgeScope;
  allowExport?: boolean;
  inputStream?: NodeJS.ReadableStream;
  outputStream?: NodeJS.WritableStream;
  errorStream?: NodeJS.WritableStream;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export const resolveDefaultUserDataDir = (
  env: Record<string, string | undefined> = process.env,
): string => {
  const isolated = env.LM_USER_DATA_DIR?.trim();
  if (isolated) {
    return isolated;
  }
  if (process.platform === 'win32') {
    const appData = env.APPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'lifemanager');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'lifemanager');
  }
  const xdgConfig = env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'lifemanager');
};

export const resolveDiscoveryFilePath = (
  options: Pick<BridgeConnectionOptions, 'discoveryPath' | 'userDataDir' | 'env'> = {},
): string => {
  if (options.discoveryPath?.trim()) {
    return options.discoveryPath.trim();
  }
  const userDataDir =
    options.userDataDir?.trim() || resolveDefaultUserDataDir(options.env ?? process.env);
  return path.join(userDataDir, 'bridge-discovery.json');
};

export const readBridgeDiscoveryFile = async (
  discoveryPath: string,
): Promise<BridgeDiscoveryRecord | null> => {
  try {
    const raw = await fs.readFile(discoveryPath, 'utf8');
    return parseBridgeDiscoveryRecord(raw);
  } catch {
    return null;
  }
};

type BridgeHealthProbeOutcome = 'healthy' | 'timeout' | 'unhealthy';

const probeBridgeHealthDetailed = async (
  record: BridgeDiscoveryRecord,
  fetchFn: typeof fetch = fetch,
  timeoutMs = HEALTH_PROBE_TIMEOUT_MS,
): Promise<BridgeHealthProbeOutcome> => {
  if (!(record.pid > 0 && isProcessAlive(record.pid))) {
    return 'unhealthy';
  }
  const host = formatUrlHost(record.host || '127.0.0.1');
  const url = `http://${host}:${record.port}/health`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response | null = null;
  try {
    response = await fetchFn(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${record.token}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      await drainAndDiscardResponseBody(response);
      return 'unhealthy';
    }
    const rawText = await readResponseTextBounded(response, 64 * 1024);
    const body = JSON.parse(rawText) as {
      ok?: unknown;
      status?: unknown;
      protocolVersion?: unknown;
      pid?: unknown;
    } | null;
    return body
      && typeof body === 'object'
      && body.ok === true
      && body.status === 'ok'
      && typeof body.protocolVersion === 'string'
      && body.protocolVersion.trim().length > 0
      && body.pid === record.pid
      ? 'healthy'
      : 'unhealthy';
  } catch (error) {
    await drainAndDiscardResponseBody(response);
    if (isAbortError(error) && isProcessAlive(record.pid)) {
      return 'timeout';
    }
    return 'unhealthy';
  } finally {
    clearTimeout(timer);
  }
};

export const probeBridgeHealth = async (
  record: BridgeDiscoveryRecord,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> => (await probeBridgeHealthDetailed(record, fetchFn)) === 'healthy';

const probeExistingBridgeWithAliveRetry = async (
  record: BridgeDiscoveryRecord,
  fetchFn: typeof fetch,
  sleepFn: (ms: number) => Promise<void>,
): Promise<'healthy' | 'alive_busy' | 'dead_or_invalid'> => {
  for (let attempt = 0; attempt <= HEALTH_PROBE_ALIVE_RETRIES; attempt += 1) {
    const outcome = await probeBridgeHealthDetailed(
      record,
      fetchFn,
      HEALTH_PROBE_TIMEOUT_MS + attempt * 1_000,
    );
    if (outcome === 'healthy') {
      return 'healthy';
    }
    if (outcome === 'unhealthy' || !isProcessAlive(record.pid)) {
      return 'dead_or_invalid';
    }
    if (attempt < HEALTH_PROBE_ALIVE_RETRIES) {
      await sleepFn(HEALTH_PROBE_RETRY_DELAY_MS * (attempt + 1));
    }
  }
  return isProcessAlive(record.pid) ? 'alive_busy' : 'dead_or_invalid';
};

interface LaunchLockPayload {
  pid: number;
  startedAt: number;
  token: string;
}

interface LaunchCooldownPayload {
  failedAt: number;
  cooldownUntil: number;
  reason: string;
}

const resolveLockPath = (discoveryPath: string): string =>
  path.join(path.dirname(discoveryPath), LAUNCH_LOCK_FILE);

const resolveCooldownPath = (discoveryPath: string): string =>
  path.join(path.dirname(discoveryPath), LAUNCH_COOLDOWN_FILE);

const readCooldown = async (cooldownPath: string): Promise<LaunchCooldownPayload | null> => {
  try {
    const raw = await fs.readFile(cooldownPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LaunchCooldownPayload>;
    if (
      typeof parsed?.cooldownUntil === 'number'
      && Number.isFinite(parsed.cooldownUntil)
    ) {
      return {
        failedAt: typeof parsed.failedAt === 'number' ? parsed.failedAt : 0,
        cooldownUntil: parsed.cooldownUntil,
        reason: typeof parsed.reason === 'string' ? parsed.reason : '上次冷启动失败',
      };
    }
    return null;
  } catch {
    return null;
  }
};

const writeCooldown = async (
  cooldownPath: string,
  cooldownMs: number,
  reason: string,
): Promise<void> => {
  if (cooldownMs <= 0) {
    return;
  }
  const now = Date.now();
  const payload: LaunchCooldownPayload = {
    failedAt: now,
    cooldownUntil: now + cooldownMs,
    reason,
  };
  await atomicWriteFileSafe(cooldownPath, JSON.stringify(payload)).catch(() => {});
};

const clearCooldown = async (cooldownPath: string): Promise<void> => {
  await fs.rm(cooldownPath, { force: true }).catch(() => {});
};

const cleanupStaleLockAtomically = async (
  lockPath: string,
): Promise<'retry' | 'busy'> => {
  const staleTmpPath = `${lockPath}.stale.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  try {
    await fs.rename(lockPath, staleTmpPath);
  } catch (renameErr) {
    const code = (renameErr as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return 'retry';
    }
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
      return 'busy';
    }
    return 'busy';
  }
  await fs.rm(staleTmpPath, { force: true }).catch(() => undefined);
  return 'retry';
};

const tryAcquireLaunchLock = async (
  lockPath: string,
  staleMs: number,
): Promise<{ acquired: true; token: string } | { acquired: false; fatalError?: unknown }> => {
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const handle = await fs.open(lockPath, 'wx');
      try {
        const payload: LaunchLockPayload = {
          pid: process.pid,
          startedAt: Date.now(),
          token,
        };
        await handle.writeFile(JSON.stringify(payload), 'utf8');
      } catch (writeErr) {
        await handle.close().catch(() => undefined);
        await fs.rm(lockPath, { force: true }).catch(() => undefined);
        throw writeErr;
      }
      await handle.close();
      return { acquired: true, token };
    } catch (error) {
      const errCode = (error as NodeJS.ErrnoException)?.code;
      if (errCode !== 'EEXIST') {
        return { acquired: false, fatalError: error };
      }
      if (attempt === 2) {
        return { acquired: false };
      }
      try {
        const raw = await fs.readFile(lockPath, 'utf8');
        const existing = JSON.parse(raw) as Partial<LaunchLockPayload>;
        const ageMs = Date.now() - (typeof existing.startedAt === 'number' ? existing.startedAt : 0);
        const holderAlive = typeof existing.pid === 'number' && isProcessAlive(existing.pid);
        if (!holderAlive || ageMs > staleMs) {
          const cleanupStatus = await cleanupStaleLockAtomically(lockPath);
          if (cleanupStatus === 'busy') {
            return { acquired: false };
          }
          continue;
        }
      } catch {
        // 锁文件可能正在写入或刚被删除，按短暂过期容错检查 mtime
        try {
          const stat = await fs.stat(lockPath);
          if (Date.now() - stat.mtimeMs > staleMs) {
            const cleanupStatus = await cleanupStaleLockAtomically(lockPath);
            if (cleanupStatus === 'busy') {
              return { acquired: false };
            }
            continue;
          }
        } catch (statErr) {
          if ((statErr as NodeJS.ErrnoException)?.code === 'ENOENT') {
            continue;
          }
          return { acquired: false };
        }
      }
      return { acquired: false };
    }
  }
  return { acquired: false };
};

const releaseLaunchLock = async (lockPath: string, token: string): Promise<void> => {
  try {
    const raw = await fs.readFile(lockPath, 'utf8');
    const existing = JSON.parse(raw) as Partial<LaunchLockPayload>;
    if (existing.token !== token) {
      return;
    }
    await fs.rm(lockPath, { force: true });
  } catch {
    // 忽略已被清理的锁文件
  }
};

const resolveElectronExecutable = (
  explicitExe: string | undefined,
  env: Record<string, string | undefined>,
  projectRoot: string,
): { executable: string; appEntryArgs: string[]; cwd: string } => {
  if (explicitExe?.trim()) {
    return {
      executable: explicitExe.trim(),
      appEntryArgs: [projectRoot],
      cwd: projectRoot,
    };
  }
  const envExe = env.LM_ELECTRON_PATH?.trim();
  if (envExe) {
    return {
      executable: envExe,
      appEntryArgs: [projectRoot],
      cwd: projectRoot,
    };
  }

  const packagedExe = resolvePackagedAppExecutable(projectRoot);
  if (packagedExe) {
    return {
      executable: packagedExe,
      appEntryArgs: [],
      cwd: path.dirname(packagedExe),
    };
  }

  try {
    const req = createRequire(path.join(projectRoot, 'package.json'));
    const electronPath = req('electron') as unknown;
    if (typeof electronPath === 'string' && electronPath.trim()) {
      return {
        executable: electronPath,
        appEntryArgs: [projectRoot],
        cwd: projectRoot,
      };
    }
  } catch {
    // Fallback below only when running inside an Electron runtime
  }

  if (process.versions.electron) {
    return {
      executable: process.execPath,
      appEntryArgs: [],
      cwd: projectRoot,
    };
  }

  throw new Error(
    `无法定位青竹桌面端可执行程序（项目根目录：${projectRoot}）。请先启动青竹桌面端，或设置 LM_ELECTRON_PATH 环境变量。`,
  );
};

interface BridgeStartingRecord {
  pid: number;
  phase: string;
  startedAt?: string;
  updatedAt?: string;
}

const readBridgeStartingFile = async (
  startingPath: string,
): Promise<BridgeStartingRecord | null> => {
  try {
    const raw = await fs.readFile(startingPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BridgeStartingRecord> | null;
    if (
      parsed
      && typeof parsed === 'object'
      && typeof parsed.pid === 'number'
      && Number.isInteger(parsed.pid)
      && parsed.pid > 0
      && typeof parsed.phase === 'string'
      && parsed.phase.trim().length > 0
    ) {
      return {
        pid: parsed.pid,
        phase: parsed.phase.trim(),
        ...(typeof parsed.startedAt === 'string' ? { startedAt: parsed.startedAt } : {}),
        ...(typeof parsed.updatedAt === 'string' ? { updatedAt: parsed.updatedAt } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
};

const terminateSpawnedChildSafely = async (
  child: ReturnType<typeof spawn> | null,
  sleepFn: (ms: number) => Promise<void>,
  hasExited: () => boolean,
  startingPath: string,
): Promise<void> => {
  if (!child) {
    return;
  }
  const pid = child.pid;
  if (typeof pid === 'number' && pid > 0 && pid === process.pid) {
    return;
  }
  try {
    child.kill?.('SIGTERM');
  } catch {
    // 忽略已退出子进程终止失败
  }
  if (typeof pid !== 'number' || pid <= 0 || hasExited() || !isProcessAlive(pid)) {
    return;
  }

  const maxSteps = Math.ceil(GRACEFUL_EXIT_WAIT_MS / GRACEFUL_EXIT_POLL_MS);
  const exitDeadline = Date.now() + GRACEFUL_EXIT_WAIT_MS;
  for (let step = 0; step < maxSteps; step += 1) {
    if (hasExited() || !isProcessAlive(pid) || Date.now() >= exitDeadline) {
      break;
    }
    await sleepFn(GRACEFUL_EXIT_POLL_MS);
  }

  if (hasExited() || !isProcessAlive(pid)) {
    return;
  }

  const latestStarting = await readBridgeStartingFile(startingPath);
  if (latestStarting && latestStarting.pid === pid && latestStarting.phase === 'promoted-gui') {
    return;
  }

  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on?.('error', () => undefined);
      killer.unref?.();
    } catch {
      // 忽略已退出子进程树终止失败
    }
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        child.kill?.('SIGKILL');
      } catch {
        // 忽略已退出子进程终止失败
      }
    }
  }
};

/**
 * 探测在线 LifeManager 桥接实例；离线时按需以 detached: true 拉起 --headless-bridge 并等待就绪。
 */
export const ensureBridgeOnline = async (
  options: BridgeConnectionOptions = {},
): Promise<BridgeDiscoveryRecord> => {
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn ?? fetch;
  const spawnFn = options.spawnFn ?? spawn;
  const sleepFn = options.sleepFn ?? defaultSleep;
  const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const launchCooldownMs = options.launchCooldownMs ?? DEFAULT_LAUNCH_COOLDOWN_MS;
  const launchLockStaleMs = options.launchLockStaleMs ?? DEFAULT_LAUNCH_LOCK_STALE_MS;
  const projectRoot = options.projectRoot?.trim() || resolvePackageRoot(import.meta.url);
  const discoveryPath = resolveDiscoveryFilePath({
    discoveryPath: options.discoveryPath,
    userDataDir: options.userDataDir,
    env,
  });
  const discoveryDir = path.dirname(discoveryPath);
  const lockPath = resolveLockPath(discoveryPath);
  const cooldownPath = resolveCooldownPath(discoveryPath);

  const existing = await readBridgeDiscoveryFile(discoveryPath);
  if (existing) {
    const existingStatus = await probeExistingBridgeWithAliveRetry(existing, fetchFn, sleepFn);
    if (existingStatus === 'healthy') {
      await clearCooldown(cooldownPath);
      return existing;
    }
    if (existingStatus === 'alive_busy') {
      throw new Error(
        `青竹桌面端进程（PID ${existing.pid}）仍在运行但桥接健康探测超时，请稍后重试（已保留发现文件，未重复启动）`,
      );
    }
    removeBridgeDiscoveryFile(discoveryPath, existing.pid);
  }

  await fs.mkdir(discoveryDir, { recursive: true }).catch(() => {});

  const activeCooldown = await readCooldown(cooldownPath);
  if (activeCooldown && activeCooldown.cooldownUntil > Date.now()) {
    const remainingSec = Math.max(1, Math.ceil((activeCooldown.cooldownUntil - Date.now()) / 1000));
    throw new Error(
      `青竹后台桥接冷启动处于冷却期（剩余约 ${remainingSec} 秒），暂不重复拉起。上次原因：${activeCooldown.reason}`,
    );
  }

  const formatLockFatalError = (fatalError: unknown): Error => {
    const detail = fatalError instanceof Error ? fatalError.message : String(fatalError);
    return new Error(`创建桥接启动锁文件失败（${lockPath}）：${detail}`);
  };

  let lockResult = await tryAcquireLaunchLock(lockPath, launchLockStaleMs);
  if (!lockResult.acquired) {
    if (lockResult.fatalError) {
      throw formatLockFatalError(lockResult.fatalError);
    }
    const deadline = Date.now() + readyTimeoutMs;
    while (Date.now() <= deadline) {
      const candidate = await readBridgeDiscoveryFile(discoveryPath);
      if (candidate && (await probeBridgeHealth(candidate, fetchFn))) {
        await clearCooldown(cooldownPath);
        return candidate;
      }
      const cooldownNow = await readCooldown(cooldownPath);
      if (cooldownNow && cooldownNow.cooldownUntil > Date.now()) {
        throw new Error(
          `青竹后台桥接冷启动处于冷却期，等待并发启动失败：${cooldownNow.reason}`,
        );
      }
      // 并发等待期间若锁已消失或已过期，主动接管拉起，避免干等到超时
      const takeover = await tryAcquireLaunchLock(lockPath, launchLockStaleMs);
      if (takeover.acquired) {
        lockResult = takeover;
        break;
      }
      if (takeover.fatalError) {
        throw formatLockFatalError(takeover.fatalError);
      }
      await sleepFn(pollIntervalMs);
    }
    if (!lockResult.acquired) {
      throw new Error(
        `等待并发启动青竹后台桥接服务超时（${readyTimeoutMs} ms），发现文件：${discoveryPath}`,
      );
    }
  }

  let child: ReturnType<typeof spawn> | null = null;
  let earlyExitCode: number | null = null;
  let earlyExitSignal: NodeJS.Signals | null = null;
  let spawnError: Error | null = null;

  try {
    // 抢锁后再探测一次，避免锁交接窗口内重复拉起
    const rechecked = await readBridgeDiscoveryFile(discoveryPath);
    if (rechecked) {
      const recheckedStatus = await probeExistingBridgeWithAliveRetry(rechecked, fetchFn, sleepFn);
      if (recheckedStatus === 'healthy') {
        await clearCooldown(cooldownPath);
        return rechecked;
      }
      if (recheckedStatus === 'alive_busy') {
        throw new Error(
          `青竹桌面端进程（PID ${rechecked.pid}）仍在运行但桥接健康探测超时，请稍后重试（已保留发现文件，未重复启动）`,
        );
      }
      removeBridgeDiscoveryFile(discoveryPath, rechecked.pid);
    }

    const cooldownRecheck = await readCooldown(cooldownPath);
    if (cooldownRecheck && cooldownRecheck.cooldownUntil > Date.now()) {
      const remainingSec = Math.max(1, Math.ceil((cooldownRecheck.cooldownUntil - Date.now()) / 1000));
      throw new Error(
        `青竹后台桥接冷启动处于冷却期（剩余约 ${remainingSec} 秒），暂不重复拉起。上次原因：${cooldownRecheck.reason}`,
      );
    }

    const resolvedLauncher = resolveElectronExecutable(
      options.electronExecutable,
      env,
      projectRoot,
    );
    const entryArgs = options.appEntryPath !== undefined
      ? (options.appEntryPath ? [options.appEntryPath] : [])
      : resolvedLauncher.appEntryArgs;
    const spawnArgs = [...entryArgs, '--headless-bridge'];

    const childEnv: Record<string, string | undefined> = {
      ...process.env,
      ...env,
    };
    delete childEnv.ELECTRON_RUN_AS_NODE;
    delete childEnv.VITE_DEV_SERVER_URL;
    if (options.userDataDir?.trim()) {
      childEnv.LM_USER_DATA_DIR = options.userDataDir.trim();
    }

    child = spawnFn(resolvedLauncher.executable, spawnArgs, {
      cwd: resolvedLauncher.cwd,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: childEnv as NodeJS.ProcessEnv,
    });
    let exitedBeforeReady = false;
    child.on?.('exit', (code, signal) => {
      exitedBeforeReady = true;
      earlyExitCode = code;
      earlyExitSignal = signal;
    });
    child.on?.('error', (err) => {
      exitedBeforeReady = true;
      spawnError = err instanceof Error ? err : new Error(String(err));
    });
    child.unref?.();

    const startingPath = path.join(discoveryDir, BRIDGE_STARTING_FILE);
    const childPid = typeof child?.pid === 'number' && child.pid > 0 ? child.pid : null;
    const matchesChildStarting = (record: BridgeStartingRecord | null): boolean =>
      Boolean(record && childPid !== null && record.pid === childPid);

    const deadline = Date.now() + readyTimeoutMs;
    while (Date.now() <= deadline) {
      const candidate = await readBridgeDiscoveryFile(discoveryPath);
      if (candidate && (await probeBridgeHealth(candidate, fetchFn))) {
        await clearCooldown(cooldownPath);
        return candidate;
      }
      if (exitedBeforeReady) {
        const capturedSpawnError = spawnError as Error | null;
        const reason = capturedSpawnError
          ? `拉起进程失败: ${capturedSpawnError.message}`
          : `后台进程提前退出（code=${String(earlyExitCode)}, signal=${String(earlyExitSignal)}）`;
        await writeCooldown(cooldownPath, launchCooldownMs, reason);
        throw new Error(`${reason}，发现文件：${discoveryPath}`);
      }
      await sleepFn(pollIntervalMs);
    }

    const initialStarting = await readBridgeStartingFile(startingPath);
    if (
      matchesChildStarting(initialStarting)
      && (initialStarting!.phase === 'db-init' || initialStarting!.phase === 'bridge-init')
      && childPid !== null
      && isProcessAlive(childPid)
    ) {
      const graceMs = Math.min(10_000, Math.round(readyTimeoutMs * 0.4));
      const graceDeadline = Date.now() + graceMs;
      const maxGraceSteps = Math.max(1, Math.ceil(graceMs / Math.max(1, pollIntervalMs)) + 5);
      for (let step = 0; step < maxGraceSteps && Date.now() <= graceDeadline; step += 1) {
        const candidate = await readBridgeDiscoveryFile(discoveryPath);
        if (candidate && (await probeBridgeHealth(candidate, fetchFn))) {
          await clearCooldown(cooldownPath);
          return candidate;
        }
        if (exitedBeforeReady) {
          const capturedSpawnError = spawnError as Error | null;
          const reason = capturedSpawnError
            ? `拉起进程失败: ${capturedSpawnError.message}`
            : `后台进程提前退出（code=${String(earlyExitCode)}, signal=${String(earlyExitSignal)}）`;
          await writeCooldown(cooldownPath, launchCooldownMs, reason);
          throw new Error(`${reason}，发现文件：${discoveryPath}`);
        }
        const latestStarting = await readBridgeStartingFile(startingPath);
        if (matchesChildStarting(latestStarting) && latestStarting!.phase === 'promoted-gui') {
          break;
        }
        await sleepFn(pollIntervalMs);
      }
    }

    const finalCandidate = await readBridgeDiscoveryFile(discoveryPath);
    if (finalCandidate && (await probeBridgeHealth(finalCandidate, fetchFn))) {
      await clearCooldown(cooldownPath);
      return finalCandidate;
    }

    const finalStarting = await readBridgeStartingFile(startingPath);
    if (matchesChildStarting(finalStarting) && finalStarting!.phase === 'promoted-gui') {
      throw new Error(
        `青竹后台桥接已晋升为桌面 GUI 模式，暂未就绪，发现文件：${discoveryPath}`,
      );
    }

    await terminateSpawnedChildSafely(
      child,
      sleepFn,
      () => exitedBeforeReady,
      startingPath,
    );
    const timeoutReason = `启动或连接青竹后台桥接服务超时（${readyTimeoutMs} ms）`;
    await writeCooldown(cooldownPath, launchCooldownMs, timeoutReason);
    throw new Error(`${timeoutReason}，发现文件：${discoveryPath}`);
  } finally {
    await releaseLaunchLock(lockPath, lockResult.token);
  }
};

const extractSseJsonPayloads = (sseBody: string): string[] => {
  const payloads: string[] = [];
  const events = sseBody.split(/\r?\n\r?\n/);
  for (const evt of events) {
    const dataLines = evt
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length > 0) {
      const joined = dataLines.join('\n').trim();
      if (!joined) continue;
      try {
        payloads.push(JSON.stringify(JSON.parse(joined)));
      } catch {
        payloads.push(joined.replace(/\r?\n/g, ' '));
      }
    }
  }
  return payloads;
};

const buildMcpTargetUrl = (
  bridge: BridgeDiscoveryRecord,
  group?: McpToolDomainGroup,
): URL => {
  const host = formatUrlHost(bridge.host || '127.0.0.1');
  const targetUrl = new URL(`http://${host}:${bridge.port}/mcp`);
  if (group && group !== 'all') {
    targetUrl.searchParams.set('group', group);
  }
  return targetUrl;
};

/**
 * stdio NDJSON 代理：连接在线或自动拉起的 --headless-bridge 实例并转发 MCP 2025-11-25 请求；
 * 当桥接空闲退出、重启换令牌或旧会话失效（网络错误 / 401 / 404）时自动透明重连并重放一次。
 */
export const runMcpStdioProxy = async (
  options: McpStdioProxyOptions = {},
): Promise<void> => {
  const fetchFn = options.fetchFn ?? fetch;
  const inputStream = options.inputStream ?? process.stdin;
  const outputStream = options.outputStream ?? process.stdout;
  const errorStream = options.errorStream ?? process.stderr;

  const proxyState: {
    bridge: BridgeDiscoveryRecord | null;
    targetUrl: URL | null;
    bootError: Error | null;
    hasSeenAnyInput: boolean;
    onBootFailure: ((error: Error) => void) | null;
  } = {
    bridge: null,
    targetUrl: null,
    bootError: null,
    hasSeenAnyInput: false,
    onBootFailure: null,
  };
  let mcpSessionId: string | null = null;
  let lastInitializePayload: unknown = null;
  const proxyInstanceId = randomUUID();
  let requestSeq = 0;

  let bridgeReadyPromise: Promise<BridgeDiscoveryRecord> | null = null;
  let proxyExiting = false;
  let outputBroken = false;

  const startBridgeReadyAttempt = (): Promise<BridgeDiscoveryRecord> => {
    if (bridgeReadyPromise) {
      return bridgeReadyPromise;
    }
    const attempt = ensureBridgeOnline(options).then(
      (bridge) => {
        proxyState.bridge = bridge;
        proxyState.targetUrl = buildMcpTargetUrl(bridge, options.group);
        proxyState.bootError = null;
        return bridge;
      },
      (error) => {
        const normalized = error instanceof Error ? error : new Error(String(error));
        proxyState.bootError = normalized;
        if (!proxyExiting && bridgeReadyPromise === attempt) {
          bridgeReadyPromise = null;
        }
        proxyState.onBootFailure?.(normalized);
        throw normalized;
      },
    );
    bridgeReadyPromise = attempt;
    // 防止在首条 stdin 请求消费前触发未捕获 rejection 警告。
    attempt.catch(() => {});
    return attempt;
  };

  // 立即并行预热桥接并挂载 stdin 监听，避免冷启动阻塞导致客户端首包超时或丢失输入。
  startBridgeReadyAttempt();

  const writeLine = (jsonText: string): void => {
    if (outputBroken) return;
    outputStream.write(`${jsonText}\n`);
  };

  const emitJsonRpcFailureForPayload = (parsed: unknown, message: string): void => {
    if (Array.isArray(parsed)) {
      const batchErrors = parsed
        .filter((item): item is { id: string | number } =>
          Boolean(item)
          && typeof item === 'object'
          && !Array.isArray(item)
          && 'id' in item
          && (typeof (item as { id?: unknown }).id === 'string'
            || (typeof (item as { id?: unknown }).id === 'number' && Number.isFinite((item as { id: number }).id))),
        )
        .map((item) => ({
          jsonrpc: '2.0',
          id: item.id,
          error: { code: -32603, message },
        }));
      if (batchErrors.length > 0) {
        writeLine(JSON.stringify(batchErrors));
      }
      return;
    }
    const reqId =
      parsed && typeof parsed === 'object' && 'id' in parsed
        ? (parsed as { id: unknown }).id
        : null;
    if (typeof reqId === 'string' || (typeof reqId === 'number' && Number.isFinite(reqId))) {
      writeLine(
        JSON.stringify({
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32603, message },
        }),
      );
    }
  };

  const ensureCurrentBridge = async (): Promise<{ bridge: BridgeDiscoveryRecord; url: URL }> => {
    if (proxyState.bridge && proxyState.targetUrl) {
      return { bridge: proxyState.bridge, url: proxyState.targetUrl };
    }
    const resolved = await startBridgeReadyAttempt();
    proxyState.bridge = resolved;
    proxyState.targetUrl = buildMcpTargetUrl(resolved, options.group);
    return { bridge: resolved, url: proxyState.targetUrl };
  };

  const buildRequestHeaders = (
    bridge: BridgeDiscoveryRecord,
    sessionId: string | null,
    requestId?: string,
  ): Record<string, string> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${bridge.token}`,
    };
    if (sessionId) {
      headers['Mcp-Session-Id'] = sessionId;
    }
    if (requestId) {
      headers['X-LM-Request-Id'] = requestId;
    }
    if (options.clientId) {
      headers['X-LM-Client-Id'] = String(options.clientId);
    }
    if (options.scope) {
      headers['X-LM-Scope'] = options.scope;
    }
    if (options.allowExport !== undefined) {
      headers['X-LM-Export-Scope'] = options.allowExport ? '1' : '0';
    }
    return headers;
  };

  const buildSessionCloseHeaders = (
    bridge: BridgeDiscoveryRecord,
    sessionId: string,
  ): Record<string, string> => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${bridge.token}`,
      'Mcp-Session-Id': sessionId,
    };
    if (options.clientId) {
      headers['X-LM-Client-Id'] = String(options.clientId);
    }
    if (options.scope) {
      headers['X-LM-Scope'] = options.scope;
    }
    return headers;
  };

  const postJsonRpcWithTimeout = async <T>(
    payload: unknown,
    bridge: BridgeDiscoveryRecord,
    url: URL,
    sessionId: string | null,
    requestId: string | undefined,
    consume: (response: Response) => Promise<T>,
  ): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MCP_REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchFn(url.toString(), {
        method: 'POST',
        headers: buildRequestHeaders(bridge, sessionId, requestId),
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      return await consume(response);
    } finally {
      clearTimeout(timer);
    }
  };

  type RpcResponseReadResult =
    | { kind: 'reconnect' }
    | { kind: 'empty' }
    | { kind: 'body'; ok: boolean; status: number; contentType: string; bodyText: string };

  const consumeRpcResponse = async (
    res: Response,
    allowReconnect: boolean,
  ): Promise<RpcResponseReadResult> => {
    if (allowReconnect && (res.status === 401 || (res.status === 404 && mcpSessionId !== null))) {
      await drainAndDiscardResponseBody(res);
      return { kind: 'reconnect' };
    }
    const returnedSessionId = res.headers.get('mcp-session-id');
    if (returnedSessionId) {
      mcpSessionId = returnedSessionId;
    }
    if (res.status === 202 || res.status === 204) {
      await drainAndDiscardResponseBody(res);
      return { kind: 'empty' };
    }
    const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
    let bodyText: string;
    try {
      bodyText = await readResponseTextBounded(res);
    } catch (readErr) {
      await drainAndDiscardResponseBody(res);
      throw readErr;
    }
    return { kind: 'body', ok: res.ok, status: res.status, contentType, bodyText };
  };

  const findInitializeItem = (payload: unknown): Record<string, unknown> | null => {
    const items = Array.isArray(payload) ? payload : [payload];
    for (const item of items) {
      if (
        item
        && typeof item === 'object'
        && !Array.isArray(item)
        && 'method' in item
        && typeof (item as { method?: unknown }).method === 'string'
        && (item as { method: string }).method.trim() === 'initialize'
      ) {
        return item as Record<string, unknown>;
      }
    }
    return null;
  };

  const extractJsonRpcErrorMessage = (payload: unknown): string | null => {
    const items = Array.isArray(payload) ? payload : [payload];
    for (const item of items) {
      if (
        item
        && typeof item === 'object'
        && !Array.isArray(item)
        && 'error' in item
        && (item as { error?: unknown }).error !== undefined
        && (item as { error?: unknown }).error !== null
      ) {
        const errVal = (item as { error?: unknown }).error;
        if (
          typeof errVal === 'object'
          && errVal !== null
          && 'message' in errVal
          && typeof (errVal as { message?: unknown }).message === 'string'
        ) {
          return (errVal as { message: string }).message;
        }
        return 'JSON-RPC error';
      }
    }
    return null;
  };

  const reconnectAndReplaySession = async (isInitializeRequest: boolean): Promise<void> => {
    const refreshedBridge = await ensureBridgeOnline(options);
    const refreshedUrl = buildMcpTargetUrl(refreshedBridge, options.group);
    proxyState.bridge = refreshedBridge;
    proxyState.targetUrl = refreshedUrl;
    mcpSessionId = null;

    if (!isInitializeRequest && lastInitializePayload !== null) {
      const { initBodyText, contentType, refreshedSessionId } = await postJsonRpcWithTimeout(
        lastInitializePayload,
        refreshedBridge,
        refreshedUrl,
        null,
        undefined,
        async (initRes) => {
          let text = '';
          try {
            text = await readResponseTextBounded(initRes);
          } catch (readErr) {
            await drainAndDiscardResponseBody(initRes);
            if (!initRes.ok) {
              throw new Error(`重连初始化失败（HTTP ${initRes.status}）`);
            }
            throw readErr;
          }
          if (!initRes.ok) {
            throw new Error(`重连初始化失败（HTTP ${initRes.status}）`);
          }
          return {
            initBodyText: text,
            contentType: initRes.headers.get('content-type')?.toLowerCase() ?? '',
            refreshedSessionId: initRes.headers.get('mcp-session-id'),
          };
        },
      );

      const jsonCandidates: unknown[] = [];
      if (contentType.includes('text/event-stream')) {
        for (const payloadText of extractSseJsonPayloads(initBodyText)) {
          try {
            jsonCandidates.push(JSON.parse(payloadText));
          } catch {
            // Ignore non-JSON SSE data
          }
        }
      } else if (initBodyText.trim()) {
        try {
          jsonCandidates.push(JSON.parse(initBodyText));
        } catch {
          // Ignore non-JSON body on HTTP 200
        }
      }
      for (const candidate of jsonCandidates) {
        const rpcErr = extractJsonRpcErrorMessage(candidate);
        if (rpcErr !== null) {
          throw new Error(`重连初始化返回 JSON-RPC 错误：${rpcErr}`);
        }
      }

      if (refreshedSessionId) {
        mcpSessionId = refreshedSessionId;
      }
      await postJsonRpcWithTimeout(
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        proxyState.bridge,
        proxyState.targetUrl,
        mcpSessionId,
        undefined,
        drainAndDiscardResponseBody,
      ).catch(() => undefined);
    }
  };

  const forwardLine = async (line: string): Promise<void> => {
    const cleanedLine = line.startsWith('\uFEFF') ? line.slice(1).trim() : line;
    if (!cleanedLine) {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(cleanedLine);
    } catch {
      writeLine(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: '无效的 JSON-RPC 请求格式' },
        }),
      );
      return;
    }

    const initializeItem = findInitializeItem(parsed);
    const isInitializeRequest = initializeItem !== null;
    if (initializeItem !== null) {
      lastInitializePayload = initializeItem;
    }

    requestSeq += 1;
    const rawId =
      parsed && typeof parsed === 'object' && 'id' in parsed && parsed.id !== undefined && parsed.id !== null
        ? String(parsed.id)
        : '';
    const rpcIdPart = rawId
      ? (/^[A-Za-z0-9._-]{1,64}$/.test(rawId)
          ? rawId
          : createHash('sha256').update(rawId, 'utf8').digest('hex').slice(0, 16))
      : `seq-${requestSeq}`;
    const deterministicRequestId = `mcp-${proxyInstanceId}-${requestSeq}-${rpcIdPart}`;
    const safeToReplay = isSafeToReplayPayload(parsed);

    try {
      let activeBridge: BridgeDiscoveryRecord;
      let activeUrl: URL;
      try {
        const ensured = await ensureCurrentBridge();
        activeBridge = ensured.bridge;
        activeUrl = ensured.url;
      } catch (bootError) {
        const bootMsg = bootError instanceof Error ? bootError.message : String(bootError);
        const readableMessage = `青竹后台桥接启动或连接失败：${bootMsg}`;
        errorStream.write(`[lm mcp-stdio] ${readableMessage}\n`);
        emitJsonRpcFailureForPayload(parsed, readableMessage);
        return;
      }

      let rpcResult: RpcResponseReadResult | null = null;
      let shouldReconnect = false;
      let initialError: unknown = null;
      const attemptState = { headersReceived: false };

      try {
        const firstResult = await postJsonRpcWithTimeout(
          parsed,
          activeBridge,
          activeUrl,
          mcpSessionId,
          deterministicRequestId,
          (res) => {
            attemptState.headersReceived = true;
            return consumeRpcResponse(res, true);
          },
        );
        if (firstResult.kind === 'reconnect') {
          shouldReconnect = true;
        } else {
          rpcResult = firstResult;
        }
      } catch (err) {
        initialError = err;
        // 严禁在 AbortError 超时或可能已送达服务端的断连上重放写请求，防止非幂等工具重复写入。
        if (!attemptState.headersReceived && !isAbortError(err) && isPreConnectNetworkError(err)) {
          shouldReconnect = safeToReplay;
        }
      }

      if (shouldReconnect) {
        await reconnectAndReplaySession(isInitializeRequest).catch((reconnectErr) => {
          throw initialError ?? reconnectErr;
        });
        if (!proxyState.bridge || !proxyState.targetUrl) {
          throw initialError ?? new Error('重连后未获取到本地桥接信息');
        }
        rpcResult = await postJsonRpcWithTimeout(
          parsed,
          proxyState.bridge,
          proxyState.targetUrl,
          mcpSessionId,
          deterministicRequestId,
          (res) => consumeRpcResponse(res, false),
        );
      }

      if (!rpcResult || rpcResult.kind === 'reconnect') {
        throw initialError instanceof Error
          ? initialError
          : new Error('未收到本地桥接响应');
      }

      if (rpcResult.kind === 'empty') {
        return;
      }

      const { ok: responseOk, status: responseStatus, contentType, bodyText } = rpcResult;
      if (!responseOk && (!bodyText.trim() || !bodyText.trim().startsWith('{'))) {
        throw new Error(`HTTP ${responseStatus}${bodyText.trim() ? `: ${bodyText.trim().slice(0, 160)}` : ''}`);
      }
      if (!bodyText.trim()) {
        return;
      }

      if (contentType.includes('text/event-stream')) {
        for (const payload of extractSseJsonPayloads(bodyText)) {
          writeLine(payload);
        }
        return;
      }

      try {
        const jsonResp = JSON.parse(bodyText);
        if (!responseOk && (!jsonResp || typeof jsonResp !== 'object' || !('jsonrpc' in jsonResp))) {
          const errMsg = typeof (jsonResp as { error?: unknown })?.error === 'string'
            ? (jsonResp as { error: string }).error
            : `HTTP ${responseStatus}`;
          throw new Error(errMsg);
        }
        writeLine(JSON.stringify(jsonResp));
      } catch (err) {
        if (!responseOk) {
          throw err;
        }
        const snippet = bodyText.trim().replace(/\r?\n/g, ' ').slice(0, 160);
        errorStream.write(
          `[lm mcp-stdio] 收到非 JSON 的 HTTP 200 响应${snippet ? `: ${snippet}` : ''}\n`,
        );
        throw new Error('收到非 JSON 的 HTTP 200 响应（详情已写入 stderr）');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errorStream.write(`[lm mcp-stdio] 转发请求失败: ${message}\n`);
      emitJsonRpcFailureForPayload(parsed, `本地桥接通信失败: ${message}`);
    }
  };

  let buffer = '';
  let bufferBytes = 0;
  let discardingOversizedLine = false;
  let chain = Promise.resolve();
  const decoder = new StringDecoder('utf8');

  const emitOversizedLineError = () => {
    chain = chain.then(async () => {
      writeLine(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: '请求行超过长度上限，已丢弃' },
        }),
      );
    });
  };

  let settled = false;
  let finishing = false;
  const cleanupRefs: {
    onSignal: (() => void) | null;
    removeInputListeners: (() => void) | null;
    removeOutputListener: (() => void) | null;
  } = {
    onSignal: null,
    removeInputListeners: null,
    removeOutputListener: null,
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const finishResolve = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const finishReject = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err);
      };

      const finishStream = (flushTail: boolean) => {
        if (finishing) return;
        proxyExiting = true;
        finishing = true;
        cleanupRefs.removeInputListeners?.();
        cleanupRefs.removeInputListeners = null;

        if (flushTail) {
          const tail = decoder.end();
          if (discardingOversizedLine) {
            buffer = '';
            bufferBytes = 0;
            discardingOversizedLine = false;
          } else {
            const tailBytes = Buffer.byteLength(tail, 'utf8');
            if (bufferBytes + tailBytes > MAX_STDIN_BUFFER_BYTES) {
              buffer = '';
              bufferBytes = 0;
              emitOversizedLineError();
            } else {
              const remaining = (buffer + tail).trim();
              buffer = '';
              bufferBytes = 0;
              if (remaining) {
                chain = chain.then(() => forwardLine(remaining));
              }
            }
          }
        } else {
          buffer = '';
          bufferBytes = 0;
          discardingOversizedLine = false;
        }
        chain.then(finishResolve, finishReject);
      };

      const onData = (chunk: Buffer | string) => {
        if (finishing) return;
        proxyState.hasSeenAnyInput = true;
        let text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
        while (text.length > 0) {
          if (discardingOversizedLine) {
            const nlIdx = text.indexOf('\n');
            if (nlIdx === -1) {
              text = '';
              break;
            }
            text = text.slice(nlIdx + 1);
            discardingOversizedLine = false;
            continue;
          }

          const nlIdx = text.indexOf('\n');
          if (nlIdx === -1) {
            const textBytes = Buffer.byteLength(text, 'utf8');
            if (bufferBytes + textBytes > MAX_STDIN_BUFFER_BYTES) {
              buffer = '';
              bufferBytes = 0;
              text = '';
              discardingOversizedLine = true;
              emitOversizedLineError();
              break;
            }
            buffer += text;
            bufferBytes += textBytes;
            text = '';
            break;
          }

          const lineSegment = text.slice(0, nlIdx);
          text = text.slice(nlIdx + 1);
          const segmentBytes = Buffer.byteLength(lineSegment, 'utf8');
          const totalLineBytes = bufferBytes + segmentBytes;
          const candidateLine = buffer + lineSegment;
          buffer = '';
          bufferBytes = 0;
          if (totalLineBytes > MAX_STDIN_BUFFER_BYTES) {
            emitOversizedLineError();
            continue;
          }
          const rawLine = candidateLine.trim();
          if (rawLine) {
            chain = chain.then(() => forwardLine(rawLine));
          }
        }
      };

      const onEnd = () => {
        finishStream(true);
      };

      const onClose = () => {
        finishStream(false);
      };

      const onError = (err: unknown) => {
        if (finishing) return;
        proxyExiting = true;
        finishing = true;
        cleanupRefs.removeInputListeners?.();
        cleanupRefs.removeInputListeners = null;
        finishReject(err);
      };

      const onOutputError = (err: unknown) => {
        const code = (err as NodeJS.ErrnoException)?.code ?? '';
        if (code === 'EPIPE' || code === 'ERR_STREAM_DESTROYED') {
          outputBroken = true;
          finishStream(false);
          return;
        }
        if (finishing) return;
        proxyExiting = true;
        finishing = true;
        cleanupRefs.removeInputListeners?.();
        cleanupRefs.removeInputListeners = null;
        finishReject(err);
      };

      cleanupRefs.removeInputListeners = () => {
        inputStream.removeListener('data', onData);
        inputStream.removeListener('end', onEnd);
        inputStream.removeListener('close', onClose);
        inputStream.removeListener('error', onError);
        (inputStream as NodeJS.ReadableStream & { pause?: () => void }).pause?.();
        if (inputStream === process.stdin) {
          (process.stdin as NodeJS.ReadStream & { unref?: () => void }).unref?.();
        }
      };

      cleanupRefs.removeOutputListener = () => {
        outputStream.removeListener('error', onOutputError);
      };

      outputStream.on('error', onOutputError);
      inputStream.on('data', onData);
      inputStream.on('end', onEnd);
      inputStream.on('close', onClose);
      inputStream.on('error', onError);

      proxyState.onBootFailure = (err: Error) => {
        // 若客户端尚未发来任何请求而桥接启动已失败，保持快速失败退出（避免静默挂起）。
        if (!proxyState.hasSeenAnyInput && !finishing) {
          proxyExiting = true;
          finishing = true;
          cleanupRefs.removeInputListeners?.();
          cleanupRefs.removeInputListeners = null;
          finishReject(err);
        }
      };
      if (proxyState.bootError && !proxyState.hasSeenAnyInput) {
        proxyState.onBootFailure(proxyState.bootError);
      }

      if (inputStream === process.stdin) {
        cleanupRefs.onSignal = () => {
          finishStream(false);
        };
        process.on('SIGINT', cleanupRefs.onSignal);
        process.on('SIGTERM', cleanupRefs.onSignal);
      }
    });
  } finally {
    proxyExiting = true;
    proxyState.onBootFailure = null;
    cleanupRefs.removeInputListeners?.();
    cleanupRefs.removeOutputListener?.();
    if (cleanupRefs.onSignal) {
      process.off('SIGINT', cleanupRefs.onSignal);
      process.off('SIGTERM', cleanupRefs.onSignal);
    }
    const closingBridge = proxyState.bridge;
    const closingUrl = proxyState.targetUrl;
    if (mcpSessionId && closingBridge && closingUrl) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), MCP_DELETE_TIMEOUT_MS);
      try {
        const delRes = await fetchFn(closingUrl.toString(), {
          method: 'DELETE',
          headers: buildSessionCloseHeaders(closingBridge, mcpSessionId),
          signal: controller.signal,
        }).catch(() => undefined);
        await drainAndDiscardResponseBody(delRes);
      } finally {
        clearTimeout(timer);
      }
    }
  }
};
