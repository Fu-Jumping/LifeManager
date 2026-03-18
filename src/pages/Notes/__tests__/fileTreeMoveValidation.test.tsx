import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const treePropsSpy = vi.fn();

vi.mock('antd', async () => ({
  Dropdown: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Tree: (props: any) => {
    treePropsSpy(props);
    return (
      <div>
        <button
          type="button"
          onClick={() =>
            props.onDrop?.({
              node: { key: 'C:\\notes\\target.md', isLeaf: true },
              dragNode: { key: 'C:\\notes\\source.md' },
              dropToGap: false,
            })
          }
        >
          drop-file
        </button>
        <button
          type="button"
          onClick={() =>
            props.onDrop?.({
              node: { key: 'C:\\notes\\folder\\nested', isLeaf: false },
              dragNode: { key: 'C:\\notes\\folder' },
              dropToGap: false,
            })
          }
        >
          drop-descendant
        </button>
      </div>
    );
  },
  message: {
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    reveal: vi.fn(async () => ({ success: true })),
  }),
}));

import FileTree from '../components/FileSidebar/FileTree';

describe('FileTree move validation', () => {
  it('rejects dropping onto a file node before calling onMove', () => {
    const onMove = vi.fn();
    const onInvalidMove = vi.fn();

    render(
      <FileTree
        treeData={[]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={onMove}
        onInvalidMove={onInvalidMove}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'drop-file' }));

    expect(onMove).not.toHaveBeenCalled();
    expect(onInvalidMove).toHaveBeenCalledWith('不能拖拽到文件节点');
  });

  it('rejects moving a folder into its own descendant', () => {
    const onMove = vi.fn();
    const onInvalidMove = vi.fn();

    render(
      <FileTree
        treeData={[]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={onMove}
        onInvalidMove={onInvalidMove}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'drop-descendant' }));

    expect(onMove).not.toHaveBeenCalled();
    expect(onInvalidMove).toHaveBeenCalledWith('不能移动到当前位置或其子目录');
  });
});
