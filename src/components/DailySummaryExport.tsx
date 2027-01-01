import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import homeV1Assets from '../assets/home-v1/homeV1AssetManifest';
import { getDailyProjectCollections } from '../services/projectCollections';
import { getProjectDateSummary, getProjectStatus, isProjectTask } from '../services/projectRules';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import {
  isNapOnlySleepRecord,
  resolveNetSleepDurationMinutes,
  resolveTotalNapDurationMinutes,
} from '../services/wellnessTrends';
import { parseMarkdown } from '../utils/markdownUtils';
import { isSafeImageSrc, resolveLocalMediaDisplayUrl } from '../utils/urlUtils';
import { useDailyQuote } from '../hooks/useAphorism';
import { useTheme, type ThemeMode } from '../context/ThemeContext';
import type {
  DailySummarySections,
  DailyWater,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  SleepRecord,
  Task,
} from '../types';
import { SLEEP_TAGS } from './Sleep/constants';
import { findActiveHabitRecord, isActiveFocusLog, isActiveHabit } from '../utils/syncFilters';
import { isHabitDueOnDate } from '../utils/habitSchedule';
import { toLogicalDayMinutes } from '../utils/logicalDate';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';
import { sumSafePositive, toSafeFiniteNonNegative, toSafePositiveNumber } from '../utils/numberSanitize';
import { resolvePositiveWaterGoal } from '../commands/waterModel';
import { ExportDurationValue, ExportPosterFooter, ExportPosterShell } from './summary-export/ExportPosterShell';
import { ExportMarkdownContent } from './summary-export/ExportMarkdownContent';
import {
  formatChineseWeekday,
  formatMealMeta,
  resolveSleepQualityLabel,
} from './summary-export/exportFormatters';
import {
  ExportCheckmarkSvg,
  ExportSectionIcon,
  FocusDonutChart,
  FocusRibbonChart,
  MealPeriodIcon,
  type MealIconKind,
} from './summary-export/exportSvgCharts';
import { mergeConsecutiveFocusLogs } from './summary-export/exportFocusMath';
import {
  getExportPalette,
  resolveExportColorMode,
  resolveExportDotColor,
  resolveExportTheme,
  type ExportColorMode,
} from './summary-export/exportThemeTokens';
import './DailySummaryExport.css';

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
  theme?: ThemeMode;
  colorMode?: ExportColorMode;
  username?: string;
  sleep?: SleepRecord;
  previousSleep?: SleepRecord;
  dietRecords?: DietRecord[];
  waterRecord?: DailyWater;
  habitStreaks?: Record<string, number>;
  sectionVisibility?: DailySummarySections;
  dayStartHour?: number;
  dailyQuote?: string;
}

export type DailySummaryExportPropsForTest = DailySummaryExportProps;

type DailyLayoutMode =
  | 'two-col'
  | 'stacked-long-journal'
  | 'stacked-many-tasks'
  | 'stacked-journal-only'
  | 'stacked-no-journal';

type TomorrowPlacement = 'none' | 'bottom' | 'left' | 'right';

const MEAL_META: Record<string, { label: string; kind: MealIconKind }> = {
  breakfast: { label: '早餐', kind: 'breakfast' },
  lunch: { label: '午餐', kind: 'lunch' },
  dinner: { label: '晚餐', kind: 'dinner' },
  snack: { label: '加餐', kind: 'snack' },
};

const ExportMealThumbnail: React.FC<{ src: string; alt: string }> = ({ src, alt }) => {
  const [failed, setFailed] = useState(false);
  React.useEffect(() => {
    setFailed(false);
  }, [src]);
  if (failed) {
    return null;
  }
  return (
    <div className="lm-export-meal-card__thumb">
      <img src={src} alt={alt} crossOrigin="anonymous" onError={() => setFailed(true)} />
    </div>
  );
};

const estimateTaskDateLabel = (task: Task, targetDate: string): string => {
  const ref = task.planDate || task.startDate;
  if (!ref) return '';
  if (ref === targetDate) return '今天';
  const yesterday = dayjs(targetDate).subtract(1, 'day').format('YYYY-MM-DD');
  if (ref === yesterday) return '昨天';
  const parsed = dayjs(ref);
  return parsed.isValid() ? parsed.format('MM/DD') : ref;
};

const estimateLeftWeight = (
  taskCount: number,
  habitCount: number,
  projectCount: number,
): number => {
  let weight = 0;
  if (taskCount > 0) weight += 1.4 + taskCount * 0.72;
  if (habitCount > 0) weight += 1.4 + habitCount * 0.72;
  if (projectCount > 0) weight += 1.6 + projectCount * 1.35;
  return weight;
};

const hasMarkdownTable = (markdown: string): boolean => {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length - 1; i += 1) {
    const header = lines[i]!.trim();
    const separator = lines[i + 1]!.trim();
    if (!header || !header.includes('|') || !separator || !separator.includes('|')) {
      continue;
    }
    const sepBody = separator.replace(/^\|/, '').replace(/\|$/, '');
    const cells = sepBody.split('|').map((cell) => cell.trim());
    if (cells.length >= 2 && cells.every((cell) => /^:?-{1,}:?$/.test(cell))) {
      return true;
    }
  }
  return false;
};

