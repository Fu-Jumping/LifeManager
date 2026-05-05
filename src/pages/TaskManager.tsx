import React, { Suspense, lazy, useState, useEffect, useMemo, useCallback } from 'react';
import {
  Alert,
  Tabs,
  Table,
  Button,
  Modal,
  Form,
  Input,
  Select,
  DatePicker,
  Tag,
  Space,
  Card,
  Popconfirm,
  Checkbox,
  Tooltip,
  Avatar,
  Typography,
  Radio,
  Segmented,
  Divider,
  Dropdown,
  Calendar,
  Badge,
  Empty,
  App,
  Progress
} from 'antd';
import {
  PlusOutlined,
  DeleteOutlined,
  EditOutlined,
  UnorderedListOutlined,
  AppstoreOutlined,
  BarChartOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  FilterOutlined,
  DashboardOutlined,
  LeftOutlined,
  RightOutlined,
  RobotOutlined,
} from '@ant-design/icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import updateLocale from 'dayjs/plugin/updateLocale';
import localeData from 'dayjs/plugin/localeData';

dayjs.extend(updateLocale);
dayjs.extend(localeData);
dayjs.locale('zh-cn');
dayjs.updateLocale('zh-cn', {
  weekStart: 1, // Set Monday as start of week
});
import { getDB, DB_UPDATED_EVENT } from '../services/db';
import { saveTask, softDeleteTask } from '../commands/tasks';
import type { Task, TaskStatus, TaskScene, TaskQuadrant, AppSettings, DBData, ProgressRecord, ProjectKind, ProjectStatus } from '../types';
import {
  applyManualProjectStatus,
  getProjectStatus,
  isProjectTask,
  PROJECT_KIND_META,
  PROJECT_STATUS_META,
  syncProjectTask,
} from '../services/projectRules';
import { TASK_SCENES, TASK_QUADRANTS, TASK_STATUSES } from '../utils/constants';
import { fromMinutes } from '../utils/progressTime';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';

import TaskQuadrants from '../components/TaskQuadrants'; // To be implemented
import { formatDateRange, formatMonthDay, formatTime } from '../utils/dateFormatting';
import { filterTaskManagerTasks, type TaskManagerObjectFilter } from './taskManagerFilters';
import {
  buildAIAssistantLaunchRequest,
  getAIAssistantEntrySourceUi,
} from '../shared/ai/entrySourceUi';
import { buildTaskManagerAIContextSummary } from '../shared/ai/entryContextSummary';
import { buildPendingMemoryReminder } from '../services/aiPendingMemoryReminder';
import type {
  AIAssistantLaunchRequest,
  AIAssistantTaskManagerSourceState,
  AIAssistantTaskManagerView,
} from '../types/ai';

const TaskEditModal = lazy(() => import('../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../components/ProgressTaskInfoModal'));
const RecycleBinModal = lazy(() => import('../components/RecycleBinModal'));
const ACADEMIC_DEADLINE_KEYWORD = /(考试|测验|作业|实验|论文|quiz|exam|deadline|ddl)/i;

const { Title, Text } = Typography;
const { Option } = Select;
const { RangePicker } = DatePicker;
const dialogFallback = null;

type TaskKanbanProps = {
  tasks: Task[];
  groupBy: 'status' | 'scene';
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onDragEnd: (result: DropResult) => void;
  onTaskUpdate?: (task: Task) => void;
  onDelete?: (task: Task) => void;
};

const TaskKanban: React.FC<TaskKanbanProps> = React.memo(({ tasks, groupBy, onEdit, onView, onDragEnd, onTaskUpdate, onDelete }) => {
  const columns = useMemo(() => {
    if (groupBy === 'status') {
        const orderedStatusKeys: TaskStatus[] = ['todo', 'completed', 'blocked', 'in_review'];
        return orderedStatusKeys.map((key) => ({
            id: key,
            title: `${TASK_STATUSES[key].emoji} ${TASK_STATUSES[key].label}`,
            color: TASK_STATUSES[key].color
        }));
    } else {
        return Object.entries(TASK_SCENES).map(([key, { label, color, emoji }]) => ({
            id: key,
            title: `${emoji} ${label}`,
            color
        }));
    }
  }, [groupBy]);

  const tasksByGroup = useMemo(() => {
    const map: Record<string, Task[]> = {};
    columns.forEach(col => map[col.id] = []);
    
    tasks.forEach(task => {
      const key = groupBy === 'status' ? task.status : (task.scene || 'other');
      if (map[key]) {
        map[key].push(task);
      } else if (groupBy === 'scene' && !task.scene) {
          // Handle unclassified scenes if we want to show them
          // For now, let's filter or add 'Unclassified' column?
          // The columns are generated from TASK_SCENES.
          // Tasks without scene won't be shown unless we add 'other'.
      }
    });
    return map;
  }, [tasks, columns, groupBy]);

  return (
    <DragDropContext onDragEnd={onDragEnd}>
      <div style={{ display: 'flex', gap: '24px', height: '100%', overflowX: 'auto', paddingBottom: 10 }}>
        {columns.map(col => (
          <Droppable key={col.id} droppableId={col.id}>
            {(provided, snapshot) => (
              <div
                ref={provided.innerRef}
                {...provided.droppableProps}
                style={{
                  background: snapshot.isDraggingOver ? 'var(--color-bg-item-hover)' : 'var(--color-bg-subtle)',
                  padding: 16,
                  width: 320,
                  minWidth: 320,
                  borderRadius: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  height: '100%',
                  border: '1px solid var(--color-border)'
                }}
              >
                <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontWeight: 600, fontSize: 16, color: 'var(--color-text-main)' }}>{col.title}</span>
                    <Tag color={col.color} style={{ borderRadius: 10, margin: 0 }}>{tasksByGroup[col.id]?.length || 0}</Tag>
                </div>
                
                <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4 }}>
                    {tasksByGroup[col.id]?.map((task, index) => (
                    <Draggable key={task.id} draggableId={task.id} index={index}>
                        {(provided, snapshot) => (
                        <div
                            ref={provided.innerRef}
                            {...provided.draggableProps}
                            {...provided.dragHandleProps}
                            style={{
                            userSelect: 'none',
                            marginBottom: 12,
                            ...provided.draggableProps.style,
                            }}
                        >
                            <Card
                            size="small"
                            variant="borderless"
                            style={{
                                boxShadow: snapshot.isDragging ? '0 10px 25px var(--color-shadow)' : '0 2px 5px var(--color-shadow)',
                                borderRadius: 12,
                                transition: 'all 0.2s',
                                cursor: 'grab',
                                borderLeft: task.color ? `4px solid ${task.color}` : 'none',
                                background: 'var(--color-bg-container)'
                            }}
                            styles={{ body: { padding: 16 } }}
                            onClick={() => onView(task)}
                            >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                                    <Space size={4}>
                                        {task.quadrant && (
                                            <Tag color={TASK_QUADRANTS[task.quadrant]?.color} style={{ margin: 0, fontSize: 10, lineHeight: '18px', padding: '0 4px' }}>
                                                {TASK_QUADRANTS[task.quadrant]?.emoji}
                                            </Tag>
                                        )}
                                        {task.scene && groupBy !== 'scene' && (
                                            <Tag color={TASK_SCENES[task.scene]?.color} style={{ margin: 0, fontSize: 10, lineHeight: '18px', padding: '0 4px' }}>
                                                {TASK_SCENES[task.scene]?.label}
                                            </Tag>
                                        )}
                                    </Space>
                                    <Button
                                        type="text"
                                        size="small"
                                        icon={<CheckCircleOutlined style={{ color: task.status === 'completed' ? '#52c41a' : 'var(--color-text-tertiary)' }} />}
                                        onClick={async (e) => { 
                                            e.stopPropagation(); 
                                            const newStatus = task.status === 'completed' ? 'todo' : 'completed';
                                            if (onTaskUpdate) {
                                                onTaskUpdate({ ...task, status: newStatus });
                                            } else {
                                                await saveTask({ ...task, status: newStatus });
                                                window.location.reload();
                                            }
                                        }}
                                        style={{ color: 'var(--color-text-secondary)', marginLeft: 'auto', marginRight: 4 }}
                                    />
                                    <Button
                                        type="text"
                                        size="small"
                                        icon={<EditOutlined />}
                                        onClick={(e) => { e.stopPropagation(); onEdit(task); }}
                                        style={{ color: 'var(--color-text-secondary)', marginLeft: 'auto' }}
                                    />
                                    {onDelete && (
                                        <Popconfirm
                                            title="确定删除此任务吗？"
                                            onConfirm={(e) => { e?.stopPropagation(); onDelete(task); }}
                                            onCancel={(e) => e?.stopPropagation()}
                                            okText="删除"
                                            cancelText="取消"
                                            okButtonProps={{ danger: true }}
                                        >
                                            <Button
                                                type="text"
                                                size="small"
                                                icon={<DeleteOutlined />}
                                                onClick={(e) => e.stopPropagation()}
                                                style={{ color: '#ff4d4f', marginLeft: 4 }}
                                            />
                                        </Popconfirm>
                                    )}
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                                    {task.color && <div style={{ width: 4, height: 16, borderRadius: 2, background: task.color, flexShrink: 0 }} />}
                                    <div style={{ fontWeight: 500, fontSize: 15, color: 'var(--color-text-main)', wordBreak: 'break-word', lineHeight: 1.4 }}>{task.title}</div>
                                </div>
                                {isProjectTask(task) && task.progressConfig && (
                                    <div style={{ marginBottom: 12 }}>
                                        {(() => {
                                          const metrics = resolveTaskProgressMetrics(task, dayjs().format('YYYY-MM-DD'));
                                          if (!metrics) return null;
                                          return (
                                            <>
                                              <Progress
                                                percent={metrics.percent}
                                                size="small"
                                                showInfo={false}
                                                strokeColor={getProjectStatus(task) === 'completed' ? '#52c41a' : 'var(--color-primary)'}
                                              />
                                              <div style={{ fontSize: 10, color: 'var(--color-text-tertiary)', marginTop: 2, display: 'flex', justifyContent: 'space-between' }}>
                                                <span>进度</span>
                                                <span>{metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}</span>
                                              </div>
                                            </>
                                          );
                                        })()}
                                    </div>
                                )}
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                                    <Space size={4}>
                                    </Space>
                                    {task.isDailyPlan && (
                                        <Tooltip title="今日计划">
                                            <CheckCircleOutlined style={{ color: '#10b981' }} />
                                        </Tooltip>
                                    )}
                                </div>
                            </Card>
                        </div>
                        )}
                    </Draggable>
                    ))}
                    {(!tasksByGroup[col.id] || tasksByGroup[col.id].length === 0) && (
                        <div style={{ textAlign: 'center', color: '#9ca3af', padding: '20px 0', fontSize: '14px' }}>
                            暂无任务
                        </div>
                    )}
                    {provided.placeholder}
                </div>
              </div>
            )}
          </Droppable>
        ))}
      </div>
    </DragDropContext>
  );
});

