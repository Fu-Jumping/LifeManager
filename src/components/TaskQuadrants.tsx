import React, { useMemo } from 'react';
import { Card, Tag, Typography, Button, Space, Tooltip, Empty, Popconfirm } from 'antd';
import { EditOutlined, CheckCircleOutlined, DeleteOutlined } from '@ant-design/icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import type { Task, TaskQuadrant } from '../types';
import { TASK_QUADRANTS, TASK_SCENES } from '../utils/constants';
import { greenhouseModalFloatingPanelClassNames } from './greenhouse-modal';
import { IconLabel } from './generated-icons/IconLabel';

const { Text, Title } = Typography;

interface TaskQuadrantsProps {
    tasks: Task[];
    onEdit: (task: Task) => void;
    onView: (task: Task) => void;
    onDragEnd: (result: DropResult) => void; // Added onDragEnd
    onTaskUpdate?: (task: Task) => void; // Added onTaskUpdate
    onDelete?: (task: Task) => void;
}

const TaskQuadrants: React.FC<TaskQuadrantsProps> = ({ tasks, onEdit, onView, onDragEnd, onTaskUpdate, onDelete }) => {
    
    // Group tasks by quadrant
    const tasksByQuadrant = useMemo(() => {
        const map: Record<string, Task[]> = {
            q1: [],
            q2: [],
            q3: [],
            q4: [],
            someday: []
        };
        
        tasks.forEach(task => {
            // Show completed tasks? 
            // If we want to allow completing tasks here, we should probably show them or filter them.
            // The user asked to add "Complete" button.
            // Usually quadrants focus on Todo.
            // Let's keep showing tasks but maybe filter completed if they clutter?
            // The requirement implies managing tasks here.
            // If I filter completed, the task disappears when completed. That's fine.
            // But wait, user said "在任意界面...都加入点击完成任务的按钮".
            // So if I complete it, it might disappear from this view if I filter.
            // Let's check current filter logic:
            // if (task.status === 'completed') return; 
            // This hides completed tasks. So clicking complete will make it vanish. This is expected behavior for Quadrants usually.
            // But I should enable showing them if needed? No, let's stick to hiding completed for now to keep it clean, 
            // but provide the button so user CAN complete them.
            if (task.status === 'completed') return; 
            const q = task.quadrant || 'q2'; 
            if (map[q]) {
                map[q].push(task);
            }
        });
        
        return map;
    }, [tasks]);

    const renderQuadrant = (quadrant: TaskQuadrant) => {
        const info = TASK_QUADRANTS[quadrant];
        const quadrantTasks = tasksByQuadrant[quadrant] || [];
        
        return (
            <Droppable droppableId={quadrant}>
                {(provided, snapshot) => (
                    <div 
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        style={{ 
                            height: '100%', 
                            display: 'flex', 
                            flexDirection: 'column',
                            background: snapshot.isDraggingOver ? `${info.color}15` : `${info.color}08`, 
                            border: `1px solid ${info.color}30`,
                            borderRadius: 12,
                            padding: 12,
                            transition: 'background 0.2s',
                            overflow: 'hidden' // Ensure container doesn't overflow
                        }}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexShrink: 0 }}>
                            <Space>
                                <IconLabel
                                    name={info.iconName}
                                    label={<Text strong style={{ color: info.color, fontSize: 16 }}>{info.label}</Text>}
                                    size={20}
                                />
                            </Space>
                            <Tag color={info.color} style={{ borderRadius: 10 }}>{quadrantTasks.length}</Tag>
                        </div>
                        
                        <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4, minHeight: 0 }}>
                            {quadrantTasks.map((task, index) => (
                                <Draggable key={task.id} draggableId={task.id} index={index}>
                                    {(provided, snapshot) => (
                                        <div
                                            ref={provided.innerRef}
                                            {...provided.draggableProps}
                                            {...provided.dragHandleProps}
                                            style={{
                                                ...provided.draggableProps.style,
                                                marginBottom: 8
                                            }}
                                        >
                                            <Card
                                                size="small"
                                                bordered={false}
                                                style={{ 
                                                    cursor: 'grab',
                                                    borderLeft: task.color ? `4px solid ${task.color}` : `3px solid ${info.color}`,
                                                    boxShadow: snapshot.isDragging ? '0 8px 16px rgba(0,0,0,0.1)' : '0 2px 4px rgba(0,0,0,0.02)',
                                                    opacity: snapshot.isDragging ? 0.8 : 1
                                                }}
                                                onClick={() => onView(task)}
                                            >
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                                    <Text style={{ fontWeight: 500, flex: 1, marginRight: 8 }} ellipsis>{task.title}</Text>
                                                    <div style={{ display: 'flex' }}>
                                                        {task.dateMode !== 'recurring' && (
                                                            <Button
                                                                type="text"
                                                                size="small"
                                                                icon={<CheckCircleOutlined />}
                                                                style={{ color: '#d9d9d9' }}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    if (onTaskUpdate) {
                                                                        onTaskUpdate({ ...task, status: 'completed' });
                                                                    }
                                                                }}
                                                            />
                                                        )}
                                                        <Button 
                                                            type="text" 
                                                            size="small" 
                                                            icon={<EditOutlined />} 
                                                            style={{ color: '#9ca3af' }}
                                                            onClick={(e) => { e.stopPropagation(); onEdit(task); }}
                                                        />
                                                        {onDelete && (
                                                            <Popconfirm
                                                                title="确定删除此任务吗？"
                                                                onConfirm={(e) => { e?.stopPropagation(); onDelete(task); }}
                                                                onCancel={(e) => e?.stopPropagation()}
                                                                okText="删除"
                                                                cancelText="取消"
                                                                okButtonProps={{ danger: true }}
                                                                classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
                                                            >
                                                                <Button 
                                                                    type="text" 
                                                                    size="small" 
                                                                    icon={<DeleteOutlined />} 
                                                                    style={{ color: '#ff4d4f' }}
                                                                    onClick={(e) => e.stopPropagation()}
                                                                />
                                                            </Popconfirm>
                                                        )}
                                                    </div>
                                                </div>
                                                {task.scene && (
                                                    <Tag 
                                                        color={TASK_SCENES[task.scene]?.color} 
                                                        style={{ margin: '4px 0 0 0', fontSize: 10, border: 'none' }}
                                                    >
                                                        <IconLabel
                                                            name={TASK_SCENES[task.scene].iconName}
                                                            label={TASK_SCENES[task.scene].label}
                                                            size={12}
                                                        />
                                                    </Tag>
                                                )}
                                                {task.dateMode === 'recurring' && (
                                                    <Tag color="processing" style={{ margin: '4px 0 0 6px', fontSize: 10, border: 'none' }}>
                                                        重复规则
                                                    </Tag>
                                                )}
                                            </Card>
                                        </div>
                                    )}
                                </Draggable>
                            ))}
                            {provided.placeholder}
                            {quadrantTasks.length === 0 && (
                                <div style={{ textAlign: 'center', padding: '20px 0', opacity: 0.5 }}>
                                    <Text type="secondary" style={{ fontSize: 12 }}>暂无任务</Text>
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </Droppable>
        );
    };

    return (
        <DragDropContext onDragEnd={onDragEnd}>
            <div style={{ height: '100%', display: 'flex', gap: 16 }}>
                {/* Main 2x2 Grid */}
                <div style={{ flex: 3, display: 'grid', gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr 1fr', gap: 16, height: '100%' }}>
                    {renderQuadrant('q1')}
                    {renderQuadrant('q2')}
                    {renderQuadrant('q4')}
                    {renderQuadrant('q3')}
                </div>
                
                {/* Sidebar for Someday */}
                <div style={{ flex: 1, minWidth: 250 }}>
                    {renderQuadrant('someday')}
                </div>
            </div>
        </DragDropContext>
    );
};

export default TaskQuadrants;
