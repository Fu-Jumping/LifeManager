import path from 'node:path';
import type Database from 'better-sqlite3';
import type {
  BatchMutationEntry,
  BatchUndoRecord,
  BridgeScope,
  ExternalClientId,
  ExternalRiskLevel,
  FocusDeferralItem,
} from '../../src/shared/externalAgentTypes';
import type { DBData } from '../../src/types';
import { executeAgentUndoToken } from '../ai/tools/agentUndo';
import {
  createAgentMemoryRepository,
  type AgentMemoryRepository,
} from '../storage/agentMemoryRepository';
import type { FtsIndexRepository } from '../storage/ftsIndexRepository';
import type { PreOpSnapshotResult } from './bridgeContract';
import type { ExternalAuditStore } from './auditStore';
import {
  createFtsRepoResolver,
  type ExternalSnapshotService,
  type RestoreSnapshotOptions,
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
  conflict?: boolean;
  preservedDeferredFocusItems?: FocusDeferralItem[];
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
  getMemoryRepo?: () => AgentMemoryRepository | null;
  memoryRepo?: AgentMemoryRepository | null;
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
    options?: {
      summary?: string;
      committedAt?: string;
      flushedDeferredFocusItems?: FocusDeferralItem[];
    },
  ) => Promise<BatchOperationOutcome>;
  undoBatch: (
    batchId: string,
    options?: RestoreSnapshotOptions,
  ) => Promise<BatchOperationOutcome>;
  rollbackBatch: (batchId: string) => Promise<BatchOperationOutcome>;
  getBatch: (batchId: string) => Promise<BatchUndoRecord | null>;
  listBatches: (limit?: number) => Promise<BatchUndoRecord[]>;
}

const parseUndoTokenDomain = (rawToken: string): string | null => {
  try {
    const parsed = JSON.parse(rawToken) as unknown;
    if (
      parsed
      && typeof parsed === 'object'
      && !Array.isArray(parsed)
      && typeof (parsed as Record<string, unknown>).kind === 'string'
      && typeof (parsed as Record<string, unknown>).domain === 'string'
    ) {
      return (parsed as Record<string, unknown>).domain as string;
    }
    return null;
  } catch {
    return null;
  }
};

const createMemoryRepoResolver = (
  deps: Pick<BatchUndoManagerDeps, 'getMemoryRepo' | 'memoryRepo' | 'getSqliteDatabase'>,
): (() => AgentMemoryRepository | null) => {
  const initialSqliteDb = deps.memoryRepo ? (deps.getSqliteDatabase?.() ?? null) : null;
  let cachedSqliteDb: Database.Database | null = null;
  let cachedMemoryRepo: AgentMemoryRepository | null = null;

  return () => {
    if (deps.getMemoryRepo) {
      return deps.getMemoryRepo();
    }

    if (deps.getSqliteDatabase) {
      const liveSqlite = deps.getSqliteDatabase() ?? null;
      if (!liveSqlite || !liveSqlite.open) {
        cachedSqliteDb = null;
        cachedMemoryRepo = null;
        return null;
      }

      if (deps.memoryRepo && liveSqlite === initialSqliteDb) {
        return deps.memoryRepo;
      }

      if (cachedSqliteDb !== liveSqlite || !cachedMemoryRepo) {
        cachedSqliteDb = liveSqlite;
        cachedMemoryRepo = createAgentMemoryRepository(liveSqlite);
      }
      return cachedMemoryRepo;
    }

    return deps.memoryRepo ?? null;
  };
};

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

const computeBatchUndoAvailable = (
  hasFullSnapshot: boolean,
  entries: readonly BatchMutationEntry[],
): boolean =>
  hasFullSnapshot || (entries.length > 0 && entries.every((entry) => Boolean(entry.undoToken)));

