import React, { useMemo } from 'react';
import dayjs from 'dayjs';
import { getProjectDateSummary, getProjectStatus } from '../services/projectRules';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import { formatLogicalDate, isValidCalendarDate } from '../utils/logicalDate';
import { useTheme, type ThemeMode } from '../context/ThemeContext';
import type { Task } from '../types';
import {
  ExportDurationValue,
  ExportHealthSummaryGrid,
  ExportPosterFooter,
  ExportPosterShell,
} from './summary-export/ExportPosterShell';
import {
  computeInclusiveDayCount,
  formatExportDurationPlain,
  formatExportYearHeader,
  formatRangeShortSpan,
  resolveSleepQualityLabel,
} from './summary-export/exportFormatters';
import {
  AreaTrendChart,
  CalendarHeatmap,
  ExportSectionIcon,
  FocusDonutChart,
  ProjectSparkline,
} from './summary-export/exportSvgCharts';
import {
  getExportPalette,
  resolveExportColorMode,
  resolveExportTheme,
  type ExportColorMode,
} from './summary-export/exportThemeTokens';

export interface MonthlySummaryExportProps {
  startDate: string;
  endDate: string;
  stats: {
    totalFocus: number;
    avgFocus: number;
    completionRate: string;
    completionDetail?: string;
    elapsedDays?: number;
  };
  dailyFocus: { date: string; value: number; label: string }[];
  tagDistribution: { name: string; value: number }[];
  habits: {
    id: string;
    title: string;
    completedDays: number;
    dueDays?: number;
    goal: number;
    unit: string;
    color?: string;
    totalDays?: number;
  }[];
  sleepStats?: {
    avgDuration: number;
    avgQuality: number | null;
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
  progressTasks?: (Task & { trend?: number[]; metricsScope?: 'as_of' | 'current' })[];
  theme?: ThemeMode;
  colorMode?: ExportColorMode;
  username?: string;
  dayStartHour?: number;
  startOfWeek?: 0 | 1;
  logicalToday?: string;
}

const MonthlySummaryExport: React.FC<MonthlySummaryExportProps> = ({
  startDate,
  endDate,
  stats,
  dailyFocus,
  tagDistribution,
  habits,
  sleepStats,
  dietStats,
  progressTasks,
  theme,
  colorMode,
  username: _username = '用户',
  dayStartHour = 0,
  startOfWeek = 1,
  logicalToday,
}) => {
  const themeCtx = useTheme();
  const resolvedTheme = resolveExportTheme(theme, themeCtx.currentTheme);
  const resolvedColorMode = resolveExportColorMode(colorMode, themeCtx.isDarkMode);
  const palette = useMemo(
    () => getExportPalette(resolvedTheme, resolvedColorMode),
    [resolvedTheme, resolvedColorMode],
  );

  const dayCount = computeInclusiveDayCount(startDate, endDate);
  const elapsedDays = stats.elapsedDays !== undefined && stats.elapsedDays >= 0 && stats.elapsedDays < dayCount
    ? stats.elapsedDays
    : undefined;
  const effectiveToday = useMemo(() => {
    const resolvedToday = logicalToday && isValidCalendarDate(logicalToday)
      ? logicalToday
      : formatLogicalDate(new Date(), dayStartHour);
    return endDate > resolvedToday ? resolvedToday : endDate;
  }, [dayStartHour, endDate, logicalToday]);
  const parsedStart = dayjs(startDate);
  const issueBadge = parsedStart.isValid() ? parsedStart.format('YYYY 年 MM 月刊') : '月刊';

  const sortedTags = useMemo(
    () =>
      tagDistribution
        .filter((item) => Number.isFinite(item.value) && item.value > 0)
        .slice()
        .sort((a, b) => b.value - a.value),
    [tagDistribution],
  );

  const resolvedProjects = useMemo(
    () =>
      (progressTasks || [])
        .map((task) => ({
          task,
          status: getProjectStatus(task, effectiveToday, dayStartHour),
          metrics: resolveTaskProgressMetrics(task, effectiveToday, dayStartHour),
        }))
        .filter(
          (item): item is {
            task: Task & { trend?: number[]; metricsScope?: 'as_of' | 'current' };
            status: ReturnType<typeof getProjectStatus>;
            metrics: NonNullable<ReturnType<typeof resolveTaskProgressMetrics>>;
          } => item.metrics !== null,
        ),
    [dayStartHour, effectiveToday, progressTasks],
  );

  const activeProjectCount = resolvedProjects.filter(({ status }) => status === 'in_progress').length;
  const projectSectionMeta = activeProjectCount === resolvedProjects.length
    ? `${resolvedProjects.length} 个进行中项目`
    : activeProjectCount > 0
      ? `共 ${resolvedProjects.length} 个项目 · ${activeProjectCount} 个进行中`
      : `共 ${resolvedProjects.length} 个项目`;

  const hasRatedSleepQuality = Boolean(
    sleepStats
    && sleepStats.totalRecords > 0
    && typeof sleepStats.avgQuality === 'number'
    && Number.isFinite(sleepStats.avgQuality)
    && sleepStats.avgQuality > 0,
  );

  const hasHealthSummary = Boolean(
    dietStats
    || (sleepStats?.influence && (sleepStats.influence.positive.length > 0 || sleepStats.influence.negative.length > 0)),
  );

  return (
    <ExportPosterShell
      id="monthly-summary-export"
      testId="monthly-summary-export"
      theme={resolvedTheme}
      colorMode={resolvedColorMode}
      palette={palette}
    >
      <header className="lm-export-hero">
        <div className="lm-export-hero__left">
          <div className="lm-export-issue-row">
            <span className="lm-export-issue-badge">{issueBadge}</span>
            <span className="lm-export-issue-sep" aria-hidden="true">·</span>
            <span className="lm-export-issue-meta">全月 {dayCount} 天沉淀</span>
          </div>
          <h1 className="lm-export-title">本月总结</h1>
        </div>
        <div className="lm-export-hero__date">
          <span className="lm-export-hero__date-sub">统计周期</span>
          <div className="lm-export-hero__range-big">{formatRangeShortSpan(startDate, endDate)}</div>
          <span className="lm-export-hero__date-sub">{formatExportYearHeader(startDate, endDate)}</span>
        </div>
      </header>

      <section className="lm-export-kpi-strip" aria-label="月度核心指标">
        <div className="lm-export-kpi-cell">
          <div className="lm-export-kpi-cell__copy">
            <span className="lm-export-kpi-cell__label">总专注时长</span>
            <span className="lm-export-kpi-cell__value">
              <ExportDurationValue minutes={stats.totalFocus} />
            </span>
            <span className="lm-export-kpi-cell__sub">
              {elapsedDays !== undefined ? `已过 ${elapsedDays}/${dayCount} 天` : `共 ${dayCount} 天`}
            </span>
          </div>
        </div>
        <div className="lm-export-kpi-cell">
          <div className="lm-export-kpi-cell__copy">
            <span className="lm-export-kpi-cell__label">日均专注</span>
            <span className="lm-export-kpi-cell__value">
              <ExportDurationValue minutes={stats.avgFocus} />
            </span>
            <span className="lm-export-kpi-cell__sub">
              {elapsedDays !== undefined ? `已过 ${elapsedDays}/${dayCount} 天均值` : '每日均值'}
            </span>
          </div>
        </div>
        <div className="lm-export-kpi-cell">
          <div className="lm-export-kpi-cell__copy">
            <span className="lm-export-kpi-cell__label">任务完成率</span>
            <span className="lm-export-kpi-cell__value">{stats.completionRate}</span>
            {stats.completionDetail ? (
              <span className="lm-export-kpi-cell__sub">{stats.completionDetail}</span>
            ) : null}
          </div>
        </div>
        <div className="lm-export-kpi-cell">
          <div className="lm-export-kpi-cell__copy">
            <span className="lm-export-kpi-cell__label">平均睡眠</span>
            <span className="lm-export-kpi-cell__value">
              {sleepStats && sleepStats.totalRecords > 0 ? (
                <ExportDurationValue minutes={sleepStats.avgDuration} />
              ) : (
                <span className="lm-export-unit">未记录</span>
              )}
            </span>
            <span className="lm-export-kpi-cell__sub">
              {sleepStats && sleepStats.totalRecords > 0
                ? (hasRatedSleepQuality && typeof sleepStats.avgQuality === 'number'
                    ? `${sleepStats.avgQuality.toFixed(1)} 分 · ${resolveSleepQualityLabel(sleepStats.avgQuality)}`
                    : '暂无评分')
                : '暂无睡眠样本'}
            </span>
          </div>
        </div>
      </section>

      <section className="lm-export-charts-two-col">
        <CalendarHeatmap
          startDate={startDate}
          endDate={endDate}
          dailyFocus={dailyFocus}
          startOfWeek={startOfWeek}
          palette={palette}
        />
        <div className="lm-export-tint-block">
          <div className="lm-export-tint-block__head">
            <span className="lm-export-tint-block__title">专注分布</span>
            <span className="lm-export-tint-block__meta">{sortedTags.length} 个标签</span>
          </div>
          <FocusDonutChart items={sortedTags} totalMinutes={stats.totalFocus} palette={palette} />
        </div>
      </section>

      <section className="lm-export-tint-block">
        <div className="lm-export-tint-block__head">
          <span className="lm-export-tint-block__title">{dayCount} 日专注趋势</span>
          <span className="lm-export-tint-block__meta">
            虚线为日均 {formatExportDurationPlain(stats.avgFocus)}
          </span>
        </div>
        <AreaTrendChart
          days={dailyFocus}
          avgMinutes={stats.avgFocus}
          palette={palette}
          gradientId="lm-export-monthly-area"
        />
      </section>

      {habits.length > 0 ? (
        <section className="lm-export-section lm-export-section--ruled">
          <div className="lm-export-sec-head">
            <div className="lm-export-sec-head__left">
              <ExportSectionIcon kind="habit" color={palette.accent} />
              <h2 className="lm-export-sec-head__title">习惯月度坚持度</h2>
            </div>
            <span className="lm-export-sec-head__meta">统计天数 {elapsedDays ?? dayCount} 天</span>
          </div>
          <div className="lm-export-monthly-habits-grid">
            {habits.map((h) => {
              const denominator = typeof h.dueDays === 'number' ? h.dueDays : (h.totalDays ?? elapsedDays ?? dayCount);
              const hasDueDays = denominator > 0;
              const pct = hasDueDays
                ? Math.max(0, Math.min(100, Math.round((h.completedDays / denominator) * 100)))
                : 0;
              return (
                <div className="lm-export-monthly-habit-item" key={h.id}>
                  <div className="lm-export-monthly-habit-item__top">
                    <strong>{h.title}</strong>
                    <span>{hasDueDays ? `${h.completedDays} / ${denominator} 天 · ${pct}%` : '无到期日'}</span>
                  </div>
                  <div className="lm-export-progress-track">
                    <div className="lm-export-progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {resolvedProjects.length > 0 ? (
        <section className="lm-export-section lm-export-section--ruled">
          <div className="lm-export-sec-head">
            <div className="lm-export-sec-head__left">
              <ExportSectionIcon kind="project" color={palette.accent} />
              <h2 className="lm-export-sec-head__title">项目推进</h2>
            </div>
            <span className="lm-export-sec-head__meta">{projectSectionMeta}</span>
          </div>
          <div className="lm-export-projects-grid">
            {resolvedProjects.map(({ task, status, metrics }) => {
              const pct = Math.max(0, Math.min(100, Math.round(metrics.percent)));
              const isCompleted = status === 'completed';
              const dateSummary = getProjectDateSummary(task, effectiveToday, dayStartHour);
              return (
                <div className="lm-export-project-card" key={task.id} data-project-status={status}>
                  <div className="lm-export-project-card__top">
                    <div>
                      <div className={`lm-export-project-card__title${isCompleted ? ' is-done' : ''}`}>
                        {task.title}
                      </div>
                      {dateSummary ? (
                        <div className="lm-export-project-card__date">{dateSummary}</div>
                      ) : null}
                    </div>
                    <span className="lm-export-project-card__pct">{pct}%</span>
                  </div>
                  <div className="lm-export-progress-track">
                    <div className="lm-export-progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="lm-export-project-card__foot">
                    <span>{metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}</span>
                    <ProjectSparkline values={task.trend} palette={palette} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {hasHealthSummary ? (
        <section className="lm-export-section lm-export-section--ruled">
          <div className="lm-export-sec-head">
            <div className="lm-export-sec-head__left">
              <ExportSectionIcon kind="health" color={palette.accent} />
              <h2 className="lm-export-sec-head__title">睡眠与饮食观察</h2>
            </div>
            <span className="lm-export-sec-head__meta">客观汇总</span>
          </div>
          <ExportHealthSummaryGrid
            sleepStats={sleepStats ? { ...sleepStats, avgQuality: sleepStats.avgQuality ?? 0 } : undefined}
            dietStats={dietStats}
            periodDays={elapsedDays ?? dayCount}
          />
        </section>
      ) : null}

      <ExportPosterFooter />
    </ExportPosterShell>
  );
};

export default MonthlySummaryExport;
