import React, { useMemo } from 'react';
import { Typography, Row, Col, Tag } from 'antd';
import { CalendarOutlined, CheckCircleOutlined, FireOutlined, ClockCircleOutlined, SmileOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid } from 'recharts';
import MarkdownEditor from './MarkdownEditor';
import { formatDuration, formatTimeRange } from '../utils/timeUtils';
import { useDailyQuote } from '../hooks/useAphorism';
import type { Task, Habit, HabitRecord, FocusLog } from '../types';

const { Title, Text } = Typography;

interface DailySummaryExportProps {
  date: string;
  stats: {
    focus: string;
    words: number;
    completion: string;
    tomorrow: number;
  };
  focusLogs: FocusLog[];
  tasks: Task[];
  habits: Habit[];
  habitRecords: HabitRecord[];
  journal: string;
  tomorrowTasks: Task[];
}

const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884d8', '#82ca9d', '#ffc658', '#8dd1e1'];

const DailySummaryExport: React.FC<DailySummaryExportProps> = ({
  date,
  stats,
  focusLogs,
  tasks,
  habits,
  habitRecords,
  journal,
  tomorrowTasks,
}) => {
  const formatDurationText = (minutes: number) => {
    const d = formatDuration(minutes);
    return d.unit === 'h' ? `${d.value}h` : `${d.value}min`;
  };
  
  // Calculate data for Pie Chart
  const pieData = useMemo(() => {
    const tagMap = new Map<string, number>();
    focusLogs.forEach(log => {
      const current = tagMap.get(log.tag) || 0;
      tagMap.set(log.tag, current + log.duration);
    });
    
    return Array.from(tagMap.entries()).map(([name, value]) => ({
      name,
      value
    })).sort((a, b) => b.value - a.value);
  }, [focusLogs]);

  // Calculate data for Line Chart (Focus Distribution 08:00 - 22:00)
  const lineData = useMemo(() => {
    // Initialize buckets: 08, 09, 10, ... 22
    // Keys are hours: 8, 9, 10, ... 22
    const buckets = new Map<number, number>();
    for (let h = 8; h <= 22; h++) {
        buckets.set(h, 0);
    }

    const timeToMinutes = (timeStr: string) => {
      const [h, m] = timeStr.split(':').map(Number);
      return h * 60 + m;
    };

    focusLogs.forEach(log => {
      const startTotal = timeToMinutes(log.startTime);
      const endTotal = timeToMinutes(log.endTime);

      // We are only interested in 08:00 (480 min) to 23:00 (1380 min) to cover up to 22:59
      const rangeStart = Math.max(startTotal, 480);
      const rangeEnd = Math.min(endTotal, 1380);

      if (rangeStart >= rangeEnd) return;

      // Distribute duration into 1-hour buckets (60 min)
      let current = rangeStart;
      while (current < rangeEnd) {
        // Find which 1-hour bucket this time falls into
        // Bucket index relative to 8:00
        const bucketIndex = Math.floor((current - 480) / 60);
        
        // Calculate the end of this bucket
        const bucketEnd = 480 + (bucketIndex + 1) * 60;
        
        // Determine the end of the segment within this bucket
        const segmentEnd = Math.min(rangeEnd, bucketEnd);
        
        // Add duration to the bucket
        const duration = segmentEnd - current;
        const bucketStartHour = 8 + bucketIndex;
        
        if (buckets.has(bucketStartHour)) {
          buckets.set(bucketStartHour, (buckets.get(bucketStartHour) || 0) + duration);
        }

        // Move current time to the end of this segment
        current = segmentEnd;
      }
    });

    return Array.from(buckets.entries()).map(([hour, value]) => ({
      time: `${hour.toString().padStart(2, '0')}:00`,
      value: Math.round(value) // Round to nearest minute
    }));
  }, [focusLogs]);

  const quote = useDailyQuote();

  const containerStyle: React.CSSProperties = {
    width: '800px', // Fixed width for A4-like ratio or just consistent export
    backgroundColor: '#ffffff',
    padding: '40px',
    boxSizing: 'border-box',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  };

  const sectionTitleStyle: React.CSSProperties = {
    fontSize: '18px',
    fontWeight: 600,
    color: '#333',
    marginBottom: '16px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    borderBottom: '2px solid #f0f0f0',
    paddingBottom: '8px',
  };

  return (
    <div id="daily-summary-export" style={containerStyle}>
      {/* Header */}
      <div style={{ marginBottom: '32px', borderBottom: '1px solid #e8e8e8', paddingBottom: '24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <div>
            <Title level={2} style={{ margin: 0, color: '#1f2937' }}>LifeManager</Title>
            <Text type="secondary" style={{ fontSize: '14px' }}>每日复盘与计划</Text>
          </div>
          <div style={{ textAlign: 'right' }}>
            <Title level={4} style={{ margin: 0, color: '#374151' }}>{dayjs(date).format('YYYY年MM月DD日 dddd')}</Title>
            <Text style={{ fontSize: '16px', color: '#6b7280', fontFamily: '"Georgia", "Times New Roman", "Songti SC", "SimSun", serif', fontStyle: 'italic' }}>“{quote}”</Text>
          </div>
        </div>
        
        {/* Stats Bar */}
        <div style={{ 
          marginTop: '24px', 
          display: 'flex', 
          justifyContent: 'space-around', 
          backgroundColor: '#f9fafb', 
          padding: '16px', 
          borderRadius: '8px' 
        }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: '24px', fontWeight: 'bold', color: '#10B981' }}>{stats.focus}</div>
            <div style={{ fontSize: '12px', color: '#6b7280' }}>今日专注</div>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: '24px', fontWeight: 'bold', color: '#ec4899' }}>{stats.words}</div>
            <div style={{ fontSize: '12px', color: '#6b7280' }}>记录字数</div>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: '24px', fontWeight: 'bold', color: '#10b981' }}>{stats.completion}</div>
            <div style={{ fontSize: '12px', color: '#6b7280' }}>任务完成</div>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: '24px', fontWeight: 'bold', color: '#f59e0b' }}>{stats.tomorrow}</div>
            <div style={{ fontSize: '12px', color: '#6b7280' }}>明日计划</div>
          </div>
        </div>
      </div>

      <Row gutter={[32, 32]}>
        {/* Left Column: Focus & Habits */}
        <Col span={10}>
          {/* Focus Section */}
          <div style={{ marginBottom: '32px' }}>
            <div style={sectionTitleStyle}>
              <ClockCircleOutlined style={{ color: '#10B981' }} />
              专注记录
            </div>
            
            {/* Pie Chart */}
            {pieData.length > 0 && (
              <div style={{ marginBottom: '24px' }}>
                <div style={{ height: '200px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <PieChart width={300} height={200}>
                        <Pie
                          data={pieData}
                          cx="50%"
                          cy="50%"
                          innerRadius={40}
                          outerRadius={70}
                          paddingAngle={5}
                          dataKey="value"
                          label={({ percent }) => `${(((percent ?? 0) * 100)).toFixed(0)}%`}
                        >
                          {pieData.map((_, index) => (
                            <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(value: any) => {
                            const { value: v, unit } = formatDuration(Number(value));
                            return `${v}${unit}`;
                        }} />
                        <Legend layout="vertical" verticalAlign="middle" align="right" />
                      </PieChart>
                </div>
              </div>
            )}

            {/* Line Chart (Focus Distribution) */}
            {lineData.some(d => d.value > 0) && (
               <div style={{ marginBottom: '24px' }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: '#6b7280', marginBottom: '8px', textAlign: 'center' }}>
                    专注时段分布 (08:00 - 23:00)
                  </div>
                  <div style={{ height: '180px', width: '100%' }}>
                      <LineChart
                        width={300}
                        height={180}
                        data={lineData}
                        margin={{ top: 5, right: 20, left: 10, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis 
                          dataKey="time" 
                          tick={{ fontSize: 10 }} 
                          axisLine={false} 
                          tickLine={false} 
                          interval={1}
                        />
                        <YAxis 
                          domain={[0, 60]} 
                          tick={{ fontSize: 10 }}
                          width={30}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip 
                          formatter={(value: any) => [`${value}分钟`, '专注时长']}
                          labelFormatter={(label) => `${label} - ${parseInt(label) + 1}:00`}
                        />
                        <Line 
                          type="monotone" 
                          dataKey="value" 
                          stroke="#8884d8" 
                          strokeWidth={2} 
                          dot={{ r: 2 }} 
                          activeDot={{ r: 4 }} 
                        />
                      </LineChart>
                  </div>
               </div>
            )}

            {/* Focus List */}
            <div>
              {focusLogs.length > 0 ? (
                focusLogs.map((item, index) => (
                  <div key={index} style={{ 
                    display: 'flex', 
                    justifyContent: 'space-between', 
                    padding: '8px 0',
                    borderBottom: '1px solid #f3f4f6'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Tag color="blue">{formatTimeRange(item.startTime, item.endTime)}</Tag>
                      <span style={{ fontWeight: 500, color: '#374151' }}>{item.tag}</span>
                    </div>
                    <span style={{ color: '#6b7280' }}>
                      {formatDurationText(item.duration)}
                    </span>
                  </div>
                ))
              ) : (
                <div style={{ textAlign: 'center', color: '#9ca3af', padding: '16px' }}>暂无专注记录</div>
              )}
            </div>
          </div>

          {/* Habits Section */}
          <div style={{ marginBottom: '32px' }}>
            <div style={sectionTitleStyle}>
              <FireOutlined style={{ color: '#f59e0b' }} />
              习惯打卡
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {habits.map(habit => {
                 const record = habitRecords.find(r => r.habitId === habit.id && r.date === date);
                 const current = record?.value || 0;
                 const isCompleted = record?.completed || false;
                 
                 if (habit.archived) return null;
                 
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
                     backgroundColor: '#f9fafb', 
                     borderRadius: '6px',
                     borderLeft: `3px solid ${habit.color || '#1677ff'}`,
                     display: 'flex',
                     justifyContent: 'space-between',
                     alignItems: 'center'
                   }}>
                     <span style={{ 
                       fontWeight: 500, 
                       color: isCompleted ? '#9ca3af' : '#374151',
                       textDecoration: isCompleted ? 'line-through' : 'none'
                     }}>
                       {habit.title}
                     </span>
                     <span style={{ fontSize: '12px', color: '#6b7280' }}>
                       {current}/{habit.goal} {habit.unit}
                     </span>
                   </div>
                 );
              })}
              {habits.length === 0 && <div style={{ textAlign: 'center', color: '#9ca3af' }}>暂无习惯</div>}
            </div>
          </div>
        </Col>

        {/* Right Column: Journal, Tasks, Tomorrow */}
        <Col span={14}>
          {/* Journal Section */}
          <div style={{ marginBottom: '32px' }}>
            <div style={sectionTitleStyle}>
              <SmileOutlined style={{ color: '#ec4899' }} />
              今日记录
            </div>
            <div style={{ 
              backgroundColor: '#fff', 
              minHeight: '100px',
            }}>
               {journal ? (
                 <MarkdownEditor
                    value={journal}
                    onChange={() => {}}
                    preview="preview"
                    height="auto" // Auto height for full content
                 />
               ) : (
                 <div style={{ textAlign: 'center', color: '#9ca3af', padding: '16px' }}>暂无今日记录</div>
               )}
            </div>
          </div>

          {/* Tasks Section */}
          <div style={{ marginBottom: '32px' }}>
            <div style={sectionTitleStyle}>
              <CheckCircleOutlined style={{ color: '#10b981' }} />
              待办清单
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {tasks.length > 0 ? (
                tasks.map(task => (
                  <div key={task.id} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <span style={{ 
                      color: task.status === 'completed' ? '#10b981' : '#d1d5db',
                      fontSize: '16px',
                      lineHeight: '1.5'
                    }}>
                      {task.status === 'completed' ? '☑' : '☐'}
                    </span>
                    <span style={{ 
                      flex: 1, 
                      color: task.status === 'completed' ? '#9ca3af' : '#374151',
                      textDecoration: task.status === 'completed' ? 'line-through' : 'none',
                      wordBreak: 'break-all'
                    }}>
                      {task.title}
                    </span>
                  </div>
                ))
              ) : (
                <div style={{ textAlign: 'center', color: '#9ca3af', padding: '8px' }}>今日无任务</div>
              )}
            </div>
          </div>

          {/* Tomorrow Plan Section */}
          <div>
            <div style={sectionTitleStyle}>
              <CalendarOutlined style={{ color: '#10B981' }} />
              明日计划
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {tomorrowTasks.length > 0 ? (
                tomorrowTasks.map(task => (
                  <div key={task.id} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10B981' }}></span>
                    <span style={{ color: '#374151' }}>{task.title}</span>
                  </div>
                ))
              ) : (
                <div style={{ textAlign: 'center', color: '#9ca3af', padding: '8px' }}>暂无明日计划</div>
              )}
            </div>
          </div>
        </Col>
      </Row>

      {/* Footer */}
      <div style={{ marginTop: '40px', paddingTop: '16px', borderTop: '1px solid #e8e8e8', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: '14px', fontStyle: 'italic', fontFamily: '"Georgia", "Times New Roman", "Songti SC", "SimSun", serif', color: '#4b5563' }}>
            “{quote}”
        </Text>
        <Text type="secondary" style={{ fontSize: '12px' }}>
          LifeManager • {dayjs(date).format('YYYY-MM-DD')}
        </Text>
      </div>
    </div>
  );
};

export default DailySummaryExport;
