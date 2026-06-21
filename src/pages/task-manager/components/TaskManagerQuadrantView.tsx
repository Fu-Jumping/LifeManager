import React, { useMemo } from 'react';
import { Button, Popconfirm, Tooltip } from 'antd';
import { CheckCircleOutlined, DeleteOutlined, EditOutlined } from '@ant-design/icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import type { Task, TaskQuadrant } from '../../../types';
import { TASK_QUADRANTS, TASK_SCENES } from '../../../utils/constants';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';

type TaskManagerQuadrantViewProps = {
  tasks: Task[];
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onDragEnd: (result: DropResult) => void;
  onTaskUpdate?: (task: Task) => void | Promise<void>;
  onDelete?: (task: Task) => void | Promise<void>;
};

type QuadrantColumnProps = TaskManagerQuadrantViewProps & {
  quadrant: TaskQuadrant;
  tasks: Task[];
};

const orderedQuadrants: TaskQuadrant[] = ['q1', 'q2', 'q4', 'q3', 'someday'];

const QuadrantColumn: React.FC<QuadrantColumnProps> = ({
  quadrant,
  tasks,
  onEdit,
  onView,
  onTaskUpdate,
  onDelete,
}) => {
  const scrollbar = useTransientScrollbar();
  const info = TASK_QUADRANTS[quadrant];

  return (
    <Droppable droppableId={quadrant}>
      {(provided, snapshot) => (
        <section
          ref={provided.innerRef}
          {...provided.droppableProps}
          className={`task-manager-quadrant__cell${snapshot.isDraggingOver ? ' task-manager-quadrant__cell--drag-over' : ''}`}
          data-testid={`task-manager-quadrant-${quadrant}`}
          style={{ '--quadrant-accent': info.color } as React.CSSProperties}
        >
          <header className="task-manager-quadrant__header task-manager-material-header">
            <span>{info.emoji} {info.label}</span>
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
                  <article
                    ref={dragProvided.innerRef}
                    {...dragProvided.draggableProps}
                    {...dragProvided.dragHandleProps}
                    className={`task-manager-quadrant__task${snapshot.isDragging ? ' task-manager-quadrant__task--dragging' : ''}`}
                    style={dragProvided.draggableProps.style}
                    onClick={() => onView(task)}
                    title={task.title}
                  >
                    <span
                      className="task-manager-quadrant__task-color"
                      style={{ backgroundColor: task.color || info.color }}
                      aria-hidden="true"
                    />
                    <div className="task-manager-quadrant__task-copy">
                      <strong>{task.title}</strong>
                      <span>
                        {task.scene ? `${TASK_SCENES[task.scene]?.emoji} ${TASK_SCENES[task.scene]?.label}` : '未分类'}
                        {task.dateMode === 'recurring' ? ' · 重复规则' : ''}
                      </span>
                    </div>
                    <div className="task-manager-quadrant__task-actions" onClick={(event) => event.stopPropagation()}>
                      {task.dateMode !== 'recurring' ? (
                        <Tooltip title="标记为完成">
                          <Button
                            type="text"
                            size="small"
                            icon={<CheckCircleOutlined />}
                            aria-label="标记为完成"
                            onClick={() => onTaskUpdate?.({ ...task, status: 'completed' })}
                          />
                        </Tooltip>
                      ) : null}
                      <Tooltip title="编辑">
                        <Button type="text" size="small" icon={<EditOutlined />} aria-label="编辑" onClick={() => onEdit(task)} />
                      </Tooltip>
                      {onDelete ? (
                        <Popconfirm
                          title="确定删除此任务吗？"
                          onConfirm={(event) => {
                            event?.stopPropagation();
                            onDelete(task);
                          }}
                          okText="删除"
                          cancelText="取消"
                          okButtonProps={{ danger: true }}
                        >
                          <Tooltip title="删除">
                            <Button type="text" size="small" icon={<DeleteOutlined />} aria-label="删除" danger />
                          </Tooltip>
                        </Popconfirm>
                      ) : null}
                    </div>
                  </article>
                )}
              </Draggable>
            ))}
            {tasks.length === 0 ? <div className="task-manager-quadrant__empty">暂无象限任务</div> : null}
            {provided.placeholder}
          </div>
        </section>
      )}
    </Droppable>
  );
};

const TaskManagerQuadrantView: React.FC<TaskManagerQuadrantViewProps> = (props) => {
  const tasksByQuadrant = useMemo(() => {
    const map: Record<TaskQuadrant, Task[]> = {
      q1: [],
      q2: [],
      q3: [],
      q4: [],
      someday: [],
    };

    props.tasks.forEach((task) => {
      if (task.status === 'completed') return;
      const quadrant = task.quadrant || 'q2';
      map[quadrant].push(task);
    });

    return map;
  }, [props.tasks]);

  return (
    <DragDropContext onDragEnd={props.onDragEnd}>
      <div className="task-manager-quadrant">
        {orderedQuadrants.map((quadrant) => (
          <QuadrantColumn
            key={quadrant}
            {...props}
            quadrant={quadrant}
            tasks={tasksByQuadrant[quadrant]}
          />
        ))}
      </div>
    </DragDropContext>
  );
};

export default TaskManagerQuadrantView;
