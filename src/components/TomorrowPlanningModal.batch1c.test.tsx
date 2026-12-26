import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DropResult } from '@hello-pangea/dnd';
import type { Task } from '../types';
import TomorrowPlanningModal from './TomorrowPlanningModal';

const {
  capturedOnDragEnd,
  setTaskPlanDateMock,
  getDBMock,
} = vi.hoisted(() => {
  const tasks: Task[] = [
    {
      id: 'pool-task-1',
      title: '任务池未排期任务',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:00:00.000Z',
    },
    {
      id: 'tomorrow-task-1',
      title: '已规划明日任务',
      status: 'todo',
      isDailyPlan: true,
      planDate: '2026-04-10',
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:00:00.000Z',
    },
  ];
  return {
    capturedOnDragEnd: { current: null as ((result: DropResult) => void) | null },
    setTaskPlanDateMock: vi.fn(async (_id: string, _date?: string) => ({
      changed: true,
      tasks: [...tasks],
    })),
    getDBMock: vi.fn(async () => ({ tasks })),
  };
});

vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({
    children,
    onDragEnd,
  }: {
    children: React.ReactNode;
    onDragEnd: (result: DropResult) => void;
  }) => {
    capturedOnDragEnd.current = onDragEnd;
    return <div data-testid="mock-dnd-context">{children}</div>;
  },
  Droppable: ({
    children,
    droppableId,
  }: {
    children: (
      provided: {
        innerRef: (el: HTMLElement | null) => void;
        droppableProps: Record<string, unknown>;
        placeholder: React.ReactNode;
      },
      snapshot: { isDraggingOver: boolean },
    ) => React.ReactNode;
    droppableId: string;
  }) => (
    <div data-testid={`mock-droppable-${droppableId}`}>
      {children(
        { innerRef: () => undefined, droppableProps: {}, placeholder: null },
        { isDraggingOver: false },
      )}
    </div>
  ),
  Draggable: ({
    children,
  }: {
    children: (
      provided: {
        innerRef: (el: HTMLElement | null) => void;
        draggableProps: { style?: React.CSSProperties };
        dragHandleProps: Record<string, unknown>;
      },
      snapshot: { isDragging: boolean },
    ) => React.ReactNode;
  }) => (
    <>
      {children(
        { innerRef: () => undefined, draggableProps: {}, dragHandleProps: {} },
        { isDragging: false },
      )}
    </>
  ),
}));

vi.mock('../commands/tasks', () => ({
  saveTask: vi.fn(),
  setTaskPlanDate: setTaskPlanDateMock,
}));

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: getDBMock,
}));

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ currentTheme: 'emerald' }),
}));

describe('TomorrowPlanningModal Batch 1C black-box regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedOnDragEnd.current = null;
  });

  it('AUD-055: treats same-column drags within pool or tomorrow as no-ops while allowing cross-column drags', async () => {
    render(
      <AntdApp>
        <TomorrowPlanningModal
          visible
          targetDate="2026-04-10"
          onCancel={() => undefined}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('tomorrow-plan-open-pool'));
    await screen.findByText('任务池未排期任务');
    expect(capturedOnDragEnd.current).not.toBeNull();

    // 1) 同列拖拽：任务池内重排 / 原地放下 -> 不应触发 setTaskPlanDate
    capturedOnDragEnd.current?.({
      draggableId: 'pool-task-1',
      type: 'DEFAULT',
      source: { droppableId: 'pool', index: 0 },
      destination: { droppableId: 'pool', index: 0 },
      reason: 'DROP',
      mode: 'FLUID',
      combine: null,
    });
    // 2) 同列拖拽：明日计划内重排 / 原地放下 -> 不得误清 planDate/startDate
    capturedOnDragEnd.current?.({
      draggableId: 'tomorrow-task-1',
      type: 'DEFAULT',
      source: { droppableId: 'tomorrow', index: 0 },
      destination: { droppableId: 'tomorrow', index: 0 },
      reason: 'DROP',
      mode: 'FLUID',
      combine: null,
    });
    // 3) 拖出有效区域（destination 为 null）-> 不应触发写入
    capturedOnDragEnd.current?.({
      draggableId: 'tomorrow-task-1',
      type: 'DEFAULT',
      source: { droppableId: 'tomorrow', index: 0 },
      destination: null,
      reason: 'CANCEL',
      mode: 'FLUID',
      combine: null,
    });

    expect(setTaskPlanDateMock).not.toHaveBeenCalled();

    // 4) 跨列拖拽：pool -> tomorrow 仍正常写入目标日期
    capturedOnDragEnd.current?.({
      draggableId: 'pool-task-1',
      type: 'DEFAULT',
      source: { droppableId: 'pool', index: 0 },
      destination: { droppableId: 'tomorrow', index: 0 },
      reason: 'DROP',
      mode: 'FLUID',
      combine: null,
    });

    await waitFor(() => {
      expect(setTaskPlanDateMock).toHaveBeenCalledTimes(1);
    });
    expect(setTaskPlanDateMock).toHaveBeenCalledWith('pool-task-1', '2026-04-10');
  });
});
