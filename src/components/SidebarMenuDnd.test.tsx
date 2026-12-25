import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SidebarDragResult, SidebarMenuNavItem } from './sidebarMenuTypes';

const dndMocks = vi.hoisted(() => ({
  dragHandleKeyDown: vi.fn((event: { key: string; preventDefault: () => void }) => {
    if (event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault();
    }
  }),
  capturedOnDragEnd: null as ((result: SidebarDragResult) => void) | null,
}));

vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({
    children,
    onDragEnd,
  }: {
    children: React.ReactNode;
    onDragEnd: (result: SidebarDragResult) => void;
  }) => {
    dndMocks.capturedOnDragEnd = onDragEnd;
    return <div data-testid="mock-dnd-context">{children}</div>;
  },
  Droppable: ({ children }: { children: (provided: any) => React.ReactNode }) =>
    children({
      innerRef: vi.fn(),
      droppableProps: {},
      placeholder: null,
    }),
  Draggable: ({
    children,
    draggableId,
  }: {
    children: (provided: any, snapshot: any) => React.ReactNode;
    draggableId: string;
  }) =>
    children(
      {
        innerRef: vi.fn(),
        draggableProps: { style: {}, 'data-draggable-id': draggableId },
        dragHandleProps: {
          tabIndex: 0,
          onKeyDown: dndMocks.dragHandleKeyDown,
        },
      },
      { isDragging: false },
    ),
}));

import SidebarMenuDnd from './SidebarMenuDnd';

const sampleItems: SidebarMenuNavItem[] = [
  { key: '1', icon: <span>1</span>, label: '每日总结' },
  { key: '7', icon: <span>7</span>, label: '周历面板' },
  { key: '2', icon: <span>2</span>, label: '任务管理' },
];

describe('SidebarMenuDnd', () => {
  afterEach(() => {
    vi.clearAllMocks();
    dndMocks.capturedOnDragEnd = null;
  });

  it('forwards dragHandleProps.onKeyDown for Space/Arrow reordering while keeping Enter navigation', () => {
    const onNavigate = vi.fn();
    const onDragEnd = vi.fn();

    render(
      <SidebarMenuDnd
        items={sampleItems}
        currentKey="1"
        collapsed={false}
        onNavigate={onNavigate}
        onDragEnd={onDragEnd}
      />,
    );

    const item = screen.getByTestId('sidebar-nav-7');
    expect(item).toHaveAttribute('data-sidebar-key', '7');

    fireEvent.keyDown(item, { key: ' ' });
    expect(dndMocks.dragHandleKeyDown).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();

    fireEvent.keyDown(item, { key: 'ArrowDown' });
    expect(dndMocks.dragHandleKeyDown).toHaveBeenCalledTimes(2);
    expect(onNavigate).not.toHaveBeenCalled();

    fireEvent.keyDown(item, { key: 'Enter' });
    expect(dndMocks.dragHandleKeyDown).toHaveBeenCalledTimes(3);
    expect(onNavigate).toHaveBeenCalledWith('7');
  });

  it('does not navigate on Enter if dragHandleProps.onKeyDown already prevented default or on repeat', () => {
    const onNavigate = vi.fn();
    dndMocks.dragHandleKeyDown.mockImplementationOnce((event: { preventDefault: () => void }) => {
      event.preventDefault();
    });

    render(
      <SidebarMenuDnd
        items={sampleItems}
        currentKey="1"
        collapsed={false}
        onNavigate={onNavigate}
        onDragEnd={vi.fn()}
      />,
    );

    const item = screen.getByTestId('sidebar-nav-2');
    fireEvent.keyDown(item, { key: 'Enter' });
    expect(onNavigate).not.toHaveBeenCalled();

    fireEvent.keyDown(item, { key: 'Enter', repeat: true });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('ignores no-op drag end results (missing destination or same index) and forwards real moves', () => {
    const onDragEnd = vi.fn();

    render(
      <SidebarMenuDnd
        items={sampleItems}
        currentKey="1"
        collapsed={false}
        onNavigate={vi.fn()}
        onDragEnd={onDragEnd}
      />,
    );

    dndMocks.capturedOnDragEnd?.({ source: { index: 1 }, destination: null });
    dndMocks.capturedOnDragEnd?.({ source: { index: 1 }, destination: { index: 1 } });
    expect(onDragEnd).not.toHaveBeenCalled();

    dndMocks.capturedOnDragEnd?.({ source: { index: 0 }, destination: { index: 2 } });
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenCalledWith({ source: { index: 0 }, destination: { index: 2 } });
  });
});
