import React from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { FigmaIcon, type FigmaIconName } from './design-system';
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
import {
  isNapOnlySleepRecord,
  resolveNetSleepDurationMinutes,
  resolveTotalNapDurationMinutes,
} from '../services/wellnessTrends';
import { parseMarkdown, type Block } from '../utils/markdownUtils';
import { formatDuration, formatTimeRange } from '../utils/timeUtils';
import { isSafeImageSrc, resolveLocalMediaDisplayUrl } from '../utils/urlUtils';
import { useDailyQuote } from '../hooks/useAphorism';
import type { Task, Habit, HabitRecord, FocusLog, SleepRecord, DietRecord, DailyWater, DailySummarySections } from '../types';
import type { ThemeMode } from '../context/ThemeContext';
import { QUALITY_OPTIONS, SLEEP_TAGS } from './Sleep/constants';
import { findActiveHabitRecord, isActiveFocusLog, isActiveHabit } from '../utils/syncFilters';
import { isHabitDueOnDate } from '../utils/habitSchedule';
import { parseHourMinute, toLogicalDayMinutes } from '../utils/logicalDate';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';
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
  dayStartHour?: number;
}

export type DailySummaryExportPropsForTest = DailySummaryExportProps;

// 纸面图表色板：首位为纸面强调色（--lm-paper-accent），其余为低饱和的纸面中性辅助色。
// 图表调色属于数据可视化预设，保留固定色值以保证导出长图跨主题一致。
const CHART_COLORS = ['#2A8851', '#8C6D4F', '#4E7A9E', '#B54736', '#6F5FA8', '#3F8FA3', '#B98A2E', '#5D6B58'];

// 导出小节的线性图标（统一来自 Figma 图标库），保持原温室图标各自的语义。
const EXPORT_SECTION_ICONS = {
  sleep: 'moon',
  diet: 'utensils',
  focusDistribution: 'chart-pie',
  timeline: 'clock',
  focusRecords: 'timer',
  habits: 'checklist',
  journal: 'book',
  tasks: 'clipboard',
  tomorrow: 'calendar',
  projectProgress: 'trend-up',
} as const satisfies Record<string, FigmaIconName>;

export type DailySummaryExportIconName = keyof typeof EXPORT_SECTION_ICONS;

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

const ExportSectionIcon: React.FC<{ name: DailySummaryExportIconName; label: string }> = ({ name, label }) => {
  const iconName = EXPORT_SECTION_ICONS[name];
  return (
    <FigmaIcon
      name={iconName}
      size={16}
      className="daily-summary-export-card__line-icon"
      data-icon-name={name}
      role="img"
      aria-label={label}
    />
  );
};

type ExportSectionDescriptor = {
  id: string;
  estimatedWeight: number;
  node: React.ReactNode;
};

const sumSectionWeights = (sections: ExportSectionDescriptor[]) =>
  sections.reduce((total, section) => total + section.estimatedWeight, 0);

const balanceMainExportSections = (
  initialLeft: ExportSectionDescriptor[],
  initialRight: ExportSectionDescriptor[],
) => {
  const left = [...initialLeft];
  const movedFromLeft: ExportSectionDescriptor[] = [];
  let rightWeight = sumSectionWeights(initialRight);

  while (left.length > 0) {
    const lastCardTop = sumSectionWeights(left.slice(0, -1));
    if (rightWeight > lastCardTop + 0.35) {
      break;
    }

    const moved = left.pop();
    if (!moved) {
      break;
    }

    movedFromLeft.unshift(moved);
    rightWeight += moved.estimatedWeight;
  }

  const right = [...initialRight, ...movedFromLeft];

  return {
    left,
    right,
    leftWeight: sumSectionWeights(left),
    rightWeight: sumSectionWeights(right),
  };
};

const estimateListWeight = (count: number, base = 2.45, row = 0.74) =>
  base + Math.max(count, 1) * row;

const estimateTextLines = (text: string, charsPerLine = 42) =>
  text
    .split(/\r?\n/)
    .reduce((total, line) => total + Math.max(1, Math.ceil(line.trim().length / charsPerLine)), 0);

