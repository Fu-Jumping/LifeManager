// src/pages/Calendar/components/WeekView/AllDayRow.tsx
import React from 'react';
import { Checkbox } from 'antd';
import dayjs from 'dayjs';
import { Droppable, Draggable } from '@hello-pangea/dnd';
import type { Task } from '../../../../types';
import { TIME_COLUMN_WIDTH } from '../../utils';
import {
    figmaGreenhouseAssetGroups,
    figmaGreenhouseAssets,
} from '../../../../assets/figma-greenhouse/figmaAssetManifest';
import { useTransientScrollbar } from '../../../../hooks/useTransientScrollbar';

interface AllDayRowProps {
    tasks: Task[];
    date: dayjs.Dayjs;
    onCheck?: (taskId: string, checked: boolean) => void;
    onTaskClick?: (task: Task) => void;
    rightPadding?: number;
    collapsed?: boolean;
    onToggleCollapsed?: () => void;
}

const ALL_DAY_ROW_MIN_HEIGHT = 124;
const ALL_DAY_ROW_MAX_HEIGHT = 132;
const ALL_DAY_ROW_COLLAPSED_HEIGHT = 0;
const calendarFigmaAssets = figmaGreenhouseAssets.calendar;
const calendarFigmaGroups = figmaGreenhouseAssetGroups.calendar;

interface AllDayCellProps {
    dayIndex: number;
    droppableId: string;
    dayTasks: Task[];
    onCheck?: (taskId: string, checked: boolean) => void;
    onTaskClick?: (task: Task) => void;
}

const AllDayCell: React.FC<AllDayCellProps> = ({
    dayIndex,
    droppableId,
    dayTasks,
    onCheck,
    onTaskClick,
}) => {
    const scrollbar = useTransientScrollbar();

    return (
        <Droppable droppableId={droppableId} isDropDisabled>
            {(provided) => (
                <div
                    className="week-view-all-day-cell"
                    style={{
                        flex: 1,
                        borderRight: dayIndex === 6 ? 'none' : '1px solid var(--week-view-grid-line)',
                        padding: 4,
                        minWidth: 0,
                        overflow: 'hidden',
                        boxSizing: 'border-box',
                    }}
                >
                    <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={`${scrollbar.scrollbarClassName} week-view-all-day-cell__scroll`}
                        onScroll={scrollbar.handleScroll}
                        style={{
                            height: '100%',
                            minHeight: ALL_DAY_ROW_MIN_HEIGHT - 8,
                            overflowX: 'hidden',
                            overflowY: 'auto',
                        }}
                    >
                        {dayTasks.map((task, index) => (
                            <Draggable key={task.id} draggableId={task.id} index={index}>
                                {(dragProvided) => (
                                    <div
                                        ref={dragProvided.innerRef}
                                        {...dragProvided.draggableProps}
                                        {...dragProvided.dragHandleProps}
                                        onClick={() => onTaskClick?.(task)}
                                        className="week-view-all-day-task"
                                        title={task.title}
                                        aria-label={task.title}
                                        style={{
                                            background: task.status === 'completed' ? 'var(--color-bg-subtle)' : 'var(--color-bg-container)',
                                            fontSize: 11,
                                            padding: '2px 4px',
                                            marginBottom: 2,
                                            borderRadius: 4,
                                            borderLeft: `2px solid ${task.color || '#10B981'}`,
                                            display: 'flex',
                                            alignItems: 'center',
                                            cursor: 'pointer',
                                            opacity: task.status === 'completed' ? 0.7 : 1,
                                            ...dragProvided.draggableProps.style,
                                        }}
                                    >
                                        <Checkbox
                                            checked={task.status === 'completed'}
                                            onChange={(event) => {
                                                event.stopPropagation();
                                                onCheck?.(task.id, event.target.checked);
                                            }}
                                            style={{ transform: 'scale(0.7)', marginRight: 2 }}
                                        />
                                        <span
                                            title={task.title}
                                            style={{
                                                flex: 1,
                                                minWidth: 0,
                                                textDecoration: task.status === 'completed' ? 'line-through' : 'none',
                                                color: task.status === 'completed' ? 'var(--color-text-tertiary)' : 'var(--color-text-main)',
                                                whiteSpace: 'nowrap',
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis',
                                            }}
                                        >
                                            {task.title}
                                        </span>
                                    </div>
                                )}
                            </Draggable>
                        ))}
                        {provided.placeholder}
                    </div>
                </div>
            )}
        </Droppable>
    );
};

