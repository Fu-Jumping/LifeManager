import '@testing-library/jest-dom';
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';

const exportPDFMock = vi.fn<() => Promise<{ success: boolean; filePath?: string }>>(async () => ({ success: true, filePath: 'C:\\exports\\note.pdf' }));
const flushPendingSaveMock = vi.fn(async () => true);

const hookState = {
  rootPath: 'C:\\notes',
  fileTree: [],
  activeFile: null as string | null,
  draftContent: '',
  persistedContent: '',
  fileContent: '',
  isLoading: false,
  isSaving: false,
  saveState: 'idle' as const,
  loadTree: vi.fn(),
  openFile: vi.fn(),
  saveFile: vi.fn(),
  updateDraft: vi.fn(),
  flushPendingSave: flushPendingSaveMock,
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
};

vi.mock('../components/Editor/MdxEditorWrapper', () => ({
  default: () => <div data-testid="mdx-editor" />,
}));

vi.mock('../hooks/useFileSystem', () => ({
  useFileSystem: () => hookState,
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    readDir: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    create: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
    move: vi.fn(),
    reveal: vi.fn(async () => ({ success: true })),
    openPath: vi.fn(async () => ({ success: true })),
    importMarkdown: vi.fn(async () => ({ success: true })),
    getRoot: vi.fn(async () => 'C:\\notes'),
    setRoot: vi.fn(async () => ({ success: true })),
    exportPDF: exportPDFMock,
  }),
}));

describe('Notes PDF export entry', () => {
  beforeEach(() => {
    localStorage.clear();
    exportPDFMock.mockClear();
    flushPendingSaveMock.mockClear();
    hookState.activeFile = null;
    hookState.fileContent = '';
    hookState.draftContent = '';
  });

  it('has no export entry before a note is active', () => {
    render(<NotesPage />);

    expect(screen.queryByRole('button', { name: '更多排版与文档设置' })).not.toBeInTheDocument();
    expect(screen.queryByText('导出为 PDF')).not.toBeInTheDocument();
    expect(screen.getByText('还没有笔记文档')).toBeInTheDocument();
  });

  it('flushes pending edits and passes the current file path to the export API', async () => {
    hookState.activeFile = 'C:\\notes\\active.md';
    hookState.fileContent = '# Active note';
    hookState.draftContent = '# Active note';

    render(<NotesPage />);

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('导出为 PDF'));

    await act(async () => {
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(flushPendingSaveMock).toHaveBeenCalledWith('export-pdf');
      expect(exportPDFMock).toHaveBeenCalledWith({ filePath: 'C:\\notes\\active.md' });
    });
  });

  it('prevents re-entrant PDF export clicks while a previous export is still pending', async () => {
    let resolveExport!: (value: { success: boolean; filePath?: string }) => void;
    exportPDFMock.mockImplementationOnce(
      () => new Promise<{ success: boolean; filePath?: string }>((resolve) => {
        resolveExport = resolve;
      }),
    );

    hookState.activeFile = 'C:\\notes\\active.md';
    render(<NotesPage />);

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('导出为 PDF'));

    await waitFor(() => {
      expect(exportPDFMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('导出为 PDF'));
    expect(exportPDFMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveExport({ success: true, filePath: 'C:\\exports\\note.pdf' });
      await Promise.resolve();
    });
  });
});
