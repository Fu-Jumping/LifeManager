import React from 'react';
import { CheckCircleOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { getDailyProjectCollections } from '../services/projectCollections';
import { getProjectDateSummary, getProjectStatus, isProjectTask } from '../services/projectRules';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import { formatDuration, formatTimeRange } from '../utils/timeUtils';
import { useDailyQuote } from '../hooks/useAphorism';
import type { Task, Habit, HabitRecord, FocusLog, SleepRecord, DietRecord, DailyWater, DailySummarySections } from '../types';
import type { ThemeMode } from '../context/ThemeContext';
import { QUALITY_OPTIONS, SLEEP_TAGS } from './Sleep/constants';
import { findActiveHabitRecord, isActiveFocusLog, isActiveHabit } from '../utils/syncFilters';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';
import {
  figmaGreenhouseAssetGroups,
  figmaGreenhouseAssets,
} from '../assets/figma-greenhouse/figmaAssetManifest';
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
  username?: string;
  sleep?: SleepRecord;
  dietRecords?: DietRecord[];
  waterRecord?: DailyWater;
  sectionVisibility?: DailySummarySections;
}

export type DailySummaryExportPropsForTest = DailySummaryExportProps;

const CHART_COLORS = ['#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#6366F1', '#84CC16', '#F97316'];
const exportAssetGroups = figmaGreenhouseAssetGroups.dailySummaryExport;
const exportAssets = figmaGreenhouseAssets.dailySummaryExport;

const mealTypeLabel: Record<string, string> = {
  breakfast: '早',
  lunch: '午',
  dinner: '晚',
  snack: '零',
};

const formatDurationText = (minutes: number) => {
  const duration = formatDuration(minutes);
  return duration.unit === 'h' ? `${duration.value}h` : `${duration.value}min`;
};

const ExportSection: React.FC<{
  sectionId?: string;
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  compact?: boolean;
}> = ({ sectionId, title, icon, children, compact }) => (
  <section
    className={`daily-summary-export-card${compact ? ' daily-summary-export-card--compact' : ''}`}
    data-section-id={sectionId}
  >
    <div className="daily-summary-export-card__title">
      <span className="daily-summary-export-card__icon">{icon}</span>
      <span>{title}</span>
    </div>
    <div className="daily-summary-export-card__body">{children}</div>
  </section>
);

const ExportEmpty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="daily-summary-export-empty">{children}</div>
);

const ExportSectionIcon: React.FC<{ fileName: keyof typeof exportAssets; label: string }> = ({ fileName, label }) => (
  <img className="daily-summary-export-card__asset-icon" src={exportAssets[fileName]} alt={label} />
);

type ExportSectionDescriptor = {
  id: string;
  preferredColumn: 'left' | 'right';
  estimatedWeight: number;
  node: React.ReactNode;
};

