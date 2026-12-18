import React, { useMemo } from 'react';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import type { Task, TaskStatus } from '../../../types';
import { TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { FigmaIcon } from '../../../components/design-system';
import { IconLabel } from '../../../components/generated-icons/IconLabel';
import TaskManagerDraggableTaskCard from './TaskManagerDraggableTaskCard';
import TaskManagerEmptyState from './TaskManagerEmptyState';

type TaskManagerKanbanViewProps = {
  tasks: Task[];
  groupBy: 'status' | 'scene';
  selectedTaskId?: string | null;
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onDragEnd: (result: DropResult) => void;
  onTaskUpdate?: (task: Task) => void;
  onDelete?: (task: Task) => void;
  onAddTask: () => void;
};

type TaskManagerKanbanColumnProps = {
  column: { id: string; title: React.ReactNode; color: string };
  tasks: Task[];
  selectedTaskId?: string | null;
  showInlineEmpty: boolean;
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onTaskUpdate?: (task: Task) => void;
  onDelete?: (task: Task) => void;
};

const getDragCloneContainer = () => document.body;

const TaskManagerKanbanColumn: React.FC<TaskManagerKanbanColumnProps> = ({
  column,
  tasks,
  selectedTaskId = null,
  showInlineEmpty,
  onEdit,
  onView,
  onTaskUpdate,
  onDelete,
}) => {
  const columnScrollbar = useTransientScrollbar();

  return (
    <Droppable
      droppableId={column.id}
      ignoreContainerClipping
      getContainerForClone={getDragCloneContainer}
      renderClone={(dragProvided, snapshot, rubric) => {
        const task = tasks[rubric.source.index];
        if (!task) return null;
        return (
          <TaskManagerDraggableTaskCard
            ref={dragProvided.innerRef}
            task={task}
            variant="kanban"
            accentColor={column.color}
            draggableProps={dragProvided.draggableProps}
            dragHandleProps={dragProvided.dragHandleProps}
            isDragging={snapshot.isDragging}
            isClone
            onEdit={onEdit}
            onView={onView}
            onTaskUpdate={onTaskUpdate}
            onDelete={onDelete}
          />
        );
      }}
    >
      {(provided, snapshot) => (
        <section
          data-testid={`task-kanban-column-${column.id}`}
          data-dnd-render-clone="body-portal"
          data-dnd-ignore-container-clipping="true"
          ref={provided.innerRef}
          {...provided.droppableProps}
          className={`task-manager-kanban__column${snapshot.isDraggingOver ? ' task-manager-kanban__column--drag-over' : ''}`}
        >
          <header className="task-manager-kanban__column-header task-manager-translucent-header">
            <span>{column.title}</span>
            <span className="task-manager-kanban__badge" data-testid={`task-manager-kanban-count-${column.id}`}>
              {tasks.length}
            </span>
          </header>
          <div
            data-testid={`task-manager-kanban-column-scroll-${column.id}`}
            className={`task-manager-kanban__column-scroll task-manager-scroll-fade-y ${columnScrollbar.scrollbarClassName}`}
            onScroll={columnScrollbar.handleScroll}
          >
            {tasks.map((task, index) => (
              <Draggable key={task.id} draggableId={task.id} index={index}>
                {(dragProvided, dragSnapshot) => (
                  <TaskManagerDraggableTaskCard
                    ref={dragProvided.innerRef}
                    task={task}
                    variant="kanban"
                    accentColor={column.color}
                    draggableProps={dragProvided.draggableProps}
                    dragHandleProps={dragProvided.dragHandleProps}
                    isDragging={dragSnapshot.isDragging}
                    isSelected={Boolean(selectedTaskId && selectedTaskId === task.id)}
                    onEdit={onEdit}
                    onView={onView}
                    onTaskUpdate={onTaskUpdate}
                    onDelete={onDelete}
                  />
                )}
              </Draggable>
            ))}
            {tasks.length === 0 && showInlineEmpty ? (
              <TaskManagerEmptyState
                view="kanban"
                density="inline"
                description="暂无任务"
                className="task-manager-kanban__empty"
              />
            ) : null}
            {provided.placeholder}
          </div>
        </section>
      )}
    </Droppable>
  );
};

const TaskManagerKanbanView: React.FC<TaskManagerKanbanViewProps> = ({
  tasks,
  groupBy,
  selectedTaskId = null,
  onEdit,
  onView,
  onDragEnd,
  onTaskUpdate,
  onDelete,
  onAddTask,
}) => {
  const boardScrollbar = useTransientScrollbar();
  const columns = useMemo(() => {
    if (groupBy === 'status') {
      const orderedStatusKeys: TaskStatus[] = ['todo', 'completed', 'blocked', 'in_review'];
      return orderedStatusKeys.map((key) => ({
        id: key,
        title: (
          <IconLabel
            name={TASK_STATUSES[key].iconName}
            label={TASK_STATUSES[key].label}
            size={18}
          />
        ),
        color: TASK_STATUSES[key].color,
      }));
    }

    return [
      ...Object.entries(TASK_SCENES).map(([key, { label, color, iconName }]) => ({
        id: key,
        title: <IconLabel name={iconName} label={label} size={18} />,
        color,
      })),
      {
        id: 'other',
        title: (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, lineHeight: 1.2 }}>
            <FigmaIcon name="inbox" size={16} />
            <span>未分类</span>
          </span>
        ),
        color: 'var(--lm-paper-text-tertiary)',
      },
    ];
  }, [groupBy]);

  const tasksByGroup = useMemo(() => {
    const map: Record<string, Task[]> = {};
    columns.forEach((col) => {
      map[col.id] = [];
    });

    tasks.forEach((task) => {
      const key = groupBy === 'status'
        ? (map[task.status] ? task.status : 'todo')
        : (task.scene && map[task.scene] ? task.scene : 'other');
      map[key].push(task);
    });
    return map;
  }, [columns, groupBy, tasks]);

  return (
    <DragDropContext onDragEnd={onDragEnd}>
      <div className="task-manager-kanban-shell">
        <div
          data-testid="task-manager-kanban-board-scroll"
          className={`task-manager-kanban ${boardScrollbar.scrollbarClassName}`}
          onScroll={boardScrollbar.handleScroll}
        >
          {columns.map((col) => (
            <TaskManagerKanbanColumn
              key={col.id}
              column={col}
              tasks={tasksByGroup[col.id] ?? []}
              selectedTaskId={selectedTaskId}
              showInlineEmpty={tasks.length > 0}
              onEdit={onEdit}
              onView={onView}
              onTaskUpdate={onTaskUpdate}
              onDelete={onDelete}
            />
          ))}
        </div>
        {tasks.length === 0 ? (
          <TaskManagerEmptyState
            view="kanban"
            density="compact"
            className="task-manager-kanban__empty-overlay"
            onAddTask={onAddTask}
          />
        ) : null}
      </div>
    </DragDropContext>
  );
};

export default TaskManagerKanbanView;
