import React, { useMemo } from 'react';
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
import { ExportMarkdownContent } from './summary-export/ExportMarkdownContent';
import {
  computeInclusiveDayCount,
  formatExportDurationPlain,
  formatExportIsoWeekBadge,
  formatExportYearHeader,
  formatRangeShortSpan,
  formatShortDayTick,
  resolveSleepQualityLabel,
} from './summary-export/exportFormatters';
import {
  DailyBarTrendChart,
  ExportCheckmarkSvg,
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

export type WeeklyHabitDayState = 'done' | 'missed' | 'not_due';

export interface WeeklyAiReflectionSummary {
  observations: Array<{
    dimension: string;
    status: string;
    text: string;
    evidence?: string;
  }>;
  action?: string;
  actionAccepted?: boolean;
  encouragement?: string;
  windowStart?: string;
  windowEnd?: string;
  isExactMatch?: boolean;
}

export interface WeeklySummaryExportProps {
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
    dailyChecks?: boolean[];
    dailyStates?: WeeklyHabitDayState[];
    dayStates?: WeeklyHabitDayState[];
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
  reviewContent: string;
  nextWeekPlan: string;
  progressTasks?: (Task & { trend?: number[]; metricsScope?: 'as_of' | 'current' })[];
  aiReflection?: WeeklyAiReflectionSummary;
  usedSnapshotFallback?: boolean;
  theme?: ThemeMode;
  colorMode?: ExportColorMode;
  username?: string;
  dayStartHour?: number;
  startOfWeek?: 0 | 1;
  logicalToday?: string;
}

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
  aiReflection,
  usedSnapshotFallback = false,
  theme,
  colorMode,
  username: _username = '用户',
  dayStartHour = 0,
  startOfWeek,
  logicalToday,
}) => {
  const themeCtx = useTheme();
  const resolvedTheme = resolveExportTheme(theme, themeCtx.currentTheme);
  const resolvedColorMode = resolveExportColorMode(colorMode, themeCtx.isDarkMode);
  const palette = useMemo(
    () => getExportPalette(resolvedTheme, resolvedColorMode),
    [resolvedTheme, resolvedColorMode],
  );

  const sortedTags = useMemo(
    () =>
      tagDistribution
        .filter((item) => Number.isFinite(item.value) && item.value > 0)
        .slice()
        .sort((a, b) => b.value - a.value),
    [tagDistribution],
  );

  const calendarDayCount = isValidCalendarDate(startDate) && isValidCalendarDate(endDate)
    ? computeInclusiveDayCount(startDate, endDate)
    : 0;
  const dayCount = Math.max(1, calendarDayCount || dailyFocus.length || 7);
  const elapsedDays = stats.elapsedDays !== undefined && stats.elapsedDays >= 0 && stats.elapsedDays < dayCount
    ? stats.elapsedDays
    : undefined;
  const hasDailyMatrix =
    dayCount <= 14
    && dailyFocus.length > 0
    && dailyFocus.length <= 14
    && habits.some(
      (h) =>
        (Array.isArray(h.dailyStates) && h.dailyStates.length > 0)
        || (Array.isArray(h.dayStates) && h.dayStates.length > 0)
        || (Array.isArray(h.dailyChecks) && h.dailyChecks.length > 0),
    );
  const isCompactHabitMatrix = hasDailyMatrix && dailyFocus.length > 10;
  const hasReview = Boolean(reviewContent.trim() || nextWeekPlan.trim());

  const effectiveProgressDate = useMemo(() => {
    const resolvedToday = logicalToday && isValidCalendarDate(logicalToday)
      ? logicalToday
      : formatLogicalDate(new Date(), dayStartHour);
    return endDate > resolvedToday ? resolvedToday : endDate;
  }, [dayStartHour, endDate, logicalToday]);

  const resolvedProjects = useMemo(
    () =>
      (progressTasks || [])
        .map((task) => ({
          task,
          status: getProjectStatus(task, effectiveProgressDate, dayStartHour),
          metrics: resolveTaskProgressMetrics(task, effectiveProgressDate, dayStartHour),
        }))
        .filter(
          (item): item is {
            task: Task & { trend?: number[]; metricsScope?: 'as_of' | 'current' };
            status: ReturnType<typeof getProjectStatus>;
            metrics: NonNullable<ReturnType<typeof resolveTaskProgressMetrics>>;
          } => item.metrics !== null,
        ),
    [dayStartHour, effectiveProgressDate, progressTasks],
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
  const hasDailyFocusData = dailyFocus.some((d) => Number.isFinite(d.value) && d.value > 0);
  const showSnapshotFallbackHint = Boolean(usedSnapshotFallback && !hasDailyFocusData);
  const aiReflectionIsNonExact = Boolean(
    aiReflection?.windowStart
    && aiReflection?.windowEnd
    && (
      aiReflection.isExactMatch === false
      || aiReflection.windowStart !== startDate
      || aiReflection.windowEnd !== endDate
    ),
  );
  const aiReflectionMeta = aiReflectionIsNonExact && aiReflection?.windowStart && aiReflection?.windowEnd
    ? `基于 ${aiReflection.windowStart} ~ ${aiReflection.windowEnd} 周期记录整理`
    : '由 AI 助手基于本周真实记录整理';

  const hasHealthSummary = Boolean(
    dietStats
    || (sleepStats?.influence && (sleepStats.influence.positive.length > 0 || sleepStats.influence.negative.length > 0)),
  );

  return (
    <ExportPosterShell
      id="weekly-summary-export"
      testId="weekly-summary-export"
      theme={resolvedTheme}
      colorMode={resolvedColorMode}
      palette={palette}
    >
      <header className="lm-export-hero">
        <div className="lm-export-hero__left">
          <div className="lm-export-issue-row">
            <span className="lm-export-issue-badge">{formatExportIsoWeekBadge(startDate, { endDate, startOfWeek })}</span>
            <span className="lm-export-issue-sep" aria-hidden="true">·</span>
            <span className="lm-export-issue-meta">{dayCount} 天成长复盘</span>
          </div>
          <h1 className="lm-export-title">本周总结</h1>
        </div>
        <div className="lm-export-hero__date">
          <span className="lm-export-hero__date-sub">统计周期</span>
          <div className="lm-export-hero__range-big">{formatRangeShortSpan(startDate, endDate)}</div>
          <span className="lm-export-hero__date-sub">{formatExportYearHeader(startDate, endDate)}</span>
        </div>
      </header>

      <section className="lm-export-kpi-strip" aria-label="周期核心指标">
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
        <div className="lm-export-tint-block">
          <div className="lm-export-tint-block__head">
            <span className="lm-export-tint-block__title">{dayCount} 日专注节奏</span>
            <span className="lm-export-tint-block__meta">
              虚线为日均 {formatExportDurationPlain(stats.avgFocus)}
            </span>
          </div>
          {showSnapshotFallbackHint ? (
            <div className="lm-export-empty" data-testid="weekly-export-snapshot-fallback-hint">
              历史汇总快照，无逐日明细
            </div>
          ) : (
            <DailyBarTrendChart days={dailyFocus} avgMinutes={stats.avgFocus} palette={palette} />
          )}
        </div>
        <div className="lm-export-tint-block">
          <div className="lm-export-tint-block__head">
            <span className="lm-export-tint-block__title">专注分布</span>
            <span className="lm-export-tint-block__meta">{sortedTags.length} 个标签</span>
          </div>
          {usedSnapshotFallback && sortedTags.length === 0 ? (
            <div className="lm-export-empty">历史汇总快照，无逐日明细</div>
          ) : (
            <FocusDonutChart items={sortedTags} totalMinutes={stats.totalFocus} palette={palette} />
          )}
        </div>
      </section>

      {habits.length > 0 ? (
        <section className="lm-export-section lm-export-section--ruled">
          <div className="lm-export-sec-head">
            <div className="lm-export-sec-head__left">
              <ExportSectionIcon kind="habit" color={palette.accent} />
              <h2 className="lm-export-sec-head__title">习惯打卡节奏</h2>
            </div>
            <span className="lm-export-sec-head__meta">
              {hasDailyMatrix ? '逐日完成情况' : `统计周期 ${elapsedDays ?? dayCount} 天`}
            </span>
          </div>
          {hasDailyMatrix ? (
            <table className={`lm-export-habit-matrix${isCompactHabitMatrix ? ' lm-export-habit-matrix--compact' : ''}`}>
              <thead>
                <tr>
                  <th>习惯名称</th>
                  {dailyFocus.map((day) => (
                    <th key={day.date}>{formatShortDayTick(day.label, day.date)}</th>
                  ))}
                  <th>达成</th>
                </tr>
              </thead>
              <tbody>
                {habits.map((h) => {
                  const explicitStates = Array.isArray(h.dailyStates) && h.dailyStates.length > 0
                    ? h.dailyStates
                    : (Array.isArray(h.dayStates) && h.dayStates.length > 0 ? h.dayStates : null);
                  const states: WeeklyHabitDayState[] = dailyFocus.map((_, idx) => {
                    if (explicitStates) {
                      const state = explicitStates[idx];
                      if (state === 'done' || state === 'missed' || state === 'not_due') {
                        return state;
                      }
                      return 'not_due';
                    }
                    return h.dailyChecks?.[idx] ? 'done' : 'missed';
                  });
                  const doneCount = states.filter((state) => state === 'done').length;
                  return (
                    <tr key={h.id}>
                      <td>
                        {h.title}
                        <span className="lm-export-habit-matrix__sub">
                          目标 {h.goal}{h.unit}
                        </span>
                      </td>
                      {states.map((state, idx) => (
                        <td key={idx}>
                          <span
                            className={`lm-export-matrix-cell${state === 'done' ? ' is-done' : state === 'not_due' ? ' is-not-due' : ' is-missed'}`}
                            data-habit-state={state}
                            aria-label={state === 'done' ? '已打卡' : state === 'not_due' ? '未到期' : '未打卡'}
                          >
                            {state === 'done' ? (
                              <ExportCheckmarkSvg
                                color={palette.onAccent}
                                size={isCompactHabitMatrix ? 12 : 14}
                                strokeWidth={3.2}
                              />
                            ) : state === 'not_due' ? (
                              <span className="lm-export-matrix-cell__not-due-dot" aria-hidden="true" />
                            ) : null}
                          </span>
                        </td>
                      ))}
                      <td>
                        {typeof h.dueDays === 'number'
                          ? (h.dueDays > 0 ? `${doneCount}/${h.dueDays} 天` : '无到期日')
                          : `${doneCount}/${dailyFocus.length} 天`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="lm-export-monthly-habits-grid">
              {habits.map((h) => {
                const completedDays = Number.isFinite(h.completedDays) ? h.completedDays : 0;
                const denominator = typeof h.dueDays === 'number' && Number.isFinite(h.dueDays)
                  ? h.dueDays
                  : (elapsedDays ?? dayCount);
                const hasDueDays = denominator > 0;
                const pct = hasDueDays
                  ? Math.max(0, Math.min(100, Math.round((completedDays / denominator) * 100)))
                  : 0;
                return (
                  <div className="lm-export-monthly-habit-item" key={h.id}>
                    <div className="lm-export-monthly-habit-item__top">
                      <strong>{h.title}</strong>
                      <span>{hasDueDays ? `${completedDays} / ${denominator} 天 · ${pct}%` : '无到期日'}</span>
                    </div>
                    <div className="lm-export-progress-track">
                      <div className="lm-export-progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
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
              const safePercent = Number.isFinite(metrics.percent) ? metrics.percent : 0;
              const pct = Math.max(0, Math.min(100, Math.round(safePercent)));
              const isCompleted = status === 'completed';
              const dateSummary = getProjectDateSummary(task, effectiveProgressDate, dayStartHour);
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

      {hasReview ? (
        <section className="lm-export-section lm-export-section--ruled">
          <div className="lm-export-sec-head">
            <div className="lm-export-sec-head__left">
              <ExportSectionIcon kind="review" color={palette.accent} />
              <h2 className="lm-export-sec-head__title">本周复盘与下周计划</h2>
            </div>
            <span className="lm-export-sec-head__meta">本人手写记录</span>
          </div>
          <div className="lm-export-review-two-col">
            <div className="lm-export-review-pane">
              <div className="lm-export-review-pane__title">本周复盘</div>
              {reviewContent.trim() ? (
                <ExportMarkdownContent markdown={reviewContent} palette={palette} />
              ) : (
                <div className="lm-export-empty">暂无复盘记录</div>
              )}
            </div>
            <div className="lm-export-review-pane">
              <div className="lm-export-review-pane__title">下周计划</div>
              {nextWeekPlan.trim() ? (
                <ExportMarkdownContent markdown={nextWeekPlan} palette={palette} />
              ) : (
                <div className="lm-export-empty">暂无下周计划</div>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {aiReflection && aiReflection.observations.length > 0 ? (
        <section className="lm-export-ai-box">
          <div className="lm-export-sec-head">
            <div className="lm-export-sec-head__left">
              <ExportSectionIcon kind="spark" color={palette.accent} />
              <h2 className="lm-export-sec-head__title">AI 周复盘摘要</h2>
            </div>
            <span className="lm-export-sec-head__meta">{aiReflectionMeta}</span>
          </div>
          <div className="lm-export-ai-obs-grid">
            {aiReflection.observations.map((obs, idx) => (
              <div className="lm-export-ai-obs-item" key={`${obs.dimension}-${idx}`}>
                <div className="lm-export-ai-obs-item__meta">
                  <span className="lm-export-sq-tag lm-export-sq-tag--accent">{obs.dimension}</span>
                  <span className="lm-export-sq-tag">{obs.status}</span>
                </div>
                <div className="lm-export-ai-obs-item__text">
                  <ExportMarkdownContent markdown={obs.text} palette={palette} compact />
                </div>
                {obs.evidence ? (
                  <div className="lm-export-ai-obs-item__ev">
                    <ExportMarkdownContent markdown={obs.evidence} palette={palette} compact />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          {aiReflection.action ? (
            <div className="lm-export-ai-action-row">
              <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                <strong>
                  {aiReflection.actionAccepted === false
                    ? '待确认的下周小行动：'
                    : '已确认的下周小行动：'}
                </strong>
                {aiReflection.action}
              </div>
              {aiReflection.actionAccepted !== false ? (
                <span className="lm-export-sq-tag lm-export-sq-tag--accent">已写入任务</span>
              ) : (
                <span className="lm-export-sq-tag">待确认</span>
              )}
            </div>
          ) : null}
          {aiReflection.encouragement ? (
            <div style={{ fontSize: 13.5, color: palette.textSecondary, overflowWrap: 'anywhere' }}>
              <ExportMarkdownContent markdown={aiReflection.encouragement} palette={palette} compact />
            </div>
          ) : null}
        </section>
      ) : null}

      <ExportPosterFooter />
    </ExportPosterShell>
  );
};

export default WeeklySummaryExport;
