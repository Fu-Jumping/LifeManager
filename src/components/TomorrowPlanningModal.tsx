import React, { useState, useEffect, useMemo } from 'react';
import { Form, Space, Empty, Select, DatePicker, message } from 'antd';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';
import type { Task } from '../types';
import { TASK_SCENES, TASK_QUADRANTS, TASK_STATUSES } from '../utils/constants';
import { getDB } from '../services/db';
import { isProjectTask } from '../services/projectRules';
import { resolveLogicalDate } from '../utils/logicalDate';
import { saveTask, setTaskPlanDate } from '../commands/tasks';
import TaskDatePicker from './TaskDatePicker';

import { useTheme } from '../context/ThemeContext';
import { getDefaultTaskColorForTheme } from '../shared/taskDefaults';

import { PaperModal, paperFloatingPanelClassNames } from './paper';
import { IconLabel } from './generated-icons/IconLabel';
import { DSButton, DSGhostButton, DSInput, DSTag, DSTextarea, FigmaIcon, type DSTagColor } from './design-system';

const TAG_COLOR_MAP: Record<string, DSTagColor> = {
  green: 'green',
  cyan: 'blue',
  geekblue: 'blue',
  orange: 'yellow',
  purple: 'purple',
  gold: 'yellow',
};

const { Option } = Select;
const { RangePicker } = DatePicker;

interface TomorrowPlanningModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  targetDate?: string;
}

