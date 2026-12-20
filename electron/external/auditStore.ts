import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  BatchUndoRecord,
  ExternalAuditEntry,
} from '../../src/shared/externalAgentTypes';
import { atomicWriteFileSafe } from './atomicFile';

export interface ExternalAuditStoreDeps {
  getUserDataDir: () => string;
  maxAuditEntries?: number;
  maxBatches?: number;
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

const cloneValue = <T>(value: T): T => structuredClone(value);

const atomicWriteJson = async (filePath: string, payload: PersistedAuditFile): Promise<void> => {
  await atomicWriteFileSafe(filePath, JSON.stringify(payload, null, 2));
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

  const ensureLoaded = async (): Promise<void> => {
    if (loaded) return;
    const filePath = getAuditFilePath();
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedAuditFile>;
      state = {
        version: 1,
        batches: Array.isArray(parsed.batches) ? parsed.batches : [],
        auditEntries: Array.isArray(parsed.auditEntries) ? parsed.auditEntries : [],
      };
    } catch {
      state = {
        version: 1,
        batches: [],
        auditEntries: [],
      };
    }
    loaded = true;
  };

  const persist = async (): Promise<void> => {
    await atomicWriteJson(getAuditFilePath(), state);
  };

  const recordAuditEntry = async (entry: ExternalAuditEntry): Promise<void> =>
    enqueue(async () => {
      await ensureLoaded();
      state.auditEntries = [cloneValue(entry), ...state.auditEntries].slice(0, maxAuditEntries);
      await persist();
    });

  const listAuditEntries = async (limit = 50): Promise<ExternalAuditEntry[]> =>
    enqueue(async () => {
      await ensureLoaded();
      return cloneValue(state.auditEntries.slice(0, Math.max(0, limit)));
    });

  const upsertBatchRecord = async (record: BatchUndoRecord): Promise<BatchUndoRecord> =>
    enqueue(async () => {
      await ensureLoaded();
      const copy = cloneValue(record);
      const existingIdx = state.batches.findIndex((item) => item.batchId === copy.batchId);
      if (existingIdx >= 0) {
        state.batches[existingIdx] = copy;
      } else {
        state.batches = [copy, ...state.batches].slice(0, maxBatches);
      }
      await persist();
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
      const updated: BatchUndoRecord = {
        ...state.batches[idx]!,
        ...patch,
        status,
      };
      state.batches[idx] = updated;
      await persist();
      return cloneValue(updated);
    });

  const clearAll = (): Promise<void> =>
    enqueue(async () => {
      state = {
        version: 1,
        batches: [],
        auditEntries: [],
      };
      await persist();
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
    getBatchRecord,
    listBatchRecords,
    markBatchStatus,
    clearAll,
    getCachedSnapshot,
  };
};
