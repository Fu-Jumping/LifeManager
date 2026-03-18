import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import FileTree from '../components/FileSidebar/FileTree';

const treePropsSpy = vi.fn();

vi.mock('antd', async () => ({
  Dropdown: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Tree: (props: any) => {
    treePropsSpy(props);
    return (
      <div>
        {props.treeData.map((node: any) => (
          <div key={node.key}>{props.titleRender(node)}</div>
        ))}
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

describe('FileTree readOnly mode', () => {
  it('hides file operations and disables dragging when readOnly', () => {
    render(
      <FileTree
        treeData={[{ key: 'C:\\journals\\2026', title: '2026', isLeaf: false, type: 'directory', children: [] } as any]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
        readOnly
      />,
    );

    expect(treePropsSpy).toHaveBeenCalled();
    expect(treePropsSpy.mock.calls.at(-1)?.[0]?.draggable).toBe(false);
    expect(screen.queryByRole('button', { name: /更多操作/i })).not.toBeInTheDocument();
  });
});