const estimateJournalWeight = (markdown: string) => {
  if (!markdown.trim()) {
    return 2.35;
  }

  const blocks = parseMarkdown(markdown);
  const textUnits = blocks.reduce((total, block) => {
    if (block.type === 'image') {
      return total + 4.2;
    }
    if (!block.content) {
      return total + 0.35;
    }
    const plainText = block.content.replace(/<[^>]+>/g, '');
    const headingBoost = block.type === 'h1' ? 1.6 : block.type === 'h2' || block.type === 'h3' ? 1.25 : 1;
    return total + Math.max(1, estimateTextLines(plainText, 38)) * headingBoost;
  }, 0);

  return 2.75 + Math.min(42, textUnits) * 0.58;
};

const parseExportClockMinutes = (value?: string): number | null => (
  parseHourMinute(value ?? '', { allow24: true })?.totalMinutes ?? null
);

const formatExportInlineHtml = (escapedHtml: string): string => {
  const codeTokens: string[] = [];
  let processed = escapedHtml.replace(/`([^`\n]+?)`/g, (_match, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${code}</code>`);
    return `\uE000CODE_${idx}\uE000`;
  });

  processed = processed.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, rawUrl: string) => {
    const unescapedUrl = rawUrl.replace(/&amp;/g, '&').trim();
    const isSafeUrl = /^(?:https?:\/\/|mailto:|lifemanager-file:\/\/)/i.test(unescapedUrl);
    if (!isSafeUrl) {
      return label;
    }
    return `<a href="${rawUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  processed = processed.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
  processed = processed.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

  return processed.replace(/\uE000CODE_(\d+)\uE000/g, (_match, index) => codeTokens[Number(index)] ?? '');
};

const renderInlineHtml = (content: string) => ({ __html: formatExportInlineHtml(content) });

const MarkdownExportContent: React.FC<{ markdown: string }> = ({ markdown }) => {
  const blocks = React.useMemo(() => parseMarkdown(markdown), [markdown]);
  const elements: React.ReactNode[] = [];

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];

    if (block.type === 'ul' || block.type === 'ol') {
      const listType = block.type;
      const items: Block[] = [];
      while (blocks[index]?.type === listType) {
        const item = blocks[index];
        if (!item) {
          break;
        }
        items.push(item);
        index += 1;
      }
      index -= 1;

      const ListTag = listType === 'ul' ? 'ul' : 'ol';
      elements.push(
        <ListTag className="daily-summary-export-markdown__list" key={items.map((item) => item.id).join('-')}>
          {items.map((item) => (
            <li key={item.id} dangerouslySetInnerHTML={renderInlineHtml(item.content)} />
          ))}
        </ListTag>,
      );
      continue;
    }

    if (block.type === 'checkbox') {
      elements.push(
        <div
          className="daily-summary-export-markdown__task"
          data-markdown-task-checked={block.checked ? 'true' : 'false'}
          key={block.id}
        >
          <span aria-hidden="true">{block.checked ? '✓' : ''}</span>
          <p dangerouslySetInnerHTML={renderInlineHtml(block.content)} />
        </div>,
      );
      continue;
    }

    if (block.type === 'image') {
      const rawSrc = block.src?.trim();
      if (!rawSrc) {
        continue;
      }
      const resolvedSrc = resolveLocalMediaDisplayUrl(rawSrc);
      if (!resolvedSrc || !isSafeImageSrc(resolvedSrc)) {
        continue;
      }
      elements.push(
        <figure className="daily-summary-export-markdown__image" key={block.id}>
          <img src={resolvedSrc} alt={block.alt || ''} crossOrigin="anonymous" />
          {block.alt ? <figcaption>{block.alt}</figcaption> : null}
        </figure>,
      );
      continue;
    }

    if (!block.content) {
      elements.push(<div className="daily-summary-export-markdown__spacer" key={block.id} />);
      continue;
    }

    if (block.type === 'h1') {
      elements.push(<h1 key={block.id} dangerouslySetInnerHTML={renderInlineHtml(block.content)} />);
    } else if (block.type === 'h2') {
      elements.push(<h2 key={block.id} dangerouslySetInnerHTML={renderInlineHtml(block.content)} />);
    } else if (block.type === 'h3') {
      elements.push(<h3 key={block.id} dangerouslySetInnerHTML={renderInlineHtml(block.content)} />);
    } else if (block.type === 'p' && /^####\s+(.+)$/.test(block.content)) {
      const h4Match = block.content.match(/^####\s+(.+)$/);
      elements.push(<h4 key={block.id} dangerouslySetInnerHTML={renderInlineHtml(h4Match?.[1] ?? block.content)} />);
    } else if (block.type === 'p' && /^&gt;\s?(.*)$/.test(block.content)) {
      const quoteMatch = block.content.match(/^&gt;\s?(.*)$/);
      elements.push(<blockquote key={block.id} dangerouslySetInnerHTML={renderInlineHtml(quoteMatch?.[1] ?? '')} />);
    } else {
      elements.push(<p key={block.id} dangerouslySetInnerHTML={renderInlineHtml(block.content)} />);
    }
  }

  return <div className="daily-summary-export-markdown">{elements}</div>;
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
  username: _username = '用户',
  sleep,
  dietRecords,
  waterRecord,
  sectionVisibility,
  dayStartHour = 0,
}) => {
  const quote = useDailyQuote(date);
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
  const exportTimeText = React.useMemo(() => dayjs().format('YYYY-MM-DD HH:mm'), []);
  const todayMeals = React.useMemo(
    () => (dietRecords || [])
      .filter((record) => !record.deletedAt && record.date === date)
      .sort((a, b) => toLogicalDayMinutes(a.time, dayStartHour) - toLogicalDayMinutes(b.time, dayStartHour)),
    [date, dayStartHour, dietRecords],
  );

  const timelineData = React.useMemo(() => {
    const data = Array.from({ length: 24 }, (_, hour) => ({ hour, value: 0 }));
    activeFocusLogs.forEach((log) => {
      const duration = Number(log.duration);
      if (!Number.isFinite(duration) || duration <= 0) return;
      const start = parseExportClockMinutes(log.startTime);
      if (start === null) return;
      const parsedEnd = parseExportClockMinutes(log.endTime);
      let end = parsedEnd === null ? start + duration : parsedEnd;
      if (end < start) {
        end += 24 * 60;
      } else if (end === start) {
        end = start + duration;
      }
      const span = Math.min(end - start, 24 * 60);
      if (span <= 0) return;
      end = start + span;
      const scale = span > duration ? duration / span : 1;

      for (let hour = 0; hour < 48; hour += 1) {
        const bucketStart = hour * 60;
        const bucketEnd = (hour + 1) * 60;
        const overlapStart = Math.max(start, bucketStart);
        const overlapEnd = Math.min(end, bucketEnd);
        if (overlapEnd > overlapStart) {
          const targetHour = hour % 24;
          const contribution = (overlapEnd - overlapStart) * scale;
          data[targetHour].value = Math.min(60, data[targetHour].value + contribution);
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

  const totalFocusPieMinutes = React.useMemo(
    () => pieData.reduce((sum, item) => sum + item.value, 0),
    [pieData],
  );

  const getFocusTagColor = React.useCallback((tag?: string) => {
    const tagName = tag || '无标签';
    const index = Math.max(0, pieData.findIndex((item) => item.name === tagName));
    return CHART_COLORS[index % CHART_COLORS.length];
  }, [pieData]);

  const regularTasks = React.useMemo(
    () => tasks.filter((task) => !task.deletedAt && !isProjectTask(task)),
    [tasks],
  );
  const displayRegularTasks = React.useMemo(
    () => [...regularTasks].sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed')),
    [regularTasks],
  );
  const progressTasks = getDailyProjectCollections(tasks, date, dayStartHour);
  const dueHabits = activeHabits.filter((habit) => isHabitDueOnDate(habit, date, dayStartHour));

  const statItems = [
    { label: '专注时长', value: stats.focus },
    { label: '任务完成', value: stats.completion },
    { label: '明日计划', value: stats.tomorrow },
    { label: '记录字数', value: stats.words },
  ];

  const renderSleep = () => {
    const sleepIsNapOnly = sleep ? isNapOnlySleepRecord(sleep) : false;
    const sleepDurationMinutes = sleep
      ? (sleepIsNapOnly ? resolveTotalNapDurationMinutes(sleep) : resolveNetSleepDurationMinutes(sleep))
      : 0;
    const napRanges = sleepIsNapOnly && sleep
      ? (sleep.naps ?? [])
          .filter((nap) => nap.startTime && nap.endTime)
          .map((nap) => `${nap.startTime}-${nap.endTime}`)
          .join(' · ')
      : '';
    return (
      <ExportSection sectionId="sleep" title="昨夜睡眠" icon={<ExportSectionIcon name="sleep" label="睡眠" />}>
        {sleep ? (
          <div className="daily-summary-export-sleep">
            <div>
              <div className="daily-summary-export-metric">
                <strong>{formatDurationText(sleepDurationMinutes)}</strong>
                <span>
                  {sleepIsNapOnly
                    ? `午睡 ${(sleep.naps ?? []).length} 次`
                    : (QUALITY_OPTIONS.find((quality) => quality.value === sleep.quality)?.label || '未知')}
                </span>
              </div>
              <div className="daily-summary-export-muted">
                {sleepIsNapOnly
                  ? (napRanges || `午睡 ${(sleep.naps ?? []).length} 次`)
                  : `${sleep.bedTime}-${sleep.wakeTime}`}
              </div>
              {sleep.tags?.length ? (
                <div className="daily-summary-export-tags">
                  {sleep.tags.map((tag) => {
                    const tagDef = SLEEP_TAGS.find((item) => item.value === tag);
                    return <span key={tag}>{tagDef ? tagDef.label : tag}</span>;
                  })}
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <ExportEmpty>未记录</ExportEmpty>
        )}
      </ExportSection>
    );
  };

  const renderFocusDistribution = () => (
    <ExportSection sectionId="focus-distribution" title="专注分布" icon={<ExportSectionIcon name="focusDistribution" label="专注分布" />}>
      {pieData.length ? (
        <div className="daily-summary-export-pie">
          <ResponsiveContainer width="100%" height={300}>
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
          <div className="daily-summary-export-legend" data-testid="daily-summary-export-focus-legend">
            {pieData.map((entry, index) => {
              const percent = totalFocusPieMinutes > 0
                ? Math.max(0, Math.min(100, Math.round((entry.value / totalFocusPieMinutes) * 100)))
                : 0;
              return (
                <span key={entry.name}>
                  <i style={{ background: CHART_COLORS[index % CHART_COLORS.length] }} />
                  {entry.name} {formatDurationText(entry.value)} · {percent}%
                </span>
              );
            })}
          </div>
        </div>
      ) : (
        <ExportEmpty>暂无数据</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderTimeline = () => (
    <ExportSection sectionId="timeline" title="时段分布" icon={<ExportSectionIcon name="timeline" label="时段分布" />}>
      <div className="daily-summary-export-line">
        <ResponsiveContainer width="100%" height={250}>
          <LineChart data={timelineData} margin={{ top: 14, right: 18, left: -4, bottom: 8 }}>
            <CartesianGrid strokeDasharray="5 7" vertical={false} stroke="rgba(27, 28, 26, 0.10)" />
            <ReferenceLine y={45} stroke="rgba(27, 28, 26, 0.20)" strokeDasharray="5 7" strokeWidth={2} />
            <XAxis
              dataKey="hour"
              interval={3}
              tickFormatter={(value) => `${value}`}
              tick={{ fontSize: 22, fill: 'rgba(27, 28, 26, 0.70)' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              width={52}
              domain={[0, 60]}
              ticks={[0, 15, 30, 45, 60]}
              tick={{ fontSize: 22, fill: 'rgba(27, 28, 26, 0.70)' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip formatter={(value) => [`${Number(value).toFixed(0)}min`, '专注']} />
            <Line
              type="monotone"
              dataKey="value"
              stroke="#2A8851"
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
    <ExportSection sectionId="focus-records" title="专注记录" icon={<ExportSectionIcon name="focusRecords" label="专注记录" />}>
      <div className="daily-summary-export-focus-records">
        {activeFocusLogs.length ? (
          <div
            className="daily-summary-export-list daily-summary-export-focus-record-list"
            data-testid="daily-summary-export-focus-records-list"
            data-focus-records-layout="two-column"
          >
            {activeFocusLogs.slice(0, 8).map((item, index) => (
              <div className="daily-summary-export-row" key={`${item.id}-${index}`}>
                <span className="daily-summary-export-dot" style={{ background: getFocusTagColor(item.tag) }} />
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
      </div>
    </ExportSection>
  );

  const renderHabits = () => (
    <ExportSection sectionId="habits" title="习惯打卡" icon={<ExportSectionIcon name="habits" label="习惯打卡" />}>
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
                {isCompleted ? <FigmaIcon name="check-circle" size={28} className="daily-summary-export-check-icon" /> : null}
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
    <ExportSection sectionId="diet" title="今日饮食" icon={<ExportSectionIcon name="diet" label="今日饮食" />}>
      <div className="daily-summary-export-water">
        <span>饮水摄入</span>
        <strong>{waterRecord ? `${waterRecord.amount}/${waterRecord.goal} mL` : '未记录'}</strong>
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
    <ExportSection sectionId="journal" title="今日记录" icon={<ExportSectionIcon name="journal" label="今日记录" />}>
      {journal.trim() ? (
        <div className="daily-summary-export-journal">
          <MarkdownExportContent markdown={journal} />
        </div>
      ) : (
        <ExportEmpty>今日未写日记</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderTasks = () => (
    <ExportSection sectionId="tasks" title="待办清单" icon={<ExportSectionIcon name="tasks" label="待办清单" />} compact>
      {displayRegularTasks.length ? (
        <div className="daily-summary-export-list">
          {displayRegularTasks.map((task) => {
            const isCompleted = task.status === 'completed';
            return (
              <div
                className="daily-summary-export-row daily-summary-export-row--task"
                key={task.id}
                data-task-completed={isCompleted ? 'true' : 'false'}
              >
                {isCompleted ? (
                  <FigmaIcon name="check-circle" size={28} className="daily-summary-export-check-icon" />
                ) : (
                  <span
                    className="daily-summary-export-task-box"
                    aria-hidden="true"
                    style={{
                      display: 'inline-block',
                      width: 28,
                      height: 28,
                      border: '2px solid rgba(27, 28, 26, 0.35)',
                      borderRadius: 6,
                      boxSizing: 'border-box',
                      flex: '0 0 auto',
                    }}
                  />
                )}
                <strong data-completed={isCompleted ? 'true' : 'false'}>{task.title}</strong>
              </div>
            );
          })}
        </div>
      ) : (
        <ExportEmpty>暂无待办清单</ExportEmpty>
      )}
    </ExportSection>
  );

  const renderTomorrow = () => (
    <ExportSection sectionId="tomorrow" title="明日计划" icon={<ExportSectionIcon name="tomorrow" label="明日计划" />} compact>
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

  const renderProjectProgress = () => {
    const resolvedProjects = progressTasks
      .map((task) => ({ task, metrics: resolveTaskProgressMetrics(task, date, dayStartHour) }))
      .filter((item): item is { task: Task; metrics: NonNullable<ReturnType<typeof resolveTaskProgressMetrics>> } => (
        item.metrics !== null
      ));

    return (
      <ExportSection sectionId="project-progress" title="项目进度" icon={<ExportSectionIcon name="projectProgress" label="项目进度" />}>
        {resolvedProjects.length ? (
          <div className="daily-summary-export-projects">
            {resolvedProjects.map(({ task, metrics }) => {
              const percent = Math.max(0, Math.min(100, metrics.percent));
              const projectStatus = getProjectStatus(task, date, dayStartHour);
              const isCompleted = projectStatus === 'completed' || percent >= 100;
              const dateSummary = getProjectDateSummary(task, date, dayStartHour);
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
  };

  const healthSections: ExportSectionDescriptor[] = [];
  if (visibleSections.sleep) {
    healthSections.push({ id: 'sleep', estimatedWeight: sleep ? 3.2 : 2.1, node: renderSleep() });
  }
  if (visibleSections.diet) {
    healthSections.push({ id: 'diet', estimatedWeight: 2.4 + todayMeals.length * 0.5, node: renderDiet() });
  }

  const mainLeftSections: ExportSectionDescriptor[] = [];
  const mainRightSections: ExportSectionDescriptor[] = [];

  if (visibleSections.tasks) {
    mainLeftSections.push({
      id: 'tasks',
      estimatedWeight: estimateListWeight(displayRegularTasks.length),
      node: renderTasks(),
    });
  }
  if (visibleSections.habits) {
    mainLeftSections.push({
      id: 'habits',
      estimatedWeight: estimateListWeight(dueHabits.length),
      node: renderHabits(),
    });
  }
  if (visibleSections.projectProgress) {
    mainLeftSections.push({
      id: 'project-progress',
      estimatedWeight: 2.8 + Math.max(progressTasks.length, 1) * 1.32,
      node: renderProjectProgress(),
    });
  }
  if (visibleSections.tomorrowTasks) {
    mainLeftSections.push({
      id: 'tomorrow',
      estimatedWeight: estimateListWeight(tomorrowTasks.length),
      node: renderTomorrow(),
    });
  }
  if (visibleSections.journal) {
    mainRightSections.push({
      id: 'journal',
      estimatedWeight: estimateJournalWeight(journal),
      node: renderJournal(),
    });
  }

  const balancedSections = balanceMainExportSections(mainLeftSections, mainRightSections);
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
      <div className="daily-summary-export__content">
        <div className="daily-summary-export__hero">
          <div className="daily-summary-export__heading">
            <h1>每日总结</h1>
            <p>“{quote}”</p>
          </div>
          <div className="daily-summary-export__date">
            <span>{dayjs(date).locale('zh-cn').format('YYYY年MM月')}</span>
            <div className="daily-summary-export__date-dayline">
              <strong>{dayjs(date).locale('zh-cn').format('DD')}</strong>
              <b>日</b>
            </div>
            <em>{dayjs(date).locale('zh-cn').format('dddd')}</em>
          </div>
        </div>

        <div className="daily-summary-export__stats">
          {statItems.map((item) => (
            <div className="daily-summary-export-stat" key={item.label}>
              <span>{item.label}</span>
              <strong>{item.value}</strong>
            </div>
          ))}
        </div>

        {healthSections.length ? (
          <div className={`daily-summary-export__health-row${healthSections.length === 1 ? ' is-single' : ''}`}>
            {healthSections.map((section) => (
              <React.Fragment key={section.id}>{section.node}</React.Fragment>
            ))}
          </div>
        ) : null}

        {visibleSections.focus ? (
          <div className="daily-summary-export__focus-area">
            <div
              className="daily-summary-export__focus-charts"
              data-testid="daily-summary-export-focus-charts"
              data-focus-chart-layout="timeline-left-distribution-right"
            >
              {renderTimeline()}
              {renderFocusDistribution()}
            </div>
            {renderFocusRecords()}
          </div>
        ) : null}

        {renderedColumns.length ? (
          <div className={`daily-summary-export__columns${renderedColumns.length === 1 ? ' is-single' : ''}`}>
            {renderedColumns.map((column) => (
              <div
                className="daily-summary-export__column"
                data-testid="daily-summary-export-column"
                data-column-key={column.key}
                data-estimated-weight={column.weight.toFixed(1)}
                key={column.key}
              >
                {column.sections.map((section) => (
                  <React.Fragment key={section.id}>{section.node}</React.Fragment>
                ))}
              </div>
            ))}
          </div>
        ) : null}

        <footer className="daily-summary-export__footer">
          <span className="daily-summary-export__brand">LifeManager</span>
          <span className="daily-summary-export__export-time">导出时间 {exportTimeText}</span>
        </footer>

        <div className="daily-summary-export__bottom-decor" aria-hidden="true">
          <span className="daily-summary-export__bottom-spacer" />
        </div>
      </div>
    </div>
  );
};

export default DailySummaryExport;
