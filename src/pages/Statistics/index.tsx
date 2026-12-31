import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App } from 'antd';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';

import { updateDeviceSettings } from '../../commands/settings';
import {
  buildDailySummaryPayload,
  buildMonthlySummaryPayload,
  buildRangeSummaryPayload,
  buildWeeklySummaryPayload,
  type DailySummaryExportPayload,
  type MonthlySummaryExportPayload,
  type RangeSummaryExportPayload,
  type WeeklySummaryExportPayload,
} from '../../shared/summaryAggregation';
import {
  buildExportHtml2CanvasOptions,
  captureElementToPngDataUrl,
} from '../../utils/exportCapture';
import { waitForExportContainerReady } from '../../utils/exportRender';
import { runExportWithDefaultPath } from '../../utils/defaultExportPathFlow';
import { authorizeLocalMarkdownMedia, ensureLocalMediaAuthorized } from '../../services/mediaAuthorization';
import { getDB, DB_UPDATED_EVENT } from '../../services/db';
import { invalidateRawDbSnapshot } from '../../services/dbSnapshot';
import { resolveDailyStatsForDisplay } from '../../commands/focusDerived';
import { formatLogicalDate } from '../../utils/logicalDate';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { useLogicalToday } from '../../hooks/useLogicalToday';
import { useTheme, type ThemeMode } from '../../context/ThemeContext';
import type { DBData } from '../../types';
import { DSButton } from '../../components/design-system';
import { buildStatisticsExportFileName } from '../../shared/brand';
import StatisticsScene from './StatisticsScene';
import StatExportModal from './components/StatExportModal';
import {
  resolveInitialStatisticsRange,
  resolveStatisticsRangeForType,
  type StatisticsDateRange,
} from './statisticsRange';
import {
  resolveStatisticsExportTarget,
  type StatisticsRangeType,
} from './exportLogic';
type DailySummaryExportComponentType = (typeof import('../../components/DailySummaryExport'))['default'];
type WeeklySummaryExportComponentType = (typeof import('../../components/WeeklySummaryExport'))['default'];
type MonthlySummaryExportComponentType = (typeof import('../../components/MonthlySummaryExport'))['default'];
type RangeSummaryExportComponentType = (typeof import('../../components/RangeSummaryExport'))['default'];

