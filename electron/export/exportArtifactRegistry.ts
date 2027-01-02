import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentExportArtifact } from '../../src/types/aiAgent';
import { atomicWriteFileSafe } from '../external/atomicFile';
import { isSensitiveMediaPath, isUncOrNetworkPath } from '../mediaAccess';

const REGISTRY_FILE_NAME = 'export-artifacts-registry.json';
const REGISTRY_VERSION = 1;
const DEFAULT_MAX_MEMORY_ENTRIES = 200;
const DEFAULT_MAX_PERSISTED_ENTRIES = 100;

export interface PersistedExportArtifactEntry {
  artifactId: string;
  filePath: string;
  sha256: string;
  byteSize: number;
  createdAt: string;
}

export interface ExportArtifactRecord extends PersistedExportArtifactEntry {
  artifact?: AgentExportArtifact;
}

export interface RegisterExportArtifactInput {
  artifactId?: string;
  artifact?: AgentExportArtifact;
  filePath: string;
  sha256: string;
  byteSize: number;
  createdAt?: string;
}

export interface ExportArtifactDeleteTokenInput {
  artifactId: string;
  filePath: string;
  expectedSha256: string;
  expectedByteSize: number;
}

export type ExportArtifactVerifyErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_PATH'
  | 'SYMLINK_FORBIDDEN'
  | 'SENSITIVE_PATH'
  | 'FILE_MISSING'
  | 'NOT_FILE'
  | 'SIZE_MISMATCH'
  | 'HASH_MISMATCH'
  | 'STAT_FAILED';

export type VerifyExportArtifactResult =
  | {
      ok: true;
      filePath: string;
      realPath: string;
      sha256: string;
      byteSize: number;
      entry: ExportArtifactRecord;
    }
  | {
      ok: false;
      errorCode: ExportArtifactVerifyErrorCode;
      errorMessage: string;
      conflict?: boolean;
    };

export type ResolveVerifiedExportPathResult =
  | {
      ok: true;
      filePath: string;
      realPath: string;
      entry: ExportArtifactRecord;
    }
  | {
      ok: false;
      errorCode: ExportArtifactVerifyErrorCode;
      errorMessage: string;
    };

export interface ExportArtifactUndoDeleteResult {
  ok: boolean;
  message: string;
  conflict?: boolean;
  conflictMessage?: string;
  deletedPath?: string;
}

export interface CreateExportArtifactRegistryDeps {
  getUserDataDir: () => string;
  maxMemoryEntries?: number;
  maxPersistedEntries?: number;
  platform?: NodeJS.Platform;
  now?: () => Date;
}

export interface ExportArtifactRegistry {
  register: (input: RegisterExportArtifactInput) => Promise<string>;
  getById: (artifactId: string) => ExportArtifactRecord | null;
  removeById: (artifactId: string) => Promise<boolean>;
  remove: (artifactId: string) => Promise<boolean>;
  verifyFileMatchesArtifact: (
    artifactId: string,
    options?: {
      expectedFilePath?: string;
      expectedSha256?: string;
      expectedByteSize?: number;
      userDataDir?: string;
    },
  ) => Promise<VerifyExportArtifactResult>;
  resolveVerifiedPath: (
    artifactId: string,
    options?: {
      userDataDir?: string;
      requireHashMatch?: boolean;
    },
  ) => Promise<ResolveVerifiedExportPathResult>;
  safeDeleteByUndoToken: (
    token: ExportArtifactDeleteTokenInput,
    options?: {
      userDataDir?: string;
      force?: boolean;
    },
  ) => Promise<ExportArtifactUndoDeleteResult>;
}

const isDriveOrFilesystemRoot = (targetPath: string, platform: NodeJS.Platform): boolean => {
  const trimmed = targetPath.trim();
  if (!trimmed) return true;
  if (/^[a-zA-Z]:[\\/]*$/.test(trimmed) || /^[\\/]+$/.test(trimmed)) {
    return true;
  }
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const resolved = pathImpl.resolve(trimmed);
  const parsed = pathImpl.parse(resolved);
  return parsed.root.toLowerCase() === resolved.toLowerCase();
};

const normalizePathForCompare = (targetPath: string, platform: NodeJS.Platform): string => {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const resolved = pathImpl.resolve(targetPath);
  return platform === 'win32' || platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
};

