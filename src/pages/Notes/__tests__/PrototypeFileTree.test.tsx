import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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

    // `projects` must stay collapsed after rename
    expect(screen.getByRole('button', { name: 'projects' })).toHaveAttribute('aria-expanded', 'false');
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
});
