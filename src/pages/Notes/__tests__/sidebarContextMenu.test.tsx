import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';

vi.mock('../components/Editor/MdxEditorWrapper', () => ({
  default: () => <div />,
}));

vi.mock('../hooks/useFileSystem', () => ({
  useFileSystem: () => ({
    rootPath: 'C:\\notes',
    fileTree: [{ key: 'C:\\notes\\folder', title: 'folder', isLeaf: false, type: 'directory', children: [] }],
    activeFile: null,
    draftContent: '',
    persistedContent: '',
    fileContent: '',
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

describe('sidebar context menus', () => {
  it('shows create-inside-folder actions on prototype folder right click', async () => {
    const { container } = render(<NotesPage />);
    const folder = container.querySelector('.notes-folder-toggle');
    expect(folder).toBeTruthy();

    fireEvent.contextMenu(folder!);
    expect(await screen.findByText('在此文件夹中新建笔记')).toBeInTheDocument();
  });
});
