import path from 'node:path';
import type Database from 'better-sqlite3';
import type {
  BatchMutationEntry,
  BatchUndoRecord,
  BridgeScope,
  ExternalClientId,
  ExternalRiskLevel,
} from '../../src/shared/externalAgentTypes';
import type { DBData } from '../../src/types';
import { applyAgentUndoTokenToDraft } from '../ai/tools/agentUndo';
import type { FtsIndexRepository } from '../storage/ftsIndexRepository';
import type { PreOpSnapshotResult } from './bridgeContract';
import type { ExternalAuditStore } from './auditStore';
import {
  createFtsRepoResolver,
  type ExternalSnapshotService,
} from './snapshotService';

export interface BeginBatchInput {
  batchId: string;
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  summary: string;
  startedAt?: string;
  snapshotResult?: PreOpSnapshotResult | null;
}

export interface RecordBatchMutationInput {
  toolName: string;
  riskLevel: ExternalRiskLevel;
  summary: string;
  undoToken?: string;
  mutatedCollections?: readonly string[];
  affectedPaths?: readonly string[];
  executedAt?: string;
}

export interface BatchOperationOutcome {
  ok: boolean;
  batchId: string;
  record?: BatchUndoRecord;
  errorCode?: string;
  errorMessage?: string;
}

export interface BatchUndoManagerDeps {
  auditStore: ExternalAuditStore;
  snapshotService?: ExternalSnapshotService;
  mutateDB?: <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ) => Promise<T>;
  getDBData?: () => DBData;
  getNotesRoot?: () => Promise<string> | string;
  getJournalRoot?: () => Promise<string> | string;
  reconcileJournalMirror?: (
    root: string,
    journals: DBData['journals'],
  ) => Promise<unknown>;
  getSqliteDatabase?: () => Database.Database | null;
  getFtsRepo?: () => FtsIndexRepository | null;
  ftsRepo?: FtsIndexRepository | null;
  now?: () => string;
  onRestored?: (info: { batchId: string; mode: 'undo' | 'rollback' }) => Promise<void> | void;
}

export interface BatchUndoManager {
  beginBatch: (input: BeginBatchInput) => Promise<BatchOperationOutcome>;
  recordMutation: (
    batchId: string,
    entry: RecordBatchMutationInput,
  ) => Promise<BatchOperationOutcome>;
  commitBatch: (
    batchId: string,
    options?: { summary?: string; committedAt?: string },
  ) => Promise<BatchOperationOutcome>;
  undoBatch: (batchId: string) => Promise<BatchOperationOutcome>;
  rollbackBatch: (batchId: string) => Promise<BatchOperationOutcome>;
  getBatch: (batchId: string) => Promise<BatchUndoRecord | null>;
  listBatches: (limit?: number) => Promise<BatchUndoRecord[]>;
}

const mergeUniqueStrings = (
  existing: readonly string[],
  additions?: readonly string[],
): string[] => {
  if (!additions || additions.length === 0) {
    return [...existing];
  }
  const set = new Set(existing);
  for (const item of additions) {
    const trimmed = item.trim();
    if (trimmed) {
      set.add(trimmed);
    }
  }
  return [...set];
};