type TaskTableProps = {
  tasks: Task[];
  columns: any[];
  onTaskUpdate?: (task: Task) => void;
};

const TaskTable: React.FC<TaskTableProps> = React.memo(({ tasks, columns, onTaskUpdate }) => {
  return (
      <Card styles={{ body: { padding: 0, height: '100%', overflowY: 'auto' } }} style={{ height: '100%', borderRadius: 16, overflow: 'hidden', boxShadow: '0 4px 15px rgba(0,0,0,0.02)', border: 'none' }}>
        <Table 
            dataSource={tasks} 
            columns={columns} 
            rowKey="id" 
            pagination={{ pageSize: 20 }}
            sticky
            locale={{ emptyText: '暂无任务' }}
        />
      </Card>
  );
});

const TaskGantt: React.FC<{ tasks: Task[], settings?: AppSettings | null, onView: (task: Task) => void, onTaskUpdate?: (task: Task) => void, onDelete?: (task: Task) => void }> = ({ tasks, settings, onView, onTaskUpdate, onDelete }) => {
    // Default range: Yesterday to 30 days after
    const [startDate, setStartDate] = useState(dayjs().subtract(1, 'day').startOf('day'));
    const [daysToShow] = useState(30);

    const allDates = useMemo(() => {
        const dates = [];
        let curr = startDate.clone();
        const endDate = startDate.add(daysToShow, 'day');
        
        while (curr.isBefore(endDate) || curr.isSame(endDate, 'day')) {
            dates.push(curr);
            curr = curr.add(1, 'day');
        }
        return dates;
    }, [startDate, daysToShow]);

    const handlePrevRange = () => {
        setStartDate(prev => prev.subtract(30, 'day').startOf('day'));
    };

    const handleNextRange = () => {
        setStartDate(prev => prev.add(30, 'day').startOf('day'));
    };

    const handleResetRange = () => {
        setStartDate(dayjs().subtract(1, 'day').startOf('day'));
    };

    const sortedTasks = useMemo(() => {
        return [...tasks]
            .filter(t => t.startDate || t.endDate) // Show tasks that have at least one date
            .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
    }, [tasks]);

    const viewEnd = useMemo(() => startDate.add(daysToShow, 'day'), [startDate, daysToShow]);

    const visibleTasks = useMemo(() => {
        return sortedTasks.filter(task => {
            const taskStart = dayjs(task.startDate || task.endDate);
            const taskEnd = dayjs(task.endDate || task.startDate);

            return !taskEnd.isBefore(startDate) && !taskStart.isAfter(viewEnd);
        });
    }, [sortedTasks, startDate, viewEnd]);

    if (sortedTasks.length === 0) {
        return <Empty description="暂无带有日期的任务" image={Empty.PRESENTED_IMAGE_SIMPLE} />;
    }

    const cellWidth = 40;
    const headerHeight = 40;
    const rowHeight = 48;
    const gridWidth = 200 + allDates.length * cellWidth;
    const contentHeight = headerHeight + visibleTasks.length * rowHeight;

    return (
        <div style={{ padding: 24, height: '100%', display: 'flex', flexDirection: 'column' }}>
            <div style={{ marginBottom: 16, display: 'flex', gap: 16, alignItems: 'center' }}>
                <Button onClick={handlePrevRange} icon={<LeftOutlined />}>前30天</Button>
                <Button onClick={handleResetRange}>回到今天</Button>
                <Button onClick={handleNextRange} icon={<RightOutlined />}>后30天</Button>
                <Text type="secondary">{formatDateRange(startDate, viewEnd, settings || undefined)}</Text>
            </div>
            <div style={{ display: 'flex', overflowX: 'auto', flex: 1, position: 'relative' }}>
                <div
                    data-testid="task-gantt-content"
                    style={{
                        minWidth: '100%',
                        minHeight: '100%',
                        width: gridWidth,
                        height: contentHeight,
                        position: 'relative',
                        flexShrink: 0
                    }}
                >
                    {/* Grid Background */}
                    <div
                        data-testid="task-gantt-grid-background"
                        style={{
                        position: 'absolute', 
                        top: headerHeight, 
                        left: 0, 
                        right: 0, 
                        bottom: 0, 
                        display: 'flex', 
                        pointerEvents: 'none',
                        zIndex: 0 
                    }}
                    >
                        <div style={{ 
                            width: 200, 
                            flexShrink: 0, 
                            borderRight: '1px solid var(--color-border-light)', 
                            background: 'var(--color-bg-container)',
                            position: 'sticky',
                            left: 0,
                            zIndex: 2,
                            height: '100%'
                        }} />
                        {allDates.map(d => {
                            const isWeekend = d.day() === 0 || d.day() === 6;
                            const isToday = d.isSame(dayjs(), 'day');
                            return (
                                <div key={d.format('YYYY-MM-DD')} style={{
                                    width: cellWidth,
                                    flexShrink: 0,
                                    borderRight: '1px solid var(--color-border-light)',
                                    background: isToday ? 'var(--color-item-hover)' : (isWeekend ? 'var(--color-bg-weekend)' : 'transparent')
                                }} />
                            );
                        })}
                    </div>

                    {/* Header */}
                    <div style={{ display: 'flex', height: headerHeight, borderBottom: '1px solid var(--color-border-light)', position: 'sticky', top: 0, background: 'var(--color-bg-container)', zIndex: 10 }}>
                        <div style={{ width: 200, flexShrink: 0, borderRight: '1px solid var(--color-border-light)', padding: '8px 16px', fontWeight: 600, position: 'sticky', left: 0, zIndex: 20, background: 'var(--color-bg-container)', color: 'var(--color-text-main)' }}>任务</div>
                        {allDates.map(d => {
                            const isWeekend = d.day() === 0 || d.day() === 6;
                            const isFirstDay = d.date() === 1;
                            const isToday = d.isSame(dayjs(), 'day');
                            return (
                                <div key={d.format('YYYY-MM-DD')} style={{ 
                                    width: cellWidth, 
                                    flexShrink: 0, 
                                    textAlign: 'center', 
                                    borderRight: isFirstDay ? '2px solid var(--color-primary)' : '1px solid var(--color-border-light)', 
                                    fontSize: 12,
                                    background: isToday ? 'var(--color-item-hover)' : (isWeekend ? 'var(--color-bg-weekend)' : 'var(--color-bg-container)'),
                                    display: 'flex',
                                    flexDirection: 'column',
                                    justifyContent: 'center',
                                    position: 'relative'
                                }}>
                                    {isFirstDay && <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: 'var(--color-primary)' }} />}
                                    <div style={{ fontWeight: isWeekend || isFirstDay || isToday ? 600 : 400, color: isToday ? 'var(--color-primary)' : (isWeekend ? 'var(--color-primary)' : (isFirstDay ? 'var(--color-primary)' : 'var(--color-text-main)')) }}>{d.format('DD')}</div>
                                    <div style={{ color: isWeekend ? 'var(--color-primary)' : 'var(--color-text-tertiary)', fontSize: 10 }}>{['周日','周一','周二','周三','周四','周五','周六'][d.day()]}</div>
                                </div>
                            );
                        })}
                    </div>
                    
                    {/* Rows */}
                    <div>
                        {visibleTasks.map(task => {
                            // Calculate position and width
                            const taskStart = dayjs(task.startDate || task.endDate); // Fallback
                            const taskEnd = dayjs(task.endDate || task.startDate);

                            const viewStart = startDate;
                            
                            // Calculate visible range
                            const visibleStart = taskStart.isBefore(viewStart) ? viewStart : taskStart;
                            const visibleEnd = taskEnd.isAfter(viewEnd) ? viewEnd : taskEnd;
                            
                            const diffDays = visibleStart.diff(viewStart, 'day');
                            const durationDays = visibleEnd.diff(visibleStart, 'day') + 1;
                            
                            const left = 200 + diffDays * cellWidth;
                            const width = durationDays * cellWidth;
                            
                            return (
                                <div key={task.id} style={{ display: 'flex', height: rowHeight, borderBottom: '1px solid var(--color-border-light)', alignItems: 'center', position: 'relative' }}>
                                    <div style={{ 
                                        width: 200, 
                                        flexShrink: 0, 
                                        padding: '0 16px', 
                                        borderRight: '1px solid var(--color-border-light)', 
                                        overflow: 'hidden', 
                                        textOverflow: 'ellipsis', 
                                        whiteSpace: 'nowrap',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        position: 'sticky',
                                        left: 0,
                                        background: 'var(--color-bg-container)',
                                        zIndex: 15,
                                        height: '100%'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden', flex: 1 }}>
                                            {task.color && <div style={{ width: 4, height: 16, borderRadius: 2, background: task.color, flexShrink: 0 }} />}
                                            <span 
                                                style={{ cursor: 'pointer', color: task.status === 'completed' ? 'var(--color-text-tertiary)' : 'var(--color-text-main)', textDecoration: task.status === 'completed' ? 'line-through' : 'none' }}
                                                onClick={() => onView(task)}
                                                title={task.title}
                                            >
                                                {task.title}
                                            </span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                                            <Button 
                                                type="text" 
                                                size="small" 
                                                icon={<CheckCircleOutlined style={{ color: task.status === 'completed' ? '#52c41a' : 'var(--color-text-tertiary)' }} />} 
                                                onClick={async (e) => {
                                                    e.stopPropagation();
                                                    const newStatus = task.status === 'completed' ? 'todo' : 'completed';
                                                    if (onTaskUpdate) {
                                                        onTaskUpdate({ ...task, status: newStatus });
                                                    } else {
                                                        await saveTask({ ...task, status: newStatus });
                                                    }
                                                }}
                                                style={{ color: 'var(--color-text-secondary)' }}
                                            />
                                            {onDelete && (
                                                <Popconfirm
                                                    title="确定删除此任务吗？"
                                                    onConfirm={(e) => { e?.stopPropagation(); onDelete(task); }}
                                                    onCancel={(e) => e?.stopPropagation()}
                                                    okText="删除"
                                                    cancelText="取消"
                                                    okButtonProps={{ danger: true }}
                                                >
                                                    <Button
                                                        type="text"
                                                        size="small"
                                                        icon={<DeleteOutlined />}
                                                        onClick={(e) => e.stopPropagation()}
                                                        style={{ color: '#ff4d4f', marginLeft: 4 }}
                                                    />
                                                </Popconfirm>
                                            )}
                                        </div>
                                    </div>
                                    
                                    <div style={{ position: 'absolute', left: left, width: width - 8, height: 24, background: task.color || '#10b981', borderRadius: 4, opacity: 0.8, cursor: 'pointer', marginLeft: 4 }} onClick={() => onView(task)}>
                                        <div style={{ padding: '0 8px', color: 'var(--color-text-inverse)', fontSize: 12, overflow: 'hidden', whiteSpace: 'nowrap', lineHeight: '24px' }}>
                                            {task.title}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        </div>
    );
};

import ProgressTaskItem from '../components/ProgressTaskItem';

// ... (existing imports)

const TaskProgressView: React.FC<{ tasks: Task[], progressRecords: ProgressRecord[], onTaskRefresh: () => void }> = ({ tasks, progressRecords, onTaskRefresh }) => {
    // Filtered by parent 'filteredTasks', so we just double check dateMode for safety
    const progressTasks = useMemo(() => {
        return tasks.filter((task) => isProjectTask(task));
    }, [tasks]);

    if (progressTasks.length === 0) {
        return <Empty description="暂无进度型任务" image={Empty.PRESENTED_IMAGE_SIMPLE} />;
    }

    return (
        <div style={{ padding: 24, height: '100%', overflowY: 'auto' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 24 }}>
                {progressTasks.map(task => (
                    <Card key={task.id} style={{ borderRadius: 16, boxShadow: '0 4px 12px var(--color-shadow)', border: 'none' }}>
                        <ProgressTaskItem 
                            task={task} 
                            onUpdate={onTaskRefresh} 
                            onStartFocus={(t) => {
                                window.dispatchEvent(new CustomEvent('start-focus-task', { detail: t }));
                            }}
                        />
                        <div style={{ marginTop: 16 }}>
                            <Text type="secondary" style={{ fontSize: 12 }}>历史记录</Text>
                            <div style={{ maxHeight: 150, overflowY: 'auto', marginTop: 8 }}>
                                {progressRecords.filter(r => r.taskId === task.id && !r.deletedAt).slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 50).map((r) => {
                                  const cfg = task.progressConfig;
                                  const unit = r.unitType === 'minute' ? (cfg?.unit || '分钟') : r.unitType === 'day' ? '天' : (cfg?.unit || '次');
                                  const value = r.unitType === 'minute' ? fromMinutes(r.delta, unit) : r.delta;
                                  const text = `${value > 0 ? '+' : ''}${value} ${unit}`;
                                  return (
                                    <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '4px 0', borderBottom: '1px solid var(--color-border-light)' }}>
                                      <Text type="secondary">{r.date}</Text>
                                      <Text style={{ color: r.delta > 0 ? '#52c41a' : '#f5222d' }}>{text}</Text>
                                    </div>
                                  );
                                })}
                                {progressRecords.filter(r => r.taskId === task.id && !r.deletedAt).length === 0 && (
                                  <div style={{ color: 'var(--color-text-tertiary)', fontSize: 12, textAlign: 'center', padding: '8px 0' }}>暂无记录</div>
                                )}
                            </div>
                        </div>
                    </Card>
                ))}
            </div>
        </div>
    );
};

interface TaskManagerProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  restoreState?: AIAssistantTaskManagerSourceState | null;
  onRestoreStateApplied?: () => void;
}