const isSensitiveExportArtifactPath = (
  targetPath: string,
  userDataDir: string | undefined,
  platform: NodeJS.Platform,
): boolean => {
  if (typeof targetPath !== 'string' || !targetPath.trim() || targetPath.includes('\0')) {
    return true;
  }
  if (isUncOrNetworkPath(targetPath)) {
    return true;
  }
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  if (!pathImpl.isAbsolute(targetPath)) {
    return true;
  }
  const resolved = pathImpl.resolve(targetPath);
  if (isDriveOrFilesystemRoot(resolved, platform)) {
    return true;
  }
  const parentDir = pathImpl.dirname(resolved);
  if (isDriveOrFilesystemRoot(parentDir, platform)) {
    return true;
  }

  if (
    typeof userDataDir === 'string'
    && userDataDir.trim().length > 0
  ) {
    const isWithinDir = (target: string, dir: string): boolean => {
      const normTarget = normalizePathForCompare(target, platform);
      const normDir = normalizePathForCompare(dir, platform).replace(/[\\/]+$/, '');
      if (!normDir) return false;
      return normTarget === normDir || normTarget.startsWith(`${normDir}${pathImpl.sep}`);
    };
    if (isWithinDir(resolved, userDataDir) || isWithinDir(parentDir, userDataDir)) {
      return true;
    }
  }

  if (platform !== 'win32') {
    const tmpRoot = pathImpl.resolve(os.tmpdir());
    const relToTmp = pathImpl.relative(tmpRoot, resolved);
    if (
      relToTmp === ''
      || (relToTmp !== '..' && !relToTmp.startsWith(`..${pathImpl.sep}`) && !pathImpl.isAbsolute(relToTmp))
    ) {
      return false;
    }
  }

  return (
    isSensitiveMediaPath(resolved, {
      userDataDir,
      platform,
      allowUserDataMediaSubdir: false,
    })
    || isSensitiveMediaPath(parentDir, {
      userDataDir,
      platform,
      allowUserDataMediaSubdir: false,
    })
  );
};

interface DiskVerificationOptions {
  filePath: string;
  userDataDir?: string;
  platform: NodeJS.Platform;
  expectedSha256?: string;
  expectedByteSize?: number;
  verifyHash: boolean;
}

type DiskVerificationResult =
  | {
      ok: true;
      filePath: string;
      realPath: string;
      sha256: string;
      byteSize: number;
    }
  | {
      ok: false;
      errorCode: ExportArtifactVerifyErrorCode;
      errorMessage: string;
      conflict?: boolean;
    };

