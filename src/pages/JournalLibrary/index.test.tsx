import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useJournalLibrary } from './hooks/useJournalLibrary';
import { DB_UPDATED_EVENT } from '../../services/dbEvents';
import * as settingsSnapshot from '../../services/settingsSnapshot';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import {
  getDirtyRendererState,
  getInflightRendererFlushCount,
  resetExternalAgentLeaseStateForTests,
  setExternalAgentLeaseState,
  waitForInflightRendererFlushes,
} from '../../services/externalAgentLeaseState';

const readDirMock = vi.fn();
const readFileMock = vi.fn();
const writeFileMock = vi.fn();
const searchMock = vi.fn();
const upsertEntryMock = vi.fn();
const saveConflictBackupMock = vi.fn();
const getMetaMock = vi.fn();
const updateMetaMock = vi.fn();
let onChangedCallback: (() => void) | null = null;

vi.mock('../../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => ({
    readDir: readDirMock,
    readFile: readFileMock,
    writeFile: writeFileMock,
    search: searchMock,
    getRoot: vi.fn(async () => 'C:\\Journals'),
    openRoot: vi.fn(async () => ({ success: true })),
    openPath: vi.fn(async () => ({ success: true })),
    reveal: vi.fn(async () => ({ success: true })),
    upsertEntry: upsertEntryMock,
    saveConflictBackup: saveConflictBackupMock,
    getMeta: getMetaMock,
    updateMeta: updateMetaMock,
    onChanged: (cb: () => void) => {
      onChangedCallback = cb;
      return () => {
        if (onChangedCallback === cb) onChangedCallback = null;
      };
    },
  }),
}));

