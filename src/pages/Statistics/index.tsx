
import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Card, Radio, DatePicker, Space, Button, App, Affix, Segmented } from 'antd';
import { DownloadOutlined, AppstoreOutlined, ClockCircleOutlined, BarChartOutlined, CoffeeOutlined, MoonOutlined } from '@ant-design/icons';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import { getDB, DB_UPDATED_EVENT } from '../../services/db';
import { updateDeviceSettings } from '../../commands/settings';
import type { DBData } from '../../types';
import {
    getDailyProjectCollections,
    getProjectTasksForMonthExport,
    getWeeklyProjectCollections,
} from '../../services/projectCollections';
import { isProjectTask } from '../../services/projectRules';
import CustomLoading from '../../components/CustomLoading';
import { useTheme } from '../../context/ThemeContext';
import { captureElementToPngDataUrl } from '../../utils/exportCapture';
import { normalizeExportDir } from '../../utils/exportPath';
import { waitForExportContainerReady } from '../../utils/exportRender';
import { isRegularTaskVisibleOnDate } from '../../utils/taskDateVisibility';
import { isActiveFocusLog, isActiveHabit, isActiveHabitRecord } from '../../utils/syncFilters';
import { resolveDailyStatsForDisplay } from '../../commands/focusDerived';

import FocusStatistics from './components/Focus/FocusStatistics';
const ProgressStatistics = lazy(() => import('./components/Progress/ProgressStatistics'));
const SleepStatistics = lazy(() => import('./components/Sleep/SleepStatistics'));
const DietStatistics = lazy(() => import('./components/Diet/DietStatistics'));
import { SLEEP_FACTORS } from './components/Sleep/constants';

const { RangePicker } = DatePicker;

