import React, { useState, useEffect, useMemo } from 'react';
import { Button, Input, Form, Space, Tag, Empty, Card, Divider, Select, DatePicker, message, Radio } from 'antd';
import { PlusOutlined, UnorderedListOutlined, DeleteOutlined, DragOutlined } from '@ant-design/icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';
import type { Task, TaskStatus, TaskScene, TaskQuadrant } from '../types';
import { TASK_SCENES, TASK_QUADRANTS, TASK_STATUSES } from '../utils/constants';
import { getDB } from '../services/db';
import { saveTask, setTaskPlanDate } from '../commands/tasks';
import TaskDatePicker from './TaskDatePicker';

import { useTheme } from '../context/ThemeContext';
import { getDefaultTaskColorForTheme } from '../shared/taskDefaults';
import { GreenhouseModal, greenhouseModalFloatingPanelClassNames } from './greenhouse-modal';
import { IconLabel } from './generated-icons/IconLabel';

const { Option } = Select;
const { TextArea } = Input;
const { RangePicker } = DatePicker;

interface TomorrowPlanningModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
}

const TomorrowPlanningModal: React.FC<TomorrowPlanningModalProps> = ({ visible, onCancel, onSuccess }) => {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [showTaskPool, setShowTaskPool] = useState(false);
  const [isAddTaskModalVisible, setIsAddTaskModalVisible] = useState(false);
  const [addTaskForm] = Form.useForm();
  const { currentTheme } = useTheme();
  
  const tomorrow = useMemo(() => dayjs().add(1, 'day').format('YYYY-MM-DD'), []);

  const fetchTasks = async () => {
    const dbData = await getDB();
    if (dbData && dbData.tasks) {
      setTasks(dbData.tasks);
    }
  };

  useEffect(() => {
    if (visible) {
      fetchTasks();
    }
  }, [visible]);

  const { poolTasks, tomorrowTasks } = useMemo(() => {
    const pool: Task[] = [];
    const tomorrowList: Task[] = [];
    
    tasks.forEach(task => {
      if (task.status === 'completed') return;
      
      if (task.planDate === tomorrow) {
        tomorrowList.push(task);
      } else {
        pool.push(task);
      }
    });
    
    return { poolTasks: pool, tomorrowTasks: tomorrowList };
  }, [tasks, tomorrow]);

  const handleDragEnd = async (result: DropResult) => {
    const { source, destination, draggableId } = result;

    if (!destination) return;

    if (source.droppableId === destination.droppableId && source.index === destination.index) {
      return;
    }

    // Moving between lists
    const task = tasks.find(t => t.id === draggableId);
    if (!task) return;

    const nextPlanDate = destination.droppableId === 'tomorrow' ? tomorrow : undefined;
    const commandResult = await setTaskPlanDate(draggableId, nextPlanDate);
    setTasks(commandResult.tasks ?? tasks);
  };

  const handleAddTask = async () => {
    try {
        const values = await addTaskForm.validateFields();
        
        let startTime: string | undefined;
        let endTime: string | undefined;
        
        if (values.timeRange) {
            startTime = values.timeRange[0].format('HH:mm');
            endTime = values.timeRange[1].format('HH:mm');
        }

        const { timeRange, dateConfig, ...restValues } = values;

        // Map dateConfig to task fields
        const dateProps: Partial<Task> = {};
        if (dateConfig) {
            dateProps.dateMode = dateConfig.dateMode;
            dateProps.startDate = dateConfig.startDate;
            dateProps.endDate = dateConfig.endDate;
            dateProps.recurringRule = dateConfig.recurringRule;
            
            // Backward compatibility
            if (dateConfig.dateMode === 'single') {
                dateProps.planDate = dateConfig.startDate;
            } else {
                dateProps.planDate = dateConfig.startDate;
            }
        } else {
            // Fallback if no dateConfig (shouldn't happen with initialValue)
            dateProps.planDate = tomorrow;
            dateProps.startDate = tomorrow;
            dateProps.dateMode = 'single';
        }

        const newTask: Task = {
            id: uuidv4(),
            title: values.title,
            description: values.description,
            status: values.status,
            scene: values.scene,
            quadrant: values.quadrant,
            isDailyPlan: true,
            // planDate: tomorrow, // Handled by dateConfig
            startTime,
            endTime,
            timeSpent: 0,
            color: values.color,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            ...dateProps
        };

        const saveResult = await saveTask(newTask);
        setTasks(saveResult.tasks);
        
        setIsAddTaskModalVisible(false);
        addTaskForm.resetFields();
        message.success('任务添加成功');
    } catch (error) {
        console.error('Validation failed:', error);
    }
  };

  const handleRemoveFromPlan = async (taskId: string) => {
    const commandResult = await setTaskPlanDate(taskId, undefined);
    setTasks(commandResult.tasks ?? tasks);
  };

  const handleAddToPlan = async (taskId: string) => {
    const commandResult = await setTaskPlanDate(taskId, tomorrow);
    setTasks(commandResult.tasks ?? tasks);
  };

    const PRESET_COLORS = [
        { color: '#64748b', name: '晨雾灰' },
        { color: '#faad14', name: '朝阳黄' },
        { color: '#10b981', name: '翠叶绿' },
        { color: '#0EA5E9', name: '晴空蓝' },
        { color: '#722ed1', name: '暮光紫' },
        { color: '#374151', name: '石墨灰' },
        { color: '#f5222d', name: '玫瑰红' },
        { color: '#eb2f96', name: '蔷薇粉' },
        { color: '#13c2c2', name: '碧海青' },
        { color: '#fa8c16', name: '落日橙' },
    ];
    const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };
    const datePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };

  return (
    <>
        <Form form={addTaskForm} component={false} />
        <GreenhouseModal
        title={`明日计划 (${tomorrow})`}
        open={visible}
        subtitle="整理明天任务池与计划"
        onClose={onCancel}
        kind="detail"
        size="wide"
        footer={[
            <Button key="close" onClick={onSuccess}>完成计划</Button>
        ]}
        width={showTaskPool ? 900 : 500}
        fixedFooter
        closeLabel="关闭明日计划"
        dataTestId="tomorrow-planning-greenhouse-modal"
        >
        <div style={{ height: '60vh', overflow: 'hidden' }}>
        <DragDropContext onDragEnd={handleDragEnd}>
            <div style={{ display: 'flex', height: '100%' }}>
                {/* Left Column: Task Pool */}
                {showTaskPool && (
                    <div style={{ flex: 1, borderRight: '1px solid var(--color-border-light)', display: 'flex', flexDirection: 'column', background: 'var(--color-bg-subtle)' }}>
                        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--color-border-light)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>任务池 ({poolTasks.length})</span>
                            <Button type="text" size="small" onClick={() => setShowTaskPool(false)}>收起</Button>
                        </div>
                        <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
                            <Droppable droppableId="pool">
                                {(provided, snapshot) => (
                                    <div 
                                        ref={provided.innerRef} 
                                        {...provided.droppableProps} 
                                        style={{ 
                                            minHeight: '100%',
                                            background: snapshot.isDraggingOver ? 'rgba(99, 102, 241, 0.05)' : 'transparent',
                                            transition: 'background 0.2s',
                                            borderRadius: 8
                                        }}
                                    >
                                        {poolTasks.map((task, index) => (
                                            <Draggable key={task.id} draggableId={task.id} index={index}>
                                                {(provided, snapshot) => (
                                                    <Card
                                                        ref={provided.innerRef}
                                                        {...provided.draggableProps}
                                                        {...provided.dragHandleProps}
                                                        size="small"
                                                        style={{ 
                                                            marginBottom: 8, 
                                                            cursor: 'grab',
                                                            boxShadow: snapshot.isDragging ? '0 8px 24px var(--color-shadow)' : '0 1px 2px var(--color-shadow)',
                                                            opacity: snapshot.isDragging ? 0.9 : 1,
                                                            transform: snapshot.isDragging ? provided.draggableProps.style?.transform : 'none',
                                                            background: 'var(--color-bg-container)'
                                                        }}
                                                    >
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                            <span style={{ color: 'var(--color-text-main)' }}>{task.title}</span>
                                                            <Button 
                                                                type="text" 
                                                                size="small" 
                                                                icon={<PlusOutlined />} 
                                                                data-testid={`tomorrow-plan-add-${task.id}`}
                                                                onClick={() => handleAddToPlan(task.id)}
                                                            />
                                                        </div>
                                                    </Card>
                                                )}
                                            </Draggable>
                                        ))}
                                        {provided.placeholder}
                                        {poolTasks.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无待办任务" />}
                                    </div>
                                )}
                            </Droppable>
                        </div>
                    </div>
                )}

                {/* Right Column: Tomorrow Plan */}
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', background: 'var(--color-bg-container)' }}>
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--color-border-light)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, color: 'var(--color-primary)' }}>明日计划 ({tomorrowTasks.length})</span>
                        {!showTaskPool && (
                            <Button data-testid="tomorrow-plan-open-pool" icon={<UnorderedListOutlined />} onClick={() => setShowTaskPool(true)}>
                                打开任务池
                            </Button>
                        )}
                    </div>
                    
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--color-border-light)' }}>
                        <Button type="primary" icon={<PlusOutlined />} block onClick={() => setIsAddTaskModalVisible(true)}>添加新任务</Button>
                    </div>

                    <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
                        <Droppable droppableId="tomorrow">
                            {(provided, snapshot) => (
                                <div 
                                    ref={provided.innerRef} 
                                    {...provided.droppableProps} 
                                    style={{ 
                                        minHeight: '100%',
                                        background: snapshot.isDraggingOver ? 'var(--color-item-hover)' : 'transparent',
                                        transition: 'background 0.2s',
                                        borderRadius: 8
                                    }}
                                >
                                    {tomorrowTasks.map((task, index) => (
                                        <Draggable key={task.id} draggableId={task.id} index={index}>
                                            {(provided, snapshot) => (
                                                <Card
                                                    ref={provided.innerRef}
                                                    {...provided.draggableProps}
                                                    {...provided.dragHandleProps}
                                                    size="small"
                                                    style={{ 
                                                        marginBottom: 8, 
                                                        cursor: 'grab',
                                                        borderLeft: '3px solid #6366f1',
                                                        boxShadow: snapshot.isDragging ? '0 8px 24px var(--color-shadow)' : '0 1px 2px var(--color-shadow)',
                                                        opacity: snapshot.isDragging ? 0.9 : 1,
                                                        background: 'var(--color-bg-container)'
                                                    }}
                                                >
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                                            <DragOutlined style={{ color: 'var(--color-text-tertiary)' }} />
                                                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                                <span style={{ color: 'var(--color-text-main)' }}>{task.title}</span>
                                                                {(task.startTime || task.endTime) && (
                                                                    <span style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>
                                                                        {task.startTime || '?'} - {task.endTime || '?'}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <Button 
                                                            type="text" 
                                                            size="small" 
                                                            danger
                                                            icon={<DeleteOutlined />} 
                                                            data-testid={`tomorrow-plan-remove-${task.id}`}
                                                            onClick={() => handleRemoveFromPlan(task.id)}
                                                        />
                                                    </div>
                                                </Card>
                                            )}
                                        </Draggable>
                                    ))}
                                    {provided.placeholder}
                                    {tomorrowTasks.length === 0 && (
                                        <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--color-text-tertiary)' }}>
                                            <p>明日暂无计划</p>
                                            <p style={{ fontSize: 12 }}>从任务池拖拽或直接添加</p>
                                        </div>
                                    )}
                                </div>
                            )}
                        </Droppable>
                    </div>
                </div>
            </div>
        </DragDropContext>
        </div>
        </GreenhouseModal>

        <GreenhouseModal
            title="添加新任务"
            open={isAddTaskModalVisible}
            subtitle={tomorrow}
            onClose={() => {
                setIsAddTaskModalVisible(false);
                addTaskForm.resetFields();
            }}
            kind="form"
            size="standard"
            fixedFooter
            closeLabel="关闭添加新任务"
            dataTestId="tomorrow-add-task-greenhouse-modal"
            stackLevel={2}
            footer={[
                <Button
                    key="cancel"
                    onClick={() => {
                        setIsAddTaskModalVisible(false);
                        addTaskForm.resetFields();
                    }}
                >
                    取消
                </Button>,
                <Button key="submit" type="primary" onClick={handleAddTask}>
                    保存
                </Button>,
            ]}
        >
            <Form form={addTaskForm} layout="vertical" className="greenhouse-modal-form-stack tomorrow-add-task-greenhouse-form" initialValues={{ status: 'todo', color: getDefaultTaskColorForTheme(currentTheme) }}>
                <section className="greenhouse-modal-section-card">
                <div className="greenhouse-modal-form-row">
                    <Form.Item name="title" label="任务名称" rules={[{ required: true, message: '请输入任务名称' }]} style={{ flex: 1 }}>
                        <Input placeholder="请输入任务名称" />
                    </Form.Item>
                    <Form.Item name="color" label="颜色">
                        <Select style={{ width: 120 }} popupMatchSelectWidth={false} classNames={selectClassNames}>
                            {PRESET_COLORS.map(({ color, name }) => (
                                <Option key={color} value={color}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <div style={{ width: 16, height: 16, borderRadius: 4, background: color }} />
                                        <span style={{ color: 'var(--color-text-main)' }}>{name}</span>
                                    </div>
                                </Option>
                            ))}
                        </Select>
                    </Form.Item>
                </div>
                </section>
                <section className="greenhouse-modal-section-card">
                <Form.Item name="status" label="任务状态" rules={[{ required: true, message: '请选择任务状态' }]}>
                    <Select classNames={selectClassNames}>
                        {Object.entries(TASK_STATUSES).map(([key, { label, iconName }]) => (
                            <Option key={key} value={key}>
                                <span style={{ color: 'var(--color-text-main)' }}>
                                    <IconLabel name={iconName} label={label} size={14} />
                                </span>
                            </Option>
                        ))}
                    </Select>
                </Form.Item>

                <Form.Item name="scene" label="场景分类">
                    <Select placeholder="选择任务场景" allowClear classNames={selectClassNames}>
                        {Object.entries(TASK_SCENES).map(([key, { label, iconName, color }]) => (
                            <Option key={key} value={key}>
                                <Space>
                                    <Tag color={color}>
                                        <IconLabel name={iconName} label={label} size={14} />
                                    </Tag>
                                </Space>
                            </Option>
                        ))}
                    </Select>
                </Form.Item>

                <Form.Item name="quadrant" label="四象限/优先级" initialValue="q2">
                    <Select placeholder="选择优先级" allowClear classNames={selectClassNames}>
                        {Object.entries(TASK_QUADRANTS).map(([key, { label, iconName, desc }]) => (
                            <Option key={key} value={key}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <Space>
                                        <IconLabel name={iconName} label={label} size={14} iconStyle={{ filter: 'none' }} />
                                    </Space>
                                    <span style={{ fontSize: 12, color: '#9ca3af' }}>{desc}</span>
                                </div>
                            </Option>
                        ))}
                    </Select>
                </Form.Item>
                
                <Form.Item name="dateConfig" label="日期设置" initialValue={{ dateMode: 'single', startDate: tomorrow }} hidden>
                    <TaskDatePicker />
                </Form.Item>

                <Form.Item name="timeRange" label="任务时间">
                    <RangePicker picker="time" format="HH:mm" style={{ width: '100%' }} classNames={datePickerClassNames} />
                </Form.Item>
                <Form.Item name="description" label="任务描述">
                    <TextArea rows={4} placeholder="请输入任务描述" />
                </Form.Item>
                </section>
            </Form>
        </GreenhouseModal>
    </>
  );
};

export default TomorrowPlanningModal;
