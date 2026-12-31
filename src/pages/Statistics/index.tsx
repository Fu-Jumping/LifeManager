import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App } from 'antd';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';

import { updateDeviceSettings } from '../../commands/settings';
import { buildDailySummaryExportData } from '../../utils/dailySummaryExport';
import { resolveWeeklyReflectionExportSummary } from '../../utils/weeklyReflectionExport';
import {
  buildExportHtml2CanvasOptions,
  captureElementToPngDataUrl,
} from '../../utils/exportCapture';
import { waitForExportContainerReady } from '../../utils/exportRender';
import { runExportWithDefaultPath } from '../../utils/defaultExportPathFlow';
import { authorizeLocalMarkdownMedia, ensureLocalMediaAuthorized } from '../../services/mediaAuthorization';
import { getDB, DB_UPDATED_EVENT } from '../../services/db';
import {
  getProjectTasksForMonthExport,
  getProjectTasksForStats,
  getWeeklyProjectCollections,
} from '../../services/projectCollections';
import { buildNonProjectTaskRangeSummary } from '../../services/recurringTaskRangeSummary';
import {
  calculateSleepTrendMetricsFromRecords,
  dedupeSleepRecordsByDate,
  dedupeWaterRecordsByDate,
  hasMainNightSleepRecord,
  isNapOnlySleepRecord,
  resolveNetSleepDurationMinutes,
} from '../../services/wellnessTrends';
import { resolveDailyStatsForDisplay } from '../../commands/focusDerived';
import { isActiveFocusLog, isActiveHabit, isActiveHabitRecord, isActiveSyncEntity } from '../../utils/syncFilters';
import { isHabitDueOnDate } from '../../utils/habitSchedule';
import { diffCalendarDaysUtc } from '../../utils/logicalDate';
import {
  computeTaskCompletionStats,
  sumSafeNonNegative,
  sumSafePositive,
  toSafeFiniteNonNegative,
  toSafePositiveNumber,
} from '../../utils/numberSanitize';
import { useLogicalToday } from '../../hooks/useLogicalToday';
import { useTheme, type ThemeMode } from '../../context/ThemeContext';
import { SLEEP_FACTOR_META } from '../../constants/sleepFactors';
import type { DBData, ProgressRecord } from '../../types';
import { DSButton } from '../../components/design-system';
import { buildStatisticsExportFileName } from '../../shared/brand';
import StatisticsScene from './StatisticsScene';
import StatExportModal from './components/StatExportModal';
import {
  enumerateDatesInRange,
  resolveInitialStatisticsRange,
  resolveStatisticsRangeForType,
  type StatisticsDateRange,
} from './statisticsRange';
import { buildActiveHabitRecordMap, buildHabitRangeStats } from './statisticsMetrics';
import {
  buildCountProgressTrend,
  resolveStatisticsExportTarget,
  type StatisticsExportTemplate,
  type StatisticsRange,
  type StatisticsRangeType,
} from './exportLogic';
type DailySummaryExportComponentType = (typeof import('../../components/DailySummaryExport'))['default'];
type WeeklySummaryExportComponentType = (typeof import('../../components/WeeklySummaryExport'))['default'];
type MonthlySummaryExportComponentType = (typeof import('../../components/MonthlySummaryExport'))['default'];
type RangeSummaryExportComponentType = (typeof import('../../components/RangeSummaryExport'))['default'];

type ExportRenderRequest = {
  rangeType: StatisticsRangeType;
  exportTemplate: StatisticsExportTemplate;
  effectiveRange: StatisticsRange;
};

const STATISTICS_DB_RELOAD_DEBOUNCE_MS = 250;

const STATISTICS_RELEVANT_DB_KEYS = new Set<keyof DBData>([
  'tasks',
  'taskOccurrences',
  'habits',
  'habitRecords',
  'focusLogs',
  'progressRecords',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'waterRecords',
  'journals',
  'weeklyReviews',
  'reflectionLetters',
  'settings',
  'dailyStats',
  'countdowns',
]);

interface StatisticsPageProps {
  initialCategoryKey?: 'diet' | null;
  onInitialCategoryConsumed?: () => void;
}

