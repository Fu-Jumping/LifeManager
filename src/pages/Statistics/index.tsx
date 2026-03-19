
import React, { useEffect, useState, useRef } from 'react';
import { Card, Radio, DatePicker, Space, Button, App, Affix, Segmented } from 'antd';
import { DownloadOutlined, AppstoreOutlined, ClockCircleOutlined, BarChartOutlined, CoffeeOutlined, MoonOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { getDB, updateDB, DB_UPDATED_EVENT } from '../../services/db';
import type { DBData, DailyStat } from '../../types';
import {
    getDailyProjectCollections,
    getProjectTasksForMonthExport,
    getWeeklyProjectCollections,
} from '../../services/projectCollections';
import { isProjectTask } from '../../services/projectRules';
import CustomLoading from '../../components/CustomLoading';
import DailySummaryExport from '../../components/DailySummaryExport';
import WeeklySummaryExport from '../../components/WeeklySummaryExport';
import MonthlySummaryExport from '../../components/MonthlySummaryExport';
import { useTheme } from '../../context/ThemeContext';
import { captureElementToPngDataUrl } from '../../utils/exportCapture';
import { normalizeExportDir } from '../../utils/exportPath';
import { isRegularTaskVisibleOnDate } from '../../utils/taskDateVisibility';

// Import Sub-components
import FocusStatistics from './components/Focus/FocusStatistics';
import ProgressStatistics from './components/Progress/ProgressStatistics';
import SleepStatistics from './components/Sleep/SleepStatistics';
import DietStatistics from './components/Diet/DietStatistics';
import { SLEEP_FACTORS } from './components/Sleep/constants';

const { RangePicker } = DatePicker;

type ViewMode = 'all' | 'focus' | 'progress' | 'sleep' | 'diet';

const Statistics: React.FC = () => {
  const { currentTheme } = useTheme();
  const { message } = App.useApp();
  const [data, setData] = useState<DBData | null>(null);
  const [loading, setLoading] = useState(true);

  const [rangeType, setRangeType] = useState<'today' | 'week' | 'month' | 'custom'>('week');
  const [dateRange, setDateRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([
      dayjs().startOf('week'), 
      dayjs().endOf('week')
  ]);
  
  const [viewMode, setViewMode] = useState<ViewMode>('all');
  
  const exportRef = useRef<HTMLDivElement>(null);
  const [lastPeriodExportRef] = useState(() => React.createRef<HTMLDivElement>());

  useEffect(() => {
    void (async () => {
      try {
        const dbData = await getDB();
        // Legacy data migration logic
        if ((!dbData.dailyStats || dbData.dailyStats.length === 0) && dbData.focusLogs && dbData.focusLogs.length > 0) {
          const statsMap: { [date: string]: number } = {};
          dbData.focusLogs.forEach((log) => {
            statsMap[log.date] = (statsMap[log.date] || 0) + log.duration;
          });
          const newStats: DailyStat[] = Object.entries(statsMap).map(([date, duration]) => ({
            date,
            focusDuration: duration,
          }));
          const newData = { ...dbData, dailyStats: newStats };
          setData(newData);
          await updateDB('dailyStats', newStats);
        } else {
          setData(dbData);
        }
      } catch (e) {
        console.error('Failed to load statistics db', e);
        message.error('读取统计数据失败');
      } finally {
        setLoading(false);
      }
    })();

    const handleDbUpdate = async (e: Event) => {
        const dbData = await getDB();
        setData(dbData);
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

  const handleExport = async () => {
      // Logic to determine if we should export Last Period instead
      const [start, end] = dateRange;
      const startOfWeek = data?.settings?.schedule?.startOfWeek ?? 1;
      
      let useLastPeriod = false;
      let exportRefToUse = exportRef;
      let filenameDate = dayjs().format('YYYYMMDD');

      // Weekly Export Constraint & "Last Week" Logic
      if (rangeType === 'week') {
          const isFirstDayOfWeek = dayjs().day() === startOfWeek;
          const isViewingCurrentWeek = dayjs().isSame(end, 'day') || (dayjs().isAfter(start) && dayjs().isBefore(end));
          
          if (isFirstDayOfWeek && isViewingCurrentWeek) {
              useLastPeriod = true;
              exportRefToUse = lastPeriodExportRef;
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
              exportRefToUse = lastPeriodExportRef;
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

      if (!exportRefToUse.current) return;

      try {
          const url = await captureElementToPngDataUrl(exportRefToUse.current, {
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
                  const newSettings = {
                      ...data.settings,
                      general: { ...data.settings.general, exportPath: (result as any).normalizedDir }
                  };
                  await updateDB('settings', newSettings);
                  setData(prev => prev ? { ...prev, settings: newSettings } : prev);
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
                  onChange={(val) => setViewMode(val as ViewMode)}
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
                      <ProgressStatistics 
                          {...commonProps}
                          tasks={data.tasks}
                          records={data.progressRecords || []}
                      />
                  </div>
              )}

              {/* Sleep Section */}
              {(viewMode === 'all' || viewMode === 'sleep') && (
                  <div id="sleep-section">
                      {viewMode === 'all' && <h3 style={{ marginBottom: 16, color: 'var(--color-text-secondary)' }}>睡眠分析</h3>}
                      <SleepStatistics 
                          {...commonProps}
                          records={data.sleepRecords || []}
                      />
                  </div>
              )}

              {/* Diet Section */}
              {(viewMode === 'all' || viewMode === 'diet') && (
                  <div id="diet-section">
                      {viewMode === 'all' && <h3 style={{ marginBottom: 16, color: 'var(--color-text-secondary)' }}>饮食健康</h3>}
                      <DietStatistics 
                          {...commonProps}
                          dietRecords={data.dietRecords || []}
                          waterRecords={data.waterRecords || []}
                      />
                  </div>
              )}

          </div>
      </div>

      {/* Hidden Export Components (Using logic from previous implementation) */}
      {/* We need to reconstruct the export logic props here, or keep using the same memoized approach if we want to support export */}
      {/* Since we refactored the UI, we should update how export works. 
          Export still relies on rendering a specific component into a hidden div.
          I will keep the logic for rendering <DailySummaryExport> etc. inside a hidden container.
          
          However, to support the NEW features in export, I need to update WeeklySummaryExport/MonthlySummaryExport first.
      */}
      <HiddenExportArea 
          data={data} 
          dateRange={dateRange} 
          rangeType={rangeType} 
          exportRef={exportRef}
          lastPeriodExportRef={lastPeriodExportRef}
          theme={currentTheme}
      />
    </div>
  );
};

// Extracted Export Area to keep main component clean
const HiddenExportArea: React.FC<{
    data: DBData;
    dateRange: [dayjs.Dayjs, dayjs.Dayjs];
    rangeType: 'today' | 'week' | 'month' | 'custom';
    exportRef: React.RefObject<HTMLDivElement | null>;
    lastPeriodExportRef: React.RefObject<HTMLDivElement | null>;
    theme: any;
}> = ({ data, dateRange, rangeType, exportRef, lastPeriodExportRef, theme }) => {
    // ... Copy paste exportData logic from original file, but adapted ...
    // To save time and space, I will implement a simplified version or reuse logic if possible.
    // Ideally this logic should be in a hook or helper.
    
    // For now, I will inline the essential parts to ensure it works.
    
    const getExportProps = (start: dayjs.Dayjs, end: dayjs.Dayjs, rType: string) => {
        const startStr = start.format('YYYY-MM-DD');
        const endStr = end.format('YYYY-MM-DD');
        
        // ... (Calculations similar to original Statistics.tsx) ...
        // Note: For brevity in this response, I assume we want to KEEP existing export functionality working.
        // I need to copy the calculation logic back here.
        
        const logs = data.focusLogs.filter(l => l.date >= startStr && l.date <= endStr);
        const focusTime = logs.reduce((acc, cur) => acc + cur.duration, 0);
        const daysDiff = end.diff(start, 'day') + 1;
        const avgFocus = Math.round(focusTime / daysDiff);

        // Tasks
        const rangeTasks = data.tasks.filter(t => {
            if (t.deletedAt || isProjectTask(t)) return false;
            const d = t.startDate || t.planDate;
            return d && d >= startStr && d <= endStr;
        });
        const completedTasks = rangeTasks.filter(t => t.status === 'completed').length;
        const completionRate = rangeTasks.length > 0 ? Math.round((completedTasks / rangeTasks.length) * 100) : 0;

        // Habits
        const habitStats = data.habits
            .filter(h => !h.archived)
            .map(h => {
                const completedDays = data.habitRecords.filter(r => 
                    r.habitId === h.id && r.date >= startStr && r.date <= endStr && r.completed
                ).length;
                return {
                    id: h.id, title: h.title, completedDays, goal: h.goal, unit: h.unit, color: h.color
                };
            }).sort((a, b) => b.completedDays - a.completedDays);

        // Sleep
        const sleepRecords = data.sleepRecords?.filter(r => r.date >= startStr && r.date <= endStr) || [];
        const avgSleepDuration = sleepRecords.length > 0 
            ? Math.round(sleepRecords.reduce((acc, cur) => acc + cur.duration, 0) / sleepRecords.length) 
            : 0;
        const avgSleepQuality = sleepRecords.length > 0
            ? sleepRecords.reduce((acc, cur) => acc + cur.quality, 0) / sleepRecords.length
            : 0;

        // Sleep Influence
        let sleepInfluence = undefined;
        if (sleepRecords.length >= 5) {
             const factorStats: Record<string, { totalQuality: number; count: number }> = {};
             sleepRecords.forEach(r => {
                 (r.tags || []).forEach(tag => {
                     if (!factorStats[tag]) factorStats[tag] = { totalQuality: 0, count: 0 };
                     factorStats[tag].totalQuality += r.quality;
                     factorStats[tag].count += 1;
                 });
             });

             const factors = SLEEP_FACTORS.map(factor => {
                 const stat = factorStats[factor.id];
                 if (!stat || stat.count < 2) return null;
                 const avg = stat.totalQuality / stat.count;
                 // Calculate percentage impact relative to average quality
                 const impact = avgSleepQuality > 0 ? ((avg - avgSleepQuality) / avgSleepQuality) * 100 : 0;
                 return {
                     name: factor.label,
                     impact: Number(impact)
                 };
             }).filter((f): f is { name: string; impact: number } => f !== null).sort((a, b) => a.impact - b.impact);

             sleepInfluence = {
                 positive: factors.filter(f => f.impact > 0).sort((a, b) => b.impact - a.impact).slice(0, 3),
                 negative: factors.filter(f => f.impact < 0).sort((a, b) => a.impact - b.impact).slice(0, 3)
             };
        }

        // Progress Trends
        const progressTasks = (rType === 'month'
            ? getProjectTasksForMonthExport(data.tasks || [])
            : getWeeklyProjectCollections(data.tasks || [], startStr, endStr))
            .map(task => {
                const trend: number[] = [];
                let curr = start.clone();
                // Limit trend points to avoid too much data, e.g., max 30 points if range is long? 
                // Export usually is Week or Month, so 7 or 30 points is fine.
                while (curr.isBefore(end) || curr.isSame(end, 'day')) {
                    const dStr = curr.format('YYYY-MM-DD');
                    let val = 0;
                    if (task.progressConfig?.type === 'time') {
                         val = logs
                            .filter(l => l.date === dStr && l.taskId === task.id)
                            .reduce((acc, cur) => acc + cur.duration, 0);
                    } else {
                         val = (data.progressRecords || [])
                            .filter(r => r.date === dStr && r.taskId === task.id)
                            .reduce((acc, cur) => acc + cur.delta, 0);
                    }
                    trend.push(val);
                    curr = curr.add(1, 'day');
                }
                return { ...task, trend };
            });

        // Daily Focus
        const dailyFocus = [];
        let curr = start.clone();
        while (curr.isBefore(end) || curr.isSame(end, 'day')) {
            const dStr = curr.format('YYYY-MM-DD');
            const dLogs = logs.filter(l => l.date === dStr);
            dailyFocus.push({ 
                date: dStr, 
                value: dLogs.reduce((acc, cur) => acc + cur.duration, 0), 
                label: rType === 'week' ? curr.format('dddd') : dStr 
            });
            curr = curr.add(1, 'day');
        }

        // Tag Distribution
        const tagMap: {[k: string]: number} = {};
        logs.forEach(l => {
            const tag = l.tag || '无标签';
            tagMap[tag] = (tagMap[tag] || 0) + l.duration;
        });
        const tagDist = Object.entries(tagMap).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

        // Diet
        const relevantMeals = (data.dietRecords || []).filter(r => r.date >= startStr && r.date <= endStr);
        const relevantWater = (data.waterRecords || []).filter(r => r.date >= startStr && r.date <= endStr);
        const totalWater = relevantWater.reduce((acc, cur) => acc + cur.amount, 0);
        const avgWater = daysDiff > 0 ? Math.round(totalWater / daysDiff) : 0;
        const totalCost = relevantMeals.reduce((acc, cur) => acc + (cur.cost || 0), 0);
        const validBaseMeals = relevantMeals.filter(r => r.tags && r.tags.some(tag => ['canteen', 'takeout', 'homemade', 'restaurant'].includes(tag)));
        const takeoutCount = validBaseMeals.filter(r => r.tags.includes('takeout')).length;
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
                influence: sleepInfluence
            },
            dietStats: { totalWater, avgWater, totalMeals: relevantMeals.length, totalCost, takeoutRate },
            reviewContent: '',
            nextWeekPlan: '',
            progressTasks: progressTasks,
            theme,
            username: data.settings?.general?.username || 'User'
        };
    };

    const renderExportContent = (ref: React.RefObject<HTMLDivElement | null>, isLastPeriod: boolean) => {
        let start = dateRange[0];
        let end = dateRange[1];
        const targetRangeType = rangeType;

        if (isLastPeriod) {
            if (rangeType === 'week') {
                end = dateRange[1].subtract(1, 'week');
                start = end.startOf('week');
            } else if (rangeType === 'month') {
                end = dateRange[1].subtract(1, 'month').endOf('month');
                start = end.startOf('month');
            }
        }

        if (rangeType === 'today' && !isLastPeriod) {
             const todayStr = start.format('YYYY-MM-DD');
             
             // 1. Focus Stats
             const todayLogs = data.focusLogs.filter(l => l.date === todayStr);
             const totalDuration = todayLogs.reduce((acc, cur) => acc + cur.duration, 0);
             const focusStr = totalDuration >= 60 ? `${(totalDuration/60).toFixed(1)}h` : `${totalDuration}m`;
             
             // 2. Tasks (Today's Plan + Progress Tasks)
             const regularTasks = data.tasks.filter((task) => isRegularTaskVisibleOnDate(task, todayStr));
             const projectTasks = getDailyProjectCollections(data.tasks || [], todayStr);
             const todayTasks = [...regularTasks, ...projectTasks];
             const completedCount = regularTasks.filter(t => t.status === 'completed').length;
             const totalTodayCount = regularTasks.length;
             const completionStr = `${completedCount}/${totalTodayCount}`;
             
             // 3. Tomorrow Tasks
             const tomorrowStr = start.add(1, 'day').format('YYYY-MM-DD');
             const tomorrowTasks = data.tasks.filter(t => {
                 if (t.deletedAt || isProjectTask(t)) return false;
                 const d = t.startDate || t.planDate;
                 return d === tomorrowStr && !t.archived;
             });

             // 4. Journal (Words)
             const journal = data.journals[todayStr];
             const words = journal ? (journal.lifeLog?.replace(/<[^>]*>/g, '').length || 0) : 0;
             const journalContent = journal ? journal.lifeLog : '';
             
             // 5. Habits & Records
             const activeHabits = data.habits.filter(h => !h.archived);
             const todayHabitRecords = data.habitRecords.filter(r => r.date === todayStr);

             // 6. Sleep & Diet
             const sleep = data.sleepRecords?.find(r => r.date === todayStr);
             const dietRecords = data.dietRecords?.filter(r => r.date === todayStr);
             const waterRecord = data.waterRecords?.find(r => r.date === todayStr);

             return (
                 <div ref={ref}>
                    <DailySummaryExport 
                        date={todayStr}
                        stats={{ 
                            focus: focusStr, 
                            words: words, 
                            completion: completionStr, 
                            tomorrow: tomorrowTasks.length 
                        }}
                        focusLogs={todayLogs}
                        tasks={todayTasks}
                        habits={activeHabits}
                        habitRecords={todayHabitRecords}
                        journal={journalContent}
                        tomorrowTasks={tomorrowTasks}
                        sleep={sleep}
                        dietRecords={dietRecords}
                        waterRecord={waterRecord}
                        theme={theme}
                        username={data.settings?.general?.username || 'User'}
                    />
                 </div>
             )
        }
        
        const props = getExportProps(start, end, targetRangeType);
        
        return (
            <div ref={ref}>
                {targetRangeType === 'month' ? (
                    <MonthlySummaryExport {...props} />
                ) : (
                    <WeeklySummaryExport {...props} />
                )}
            </div>
        );
    };

    return (
        <>
            <div style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: rangeType === 'today' ? 800 : 900 }}>
                {renderExportContent(exportRef, false)}
            </div>
            <div style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: 900 }}>
                {renderExportContent(lastPeriodExportRef, true)}
            </div>
        </>
    );
};

export default Statistics;
