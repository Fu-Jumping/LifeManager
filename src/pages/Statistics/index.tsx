
import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Card, Radio, DatePicker, Space, Button, App, Affix, Segmented } from 'antd';
import { DownloadOutlined, AppstoreOutlined, ClockCircleOutlined, BarChartOutlined, CoffeeOutlined, MoonOutlined } from '@ant-design/icons';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import { getDB, DB_UPDATED_EVENT } from '../../services/db';
import { updateDeviceSettings } from '../../commands/settings';
import type { DBData } from '../../types';
import {
    getProjectTasksForMonthExport,
    getWeeklyProjectCollections,
} from '../../services/projectCollections';
import { isProjectTask } from '../../services/projectRules';
import CustomLoading from '../../components/CustomLoading';
import PageLoadingState from '../../components/PageLoadingState';
import { useTheme } from '../../context/ThemeContext';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import { captureElementToPngDataUrl } from '../../utils/exportCapture';
import { waitForExportContainerReady } from '../../utils/exportRender';
import { isActiveFocusLog, isActiveHabit, isActiveHabitRecord, isActiveSyncEntity } from '../../utils/syncFilters';
import { resolveDailyStatsForDisplay } from '../../commands/focusDerived';
import { runExportWithDefaultPath } from '../../utils/defaultExportPathFlow';
import { buildDailySummaryExportData, resolveDailySummaryLogicalDate } from '../../utils/dailySummaryExport';
import { ensureLocalMediaAuthorized } from '../../services/mediaAuthorization';
import { extractMarkdownImageSources } from '../../utils/markdownUtils';
import { localMediaSourceToFilePath } from '../../utils/urlUtils';
import { buildNonProjectTaskRangeSummary } from '../../services/recurringTaskRangeSummary';

import FocusStatistics from './components/Focus/FocusStatistics';
import {
  buildCountProgressTrend,
  resolveStatisticsExportTarget,
  resolveWeekBounds,
  type StatisticsExportTemplate,
  type StatisticsRange,
  type StatisticsRangeType,
} from './exportLogic';
const ProgressStatistics = lazy(() => import('./components/Progress/ProgressStatistics'));
const SleepStatistics = lazy(() => import('./components/Sleep/SleepStatistics'));
const DietStatistics = lazy(() => import('./components/Diet/DietStatistics'));
import { SLEEP_FACTORS } from './components/Sleep/constants';

const { RangePicker } = DatePicker;

type ViewMode = 'all' | 'focus' | 'progress' | 'sleep' | 'diet';
type DeferredSectionKey = Exclude<ViewMode, 'all' | 'focus'>;
type StatisticsDateRange = [dayjs.Dayjs, dayjs.Dayjs];
type DailySummaryExportComponentType = (typeof import('../../components/DailySummaryExport'))['default'];
type WeeklySummaryExportComponentType = (typeof import('../../components/WeeklySummaryExport'))['default'];
type MonthlySummaryExportComponentType = (typeof import('../../components/MonthlySummaryExport'))['default'];
type RangeSummaryExportComponentType = (typeof import('../../components/RangeSummaryExport'))['default'];
type ExportRenderRequest = {
  rangeType: StatisticsRangeType;
  exportTemplate: StatisticsExportTemplate;
  effectiveRange: StatisticsRange;
};

const toDateRangeTuple = (range: StatisticsRange): StatisticsDateRange => [range.start, range.end];

const buildStatisticsExportFileName = (rangeType: StatisticsRangeType, fileNameToken: string) => {
  if (rangeType === 'today') {
    return `LifeManager_Statistics_today_${fileNameToken}.png`;
  }

  return `LifeManager_Statistics_${rangeType}_${fileNameToken}.png`;
};

const deferredSectionObserverOptions: IntersectionObserverInit = {
  rootMargin: '240px 0px',
};

const DeferredStatisticsSection: React.FC<{
  ready: boolean;
  onReveal: () => void;
  placeholder: React.ReactNode;
  children: React.ReactNode;
}> = ({ ready, onReveal, placeholder, children }) => {
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (ready || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const target = sentinelRef.current;
    if (!target) {
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        onReveal();
      }
    }, deferredSectionObserverOptions);

    observer.observe(target);

    return () => {
      observer.disconnect();
    };
  }, [onReveal, ready]);

  if (ready) {
    return <>{children}</>;
  }

  return <div ref={sentinelRef}>{placeholder}</div>;
};