describe('useJournalLibrary NOTES-2 before-quit flush', () => {
  beforeEach(() => {
    resetExternalAgentLeaseStateForTests();
    vi.useFakeTimers();
    localStorage.clear();
    readDirMock.mockReset();
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      todayDate: '2026-03-18',
      data: [
        {
          key: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
          title: '2026-03-18.md',
          isLeaf: true,
          type: 'file',
        },
      ],
    });
    readFileMock.mockReset();
    readFileMock.mockResolvedValue({ success: true, content: '初始日记内容' });
    writeFileMock.mockReset();
    writeFileMock.mockResolvedValue({ success: true, updatedAt: '2026-03-18T12:00:00.000Z' });
    saveConflictBackupMock.mockReset();
    saveConflictBackupMock.mockResolvedValue({ success: true, backupPath: 'C:\\Journals\\.conflicts\\backup.md' });
    getMetaMock.mockReset();
    getMetaMock.mockResolvedValue({ success: true, meta: {} });
    updateMetaMock.mockReset();
    updateMetaMock.mockResolvedValue({ success: true, updatedAt: '2026-03-18T12:00:00.000Z' });
    vi.spyOn(settingsSnapshot, 'readSettingsSnapshot').mockResolvedValue(DEFAULT_SETTINGS);
  });

  afterEach(() => {
    resetExternalAgentLeaseStateForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('NOTES-2: flushes pending debounced journal edits immediately on before-quit flush handshake', async () => {
    let capturedQuitFlush: (() => Promise<void> | void) | null = null;
    const prevElectronAPI = (window as { electronAPI?: unknown }).electronAPI;
    (window as { electronAPI?: unknown }).electronAPI = {
      onBeforeQuitFlush: vi.fn((cb: () => Promise<void> | void) => {
        capturedQuitFlush = cb;
        return () => {
          if (capturedQuitFlush === cb) capturedQuitFlush = null;
        };
      }),
    };

    try {
      const { result, unmount } = renderHook(() => useJournalLibrary());

      await act(async () => {
        await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
      });

      act(() => {
        result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '退出前最后 100ms 写的日记');
      });

      // Debounce timer (320ms) has not elapsed yet
      expect(writeFileMock).not.toHaveBeenCalled();
      expect(capturedQuitFlush).toBeTypeOf('function');

      await act(async () => {
        await capturedQuitFlush!();
      });

      expect(writeFileMock).toHaveBeenCalledTimes(1);
      expect(writeFileMock).toHaveBeenCalledWith(
        'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
        '退出前最后 100ms 写的日记',
      );

      unmount();
      expect(capturedQuitFlush).toBeNull();
    } finally {
      (window as { electronAPI?: unknown }).electronAPI = prevElectronAPI;
    }
  });

  it('T10-02: preserves unsaved journal draft and aborts openFile when blocked by external write lease', async () => {
    vi.useRealTimers();
    readFileMock.mockImplementation(async (filePath: string) => ({
      success: true,
      content: filePath.endsWith('2026-03-17.md') ? '17日正文' : '18日正文',
    }));

    const { result } = renderHook(() => useJournalLibrary());

    await act(async () => {
      await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    act(() => {
      result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '18日未保存草稿');
    });

    writeFileMock.mockResolvedValueOnce({
      success: false,
      code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      error: 'EXTERNAL_WRITE_LEASE_ACTIVE',
    });
    readFileMock.mockClear();

    await act(async () => {
      const switched = await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
      expect(switched).toBe(false);
    });

    expect(readFileMock).not.toHaveBeenCalled();
    expect(result.current.activeFile).toBe('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    expect(result.current.draftContent).toBe('18日未保存草稿');
    expect(result.current.saveState).toBe('error');

    writeFileMock.mockResolvedValueOnce({ success: true, updatedAt: '2026-03-18T12:05:00.000Z' });
    await act(async () => {
      const switched = await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
      expect(switched).toBe(true);
    });

    expect(writeFileMock).toHaveBeenLastCalledWith(
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      '18日未保存草稿',
    );
    expect(result.current.activeFile).toBe('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
    expect(result.current.draftContent).toBe('17日正文');
  });

  it('T10-03: preserves keystrokes typed into current journal while openFile is flushing', async () => {
    vi.useRealTimers();
    readFileMock.mockImplementation(async (filePath: string) => ({
      success: true,
      content: filePath.endsWith('2026-03-17.md') ? '17日正文' : '18日初稿',
    }));

    let resolveFirstWrite!: (res: { success: boolean; updatedAt?: string; error?: string }) => void;
    writeFileMock
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveFirstWrite = resolve;
      }))
      .mockResolvedValueOnce({ success: true, updatedAt: '2026-03-18T12:06:00.000Z' });

    const { result } = renderHook(() => useJournalLibrary());

    await act(async () => {
      await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    act(() => {
      result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '18日v1');
    });

    let openNextPromise!: Promise<boolean>;
    act(() => {
      openNextPromise = result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // User types more while 18日v1 is flushing -> must NOT be discarded
    act(() => {
      result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '18日v2-冲洗期新增');
    });

    await act(async () => {
      resolveFirstWrite({ success: true, updatedAt: '2026-03-18T12:05:00.000Z' });
      const opened = await openNextPromise;
      expect(opened).toBe(true);
    });

    expect(writeFileMock).toHaveBeenNthCalledWith(
      1,
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      '18日v1',
    );
    expect(writeFileMock).toHaveBeenNthCalledWith(
      2,
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      '18日v2-冲洗期新增',
      { expectedUpdatedAt: '2026-03-18T12:05:00.000Z' },
    );
    expect(result.current.activeFile).toBe('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
  });

  it('T10-04: tracks unrecognized and external-modified conflict metadata and supports dismissal', async () => {
    vi.useRealTimers();
    const unrecognizedConflict = {
      kind: 'unrecognized-file' as const,
      date: '2026-03-19',
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-19.md',
      detectedAt: '2026-03-18T12:00:00.000Z',
    };
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      todayDate: '2026-03-18',
      conflicts: [unrecognizedConflict],
      data: [
        {
          key: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
          title: '2026-03-18.md',
          isLeaf: true,
          type: 'file',
        },
      ],
    });
    const backupConflict = {
      kind: 'external-modified' as const,
      date: '2026-03-18',
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      backupPath: 'C:\\Journals\\.conflicts\\2026-03-18.conflict-123.md',
      detectedAt: '2026-03-18T12:01:00.000Z',
    };
    readFileMock.mockResolvedValue({
      success: true,
      content: 'DB 主库正文',
      conflict: backupConflict,
    });

    const { result } = renderHook(() => useJournalLibrary());

    await act(async () => {
      await result.current.loadTree();
    });
    expect(result.current.mirrorConflicts).toEqual([unrecognizedConflict]);

    await act(async () => {
      await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    expect(result.current.draftContent).toBe('DB 主库正文');
    expect(result.current.lastMirrorConflict).toEqual(backupConflict);

    act(() => {
      result.current.dismissMirrorConflict();
    });
    expect(result.current.lastMirrorConflict).toBeNull();
    expect(result.current.mirrorConflicts).toEqual([]);
  });

  it('T10-07: rejects stale/late DB_UPDATED_EVENT and getMeta broadcasts from reverting confirmed mood/starred edits', async () => {
    vi.useRealTimers();
    getMetaMock.mockResolvedValue({
      success: true,
      meta: {
        '2026-03-18': { mood: '平静', starred: false, updatedAt: '2026-03-18T10:00:00.000Z' },
      },
    });
    updateMetaMock.mockResolvedValueOnce({
      success: true,
      updatedAt: '2026-03-18T10:00:05.000Z',
    });

    const { result } = renderHook(() => useJournalLibrary());
    await act(async () => {
      await result.current.loadTree();
    });
    expect(result.current.metaByDate['2026-03-18']).toMatchObject({
      mood: '平静',
      starred: false,
    });

    await act(async () => {
      const ok = await result.current.updateJournalMeta('2026-03-18', { mood: '开心', starred: true });
      expect(ok).toBe(true);
    });
    expect(result.current.metaByDate['2026-03-18']).toMatchObject({
      mood: '开心',
      starred: true,
      updatedAt: '2026-03-18T10:00:05.000Z',
    });

    // 1) Late DB_UPDATED_EVENT with older updatedAt (10:00:01 < 10:00:05) must NOT revert mood/starred
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'journals',
          value: {
            '2026-03-18': {
              date: '2026-03-18',
              lifeLog: '旧快照',
              mood: '平静',
              starred: false,
              updatedAt: '2026-03-18T10:00:01.000Z',
            },
          },
        },
      }));
    });
    expect(result.current.metaByDate['2026-03-18']).toMatchObject({
      mood: '开心',
      starred: true,
    });

    // 2) Same-millisecond or unstamped DB_UPDATED_EVENT must NOT revert confirmed local edit
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'journals',
          value: {
            '2026-03-18': {
              date: '2026-03-18',
              lifeLog: '同毫秒旧快照',
              mood: '低落',
              starred: false,
              updatedAt: '2026-03-18T10:00:05.000Z',
            },
          },
        },
      }));
    });
    expect(result.current.metaByDate['2026-03-18']).toMatchObject({
      mood: '开心',
      starred: true,
    });

    // 3) Late getMeta with older updatedAt must NOT revert confirmed local edit
    getMetaMock.mockResolvedValueOnce({
      success: true,
      meta: {
        '2026-03-18': { mood: '平静', starred: false, updatedAt: '2026-03-18T10:00:02.000Z' },
      },
    });
    await act(async () => {
      await result.current.loadTree();
    });
    expect(result.current.metaByDate['2026-03-18']).toMatchObject({
      mood: '开心',
      starred: true,
    });

    // 4) Strictly newer DB_UPDATED_EVENT (10:01:00 > 10:00:05) DOES apply and normalizes empty mood
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'journals',
          value: {
            '2026-03-18': {
              date: '2026-03-18',
              lifeLog: '新快照',
              mood: '  ',
              starred: false,
              updatedAt: '2026-03-18T10:01:00.000Z',
            },
          },
        },
      }));
    });
    expect(result.current.metaByDate['2026-03-18']).toEqual({
      mood: undefined,
      starred: false,
      updatedAt: '2026-03-18T10:01:00.000Z',
    });
  });

  it('T10-10: keeps journal-library-editor dirty and tracks inflight unmount flush until writeFile succeeds', async () => {
    vi.useRealTimers();
    let resolveUnmountWrite!: (res: { success: boolean; updatedAt?: string }) => void;
    writeFileMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveUnmountWrite = resolve;
      }),
    );

    const registeredHandlers = new Set<() => Promise<void> | void>();
    const prevElectronAPI = (window as { electronAPI?: unknown }).electronAPI;
    (window as { electronAPI?: unknown }).electronAPI = {
      onBeforeQuitFlush: vi.fn((cb: () => Promise<void> | void) => {
        registeredHandlers.add(cb);
        return () => {
          registeredHandlers.delete(cb);
        };
      }),
    };

    try {
      const { result, unmount } = renderHook(() => useJournalLibrary());
      await act(async () => {
        await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
      });

      act(() => {
        result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '离开前最后一刻写的日记');
      });
      expect(getDirtyRendererState().dirtySourceIds).toContain('journal-library-editor');

      unmount();

      expect(writeFileMock).toHaveBeenCalledWith(
        'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
        '离开前最后一刻写的日记',
      );
      expect(getDirtyRendererState().dirtySourceIds).toContain('journal-library-editor');
      expect(getInflightRendererFlushCount()).toBe(1);
      expect(registeredHandlers.size).toBe(1);

      let waitDone = false;
      const waitPromise = waitForInflightRendererFlushes().then(() => {
        waitDone = true;
      });
      await Promise.resolve();
      expect(waitDone).toBe(false);

      await act(async () => {
        resolveUnmountWrite({ success: true, updatedAt: '2026-03-18T12:10:00.000Z' });
        await waitPromise;
      });

      expect(waitDone).toBe(true);
      expect(getDirtyRendererState().dirtySourceIds).not.toContain('journal-library-editor');
      expect(getInflightRendererFlushCount()).toBe(0);
      expect(registeredHandlers.size).toBe(0);
    } finally {
      (window as { electronAPI?: unknown }).electronAPI = prevElectronAPI;
    }
  });

  it('LM-025: enters writeConflict on JOURNAL_CONFLICT, blocks auto-overwrite, and resolves both keep-external and overwrite-local', async () => {
    vi.useRealTimers();
    readFileMock.mockResolvedValue({
      success: true,
      content: '初始版本',
      updatedAt: '2026-03-18T10:00:00.000Z',
      sha256: 'sha-init',
    });
    const { result } = renderHook(() => useJournalLibrary());

    await act(async () => {
      await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    act(() => {
      result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '本地草稿 A');
    });

    writeFileMock.mockResolvedValueOnce({
      success: false,
      code: 'JOURNAL_CONFLICT',
      error: 'conflict',
      writeConflict: {
        kind: 'concurrent-edit',
        date: '2026-03-18',
        latestContent: '外部新版 B',
        latestUpdatedAt: '2026-03-18T10:05:00.000Z',
        latestSha256: 'sha-external',
        backupPath: 'C:\\Journals\\.conflicts\\2026-03-18.conflict-1.md',
        detectedAt: '2026-03-18T10:05:01.000Z',
      },
    });

    await act(async () => {
      const flushed = await result.current.flushPendingSave('manual');
      expect(flushed).toBe(false);
    });
    expect(result.current.writeConflict?.conflict.latestContent).toBe('外部新版 B');
    expect(result.current.saveState).toBe('error');

    // Keep external backs up discarded local draft and adopts external version
    await act(async () => {
      const ok = await result.current.resolveWriteConflict('keep-external');
      expect(ok).toBe(true);
    });
    expect(saveConflictBackupMock).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-03-18',
      content: '本地草稿 A',
    }));
    expect(result.current.writeConflict).toBeNull();
    expect(result.current.draftContent).toBe('外部新版 B');

    // Trigger conflict again and overwrite-local
    act(() => {
      result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '本地覆盖 C');
    });
    writeFileMock.mockResolvedValueOnce({
      success: false,
      code: 'JOURNAL_CONFLICT',
      error: 'conflict',
      writeConflict: {
        kind: 'concurrent-edit',
        date: '2026-03-18',
        latestContent: '外部新版 D',
        latestUpdatedAt: '2026-03-18T10:08:00.000Z',
        latestSha256: 'sha-external-2',
        detectedAt: '2026-03-18T10:08:01.000Z',
      },
    });
    await act(async () => {
      await result.current.flushPendingSave('manual');
    });
    writeFileMock.mockResolvedValueOnce({
      success: true,
      updatedAt: '2026-03-18T10:09:00.000Z',
      sha256: 'sha-local-c',
    });
    await act(async () => {
      const ok = await result.current.resolveWriteConflict('overwrite-local');
      expect(ok).toBe(true);
    });
    expect(writeFileMock).toHaveBeenLastCalledWith(
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      '本地覆盖 C',
      { forceOverwrite: true },
    );
    expect(result.current.writeConflict).toBeNull();
    expect(result.current.saveState).toBe('idle');
  });

  it('UI-02: releases failed unmount dirty claim by ownerToken without clobbering a newly mounted instance', async () => {
    vi.useRealTimers();
    let resolveFirstUnmount!: (res: { success: boolean; code?: string; error?: string }) => void;
    writeFileMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFirstUnmount = resolve;
      }),
    );

    const first = renderHook(() => useJournalLibrary());
    await act(async () => {
      await first.result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    act(() => {
      first.result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', 'first-draft');
    });
    first.unmount();

    const second = renderHook(() => useJournalLibrary());
    await act(async () => {
      await second.result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    act(() => {
      second.result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', 'second-draft');
    });

    await act(async () => {
      resolveFirstUnmount({ success: false, code: 'EXTERNAL_WRITE_LEASE_ACTIVE', error: 'blocked' });
      await waitForInflightRendererFlushes();
      await Promise.resolve();
    });
    expect(getDirtyRendererState().dirtySourceIds).toContain('journal-library-editor');

    writeFileMock.mockResolvedValueOnce({ success: false, error: 'disk busy' });
    second.unmount();
    await act(async () => {
      await waitForInflightRendererFlushes();
      await Promise.resolve();
    });
    expect(getDirtyRendererState().dirtySourceIds).not.toContain('journal-library-editor');
  });

  it('UI-04: records persisted version on onChanged reload and accepts earlier restored metadata on DB_UPDATED_EVENT key=all', async () => {
    vi.useRealTimers();
    getMetaMock.mockResolvedValue({
      success: true,
      meta: {
        '2026-03-18': { mood: '平静', starred: false, updatedAt: '2026-03-18T10:00:00.000Z' },
      },
    });
    updateMetaMock.mockResolvedValueOnce({
      success: true,
      updatedAt: '2026-03-18T10:05:00.000Z',
    });
    readFileMock.mockResolvedValueOnce({
      success: true,
      content: '版本 1',
      updatedAt: '2026-03-18T10:00:00.000Z',
      sha256: 'sha-v1',
    });

    const { result } = renderHook(() => useJournalLibrary());
    await act(async () => {
      await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    // 1) Confirm local meta edit at 10:05
    await act(async () => {
      await result.current.updateJournalMeta('2026-03-18', { mood: '开心', starred: true });
    });
    expect(result.current.metaByDate['2026-03-18']).toMatchObject({ mood: '开心', starred: true });

    // 2) onChanged reloads version 2 with sha-v2 -> next save MUST send expectedSha256: 'sha-v2'
    readFileMock.mockResolvedValueOnce({
      success: true,
      content: '外部版本 2',
      updatedAt: '2026-03-18T10:06:00.000Z',
      sha256: 'sha-v2',
    });
    await act(async () => {
      onChangedCallback?.();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.draftContent).toBe('外部版本 2');

    act(() => {
      result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '本地版本 3');
    });
    await act(async () => {
      await result.current.flushPendingSave('manual');
    });
    expect(writeFileMock).toHaveBeenLastCalledWith(
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      '本地版本 3',
      { expectedSha256: 'sha-v2', expectedUpdatedAt: '2026-03-18T10:06:00.000Z' },
    );

    // 3) DB_UPDATED_EVENT with key='all' (undo/rollback) resets local meta guard and accepts earlier timestamp
    getMetaMock.mockResolvedValueOnce({
      success: true,
      meta: {
        '2026-03-18': { mood: '平静', starred: false, updatedAt: '2026-03-18T10:00:00.000Z' },
      },
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'all', value: null } }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.metaByDate['2026-03-18']).toMatchObject({
      mood: '平静',
      starred: false,
      updatedAt: '2026-03-18T10:00:00.000Z',
    });
  });

  it('UI-05: exposes isExternalLeaseLocked, guards updateDraft while locked, and reconciles on unlock', async () => {
    vi.useRealTimers();
    readFileMock.mockResolvedValue({ success: true, content: '锁定前', updatedAt: '2026-03-18T10:00:00.000Z', sha256: 'sha-a' });
    const { result } = renderHook(() => useJournalLibrary());
    await act(async () => {
      await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    act(() => {
      setExternalAgentLeaseState({
        mode: 'active_write_lease',
        leaseId: 'jl-1',
        batchId: 'jb-1',
        clientId: 'claude',
        clientDisplayName: 'Claude',
        currentActionSummary: '更新日记',
        startedAt: null,
        lastHeartbeatAt: null,
        expiresAt: null,
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      });
    });
    expect(result.current.isExternalLeaseLocked).toBe(true);
    let updated = true;
    act(() => {
      updated = result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '拦截写入');
    });
    expect(updated).toBe(false);
    expect(result.current.draftContent).toBe('锁定前');

    readFileMock.mockResolvedValue({ success: true, content: '解锁后磁盘新版', updatedAt: '2026-03-18T10:02:00.000Z', sha256: 'sha-b' });
    await act(async () => {
      setExternalAgentLeaseState({
        mode: 'idle',
        leaseId: null,
        batchId: null,
        clientId: null,
        clientDisplayName: null,
        currentActionSummary: null,
        startedAt: null,
        lastHeartbeatAt: null,
        expiresAt: null,
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.isExternalLeaseLocked).toBe(false);
    expect(result.current.draftContent).toBe('解锁后磁盘新版');
  });
});
