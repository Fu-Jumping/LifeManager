import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';
import FileTree from '../components/FileSidebar/FileTree';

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

  it('shows create-inside-folder actions on folder right click', async () => {
    render(
      <FileTree
        treeData={[{ key: 'C:\\notes\\folder', title: 'folder', isLeaf: false, type: 'directory', children: [] } as any]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
      />,
    );

    fireEvent.contextMenu(screen.getByText('folder'));
    expect(await screen.findByText('在此文件夹中新建笔记')).toBeInTheDocument();
  });

  it('expands children when the folder row is clicked', async () => {
    render(
      <FileTree
        treeData={[
          {
            key: 'C:\\notes\\folder',
            title: 'folder',
            isLeaf: false,
            type: 'directory',
            children: [{ key: 'C:\\notes\\folder\\a.md', title: 'a.md', isLeaf: true, type: 'file' }],
          } as any,
        ]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
      />,
    );

    expect(screen.queryByText('a.md')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('folder'));
    expect(await screen.findByText('a.md')).toBeInTheDocument();
  });

  it('still allows left-click expansion after a folder context click', async () => {
    render(
      <FileTree
        treeData={[
          {
            key: 'C:\\notes\\folder',
            title: 'folder',
            isLeaf: false,
            type: 'directory',
            children: [{ key: 'C:\\notes\\folder\\a.md', title: 'a.md', isLeaf: true, type: 'file' }],
          } as any,
        ]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
      />,
    );

    const folder = screen.getByText('folder');
    fireEvent.contextMenu(folder);
    expect(screen.queryByText('a.md')).not.toBeInTheDocument();
    fireEvent.click(folder);
    expect(await screen.findByText('a.md')).toBeInTheDocument();
  });

  it('renders an accessible node action button with non-hover fallback styles', () => {
    const { container } = render(
      <FileTree
        treeData={[{ key: 'C:\\notes\\folder', title: 'folder', isLeaf: false, type: 'directory', children: [] } as any]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
      />,
    );

    const actionButton = container.querySelector('button.notes-tree-action-btn') as HTMLButtonElement | null;
    expect(actionButton).not.toBeNull();
    expect(actionButton?.getAttribute('aria-label')).toContain('folder');
    expect(actionButton?.closest('.notes-tree-action-slot')).not.toBeNull();
    expect(container.querySelector('.notes-tree-node-row')).not.toBeNull();
    expect(container.querySelector('.notes-tree-node-label')).toHaveTextContent('folder');
  });

  it('renders folder and file icons inline with the node row labels', () => {
    render(
      <FileTree
        treeData={[
          { key: 'C:\\notes\\folder', title: 'folder', isLeaf: false, type: 'directory', children: [] } as any,
          { key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' } as any,
        ]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
      />,
    );

    const folderRow = screen.getByText('folder').closest('.notes-tree-node-row');
    const fileRow = screen.getByText('a.md').closest('.notes-tree-node-row');

    expect(folderRow?.querySelector('.notes-tree-node-icon')).not.toBeNull();
    expect(fileRow?.querySelector('.notes-tree-node-icon')).not.toBeNull();
    expect(folderRow?.querySelector('.notes-tree-node-icon + .notes-tree-node-label')).not.toBeNull();
    expect(fileRow?.querySelector('.notes-tree-node-icon + .notes-tree-node-label')).not.toBeNull();
  });

  it('wraps the folder switcher arrow in dedicated centering shells', () => {
    const { container } = render(
      <FileTree
        treeData={[{ key: 'C:\\notes\\folder', title: 'folder', isLeaf: false, type: 'directory', children: [] } as any]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
      />,
    );

    const switcher = container.querySelector('.ant-tree-switcher');
    expect(switcher?.querySelector('.notes-tree-switcher-shell')).not.toBeNull();
    expect(switcher?.querySelector('.notes-tree-switcher-icon')).not.toBeNull();
    expect(switcher?.querySelector('.notes-tree-switcher-glyph')).not.toBeNull();
  });

  it('marks a folder row as the active drop target while dragging over it', () => {
    const { container } = render(
      <FileTree
        treeData={[{ key: 'C:\\notes\\folder', title: 'folder', isLeaf: false, type: 'directory', children: [] } as any]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
      />,
    );

    const folder = screen.getByText('folder');
    fireEvent.dragEnter(folder);
    expect(container.querySelector('.ant-tree-treenode.notes-drop-folder-node')).not.toBeNull();

    fireEvent.dragLeave(folder);
    expect(container.querySelector('.ant-tree-treenode.notes-drop-folder-node')).toBeNull();
  });

  it('does not mark file rows as folder drop targets', async () => {
    const { container } = render(
      <FileTree
        treeData={[
          {
            key: 'C:\\notes\\folder',
            title: 'folder',
            isLeaf: false,
            type: 'directory',
            children: [{ key: 'C:\\notes\\folder\\a.md', title: 'a.md', isLeaf: true, type: 'file' }],
          } as any,
        ]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
      />,
    );

    fireEvent.click(screen.getByText('folder'));
    const file = await screen.findByText('a.md');
    fireEvent.dragEnter(file);
    expect(container.querySelector('.ant-tree-treenode.notes-drop-folder-node')).toBeNull();
  });
});
