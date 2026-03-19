import React from 'react';
import { Typography, Row, Col, Card } from 'antd';
import { 
  CalendarOutlined, 
  CheckCircleOutlined, 
  FireOutlined, 
  ClockCircleOutlined, 
  SmileOutlined,
  BarChartOutlined,
  LineChartOutlined,
  CoffeeOutlined,
  HomeOutlined
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { 
  PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer, 
  LineChart, Line, XAxis, YAxis, CartesianGrid, BarChart, Bar, ReferenceLine
} from 'recharts';
import { getProjectDateSummary, getProjectStatus } from '../services/projectRules';
import { formatDuration } from '../utils/timeUtils';
import { fromMinutes } from '../utils/progressTime';
import LegendPieChart from './LegendPieChart';
import type { ThemeMode } from '../context/ThemeContext';
import type { Task } from '../types';
import MarkdownEditor from './MarkdownEditor';
import { QUALITY_OPTIONS } from './Sleep/constants';

import appIconUrl from '../assets/logo.ico';

const { Title, Text } = Typography;

export interface WeeklySummaryExportProps {
  startDate: string;
  endDate: string;
  stats: {
    totalFocus: number;
    avgFocus: number;
    completionRate: string;
  };
  dailyFocus: { date: string; value: number; label: string }[];
  tagDistribution: { name: string; value: number }[];
  habits: { 
    id: string; 
    title: string; 
    completedDays: number; 
    goal: number; 
    unit: string; 
    color?: string;
  }[];
  sleepStats?: {
    avgDuration: number;
    avgQuality: number;
    totalRecords: number;
    influence?: {
      positive: { name: string; impact: number }[];
      negative: { name: string; impact: number }[];
    };
  };
  dietStats?: {
    totalWater: number;
    avgWater: number;
    totalMeals: number;
    takeoutRate: number;
    totalCost: number;
  };
  reviewContent: string;
  nextWeekPlan: string;
  progressTasks?: (Task & { trend?: number[] })[];
  theme?: ThemeMode;
  username?: string;
}

const CHART_COLORS = {
  light: ['#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#6366F1', '#84CC16', '#F97316'],
  dark: ['#38BDF8', '#34D399', '#FBBF24', '#A78BFA', '#F472B6', '#818CF8', '#A3E635', '#FB923C']
};

const WeeklySummaryExport: React.FC<WeeklySummaryExportProps> = ({
  startDate,
  endDate,
  stats,
  dailyFocus,
  tagDistribution,
  habits,
  sleepStats,
  dietStats,
  reviewContent,
  nextWeekPlan,
  progressTasks,
  theme = 'emerald',
  username = 'User',
}) => {
  const isDarkMode = ['soil', 'sunset', 'mist'].includes(theme);
  const chartColors = isDarkMode ? CHART_COLORS.dark : CHART_COLORS.light;
  
  // Chart styles
  const axisStyle = { 
    fontSize: '12px', 
    fill: 'var(--color-text-secondary)',
    fontFamily: 'sans-serif' 
  };
  
  const gridColor = isDarkMode ? '#374151' : '#E5E7EB';

  // CSS Variables Wrapper Style
  const containerStyle: React.CSSProperties = {
    width: '900px', // A bit wider for weekly view
    backgroundColor: 'var(--color-bg-container)',
    color: 'var(--color-text-main)',
    padding: '40px',
    boxSizing: 'border-box',
    fontFamily: 'var(--font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif)',
    position: 'relative',
    overflow: 'hidden',
  };

  const cardStyle: React.CSSProperties = {
    backgroundColor: 'var(--color-bg-layout)',
    borderRadius: '12px',
    padding: '20px',
    marginBottom: '20px',
    border: '1px solid var(--color-border-light)',
  };

  const sectionHeaderStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginBottom: '16px',
    color: 'var(--color-text-main)',
    fontWeight: 600,
    fontSize: '16px',
    borderBottom: '2px solid var(--color-border)',
    paddingBottom: '8px',
  };

  const statValueStyle: React.CSSProperties = {
    fontSize: '28px',
    fontWeight: 700,
    color: 'var(--color-primary)',
    lineHeight: 1.2,
  };

  const statLabelStyle: React.CSSProperties = {
    fontSize: '12px',
    color: 'var(--color-text-secondary)',
    marginBottom: '4px',
  };

  const formatDurationText = (minutes: number) => {
    const d = formatDuration(minutes);
    return d.unit === 'h' ? `${d.value}h` : `${d.value}m`;
  };

  return (
    <div id="weekly-summary-export" style={containerStyle} data-theme={theme}>
      {/* Decorative Top Bar */}
      <div style={{ 
        position: 'absolute', top: 0, left: 0, right: 0, height: '8px', 
        background: 'linear-gradient(90deg, var(--color-primary), var(--color-window-btn))' 
      }} />

      {/* Header */}
      <div style={{ marginBottom: '32px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ 
             fontSize: '12px', 
             letterSpacing: '2px', 
             textTransform: 'uppercase', 
             color: 'var(--color-primary)',
             fontWeight: 700,
             marginBottom: '4px'
          }}>Weekly Review</div>
          <Title level={2} style={{ margin: 0, color: 'var(--color-text-main)' }}>本周总结</Title>
        </div>
        <div style={{ textAlign: 'right' }}>
          <Title level={4} style={{ margin: 0, color: 'var(--color-text-main)' }}>
            {dayjs(startDate).format('MM.DD')} - {dayjs(endDate).format('MM.DD')}
          </Title>
          <Text style={{ color: 'var(--color-text-secondary)' }}>{dayjs(endDate).format('YYYY')}</Text>
        </div>
      </div>

      {/* Stats Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '20px', marginBottom: '32px' }}>
        <div style={cardStyle}>
          <div style={statLabelStyle}>总专注时长</div>
          <div style={statValueStyle}>{formatDurationText(stats.totalFocus)}</div>
        </div>
        <div style={cardStyle}>
          <div style={statLabelStyle}>日均专注</div>
          <div style={statValueStyle}>{formatDurationText(stats.avgFocus)}</div>
        </div>
        <div style={cardStyle}>
          <div style={statLabelStyle}>任务完成率</div>
          <div style={statValueStyle}>{stats.completionRate}</div>
        </div>
        <div style={cardStyle}>
          <div style={statLabelStyle}>平均睡眠</div>
          <div style={statValueStyle}>
            {sleepStats && sleepStats.totalRecords > 0 
              ? formatDurationText(sleepStats.avgDuration) 
              : <span style={{ fontSize: '16px', color: 'var(--color-text-tertiary)', fontWeight: 'normal' }}>暂无记录</span>
            }
          </div>
          {sleepStats && sleepStats.totalRecords > 0 && (
            <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginTop: '4px' }}>
              质量: {QUALITY_OPTIONS.find(q => q.value === Math.round(sleepStats.avgQuality))?.label || '未知'} ({sleepStats.avgQuality.toFixed(1)})
            </div>
          )}
        </div>
      </div>

      {/* Charts Section */}
      <Row gutter={24} style={{ marginBottom: '12px' }}>
        <Col span={16}>
          <div style={{ ...cardStyle, height: '320px' }}>
            <div style={sectionHeaderStyle}>
              <LineChartOutlined style={{ color: 'var(--color-primary)' }} />
              专注趋势
            </div>
            <ResponsiveContainer width="100%" height="85%">
              <LineChart data={dailyFocus} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis 
                  dataKey="label" 
                  tick={axisStyle} 
                  axisLine={{ stroke: gridColor }}
                  tickLine={false}
                />
                <YAxis 
                  tick={axisStyle} 
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(val) => val >= 60 ? `${(val/60).toFixed(1)}h` : `${val}m`}
                />
                <Tooltip 
                  contentStyle={{ 
                    backgroundColor: 'var(--color-bg-elevated)', 
                    borderColor: 'var(--color-border)',
                    color: 'var(--color-text-main)',
                    borderRadius: '8px'
                  }}
                  formatter={(val) => {
                    const n = typeof val === 'number' ? val : Number(val ?? 0);
                    const safe = Number.isFinite(n) ? n : 0;
                    return [formatDurationText(safe), '专注时长'];
                  }}
                />
                <Line 
                  type="monotone" 
                  dataKey="value" 
                  stroke="var(--color-primary)" 
                  strokeWidth={3}
                  dot={{ fill: 'var(--color-bg-container)', stroke: 'var(--color-primary)', strokeWidth: 2, r: 4 }}
                  activeDot={{ r: 6 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Col>
        <Col span={8}>
          <div style={{ ...cardStyle, height: '320px' }}>
            <div style={sectionHeaderStyle}>
              <BarChartOutlined style={{ color: 'var(--color-primary)' }} />
              专注分布
            </div>
            {tagDistribution.length > 0 ? (
              <ResponsiveContainer width="100%" height="85%">
                <PieChart>
                  <Pie
                    data={tagDistribution.sort((a, b) => b.value - a.value)}
                    cx="50%"
                    cy="50%"
                    innerRadius={60}
                    outerRadius={80}
                    paddingAngle={2}
                    dataKey="value"
                    isAnimationActive={false}
                    stroke="none"
                  >
                    {tagDistribution.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={chartColors[index % chartColors.length]} />
                    ))}
                  </Pie>
                  <Tooltip 
                    contentStyle={{ 
                      borderRadius: 8, 
                      border: 'none', 
                      boxShadow: '0 4px 12px rgba(0,0,0,0.1)', 
                      background: 'var(--color-bg-elevated)', 
                      color: 'var(--color-text-main)' 
                    }}
                    itemStyle={{ color: 'var(--color-text-main)' }}
                    formatter={(value) => {
                      const n = typeof value === 'number' ? value : Number(value ?? 0);
                      const safe = Number.isFinite(n) ? n : 0;
                      return [formatDurationText(safe), ''];
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-text-tertiary)' }}>
                暂无数据
              </div>
            )}
          </div>
        </Col>
      </Row>

      {/* Legend Row */}
      {tagDistribution.length > 0 && (
        <div style={{ ...cardStyle, padding: '16px 20px', marginBottom: '20px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px 24px' }}>
                {tagDistribution.sort((a, b) => b.value - a.value).map((entry, index) => {
                    const color = chartColors[index % chartColors.length];
                    const total = tagDistribution.reduce((acc, cur) => acc + cur.value, 0);
                    const percent = total > 0 ? Math.round((entry.value / total) * 100) : 0;
                    return (
                        <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{ width: 8, height: 8, borderRadius: '50%', background: color }} />
                            <Text style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{entry.name}</Text>
                            <Text strong style={{ fontSize: 12, color: 'var(--color-text-main)' }}>{percent}%</Text>
                            <Text style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>({formatDurationText(entry.value)})</Text>
                        </div>
                    );
                })}
            </div>
        </div>
      )}

      {/* Habits Section */}
      <div style={{ marginBottom: '20px' }}>
        <div style={sectionHeaderStyle}>
          <FireOutlined style={{ color: 'var(--color-primary)' }} />
          习惯概览
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '12px' }}>
          {habits.map(habit => (
            <div key={habit.id} style={{ 
              backgroundColor: 'var(--color-bg-layout)',
              borderRadius: '8px',
              padding: '12px',
              borderLeft: `3px solid ${habit.color || 'var(--color-primary)'}`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <div style={{ fontWeight: 500, color: 'var(--color-text-main)', fontSize: '14px' }}>{habit.title}</div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>
                   目标: {habit.goal} {habit.unit}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                 <div style={{ fontSize: '18px', fontWeight: 700, color: 'var(--color-primary)' }}>
                   {habit.completedDays}
                 </div>
                 <div style={{ fontSize: '10px', color: 'var(--color-text-tertiary)' }}>天达成</div>
              </div>
            </div>
          ))}
          {habits.length === 0 && <Text type="secondary">本周无习惯记录</Text>}
        </div>
      </div>

      {/* Sleep Influence Section */}
      {sleepStats && sleepStats.influence && (sleepStats.influence.positive.length > 0 || sleepStats.influence.negative.length > 0) && (
        <div style={{ marginBottom: '20px' }}>
          <div style={sectionHeaderStyle}>
            <BarChartOutlined style={{ color: 'var(--color-primary)' }} />
            睡眠影响因素
          </div>
          <div style={{ display: 'flex', gap: '20px' }}>
            <div style={{ flex: 1, backgroundColor: 'var(--color-bg-layout)', padding: '16px', borderRadius: '8px' }}>
              <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginBottom: '8px' }}>积极因素 (提升质量)</div>
              {sleepStats.influence.positive.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {sleepStats.influence.positive.slice(0, 3).map((item, index) => (
                    <div key={index} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '13px' }}>{item.name}</span>
                      <span style={{ fontSize: '12px', color: '#10B981', fontWeight: 600 }}>+{item.impact.toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              ) : <Text type="secondary" style={{ fontSize: '12px' }}>暂无显著积极因素</Text>}
            </div>
            <div style={{ flex: 1, backgroundColor: 'var(--color-bg-layout)', padding: '16px', borderRadius: '8px' }}>
              <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginBottom: '8px' }}>消极因素 (降低质量)</div>
              {sleepStats.influence.negative.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {sleepStats.influence.negative.slice(0, 3).map((item, index) => (
                    <div key={index} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '13px' }}>{item.name}</span>
                      <span style={{ fontSize: '12px', color: '#EF4444', fontWeight: 600 }}>{item.impact.toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              ) : <Text type="secondary" style={{ fontSize: '12px' }}>暂无显著消极因素</Text>}
            </div>
          </div>
        </div>
      )}

      {/* Diet Health Section */}
      {dietStats && (
        <div style={{ marginBottom: '20px' }}>
          <div style={sectionHeaderStyle}>
            <CoffeeOutlined style={{ color: 'var(--color-primary)' }} />
            饮食健康
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '20px' }}>
            <div style={cardStyle}>
              <div style={statLabelStyle}>区间总饮水</div>
              <div style={statValueStyle}>{dietStats.totalWater}<span style={{fontSize: '14px', marginLeft: 4, fontWeight: 400}}>ml</span></div>
            </div>
            <div style={cardStyle}>
              <div style={statLabelStyle}>记录用餐次数</div>
              <div style={statValueStyle}>{dietStats.totalMeals}<span style={{fontSize: '14px', marginLeft: 4, fontWeight: 400}}>次</span></div>
            </div>
            <div style={cardStyle}>
              <div style={statLabelStyle}>外卖比例</div>
              <div style={{ ...statValueStyle, color: '#f97316' }}>{dietStats.takeoutRate}<span style={{fontSize: '14px', marginLeft: 4, fontWeight: 400}}>%</span></div>
            </div>
            <div style={cardStyle}>
              <div style={statLabelStyle}>饮食总支出</div>
              <div style={{ ...statValueStyle, color: '#f59e0b' }}>{dietStats.totalCost}<span style={{fontSize: '14px', marginLeft: 4, fontWeight: 400}}>元</span></div>
            </div>
          </div>
        </div>
      )}

      {/* Project Progress Tasks */}
      {progressTasks && progressTasks.length > 0 && (
        <div style={{ marginBottom: '20px' }}>
          <div style={sectionHeaderStyle}>
            <BarChartOutlined style={{ color: 'var(--color-primary)' }} />
            项目进度
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '16px' }}>
            {progressTasks.map(task => {
                const cfg = task.progressConfig;
                if (!cfg) return null;
                
                const isTime = cfg.type === 'time';
                const unit = cfg.unit || (isTime ? '分钟' : '次');
                const total = cfg.total || 100;
                const current = isTime 
                  ? fromMinutes(task.timeSpent || 0, unit) 
                  : (cfg.currentCount || 0);
                
                const percent = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
                const projectStatus = getProjectStatus(task, endDate);
                const isCompleted = projectStatus === 'completed' || percent >= 100;
                const kindMeta = { label: '' };
                const statusMeta = { label: '' };
                const dateSummary = getProjectDateSummary(task, endDate);

                // Prepare sparkline data if available
                const trendData = task.trend ? task.trend.map((val, idx) => ({ idx, val })) : [];

                return (
                  <div key={task.id} style={{ 
                    padding: '16px', 
                    backgroundColor: 'var(--color-bg-layout)',
                    borderRadius: '8px',
                    borderLeft: `4px solid ${task.color || 'var(--color-primary)'}`,
                    border: '1px solid var(--color-border-light)',
                    borderLeftWidth: '4px',
                    position: 'relative',
                    overflow: 'hidden'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', position: 'relative', zIndex: 2 }}>
                        <div style={{ maxWidth: '180px' }}>
                          <div style={{
                              fontWeight: 600,
                              color: 'var(--color-text-main)',
                              fontSize: '14px',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis'
                          }}>
                              {task.title}
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: 4, display: 'none' }}>
                              {kindMeta.label} · {statusMeta.label}
                          </div>
                          {dateSummary && <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: 4 }}>{dateSummary}</div>}
                        </div>
                        <span style={{ fontSize: '12px', color: 'var(--color-text-secondary)', fontWeight: 500 }}>
                            {percent}%
                        </span>
                    </div>
                    
                    {/* Progress Bar */}
                    <div style={{ 
                        height: '6px', 
                        width: '100%', 
                        backgroundColor: 'var(--color-border)', 
                        borderRadius: '3px',
                        overflow: 'hidden',
                        marginBottom: '8px',
                        position: 'relative',
                        zIndex: 2
                    }}>
                        <div style={{ 
                            height: '100%', 
                            width: `${percent}%`, 
                            backgroundColor: isCompleted ? '#10B981' : (task.color || 'var(--color-primary)'), 
                            borderRadius: '3px'
                        }} />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'relative', zIndex: 2 }}>
                       <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)' }}>
                          {current} / {total} {unit}
                       </div>
                       {trendData.length > 0 && (
                         <div style={{ width: '60px', height: '20px' }}>
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={trendData}>
                                <Line type="monotone" dataKey="val" stroke={task.color || 'var(--color-primary)'} strokeWidth={2} dot={false} isAnimationActive={false} />
                              </LineChart>
                            </ResponsiveContainer>
                         </div>
                       )}
                    </div>
                  </div>
                );
            })}
          </div>
        </div>
      )}

      <Row gutter={24}>
        {/* Review Content */}
        <Col span={12}>
          <div style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <SmileOutlined style={{ color: 'var(--color-primary)' }} />
              本周复盘
            </div>
            <div style={{ minHeight: '150px' }}>
              {reviewContent ? (
                 <div className="markdown-body" style={{ background: 'transparent', fontSize: '14px' }}>
                    <MarkdownEditor 
                        value={reviewContent} 
                        onChange={() => {}} 
                        readOnly={true}
                        height="auto" 
                    />
                </div>
              ) : (
                <Text type="secondary">未填写复盘内容</Text>
              )}
            </div>
          </div>
        </Col>
        
        {/* Next Week Plan */}
        <Col span={12}>
          <div style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <CalendarOutlined style={{ color: 'var(--color-primary)' }} />
              下周计划
            </div>
            <div style={{ minHeight: '150px' }}>
              {nextWeekPlan ? (
                 <div className="markdown-body" style={{ background: 'transparent', fontSize: '14px' }}>
                    <MarkdownEditor 
                        value={nextWeekPlan} 
                        onChange={() => {}} 
                        readOnly={true}
                        height="auto" 
                    />
                </div>
              ) : (
                <Text type="secondary">未制定下周计划</Text>
              )}
            </div>
          </div>
        </Col>
      </Row>

      {/* Footer */}
      <div style={{ 
        marginTop: '20px', 
        paddingTop: '16px', 
        borderTop: '1px solid var(--color-border-light)', 
        display: 'flex', 
        justifyContent: 'space-between', 
        alignItems: 'center' 
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {/* Use base64 or absolute path for html2canvas compatibility if needed, but import usually works */}
            <img 
              src={appIconUrl} 
              alt="LifeManager" 
              style={{ width: '24px', height: '24px', borderRadius: '6px', display: 'block' }} 
              crossOrigin="anonymous"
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

export default WeeklySummaryExport;