const verifyArtifactFileOnDisk = async (
  options: DiskVerificationOptions,
): Promise<DiskVerificationResult> => {
  const { filePath, userDataDir, platform, verifyHash } = options;
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;

  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    return {
      ok: false,
      errorCode: 'INVALID_PATH',
      errorMessage: '导出图片路径无效',
    };
  }
  const trimmed = filePath.trim();
  if (isUncOrNetworkPath(trimmed) || !pathImpl.isAbsolute(trimmed)) {
    return {
      ok: false,
      errorCode: 'INVALID_PATH',
      errorMessage: '仅允许访问本地绝对路径的 PNG 导出图片',
    };
  }
  const resolvedPath = pathImpl.resolve(trimmed);
  if (pathImpl.extname(resolvedPath).toLowerCase() !== '.png') {
    return {
      ok: false,
      errorCode: 'INVALID_PATH',
      errorMessage: '仅允许操作 .png 格式的导出图片文件',
    };
  }
  if (isSensitiveExportArtifactPath(resolvedPath, userDataDir, platform)) {
    return {
      ok: false,
      errorCode: 'SENSITIVE_PATH',
      errorMessage: '目标路径位于系统目录、磁盘根目录或应用内部目录，已拒绝访问',
    };
  }

  let lstat: fs.Stats;
  try {
    lstat = await fs.promises.lstat(resolvedPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') {
      return {
        ok: false,
        errorCode: 'FILE_MISSING',
        errorMessage: '导出图片文件不存在或已被移动',
      };
    }
    return {
      ok: false,
      errorCode: 'STAT_FAILED',
      errorMessage: '无法读取导出图片文件状态',
    };
  }

  if (lstat.isSymbolicLink()) {
    return {
      ok: false,
      errorCode: 'SYMLINK_FORBIDDEN',
      errorMessage: '目标导出文件为符号链接，已拒绝操作',
    };
  }
  if (!lstat.isFile()) {
    return {
      ok: false,
      errorCode: 'NOT_FILE',
      errorMessage: '目标路径不是常规文件，已拒绝操作',
    };
  }

  let realPath: string;
  try {
    realPath = pathImpl.resolve(await fs.promises.realpath(resolvedPath));
  } catch {
    return {
      ok: false,
      errorCode: 'STAT_FAILED',
      errorMessage: '无法解析导出图片真实路径',
    };
  }

  if (pathImpl.extname(realPath).toLowerCase() !== '.png') {
    return {
      ok: false,
      errorCode: 'INVALID_PATH',
      errorMessage: '导出图片真实目标不是 .png 文件，已拒绝操作',
    };
  }
  if (isSensitiveExportArtifactPath(realPath, userDataDir, platform)) {
    return {
      ok: false,
      errorCode: 'SENSITIVE_PATH',
      errorMessage: '导出图片真实路径指向系统或应用内部目录，已拒绝操作',
    };
  }

  if (!verifyHash) {
    return {
      ok: true,
      filePath: resolvedPath,
      realPath,
      sha256: '',
      byteSize: lstat.size,
    };
  }

  let buffer: Buffer;
  try {
    buffer = await fs.promises.readFile(resolvedPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') {
      return {
        ok: false,
        errorCode: 'FILE_MISSING',
        errorMessage: '导出图片文件不存在或已被移动',
      };
    }
    return {
      ok: false,
      errorCode: 'STAT_FAILED',
      errorMessage: '无法读取导出图片内容进行指纹校验',
    };
  }

  const actualByteSize = buffer.byteLength;
  const actualSha256 = createHash('sha256').update(buffer).digest('hex');

  if (
    typeof options.expectedByteSize === 'number'
    && Number.isFinite(options.expectedByteSize)
    && actualByteSize !== options.expectedByteSize
  ) {
    return {
      ok: false,
      errorCode: 'SIZE_MISMATCH',
      errorMessage: '导出图片文件大小已变化，与原始导出记录不一致',
      conflict: true,
    };
  }

  if (
    typeof options.expectedSha256 === 'string'
    && options.expectedSha256.trim().length > 0
    && actualSha256 !== options.expectedSha256.trim().toLowerCase()
  ) {
    return {
      ok: false,
      errorCode: 'HASH_MISMATCH',
      errorMessage: '导出图片文件内容指纹已变化，与原始导出记录不一致',
      conflict: true,
    };
  }

  return {
    ok: true,
    filePath: resolvedPath,
    realPath,
    sha256: actualSha256,
    byteSize: actualByteSize,
  };
};

const isValidPersistedEntry = (raw: unknown): raw is PersistedExportArtifactEntry => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const rec = raw as Record<string, unknown>;
  return (
    typeof rec.artifactId === 'string'
    && rec.artifactId.trim().length > 0
    && typeof rec.filePath === 'string'
    && rec.filePath.trim().length > 0
    && typeof rec.sha256 === 'string'
    && rec.sha256.trim().length > 0
    && typeof rec.byteSize === 'number'
    && Number.isFinite(rec.byteSize)
    && rec.byteSize >= 0
    && typeof rec.createdAt === 'string'
  );
};

