import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DBData } from '../../../src/types';
import type { AgentExpectedVersion, AgentPendingActionDraft } from '../../../src/types/aiAgent';
import { isCaseOnlyRename, readNotesMetaFromRoot } from '../../shared/notesFsCore';
import type { AgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { computeMemoryItemFingerprint } from '../tools/agentUndo';
import { captureExpectedVersions, verifyExpectedVersions } from '../tools/hitlGate';
import { assertRealRelativePathSafe } from '../tools/notes/notesSecurity';
import {
  collectMarkdownFilesRecursive,
  computeSha256,
  MAX_NOTE_FILE_BYTES,
  NoteFileTooLargeError,
  pathExists,
  readMetaEntryForPosixPath,
  readTrashManifests,
  resolveSafeNotesTarget,
} from '../tools/notesTools';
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
  refreshCustomOccToken: (draft: AgentPendingActionDraft) => Promise<string | undefined>;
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

  const tryReadMemoryVersion = (
    memoryId: string,
  ): { ok: true; value: { updatedAt: string | null; contentHash: string | null } | null } | { ok: false; error: unknown } => {
    try {
      const repo = deps.getMemoryRepo();
      if (!repo) {
        return { ok: true, value: null };
      }
      const item = repo.getMemoryItem(memoryId);
      if (!item) {
        return { ok: true, value: null };
      }
      return {
        ok: true,
        value: {
          updatedAt: item.lastConfirmedAt ?? null,
          contentHash: computeMemoryItemFingerprint(item),
        },
      };
    } catch (error) {
      return { ok: false, error };
    }
  };

  const readMemoryVersion = (
    memoryId: string,
  ): { updatedAt: string | null; contentHash: string | null } | null => {
    const res = tryReadMemoryVersion(memoryId);
    if (!res.ok) {
      console.error('[occVersionService] readMemoryVersion failed:', memoryId, res.error);
      return null;
    }
    return res.value;
  };

  const verifyForResume = async (
    expectedVersions: AgentExpectedVersion[],
  ): Promise<VerifyExpectedVersionsResult> => {
    const hasMemoryRepo = Boolean(deps.getMemoryRepo());
    const inspectedByPath = new Map<string, OccNoteInspectionResult>();
    const preConflicts: Array<{ collection: string; entityId: string; reason: string }> = [];
    const safeExpectedVersions: AgentExpectedVersion[] = [];

    for (const version of expectedVersions) {
      if (version.collection === '__corrupted__') {
        preConflicts.push({
          collection: version.collection,
          entityId: version.entityId,
          reason: 'path_denied',
        });
        continue;
      }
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
      if (inspected.kind === 'unsafe' || inspected.kind === 'too_large' || inspected.kind === 'not_file') {
        preConflicts.push({
          collection: version.collection,
          entityId: version.entityId,
          reason: inspected.kind === 'not_file' ? 'not_file' : inspected.reason,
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
        const inspected = await inspectNoteForOcc(notePath);
        const freshHash = inspected.kind === 'ok' ? inspected.hash : null;
        const unrefreshableReason =
          inspected.kind === 'unsafe'
            ? inspected.reason
            : inspected.kind === 'too_large'
              ? inspected.reason
              : inspected.kind === 'not_file'
                ? 'not_file'
                : undefined;
        refreshed.push({
          collection: version.collection,
          entityId: version.entityId,
          ...(version.notePath !== undefined ? { notePath: version.notePath } : {}),
          expectedContentHash: freshHash,
          ...(version.expectedUpdatedAt !== undefined ? { expectedUpdatedAt: freshHash } : {}),
          ...(unrefreshableReason ? { unrefreshableReason } : {}),
        });
        continue;
      }

      if (version.collection === '__corrupted__') {
        refreshed.push({
          ...version,
          unrefreshableReason: 'path_denied',
        });
        continue;
      }

      if (version.collection === 'memoryItems') {
        const memoryRes = tryReadMemoryVersion(version.entityId);
        if (!memoryRes.ok) {
          throw memoryRes.error;
        }
        const liveMemory = memoryRes.value;
        refreshed.push({
          collection: 'memoryItems',
          entityId: version.entityId,
          expectedUpdatedAt: liveMemory?.updatedAt ?? null,
          expectedContentHash: liveMemory?.contentHash ?? null,
        });
        continue;
      }

      const [captured] = captureExpectedVersions(snapshot, [
        {
          collection: version.collection as keyof DBData,
          entityId: version.entityId,
          ...(version.date ? { date: version.date } : {}),
          ...(version.role ? { role: version.role } : {}),
        },
      ]);
      refreshed.push(captured ?? version);
    }

    return refreshed;
  };

  const computePathTreeFingerprint = async (
    targetAbs: string,
    rootAbs: string,
  ): Promise<string> => {
    try {
      const st = await fs.lstat(targetAbs);
      if (st.isSymbolicLink()) {
        return 'invalid';
      }
      const realRoot = await fs.realpath(rootAbs);
      const realTarget = await fs.realpath(targetAbs);
      if (!assertRealRelativePathSafe(realRoot, realTarget).ok) {
        return 'invalid';
      }
      const files = await collectMarkdownFilesRecursive(targetAbs, rootAbs, realRoot);
      const entries = files
        .map((f) => [f.relativePath, f.contentHash])
        .sort((a, b) => a[0].localeCompare(b[0]));
      return computeSha256(JSON.stringify({ type: st.isDirectory() ? 'dir' : 'file', entries }));
    } catch (error) {
      if (error instanceof NoteFileTooLargeError) {
        return 'invalid';
      }
      const code = (error as { code?: string } | null)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return 'missing';
      }
      return 'invalid';
    }
  };

  const refreshCustomOccToken = async (
    draft: AgentPendingActionDraft,
  ): Promise<string | undefined> => {
    const args = draft.args ?? {};
    try {
      switch (draft.toolName) {
        case 'notes.meta_set': {
          const relativePath = typeof args.relativePath === 'string' ? args.relativePath : '';
          if (!relativePath) return 'invalid';
          const res = await resolveSafeNotesTarget(
            { getNotesRoot: deps.resolveNotesRoot },
            relativePath,
            { requireMarkdown: true },
          );
          if (!res.ok) return 'invalid';
          const liveMeta = await readNotesMetaFromRoot(res.rootPath);
          return computeSha256(JSON.stringify(readMetaEntryForPosixPath(liveMeta, res.relativePath)));
        }
        case 'notes.create_dir': {
          const relativePath = typeof args.relativePath === 'string' ? args.relativePath : '';
          if (!relativePath) return 'invalid';
          const res = await resolveSafeNotesTarget(
            { getNotesRoot: deps.resolveNotesRoot },
            relativePath,
            { requireMarkdown: false },
          );
          if (!res.ok) return 'invalid';
          return (await pathExists(res.resolvedPath)) ? 'exists' : 'absent';
        }
        case 'notes.rename':
        case 'notes.move': {
          const sourcePath = typeof args.sourcePath === 'string' ? args.sourcePath : '';
          const targetPath = typeof args.targetPath === 'string' ? args.targetPath : '';
          if (!sourcePath || !targetPath) return 'invalid';
          const srcRes = await resolveSafeNotesTarget(
            { getNotesRoot: deps.resolveNotesRoot },
            sourcePath,
            { requireMarkdown: false },
          );
          const dstRes = await resolveSafeNotesTarget(
            { getNotesRoot: deps.resolveNotesRoot },
            targetPath,
            { requireMarkdown: false },
          );
          if (!srcRes.ok || !dstRes.ok) return 'invalid';
          const srcFp = await computePathTreeFingerprint(srcRes.resolvedPath, srcRes.rootPath);
          if (srcFp === 'invalid') return 'invalid';
          const dstExists = isCaseOnlyRename(srcRes.resolvedPath, dstRes.resolvedPath)
            ? false
            : await pathExists(dstRes.resolvedPath);
          return computeSha256(JSON.stringify({ srcFp, dstExists }));
        }
        case 'notes.soft_delete': {
          const relativePath = typeof args.relativePath === 'string' ? args.relativePath : '';
          if (!relativePath) return 'invalid';
          const res = await resolveSafeNotesTarget(
            { getNotesRoot: deps.resolveNotesRoot },
            relativePath,
            { requireMarkdown: false },
          );
          if (!res.ok) return 'invalid';
          return computePathTreeFingerprint(res.resolvedPath, res.rootPath);
        }
        case 'notes.restore': {
          const rootPath = path.resolve(await deps.resolveNotesRoot());
          const manifests = await readTrashManifests(rootPath);
          const trashId = typeof args.trashId === 'string' ? args.trashId : undefined;
          const requestedRel = typeof args.relativePath === 'string' ? args.relativePath : undefined;
          const hit = trashId
            ? manifests.find((item) => item.manifest.trashId === trashId)
            : manifests.find((item) => item.manifest.relativePath === requestedRel);
          if (!hit) return 'trash-missing';
          const restoreRelInput =
            (typeof args.targetPath === 'string' ? args.targetPath : undefined)
            ?? hit.manifest.relativePath;
          const targetRes = await resolveSafeNotesTarget(
            { getNotesRoot: deps.resolveNotesRoot },
            restoreRelInput,
            { requireMarkdown: hit.manifest.targetType === 'file' },
          );
          if (!targetRes.ok) return 'invalid';
          const dstExists = await pathExists(targetRes.resolvedPath);
          const payloadExists = await pathExists(hit.payloadPath);
          return computeSha256(JSON.stringify({
            trashId: hit.manifest.trashId,
            dstExists,
            payloadExists,
          }));
        }
        default:
          return undefined;
      }
    } catch (error) {
      console.error('[occVersionService] refreshCustomOccToken failed:', draft.toolName, error);
      return 'invalid';
    }
  };

  return {
    readNoteContentHash,
    readMemoryVersion,
    verifyForResume,
    refreshForPending,
    refreshCustomOccToken,
  };
};