const TASK_MANAGER_VIEW_LABELS: Record<string, string> = {
  table: '列表视图',
  kanban: '看板视图',
  quadrant: '四象限',
  calendar: '日历视图',
  gantt: '甘特图',
  progress: '进度视图',
};

const TASK_MANAGER_VIEW_KEYS: readonly AIAssistantTaskManagerView[] = [
  'table',
  'kanban',
  'quadrant',
  'calendar',
  'gantt',
  'progress',
];

const isAIAssistantTaskManagerView = (value: string): value is AIAssistantTaskManagerView =>
  TASK_MANAGER_VIEW_KEYS.includes(value as AIAssistantTaskManagerView);

const TaskManager: React.FC<TaskManagerProps> = ({
  onOpenAIAssistant,
  restoreState,
  onRestoreStateApplied,
}) => {
  const { message } = App.useApp();
  const taskManagerSourceUi = getAIAssistantEntrySourceUi('task-manager');
  const [activeTab, setActiveTab] = useState<AIAssistantTaskManagerView>(
    () => restoreState?.activeView ?? 'table',
  );
  const [tasks, setTasks] = useState<Task[]>([]);
  const [progressRecords, setProgressRecords] = useState<ProgressRecord[]>([]);
  const [aiMemoryCards, setAiMemoryCards] = useState<NonNullable<DBData['aiMemoryCards']>>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [isRecycleBinVisible, setIsRecycleBinVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [viewingTask, setViewingTask] = useState<Task | null>(null);
  
  // Filter States
  const [sceneFilter, setSceneFilter] = useState<string | null>(null);
  const [quadrantFilter, setQuadrantFilter] = useState<string | null>(null);
  const [regularStatusFilter, setRegularStatusFilter] = useState<TaskStatus | null>(null);
  const [objectTypeFilter, setObjectTypeFilter] = useState<TaskManagerObjectFilter>('all');
  const [projectKindFilter, setProjectKindFilter] = useState<ProjectKind | null>(null);
  const [projectStatusFilter, setProjectStatusFilter] = useState<ProjectStatus | null>(null);
  
  // Show Completed Toggle (Default false: hide completed)
  const [showCompleted, setShowCompleted] = useState(false);
  
  // Grouping State for Kanban
  const [kanbanGroupBy, setKanbanGroupBy] = useState<'status' | 'scene'>('status');
  const [logicalDate, setLogicalDate] = useState(() => restoreState?.activeDate ?? dayjs().format('YYYY-MM-DD'));

  useEffect(() => {
    if (!restoreState) {
      return;
    }

    setActiveTab(restoreState.activeView);
    setLogicalDate(restoreState.activeDate);
    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState]);

    useEffect(() => {
        const handleOpenDetail = (e: Event) => {
            const customEvent = e as CustomEvent;
            const task = customEvent.detail;
            if (task) {
                setViewingTask(task);
            }
        };
        window.addEventListener('open-task-detail', handleOpenDetail);
        return () => window.removeEventListener('open-task-detail', handleOpenDetail);
    }, []);

    // Ref to track saving state and modal visibility for the event listener
  const isSaving = React.useRef(false);
  const isModalVisibleRef = React.useRef(isTaskEditModalVisible);

  // Keep the ref in sync with the state
  useEffect(() => {
    isModalVisibleRef.current = isTaskEditModalVisible;
  }, [isTaskEditModalVisible]);

  // Sync viewingTask with tasks state
  useEffect(() => {
      if (viewingTask) {
          const updated = tasks.find(t => t.id === viewingTask.id);
          // Only update if content changed to avoid loop, though tasks update should be enough trigger
          if (updated && updated !== viewingTask) {
              setViewingTask(updated);
          }
      }
  }, [tasks, viewingTask]);

  const fetchTasks = async () => {
    try {
      const dbData = await getDB();
      if (dbData && dbData.tasks) {
        setTasks(dbData.tasks);
      }
      setProgressRecords(dbData.progressRecords || []);
      setAiMemoryCards(dbData.aiMemoryCards || []);
      if (dbData && dbData.settings) {
          setSettings(dbData.settings);
      }
    } catch (error) {
      console.error('Failed to fetch tasks:', error);
      message.error('加载任务失败');
    }
  };

  useEffect(() => {
    // Initial fetch only on mount
    fetchTasks();

    const handleFocus = () => {
        // Use refs to check current state without re-binding the listener
        if (isSaving.current || isModalVisibleRef.current) return;
        fetchTasks();
    };

    window.addEventListener('focus', handleFocus);
    return () => {
        window.removeEventListener('focus', handleFocus);
    };
  }, []); // Empty dependency array ensures this runs only once on mount

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (detail.key === 'settings' && detail.value) setSettings(detail.value as AppSettings);
      if (detail.key === 'tasks' && Array.isArray(detail.value)) setTasks(detail.value as Task[]);
      if (detail.key === 'progressRecords' && Array.isArray(detail.value)) setProgressRecords(detail.value as ProgressRecord[]);
      if (detail.key === 'aiMemoryCards' && Array.isArray(detail.value)) {
        setAiMemoryCards(detail.value as NonNullable<DBData['aiMemoryCards']>);
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  // Filter Logic
  const filteredTasks = useMemo(() => {
        return filterTaskManagerTasks(tasks, {
            activeTab: activeTab as any,
            kanbanGroupBy,
            showCompleted,
            currentDate: logicalDate,
            objectTypeFilter,
            projectKindFilter,
            projectStatusFilter,
            regularStatusFilter,
            sceneFilter: sceneFilter as TaskScene | null,
            quadrantFilter: quadrantFilter as TaskQuadrant | null,
        });
    }, [tasks, activeTab, kanbanGroupBy, logicalDate, objectTypeFilter, projectKindFilter, projectStatusFilter, quadrantFilter, regularStatusFilter, sceneFilter, showCompleted]);
  const taskManagerMemoryReminder = useMemo(() => buildPendingMemoryReminder(
    aiMemoryCards,
    {
      surface: 'task-manager',
      activeDate: logicalDate,
    },
  ), [aiMemoryCards, logicalDate]);

  const handleAdd = useCallback(() => {
    setEditingTask(null);
    setIsTaskEditModalVisible(true);
  }, []);

  const handleEdit = useCallback((task: Task) => {
    setEditingTask(task);
    setIsTaskEditModalVisible(true);
  }, []);

  const handleViewDetail = useCallback((task: Task) => {
    setViewingTask(task);
  }, []);

  const handleTaskUpdate = useCallback(async (task: Task) => {
    const originalTask = tasks.find((item) => item.id === task.id);
    let nextTask = task;

    if (originalTask && isProjectTask(originalTask)) {
      if (task.status !== originalTask.status) {
        nextTask = applyManualProjectStatus(
          originalTask,
          task.status === 'completed' ? 'completed' : 'in_progress',
          dayjs().format('YYYY-MM-DD'),
        );
      } else {
        nextTask = syncProjectTask(task, dayjs().format('YYYY-MM-DD')).task;
      }
    }

    const result = await saveTask(nextTask);
    setTasks(result.tasks);
  }, [tasks]);

  const handleDelete = useCallback(async (task: Task) => {
    const result = await softDeleteTask(task.id);
    if (result.tasks) {
      setTasks(result.tasks);
    }
    message?.success?.('任务已移至回收站');
  }, []);

  const handleOpenTaskManagerAI = useCallback((
    mode: 'capture' | 'overdue' | 'study' | 'pending-memory' = 'capture',
  ) => {
    const today = logicalDate;
    const openTasks = tasks.filter((task) => !task.deletedAt && task.status !== 'completed');
    const overdueTasks = openTasks.filter((task) => {
      const taskDate = task.planDate ?? task.startDate;
      return Boolean(taskDate && taskDate < today);
    });
    const overdueTaskCount = overdueTasks.length;
    const highlightedTaskTitles = filteredTasks
      .filter((task) => !task.deletedAt && task.status !== 'completed')
      .slice(0, 3)
      .map((task) => task.title);
    const studyTasks = filteredTasks
      .filter((task) => !task.deletedAt && task.status !== 'completed' && task.scene === 'study');
    const studyTaskTitles = studyTasks
      .slice(0, 5)
      .map((task) => task.title);
    const upcomingAcademicDeadlineTitles = openTasks
      .filter((task) => task.scene === 'study')
      .filter((task) => ACADEMIC_DEADLINE_KEYWORD.test(`${task.title} ${task.description ?? ''}`))
      .slice()
      .sort((left, right) => {
        const leftDate = left.planDate ?? left.startDate ?? '9999-99-99';
        const rightDate = right.planDate ?? right.startDate ?? '9999-99-99';
        return leftDate.localeCompare(rightDate);
      })
      .slice(0, 4)
      .map((task) => {
        const taskDate = task.planDate ?? task.startDate;
        return taskDate ? `${task.title}（${taskDate}）` : task.title;
      });
    const pendingReminderItems = taskManagerMemoryReminder?.items ?? [];
    const overdueTaskTitles = overdueTasks.slice(0, 5).map((task) => task.title);
    const baseContextSummary = buildTaskManagerAIContextSummary({
      activeViewLabel: TASK_MANAGER_VIEW_LABELS[activeTab] ?? activeTab,
      visibleTaskCount: filteredTasks.length,
      openTaskCount: openTasks.length,
      overdueTaskCount,
      studyTaskCount: studyTasks.length,
      upcomingAcademicDeadlines: upcomingAcademicDeadlineTitles,
      highlightedTaskTitles,
    });
    const nextSuggestedInput = mode === 'overdue'
      ? [
        overdueTaskTitles.length > 0
          ? `当前逾期任务：\n${overdueTaskTitles.map((item) => `- ${item}`).join('\n')}`
          : '当前还没有逾期任务，请帮我检查当前任务盘子里最容易失控的地方。',
        highlightedTaskTitles.length > 0
          ? `当前视图重点：\n${highlightedTaskTitles.map((item) => `- ${item}`).join('\n')}`
          : null,
        '请帮我先排一个补救顺序，必要时生成任务更新候选或新的补救任务。',
      ].filter(Boolean).join('\n\n')
      : mode === 'study'
        ? [
          studyTaskTitles.length > 0
            ? `当前学习任务：\n${studyTaskTitles.map((item) => `- ${item}`).join('\n')}`
            : '当前视图里没有明确的学习任务，请帮我从现有任务里找出更适合学习推进的切口。',
          upcomingAcademicDeadlineTitles.length > 0
            ? `近期考试/作业提醒：\n${upcomingAcademicDeadlineTitles.map((item) => `- ${item}`).join('\n')}`
            : '近期考试/作业提醒：暂无明确提醒，请按学习任务补齐可能的考试或作业节点。',
          highlightedTaskTitles.length > 0
            ? `当前视图重点：\n${highlightedTaskTitles.map((item) => `- ${item}`).join('\n')}`
            : null,
          '请给我三部分结果：1) 课程推进建议；2) 可导入候选区的复习拆解候选；3) 考试/作业提醒草稿（若日期不确定请追问）。',
        ].filter(Boolean).join('\n\n')
      : mode === 'pending-memory'
        ? [
          pendingReminderItems.length > 0
            ? [
              '待确认记忆线索：',
              pendingReminderItems.map((item) => {
                const sourceSuffix = item.sourceLabel
                  ? `（来源：${item.sourceLabel}${item.sourceDate ? `，${item.sourceDate}` : ''}）`
                  : '';
                return `- ${item.title}：${item.summary}${sourceSuffix}`;
              }).join('\n'),
            ].join('\n')
            : '当前有待确认记忆，但线索信息不足，请先补全可确认内容。',
          highlightedTaskTitles.length > 0
            ? `当前任务盘子重点：\n${highlightedTaskTitles.map((item) => `- ${item}`).join('\n')}`
            : null,
          '请先给我追问清单，再生成可确认的记忆草稿和任务更新候选。',
        ].filter(Boolean).join('\n\n')
      : [
          highlightedTaskTitles.length > 0
            ? `当前视图重点：\n${highlightedTaskTitles.map((item) => `- ${item}`).join('\n')}`
            : null,
          taskManagerSourceUi.defaultSuggestedInput.trim(),
          '如果当前视图里有需要重排或合并的任务，也请一并给出任务更新候选。',
        ].filter(Boolean).join('\n\n');
    const nextContextSummary = mode === 'overdue'
      ? [
        baseContextSummary,
        overdueTaskTitles.length > 0
          ? `逾期重点：${overdueTaskTitles.join(' / ')}`
          : '逾期重点为空',
        '当前入口：逾期清债',
      ].join('；')
      : mode === 'study'
        ? [
          baseContextSummary,
          studyTaskTitles.length > 0
            ? `学习推进重点：${studyTaskTitles.join(' / ')}`
            : '学习推进重点为空',
          upcomingAcademicDeadlineTitles.length > 0
            ? `考试/作业提醒：${upcomingAcademicDeadlineTitles.join(' / ')}`
            : '考试/作业提醒：暂无明确提醒',
          '当前入口：学习推进',
        ].join('；')
      : mode === 'pending-memory'
        ? [
          baseContextSummary,
          taskManagerMemoryReminder?.headline ?? '当前待确认记忆线索需要补全',
          '当前入口：待确认记忆补全',
        ].join('；')
      : [
          baseContextSummary,
          highlightedTaskTitles.length > 0
            ? `当前最显眼的任务：${highlightedTaskTitles.join(' / ')}`
            : '当前最显眼的任务为空',
        ].join('；');

    onOpenAIAssistant?.(buildAIAssistantLaunchRequest('task-manager', {
      suggestedInput: nextSuggestedInput,
      contextSummary: nextContextSummary,
      sourceState: {
        activeView: activeTab as AIAssistantTaskManagerView,
        activeDate: today,
      },
    }));
  }, [activeTab, filteredTasks, logicalDate, onOpenAIAssistant, taskManagerMemoryReminder, tasks]);

  // --- Kanban Logic ---
  const onDragEnd = useCallback(async (result: DropResult) => {
    if (!result.destination) return;

    const { source, destination, draggableId } = result;

    if (source.droppableId === destination.droppableId && source.index === destination.index) {
      return;
    }

    const newStatus = destination.droppableId as TaskStatus;
    const targetTask = tasks.find((task) => task.id === draggableId);
    if (!targetTask) return;

    const saveResult = await saveTask({
      ...targetTask,
      status: newStatus,
    });
    setTasks(saveResult.tasks);
  }, [tasks]);

  // --- Quadrant Logic ---
  const onQuadrantDragEnd = useCallback(async (result: DropResult) => {
    if (!result.destination) return;

    const { source, destination, draggableId } = result;

    if (source.droppableId === destination.droppableId && source.index === destination.index) {
      return;
    }

    const newQuadrant = destination.droppableId as TaskQuadrant;
    const targetTask = tasks.find((task) => task.id === draggableId);
    if (!targetTask) return;

    const saveResult = await saveTask({
      ...targetTask,
      quadrant: newQuadrant,
    });
    setTasks(saveResult.tasks);
  }, [tasks]);

  // --- Table Logic ---
  const columns = useMemo(() => ([
    {
      title: '标题',
      dataIndex: 'title',
      key: 'title',
      render: (text: string, record: Task) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {record.color && <div style={{ width: 4, height: 16, borderRadius: 2, background: record.color }} />}
            <span 
                style={{ 
                    fontWeight: 500, 
                    cursor: 'pointer', 
                    color: record.status === 'completed' ? 'var(--color-text-tertiary)' : '#10b981',
                    textDecoration: record.status === 'completed' ? 'line-through' : 'none'
                }}
                onClick={() => handleViewDetail(record)}
            >
                {text}
            </span>
        </div>
      )
    },
    {
      title: '时间',
      key: 'time',
      width: 120,
      render: (_: unknown, record: Task) => {
        // Determine the relevant date
        const dateStr = record.startDate || record.planDate;

        if (!dateStr) return <Text type="secondary">-</Text>;
        
        const date = dayjs(dateStr);
        const monthDay = formatMonthDay(date, settings || undefined);
        const timeStr = record.startTime; // Assuming startTime is HH:mm

        if (timeStr) {
            const displayTime = formatTime(timeStr, settings || undefined);
            return (
                <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                    <Text>{monthDay}</Text>
                    <Text type="secondary" style={{ fontSize: 12 }}>{displayTime}</Text>
                </div>
            );
        }

        return <Text>{monthDay}</Text>;
      },
      sorter: (a: Task, b: Task) => {
          const getTimeValue = (t: Task) => {
              const date = t.startDate || t.planDate;
              if (!date) return '9999-12-31T23:59:59'; // No date -> bottom
              const time = t.startTime || '00:00';
              return `${date}T${time}`;
          };
          return getTimeValue(a).localeCompare(getTimeValue(b));
      }
    },
    {
      title: '进度',
      key: 'progress',
      width: 150,
      render: (_: unknown, record: Task) => {
          if (!isProjectTask(record) || !record.progressConfig) return <Text type="secondary">-</Text>;
          
          const metrics = resolveTaskProgressMetrics(record, dayjs().format('YYYY-MM-DD'));
          if (!metrics) return <Text type="secondary">-</Text>;
          const projectStatus = getProjectStatus(record);
          
          return (
              <div style={{ width: 120 }}>
                  <Progress percent={metrics.percent} size="small" showInfo={false} strokeColor={projectStatus === 'completed' ? '#52c41a' : 'var(--color-primary)'} />
                  <div style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>
                      {metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}
                  </div>
              </div>
          );
      }
    },
    {
      title: '场景',
      dataIndex: 'scene',
      key: 'scene',
      width: 120,
      render: (scene: TaskScene) => {
          if (!scene) return <Text type="secondary">-</Text>;
          const info = TASK_SCENES[scene];
          return <Tag color={info?.color}>{info?.emoji} {info?.label}</Tag>;
      }
    },
    {
      title: '优先级',
      dataIndex: 'quadrant',
      key: 'quadrant',
      width: 140,
      render: (quadrant: TaskQuadrant) => {
          if (!quadrant) return <Text type="secondary">-</Text>;
          const info = TASK_QUADRANTS[quadrant];
          return <Tag color={info?.color}>{info?.emoji} {info?.label}</Tag>;
      }
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (_status: TaskStatus, record: Task) => {
          if (isProjectTask(record)) {
            const info = PROJECT_STATUS_META[getProjectStatus(record)];
            return <Tag color={info.color}>{info.label}</Tag>;
          }
          const info = TASK_STATUSES[record.status] || TASK_STATUSES['todo'];
          return <Tag color={info.color}>{info.emoji} {info.label}</Tag>;
      }
    },
    {
      title: '操作',
      key: 'action',
      render: (_: unknown, record: Task) => (
        <Space size="middle">
          <Tooltip title={record.status === 'completed' ? '标记为未完成' : '标记为完成'}>
            <Button 
                type="text" 
                icon={<CheckCircleOutlined style={{ color: record.status === 'completed' ? '#52c41a' : 'var(--color-text-tertiary)' }} />} 
                onClick={async () => {
                    const newStatus: TaskStatus = record.status === 'completed' ? 'todo' : 'completed';
                    if (handleTaskUpdate) {
                        handleTaskUpdate({ ...record, status: newStatus });
                    } else {
                        // Fallback: update DB and reload
                        await saveTask({ ...record, status: newStatus });
                        window.location.reload();
                    }
                }}
            />
          </Tooltip>
          <Tooltip title="编辑">
            <Button type="text" icon={<EditOutlined />} onClick={() => handleEdit(record)} />
          </Tooltip>
          <Popconfirm title="确定删除吗?" onConfirm={() => handleDelete(record)}>
             <Tooltip title="删除">
                <Button type="text" icon={<DeleteOutlined />} danger />
             </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ]), [handleEdit, handleDelete, handleTaskUpdate, tasks, settings]);

  // --- Calendar Logic ---
  const dateCellRender = (value: dayjs.Dayjs) => {
    const dateStr = value.format('YYYY-MM-DD');
    const dayTasks = tasks.filter(task => {
        // Show all tasks, including completed ones, maybe differentiate visually
        if (task.dateMode === 'single') return task.startDate === dateStr;
        if (task.dateMode === 'range') {
            return task.startDate && task.endDate && 
                   (value.isSame(task.startDate, 'day') || value.isSame(task.endDate, 'day') || (value.isAfter(task.startDate) && value.isBefore(task.endDate)));
        }
        return false;
    });

    return (
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {dayTasks.map(item => (
          <li key={item.id} onClick={() => handleViewDetail(item)}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {item.color && <div style={{ width: 4, height: 4, borderRadius: '50%', background: item.color }} />}
                <Badge 
                    status={item.status === 'completed' ? 'success' : 'warning'} 
                    text={
                        <span style={{ 
                            fontSize: 10, 
                            color: item.status === 'completed' ? 'var(--color-text-tertiary)' : 'var(--color-text-main)',
                            textDecoration: item.status === 'completed' ? 'line-through' : 'none'
                        }}>
                            {item.title}
                        </span>
                    }
                />
            </div>
          </li>
        ))}
      </ul>
    );
  };

  // Filter Logic
  // ...
  
  const filterMenu = (
      <div style={{ padding: 12, background: 'var(--color-bg-elevated)', boxShadow: '0 2px 8px var(--color-shadow)', borderRadius: 8, minWidth: 200 }}>
          <div style={{ marginBottom: 12 }}>
              <div style={{ marginBottom: 4, fontWeight: 500 }}>场景分类</div>
              <Select 
                style={{ width: '100%' }} 
                allowClear 
                placeholder="全部"
                value={sceneFilter}
                onChange={setSceneFilter}
              >
                  {Object.entries(TASK_SCENES).map(([key, info]) => (
                      <Option key={key} value={key}>{info.emoji} {info.label}</Option>
                  ))}
              </Select>
          </div>
          <div style={{ marginBottom: 12 }}>
              <div style={{ marginBottom: 4, fontWeight: 500 }}>优先级</div>
              <Select 
                style={{ width: '100%' }} 
                allowClear 
                placeholder="全部"
                value={quadrantFilter}
                onChange={setQuadrantFilter}
              >
                  {Object.entries(TASK_QUADRANTS).map(([key, info]) => (
                      <Option key={key} value={key}>{info.emoji} {info.label}</Option>
                  ))}
              </Select>
          </div>
          <div style={{ marginBottom: 0 }}>
              <div style={{ marginBottom: 4, fontWeight: 500 }}>状态</div>
              <Select 
                style={{ width: '100%' }} 
                allowClear 
                placeholder="全部"
                value={regularStatusFilter}
                onChange={setRegularStatusFilter}
              >
                  {Object.entries(TASK_STATUSES)
                    .filter(([key]) => {
                        // If "Show Active" (showCompleted === false), only show active statuses
                        if (!showCompleted) {
                            return ['todo', 'blocked', 'in_review'].includes(key);
                        }
                        return true;
                    })
                    .map(([key, info]) => (
                      <Option key={key} value={key}>{info.emoji} {info.label}</Option>
                  ))}
              </Select>
          </div>
          <div style={{ marginTop: 12 }}>
              <div style={{ marginBottom: 4, fontWeight: 500 }}>对象类型</div>
              <Select
                style={{ width: '100%' }}
                value={objectTypeFilter}
                onChange={setObjectTypeFilter}
              >
                  <Option value="all">全部对象</Option>
                  <Option value="task">普通任务</Option>
                  <Option value="project">项目</Option>
              </Select>
          </div>
          <div style={{ marginTop: 12 }}>
              <div style={{ marginBottom: 4, fontWeight: 500 }}>项目类型</div>
              <Select
                style={{ width: '100%' }}
                allowClear
                placeholder="全部"
                value={projectKindFilter}
                onChange={setProjectKindFilter}
              >
                  <Option value="stage">{PROJECT_KIND_META.stage.label}</Option>
                  <Option value="continuous">{PROJECT_KIND_META.continuous.label}</Option>
              </Select>
          </div>
          <div style={{ marginTop: 12 }}>
              <div style={{ marginBottom: 4, fontWeight: 500 }}>项目状态</div>
              <Select
                style={{ width: '100%' }}
                allowClear
                placeholder="全部"
                value={projectStatusFilter}
                onChange={setProjectStatusFilter}
              >
                  {Object.entries(PROJECT_STATUS_META).map(([key, info]) => (
                    <Option key={key} value={key}>{info.label}</Option>
                  ))}
              </Select>
          </div>
      </div>
  );

  // Preset colors (Same as Habits)
  const PRESET_COLORS = [
    { color: '#64748b', name: '晨雾灰' },
    { color: '#faad14', name: '朝阳黄' },
    { color: '#10b981', name: '翠叶绿' },
    { color: '#0EA5E9', name: '晴空蓝' },
    { color: '#722ed1', name: '暮光紫' },
    { color: '#374151', name: '深壤黑' },
    { color: '#f5222d', name: '玫瑰红' },
    { color: '#eb2f96', name: '蔷薇粉' },
    { color: '#13c2c2', name: '碧海青' },
    { color: '#fa8c16', name: '落日橙' },
  ];

    return (
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div
        className="task-manager-toolbar"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 24,
          borderBottomWidth: 1,
          borderBottomStyle: 'solid',
          borderBottomColor: 'var(--color-border-light)',
        }}
      >
        <Tabs
            className="task-manager-tabs"
            activeKey={activeTab}
            onChange={(key) => {
              if (isAIAssistantTaskManagerView(key)) {
                setActiveTab(key);
              }
            }}
            items={[
                { key: 'table', label: <span><UnorderedListOutlined />列表视图</span> },
                { key: 'kanban', label: <span><AppstoreOutlined />看板视图</span> },
                { key: 'quadrant', label: <span><DashboardOutlined />四象限</span> },
                { key: 'calendar', label: <span><CalendarOutlined />日历视图</span> },
                { key: 'gantt', label: <span><BarChartOutlined />甘特图</span> },
                { key: 'progress', label: <span><BarChartOutlined />进度视图</span> },
            ]}
            style={{ flex: 1 }}
        />
        
        <Space className="task-manager-filters">
            {/* Toggle Show Completed (Table, Gantt, and Kanban by Scene) */}
            {(activeTab === 'table' || activeTab === 'gantt' || (activeTab === 'kanban' && kanbanGroupBy === 'scene')) && (
                <Radio.Group
                    optionType="button"
                    buttonStyle="solid"
                    value={showCompleted}
                    onChange={(event) => setShowCompleted(event.target.value)}
                    options={[
                        { label: '未完成', value: false },
                        { label: '全部', value: true },
                    ]}
                />
            )}

            {activeTab === 'kanban' && (
                <Segmented
                    shape="round"
                    value={kanbanGroupBy}
                    onChange={(val) => setKanbanGroupBy(val as 'status' | 'scene')}
                    options={[
                        { label: '状态', value: 'status', icon: <CheckCircleOutlined /> },
                        { label: '场景', value: 'scene', icon: <AppstoreOutlined /> },
                    ]}
                />
            )}
            
            <Dropdown popupRender={() => filterMenu} trigger={['click']} placement="bottomRight">
                <Button icon={<FilterOutlined />}>筛选{(sceneFilter || quadrantFilter || regularStatusFilter || objectTypeFilter !== 'all' || projectKindFilter || projectStatusFilter) && <Tag color="blue" style={{ marginLeft: 4 }}>!</Tag>}</Button>
            </Dropdown>

            <Button icon={<DeleteOutlined />} onClick={() => setIsRecycleBinVisible(true)}>回收站</Button>

            <Button
                icon={<RobotOutlined />}
                onClick={() => handleOpenTaskManagerAI('capture')}
                data-testid="task-manager-ai-entry"
            >
                {taskManagerSourceUi.entryButtonLabel}
            </Button>
            <Button
                icon={<RobotOutlined />}
                onClick={() => handleOpenTaskManagerAI('overdue')}
                data-testid="task-manager-ai-overdue-entry"
                disabled={!tasks.some((task) => {
                    if (task.deletedAt || task.status === 'completed') {
                        return false;
                    }
                    const taskDate = task.planDate ?? task.startDate;
                    return Boolean(taskDate && taskDate < dayjs().format('YYYY-MM-DD'));
                })}
            >
                AI 清理逾期
            </Button>
            <Button
                icon={<RobotOutlined />}
                onClick={() => handleOpenTaskManagerAI('study')}
                data-testid="task-manager-ai-study-entry"
                disabled={!filteredTasks.some((task) => !task.deletedAt && task.status !== 'completed' && task.scene === 'study')}
            >
                AI 学习推进
            </Button>

            <Button 
                type="primary" 
                icon={<PlusOutlined />} 
                onClick={handleAdd}
                style={{ borderRadius: 999, height: 40, padding: '0 20px' }}
            >
            新建任务
            </Button>
        </Space>
      </div>
      {taskManagerMemoryReminder ? (
        <Alert
          data-testid="task-manager-pending-memory-reminder"
          type="info"
          showIcon
          style={{ marginBottom: 16, borderRadius: 12 }}
          title={taskManagerMemoryReminder.headline}
          description={(
            <Space orientation="vertical" size={8} style={{ width: '100%' }}>
              <Text type="secondary">
                {taskManagerMemoryReminder.detail}
              </Text>
              {taskManagerMemoryReminder.items.map((item) => (
                <div key={item.id}>
                  <Text strong>{item.title}</Text>
                  <Text type="secondary">{`：${item.summary}`}</Text>
                  {item.sourceLabel ? (
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {item.sourceDate
                          ? `最近线索：${item.sourceLabel} · ${item.sourceDate}`
                          : `最近线索：${item.sourceLabel}`}
                      </Text>
                    </div>
                  ) : null}
                </div>
              ))}
              <div>
                <Button
                  data-testid="task-manager-pending-memory-ai-button"
                  size="small"
                  icon={<RobotOutlined />}
                  onClick={() => handleOpenTaskManagerAI('pending-memory')}
                >
                  带着这些线索去 AI
                </Button>
              </div>
            </Space>
          )}
        />
      ) : null}
      
      <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {activeTab === 'table' && (
            <div style={{ flex: 1, overflow: 'hidden' }}>
                <TaskTable tasks={filteredTasks} columns={columns} onTaskUpdate={handleTaskUpdate} />
            </div>
        )}
        {activeTab === 'kanban' && <TaskKanban tasks={filteredTasks} groupBy={kanbanGroupBy} onEdit={handleEdit} onView={handleViewDetail} onDragEnd={onDragEnd} onTaskUpdate={handleTaskUpdate} onDelete={handleDelete} />}
        {activeTab === 'quadrant' && <TaskQuadrants tasks={filteredTasks} onEdit={handleEdit} onView={handleViewDetail} onDragEnd={onQuadrantDragEnd} onTaskUpdate={handleTaskUpdate} onDelete={handleDelete} />}
        {activeTab === 'calendar' && (
            <Card style={{ height: '100%', overflow: 'hidden' }} styles={{ body: { padding: 0, height: '100%', overflow: 'auto' } }}>
                <Calendar 
                    cellRender={(current, info) => {
                        if (info.type === 'date') return dateCellRender(current);
                        return info.originNode;
                    }}
                    fullscreen={true}
                    headerRender={({ value, type, onChange, onTypeChange }) => {
                        const start = 0;
                        const end = 12;
                        const monthOptions = [];
                        
                        const current = value.clone();
                        const localeData = value.localeData();
                        const months = [];
                        for (let i = 0; i < 12; i++) {
                            current.month(i);
                            months.push(localeData.monthsShort(current));
                        }
                        
                        for (let i = start; i < end; i++) {
                            monthOptions.push(
                                <Select.Option key={i} value={i} className="month-item">
                                    {months[i]}
                                </Select.Option>,
                            );
                        }
                        
                        const year = value.year();
                        const month = value.month();
                        const options = [];
                        for (let i = year - 10; i < year + 10; i += 1) {
                            options.push(
                                <Select.Option key={i} value={i} className="year-item">
                                    {i}
                                </Select.Option>,
                            );
                        }
                        return (
                            <div style={{ padding: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--color-border-light)' }}>
                                <Space>
                                    <Select
                                        size="middle"
                                        popupMatchSelectWidth={false}
                                        className="my-year-select"
                                        value={year}
                                        onChange={newYear => {
                                            const now = value.clone().year(newYear);
                                            onChange(now);
                                        }}
                                    >
                                        {options}
                                    </Select>
                                    <Select
                                        size="middle"
                                        popupMatchSelectWidth={false}
                                        value={month}
                                        onChange={newMonth => {
                                            const now = value.clone().month(newMonth);
                                            onChange(now);
                                        }}
                                    >
                                        {monthOptions}
                                    </Select>
                                </Space>
                                <Space>
                                    <Radio.Group size="middle" value={type} onChange={e => onTypeChange(e.target.value)}>
                                        <Radio.Button value="month">月</Radio.Button>
                                        <Radio.Button value="year">年</Radio.Button>
                                    </Radio.Group>
                                </Space>
                            </div>
                        );
                    }}
                />
            </Card>
        )}
        {activeTab === 'gantt' && (
            <Card style={{ height: '100%', display: 'flex', flexDirection: 'column' }} styles={{ body: { padding: 0, flex: 1, overflow: 'hidden' } }}>
                <TaskGantt tasks={filteredTasks} settings={settings} onView={handleViewDetail} onTaskUpdate={handleTaskUpdate} onDelete={handleDelete} />
            </Card>
        )}
        {activeTab === 'progress' && (
            <TaskProgressView tasks={filteredTasks} progressRecords={progressRecords} onTaskRefresh={fetchTasks} />
        )}
      </div>

      {isTaskEditModalVisible ? (
        <Suspense fallback={dialogFallback}>
          <TaskEditModal
            visible={isTaskEditModalVisible}
            task={editingTask}
            onCancel={() => {
                setIsTaskEditModalVisible(false);
                setEditingTask(null);
            }}
            onSuccess={() => {
                setIsTaskEditModalVisible(false);
                setEditingTask(null);
                fetchTasks();
            }}
          />
        </Suspense>
      ) : null}

      {viewingTask ? (
        isProjectTask(viewingTask) ? (
          <Suspense fallback={dialogFallback}>
            <ProgressTaskInfoModal
              open={!!viewingTask}
              task={viewingTask}
              onClose={() => setViewingTask(null)}
              onEdit={(t) => {
                setViewingTask(null);
                handleEdit(t);
              }}
              onChanged={() => {
                fetchTasks();
              }}
            />
          </Suspense>
        ) : (
          <Suspense fallback={dialogFallback}>
            <TaskInfoModal
              open={!!viewingTask}
              task={viewingTask}
              onClose={() => setViewingTask(null)}
              onEdit={(t) => {
                setViewingTask(null);
                handleEdit(t);
              }}
              onChanged={() => {
                fetchTasks();
              }}
            />
          </Suspense>
        )
      ) : null}

      {isRecycleBinVisible ? (
        <Suspense fallback={dialogFallback}>
          <RecycleBinModal
            visible={isRecycleBinVisible}
            onCancel={() => setIsRecycleBinVisible(false)}
            onSuccess={() => {
                fetchTasks();
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
};

export default TaskManager;
