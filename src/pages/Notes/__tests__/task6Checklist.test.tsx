import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';

const {
  createFileMock,
  loadTreeMock,
  importMarkdownMock,
  openPathMock,
  revealMock,
  openFileCalls,
  searchMock,
} = vi.hoisted(() => {
  return {
    createFileMock: vi.fn(async () => {}),
    loadTreeMock: vi.fn(),
    importMarkdownMock: vi.fn(async () => ({ success: true, importedPath: 'C:\\notes\\imported\\imported.md' })),
    openPathMock: vi.fn(async () => ({ success: true })),
    revealMock: vi.fn(async () => ({ success: true })),
    openFileCalls: vi.fn(),
    searchMock: vi.fn(async () => ({ success: true, results: [] })),
  };
});

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    search: searchMock,
    importMarkdown: importMarkdownMock,
    openPath: openPathMock,
    reveal: revealMock,
    exportPDF: vi.fn(async () => ({ success: true })),
  }),
}));

vi.mock('../components/Editor/MdxEditorWrapper', () => ({
  default: () => <div data-testid="mock-editor" />,
}));

vi.mock('../hooks/useFileSystem', async () => {
  const ReactMod = await import('react');
  return {
    useFileSystem: () => {
      const [activeFile, setActiveFile] = ReactMod.useState<string | null>('C:\\notes\\work\\current.md');
      const [fileContent, setFileContent] = ReactMod.useState('');
      return {
        rootPath: 'C:\\notes',
        fileTree: [],
        activeFile,
        fileContent,
        draftContent: fileContent,
        isLoading: false,
        isSaving: false,
        saveState: 'idle',
        loadTree: loadTreeMock,
        openFile: async (targetPath: string) => {
          openFileCalls(targetPath);
          setActiveFile(targetPath);
        },
        updateDraft: vi.fn(),
        flushPendingSave: vi.fn(async () => true),
        saveFile: vi.fn(),
        createFile: createFileMock,
        renameNode: vi.fn(),
        deleteNode: vi.fn(),
        moveNode: vi.fn(),
        canBack: false,
        canForward: false,
        back: vi.fn(),
        forward: vi.fn(),
        setFileContent,
        setRoot: vi.fn(),
      };
    },
  };
});

describe('Task6: Notes 未勾选清单项与布局回归', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (window as any).electronAPI = {
      getPathForFile: () => 'C:\\tmp\\imported.md',
    };
  });

  it('导入后从顶栏新建笔记仍使用根目录，避免导入上下文污染', async () => {
    const { container } = render(<NotesPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['# imported'], 'imported.md', { type: 'text/markdown' });

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(importMarkdownMock).toHaveBeenCalledWith('C:\\tmp\\imported.md', 'C:\\notes\\work');
      expect(openFileCalls).toHaveBeenCalledWith('C:\\notes\\imported\\imported.md');
    });

    const topbarRight = container.querySelector('.notes-topbar-right') as HTMLElement;
    fireEvent.click(within(topbarRight).getByRole('button', { name: '新建笔记' }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'task6-new' } });
    fireEvent.click(screen.getByRole('button', { name: /创\s*建/ }));

    await waitFor(() => {
      expect(createFileMock).toHaveBeenCalledWith('C:\\notes\\task6-new.md', 'file');
    });
  });
});
