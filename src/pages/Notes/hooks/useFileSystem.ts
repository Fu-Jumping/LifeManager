import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import type { FileNode, NoteWriteConflict, NoteWriteOptions } from '../../../global';
import { getFigmaNotesPreviewDefaultFile, getNotesAPI, isFigmaNotesPreview } from '../../../services/notes';
import {
  isDescendantPath,
  isSamePath,
  normalizePathKey,
  rewritePathPrefix,
} from '../utils/path';
import {
  findMatchingLeafPath,
  readLastActiveFile,
  writeLastActiveFile,
} from '../utils/workspacePreferences';
import type { NotesSaveState } from '../types';
import { toAppUserFriendlyError } from '../../../shared/userFacingErrors';
import {
  clearRendererDirty,
  isExternalAgentWriteBlocked,
  markRendererDirty,
  registerExternalForceUndoParticipant,
  subscribeExternalAgentLeaseState,
  trackInflightRendererFlush,
} from '../../../services/externalAgentLeaseState';

type NotesNavigationState = {
  stack: string[];
  index: number;
};

type PendingSave = {
  path: string;
  content: string;
};

export type MissingTargetDraft = {
  path: string;
  content: string;
};

export type WriteConflictDraft = {
  path: string;
  localContent: string;
  conflict: NoteWriteConflict;
};

type PersistedNoteVersion = {
  sha256?: string;
  mtimeMs?: number;
};

type WriteStepOutcome = 'ok' | 'relocated' | 'failed' | 'aborted';

const SAVE_DEBOUNCE_MS = 320;
const MAX_RELOCATED_WRITE_RETRIES = 3;
let nextNotesDirtyOwnerId = 0;

const EMPTY_NAVIGATION: NotesNavigationState = {
  stack: [],
  index: -1,
};

const isWithinPrefix = (pathValue: string, pathPrefix: string): boolean => {
  return isSamePath(pathValue, pathPrefix) || isDescendantPath(pathValue, pathPrefix);
};

const hasPathInTree = (nodes: FileNode[], targetPath: string): boolean => (
  nodes.some((node) => (
    isSamePath(node.key, targetPath)
    || (Array.isArray(node.children) && hasPathInTree(node.children, targetPath))
  ))
);

const flattenLeafPaths = (nodes: FileNode[]): string[] => {
  return nodes.flatMap((node) => {
    if (node.isLeaf) return [node.key];
    return node.children ? flattenLeafPaths(node.children) : [];
  });
};

const updateNodeMtime = (nodes: FileNode[], targetPath: string, mtimeMs: number): FileNode[] => {
  let changed = false;
  const nextNodes = nodes.map((node) => {
    if (isSamePath(node.key, targetPath)) {
      if (node.mtimeMs === mtimeMs) {
        return node;
      }
      changed = true;
      return { ...node, mtimeMs };
    }
    if (node.children?.length) {
      const nextChildren = updateNodeMtime(node.children, targetPath, mtimeMs);
      if (nextChildren !== node.children) {
        changed = true;
        return { ...node, children: nextChildren };
      }
    }
    return node;
  });
  return changed ? nextNodes : nodes;
};

