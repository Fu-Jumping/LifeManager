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
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';

import { getProjectDateSummary, getProjectStatus, shouldShowProjectInStats } from '../services/projectRules';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import { formatDuration } from '../utils/timeUtils';
import { formatLogicalDate, isValidCalendarDate } from '../utils/logicalDate';
import { useTheme, type ThemeMode } from '../context/ThemeContext';
import type { Task } from '../types';
import { QUALITY_OPTIONS } from './Sleep/constants';

export interface RangeSummaryExportProps {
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
  progressTasks?: (Task & { trend?: number[] })[];
  theme?: ThemeMode;
  username?: string;
  dayStartHour?: number;
  logicalToday?: string;
}

// 图表调色属于数据可视化预设，保留固定色值以保证导出长图跨主题一致。
const CHART_COLORS = ['#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#6366F1', '#84CC16', '#F97316'];

const RangeSummaryExport: React.FC<RangeSummaryExportProps> = ({
  startDate,
  endDate,
  stats,
  dailyFocus,
  tagDistribution,
  habits,
  sleepStats,
  dietStats,
  progressTasks,
  theme = 'emerald',
  username = '用户',
  dayStartHour = 0,
  logicalToday,
}) => {
  const { isDarkMode } = useTheme();
  const isDark = isDarkMode || (typeof document !== 'undefined' && document.documentElement.getAttribute('data-color-mode') === 'dark');
  const chartColors = CHART_COLORS;
  const axisStyle = {
    fontSize: '10px',
    fill: 'var(--lm-paper-text-secondary)',
    fontFamily: 'sans-serif',
  };
  // 浅色导出保留清晰浅灰网格线，深色模式下使用自适应纸面分隔色。
  const gridColor = isDark ? 'var(--lm-paper-line)' : '#E5E7EB';
  const startYear = dayjs(startDate).format('YYYY');
  const endYear = dayjs(endDate).format('YYYY');
  const yearSubtitle = startYear === endYear ? startYear : `${startYear} - ${endYear}`;

  const containerStyle: React.CSSProperties = {
    width: '900px',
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
    const duration = formatDuration(minutes);
    return duration.unit === 'h' ? `${duration.value}h` : `${duration.value}m`;
  };

  const hasFocusTrendData = dailyFocus.some((item) => Number.isFinite(item.value) && item.value > 0);
  const sortedTagDistribution = [...tagDistribution]
    .filter((entry) => Number.isFinite(entry.value) && entry.value > 0)
    .sort((a, b) => b.value - a.value);
  const totalTagMinutes = sortedTagDistribution.reduce((sum, item) => sum + item.value, 0);
  const formattedDietCost = dietStats ? Math.round(dietStats.totalCost * 100) / 100 : 0;
  const resolvedLogicalToday = logicalToday && isValidCalendarDate(logicalToday)
    ? logicalToday
    : formatLogicalDate(undefined, dayStartHour);
  const progressAsOfDate = endDate > resolvedLogicalToday ? resolvedLogicalToday : endDate;
  const visibleProgressTasks = (progressTasks ?? []).filter((task) => shouldShowProjectInStats(task));

  return (
    <div
      id="range-summary-export"
      data-testid="range-summary-export"
      style={containerStyle}
      data-theme={theme}
    >
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: '8px',
          background: 'linear-gradient(90deg, var(--lm-paper-accent), var(--lm-paper-accent-hover))',
        }}
      />

      <div style={{ marginBottom: '32px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div
            style={{
              fontSize: '12px',
              letterSpacing: '2px',
              textTransform: 'uppercase',
              color: 'var(--lm-paper-accent)',
              fontWeight: 700,
              marginBottom: '4px',
            }}
          >
            数据概览
          </div>
          <Title level={2} style={{ margin: 0, color: 'var(--lm-paper-text)' }}>
            区间总结
          </Title>
        </div>
        <div style={{ textAlign: 'right' }}>
          <Title level={4} style={{ margin: 0, color: 'var(--lm-paper-text)' }}>
            {startDate} ~ {endDate}
          </Title>
          <Text style={{ color: 'var(--lm-paper-text-secondary)' }}>
            {yearSubtitle}
          </Text>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '20px', marginBottom: '32px' }}>
        <div style={cardStyle}>
          <div style={statLabelStyle}>区间总专注</div>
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
            {sleepStats && sleepStats.totalRecords > 0 ? (
              formatDurationText(sleepStats.avgDuration)
            ) : (
              <span style={{ fontSize: '16px', color: 'var(--lm-paper-text-tertiary)', fontWeight: 'normal' }}>暂无记录</span>
            )}
          </div>
          {sleepStats && sleepStats.totalRecords > 0 && (
            <div style={{ fontSize: '12px', color: 'var(--lm-paper-text-secondary)', marginTop: '4px' }}>
              质量: {QUALITY_OPTIONS.find((option) => option.value === Math.round(sleepStats.avgQuality))?.label || '未知'} ({sleepStats.avgQuality.toFixed(1)})
            </div>
          )}
        </div>
      </div>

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
                      interval={Math.max(Math.ceil(dailyFocus.length / 8) - 1, 0)}
                    />
                    <YAxis
                      width={44}
                      tick={axisStyle}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(value) => (value >= 60 ? `${(value / 60).toFixed(1)}h` : `${value}m`)}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--lm-paper-surface-elevated)',
                        borderColor: 'var(--lm-paper-line)',
                        color: 'var(--lm-paper-text)',
                        borderRadius: '8px',
                      }}
                      formatter={(value) => {
                        const normalized = typeof value === 'number' ? value : Number(value ?? 0);
                        const safe = Number.isFinite(normalized) ? normalized : 0;
                        return [formatDurationText(safe), '专注时长'];
                      }}
                      labelFormatter={(label) => `日期: ${label}`}
                    />
                    <Line
                      type="monotone"
                      dataKey="value"
                      stroke="var(--lm-paper-accent)"
                      strokeWidth={2}
                      dot={dailyFocus.length <= 1 ? { r: 4, fill: 'var(--lm-paper-accent)', strokeWidth: 0 } : false}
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
                        color: 'var(--lm-paper-text)',
                      }}
                      itemStyle={{ color: 'var(--lm-paper-text)' }}
                      formatter={(value) => {
                        const normalized = typeof value === 'number' ? value : Number(value ?? 0);
                        const safe = Number.isFinite(normalized) ? normalized : 0;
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

      {sortedTagDistribution.length > 0 && (
        <div style={{ ...cardStyle, padding: '16px 20px', marginBottom: '20px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px 24px' }}>
            {sortedTagDistribution.map((entry, index) => {
              const percent = totalTagMinutes > 0 ? Math.round((entry.value / totalTagMinutes) * 100) : 0;

              return (
                <div key={`${entry.name}-${index}`} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ width: 8, height: 8, borderRadius: '50%', background: chartColors[index % chartColors.length] }} />
                  <Text style={{ fontSize: 12, color: 'var(--lm-paper-text-secondary)' }}>{entry.name}</Text>
                  <Text strong style={{ fontSize: 12, color: 'var(--lm-paper-text)' }}>{percent}%</Text>
                  <Text style={{ fontSize: 12, color: 'var(--lm-paper-text-tertiary)' }}>({formatDurationText(entry.value)})</Text>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div style={{ marginBottom: '20px' }}>
        <div style={sectionHeaderStyle}>
          <FigmaIcon name="fire" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
          习惯概览
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '12px' }}>
          {habits.map((habit) => (
            <div
              key={habit.id}
              style={{
                backgroundColor: 'var(--lm-paper-bg)',
                borderRadius: '8px',
                padding: '12px',
                borderLeft: `3px solid ${habit.color || 'var(--lm-paper-accent)'}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                minWidth: 0,
                overflow: 'hidden',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 500, color: 'var(--lm-paper-text)', fontSize: '14px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{habit.title}</div>
                <div style={{ fontSize: '12px', color: 'var(--lm-paper-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  目标: {habit.goal} {habit.unit}
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '18px', fontWeight: 700, color: 'var(--lm-paper-accent)', fontVariantNumeric: 'tabular-nums' }}>{habit.completedDays}</div>
                <div style={{ fontSize: '10px', color: 'var(--lm-paper-text-tertiary)' }}>天达成</div>
              </div>
            </div>
          ))}
          {habits.length === 0 && <Text type="secondary">该区间无习惯记录</Text>}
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

      {dietStats && (
        <div style={{ marginBottom: '20px' }}>
          <div style={sectionHeaderStyle}>
            <FigmaIcon name="utensils" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
            饮食健康
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '20px' }}>
            <div style={cardStyle}>
              <div style={statLabelStyle}>区间总饮水</div>
              <div style={statValueStyle}>
                {dietStats.totalWater}
                <span style={{ fontSize: '14px', marginLeft: 4, fontWeight: 400 }}>ml</span>
              </div>
            </div>
            <div style={cardStyle}>
              <div style={statLabelStyle}>记录用餐次数</div>
              <div style={statValueStyle}>
                {dietStats.totalMeals}
                <span style={{ fontSize: '14px', marginLeft: 4, fontWeight: 400 }}>次</span>
              </div>
            </div>
            <div style={cardStyle}>
              <div style={statLabelStyle}>外卖比例</div>
              <div style={{ ...statValueStyle, color: 'var(--lm-paper-warn-strong)' }}>
                {dietStats.takeoutRate}
                <span style={{ fontSize: '14px', marginLeft: 4, fontWeight: 400 }}>%</span>
              </div>
            </div>
            <div style={cardStyle}>
              <div style={statLabelStyle}>饮食总支出</div>
              <div style={{ ...statValueStyle, color: 'var(--lm-paper-warn)' }}>
                {formattedDietCost}
                <span style={{ fontSize: '14px', marginLeft: 4, fontWeight: 400 }}>元</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {visibleProgressTasks.length > 0 && (
        <div style={{ marginBottom: '20px' }}>
          <div style={sectionHeaderStyle}>
            <FigmaIcon name="bar-chart" size={16} style={{ color: 'var(--lm-paper-accent)' }} />
            项目进度
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '16px' }}>
            {visibleProgressTasks.map((task) => {
              const metrics = resolveTaskProgressMetrics(task, progressAsOfDate, dayStartHour);
              if (!metrics) {
                return null;
              }
              const percent = metrics.percent;
              const projectStatus = getProjectStatus(task, progressAsOfDate, dayStartHour);
              const isCompleted = projectStatus === 'completed' || percent >= 100;
              const dateSummary = getProjectDateSummary(task, progressAsOfDate, dayStartHour);

              return (
                <div
                  key={task.id}
                  data-project-status={projectStatus}
                  style={{
                    padding: '16px',
                    backgroundColor: 'var(--lm-paper-bg)',
                    borderRadius: '8px',
                    border: '1px solid var(--lm-paper-line)',
                    borderLeft: `4px solid ${task.color || 'var(--lm-paper-accent)'}`,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <div style={{ maxWidth: '180px' }}>
                      <div
                        style={{
                          fontWeight: 600,
                          color: 'var(--lm-paper-text)',
                          fontSize: '14px',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {task.title}
                      </div>
                      {dateSummary && <div style={{ fontSize: '11px', color: 'var(--lm-paper-text-tertiary)', marginTop: 4 }}>{dateSummary}</div>}
                    </div>
                    <span style={{ fontSize: '12px', color: 'var(--lm-paper-text-secondary)', fontWeight: 500 }}>{percent}%</span>
                  </div>

                  <div
                    style={{
                      height: '6px',
                      width: '100%',
                      backgroundColor: 'var(--lm-paper-line)',
                      borderRadius: '3px',
                      overflow: 'hidden',
                      marginBottom: '8px',
                    }}
                  >
                    <div
                      style={{
                        height: '100%',
                        width: `${percent}%`,
                        backgroundColor: isCompleted ? 'var(--lm-paper-accent-strong)' : (task.color || 'var(--lm-paper-accent)'),
                        borderRadius: '3px',
                      }}
                    />
                  </div>

                  <div style={{ fontSize: '11px', color: 'var(--lm-paper-text-tertiary)' }}>
                    {metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div
        style={{
          marginTop: '20px',
          paddingTop: '16px',
          borderTop: '1px solid var(--lm-paper-line)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            data-testid="range-summary-export-brand-icon"
            style={{ width: '24px', height: '24px', borderRadius: '6px', display: 'block', flexShrink: 0 }}
          >
            <rect width="24" height="24" rx="6" fill="var(--lm-paper-accent)" />
            <path
              d="M12.2 6.2C8.9 6.6 6.8 9.2 7 12.6C7.1 14.5 8.1 16.2 9.7 17.2C10.9 14.7 12.6 12.5 15.1 11.1C13.3 13 12 15.1 11.2 17.7C14.4 17.9 17.2 15.6 17.4 12.1C17.6 9.1 15.5 6.4 12.2 6.2Z"
              fill="#FFFFFF"
            />
          </svg>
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

export default RangeSummaryExport;