type ViewMode = 'all' | 'focus' | 'progress' | 'sleep' | 'diet';
type DeferredSectionKey = Exclude<ViewMode, 'all' | 'focus'>;
type StatisticsRangeType = 'today' | 'week' | 'month' | 'custom';
type DailySummaryExportComponentType = (typeof import('../../components/DailySummaryExport'))['default'];
type WeeklySummaryExportComponentType = (typeof import('../../components/WeeklySummaryExport'))['default'];
type MonthlySummaryExportComponentType = (typeof import('../../components/MonthlySummaryExport'))['default'];
type ExportRenderRequest = {
  isLastPeriod: boolean;
  rangeType: StatisticsRangeType;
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
  const { message } = App.useApp();
  const [data, setData] = useState<DBData | null>(null);
  const [loading, setLoading] = useState(true);

  const [rangeType, setRangeType] = useState<StatisticsRangeType>('week');
  const [dateRange, setDateRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([
      dayjs().startOf('week'), 
      dayjs().endOf('week')
  ]);
  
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
  const [activeExportRequest, setActiveExportRequest] = useState<ExportRenderRequest | null>(null);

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

    const handleDbUpdate = async (e: Event) => {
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
          setDateRange([dayjs(), dayjs()]);
      } else if (rangeType === 'week') {
          setDateRange([dayjs().startOf('week'), dayjs().endOf('week')]);
      } else if (rangeType === 'month') {
          setDateRange([dayjs().startOf('month'), dayjs().endOf('month')]);
      }
  }, [rangeType]);

  const ensureExportTargetReady = React.useCallback(async (request: ExportRenderRequest) => {
      if (request.rangeType === 'today') {
          if (!dailySummaryExportComponentRef.current) {
              const module = await import('../../components/DailySummaryExport');
              dailySummaryExportComponentRef.current = module.default;
          }
      } else if (request.rangeType === 'month') {
          if (!monthlySummaryExportComponentRef.current) {
              const module = await import('../../components/MonthlySummaryExport');
              monthlySummaryExportComponentRef.current = module.default;
          }
      } else if (!weeklySummaryExportComponentRef.current) {
          const module = await import('../../components/WeeklySummaryExport');
          weeklySummaryExportComponentRef.current = module.default;
      }

      flushSync(() => {
          setActiveExportRequest(request);
      });

      return waitForExportContainerReady(exportRef);
  }, []);

  const handleExport = async () => {
      // Logic to determine if we should export Last Period instead
      const [start, end] = dateRange;
      const startOfWeek = data?.settings?.schedule?.startOfWeek ?? 1;
      
      let useLastPeriod = false;
      let filenameDate = dayjs().format('YYYYMMDD');

      // Weekly Export Constraint & "Last Week" Logic
      if (rangeType === 'week') {
          const isFirstDayOfWeek = dayjs().day() === startOfWeek;
          const isViewingCurrentWeek = dayjs().isSame(end, 'day') || (dayjs().isAfter(start) && dayjs().isBefore(end));
          
          if (isFirstDayOfWeek && isViewingCurrentWeek) {
              useLastPeriod = true;
              filenameDate = end.subtract(1, 'week').format('YYYYMMDD');
          } else if (!dayjs().isSame(end, 'day')) {
               if (dayjs().isBefore(end, 'day')) {
                   message.warning(`本周总结仅可在周${end.format('dd')}导出`);
                   return;
               }
          }
      }

      // Monthly Export Constraint & "Last Month" Logic
      if (rangeType === 'month') {
          const now = dayjs();
          const isFirstDayOfMonth = now.date() === 1;
          const isViewingCurrentMonth = now.isSame(start, 'month');
          
          if (isFirstDayOfMonth && isViewingCurrentMonth) {
              useLastPeriod = true;
              filenameDate = end.subtract(1, 'month').format('YYYYMMDD');
          } else {
              const daysInMonth = end.date();
              const allowedStartDay = daysInMonth - 2; 
              const isLast3Days = now.isSame(end, 'month') && now.date() >= allowedStartDay;
              const nextMonthFirst = end.add(1, 'day');
              const isNextMonthFirst = now.isSame(nextMonthFirst, 'day');
              
              if (!isLast3Days && !isNextMonthFirst) {
                  message.warning('本月总结仅可在月末最后3天或次月1日导出');
                  return;
              }
          }
      }

      try {
          const exportElement = await ensureExportTargetReady({
              isLastPeriod: useLastPeriod,
              rangeType,
          });
          const url = await captureElementToPngDataUrl(exportElement, {
              html2canvas: {
                  useCORS: true,
                  scale: 2,
                  backgroundColor: null
              }
          });
          
          if (window.electronAPI?.saveImage) {
              const exportPath = normalizeExportDir(data?.settings?.general?.exportPath);
              const result = await window.electronAPI.saveImage(url, `LifeManager_Statistics_${rangeType}_${filenameDate}.png`, exportPath);
              if ((result as any).normalizedDir && exportPath && (result as any).normalizedDir !== exportPath && data?.settings) {
                  const settingsResult = await updateDeviceSettings({
                      general: { exportPath: (result as any).normalizedDir }
                  });
                  setData(prev => prev ? { ...prev, settings: settingsResult.settings } : prev);
              }
              if ((result as any).error) {
                  message.error((result as any).error);
                  return;
              }
              if (!result.canceled) {
                  message.success('导出成功');
              }
          } else {
              const link = document.createElement('a');
              link.download = `LifeManager_Statistics_${rangeType}_${filenameDate}.png`;
              link.href = url;
              link.click();
              message.success('导出成功');
          }
      } catch (error) {
          console.error(error);
          message.error('导出失败');
      } finally {
          flushSync(() => {
              setActiveExportRequest(null);
          });
      }
  };

  if (loading || !data) {
      return (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
              <CustomLoading size={48} />
          </div>
      );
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
      <div style={{ 
          flex: 1, 
          minHeight: 0, 
          overflowY: 'auto', 
          overflowX: 'hidden',
          padding: 4 
      }}>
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
          dateRange={dateRange} 
          exportRef={exportRef}
          dailySummaryExportComponent={dailySummaryExportComponentRef.current}
          weeklySummaryExportComponent={weeklySummaryExportComponentRef.current}
          monthlySummaryExportComponent={monthlySummaryExportComponentRef.current}
          theme={currentTheme}
      />
    </div>
  );
};

