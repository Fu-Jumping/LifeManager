import '@testing-library/jest-dom';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useFileSystem } from '../hooks/useFileSystem';

const readDirMock = vi.fn();
const readFileMock = vi.fn();
const deleteMock = vi.fn();

vi.mock('../../../services/notes', () => ({
  isFigmaNotesPreview: () => false,
  getFigmaNotesPreviewDefaultFile: () => null,
  getNotesAPI: () => ({
    readDir: readDirMock,
    readFile: readFileMock,
    writeFile: vi.fn(async () => ({ success: true })),
    create: vi.fn(async () => ({ success: true })),
    rename: vi.fn(async () => ({ success: true })),
    delete: deleteMock,
    move: vi.fn(async () => ({ success: true })),
    setRoot: vi.fn(async () => ({ success: true, rootPath: 'C:\\Notes' })),
  }),
}));

describe('useFileSystem active note deletion fallback', () => {
  beforeEach(() => {
    readDirMock.mockReset();
    readFileMock.mockReset();
    deleteMock.mockReset();
  });

  it('automatically switches to the next note after deleting the active note', async () => {
    let deleted = false;
    readDirMock.mockImplementation(async () => ({
      success: true,
      rootPath: 'C:\\Notes',
      data: deleted
        ? [{ key: 'C:\\Notes\\b.md', title: 'b.md', isLeaf: true, type: 'file' }]
        : [
            { key: 'C:\\Notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' },
            { key: 'C:\\Notes\\b.md', title: 'b.md', isLeaf: true, type: 'file' },
          ],
    }));

    readFileMock.mockImplementation(async (filePath: string) => ({
      success: true,
      content: filePath.endsWith('b.md') ? '# B' : '# A',
    }));
    deleteMock.mockImplementation(async () => {
      deleted = true;
      return { success: true };
    });

    const { result } = renderHook(() => useFileSystem());

    await waitFor(() => {
      expect(result.current.fileTree).toHaveLength(2);
    });

    await act(async () => {
      await result.current.openFile('C:\\Notes\\a.md');
    });
    expect(result.current.activeFile).toBe('C:\\Notes\\a.md');

    await act(async () => {
      await result.current.deleteNode('C:\\Notes\\a.md');
    });

    await waitFor(() => {
      expect(result.current.activeFile).toBe('C:\\Notes\\b.md');
      expect(result.current.draftContent).toBe('# B');
    });
  });
});
