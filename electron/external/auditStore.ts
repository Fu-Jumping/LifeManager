import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  BatchUndoRecord,
  ExternalAuditEntry,
} from '../../src/shared/externalAgentTypes';
import { atomicWriteFileSafe } from './atomicFile';
import { redactSensitiveText } from '../safeMainProcessLogging';

export interface ExternalAuditStoreDeps {
  getUserDataDir: () => string;
  maxAuditEntries?: number;
  maxBatches?: number;
  onCorruptRecovered?: (backupPath: string, error: Error) => void;
}

interface PersistedAuditFile {
  version: 1;
  batches: BatchUndoRecord[];
  auditEntries: ExternalAuditEntry[];
}

export interface ExternalAuditStore {
  getAuditFilePath: () => string;
  recordAuditEntry: (entry: ExternalAuditEntry) => Promise<void>;
  listAuditEntries: (limit?: number) => Promise<ExternalAuditEntry[]>;
  upsertBatchRecord: (record: BatchUndoRecord) => Promise<BatchUndoRecord>;
  updateBatchRecord?: (
    batchId: string,
    updater: (current: BatchUndoRecord | null) => BatchUndoRecord | null,
  ) => Promise<BatchUndoRecord | null>;
  getBatchRecord: (batchId: string) => Promise<BatchUndoRecord | null>;
  listBatchRecords: (limit?: number) => Promise<BatchUndoRecord[]>;
  markBatchStatus: (
    batchId: string,
    status: BatchUndoRecord['status'],
    patch?: Partial<BatchUndoRecord>,
  ) => Promise<BatchUndoRecord | null>;
  clearAll: () => Promise<void>;
  getCachedSnapshot: () => {
    batches: BatchUndoRecord[];
    auditEntries: ExternalAuditEntry[];
  };
}

