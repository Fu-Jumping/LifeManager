import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import type { Task, TaskQuadrant } from '../../../types';
import { TASK_QUADRANTS } from '../../../utils/constants';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { IconLabel } from '../../../components/generated-icons/IconLabel';
import TaskManagerDraggableTaskCard from './TaskManagerDraggableTaskCard';
import TaskManagerEmptyState from './TaskManagerEmptyState';

type TaskManagerQuadrantViewProps = {
  tasks: Task[];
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

type QuadrantColumnProps = TaskManagerQuadrantViewProps & {
  quadrant: TaskQuadrant;
  tasks: Task[];
  showInlineEmpty: boolean;
};

const orderedQuadrants: TaskQuadrant[] = ['q1', 'q2', 'q3', 'q4', 'someday'];

const getDragCloneContainer = () => document.body;

const QuadrantColumn: React.FC<QuadrantColumnProps> = ({
  quadrant,
  tasks,
  logicalDate,
  dayStartHour = 0,
  selectedTaskId = null,
  showInlineEmpty,
  onEdit,
  onView,
  onTaskUpdate,
  onDelete,
}) => {
  const scrollbar = useTransientScrollbar();
  const info = TASK_QUADRANTS[quadrant];

  return (
    <Droppable
      droppableId={quadrant}
      ignoreContainerClipping
      getContainerForClone={getDragCloneContainer}
      renderClone={(dragProvided, snapshot, rubric) => {
        const task = tasks[rubric.source.index];
        if (!task) return null;
        return (
          <TaskManagerDraggableTaskCard
            ref={dragProvided.innerRef}
            task={task}
            variant="quadrant"
            accentColor={info.color}
            logicalDate={logicalDate}
            dayStartHour={dayStartHour}
            draggableProps={dragProvided.draggableProps}
            dragHandleProps={dragProvided.dragHandleProps}
            isDragging={snapshot.isDragging}
            isClone
            compact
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
          ref={provided.innerRef}
          {...provided.droppableProps}
          className={`task-manager-quadrant__cell${snapshot.isDraggingOver ? ' task-manager-quadrant__cell--drag-over' : ''}`}
          data-testid={`task-manager-quadrant-${quadrant}`}
          data-dnd-render-clone="body-portal"
          data-dnd-ignore-container-clipping="true"
          style={{ '--quadrant-accent': info.color } as React.CSSProperties}
        >
          <header className="task-manager-quadrant__header task-manager-translucent-header">
            <IconLabel name={info.iconName} label={info.label} size={18} />
            <span className="task-manager-quadrant__count">{tasks.length}</span>
          </header>
          <div
            data-testid={`task-manager-quadrant-scroll-${quadrant}`}
            className={`task-manager-quadrant__scroll task-manager-scroll-fade-y ${scrollbar.scrollbarClassName}`}
            onScroll={scrollbar.handleScroll}
          >
            {tasks.map((task, index) => (
              <Draggable key={task.id} draggableId={task.id} index={index}>
                {(dragProvided, snapshot) => (
                  <TaskManagerDraggableTaskCard
                    ref={dragProvided.innerRef}
                    task={task}
                    variant="quadrant"
                    accentColor={info.color}
                    logicalDate={logicalDate}
                    dayStartHour={dayStartHour}
                    draggableProps={dragProvided.draggableProps}
                    dragHandleProps={dragProvided.dragHandleProps}
                    isDragging={snapshot.isDragging}
                    isSelected={Boolean(selectedTaskId && selectedTaskId === task.id)}
                    compact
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
                view="quadrant"
                density="inline"
                description="暂无象限任务"
                className="task-manager-quadrant__empty"
              />
            ) : null}
            {provided.placeholder}
          </div>
        </section>
      )}
    </Droppable>
  );
};

const TaskManagerQuadrantView: React.FC<TaskManagerQuadrantViewProps> = (props) => {
  const gridScrollbar = useTransientScrollbar();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [compactMode, setCompactMode] = useState(false);
  const [activeQuadrant, setActiveQuadrant] = useState<TaskQuadrant>('q1');

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return undefined;
    const syncCompact = (width: number) => {
      if (width > 0) {
        setCompactMode(width < 680);
      }
    };
    syncCompact(shell.clientWidth);
    if (typeof ResizeObserver === 'undefined') {
      const onResize = () => syncCompact(shell.clientWidth);
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const observer = new ResizeObserver((entries) => {
      syncCompact(entries[0]?.contentRect?.width ?? shell.clientWidth);
    });
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const tasksByQuadrant = useMemo(() => {
    const map: Record<TaskQuadrant, Task[]> = {
      q1: [],
      q2: [],
      q3: [],
      q4: [],
      someday: [],
    };

    props.tasks.forEach((task) => {
      const rawQuadrant = task.quadrant;
      const quadrant: TaskQuadrant =
        rawQuadrant && Object.prototype.hasOwnProperty.call(map, rawQuadrant)
          ? rawQuadrant
          : 'q2';
      map[quadrant].push(task);
    });

    return map;
  }, [props.tasks]);

  const visibleQuadrants = compactMode ? [activeQuadrant] : orderedQuadrants;

  return (
    <DragDropContext onDragEnd={props.onDragEnd}>
      <div
        ref={shellRef}
        className={`task-manager-quadrant-shell${compactMode ? ' task-manager-quadrant-shell--compact' : ''}`}
      >
        {compactMode ? (
          <div className="task-manager-quadrant__tabs" role="tablist" aria-label="切换象限">
            {orderedQuadrants.map((quadrant) => {
              const info = TASK_QUADRANTS[quadrant];
              const isActive = activeQuadrant === quadrant;
              return (
                <button
                  key={quadrant}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`task-manager-quadrant-tab-${quadrant}`}
                  className={`task-manager-quadrant__tab${isActive ? ' is-active' : ''}`}
                  style={{ '--quadrant-accent': info.color } as React.CSSProperties}
                  onClick={() => setActiveQuadrant(quadrant)}
                >
                  <span className="task-manager-quadrant__tab-label">{info.label}</span>
                  <span className="task-manager-quadrant__tab-count">{tasksByQuadrant[quadrant].length}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        <div
          data-testid="task-manager-quadrant-grid-scroll"
          className={`task-manager-quadrant${compactMode ? ' task-manager-quadrant--single' : ''} ${gridScrollbar.scrollbarClassName}`}
          onScroll={gridScrollbar.handleScroll}
        >
          {visibleQuadrants.map((quadrant) => (
            <QuadrantColumn
              key={quadrant}
              {...props}
              quadrant={quadrant}
              tasks={tasksByQuadrant[quadrant]}
              showInlineEmpty={props.tasks.length > 0}
            />
          ))}
        </div>
        {props.tasks.length === 0 ? (
          <TaskManagerEmptyState
            view="quadrant"
            density="compact"
            className="task-manager-quadrant__empty-overlay"
            onAddTask={props.onAddTask}
          />
        ) : null}
      </div>
    </DragDropContext>
  );
};

export default TaskManagerQuadrantView;
