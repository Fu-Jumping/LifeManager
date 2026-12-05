import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFileSystem } from '../hooks/useFileSystem';

const readFileMock = vi.fn();
const readDirMock = vi.fn(async () => ({ success: true, data: [], rootPath: 'C:\\notes' }));
const writeFileMock = vi.fn(async () => ({ success: true }));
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
    vi.useRealTimers();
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
      await Promise.all([
        result.current.openFile('C:\\notes\\a.md'),
        result.current.openFile('C:\\notes\\b.md'),
      ]);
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
});
