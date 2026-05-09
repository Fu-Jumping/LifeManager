// src/pages/Calendar/components/WeekView/AllDayRow.tsx
import React from 'react';
import { Checkbox } from 'antd';
import dayjs from 'dayjs';
import { Droppable, Draggable } from '@hello-pangea/dnd';
import type { Task } from '../../../../types';
import { TIME_COLUMN_WIDTH } from '../../utils';

interface AllDayRowProps {
    tasks: Task[]; // Should be filtered for the week
    date: dayjs.Dayjs; // Start of week
    onCheck?: (taskId: string, checked: boolean) => void;
    onTaskClick?: (task: Task) => void;
    rightPadding?: number;
}

const ALL_DAY_ROW_MIN_HEIGHT = 60;
const ALL_DAY_ROW_MAX_HEIGHT = 132;

const AllDayRow: React.FC<AllDayRowProps> = ({ tasks, date, onCheck, onTaskClick, rightPadding = 0 }) => {
    return (
        <div
            style={{
                display: 'flex',
                borderBottom: '1px solid var(--color-border-light)',
                minHeight: ALL_DAY_ROW_MIN_HEIGHT,
                maxHeight: ALL_DAY_ROW_MAX_HEIGHT,
            }}
        >
            {/* Label Column */}
            <div style={{ 
                width: TIME_COLUMN_WIDTH, 
                borderRight: '1px solid var(--color-border-light)', 
                display: 'flex', 
                alignItems: 'flex-start', 
                justifyContent: 'center', 
                background: 'var(--color-bg-subtle)',
                flexShrink: 0,
                paddingTop: 8,
            }}>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>全天</span>
            </div>
            
            {/* Days Columns */}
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
                    
                    // Filter tasks for this day that are "all day" (no start time)
                    const dayTasks = tasks.filter(t => {
                        if (t.startTime) return false; // If has time, it goes to grid
                        
                        if (t.dateMode === 'range' && t.startDate && t.endDate) {
                             const start = dayjs(t.startDate);
                             const end = dayjs(t.endDate);
                             const current = dayjs(currentDayStr);
                             return (current.isSame(start, 'day') || current.isAfter(start)) && 
                                    (current.isSame(end, 'day') || current.isBefore(end));
                        }
                        
                        // Fallback to single date
                        const targetDate = t.startDate || t.planDate;
                        return targetDate === currentDayStr;
                    });

                    return (
                        <Droppable key={dayIndex} droppableId={droppableId} isDropDisabled={true}>
                            {(provided) => (
                                <div 
                                    style={{
                                        flex: 1,
                                        borderRight: dayIndex === 6 ? 'none' : '1px solid var(--color-border-light)',
                                        padding: 4,
                                        minWidth: 0,
                                        overflow: 'hidden',
                                        boxSizing: 'border-box',
                                    }}
                                >
                                    <div
                                        ref={provided.innerRef}
                                        {...provided.droppableProps}
                                        style={{
                                            height: '100%',
                                            minHeight: ALL_DAY_ROW_MIN_HEIGHT - 8,
                                            overflowY: 'auto',
                                        }}
                                    >
                                    {dayTasks.map((task, index) => (
                                        <Draggable key={task.id} draggableId={task.id} index={index}>
                                            {(provided, snapshot) => (
                                                <div
                                                    ref={provided.innerRef}
                                                    {...provided.draggableProps}
                                                    {...provided.dragHandleProps}
                                                    onClick={() => onTaskClick?.(task)}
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
                                                        ...provided.draggableProps.style
                                                    }}
                                                >
                                                    <Checkbox 
                                                        checked={task.status === 'completed'}
                                                        onChange={(e) => {
                                                            e.stopPropagation();
                                                            onCheck?.(task.id, e.target.checked);
                                                        }}
                                                        style={{ transform: 'scale(0.7)', marginRight: 2 }}
                                                    />
                                                    <span style={{ 
                                                        textDecoration: task.status === 'completed' ? 'line-through' : 'none',
                                                        color: task.status === 'completed' ? 'var(--color-text-tertiary)' : 'var(--color-text-main)',
                                                        whiteSpace: 'nowrap',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis'
                                                    }}>{task.title}</span>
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
                })}
            </div>
        </div>
    );
};

export default AllDayRow;
