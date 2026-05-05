import React from 'react';
import { Typography, Row, Col, Tag, Card, Divider } from 'antd';
import { 
  CalendarOutlined, 
  CheckCircleOutlined, 
  FireOutlined, 
  ClockCircleOutlined, 
  SmileOutlined,
  BarChartOutlined,
  CoffeeOutlined
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { PieChart, Pie, Cell, Tooltip, Legend, LineChart, Line, XAxis, YAxis, CartesianGrid, ReferenceLine, ResponsiveContainer } from 'recharts';
import { getDailyProjectCollections } from '../services/projectCollections';
import { getProjectDateSummary, getProjectStatus, isProjectTask } from '../services/projectRules';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import { formatDuration, formatTimeRange } from '../utils/timeUtils';
import { useDailyQuote } from '../hooks/useAphorism';
import LegendPieChart from './LegendPieChart';
import type { Task, Habit, HabitRecord, FocusLog, SleepRecord, DietRecord, DailyWater, DailySummarySections } from '../types';
import type { ThemeMode } from '../context/ThemeContext';
import MarkdownEditor from './MarkdownEditor';
import appIconUrl from '../assets/logo.ico';
import { QUALITY_OPTIONS, SLEEP_TAGS } from './Sleep/constants';
import { findActiveHabitRecord, isActiveFocusLog, isActiveHabit } from '../utils/syncFilters';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';

const { Title, Text } = Typography;

interface DailySummaryExportProps {
  date: string;
  stats: {
    focus: string; // "XXh YYm"
    words: number;
    completion: string; // "XX%"
    tomorrow: number;
  };
  focusLogs: FocusLog[];
  tasks: Task[];
  habits: Habit[];
  habitRecords: HabitRecord[];
  journal: string;
  tomorrowTasks: Task[];
  theme?: ThemeMode;
  username?: string;
  sleep?: SleepRecord;
  dietRecords?: DietRecord[];
  waterRecord?: DailyWater;
  sectionVisibility?: DailySummarySections;
}

// Color palettes for charts
const CHART_COLORS = {
  light: ['#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#6366F1', '#84CC16', '#F97316'],
  dark: ['#38BDF8', '#34D399', '#FBBF24', '#A78BFA', '#F472B6', '#818CF8', '#A3E635', '#FB923C']
};

const DailySummaryExport: React.FC<DailySummaryExportProps> = ({
  date,
  stats,
  focusLogs,
  tasks,
  habits,
  habitRecords,
  journal,
  tomorrowTasks,
  theme = 'emerald',
  username = '用户',
  sleep,
  dietRecords,
  waterRecord,
  sectionVisibility,
}) => {
  const isDarkMode = ['soil', 'sunset', 'mist'].includes(theme); // Simplistic check, ideally pass isDarkMode
  const chartColors = isDarkMode ? CHART_COLORS.dark : CHART_COLORS.light;
  const quote = useDailyQuote();
  const activeFocusLogs = React.useMemo(() => focusLogs.filter(isActiveFocusLog), [focusLogs]);
  const activeHabits = React.useMemo(() => habits.filter(isActiveHabit), [habits]);
  const activeHabitRecords = React.useMemo(
    () => habitRecords.filter((record) => !record.deletedAt),
    [habitRecords],
  );
  const visibleSections = {
    ...DEFAULT_DAILY_SUMMARY_SECTIONS,
    ...sectionVisibility,
  };
  const hasLeftColumn = visibleSections.sleep || visibleSections.focus || visibleSections.habits;
  const hasRightColumn =
    visibleSections.diet ||
    visibleSections.journal ||
    visibleSections.tasks ||
    visibleSections.tomorrowTasks ||
    visibleSections.projectProgress;
  const hasDualColumns = hasLeftColumn && hasRightColumn;

  // Process Focus Data for Timeline Chart
  const timelineData = React.useMemo(() => {
      const data = Array(24).fill(0).map((_, i) => ({ hour: i, value: 0 }));
      activeFocusLogs.forEach(log => {
          const [sh, sm] = log.startTime.split(':').map(Number);
          const [eh, em] = log.endTime.split(':').map(Number);
          const start = sh * 60 + sm;
          let end = eh * 60 + em;
          if (end < start) end += 24 * 60; // Handle cross-day

          // Simple bucket distribution
          for (let i = 0; i < 24; i++) {
              const hourStart = i * 60;
              const hourEnd = (i + 1) * 60;
              
              // Intersection logic
              const overlapStart = Math.max(start, hourStart);
              const overlapEnd = Math.min(end, hourEnd);
              
              if (overlapEnd > overlapStart) {
                  data[i].value += (overlapEnd - overlapStart);
              }
          }
      });
      return data;
  }, [activeFocusLogs]);

  // Process Focus Data for Pie Chart
  const pieData = React.useMemo(() => {
    const map = new Map<string, number>();
    activeFocusLogs.forEach(log => {
      const tag = log.tag || '无标签';
      map.set(tag, (map.get(tag) || 0) + log.duration);
    });
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [activeFocusLogs]);

  const regularTasks = tasks.filter((task) => !isProjectTask(task));
  const progressTasks = getDailyProjectCollections(tasks, date);

  // Styles using CSS variables
  const containerStyle: React.CSSProperties = {
    width: '800px',
    backgroundColor: 'var(--color-bg-container)',
    color: 'var(--color-text-main)',
    padding: '40px',
    boxSizing: 'border-box',
    fontFamily: 'var(--font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif)',
    position: 'relative',
    overflow: 'hidden', // Ensure rounded corners work if applied
  };

  const cardStyle: React.CSSProperties = {
    backgroundColor: 'var(--color-bg-layout)', // Slightly different from container
    borderRadius: '12px',
    padding: '16px',
    marginBottom: '16px',
    border: '1px solid var(--color-border-light)',
    breakInside: 'avoid', // Avoid breaking inside in print/export if supported
  };

  const sectionHeaderStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginBottom: '12px',
    color: 'var(--color-text-main)',
    fontWeight: 600,
    fontSize: '16px',
    borderBottom: '2px solid var(--color-border)',
    paddingBottom: '8px',
  };

  const statValueStyle: React.CSSProperties = {
    fontSize: '24px',
    fontWeight: 700,
    color: 'var(--color-primary)',
    lineHeight: 1.2,
  };

  const statLabelStyle: React.CSSProperties = {
    fontSize: '12px',
    color: 'var(--color-text-secondary)',
  };

  const formatDurationText = (minutes: number) => {
    const d = formatDuration(minutes);
    return d.unit === 'h' ? `${d.value}h` : `${d.value}min`;
  };

  return (
    <div id="daily-summary-export" style={containerStyle} data-theme={theme}>
      {/* Decorative Top Bar */}
      <div style={{ 
        position: 'absolute', top: 0, left: 0, right: 0, height: '6px', 
        background: 'linear-gradient(90deg, var(--color-primary), var(--color-window-btn))' 
      }} />

      {/* Header */}
      <div style={{ marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <Title level={2} style={{ margin: 0, color: 'var(--color-text-main)', fontSize: '32px' }}>每日总结</Title>
           <Text style={{ 
             fontSize: '14px', 
             fontStyle: 'italic', 
             color: 'var(--color-text-tertiary)',
             fontFamily: '"Georgia", serif',
             display: 'block',
             marginTop: '8px',
             maxWidth: '400px'
           }}>
             “{quote}”
           </Text>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ color: 'var(--color-text-secondary)', fontSize: '16px' }}>
            <div>{dayjs(date).format('YYYY年MM月')}</div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'flex-end' }}>
                <span style={{ fontSize: '48px', fontWeight: 700, color: 'var(--color-primary)', marginRight: '8px', lineHeight: 1 }}>
                    {dayjs(date).format('DD')}
                </span>
                <span style={{ fontSize: '18px', fontWeight: 500 }}>
                    日 {dayjs(date).format('dddd')}
                </span>
            </div>
          </div>
        </div>
      </div>

      <Divider style={{ margin: '0 0 24px 0', borderColor: 'var(--color-border)' }} />

      {/* Key Stats Row */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '16px', marginBottom: '24px' }}>
        <div style={cardStyle}>
          <div style={statLabelStyle}>专注时长</div>
          <div style={statValueStyle}>{stats.focus}</div>
        </div>
        <div style={cardStyle}>
          <div style={statLabelStyle}>任务完成</div>
          <div style={statValueStyle}>{stats.completion}</div>
        </div>
        <div style={cardStyle}>
          <div style={statLabelStyle}>明日待办</div>
          <div style={statValueStyle}>{stats.tomorrow}</div>
        </div>
        <div style={cardStyle}>
          <div style={statLabelStyle}>记录字数</div>
          <div style={statValueStyle}>{stats.words}</div>
        </div>
      </div>

      <Row gutter={24}>
        {/* Left Column: Focus & Habits */}
        {hasLeftColumn && <Col span={hasDualColumns ? 10 : 24} data-testid="daily-summary-export-column">
          
          {/* Sleep Section */}
          {visibleSections.sleep && <div style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <span style={{ fontSize: '16px' }}>😴</span>
              昨日睡眠
            </div>
            {sleep ? (
              <div>
                <div style={{ display: 'flex', alignItems: 'flex-end', marginBottom: '8px' }}>
                  <span style={{ fontSize: '24px', fontWeight: 700, color: 'var(--color-primary)', marginRight: '8px' }}>
                    {formatDurationText(sleep.duration)}
                  </span>
                  <span style={{ fontSize: '14px', color: 'var(--color-text-secondary)', marginBottom: '4px' }}>
                    {QUALITY_OPTIONS.find(q => q.value === sleep.quality)?.label || '未知'}
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginBottom: '8px' }}>
                  {sleep.bedTime} - {sleep.wakeTime}
                </div>
                {sleep.tags && sleep.tags.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                    {sleep.tags.map(tag => {
                      const tagDef = SLEEP_TAGS.find(t => t.value === tag);
                      return (
                        <Tag key={tag} style={{ margin: 0, fontSize: '10px' }}>
                          {tagDef ? tagDef.label : tag}
                        </Tag>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <Text type="secondary" style={{ fontSize: '13px' }}>未记录</Text>
            )}
          </div>}

          {/* Focus Distribution Chart */}
          {visibleSections.focus && <div style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <BarChartOutlined style={{ color: 'var(--color-primary)' }} />
              专注分布
            </div>
            {pieData.length > 0 ? (
              <div style={{ minHeight: '300px', position: 'relative' }}>
                <LegendPieChart 
                    data={pieData}
                    colors={chartColors}
                    innerRadius="56%"
                    outerRadius="80%"
                    height={260}
                    legendCols={2}
                    minChartHeight={190}
                    isAnimationActive={false}
                />
              </div>
            ) : (
              <div style={{ textAlign: 'center', color: 'var(--color-text-tertiary)', padding: '30px 0' }}>暂无数据</div>
            )}
          </div>}

          {/* Timeline Chart */}
          {visibleSections.focus && <div style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <ClockCircleOutlined style={{ color: 'var(--color-primary)' }} />
              时段分布
            </div>
            <div style={{ height: '160px', width: '100%' }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={timelineData} margin={{ top: 12, right: 12, left: -8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
                  <ReferenceLine y={45} stroke="var(--color-border)" strokeDasharray="3 3" />
                  <XAxis 
                    dataKey="hour" 
                    tick={{ fontSize: 10, fill: 'var(--color-text-tertiary)' }} 
                    interval={3}
                    tickFormatter={(val) => `${val}`}
                    axisLine={{ stroke: 'var(--color-border)' }}
                    tickLine={false}
                  />
                  <YAxis 
                      tick={{ fontSize: 10, fill: 'var(--color-text-tertiary)' }}
                      axisLine={false}
                      tickLine={false}
                      width={30}
                      domain={[0, 60]}
                      ticks={[0, 15, 30, 45, 60]}
                  />
                  <Tooltip
                    cursor={{ stroke: 'var(--color-primary)', strokeWidth: 1 }}
                    contentStyle={{ 
                      backgroundColor: 'var(--color-bg-elevated)', 
                      borderColor: 'var(--color-border)',
                      color: 'var(--color-text-main)',
                      borderRadius: '8px',
                      fontSize: '12px',
                      padding: '8px'
                    }}
                    formatter={(val) => {
                      const n = typeof val === 'number' ? val : Number(val ?? 0);
                      const safe = Number.isFinite(n) ? n : 0;
                      return [`${safe.toFixed(0)}min`, '专注'];
                    }}
                    labelFormatter={(label) => `${label}:00 - ${label + 1}:00`}
                  />
                  <Line 
                      type="monotone" 
                      dataKey="value" 
                      stroke="var(--color-primary)" 
                      strokeWidth={2} 
                      dot={false}
                      activeDot={{ r: 4 }}
                      isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>}

          {/* Focus Timeline (Simplified List) */}
          {visibleSections.focus && <div style={cardStyle}>
             <div style={sectionHeaderStyle}>
              <ClockCircleOutlined style={{ color: 'var(--color-primary)' }} />
              专注记录
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {activeFocusLogs.length > 0 ? (
                activeFocusLogs.slice(0, 8).map((item, index) => (
                  <div key={index} style={{ 
                    display: 'flex', 
                    justifyContent: 'space-between', 
                    alignItems: 'center',
                    padding: '8px 12px',
                    backgroundColor: 'var(--color-bg-container)', // Contrast with card bg
                    borderRadius: '6px',
                    fontSize: '13px'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ 
                        width: '6px', height: '6px', borderRadius: '50%', 
                        backgroundColor: chartColors[index % chartColors.length] 
                      }} />
                      <span style={{ color: 'var(--color-text-main)', fontWeight: 500 }}>{item.tag}</span>
                    </div>
                    <div style={{ color: 'var(--color-text-secondary)' }}>
                      {formatTimeRange(item.startTime, item.endTime)}
                      <span style={{ marginLeft: '8px', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                        {formatDurationText(item.duration)}
                      </span>
                    </div>
                  </div>
                ))
              ) : (
                <Text type="secondary" style={{ fontSize: '13px', textAlign: 'center', display: 'block' }}>暂无记录</Text>
              )}
              {activeFocusLogs.length > 8 && (
                <div style={{ textAlign: 'center', fontSize: '12px', color: 'var(--color-text-tertiary)' }}>
                  ... 还有 {activeFocusLogs.length - 8} 条记录
                </div>
              )}
            </div>
          </div>}

          {/* Habits */}
          {visibleSections.habits && <div style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <FireOutlined style={{ color: 'var(--color-primary)' }} />
              习惯打卡
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {activeHabits.map(habit => {
                 const record = findActiveHabitRecord(activeHabitRecords, habit.id, date);
                 const current = record?.value || 0;
                 const isCompleted = record?.completed || false;

                 // Check if due (Simplified logic same as original)
                 const isDue = (() => {
                      const { type, days, interval } = habit.frequency;
                      const d = dayjs(date);
                      if (type === 'daily') return true;
                      if (type === 'weekly') return days?.includes(d.day());
                      if (type === 'monthly') return days?.includes(d.date());
                      if (type === 'custom' && interval) {
                          const created = dayjs(habit.createdAt);
                          const diff = d.diff(created, 'day');
                          return diff % interval === 0;
                      }
                      return false;
                  })();

                 if (!isDue) return null;

                 return (
                   <div key={habit.id} style={{ 
                     padding: '8px 12px', 
                     backgroundColor: isCompleted ? 'rgba(16, 185, 129, 0.1)' : 'var(--color-bg-container)',
                     borderRadius: '6px',
                     borderLeft: `3px solid ${habit.color || 'var(--color-primary)'}`,
                     display: 'flex',
                     justifyContent: 'space-between',
                     alignItems: 'center'
                   }}>
                     <span style={{ 
                       fontWeight: 500, 
                       color: isCompleted ? 'var(--color-text-tertiary)' : 'var(--color-text-main)',
                       textDecoration: isCompleted ? 'line-through' : 'none',
                       fontSize: '13px'
                     }}>
                       {habit.title}
                     </span>
                     {isCompleted && <CheckCircleOutlined style={{ color: '#10B981' }} />}
                   </div>
                 );
              })}
              {habits.length === 0 && <Text type="secondary" style={{ fontSize: '13px' }}>暂无习惯</Text>}
            </div>
          </div>}
        </Col>}

        {/* Right Column: Journal & Tasks */}
        {hasRightColumn && <Col span={hasDualColumns ? 14 : 24} data-testid="daily-summary-export-column">
          
          {/* Diet Section - Moved Here */}
          {visibleSections.diet && <div style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <CoffeeOutlined style={{ color: 'var(--color-primary)' }} />
              今日饮食
            </div>
            {/* Water */}
            <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>饮水摄入</span>
                <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--color-text-main)' }}>
                    {waterRecord ? `${waterRecord.amount} / ${waterRecord.goal} ml` : '未记录'}
                </span>
            </div>
            {/* Meals Timeline */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(dietRecords || [])
                    .filter(r => r.date === date)
                    .sort((a, b) => a.time.localeCompare(b.time))
                    .map(meal => (
                    <div key={meal.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '13px' }}>
                        <span style={{ color: 'var(--color-text-tertiary)', minWidth: 40 }}>{meal.time}</span>
                        <Tag style={{ margin: 0 }}>
                            {{ breakfast: '早', lunch: '午', dinner: '晚', snack: '零' }[meal.type] || '餐'}
                        </Tag>
                        <span style={{ color: 'var(--color-text-main)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {meal.name}
                        </span>
                    </div>
                ))}
                {(!dietRecords || dietRecords.filter(r => r.date === date).length === 0) && (
                    <Text type="secondary" style={{ fontSize: '13px' }}>今日无饮食记录</Text>
                )}
            </div>
          </div>}

          {/* Journal */}
          {visibleSections.journal && <div style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <SmileOutlined style={{ color: 'var(--color-primary)' }} />
              今日记录
            </div>
            <div style={{ 
              backgroundColor: 'var(--color-bg-container)', 
              padding: '16px', 
              borderRadius: '8px',
              minHeight: '120px',
              fontSize: '14px',
              color: 'var(--color-text-main)'
            }}>
              {journal ? (
                <div className="markdown-body" style={{ background: 'transparent' }}>
                    <MarkdownEditor 
                        value={journal} 
                        onChange={() => {}} 
                        readOnly={true}
                        hideToolbar={true}
                        height="auto"
                    />
                </div>
              ) : (
                <div style={{ textAlign: 'center', color: 'var(--color-text-tertiary)', paddingTop: '40px' }}>
                  今日未写日记
                </div>
              )}
            </div>
          </div>}

          {/* Completed Tasks */}
          {visibleSections.tasks && <div style={cardStyle}>
             <div style={sectionHeaderStyle}>
              <CheckCircleOutlined style={{ color: 'var(--color-primary)' }} />
              完成任务
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {regularTasks.filter(t => t.status === 'completed').length > 0 ? (
                regularTasks.filter(t => t.status === 'completed').map(task => (
                  <div key={task.id} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <CheckCircleOutlined style={{ color: '#10B981', marginTop: '4px' }} />
                    <span style={{ 
                      color: 'var(--color-text-tertiary)',
                      textDecoration: 'line-through',
                      fontSize: '14px'
                    }}>
                      {task.title}
                    </span>
                  </div>
                ))
              ) : (
                <Text type="secondary" style={{ fontSize: '13px' }}>今日无完成任务</Text>
              )}
            </div>
          </div>}

          {/* Tomorrow's Plan */}
          {visibleSections.tomorrowTasks && <div style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <CalendarOutlined style={{ color: 'var(--color-primary)' }} />
              明天任务
            </div>
            <div style={{ 
              backgroundColor: 'var(--color-bg-container)',
              borderRadius: '8px',
              padding: '12px'
            }}>
              {tomorrowTasks.length > 0 ? (
                tomorrowTasks.map(task => (
                  <div key={task.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0' }}>
                    <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--color-primary)' }}></span>
                    <span style={{ color: 'var(--color-text-main)', fontSize: '14px' }}>{task.title}</span>
                  </div>
                ))
              ) : (
                 <Text type="secondary" style={{ fontSize: '13px', textAlign: 'center', display: 'block' }}>暂无明天任务</Text>
              )}
            </div>
          </div>}

          {/* Project Progress Tasks */}
          {visibleSections.projectProgress && (
            <div style={cardStyle}>
               <div style={sectionHeaderStyle}>
                <BarChartOutlined style={{ color: 'var(--color-primary)' }} />
                项目进度
              </div>
              {progressTasks.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {progressTasks.map(task => {
                      const metrics = resolveTaskProgressMetrics(task, date);
                      if (!metrics) return null;
                      const percent = metrics.percent;
                      const projectStatus = getProjectStatus(task, date);
                      const isCompleted = projectStatus === 'completed' || percent >= 100;
                      const kindMeta = { label: '' };
                      const statusMeta = { label: '' };
                      const dateSummary = getProjectDateSummary(task, date);
                      
                      return (
                        <div key={task.id} style={{ 
                          padding: '12px', 
                          backgroundColor: 'var(--color-bg-container)',
                          borderRadius: '8px',
                          border: '1px solid var(--color-border-light)'
                        }}>
                           <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                              <div style={{ minWidth: 0, marginRight: 12 }}>
                                <div style={{
                                    fontWeight: 500,
                                    fontSize: '14px',
                                    color: isCompleted ? 'var(--color-text-secondary)' : 'var(--color-text-main)',
                                    textDecoration: isCompleted ? 'line-through' : 'none'
                                }}>
                                    {task.title}
                                </div>
                                <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: 4, display: 'none' }}>
                                    {kindMeta.label} · {statusMeta.label}
                                </div>
                                {dateSummary && <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: 4 }}>{dateSummary}</div>}
                              </div>
                              <span style={{ fontSize: '12px', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                                  {metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}
                              </span>
                          </div>
                          <div style={{ 
                              height: '6px', 
                              width: '100%', 
                              backgroundColor: 'var(--color-border-light)', // Background track
                              borderRadius: '3px',
                              overflow: 'hidden'
                          }}>
                              <div style={{ 
                                  height: '100%', 
                                  width: `${percent}%`, 
                                  backgroundColor: isCompleted ? '#10B981' : 'var(--color-primary)', // Green if done, primary if active
                                  borderRadius: '3px'
                              }} />
                          </div>
                       </div>
                      );
                  })}
                </div>
              ) : (
                <Text type="secondary" style={{ fontSize: '13px' }}>暂无进行中的子项目</Text>
              )}
            </div>
          )}
        </Col>}

      </Row>

      {/* Footer */}
      <div style={{ 
        marginTop: '40px', 
        paddingTop: '16px', 
        borderTop: '1px solid var(--color-border-light)', 
        display: 'flex', 
        justifyContent: 'space-between', 
        alignItems: 'center' 
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <img 
              src={appIconUrl} 
              alt="LifeManager" 
              style={{ width: '24px', height: '24px', borderRadius: '6px' }} 
            />
            <Text style={{ fontSize: '12px', color: 'var(--color-text-secondary)', fontWeight: 500 }}>
              LifeManager Botanical
            </Text>
        </div>
        <Text type="secondary" style={{ fontSize: '12px', color: 'var(--color-text-tertiary)' }}>
          {username} • Generated on {dayjs().format('YYYY-MM-DD HH:mm')}
        </Text>
      </div>
    </div>
  );
};

export default DailySummaryExport;
