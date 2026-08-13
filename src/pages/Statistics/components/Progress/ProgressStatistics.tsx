import React, { Suspense, lazy, useMemo, useState } from 'react';
import { Card, Col, Row, Radio, Select, Typography, Space, Button, Statistic, Descriptions, Tag } from 'antd';
import { 
  AreaChart, 
  Area, 
  ResponsiveContainer,
} from 'recharts';
import dayjs from 'dayjs';
import type { Task, ProgressRecord, ProgressUnitType } from '../../../../types';
import { getProjectTasksForStats } from '../../../../services/projectCollections';
import { getProjectKind, getProjectStatus, PROJECT_KIND_META, PROJECT_STATUS_META } from '../../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../../services/taskProgressMetrics';
import { buildProjectProgressSeries } from '../../progressChart';
import { ClockCircleOutlined, CalendarOutlined, AppstoreOutlined, InfoCircleOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons';
import GitHubHeatmap from '../../../../components/Heatmap/GitHubHeatmap';
import { greenhouseModalFloatingPanelClassNames } from '../../../../components/greenhouse-modal';

const ProgressTaskInfoModal = lazy(() => import('../../../../components/ProgressTaskInfoModal'));
const TaskEditModal = lazy(() => import('../../../../components/TaskEditModal'));

const { Title, Text } = Typography;
const { Option } = Select;
const dialogFallback = null;
interface ProgressStatisticsProps {
  tasks: Task[];
  records: ProgressRecord[];
  dateRange: [dayjs.Dayjs, dayjs.Dayjs];
}

const ProgressStatistics: React.FC<ProgressStatisticsProps> = ({ tasks, records, dateRange }) => {
  const [unitFilter, setUnitFilter] = useState<'all' | ProgressUnitType>('all');
  const [selectedTaskId, setSelectedTaskId] = useState<string>('all');
  const [projectKindFilter, setProjectKindFilter] = useState<'all' | 'stage' | 'continuous'>('all');
  const [projectStatusFilter, setProjectStatusFilter] = useState<'all' | 'not_started' | 'in_progress' | 'paused' | 'completed'>('all');
  const [detailTask, setDetailTask] = useState<Task | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);

  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [isEditModalVisible, setIsEditModalVisible] = useState(false);
  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };

  // Heatmap State (End Date)
  const [heatmapEndDate, setHeatmapEndDate] = useState(dayjs());

  // Filter Tasks
  const filteredTasks = useMemo(() => {
    return getProjectTasksForStats(tasks, {
      projectKind: projectKindFilter === 'all' ? null : projectKindFilter,
      projectStatus: projectStatusFilter === 'all' ? null : projectStatusFilter,
    }).filter(t => {
      if (t.dateMode !== 'progress') return false;
      if (t.archived) return false;
      if (unitFilter !== 'all') {
        if (unitFilter === 'minute' && t.progressConfig?.type !== 'time') return false;
        if (unitFilter === 'count' && (t.progressConfig?.type === 'time' || t.progressConfig?.unit === '天')) return false;
        if (unitFilter === 'day' && t.progressConfig?.unit !== '天') return false;
      }
      return true;
    });
  }, [projectKindFilter, projectStatusFilter, tasks, unitFilter]);

  // Selected Task Object
  const currentTask = useMemo(() => {
    if (selectedTaskId === 'all') return null;
    return tasks.find(t => t.id === selectedTaskId) || null;
  }, [selectedTaskId, tasks]);
  const currentStatsDate = dateRange[1].format('YYYY-MM-DD');
  const currentTaskProgress = useMemo(
    () => currentTask ? resolveTaskProgressMetrics(currentTask, currentStatsDate) : null,
    [currentStatsDate, currentTask],
  );

  // Filter Records
  const filteredRecords = useMemo(() => {
    return records.filter(r => {
      if (r.deletedAt) return false;
      if (selectedTaskId !== 'all' && r.taskId !== selectedTaskId) return false;
      if (unitFilter !== 'all' && r.unitType !== unitFilter) return false;
      return true;
    });
  }, [records, selectedTaskId, unitFilter]);

  // Aggregate Stats
  const stats = useMemo(() => {
    let totalCount = 0;
    let totalMinutes = 0;
    let totalDays = 0;
    
    // Logic for single task selection
    if (currentTask) {
        // If specific task is selected
        const taskRecords = filteredRecords; // Already filtered by taskId
        const isDayProgress = currentTaskProgress?.isDayProgress ?? false;
        const isTimeType = currentTaskProgress?.isTime ?? false;
        
        // Count: 
        // If task is 'count' type, sum deltas.
        // If task is 'time'/'day' type, count number of records (sessions/frequency).
        const isCountType = !isTimeType && !isDayProgress;
        
        if (isCountType) {
            totalCount = currentTaskProgress?.currentBase || 0;
        } else {
            // For time/day tasks, show frequency as "Count"
            totalCount = taskRecords.length;
        }

        // Minutes:
        // Show the current task total for time-based projects.
        totalMinutes = isTimeType && !isDayProgress
          ? currentTaskProgress?.currentBase || 0
          : taskRecords.reduce((sum, r) => sum + (r.unitType === 'minute' ? r.delta : 0), 0);

        // Days:
        if (isDayProgress) {
          totalDays = currentTaskProgress?.currentBase || 0;
        } else {
          const uniqueDates = new Set(taskRecords.map(r => r.date));
          totalDays = uniqueDates.size;
        }

    } else {
        // Global Aggregate (as before)
        filteredRecords.forEach(r => {
          if (r.date >= dateRange[0].format('YYYY-MM-DD') && r.date <= dateRange[1].format('YYYY-MM-DD')) {
            if (r.unitType === 'count') totalCount += r.delta;
            if (r.unitType === 'minute') totalMinutes += r.delta;
            if (r.unitType === 'day') totalDays += r.delta;
          }
        });
    }

    return { totalCount, totalMinutes, totalDays };
  }, [filteredRecords, currentTask, currentTaskProgress, dateRange]);

  // Heatmap Data (Dynamic Range based on heatmapEndDate)
  const heatmapRange = useMemo(() => {
      const end = heatmapEndDate;
      const start = end.subtract(6, 'month');
      return { start, end };
  }, [heatmapEndDate]);

  const currentTaskDaysText = useMemo(() => {
    if (!currentTask) return '';
    const start = currentTask.startDate || currentTask.planDate;
    const end = currentTask.endDate;
    if (!start || !end) return '';
    const diff = dayjs(end).diff(dayjs(start), 'day') + 1;
    const safe = Math.max(1, diff);
    return `${safe}天`;
  }, [currentTask]);

  const heatmapData = useMemo(() => {
    const { start, end } = heatmapRange;
    
    const daysMap: Record<string, number> = {};
    let maxVal = 0;

    // Use filteredRecords for the heatmap too
    filteredRecords.forEach(r => {
      const rDate = dayjs(r.date);
      if (rDate.isAfter(start.subtract(1, 'day')) && rDate.isBefore(end.add(1, 'day'))) {
          const dateStr = r.date;
          let val = r.delta;
          if (r.unitType === 'minute') val = Math.round(r.delta / 10); 
          
          daysMap[dateStr] = (daysMap[dateStr] || 0) + val;
          maxVal = Math.max(maxVal, daysMap[dateStr]);
      }
    });

    const days = [];
    let curr = start.clone();
    while (curr.isBefore(end) || curr.isSame(end, 'day')) {
      const dateStr = curr.format('YYYY-MM-DD');
      const val = daysMap[dateStr] || 0;
      let level = 0;
      if (val > 0) {
          if (maxVal <= 4) level = Math.min(4, val); 
          else level = Math.ceil((val / maxVal) * 4);
      }
      
      days.push({
        date: dateStr,
        value: daysMap[dateStr] || 0,
        level
      });
      curr = curr.add(1, 'day');
    }
    return days;
  }, [filteredRecords, heatmapRange]);

  // Sparkline Data for Cards
  const getTaskSparkline = (taskId: string) => {
    const taskRecords = records.filter(r => r.taskId === taskId && !r.deletedAt);
    const sparkStart = dayjs().subtract(29, 'day');
    const sparkEnd = dayjs();
    
    const dates = [];
    let curr = sparkStart.clone();
    while (curr.isBefore(sparkEnd) || curr.isSame(sparkEnd, 'day')) {
      dates.push(curr.format('YYYY-MM-DD'));
      curr = curr.add(1, 'day');
    }

    return buildProjectProgressSeries({
      datesInView: dates,
      tasks: tasks.filter(t => t.id === taskId),
      records: taskRecords,
      unitType: tasks.find(t => t.id === taskId)?.progressConfig?.type === 'time' ? 'minute' : (tasks.find(t => t.id === taskId)?.progressConfig?.unit === '天' ? 'day' : 'count')
    });
  };

  const cardStyle = {
    borderRadius: 16,
    boxShadow: '0 4px 15px var(--color-shadow)',
    border: 'none',
    height: '100%',
    background: 'var(--color-bg-container)'
  };

  // Determine Label for "Count" Card
  const countLabel = useMemo(() => {
      if (currentTask) {
          if (currentTask.progressConfig?.type === 'time') return '累计次数 (频率)';
          return '累计数量';
      }
      return '累计次数';
  }, [currentTask]);

  const handleEditTask = (task: Task) => {
    setDetailTask(null);
    setIsDetailModalOpen(false);
    setEditingTask(task);
    setIsEditModalVisible(true);
  };

  return (
    <div>
      {/* Filters */}
      <div style={{ marginBottom: 24, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Space>
           <Radio.Group 
              value={unitFilter} 
              onChange={e => {
                setUnitFilter(e.target.value);
                setSelectedTaskId('all'); 
              }}
              buttonStyle="solid"
            >
              <Radio.Button value="all">全部</Radio.Button>
              <Radio.Button value="count">次数</Radio.Button>
              <Radio.Button value="minute">时长</Radio.Button>
              <Radio.Button value="day">天数</Radio.Button>
           </Radio.Group>
           
           <Select 
              value={selectedTaskId} 
              onChange={setSelectedTaskId} 
              style={{ width: 200 }}
              placeholder="选择任务"
              classNames={selectClassNames}
            >
              <Option value="all">所有任务</Option>
              {filteredTasks.map(t => (
                <Option key={t.id} value={t.id}>{t.title}</Option>
              ))}
           </Select>

           <Select
              value={projectKindFilter}
              onChange={(value) => {
                setProjectKindFilter(value);
                setSelectedTaskId('all');
              }}
              style={{ width: 160 }}
              classNames={selectClassNames}
            >
              <Option value="all">全部项目类型</Option>
              <Option value="stage">{PROJECT_KIND_META.stage.label}</Option>
              <Option value="continuous">{PROJECT_KIND_META.continuous.label}</Option>
           </Select>

           <Select
              value={projectStatusFilter}
              onChange={(value) => {
                setProjectStatusFilter(value);
                setSelectedTaskId('all');
              }}
              style={{ width: 160 }}
              classNames={selectClassNames}
            >
              <Option value="all">全部项目状态</Option>
              {Object.entries(PROJECT_STATUS_META).map(([key, info]) => (
                <Option key={key} value={key}>{info.label}</Option>
              ))}
           </Select>
        </Space>
      </div>

      {/* Top Section: KPI + Heatmap */}
      <Row gutter={[24, 24]}>
        <Col span={24} lg={6}>
           <div style={{ display: 'flex', flexDirection: 'column', gap: 24, height: '100%' }}>
             <Card style={{ ...cardStyle, height: 'auto', flex: 1 }} styles={{ body: { padding: 20, display: 'flex', alignItems: 'center' } }}>
                <Space size={16}>
                  <div style={{ padding: 12, background: 'rgba(16, 185, 129, 0.1)', borderRadius: 12 }}>
                    <AppstoreOutlined style={{ fontSize: 24, color: '#10B981' }} />
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-secondary)', fontSize: 12 }}>{countLabel}</div>
                    <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-main)' }}>{stats.totalCount}</div>
                  </div>
                </Space>
             </Card>
             <Card style={{ ...cardStyle, height: 'auto', flex: 1 }} styles={{ body: { padding: 20, display: 'flex', alignItems: 'center' } }}>
                <Space size={16}>
                  <div style={{ padding: 12, background: 'rgba(59, 130, 246, 0.1)', borderRadius: 12 }}>
                    <ClockCircleOutlined style={{ fontSize: 24, color: '#3B82F6' }} />
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-secondary)', fontSize: 12 }}>累计时长(分)</div>
                    <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-main)' }}>{stats.totalMinutes}</div>
                  </div>
                </Space>
             </Card>
             <Card style={{ ...cardStyle, height: 'auto', flex: 1 }} styles={{ body: { padding: 20, display: 'flex', alignItems: 'center' } }}>
                <Space size={16}>
                  <div style={{ padding: 12, background: 'rgba(245, 158, 11, 0.1)', borderRadius: 12 }}>
                    <CalendarOutlined style={{ fontSize: 24, color: '#F59E0B' }} />
                  </div>
                  <div>
                    <div style={{ color: 'var(--color-text-secondary)', fontSize: 12 }}>累计天数</div>
                    <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-main)' }}>{stats.totalDays}</div>
                  </div>
                </Space>
             </Card>
           </div>
        </Col>

        <Col span={24} lg={18}>
            {/* Heatmap Card with Integrated Task Details */}
          <Card 
            title={
                <div style={{ height: 44, display: 'flex', alignItems: 'center', overflow: 'hidden' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', width: '100%' }}>
                        <div style={{ minWidth: 0, overflow: 'hidden', display: 'flex', alignItems: 'center' }}>
                            {currentTask ? (
                                <Space size={10} style={{ minWidth: 0, overflow: 'hidden' }}>
                                    <span style={{ fontSize: 18, fontWeight: 700, color: currentTask.color, maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block', verticalAlign: 'middle' }}>
                                        {currentTask.title}
                                    </span>
                                    <Tag color={currentTask.color} style={{ flexShrink: 0 }}>
                                        {currentTask.progressConfig?.type === 'time' ? '时长型' : '计数型'}
                                    </Tag>
                                    <span style={{ fontSize: 13, color: 'var(--color-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        总目标: {currentTask.progressConfig?.total} {currentTask.progressConfig?.unit}
                                    </span>
                                    {(() => {
                                      const start = currentTask.startDate || currentTask.planDate;
                                      const end = currentTask.endDate;
                                      if (!start) return null;
                                      return (
                                        <span style={{ fontSize: 13, color: 'var(--color-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                          日期范围: {start}{end ? ` ~ ${end}` : ''}{end ? `（共${currentTaskDaysText}）` : ''}
                                        </span>
                                      );
                                    })()}
                                </Space>
                            ) : (
                                <span style={{ fontSize: 16, fontWeight: 600, whiteSpace: 'nowrap' }}>贡献热力图 (最近半年)</span>
                            )}
                        </div>

                        <div style={{ justifySelf: 'end' }}>
                            <Space size={8} style={{ whiteSpace: 'nowrap' }}>
                                <Button
                                    icon={<LeftOutlined />}
                                    size="small"
                                    onClick={() => setHeatmapEndDate(d => d.subtract(6, 'month'))}
                                    style={{ width: 32, height: 32, padding: 0 }}
                                />
                                <span
                                    style={{
                                        fontSize: 12,
                                        color: 'var(--color-text-secondary)',
                                        display: 'inline-block',
                                        width: 140,
                                        textAlign: 'center',
                                        whiteSpace: 'nowrap',
                                        fontVariantNumeric: 'tabular-nums',
                                    }}
                                >
                                    {heatmapRange.start.format('YYYY/MM')} - {heatmapRange.end.format('YYYY/MM')}
                                </span>
                                <Button
                                    icon={<RightOutlined />}
                                    size="small"
                                    disabled={heatmapEndDate.isAfter(dayjs().subtract(1, 'day'))}
                                    onClick={() => setHeatmapEndDate(d => d.add(6, 'month'))}
                                    style={{ width: 32, height: 32, padding: 0 }}
                                />
                            </Space>
                        </div>
                    </div>
                </div>
            } 
            style={cardStyle} 
            styles={{ body: { padding: 24, overflowX: 'auto' } }}
          >
            <GitHubHeatmap 
                data={heatmapData} 
                startDate={heatmapRange.start.format('YYYY-MM-DD')} 
                endDate={heatmapRange.end.format('YYYY-MM-DD')} 
            />
          </Card>
        </Col>
      </Row>

      {/* Task Matrix */}
      <div style={{ marginTop: 32 }}>
        <Title level={4}>任务矩阵</Title>
        <Row gutter={[16, 16]}>
          {filteredTasks.map(task => {
            const taskSparkline = getTaskSparkline(task.id);
            const progress = resolveTaskProgressMetrics(task, dateRange[1].format('YYYY-MM-DD'));
            if (!progress) {
              return null;
            }
            const currentProjectStatus = getProjectStatus(task, dateRange[1].format('YYYY-MM-DD'));

            return (
              <Col key={task.id} xs={24} sm={12} md={8} lg={6}>
                <Card 
                  hoverable 
                  style={{ ...cardStyle, border: selectedTaskId === task.id ? '2px solid var(--color-primary)' : 'none' }}
                  onClick={() => setSelectedTaskId(task.id === selectedTaskId ? 'all' : task.id)}
                  styles={{ body: { padding: 16 } }}
                >
                  <div style={{ marginBottom: 12, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 12, alignItems: 'start' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                        <div
                          style={{ minWidth: 0, flex: 1, cursor: 'pointer' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailTask(task);
                            setIsDetailModalOpen(true);
                          }}
                        >
                          <Text strong ellipsis style={{ color: 'var(--color-primary)' }}>
                            {task.title}
                          </Text>
                        </div>
                        <Button
                          type="text"
                          size="small"
                          icon={<InfoCircleOutlined />}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailTask(task);
                            setIsDetailModalOpen(true);
                          }}
                        />
                      </div>

                      <Space size={[6, 6]} wrap style={{ marginTop: 8 }}>
                        <Tag color="geekblue">{PROJECT_KIND_META[getProjectKind(task)].label}</Tag>
                        <Tag color={PROJECT_STATUS_META[currentProjectStatus].color}>
                          {PROJECT_STATUS_META[currentProjectStatus].label}
                        </Tag>
                      </Space>
                    </div>

                    <Text
                      type="secondary"
                      style={{ fontSize: 12, whiteSpace: 'nowrap', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                    >
                      {progress.currentDisplay} {progress.unit}
                    </Text>
                  </div>
                  
                  {/* Progress Bar */}
                  <div style={{ height: 4, background: 'var(--color-bg-layout)', borderRadius: 2, marginBottom: 12, overflow: 'hidden' }}>
                    <div style={{ width: `${progress.percent}%`, background: task.color || 'var(--color-primary)', height: '100%' }} />
                  </div>

                  {/* Sparkline */}
                  <div style={{ height: 40 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={taskSparkline}>
                        <defs>
                          <linearGradient id={`grad-${task.id}`} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={task.color || 'var(--color-primary)'} stopOpacity={0.3}/>
                            <stop offset="95%" stopColor={task.color || 'var(--color-primary)'} stopOpacity={0}/>
                          </linearGradient>
                        </defs>
                        <Area 
                          type="monotone" 
                          dataKey="value" 
                          stroke={task.color || 'var(--color-primary)'} 
                          fill={`url(#grad-${task.id})`} 
                          strokeWidth={2} 
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              </Col>
            );
          })}
        </Row>
      </div>

      {detailTask && isDetailModalOpen ? (
        <Suspense fallback={dialogFallback}>
          <ProgressTaskInfoModal
            open={isDetailModalOpen}
            task={detailTask}
            onClose={() => {
              setIsDetailModalOpen(false);
              setDetailTask(null);
            }}
            onEdit={handleEditTask}
            onChanged={() => undefined}
          />
        </Suspense>
      ) : null}

      {isEditModalVisible ? (
        <Suspense fallback={dialogFallback}>
          <TaskEditModal
            visible={isEditModalVisible}
            task={editingTask}
            onCancel={() => {
              setIsEditModalVisible(false);
              setEditingTask(null);
            }}
            onSuccess={() => {
              setIsEditModalVisible(false);
              setEditingTask(null);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
};

export default ProgressStatistics;
