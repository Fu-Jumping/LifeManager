import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import type { DBData } from '../../../src/types';
import type { AgentExpectedVersion } from '../../../src/types/aiAgent';
import type { AgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { computeMemoryItemFingerprint } from '../tools/agentUndo';
import { captureExpectedVersions, verifyExpectedVersions } from '../tools/hitlGate';
import { assertRealRelativePathSafe } from '../tools/notes/notesSecurity';
import { MAX_NOTE_FILE_BYTES, resolveSafeNotesTarget } from '../tools/notesTools';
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

type OccNoteInspectionResult =
  | { kind: 'ok'; hash: string }
  | { kind: 'missing' }
  | { kind: 'not_file' }
  | { kind: 'unsafe'; reason: 'path_denied' }
  | { kind: 'too_large'; reason: 'file_too_large' };

/**
 * 统一跨资源乐观锁（OCC）服务：
 * 同时覆盖主数据库 `DBData`、笔记文件系统（SHA-256 内容哈希，经 `notesSecurity` 沙箱与体积上限校验）
 * 与长期记忆 SQLite `memory_items`（`lastConfirmedAt` + 结构化指纹），保证审批恢复校验与冲突刷新使用同一事实源。
 */
export const createOccVersionService = (deps: OccVersionServiceDeps): OccVersionService => {
  const inspectNoteForOcc = async (notePath: string): Promise<OccNoteInspectionResult> => {
    try {
      const resolved = await resolveSafeNotesTarget(
        { getNotesRoot: deps.resolveNotesRoot },
        notePath,
        { requireMarkdown: false },
      );
      if (!resolved.ok) {
        return { kind: 'unsafe', reason: 'path_denied' };
      }

      let stat;
      try {
        stat = await fs.lstat(resolved.resolvedPath);
      } catch (error) {
        const code = (error as { code?: string } | null)?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return { kind: 'missing' };
        }
        return { kind: 'unsafe', reason: 'path_denied' };
      }

      if (stat.isSymbolicLink()) {
        return { kind: 'unsafe', reason: 'path_denied' };
      }
      if (!stat.isFile()) {
        return { kind: 'not_file' };
      }

      const realRoot = await fs.realpath(resolved.rootPath);
      const realTarget = await fs.realpath(resolved.resolvedPath);
      const realCheck = assertRealRelativePathSafe(realRoot, realTarget);
      if (!realCheck.ok) {
        return { kind: 'unsafe', reason: 'path_denied' };
      }

      if (stat.size > MAX_NOTE_FILE_BYTES) {
        return { kind: 'too_large', reason: 'file_too_large' };
      }

      const content = await fs.readFile(resolved.resolvedPath, 'utf-8');
      return {
        kind: 'ok',
        hash: createHash('sha256').update(content, 'utf8').digest('hex'),
      };
    } catch {
      return { kind: 'unsafe', reason: 'path_denied' };
    }
  };

  const readNoteContentHash = async (notePath: string): Promise<string | null> => {
    const inspected = await inspectNoteForOcc(notePath);
    return inspected.kind === 'ok' ? inspected.hash : null;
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
    const inspectedByPath = new Map<string, OccNoteInspectionResult>();
    const preConflicts: Array<{ collection: string; entityId: string; reason: string }> = [];
    const safeExpectedVersions: AgentExpectedVersion[] = [];

    for (const version of expectedVersions) {
      const isNoteTarget = version.collection === 'notes' || typeof version.notePath === 'string';
      if (!isNoteTarget) {
        safeExpectedVersions.push(version);
        continue;
      }
      const notePath = version.notePath ?? version.entityId;
      let inspected = inspectedByPath.get(notePath);
      if (!inspected) {
        inspected = await inspectNoteForOcc(notePath);
        inspectedByPath.set(notePath, inspected);
      }
      if (inspected.kind === 'unsafe' || inspected.kind === 'too_large') {
        preConflicts.push({
          collection: version.collection,
          entityId: version.entityId,
          reason: inspected.reason,
        });
        continue;
      }
      safeExpectedVersions.push(version);
    }

    const check = await verifyExpectedVersions({
      snapshot: deps.getSnapshot(),
      expectedVersions: safeExpectedVersions,
      readNoteContentHash: async (notePath: string) => {
        const cached = inspectedByPath.get(notePath);
        if (cached) {
          return cached.kind === 'ok' ? cached.hash : null;
        }
        return readNoteContentHash(notePath);
      },
      ...(hasMemoryRepo ? { readMemoryVersion } : {}),
    });

    const conflicts = [
      ...preConflicts,
      ...(check.ok
        ? []
        : check.conflicts.map((conflict) => ({
            collection: conflict.collection,
            entityId: conflict.entityId,
            reason: conflict.reason,
          }))),
    ];

    if (conflicts.length === 0) {
      return { ok: true };
    }
    return {
      ok: false,
      conflicts,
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