const Statistics: React.FC = () => {
  const { currentTheme } = useTheme();
  const { message, modal } = App.useApp();
  const [data, setData] = useState<DBData | null>(null);
  const [loading, setLoading] = useState(true);

  const [rangeType, setRangeType] = useState<StatisticsRangeType>('week');
  const [dateRange, setDateRange] = useState<StatisticsDateRange>(toDateRangeTuple(resolveWeekBounds(dayjs(), 1)));
  
  const [viewMode, setViewMode] = useState<ViewMode>('all');
  const [revealedSections, setRevealedSections] = useState<Record<DeferredSectionKey, boolean>>({
      progress: false,
      sleep: false,
      diet: false,
  });
  
  const exportRef = useRef<HTMLDivElement>(null);
  const dailySummaryExportComponentRef = useRef<DailySummaryExportComponentType | null>(null);
  const weeklySummaryExportComponentRef = useRef<WeeklySummaryExportComponentType | null>(null);
  const monthlySummaryExportComponentRef = useRef<MonthlySummaryExportComponentType | null>(null);
  const rangeSummaryExportComponentRef = useRef<RangeSummaryExportComponentType | null>(null);
  const [activeExportRequest, setActiveExportRequest] = useState<ExportRenderRequest | null>(null);
  const startOfWeek = (data?.settings?.schedule?.startOfWeek ?? 1) as 0 | 1;
  const dayStartHour = data?.settings?.schedule?.dayStartHour ?? 0;
  const mainScrollArea = useTransientScrollbar();

  const revealSection = React.useCallback((section: DeferredSectionKey) => {
      setRevealedSections((prev) => {
          if (prev[section]) {
              return prev;
          }

          return {
              ...prev,
              [section]: true,
          };
      });
  }, []);

  const handleViewModeChange = React.useCallback((value: string | number) => {
      const nextViewMode = value as ViewMode;
      setViewMode(nextViewMode);

      if (nextViewMode === 'progress' || nextViewMode === 'sleep' || nextViewMode === 'diet') {
          revealSection(nextViewMode);
      }
  }, [revealSection]);

  useEffect(() => {
    void (async () => {
      try {
        const dbData = await getDB();
        setData({
          ...dbData,
          dailyStats: resolveDailyStatsForDisplay(dbData.dailyStats, dbData.focusLogs || []),
        });
      } catch (e) {
        console.error('Failed to load statistics db', e);
        message.error('读取统计数据失败');
      } finally {
        setLoading(false);
      }
    })();

    const handleDbUpdate = async () => {
        const dbData = await getDB();
        setData({
            ...dbData,
            dailyStats: resolveDailyStatsForDisplay(dbData.dailyStats, dbData.focusLogs || []),
        });
    };
    
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => {
        window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    };
  }, [message]);

  // Update date range when type changes
  useEffect(() => {
      if (rangeType === 'today') {
          const logicalDate = dayjs(resolveDailySummaryLogicalDate(dayjs(), dayStartHour));
          setDateRange([logicalDate.startOf('day'), logicalDate.endOf('day')]);
      } else if (rangeType === 'week') {
          setDateRange(toDateRangeTuple(resolveWeekBounds(dayjs(), startOfWeek)));
      } else if (rangeType === 'month') {
          setDateRange([dayjs().startOf('month'), dayjs().endOf('month')]);
      }
  }, [dayStartHour, rangeType, startOfWeek]);

  const ensureExportTargetReady = React.useCallback(async (request: ExportRenderRequest) => {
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

  const handleExport = async () => {
      if (!data) {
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
          return;
      }

      try {
          const localMarkdownSources = exportTarget.exportTemplate === 'daily'
              ? extractMarkdownImageSources(
                    buildDailySummaryExportData(
                        data,
                        exportTarget.effectiveRange.start.format('YYYY-MM-DD'),
                    ).journal,
                ).filter((source) => Boolean(localMediaSourceToFilePath(source)))
              : [];

          if (localMarkdownSources.length > 0) {
              await ensureLocalMediaAuthorized(localMarkdownSources);
          }

          const exportFileName = buildStatisticsExportFileName(rangeType, exportTarget.fileNameToken);
          const exportElement = await ensureExportTargetReady({
              rangeType,
              exportTemplate: exportTarget.exportTemplate,
              effectiveRange: exportTarget.effectiveRange,
          });
          const exportWidth = Math.ceil(exportElement.getBoundingClientRect().width || 1600);
          const exportHeight = Math.ceil(exportElement.scrollHeight || exportElement.getBoundingClientRect().height);
          const url = await captureElementToPngDataUrl(exportElement, {
              html2canvas: {
                  useCORS: true,
                  scale: 2,
                  backgroundColor: null,
                  ...(exportTarget.exportTemplate === 'daily'
                      ? {
                          width: exportWidth,
                          height: exportHeight,
                          windowWidth: exportWidth,
                          windowHeight: exportHeight,
                          scrollX: 0,
                          scrollY: 0,
                        }
                      : {}),
              }
          });
          
          if (window.electronAPI?.saveImage) {
              const persistExportPath = async (dir: string) => {
                  const settingsResult = await updateDeviceSettings({
                      general: { exportPath: dir }
                  });
                  setData(prev => prev ? { ...prev, settings: settingsResult.settings } : prev);
              };

              await runExportWithDefaultPath({
                  exportPath: data?.settings?.general?.exportPath,
                  confirm: (config) => modal.confirm(config),
                  selectFolder: () => window.electronAPI?.selectMedia
                      ? window.electronAPI.selectMedia({ mode: 'folder' })
                      : Promise.resolve({ canceled: true, filePaths: [], baseDir: null }),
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
          console.error(error);
          message.error('导出失败');
          window.setTimeout(() => {
              flushSync(() => {
                  setActiveExportRequest(null);
              });
          }, 0);
      }
  };

  if (loading || !data) {
      return <PageLoadingState size={48} />;
  }

  // Common Props
  const commonProps = {
    dateRange,
  };

  const cardStyle = {
    borderRadius: 16,
    boxShadow: '0 4px 15px var(--color-shadow)',
    border: 'none',
    background: 'var(--color-bg-container)'
  };

  const renderSectionFallback = (label: string) => (
      <div
          aria-label={`${label}加载中`}
          style={{ display: 'flex', justifyContent: 'center', padding: '40px 0' }}
      >
          <CustomLoading size={32} />
      </div>
  );

  return (
    <div style={{ 
      height: '100%', 
      display: 'flex', 
      flexDirection: 'column', 
      overflow: 'hidden',
      gap: 16
    }}>
      {/* Top Control Bar */}
      <Card 
        style={{ ...cardStyle, flexShrink: 0 }} 
        styles={{ body: { padding: '12px 24px' } }}
      >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <Space size={16}>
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
                            if (val) setDateRange(toDateRangeTuple(resolveWeekBounds(val, startOfWeek)));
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
                            if (vals && vals[0] && vals[1]) setDateRange([vals[0].startOf('day'), vals[1].endOf('day')]);
                        }}
                        allowClear={false}
                      />
                  )}
              </Space>

              <Space>
                  <Button 
                      data-testid="statistics-export-button"
                      icon={<DownloadOutlined />} 
                      onClick={handleExport}
                  >
                      导出统计图
                  </Button>
              </Space>
          </div>
      </Card>

      {/* Navigation & Content */}
      <div
          data-testid="statistics-scroll-container"
          className={mainScrollArea.scrollbarClassName}
          onScroll={mainScrollArea.handleScroll}
          style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              overflowX: 'hidden',
              padding: 4,
          }}
      >
          <Affix offsetTop={0}>
            <div style={{ marginBottom: 16, textAlign: 'center', padding: '8px 0', background: 'transparent' }}>
               <Segmented
                  value={viewMode}
                  onChange={handleViewModeChange}
                  options={[
                    { label: '全部总览', value: 'all', icon: <AppstoreOutlined /> },
                    { label: '专注与习惯', value: 'focus', icon: <ClockCircleOutlined /> },
                    { label: '进度追踪', value: 'progress', icon: <BarChartOutlined /> },
                    { label: '睡眠分析', value: 'sleep', icon: <MoonOutlined /> },
                    { label: '饮食健康', value: 'diet', icon: <CoffeeOutlined /> },
                  ]}
                  size="large"
               />
            </div>
          </Affix>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 32, paddingBottom: 40 }}>
              
              {/* Focus Section */}
              {(viewMode === 'all' || viewMode === 'focus') && (
                  <div id="focus-section">
                      {viewMode === 'all' && <h3 style={{ marginBottom: 16, color: 'var(--color-text-secondary)' }}>专注与习惯</h3>}
                      <FocusStatistics 
                          {...commonProps}
                          tasks={data.tasks}
                          taskOccurrences={data.taskOccurrences || []}
                          focusLogs={data.focusLogs}
                          habits={data.habits}
                          habitRecords={data.habitRecords}
                          rangeType={rangeType}
                      />
                  </div>
              )}

              {/* Progress Section */}
              {(viewMode === 'all' || viewMode === 'progress') && (
                  <div id="progress-section">
                      {viewMode === 'all' && <h3 style={{ marginBottom: 16, color: 'var(--color-text-secondary)' }}>进度追踪</h3>}
                      <DeferredStatisticsSection
                          ready={viewMode === 'progress' || revealedSections.progress}
                          onReveal={() => revealSection('progress')}
                          placeholder={renderSectionFallback('进度追踪')}
                      >
                          <Suspense fallback={renderSectionFallback('进度追踪')}>
                              <ProgressStatistics
                                  {...commonProps}
                                  tasks={data.tasks}
                                  records={data.progressRecords || []}
                              />
                          </Suspense>
                      </DeferredStatisticsSection>
                  </div>
              )}

              {/* Sleep Section */}
              {(viewMode === 'all' || viewMode === 'sleep') && (
                  <div id="sleep-section">
                      {viewMode === 'all' && <h3 style={{ marginBottom: 16, color: 'var(--color-text-secondary)' }}>睡眠分析</h3>}
                      <DeferredStatisticsSection
                          ready={viewMode === 'sleep' || revealedSections.sleep}
                          onReveal={() => revealSection('sleep')}
                          placeholder={renderSectionFallback('睡眠分析')}
                      >
                          <Suspense fallback={renderSectionFallback('睡眠分析')}>
                              <SleepStatistics
                                  {...commonProps}
                                  records={data.sleepRecords || []}
                              />
                          </Suspense>
                      </DeferredStatisticsSection>
                  </div>
              )}

              {/* Diet Section */}
              {(viewMode === 'all' || viewMode === 'diet') && (
                  <div id="diet-section">
                      {viewMode === 'all' && <h3 style={{ marginBottom: 16, color: 'var(--color-text-secondary)' }}>饮食健康</h3>}
                      <DeferredStatisticsSection
                          ready={viewMode === 'diet' || revealedSections.diet}
                          onReveal={() => revealSection('diet')}
                          placeholder={renderSectionFallback('饮食健康')}
                      >
                          <Suspense fallback={renderSectionFallback('饮食健康')}>
                              <DietStatistics
                                  {...commonProps}
                                  dietRecords={data.dietRecords || []}
                                  waterRecords={data.waterRecords || []}
                              />
                          </Suspense>
                      </DeferredStatisticsSection>
                  </div>
              )}

          </div>
      </div>

      <HiddenExportArea 
          activeExportRequest={activeExportRequest}
          data={data} 
          exportRef={exportRef}
          dailySummaryExportComponent={dailySummaryExportComponentRef.current}
          weeklySummaryExportComponent={weeklySummaryExportComponentRef.current}
          monthlySummaryExportComponent={monthlySummaryExportComponentRef.current}
          rangeSummaryExportComponent={rangeSummaryExportComponentRef.current}
          theme={currentTheme}
      />
    </div>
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
    theme: any;
}> = ({
    activeExportRequest,
    data,
    exportRef,
    dailySummaryExportComponent,
    weeklySummaryExportComponent,
    monthlySummaryExportComponent,
    rangeSummaryExportComponent,
    theme,
}) => {
    if (!activeExportRequest) {
        return null;
    }

    const start = activeExportRequest.effectiveRange.start;
    const end = activeExportRequest.effectiveRange.end;
    const targetRangeType = activeExportRequest.rangeType;

    const getExportProps = (rangeStart: dayjs.Dayjs, rangeEnd: dayjs.Dayjs, rType: StatisticsRangeType) => {
        const startStr = rangeStart.format('YYYY-MM-DD');
        const endStr = rangeEnd.format('YYYY-MM-DD');

        const logs = data.focusLogs.filter((log) => log.date >= startStr && log.date <= endStr && isActiveFocusLog(log));
        const focusTime = logs.reduce((acc, cur) => acc + cur.duration, 0);
        const daysDiff = rangeEnd.diff(rangeStart, 'day') + 1;
        const avgFocus = Math.round(focusTime / daysDiff);

        const taskSummary = buildNonProjectTaskRangeSummary(data, {
            startDate: startStr,
            endDate: endStr,
        });
        const completedTasks = taskSummary.completed;
        const completionRate = taskSummary.total > 0 ? Math.round((completedTasks / taskSummary.total) * 100) : 0;

        const habitStats = data.habits
            .filter(isActiveHabit)
            .map((habit) => {
                const completedDays = data.habitRecords.filter((record) =>
                    record.habitId === habit.id &&
                    record.date >= startStr &&
                    record.date <= endStr &&
                    record.completed &&
                    isActiveHabitRecord(record),
                ).length;

                return {
                    id: habit.id,
                    title: habit.title,
                    completedDays,
                    goal: habit.goal,
                    unit: habit.unit,
                    color: habit.color,
                };
            })
            .sort((a, b) => b.completedDays - a.completedDays);

        const sleepRecords = data.sleepRecords?.filter(
            (record) => record.date >= startStr && record.date <= endStr && isActiveSyncEntity(record),
        ) || [];
        const avgSleepDuration = sleepRecords.length > 0
            ? Math.round(sleepRecords.reduce((acc, cur) => acc + cur.duration, 0) / sleepRecords.length)
            : 0;
        const avgSleepQuality = sleepRecords.length > 0
            ? sleepRecords.reduce((acc, cur) => acc + cur.quality, 0) / sleepRecords.length
            : 0;

        let sleepInfluence = undefined;
        if (sleepRecords.length >= 5) {
            const factorStats: Record<string, { totalQuality: number; count: number }> = {};
            sleepRecords.forEach((record) => {
                (record.tags || []).forEach((tag) => {
                    if (!factorStats[tag]) factorStats[tag] = { totalQuality: 0, count: 0 };
                    factorStats[tag].totalQuality += record.quality;
                    factorStats[tag].count += 1;
                });
            });

            const factors = SLEEP_FACTORS.map((factor) => {
                const stat = factorStats[factor.id];
                if (!stat || stat.count < 2) return null;
                const avg = stat.totalQuality / stat.count;
                const impact = avgSleepQuality > 0 ? ((avg - avgSleepQuality) / avgSleepQuality) * 100 : 0;
                return {
                    name: factor.label,
                    impact: Number(impact),
                };
            }).filter((factor): factor is { name: string; impact: number } => factor !== null).sort((a, b) => a.impact - b.impact);

            sleepInfluence = {
                positive: factors.filter((factor) => factor.impact > 0).sort((a, b) => b.impact - a.impact).slice(0, 3),
                negative: factors.filter((factor) => factor.impact < 0).sort((a, b) => a.impact - b.impact).slice(0, 3),
            };
        }

        const progressTasks = (rType === 'month'
            ? getProjectTasksForMonthExport(data.tasks || [])
            : getWeeklyProjectCollections(data.tasks || [], startStr, endStr))
            .map((task) => {
                const countTrend = task.progressConfig?.type === 'time'
                    ? null
                    : buildCountProgressTrend({
                        taskId: task.id,
                        rangeStart,
                        rangeEnd,
                        records: data.progressRecords || [],
                    });
                const trend: number[] = [];
                let current = rangeStart.clone();

                while (current.isBefore(rangeEnd) || current.isSame(rangeEnd, 'day')) {
                    const currentDateStr = current.format('YYYY-MM-DD');
                    let value = 0;

                    if (task.progressConfig?.type === 'time') {
                        value = logs
                            .filter((log) => log.date === currentDateStr && log.taskId === task.id)
                            .reduce((acc, cur) => acc + cur.duration, 0);
                    } else {
                        value = countTrend?.[trend.length] || 0;
                    }

                    trend.push(value);
                    current = current.add(1, 'day');
                }

                return { ...task, trend };
            });

        const dailyFocus = [];
        let current = rangeStart.clone();
        while (current.isBefore(rangeEnd) || current.isSame(rangeEnd, 'day')) {
            const currentDateStr = current.format('YYYY-MM-DD');
            const currentDayLogs = logs.filter((log) => log.date === currentDateStr);
            dailyFocus.push({
                date: currentDateStr,
                value: currentDayLogs.reduce((acc, cur) => acc + cur.duration, 0),
                label: rType === 'week' ? current.format('dddd') : currentDateStr,
            });
            current = current.add(1, 'day');
        }

        const tagMap: Record<string, number> = {};
        logs.forEach((log) => {
            const tag = log.tag || '无标签';
            tagMap[tag] = (tagMap[tag] || 0) + log.duration;
        });
        const tagDist = Object.entries(tagMap).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

        const relevantMeals = (data.dietRecords || []).filter(
            (record) => record.date >= startStr && record.date <= endStr && isActiveSyncEntity(record),
        );
        const relevantWater = (data.waterRecords || []).filter(
            (record) => record.date >= startStr && record.date <= endStr && isActiveSyncEntity(record),
        );
        const totalWater = relevantWater.reduce((acc, cur) => acc + cur.amount, 0);
        const avgWater = daysDiff > 0 ? Math.round(totalWater / daysDiff) : 0;
        const totalCost = relevantMeals.reduce((acc, cur) => acc + (cur.cost || 0), 0);
        const validBaseMeals = relevantMeals.filter((record) => record.tags && record.tags.some((tag) => ['canteen', 'takeout', 'homemade', 'restaurant'].includes(tag)));
        const takeoutCount = validBaseMeals.filter((record) => record.tags.includes('takeout')).length;
        const takeoutRate = validBaseMeals.length > 0 ? Math.round((takeoutCount / validBaseMeals.length) * 100) : 0;

        return {
            startDate: startStr,
            endDate: endStr,
            stats: { totalFocus: focusTime, avgFocus, completionRate: `${completionRate}%` },
            dailyFocus,
            tagDistribution: tagDist,
            habits: habitStats,
            sleepStats: {
                avgDuration: avgSleepDuration,
                avgQuality: avgSleepQuality,
                totalRecords: sleepRecords.length,
                influence: sleepInfluence,
            },
            dietStats: { totalWater, avgWater, totalMeals: relevantMeals.length, totalCost, takeoutRate },
            progressTasks,
            theme,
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
            const exportData = buildDailySummaryExportData(data, todayStr);

            return (
                <DailySummaryExportComponent
                    {...exportData}
                    theme={theme}
                />
            );
        }

        const exportProps = getExportProps(start, end, targetRangeType);

        if (activeExportRequest.exportTemplate === 'monthly') {
            if (!monthlySummaryExportComponent) {
                return null;
            }

            const MonthlySummaryExportComponent = monthlySummaryExportComponent;
            return <MonthlySummaryExportComponent {...exportProps} />;
        }

        if (activeExportRequest.exportTemplate === 'range') {
            if (!rangeSummaryExportComponent) {
                return null;
            }

            const RangeSummaryExportComponent = rangeSummaryExportComponent;
            return <RangeSummaryExportComponent {...exportProps} />;
        }

        if (!weeklySummaryExportComponent) {
            return null;
        }

        const WeeklySummaryExportComponent = weeklySummaryExportComponent;
        return <WeeklySummaryExportComponent {...exportProps} reviewContent="" nextWeekPlan="" />;
    };

    return (
        <div
            data-export-capture-host="true"
            style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: targetRangeType === 'today' ? 1600 : 900 }}
        >
            <div ref={exportRef}>
                {renderExportContent()}
            </div>
        </div>
    );
};

export default Statistics;
