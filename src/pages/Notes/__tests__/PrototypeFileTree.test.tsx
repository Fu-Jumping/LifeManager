import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FileNode } from '../../../global';
import PrototypeFileTree from '../components/FileSidebar/PrototypeFileTree';

const sampleTree: FileNode[] = [
  {
    key: 'C:\\notes\\work',
    title: 'work',
    isLeaf: false,
    type: 'directory',
    children: [
      {
        key: 'C:\\notes\\work\\sub',
        title: 'sub',
        isLeaf: false,
        type: 'directory',
        children: [
          {
            key: 'C:\\notes\\work\\sub\\deep.md',
            title: 'deep.md',
            isLeaf: true,
            type: 'file',
          },
        ],
      },
    ],
  },
  {
    key: 'C:\\notes\\archive',
    title: 'archive',
    isLeaf: false,
    type: 'directory',
    children: [],
  },
];

describe('PrototypeFileTree interactions', () => {
  it('resets drag state on onDragEnd, stops drop propagation inside folders, and drops nested items onto root', () => {
    const onMove = vi.fn();
    const parentDropSpy = vi.fn();
    const { container } = render(
      <div onDrop={parentDropSpy}>
        <PrototypeFileTree
          treeData={sampleTree}
          rootPath={'C:\\notes'}
          activeFile={null}
          onSelect={vi.fn()}
          onDelete={vi.fn()}
          onMove={onMove}
        />
      </div>,
    );

    const docRow = screen.getByText('deep').closest('.notes-doc-row') as HTMLElement;
    const archiveRow = screen.getByText('archive').closest('.notes-folder-row') as HTMLElement;
    const treeRoot = container.querySelector('.notes-tree-root') as HTMLElement;

    const createDataTransfer = () => ({
      effectAllowed: 'move',
      dropEffect: 'move',
      types: ['application/x-lifemanager-note-path'],
      files: [],
      setData: vi.fn(),
      getData: vi.fn(() => ''),
    });

    // 1. Start drag and cancel via onDragEnd -> clears highlight and prevents stale drop
    fireEvent.dragStart(docRow, { dataTransfer: createDataTransfer() });
    fireEvent.dragOver(archiveRow, { dataTransfer: createDataTransfer() });
    expect(archiveRow).toHaveClass('is-drop-target');

    fireEvent.dragEnd(docRow);
    expect(archiveRow).not.toHaveClass('is-drop-target');

    fireEvent.drop(archiveRow, { dataTransfer: createDataTransfer() });
    expect(onMove).not.toHaveBeenCalled();

    // 2. Internal drop on folder stops propagation so parent containers (e.g. sidebar import) do not receive drop
    parentDropSpy.mockClear();
    fireEvent.dragStart(docRow, { dataTransfer: createDataTransfer() });
    fireEvent.drop(archiveRow, { dataTransfer: createDataTransfer() });
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith('C:\\notes\\work\\sub\\deep.md', 'C:\\notes\\archive\\deep.md');
    expect(parentDropSpy).not.toHaveBeenCalled();

    // 3. Drop onto tree root moves nested file back to rootPath and also stops propagation
    onMove.mockClear();
    parentDropSpy.mockClear();
    fireEvent.dragStart(docRow, { dataTransfer: createDataTransfer() });
    fireEvent.dragOver(treeRoot, { dataTransfer: createDataTransfer() });
    expect(treeRoot).toHaveClass('is-root-drop-target');
    fireEvent.drop(treeRoot, { dataTransfer: createDataTransfer() });
    expect(onMove).toHaveBeenCalledWith('C:\\notes\\work\\sub\\deep.md', 'C:\\notes\\deep.md');
    expect(treeRoot).not.toHaveClass('is-root-drop-target');
    expect(parentDropSpy).not.toHaveBeenCalled();
  });

  it('auto-expands collapsed ancestors when activeFile or expandedKeys selects a nested node', () => {
    const { rerender } = render(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath={'C:\\notes'}
        activeFile={null}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    // Manually collapse both work and sub
    fireEvent.click(screen.getByRole('button', { name: 'sub' }));
    fireEvent.click(screen.getByRole('button', { name: 'work' }));
    expect(screen.queryByText('deep')).not.toBeInTheDocument();

    // Opening deep.md auto-expands work and sub
    rerender(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath={'C:\\notes'}
        activeFile="C:\\notes\\work\\sub\\deep.md"
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    expect(screen.getByText('deep')).toBeInTheDocument();

    // Collapse sub again, then pass expandedKeys to force expand
    fireEvent.click(screen.getByRole('button', { name: 'sub' }));
    expect(screen.queryByText('deep')).not.toBeInTheDocument();

    rerender(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath={'C:\\notes'}
        activeFile="C:\\notes\\work\\sub\\deep.md"
        expandedKeys={['C:\\notes\\work\\sub']}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    expect(screen.getByText('deep')).toBeInTheDocument();
  });

  it('preserves collapsed state by rewriting collapsed paths after folder rename', () => {
    const onRenameCommit = vi.fn(() => true);
    const { rerender } = render(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath={'C:\\notes'}
        activeFile={null}
        onSelect={vi.fn()}
        onRenameCommit={onRenameCommit}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    // Collapse `work`
    fireEvent.click(screen.getByRole('button', { name: 'work' }));
    expect(screen.queryByText('sub')).not.toBeInTheDocument();

    // Trigger inline rename on `work` -> `projects`
    fireEvent.contextMenu(screen.getByRole('button', { name: 'work' }));
    fireEvent.click(screen.getByText('重命名'));

    const renameInput = screen.getByLabelText('重命名文件夹');
    fireEvent.change(renameInput, { target: { value: 'projects' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });

    expect(onRenameCommit).toHaveBeenCalledWith('C:\\notes\\work', 'projects');

    const renamedTree: FileNode[] = [
      {
        key: 'C:\\notes\\projects',
        title: 'projects',
        isLeaf: false,
        type: 'directory',
        children: [
          {
            key: 'C:\\notes\\projects\\sub',
            title: 'sub',
            isLeaf: false,
            type: 'directory',
            children: [],
          },
        ],
      },
    ];

    rerender(
      <PrototypeFileTree
        treeData={renamedTree}
        rootPath={'C:\\notes'}
        activeFile={null}
        onSelect={vi.fn()}
        onRenameCommit={onRenameCommit}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    // `projects` must stay collapsed after rename (aria-expanded lives on treeitem, not inner button)
    expect(screen.getByRole('button', { name: 'projects' }).closest('[role="treeitem"]')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('sub')).not.toBeInTheDocument();
  });

  it('rejects invalid inline rename segments without invoking onRenameCommit', () => {
    const onRenameCommit = vi.fn();
    render(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath={'C:\\notes'}
        activeFile={null}
        onSelect={vi.fn()}
        onRenameCommit={onRenameCommit}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    fireEvent.contextMenu(screen.getByText('deep'));
    fireEvent.click(screen.getByText('重命名'));

    const renameInput = screen.getByLabelText('重命名笔记');
    fireEvent.change(renameInput, { target: { value: 'bad/name' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });

    expect(onRenameCommit).not.toHaveBeenCalled();
  });

  it('T10-11: rejects Windows reserved device names and trailing dots/spaces on inline rename, and locks renamed files with .md suffix', async () => {
    const onRenameCommit = vi.fn();
    const onDelete = vi.fn();
    const movedTree: FileNode[] = [
      {
        key: 'C:\\notes\\deep.md',
        title: 'deep.md',
        isLeaf: true,
        type: 'file',
      },
      {
        key: 'C:\\notes\\renamed.md',
        title: 'renamed.md',
        isLeaf: true,
        type: 'file',
      },
    ];

    render(
      <PrototypeFileTree
        treeData={movedTree}
        rootPath={'C:\\notes'}
        activeFile={null}
        onSelect={vi.fn()}
        onRenameCommit={onRenameCommit}
        onDelete={onDelete}
        onMove={vi.fn()}
      />,
    );

    for (const invalidName of ['CON', 'con.md', 'NUL', 'COM1', 'LPT9', 'test.', 'test ']) {
      fireEvent.contextMenu(screen.getByText('deep'));
      const renameMenuItems = await screen.findAllByText('重命名');
      fireEvent.click(renameMenuItems[renameMenuItems.length - 1]);
      const renameInput = screen.getByLabelText('重命名笔记');
      fireEvent.change(renameInput, { target: { value: invalidName } });
      fireEvent.keyDown(renameInput, { key: 'Enter' });
      expect(onRenameCommit).not.toHaveBeenCalled();
    }

    let resolveRename!: (value: boolean) => void;
    onRenameCommit.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => { resolveRename = resolve; }),
    );

    fireEvent.contextMenu(screen.getByText('deep'));
    const renameMenuItems = await screen.findAllByText('重命名');
    fireEvent.click(renameMenuItems[renameMenuItems.length - 1]);
    const fileInput = screen.getByLabelText('重命名笔记');
    fireEvent.change(fileInput, { target: { value: 'renamed' } });
    fireEvent.keyDown(fileInput, { key: 'Enter' });

    expect(onRenameCommit).toHaveBeenCalledWith('C:\\notes\\deep.md', 'renamed');

    // While rename of deep.md -> renamed.md is in-flight, deleting renamed.md is blocked by the .md-normalized lock key
    fireEvent.contextMenu(screen.getByText('renamed'));
    const deleteMenuItemsWhileLocked = await screen.findAllByText('删除');
    fireEvent.click(deleteMenuItemsWhileLocked[deleteMenuItemsWhileLocked.length - 1]);
    expect(onDelete).not.toHaveBeenCalled();

    resolveRename(true);
    await waitFor(async () => {
      fireEvent.contextMenu(screen.getByText('renamed'));
      const deleteMenuItemsUnlocked = await screen.findAllByText('删除');
      fireEvent.click(deleteMenuItemsUnlocked[deleteMenuItemsUnlocked.length - 1]);
      expect(onDelete).toHaveBeenCalledWith('C:\\notes\\renamed.md');
    });
  });

  it('uses chevron-down for both collapsed and expanded folders, expands all when expandAll=true, and exposes tree accessibility attributes', () => {
    const { container, rerender } = render(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath="C:\\notes"
        activeFile={null}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    const treeItems = container.querySelectorAll('[role="treeitem"]');
    expect(treeItems.length).toBeGreaterThan(0);
    // Collapse `work` first so `deep` is hidden, then verify `expandAll` re-expands it
    fireEvent.click(screen.getByRole('button', { name: 'work' }));
    expect(screen.queryByText('deep')).not.toBeInTheDocument();
    const chevrons = container.querySelectorAll('.notes-folder-chevron[data-figma-icon]');
    expect(chevrons.length).toBeGreaterThanOrEqual(2);
    chevrons.forEach((icon) => {
      expect(icon).toHaveAttribute('data-figma-icon', 'chevron-down');
    });

    rerender(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath="C:\\notes"
        activeFile={null}
        expandAll
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    expect(screen.getByText('deep')).toBeInTheDocument();
    expect(container.querySelector('[role="group"]')).toBeInTheDocument();
    expect(container.querySelector('.notes-doc-more')?.getAttribute('aria-haspopup')).toBe('menu');
  });

  it('ignores Enter during IME composition and disables dragging while inline renaming', () => {
    const onRenameCommit = vi.fn();
    render(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath="C:\\notes"
        activeFile={null}
        onRenameCommit={onRenameCommit}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    fireEvent.contextMenu(screen.getByText('archive'));
    fireEvent.click(screen.getByText('重命名'));

    const input = screen.getByDisplayValue('archive') as HTMLInputElement;
    const row = input.closest('.notes-folder-row') as HTMLElement;
    expect(row).toHaveClass('is-renaming');
    expect(row).toHaveAttribute('draggable', 'false');

    fireEvent.change(input, { target: { value: 'archived' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(onRenameCommit).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRenameCommit).toHaveBeenCalledWith('C:\\notes\\archive', 'archived');
  });

  it('blocks invalid self or descendant drop targets on dragOver and shows relative paths in move submenu', async () => {
    render(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath="C:\\notes"
        activeFile={null}
        expandAll
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    const workRow = screen.getByText('work').closest('.notes-folder-row') as HTMLElement;
    const subRow = screen.getByText('sub').closest('.notes-folder-row') as HTMLElement;
    const deepRow = screen.getByText('deep').closest('.notes-doc-row') as HTMLElement;
    const dragTransfer = {
      effectAllowed: 'move',
      dropEffect: 'move',
      types: ['application/x-lifemanager-note-path'],
      files: [],
      setData: vi.fn(),
      getData: () => 'C:\\notes\\work',
    };

    fireEvent.dragStart(workRow, { dataTransfer: dragTransfer });
    expect(workRow).toHaveClass('is-dragging');

    fireEvent.dragOver(subRow, { dataTransfer: dragTransfer });
    expect(dragTransfer.dropEffect).toBe('none');
    expect(subRow).not.toHaveClass('is-drop-target');

    const deepMoreBtn = deepRow.querySelector('.notes-doc-more') as HTMLElement;
    fireEvent.click(deepMoreBtn);
    const moveMenuLabel = await screen.findByText('移动到', {}, { timeout: 5000 });
    const moveMenuTrigger = moveMenuLabel.closest('.ant-dropdown-menu-submenu-title') ?? moveMenuLabel;
    fireEvent.mouseEnter(moveMenuTrigger);
    await waitFor(
      () => {
        expect(screen.getByRole('menuitem', { name: '主文件夹' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'archive' })).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'C:\\notes\\archive' })).not.toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  });

  it('Round 4: swallows async rejections from file rename and move without unhandled promise rejections', async () => {
    const onRenameCommit = vi.fn(() => Promise.reject(new Error('rename ipc failed')));
    const onMove = vi.fn(() => Promise.reject(new Error('move ipc failed')));

    render(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath="C:\\notes"
        activeFile={null}
        expandAll
        onSelect={vi.fn()}
        onRenameCommit={onRenameCommit}
        onDelete={vi.fn()}
        onMove={onMove}
      />,
    );

    // File rename rejection
    fireEvent.contextMenu(screen.getByText('deep'));
    fireEvent.click(screen.getByText('重命名'));
    const renameInput = screen.getByLabelText('重命名笔记');
    fireEvent.change(renameInput, { target: { value: 'deep-renamed' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });
    expect(onRenameCommit).toHaveBeenCalledWith('C:\\notes\\work\\sub\\deep.md', 'deep-renamed');
    await Promise.resolve();
    await Promise.resolve();

    // File drag-move rejection
    const docRow = screen.getByText('deep').closest('.notes-doc-row') as HTMLElement;
    const archiveRow = screen.getByText('archive').closest('.notes-folder-row') as HTMLElement;
    const dragTransfer = {
      effectAllowed: 'move',
      dropEffect: 'move',
      types: ['application/x-lifemanager-note-path'],
      files: [],
      setData: vi.fn(),
      getData: () => 'C:\\notes\\work\\sub\\deep.md',
    };
    fireEvent.dragStart(docRow, { dataTransfer: dragTransfer });
    fireEvent.drop(archiveRow, { dataTransfer: dragTransfer });
    expect(onMove).toHaveBeenCalledWith('C:\\notes\\work\\sub\\deep.md', 'C:\\notes\\archive\\deep.md');

    await Promise.resolve();
    await Promise.resolve();
  });

  it('moves keyboard focus across both folders and file buttons on ArrowDown/ArrowUp/Home/End', () => {
    const { container } = render(
      <PrototypeFileTree
        treeData={sampleTree}
        rootPath="C:\\notes"
        activeFile={null}
        expandAll
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    const allRowElements = Array.from(
      container.querySelectorAll<HTMLElement>('.notes-folder-row, button.notes-folder-toggle, button.notes-doc-item'),
    );
    allRowElements.forEach((el) => {
      Object.defineProperty(el, 'offsetParent', { configurable: true, get: () => container });
    });

    const workBtn = screen.getByRole('button', { name: 'work' });
    const subBtn = screen.getByRole('button', { name: 'sub' });
    const deepBtn = screen.getByRole('button', { name: 'deep' });
    const archiveBtn = screen.getByRole('button', { name: 'archive' });
    const treeRoot = container.querySelector('.notes-tree-root') as HTMLElement;
    expect(treeRoot).toBeTruthy();

    workBtn.focus();
    expect(document.activeElement).toBe(workBtn);

    fireEvent.keyDown(workBtn, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(subBtn);

    fireEvent.keyDown(subBtn, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(deepBtn);

    fireEvent.keyDown(deepBtn, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(archiveBtn);

    fireEvent.keyDown(archiveBtn, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(deepBtn);

    fireEvent.keyDown(deepBtn, { key: 'Home' });
    expect(document.activeElement).toBe(workBtn);

    fireEvent.keyDown(workBtn, { key: 'End' });
    expect(document.activeElement).toBe(archiveBtn);
  });
});
