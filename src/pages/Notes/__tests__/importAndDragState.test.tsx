import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message } from 'antd';
import { describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';

const { importMarkdownMock, importFolderMock } = vi.hoisted(() => ({
  importMarkdownMock: vi.fn(async () => ({ success: true, importedPath: 'C:\\notes\\demo.md' })),
  importFolderMock: vi.fn(async () => ({
    success: true,
    importedCount: 2,
    skippedCount: 1,
    importedPaths: ['C:\\notes\\sub\\a.md', 'C:\\notes\\sub\\b.md'],
  })),
}));

vi.mock('../components/Editor/MdxEditorWrapper', () => ({
  default: () => <div />,
}));

vi.mock('../hooks/useFileSystem', () => ({
  useFileSystem: () => ({
    rootPath: 'C:\\notes',
    fileTree: [{ key: 'C:\\notes\\folder', title: 'folder', isLeaf: false, type: 'directory', children: [] }],
    activeFile: null,
    fileContent: '',
    draftContent: '',
    isLoading: false,
    isSaving: false,
    saveState: 'idle',
    loadTree: vi.fn(),
    openFile: vi.fn(),
    saveFile: vi.fn(),
    updateDraft: vi.fn(),
    flushPendingSave: vi.fn(async () => true),
    createFile: vi.fn(),
    renameNode: vi.fn(),
    deleteNode: vi.fn(),
    moveNode: vi.fn(),
    canBack: false,
    canForward: false,
    back: vi.fn(),
    forward: vi.fn(),
    setFileContent: vi.fn(),
    setRoot: vi.fn(),
  }),
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    search: vi.fn(async () => ({ success: true, results: [] })),
    reveal: vi.fn(async () => ({ success: true })),
    openPath: vi.fn(async () => ({ success: true })),
    importMarkdown: importMarkdownMock,
    importFolder: importFolderMock,
    exportPDF: vi.fn(async () => ({ success: true })),
  }),
}));

describe('导入区与拖拽状态', () => {
  it('点击侧栏底部导入区会触发文件选择', () => {
    const { container } = render(<NotesPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const clickSpy = vi.spyOn(input, 'click');

    fireEvent.click(screen.getByRole('button', { name: '拖拽 .md 文件或文件夹到此处导入' }));

    expect(clickSpy).toHaveBeenCalled();
  });

  it('拖放 .md 到导入按钮时阻止冒泡且只导入一次', async () => {
    importMarkdownMock.mockClear();
    const originalElectronApi = window.electronAPI;
    window.electronAPI = {
      ...(originalElectronApi as NonNullable<typeof originalElectronApi>),
      getPathForFile: vi.fn(() => 'C:\\incoming\\demo.md'),
    };
    try {
      render(<NotesPage />);
      const dropBtn = screen.getByRole('button', { name: '拖拽 .md 文件或文件夹到此处导入' });
      const file = new File(['# demo'], 'demo.md', { type: 'text/markdown' });

      fireEvent.drop(dropBtn, {
        dataTransfer: { files: [file] },
      });

      await waitFor(() => {
        expect(importMarkdownMock).toHaveBeenCalledTimes(1);
      });
    } finally {
      window.electronAPI = originalElectronApi;
    }
  });

  it('B-14: 拖入文件夹调用 importFolder 递归导入，混合非 .md 文件给出提示', async () => {
    importMarkdownMock.mockClear();
    importFolderMock.mockClear();
    const warningSpy = vi.spyOn(message, 'warning').mockImplementation(() => undefined as never);
    const originalElectronApi = window.electronAPI;
    window.electronAPI = {
      ...(originalElectronApi as NonNullable<typeof originalElectronApi>),
      getPathForFile: vi.fn((file: File) => `C:\\incoming\\${file.name}`),
    };
    try {
      render(<NotesPage />);
      const dropBtn = screen.getByRole('button', { name: '拖拽 .md 文件或文件夹到此处导入' });

      // 1) 拖入文件夹（通过 DataTransferItem.webkitGetAsEntry().isDirectory 标识）
      const folderPlaceholder = new File([], 'notes-folder', { type: '' });
      fireEvent.drop(dropBtn, {
        dataTransfer: {
          files: [folderPlaceholder],
          items: [
            {
              kind: 'file',
              webkitGetAsEntry: () => ({ isDirectory: true }),
            },
          ],
        },
      });
      await waitFor(() => {
        expect(importFolderMock).toHaveBeenCalledWith('C:\\incoming\\notes-folder', 'C:\\notes');
      });

      // 2) 拖入纯非 .md 文件
      warningSpy.mockClear();
      const txtFile = new File(['hello'], 'readme.txt', { type: 'text/plain' });
      fireEvent.drop(dropBtn, {
        dataTransfer: { files: [txtFile] },
      });
      expect(warningSpy).toHaveBeenCalledWith('仅支持导入 .md 格式的 Markdown 笔记文件或包含 .md 的文件夹');
      expect(importMarkdownMock).not.toHaveBeenCalled();

      // 3) 混合拖入 .md 与非 .md 文件时提示已忽略非 .md 文件并继续导入 .md
      warningSpy.mockClear();
      const mdFile = new File(['# ok'], 'ok.md', { type: 'text/markdown' });
      fireEvent.drop(dropBtn, {
        dataTransfer: { files: [mdFile, txtFile] },
      });
      expect(warningSpy).toHaveBeenCalledWith('已忽略非 .md 文件，仅导入 .md 笔记');
      await waitFor(() => {
        expect(importMarkdownMock).toHaveBeenCalledTimes(1);
      });
    } finally {
      warningSpy.mockRestore();
      window.electronAPI = originalElectronApi;
    }
  });
});