const Statistics: React.FC<StatisticsPageProps> = ({ initialCategoryKey, onInitialCategoryConsumed }) => {
  const { currentTheme, resolvedColorMode } = useTheme();
  const { message, modal } = App.useApp();
  const [data, setData] = useState<DBData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [rangeType, setRangeType] = useState<StatisticsRangeType>('week');
  const [dateRange, setDateRange] = useState<StatisticsDateRange>(() => resolveInitialStatisticsRange(1));
  const exportRef = useRef<HTMLDivElement>(null);
  const dailySummaryExportComponentRef = useRef<DailySummaryExportComponentType | null>(null);
  const weeklySummaryExportComponentRef = useRef<WeeklySummaryExportComponentType | null>(null);
  const monthlySummaryExportComponentRef = useRef<MonthlySummaryExportComponentType | null>(null);
  const rangeSummaryExportComponentRef = useRef<RangeSummaryExportComponentType | null>(null);
  const [activeExportRequest, setActiveExportRequest] = useState<ExportRenderRequest | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const exportingRef = useRef(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const messageRef = useRef(message);
  const onInitialCategoryConsumedRef = useRef(onInitialCategoryConsumed);
  const fetchSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const hasLoadedOnceRef = useRef(false);
  const startOfWeek = (data?.settings?.schedule?.startOfWeek ?? 1) as 0 | 1;
  const dayStartHour = data?.settings?.schedule?.dayStartHour ?? 0;
  const logicalToday = useLogicalToday(dayStartHour);

  useEffect(() => {
    messageRef.current = message;
  }, [message]);

  useEffect(() => {
    onInitialCategoryConsumedRef.current = onInitialCategoryConsumed;
  }, [onInitialCategoryConsumed]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      const dbData = await getDB();
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;
      hasLoadedOnceRef.current = true;
      setData({
        ...dbData,
        dailyStats: resolveDailyStatsForDisplay(dbData.dailyStats, dbData.focusLogs || []),
      });
      setLoadError(false);
      setLoading(false);
    } catch (error) {
      console.error('Failed to reload statistics db', error);
      if (mountedRef.current && seq === fetchSeqRef.current && !hasLoadedOnceRef.current) {
        setLoadError(true);
        setLoading(false);
      }
    }
  }, []);

  const fetchStatisticsData = useCallback(async (isCancelled?: () => boolean) => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setLoadError(false);
    try {
      const dbData = await getDB();
      if (isCancelled?.() || seq !== fetchSeqRef.current) return;
      hasLoadedOnceRef.current = true;
      setData({
        ...dbData,
        dailyStats: resolveDailyStatsForDisplay(dbData.dailyStats, dbData.focusLogs || []),
      });
    } catch (error) {
      console.error('Failed to load statistics db', error);
      if (!isCancelled?.() && seq === fetchSeqRef.current) {
        setLoadError(true);
        messageRef.current.error('读取统计数据失败');
      }
    } finally {
      if (!isCancelled?.() && seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    void fetchStatisticsData(() => cancelled);

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData } | undefined;
      if (detail?.key && !STATISTICS_RELEVANT_DB_KEYS.has(detail.key)) {
        return;
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (!cancelled) {
          void loadData();
        }
      }, STATISTICS_DB_RELOAD_DEBOUNCE_MS);
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => {
      cancelled = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    };
  }, [fetchStatisticsData, loadData]);

  useEffect(() => {
    if (!loading && data && initialCategoryKey) {
      onInitialCategoryConsumedRef.current?.();
    }
  }, [loading, data, initialCategoryKey]);

  useEffect(() => {
    if (rangeType === 'custom') {
      return;
    }
    setDateRange((currentRange) => resolveStatisticsRangeForType({
      rangeType,
      startOfWeek,
      dayStartHour,
      currentRange,
    }));
  }, [dayStartHour, logicalToday, rangeType, startOfWeek]);

  const ensureExportTargetReady = useCallback(async (request: ExportRenderRequest) => {
    if (request.exportTemplate === 'daily') {
      if (!dailySummaryExportComponentRef.current) {
        const module = await import('../../components/DailySummaryExport');
        dailySummaryExportComponentRef.current = module.default;
      }
    } else if (request.exportTemplate === 'monthly') {
      if (!monthlySummaryExportComponentRef.current) {
        const module = await import('../../components/MonthlySummaryExport');
        monthlySummaryExportComponentRef.current = module.default;
      }
    } else if (request.exportTemplate === 'range') {
      if (!rangeSummaryExportComponentRef.current) {
        const module = await import('../../components/RangeSummaryExport');
        rangeSummaryExportComponentRef.current = module.default;
      }
    } else if (!weeklySummaryExportComponentRef.current) {
      const module = await import('../../components/WeeklySummaryExport');
      weeklySummaryExportComponentRef.current = module.default;
    }

    if (!mountedRef.current) {
      return null;
    }

    flushSync(() => {
      setActiveExportRequest(request);
    });

    const selector = request.exportTemplate === 'daily'
      ? '#daily-summary-export, [data-testid="daily-summary-export"]'
      : request.exportTemplate === 'monthly'
        ? '#monthly-summary-export, [data-testid="monthly-summary-export"]'
        : request.exportTemplate === 'range'
          ? '#range-summary-export, [data-testid="range-summary-export"]'
          : '#weekly-summary-export, [data-testid="weekly-summary-export"]';

    return waitForExportContainerReady(exportRef, { selector });
  }, []);

  const handleRangeTypeChange = useCallback((nextRangeType: StatisticsRangeType) => {
    setRangeType(nextRangeType);
    if (nextRangeType !== 'custom') {
      setDateRange((currentRange) => resolveStatisticsRangeForType({
        rangeType: nextRangeType,
        startOfWeek,
        dayStartHour,
        currentRange,
      }));
    }
  }, [dayStartHour, startOfWeek]);

  const handleExport = useCallback(async () => {
    if (!data || exportingRef.current) {
      return;
    }

    const exportTarget = resolveStatisticsExportTarget({
      rangeType,
      dateRange: {
        start: dateRange[0],
        end: dateRange[1],
      },
      now: dayjs(),
      startOfWeek,
      dayStartHour,
    });

    if (exportTarget.warningMessage) {
      message.warning(exportTarget.warningMessage);
      setExportModalOpen(false);
      return;
    }

    exportingRef.current = true;
    setIsExporting(true);
    let loadingClose: (() => void) | null = message.loading ? message.loading('正在生成导出图片…', 0) : null;

    try {
      if (exportTarget.exportTemplate === 'daily') {
        const exportDate = exportTarget.effectiveRange.start.format('YYYY-MM-DD');
        const activeMealImages = (data.dietRecords ?? [])
          .filter((record) => !record.deletedAt && record.date === exportDate && record.image?.trim())
          .map((record) => record.image!.trim());
        await Promise.all([
          authorizeLocalMarkdownMedia(
            buildDailySummaryExportData(data, exportDate, dayStartHour).journal,
          ),
          activeMealImages.length > 0
            ? ensureLocalMediaAuthorized(activeMealImages).catch(() => undefined)
            : Promise.resolve(),
        ]);
      } else if (exportTarget.exportTemplate === 'weekly') {
        const startStr = exportTarget.effectiveRange.start.format('YYYY-MM-DD');
        const endStr = exportTarget.effectiveRange.end.format('YYYY-MM-DD');
        const matchingWeeklyReview = (data.weeklyReviews || []).find(
          (review) => !review.deletedAt && review.startDate === startStr && review.endDate === endStr,
        );
        await authorizeLocalMarkdownMedia(
          `${matchingWeeklyReview?.content || ''}\n${matchingWeeklyReview?.nextWeekPlan || ''}`,
        );
      }

      if (!mountedRef.current) {
        return;
      }

      const exportFileName = buildStatisticsExportFileName(rangeType, exportTarget.fileNameToken);
      const exportElement = await ensureExportTargetReady({
        rangeType,
        exportTemplate: exportTarget.exportTemplate,
        effectiveRange: exportTarget.effectiveRange,
      });
      if (!mountedRef.current || !exportElement) {
        return;
      }
      const url = await captureElementToPngDataUrl(exportElement, {
        html2canvas: buildExportHtml2CanvasOptions(exportElement),
      });
      loadingClose?.();
      loadingClose = null;
      if (!mountedRef.current) {
        return;
      }
      flushSync(() => {
        setActiveExportRequest(null);
      });

      if (
        window.electronAPI?.saveImage
        && (
          window.electronAPI?.selectDirectory
          || window.electronAPI?.selectMedia
          || data?.settings?.general?.exportPath?.trim()
        )
      ) {
        const persistExportPath = async (dir: string) => {
          const settingsResult = await updateDeviceSettings({
            general: { exportPath: dir },
          });
          if (mountedRef.current) {
            setData((prev) => (prev ? { ...prev, settings: settingsResult.settings } : prev));
          }
        };

        await runExportWithDefaultPath({
          exportPath: data?.settings?.general?.exportPath,
          awaitConfirm: true,
          confirm: (config) => modal.confirm(config),
          selectFolder: () => (
            window.electronAPI?.selectDirectory
              ? window.electronAPI.selectDirectory()
              : window.electronAPI?.selectMedia
                ? window.electronAPI.selectMedia({ mode: 'folder' })
                : Promise.resolve({ canceled: true, filePaths: [], baseDir: null })
          ),
          persistExportPath,
          saveImage: (dataUrl, name, defaultDir) => window.electronAPI!.saveImage!(dataUrl, name, defaultDir),
          notify: (type, msg) => {
            if (type === 'success') message.success(msg);
            if (type === 'error') message.error(msg);
            if (type === 'info') message.info(msg);
          },
          dataUrl: url,
          fileName: exportFileName,
        });
      } else {
        const link = document.createElement('a');
        link.download = exportFileName;
        link.href = url;
        link.click();
        message.success('导出成功');
      }
    } catch (error) {
      const errorName = error !== null && typeof error === 'object' && 'name' in error
        ? (error as { name?: unknown }).name
        : undefined;
      if (errorName === 'ExportCancelledError' || !mountedRef.current) {
        return;
      }
      console.error(error);
      if (errorName === 'ExportTooLargeError') {
        message.error(error instanceof Error && error.message ? error.message : '导出失败');
      } else {
        message.error('导出失败');
      }
    } finally {
      loadingClose?.();
      loadingClose = null;
      exportingRef.current = false;
      if (mountedRef.current) {
        setIsExporting(false);
        flushSync(() => {
          setActiveExportRequest(null);
        });
        setExportModalOpen(false);
      }
    }
  }, [data, dateRange, dayStartHour, ensureExportTargetReady, message, modal, rangeType, startOfWeek]);

  if (loading) {
    return (
      <div
        className="statistics-figma-scene statistics-figma-scene--loading"
        data-testid="statistics-loading-shell"
        aria-busy="true"
        data-surface="paper"
      >
        <div className="stat-shell">
          <section className="stat-loading-shell" aria-hidden="true">
            <div className="stat-loading-topbar" />
            <div className="stat-loading-grid">
              <div className="stat-loading-card" />
              <div className="stat-loading-card" />
              <div className="stat-loading-card stat-loading-card--wide" />
            </div>
          </section>
        </div>
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div
        className="statistics-figma-scene"
        data-testid="statistics-error-state"
        data-surface="paper"
      >
        <div className="stat-shell">
          <div className="stat-error-state">
            <div className="stat-error-card">
              <h2>读取统计数据失败</h2>
              <p>请检查本地数据状态后重试。</p>
              <DSButton
                htmlType="button"
                mode="primary"
                data-testid="statistics-retry-button"
                onClick={() => void fetchStatisticsData()}
              >
                重试
              </DSButton>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <StatisticsScene
        data={data}
        rangeType={rangeType}
        dateRange={dateRange}
        onRangeTypeChange={handleRangeTypeChange}
        onDateRangeChange={setDateRange}
        onExport={() => setExportModalOpen(true)}
        exportLoading={isExporting}
        startOfWeek={startOfWeek}
        logicalToday={logicalToday}
        initialCategoryKey={initialCategoryKey}
      />
      <StatExportModal
        open={exportModalOpen}
        rangeType={rangeType}
        dateRange={dateRange}
        startOfWeek={startOfWeek}
        dayStartHour={dayStartHour}
        exporting={isExporting}
        onConfirm={handleExport}
        onClose={() => {
          if (!exportingRef.current) {
            setExportModalOpen(false);
          }
        }}
      />
      <HiddenExportArea
        activeExportRequest={activeExportRequest}
        data={data}
        exportRef={exportRef}
        dailySummaryExportComponent={dailySummaryExportComponentRef.current}
        weeklySummaryExportComponent={weeklySummaryExportComponentRef.current}
        monthlySummaryExportComponent={monthlySummaryExportComponentRef.current}
        rangeSummaryExportComponent={rangeSummaryExportComponentRef.current}
        theme={currentTheme}
        colorMode={resolvedColorMode}
        startOfWeek={startOfWeek}
        dayStartHour={dayStartHour}
        logicalToday={logicalToday}
      />
    </>
  );
};