const AllDayRow: React.FC<AllDayRowProps> = ({
    tasks,
    date,
    onCheck,
    onTaskClick,
    rightPadding = 0,
    collapsed = false,
    onToggleCollapsed,
}) => {
    return (
        <div
            data-testid="week-view-all-day-row"
            data-all-day-collapsed={collapsed ? 'true' : 'false'}
            className={`week-view-all-day-row${collapsed ? ' is-collapsed' : ''}`}
            style={{
                display: 'flex',
                borderBottom: collapsed ? '0 solid transparent' : '1px solid var(--week-view-section-divider)',
                height: collapsed ? ALL_DAY_ROW_COLLAPSED_HEIGHT : undefined,
                minHeight: collapsed ? ALL_DAY_ROW_COLLAPSED_HEIGHT : ALL_DAY_ROW_MIN_HEIGHT,
                maxHeight: collapsed ? ALL_DAY_ROW_COLLAPSED_HEIGHT : ALL_DAY_ROW_MAX_HEIGHT,
                opacity: collapsed ? 0 : 1,
                overflow: collapsed ? 'hidden' : 'visible',
                transition: 'max-height 180ms ease, min-height 180ms ease, opacity 140ms ease',
            }}
        >
            <div
                className="week-view-all-day-label"
                style={{
                    width: TIME_COLUMN_WIDTH,
                    borderRight: '1px solid var(--week-view-grid-line-strong)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'center',
                    background: 'var(--color-bg-subtle)',
                    flexShrink: 0,
                    paddingTop: 8,
                }}
            >
                {!collapsed ? (
                    <button
                        type="button"
                        data-testid="week-view-all-day-toggle"
                        className="week-view-all-day-toggle"
                        aria-label="折叠全天事项"
                        aria-expanded
                        onClick={onToggleCollapsed}
                    >
                        <span className="week-view-all-day-toggle__chevron" aria-hidden="true" />
                    </button>
                ) : null}
                {!collapsed ? (
                    <img
                        data-testid="calendar-figma-all-day-sign"
                        className="week-view-all-day-label__sign"
                        src={calendarFigmaAssets[calendarFigmaGroups.allDaySign]}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                    />
                ) : null}
            </div>

            {collapsed ? null : (
                <div
                    data-testid="week-view-all-day-days"
                    style={{
                        flex: 1,
                        display: 'flex',
                        paddingRight: rightPadding,
                        boxSizing: 'border-box',
                    }}
                >
                {Array.from({ length: 7 }).map((_, dayIndex) => {
                    const currentDayStr = date.add(dayIndex, 'day').format('YYYY-MM-DD');
                    const droppableId = `all-day-${dayIndex}`;

                    const dayTasks = tasks.filter((task) => {
                        if (task.startTime) return false;

                        if (task.dateMode === 'range' && task.startDate && task.endDate) {
                            const start = dayjs(task.startDate);
                            const end = dayjs(task.endDate);
                            const current = dayjs(currentDayStr);
                            return (current.isSame(start, 'day') || current.isAfter(start))
                                && (current.isSame(end, 'day') || current.isBefore(end));
                        }

                        const targetDate = task.startDate || task.planDate;
                        return targetDate === currentDayStr;
                    });

                    return (
                        <AllDayCell
                            key={dayIndex}
                            dayIndex={dayIndex}
                            droppableId={droppableId}
                            dayTasks={dayTasks}
                            onCheck={onCheck}
                            onTaskClick={onTaskClick}
                        />
                    );
                })}
                </div>
            )}
        </div>
    );
};

export default AllDayRow;
