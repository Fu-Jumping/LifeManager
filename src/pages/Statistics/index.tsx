// src/pages/Statistics.tsx
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Card, Col, Row, Statistic, Typography, Spin, Radio, DatePicker, Space, Button, Empty, App } from 'antd';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, AreaChart, Area, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { ClockCircleOutlined, CheckCircleOutlined, FireOutlined, RiseOutlined, DownloadOutlined, CoffeeOutlined, ExperimentOutlined, SmileOutlined, HeartOutlined, PayCircleOutlined, HomeOutlined, RocketOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import html2canvas from 'html2canvas';
import { getDB, updateDB } from '../../services/db';
import type { DBData, DailyStat, FoodSource, DietFeeling, ProgressUnitType } from '../../types';
import { formatDuration } from '../../utils/timeUtils';
import CustomLoading from '../../components/CustomLoading';
import DailySummaryExport from '../../components/DailySummaryExport';
import WeeklySummaryExport from '../../components/WeeklySummaryExport';
import MonthlySummaryExport from '../../components/MonthlySummaryExport';
import { useTheme } from '../../context/ThemeContext';
import LegendPieChart from '../../components/LegendPieChart';
import { TAG_LABELS, FEELING_LABELS } from '../../constants/diet';
import { DIET_ICON_CATEGORIES } from '../../data/dietIcons';
import { normalizeExportDir } from '../../utils/exportPath';
import { buildProjectProgressSeries } from './progressChart';

const { Title, Text } = Typography;
const { RangePicker } = DatePicker;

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
  const [progressUnitType, setProgressUnitType] = useState<ProgressUnitType>('count');
  
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void (async () => {
      try {
        const dbData = await getDB();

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

  const [lastPeriodExportRef] = useState(() => React.createRef<HTMLDivElement>());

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
              // Special Case: On Monday (start of week), allow exporting Last Week
              useLastPeriod = true;
              exportRefToUse = lastPeriodExportRef;
              // Filename date should be end of last week
              filenameDate = end.subtract(1, 'week').format('YYYYMMDD');
          } else if (!dayjs().isSame(end, 'day')) {
               // Strict Check: Must be end of week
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
              // Special Case: On 1st of month, allow exporting Last Month
              useLastPeriod = true;
              exportRefToUse = lastPeriodExportRef;
              // Filename date should be end of last month
              filenameDate = end.subtract(1, 'month').format('YYYYMMDD');
          } else {
              // Strict Check
              const daysInMonth = end.date();
              const allowedStartDay = daysInMonth - 2; 
              const isLast3Days = now.isSame(end, 'month') && now.date() >= allowedStartDay;
              // Note: We already handled "Next Month First Day" above as a special export case.
              // So if we are here, it means we are NOT on the 1st day (or we are but not viewing current month).
              // Actually, if we are on 1st day of Next Month, but user manually selected "Last Month", 
              // then isViewingCurrentMonth is false. So we fall through here.
              // The logic "isNextMonthFirstDay" in previous code was:
              // const isNextMonthFirstDay = now.date() === 1 && now.subtract(1, 'month').isSame(start, 'month');
              
              if (!isLast3Days) {
                  // If we are viewing a past month explicitly, allow it?
                  // The constraint "Only support exporting... within 4 days" implies a ritual.
                  // But if I go back to Jan in March, can I export? 
                  // If we want strict ritual: NO.
                  // If we want usability: YES.
                  // Given "Only support... within these 4 days", I'll stick to strict for current context.
                  // But wait, if I am on Mar 1st, and I select Feb, I should be able to export Feb.
                  // Logic: 
                  // If viewing Month X. 
                  // Allow if Today is in (End of X - 3 days) OR Today is (Start of X+1).
                  const nextMonthFirst = end.add(1, 'day');
                  const isNextMonthFirst = now.isSame(nextMonthFirst, 'day');
                  
                  if (!isLast3Days && !isNextMonthFirst) {
                      message.warning('本月总结仅可在月末最后3天或次月1日导出');
                      return;
                  }
              }
          }
      }

      if (!exportRefToUse.current) return;

      try {
          const canvas = await html2canvas(exportRefToUse.current, {
              useCORS: true,
              scale: 2,
              backgroundColor: null
          });
          const url = canvas.toDataURL('image/png');
          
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

  // Derived data
  const datesInView = useMemo(() => {
    const [start, end] = dateRange;
    const days = [];
    let curr = start.clone();
    // Safety check to prevent infinite loop if range is huge (though DatePicker limits interaction)
    // Max 366 days for safety
    let count = 0;
    while ((curr.isBefore(end) || curr.isSame(end, 'day')) && count < 366) {
        days.push(curr.format('YYYY-MM-DD'));
        curr = curr.add(1, 'day');
        count++;
    }
    return days;
  }, [dateRange]);

  const focusData = useMemo(() => {
    if (!data) return [];
    return datesInView.map(date => {
      // Use focusLogs for more accuracy if available, or dailyStats
      const logs = data.focusLogs.filter(l => l.date === date);
      const totalMinutes = logs.reduce((acc, cur) => acc + cur.duration, 0);
      
      return {
        date: dayjs(date).format('MM-DD'),
        minutes: totalMinutes
      };
    });
  }, [data, datesInView]);

  const habitData = useMemo(() => {
    if (!data) return [];
    
    return datesInView.map(date => {
      let totalPercent = 0;
      let habitCount = 0;

      data.habits.forEach(h => {
        if (h.archived) return;
        const record = data.habitRecords.find(r => r.habitId === h.id && r.date === date);
        const val = record?.value || 0;
        const p = Math.min(100, (val / h.goal) * 100);
        totalPercent += p;
        habitCount++;
      });

      return {
        date: dayjs(date).format('MM-DD'),
        rate: habitCount > 0 ? Math.round(totalPercent / habitCount) : 0
      };
    });
  }, [data, datesInView]);

  const totalFocusTimeInRange = useMemo(() => {
    if (!data) return 0;
    const [start, end] = dateRange;
    return data.focusLogs
        .filter(l => {
            const d = dayjs(l.date);
            return (d.isSame(start, 'day') || d.isAfter(start)) && (d.isSame(end, 'day') || d.isBefore(end));
        })
        .reduce((acc, cur) => acc + cur.duration, 0);
  }, [data, dateRange]);

  const taskStats = useMemo(() => {
    if (!data) return { completed: 0, total: 0 };
    const [start, end] = dateRange;
    
    const relevantTasks = data.tasks.filter(t => {
        // Simplification: Check updated/completed date if possible, or planDate
        // For accurate range stats, we ideally need `completedAt`.
        // Fallback: use planDate/startDate if available
        const targetDate = t.startDate || t.planDate || t.updatedAt.split('T')[0];
        const d = dayjs(targetDate);
        return (d.isSame(start, 'day') || d.isAfter(start)) && (d.isSame(end, 'day') || d.isBefore(end));
    });

    const completed = relevantTasks.filter(t => t.status === 'completed').length;
    
    // Filter out incomplete progress tasks from total
    const validTotal = relevantTasks.filter(t => {
        if (t.dateMode === 'progress' && t.status !== 'completed') return false;
        return true;
    }).length;

    return { completed, total: validTotal };
  }, [data, dateRange]);

  const progressUpdates = useMemo(() => {
      if (!data) return [];
      const [start, end] = dateRange;
      const startStr = start.format('YYYY-MM-DD');
      const endStr = end.format('YYYY-MM-DD');

      const tasksById = new Map(data.tasks.map(t => [t.id, t]));
      const updates: { taskName: string; value: number; unit: string; date: string; createdAt: string }[] = [];

      (data.progressRecords || []).forEach((r) => {
        if (r.deletedAt) return;
        if (r.date < startStr || r.date > endStr) return;
        const t = tasksById.get(r.taskId);
        if (!t || t.dateMode !== 'progress') return;
        const unit =
          r.unitType === 'minute' ? '分钟' : r.unitType === 'day' ? '天' : (t.progressConfig?.unit || '次');
        updates.push({ taskName: t.title, value: r.delta, unit, date: r.date, createdAt: r.createdAt });
      });

      updates.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      return updates;
  }, [data, dateRange]);

  const projectProgressSeries = useMemo(() => {
    if (!data) return [];
    return buildProjectProgressSeries({
      datesInView,
      tasks: data.tasks,
      records: data.progressRecords || [],
      unitType: progressUnitType,
    });
  }, [data, datesInView, progressUnitType]);

  // Today specific: Focus distribution by tag
  const todayFocusDistribution = useMemo(() => {
      if (!data || rangeType !== 'today') return [];
      const todayStr = dateRange[0].format('YYYY-MM-DD');
      const logs = data.focusLogs.filter(l => l.date === todayStr);
      
      const dist: {[key: string]: number} = {};
      logs.forEach(l => {
          const key = l.tag || '无标签';
          dist[key] = (dist[key] || 0) + l.duration;
      });
      
      return Object.entries(dist).map(([name, value]) => ({ name, value }));
  }, [data, rangeType, dateRange]);

  // Today specific: Task Status
  const todayTaskDistribution = useMemo(() => {
      if (!data || rangeType !== 'today') return [];
      const todayStr = dateRange[0].format('YYYY-MM-DD');
      const tasks = data.tasks.filter(t => {
          const d = t.startDate || t.planDate;
          return d === todayStr;
      });
      
      const dist = { completed: 0, todo: 0 };
      tasks.forEach(t => {
          if (t.status === 'completed') dist.completed++;
          else dist.todo++;
      });
      
      return [
          { name: '已完成', value: dist.completed, color: '#10b981' },
          { name: '待办', value: dist.todo, color: '#e5e7eb' }
      ].filter(d => d.value > 0);
  }, [data, rangeType, dateRange]);



  // Diet Statistics
  const dietStats = useMemo(() => {
    if (!data) return { totalMeals: 0, avgWater: 0, totalWater: 0 };
    const [start, end] = dateRange;
    const startStr = start.format('YYYY-MM-DD');
    const endStr = end.format('YYYY-MM-DD');

    // Filter diet records
    const relevantMeals = (data.dietRecords || []).filter(r => 
        r.date >= startStr && r.date <= endStr
    );

    // Filter water records
    const relevantWater = (data.waterRecords || []).filter(r => 
        r.date >= startStr && r.date <= endStr
    );

    const totalWater = relevantWater.reduce((acc, cur) => acc + cur.amount, 0);
    const daysCount = end.diff(start, 'day') + 1;
    const avgWater = daysCount > 0 ? Math.round(totalWater / daysCount) : 0;

    // Calculate total cost
    const totalCost = relevantMeals.reduce((acc, cur) => acc + (cur.cost || 0), 0);

    // Calculate takeout rate (Base: canteen, takeout, homemade, restaurant)
    const validBaseMeals = relevantMeals.filter(r => 
        r.tags && r.tags.some(tag => ['canteen', 'takeout', 'homemade', 'restaurant'].includes(tag))
    );
    const takeoutCount = validBaseMeals.filter(r => r.tags.includes('takeout')).length;
    const takeoutRate = validBaseMeals.length > 0
        ? Math.round((takeoutCount / validBaseMeals.length) * 100)
        : 0;

    return {
        totalMeals: relevantMeals.length,
        totalWater,
        avgWater,
        totalCost,
        takeoutRate
    };
  }, [data, dateRange]);

  const waterTrend = useMemo(() => {
    if (!data) return [];
    
    return datesInView.map(date => {
        const record = (data.waterRecords || []).find(r => r.date === date);
        return {
            date: dayjs(date).format('MM-DD'),
            amount: record?.amount || 0,
            goal: record?.goal || 2000
        };
    });
  }, [data, datesInView]);

  const foodSourceDistribution = useMemo(() => {
    if (!data) return [];
    const [start, end] = dateRange;
    const startStr = start.format('YYYY-MM-DD');
    const endStr = end.format('YYYY-MM-DD');

    const relevantMeals = (data.dietRecords || []).filter(r => 
        r.date >= startStr && r.date <= endStr
    );

    const dist: Record<string, number> = {};
    relevantMeals.forEach(meal => {
        (meal.tags || []).forEach(tag => {
            const label = TAG_LABELS[tag] || tag;
            dist[label] = (dist[label] || 0) + 1;
        });
    });

    return Object.entries(dist)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value);
  }, [data, dateRange]);

  // New: Ingredient/Icon Type Distribution
  const ingredientDistribution = useMemo(() => {
    if (!data) return [];
    const [start, end] = dateRange;
    const startStr = start.format('YYYY-MM-DD');
    const endStr = end.format('YYYY-MM-DD');

    const relevantMeals = (data.dietRecords || []).filter(r => 
        r.date >= startStr && r.date <= endStr
    );

    // Create a map for fast lookup
    const iconLabelMap = new Map<string, string>();
    DIET_ICON_CATEGORIES.forEach(cat => {
      cat.icons.forEach(icon => {
        iconLabelMap.set(icon.id, icon.label);
      });
    });

    const dist: Record<string, number> = {};
    relevantMeals.forEach(meal => {
        // Handle both single icon (legacy) and icons array
        const icons = meal.icons && meal.icons.length > 0 ? meal.icons : (meal.icon ? [meal.icon] : []);
        
        icons.forEach(iconId => {
            const label = iconLabelMap.get(iconId) || iconId;
            dist[label] = (dist[label] || 0) + 1;
        });
    });

    return Object.entries(dist)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value);
  }, [data, dateRange]);

  const feelingDistribution = useMemo(() => {
    if (!data) return [];
    const [start, end] = dateRange;
    const startStr = start.format('YYYY-MM-DD');
    const endStr = end.format('YYYY-MM-DD');

    const relevantMeals = (data.dietRecords || []).filter(r => 
        r.date >= startStr && r.date <= endStr
    );

    const dist: Record<string, number> = {};
    relevantMeals.forEach(meal => {
        if (meal.feeling) {
            const label = FEELING_LABELS[meal.feeling] || meal.feeling;
            dist[label] = (dist[label] || 0) + 1;
        }
    });

    return Object.entries(dist)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value);
  }, [data, dateRange]);

  const exportData = useMemo(() => {
      if (!data) return null;
      const username = data.settings?.general?.username || 'User';
      const [start, end] = dateRange;
      const startStr = start.format('YYYY-MM-DD');
      const endStr = end.format('YYYY-MM-DD');

      if (rangeType === 'today') {
          // Prepare daily export props
          const todayStr = dateRange[0].format('YYYY-MM-DD');
          const logs = data.focusLogs.filter(l => l.date === todayStr).sort((a, b) => a.startTime.localeCompare(b.startTime));
          const tasks = data.tasks.filter(t => {
              const d = t.startDate || t.planDate;
              return d === todayStr;
          });
          const habits = data.habits;
          const records = data.habitRecords;
          const journal = data.journals[todayStr]?.lifeLog || '';
          const tomorrow = dayjs(todayStr).add(1, 'day').format('YYYY-MM-DD');
          const tomorrowTasks = data.tasks.filter(t => t.planDate === tomorrow);
          const sleep = data.sleepRecords?.find(r => r.date === todayStr);

          // Calculate stats
          const focusMin = logs.reduce((acc, cur) => acc + cur.duration, 0);
          const completed = tasks.filter(t => t.status === 'completed').length;
          
          return (
              <DailySummaryExport 
                  date={todayStr}
                  stats={{
                      focus: formatDuration(focusMin).unit === 'h' ? `${formatDuration(focusMin).value}h` : `${formatDuration(focusMin).value}min`,
                      words: journal.length,
                      completion: `${completed}/${tasks.length}`,
                      tomorrow: tomorrowTasks.length
                  }}
                  focusLogs={logs}
                  tasks={tasks}
                  habits={habits}
                  habitRecords={records}
                  journal={journal}
                  tomorrowTasks={tomorrowTasks}
                  theme={currentTheme}
                  username={username}
                  sleep={sleep}
              />
          );
      } else {
          // Weekly or Monthly or Custom -> Use Weekly/Monthly Summary Export
          // Logic is similar to WeeklyReviewModal's stats calculation
          const logs = data.focusLogs.filter(l => l.date >= startStr && l.date <= endStr);
          const focusTime = logs.reduce((acc, cur) => acc + cur.duration, 0);
          const daysDiff = end.diff(start, 'day') + 1;
          const avgFocus = Math.round(focusTime / daysDiff);

          // Tasks
          const rangeTasks = data.tasks.filter(t => {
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
                      r.habitId === h.id && 
                      r.date >= startStr && 
                      r.date <= endStr && 
                      r.completed
                  ).length;
                  return {
                      id: h.id,
                      title: h.title,
                      completedDays,
                      goal: h.goal,
                      unit: h.unit,
                      color: h.color
                  };
              })
              .sort((a, b) => b.completedDays - a.completedDays);

          // Sleep
          const sleepRecords = data.sleepRecords?.filter(r => r.date >= startStr && r.date <= endStr) || [];
          const avgSleepDuration = sleepRecords.length > 0 
              ? Math.round(sleepRecords.reduce((acc, cur) => acc + cur.duration, 0) / sleepRecords.length) 
              : 0;
          const avgSleepQuality = sleepRecords.length > 0
              ? sleepRecords.reduce((acc, cur) => acc + cur.quality, 0) / sleepRecords.length
              : 0;

          // Daily Focus
          const dailyFocus = [];
          let curr = start.clone();
          while (curr.isBefore(end) || curr.isSame(end, 'day')) {
              const dStr = curr.format('YYYY-MM-DD');
              const dLogs = logs.filter(l => l.date === dStr);
              const val = dLogs.reduce((acc, cur) => acc + cur.duration, 0);
              dailyFocus.push({ date: dStr, value: val, label: rangeType === 'week' ? curr.format('dddd') : dStr });
              curr = curr.add(1, 'day');
          }

          // Tag Distribution
          const tagMap: {[k: string]: number} = {};
          logs.forEach(l => {
              const tag = l.tag || '无标签';
              tagMap[tag] = (tagMap[tag] || 0) + l.duration;
          });
          const tagDist = Object.entries(tagMap)
              .map(([name, value]) => ({ name, value }))
              .sort((a, b) => b.value - a.value);

          // Diet Stats for Export
          const relevantMeals = (data.dietRecords || []).filter(r => 
              r.date >= startStr && r.date <= endStr
          );
          const relevantWater = (data.waterRecords || []).filter(r => 
              r.date >= startStr && r.date <= endStr
          );
          const totalWater = relevantWater.reduce((acc, cur) => acc + cur.amount, 0);
          const waterDays = end.diff(start, 'day') + 1;
          const avgWater = waterDays > 0 ? Math.round(totalWater / waterDays) : 0;
          const totalCost = relevantMeals.reduce((acc, cur) => acc + (cur.cost || 0), 0);
          
          const validBaseMeals = relevantMeals.filter(r => 
              r.tags && r.tags.some(tag => ['canteen', 'takeout', 'homemade', 'restaurant'].includes(tag))
          );
          const takeoutCount = validBaseMeals.filter(r => r.tags.includes('takeout')).length;
          const takeoutRate = validBaseMeals.length > 0
              ? Math.round((takeoutCount / validBaseMeals.length) * 100)
              : 0;

          const exportDietStats = {
              totalWater,
              avgWater,
              totalMeals: relevantMeals.length,
              totalCost,
              takeoutRate
          };

          const props = {
              startDate: startStr,
              endDate: endStr,
              stats: {
                  totalFocus: focusTime,
                  avgFocus,
                  completionRate: `${completionRate}%`
              },
              dailyFocus,
              tagDistribution: tagDist,
              habits: habitStats,
              sleepStats: {
                  avgDuration: avgSleepDuration,
                  avgQuality: avgSleepQuality,
                  totalRecords: sleepRecords.length
              },
              dietStats: exportDietStats,
              reviewContent: '', // Stats page doesn't have review content
              nextWeekPlan: '',
              progressTasks: data.tasks.filter(t => t.dateMode === 'progress' && !t.archived),
              theme: currentTheme,
              username
          };

          if (rangeType === 'month') {
              return <MonthlySummaryExport {...props} />;
          }
          return <WeeklySummaryExport {...props} />;
      }
  }, [data, rangeType, dateRange, currentTheme]);

  const lastPeriodExportData = useMemo(() => {
      if (!data) return null;
      const username = data.settings?.general?.username || 'User';
      const startOfWeek = data.settings?.schedule?.startOfWeek ?? 1;
      
      let startStr = '';
      let endStr = '';
      let targetRangeType = rangeType;

      if (rangeType === 'week') {
          // Last Week
          targetRangeType = 'week';
          const currentEnd = dateRange[1];
          const lastWeekEnd = currentEnd.subtract(1, 'week');
          const lastWeekStart = lastWeekEnd.startOf('week');
          startStr = lastWeekStart.format('YYYY-MM-DD');
          endStr = lastWeekEnd.format('YYYY-MM-DD');
      } else if (rangeType === 'month') {
          // Last Month
          targetRangeType = 'month';
          const currentEnd = dateRange[1];
          const lastMonthEnd = currentEnd.subtract(1, 'month').endOf('month');
          const lastMonthStart = lastMonthEnd.startOf('month');
          startStr = lastMonthStart.format('YYYY-MM-DD');
          endStr = lastMonthEnd.format('YYYY-MM-DD');
      } else {
          return null;
      }

      // Reuse logic from exportData but with startStr/endStr
      const logs = data.focusLogs.filter(l => l.date >= startStr && l.date <= endStr);
      const focusTime = logs.reduce((acc, cur) => acc + cur.duration, 0);
      const daysDiff = dayjs(endStr).diff(dayjs(startStr), 'day') + 1;
      const avgFocus = Math.round(focusTime / daysDiff);

      // Tasks
      const rangeTasks = data.tasks.filter(t => {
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
                  r.habitId === h.id && 
                  r.date >= startStr && 
                  r.date <= endStr && 
                  r.completed
              ).length;
              return {
                  id: h.id,
                  title: h.title,
                  completedDays,
                  goal: h.goal,
                  unit: h.unit,
                  color: h.color
              };
          })
          .sort((a, b) => b.completedDays - a.completedDays);

      // Sleep
      const sleepRecords = data.sleepRecords?.filter(r => r.date >= startStr && r.date <= endStr) || [];
      const avgSleepDuration = sleepRecords.length > 0 
          ? Math.round(sleepRecords.reduce((acc, cur) => acc + cur.duration, 0) / sleepRecords.length) 
          : 0;
      const avgSleepQuality = sleepRecords.length > 0
          ? sleepRecords.reduce((acc, cur) => acc + cur.quality, 0) / sleepRecords.length
          : 0;

      // Daily Focus
      const dailyFocus = [];
      let curr = dayjs(startStr);
      const endObj = dayjs(endStr);
      while (curr.isBefore(endObj) || curr.isSame(endObj, 'day')) {
          const dStr = curr.format('YYYY-MM-DD');
          const dLogs = logs.filter(l => l.date === dStr);
          const val = dLogs.reduce((acc, cur) => acc + cur.duration, 0);
          dailyFocus.push({ date: dStr, value: val, label: targetRangeType === 'week' ? curr.format('dddd') : dStr });
          curr = curr.add(1, 'day');
      }

      // Tag Distribution
      const tagMap: {[k: string]: number} = {};
      logs.forEach(l => {
          const tag = l.tag || '无标签';
          tagMap[tag] = (tagMap[tag] || 0) + l.duration;
      });
      const tagDist = Object.entries(tagMap)
          .map(([name, value]) => ({ name, value }))
          .sort((a, b) => b.value - a.value);

      // Diet Stats for Export
      const relevantMeals = (data.dietRecords || []).filter(r => 
          r.date >= startStr && r.date <= endStr
      );
      const relevantWater = (data.waterRecords || []).filter(r => 
          r.date >= startStr && r.date <= endStr
      );
      const totalWater = relevantWater.reduce((acc, cur) => acc + cur.amount, 0);
      const avgWater = daysDiff > 0 ? Math.round(totalWater / daysDiff) : 0;
      const totalCost = relevantMeals.reduce((acc, cur) => acc + (cur.cost || 0), 0);
      
      const validBaseMeals = relevantMeals.filter(r => 
          r.tags && r.tags.some(tag => ['canteen', 'takeout', 'homemade', 'restaurant'].includes(tag))
      );
      const takeoutCount = validBaseMeals.filter(r => r.tags.includes('takeout')).length;
      const takeoutRate = validBaseMeals.length > 0
          ? Math.round((takeoutCount / validBaseMeals.length) * 100)
          : 0;

      const exportDietStats = {
          totalWater,
          avgWater,
          totalMeals: relevantMeals.length,
          totalCost,
          takeoutRate
      };

      const props = {
          startDate: startStr,
          endDate: endStr,
          stats: {
              totalFocus: focusTime,
              avgFocus,
              completionRate: `${completionRate}%`
          },
          dailyFocus,
          tagDistribution: tagDist,
          habits: habitStats,
          sleepStats: {
              avgDuration: avgSleepDuration,
              avgQuality: avgSleepQuality,
              totalRecords: sleepRecords.length
          },
          dietStats: exportDietStats,
          reviewContent: '', 
          nextWeekPlan: '',
          theme: currentTheme,
          username
      };

      if (targetRangeType === 'month') {
          return <MonthlySummaryExport {...props} />;
      }
      return <WeeklySummaryExport {...props} />;
  }, [data, rangeType, dateRange, currentTheme]);

  const COLORS = ['#10B981', '#6366f1', '#f59e0b', '#ec4899', '#3b82f6', '#8b5cf6'];

  if (loading || !data) {
      return (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
              <CustomLoading size={48} />
          </div>
      );
  }

  const cardStyle = {
    borderRadius: 16,
    boxShadow: '0 4px 15px var(--color-shadow)',
    border: 'none',
    height: '100%',
    background: 'var(--color-bg-container)'
  };

  return (
    <div style={{ 
      height: '100%', 
      display: 'flex', 
      flexDirection: 'column', 
      overflow: 'hidden',
      gap: 24 
    }}>
      {/* Time Range Selector */}
      <Card 
        style={{ ...cardStyle, height: 'auto', flexShrink: 0 }} 
        styles={{ body: { padding: '16px 24px' } }}
      >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Space>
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
              <Space align="center">
                  <Button 
                      icon={<DownloadOutlined />} 
                      onClick={handleExport}
                  >
                      {(() => {
                          const startOfWeek = data?.settings?.schedule?.startOfWeek ?? 1;
                          if (rangeType === 'month' && dayjs().date() === 1) {
                              return '导出上月统计图';
                          }
                          if (rangeType === 'week' && dayjs().day() === startOfWeek) {
                              // Only show "Export Last Week" if we are viewing the current empty week
                              // But logic in handleExport handles this. The button text should reflect availability.
                              // If I am viewing last week already, it just says "Export Statistics".
                              // If I am viewing THIS week (empty), it says "Export Last Week".
                              const [start, end] = dateRange;
                              const isViewingCurrentWeek = dayjs().isSame(end, 'day') || (dayjs().isAfter(start) && dayjs().isBefore(end));
                              if (isViewingCurrentWeek) return '导出上周统计图';
                          }
                          return '导出统计图';
                      })()}
                  </Button>
              </Space>
          </div>
      </Card>

      {/* Hidden Export Area */}
      <div style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: rangeType === 'today' ? 800 : 900 }}>
          <div ref={exportRef}>
              {exportData}
          </div>
      </div>

      {/* Hidden Last Period Export Area */}
      <div style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: 900 }}>
          <div ref={lastPeriodExportRef}>
              {lastPeriodExportData}
          </div>
      </div>

      {/* Scrollable Content Area */}
      <div 
        style={{ 
            flex: 1, 
            minHeight: 0, 
            overflowY: 'auto', 
            overflowX: 'hidden',
            // Add padding inside scrolling container to avoid cut-off shadow/content
            padding: 4, 
            // Ensure background color for export
            background: 'transparent' 
        }}
      >
          {/* Header for export (Only visible in export or always?) 
              Let's make it part of layout but maybe styled subtly.
          */}
          <div style={{ marginBottom: 24, textAlign: 'center', display: 'none' }} className="export-header">
              <Title level={3}>统计总结: {rangeType === 'today' ? '今日' : (rangeType === 'week' ? '本周' : '区间')}</Title>
              <Text type="secondary">{dateRange[0].format('YYYY-MM-DD')} ~ {dateRange[1].format('YYYY-MM-DD')}</Text>
          </div>

          <Row gutter={[24, 24]}>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                <Statistic 
                    title={<span style={{ color: 'var(--color-text-secondary)' }}>区间专注时长</span>}
                    value={totalFocusTimeInRange} 
                    suffix="分钟"
                    styles={{ content: { color: 'var(--color-primary)', fontWeight: 700 } }}
                    prefix={<ClockCircleOutlined style={{ marginRight: 8, color: 'var(--color-primary)' }} />}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                <Statistic 
                    title={<span style={{ color: 'var(--color-text-secondary)' }}>已完成任务</span>}
                    value={taskStats.completed}
                    suffix={`/ ${taskStats.total}`} 
                    styles={{ content: { color: 'var(--color-primary)', fontWeight: 700 } }}
                    prefix={<CheckCircleOutlined style={{ marginRight: 8, color: 'var(--color-primary)' }} />}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                 <Statistic 
                    title={<span style={{ color: 'var(--color-text-secondary)' }}>平均习惯打卡率</span>}
                    value={habitData.length > 0 ? Math.round(habitData.reduce((acc, cur) => acc + cur.rate, 0) / habitData.length) : 0} 
                    suffix="%"
                    styles={{ content: { color: '#f59e0b', fontWeight: 700 } }}
                    prefix={<FireOutlined style={{ marginRight: 8, color: '#f59e0b' }} />}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                 <Statistic 
                    title={<span style={{ color: 'var(--color-text-secondary)' }}>日均专注</span>}
                    value={datesInView.length > 0 ? Math.round(totalFocusTimeInRange / datesInView.length) : 0} 
                    suffix="分钟"
                    styles={{ content: { color: 'var(--color-primary)', fontWeight: 700 } }}
                    prefix={<RiseOutlined style={{ marginRight: 8, color: 'var(--color-primary)' }} />}
                />
              </Card>
            </Col>
          </Row>

          <Row gutter={[24, 24]} style={{ marginTop: 24 }}>
            {/* Conditional Rendering based on View Type */}
            {rangeType === 'today' ? (
                <>
                    <Col span={24} lg={12}>
                      <Card 
                        title="专注内容分布" 
                        style={cardStyle} 
                        styles={{ body: { height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' } }}
                      >
                        {todayFocusDistribution.length > 0 ? (
                            <LegendPieChart 
                                data={todayFocusDistribution}
                                colors={COLORS}
                                height={260}
                                innerRadius={40}
                                outerRadius={60}
                                scrollable={true}
                                legendCols={2}
                                minChartHeight={160}
                            />
                        ) : (
                            <Empty description="今日暂无专注记录" />
                        )}
                      </Card>
                    </Col>
                    <Col span={24} lg={12}>
                      <Card 
                        title="任务完成情况" 
                        style={cardStyle} 
                        styles={{ body: { height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' } }}
                      >
                        {todayTaskDistribution.length > 0 ? (
                            <LegendPieChart 
                                data={todayTaskDistribution}
                                colors={COLORS}
                                height={260}
                                innerRadius={40}
                                outerRadius={60}
                                scrollable={true}
                                legendCols={2}
                                minChartHeight={160}
                            />
                        ) : (
                            <Empty description="今日无任务" />
                        )}
                      </Card>
                    </Col>
                </>
            ) : (
                <>
                    <Col span={24} lg={12}>
                      <Card 
                        title="专注时长趋势" 
                        style={cardStyle} 
                        styles={{ body: { height: 300 } }}
                      >
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={focusData} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border-light)" />
                              <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: 'var(--color-text-secondary)' }} />
                              <YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--color-text-secondary)' }} />
                              <Tooltip 
                                  contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 12px var(--color-shadow)', background: 'var(--color-bg-elevated)', color: 'var(--color-text-main)' }}
                                  cursor={{ fill: 'var(--color-bg-item-hover)' }}
                              />
                              <Legend iconType="circle" />
                              <Bar dataKey="minutes" name="专注时长(分)" fill="var(--color-primary)" radius={[4, 4, 0, 0]} barSize={30} />
                          </BarChart>
                        </ResponsiveContainer>
                      </Card>
                    </Col>

                    <Col span={24} lg={12}>
                      <Card 
                        title="习惯打卡完成率趋势" 
                        style={cardStyle} 
                        styles={{ body: { height: 300 } }}
                      >
                         <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={habitData} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                            <defs>
                              <linearGradient id="colorRate" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="var(--color-primary)" stopOpacity={0.2}/>
                                <stop offset="95%" stopColor="var(--color-primary)" stopOpacity={0}/>
                              </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border-light)" />
                            <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: 'var(--color-text-secondary)' }} />
                            <YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--color-text-secondary)' }} />
                            <Tooltip contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 12px var(--color-shadow)', background: 'var(--color-bg-elevated)', color: 'var(--color-text-main)' }} />
                            <Legend iconType="circle" />
                            <Area type="monotone" dataKey="rate" name="完成率(%)" stroke="var(--color-primary)" fillOpacity={1} fill="url(#colorRate)" strokeWidth={3} />
                          </AreaChart>
                        </ResponsiveContainer>
                      </Card>
                    </Col>
                </>
            )}
          </Row>

          <div style={{ marginTop: 32, marginBottom: 16 }}>
            <Title level={4}>进度追踪</Title>
          </div>
          
          <Row gutter={[24, 24]}>
              <Col span={24}>
                  <Card
                    title="项目进度趋势"
                    style={cardStyle}
                    extra={
                      <Radio.Group
                        value={progressUnitType}
                        onChange={(e) => setProgressUnitType(e.target.value)}
                        size="small"
                        optionType="button"
                        buttonStyle="solid"
                      >
                        <Radio.Button value="count">次数</Radio.Button>
                        <Radio.Button value="minute">时长</Radio.Button>
                        <Radio.Button value="day">天</Radio.Button>
                      </Radio.Group>
                    }
                    styles={{ body: { height: 300 } }}
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={projectProgressSeries} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                        <defs>
                          <linearGradient id="colorProjectProgress" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="var(--color-primary)" stopOpacity={0.2} />
                            <stop offset="95%" stopColor="var(--color-primary)" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border-light)" />
                        <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: 'var(--color-text-secondary)' }} />
                        <YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--color-text-secondary)' }} />
                        <Tooltip contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 12px var(--color-shadow)', background: 'var(--color-bg-elevated)', color: 'var(--color-text-main)' }} />
                        <Legend iconType="circle" />
                        <Area type="monotone" dataKey="value" name="每日贡献" stroke="var(--color-primary)" fillOpacity={1} fill="url(#colorProjectProgress)" strokeWidth={3} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </Card>
              </Col>
              <Col span={24}>
                  <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                      {progressUpdates.length > 0 ? (
                          <div style={{ maxHeight: 300, overflowY: 'auto' }}>
                              {progressUpdates.map((u, i) => (
                                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--color-border-light)' }}>
                                      <Space>
                                          <span style={{ color: 'var(--color-text-secondary)' }}>{u.date}</span>
                                          <span style={{ fontWeight: 500 }}>{u.taskName}</span>
                                      </Space>
                                      <span style={{ color: u.value > 0 ? '#52c41a' : '#f5222d', fontWeight: 600 }}>
                                          {u.value > 0 ? '+' : ''}{u.value} {u.unit}
                                      </span>
                                  </div>
                              ))}
                          </div>
                      ) : (
                          <Empty description="暂无进度记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                  </Card>
              </Col>
          </Row>

          <div style={{ marginTop: 32, marginBottom: 16 }}>
            <Title level={4}>饮食健康</Title>
          </div>

          <Row gutter={[24, 24]}>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                <Statistic 
                    title={<span style={{ color: 'var(--color-text-secondary)' }}>区间总饮水 / 日均</span>}
                    value={`${dietStats.totalWater} / ${dietStats.avgWater}`} 
                    suffix="ml"
                    styles={{ content: { color: '#3b82f6', fontWeight: 700 } }}
                    prefix={<CoffeeOutlined style={{ marginRight: 8, color: '#3b82f6' }} />}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                <Statistic 
                    title={<span style={{ color: 'var(--color-text-secondary)' }}>记录用餐次数</span>}
                    value={dietStats.totalMeals}
                    suffix="次"
                    styles={{ content: { color: '#ec4899', fontWeight: 700 } }}
                    prefix={<ExperimentOutlined style={{ marginRight: 8, color: '#ec4899' }} />}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                <Statistic 
                    title={<span style={{ color: 'var(--color-text-secondary)' }}>外卖比例</span>}
                    value={dietStats.takeoutRate}
                    suffix="%"
                    styles={{ content: { color: '#f97316', fontWeight: 700 } }}
                    prefix={<RocketOutlined style={{ marginRight: 8, color: '#f97316' }} />}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
                <Statistic 
                    title={<span style={{ color: 'var(--color-text-secondary)' }}>饮食总支出</span>}
                    value={dietStats.totalCost}
                    prefix={<PayCircleOutlined style={{ marginRight: 8, color: '#f59e0b' }} />}
                    suffix="元"
                    styles={{ content: { color: '#f59e0b', fontWeight: 700 } }}
                />
              </Card>
            </Col>
          </Row>

          <Row gutter={[24, 24]} style={{ marginTop: 24 }}>
            <Col span={24} lg={6}>
                <Card 
                    title="饮水趋势" 
                    style={cardStyle} 
                    styles={{ body: { height: 350 } }}
                >
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={waterTrend} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border-light)" />
                            <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: 'var(--color-text-secondary)' }} />
                            <YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--color-text-secondary)' }} />
                            <Tooltip 
                                contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 12px var(--color-shadow)', background: 'var(--color-bg-elevated)', color: 'var(--color-text-main)' }}
                                cursor={{ fill: 'var(--color-bg-item-hover)' }}
                            />
                            <Legend iconType="circle" />
                            <Bar dataKey="amount" name="饮水量(ml)" fill="#3b82f6" radius={[4, 4, 0, 0]} barSize={30} />
                        </BarChart>
                    </ResponsiveContainer>
                </Card>
            </Col>
            <Col span={24} lg={6}>
                <Card 
                    title="食材类型" 
                    style={cardStyle} 
                    styles={{ body: { height: 350, display: 'flex', alignItems: 'center', justifyContent: 'center' } }}
                >
                    {ingredientDistribution.length > 0 ? (
                        <LegendPieChart 
                            data={ingredientDistribution}
                            colors={COLORS}
                            innerRadius={40}
                            outerRadius={60}
                            scrollable={true}
                            legendCols={2}
                            height={350}
                        />
                    ) : <Empty description="暂无数据" />}
                </Card>
            </Col>
            <Col span={24} lg={6}>
                <Card 
                    title="饮食来源" 
                    style={cardStyle} 
                    styles={{ body: { height: 350, display: 'flex', alignItems: 'center', justifyContent: 'center' } }}
                >
                    {foodSourceDistribution.length > 0 ? (
                        <LegendPieChart 
                            data={foodSourceDistribution}
                            colors={COLORS}
                            innerRadius={40}
                            outerRadius={60}
                            scrollable={true}
                            legendCols={2}
                            height={350}
                        />
                    ) : <Empty description="暂无数据" />}
                </Card>
            </Col>
            <Col span={24} lg={6}>
                <Card 
                    title="用餐感受" 
                    style={cardStyle} 
                    styles={{ body: { height: 350, display: 'flex', alignItems: 'center', justifyContent: 'center' } }}
                >
                    {feelingDistribution.length > 0 ? (
                        <LegendPieChart 
                            data={feelingDistribution}
                            colors={COLORS} // The original code offset the colors, but for consistency we can use the same palette or offset it if needed. Let's stick to standard colors for now.
                            innerRadius={40}
                            outerRadius={60}
                            scrollable={true}
                            legendCols={2}
                            height={350}
                        />
                    ) : <Empty description="暂无数据" />}
                </Card>
            </Col>
          </Row>
      </div>
    </div>
  );
};

export default Statistics;