export const createExportArtifactRegistry = (
  deps: CreateExportArtifactRegistryDeps,
): ExportArtifactRegistry => {
  const maxMemoryEntries = Math.max(1, deps.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES);
  const maxPersistedEntries = Math.max(1, deps.maxPersistedEntries ?? DEFAULT_MAX_PERSISTED_ENTRIES);
  const platform = deps.platform ?? process.platform;
  const now = deps.now ?? (() => new Date());

  const cache = new Map<string, ExportArtifactRecord>();
  let loadedFromDisk = false;
  let loadedUserDataDir = '';
  let persistQueue: Promise<void> = Promise.resolve();

  const resolveRegistryPath = (): string | null => {
    const userDataDir = deps.getUserDataDir?.();
    if (typeof userDataDir !== 'string' || !userDataDir.trim()) {
      return null;
    }
    return path.join(userDataDir, REGISTRY_FILE_NAME);
  };

  const ensureLoaded = (): void => {
    const userDataDir = deps.getUserDataDir?.() ?? '';
    if (loadedFromDisk && loadedUserDataDir === userDataDir) {
      return;
    }
    loadedFromDisk = true;
    loadedUserDataDir = userDataDir;
    cache.clear();

    const registryPath = resolveRegistryPath();
    if (!registryPath || !fs.existsSync(registryPath)) {
      return;
    }
    try {
      const rawText = fs.readFileSync(registryPath, 'utf-8');
      const parsed = JSON.parse(rawText) as { version?: unknown; entries?: unknown };
      const rawEntries = Array.isArray(parsed?.entries) ? parsed.entries : [];
      const bounded = rawEntries.slice(-maxMemoryEntries);
      for (const item of bounded) {
        if (!isValidPersistedEntry(item)) continue;
        cache.set(item.artifactId, {
          artifactId: item.artifactId,
          filePath: item.filePath,
          sha256: item.sha256.toLowerCase(),
          byteSize: item.byteSize,
          createdAt: item.createdAt,
        });
      }
    } catch {
      // 忽略损坏的侧车文件，待下次写入时原子覆盖修复
    }
  };

  const trimMemoryLru = (): void => {
    while (cache.size > maxMemoryEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  };

  const persistSnapshot = (): Promise<void> => {
    const registryPath = resolveRegistryPath();
    if (!registryPath) {
      return Promise.resolve();
    }
    const entries: PersistedExportArtifactEntry[] = Array.from(cache.values())
      .slice(-maxPersistedEntries)
      .map((entry) => ({
        artifactId: entry.artifactId,
        filePath: entry.filePath,
        sha256: entry.sha256,
        byteSize: entry.byteSize,
        createdAt: entry.createdAt,
      }));
    const payload = JSON.stringify(
      {
        version: REGISTRY_VERSION,
        entries,
      },
      null,
      2,
    );

    const next = persistQueue.catch(() => undefined).then(async () => {
      await atomicWriteFileSafe(registryPath, payload);
    });
    persistQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const register = async (input: RegisterExportArtifactInput): Promise<string> => {
    ensureLoaded();
    const pathImpl = platform === 'win32' ? path.win32 : path.posix;
    const artifactId = (input.artifactId ?? input.artifact?.artifactId ?? '').trim() || `exp_${randomUUID()}`;
    const record: ExportArtifactRecord = {
      artifactId,
      filePath: pathImpl.resolve(input.filePath),
      sha256: input.sha256.trim().toLowerCase(),
      byteSize: Math.max(0, Math.trunc(input.byteSize)),
      createdAt: input.createdAt ?? now().toISOString(),
      ...(input.artifact ? { artifact: input.artifact } : {}),
    };
    cache.delete(artifactId);
    cache.set(artifactId, record);
    trimMemoryLru();
    await persistSnapshot();
    return artifactId;
  };

  const getById = (artifactId: string): ExportArtifactRecord | null => {
    if (typeof artifactId !== 'string' || !artifactId.trim()) {
      return null;
    }
    ensureLoaded();
    const trimmed = artifactId.trim();
    const existing = cache.get(trimmed);
    if (!existing) {
      return null;
    }
    // 维护 LRU 最近访问序
    cache.delete(trimmed);
    cache.set(trimmed, existing);
    return existing;
  };

  const removeById = async (artifactId: string): Promise<boolean> => {
    if (typeof artifactId !== 'string' || !artifactId.trim()) {
      return false;
    }
    ensureLoaded();
    const removed = cache.delete(artifactId.trim());
    if (removed) {
      await persistSnapshot();
    }
    return removed;
  };

  const verifyFileMatchesArtifact: ExportArtifactRegistry['verifyFileMatchesArtifact'] = async (
    artifactId,
    options,
  ) => {
    const entry = getById(artifactId);
    if (!entry) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        errorMessage: '未找到对应的导出图片白名单记录',
      };
    }

    if (typeof options?.expectedFilePath === 'string' && options.expectedFilePath.trim()) {
      const expectedCompare = normalizePathForCompare(options.expectedFilePath.trim(), platform);
      const entryCompare = normalizePathForCompare(entry.filePath, platform);
      if (expectedCompare !== entryCompare) {
        return {
          ok: false,
          errorCode: 'INVALID_PATH',
          errorMessage: '文件路径与导出成果登记记录不匹配，已拒绝操作',
        };
      }
    }

    const userDataDir = options?.userDataDir ?? deps.getUserDataDir?.();
    const check = await verifyArtifactFileOnDisk({
      filePath: entry.filePath,
      userDataDir,
      platform,
      expectedSha256: options?.expectedSha256 ?? entry.sha256,
      expectedByteSize: options?.expectedByteSize ?? entry.byteSize,
      verifyHash: true,
    });

    if (!check.ok) {
      return check;
    }

    return {
      ok: true,
      filePath: check.filePath,
      realPath: check.realPath,
      sha256: check.sha256,
      byteSize: check.byteSize,
      entry,
    };
  };

  const resolveVerifiedPath: ExportArtifactRegistry['resolveVerifiedPath'] = async (
    artifactId,
    options,
  ) => {
    const entry = getById(artifactId);
    if (!entry) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        errorMessage: '未找到该导出图片记录，可能已过期或已被撤销删除',
      };
    }

    const userDataDir = options?.userDataDir ?? deps.getUserDataDir?.();
    const check = await verifyArtifactFileOnDisk({
      filePath: entry.filePath,
      userDataDir,
      platform,
      expectedSha256: entry.sha256,
      expectedByteSize: entry.byteSize,
      verifyHash: options?.requireHashMatch === true,
    });

    if (!check.ok) {
      return {
        ok: false,
        errorCode: check.errorCode,
        errorMessage: check.errorMessage,
      };
    }

    return {
      ok: true,
      filePath: check.filePath,
      realPath: check.realPath,
      entry,
    };
  };

  const safeDeleteByUndoToken: ExportArtifactRegistry['safeDeleteByUndoToken'] = async (
    token,
    options,
  ) => {
    if (
      !token
      || typeof token.artifactId !== 'string'
      || !token.artifactId.trim()
      || typeof token.filePath !== 'string'
      || !token.filePath.trim()
      || typeof token.expectedSha256 !== 'string'
      || !token.expectedSha256.trim()
      || typeof token.expectedByteSize !== 'number'
      || !Number.isFinite(token.expectedByteSize)
      || token.expectedByteSize < 0
    ) {
      return {
        ok: false,
        message: '导出图片撤销令牌无效或不完整，已拒绝删除',
      };
    }

    const userDataDir = options?.userDataDir ?? deps.getUserDataDir?.();
    const force = options?.force === true;

    const registeredEntry = getById(token.artifactId);
    if (!registeredEntry) {
      return {
        ok: false,
        message: '导出记录已过期或无法核验，已拒绝删除',
      };
    }
    const tokenCompare = normalizePathForCompare(token.filePath, platform);
    const entryCompare = normalizePathForCompare(registeredEntry.filePath, platform);
    if (tokenCompare !== entryCompare) {
      return {
        ok: false,
        message: '撤销目标路径与导出登记记录不匹配，已拒绝删除',
      };
    }

    // 第一阶段：严格执行不可绕过的路径、扩展名、非符号链接与敏感目录检查（force 亦不得跳过）
    const structuralCheck = await verifyArtifactFileOnDisk({
      filePath: token.filePath,
      userDataDir,
      platform,
      verifyHash: false,
    });
    if (!structuralCheck.ok) {
      if (structuralCheck.errorCode === 'FILE_MISSING') {
        await removeById(token.artifactId);
      }
      return {
        ok: false,
        message: structuralCheck.errorMessage,
      };
    }

    // 第二阶段：SHA-256 与字节大小指纹校验（仅在不匹配且用户显式 force 时允许继续）
    const hashCheck = await verifyArtifactFileOnDisk({
      filePath: structuralCheck.filePath,
      userDataDir,
      platform,
      expectedSha256: token.expectedSha256,
      expectedByteSize: token.expectedByteSize,
      verifyHash: true,
    });
    if (!hashCheck.ok) {
      if (hashCheck.conflict && !force) {
        return {
          ok: false,
          conflict: true,
          conflictMessage: '该导出图片在生成后已被修改，已暂停撤销删除；如确认删除请再次强制撤销。',
          message: hashCheck.errorMessage,
        };
      }
      if (!hashCheck.conflict) {
        return {
          ok: false,
          message: hashCheck.errorMessage,
        };
      }
    }

    try {
      await fs.promises.unlink(structuralCheck.filePath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') {
        await removeById(token.artifactId);
        return {
          ok: false,
          message: '导出图片文件已不存在或已被移动',
        };
      }
      return {
        ok: false,
        message: '删除导出图片文件失败，请检查文件是否正被其他程序占用',
      };
    }

    await removeById(token.artifactId);
    return {
      ok: true,
      message: '已撤销并删除本次导出的总结图片',
      deletedPath: structuralCheck.filePath,
    };
  };

  return {
    register,
    getById,
    removeById,
    remove: removeById,
    verifyFileMatchesArtifact,
    resolveVerifiedPath,
    safeDeleteByUndoToken,
  };
};