export const createBatchUndoManager = (
  deps: BatchUndoManagerDeps,
): BatchUndoManager => {
  const now = deps.now ?? (() => new Date().toISOString());
  const resolveFtsRepo = createFtsRepoResolver(deps);

  const beginBatch = async (
    input: BeginBatchInput,
  ): Promise<BatchOperationOutcome> => {
    const existing = await deps.auditStore.getBatchRecord(input.batchId);
    if (existing) {
      return {
        ok: false,
        batchId: input.batchId,
        errorCode: 'BATCH_ALREADY_EXISTS',
        errorMessage: `批次 ${input.batchId} 已存在`,
      };
    }

    const startedAt = input.startedAt ?? now();
    let snapshotResult: PreOpSnapshotResult | null = input.snapshotResult ?? null;
    if (!snapshotResult && deps.snapshotService) {
      snapshotResult = await deps.snapshotService.captureSnapshot({
        batchId: input.batchId,
        clientId: input.clientId,
        capturedAt: startedAt,
      });
    }

    const hasFullSnapshot = Boolean(snapshotResult?.hasFullSnapshot);
    const record: BatchUndoRecord = {
      batchId: input.batchId,
      clientId: input.clientId,
      scope: input.scope,
      status: 'open',
      startedAt,
      committedAt: null,
      undoneAt: null,
      summary: input.summary,
      snapshotDir: snapshotResult?.snapshotDir ?? null,
      hasFullSnapshot,
      entries: [],
      affectedCollections: [],
      affectedPaths: [],
      undoAvailable: hasFullSnapshot,
    };

    const saved = await deps.auditStore.upsertBatchRecord(record);
    return {
      ok: true,
      batchId: input.batchId,
      record: saved,
    };
  };

  const recordMutation = async (
    batchId: string,
    input: RecordBatchMutationInput,
  ): Promise<BatchOperationOutcome> => {
    const record = await deps.auditStore.getBatchRecord(batchId);
    if (!record) {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_FOUND',
        errorMessage: `未找到批次 ${batchId}`,
      };
    }
    if (record.status !== 'open') {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_OPEN',
        errorMessage: `批次 ${batchId} 当前状态为 ${record.status}，无法继续登记变更`,
      };
    }

    const nextEntry: BatchMutationEntry = {
      seq: record.entries.length + 1,
      toolName: input.toolName,
      riskLevel: input.riskLevel,
      summary: input.summary,
      ...(input.undoToken ? { undoToken: input.undoToken } : {}),
      ...(input.mutatedCollections
        ? { mutatedCollections: [...input.mutatedCollections] }
        : {}),
      ...(input.affectedPaths ? { affectedPaths: [...input.affectedPaths] } : {}),
      executedAt: input.executedAt ?? now(),
    };

    const nextEntries = [...record.entries, nextEntry];
    const nextCollections = mergeUniqueStrings(
      record.affectedCollections,
      input.mutatedCollections,
    );
    const nextPaths = mergeUniqueStrings(record.affectedPaths, input.affectedPaths);
    const undoAvailable =
      record.hasFullSnapshot || nextEntries.some((entry) => Boolean(entry.undoToken));

    const updated = await deps.auditStore.upsertBatchRecord({
      ...record,
      entries: nextEntries,
      affectedCollections: nextCollections,
      affectedPaths: nextPaths,
      undoAvailable,
    });

    return {
      ok: true,
      batchId,
      record: updated,
    };
  };

  const commitBatch = async (
    batchId: string,
    options?: { summary?: string; committedAt?: string },
  ): Promise<BatchOperationOutcome> => {
    const record = await deps.auditStore.getBatchRecord(batchId);
    if (!record) {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_FOUND',
        errorMessage: `未找到批次 ${batchId}`,
      };
    }
    if (record.status !== 'open') {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_OPEN',
        errorMessage: `批次 ${batchId} 状态为 ${record.status}，无法提交`,
      };
    }

    const committedAt = options?.committedAt ?? now();
    const undoAvailable =
      record.hasFullSnapshot || record.entries.some((entry) => Boolean(entry.undoToken));

    const updated = await deps.auditStore.markBatchStatus(batchId, 'committed', {
      committedAt,
      summary: options?.summary ?? record.summary,
      undoAvailable,
    });

    return {
      ok: true,
      batchId,
      record: updated ?? undefined,
    };
  };

  const revertBatch = async (
    batchId: string,
    mode: 'undo' | 'rollback',
  ): Promise<BatchOperationOutcome> => {
    const record = await deps.auditStore.getBatchRecord(batchId);
    if (!record) {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_FOUND',
        errorMessage: `未找到可撤销的批次 ${batchId}`,
      };
    }
    if (record.status === 'undone' || record.status === 'rolled_back') {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_ALREADY_UNDONE',
        errorMessage: `批次 ${batchId} 已经撤销或回滚，不能重复执行`,
      };
    }

    const hasSnapshotFile =
      deps.snapshotService ? await deps.snapshotService.hasSnapshot(batchId) : false;

    if (hasSnapshotFile && deps.snapshotService) {
      const restoreRes = await deps.snapshotService.restoreSnapshot(batchId);
      if (!restoreRes.ok) {
        return {
          ok: false,
          batchId,
          errorCode: 'SNAPSHOT_RESTORE_FAILED',
          errorMessage: restoreRes.errorMessage ?? '从操作前快照恢复失败',
        };
      }
    } else if (record.entries.length > 0) {
      const missingTokenEntry = record.entries.find((entry) => !entry.undoToken);
      const entriesWithTokens = [...record.entries]
        .reverse()
        .filter((entry) => Boolean(entry.undoToken));

      if (missingTokenEntry || entriesWithTokens.length === 0 || !deps.mutateDB) {
        return {
          ok: false,
          batchId,
          errorCode: 'UNDO_UNAVAILABLE',
          errorMessage: missingTokenEntry
            ? `批次 ${batchId} 快照已过期且包含不支持单独令牌撤销的操作（${missingTokenEntry.toolName}），无法自动还原`
            : `批次 ${batchId} 缺少操作前快照或撤销令牌，无法自动还原`,
        };
      }

      const txResult = await deps.mutateDB((draft) => {
        const baseline = structuredClone(draft);
        const aggregatedChanged = new Set<keyof import('../../src/types').DBData>();
        for (const entry of entriesWithTokens) {
          const applyRes = applyAgentUndoTokenToDraft(draft, entry.undoToken!, now(), undefined, {
            force: true,
          });
          if (!applyRes.ok) {
            for (const key of Object.keys(draft) as Array<keyof import('../../src/types').DBData>) {
              delete draft[key];
            }
            Object.assign(draft, baseline);
            return {
              changedKeys: [],
              result: { ok: false as const, message: applyRes.message },
            };
          }
          for (const key of applyRes.changedKeys) {
            aggregatedChanged.add(key);
          }
        }
        return {
          changedKeys: [...aggregatedChanged],
          result: { ok: true as const },
        };
      });
      if (!txResult.ok) {
        return {
          ok: false,
          batchId,
          errorCode: 'TOKEN_UNDO_FAILED',
          errorMessage: txResult.message,
        };
      }

      const dbData = deps.getDBData?.();
      if (dbData) {
        if (deps.getJournalRoot && deps.reconcileJournalMirror) {
          const journalRoot = path.resolve(await deps.getJournalRoot());
          await deps.reconcileJournalMirror(journalRoot, dbData.journals ?? {});
        }
        resolveFtsRepo()?.syncRecordsFromSnapshot(dbData);
      }
    }

    const nextStatus: BatchUndoRecord['status'] =
      mode === 'rollback' ? 'rolled_back' : 'undone';
    const updated = await deps.auditStore.markBatchStatus(batchId, nextStatus, {
      undoneAt: now(),
      undoAvailable: false,
    });

    await deps.onRestored?.({ batchId, mode });

    return {
      ok: true,
      batchId,
      record: updated ?? undefined,
    };
  };

  const undoBatch = (batchId: string) => revertBatch(batchId, 'undo');
  const rollbackBatch = (batchId: string) => revertBatch(batchId, 'rollback');

  const getBatch = (batchId: string) => deps.auditStore.getBatchRecord(batchId);
  const listBatches = (limit?: number) => deps.auditStore.listBatchRecords(limit);

  return {
    beginBatch,
    recordMutation,
    commitBatch,
    undoBatch,
    rollbackBatch,
    getBatch,
    listBatches,
  };
};