export const createBatchUndoManager = (
  deps: BatchUndoManagerDeps,
): BatchUndoManager => {
  const now = deps.now ?? (() => new Date().toISOString());
  const resolveFtsRepo = createFtsRepoResolver(deps);
  const resolveMemoryRepo = createMemoryRepoResolver(deps);

  const reconcileBatchSnapshotState = async (
    record: BatchUndoRecord,
  ): Promise<BatchUndoRecord> => {
    if (
      !deps.snapshotService
      || !record.hasFullSnapshot
      || record.status === 'undone'
      || record.status === 'rolled_back'
    ) {
      return record;
    }
    const snapshotExists = await deps.snapshotService.hasSnapshot(record.batchId);
    if (snapshotExists) {
      return record;
    }
    const nextUndoAvailable = computeBatchUndoAvailable(false, record.entries);
    return deps.auditStore.upsertBatchRecord({
      ...record,
      hasFullSnapshot: false,
      undoAvailable: nextUndoAvailable,
    });
  };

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
    const undoAvailable = computeBatchUndoAvailable(record.hasFullSnapshot, nextEntries);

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
    options?: {
      summary?: string;
      committedAt?: string;
      flushedDeferredFocusItems?: FocusDeferralItem[];
    },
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

    if (deps.snapshotService?.recordPostBatchWatermark) {
      if (options?.flushedDeferredFocusItems && options.flushedDeferredFocusItems.length > 0) {
        await deps.snapshotService.recordPostBatchWatermark(batchId, {
          flushedDeferredFocusItems: options.flushedDeferredFocusItems,
        });
      } else {
        await deps.snapshotService.recordPostBatchWatermark(batchId);
      }
    }

    const committedAt = options?.committedAt ?? now();
    const undoAvailable = computeBatchUndoAvailable(record.hasFullSnapshot, record.entries);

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
    options?: RestoreSnapshotOptions,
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

    let preservedDeferredFocusItems: FocusDeferralItem[] | undefined;
    if (hasSnapshotFile && deps.snapshotService) {
      const restoreOptions = mode === 'rollback' ? { force: true } : options;
      const restoreRes = restoreOptions
        ? await deps.snapshotService.restoreSnapshot(batchId, restoreOptions)
        : await deps.snapshotService.restoreSnapshot(batchId);
      if (!restoreRes.ok) {
        return {
          ok: false,
          batchId,
          ...(restoreRes.conflict ? { conflict: true } : {}),
          errorCode: restoreRes.errorCode ?? 'SNAPSHOT_RESTORE_FAILED',
          errorMessage: restoreRes.errorMessage ?? '从操作前快照恢复失败',
        };
      }
      if (restoreRes.preservedDeferredFocusItems && restoreRes.preservedDeferredFocusItems.length > 0) {
        preservedDeferredFocusItems = restoreRes.preservedDeferredFocusItems;
      }
    } else if (record.entries.length > 0) {
      const missingTokenEntry = record.entries.find((entry) => !entry.undoToken);
      const entriesWithTokens = [...record.entries]
        .reverse()
        .filter((entry) => Boolean(entry.undoToken));

      if (missingTokenEntry || entriesWithTokens.length === 0) {
        return {
          ok: false,
          batchId,
          errorCode: 'UNDO_UNAVAILABLE',
          errorMessage: missingTokenEntry
            ? `批次 ${batchId} 快照已过期且包含不支持单独令牌撤销的操作（${missingTokenEntry.toolName}），无法自动还原`
            : `批次 ${batchId} 缺少操作前快照或撤销令牌，无法自动还原`,
        };
      }

      const memoryRepo = resolveMemoryRepo();
      const ftsRepo = resolveFtsRepo();

      for (const entry of entriesWithTokens) {
        const domain = parseUndoTokenDomain(entry.undoToken!);
        if (!domain) {
          return {
            ok: false,
            batchId,
            errorCode: 'TOKEN_UNDO_FAILED',
            errorMessage: `批次 ${batchId} 包含格式无效的撤销令牌（${entry.toolName}），无法自动还原`,
          };
        }
        if (domain === 'memoryItems' && !memoryRepo) {
          return {
            ok: false,
            batchId,
            errorCode: 'UNDO_UNAVAILABLE',
            errorMessage: `批次 ${batchId} 包含记忆撤销操作（${entry.toolName}），但记忆仓库当前不可用`,
          };
        }
        if (domain === 'notes' && !deps.getNotesRoot) {
          return {
            ok: false,
            batchId,
            errorCode: 'UNDO_UNAVAILABLE',
            errorMessage: `批次 ${batchId} 包含笔记撤销操作（${entry.toolName}），但笔记根目录当前不可用`,
          };
        }
        if (domain !== 'memoryItems' && domain !== 'notes' && !deps.mutateDB) {
          return {
            ok: false,
            batchId,
            errorCode: 'UNDO_UNAVAILABLE',
            errorMessage: `批次 ${batchId} 包含数据库撤销操作（${entry.toolName}），但数据库写入器当前不可用`,
          };
        }
      }

      const safeMutateDB: NonNullable<BatchUndoManagerDeps['mutateDB']> =
        deps.mutateDB
        ?? (async () => {
          throw new Error('数据库写入器当前不可用，无法执行撤销');
        });

      const effectiveForce = mode === 'rollback' ? true : (options?.force ?? true);
      const dbEntries = entriesWithTokens.filter((entry) => {
        const domain = parseUndoTokenDomain(entry.undoToken!);
        return domain !== 'memoryItems' && domain !== 'notes';
      });
      const nonDbEntries = entriesWithTokens.filter((entry) => {
        const domain = parseUndoTokenDomain(entry.undoToken!);
        return domain === 'memoryItems' || domain === 'notes';
      });

      let anyDbCommitted = false;
      try {
        // 先将所有 DB 域撤销在内存副本上原子预演并校验指纹，全部通过后再经单次 mutateDB 原子落盘，避免半撤销污染。
        if (dbEntries.length > 0 && deps.getDBData && deps.mutateDB) {
          const stagedDraft = structuredClone(deps.getDBData());
          const stagedChangedKeys = new Set<keyof DBData>();
          const stagedMutateDB: NonNullable<BatchUndoManagerDeps['mutateDB']> = async (mutator) => {
            const { changedKeys, result } = mutator(stagedDraft);
            for (const key of changedKeys) {
              stagedChangedKeys.add(key);
            }
            return result;
          };

          for (const entry of dbEntries) {
            const undoRes = await executeAgentUndoToken(
              {
                undoToken: entry.undoToken!,
                summary: entry.summary,
                force: effectiveForce,
              },
              {
                mutateDB: stagedMutateDB,
                memoryRepo,
                getNotesRoot: deps.getNotesRoot,
                ftsRepo,
                now,
              },
            );
            if (!undoRes.ok) {
              return {
                ok: false,
                batchId,
                ...(undoRes.conflict ? { conflict: true } : {}),
                errorCode: undoRes.conflict ? 'POST_BATCH_CONFLICT' : 'TOKEN_UNDO_FAILED',
                errorMessage: undoRes.message,
              };
            }
          }

          if (stagedChangedKeys.size > 0) {
            const changedKeyList = Array.from(stagedChangedKeys);
            await deps.mutateDB((draft) => {
              for (const key of changedKeyList) {
                (draft as unknown as Record<string, unknown>)[key] = (
                  stagedDraft as unknown as Record<string, unknown>
                )[key];
              }
              return { changedKeys: changedKeyList, result: undefined };
            });
            anyDbCommitted = true;
          }
        } else {
          for (const entry of dbEntries) {
            const undoRes = await executeAgentUndoToken(
              {
                undoToken: entry.undoToken!,
                summary: entry.summary,
                force: effectiveForce,
              },
              {
                mutateDB: safeMutateDB,
                memoryRepo,
                getNotesRoot: deps.getNotesRoot,
                ftsRepo,
                now,
              },
            );
            if (!undoRes.ok) {
              return {
                ok: false,
                batchId,
                ...(undoRes.conflict ? { conflict: true } : {}),
                errorCode: undoRes.conflict ? 'POST_BATCH_CONFLICT' : 'TOKEN_UNDO_FAILED',
                errorMessage: undoRes.message,
              };
            }
            anyDbCommitted = true;
          }
        }

        for (const entry of nonDbEntries) {
          const undoRes = await executeAgentUndoToken(
            {
              undoToken: entry.undoToken!,
              summary: entry.summary,
              force: effectiveForce,
            },
            {
              mutateDB: safeMutateDB,
              memoryRepo,
              getNotesRoot: deps.getNotesRoot,
              ftsRepo,
              now,
            },
          );
          if (!undoRes.ok) {
            return {
              ok: false,
              batchId,
              ...(undoRes.conflict ? { conflict: true } : {}),
              errorCode: undoRes.conflict ? 'POST_BATCH_CONFLICT' : 'TOKEN_UNDO_FAILED',
              errorMessage: undoRes.message,
            };
          }
        }
      } finally {
        const dbData = anyDbCommitted ? deps.getDBData?.() : undefined;
        if (dbData) {
          if (deps.getJournalRoot && deps.reconcileJournalMirror) {
            const journalRoot = path.resolve(await deps.getJournalRoot());
            await deps.reconcileJournalMirror(journalRoot, dbData.journals ?? {}).catch(() => {});
          }
          try {
            resolveFtsRepo()?.syncRecordsFromSnapshot(dbData);
          } catch {
            // Keep original error if any
          }
        }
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
      ...(preservedDeferredFocusItems && preservedDeferredFocusItems.length > 0
        ? { preservedDeferredFocusItems }
        : {}),
    };
  };

  const undoBatch = (batchId: string, options?: RestoreSnapshotOptions) =>
    revertBatch(batchId, 'undo', options);
  const rollbackBatch = (batchId: string) => revertBatch(batchId, 'rollback');

  const getBatch = async (batchId: string): Promise<BatchUndoRecord | null> => {
    const record = await deps.auditStore.getBatchRecord(batchId);
    if (!record) return null;
    return reconcileBatchSnapshotState(record);
  };
  const listBatches = async (limit?: number): Promise<BatchUndoRecord[]> => {
    const records = await deps.auditStore.listBatchRecords(limit);
    const reconciled: BatchUndoRecord[] = [];
    for (const record of records) {
      reconciled.push(await reconcileBatchSnapshotState(record));
    }
    return reconciled;
  };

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