type ExportRenderRequest =
  | { exportTemplate: 'daily'; payload: DailySummaryExportPayload }
  | { exportTemplate: 'weekly'; payload: WeeklySummaryExportPayload }
  | { exportTemplate: 'monthly'; payload: MonthlySummaryExportPayload }
  | { exportTemplate: 'range'; payload: RangeSummaryExportPayload };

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
  const exportAbortControllerRef = useRef<AbortController | null>(null);
  const exportConfirmDestroyRef = useRef<(() => void) | null>(null);
  const exportLoadingCloseRef = useRef<(() => void) | null>(null);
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
      exportAbortControllerRef.current?.abort();
      exportAbortControllerRef.current = null;
      exportConfirmDestroyRef.current?.();
      exportConfirmDestroyRef.current = null;
      exportLoadingCloseRef.current?.();
      exportLoadingCloseRef.current = null;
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
      const detail = (event as CustomEvent<{ key?: keyof DBData | 'all'; value?: unknown }>).detail;
      if (detail?.key && detail.key !== 'all' && !STATISTICS_RELEVANT_DB_KEYS.has(detail.key)) {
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

    const initialTarget = resolveStatisticsExportTarget({
      rangeType,
      dateRange: {
        start: dateRange[0],
        end: dateRange[1],
      },
      now: dayjs(),
      startOfWeek,
      dayStartHour,
    });

    if (initialTarget.warningMessage) {
      message.warning(initialTarget.warningMessage);
      setExportModalOpen(false);
      return;
    }

    const abortController = new AbortController();
    exportAbortControllerRef.current = abortController;
    exportingRef.current = true;
    setIsExporting(true);
    const loadingClose = message.loading ? message.loading('正在生成导出图片…', 0) : null;
    exportLoadingCloseRef.current = loadingClose;

    const closeLoadingToast = () => {
      exportLoadingCloseRef.current?.();
      exportLoadingCloseRef.current = null;
    };

    try {
      // XV-01：导出前强刷主进程权威 DB 快照，绕过 250ms 防抖与缓存窗口
      invalidateRawDbSnapshot();
      const freshRawDb = await getDB();
      if (!mountedRef.current || abortController.signal.aborted) {
        return;
      }

      const freshDb: DBData = {
        ...freshRawDb,
        dailyStats: resolveDailyStatsForDisplay(freshRawDb.dailyStats, freshRawDb.focusLogs || []),
      };
      fetchSeqRef.current += 1;
      setData(freshDb);

      const freshStartOfWeek = (freshDb.settings?.schedule?.startOfWeek ?? 1) as 0 | 1;
      const freshDayStartHour = freshDb.settings?.schedule?.dayStartHour ?? 0;
      const freshLogicalToday =
        freshDayStartHour === dayStartHour
          ? logicalToday
          : formatLogicalDate(undefined, freshDayStartHour);
      const exportTarget = resolveStatisticsExportTarget({
        rangeType,
        dateRange: {
          start: dateRange[0],
          end: dateRange[1],
        },
        now: dayjs(),
        startOfWeek: freshStartOfWeek,
        dayStartHour: freshDayStartHour,
      });

      if (exportTarget.warningMessage) {
        message.warning(exportTarget.warningMessage);
        return;
      }

      const startStr = exportTarget.effectiveRange.start.format('YYYY-MM-DD');
      const endStr = exportTarget.effectiveRange.end.format('YYYY-MM-DD');
      let renderRequest: ExportRenderRequest;

      if (exportTarget.exportTemplate === 'daily') {
        const dailyPayload = buildDailySummaryPayload(freshDb, startStr, {
          dayStartHour: freshDayStartHour,
          startOfWeek: freshStartOfWeek,
        });
        renderRequest = { exportTemplate: 'daily', payload: dailyPayload };
        const activeMealImages = dailyPayload.dietRecords
          .filter((record) => record.image?.trim())
          .map((record) => record.image!.trim());
        await Promise.all([
          authorizeLocalMarkdownMedia(dailyPayload.journal).catch(() => undefined),
          activeMealImages.length > 0
            ? ensureLocalMediaAuthorized(activeMealImages).catch(() => undefined)
            : Promise.resolve(),
        ]);
      } else if (exportTarget.exportTemplate === 'weekly') {
        const weeklyPayload = buildWeeklySummaryPayload(freshDb, startStr, endStr, {
          dayStartHour: freshDayStartHour,
          startOfWeek: freshStartOfWeek,
          logicalToday: freshLogicalToday,
        });
        renderRequest = { exportTemplate: 'weekly', payload: weeklyPayload };
        await authorizeLocalMarkdownMedia(
          `${weeklyPayload.reviewContent}\n${weeklyPayload.nextWeekPlan}`,
        ).catch(() => undefined);
      } else if (exportTarget.exportTemplate === 'monthly') {
        renderRequest = {
          exportTemplate: 'monthly',
          payload: buildMonthlySummaryPayload(freshDb, startStr, endStr, {
            dayStartHour: freshDayStartHour,
            startOfWeek: freshStartOfWeek,
            logicalToday: freshLogicalToday,
          }),
        };
      } else {
        renderRequest = {
          exportTemplate: 'range',
          payload: buildRangeSummaryPayload(freshDb, startStr, endStr, {
            dayStartHour: freshDayStartHour,
            startOfWeek: freshStartOfWeek,
            logicalToday: freshLogicalToday,
          }),
        };
      }

      if (!mountedRef.current || abortController.signal.aborted) {
        return;
      }

      const exportFileName = buildStatisticsExportFileName(rangeType, exportTarget.fileNameToken);
      const exportElement = await ensureExportTargetReady(renderRequest);
      if (!exportElement || !mountedRef.current || abortController.signal.aborted) {
        return;
      }

      const url = await captureElementToPngDataUrl(exportElement, {
        html2canvas: buildExportHtml2CanvasOptions(exportElement),
      });
      if (!mountedRef.current || abortController.signal.aborted) {
        return;
      }

      closeLoadingToast();
      flushSync(() => {
        setActiveExportRequest(null);
      });

      if (
        window.electronAPI?.saveImage
        && (
          window.electronAPI?.selectDirectory
          || window.electronAPI?.selectMedia
          || freshDb.settings?.general?.exportPath?.trim()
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
          exportPath: freshDb.settings?.general?.exportPath,
          awaitConfirm: true,
          abortSignal: abortController.signal,
          isCancelled: () => !mountedRef.current || abortController.signal.aborted,
          onConfirmRef: (destroy) => {
            exportConfirmDestroyRef.current = destroy;
          },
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
            if (!mountedRef.current || abortController.signal.aborted) return;
            if (type === 'success') message.success(msg);
            if (type === 'error') message.error(msg);
            if (type === 'info') message.info(msg);
          },
          dataUrl: url,
          fileName: exportFileName,
        });
      } else {
        if (!mountedRef.current || abortController.signal.aborted) {
          return;
        }
        const link = document.createElement('a');
        link.download = exportFileName;
        link.href = url;
        link.click();
        message.success('导出成功');
      }
    } catch (error) {
      if (!mountedRef.current || abortController.signal.aborted) {
        return;
      }
      const errorName = error !== null && typeof error === 'object' && 'name' in error
        ? (error as { name?: unknown }).name
        : undefined;
      if (errorName === 'ExportCancelledError' || !mountedRef.current) {
        return;
      }
      console.error(error);
      if (errorName === 'ExportTooLargeError') {
        message.error(
          error instanceof Error && error.message
            ? error.message
            : '导出内容过长，请精简内容或分段导出后重试',
        );
      } else {
        message.error(toAppUserFriendlyError(error, '导出失败，请稍后重试'));
      }
    } finally {
      closeLoadingToast();
      exportConfirmDestroyRef.current = null;
      if (exportAbortControllerRef.current === abortController) {
        exportAbortControllerRef.current = null;
      }
      exportingRef.current = false;
      if (mountedRef.current) {
        setIsExporting(false);
        flushSync(() => {
          setActiveExportRequest(null);
        });
        setExportModalOpen(false);
      }
    }
  }, [data, dateRange, dayStartHour, ensureExportTargetReady, logicalToday, message, modal, rangeType, startOfWeek]);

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
        exportRef={exportRef}
        dailySummaryExportComponent={dailySummaryExportComponentRef.current}
        weeklySummaryExportComponent={weeklySummaryExportComponentRef.current}
        monthlySummaryExportComponent={monthlySummaryExportComponentRef.current}
        rangeSummaryExportComponent={rangeSummaryExportComponentRef.current}
        theme={currentTheme}
        colorMode={resolvedColorMode}
      />
    </>
  );
};

