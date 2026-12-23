import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import type { DBData } from '../../../src/types';
import type { AgentExpectedVersion } from '../../../src/types/aiAgent';
import { resolvePathInRoot } from '../../shared/notesFsCore';
import type { AgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { computeMemoryItemFingerprint } from '../tools/agentUndo';
import { captureExpectedVersions, verifyExpectedVersions } from '../tools/hitlGate';
import type { VerifyExpectedVersionsResult } from '../agent/runPreflight';

export interface OccVersionServiceDeps {
  getSnapshot: () => DBData;
  resolveNotesRoot: () => Promise<string>;
  getMemoryRepo: () => AgentMemoryRepository | null;
}

export interface OccVersionService {
  readNoteContentHash: (notePath: string) => Promise<string | null>;
  readMemoryVersion: (
    memoryId: string,
  ) => { updatedAt: string | null; contentHash: string | null } | null;
  verifyForResume: (
    expectedVersions: AgentExpectedVersion[],
  ) => Promise<VerifyExpectedVersionsResult>;
  refreshForPending: (
    expectedVersions: readonly AgentExpectedVersion[],
  ) => Promise<AgentExpectedVersion[]>;
}

/**
 * 统一跨资源乐观锁（OCC）服务：
 * 同时覆盖主数据库 `DBData`、笔记文件系统（SHA-256 内容哈希）与长期记忆 SQLite `memory_items`
 * （`lastConfirmedAt` + 结构化指纹），保证审批恢复校验与冲突刷新使用同一事实源。
 */
export const createOccVersionService = (deps: OccVersionServiceDeps): OccVersionService => {
  const readNoteContentHash = async (notePath: string): Promise<string | null> => {
    try {
      const root = await deps.resolveNotesRoot();
      const safePath = resolvePathInRoot(notePath, root);
      const content = await fs.readFile(safePath, 'utf-8');
      return createHash('sha256').update(content, 'utf8').digest('hex');
    } catch {
      return null;
    }
  };

  const readMemoryVersion = (
    memoryId: string,
  ): { updatedAt: string | null; contentHash: string | null } | null => {
    const repo = deps.getMemoryRepo();
    if (!repo) {
      return null;
    }
    const item = repo.getMemoryItem(memoryId);
    if (!item) {
      return null;
    }
    return {
      updatedAt: item.lastConfirmedAt ?? null,
      contentHash: computeMemoryItemFingerprint(item),
    };
  };

  const verifyForResume = async (
    expectedVersions: AgentExpectedVersion[],
  ): Promise<VerifyExpectedVersionsResult> => {
    const hasMemoryRepo = Boolean(deps.getMemoryRepo());
    const check = await verifyExpectedVersions({
      snapshot: deps.getSnapshot(),
      expectedVersions,
      readNoteContentHash,
      ...(hasMemoryRepo ? { readMemoryVersion } : {}),
    });
    if (check.ok) {
      return { ok: true };
    }
    return {
      ok: false,
      conflicts: check.conflicts.map((conflict) => ({
        collection: conflict.collection,
        entityId: conflict.entityId,
        reason: conflict.reason,
      })),
    };
  };

  const refreshForPending = async (
    expectedVersions: readonly AgentExpectedVersion[],
  ): Promise<AgentExpectedVersion[]> => {
    const snapshot = deps.getSnapshot();
    const refreshed: AgentExpectedVersion[] = [];

    for (const version of expectedVersions) {
      const isNoteTarget = version.collection === 'notes' || typeof version.notePath === 'string';
      if (isNoteTarget) {
        const notePath = version.notePath ?? version.entityId;
        const freshHash = await readNoteContentHash(notePath);
        refreshed.push({
          collection: version.collection,
          entityId: version.entityId,
          ...(version.notePath !== undefined ? { notePath: version.notePath } : {}),
          expectedContentHash: freshHash,
          ...(version.expectedUpdatedAt !== undefined ? { expectedUpdatedAt: freshHash } : {}),
        });
        continue;
      }

      if (version.collection === 'memoryItems') {
        const liveMemory = readMemoryVersion(version.entityId);
        refreshed.push({
          collection: 'memoryItems',
          entityId: version.entityId,
          expectedUpdatedAt: liveMemory?.updatedAt ?? null,
          expectedContentHash: liveMemory?.contentHash ?? null,
        });
        continue;
      }

      const [captured] = captureExpectedVersions(snapshot, [
        { collection: version.collection as keyof DBData, entityId: version.entityId },
      ]);
      refreshed.push(captured ?? version);
    }

    return refreshed;
  };

  return {
    readNoteContentHash,
    readMemoryVersion,
    verifyForResume,
    refreshForPending,
  };
};