const HiddenExportArea: React.FC<{
    activeExportRequest: ExportRenderRequest | null;
    data: DBData;
    dateRange: [dayjs.Dayjs, dayjs.Dayjs];
    exportRef: React.RefObject<HTMLDivElement | null>;
    dailySummaryExportComponent: DailySummaryExportComponentType | null;
    weeklySummaryExportComponent: WeeklySummaryExportComponentType | null;
    monthlySummaryExportComponent: MonthlySummaryExportComponentType | null;
    theme: any;
}> = ({
    activeExportRequest,
    data,
    dateRange,
    exportRef,
    dailySummaryExportComponent,
    weeklySummaryExportComponent,
    monthlySummaryExportComponent,
    theme,
}) => {
    if (!activeExportRequest) {
        return null;
    }

    let start = dateRange[0];
    let end = dateRange[1];
    const targetRangeType = activeExportRequest.rangeType;

    if (activeExportRequest.isLastPeriod) {
        if (targetRangeType === 'week') {
            end = dateRange[1].subtract(1, 'week');
            start = end.startOf('week');
        } else if (targetRangeType === 'month') {
            end = dateRange[1].subtract(1, 'month').endOf('month');
            start = end.startOf('month');
        }
    }

    const getExportProps = (rangeStart: dayjs.Dayjs, rangeEnd: dayjs.Dayjs, rType: StatisticsRangeType) => {
        const startStr = rangeStart.format('YYYY-MM-DD');
        const endStr = rangeEnd.format('YYYY-MM-DD');

        const logs = data.focusLogs.filter((log) => log.date >= startStr && log.date <= endStr && isActiveFocusLog(log));
        const focusTime = logs.reduce((acc, cur) => acc + cur.duration, 0);
        const daysDiff = rangeEnd.diff(rangeStart, 'day') + 1;
        const avgFocus = Math.round(focusTime / daysDiff);

        const rangeTasks = data.tasks.filter((task) => {
            if (task.deletedAt || isProjectTask(task)) return false;
            const taskDate = task.startDate || task.planDate;
            return taskDate && taskDate >= startStr && taskDate <= endStr;
        });
        const completedTasks = rangeTasks.filter((task) => task.status === 'completed').length;
        const completionRate = rangeTasks.length > 0 ? Math.round((completedTasks / rangeTasks.length) * 100) : 0;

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

        const sleepRecords = data.sleepRecords?.filter((record) => record.date >= startStr && record.date <= endStr) || [];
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
                        value = (data.progressRecords || [])
                            .filter((record) => record.date === currentDateStr && record.taskId === task.id)
                            .reduce((acc, cur) => acc + cur.delta, 0);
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

        const relevantMeals = (data.dietRecords || []).filter((record) => record.date >= startStr && record.date <= endStr);
        const relevantWater = (data.waterRecords || []).filter((record) => record.date >= startStr && record.date <= endStr);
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
            reviewContent: '',
            nextWeekPlan: '',
            progressTasks,
            theme,
            username: data.settings?.general?.username || 'User',
        };
    };

    const renderExportContent = () => {
        if (targetRangeType === 'today') {
            if (!dailySummaryExportComponent) {
                return null;
            }

            const DailySummaryExportComponent = dailySummaryExportComponent;
            const todayStr = start.format('YYYY-MM-DD');
            const todayLogs = data.focusLogs.filter((log) => log.date === todayStr && isActiveFocusLog(log));
            const totalDuration = todayLogs.reduce((acc, cur) => acc + cur.duration, 0);
            const focusStr = totalDuration >= 60 ? `${(totalDuration / 60).toFixed(1)}h` : `${totalDuration}m`;

            const regularTasks = data.tasks.filter((task) => isRegularTaskVisibleOnDate(task, todayStr));
            const projectTasks = getDailyProjectCollections(data.tasks || [], todayStr);
            const todayTasks = [...regularTasks, ...projectTasks];
            const completedCount = regularTasks.filter((task) => task.status === 'completed').length;
            const completionStr = `${completedCount}/${regularTasks.length}`;

            const tomorrowStr = start.add(1, 'day').format('YYYY-MM-DD');
            const tomorrowTasks = data.tasks.filter((task) => {
                if (task.deletedAt || isProjectTask(task)) return false;
                const taskDate = task.startDate || task.planDate;
                return taskDate === tomorrowStr && !task.archived;
            });

            const journal = data.journals[todayStr];
            const words = journal ? (journal.lifeLog?.replace(/<[^>]*>/g, '').length || 0) : 0;
            const activeHabits = data.habits.filter(isActiveHabit);
            const todayHabitRecords = data.habitRecords.filter((record) => record.date === todayStr && isActiveHabitRecord(record));
            const sleep = data.sleepRecords?.find((record) => record.date === todayStr);
            const dietRecords = data.dietRecords?.filter((record) => record.date === todayStr);
            const waterRecord = data.waterRecords?.find((record) => record.date === todayStr);

            return (
                <DailySummaryExportComponent
                    date={todayStr}
                    stats={{
                        focus: focusStr,
                        words,
                        completion: completionStr,
                        tomorrow: tomorrowTasks.length,
                    }}
                    focusLogs={todayLogs}
                    tasks={todayTasks}
                    habits={activeHabits}
                    habitRecords={todayHabitRecords}
                    journal={journal?.lifeLog || ''}
                    tomorrowTasks={tomorrowTasks}
                    sleep={sleep}
                    dietRecords={dietRecords}
                    waterRecord={waterRecord}
                    theme={theme}
                    username={data.settings?.general?.username || 'User'}
                />
            );
        }

        const exportProps = getExportProps(start, end, targetRangeType);

        if (targetRangeType === 'month') {
            if (!monthlySummaryExportComponent) {
                return null;
            }

            const MonthlySummaryExportComponent = monthlySummaryExportComponent;
            return <MonthlySummaryExportComponent {...exportProps} />;
        }

        if (!weeklySummaryExportComponent) {
            return null;
        }

        const WeeklySummaryExportComponent = weeklySummaryExportComponent;
        return <WeeklySummaryExportComponent {...exportProps} />;
    };

    return (
        <div style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: targetRangeType === 'today' ? 800 : 900 }}>
            <div ref={exportRef}>
                {renderExportContent()}
            </div>
        </div>
    );
};

export default Statistics;
