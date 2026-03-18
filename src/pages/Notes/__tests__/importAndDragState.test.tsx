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
    importMarkdown: vi.fn(async () => ({ success: true })),
    exportPDF: vi.fn(async () => ({ success: true })),
  }),
}));

describe('导入区与拖拽状态', () => {
  it('点击侧栏底部导入区会触发文件选择', () => {
    const { container } = render(<NotesPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const clickSpy = vi.spyOn(input, 'click');

    fireEvent.click(screen.getByRole('button', { name: '点击或拖曳至此导入markdown' }));

    expect(clickSpy).toHaveBeenCalled();
  });
});