const balanceExportSections = (sections: ExportSectionDescriptor[]) => {
  const left: ExportSectionDescriptor[] = [];
  const right: ExportSectionDescriptor[] = [];
  let leftWeight = 0;
  let rightWeight = 0;

  sections.forEach((section) => {
    const preferredWeight = section.preferredColumn === 'left' ? leftWeight : rightWeight;
    const alternateWeight = section.preferredColumn === 'left' ? rightWeight : leftWeight;
    const shouldUsePreferred = preferredWeight <= alternateWeight + section.estimatedWeight * 0.55;
    const target = shouldUsePreferred ? section.preferredColumn : section.preferredColumn === 'left' ? 'right' : 'left';

    if (target === 'left') {
      left.push(section);
      leftWeight += section.estimatedWeight;
    } else {
      right.push(section);
      rightWeight += section.estimatedWeight;
    }
  });

  return { left, right, leftWeight, rightWeight };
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
  theme = 'emerald',
  username = '用户',
  sleep,
  dietRecords,
  waterRecord,
  sectionVisibility,
}) => {
  const quote = useDailyQuote();
  const visibleSections = {
    ...DEFAULT_DAILY_SUMMARY_SECTIONS,
    ...sectionVisibility,
  };

  const activeFocusLogs = React.useMemo(() => focusLogs.filter(isActiveFocusLog), [focusLogs]);
  const activeHabits = React.useMemo(() => habits.filter(isActiveHabit), [habits]);
  const activeHabitRecords = React.useMemo(
    () => habitRecords.filter((record) => !record.deletedAt),
    [habitRecords],
  );
  const todayMeals = React.useMemo(
    () => (dietRecords || [])
      .filter((record) => !record.deletedAt && record.date === date)
      .sort((a, b) => a.time.localeCompare(b.time)),
    [date, dietRecords],
  );

  const timelineData = React.useMemo(() => {
    const data = Array.from({ length: 24 }, (_, hour) => ({ hour, value: 0 }));
    activeFocusLogs.forEach((log) => {
      const [startHour, startMinute] = log.startTime.split(':').map(Number);
      const [endHour, endMinute] = log.endTime.split(':').map(Number);
      const start = startHour * 60 + startMinute;
      let end = endHour * 60 + endMinute;
      if (end < start) end += 24 * 60;

      for (let hour = 0; hour < 24; hour += 1) {
        const bucketStart = hour * 60;
        const bucketEnd = (hour + 1) * 60;
        const overlapStart = Math.max(start, bucketStart);
        const overlapEnd = Math.min(end, bucketEnd);
        if (overlapEnd > overlapStart) {
          data[hour].value += overlapEnd - overlapStart;
        }
      }
    });
    return data;
  }, [activeFocusLogs]);

  const pieData = React.useMemo(() => {
    const map = new Map<string, number>();
    activeFocusLogs.forEach((log) => {
      const tag = log.tag || '无标签';
      map.set(tag, (map.get(tag) || 0) + log.duration);
    });
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [activeFocusLogs]);

  const regularTasks = tasks.filter((task) => !task.deletedAt && !isProjectTask(task));
  const completedTasks = regularTasks.filter((task) => task.status === 'completed');
  const progressTasks = getDailyProjectCollections(tasks, date);
  const dueHabits = activeHabits.filter((habit) => {
    const currentDate = dayjs(date);
    const { type, days, interval } = habit.frequency;
    if (type === 'daily') return true;
    if (type === 'weekly') return days?.includes(currentDate.day()) ?? false;
    if (type === 'monthly') return days?.includes(currentDate.date()) ?? false;
    if (type === 'custom' && interval) {
      return currentDate.diff(dayjs(habit.createdAt), 'day') % interval === 0;
    }
    return false;
  });

  const statItems = [
    { label: '专注时长', value: stats.focus, accent: 'plant' },
    { label: '任务完成', value: stats.completion, accent: 'pot' },
    { label: '每日待办', value: stats.tomorrow },
    { label: '记录字数', value: stats.words },
  ];

  const renderSleep = () => (
    <ExportSection sectionId="sleep" title="昨夜睡眠" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.sleep} label="睡眠" />}>
      {sleep ? (
        <div className="daily-summary-export-sleep">
          <div>
            <div className="daily-summary-export-metric">
              <strong>{formatDurationText(sleep.duration)}</strong>
              <span>{QUALITY_OPTIONS.find((quality) => quality.value === sleep.quality)?.label || '未知'}</span>
            </div>
            <div className="daily-summary-export-muted">{sleep.bedTime}-{sleep.wakeTime}</div>
            {sleep.tags?.length ? (
              <div className="daily-summary-export-tags">
                {sleep.tags.map((tag) => {
                  const tagDef = SLEEP_TAGS.find((item) => item.value === tag);
                  return <span key={tag}>{tagDef ? tagDef.label : tag}</span>;
                })}
              </div>
            ) : null}
          </div>
          <img src={exportAssets[exportAssetGroups.rowDecor.sleep]} alt="" />
        </div>
      ) : (
        <ExportEmpty>未记录</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderFocusDistribution = () => (
    <ExportSection sectionId="focus-distribution" title="专注分布" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.focusPie} label="专注分布" />}>
      {pieData.length ? (
        <div className="daily-summary-export-pie">
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="name"
                innerRadius="58%"
                outerRadius="78%"
                paddingAngle={2}
                isAnimationActive={false}
              >
                {pieData.map((entry, index) => (
                  <Cell key={entry.name} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip formatter={(value) => [`${value}min`, '专注']} />
            </PieChart>
          </ResponsiveContainer>
          <div className="daily-summary-export-legend">
            {pieData.map((item, index) => (
              <span key={item.name}>
                <i style={{ background: CHART_COLORS[index % CHART_COLORS.length] }} />
                {item.name} {item.value}min
              </span>
            ))}
          </div>
        </div>
      ) : (
        <ExportEmpty>暂无数据</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderTimeline = () => (
    <ExportSection sectionId="timeline" title="时段分布" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.timeLine} label="时段分布" />}>
      <div className="daily-summary-export-line">
        <ResponsiveContainer width="100%" height={230}>
          <LineChart data={timelineData} margin={{ top: 14, right: 18, left: -4, bottom: 8 }}>
            <CartesianGrid strokeDasharray="5 7" vertical={false} stroke="rgba(123, 137, 103, 0.26)" />
            <ReferenceLine y={45} stroke="rgba(123, 137, 103, 0.32)" strokeDasharray="5 7" />
            <XAxis
              dataKey="hour"
              interval={3}
              tickFormatter={(value) => `${value}`}
              tick={{ fontSize: 18, fill: '#8fa083' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              width={52}
              domain={[0, 60]}
              ticks={[0, 15, 30, 45, 60]}
              tick={{ fontSize: 18, fill: '#8fa083' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip formatter={(value) => [`${Number(value).toFixed(0)}min`, '专注']} />
            <Line
              type="monotone"
              dataKey="value"
              stroke="#3f9c5b"
              strokeWidth={4}
              dot={false}
              activeDot={{ r: 6 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ExportSection>
  );

  const renderFocusRecords = () => (
    <ExportSection sectionId="focus-records" title="专注记录" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.focusRecord} label="专注记录" />}>
      {activeFocusLogs.length ? (
        <div className="daily-summary-export-list">
          {activeFocusLogs.slice(0, 8).map((item, index) => (
            <div className="daily-summary-export-row" key={`${item.id}-${index}`}>
              <span className="daily-summary-export-dot" style={{ background: CHART_COLORS[index % CHART_COLORS.length] }} />
              <strong>{item.tag || '专注'}</strong>
              <span>{formatTimeRange(item.startTime, item.endTime)}</span>
              <b>{formatDurationText(item.duration)}</b>
            </div>
          ))}
          {activeFocusLogs.length > 8 ? (
            <div className="daily-summary-export-more">还有 {activeFocusLogs.length - 8} 条记录</div>
          ) : null}
        </div>
      ) : (
        <ExportEmpty>暂无记录</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderHabits = () => (
    <ExportSection sectionId="habits" title="习惯打卡" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.habits} label="习惯打卡" />}>
      {dueHabits.length ? (
        <div className="daily-summary-export-list">
          {dueHabits.map((habit) => {
            const record = findActiveHabitRecord(activeHabitRecords, habit.id, date);
            const isCompleted = record?.completed || false;
            return (
              <div className="daily-summary-export-row daily-summary-export-row--habit" key={habit.id}>
                <span className="daily-summary-export-plant-dot" />
                <strong data-completed={isCompleted}>{habit.title}</strong>
                <span>{record?.value ?? 0}/{habit.goal}{habit.unit}</span>
                {isCompleted ? <CheckCircleOutlined /> : null}
              </div>
            );
          })}
        </div>
      ) : (
        <ExportEmpty>暂无习惯</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderDiet = () => (
    <ExportSection sectionId="diet" title="今日饮食" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.diet} label="今日饮食" />}>
      <div className="daily-summary-export-water">
        <span>饮水摄入</span>
        <strong>{waterRecord ? `${waterRecord.amount}/${waterRecord.goal} ml` : '未记录'}</strong>
      </div>
      {todayMeals.length ? (
        <div className="daily-summary-export-list">
          {todayMeals.map((meal) => (
            <div className="daily-summary-export-row" key={meal.id}>
              <span>{meal.time}</span>
              <em>{mealTypeLabel[meal.type] || '餐'}</em>
              <strong>{meal.name}</strong>
            </div>
          ))}
        </div>
      ) : (
        <ExportEmpty>今日无饮食记录</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderJournal = () => (
    <ExportSection sectionId="journal" title="今日记录" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.journal} label="今日记录" />}>
      {journal ? (
        <div className="daily-summary-export-journal">
          {journal}
        </div>
      ) : (
        <ExportEmpty>今日未写日记</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderTasks = () => (
    <ExportSection sectionId="tasks" title="待办清单" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.tasks} label="待办清单" />} compact>
      {completedTasks.length ? (
        <div className="daily-summary-export-list">
          {completedTasks.map((task) => (
            <div className="daily-summary-export-row" key={task.id}>
              <CheckCircleOutlined />
              <strong data-completed="true">{task.title}</strong>
            </div>
          ))}
        </div>
      ) : (
        <ExportEmpty>暂无待办清单</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderTomorrow = () => (
    <ExportSection sectionId="tomorrow" title="明日计划" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.tomorrow} label="明日计划" />} compact>
      {tomorrowTasks.length ? (
        <div className="daily-summary-export-list">
          {tomorrowTasks.map((task) => (
            <div className="daily-summary-export-row" key={task.id}>
              <span className="daily-summary-export-dot" />
              <strong>{task.title}</strong>
            </div>
          ))}
        </div>
      ) : (
        <ExportEmpty>暂无明日计划</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderProjectProgress = () => (
    <ExportSection sectionId="project-progress" title="项目进度" icon={<ExportSectionIcon fileName={exportAssetGroups.sectionIcons.projectProgress} label="项目进度" />}>
      {progressTasks.length ? (
        <div className="daily-summary-export-projects">
          {progressTasks.map((task) => {
            const metrics = resolveTaskProgressMetrics(task, date);
            if (!metrics) return null;
            const percent = metrics.percent;
            const projectStatus = getProjectStatus(task, date);
            const isCompleted = projectStatus === 'completed' || percent >= 100;
            const dateSummary = getProjectDateSummary(task, date);
            return (
              <div className="daily-summary-export-project" key={task.id}>
                <div className="daily-summary-export-project__top">
                  <div>
                    <strong data-completed={isCompleted}>{task.title}</strong>
                    {dateSummary ? <span>{dateSummary}</span> : null}
                  </div>
                  <b>{metrics.currentDisplay}/{metrics.totalDisplay}{metrics.unit}</b>
                </div>
                <div className="daily-summary-export-progress">
                  <i style={{ width: `${percent}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <ExportEmpty>暂无进行中的子项目</ExportEmpty>
      )}
    </ExportSection>
  );

  const exportSections = React.useMemo<ExportSectionDescriptor[]>(() => {
    const descriptors: ExportSectionDescriptor[] = [];
    const journalLines = journal ? journal.split(/\r?\n/).filter(Boolean).length : 0;

    if (visibleSections.sleep) {
      descriptors.push({ id: 'sleep', preferredColumn: 'left', estimatedWeight: sleep ? 3.2 : 2.1, node: renderSleep() });
    }
    if (visibleSections.diet) {
      descriptors.push({ id: 'diet', preferredColumn: 'right', estimatedWeight: 2.4 + todayMeals.length * 0.5, node: renderDiet() });
    }
    if (visibleSections.focus) {
      descriptors.push({ id: 'focus-distribution', preferredColumn: 'left', estimatedWeight: 4.4, node: renderFocusDistribution() });
    }
    if (visibleSections.journal) {
      descriptors.push({
        id: 'journal',
        preferredColumn: 'right',
        estimatedWeight: 2.6 + Math.min(22, Math.max(journalLines, Math.ceil(journal.length / 72))) * 0.72,
        node: renderJournal(),
      });
    }
    if (visibleSections.focus) {
      descriptors.push({ id: 'timeline', preferredColumn: 'left', estimatedWeight: 3.6, node: renderTimeline() });
      descriptors.push({
        id: 'focus-records',
        preferredColumn: 'left',
        estimatedWeight: 2.2 + Math.min(activeFocusLogs.length, 9) * 0.6,
        node: renderFocusRecords(),
      });
    }
    if (visibleSections.tasks) {
      descriptors.push({
        id: 'tasks',
        preferredColumn: 'right',
        estimatedWeight: 1.9 + Math.max(completedTasks.length, 1) * 0.68,
        node: renderTasks(),
      });
    }
    if (visibleSections.habits) {
      descriptors.push({
        id: 'habits',
        preferredColumn: 'left',
        estimatedWeight: 1.9 + Math.max(dueHabits.length, 1) * 0.68,
        node: renderHabits(),
      });
    }
    if (visibleSections.tomorrowTasks) {
      descriptors.push({
        id: 'tomorrow',
        preferredColumn: 'right',
        estimatedWeight: 1.9 + Math.max(tomorrowTasks.length, 1) * 0.68,
        node: renderTomorrow(),
      });
    }
    if (visibleSections.projectProgress) {
      descriptors.push({
        id: 'project-progress',
        preferredColumn: 'right',
        estimatedWeight: 2.4 + Math.max(progressTasks.length, 1) * 1.15,
        node: renderProjectProgress(),
      });
    }

    return descriptors;
  }, [
    activeFocusLogs,
    completedTasks,
    dueHabits,
    journal,
    progressTasks,
    sleep,
    todayMeals,
    tomorrowTasks,
    visibleSections,
  ]);

  const balancedSections = React.useMemo(() => balanceExportSections(exportSections), [exportSections]);
  const renderedColumns = [
    { key: 'left', sections: balancedSections.left, weight: balancedSections.leftWeight },
    { key: 'right', sections: balancedSections.right, weight: balancedSections.rightWeight },
  ].filter((column) => column.sections.length > 0);

  return (
    <div
      id="daily-summary-export"
      data-testid="daily-summary-export"
      data-theme={theme}
      className="daily-summary-export"
      style={{ width: 1600 }}
    >
      <div className="daily-summary-export__bg" aria-hidden="true">
        <img
          data-testid="daily-summary-export-main-background"
          className="daily-summary-export__bg-main"
          src={exportAssets[exportAssetGroups.mainContentBackground]}
          alt=""
        />
        <div className="daily-summary-export__bg-top" />
        <div className="daily-summary-export__bg-middle" />
      </div>
      <div className="daily-summary-export__side-decor" aria-hidden="true">
        <img
          data-testid="daily-summary-export-side-decor"
          src={exportAssets[exportAssetGroups.sideDecor.leftVine]}
          alt=""
        />
        <img
          data-testid="daily-summary-export-side-decor"
          src={exportAssets[exportAssetGroups.sideDecor.rightVine]}
          alt=""
        />
      </div>

      <div className="daily-summary-export__content">
        <div className="daily-summary-export__hero">
          <div className="daily-summary-export__heading">
            <h1>每日总结</h1>
            <p>“{quote}”</p>
          </div>
          <div className="daily-summary-export__date">
            <span>{dayjs(date).format('YYYY年MM月')}</span>
            <strong>{dayjs(date).format('DD')}</strong>
            <b>日 {dayjs(date).format('dddd')}</b>
          </div>
        </div>

        <div className="daily-summary-export__stats">
          {statItems.map((item, index) => (
            <div className="daily-summary-export-stat" key={item.label}>
              <span>{item.label}</span>
              <strong>{item.value}</strong>
              {item.accent ? (
                <img src={exportAssets[exportAssetGroups.statDecor[index % exportAssetGroups.statDecor.length]]} alt="" />
              ) : null}
            </div>
          ))}
        </div>

        <div className={`daily-summary-export__columns${renderedColumns.length === 1 ? ' is-single' : ''}`}>
          {renderedColumns.map((column) => (
            <div
              className="daily-summary-export__column"
              data-testid="daily-summary-export-column"
              data-estimated-weight={column.weight.toFixed(1)}
              key={column.key}
            >
              {column.sections.map((section) => (
                <React.Fragment key={section.id}>{section.node}</React.Fragment>
              ))}
            </div>
          ))}
        </div>

        <footer className="daily-summary-export__footer">
          <span>
            <img src={exportAssets[exportAssetGroups.footer.logo]} alt="LifeManager" />
            LifeManager Botanical
          </span>
          <span>{username} · Generated on {dayjs().format('YYYY-MM-DD HH:mm')}</span>
        </footer>

        <div className="daily-summary-export__bottom-decor" aria-hidden="true">
          <img src={exportAssets[exportAssetGroups.sideDecor.leftVine]} alt="" />
          <img src={exportAssets[exportAssetGroups.sideDecor.rightVine]} alt="" />
        </div>
      </div>
    </div>
  );
};

export default DailySummaryExport;