const AUDIT_FILE_NAME = 'bridge-audit.json';
const DEFAULT_MAX_AUDIT_ENTRIES = 500;
const DEFAULT_MAX_BATCHES = 100;
const RETRYABLE_FS_CODES = new Set(['EBUSY', 'EACCES', 'EPERM', 'EMFILE', 'ENFILE']);
const READ_RETRY_DELAYS_MS = [25, 50, 100] as const;

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const formatCorruptTimestamp = (date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const resolveCorruptBackupPath = async (filePath: string): Promise<string> => {
  const base = `${filePath}.corrupt-${formatCorruptTimestamp()}`;
  try {
    await fs.access(base);
  } catch {
    return base;
  }
  for (let i = 1; i <= 100; i += 1) {
    const candidate = `${base}-${i}`;
    try {
      await fs.access(candidate);
    } catch {
      return candidate;
    }
  }
  return `${base}-${Date.now()}`;
};

const readFileWithRetry = async (filePath: string): Promise<string> => {
  for (let attempt = 0; attempt <= READ_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await fs.readFile(filePath, 'utf-8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code ?? '';
      if (code === 'ENOENT') {
        throw error;
      }
      if (attempt < READ_RETRY_DELAYS_MS.length && RETRYABLE_FS_CODES.has(code)) {
        await sleepMs(READ_RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      throw error;
    }
  }
  throw new Error('Unexpected audit read retry exhaustion');
};

const cloneValue = <T>(value: T): T => structuredClone(value);

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const isValidBatchRecord = (value: unknown): value is BatchUndoRecord =>
  isPlainRecord(value)
  && typeof value.batchId === 'string'
  && value.batchId.trim().length > 0
  && typeof value.status === 'string'
  && typeof value.hasFullSnapshot === 'boolean'
  && Array.isArray(value.entries)
  && isStringArray(value.affectedCollections)
  && isStringArray(value.affectedPaths);

const isValidAuditEntry = (value: unknown): value is ExternalAuditEntry =>
  isPlainRecord(value)
  && typeof value.id === 'string'
  && value.id.trim().length > 0
  && typeof value.toolName === 'string';

const sanitizeAuditEntry = (entry: ExternalAuditEntry): ExternalAuditEntry => {
  const copy = cloneValue(entry);
  if (typeof copy.summary === 'string') {
    copy.summary = redactSensitiveText(copy.summary);
  }
  return copy;
};

const sanitizeBatchRecord = (record: BatchUndoRecord): BatchUndoRecord => {
  const copy = cloneValue(record);
  if (typeof copy.summary === 'string') {
    copy.summary = redactSensitiveText(copy.summary);
  }
  if (Array.isArray(copy.entries)) {
    copy.entries = copy.entries.map((entry) =>
      entry && typeof entry === 'object' && typeof entry.summary === 'string'
        ? { ...entry, summary: redactSensitiveText(entry.summary) }
        : entry,
    );
  }
  return copy;
};

const atomicWriteJson = async (filePath: string, payload: PersistedAuditFile): Promise<void> => {
  await atomicWriteFileSafe(filePath, JSON.stringify(payload), { mode: 0o600 });
};

export const createExternalAuditStore = (
  deps: ExternalAuditStoreDeps,
): ExternalAuditStore => {
  const maxAuditEntries = Math.max(10, deps.maxAuditEntries ?? DEFAULT_MAX_AUDIT_ENTRIES);
  const maxBatches = Math.max(10, deps.maxBatches ?? DEFAULT_MAX_BATCHES);

  let loaded = false;
  let state: PersistedAuditFile = {
    version: 1,
    batches: [],
    auditEntries: [],
  };
  let serialQueue: Promise<unknown> = Promise.resolve();

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = serialQueue.then(task, task);
    serialQueue = run.catch(() => undefined);
    return run;
  };

  const getAuditFilePath = (): string =>
    path.join(path.resolve(deps.getUserDataDir()), AUDIT_FILE_NAME);

  const persist = async (nextState: PersistedAuditFile): Promise<void> => {
    await atomicWriteJson(getAuditFilePath(), nextState);
  };

  const ensureLoaded = async (): Promise<void> => {
    if (loaded) return;
    const filePath = getAuditFilePath();
    let raw: string;
    try {
      raw = await readFileWithRetry(filePath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code ?? '';
      if (code === 'ENOENT') {
        state = {
          version: 1,
          batches: [],
          auditEntries: [],
        };
        loaded = true;
        return;
      }
      throw error;
    }

    const recoverCorrupt = async (cause: unknown): Promise<void> => {
      const errObj = cause instanceof Error ? cause : new Error(String(cause));
      const backupPath = await resolveCorruptBackupPath(filePath);
      try {
        await fs.rename(filePath, backupPath);
      } catch (renameErr) {
        if ((renameErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          try {
            await fs.copyFile(filePath, backupPath);
          } catch (copyErr) {
            const renameMsg = renameErr instanceof Error ? renameErr.message : String(renameErr);
            const copyMsg = copyErr instanceof Error ? copyErr.message : String(copyErr);
            throw new Error(
              `无法备份损坏的审计文件（rename 失败：${renameMsg}；copyFile 失败：${copyMsg}），已中止清理以保护原文件`,
              { cause: copyErr },
            );
          }
          await fs.unlink(filePath).catch(() => undefined);
        }
      }
      const cleanState: PersistedAuditFile = {
        version: 1,
        batches: [],
        auditEntries: [],
      };
      await persist(cleanState);
      state = cleanState;
      loaded = true;
      console.error(`[ExternalAuditStore] Recovered corrupted audit file to ${backupPath}:`, errObj);
      deps.onCorruptRecovered?.(backupPath, errObj);
    };

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (parseErr) {
      await recoverCorrupt(parseErr);
      return;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      await recoverCorrupt(new Error('Invalid bridge-audit.json payload shape'));
      return;
    }

    const record = parsed as Partial<PersistedAuditFile>;
    if (record.version !== 1) {
      await recoverCorrupt(new Error('Unsupported bridge-audit.json version'));
      return;
    }
    const hasValidBatchesField =
      record.batches === undefined || Array.isArray(record.batches);
    const hasValidAuditEntriesField =
      record.auditEntries === undefined || Array.isArray(record.auditEntries);
    if (!hasValidBatchesField || !hasValidAuditEntriesField) {
      await recoverCorrupt(new Error('Invalid bridge-audit.json array fields'));
      return;
    }
    const rawBatches = record.batches ?? [];
    const rawAuditEntries = record.auditEntries ?? [];
    if (rawBatches.some((item) => !isValidBatchRecord(item))) {
      await recoverCorrupt(new Error('Invalid bridge-audit.json batch entry shape'));
      return;
    }
    if (rawAuditEntries.some((item) => !isValidAuditEntry(item))) {
      await recoverCorrupt(new Error('Invalid bridge-audit.json audit entry shape'));
      return;
    }
    state = {
      version: 1,
      batches: rawBatches,
      auditEntries: rawAuditEntries,
    };
    loaded = true;
  };

  const recordAuditEntry = async (entry: ExternalAuditEntry): Promise<void> =>
    enqueue(async () => {
      await ensureLoaded();
      const sanitized = sanitizeAuditEntry(entry);
      const nextState: PersistedAuditFile = {
        ...state,
        auditEntries: [sanitized, ...state.auditEntries].slice(0, maxAuditEntries),
      };
      await persist(nextState);
      state = nextState;
    });

  const listAuditEntries = async (limit = 50): Promise<ExternalAuditEntry[]> =>
    enqueue(async () => {
      await ensureLoaded();
      return cloneValue(state.auditEntries.slice(0, Math.max(0, limit)));
    });

  const upsertBatchRecord = async (record: BatchUndoRecord): Promise<BatchUndoRecord> =>
    enqueue(async () => {
      await ensureLoaded();
      const copy = sanitizeBatchRecord(record);
      const existingIdx = state.batches.findIndex((item) => item.batchId === copy.batchId);
      const nextBatches =
        existingIdx >= 0
          ? state.batches.map((item, idx) => (idx === existingIdx ? copy : item))
          : [copy, ...state.batches].slice(0, maxBatches);
      const nextState: PersistedAuditFile = {
        ...state,
        batches: nextBatches,
      };
      await persist(nextState);
      state = nextState;
      return cloneValue(copy);
    });

  const updateBatchRecord = async (
    batchId: string,
    updater: (current: BatchUndoRecord | null) => BatchUndoRecord | null,
  ): Promise<BatchUndoRecord | null> =>
    enqueue(async () => {
      await ensureLoaded();
      const idx = state.batches.findIndex((item) => item.batchId === batchId);
      const current = idx >= 0 ? cloneValue(state.batches[idx]!) : null;
      const next = updater(current);
      if (next === null) return null;
      if (next === current) return current ? cloneValue(current) : null;
      const copy = sanitizeBatchRecord(next);
      const nextBatches =
        idx >= 0
          ? state.batches.map((item, i) => (i === idx ? copy : item))
          : [copy, ...state.batches].slice(0, maxBatches);
      const nextState: PersistedAuditFile = {
        ...state,
        batches: nextBatches,
      };
      await persist(nextState);
      state = nextState;
      return cloneValue(copy);
    });

  const getBatchRecord = async (batchId: string): Promise<BatchUndoRecord | null> =>
    enqueue(async () => {
      await ensureLoaded();
      const found = state.batches.find((item) => item.batchId === batchId);
      return found ? cloneValue(found) : null;
    });

  const listBatchRecords = async (limit = 50): Promise<BatchUndoRecord[]> =>
    enqueue(async () => {
      await ensureLoaded();
      return cloneValue(state.batches.slice(0, Math.max(0, limit)));
    });

  const markBatchStatus = async (
    batchId: string,
    status: BatchUndoRecord['status'],
    patch?: Partial<BatchUndoRecord>,
  ): Promise<BatchUndoRecord | null> =>
    enqueue(async () => {
      await ensureLoaded();
      const idx = state.batches.findIndex((item) => item.batchId === batchId);
      if (idx < 0) return null;
      const updated = sanitizeBatchRecord({
        ...state.batches[idx]!,
        ...patch,
        status,
      });
      const nextBatches = state.batches.map((item, i) => (i === idx ? updated : item));
      const nextState: PersistedAuditFile = {
        ...state,
        batches: nextBatches,
      };
      await persist(nextState);
      state = nextState;
      return cloneValue(updated);
    });

  const clearAll = (): Promise<void> =>
    enqueue(async () => {
      const nextState: PersistedAuditFile = {
        version: 1,
        batches: [],
        auditEntries: [],
      };
      await persist(nextState);
      state = nextState;
      loaded = true;
    });

  const getCachedSnapshot = () => ({
    batches: cloneValue(state.batches),
    auditEntries: cloneValue(state.auditEntries),
  });

  return {
    getAuditFilePath,
    recordAuditEntry,
    listAuditEntries,
    upsertBatchRecord,
    updateBatchRecord,
    getBatchRecord,
    listBatchRecords,
    markBatchStatus,
    clearAll,
    getCachedSnapshot,
  };
};
