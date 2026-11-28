import { act, render } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { describe, expect, it, vi } from 'vitest';
import WeekView from './index';

dayjs.extend(isoWeek);

const { dndState } = vi.hoisted(() => ({
  dndState: {
    onDragEnd: null as ((result: {
      draggableId: string;
      source: { droppableId: string; index: number };
      destination: { droppableId: string; index: number } | null;
    }) => void) | null,
  },
}));

vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children, onDragEnd }: { children: React.ReactNode; onDragEnd: typeof dndState.onDragEnd }) => {
    dndState.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
  Droppable: ({ children, droppableId, isDropDisabled }: {
    children: (provided: {
      innerRef: () => void;
      droppableProps: Record<string, unknown>;
      placeholder: React.ReactNode;
    }, snapshot: { isDraggingOver: boolean }) => React.ReactNode;
    droppableId: string;
    isDropDisabled?: boolean;
  }) => <div data-testid={`droppable-${droppableId}`} data-drop-disabled={Boolean(isDropDisabled)}>
    {children({
      innerRef: () => undefined,
      droppableProps: { 'data-droppable-id': droppableId },
      placeholder: null,
    }, { isDraggingOver: false })}
  </div>,
  Draggable: ({ children, draggableId }: {
    children: (provided: {
      innerRef: () => void;
      draggableProps: { style: Record<string, never> };
      dragHandleProps: Record<string, unknown>;
    }, snapshot: { isDragging: boolean }) => React.ReactNode;
    draggableId: string;
    index: number;
  }) => children({
    innerRef: () => undefined,
    draggableProps: { style: {} },
    dragHandleProps: { 'data-drag-handle-id': draggableId },
  }, { isDragging: false }),
}));

describe('WeekView drag contracts', () => {
  it('forwards an all-day drop without a time so the task becomes all-day', () => {
    const onTaskDrop = vi.fn();
    const data = {
      tasks: [{ id: 'timed-task', title: '保留时间的任务', status: 'todo', dateMode: 'single', startDate: '2026-05-04', planDate: '2026-05-04', startTime: '09:00', endTime: '10:30' }],
      taskOccurrences: [],
      courses: [],
      semesters: [],
      settings: { schedule: { startHour: 7, endHour: 23, startOfWeek: 1 } },
    } as any;
    const { getByTestId } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={onTaskDrop}
      />,
    );

    expect(getByTestId('droppable-all-day-4')).toHaveAttribute('data-drop-disabled', 'false');
    act(() => {
      dndState.onDragEnd?.({
        draggableId: 'timed-task',
        source: { droppableId: 'day-0-time-09:00', index: 0 },
        destination: { droppableId: 'all-day-4', index: 0 },
      });
    });

    expect(onTaskDrop).toHaveBeenCalledExactlyOnceWith('timed-task', '2026-05-08');
  });
});
