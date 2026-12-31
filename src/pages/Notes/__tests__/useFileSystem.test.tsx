import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFileSystem } from '../hooks/useFileSystem';
import {
  getDirtyRendererState,
  getInflightRendererFlushCount,
  resetExternalAgentLeaseStateForTests,
  runWithForceExternalUndoTransaction,
  setExternalAgentLeaseState,
  waitForInflightRendererFlushes,
} from '../../../services/externalAgentLeaseState';

const readFileMock = vi.fn();
const readDirMock = vi.fn<() => Promise<{ success: boolean; data: Array<Record<string, unknown>>; rootPath: string }>>(async () => ({ success: true, data: [], rootPath: 'C:\\notes' }));
const writeFileMock = vi.fn<() => Promise<{
  success: boolean;
  code?: string;
  error?: string;
  mtimeMs?: number;
  sha256?: string;
  conflict?: Record<string, unknown>;
}>>(async () => ({ success: true }));
const createMock = vi.fn(async () => ({ success: true }));
const renameMock = vi.fn(async () => ({ success: true }));
const deleteMock = vi.fn(async () => ({ success: true }));
const moveMock = vi.fn(async () => ({ success: true }));
const revealMock = vi.fn(async () => ({ success: true }));
const openPathMock = vi.fn(async () => ({ success: true }));
const importMock = vi.fn(async () => ({ success: true }));
const getRootMock = vi.fn(async () => 'C:\\notes');
const setRootMock = vi.fn(async (path: string) => ({ success: true, rootPath: path }));

const apiMock = {
  readDir: readDirMock,
  readFile: readFileMock,
  writeFile: writeFileMock,
  create: createMock,
  rename: renameMock,
  delete: deleteMock,
  move: moveMock,
  reveal: revealMock,
  openPath: openPathMock,
  importMarkdown: importMock,
  getRoot: getRootMock,
  setRoot: setRootMock,
  exportPDF: vi.fn(async () => ({ success: true })),
};

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => apiMock,
  isFigmaNotesPreview: () => new URLSearchParams(window.location.search).get('lmVisualPage') === 'notes',
  getFigmaNotesPreviewDefaultFile: (tree: Array<{ key: string; isLeaf?: boolean; children?: unknown[] }>) => {
    const files = tree.flatMap(function list(node): string[] {
      if (node.isLeaf) return [node.key];
      return (node.children as Array<{ key: string; isLeaf?: boolean; children?: unknown[] }> | undefined)?.flatMap(list) ?? [];
    });
    return files.find((path) => path.endsWith('111/周一/寒假计划.md')) ?? files[0] ?? null;
  },
}));