const HiddenExportArea: React.FC<{
  activeExportRequest: ExportRenderRequest | null;
  exportRef: React.RefObject<HTMLDivElement | null>;
  dailySummaryExportComponent: DailySummaryExportComponentType | null;
  weeklySummaryExportComponent: WeeklySummaryExportComponentType | null;
  monthlySummaryExportComponent: MonthlySummaryExportComponentType | null;
  rangeSummaryExportComponent: RangeSummaryExportComponentType | null;
  theme: ThemeMode;
  colorMode: 'light' | 'dark';
}> = ({
  activeExportRequest,
  exportRef,
  dailySummaryExportComponent,
  weeklySummaryExportComponent,
  monthlySummaryExportComponent,
  rangeSummaryExportComponent,
  theme,
  colorMode,
}) => {
  if (!activeExportRequest) {
    return null;
  }

  const renderExportContent = () => {
    if (activeExportRequest.exportTemplate === 'daily') {
      if (!dailySummaryExportComponent) {
        return null;
      }
      const DailySummaryExportComponent = dailySummaryExportComponent;
      const { mediaPaths: _mediaPaths, ...dailyExportProps } = activeExportRequest.payload;
      return (
        <DailySummaryExportComponent
          {...dailyExportProps}
          theme={theme}
          colorMode={colorMode}
        />
      );
    }

    if (activeExportRequest.exportTemplate === 'monthly') {
      if (!monthlySummaryExportComponent) {
        return null;
      }
      const MonthlySummaryExportComponent = monthlySummaryExportComponent;
      const {
        effectiveEndDate: _effectiveEndDate,
        activeProjectCount: _activeProjectCount,
        ...monthlyExportProps
      } = activeExportRequest.payload;
      return (
        <MonthlySummaryExportComponent
          {...monthlyExportProps}
          theme={theme}
          colorMode={colorMode}
        />
      );
    }

    if (activeExportRequest.exportTemplate === 'range') {
      if (!rangeSummaryExportComponent) {
        return null;
      }
      const RangeSummaryExportComponent = rangeSummaryExportComponent;
      const {
        effectiveEndDate: _effectiveEndDate,
        activeProjectCount: _activeProjectCount,
        rangeTruncated: _rangeTruncated,
        aggregationGranularity: _aggregationGranularity,
        rangeWarning: _rangeWarning,
        ...rangeExportProps
      } = activeExportRequest.payload;
      return (
        <RangeSummaryExportComponent
          {...rangeExportProps}
          theme={theme}
          colorMode={colorMode}
        />
      );
    }

    if (!weeklySummaryExportComponent) {
      return null;
    }
    const WeeklySummaryExportComponent = weeklySummaryExportComponent;
    const {
      mediaPaths: _mediaPaths,
      effectiveEndDate: _effectiveEndDate,
      activeProjectCount: _activeProjectCount,
      ...weeklyExportProps
    } = activeExportRequest.payload;
    return (
      <WeeklySummaryExportComponent
        {...weeklyExportProps}
        theme={theme}
        colorMode={colorMode}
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
