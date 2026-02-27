// src/pages/Statistics.tsx
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Card, Col, Row, Statistic, Typography, Spin, Radio, DatePicker, Space, Button, Popconfirm, message, Empty } from 'antd';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, AreaChart, Area, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { ClockCircleOutlined, CheckCircleOutlined, FireOutlined, RiseOutlined, DownloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import html2canvas from 'html2canvas';
import { getDB, updateDB } from '../services/db';
import type { DBData, DailyStat } from '../types';
import { formatDuration } from '../utils/timeUtils';
import CustomLoading from '../components/CustomLoading';

const { Title, Text } = Typography;
const { RangePicker } = DatePicker;

const Statistics: React.FC = () => {
  const [data, setData] = useState<DBData | null>(null);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);

  const [rangeType, setRangeType] = useState<'today' | 'week' | 'month' | 'custom'>('week');
  const [dateRange, setDateRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([
      dayjs().startOf('week'), 
      dayjs().endOf('week')
  ]);
  
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getDB().then((dbData) => {
        // Migration logic for dailyStats from focusLogs if needed
        if ((!dbData.dailyStats || dbData.dailyStats.length === 0) && dbData.focusLogs && dbData.focusLogs.length > 0) {
            const statsMap: {[date: string]: number} = {};
            dbData.focusLogs.forEach(log => {
                statsMap[log.date] = (statsMap[log.date] || 0) + log.duration;
            });
            
            const newStats: DailyStat[] = Object.entries(statsMap).map(([date, duration]) => ({
                date,
                focusDuration: duration
            }));
            
            const newData = { ...dbData, dailyStats: newStats };
            setData(newData);
            setLoading(false);
            
            updateDB('dailyStats', newStats);
        } else {
            setData(dbData);
            setLoading(false);
        }
    });
  }, []);

  // Update date range when type changes
  useEffect(() => {
      if (rangeType === 'today') {
          setDateRange([dayjs(), dayjs()]);
      } else if (rangeType === 'week') {
          setDateRange([dayjs().startOf('week'), dayjs().endOf('week')]);
      } else if (rangeType === 'month') {
          setDateRange([dayjs().startOf('month'), dayjs().endOf('month')]);
      }
  }, [rangeType]);

  const handleExport = async () => {
      if (!exportRef.current) return;
      try {
          const canvas = await html2canvas(exportRef.current, {
              useCORS: true,
              scale: 2,
              backgroundColor: '#F0FDF4' // Match page background
          });
          const url = canvas.toDataURL('image/png');
          const link = document.createElement('a');
          link.download = `Statistics-${rangeType}-${dayjs().format('YYYYMMDDHHmmss')}.png`;
          link.href = url;
          link.click();
          message.success('导出成功');
      } catch (error) {
          console.error(error);
          message.error('导出失败');
      }
  };

  const handleClearAllData = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await updateDB('tasks', []);
      await updateDB('habits', []);
      await updateDB('habitRecords', []);
      await updateDB('focusLogs', []);
      await updateDB('countdowns', []);
      await updateDB('journals', {});
      await updateDB('dailyStats', []);
      await updateDB('courses', []);
      await updateDB('courseExceptions', []);
      await updateDB('semesters', []);
      await updateDB('weeklyReviews', []);
      const dbData = await getDB();
      setData(dbData);
      message.success('已清除所有数据');
    } catch (error) {
      console.error('Failed to clear all data:', error);
      message.error('清除失败，请重试');
    } finally {
      setClearing(false);
    }
  };

  // Derived data
  const datesInView = useMemo(() => {
    const [start, end] = dateRange;
    const days = [];
    let curr = start.clone();
    // Safety check to prevent infinite loop if range is huge (though DatePicker limits interaction)
    // Max 366 days for safety
    let count = 0;
    while ((curr.isBefore(end) || curr.isSame(end, 'day')) && count < 366) {
        days.push(curr.format('YYYY-MM-DD'));
        curr = curr.add(1, 'day');
        count++;
    }
    return days;
  }, [dateRange]);

  const focusData = useMemo(() => {
    if (!data) return [];
    return datesInView.map(date => {
      // Use focusLogs for more accuracy if available, or dailyStats
      const logs = data.focusLogs.filter(l => l.date === date);
      const totalMinutes = logs.reduce((acc, cur) => acc + cur.duration, 0);
      
      return {
        date: dayjs(date).format('MM-DD'),
        minutes: totalMinutes
      };
    });
  }, [data, datesInView]);

  const habitData = useMemo(() => {
    if (!data) return [];
    
    return datesInView.map(date => {
      let totalPercent = 0;
      let habitCount = 0;

      data.habits.forEach(h => {
        if (h.archived) return;
        const record = data.habitRecords.find(r => r.habitId === h.id && r.date === date);
        const val = record?.value || 0;
        const p = Math.min(100, (val / h.goal) * 100);
        totalPercent += p;
        habitCount++;
      });

      return {
        date: dayjs(date).format('MM-DD'),
        rate: habitCount > 0 ? Math.round(totalPercent / habitCount) : 0
      };
    });
  }, [data, datesInView]);

  const totalFocusTimeInRange = useMemo(() => {
    if (!data) return 0;
    const [start, end] = dateRange;
    return data.focusLogs
        .filter(l => {
            const d = dayjs(l.date);
            return (d.isSame(start, 'day') || d.isAfter(start)) && (d.isSame(end, 'day') || d.isBefore(end));
        })
        .reduce((acc, cur) => acc + cur.duration, 0);
  }, [data, dateRange]);

  const taskStats = useMemo(() => {
    if (!data) return { completed: 0, total: 0 };
    const [start, end] = dateRange;
    
    const relevantTasks = data.tasks.filter(t => {
        // Simplification: Check updated/completed date if possible, or planDate
        // For accurate range stats, we ideally need `completedAt`.
        // Fallback: use planDate/startDate if available
        const targetDate = t.startDate || t.planDate || t.updatedAt.split('T')[0];
        const d = dayjs(targetDate);
        return (d.isSame(start, 'day') || d.isAfter(start)) && (d.isSame(end, 'day') || d.isBefore(end));
    });

    const completed = relevantTasks.filter(t => t.status === 'completed').length;
    return { completed, total: relevantTasks.length };
  }, [data, dateRange]);

  // Today specific: Focus distribution by tag
  const todayFocusDistribution = useMemo(() => {
      if (!data || rangeType !== 'today') return [];
      const todayStr = dateRange[0].format('YYYY-MM-DD');
      const logs = data.focusLogs.filter(l => l.date === todayStr);
      
      const dist: {[key: string]: number} = {};
      logs.forEach(l => {
          const key = l.tag || '无标签';
          dist[key] = (dist[key] || 0) + l.duration;
      });
      
      return Object.entries(dist).map(([name, value]) => ({ name, value }));
  }, [data, rangeType, dateRange]);

  // Today specific: Task Status
  const todayTaskDistribution = useMemo(() => {
      if (!data || rangeType !== 'today') return [];
      const todayStr = dateRange[0].format('YYYY-MM-DD');
      const tasks = data.tasks.filter(t => {
          const d = t.startDate || t.planDate;
          return d === todayStr;
      });
      
      const dist = { completed: 0, todo: 0 };
      tasks.forEach(t => {
          if (t.status === 'completed') dist.completed++;
          else dist.todo++;
      });
      
      return [
          { name: '已完成', value: dist.completed, color: '#10b981' },
          { name: '待办', value: dist.todo, color: '#e5e7eb' }
      ].filter(d => d.value > 0);
  }, [data, rangeType, dateRange]);

  const COLORS = ['#10B981', '#6366f1', '#f59e0b', '#ec4899', '#3b82f6', '#8b5cf6'];

  if (loading || !data) {
      return (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
              <CustomLoading size={48} />
          </div>
      );
  }

  const cardStyle = {
    borderRadius: 16,
    boxShadow: '0 4px 15px rgba(0,0,0,0.03)',
    border: 'none',
    height: '100%'
  };

  return (
    <div style={{ 
      height: '100%', 
      display: 'flex', 
      flexDirection: 'column', 
      overflow: 'hidden',
      gap: 24 
    }}>
      {/* Time Range Selector */}
      <Card 
        style={{ ...cardStyle, height: 'auto', flexShrink: 0 }} 
        styles={{ body: { padding: '16px 24px' } }}
      >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Space>
                  <Radio.Group value={rangeType} onChange={e => setRangeType(e.target.value)} buttonStyle="solid">
                      <Radio.Button value="today">今日</Radio.Button>
                      <Radio.Button value="week">本周</Radio.Button>
                      <Radio.Button value="month">本月</Radio.Button>
                      <Radio.Button value="custom">自定义</Radio.Button>
                  </Radio.Group>
                  
                  {rangeType === 'week' && (
                      <DatePicker 
                        picker="week" 
                        value={dateRange[0]} 
                        onChange={(val) => {
                            if (val) setDateRange([val.startOf('week'), val.endOf('week')]);
                        }}
                        allowClear={false}
                      />
                  )}
                  {rangeType === 'month' && (
                      <DatePicker 
                        picker="month" 
                        value={dateRange[0]} 
                        onChange={(val) => {
                            if (val) setDateRange([val.startOf('month'), val.endOf('month')]);
                        }}
                        allowClear={false}
                      />
                  )}
                  {rangeType === 'custom' && (
                      <RangePicker 
                        value={dateRange} 
                        onChange={(vals) => {
                            if (vals && vals[0] && vals[1]) setDateRange([vals[0], vals[1]]);
                        }}
                        allowClear={false}
                      />
                  )}
              </Space>
              <Space align="center">
                  <Button icon={<DownloadOutlined />} onClick={handleExport}>导出统计图</Button>
                  <Popconfirm
                    title="确认清除所有数据？"
                    description="此操作不可恢复，会清空任务、习惯、专注记录、倒计时与日志等全部数据。"
                    okText="确认清除"
                    cancelText="取消"
                    okButtonProps={{ danger: true, loading: clearing }}
                    onConfirm={handleClearAllData}
                  >
                      <Button danger loading={clearing}>清除所有数据</Button>
                  </Popconfirm>
              </Space>
          </div>
      </Card>

      {/* Exportable Area */}
      <div 
        ref={exportRef} 
        style={{ 
            flex: 1, 
            minHeight: 0, 
            overflowY: 'auto', 
            overflowX: 'hidden',
            // Add padding inside scrolling container to avoid cut-off shadow/content
            padding: 4, 
            // Ensure background color for export
            background: 'transparent' 
        }}
      >
          {/* Header for export (Only visible in export or always?) 
              Let's make it part of layout but maybe styled subtly.
          */}
          <div style={{ marginBottom: 24, textAlign: 'center', display: 'none' }} className="export-header">
              <Title level={3}>统计总结: {rangeType === 'today' ? '今日' : (rangeType === 'week' ? '本周' : '区间')}</Title>
              <Text type="secondary">{dateRange[0].format('YYYY-MM-DD')} ~ {dateRange[1].format('YYYY-MM-DD')}</Text>
          </div>

          <Row gutter={[24, 24]}>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                <Statistic 
                    title={<span style={{ color: '#6b7280' }}>区间专注时长</span>}
                    value={totalFocusTimeInRange} 
                    suffix="分钟"
                    styles={{ content: { color: '#10B981', fontWeight: 700 } }}
                    prefix={<ClockCircleOutlined style={{ marginRight: 8, color: '#10B981' }} />}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                <Statistic 
                    title={<span style={{ color: '#6b7280' }}>已完成任务</span>}
                    value={taskStats.completed}
                    suffix={`/ ${taskStats.total}`} 
                    styles={{ content: { color: '#10b981', fontWeight: 700 } }}
                    prefix={<CheckCircleOutlined style={{ marginRight: 8, color: '#10b981' }} />}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                 <Statistic 
                    title={<span style={{ color: '#6b7280' }}>平均习惯打卡率</span>}
                    value={habitData.length > 0 ? Math.round(habitData.reduce((acc, cur) => acc + cur.rate, 0) / habitData.length) : 0} 
                    suffix="%"
                    styles={{ content: { color: '#f59e0b', fontWeight: 700 } }}
                    prefix={<FireOutlined style={{ marginRight: 8, color: '#f59e0b' }} />}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                 <Statistic 
                    title={<span style={{ color: '#6b7280' }}>日均专注</span>}
                    value={datesInView.length > 0 ? Math.round(totalFocusTimeInRange / datesInView.length) : 0} 
                    suffix="分钟"
                    styles={{ content: { color: '#10B981', fontWeight: 700 } }}
                    prefix={<RiseOutlined style={{ marginRight: 8, color: '#10B981' }} />}
                />
              </Card>
            </Col>
          </Row>

          <Row gutter={[24, 24]} style={{ marginTop: 24 }}>
            {/* Conditional Rendering based on View Type */}
            {rangeType === 'today' ? (
                <>
                    <Col span={24} lg={12}>
                      <Card 
                        title="专注内容分布" 
                        style={cardStyle} 
                        styles={{ body: { height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' } }}
                      >
                        {todayFocusDistribution.length > 0 ? (
                            <ResponsiveContainer width="100%" height="100%">
                                <PieChart>
                                    <Pie
                                        data={todayFocusDistribution}
                                        cx="50%"
                                        cy="50%"
                                        innerRadius={60}
                                        outerRadius={80}
                                        fill="#8884d8"
                                        paddingAngle={5}
                                        dataKey="value"
                                        label={({name, percent}) => `${name} ${(((percent ?? 0) * 100)).toFixed(0)}%`}
                                    >
                                        {todayFocusDistribution.map((entry, index) => (
                                            <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                        ))}
                                    </Pie>
                                    <Tooltip />
                                    <Legend />
                                </PieChart>
                            </ResponsiveContainer>
                        ) : (
                            <Empty description="今日暂无专注记录" />
                        )}
                      </Card>
                    </Col>
                    <Col span={24} lg={12}>
                      <Card 
                        title="任务完成情况" 
                        style={cardStyle} 
                        styles={{ body: { height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' } }}
                      >
                        {todayTaskDistribution.length > 0 ? (
                            <ResponsiveContainer width="100%" height="100%">
                                <PieChart>
                                    <Pie
                                        data={todayTaskDistribution}
                                        cx="50%"
                                        cy="50%"
                                        innerRadius={60}
                                        outerRadius={80}
                                        fill="#8884d8"
                                        paddingAngle={5}
                                        dataKey="value"
                                    >
                                        {todayTaskDistribution.map((entry, index) => (
                                            <Cell key={`cell-${index}`} fill={entry.color || COLORS[index % COLORS.length]} />
                                        ))}
                                    </Pie>
                                    <Tooltip />
                                    <Legend />
                                </PieChart>
                            </ResponsiveContainer>
                        ) : (
                            <Empty description="今日无任务" />
                        )}
                      </Card>
                    </Col>
                </>
            ) : (
                <>
                    <Col span={24} lg={12}>
                      <Card 
                        title="专注时长趋势" 
                        style={cardStyle} 
                        styles={{ body: { height: 300 } }}
                      >
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={focusData} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                              <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: '#9ca3af' }} />
                              <YAxis axisLine={false} tickLine={false} tick={{ fill: '#9ca3af' }} />
                              <Tooltip 
                                  contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                                  cursor={{ fill: '#f3f4f6' }}
                              />
                              <Legend iconType="circle" />
                              <Bar dataKey="minutes" name="专注时长(分)" fill="#10B981" radius={[4, 4, 0, 0]} barSize={30} />
                          </BarChart>
                        </ResponsiveContainer>
                      </Card>
                    </Col>

                    <Col span={24} lg={12}>
                      <Card 
                        title="习惯打卡完成率趋势" 
                        style={cardStyle} 
                        styles={{ body: { height: 300 } }}
                      >
                         <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={habitData} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                            <defs>
                              <linearGradient id="colorRate" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="#10b981" stopOpacity={0.2}/>
                                <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                              </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                            <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: '#9ca3af' }} />
                            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#9ca3af' }} />
                            <Tooltip contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }} />
                            <Legend iconType="circle" />
                            <Area type="monotone" dataKey="rate" name="完成率(%)" stroke="#10b981" fillOpacity={1} fill="url(#colorRate)" strokeWidth={3} />
                          </AreaChart>
                        </ResponsiveContainer>
                      </Card>
                    </Col>
                </>
            )}
          </Row>
      </div>
    </div>
  );
};

export default Statistics;