const TomorrowPlanningModal: React.FC<TomorrowPlanningModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  targetDate,
}) => {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [dayStartHour, setDayStartHour] = useState(0);
  const [showTaskPool, setShowTaskPool] = useState(false);
  const [isAddTaskModalVisible, setIsAddTaskModalVisible] = useState(false);
  const [addTaskForm] = Form.useForm();
  const { currentTheme } = useTheme();
  
  const tomorrow = useMemo(() => {
    if (targetDate && dayjs(targetDate).isValid()) {
      return dayjs(targetDate).format('YYYY-MM-DD');
    }
    return resolveLogicalDate(undefined, dayStartHour).add(1, 'day').format('YYYY-MM-DD');
  }, [dayStartHour, targetDate]);

  const fetchTasks = async () => {
    const dbData = await getDB();
    if (dbData) {
      setTasks(dbData.tasks ?? []);
      setDayStartHour(dbData.settings?.schedule?.dayStartHour ?? 0);
    }
  };

  useEffect(() => {
    if (visible) {
      fetchTasks();
    }
  }, [visible]);

  useEffect(() => {
    addTaskForm.setFieldValue('dateConfig', { dateMode: 'single', startDate: tomorrow });
  }, [addTaskForm, tomorrow, isAddTaskModalVisible]);

  const { poolTasks, tomorrowTasks } = useMemo(() => {
    const pool: Task[] = [];
    const tomorrowList: Task[] = [];
    
    tasks.forEach(task => {
      if (
        task.deletedAt
        || task.archived
        || isProjectTask(task)
        || task.dateMode === 'recurring'
        || task.status === 'completed'
      ) {
        return;
      }
      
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

    // 任务颜色预设属于用户可选调色板，保留固定色值，不随主题令牌切换。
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
    const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };
    const datePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };

  return (
    <>
        <Form form={addTaskForm} component={false} />
        <PaperModal
        title={`明日计划 (${tomorrow})`}
        open={visible}
        subtitle="整理明天任务池与计划"
        onClose={onCancel}
        kind="detail"
        size="wide"
        footer={[
            <DSButton key="close" intent="themed" mode="primary" onClick={onSuccess}>完成计划</DSButton>
        ]}
        width={showTaskPool ? 900 : 500}
        fixedFooter
        closeLabel="关闭明日计划"
        dataTestId="tomorrow-planning-paper-modal"
        >
        <div style={{ height: '60vh', overflow: 'hidden' }}>
        <DragDropContext onDragEnd={handleDragEnd}>
            <div style={{ display: 'flex', height: '100%' }}>
                {/* Left Column: Task Pool */}
                {showTaskPool && (
                    <div style={{ flex: 1, borderRight: '1px solid var(--lm-ds-border-separator)', display: 'flex', flexDirection: 'column', background: 'var(--lm-ds-bg-tertiary)' }}>
                        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--lm-ds-border-separator)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontWeight: 600, color: 'var(--lm-ds-label-primary)' }}>任务池 ({poolTasks.length})</span>
                            <DSGhostButton size="sm" onClick={() => setShowTaskPool(false)}>收起</DSGhostButton>
                        </div>
                        <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
                            <Droppable droppableId="pool">
                                {(provided, snapshot) => (
                                    <div 
                                        ref={provided.innerRef} 
                                        {...provided.droppableProps} 
                                        style={{ 
                                            minHeight: '100%',
                                            background: snapshot.isDraggingOver ? 'var(--lm-ds-fill-1)' : 'transparent',
                                            transition: 'background 0.2s',
                                            borderRadius: 8
                                        }}
                                    >
                                        {poolTasks.map((task, index) => (
                                            <Draggable key={task.id} draggableId={task.id} index={index}>
                                                {(provided, snapshot) => (
                                                    <div
                                                        ref={provided.innerRef}
                                                        {...provided.draggableProps}
                                                        {...provided.dragHandleProps}
                                                        style={{ 
                                                            marginBottom: 8, 
                                                            padding: '10px 12px',
                                                            border: '1px solid var(--lm-ds-border-separator)',
                                                            borderRadius: 8,
                                                            cursor: 'grab',
                                                            boxShadow: snapshot.isDragging ? 'var(--lm-ds-shadow-overlay)' : 'var(--lm-ds-shadow-comp-sm)',
                                                            opacity: snapshot.isDragging ? 0.9 : 1,
                                                            transform: snapshot.isDragging ? provided.draggableProps.style?.transform : 'none',
                                                            background: 'var(--lm-ds-bg-secondary)'
                                                        }}
                                                    >
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                            <span style={{ color: 'var(--lm-ds-label-primary)' }}>{task.title}</span>
                                                            <DSGhostButton
                                                                size="sm"
                                                                iconOnly
                                                                icon="plus"
                                                                aria-label={`添加 ${task.title} 到明日计划`}
                                                                data-testid={`tomorrow-plan-add-${task.id}`}
                                                                onClick={() => handleAddToPlan(task.id)}
                                                            />
                                                        </div>
                                                    </div>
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
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', background: 'var(--lm-ds-bg-secondary)' }}>
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--lm-ds-border-separator)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, color: 'var(--lm-ds-theme-on-bg)' }}>明日计划 ({tomorrowTasks.length})</span>
                        {!showTaskPool && (
                            <DSButton intent="solid" mode="outlined" size="sm" data-testid="tomorrow-plan-open-pool" icon="list-unordered" onClick={() => setShowTaskPool(true)}>
                                打开任务池
                            </DSButton>
                        )}
                    </div>
                    
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--lm-ds-border-separator)' }}>
                        <DSButton intent="themed" mode="primary" icon="plus" style={{ width: '100%' }} onClick={() => setIsAddTaskModalVisible(true)}>添加新任务</DSButton>
                    </div>

                    <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
                        <Droppable droppableId="tomorrow">
                            {(provided, snapshot) => (
                                <div 
                                    ref={provided.innerRef} 
                                    {...provided.droppableProps} 
                                    style={{ 
                                        minHeight: '100%',
                                        background: snapshot.isDraggingOver ? 'var(--lm-ds-fill-1)' : 'transparent',
                                        transition: 'background 0.2s',
                                        borderRadius: 8
                                    }}
                                >
                                    {tomorrowTasks.map((task, index) => (
                                        <Draggable key={task.id} draggableId={task.id} index={index}>
                                            {(provided, snapshot) => (
                                                <div
                                                    ref={provided.innerRef}
                                                    {...provided.draggableProps}
                                                    {...provided.dragHandleProps}
                                                    style={{ 
                                                        marginBottom: 8, 
                                                        padding: '10px 12px',
                                                        border: '1px solid var(--lm-ds-border-separator)',
                                                        borderRadius: 8,
                                                        cursor: 'grab',
                                                        borderLeft: '3px solid var(--lm-ds-theme-base)',
                                                        boxShadow: snapshot.isDragging ? 'var(--lm-ds-shadow-overlay)' : 'var(--lm-ds-shadow-comp-sm)',
                                                        opacity: snapshot.isDragging ? 0.9 : 1,
                                                        background: 'var(--lm-ds-bg-secondary)'
                                                    }}
                                                >
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                                            <FigmaIcon name="drag" size={14} style={{ color: 'var(--lm-ds-label-tertiary)' }} />
                                                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                                <span style={{ color: 'var(--lm-ds-label-primary)' }}>{task.title}</span>
                                                                {(task.startTime || task.endTime) && (
                                                                    <span style={{ fontSize: 10, color: 'var(--lm-ds-label-secondary)' }}>
                                                                        {task.startTime || '?'} - {task.endTime || '?'}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <DSGhostButton
                                                            size="sm"
                                                            iconOnly
                                                            intent="danger"
                                                            icon="trash"
                                                            aria-label={`从明日计划移除 ${task.title}`}
                                                            data-testid={`tomorrow-plan-remove-${task.id}`}
                                                            onClick={() => handleRemoveFromPlan(task.id)}
                                                        />
                                                    </div>
                                                </div>
                                            )}
                                        </Draggable>
                                    ))}
                                    {provided.placeholder}
                                    {tomorrowTasks.length === 0 && (
                                        <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--lm-ds-label-tertiary)' }}>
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
        </PaperModal>

        <PaperModal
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
            dataTestId="tomorrow-add-task-paper-modal"
            stackLevel={2}
            footer={[
                <DSButton
                    key="cancel"
                    intent="solid"
                    mode="secondary"
                    onClick={() => {
                        setIsAddTaskModalVisible(false);
                        addTaskForm.resetFields();
                    }}
                >
                    取消
                </DSButton>,
                <DSButton key="submit" intent="themed" mode="primary" onClick={handleAddTask}>
                    保存
                </DSButton>,
            ]}
        >
            <Form form={addTaskForm} layout="vertical" className="paper-form-stack tomorrow-add-task-paper-form" initialValues={{ status: 'todo', color: getDefaultTaskColorForTheme(currentTheme) }}>
                <section className="paper-section-card">
                <div className="paper-form-row">
                    <Form.Item name="title" label="任务名称" rules={[{ required: true, message: '请输入任务名称' }]} style={{ flex: 1 }}>
                        <DSInput placeholder="请输入任务名称" />
                    </Form.Item>
                    <Form.Item name="color" label="颜色">
                        <Select style={{ width: 120 }} popupMatchSelectWidth={false} classNames={selectClassNames}>
                            {PRESET_COLORS.map(({ color, name }) => (
                                <Option key={color} value={color}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <div style={{ width: 16, height: 16, borderRadius: 4, background: color }} />
                                        <span style={{ color: 'var(--lm-ds-label-primary)' }}>{name}</span>
                                    </div>
                                </Option>
                            ))}
                        </Select>
                    </Form.Item>
                </div>
                </section>
                <section className="paper-section-card">
                <Form.Item name="status" label="任务状态" rules={[{ required: true, message: '请选择任务状态' }]}>
                    <Select classNames={selectClassNames}>
                        {Object.entries(TASK_STATUSES).map(([key, { label, iconName }]) => (
                            <Option key={key} value={key}>
                                <span style={{ color: 'var(--lm-ds-label-primary)' }}>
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
                                    <DSTag color={TAG_COLOR_MAP[color] ?? 'grey'}>
                                        <IconLabel name={iconName} label={label} size={14} />
                                    </DSTag>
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
                                    <span style={{ fontSize: 12, color: 'var(--lm-ds-label-tertiary)' }}>{desc}</span>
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
                    <DSTextarea rows={4} placeholder="请输入任务描述" />
                </Form.Item>
                </section>
            </Form>
        </PaperModal>
    </>
  );
};

export default TomorrowPlanningModal;
