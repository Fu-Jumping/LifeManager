import React from 'react';
import dayjs from 'dayjs';
import { FigmaIcon } from './design-system';
import {
  SummaryExportCol as Col,
  SummaryExportRow as Row,
  SummaryExportText as Text,
  SummaryExportTitle as Title,
} from './SummaryExportPrimitives';
import { 
  PieChart, Pie, Cell, Tooltip, ResponsiveContainer, 
  LineChart, Line, XAxis, YAxis, CartesianGrid
} from 'recharts';
import { getProjectDateSummary, getProjectStatus } from '../services/projectRules';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import { formatDuration } from '../utils/timeUtils';
import { useTheme, type ThemeMode } from '../context/ThemeContext';
import type { Task } from '../types';
import MarkdownEditor from './MarkdownEditor';
import { QUALITY_OPTIONS } from './Sleep/constants';

import appIconUrl from '../assets/logo.ico';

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
  dayStartHour?: number;
}

// 图表调色属于数据可视化预设，保留固定色值以保证导出长图跨主题一致。
const CHART_COLORS = ['#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#6366F1', '#84CC16', '#F97316'];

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
  username = '用户',
  dayStartHour = 0,
}) => {
  const { isDarkMode } = useTheme();
  const isDark = isDarkMode || (typeof document !== 'undefined' && document.documentElement.getAttribute('data-color-mode') === 'dark');
  const chartColors = CHART_COLORS;
  
  // Chart styles
  const axisStyle = { 
    fontSize: '12px', 
    fill: 'var(--lm-paper-text-secondary)',
    fontFamily: 'sans-serif' 
  };
  
  // 浅色导出保留清晰浅灰网格线，深色模式下使用自适应纸面分隔色。
  const gridColor = isDark ? 'var(--lm-paper-line)' : '#E5E7EB';

  // CSS Variables Wrapper Style
  const containerStyle: React.CSSProperties = {
    width: '900px', // A bit wider for weekly view
    backgroundColor: 'var(--lm-paper-surface)',
    color: 'var(--lm-paper-text)',
    padding: '40px',
    boxSizing: 'border-box',
    fontFamily: 'var(--font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif)',
    position: 'relative',
    overflow: 'hidden',
  };

  const cardStyle: React.CSSProperties = {
    backgroundColor: 'var(--lm-paper-bg)',
    borderRadius: '12px',
    padding: '20px',
    marginBottom: '20px',
    border: '1px solid var(--lm-paper-line)',
  };

  const sectionHeaderStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginBottom: '16px',
    color: 'var(--lm-paper-text)',
    fontWeight: 600,
    fontSize: '16px',
    borderBottom: '2px solid var(--lm-paper-line)',
    paddingBottom: '8px',
  };

  const statValueStyle: React.CSSProperties = {
    fontSize: '28px',
    fontWeight: 700,
    color: 'var(--lm-paper-accent)',
    lineHeight: 1.2,
  };

  const statLabelStyle: React.CSSProperties = {
    fontSize: '12px',
    color: 'var(--lm-paper-text-secondary)',
    marginBottom: '4px',
  };

  const formatDurationText = (minutes: number) => {
    const d = formatDuration(minutes);
    return d.unit === 'h' ? `${d.value}h` : `${d.value}m`;
  };

  const hasFocusTrendData = dailyFocus.some((item) => Number.isFinite(item.value) && item.value > 0);
  const sortedTagDistribution = [...tagDistribution]
    .filter((entry) => Number.isFinite(entry.value) && entry.value > 0)
    .sort((a, b) => b.value - a.value);
  const totalTagMinutes = sortedTagDistribution.reduce((acc, cur) => acc + cur.value, 0);
  const formattedDietCost = dietStats ? Math.round(dietStats.totalCost * 100) / 100 : 0;
  const startYear = dayjs(startDate).format('YYYY');
  const endYear = dayjs(endDate).format('YYYY');
  const yearSubtitle = startYear === endYear ? startYear : `${startYear} - ${endYear}`;

  return (
    <div id="weekly-summary-export" style={containerStyle} data-theme={theme}>
      {/* Decorative Top Bar */}
      <div style={{ 
        position: 'absolute', top: 0, left: 0, right: 0, height: '8px', 
        background: 'linear-gradient(90deg, var(--lm-paper-accent), var(--lm-paper-accent-hover))'
      }} />

      {/* Header */}
      <div style={{ marginBottom: '32px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ 
             fontSize: '12px', 
             letterSpacing: '2px', 
             textTransform: 'uppercase', 
             color: 'var(--lm-paper-accent)',
             fontWeight: 700,
             marginBottom: '4px'
          }}>周度回顾</div>
          <Title level={2} style={{ margin: 0, color: 'var(--lm-paper-text)' }}>本周总结</Title>
        </div>
        <div style={{ textAlign: 'right' }}>
          <Title level={4} style={{ margin: 0, color: 'var(--lm-paper-text)' }}>
            {dayjs(startDate).format('MM.DD')} - {dayjs(endDate).format('MM.DD')}
          </Title>
          <Text style={{ color: 'var(--lm-paper-text-secondary)' }}>{yearSubtitle}</Text>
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
              : <span style={{ fontSize: '16px', color: 'var(--lm-paper-text-tertiary)', fontWeight: 'normal' }}>暂无记录</span>
            }
          </div>
          {sleepStats && sleepStats.totalRecords > 0 && (
            <div style={{ fontSize: '12px', color: 'var(--lm-paper-text-secondary)', marginTop: '4px' }}>
              质量: {QUALITY_OPTIONS.find(q => q.value === Math.round(sleepStats.avgQuality))?.label || '未知'} ({sleepStats.avgQuality.toFixed(1)})
            </div>
          )}
        </div>
      </div>

      {/* Charts Section */}
      <Row gutter={24} style={{ marginBottom: '12px' }}>
        <Col span={16}>
          <div style={{ ...cardStyle, height: '320px', display: 'flex', flexDirection: 'column' }}>
            <div style={sectionHeaderStyle}>
              <FigmaIcon name="trend-up" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
              专注趋势
            </div>
            {hasFocusTrendData ? (
              <div style={{ flex: 1, minHeight: 0 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={dailyFocus} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis 
                      dataKey="label" 
                      tick={axisStyle} 
                      axisLine={{ stroke: gridColor }}
                      tickLine={false}
                    />
                    <YAxis 
                      width={44}
                      tick={axisStyle} 
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(val) => val >= 60 ? `${(val/60).toFixed(1)}h` : `${val}m`}
                    />
                    <Tooltip 
                      contentStyle={{ 
                        backgroundColor: 'var(--lm-paper-surface-elevated)',
                        borderColor: 'var(--lm-paper-line)',
                        color: 'var(--lm-paper-text)',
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
                      stroke="var(--lm-paper-accent)"
                      strokeWidth={3}
                      dot={{ fill: 'var(--lm-paper-surface)', stroke: 'var(--lm-paper-accent)', strokeWidth: 2, r: 4 }}
                      activeDot={{ r: 6 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lm-paper-text-tertiary)' }}>
                暂无趋势数据
              </div>
            )}
          </div>
        </Col>
        <Col span={8}>
          <div style={{ ...cardStyle, height: '320px', display: 'flex', flexDirection: 'column' }}>
            <div style={sectionHeaderStyle}>
              <FigmaIcon name="bar-chart" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
              专注分布
            </div>
            {sortedTagDistribution.length > 0 ? (
              <div style={{ flex: 1, minHeight: 0 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={sortedTagDistribution}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={80}
                      paddingAngle={2}
                      dataKey="value"
                      isAnimationActive={false}
                      stroke="none"
                    >
                      {sortedTagDistribution.map((entry, index) => (
                        <Cell key={`${entry.name}-${index}`} fill={chartColors[index % chartColors.length]} />
                      ))}
                    </Pie>
                    <Tooltip 
                      contentStyle={{ 
                        borderRadius: 8, 
                        border: 'none', 
                        boxShadow: '0 4px 12px rgba(0,0,0,0.1)', 
                        background: 'var(--lm-paper-surface-elevated)',
                        color: 'var(--lm-paper-text)'
                      }}
                      itemStyle={{ color: 'var(--lm-paper-text)' }}
                      formatter={(value) => {
                        const n = typeof value === 'number' ? value : Number(value ?? 0);
                        const safe = Number.isFinite(n) ? n : 0;
                        return [formatDurationText(safe), ''];
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lm-paper-text-tertiary)' }}>
                暂无数据
              </div>
            )}
          </div>
        </Col>
      </Row>

      {/* Legend Row */}
      {sortedTagDistribution.length > 0 && (
        <div style={{ ...cardStyle, padding: '16px 20px', marginBottom: '20px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px 24px' }}>
                {sortedTagDistribution.map((entry, index) => {
                    const color = chartColors[index % chartColors.length];
                    const percent = totalTagMinutes > 0 ? Math.round((entry.value / totalTagMinutes) * 100) : 0;
                    return (
                        <div key={`${entry.name}-${index}`} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{ width: 8, height: 8, borderRadius: '50%', background: color }} />
                            <Text style={{ fontSize: 12, color: 'var(--lm-paper-text-secondary)' }}>{entry.name}</Text>
                            <Text strong style={{ fontSize: 12, color: 'var(--lm-paper-text)' }}>{percent}%</Text>
                            <Text style={{ fontSize: 12, color: 'var(--lm-paper-text-tertiary)' }}>({formatDurationText(entry.value)})</Text>
                        </div>
                    );
                })}
            </div>
        </div>
      )}

      {/* Habits Section */}
      <div style={{ marginBottom: '20px' }}>
        <div style={sectionHeaderStyle}>
          <FigmaIcon name="fire" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
          习惯概览
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '12px' }}>
          {habits.map(habit => (
            <div key={habit.id} style={{ 
              backgroundColor: 'var(--lm-paper-bg)',
              borderRadius: '8px',
              padding: '12px',
              borderLeft: `3px solid ${habit.color || 'var(--lm-paper-accent)'}`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              minWidth: 0,
              overflow: 'hidden'
            }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 500, color: 'var(--lm-paper-text)', fontSize: '14px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{habit.title}</div>
                <div style={{ fontSize: '12px', color: 'var(--lm-paper-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                   目标: {habit.goal} {habit.unit}
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                 <div style={{ fontSize: '18px', fontWeight: 700, color: 'var(--lm-paper-accent)', fontVariantNumeric: 'tabular-nums' }}>
                   {habit.completedDays}
                 </div>
                 <div style={{ fontSize: '10px', color: 'var(--lm-paper-text-tertiary)' }}>天达成</div>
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
            <FigmaIcon name="bar-chart" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
            睡眠影响因素
          </div>
          <div style={{ display: 'flex', gap: '20px' }}>
            <div style={{ flex: 1, minWidth: 0, backgroundColor: 'var(--lm-paper-bg)', padding: '16px', borderRadius: '8px', overflow: 'hidden' }}>
              <div style={{ fontSize: '12px', color: 'var(--lm-paper-text-secondary)', marginBottom: '8px' }}>积极因素 (提升质量)</div>
              {sleepStats.influence.positive.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {sleepStats.influence.positive.slice(0, 3).map((item, index) => (
                    <div key={`${item.name}-${index}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                      <span style={{ fontSize: '13px', color: 'var(--lm-paper-text)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                      <span style={{ fontSize: '12px', color: 'var(--lm-paper-accent-strong)', fontWeight: 600, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>+{item.impact.toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              ) : <Text type="secondary" style={{ fontSize: '12px' }}>暂无显著积极因素</Text>}
            </div>
            <div style={{ flex: 1, minWidth: 0, backgroundColor: 'var(--lm-paper-bg)', padding: '16px', borderRadius: '8px', overflow: 'hidden' }}>
              <div style={{ fontSize: '12px', color: 'var(--lm-paper-text-secondary)', marginBottom: '8px' }}>消极因素 (降低质量)</div>
              {sleepStats.influence.negative.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {sleepStats.influence.negative.slice(0, 3).map((item, index) => (
                    <div key={`${item.name}-${index}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                      <span style={{ fontSize: '13px', color: 'var(--lm-paper-text)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                      <span style={{ fontSize: '12px', color: 'var(--lm-paper-danger)', fontWeight: 600, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{item.impact.toFixed(1)}%</span>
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
            <FigmaIcon name="utensils" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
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
              <div style={{ ...statValueStyle, color: 'var(--lm-paper-warn-strong)' }}>{dietStats.takeoutRate}<span style={{fontSize: '14px', marginLeft: 4, fontWeight: 400}}>%</span></div>
            </div>
            <div style={cardStyle}>
              <div style={statLabelStyle}>饮食总支出</div>
              <div style={{ ...statValueStyle, color: 'var(--lm-paper-warn)' }}>{formattedDietCost}<span style={{fontSize: '14px', marginLeft: 4, fontWeight: 400}}>元</span></div>
            </div>
          </div>
        </div>
      )}

      {/* Project Progress Tasks */}
      {progressTasks && progressTasks.length > 0 && (
        <div style={{ marginBottom: '20px' }}>
          <div style={sectionHeaderStyle}>
            <FigmaIcon name="bar-chart" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
            项目进度
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '16px' }}>
            {progressTasks.map(task => {
                const metrics = resolveTaskProgressMetrics(task, endDate, dayStartHour);
                if (!metrics) return null;
                const percent = metrics.percent;
                const projectStatus = getProjectStatus(task, endDate, dayStartHour);
                const isCompleted = projectStatus === 'completed' || percent >= 100;
                const dateSummary = getProjectDateSummary(task, endDate, dayStartHour);

                // Prepare sparkline data if available
                const trendData = task.trend ? task.trend.map((val, idx) => ({ idx, val })) : [];
                const hasSparklineData = trendData.some((point) => Number.isFinite(point.val) && point.val > 0);

                return (
                  <div key={task.id} style={{ 
                    padding: '16px', 
                    backgroundColor: 'var(--lm-paper-bg)',
                    borderRadius: '8px',
                    border: '1px solid var(--lm-paper-line)',
                    borderLeft: `4px solid ${task.color || 'var(--lm-paper-accent)'}`,
                    position: 'relative',
                    overflow: 'hidden'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', position: 'relative', zIndex: 2 }}>
                        <div style={{ maxWidth: '180px' }}>
                          <div style={{
                              fontWeight: 600,
                              color: 'var(--lm-paper-text)',
                              fontSize: '14px',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis'
                          }}>
                              {task.title}
                          </div>
                          {dateSummary && <div style={{ fontSize: '11px', color: 'var(--lm-paper-text-tertiary)', marginTop: 4 }}>{dateSummary}</div>}
                        </div>
                        <span style={{ fontSize: '12px', color: 'var(--lm-paper-text-secondary)', fontWeight: 500 }}>
                            {percent}%
                        </span>
                    </div>
                    
                    {/* Progress Bar */}
                    <div style={{ 
                        height: '6px', 
                        width: '100%', 
                        backgroundColor: 'var(--lm-paper-line)',
                        borderRadius: '3px',
                        overflow: 'hidden',
                        marginBottom: '8px',
                        position: 'relative',
                        zIndex: 2
                    }}>
                        <div style={{ 
                            height: '100%', 
                            width: `${percent}%`, 
                            backgroundColor: isCompleted ? 'var(--lm-paper-accent-strong)' : (task.color || 'var(--lm-paper-accent)'),
                            borderRadius: '3px'
                        }} />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'relative', zIndex: 2 }}>
                       <div style={{ fontSize: '11px', color: 'var(--lm-paper-text-tertiary)' }}>
                          {metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}
                       </div>
                       {hasSparklineData && (
                         <div style={{ width: '60px', height: '20px' }}>
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={trendData}>
                                <Line type="monotone" dataKey="val" stroke={task.color || 'var(--lm-paper-accent)'} strokeWidth={2} dot={false} isAnimationActive={false} />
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
              <FigmaIcon name="sparkle" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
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
              <FigmaIcon name="calendar" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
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
        borderTop: '1px solid var(--lm-paper-line)',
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
            <Text style={{ fontSize: '12px', color: 'var(--lm-paper-text-secondary)', fontWeight: 500 }}>
              LifeManager
            </Text>
        </div>
        <Text type="secondary" style={{ fontSize: '12px', color: 'var(--lm-paper-text-tertiary)' }}>
          {username} • 生成于 {dayjs().format('YYYY-MM-DD HH:mm')}
        </Text>
      </div>
    </div>
  );
};

export default WeeklySummaryExport;