const HiddenExportArea: React.FC<{
  activeExportRequest: ExportRenderRequest | null;
  data: DBData;
  exportRef: React.RefObject<HTMLDivElement | null>;
  dailySummaryExportComponent: DailySummaryExportComponentType | null;
  weeklySummaryExportComponent: WeeklySummaryExportComponentType | null;
  monthlySummaryExportComponent: MonthlySummaryExportComponentType | null;
  rangeSummaryExportComponent: RangeSummaryExportComponentType | null;
  theme: ThemeMode;
  colorMode: 'light' | 'dark';
  startOfWeek: 0 | 1;
  dayStartHour: number;
  logicalToday: string;
}> = ({
  activeExportRequest,
  data,
  exportRef,
  dailySummaryExportComponent,
  weeklySummaryExportComponent,
  monthlySummaryExportComponent,
  rangeSummaryExportComponent,
  theme,
  colorMode,
  startOfWeek,
  dayStartHour,
  logicalToday,
}) => {
  if (!activeExportRequest) {
    return null;
  }

  const start = activeExportRequest.effectiveRange.start;
  const end = activeExportRequest.effectiveRange.end;
  const targetRangeType = activeExportRequest.rangeType;

  const getExportProps = (
    rangeStart: dayjs.Dayjs,
    rangeEnd: dayjs.Dayjs,
    targetType: StatisticsRangeType,
  ) => {
    const startStr = rangeStart.format('YYYY-MM-DD');
    const endStr = rangeEnd.format('YYYY-MM-DD');
    const effectiveEndStr = endStr > logicalToday ? logicalToday : endStr;
    const hasElapsedDates = effectiveEndStr >= startStr;
    const logs = hasElapsedDates
      ? (data.focusLogs || []).filter((log) => (
          log.date >= startStr
          && log.date <= effectiveEndStr
          && isActiveFocusLog(log)
          && toSafePositiveNumber(log.duration) > 0
        ))
      : [];
    const focusTime = sumSafePositive(logs.map((cur) => cur.duration));
    const elapsedDiff = hasElapsedDates ? diffCalendarDaysUtc(startStr, effectiveEndStr) : null;
    const elapsedDaysCount = !hasElapsedDates
      ? 0
      : Math.max(1, (elapsedDiff ?? dayjs(effectiveEndStr).startOf('day').diff(rangeStart.startOf('day'), 'day')) + 1);
    const avgFocus = elapsedDaysCount > 0 ? Math.round(focusTime / elapsedDaysCount) : 0;
    const taskSummary = buildNonProjectTaskRangeSummary(data, {
      startDate: startStr,
      endDate: effectiveEndStr,
      startOfWeek: (data.settings?.schedule?.startOfWeek ?? 1) as 0 | 1,
    });
    const computedTaskStats = computeTaskCompletionStats(taskSummary);
    const activeTaskTotal = computedTaskStats.activeTotal;
    const completionRate = computedTaskStats.completionRate;

    const elapsedDates = !hasElapsedDates
      ? []
      : enumerateDatesInRange([rangeStart.startOf('day'), dayjs(effectiveEndStr).startOf('day')]);
    const habitRangeStats = buildHabitRangeStats(
      data.habits || [],
      data.habitRecords || [],
      elapsedDates,
      dayStartHour,
    );
    const focusMinutesByDate = new Map<string, number>();
    const focusMinutesByTaskAndDate = new Map<string, Map<string, number>>();
    logs.forEach((log) => {
      const duration = toSafePositiveNumber(log.duration);
      if (duration <= 0) return;
      focusMinutesByDate.set(log.date, (focusMinutesByDate.get(log.date) ?? 0) + duration);
      if (log.taskId) {
        let byDate = focusMinutesByTaskAndDate.get(log.taskId);
        if (!byDate) {
          byDate = new Map<string, number>();
          focusMinutesByTaskAndDate.set(log.taskId, byDate);
        }
        byDate.set(log.date, (byDate.get(log.date) ?? 0) + duration);
      }
    });
    const dailyFocus: Array<{ date: string; value: number; label: string }> = [];
    let current = rangeStart.clone();
    while (current.isBefore(rangeEnd) || current.isSame(rangeEnd, 'day')) {
      const currentDateStr = current.format('YYYY-MM-DD');
      dailyFocus.push({
        date: currentDateStr,
        value: currentDateStr <= effectiveEndStr ? (focusMinutesByDate.get(currentDateStr) ?? 0) : 0,
        label: targetType === 'week' ? current.format('dddd') : currentDateStr,
      });
      current = current.add(1, 'day');
    }

    const activeHabitById = new Map((data.habits || []).filter(isActiveHabit).map((habit) => [habit.id, habit]));
    const activeHabitRecordsForRange = hasElapsedDates
      ? (data.habitRecords || []).filter(
          (record) => isActiveHabitRecord(record) && record.date >= startStr && record.date <= effectiveEndStr,
        )
      : [];
    const activeHabitRecordMap = buildActiveHabitRecordMap(activeHabitRecordsForRange);
    const habitStats = habitRangeStats.perHabit
      .map((stat) => {
        const habit = activeHabitById.get(stat.habitId)!;
        return {
          id: habit.id,
          title: habit.title,
          completedDays: stat.completedDays,
          dueDays: stat.dueDays,
          goal: habit.goal,
          unit: habit.unit,
          color: habit.color,
          // LM-023: 导出长图按应打卡天数 dueDays 计算达成率，避免把非每日习惯或新建习惯除成区间总天数
          totalDays: stat.dueDays,
          dailyChecks: dailyFocus.map((day) => {
            if (day.date > effectiveEndStr) {
              return false;
            }
            const recordKey = `${habit.id}\u0000${day.date}`;
            return (
              isHabitDueOnDate(habit, day.date, dayStartHour, {
                respectCreatedAt: true,
                hasRecord: activeHabitRecordMap.has(recordKey),
              })
              && Boolean(activeHabitRecordMap.get(recordKey)?.completed)
            );
          }),
        };
      })
      .sort((a, b) => b.completedDays - a.completedDays);
    const dedupedSleepRecords = hasElapsedDates
      ? dedupeSleepRecordsByDate(
          (data.sleepRecords || []).filter(
            (record) => record.date >= startStr && record.date <= effectiveEndStr && isActiveSyncEntity(record),
          ),
        )
      : [];
    const nightSleepRecords = dedupedSleepRecords.filter(
      (record) => !isNapOnlySleepRecord(record) && hasMainNightSleepRecord(record) && resolveNetSleepDurationMinutes(record) > 0,
    );
    const nightSleepMetrics = calculateSleepTrendMetricsFromRecords(nightSleepRecords);
    const avgSleepDuration = nightSleepMetrics.averageDurationMinutes !== null
      ? Math.round(nightSleepMetrics.averageDurationMinutes)
      : 0;
    const avgSleepQuality = nightSleepMetrics.averageQuality ?? 0;

    let sleepInfluence: {
      positive: Array<{ name: string; impact: number }>;
      negative: Array<{ name: string; impact: number }>;
    } | undefined;

    if (nightSleepRecords.length >= 5) {
      const factorStats: Record<string, { totalQuality: number; count: number }> = {};
      nightSleepRecords.forEach((record) => {
        if (!Number.isFinite(record.quality) || record.quality < 1 || record.quality > 5) return;
        new Set(record.tags || []).forEach((tag) => {
          factorStats[tag] = factorStats[tag] || { totalQuality: 0, count: 0 };
          factorStats[tag].totalQuality += record.quality;
          factorStats[tag].count += 1;
        });
      });

      const factors = SLEEP_FACTOR_META.map((factor) => {
        const stat = factorStats[factor.id];
        if (!stat || stat.count < 2) return null;
        const average = stat.totalQuality / stat.count;
        const impact = avgSleepQuality > 0 ? ((average - avgSleepQuality) / avgSleepQuality) * 100 : 0;
        return {
          name: factor.label,
          impact: Number(impact),
        };
      })
        .filter((factor): factor is { name: string; impact: number } => factor !== null)
        .sort((a, b) => a.impact - b.impact);

      sleepInfluence = {
        positive: factors.filter((factor) => factor.impact > 0).sort((a, b) => b.impact - a.impact).slice(0, 3),
        negative: factors.filter((factor) => factor.impact < 0).sort((a, b) => a.impact - b.impact).slice(0, 3),
      };
    }

    const progressRecordsByTaskId = new Map<string, ProgressRecord[]>();
    if (hasElapsedDates) {
      (data.progressRecords || []).forEach((record) => {
        if (
          record.deletedAt
          || !Number.isFinite(record.delta)
          || record.date < startStr
          || record.date > effectiveEndStr
        ) {
          return;
        }
        const list = progressRecordsByTaskId.get(record.taskId);
        if (list) {
          list.push(record);
        } else {
          progressRecordsByTaskId.set(record.taskId, [record]);
        }
      });
    }

    const progressTasks = (targetType === 'month'
      ? getProjectTasksForMonthExport(data.tasks || [])
      : targetType === 'year' || targetType === 'custom'
        ? getProjectTasksForStats(data.tasks || [])
        : getWeeklyProjectCollections(data.tasks || [], startStr, endStr, dayStartHour))
      .map((task) => {
        const isDayProgress = task.progressConfig?.unit === '天';
        const useFocusLogs = task.progressConfig?.type === 'time' && !isDayProgress;

        if (!useFocusLogs) {
          const trend = buildCountProgressTrend({
            taskId: task.id,
            rangeStart,
            rangeEnd,
            records: progressRecordsByTaskId.get(task.id) ?? [],
            unitType: isDayProgress ? 'day' : 'count',
            effectiveEndStr,
          });
          return { ...task, trend };
        }

        const taskFocusByDate = focusMinutesByTaskAndDate.get(task.id);
        const manualMinutesByDate = new Map<string, number>();
        (progressRecordsByTaskId.get(task.id) ?? []).forEach((record) => {
          if (record.unitType !== 'minute' || record.source === 'focus') {
            return;
          }
          manualMinutesByDate.set(
            record.date,
            (manualMinutesByDate.get(record.date) ?? 0) + record.delta,
          );
        });
        const trend = dailyFocus.map((day) => {
          if (day.date > effectiveEndStr) return 0;
          const focusMin = taskFocusByDate?.get(day.date) ?? 0;
          const manualMin = manualMinutesByDate.get(day.date) ?? 0;
          return Math.max(0, focusMin + manualMin);
        });
        return { ...task, trend };
      });

    const tagMap: Record<string, number> = {};
    logs.forEach((log) => {
      const tag = log.tag?.trim() || '无标签';
      tagMap[tag] = (tagMap[tag] || 0) + toSafePositiveNumber(log.duration);
    });
    const tagDistribution = Object.entries(tagMap)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    const relevantMeals = hasElapsedDates
      ? (data.dietRecords || []).filter(
          (record) => record.date >= startStr && record.date <= effectiveEndStr && isActiveSyncEntity(record),
        )
      : [];
    const relevantWater = hasElapsedDates
      ? dedupeWaterRecordsByDate(
          (data.waterRecords || []).filter(
            (record) => record.date >= startStr && record.date <= effectiveEndStr && isActiveSyncEntity(record),
          ),
        )
      : [];
    const totalWater = sumSafeNonNegative(relevantWater.map((cur) => cur.amount));
    const avgWater = elapsedDaysCount > 0 ? Math.round(totalWater / elapsedDaysCount) : 0;
    const totalCost = Math.round(
      relevantMeals.reduce((acc, cur) => acc + toSafeFiniteNonNegative(cur.cost), 0) * 100,
    ) / 100;
    const validBaseMeals = relevantMeals.filter((record) => (
      record.tags?.some((tag) => ['canteen', 'takeout', 'homemade', 'restaurant'].includes(tag))
    ));
    const takeoutCount = validBaseMeals.filter((record) => record.tags?.includes('takeout')).length;
    const takeoutRate = validBaseMeals.length > 0 ? Math.round((takeoutCount / validBaseMeals.length) * 100) : 0;

    const matchingWeeklyReview = (data.weeklyReviews || []).find(
      (review) => !review.deletedAt && review.startDate === startStr && review.endDate === endStr,
    );

    const sleepStats = nightSleepRecords.length > 0
      ? {
          avgDuration: avgSleepDuration,
          avgQuality: avgSleepQuality,
          totalRecords: nightSleepRecords.length,
          influence: sleepInfluence,
        }
      : undefined;

    return {
      startDate: startStr,
      endDate: endStr,
      dayStartHour,
      stats: {
        totalFocus: focusTime,
        avgFocus,
        completionRate: `${completionRate}%`,
        completionDetail: `${computedTaskStats.completed}/${activeTaskTotal} 项`,
        elapsedDays: elapsedDaysCount,
      },
      dailyFocus,
      tagDistribution,
      habits: habitStats,
      sleepStats,
      dietStats: {
        totalWater,
        avgWater,
        totalMeals: relevantMeals.length,
        totalCost,
        takeoutRate,
      },
      progressTasks,
      reviewContent: matchingWeeklyReview?.content || '',
      nextWeekPlan: matchingWeeklyReview?.nextWeekPlan || '',
      theme,
      colorMode,
      startOfWeek,
      username: data.settings?.general?.username || '用户',
    };
  };

  const renderExportContent = () => {
    if (targetRangeType === 'today') {
      if (!dailySummaryExportComponent) {
        return null;
      }

      const DailySummaryExportComponent = dailySummaryExportComponent;
      const todayStr = start.format('YYYY-MM-DD');
      const resolvedDayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
      const exportData = buildDailySummaryExportData(data, todayStr, resolvedDayStartHour);

      return (
        <DailySummaryExportComponent
          {...exportData}
          dayStartHour={resolvedDayStartHour}
          theme={theme}
          colorMode={colorMode}
        />
      );
    }

    const exportProps = getExportProps(start, end, targetRangeType);

    if (activeExportRequest.exportTemplate === 'monthly') {
      if (!monthlySummaryExportComponent) {
        return null;
      }

      const MonthlySummaryExportComponent = monthlySummaryExportComponent;
      return <MonthlySummaryExportComponent {...exportProps} logicalToday={logicalToday} />;
    }

    if (activeExportRequest.exportTemplate === 'range') {
      if (!rangeSummaryExportComponent) {
        return null;
      }

      const RangeSummaryExportComponent = rangeSummaryExportComponent;
      return <RangeSummaryExportComponent {...exportProps} logicalToday={logicalToday} />;
    }

    if (!weeklySummaryExportComponent) {
      return null;
    }

    const WeeklySummaryExportComponent = weeklySummaryExportComponent;
    const aiReflection = resolveWeeklyReflectionExportSummary(
      data.reflectionLetters,
      start.format('YYYY-MM-DD'),
      end.format('YYYY-MM-DD'),
    );
    return (
      <WeeklySummaryExportComponent
        {...exportProps}
        aiReflection={aiReflection}
        logicalToday={logicalToday}
      />
    );
  };

  return (
    <div
      data-export-capture-host="true"
      style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: 1080 }}
    >
      <div ref={exportRef}>
        {renderExportContent()}
      </div>
    </div>
  );
};

export default Statistics;