describe('useFileSystem', () => {
  beforeEach(() => {
    resetExternalAgentLeaseStateForTests();
    vi.useFakeTimers();
    window.history.pushState({}, '', '/');
    readDirMock.mockClear();
    readDirMock.mockResolvedValue({ success: true, data: [], rootPath: 'C:\\notes' });
    readFileMock.mockReset();
    writeFileMock.mockReset();
    createMock.mockClear();
    renameMock.mockClear();
    deleteMock.mockClear();
    moveMock.mockClear();
    revealMock.mockClear();
    openPathMock.mockClear();
    importMock.mockClear();
    getRootMock.mockClear();
    setRootMock.mockClear();
    writeFileMock.mockResolvedValue({ success: true });
    renameMock.mockResolvedValue({ success: true });
    deleteMock.mockResolvedValue({ success: true });
    moveMock.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    resetExternalAgentLeaseStateForTests();
    vi.useRealTimers();
  });

  it('keeps only the latest open result when concurrent open calls happen', async () => {
    vi.useRealTimers();
    readFileMock.mockImplementation(async (path: string) => {
      const isFirstFile = path.endsWith('a.md');
      await new Promise((resolve) => setTimeout(resolve, isFirstFile ? 30 : 10));
      return { success: true, content: isFirstFile ? 'A' : 'B' };
    });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await Promise.all([
        result.current.openFile('C:\\notes\\a.md'),
        result.current.openFile('C:\\notes\\b.md'),
      ]);
    });

    expect(readFileMock).toHaveBeenCalledTimes(1);
    expect(readFileMock).toHaveBeenCalledWith('C:\\notes\\b.md');
    expect(result.current.activeFile).toBe('C:\\notes\\b.md');
    expect(result.current.fileContent).toBe('B');
  });

  it('keeps only the latest open result when concurrent reads resolve out of order', async () => {
    vi.useRealTimers();
    readFileMock.mockImplementation(async (path: string) => {
      const isFirstFile = path.endsWith('a.md');
      await new Promise((resolve) => setTimeout(resolve, isFirstFile ? 30 : 10));
      return { success: true, content: isFirstFile ? 'A' : 'B' };
    });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      const firstOpen = result.current.openFile('C:\\notes\\a.md');
      await Promise.resolve();
      const secondOpen = result.current.openFile('C:\\notes\\b.md');
      await Promise.all([firstOpen, secondOpen]);
    });

    expect(readFileMock).toHaveBeenCalledTimes(2);
    expect(result.current.activeFile).toBe('C:\\notes\\b.md');
    expect(result.current.fileContent).toBe('B');
  });

  it('debounces writes and persists only the latest draft', async () => {
    const { result } = renderHook(() => useFileSystem());

    act(() => {
      result.current.saveFile('C:\\notes\\a.md', 'v1');
      result.current.saveFile('C:\\notes\\a.md', 'v2');
      result.current.saveFile('C:\\notes\\a.md', 'v3');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(writeFileMock).toHaveBeenCalledTimes(1);
    expect(writeFileMock).toHaveBeenLastCalledWith('C:\\notes\\a.md', 'v3');
  });

  it('flushes the current draft before rename and does not leave a stale delayed write behind', async () => {
    readFileMock.mockResolvedValue({ success: true, content: 'draft-0' });
    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'draft-1');
    });

    await act(async () => {
      await result.current.renameNode('C:\\notes\\a.md', 'C:\\notes\\renamed.md');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(writeFileMock).toHaveBeenCalledTimes(1);
    expect(writeFileMock).toHaveBeenCalledWith('C:\\notes\\a.md', 'draft-1');
    expect(result.current.activeFile).toBe('C:\\notes\\renamed.md');
  });

  it('clears the active selection after deleting a directory that contains the current file', async () => {
    readFileMock.mockResolvedValue({ success: true, content: 'draft-0' });
    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\folder\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\folder\\a.md', 'draft-1');
    });

    await act(async () => {
      await result.current.deleteNode('C:\\notes\\folder');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(result.current.activeFile).toBeNull();
    expect(result.current.fileContent).toBe('');
    expect(writeFileMock).toHaveBeenCalledTimes(1);
    expect(writeFileMock).toHaveBeenCalledWith('C:\\notes\\folder\\a.md', 'draft-1');
  });

  it('rewrites active descendant paths and history when a directory is renamed', async () => {
    readFileMock.mockImplementation(async (path: string) => {
      if (path.endsWith('work\\a.md')) {
        return { success: true, content: 'work-a' };
      }
      if (path.endsWith('other.md')) {
        return { success: true, content: 'other' };
      }
      return { success: true, content: 'project-a' };
    });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\projects\\a.md');
    });

    await act(async () => {
      await result.current.openFile('C:\\notes\\other.md');
    });

    await act(async () => {
      await result.current.back();
    });

    expect(result.current.activeFile).toBe('C:\\notes\\projects\\a.md');

    await act(async () => {
      await result.current.renameNode('C:\\notes\\projects', 'C:\\notes\\work');
    });

    expect(result.current.activeFile).toBe('C:\\notes\\work\\a.md');

    await act(async () => {
      await result.current.forward();
    });

    expect(result.current.activeFile).toBe('C:\\notes\\other.md');

    await act(async () => {
      await result.current.back();
    });

    expect(result.current.activeFile).toBe('C:\\notes\\work\\a.md');
  });

  it('flushes the last dirty draft on unmount', async () => {
    readFileMock.mockResolvedValue({ success: true, content: 'draft-0' });
    const { result, unmount } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'draft-1');
    });

    unmount();

    await act(async () => {
      await Promise.resolve();
    });

    expect(writeFileMock).toHaveBeenCalledWith('C:\\notes\\a.md', 'draft-1');
  });

  it('resets the session when switching the notes root', async () => {
    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.setRoot('D:\\workspace\\notes');
    });

    expect(setRootMock).toHaveBeenCalledWith('D:\\workspace\\notes');
    expect(result.current.activeFile).toBeNull();
    expect(result.current.saveState).toBe('idle');
  });

  it('auto-opens the deterministic Figma notes sample file in visual preview mode', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=notes');
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'G:/LifeManager/FigmaNotesPreview',
      data: [
        {
          key: '111',
          title: '本周工作安排',
          isLeaf: false,
          type: 'directory',
          children: [
            {
              key: '111/周一/寒假计划.md',
              title: '寒假计划.md',
              isLeaf: true,
              type: 'file',
            },
          ],
        },
      ],
    });
    readFileMock.mockResolvedValue({ success: true, content: '# 寒假计划' });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await Promise.resolve();
    });

    expect(readFileMock).toHaveBeenCalledWith('111/周一/寒假计划.md');
    expect(result.current.activeFile).toBe('111/周一/寒假计划.md');
    expect(result.current.fileContent).toBe('# 寒假计划');
  });

  it('remembers and restores the last opened note path across remounts', async () => {
    window.history.pushState({}, '', '/');
    localStorage.clear();
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\notes',
      data: [
        { key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' },
      ],
    });
    readFileMock.mockResolvedValue({ success: true, content: 'remembered body' });

    const first = renderHook(() => useFileSystem());
    await act(async () => {
      await Promise.resolve();
    });
    expect(first.result.current.activeFile).toBeNull();

    await act(async () => {
      await first.result.current.openFile('C:\\notes\\a.md');
    });
    expect(localStorage.getItem('notesWorkspaceLastActiveFile')).toBe('C:\\notes\\a.md');
    first.unmount();

    const second = renderHook(() => useFileSystem());
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(second.result.current.activeFile).toBe('C:\\notes\\a.md');
    expect(second.result.current.fileContent).toBe('remembered body');
  });

  it('prevents stale edits from overwriting a new file save queue and locks old path during readFile', async () => {
    vi.useRealTimers();
    let resolveReadB!: (val: { success: boolean; content: string }) => void;
    readFileMock.mockImplementation((path: string) => {
      if (path.endsWith('a.md')) {
        return Promise.resolve({ success: true, content: 'A-orig' });
      }
      return new Promise((resolve) => {
        resolveReadB = resolve;
      });
    });

    const { result } = renderHook(() => useFileSystem());

    // Map preserves independent pending saves across multiple paths without clobbering
    act(() => {
      result.current.saveFile('C:\\notes\\c.md', 'C-draft');
      result.current.saveFile('C:\\notes\\d.md', 'D-draft');
    });

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    expect(writeFileMock).toHaveBeenCalledWith('C:\\notes\\c.md', 'C-draft');
    expect(writeFileMock).toHaveBeenCalledWith('C:\\notes\\d.md', 'D-draft');
    writeFileMock.mockClear();

    // Begin switching from a.md to b.md (readFile('b.md') is now in flight)
    let openBPromise!: Promise<boolean>;
    act(() => {
      openBPromise = result.current.openFile('C:\\notes\\b.md');
    });

    await act(async () => {
      await Promise.resolve();
    });

    // Stale editor for a.md attempts to enqueue a draft while b.md is loading -> should be locked out
    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'A-stale-during-switch');
      result.current.saveFile('C:\\notes\\a.md', 'A-stale-save');
    });

    await act(async () => {
      resolveReadB({ success: true, content: 'B-disk' });
      await openBPromise;
    });

    await act(async () => {
      await result.current.flushPendingSave('test');
    });

    expect(result.current.activeFile).toBe('C:\\notes\\b.md');
    expect(result.current.draftContent).toBe('B-disk');
    expect(writeFileMock).not.toHaveBeenCalledWith('C:\\notes\\b.md', 'A-stale-during-switch');
    expect(writeFileMock).not.toHaveBeenCalledWith('C:\\notes\\b.md', 'A-stale-save');
  });

  it('does not overwrite unsaved dirty draft when clicking the already-active file', async () => {
    readFileMock.mockResolvedValue({ success: true, content: 'disk-content' });
    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'unsaved-local-draft');
    });

    readFileMock.mockClear();
    readFileMock.mockResolvedValue({ success: true, content: 'stale-disk-content' });

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    expect(readFileMock).not.toHaveBeenCalled();
    expect(result.current.draftContent).toBe('unsaved-local-draft');
  });

  it('restores failed pending save only when no newer draft for that path was queued during write', async () => {
    vi.useRealTimers();
    readFileMock.mockResolvedValue({ success: true, content: 'init' });

    let rejectOrFailFirstWrite!: (res: { success: boolean; error?: string }) => void;
    writeFileMock
      .mockImplementationOnce(() => new Promise((resolve) => {
        rejectOrFailFirstWrite = resolve;
      }))
      .mockResolvedValue({ success: true });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'v1-failed');
    });

    let flushPromise!: Promise<boolean>;
    act(() => {
      flushPromise = result.current.flushPendingSave('manual');
    });

    // While v1-failed is being written, user types v2-newer for the same path
    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'v2-newer');
    });

    await act(async () => {
      rejectOrFailFirstWrite({ success: false, error: 'disk busy' });
      const ok = await flushPromise;
      expect(ok).toBe(false);
    });

    // Now flush again: v2-newer must NOT be overwritten by v1-failed
    await act(async () => {
      const ok = await result.current.flushPendingSave('retry');
      expect(ok).toBe(true);
    });

    expect(writeFileMock).toHaveBeenLastCalledWith('C:\\notes\\a.md', 'v2-newer');
  });

  it('STAT-13: updates only the saved node mtimeMs in fileTree and refreshes from disk truth', async () => {
    vi.useRealTimers();
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\notes',
      data: [
        { key: 'C:\\notes\\old.md', title: 'old.md', isLeaf: true, type: 'file', mtimeMs: 1000 },
        { key: 'C:\\notes\\new.md', title: 'new.md', isLeaf: true, type: 'file', mtimeMs: 5000 },
      ],
    });
    readFileMock.mockImplementation(async (path: string) => ({
      success: true,
      content: path.endsWith('old.md') ? 'old-content' : 'new-content',
    }));
    writeFileMock.mockResolvedValueOnce({ success: true, mtimeMs: 9000 } as { success: boolean });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.loadTree();
    });

    await act(async () => {
      await result.current.openFile('C:\\notes\\old.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\old.md', 'old-edited');
    });

    await act(async () => {
      await result.current.openFile('C:\\notes\\new.md');
    });

    expect(result.current.activeFile).toBe('C:\\notes\\new.md');
    expect(result.current.fileTree.find((n) => n.key === 'C:\\notes\\old.md')?.mtimeMs).toBe(9000);
    expect(result.current.fileTree.find((n) => n.key === 'C:\\notes\\new.md')?.mtimeMs).toBe(5000);

    // Refresh tree uses real disk mtimeMs (e.g. external edit updated old.md to 14000)
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\notes',
      data: [
        { key: 'C:\\notes\\old.md', title: 'old.md', isLeaf: true, type: 'file', mtimeMs: 14000 },
        { key: 'C:\\notes\\new.md', title: 'new.md', isLeaf: true, type: 'file', mtimeMs: 5000 },
      ],
    });

    await act(async () => {
      await result.current.loadTree();
    });

    expect(result.current.fileTree.find((n) => n.key === 'C:\\notes\\old.md')?.mtimeMs).toBe(14000);

    // Fallback to Date.now() when writeFile returns { success: true } without mtimeMs
    const beforeSave = Date.now();
    writeFileMock.mockResolvedValueOnce({ success: true });
    await act(async () => {
      await result.current.openFile('C:\\notes\\new.md');
    });
    act(() => {
      result.current.updateDraft('C:\\notes\\new.md', 'new-edited');
    });
    await act(async () => {
      await result.current.flushPendingSave('manual');
    });
    const updatedNewMtime = result.current.fileTree.find((n) => n.key === 'C:\\notes\\new.md')?.mtimeMs ?? 0;
    expect(updatedNewMtime).toBeGreaterThanOrEqual(beforeSave);
  });

  it('queues reverting draft back to saved content while an earlier write is in flight', async () => {
    vi.useRealTimers();
    let resolveFirstWrite!: (res: { success: boolean }) => void;
    writeFileMock
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveFirstWrite = resolve;
        }),
      )
      .mockResolvedValueOnce({ success: true });
    readFileMock.mockResolvedValue({ success: true, content: 'A' });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'B');
    });

    let flushFirst!: Promise<boolean>;
    act(() => {
      flushFirst = result.current.flushPendingSave('debounce');
    });

    // While writeFile('B') is still in flight, revert back to saved content 'A'.
    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'A');
    });

    await act(async () => {
      resolveFirstWrite({ success: true });
      await flushFirst;
    });

    expect(writeFileMock).toHaveBeenCalledTimes(2);
    expect(writeFileMock).toHaveBeenNthCalledWith(1, 'C:\\notes\\a.md', 'B');
    expect(writeFileMock).toHaveBeenNthCalledWith(2, 'C:\\notes\\a.md', 'A');
  });

  it('NOTES-1 Path A: does not deadlock workspace on NOTE_TARGET_MISSING and supports recreate, discard, and switching files/root', async () => {
    vi.useRealTimers();
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\notes',
      data: [
        { key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' },
        { key: 'C:\\notes\\b.md', title: 'b.md', isLeaf: true, type: 'file' },
      ],
    });
    readFileMock.mockImplementation(async (path: string) => ({
      success: true,
      content: path.endsWith('b.md') ? 'B-body' : 'A-body',
    }));
    writeFileMock.mockResolvedValueOnce({
      success: false,
      code: 'NOTE_TARGET_MISSING',
      error: 'Note target does not exist',
    });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'unsaved-after-external-delete');
    });

    await act(async () => {
      const ok = await result.current.flushPendingSave('debounce');
      expect(ok).toBe(false);
    });

    // Missing target state is set and further edits keep updating missingTarget without re-queueing doomed writes
    expect(result.current.saveState).toBe('error');
    expect(result.current.missingTarget).toEqual({
      path: 'C:\\notes\\a.md',
      content: 'unsaved-after-external-delete',
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'unsaved-v2');
    });
    expect(result.current.missingTarget).toEqual({
      path: 'C:\\notes\\a.md',
      content: 'unsaved-v2',
    });

    // 1) Recreating the missing target creates and writes the latest draft cleanly
    writeFileMock.mockResolvedValueOnce({ success: true });
    await act(async () => {
      const recreated = await result.current.recreateMissingTarget();
      expect(recreated).toBe(true);
    });
    expect(createMock).toHaveBeenCalledWith('C:\\notes\\a.md', 'file');
    expect(writeFileMock).toHaveBeenLastCalledWith('C:\\notes\\a.md', 'unsaved-v2');
    expect(result.current.missingTarget).toBeNull();
    expect(result.current.saveState).toBe('idle');

    // 2) Trigger NOTE_TARGET_MISSING again -> missingTarget stays dirty and plain openFile(b.md) must protect the draft (LM-026)
    writeFileMock.mockResolvedValueOnce({
      success: false,
      code: 'NOTE_TARGET_MISSING',
      error: 'Note target does not exist',
    });
    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'unsaved-v3');
    });
    await act(async () => {
      await result.current.flushPendingSave('debounce');
    });
    expect(result.current.missingTarget?.path).toBe('C:\\notes\\a.md');

    await act(async () => {
      const blockedSwitch = await result.current.openFile('C:\\notes\\b.md');
      expect(blockedSwitch).toBe(false);
    });
    expect(result.current.activeFile).toBe('C:\\notes\\a.md');
    expect(result.current.missingTarget?.content).toBe('unsaved-v3');

    // Explicitly discarding missing target allows clean switching without deadlocking
    await act(async () => {
      const openedB = await result.current.openFile('C:\\notes\\b.md', true, { discardMissingTarget: true });
      expect(openedB).toBe(true);
    });
    expect(result.current.activeFile).toBe('C:\\notes\\b.md');
    expect(result.current.missingTarget).toBeNull();

    // 3) Trigger NOTE_TARGET_MISSING on b.md, then discardMissingTarget clears active file and reloads tree
    writeFileMock.mockResolvedValueOnce({
      success: false,
      code: 'NOTE_TARGET_MISSING',
      error: 'Note target does not exist',
    });
    act(() => {
      result.current.updateDraft('C:\\notes\\b.md', 'b-draft');
    });
    await act(async () => {
      await result.current.flushPendingSave('debounce');
    });
    expect(result.current.missingTarget?.path).toBe('C:\\notes\\b.md');

    await act(async () => {
      const discarded = await result.current.discardMissingTarget();
      expect(discarded).toBe(true);
    });
    expect(result.current.missingTarget).toBeNull();
    expect(result.current.activeFile).toBeNull();
    expect(result.current.saveState).toBe('idle');
  });

  it('NOTES-1 Path B: retries in-flight write against relocated path when folder rename resolves during typing', async () => {
    vi.useRealTimers();
    readFileMock.mockResolvedValue({ success: true, content: 'init' });

    let resolveRename!: (res: { success: boolean }) => void;
    renameMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveRename = resolve;
      }),
    );

    let resolveOldPathWrite!: (res: { success: boolean; code?: string; error?: string }) => void;
    writeFileMock
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveOldPathWrite = resolve;
        }),
      )
      .mockResolvedValueOnce({ success: true });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\FolderA\\sub\\doc.md');
    });

    // Start folder rename (takes longer than debounce because of FTS rebuild)
    let renamePromise!: Promise<boolean>;
    act(() => {
      renamePromise = result.current.renameNode('C:\\notes\\FolderA', 'C:\\notes\\FolderB');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // While rename IPC is in flight, user types in doc.md and debounce triggers writeFile(oldPath)
    act(() => {
      result.current.updateDraft('C:\\notes\\FolderA\\sub\\doc.md', 'typed-during-rename');
    });

    let flushPromise!: Promise<boolean>;
    act(() => {
      flushPromise = result.current.flushPendingSave('debounce');
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeFileMock).toHaveBeenNthCalledWith(1, 'C:\\notes\\FolderA\\sub\\doc.md', 'typed-during-rename');

    // Rename completes first and rewrites tracked paths (including currentWriteRef)
    await act(async () => {
      resolveRename({ success: true });
      await renamePromise;
    });
    expect(result.current.activeFile).toBe('C:\\notes\\FolderB\\sub\\doc.md');

    // Now the stale in-flight writeFile(oldPath) fails with NOTE_TARGET_MISSING -> must automatically retry on FolderB!
    await act(async () => {
      resolveOldPathWrite({
        success: false,
        code: 'NOTE_TARGET_MISSING',
        error: 'Note target does not exist',
      });
      const flushed = await flushPromise;
      expect(flushed).toBe(true);
    });

    expect(writeFileMock).toHaveBeenCalledTimes(2);
    expect(writeFileMock).toHaveBeenNthCalledWith(2, 'C:\\notes\\FolderB\\sub\\doc.md', 'typed-during-rename');
    expect(result.current.missingTarget).toBeNull();
    expect(result.current.saveState).toBe('idle');
    expect(result.current.persistedContent).toBe('typed-during-rename');
  });

  it('NOTES-2: flushes pending debounced edits immediately when onBeforeQuitFlush fires', async () => {
    readFileMock.mockResolvedValue({ success: true, content: 'initial' });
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
      const { result, unmount } = renderHook(() => useFileSystem());

      await act(async () => {
        await result.current.openFile('C:\\notes\\a.md');
      });

      act(() => {
        result.current.updateDraft('C:\\notes\\a.md', 'last-100ms-edit');
      });

      // Debounce timer (320ms) has NOT fired yet
      expect(writeFileMock).not.toHaveBeenCalled();
      expect(capturedQuitFlush).toBeTypeOf('function');

      // Trigger before-quit flush handshake immediately
      await act(async () => {
        await capturedQuitFlush!();
      });

      expect(writeFileMock).toHaveBeenCalledTimes(1);
      expect(writeFileMock).toHaveBeenCalledWith('C:\\notes\\a.md', 'last-100ms-edit');

      unmount();
      expect(capturedQuitFlush).toBeNull();
    } finally {
      (window as { electronAPI?: unknown }).electronAPI = prevElectronAPI;
    }
  });

  it('NOTES-3: ignores outgoing editor drafts while setRoot is in flight', async () => {
    vi.useRealTimers();
    readFileMock.mockResolvedValue({ success: true, content: 'root-a-body' });

    let resolveSetRoot!: (res: { success: boolean; rootPath: string }) => void;
    setRootMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveSetRoot = resolve;
      }),
    );

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    let switchPromise!: Promise<boolean>;
    act(() => {
      switchPromise = result.current.setRoot('D:\\vault-b');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Edits emitted while setRoot is switching workspaces must not enqueue writes against old root
    writeFileMock.mockClear();
    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'stale-during-switch');
    });

    await act(async () => {
      resolveSetRoot({ success: true, rootPath: 'D:\\vault-b' });
      const switched = await switchPromise;
      expect(switched).toBe(true);
    });

    expect(writeFileMock).not.toHaveBeenCalled();
    expect(result.current.activeFile).toBeNull();
  });

  it('NOTES-8: unlocks openingTargetPathRef and updates activeFile when renameNode completes during an in-flight openFile', async () => {
    vi.useRealTimers();
    let resolveReadB!: (res: { success: boolean; content: string }) => void;
    readFileMock.mockImplementation((filePath: string) => {
      if (filePath.endsWith('a.md')) {
        return Promise.resolve({ success: true, content: 'A-content' });
      }
      if (filePath.endsWith('b.md')) {
        return new Promise((resolve) => {
          resolveReadB = resolve;
        });
      }
      return Promise.resolve({ success: true, content: 'B-renamed-disk' });
    });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    // Start async openFile(b.md) -> openingTargetPathRef is now C:\notes\b.md
    let openBPromise!: Promise<boolean>;
    act(() => {
      openBPromise = result.current.openFile('C:\\notes\\b.md');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Concurrently rename b.md -> b2.md while openFile(b.md) is still awaiting readFile
    await act(async () => {
      const renamed = await result.current.renameNode('C:\\notes\\b.md', 'C:\\notes\\b2.md');
      expect(renamed).toBe(true);
    });

    // In-flight readFile(b.md) completes (read beat disk rename)
    await act(async () => {
      resolveReadB({ success: true, content: 'B-content' });
      const opened = await openBPromise;
      expect(opened).toBe(true);
    });

    expect(result.current.activeFile).toBe('C:\\notes\\b2.md');
    expect(result.current.draftContent).toBe('B-content');

    // Subsequent typing on b2.md must NOT be silently dropped by a leaked openingTargetPathRef
    writeFileMock.mockClear();
    act(() => {
      result.current.updateDraft('C:\\notes\\b2.md', 'B-edited-after-rename');
    });
    expect(result.current.draftContent).toBe('B-edited-after-rename');

    await act(async () => {
      const flushed = await result.current.flushPendingSave('manual');
      expect(flushed).toBe(true);
    });
    expect(writeFileMock).toHaveBeenCalledWith('C:\\notes\\b2.md', 'B-edited-after-rename');
  });

  it('NOTES-8: retries readFile on relocated path when moveNode wins on disk during an in-flight openFile', async () => {
    vi.useRealTimers();
    let resolveReadOld!: (res: { success: boolean; content?: string; error?: string }) => void;
    readFileMock.mockImplementation((filePath: string) => {
      if (filePath.endsWith('folder\\c.md')) {
        return new Promise((resolve) => {
          resolveReadOld = resolve;
        });
      }
      if (filePath.endsWith('moved\\c.md')) {
        return Promise.resolve({ success: true, content: 'C-moved-content' });
      }
      return Promise.resolve({ success: true, content: 'init' });
    });

    const { result } = renderHook(() => useFileSystem());

    let openCPromise!: Promise<boolean>;
    act(() => {
      openCPromise = result.current.openFile('C:\\notes\\folder\\c.md');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Concurrently move folder -> moved while readFile(folder\c.md) is in flight
    await act(async () => {
      const moved = await result.current.moveNode('C:\\notes\\folder', 'C:\\notes\\moved');
      expect(moved).toBe(true);
    });

    // Old path read fails with ENOENT because move won on disk -> hook retries moved\c.md cleanly
    await act(async () => {
      resolveReadOld({ success: false, error: 'ENOENT' });
      const opened = await openCPromise;
      expect(opened).toBe(true);
    });

    expect(result.current.activeFile).toBe('C:\\notes\\moved\\c.md');
    expect(result.current.draftContent).toBe('C-moved-content');

    writeFileMock.mockClear();
    act(() => {
      result.current.updateDraft('C:\\notes\\moved\\c.md', 'C-typed-after-move');
    });
    await act(async () => {
      const flushed = await result.current.flushPendingSave('manual');
      expect(flushed).toBe(true);
    });
    expect(writeFileMock).toHaveBeenCalledWith('C:\\notes\\moved\\c.md', 'C-typed-after-move');
  });

  it('T10-02: preserves unsaved draft and aborts openFile when flushPendingSave is blocked by external write lease', async () => {
    vi.useRealTimers();
    readFileMock.mockImplementation(async (filePath: string) => ({
      success: true,
      content: filePath.endsWith('b.md') ? 'B-body' : 'A-body',
    }));

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'A-unsaved-draft');
    });

    writeFileMock.mockResolvedValueOnce({
      success: false,
      code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      error: 'EXTERNAL_WRITE_LEASE_ACTIVE',
    });
    readFileMock.mockClear();

    await act(async () => {
      const switched = await result.current.openFile('C:\\notes\\b.md');
      expect(switched).toBe(false);
    });

    expect(readFileMock).not.toHaveBeenCalled();
    expect(result.current.activeFile).toBe('C:\\notes\\a.md');
    expect(result.current.draftContent).toBe('A-unsaved-draft');
    expect(result.current.saveState).toBe('error');

    // Once external write lease ends, switching retries the preserved draft and succeeds
    writeFileMock.mockResolvedValueOnce({ success: true });
    await act(async () => {
      const switched = await result.current.openFile('C:\\notes\\b.md');
      expect(switched).toBe(true);
    });

    expect(writeFileMock).toHaveBeenLastCalledWith('C:\\notes\\a.md', 'A-unsaved-draft');
    expect(result.current.activeFile).toBe('C:\\notes\\b.md');
    expect(result.current.draftContent).toBe('B-body');
  });

  it('T10-03: preserves keystrokes typed into A while openFile(B) is still flushing A', async () => {
    vi.useRealTimers();
    readFileMock.mockImplementation(async (filePath: string) => ({
      success: true,
      content: filePath.endsWith('b.md') ? 'B-disk' : 'A-init',
    }));

    let resolveFlushA!: (res: { success: boolean; error?: string }) => void;
    writeFileMock
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveFlushA = resolve;
      }))
      .mockResolvedValueOnce({ success: true });

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'A-v1');
    });

    let openBPromise!: Promise<boolean>;
    act(() => {
      openBPromise = result.current.openFile('C:\\notes\\b.md');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // User keeps typing in A while A-v1 is flushing -> must NOT be discarded by openingTargetPathRef
    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'A-v2-while-flushing');
    });

    await act(async () => {
      resolveFlushA({ success: true });
      const opened = await openBPromise;
      expect(opened).toBe(true);
    });

    expect(writeFileMock).toHaveBeenNthCalledWith(1, 'C:\\notes\\a.md', 'A-v1');
    expect(writeFileMock).toHaveBeenNthCalledWith(2, 'C:\\notes\\a.md', 'A-v2-while-flushing');
    expect(result.current.activeFile).toBe('C:\\notes\\b.md');

    // If flushing A fails, keystrokes typed during flush remain on A
    writeFileMock.mockReset();
    let resolveFailFlush!: (res: { success: boolean; error?: string }) => void;
    writeFileMock.mockImplementationOnce(() => new Promise((resolve) => {
      resolveFailFlush = resolve;
    }));

    act(() => {
      result.current.updateDraft('C:\\notes\\b.md', 'B-v1');
    });

    let openAPromise!: Promise<boolean>;
    act(() => {
      openAPromise = result.current.openFile('C:\\notes\\a.md');
    });
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\b.md', 'B-v2-during-failed-flush');
    });

    await act(async () => {
      resolveFailFlush({ success: false, error: 'disk busy' });
      const opened = await openAPromise;
      expect(opened).toBe(false);
    });

    expect(result.current.activeFile).toBe('C:\\notes\\b.md');
    expect(result.current.draftContent).toBe('B-v2-during-failed-flush');
  });

  it('T10-10: keeps notes-editor dirty and tracks inflight unmount flush until writeFile succeeds', async () => {
    vi.useRealTimers();
    readFileMock.mockResolvedValue({ success: true, content: 'initial' });
    let resolveUnmountWrite!: (res: { success: boolean }) => void;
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
      const { result, unmount } = renderHook(() => useFileSystem());
      await act(async () => {
        await result.current.openFile('C:\\notes\\a.md');
      });

      act(() => {
        result.current.updateDraft('C:\\notes\\a.md', 'unmount-unsaved');
      });
      expect(getDirtyRendererState().dirtySourceIds).toContain('notes-editor');

      // Leave Notes page -> unmount triggers flushPendingSave('unmount')
      unmount();

      // While writeFile is still in flight: dirty flag MUST NOT be cleared prematurely,
      // and inflight flush tracker must keep an active before-quit flush subscriber!
      expect(writeFileMock).toHaveBeenCalledWith('C:\\notes\\a.md', 'unmount-unsaved');
      expect(getDirtyRendererState().dirtySourceIds).toContain('notes-editor');
      expect(getInflightRendererFlushCount()).toBe(1);
      expect(registeredHandlers.size).toBe(1);

      let waitDone = false;
      const waitPromise = waitForInflightRendererFlushes().then(() => {
        waitDone = true;
      });
      await Promise.resolve();
      expect(waitDone).toBe(false);

      await act(async () => {
        resolveUnmountWrite({ success: true });
        await waitPromise;
      });

      expect(waitDone).toBe(true);
      expect(getDirtyRendererState().dirtySourceIds).not.toContain('notes-editor');
      expect(getInflightRendererFlushCount()).toBe(0);
      expect(registeredHandlers.size).toBe(0);
    } finally {
      (window as { electronAPI?: unknown }).electronAPI = prevElectronAPI;
    }
  });

  it('preserves newer in-flight draft and cancels pending debounce on NOTE_EXTERNAL_CONFLICT', async () => {
    vi.useRealTimers();
    readFileMock.mockResolvedValueOnce({
      success: true,
      content: '初始笔记',
      sha256: 'sha-init',
      mtimeMs: 1000,
    });

    const { result } = renderHook(() => useFileSystem());
    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    let resolveWrite!: (res: {
      success: boolean;
      code?: string;
      error?: string;
      mtimeMs?: number;
      sha256?: string;
      conflict?: Record<string, unknown>;
    }) => void;
    writeFileMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveWrite = resolve;
      }),
    );

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', '笔记草稿 V1');
    });

    let flushPromise!: Promise<boolean>;
    act(() => {
      flushPromise = result.current.flushPendingSave('manual');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // User keeps typing V2 while V1 writeFile is in flight
    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', '笔记草稿 V2 最新');
    });

    await act(async () => {
      resolveWrite({
        success: false,
        code: 'NOTE_EXTERNAL_CONFLICT',
        error: 'conflict',
        conflict: {
          kind: 'external-modified',
          filePath: 'C:\\notes\\a.md',
          diskContent: '外部修改版本',
          diskSha256: 'sha-ext',
          diskMtimeMs: 2000,
          detectedAt: '2026-12-30T10:00:00.000Z',
        },
      });
      await flushPromise;
    });

    expect(result.current.writeConflict?.localContent).toBe('笔记草稿 V2 最新');
    expect(result.current.saveState).toBe('error');

    // Waiting past debounce window must NOT trigger a duplicate write attempt while conflict is unresolved
    writeFileMock.mockClear();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 420));
    });
    expect(writeFileMock).not.toHaveBeenCalled();
  });

  it('schedules a follow-up save when user types newer edits during in-flight resolveWriteConflict(overwrite-local)', async () => {
    vi.useRealTimers();
    readFileMock.mockResolvedValueOnce({
      success: true,
      content: '初始笔记',
      sha256: 'sha-init',
      mtimeMs: 1000,
    });

    const { result } = renderHook(() => useFileSystem());
    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    writeFileMock.mockResolvedValueOnce({
      success: false,
      code: 'NOTE_EXTERNAL_CONFLICT',
      error: 'conflict',
      conflict: {
        kind: 'external-modified',
        filePath: 'C:\\notes\\a.md',
        diskContent: '外部修改版本',
        diskSha256: 'sha-ext',
        diskMtimeMs: 2000,
        detectedAt: '2026-12-30T10:00:00.000Z',
      },
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', '本地覆盖版本 V1');
    });
    await act(async () => {
      await result.current.flushPendingSave('manual');
    });
    expect(result.current.writeConflict?.localContent).toBe('本地覆盖版本 V1');

    let resolveOverwrite!: (res: { success: boolean; mtimeMs?: number; sha256?: string }) => void;
    writeFileMock
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveOverwrite = resolve;
        }),
      )
      .mockResolvedValueOnce({ success: true, mtimeMs: 3100, sha256: 'sha-v2' });

    let resolvePromise!: Promise<boolean>;
    act(() => {
      resolvePromise = result.current.resolveWriteConflict('overwrite-local');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // User types newer edit V2 while overwrite-local IPC is still in flight
    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', '本地覆盖期间新输入的 V2');
    });

    await act(async () => {
      resolveOverwrite({ success: true, mtimeMs: 3000, sha256: 'sha-v1' });
      const ok = await resolvePromise;
      expect(ok).toBe(true);
    });

    expect(result.current.saveState).toBe('dirty');

    // Follow-up debounced save persists V2 automatically
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 420));
    });
    expect(writeFileMock).toHaveBeenLastCalledWith(
      'C:\\notes\\a.md',
      '本地覆盖期间新输入的 V2',
      { expectedSha256: 'sha-v1', expectedMtimeMs: 3000 },
    );
    expect(result.current.persistedContent).toBe('本地覆盖期间新输入的 V2');
    expect(result.current.saveState).toBe('idle');
  });

  it('UI-02: releases unmounted owner dirty claim even when unmount write fails without clobbering a newly mounted instance', async () => {
    vi.useRealTimers();
    readFileMock.mockResolvedValue({ success: true, content: 'initial' });
    let resolveFirstUnmountWrite!: (res: { success: boolean; code?: string; error?: string }) => void;
    writeFileMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFirstUnmountWrite = resolve;
      }),
    );

    const first = renderHook(() => useFileSystem());
    await act(async () => {
      await first.result.current.openFile('C:\\notes\\a.md');
    });
    act(() => {
      first.result.current.updateDraft('C:\\notes\\a.md', 'first-unsaved');
    });
    expect(getDirtyRendererState().dirtySourceIds).toContain('notes-editor');

    first.unmount();

    // New instance mounts and marks dirty before first instance's failed unmount write settles
    const second = renderHook(() => useFileSystem());
    await act(async () => {
      await second.result.current.openFile('C:\\notes\\a.md');
    });
    act(() => {
      second.result.current.updateDraft('C:\\notes\\a.md', 'second-unsaved');
    });

    await act(async () => {
      resolveFirstUnmountWrite({ success: false, code: 'EXTERNAL_WRITE_LEASE_ACTIVE', error: 'blocked' });
      await waitForInflightRendererFlushes();
      await Promise.resolve();
    });

    // Second instance's claim MUST remain intact
    expect(getDirtyRendererState().dirtySourceIds).toContain('notes-editor');

    // When second instance unmounts with a failed write, its own claim is released cleanly
    writeFileMock.mockResolvedValueOnce({ success: false, error: 'disk error' });
    second.unmount();
    await act(async () => {
      await waitForInflightRendererFlushes();
      await Promise.resolve();
    });
    expect(getDirtyRendererState().dirtySourceIds).not.toContain('notes-editor');
  });

  it('UI-05: exposes isExternalLeaseLocked, guards updateDraft while locked, and reconciles clean file on unlock', async () => {
    vi.useRealTimers();
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\notes',
      data: [
        { key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' },
      ],
    });
    readFileMock.mockResolvedValue({ success: true, content: 'before-lease', sha256: 'sha-1', mtimeMs: 100 });
    const { result } = renderHook(() => useFileSystem());
    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });
    expect(result.current.isExternalLeaseLocked).toBe(false);

    act(() => {
      setExternalAgentLeaseState({
        mode: 'active_write_lease',
        leaseId: 'l-1',
        batchId: 'b-1',
        clientId: 'codex',
        clientDisplayName: 'OpenAI Codex',
        currentActionSummary: '修改笔记',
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
    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'should-be-blocked');
    });
    expect(result.current.draftContent).toBe('before-lease');
    expect(getDirtyRendererState().dirtySourceIds).not.toContain('notes-editor');

    // Unlock -> reconciles updated disk content cleanly
    readFileMock.mockResolvedValue({ success: true, content: 'after-lease', sha256: 'sha-2', mtimeMs: 200 });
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
    });

    expect(result.current.isExternalLeaseLocked).toBe(false);
    expect(result.current.draftContent).toBe('after-lease');
    expect(result.current.persistedContent).toBe('after-lease');
  });

  it('preserves unsaved draft and saves cleanly when undo conflict is cancelled', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\notes',
      data: [
        { key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' },
      ],
    });
    readFileMock.mockResolvedValue({ success: true, content: 'line1\nline2', sha256: 'sha-2', mtimeMs: 200 });
    writeFileMock.mockResolvedValue({ success: true, sha256: 'sha-3', mtimeMs: 300 } as unknown as { success: boolean });

    const { result } = renderHook(() => useFileSystem());
    await act(async () => {
      await result.current.openFile('C:\\notes\\a.md');
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\a.md', 'line1\nline2\nmanual');
    });
    expect(result.current.saveState).toBe('dirty');
    expect(getDirtyRendererState().dirtySourceIds).toContain('notes-editor');

    // 取消撤销不触发重载，防抖到期后手工修改正常保存
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(writeFileMock).toHaveBeenCalledTimes(1);
    expect(writeFileMock).toHaveBeenCalledWith(
      'C:\\notes\\a.md',
      'line1\nline2\nmanual',
      expect.objectContaining({ expectedSha256: 'sha-2' }),
    );
    expect(result.current.saveState).toBe('idle');
    expect(result.current.draftContent).toBe('line1\nline2\nmanual');
    expect(result.current.persistedContent).toBe('line1\nline2\nmanual');
    expect(getDirtyRendererState().dirtySourceIds).not.toContain('notes-editor');
  });

  it('does not let non-forced notes:changed or rolling_back->idle preempt an in-flight forceReload', async () => {
    let changedListener: ((payload?: { forceReload?: boolean; reason?: string }) => void) | undefined;
    (apiMock as unknown as { onChanged?: (cb: (payload?: { forceReload?: boolean; reason?: string }) => void) => () => void }).onChanged = (cb) => {
      changedListener = cb;
      return () => {
        changedListener = undefined;
      };
    };

    try {
      let resolveForceTree!: (value: { success: boolean; rootPath: string; data: Array<Record<string, unknown>> }) => void;
      let resolveForceRead!: (value: { success: boolean; content: string; sha256: string; mtimeMs: number }) => void;

      readDirMock.mockResolvedValue({
        success: true,
        rootPath: 'C:\\notes',
        data: [{ key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' }],
      });
      readFileMock.mockResolvedValue({ success: true, content: 'line1\nline2', sha256: 'sha-2', mtimeMs: 200 });

      const { result } = renderHook(() => useFileSystem());
      await act(async () => {
        await result.current.openFile('C:\\notes\\a.md');
      });

      act(() => {
        result.current.updateDraft('C:\\notes\\a.md', 'line1\nline2\nmanual');
      });
      expect(result.current.saveState).toBe('dirty');

      readDirMock.mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveForceTree = resolve;
        }),
      );
      readFileMock.mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveForceRead = resolve;
        }),
      );

      act(() => {
        setExternalAgentLeaseState({
          mode: 'rolling_back',
          leaseId: null,
          batchId: 'b-undo',
          clientId: 'codex',
          clientDisplayName: 'OpenAI Codex',
          currentActionSummary: '撤销中',
          startedAt: null,
          lastHeartbeatAt: null,
          expiresAt: null,
          readCountActive: 0,
          deferredFocusCount: 0,
          deferredFocusItems: [],
          dirtySourceIds: [],
          lastError: null,
        });
        changedListener?.({ forceReload: true, reason: 'external-undo' });
        // 模拟无参刷新和 rolling_back -> idle 紧随其后抢占
        changedListener?.();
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
      });

      await act(async () => {
        resolveForceTree({
          success: true,
          rootPath: 'C:\\notes',
          data: [{ key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' }],
        });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(typeof resolveForceRead).toBe('function');
      await act(async () => {
        resolveForceRead({ success: true, content: 'line1', sha256: 'sha-1', mtimeMs: 100 });
        await Promise.resolve();
        await Promise.resolve();
      });

      // 等待超过 320ms 防抖时间，确认没有任何延迟回写
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(writeFileMock).not.toHaveBeenCalled();
      expect(result.current.draftContent).toBe('line1');
      expect(result.current.persistedContent).toBe('line1');
      expect(result.current.saveState).toBe('idle');
      expect(getDirtyRendererState().dirtySourceIds).not.toContain('notes-editor');
    } finally {
      delete (apiMock as unknown as { onChanged?: unknown }).onChanged;
    }
  });

  it('coordinates force undo with in-flight autosave, ignores stale write results after forceReload, and resumes draft if force undo fails', async () => {
    let changedListener: ((payload?: { forceReload?: boolean; reason?: string }) => void) | undefined;
    (apiMock as unknown as { onChanged?: (cb: (payload?: { forceReload?: boolean; reason?: string }) => void) => () => void }).onChanged = (cb) => {
      changedListener = cb;
      return () => {
        changedListener = undefined;
      };
    };

    try {
      readDirMock.mockResolvedValue({
        success: true,
        rootPath: 'C:\\notes',
        data: [{ key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' }],
      });
      readFileMock.mockResolvedValue({ success: true, content: 'line1\nline2', sha256: 'sha-2', mtimeMs: 200 });

      const { result } = renderHook(() => useFileSystem());
      await act(async () => {
        await result.current.openFile('C:\\notes\\a.md');
      });

      // 子场景 A：在途写盘期间发起强制撤销 -> 必须等待写盘落定后再执行 undo，并重载回批次前内容
      let resolveInflightWrite!: (res: { success: boolean; code?: string; error?: string; mtimeMs?: number }) => void;
      writeFileMock.mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveInflightWrite = resolve;
        }),
      );

      act(() => {
        result.current.updateDraft('C:\\notes\\a.md', 'line1\nline2\nmanual');
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(350);
      });
      expect(result.current.saveState).toBe('saving');

      const events: string[] = [];
      let txPromise!: Promise<{ ok: boolean }>;
      act(() => {
        txPromise = runWithForceExternalUndoTransaction(async () => {
          events.push('undo-invoked');
          readFileMock.mockResolvedValueOnce({ success: true, content: 'line1', sha256: 'sha-1', mtimeMs: 100 });
          changedListener?.({ forceReload: true, reason: 'external-undo' });
          return { ok: true };
        });
      });

      await Promise.resolve();
      expect(events).toEqual([]);

      await act(async () => {
        events.push('write-resolved');
        resolveInflightWrite({ success: false, code: 'EXTERNAL_WRITE_LEASE_ACTIVE', error: 'locked' });
        await txPromise;
        await Promise.resolve();
      });
      expect(events).toEqual(['write-resolved', 'undo-invoked']);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(result.current.draftContent).toBe('line1');
      expect(result.current.persistedContent).toBe('line1');
      expect(result.current.saveState).toBe('idle');
      expect(result.current.writeConflict).toBeNull();

      // 子场景 B：强制撤销本身返回 ok: false -> 恢复暂停的草稿防抖保存且不丢稿
      readFileMock.mockResolvedValueOnce({ success: true, content: 'line1', sha256: 'sha-1', mtimeMs: 100 });
      writeFileMock.mockResolvedValueOnce({ success: true, sha256: 'sha-9', mtimeMs: 900 } as unknown as { success: boolean });
      act(() => {
        result.current.updateDraft('C:\\notes\\a.md', 'line1\nkeep-me');
      });
      await act(async () => {
        const failedRes = await runWithForceExternalUndoTransaction(async () => ({ ok: false }));
        expect(failedRes.ok).toBe(false);
      });
      expect(getDirtyRendererState().dirtySourceIds).toContain('notes-editor');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(writeFileMock).toHaveBeenLastCalledWith(
        'C:\\notes\\a.md',
        'line1\nkeep-me',
        expect.anything(),
      );
      expect(result.current.saveState).toBe('idle');
      expect(result.current.draftContent).toBe('line1\nkeep-me');

      // 子场景 C：在途写盘晚于强制重载返回 NOTE_EXTERNAL_CONFLICT -> 被 forceReloadEpoch 忽略
      let resolveLateWrite!: (res: { success: boolean; code?: string; error?: string; conflict?: Record<string, unknown> }) => void;
      writeFileMock.mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveLateWrite = resolve;
        }),
      );
      act(() => {
        result.current.updateDraft('C:\\notes\\a.md', 'line1\nkeep-me\nlate');
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(350);
      });
      expect(result.current.saveState).toBe('saving');

      readFileMock.mockResolvedValueOnce({ success: true, content: 'line1', sha256: 'sha-1', mtimeMs: 100 });
      await act(async () => {
        changedListener?.({ forceReload: true, reason: 'external-undo' });
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        resolveLateWrite({
          success: false,
          code: 'NOTE_EXTERNAL_CONFLICT',
          error: 'conflict',
          conflict: { latestContent: 'line1', latestMtimeMs: 100, backupPath: 'x.bak' },
        });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(result.current.writeConflict).toBeNull();
      expect(result.current.draftContent).toBe('line1');
      expect(result.current.saveState).toBe('idle');
      expect(getDirtyRendererState().dirtySourceIds).not.toContain('notes-editor');
    } finally {
      delete (apiMock as unknown as { onChanged?: unknown }).onChanged;
    }
  });
});
