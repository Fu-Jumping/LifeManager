import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import type { Task, TaskScene, TaskStatus } from '../../../types';
import { getProjectStatus, isProjectTask } from '../../../services/projectRules';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { DSButton, FigmaIcon } from '../../../components/design-system';
import { IconLabel } from '../../../components/generated-icons/IconLabel';
import { getTaskSceneColor, getTaskStatusColor } from '../taskManagerViewMeta';
import TaskManagerDraggableTaskCard from './TaskManagerDraggableTaskCard';
import TaskManagerEmptyState from './TaskManagerEmptyState';

type TaskManagerKanbanViewProps = {
  tasks: Task[];
  groupBy: 'status' | 'scene';
  logicalDate?: string;
  dayStartHour?: number;
  selectedTaskId?: string | null;
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onDragEnd: (result: DropResult) => void;
  onTaskUpdate?: (task: Task) => boolean | void | Promise<boolean | void>;
  onDelete?: (task: Task) => boolean | void | Promise<boolean | void>;
  onAddTask: () => void;
};

type TaskManagerKanbanColumnProps = {
  column: { id: string; title: React.ReactNode; color: string };
  groupBy: 'status' | 'scene';
  logicalDate?: string;
  dayStartHour?: number;
  tasks: Task[];
  selectedTaskId?: string | null;
  showInlineEmpty: boolean;
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onTaskUpdate?: (task: Task) => boolean | void | Promise<boolean | void>;
  onDelete?: (task: Task) => boolean | void | Promise<boolean | void>;
};

const KANBAN_COLUMN_PAGE_SIZE = 40;

const getDragCloneContainer = () => document.body;

const TaskManagerKanbanColumn: React.FC<TaskManagerKanbanColumnProps> = ({
  column,
  groupBy,
  logicalDate,
  dayStartHour = 0,
  tasks,
  selectedTaskId = null,
  showInlineEmpty,
  onEdit,
  onView,
  onTaskUpdate,
  onDelete,
}) => {
  const columnScrollbar = useTransientScrollbar();
  const [visibleLimit, setVisibleLimit] = useState(KANBAN_COLUMN_PAGE_SIZE);

  useEffect(() => {
    setVisibleLimit(KANBAN_COLUMN_PAGE_SIZE);
  }, [groupBy]);

  const selectedIndex = useMemo(
    () => (selectedTaskId ? tasks.findIndex((task) => task.id === selectedTaskId) : -1),
    [selectedTaskId, tasks],
  );
  const effectiveLimit = selectedIndex >= visibleLimit ? selectedIndex + 1 : visibleLimit;
  const visibleTasks = useMemo(
    () => tasks.slice(0, effectiveLimit),
    [effectiveLimit, tasks],
  );
  const remainingCount = Math.max(0, tasks.length - visibleTasks.length);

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
            logicalDate={logicalDate}
            dayStartHour={dayStartHour}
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
            {visibleTasks.map((task, index) => {
              const isRecurringTemplate = task.dateMode === 'recurring' && !task.occurrenceMeta;
              const isDragDisabled = groupBy === 'status' && isRecurringTemplate;
              return (
                <Draggable
                  key={task.id}
                  draggableId={task.id}
                  index={index}
                  isDragDisabled={isDragDisabled}
                >
                  {(dragProvided, dragSnapshot) => (
                    <TaskManagerDraggableTaskCard
                      ref={dragProvided.innerRef}
                      task={task}
                      variant="kanban"
                      accentColor={column.color}
                      logicalDate={logicalDate}
                      dayStartHour={dayStartHour}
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
              );
            })}
            {tasks.length === 0 && showInlineEmpty ? (
              <TaskManagerEmptyState
                view="kanban"
                density="inline"
                description="暂无任务"
                className="task-manager-kanban__empty"
              />
            ) : null}
            {provided.placeholder}
            {remainingCount > 0 ? (
              <div style={{ paddingTop: 4 }}>
                <DSButton
                  htmlType="button"
                  mode="outlined"
                  intent="solid"
                  style={{ width: '100%' }}
                  data-testid={`task-kanban-load-more-${column.id}`}
                  onClick={() => {
                    setVisibleLimit((prev) => Math.max(prev, effectiveLimit) + KANBAN_COLUMN_PAGE_SIZE);
                  }}
                >
                  {`显示更多（还有 ${remainingCount} 项）`}
                </DSButton>
              </div>
            ) : null}
          </div>
        </section>
      )}
    </Droppable>
  );
};

const resolveKanbanStatusColumn = (task: Task, logicalDate: string, dayStartHour = 0): TaskStatus => {
  if (isProjectTask(task)) {
    const projectStatus = getProjectStatus(task, logicalDate, dayStartHour);
    if (projectStatus === 'completed') return 'completed';
    if (projectStatus === 'paused') return 'blocked';
    return 'todo';
  }
  return TASK_STATUSES[task.status] ? task.status : 'todo';
};

const TaskManagerKanbanView: React.FC<TaskManagerKanbanViewProps> = ({
  tasks,
  groupBy,
  logicalDate,
  dayStartHour = 0,
  selectedTaskId = null,
  onEdit,
  onView,
  onDragEnd,
  onTaskUpdate,
  onDelete,
  onAddTask,
}) => {
  const effectiveDate = logicalDate || formatLogicalDate(undefined, dayStartHour);
  const boardScrollbar = useTransientScrollbar();
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [scrollCue, setScrollCue] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  const syncScrollCue = useCallback(() => {
    const el = boardRef.current;
    if (!el) return;
    const canScrollLeft = el.scrollLeft > 4;
    const canScrollRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setScrollCue((prev) => (
      prev.left === canScrollLeft && prev.right === canScrollRight
        ? prev
        : { left: canScrollLeft, right: canScrollRight }
    ));
  }, []);

  useEffect(() => {
    const el = boardRef.current;
    if (!el) return undefined;
    syncScrollCue();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', syncScrollCue);
      return () => window.removeEventListener('resize', syncScrollCue);
    }
    const observer = new ResizeObserver(syncScrollCue);
    observer.observe(el);
    return () => observer.disconnect();
  }, [groupBy, syncScrollCue, tasks.length]);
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
        color: getTaskStatusColor(key),
      }));
    }

    return [
      ...Object.entries(TASK_SCENES).map(([key, { label, iconName }]) => ({
        id: key,
        title: <IconLabel name={iconName} label={label} size={18} />,
        color: getTaskSceneColor(key as TaskScene),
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
        ? resolveKanbanStatusColumn(task, effectiveDate, dayStartHour)
        : (task.scene && map[task.scene] ? task.scene : 'other');
      (map[key] ?? map.todo ?? []).push(task);
    });
    return map;
  }, [columns, dayStartHour, effectiveDate, groupBy, tasks]);

  return (
    <DragDropContext onDragEnd={onDragEnd}>
      <div className="task-manager-kanban-shell">
        <div
          ref={boardRef}
          data-testid="task-manager-kanban-board-scroll"
          data-can-scroll-left={scrollCue.left ? 'true' : 'false'}
          data-can-scroll-right={scrollCue.right ? 'true' : 'false'}
          className={`task-manager-kanban ${boardScrollbar.scrollbarClassName}`}
          onScroll={(event) => {
            boardScrollbar.handleScroll(event);
            syncScrollCue();
          }}
        >
          {columns.map((col) => (
            <TaskManagerKanbanColumn
              key={col.id}
              column={col}
              groupBy={groupBy}
              logicalDate={effectiveDate}
              dayStartHour={dayStartHour}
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
