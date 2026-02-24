import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Card, Col, Row, Statistic, Typography, Spin, Radio, DatePicker, Space, Select } from 'antd';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, LineChart, Line, AreaChart, Area } from 'recharts';
import { ClockCircleOutlined, CheckCircleOutlined, FireOutlined, RiseOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { getDB } from '../services/db';
import type { DBData } from '../types';

const { Title } = Typography;
const { RangePicker } = DatePicker;

const Statistics: React.FC = () => {
  const [data, setData] = useState<DBData | null>(null);
  const [loading, setLoading] = useState(true);

  const focusChartWrapRef = useRef<HTMLDivElement | null>(null);
  const habitChartWrapRef = useRef<HTMLDivElement | null>(null);
  const [focusChartReady, setFocusChartReady] = useState(false);
  const [habitChartReady, setHabitChartReady] = useState(false);

  useLayoutEffect(() => {
    const wrap = focusChartWrapRef.current;
    if (!wrap) return;

    const update = () => {
      const rect = wrap.getBoundingClientRect();
      setFocusChartReady(rect.width > 0 && rect.height > 0);
    };

    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => update());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const wrap = habitChartWrapRef.current;
    if (!wrap) return;

    const update = () => {
      const rect = wrap.getBoundingClientRect();
      setHabitChartReady(rect.width > 0 && rect.height > 0);
    };

    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => update());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);
  
  const [rangeType, setRangeType] = useState<'week' | 'month' | 'custom'>('week');
  const [dateRange, setDateRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([
      dayjs().startOf('week'), 
      dayjs().endOf('week')
  ]);

  useEffect(() => {
    getDB().then((dbData) => {
        setData(dbData);
        setLoading(false);
    });
  }, []);

  // Update date range when type changes to week/month default
  useEffect(() => {
      if (rangeType === 'week') {
          setDateRange([dayjs().startOf('week'), dayjs().endOf('week')]);
      } else if (rangeType === 'month') {
          setDateRange([dayjs().startOf('month'), dayjs().endOf('month')]);
      }
  }, [rangeType]);

  // Derived data
  const datesInView = useMemo(() => {
    const [start, end] = dateRange;
    const days = [];
    let curr = start.clone();
    while (curr.isBefore(end) || curr.isSame(end, 'day')) {
        days.push(curr.format('YYYY-MM-DD'));
        curr = curr.add(1, 'day');
    }
    return days;
  }, [dateRange]);

  const focusData = useMemo(() => {
    if (!data) return [];
    return datesInView.map(date => {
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
        // Check if habit is due on this date (simple check)
        // Ideally reuse isDue logic, but for stats we might just check if record exists or all active habits?
        // Let's use all active habits for simplicity or those with records.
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
    
    // Filter tasks relevant to this range
    const relevantTasks = data.tasks.filter(t => {
        // Use planDate or startDate/endDate overlap
        const targetDate = t.planDate || t.startDate || t.updatedAt.split('T')[0];
        const d = dayjs(targetDate);
        
        // Simple check: if task date is in range
        if (t.dateMode === 'range' && t.startDate && t.endDate) {
             return (dayjs(t.startDate).isBefore(end) || dayjs(t.startDate).isSame(end, 'day')) &&
                    (dayjs(t.endDate).isAfter(start) || dayjs(t.endDate).isSame(start, 'day'));
        }
        
        return (d.isSame(start, 'day') || d.isAfter(start)) && (d.isSame(end, 'day') || d.isBefore(end));
    });

    const completed = relevantTasks.filter(t => t.status === 'completed').length;
    return { completed, total: relevantTasks.length };
  }, [data, dateRange]);

  if (loading || !data) {
      return (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
              <Spin size="large" />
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
    <div style={{ marginTop: -12, marginBottom: -12 }}>
      {/* Time Range Selector */}
      <Card style={{ ...cardStyle, marginBottom: 24 }} styles={{ body: { padding: '16px 24px' } }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Space>
                  <Radio.Group value={rangeType} onChange={e => setRangeType(e.target.value)} buttonStyle="solid">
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
              <Typography.Text type="secondary">
                  {dateRange[0].format('YYYY-MM-DD')} ~ {dateRange[1].format('YYYY-MM-DD')}
              </Typography.Text>
          </div>
      </Card>

      <Row gutter={[24, 24]} style={{ marginBottom: 24 }}>
        <Col xs={24} sm={12} lg={6}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic 
                title={<span style={{ color: '#6b7280' }}>区间专注时长</span>}
                value={totalFocusTimeInRange} 
                suffix="分钟"
                styles={{ content: { color: '#6366f1', fontWeight: 700 } }}
                prefix={<ClockCircleOutlined style={{ marginRight: 8, color: '#6366f1' }} />}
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
                value={focusData.length > 0 ? Math.round(focusData.reduce((acc, cur) => acc + cur.minutes, 0) / focusData.length) : 0} 
                suffix="分钟"
                styles={{ content: { color: '#3b82f6', fontWeight: 700 } }}
                prefix={<RiseOutlined style={{ marginRight: 8, color: '#3b82f6' }} />}
            />
          </Card>
        </Col>
      </Row>

      <Row gutter={[24, 24]}>
        <Col span={24} lg={12}>
          <Card title="专注时长趋势" style={cardStyle} styles={{ header: { borderBottom: '1px solid #f3f4f6' } }}>
            <div ref={focusChartWrapRef} style={{ width: '100%', height: 350, marginTop: 10, minWidth: 0 }}>
                {focusChartReady && (
                  <ResponsiveContainer width="100%" height="100%" minWidth={300} minHeight={200}>
                  <BarChart data={focusData} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                      <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: '#9ca3af' }} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fill: '#9ca3af' }} />
                      <Tooltip 
                          contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                          cursor={{ fill: '#f3f4f6' }}
                      />
                      <Legend iconType="circle" />
                      <Bar dataKey="minutes" name="专注时长(分)" fill="#6366f1" radius={[4, 4, 0, 0]} barSize={30} />
                  </BarChart>
                  </ResponsiveContainer>
                )}
            </div>
          </Card>
        </Col>

        <Col span={24} lg={12}>
          <Card title="习惯打卡完成率趋势" style={cardStyle} styles={{ header: { borderBottom: '1px solid #f3f4f6' } }}>
             <div ref={habitChartWrapRef} style={{ width: '100%', height: 350, marginTop: 10, minWidth: 0 }}>
              {habitChartReady && (
                <ResponsiveContainer width="100%" height="100%" minWidth={300} minHeight={200}>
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
              )}
            </div>
          </Card>
        </Col>
      </Row>
    </div>
  );
};

export default Statistics;
