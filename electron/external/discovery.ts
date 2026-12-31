import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BridgeDiscoveryRecord,
  ExternalBridgeMode,
} from '../../src/shared/externalAgentTypes';
import { warnIfWindowsSensitivePathOutsideUserRoots } from './atomicFile';

export const BRIDGE_DISCOVERY_FILENAME = 'bridge-discovery.json';
export const BRIDGE_PROTOCOL_VERSION = '2025-11-25';

function resolveDefaultUserDataDir(): string {
  const fromEnv = process.env.LM_USER_DATA_DIR?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  if (process.platform === 'win32') {
    const appData =
      process.env.APPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'lifemanager');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'lifemanager');
  }
  const configHome =
    process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
  return path.join(configHome, 'lifemanager');
}

export function getBridgeDiscoveryPath(userDataDir?: string): string {
  const resolvedDir = userDataDir?.trim() || resolveDefaultUserDataDir();
  return path.join(resolvedDir, BRIDGE_DISCOVERY_FILENAME);
}

function tryChmodOwnerOnly(filePath: string): void {
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Ignore platforms/filesystems where POSIX mode bits are not enforced.
  }
}

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_RETRY_DELAYS_MS = [25, 50, 100, 150, 200, 250, 300] as const;

const sleepSyncMs = (delayMs: number): void => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
  } catch {
    const deadline = Date.now() + delayMs;
    while (Date.now() < deadline) {
      // Fallback busy wait only when Atomics.wait is unavailable.
    }
  }
};

export const renameWithTransientRetrySync = (tmpPath: string, targetPath: string): void => {
  for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code ?? '')
          : '';
      if (attempt < RENAME_RETRY_DELAYS_MS.length && RETRYABLE_RENAME_CODES.has(code)) {
        sleepSyncMs(RENAME_RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      throw error;
    }
  }
};

const MAX_TEMP_CREATE_ATTEMPTS = 5;

export function writeBridgeDiscoveryFile(
  discoveryPath: string,
  record: BridgeDiscoveryRecord,
): string {
  warnIfWindowsSensitivePathOutsideUserRoots(discoveryPath);
  const dir = path.dirname(discoveryPath);
  fs.mkdirSync(dir, { recursive: true });

  const payload = `${JSON.stringify(record, null, 2)}\n`;
  let tmpPath: string | null = null;
  let createdTmp = false;

  try {
    for (let attempt = 0; attempt < MAX_TEMP_CREATE_ATTEMPTS; attempt += 1) {
      const candidate = path.join(
        dir,
        `.${path.basename(discoveryPath)}.${process.pid}.${Date.now()}.${crypto
          .randomBytes(6)
          .toString('hex')}.tmp`,
      );
      try {
        fs.writeFileSync(candidate, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        tmpPath = candidate;
        createdTmp = true;
        break;
      } catch (error) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code ?? '')
            : '';
        if (code === 'EEXIST' && attempt + 1 < MAX_TEMP_CREATE_ATTEMPTS) {
          continue;
        }
        throw error;
      }
    }
    if (!tmpPath) {
      throw new Error('Failed to allocate unique temporary file for bridge discovery.');
    }
    tryChmodOwnerOnly(tmpPath);
    renameWithTransientRetrySync(tmpPath, discoveryPath);
    return discoveryPath;
  } catch (error) {
    if (createdTmp && tmpPath) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // Best-effort temp cleanup.
      }
    }
    throw error;
  }
}

function isValidMode(mode: unknown): mode is ExternalBridgeMode {
  return mode === 'gui' || mode === 'headless';
}

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function isValidLoopbackHost(host: unknown): host is string {
  if (typeof host !== 'string') {
    return false;
  }
  return ALLOWED_LOOPBACK_HOSTS.has(host.trim().toLowerCase());
}

export function parseBridgeDiscoveryRecord(
  raw: string,
): BridgeDiscoveryRecord | null {
  try {
    const parsed = JSON.parse(raw) as Partial<BridgeDiscoveryRecord> | null;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    if (
      typeof parsed.pid !== 'number' ||
      !Number.isInteger(parsed.pid) ||
      parsed.pid <= 0 ||
      typeof parsed.port !== 'number' ||
      !Number.isInteger(parsed.port) ||
      parsed.port <= 0 ||
      parsed.port > 65535 ||
      !isValidLoopbackHost(parsed.host) ||
      !isValidMode(parsed.mode) ||
      typeof parsed.token !== 'string' ||
      !parsed.token.trim() ||
      typeof parsed.protocolVersion !== 'string' ||
      !parsed.protocolVersion.trim() ||
      typeof parsed.startedAt !== 'string' ||
      !parsed.startedAt.trim()
    ) {
      return null;
    }

    return {
      pid: parsed.pid,
      port: parsed.port,
      host: parsed.host,
      mode: parsed.mode,
      token: parsed.token,
      protocolVersion: parsed.protocolVersion,
      startedAt: parsed.startedAt,
      ...(typeof parsed.userDataDir === 'string'
        ? { userDataDir: parsed.userDataDir }
        : {}),
    };
  } catch {
    return null;
  }
}

export function readBridgeDiscoveryFile(
  discoveryPath: string,
): BridgeDiscoveryRecord | null {
  try {
    if (!fs.existsSync(discoveryPath)) {
      return null;
    }
    const raw = fs.readFileSync(discoveryPath, 'utf8');
    return parseBridgeDiscoveryRecord(raw);
  } catch {
    return null;
  }
}

export function removeBridgeDiscoveryFile(
  discoveryPath: string,
  expectedPid?: number,
): boolean {
  try {
    if (!fs.existsSync(discoveryPath)) {
      return false;
    }
    if (expectedPid !== undefined) {
      const existing = readBridgeDiscoveryFile(discoveryPath);
      if (existing) {
        if (existing.pid !== expectedPid) {
          return false;
        }
      } else {
        let rawParsed: unknown = null;
        try {
          const raw = fs.readFileSync(discoveryPath, 'utf8');
          rawParsed = JSON.parse(raw) as unknown;
        } catch {
          return false;
        }
        const rawPid =
          rawParsed && typeof rawParsed === 'object' && !Array.isArray(rawParsed)
            ? (rawParsed as { pid?: unknown }).pid
            : undefined;
        if (typeof rawPid !== 'number' || rawPid !== expectedPid) {
          return false;
        }
      }
    }
    fs.rmSync(discoveryPath, { force: true });
    return true;
  } catch {
    return false;
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'EPERM'
    ) {
      return true;
    }
    return false;
  }
}
