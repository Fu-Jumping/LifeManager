import React, { useState } from 'react';
import { Checkbox, Button, Tooltip } from 'antd';
import { EditOutlined, PlayCircleOutlined } from '@ant-design/icons';
import { Draggable } from '@hello-pangea/dnd';
import type { Task } from '../../../../types';

type TaskBlockStyle = React.CSSProperties & { '--calendar-task-accent': string };

interface TaskBlockProps {
    task: Task;
    height: number;
    top: number;
    width: string;
    left: string;
    onCheck?: (checked: boolean) => void;
    onView?: () => void;
    onEdit?: () => void;
    onStartFocus?: (task: Task) => void;
    onResizeStart?: (e: React.MouseEvent, direction: 'top' | 'bottom') => void;
    index?: number; // Needed for draggable
}

const TaskBlock: React.FC<TaskBlockProps> = ({ task, height, top, width, left, onCheck, onView, onEdit, onStartFocus, onResizeStart, index = 0 }) => {
    const [isHovered, setIsHovered] = useState(false);

    const handleToggle = (e: any) => {
        e.stopPropagation();
        onCheck?.(!task.status || task.status === 'todo');
    };

    const handleResizeMouseDown = (e: React.MouseEvent, direction: 'top' | 'bottom') => {
        e.preventDefault();
        e.stopPropagation();
        onResizeStart?.(e, direction);
    };

    return (
        <Draggable draggableId={task.id} index={index}>
            {(provided, snapshot) => (
                <div
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    className="week-view-task-block"
                    onMouseEnter={() => setIsHovered(true)}
                    onMouseLeave={() => setIsHovered(false)}
                    style={{
                        position: 'absolute',
                        top,
                        left,
                        width: `calc(${width} - 8px)`,
                        marginLeft: 4,
                        height,
                        '--calendar-task-accent': task.color || '#3b82f6',
                        background: 'var(--calendar-task-surface, #f7f9fc)',
                        border: '1px solid var(--calendar-task-border, #e2e7ef)',
                        borderLeft: '4px solid var(--calendar-task-accent, #3b82f6)',
                        borderRadius: 4,
                        padding: '0 4px',
                        overflow: 'hidden',
                        fontSize: 13,
                        boxShadow: 'none',
                        zIndex: (isHovered || snapshot.isDragging) ? 30 : 20,
                        cursor: snapshot.isDragging ? 'grabbing' : 'default',
                        boxSizing: 'border-box',
                        opacity: (task.status === 'completed' && !snapshot.isDragging) ? 0.7 : 1,
                        transition: snapshot.isDragging ? 'none' : 'all 0.2s',
                        display: 'flex',
                        alignItems: 'center',
                        ...(snapshot.isDragging ? provided.draggableProps.style : {}),
                        pointerEvents: snapshot.isDragging ? 'none' : 'auto'
                    } as TaskBlockStyle}
                >
                     {/* Resize Handles - Only show if not dragging and resizing enabled */}
                     {onResizeStart && !snapshot.isDragging && (
                        <>
                            {/* Top Handle */}
                            <div
                                style={{
                                    position: 'absolute',
                                    top: 0,
                                    left: 0,
                                    right: 0,
                                    height: 4,
                                    cursor: 'ns-resize',
                                    zIndex: 40,
                                    opacity: 0
                                }}
                                onMouseDown={(e) => handleResizeMouseDown(e, 'top')}
                            />
                            {/* Bottom Handle */}
                            <div
                                style={{
                                    position: 'absolute',
                                    bottom: 0,
                                    left: 0,
                                    right: 0,
                                    height: 4,
                                    cursor: 'ns-resize',
                                    zIndex: 40,
                                    opacity: 0
                                }}
                                onMouseDown={(e) => handleResizeMouseDown(e, 'bottom')}
                            />
                        </>
                     )}
        
                     <div {...provided.dragHandleProps} style={{ display: 'flex', alignItems: 'center', width: '100%', height: '100%', cursor: snapshot.isDragging ? 'grabbing' : 'grab' }}>
                        <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', alignItems: 'center' }}>
                            <Checkbox 
                                checked={task.status === 'completed'} 
                                onChange={handleToggle}
                                style={{ transform: 'scale(0.9)', marginRight: 4 }}
                            />
                        </div>
                        
                        <span 
                            style={{ 
                                fontWeight: 500, 
                                color: task.status === 'completed' ? 'var(--color-text-tertiary)' : 'var(--color-text-main)',
                                textDecoration: task.status === 'completed' ? 'line-through' : 'none',
                                fontSize: 12,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                flex: 1,
                                cursor: 'pointer',
                                lineHeight: '28px' 
                            }}
                            title={task.title}
                            onClick={(e) => {
                                e.stopPropagation();
                                onView?.();
                            }}
                        >
                            {task.title}
                        </span>
        
                        {isHovered && !snapshot.isDragging && (
                            <div style={{ 
                                display: 'flex', 
                                gap: 2, 
                                background: task.status === 'completed' ? 'var(--color-bg-subtle)' : 'var(--color-bg-container)',
                                paddingLeft: 4
                            }}>
                                <Tooltip title="开始专注">
                                    <Button 
                                        type="text" 
                                        size="small" 
                                        aria-label="开始专注"
                                        icon={<PlayCircleOutlined style={{ color: 'var(--color-primary)' }} />} 
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onStartFocus?.(task);
                                        }}
                                        style={{ width: 20, height: 20, minWidth: 20, padding: 0 }}
                                    />
                                </Tooltip>
                                <Tooltip title="编辑详情">
                                    <Button 
                                        type="text" 
                                        size="small" 
                                        aria-label="编辑详情"
                                        icon={<EditOutlined style={{ color: 'var(--color-primary)' }} />} 
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onEdit?.();
                                        }}
                                        style={{ width: 20, height: 20, minWidth: 20, padding: 0 }}
                                    />
                                </Tooltip>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </Draggable>
    );
};

export default TaskBlock;