export const useFileSystem = () => {
  const api = useMemo(() => getNotesAPI(), []);

  const [rootPath, setRootPath] = useState('');
  const [fileTree, setFileTree] = useState<FileNode[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [draftContent, setDraftContent] = useState('');
  const [persistedContent, setPersistedContent] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [saveState, setSaveState] = useState<NotesSaveState>('idle');
  const [missingTarget, setMissingTarget] = useState<MissingTargetDraft | null>(null);
  const [writeConflict, setWriteConflict] = useState<WriteConflictDraft | null>(null);
  const [nav, setNav] = useState<NotesNavigationState>(EMPTY_NAVIGATION);
  const [isExternalLeaseLocked, setIsExternalLeaseLocked] = useState(() => isExternalAgentWriteBlocked());
  const prevExternalLeaseLockedRef = useRef(isExternalLeaseLocked);
  const dirtyOwnerTokenRef = useRef<string>('');
  if (!dirtyOwnerTokenRef.current) {
    dirtyOwnerTokenRef.current = `notes-editor-${++nextNotesDirtyOwnerId}`;
  }
  const dirtyOwnerToken = dirtyOwnerTokenRef.current;

  const activeFileRef = useRef<string | null>(null);
  const fileTreeRef = useRef<FileNode[]>([]);
  const draftContentRef = useRef('');
  const persistedContentRef = useRef('');
  const persistedSha256Ref = useRef<string | null>(null);
  const persistedMtimeMsRef = useRef<number | null>(null);
  const persistedVersionByPathRef = useRef<Map<string, PersistedNoteVersion>>(new Map());
  const missingTargetRef = useRef<MissingTargetDraft | null>(null);
  const writeConflictRef = useRef<WriteConflictDraft | null>(null);
  const resolvingWriteConflictRef = useRef(false);
  const navRef = useRef<NotesNavigationState>(EMPTY_NAVIGATION);
  const openRequestIdRef = useRef(0);
  const lastDeleteUndoTokenRef = useRef<string | null>(null);
  const treeLoadSeqRef = useRef(0);
  const externalRefreshSeqRef = useRef(0);
  const forceReloadEpochRef = useRef(0);
  const activeForceReloadCountRef = useRef(0);
  const forceUndoInProgressRef = useRef(false);
  const reloadedDuringForceUndoRef = useRef(false);
  const openingTargetPathRef = useRef<string | null>(null);
  const pendingSwitchTargetRef = useRef<{ requestId: number; path: string } | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<Map<string, PendingSave>>(new Map());
  const currentWritePromiseRef = useRef<Promise<WriteStepOutcome> | null>(null);
  const currentWriteRef = useRef<PendingSave | null>(null);
  const switchingRootRef = useRef(false);

  const syncMissingTarget = useCallback((nextMissing: MissingTargetDraft | null) => {
    missingTargetRef.current = nextMissing;
    setMissingTarget(nextMissing);
  }, []);

  const syncWriteConflict = useCallback((nextConflict: WriteConflictDraft | null) => {
    writeConflictRef.current = nextConflict;
    setWriteConflict(nextConflict);
  }, []);

  const recordPersistedVersion = useCallback(
    (filePath: string, sha256?: unknown, mtimeMs?: unknown) => {
      const normalizedSha = typeof sha256 === 'string' && sha256.length > 0 ? sha256 : undefined;
      const normalizedMtime = typeof mtimeMs === 'number' && Number.isFinite(mtimeMs) ? mtimeMs : undefined;
      const key = normalizePathKey(filePath);
      if (normalizedSha !== undefined || normalizedMtime !== undefined) {
        persistedVersionByPathRef.current.set(key, {
          sha256: normalizedSha,
          mtimeMs: normalizedMtime,
        });
      } else {
        persistedVersionByPathRef.current.delete(key);
      }
      if (activeFileRef.current && isSamePath(activeFileRef.current, filePath)) {
        persistedSha256Ref.current = normalizedSha ?? null;
        persistedMtimeMsRef.current = normalizedMtime ?? null;
      }
    },
    [],
  );

  const syncActiveFile = useCallback((nextActiveFile: string | null) => {
    activeFileRef.current = nextActiveFile;
    setActiveFile(nextActiveFile);
  }, []);

  const syncDraftContent = useCallback((content: string) => {
    draftContentRef.current = content;
    setDraftContent(content);
  }, []);

  const syncPersistedContent = useCallback((content: string) => {
    persistedContentRef.current = content;
    setPersistedContent(content);
  }, []);

  const updateNavigation = useCallback(
    (updater: NotesNavigationState | ((prev: NotesNavigationState) => NotesNavigationState)) => {
      setNav((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        navRef.current = next;
        return next;
      });
    },
    [],
  );

  const clearSaveTimer = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const loadTreeNodes = useCallback(async (): Promise<FileNode[] | null> => {
    const seq = ++treeLoadSeqRef.current;
    const openSeqAtStart = openRequestIdRef.current;
    setIsLoading(true);
    try {
      const res = await api.readDir();
      if (seq !== treeLoadSeqRef.current) {
        return null;
      }
      if (res.success && res.data) {
        fileTreeRef.current = res.data;
        setFileTree(res.data);
        if (res.rootPath) {
          setRootPath(res.rootPath);
        }
        if (
          !activeFileRef.current
          && !openingTargetPathRef.current
          && !pendingSwitchTargetRef.current
          && openSeqAtStart === openRequestIdRef.current
        ) {
          const previewDefault = isFigmaNotesPreview()
            ? getFigmaNotesPreviewDefaultFile(res.data)
            : null;
          const targetDefaultFile = previewDefault
            ?? findMatchingLeafPath(res.data, readLastActiveFile('notes'));
          if (targetDefaultFile) {
            const openSeq = openRequestIdRef.current;
            const fileRes = await api.readFile(targetDefaultFile);
            if (seq !== treeLoadSeqRef.current || openSeq !== openRequestIdRef.current) {
              return null;
            }
            if (
              fileRes.success
              && typeof fileRes.content === 'string'
              && !activeFileRef.current
              && !openingTargetPathRef.current
              && !pendingSwitchTargetRef.current
            ) {
              syncActiveFile(targetDefaultFile);
              syncDraftContent(fileRes.content);
              syncPersistedContent(fileRes.content);
              recordPersistedVersion(targetDefaultFile, fileRes.sha256, fileRes.mtimeMs);
              setSaveState('idle');
              updateNavigation({ stack: [targetDefaultFile], index: 0 });
            }
          }
        }
        return res.data;
      }

      message.error(toAppUserFriendlyError(res.error, '加载笔记失败'));
      return null;
    } finally {
      if (seq === treeLoadSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [api, recordPersistedVersion, syncActiveFile, syncDraftContent, syncPersistedContent, updateNavigation]);

  const loadTree = useCallback(async () => {
    const nodes = await loadTreeNodes();
    return Boolean(nodes);
  }, [loadTreeNodes]);

  const flushPendingSaveRef = useRef<(reason?: string) => Promise<boolean>>(async () => true);

  const scheduleSave = useCallback(
    (path: string, content: string) => {
      if (writeConflictRef.current && isSamePath(writeConflictRef.current.path, path)) {
        syncWriteConflict({
          ...writeConflictRef.current,
          localContent: content,
        });
        setSaveState('error');
        markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
        return;
      }
      pendingSaveRef.current.set(normalizePathKey(path), { path, content });
      markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
      clearSaveTimer();
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSaveRef.current('debounce');
      }, SAVE_DEBOUNCE_MS);
    },
    [clearSaveTimer, dirtyOwnerToken, syncWriteConflict],
  );

  const flushPendingSave = useCallback(
    async (_reason: string = 'manual') => {
      if (forceUndoInProgressRef.current && _reason === 'debounce') {
        return false;
      }
      clearSaveTimer();

      if (
        writeConflictRef.current
        && activeFileRef.current
        && isSamePath(writeConflictRef.current.path, activeFileRef.current)
      ) {
        if (_reason !== 'unmount' && _reason !== 'before-quit' && _reason !== 'pagehide') {
          message.warning('当前笔记存在外部修改冲突，请先选择保留外部版本或覆盖保存');
        }
        return false;
      }

      if (
        missingTargetRef.current
        && activeFileRef.current
        && isSamePath(missingTargetRef.current.path, activeFileRef.current)
      ) {
        if (_reason !== 'unmount' && _reason !== 'before-quit' && _reason !== 'pagehide') {
          message.warning('当前笔记文件已被移动或删除，请先选择重新创建或放弃草稿');
        }
        return false;
      }

      const flushEpoch = forceReloadEpochRef.current;
      while (currentWritePromiseRef.current) {
        const writeOutcome = await currentWritePromiseRef.current;
        if (flushEpoch !== forceReloadEpochRef.current) {
          return false;
        }
        if (writeOutcome === 'failed' || writeOutcome === 'aborted') {
          return false;
        }
      }

      let relocatedRetries = 0;

      while (pendingSaveRef.current.size > 0) {
        const nextEntry = pendingSaveRef.current.entries().next().value as [string, PendingSave] | undefined;
        if (!nextEntry) {
          break;
        }
        const [pathKey, nextSave] = nextEntry;
        if (writeConflictRef.current && isSamePath(writeConflictRef.current.path, nextSave.path)) {
          if (_reason !== 'unmount' && _reason !== 'before-quit' && _reason !== 'pagehide') {
            message.warning('当前笔记存在外部修改冲突，请先选择保留外部版本或覆盖保存');
          }
          return false;
        }
        if (missingTargetRef.current && isSamePath(missingTargetRef.current.path, nextSave.path)) {
          if (_reason !== 'unmount' && _reason !== 'before-quit' && _reason !== 'pagehide') {
            message.warning('当前笔记文件已被移动或删除，请先选择重新创建或放弃草稿');
          }
          return false;
        }
        clearSaveTimer();
        pendingSaveRef.current.delete(pathKey);
        setSaveState('saving');

        const versionInfo = persistedVersionByPathRef.current.get(pathKey);
        const expectedSha256 =
          versionInfo?.sha256
          ?? (activeFileRef.current && isSamePath(activeFileRef.current, nextSave.path)
            ? persistedSha256Ref.current ?? undefined
            : undefined);
        const expectedMtimeMs =
          versionInfo?.mtimeMs
          ?? (activeFileRef.current && isSamePath(activeFileRef.current, nextSave.path)
            ? persistedMtimeMsRef.current ?? undefined
            : undefined);
        const writeOptions: NoteWriteOptions | undefined =
          expectedSha256 || expectedMtimeMs !== undefined
            ? {
                ...(expectedSha256 ? { expectedSha256 } : {}),
                ...(expectedMtimeMs !== undefined ? { expectedMtimeMs } : {}),
              }
            : undefined;

        const writeEpoch = forceReloadEpochRef.current;
        currentWriteRef.current = { ...nextSave };
        const writePromise: Promise<WriteStepOutcome> = (
          writeOptions
            ? api.writeFile(nextSave.path, nextSave.content, writeOptions)
            : api.writeFile(nextSave.path, nextSave.content)
        )
          .then((res): WriteStepOutcome => {
            if (writeEpoch !== forceReloadEpochRef.current) {
              return 'aborted';
            }
            const trackedWrite = currentWriteRef.current;
            const effectivePath = trackedWrite?.path ?? nextSave.path;
            const effectivePathKey = normalizePathKey(effectivePath);
            const wasRelocatedInFlight = !isSamePath(effectivePath, nextSave.path);

            if (!res.success) {
              const isLeaseBlocked =
                res.code === 'EXTERNAL_WRITE_LEASE_ACTIVE'
                || String(res.error || '').includes('EXTERNAL_WRITE_LEASE_ACTIVE');

              // NOTES-1 Path B: 写盘在途期间应用内重命名/移动了文件或父目录，自动迁到新路径重试，不报错不死锁。
              if (wasRelocatedInFlight && !isLeaseBlocked && relocatedRetries < MAX_RELOCATED_WRITE_RETRIES) {
                relocatedRetries += 1;
                if (!pendingSaveRef.current.has(effectivePathKey)) {
                  pendingSaveRef.current.set(effectivePathKey, {
                    path: effectivePath,
                    content: nextSave.content,
                  });
                }
                return 'relocated';
              }

              // AUD-015: 外部修改冲突时暂存冲突状态，清空待写队列与定时器并保留最新草稿，避免重复生成备份或丢字。
              if (res.code === 'NOTE_EXTERNAL_CONFLICT' && res.conflict) {
                const pendingEntry = pendingSaveRef.current.get(effectivePathKey);
                pendingSaveRef.current.delete(effectivePathKey);
                if (pendingSaveRef.current.size === 0) {
                  clearSaveTimer();
                }
                const latestLocalContent =
                  activeFileRef.current && isSamePath(activeFileRef.current, effectivePath)
                    ? draftContentRef.current
                    : (pendingEntry?.content ?? nextSave.content);
                syncWriteConflict({
                  path: effectivePath,
                  localContent: latestLocalContent,
                  conflict: res.conflict,
                });
                setSaveState('error');
                markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
                if (!forceUndoInProgressRef.current) {
                  message.warning('当前笔记在外部已被修改，请选择保留外部版本或覆盖保存');
                }
                return 'failed';
              }

              // NOTES-1 Path A: 外部删除/移动导致的 NOTE_TARGET_MISSING 不再死循环回塞 pendingSaveRef，
              // 改为进入可恢复的缺失目标态，并保持脏标记避免切换或关闭时静默丢稿（LM-026）。
              if (res.code === 'NOTE_TARGET_MISSING') {
                const pendingEntry = pendingSaveRef.current.get(effectivePathKey);
                pendingSaveRef.current.delete(effectivePathKey);
                if (pendingSaveRef.current.size === 0) {
                  clearSaveTimer();
                }
                const latestLocalContent =
                  activeFileRef.current && isSamePath(activeFileRef.current, effectivePath)
                    ? draftContentRef.current
                    : (pendingEntry?.content ?? nextSave.content);
                syncMissingTarget({
                  path: effectivePath,
                  content: latestLocalContent,
                });
                setSaveState('error');
                markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
                if (!forceUndoInProgressRef.current) {
                  message.warning('当前笔记文件已在外部被删除或移动，可选择重建并保存或放弃修改');
                }
                return 'failed';
              }

              // T10-02: 无论是写锁拦截还是普通写盘失败，均保留尚未落盘的草稿，避免切文件或解锁后丢失。
              if (!pendingSaveRef.current.has(effectivePathKey)) {
                pendingSaveRef.current.set(effectivePathKey, {
                  path: effectivePath,
                  content: nextSave.content,
                });
              }
              if (isLeaseBlocked) {
                markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
              }
              setSaveState('error');
              if (isLeaseBlocked) {
                if (!isExternalAgentWriteBlocked() && !forceUndoInProgressRef.current) {
                  message.warning(
                    toAppUserFriendlyError(
                      res.error,
                      '当前处于只读观战模式，未保存草稿已保留，请等待外部整理完成后再试',
                    ),
                  );
                }
              } else if (!forceUndoInProgressRef.current) {
                message.error(toAppUserFriendlyError(res.error, '保存文件失败'));
              }
              return 'failed';
            }

            if (
              missingTargetRef.current
              && (
                isSamePath(missingTargetRef.current.path, effectivePath)
                || isSamePath(missingTargetRef.current.path, nextSave.path)
              )
            ) {
              syncMissingTarget(null);
            }

            const reportedMtime = (res as { mtimeMs?: unknown }).mtimeMs;
            const reportedSha256 = (res as { sha256?: unknown }).sha256;
            const savedMtimeMs = typeof reportedMtime === 'number' && Number.isFinite(reportedMtime)
              ? reportedMtime
              : Date.now();
            if (wasRelocatedInFlight) {
              persistedVersionByPathRef.current.delete(pathKey);
            }
            recordPersistedVersion(effectivePath, reportedSha256, reportedMtime);
            setFileTree((prev) => {
              const next = updateNodeMtime(prev, effectivePath, savedMtimeMs);
              if (next !== prev) {
                fileTreeRef.current = next;
              }
              return next;
            });

            if (activeFileRef.current && isSamePath(activeFileRef.current, effectivePath)) {
              syncPersistedContent(nextSave.content);
              const hasNewerPending = pendingSaveRef.current.has(effectivePathKey);
              const stillDirty = hasNewerPending || draftContentRef.current !== nextSave.content;
              setSaveState(stillDirty ? 'dirty' : 'idle');
              if (!stillDirty && pendingSaveRef.current.size === 0) {
                clearRendererDirty('notes-editor', dirtyOwnerToken);
              }
            } else if (
              pendingSaveRef.current.size === 0
              && !missingTargetRef.current
              && !writeConflictRef.current
              && draftContentRef.current === persistedContentRef.current
            ) {
              setSaveState('idle');
              clearRendererDirty('notes-editor', dirtyOwnerToken);
            }

            return 'ok';
          })
          .catch((error: unknown): WriteStepOutcome => {
            if (writeEpoch !== forceReloadEpochRef.current) {
              return 'aborted';
            }
            const trackedWrite = currentWriteRef.current;
            const effectivePath = trackedWrite?.path ?? nextSave.path;
            const effectivePathKey = normalizePathKey(effectivePath);
            const wasRelocatedInFlight = !isSamePath(effectivePath, nextSave.path);

            if (wasRelocatedInFlight && relocatedRetries < MAX_RELOCATED_WRITE_RETRIES) {
              relocatedRetries += 1;
              if (!pendingSaveRef.current.has(effectivePathKey)) {
                pendingSaveRef.current.set(effectivePathKey, {
                  path: effectivePath,
                  content: nextSave.content,
                });
              }
              return 'relocated';
            }

            if (!pendingSaveRef.current.has(effectivePathKey)) {
              pendingSaveRef.current.set(effectivePathKey, {
                path: effectivePath,
                content: nextSave.content,
              });
            }
            setSaveState('error');
            if (!forceUndoInProgressRef.current) {
              message.error(toAppUserFriendlyError(error, '保存文件失败'));
            }
            return 'failed';
          })
          .finally(() => {
            if (currentWritePromiseRef.current === writePromise) {
              currentWritePromiseRef.current = null;
              currentWriteRef.current = null;
            }
          });

        currentWritePromiseRef.current = writePromise;
        const writeOutcome = await writePromise;
        if (writeOutcome === 'failed' || writeOutcome === 'aborted') {
          return false;
        }
      }

      if (
        !missingTargetRef.current
        && !writeConflictRef.current
        && draftContentRef.current === persistedContentRef.current
        && pendingSaveRef.current.size === 0
      ) {
        setSaveState('idle');
        clearRendererDirty('notes-editor', dirtyOwnerToken);
      }

      return true;
    },
    [api, clearSaveTimer, dirtyOwnerToken, recordPersistedVersion, syncMissingTarget, syncPersistedContent, syncWriteConflict],
  );

  const cancelPendingSaveForPrefix = useCallback(
    (pathPrefix: string) => {
      for (const [key, entry] of Array.from(pendingSaveRef.current.entries())) {
        if (isWithinPrefix(entry.path, pathPrefix)) {
          pendingSaveRef.current.delete(key);
        }
      }
      if (missingTargetRef.current && isWithinPrefix(missingTargetRef.current.path, pathPrefix)) {
        syncMissingTarget(null);
      }
      if (writeConflictRef.current && isWithinPrefix(writeConflictRef.current.path, pathPrefix)) {
        syncWriteConflict(null);
      }
      if (pendingSaveRef.current.size === 0) {
        clearSaveTimer();
      }
    },
    [clearSaveTimer, syncMissingTarget, syncWriteConflict],
  );

  const rewriteTrackedPaths = useCallback(
    (oldPrefix: string, newPrefix: string) => {
      const rewritePath = (pathValue: string | null): string | null => {
        if (!pathValue) return pathValue;
        if (!isWithinPrefix(pathValue, oldPrefix)) return pathValue;
        return rewritePathPrefix(pathValue, oldPrefix, newPrefix);
      };

      syncActiveFile(rewritePath(activeFileRef.current));

      const remembered = readLastActiveFile('notes');
      if (remembered && isWithinPrefix(remembered, oldPrefix)) {
        writeLastActiveFile('notes', rewritePathPrefix(remembered, oldPrefix, newPrefix));
      }

      for (const [key, entry] of Array.from(pendingSaveRef.current.entries())) {
        if (isWithinPrefix(entry.path, oldPrefix)) {
          const nextPath = rewritePathPrefix(entry.path, oldPrefix, newPrefix);
          pendingSaveRef.current.delete(key);
          pendingSaveRef.current.set(normalizePathKey(nextPath), {
            ...entry,
            path: nextPath,
          });
        }
      }

      for (const [key, version] of Array.from(persistedVersionByPathRef.current.entries())) {
        if (isWithinPrefix(key, oldPrefix)) {
          const nextPath = rewritePathPrefix(key, oldPrefix, newPrefix);
          persistedVersionByPathRef.current.delete(key);
          persistedVersionByPathRef.current.set(normalizePathKey(nextPath), version);
        }
      }

      if (openingTargetPathRef.current && isWithinPrefix(openingTargetPathRef.current, oldPrefix)) {
        openingTargetPathRef.current = rewritePathPrefix(openingTargetPathRef.current, oldPrefix, newPrefix);
      }

      if (pendingSwitchTargetRef.current && isWithinPrefix(pendingSwitchTargetRef.current.path, oldPrefix)) {
        pendingSwitchTargetRef.current = {
          ...pendingSwitchTargetRef.current,
          path: rewritePathPrefix(pendingSwitchTargetRef.current.path, oldPrefix, newPrefix),
        };
      }

      if (currentWriteRef.current && isWithinPrefix(currentWriteRef.current.path, oldPrefix)) {
        currentWriteRef.current = {
          ...currentWriteRef.current,
          path: rewritePathPrefix(currentWriteRef.current.path, oldPrefix, newPrefix),
        };
      }

      if (writeConflictRef.current && isWithinPrefix(writeConflictRef.current.path, oldPrefix)) {
        const nextConflictPath = rewritePathPrefix(writeConflictRef.current.path, oldPrefix, newPrefix);
        syncWriteConflict({
          ...writeConflictRef.current,
          path: nextConflictPath,
          conflict: {
            ...writeConflictRef.current.conflict,
            filePath: rewritePathPrefix(writeConflictRef.current.conflict.filePath, oldPrefix, newPrefix),
          },
        });
      }

      if (missingTargetRef.current && isWithinPrefix(missingTargetRef.current.path, oldPrefix)) {
        const relocatedPath = rewritePathPrefix(missingTargetRef.current.path, oldPrefix, newPrefix);
        const relocatedContent = missingTargetRef.current.content;
        syncMissingTarget(null);
        const relocatedKey = normalizePathKey(relocatedPath);
        if (!pendingSaveRef.current.has(relocatedKey)) {
          pendingSaveRef.current.set(relocatedKey, {
            path: relocatedPath,
            content: relocatedContent,
          });
        }
        setSaveState('dirty');
        markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
        void flushPendingSave('relocate-retry');
      }

      updateNavigation((prev) => ({
        stack: prev.stack.map((entry) => rewritePath(entry) || entry),
        index: prev.index,
      }));
    },
    [dirtyOwnerToken, flushPendingSave, syncActiveFile, syncMissingTarget, syncWriteConflict, updateNavigation],
  );

  const clearSelectionForPrefix = useCallback(
    (pathPrefix: string) => {
      if (missingTargetRef.current && isWithinPrefix(missingTargetRef.current.path, pathPrefix)) {
        syncMissingTarget(null);
      }
      if (writeConflictRef.current && isWithinPrefix(writeConflictRef.current.path, pathPrefix)) {
        syncWriteConflict(null);
      }
      for (const [key] of Array.from(persistedVersionByPathRef.current.entries())) {
        if (isWithinPrefix(key, pathPrefix)) {
          persistedVersionByPathRef.current.delete(key);
        }
      }
      if (activeFileRef.current && isWithinPrefix(activeFileRef.current, pathPrefix)) {
        syncActiveFile(null);
        syncDraftContent('');
        syncPersistedContent('');
        persistedSha256Ref.current = null;
        persistedMtimeMsRef.current = null;
        setSaveState('idle');
      }

      const remembered = readLastActiveFile('notes');
      if (remembered && isWithinPrefix(remembered, pathPrefix)) {
        writeLastActiveFile('notes', null);
      }

      updateNavigation((prev) => {
        if (prev.stack.length === 0) return prev;

        const currentEntry = prev.stack[prev.index] ?? null;
        const stack = prev.stack.filter((entry) => !isWithinPrefix(entry, pathPrefix));
        if (stack.length === 0) {
          return EMPTY_NAVIGATION;
        }

        if (currentEntry) {
          const nextIndex = stack.findIndex((entry) => isSamePath(entry, currentEntry));
          if (nextIndex >= 0) {
            return { stack, index: nextIndex };
          }
        }

        return { stack, index: Math.min(prev.index, stack.length - 1) };
      });
    },
    [syncActiveFile, syncDraftContent, syncMissingTarget, syncPersistedContent, syncWriteConflict, updateNavigation],
  );

  const recreateMissingTarget = useCallback(async (): Promise<boolean> => {
    const target = missingTargetRef.current;
    if (!target) return false;
    const targetPath = target.path;
    const contentToSave =
      activeFileRef.current && isSamePath(activeFileRef.current, targetPath)
        ? draftContentRef.current
        : target.content;

    setSaveState('saving');
    try {
      const createRes = await api.create(targetPath, 'file');
      if (createRes.code === 'TARGET_ALREADY_EXISTS') {
        const diskRes = await api.readFile(targetPath);
        if (diskRes.success && typeof diskRes.content === 'string') {
          if (diskRes.content === contentToSave) {
            syncMissingTarget(null);
            recordPersistedVersion(targetPath, diskRes.sha256, diskRes.mtimeMs);
            if (activeFileRef.current && isSamePath(activeFileRef.current, targetPath)) {
              syncPersistedContent(contentToSave);
            }
            setSaveState('idle');
            if (pendingSaveRef.current.size === 0) {
              clearRendererDirty('notes-editor', dirtyOwnerToken);
            }
            await loadTree();
            return true;
          }
          setSaveState('error');
          message.warning('目标位置已存在外部新建的同名笔记，已取消覆盖，请检查最新内容');
          return false;
        }
        setSaveState('error');
        message.warning('目标位置已存在同名笔记，已取消覆盖以避免丢失外部改动');
        return false;
      }
      if (!createRes.success) {
        setSaveState('error');
        message.error(toAppUserFriendlyError(createRes.error, '重建笔记文件失败'));
        return false;
      }

      const writeRes = await api.writeFile(targetPath, contentToSave);
      if (!writeRes.success) {
        await api.delete(targetPath).catch(() => undefined);
        setSaveState('error');
        message.error(toAppUserFriendlyError(writeRes.error, '保存重建后的笔记失败'));
        return false;
      }

      syncMissingTarget(null);
      recordPersistedVersion(targetPath, writeRes.sha256, writeRes.mtimeMs);
      if (activeFileRef.current && isSamePath(activeFileRef.current, targetPath)) {
        syncPersistedContent(contentToSave);
        if (draftContentRef.current !== contentToSave) {
          setSaveState('dirty');
          scheduleSave(targetPath, draftContentRef.current);
        } else {
          setSaveState('idle');
          if (pendingSaveRef.current.size === 0) {
            clearRendererDirty('notes-editor', dirtyOwnerToken);
          }
        }
      } else if (pendingSaveRef.current.size === 0) {
        setSaveState('idle');
        clearRendererDirty('notes-editor', dirtyOwnerToken);
      }

      await loadTree();
      message.success('已重建并保存当前笔记');
      return true;
    } catch (error) {
      setSaveState('error');
      message.error(toAppUserFriendlyError(error, '重建笔记文件失败'));
      return false;
    }
  }, [api, dirtyOwnerToken, loadTree, recordPersistedVersion, scheduleSave, syncMissingTarget, syncPersistedContent]);

  const discardMissingTarget = useCallback(async (): Promise<boolean> => {
    const target = missingTargetRef.current;
    if (!target) return false;
    const targetPath = target.path;
    syncMissingTarget(null);
    cancelPendingSaveForPrefix(targetPath);
    if (pendingSaveRef.current.size === 0) {
      clearRendererDirty('notes-editor', dirtyOwnerToken);
    }
    clearSelectionForPrefix(targetPath);
    await loadTreeNodes();
    return true;
  }, [cancelPendingSaveForPrefix, clearSelectionForPrefix, dirtyOwnerToken, loadTreeNodes, syncMissingTarget]);

  const resolveWriteConflict = useCallback(
    async (choice: 'keep-external' | 'overwrite-local'): Promise<boolean> => {
      const current = writeConflictRef.current;
      if (!current || resolvingWriteConflictRef.current) {
        return false;
      }

      resolvingWriteConflictRef.current = true;
      const targetPath = current.conflict.filePath || current.path;
      const currentKey = normalizePathKey(current.path);
      const targetKey = normalizePathKey(targetPath);

      try {
        if (choice === 'keep-external') {
          clearSaveTimer();
          pendingSaveRef.current.delete(currentKey);
          pendingSaveRef.current.delete(targetKey);
          syncWriteConflict(null);

          recordPersistedVersion(
            targetPath,
            current.conflict.diskSha256,
            current.conflict.diskMtimeMs,
          );
          if (!isSamePath(targetPath, current.path)) {
            recordPersistedVersion(
              current.path,
              current.conflict.diskSha256,
              current.conflict.diskMtimeMs,
            );
          }

          if (activeFileRef.current && isSamePath(activeFileRef.current, current.path)) {
            syncDraftContent(current.conflict.diskContent);
            syncPersistedContent(current.conflict.diskContent);
          }

          if (typeof current.conflict.diskMtimeMs === 'number') {
            setFileTree((prev) => {
              const next = updateNodeMtime(prev, targetPath, current.conflict.diskMtimeMs!);
              if (next !== prev) {
                fileTreeRef.current = next;
              }
              return next;
            });
          }

          setSaveState('idle');
          if (pendingSaveRef.current.size === 0) {
            clearRendererDirty('notes-editor', dirtyOwnerToken);
          }
          message.success('已保留外部版本');
          return true;
        }

        const localContent =
          activeFileRef.current && isSamePath(activeFileRef.current, current.path)
            ? draftContentRef.current
            : current.localContent;

        setSaveState('saving');
        const res = await api.writeFile(targetPath, localContent, { forceOverwrite: true });
        if (!res.success) {
          setSaveState('error');
          message.error(toAppUserFriendlyError(res.error, '覆盖保存失败'));
          return false;
        }

        syncWriteConflict(null);
        pendingSaveRef.current.delete(currentKey);
        pendingSaveRef.current.delete(targetKey);
        recordPersistedVersion(targetPath, res.sha256, res.mtimeMs);
        if (!isSamePath(targetPath, current.path)) {
          recordPersistedVersion(current.path, res.sha256, res.mtimeMs);
        }

        if (typeof res.mtimeMs === 'number' && Number.isFinite(res.mtimeMs)) {
          setFileTree((prev) => {
            const next = updateNodeMtime(prev, targetPath, res.mtimeMs!);
            if (next !== prev) {
              fileTreeRef.current = next;
            }
            return next;
          });
        }

        if (activeFileRef.current && isSamePath(activeFileRef.current, current.path)) {
          syncPersistedContent(localContent);
          const stillDirty = draftContentRef.current !== localContent;
          if (stillDirty) {
            setSaveState('dirty');
            scheduleSave(targetPath, draftContentRef.current);
          } else {
            setSaveState('idle');
            if (pendingSaveRef.current.size === 0) {
              clearRendererDirty('notes-editor', dirtyOwnerToken);
            }
          }
        } else if (pendingSaveRef.current.size === 0) {
          setSaveState('idle');
          clearRendererDirty('notes-editor', dirtyOwnerToken);
        }

        message.success('已用当前草稿覆盖保存');
        return true;
      } catch (error) {
        setSaveState('error');
        message.error(toAppUserFriendlyError(error, '覆盖保存失败'));
        return false;
      } finally {
        resolvingWriteConflictRef.current = false;
      }
    },
    [
      api,
      clearSaveTimer,
      dirtyOwnerToken,
      recordPersistedVersion,
      scheduleSave,
      syncDraftContent,
      syncPersistedContent,
      syncWriteConflict,
    ],
  );

  const openFile = useCallback(
    async (
      path: string,
      pushHistory = true,
      options?: { discardMissingTarget?: boolean },
    ): Promise<boolean> => {
      const pathKey = normalizePathKey(path);
      const switchingFiles = !activeFileRef.current || !isSamePath(activeFileRef.current, path);
      if (
        switchingFiles
        && missingTargetRef.current !== null
        && activeFileRef.current
        && isSamePath(missingTargetRef.current.path, activeFileRef.current)
      ) {
        if (!options?.discardMissingTarget) {
          message.warning('当前笔记文件已在外部被删除，请先选择重建保存或放弃修改后再切换');
          return false;
        }
        syncMissingTarget(null);
        if (pendingSaveRef.current.size === 0) {
          clearRendererDirty('notes-editor', dirtyOwnerToken);
        }
      }
      if (!switchingFiles) {
        const hasQueuedSave =
          pendingSaveRef.current.has(pathKey) ||
          (currentWriteRef.current !== null && isSamePath(currentWriteRef.current.path, path));
        const isDirty = hasQueuedSave || draftContentRef.current !== persistedContentRef.current;
        if (isDirty) {
          return false;
        }
      }

      const requestId = openRequestIdRef.current + 1;
      openRequestIdRef.current = requestId;
      // T10-03: 冲洗旧文件期间尚未开始读取新文件，绝不提前把 openingTargetPathRef 设为目标路径 B，
      // 确保旧文件 A 在写盘等待期间的新输入不会被 updateDraft 静默丢弃。
      openingTargetPathRef.current = null;
      pendingSwitchTargetRef.current = { requestId, path };

      try {
        if (switchingFiles) {
          const flushed = await flushPendingSave('open-file');
          if (requestId !== openRequestIdRef.current) {
            return false;
          }
          if (!flushed) {
            return false;
          }
        }

        // AUD-163: 冲洗旧文件与读取新文件期间均保持 openingTargetPathRef 为 null，
        // 避免 readFile 异步等待期间旧文件 A 的新编辑被 updateDraft 静默丢弃；
        // NOTES-8: 若在途期间发生了 renameNode/moveNode，pendingSwitchTargetRef.current.path 会同步改写，
        // 读取与落态均以 pendingSwitchTargetRef.current?.path 为准，并在失败时沿新路径重试。
        const pathBeforeRead = activeFileRef.current;
        const draftBeforeRead = draftContentRef.current;
        let currentTargetPath =
          pendingSwitchTargetRef.current?.requestId === requestId
            ? pendingSwitchTargetRef.current.path
            : path;
        let res = await api.readFile(currentTargetPath);
        let relocateReadRetries = 0;
        while (
          requestId === openRequestIdRef.current
          && (!res.success || typeof res.content !== 'string')
          && pendingSwitchTargetRef.current?.requestId === requestId
          && !isSamePath(pendingSwitchTargetRef.current.path, currentTargetPath)
          && relocateReadRetries < MAX_RELOCATED_WRITE_RETRIES
        ) {
          relocateReadRetries += 1;
          currentTargetPath = pendingSwitchTargetRef.current.path;
          res = await api.readFile(currentTargetPath);
        }
        if (requestId !== openRequestIdRef.current) {
          return false;
        }

        if (res.success && typeof res.content === 'string') {
          const preFlushResolvedPath =
            pendingSwitchTargetRef.current?.requestId === requestId
              ? pendingSwitchTargetRef.current.path
              : currentTargetPath;
          const hasNewDraftEditDuringRead = Boolean(
            pathBeforeRead
            && activeFileRef.current
            && isSamePath(activeFileRef.current, pathBeforeRead)
            && draftContentRef.current !== draftBeforeRead,
          );
          const hasPendingNonMissingSave = Boolean(
            !missingTargetRef.current
            && (pendingSaveRef.current.size > 0 || currentWritePromiseRef.current !== null),
          );
          if (hasNewDraftEditDuringRead || hasPendingNonMissingSave) {
            const wasSameFile = Boolean(
              activeFileRef.current && isSamePath(activeFileRef.current, preFlushResolvedPath),
            );
            const draftBeforePostReadFlush = draftContentRef.current;
            const flushedPostRead = await flushPendingSave('open-file-post-read');
            if (requestId !== openRequestIdRef.current || !flushedPostRead) {
              return false;
            }
            if (
              draftContentRef.current !== draftBeforePostReadFlush
              || (missingTargetRef.current && hasNewDraftEditDuringRead)
              || (
                !missingTargetRef.current
                && (
                  pendingSaveRef.current.size > 0
                  || currentWritePromiseRef.current !== null
                  || (
                    activeFileRef.current
                    && isSamePath(activeFileRef.current, pathBeforeRead ?? activeFileRef.current)
                    && draftContentRef.current !== persistedContentRef.current
                  )
                )
              )
            ) {
              return false;
            }
            if (wasSameFile) {
              return true;
            }
          }

          const resolvedPath =
            pendingSwitchTargetRef.current?.requestId === requestId
              ? pendingSwitchTargetRef.current.path
              : preFlushResolvedPath;
          const resolvedPathKey = normalizePathKey(resolvedPath);

          syncMissingTarget(null);
          syncWriteConflict(null);
          syncActiveFile(resolvedPath);
          syncDraftContent(res.content);
          syncPersistedContent(res.content);
          recordPersistedVersion(resolvedPath, res.sha256, res.mtimeMs);
          const hasPending = pendingSaveRef.current.has(resolvedPathKey);
          setSaveState(hasPending ? 'dirty' : 'idle');
          if (!hasPending && pendingSaveRef.current.size === 0) {
            clearRendererDirty('notes-editor', dirtyOwnerToken);
          }
          if (!isFigmaNotesPreview()) {
            writeLastActiveFile('notes', resolvedPath);
          }
          if (pushHistory) {
            updateNavigation((prev) => {
              const prefix = prev.stack.slice(0, prev.index + 1);
              const lastPath = prefix[prefix.length - 1];
              if (lastPath && isSamePath(lastPath, resolvedPath)) {
                return prev;
              }
              const stack = [...prefix, resolvedPath];
              return { stack, index: stack.length - 1 };
            });
          }
          return true;
        }

        message.error(toAppUserFriendlyError(res.error, '读取笔记内容失败'));
        return false;
      } catch (error) {
        if (requestId !== openRequestIdRef.current) {
          return false;
        }
        message.error(toAppUserFriendlyError(error, '读取笔记内容失败'));
        return false;
      } finally {
        if (pendingSwitchTargetRef.current?.requestId === requestId) {
          pendingSwitchTargetRef.current = null;
        }
        if (requestId === openRequestIdRef.current) {
          openingTargetPathRef.current = null;
        }
      }
    },
    [api, dirtyOwnerToken, flushPendingSave, recordPersistedVersion, syncActiveFile, syncDraftContent, syncMissingTarget, syncPersistedContent, syncWriteConflict, updateNavigation],
  );

  const saveFile = useCallback(
    (path: string, content: string) => {
      if (switchingRootRef.current) {
        return;
      }
      if (openingTargetPathRef.current && !isSamePath(openingTargetPathRef.current, path)) {
        return;
      }

      if (activeFileRef.current && isSamePath(activeFileRef.current, path)) {
        syncDraftContent(content);
      }

      if (missingTargetRef.current && isSamePath(missingTargetRef.current.path, path)) {
        syncMissingTarget({ path, content });
        setSaveState('error');
        return;
      }

      if (writeConflictRef.current && isSamePath(writeConflictRef.current.path, path)) {
        syncWriteConflict({
          ...writeConflictRef.current,
          localContent: content,
        });
        setSaveState('error');
        markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
        return;
      }

      const activeWriteMatches = Boolean(
        currentWriteRef.current && isSamePath(currentWriteRef.current.path, path),
      );
      if (
        activeFileRef.current
        && isSamePath(activeFileRef.current, path)
        && content === persistedContentRef.current
        && (!activeWriteMatches || content === currentWriteRef.current?.content)
      ) {
        pendingSaveRef.current.delete(normalizePathKey(path));
        if (pendingSaveRef.current.size === 0) {
          clearSaveTimer();
          setSaveState(currentWritePromiseRef.current ? 'saving' : 'idle');
          clearRendererDirty('notes-editor', dirtyOwnerToken);
        }
        return;
      }

      setSaveState('dirty');
      markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
      scheduleSave(path, content);
    },
    [clearSaveTimer, dirtyOwnerToken, scheduleSave, syncDraftContent, syncMissingTarget, syncWriteConflict],
  );

  const updateDraft = useCallback(
    (path: string, content: string) => {
      if (switchingRootRef.current) {
        return;
      }
      if (isExternalAgentWriteBlocked()) {
        return;
      }
      if (openingTargetPathRef.current && !isSamePath(openingTargetPathRef.current, path)) {
        return;
      }
      if (!activeFileRef.current || !isSamePath(activeFileRef.current, path)) {
        return;
      }

      syncDraftContent(content);

      if (missingTargetRef.current && isSamePath(missingTargetRef.current.path, path)) {
        syncMissingTarget({ path, content });
        setSaveState('error');
        return;
      }

      if (writeConflictRef.current && isSamePath(writeConflictRef.current.path, path)) {
        syncWriteConflict({
          ...writeConflictRef.current,
          localContent: content,
        });
        setSaveState('error');
        markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
        return;
      }

      const activeWriteMatches = Boolean(
        currentWriteRef.current && isSamePath(currentWriteRef.current.path, path),
      );
      if (
        content === persistedContentRef.current
        && (!activeWriteMatches || content === currentWriteRef.current?.content)
      ) {
        pendingSaveRef.current.delete(normalizePathKey(path));
        if (pendingSaveRef.current.size === 0) {
          clearSaveTimer();
          setSaveState(currentWritePromiseRef.current ? 'saving' : 'idle');
          clearRendererDirty('notes-editor', dirtyOwnerToken);
        }
        return;
      }

      setSaveState('dirty');
      markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
      scheduleSave(path, content);
    },
    [clearSaveTimer, dirtyOwnerToken, scheduleSave, syncDraftContent, syncMissingTarget, syncWriteConflict],
  );

  const createFile = useCallback(
    async (path: string, type: 'file' | 'directory') => {
      const res = await api.create(path, type);
      if (!res.success) {
        message.error(toAppUserFriendlyError(res.error, '新建笔记或文件夹失败'));
        return false;
      }

      await loadTree();
      if (type === 'file') {
        await openFile(path);
      }
      return true;
    },
    [api, loadTree, openFile],
  );

  const renameNode = useCallback(
    async (oldPath: string, newPath: string) => {
      const flushed = await flushPendingSave('rename');
      if (!flushed) return false;

      const res = await api.rename(oldPath, newPath);
      if (!res.success) {
        message.error(toAppUserFriendlyError(res.error, '重命名失败'));
        return false;
      }

      rewriteTrackedPaths(oldPath, newPath);
      await loadTree();
      return true;
    },
    [api, flushPendingSave, loadTree, rewriteTrackedPaths],
  );

  const deleteNode = useCallback(
    async (path: string) => {
      const flushed = await flushPendingSave('delete');
      if (!flushed) {
        lastDeleteUndoTokenRef.current = null;
        return false;
      }

      const wasActiveAffected = Boolean(activeFileRef.current && isWithinPrefix(activeFileRef.current, path));
      const prevLeaves = flattenLeafPaths(fileTreeRef.current);
      const deletedIndex = activeFileRef.current
        ? prevLeaves.findIndex((item) => isSamePath(item, activeFileRef.current!))
        : -1;

      const res = await api.delete(path);
      if (!res.success) {
        lastDeleteUndoTokenRef.current = null;
        message.error(toAppUserFriendlyError(res.error, '删除失败'));
        return false;
      }

      lastDeleteUndoTokenRef.current = res.undoToken ?? null;
      cancelPendingSaveForPrefix(path);
      openRequestIdRef.current += 1;
      openingTargetPathRef.current = null;
      pendingSwitchTargetRef.current = null;
      clearSelectionForPrefix(path);
      const nextTree = await loadTreeNodes();
      if (wasActiveAffected && nextTree) {
        const nextLeaves = flattenLeafPaths(nextTree);
        if (nextLeaves.length > 0) {
          const targetIdx = deletedIndex >= 0 ? Math.min(deletedIndex, nextLeaves.length - 1) : 0;
          await openFile(nextLeaves[targetIdx], false);
        }
      }
      return true;
    },
    [api, cancelPendingSaveForPrefix, clearSelectionForPrefix, flushPendingSave, loadTreeNodes, openFile],
  );

  const consumeLastDeleteUndoToken = useCallback(() => {
    const token = lastDeleteUndoTokenRef.current;
    lastDeleteUndoTokenRef.current = null;
    return token;
  }, []);

  const deleteFolderKeepNotes = useCallback(
    async (folderPath: string): Promise<{ success: boolean; movedCount?: number; undoToken?: string }> => {
      if (typeof api.deleteFolderKeepNotes !== 'function') {
        message.error('当前环境不支持仅删除文件夹');
        return { success: false };
      }
      const flushed = await flushPendingSave('delete');
      if (!flushed) return { success: false };

      const res = await api.deleteFolderKeepNotes(folderPath);
      if (!res.success) {
        message.error(toAppUserFriendlyError(res.error, '删除文件夹失败'));
        return { success: false };
      }

      cancelPendingSaveForPrefix(folderPath);
      openRequestIdRef.current += 1;
      openingTargetPathRef.current = null;
      pendingSwitchTargetRef.current = null;
      clearSelectionForPrefix(folderPath);
      await loadTreeNodes();
      return {
        success: true,
        movedCount: res.movedCount,
        undoToken: res.undoToken,
      };
    },
    [api, cancelPendingSaveForPrefix, clearSelectionForPrefix, flushPendingSave, loadTreeNodes],
  );

  const undoDelete = useCallback(
    async (undoToken: string): Promise<{ success: boolean; restoredPath?: string; restoredCount?: number }> => {
      if (typeof api.undoDelete !== 'function') {
        message.error('当前环境不支持撤销删除');
        return { success: false };
      }
      const flushed = await flushPendingSave('save');
      if (!flushed) return { success: false };

      try {
        const res = await api.undoDelete(undoToken);
        if (!res.success) {
          message.error(toAppUserFriendlyError(res.error, '撤销删除失败'));
          return { success: false };
        }

        await loadTreeNodes();
        if (res.restoredPath && res.restoredPath.toLowerCase().endsWith('.md')) {
          await openFile(res.restoredPath, false);
        }
        return {
          success: true,
          restoredPath: res.restoredPath,
          restoredCount: res.restoredCount,
        };
      } catch (error) {
        message.error(toAppUserFriendlyError(error, '撤销删除失败'));
        return { success: false };
      }
    },
    [api, flushPendingSave, loadTreeNodes, openFile],
  );

  const moveNode = useCallback(
    async (sourcePath: string, targetPath: string) => {
      const flushed = await flushPendingSave('move');
      if (!flushed) return false;

      const res = await api.move(sourcePath, targetPath);
      if (!res.success) {
        message.error(toAppUserFriendlyError(res.error, '移动失败'));
        return false;
      }

      rewriteTrackedPaths(sourcePath, targetPath);
      await loadTree();
      return true;
    },
    [api, flushPendingSave, loadTree, rewriteTrackedPaths],
  );

  const setRoot = useCallback(
    async (nextRoot: string, options?: { beforeSwitch?: () => Promise<void> }) => {
      if (switchingRootRef.current) return false;
      switchingRootRef.current = true;
      try {
        const flushed = await flushPendingSave('set-root');
        if (!flushed) return false;

        if (options?.beforeSwitch) {
          await options.beforeSwitch();
        }

        const res = await api.setRoot(nextRoot);
        if (!res.success) {
          message.error(toAppUserFriendlyError(res.error, '更换笔记文件夹失败'));
          return false;
        }

        pendingSaveRef.current.clear();
        persistedVersionByPathRef.current.clear();
        persistedSha256Ref.current = null;
        persistedMtimeMsRef.current = null;
        syncMissingTarget(null);
        syncWriteConflict(null);
        clearRendererDirty('notes-editor', dirtyOwnerToken);
        openRequestIdRef.current += 1;
        openingTargetPathRef.current = null;
        pendingSwitchTargetRef.current = null;
        clearSaveTimer();
        setRootPath(res.rootPath || nextRoot);
        syncActiveFile(null);
        writeLastActiveFile('notes', null);
        syncDraftContent('');
        syncPersistedContent('');
        setSaveState('idle');
        updateNavigation(EMPTY_NAVIGATION);
        await loadTree();
        return true;
      } finally {
        switchingRootRef.current = false;
      }
    },
    [api, clearSaveTimer, dirtyOwnerToken, flushPendingSave, loadTree, syncActiveFile, syncDraftContent, syncMissingTarget, syncPersistedContent, syncWriteConflict, updateNavigation],
  );

  const canBack = useMemo(() => nav.index > 0, [nav.index]);
  const canForward = useMemo(() => nav.index >= 0 && nav.index < nav.stack.length - 1, [nav.index, nav.stack.length]);

  const back = useCallback(async () => {
    const currentNav = navRef.current;
    if (currentNav.index <= 0) return;

    const nextIndex = currentNav.index - 1;
    const path = currentNav.stack[nextIndex];
    if (!path) return;

    const opened = await openFile(path, false);
    if (opened) {
      updateNavigation({ stack: currentNav.stack, index: nextIndex });
    }
  }, [openFile, updateNavigation]);

  const forward = useCallback(async () => {
    const currentNav = navRef.current;
    if (currentNav.index >= currentNav.stack.length - 1) return;

    const nextIndex = currentNav.index + 1;
    const path = currentNav.stack[nextIndex];
    if (!path) return;

    const opened = await openFile(path, false);
    if (opened) {
      updateNavigation({ stack: currentNav.stack, index: nextIndex });
    }
  }, [openFile, updateNavigation]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  const reconcileFromDisk = useCallback(async (forceReload = false) => {
    if (!forceReload && activeForceReloadCountRef.current > 0) {
      return;
    }
    if (forceReload) {
      // 在任何 await 之前同步递增代次并清空待存队列、定时器与冲突状态，
      // 确保非强制刷新无法抢占且在途旧写盘回调不会污染本次重载结果。
      forceReloadEpochRef.current += 1;
      activeForceReloadCountRef.current += 1;
      if (forceUndoInProgressRef.current) {
        reloadedDuringForceUndoRef.current = true;
      }
      clearSaveTimer();
      pendingSaveRef.current.clear();
      persistedVersionByPathRef.current.clear();
      persistedSha256Ref.current = null;
      persistedMtimeMsRef.current = null;
      syncWriteConflict(null);
      syncMissingTarget(null);
      clearRendererDirty('notes-editor', dirtyOwnerToken);
    }
    const refreshSeq = ++externalRefreshSeqRef.current;
    const openSeqAtEvent = openRequestIdRef.current;
    try {
      const nextTree = await loadTreeNodes();
      if (refreshSeq !== externalRefreshSeqRef.current || (!forceReload && openSeqAtEvent !== openRequestIdRef.current)) {
        return;
      }
      const currentPath = activeFileRef.current;
      const isClean =
        !missingTargetRef.current
        && !writeConflictRef.current
        && draftContentRef.current === persistedContentRef.current
        && pendingSaveRef.current.size === 0
        && !currentWritePromiseRef.current;
      if (!currentPath) {
        if (forceReload) {
          setSaveState('idle');
        }
        return;
      }
      if (!forceReload && !isClean) {
        return;
      }
      if (nextTree && !hasPathInTree(nextTree, currentPath)) {
        syncActiveFile(null);
        syncDraftContent('');
        syncPersistedContent('');
        persistedSha256Ref.current = null;
        persistedMtimeMsRef.current = null;
        setSaveState('idle');
        return;
      }
      const openSeq = openRequestIdRef.current;
      const res = await api.readFile(currentPath);
      if (refreshSeq !== externalRefreshSeqRef.current || openSeq !== openRequestIdRef.current) {
        return;
      }
      if (
        res.success
        && typeof res.content === 'string'
        && activeFileRef.current
        && isSamePath(activeFileRef.current, currentPath)
        && (forceReload || (
          !missingTargetRef.current
          && !writeConflictRef.current
          && draftContentRef.current === persistedContentRef.current
          && pendingSaveRef.current.size === 0
          && !currentWritePromiseRef.current
        ))
      ) {
        recordPersistedVersion(currentPath, res.sha256, res.mtimeMs);
        if (forceReload || res.content !== persistedContentRef.current) {
          syncDraftContent(res.content);
          syncPersistedContent(res.content);
          if (forceReload) {
            setSaveState('idle');
            clearRendererDirty('notes-editor', dirtyOwnerToken);
          }
        }
      }
    } catch {
      // 忽略后台外部变更同步时的瞬时错误
    } finally {
      if (forceReload) {
        activeForceReloadCountRef.current = Math.max(0, activeForceReloadCountRef.current - 1);
      }
    }
  }, [api, clearSaveTimer, dirtyOwnerToken, loadTreeNodes, recordPersistedVersion, syncActiveFile, syncDraftContent, syncMissingTarget, syncPersistedContent, syncWriteConflict]);

  useEffect(() => {
    return registerExternalForceUndoParticipant(dirtyOwnerToken, {
      prepareBeforeForceUndo: async () => {
        forceUndoInProgressRef.current = true;
        reloadedDuringForceUndoRef.current = false;
        clearSaveTimer();
        const inflight = currentWritePromiseRef.current;
        if (inflight) {
          let timer: ReturnType<typeof setTimeout> | null = null;
          try {
            await Promise.race([
              inflight.then(() => undefined, () => undefined),
              new Promise<void>((resolve) => {
                timer = setTimeout(resolve, 4_000);
              }),
            ]);
          } finally {
            if (timer !== null) {
              clearTimeout(timer);
            }
          }
        }
      },
      finishAfterForceUndo: (succeeded) => {
        forceUndoInProgressRef.current = false;
        if (succeeded) {
          if (!reloadedDuringForceUndoRef.current) {
            void reconcileFromDisk(true);
          }
          return;
        }
        const currentPath = activeFileRef.current;
        const hasUnsavedDraft =
          pendingSaveRef.current.size > 0
          || (Boolean(currentPath) && draftContentRef.current !== persistedContentRef.current);
        if (hasUnsavedDraft) {
          markRendererDirty('notes-editor', '本地笔记', dirtyOwnerToken);
          if (
            currentPath
            && !writeConflictRef.current
            && !missingTargetRef.current
            && pendingSaveRef.current.size > 0
          ) {
            clearSaveTimer();
            saveTimerRef.current = window.setTimeout(() => {
              void flushPendingSaveRef.current('debounce');
            }, SAVE_DEBOUNCE_MS);
          }
        }
      },
    });
  }, [clearSaveTimer, dirtyOwnerToken, reconcileFromDisk]);

  useEffect(() => {
    setIsExternalLeaseLocked(isExternalAgentWriteBlocked());
    return subscribeExternalAgentLeaseState(() => {
      setIsExternalLeaseLocked(isExternalAgentWriteBlocked());
    });
  }, []);

  useEffect(() => {
    const wasLocked = prevExternalLeaseLockedRef.current;
    prevExternalLeaseLockedRef.current = isExternalLeaseLocked;
    if (wasLocked && !isExternalLeaseLocked) {
      void reconcileFromDisk(false);
    }
  }, [isExternalLeaseLocked, reconcileFromDisk]);

  useEffect(() => {
    const unsubscribe = api.onChanged?.((payload?: { forceReload?: boolean }) => {
      void reconcileFromDisk(Boolean(payload && payload.forceReload));
    });
    return () => {
      unsubscribe?.();
    };
  }, [api, reconcileFromDisk]);

  useEffect(() => {
    const unsubscribeBeforeQuit = window.electronAPI?.onBeforeQuitFlush?.(async () => {
      await flushPendingSave('before-quit');
    });
    const handlePageHide = () => {
      if (pendingSaveRef.current.size > 0 || saveTimerRef.current !== null) {
        void flushPendingSave('pagehide');
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      unsubscribeBeforeQuit?.();
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [flushPendingSave]);

  useEffect(() => {
    flushPendingSaveRef.current = flushPendingSave;
  }, [flushPendingSave]);

  useEffect(() => {
    const pendingSaves = pendingSaveRef.current;
    const ownerToken = dirtyOwnerTokenRef.current;
    return () => {
      const hasPendingWork =
        pendingSaves.size > 0
        || currentWritePromiseRef.current !== null
        || saveTimerRef.current !== null;
      clearSaveTimer();
      const flushPromise = flushPendingSave('unmount');
      if (hasPendingWork) {
        trackInflightRendererFlush('notes-editor', flushPromise);
      }
      void flushPromise.finally(() => {
        clearRendererDirty('notes-editor', ownerToken);
      });
    };
  }, [clearSaveTimer, flushPendingSave]);

  return {
    rootPath,
    fileTree,
    activeFile,
    draftContent,
    persistedContent,
    fileContent: draftContent,
    isLoading,
    isSaving: saveState === 'saving',
    saveState,
    isExternalLeaseLocked,
    missingTarget,
    writeConflict,
    loadTree,
    openFile,
    saveFile,
    updateDraft,
    flushPendingSave,
    recreateMissingTarget,
    discardMissingTarget,
    resolveWriteConflict,
    createFile,
    renameNode,
    deleteNode,
    consumeLastDeleteUndoToken,
    deleteFolderKeepNotes,
    undoDelete,
    moveNode,
    setRoot,
    canBack,
    canForward,
    back,
    forward,
    setFileContent: syncDraftContent,
  };
};