const estimateJournalWeight = (markdown: string): number => {
  const trimmed = markdown.trim();
  if (!trimmed) return 0;
  const blocks = parseMarkdown(trimmed);
  const units = blocks.reduce((total, block) => {
    if (block.type === 'image') return total + 4.2;
    if (!block.content) return total + 0.3;
    const plain = block.content.replace(/<[^>]+>/g, '');
    const lines = Math.max(1, Math.ceil(plain.trim().length / 30));
    const boost = block.type === 'h1' ? 1.5 : block.type === 'h2' || block.type === 'h3' ? 1.2 : 1;
    return total + lines * boost;
  }, 0);
  const tableBoost = hasMarkdownTable(trimmed) ? 14 : 0;
  return 2.0 + Math.min(40, units) * 0.65 + tableBoost;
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
  theme,
  colorMode,
  username: _username = '用户',
  sleep,
  previousSleep,
  dietRecords,
  waterRecord,
  habitStreaks,
  sectionVisibility,
  dayStartHour = 0,
  dailyQuote,
}) => {
  const themeCtx = useTheme();
  const resolvedTheme = resolveExportTheme(theme, themeCtx.currentTheme);
  const resolvedColorMode = resolveExportColorMode(colorMode, themeCtx.isDarkMode);
  const palette = useMemo(
    () => getExportPalette(resolvedTheme, resolvedColorMode),
    [resolvedTheme, resolvedColorMode],
  );

  const hookQuote = useDailyQuote(date);
  const quote = dailyQuote ?? hookQuote;
  const visibleSections = {
    ...DEFAULT_DAILY_SUMMARY_SECTIONS,
    ...sectionVisibility,
  };

  const parsedDate = dayjs(date);
  const dateYearMonth = parsedDate.isValid() ? parsedDate.format('YYYY 年 MM 月') : date;
  const dayNum = parsedDate.isValid() ? parsedDate.format('DD') : '';
  const weekday = formatChineseWeekday(date);

  const activeFocusLogs = useMemo(
    () => focusLogs.filter((log) => isActiveFocusLog(log) && toSafePositiveNumber(log.duration) > 0),
    [focusLogs],
  );
  const totalFocusMinutes = useMemo(
    () => sumSafePositive(activeFocusLogs.map((log) => log.duration)),
    [activeFocusLogs],
  );
  const mergedSessions = useMemo(
    () => mergeConsecutiveFocusLogs(activeFocusLogs, 15, dayStartHour),
    [activeFocusLogs, dayStartHour],
  );
  const pieData = useMemo(() => {
    const map = new Map<string, number>();
    activeFocusLogs.forEach((log) => {
      const duration = Number(log.duration);
      if (!Number.isFinite(duration) || duration <= 0) return;
      const tag = log.tag?.trim() || '无标签';
      map.set(tag, (map.get(tag) || 0) + duration);
    });
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [activeFocusLogs]);

  const activeHabits = useMemo(() => habits.filter(isActiveHabit), [habits]);
  const activeHabitRecords = useMemo(
    () => habitRecords.filter((record) => !record.deletedAt),
    [habitRecords],
  );
  const dueHabits = useMemo(
    () => activeHabits.filter((habit) => isHabitDueOnDate(habit, date, dayStartHour, {
      respectCreatedAt: true,
      hasRecord: Boolean(findActiveHabitRecord(activeHabitRecords, habit.id, date)),
    })),
    [activeHabitRecords, activeHabits, date, dayStartHour],
  );
  const doneHabitCount = useMemo(
    () => dueHabits.filter((habit) => findActiveHabitRecord(activeHabitRecords, habit.id, date)?.completed).length,
    [activeHabitRecords, date, dueHabits],
  );

  const regularTasks = useMemo(
    () => tasks.filter((task) => !task.deletedAt && !isProjectTask(task)),
    [tasks],
  );
  const displayRegularTasks = useMemo(
    () => [...regularTasks].sort((a, b) => Number(b.status === 'completed') - Number(a.status === 'completed')),
    [regularTasks],
  );
  const doneTaskCount = useMemo(
    () => displayRegularTasks.filter((task) => task.status === 'completed').length,
    [displayRegularTasks],
  );

  const progressTasks = useMemo(
    () => getDailyProjectCollections(tasks, date, dayStartHour),
    [date, dayStartHour, tasks],
  );
  const resolvedProjects = useMemo(
    () =>
      progressTasks
        .map((task) => ({ task, metrics: resolveTaskProgressMetrics(task, date, dayStartHour) }))
        .filter((item): item is { task: Task; metrics: NonNullable<ReturnType<typeof resolveTaskProgressMetrics>> } => (
          item.metrics !== null
        )),
    [date, dayStartHour, progressTasks],
  );

  const todayMeals = useMemo(
    () =>
      (dietRecords || [])
        .filter((record) => !record.deletedAt && record.date === date)
        .sort((a, b) => toLogicalDayMinutes(a.time, dayStartHour) - toLogicalDayMinutes(b.time, dayStartHour)),
    [date, dayStartHour, dietRecords],
  );

  const showTasksSection = visibleSections.tasks;
  const showHabitsSection = visibleSections.habits;
  const showProjectsSection = visibleSections.projectProgress;
  const showTomorrowSection = visibleSections.tomorrowTasks && tomorrowTasks.length > 0;
  const hasJournalText = Boolean(journal.trim());
  const showJournalSection = visibleSections.journal;

  const hasLeftContent =
    (showTasksSection && displayRegularTasks.length > 0)
    || (showHabitsSection && dueHabits.length > 0)
    || (showProjectsSection && resolvedProjects.length > 0);
  const hasAnyLeftSectionVisible = showTasksSection || showHabitsSection || showProjectsSection;

  // 基于权重的初始布局估算（jsdom 中 DOM 高度恒为 0 时直接生效）
  const initialAdaptiveState = useMemo<{ layout: DailyLayoutMode; placement: TomorrowPlacement }>(() => {
    if (!showJournalSection || !hasJournalText) {
      return {
        layout: 'stacked-no-journal',
        placement: showTomorrowSection ? 'bottom' : 'none',
      };
    }
    if (!hasLeftContent) {
      return {
        layout: hasAnyLeftSectionVisible ? 'two-col' : 'stacked-journal-only',
        placement: showTomorrowSection ? 'bottom' : 'none',
      };
    }
    if (hasMarkdownTable(journal)) {
      return {
        layout: 'stacked-long-journal',
        placement: showTomorrowSection ? 'bottom' : 'none',
      };
    }
    const leftW = estimateLeftWeight(
      showTasksSection ? displayRegularTasks.length : 0,
      showHabitsSection ? dueHabits.length : 0,
      showProjectsSection ? resolvedProjects.length : 0,
    );
    const rightW = estimateJournalWeight(journal);
    if (Math.abs(leftW - rightW) >= 8) {
      return {
        layout: leftW < rightW ? 'stacked-long-journal' : 'stacked-many-tasks',
        placement: showTomorrowSection ? 'bottom' : 'none',
      };
    }
    return {
      layout: 'two-col',
      placement: showTomorrowSection ? 'bottom' : 'none',
    };
  }, [
    displayRegularTasks.length,
    dueHabits.length,
    hasAnyLeftSectionVisible,
    hasJournalText,
    hasLeftContent,
    journal,
    resolvedProjects.length,
    showHabitsSection,
    showJournalSection,
    showProjectsSection,
    showTasksSection,
    showTomorrowSection,
  ]);

  const [adaptiveState, setAdaptiveState] = useState<{
    layout: DailyLayoutMode;
    placement: TomorrowPlacement;
  }>(initialAdaptiveState);

  const leftColRef = useRef<HTMLDivElement>(null);
  const rightColRef = useRef<HTMLDivElement>(null);
  const didMeasureRef = useRef(false);
  const imageWaitTimedOutRef = useRef(false);
  const [imgMeasureTick, setImgMeasureTick] = useState(0);

  // 数据变化时重置到初始基准，允许在真实浏览器里重新测量
  const layoutSignature = [
    date,
    displayRegularTasks.length,
    dueHabits.length,
    resolvedProjects.length,
    journal.length,
    tomorrowTasks.length,
    Number(showTasksSection),
    Number(showHabitsSection),
    Number(showProjectsSection),
    Number(showJournalSection),
    Number(showTomorrowSection),
  ].join('|');

  useLayoutEffect(() => {
    didMeasureRef.current = false;
    imageWaitTimedOutRef.current = false;
    setAdaptiveState(initialAdaptiveState);
  }, [initialAdaptiveState, layoutSignature]);

  useLayoutEffect(() => {
    if (didMeasureRef.current) return;
    if (!showJournalSection || !hasJournalText || !hasLeftContent) return;
    if (adaptiveState.layout !== 'two-col') return;

    const leftEl = leftColRef.current;
    const rightEl = rightColRef.current;
    if (!leftEl || !rightEl) return;

    const L = leftEl.offsetHeight;
    const R = rightEl.offsetHeight;
    if (L === 0 && R === 0) return; // jsdom 无真实排版高度

    const pendingImages = imageWaitTimedOutRef.current
      ? []
      : [
          ...Array.from(leftEl.querySelectorAll('img')),
          ...Array.from(rightEl.querySelectorAll('img')),
        ].filter((img) => Boolean(img.getAttribute('src')) && !img.complete);

    if (pendingImages.length > 0 && !imageWaitTimedOutRef.current) {
      let settled = false;
      let remaining = pendingImages.length;
      const triggerRemeasure = (timedOut: boolean) => {
        if (settled) return;
        settled = true;
        if (timedOut) {
          imageWaitTimedOutRef.current = true;
        }
        setImgMeasureTick((tick) => tick + 1);
      };
      const onSettle = () => {
        remaining -= 1;
        if (remaining <= 0) {
          triggerRemeasure(false);
        }
      };
      const timer = window.setTimeout(() => triggerRemeasure(true), 2000);
      pendingImages.forEach((img) => {
        img.addEventListener('load', onSettle, { once: true });
        img.addEventListener('error', onSettle, { once: true });
      });
      return () => {
        settled = true;
        window.clearTimeout(timer);
        pendingImages.forEach((img) => {
          img.removeEventListener('load', onSettle);
          img.removeEventListener('error', onSettle);
        });
      };
    }

    didMeasureRef.current = true;
    const diff = Math.abs(L - R);
    if (diff < 120) {
      return;
    }

    if (showTomorrowSection) {
      const approxTomorrowH = 56 + tomorrowTasks.length * 46;
      const shorterSide: 'left' | 'right' = L < R ? 'left' : 'right';
      const candidateDiff = Math.abs(Math.min(L, R) + approxTomorrowH - Math.max(L, R));
      if (candidateDiff <= diff - 60 && candidateDiff <= 260) {
        setAdaptiveState({ layout: 'two-col', placement: shorterSide });
        return;
      }
    }

    if (diff > 260) {
      setAdaptiveState({
        layout: L < R ? 'stacked-long-journal' : 'stacked-many-tasks',
        placement: showTomorrowSection ? 'bottom' : 'none',
      });
    }
  }, [
    adaptiveState.layout,
    hasJournalText,
    hasLeftContent,
    imgMeasureTick,
    showJournalSection,
    showTomorrowSection,
    tomorrowTasks.length,
  ]);

  // 渲染模块 helper
  const renderSleepBand = () => {
    if (!visibleSections.sleep) return null;
    if (!sleep) {
      return (
        <section className="lm-export-sleep-band" data-section-id="sleep" aria-label="昨夜睡眠">
          <div className="lm-export-sleep-band__left">
            <div className="lm-export-sec-head__left">
              <img className="lm-export-sec-head__img" src={homeV1Assets.cardSleep} alt="" crossOrigin="anonymous" />
              <h2 className="lm-export-sec-head__title">昨夜睡眠</h2>
            </div>
            <span className="lm-export-issue-meta">未记录</span>
          </div>
        </section>
      );
    }

    const sleepIsNapOnly = isNapOnlySleepRecord(sleep);
    const netSleepMinutes = sleepIsNapOnly
      ? resolveTotalNapDurationMinutes(sleep)
      : resolveNetSleepDurationMinutes(sleep);
    const prevIsNapOnly = previousSleep ? isNapOnlySleepRecord(previousSleep) : false;
    const prevDuration = previousSleep && !prevIsNapOnly && !sleepIsNapOnly
      ? resolveNetSleepDurationMinutes(previousSleep)
      : null;
    const diffMinutes = prevDuration !== null && prevDuration > 0
      ? netSleepMinutes - prevDuration
      : null;
    const napMinutes = !sleepIsNapOnly ? resolveTotalNapDurationMinutes(sleep) : 0;
    const napRanges = sleepIsNapOnly
      ? (sleep.naps ?? [])
          .filter((nap) => nap.startTime && nap.endTime)
          .map((nap) => `${nap.startTime}-${nap.endTime}`)
          .join(' · ')
      : '';

    return (
      <section className="lm-export-sleep-band" data-section-id="sleep" aria-label="昨夜睡眠">
        <div className="lm-export-sleep-band__left">
          <div className="lm-export-sec-head__left">
            <img className="lm-export-sec-head__img" src={homeV1Assets.cardSleep} alt="" crossOrigin="anonymous" />
            <h2 className="lm-export-sec-head__title">昨夜睡眠</h2>
          </div>
          <div className="lm-export-sleep-band__duration">
            <ExportDurationValue minutes={netSleepMinutes} />
          </div>
          <div className="lm-export-sleep-band__facts">
            <span>
              {sleepIsNapOnly
                ? (napRanges || `午睡 ${(sleep.naps ?? []).length} 次`)
                : `${sleep.bedTime} — ${sleep.wakeTime}`}
            </span>
            {diffMinutes !== null ? (
              <span>较昨日 {diffMinutes >= 0 ? `+${diffMinutes}` : diffMinutes}min</span>
            ) : null}
            {napMinutes > 0 ? <span>午睡 {napMinutes}min</span> : null}
          </div>
        </div>
        <div className="lm-export-sleep-band__right">
          <div className="lm-export-sleep-quality">
            <img src={homeV1Assets.smileyIcon} alt="" crossOrigin="anonymous" />
            <span>
              {sleepIsNapOnly
                ? `午睡 ${(sleep.naps ?? []).length} 次`
                : resolveSleepQualityLabel(sleep.quality)}
            </span>
          </div>
          {Array.from(
            new Set(
              (sleep.tags ?? [])
                .map((tag) => (typeof tag === 'string' ? tag.trim() : ''))
                .filter(Boolean),
            ),
          ).map((tag) => {
            const tagDef = SLEEP_TAGS.find((item) => item.value === tag);
            return (
              <span className="lm-export-sq-tag lm-export-sq-tag--accent" key={tag}>
                {tagDef ? tagDef.label : tag}
              </span>
            );
          })}
        </div>
      </section>
    );
  };

  const renderDietBand = () => {
    if (!visibleSections.diet) return null;
    const rawWaterGoal = toSafePositiveNumber(waterRecord?.goal);
    const safeWaterAmount = toSafeFiniteNonNegative(waterRecord?.amount);
    const hasWater = Boolean(waterRecord && (rawWaterGoal > 0 || safeWaterAmount > 0));
    const safeWaterGoal = hasWater ? resolvePositiveWaterGoal(waterRecord?.goal) : 0;
    const waterPct = hasWater && safeWaterGoal > 0
      ? Math.round((safeWaterAmount / safeWaterGoal) * 100)
      : 0;
    const filledCups = hasWater && safeWaterGoal > 0
      ? Math.min(10, Math.max(0, Math.round((safeWaterAmount / safeWaterGoal) * 10)))
      : 0;
    const isTwoCol = todayMeals.length === 4;

    return (
      <section className="lm-export-diet-band" data-section-id="diet" aria-label="今日饮食">
        <div className="lm-export-diet-band__head">
          <div className="lm-export-sec-head__left">
            <img className="lm-export-sec-head__img" src={homeV1Assets.cardDiet} alt="" crossOrigin="anonymous" />
            <h2 className="lm-export-sec-head__title">今日饮食</h2>
            {todayMeals.length > 0 ? (
              <span className="lm-export-sec-head__meta">共 {todayMeals.length} 餐</span>
            ) : null}
          </div>
          <div className="lm-export-water-inline">
            {hasWater ? (
              <>
                <span className="lm-export-water-cups" aria-label={`饮水 ${filledCups} / 10 杯`}>
                  {Array.from({ length: 10 }, (_, idx) => (
                    <img
                      key={idx}
                      src={homeV1Assets.waterGlass}
                      alt=""
                      crossOrigin="anonymous"
                      className={idx < filledCups ? '' : 'is-empty'}
                    />
                  ))}
                </span>
                <span>
                  饮水 <strong>{safeWaterAmount.toLocaleString()}</strong> / {safeWaterGoal.toLocaleString()} ml ({waterPct}%)
                </span>
              </>
            ) : (
              <span>饮水 未记录</span>
            )}
          </div>
        </div>
        {todayMeals.length > 0 ? (
          <div className={`lm-export-meals-grid${isTwoCol ? ' is-two-col' : ''}`}>
            {todayMeals.map((meal) => {
              const meta = MEAL_META[meal.type] ?? { label: '加餐', kind: 'snack' as MealIconKind };
              const sourceMeta = formatMealMeta(meal);
              const resolvedImage = meal.image?.trim()
                ? resolveLocalMediaDisplayUrl(meal.image.trim())
                : '';
              const showThumb = Boolean(resolvedImage && isSafeImageSrc(resolvedImage));
              return (
                <div className="lm-export-meal-card" key={meal.id}>
                  <div className="lm-export-meal-card__main">
                    <div className="lm-export-meal-card__top">
                      <span className="lm-export-meal-card__top-left">
                        <span className="lm-export-meal-card__period">
                          <MealPeriodIcon kind={meta.kind} color={palette.accentStrong} />
                          <span>{meta.label}</span>
                        </span>
                        <span className="lm-export-meal-card__time">{meal.time}</span>
                      </span>
                      {sourceMeta ? <span className="lm-export-meal-card__meta">{sourceMeta}</span> : null}
                    </div>
                    <div className="lm-export-meal-card__name">{meal.name}</div>
                  </div>
                  {showThumb ? (
                    <ExportMealThumbnail src={resolvedImage} alt={meal.name} />
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="lm-export-empty">今日无饮食记录</div>
        )}
      </section>
    );
  };

  const renderFocusSection = () => {
    if (!visibleSections.focus) return null;
    if (!activeFocusLogs.length) {
      return (
        <section className="lm-export-section" data-section-id="focus">
          <div className="lm-export-sec-head">
            <div className="lm-export-sec-head__left">
              <ExportSectionIcon kind="clock" color={palette.accent} />
              <h2 className="lm-export-sec-head__title">专注情况</h2>
            </div>
            <span className="lm-export-sec-head__meta">暂无记录</span>
          </div>
        </section>
      );
    }

    const sessionMeta = mergedSessions.length === 0
      ? `共 ${activeFocusLogs.length} 次专注`
      : activeFocusLogs.length === mergedSessions.length
        ? `共 ${mergedSessions.length} 个时段`
        : `共 ${activeFocusLogs.length} 次专注 · 归并为 ${mergedSessions.length} 个连续时段`;

    return (
      <section className="lm-export-section" data-section-id="focus">
        <div className="lm-export-sec-head">
          <div className="lm-export-sec-head__left">
            <ExportSectionIcon kind="clock" color={palette.accent} />
            <h2 className="lm-export-sec-head__title">专注情况</h2>
          </div>
          <span className="lm-export-sec-head__meta">{sessionMeta}</span>
        </div>
        <div
          className="lm-export-charts-two-col"
          data-testid="daily-summary-export-focus-charts"
          data-focus-chart-layout="timeline-left-distribution-right"
        >
          <div data-section-id="timeline">
            <FocusRibbonChart logs={activeFocusLogs} palette={palette} dayStartHour={dayStartHour} />
          </div>
          <div className="lm-export-tint-block" data-section-id="focus-distribution">
            <div className="lm-export-tint-block__head">
              <span className="lm-export-tint-block__title">专注分布</span>
              <span className="lm-export-tint-block__meta">{pieData.length} 个标签</span>
            </div>
            <FocusDonutChart
              items={pieData}
              totalMinutes={totalFocusMinutes}
              palette={palette}
              legendTestId="daily-summary-export-focus-legend"
            />
          </div>
        </div>
      </section>
    );
  };

  const renderTasksSection = (twoCol: boolean, ruled: boolean) => {
    if (!showTasksSection) return null;
    if (!displayRegularTasks.length) return null;
    return (
      <div className={`lm-export-section${ruled ? ' lm-export-section--ruled' : ''}`} data-section-id="tasks">
        <div className="lm-export-sec-head">
          <div className="lm-export-sec-head__left">
            <img className="lm-export-sec-head__img" src={homeV1Assets.cardGoals} alt="" crossOrigin="anonymous" />
            <h2 className="lm-export-sec-head__title">目标计划</h2>
          </div>
          <span className="lm-export-sec-head__meta">
            已完成 {doneTaskCount} / {displayRegularTasks.length}
          </span>
        </div>
        <div className={`lm-export-task-list${twoCol ? ' lm-export-task-list--two-col' : ''}`}>
          {displayRegularTasks.map((task) => {
            const isDone = task.status === 'completed';
            const dotColor = resolveExportDotColor(task.color, resolvedColorMode, palette.accent);
            const dateLabel = estimateTaskDateLabel(task, date);
            return (
              <div
                className={`lm-export-task-row${isDone ? ' is-done' : ''}`}
                key={task.id}
                data-task-completed={isDone ? 'true' : 'false'}
              >
                <span className={`lm-export-task-check${isDone ? ' is-done' : ''}`} aria-hidden="true">
                  {isDone ? <ExportCheckmarkSvg color={palette.onAccent} size={11} strokeWidth={3.2} /> : null}
                </span>
                <span className="lm-export-task-dot" style={{ background: dotColor }} />
                <span className="lm-export-task-title" data-completed={isDone ? 'true' : 'false'}>
                  {task.title}
                </span>
                {dateLabel ? <span className="lm-export-task-date">{dateLabel}</span> : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderHabitsSection = (twoCol: boolean, ruled: boolean) => {
    if (!showHabitsSection || !dueHabits.length) return null;
    return (
      <div className={`lm-export-section${ruled ? ' lm-export-section--ruled' : ''}`} data-section-id="habits">
        <div className="lm-export-sec-head">
          <div className="lm-export-sec-head__left">
            <img className="lm-export-sec-head__img" src={homeV1Assets.cardHabits} alt="" crossOrigin="anonymous" />
            <h2 className="lm-export-sec-head__title">习惯打卡</h2>
          </div>
          <span className="lm-export-sec-head__meta">
            {doneHabitCount} / {dueHabits.length} 已达成
          </span>
        </div>
        <div className={twoCol ? 'lm-export-habit-list--two-col' : undefined}>
          {dueHabits.map((habit) => {
            const record = findActiveHabitRecord(activeHabitRecords, habit.id, date);
            const isDone = Boolean(record?.completed);
            const streak = toSafeFiniteNonNegative(habitStreaks?.[habit.id]);
            return (
              <div className="lm-export-habit-row" key={habit.id}>
                <div className="lm-export-habit-left">
                  <span className={`lm-export-task-check${isDone ? ' is-done' : ''}`} aria-hidden="true">
                    {isDone ? <ExportCheckmarkSvg color={palette.onAccent} size={11} strokeWidth={3.2} /> : null}
                  </span>
                  <span className="lm-export-habit-title">{habit.title}</span>
                </div>
                <div className="lm-export-habit-right">
                  {streak > 0 ? (
                    <span className="lm-export-habit-streak">
                      <img src={homeV1Assets.fireHot} alt="" crossOrigin="anonymous" />
                      {streak}天
                    </span>
                  ) : null}
                  <span>{toSafeFiniteNonNegative(record?.value)}/{habit.goal}{habit.unit}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderProjectsSection = (ruled: boolean) => {
    if (!showProjectsSection) return null;
    if (!resolvedProjects.length) {
      return (
        <div className={`lm-export-section${ruled ? ' lm-export-section--ruled' : ''}`} data-section-id="project-progress">
          <div className="lm-export-sec-head">
            <div className="lm-export-sec-head__left">
              <ExportSectionIcon kind="project" color={palette.accent} />
              <h2 className="lm-export-sec-head__title">项目进度</h2>
            </div>
            <span className="lm-export-sec-head__meta">0 项</span>
          </div>
          <div className="lm-export-empty">暂无进行中的子项目</div>
        </div>
      );
    }

    return (
      <div className={`lm-export-section${ruled ? ' lm-export-section--ruled' : ''}`} data-section-id="project-progress">
        <div className="lm-export-sec-head">
          <div className="lm-export-sec-head__left">
            <ExportSectionIcon kind="project" color={palette.accent} />
            <h2 className="lm-export-sec-head__title">项目进度</h2>
          </div>
          <span className="lm-export-sec-head__meta">{resolvedProjects.length} 个项目</span>
        </div>
        <div className={`lm-export-projects-grid${adaptiveState.layout === 'two-col' ? ' is-single' : ''}`}>
          {resolvedProjects.map(({ task, metrics }) => {
            const percent = Math.max(0, Math.min(100, metrics.percent));
            const projectStatus = getProjectStatus(task, date, dayStartHour);
            const isCompleted = projectStatus === 'completed' || percent >= 100;
            const dateSummary = getProjectDateSummary(task, date, dayStartHour);
            return (
              <div className="lm-export-project-card" key={task.id} data-project-status={projectStatus}>
                <div className="lm-export-project-card__top">
                  <div>
                    <div className={`lm-export-project-card__title${isCompleted ? ' is-done' : ''}`}>
                      {task.title}
                    </div>
                    {dateSummary ? (
                      <div className="lm-export-project-card__date">{dateSummary}</div>
                    ) : null}
                  </div>
                  <span className="lm-export-project-card__pct">{Math.round(percent)}%</span>
                </div>
                <div className="lm-export-progress-track">
                  <div className="lm-export-progress-fill" style={{ width: `${percent}%` }} />
                </div>
                <div className="lm-export-project-card__foot">
                  <span>{metrics.currentDisplay}/{metrics.totalDisplay}{metrics.unit}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderJournalSheet = (variant: 'default' | 'wide' | 'compact') => {
    if (!showJournalSection) return null;
    if (!hasJournalText) {
      return (
        <div
          className="lm-export-journal-sheet lm-export-journal-sheet--compact"
          data-section-id="journal"
        >
          <div className="lm-export-sec-head">
            <div className="lm-export-sec-head__left">
              <img className="lm-export-sec-head__img" src={homeV1Assets.metricJournal} alt="" crossOrigin="anonymous" />
              <h2 className="lm-export-sec-head__title">今日记录</h2>
            </div>
            <span className="lm-export-sec-head__meta">0 字</span>
          </div>
          <div className="lm-export-empty">今日未写日记</div>
        </div>
      );
    }

    const variantCls = variant === 'wide'
      ? ' lm-export-journal-sheet--wide'
      : variant === 'compact'
        ? ' lm-export-journal-sheet--compact'
        : '';

    return (
      <div className={`lm-export-journal-sheet${variantCls}`} data-section-id="journal">
        <div className="lm-export-sec-head">
          <div className="lm-export-sec-head__left">
            <img className="lm-export-sec-head__img" src={homeV1Assets.metricJournal} alt="" crossOrigin="anonymous" />
            <h2 className="lm-export-sec-head__title">今日记录</h2>
          </div>
          <span className="lm-export-sec-head__meta">{stats.words} 字</span>
        </div>
        <ExportMarkdownContent markdown={journal} palette={palette} />
      </div>
    );
  };

  const renderTomorrowSection = (mode: 'bottom' | 'inline-left' | 'inline-right') => {
    if (!showTomorrowSection) return null;
    const isBottom = mode === 'bottom';
    const isTwoCol = isBottom && (tomorrowTasks.length === 2 || tomorrowTasks.length >= 4);
    const ruled = mode === 'bottom' || mode === 'inline-left';
    return (
      <section
        className={`lm-export-section${ruled ? ' lm-export-section--ruled' : ''}`}
        data-section-id="tomorrow"
      >
        <div className="lm-export-sec-head">
          <div className="lm-export-sec-head__left">
            <img className="lm-export-sec-head__img" src={homeV1Assets.metricPlans} alt="" crossOrigin="anonymous" />
            <h2 className="lm-export-sec-head__title">明日计划</h2>
          </div>
          <span className="lm-export-sec-head__meta">已安排 {tomorrowTasks.length} 项</span>
        </div>
        <div
          className={
            isBottom
              ? `lm-export-tomorrow-grid${isTwoCol ? ' is-two-col' : ''}`
              : 'lm-export-tomorrow-list'
          }
        >
          {tomorrowTasks.map((task, idx) => (
            <div className="lm-export-tomorrow-item" key={task.id}>
              <span className="lm-export-tomorrow-item__num">{String(idx + 1).padStart(2, '0')}</span>
              <span>{task.title}</span>
            </div>
          ))}
        </div>
      </section>
    );
  };

  const renderLowerRegion = () => {
    const tasksNodeTwoCol = renderTasksSection(true, true);
    const habitsNodeTwoCol = renderHabitsSection(true, true);
    const projectsNodeFull = renderProjectsSection(true);

    if (adaptiveState.layout === 'stacked-no-journal') {
      return (
        <div className="lm-export-daily-lower">
          {tasksNodeTwoCol}
          {habitsNodeTwoCol}
          {projectsNodeFull}
          {showJournalSection ? renderJournalSheet('compact') : null}
          {renderTomorrowSection('bottom')}
        </div>
      );
    }

    if (adaptiveState.layout === 'stacked-journal-only') {
      return (
        <div className="lm-export-daily-lower">
          {renderJournalSheet('wide')}
          {renderTomorrowSection('bottom')}
        </div>
      );
    }

    if (adaptiveState.layout === 'stacked-long-journal') {
      const tasksEl = renderTasksSection(false, false);
      const habitsEl = renderHabitsSection(false, false);
      const hasBothMeta = Boolean(tasksEl && habitsEl);
      return (
        <div className="lm-export-daily-lower">
          {tasksEl || habitsEl ? (
            <section className={`lm-export-daily-meta-row${hasBothMeta ? '' : ' is-single'}`}>
              {tasksEl}
              {habitsEl}
            </section>
          ) : null}
          {projectsNodeFull}
          {renderJournalSheet('wide')}
          {renderTomorrowSection('bottom')}
        </div>
      );
    }

    if (adaptiveState.layout === 'stacked-many-tasks') {
      return (
        <div className="lm-export-daily-lower">
          {tasksNodeTwoCol}
          {habitsNodeTwoCol}
          {projectsNodeFull}
          {renderJournalSheet('compact')}
          {renderTomorrowSection('bottom')}
        </div>
      );
    }

    // 默认 two-col
    const tasksLeft = renderTasksSection(false, false);
    const habitsLeft = renderHabitsSection(false, Boolean(tasksLeft));
    const projectsLeft = renderProjectsSection(Boolean(tasksLeft || habitsLeft));
    const leftHasAny = Boolean(tasksLeft || habitsLeft || projectsLeft);

    return (
      <div className="lm-export-daily-lower">
        <section className={`lm-export-daily-spread${leftHasAny ? '' : ' is-single'}`}>
          {leftHasAny ? (
            <div className="lm-export-daily-col" ref={leftColRef} data-testid="daily-summary-export-column" data-column-key="left">
              {tasksLeft}
              {habitsLeft}
              {projectsLeft}
              {adaptiveState.placement === 'left' ? renderTomorrowSection('inline-left') : null}
            </div>
          ) : null}
          <div className="lm-export-daily-col" ref={rightColRef} data-testid="daily-summary-export-column" data-column-key="right">
            {renderJournalSheet(leftHasAny ? 'default' : 'wide')}
            {adaptiveState.placement === 'right' ? renderTomorrowSection('inline-right') : null}
          </div>
        </section>
        {adaptiveState.placement === 'bottom' ? renderTomorrowSection('bottom') : null}
      </div>
    );
  };

  // 第 3 格 KPI 动态联动：习惯开启时展示「习惯打卡」，关闭但明日计划开启时切换为「明日计划」，两者均关闭时隐藏并自适应 3 列
  const thirdKpi = visibleSections.habits
    ? {
        icon: homeV1Assets.cardHabits,
        label: '习惯打卡',
        value: (
          <>
            {doneHabitCount}
            <span className="lm-export-unit">/{dueHabits.length}</span>
          </>
        ),
      }
    : visibleSections.tomorrowTasks
      ? {
          icon: homeV1Assets.metricPlans,
          label: '明日计划',
          value: (
            <>
              {stats.tomorrow}
              <span className="lm-export-unit">项</span>
            </>
          ),
        }
      : null;

  const sleepBand = renderSleepBand();
  const dietBand = renderDietBand();

  return (
    <ExportPosterShell
      id="daily-summary-export"
      testId="daily-summary-export"
      theme={resolvedTheme}
      colorMode={resolvedColorMode}
      palette={palette}
      showPalmShadow
      extraAttrs={{
        'data-daily-layout': adaptiveState.layout,
        'data-tomorrow-placement': adaptiveState.placement,
      }}
    >
      <header className="lm-export-hero">
        <div className="lm-export-hero__left">
          <div className="lm-export-issue-row">
            <span className="lm-export-issue-badge">单日生活手账</span>
            <span className="lm-export-issue-sep" aria-hidden="true">·</span>
            <span className="lm-export-issue-meta">
              {dateYearMonth} · {weekday}
            </span>
          </div>
          <h1 className="lm-export-title">每日总结</h1>
          {quote ? <p className="lm-export-quote">“{quote}”</p> : null}
        </div>
        <div className="lm-export-hero__date">
          <span className="lm-export-hero__date-sub">{dateYearMonth}</span>
          <div className="lm-export-hero__date-day">
            {dayNum}
            <span>日</span>
          </div>
          <span className="lm-export-hero__date-sub">{weekday}</span>
        </div>
      </header>

      <section
        className={`lm-export-kpi-strip${thirdKpi ? '' : ' lm-export-kpi-strip--three-col'}`}
        aria-label="今日核心指标"
      >
        <div className="lm-export-kpi-cell">
          <img className="lm-export-kpi-cell__icon" src={homeV1Assets.metricFocus} alt="" crossOrigin="anonymous" />
          <div className="lm-export-kpi-cell__copy">
            <span className="lm-export-kpi-cell__label">专注时长</span>
            <span className="lm-export-kpi-cell__value">
              <ExportDurationValue minutes={totalFocusMinutes} />
            </span>
          </div>
        </div>
        <div className="lm-export-kpi-cell">
          <img className="lm-export-kpi-cell__icon" src={homeV1Assets.metricTasks} alt="" crossOrigin="anonymous" />
          <div className="lm-export-kpi-cell__copy">
            <span className="lm-export-kpi-cell__label">完成计划</span>
            <span className="lm-export-kpi-cell__value">
              {doneTaskCount}
              <span className="lm-export-unit">/{displayRegularTasks.length}</span>
            </span>
          </div>
        </div>
        {thirdKpi ? (
          <div className="lm-export-kpi-cell">
            <img className="lm-export-kpi-cell__icon" src={thirdKpi.icon} alt="" crossOrigin="anonymous" />
            <div className="lm-export-kpi-cell__copy">
              <span className="lm-export-kpi-cell__label">{thirdKpi.label}</span>
              <span className="lm-export-kpi-cell__value">{thirdKpi.value}</span>
            </div>
          </div>
        ) : null}
        <div className="lm-export-kpi-cell">
          <img className="lm-export-kpi-cell__icon" src={homeV1Assets.metricJournal} alt="" crossOrigin="anonymous" />
          <div className="lm-export-kpi-cell__copy">
            <span className="lm-export-kpi-cell__label">今日记录</span>
            <span className="lm-export-kpi-cell__value">
              {stats.words}
              <span className="lm-export-unit">字</span>
            </span>
          </div>
        </div>
      </section>

      {sleepBand || dietBand ? (
        <div className="lm-export-health-bands">
          {sleepBand}
          {dietBand}
        </div>
      ) : null}

      {renderFocusSection()}

      {renderLowerRegion()}

      <ExportPosterFooter />
    </ExportPosterShell>
  );
};

export default DailySummaryExport;
