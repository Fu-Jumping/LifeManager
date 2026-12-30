import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { App, DatePicker } from 'antd';
import dayjs from 'dayjs';

import type { DBData } from '../../types';
import type { StatisticsRangeType } from './exportLogic';
import { hasVisibleAntdOverlay, isOverlayElementVisible } from '../../utils/overlayVisibility';
import { PaperPage, paperFloatingPanelClassNames } from '../../components/paper';
import { DSButton, DSGhostButton, DSSegmented, FigmaIcon, getSidebarToggleIconName } from '../../components/design-system';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import { useResponsiveRailState } from '../../hooks/useResponsiveRailState';
import { formatLogicalDate, isValidCalendarDate } from '../../utils/logicalDate';
import { toSafeFiniteNonNegative } from '../../utils/numberSanitize';
import { buildProgressHeatmapCells, buildStatisticsViewModel } from './statisticsMetrics';
import { getProjectTasksForStats } from '../../services/projectCollections';
import type {
  StatisticsViewModel,
  DistributionPoint,
  HeatmapCell,
  HabitMatrixCell,
  HabitMatrixRow,
  StatHeatWindow,
  StatBucket,
} from './statisticsMetrics';
import {
  getStatisticsCategory,
  STATISTICS_CATEGORIES,
  type StatisticsCategoryKey,
} from './statisticsPageModel';
import type { StatisticsDateRange } from './statisticsRange';
import {
  formatStatisticsRangeLabel,
  isCustomRangeDateDisabled,
  MAX_CUSTOM_RANGE_DAYS,
  resolveRangeDaysCount,
} from './statisticsRange';
import '../../styles/paper-prototype-shared.css';
import './stat-prototype.css';

import statsGlyph from '../../assets/decarding/stats.png';
import focusGlyph from '../../assets/decarding/focus.png';
import taskGlyph from '../../assets/decarding/task.png';
import projectGlyph from '../../assets/decarding/project.png';
import calendarGlyph from '../../assets/decarding/calendar.png';
import sleepGlyph from '../../assets/decarding/sleep.png';
import dietGlyph from '../../assets/decarding/diet.png';

const { RangePicker } = DatePicker;

type StatisticsSceneProps = {
  data: DBData;
  rangeType: StatisticsRangeType;
  dateRange: StatisticsDateRange;
  onRangeTypeChange: (rangeType: StatisticsRangeType) => void;
  onDateRangeChange: (dateRange: StatisticsDateRange) => void;
  onExport: () => void;
  exportLoading?: boolean;
  startOfWeek: 0 | 1;
  logicalToday?: string;
  initialCategoryKey?: StatisticsCategoryKey | null;
};

const datePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };

const RANGE_TABS: Array<{ key: StatisticsRangeType; label: string; icon: 'clock' | 'calendar-week-icon' | 'calendar' | 'trend-up' }> = [
  { key: 'today', label: '今日', icon: 'clock' },
  { key: 'week', label: '本周', icon: 'calendar-week-icon' },
  { key: 'month', label: '本月', icon: 'calendar' },
  { key: 'year', label: '本年', icon: 'trend-up' },
];

const RANGE_SHORT_NAMES: Record<StatisticsRangeType, { short: string; prev: string }> = {
  today: { short: '今日', prev: '昨日' },
  week: { short: '本周', prev: '上周' },
  month: { short: '本月', prev: '上月' },
  year: { short: '本年', prev: '去年' },
  custom: { short: '区间', prev: '上期' },
};

const HEAT_WINDOW_OPTIONS: Array<{ value: StatHeatWindow; label: string }> = [
  { value: '60', label: '近 60 天' },
  { value: 'half', label: '近半年' },
  { value: 'year', label: '近一年' },
];

// 环形/堆叠分段色板：经由 stat-prototype.css 的 --stat-pie-1..6 直接映射 paper.css 已定义的 --chart-c1..c6 多色系（浅/深 6 套主题自动切换）。
const PIE_TONES = [
  'var(--stat-pie-1)',
  'var(--stat-pie-2)',
  'var(--stat-pie-3)',
  'var(--stat-pie-4)',
  'var(--stat-pie-5)',
  'var(--stat-pie-6)',
];
// 环形图图例最多 5 行（再多会超出环形图高度，卡片底边裁掉半行）。
const PIE_MAX_LEGEND_ROWS = 5;
// 统计区窄版分界（容器宽度，单位 px）；须与 stat-prototype.css 里 `@container stat-stage` 的分界一致。
const STAT_NARROW_SHELL_WIDTH = 1100;

// 原型统一读数气泡：mouseenter / focus 显示，mouseleave / blur 隐藏（保留最后坐标淡出），切维度或区间时隐藏。
type StatTipAnchorRect = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
};

type StatTipState = {
  title: string;
  body: string;
  anchorRect: StatTipAnchorRect;
  left: number;
  top: number;
  placement: 'top' | 'bottom';
  visible: boolean;
} | null;

type StatTipHandlers = {
  onTip: (element: HTMLElement, title: string, body: string) => void;
  offTip: () => void;
};

const toSafeNonNegative = (value: unknown, fallback = 0): number =>
  toSafeFiniteNonNegative(value, fallback);

const formatHeatCellProgress = (cell: HeatmapCell): string => {
  const parts: string[] = [];
  const totalCount = toSafeNonNegative(cell.totalCount);
  const totalMinutes = toSafeNonNegative(cell.totalMinutes);
  const totalDays = toSafeNonNegative(cell.totalDays);
  if (totalCount > 0) parts.push(`+${totalCount} 次`);
  if (totalMinutes > 0) parts.push(`+${totalMinutes} 分钟`);
  if (totalDays > 0) parts.push(`+${totalDays} 天`);
  if (parts.length > 0) {
    return parts.join('、');
  }
  const recordCount = toSafeNonNegative(cell.recordCount);
  if (recordCount > 0) {
    return `${recordCount} 条推进`;
  }
  return `+${cell.value} 次`;
};

const formatDenseBarValue = (value: number, unit: string): string => {
  if (value <= 0) return '';
  if (unit === 'mL') {
    return value >= 1000 ? `${Number((value / 1000).toFixed(1))}L` : String(value);
  }
  if (unit === '分' || unit === '项') {
    return String(value);
  }
  return `${value}${unit}`;
};

const allocatePercentagesLargestRemainder = (values: number[]): number[] => {
  const safeValues = values.map((value) => toSafeNonNegative(value));
  const total = safeValues.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return safeValues.map(() => 0);

  const exact = safeValues.map((value) => (value / total) * 100);
  const floors = exact.map((pct) => Math.floor(pct));
  let remainderCount = Math.max(0, 100 - floors.reduce((sum, pct) => sum + pct, 0));

  const rankedIndices = exact
    .map((pct, index) => ({ index, remainder: pct - floors[index], value: safeValues[index] }))
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);

  for (let i = 0; i < rankedIndices.length && remainderCount > 0; i += 1) {
    floors[rankedIndices[i].index] += 1;
    remainderCount -= 1;
  }

  return floors;
};

const KpiUnit: React.FC<{ children: string }> = ({ children }) => <small>{children}</small>;

type KpiCellSpec = {
  label: string;
  value: React.ReactNode;
  note?: string;
};

const KpiStrip: React.FC<{ cells: KpiCellSpec[] }> = ({ cells }) => (
  <div className="stat-kpi-strip" aria-label="核心指标" data-testid="stat-kpi-strip">
    {cells.map((cell) => (
      <div className="stat-kpi-cell" key={cell.label}>
        <span>{cell.label}</span>
        <strong>{cell.value}</strong>
        {cell.note ? <em>{cell.note}</em> : <em />}
      </div>
    ))}
  </div>
);

const SectionHeading: React.FC<{ title: string; note?: React.ReactNode }> = ({ title, note }) => (
  <div className="wb-section-heading">
    <span>{title}</span>
    {note !== undefined ? <span>{note}</span> : null}
  </div>
);

const ChartSection: React.FC<{
  title: string;
  note?: React.ReactNode;
  wide?: boolean;
  children: React.ReactNode;
  headingRight?: React.ReactNode;
}> = ({ title, note, wide, children, headingRight }) => (
  <section className={`stat-chart-section${wide ? ' is-wide' : ''}`}>
    {headingRight ? (
      <div className="wb-section-heading">
        <span>{title}</span>
        <span>
          {headingRight}
          {note !== undefined && note !== null ? <span style={{ marginInlineStart: 8 }}>{note}</span> : null}
        </span>
      </div>
    ) : (
      <SectionHeading title={title} note={note} />
    )}
    {children}
  </section>
);

const EmptyChartSection: React.FC<{ title: string; message: string; note?: string; wide?: boolean }> = ({
  title,
  message,
  note = '暂无数据',
  wide,
}) => (
  <ChartSection title={title} note={note} wide={wide}>
    <div className="stat-empty-body">{message}</div>
  </ChartSection>
);

const BarChartSection: React.FC<{
  title: string;
  vals: number[];
  labels: string[];
  note: string;
  unit?: string;
  target?: number | null;
  targetLabel?: string;
  wide?: boolean;
  emptyMessage?: string;
  tip: StatTipHandlers;
}> = ({ title, vals, labels, note, unit = '', target = null, targetLabel, wide, emptyMessage, tip }) => {
  const safeVals = vals.map((value) => toSafeNonNegative(value));
  const safeTarget = target !== null && target !== undefined && Number.isFinite(target) && target > 0 ? target : null;

  if (!safeVals.length || safeVals.every((value) => value <= 0)) {
    return <EmptyChartSection title={title} message={emptyMessage ?? '暂无数据，记录后将自动统计'} note={note} wide={wide} />;
  }

  const maxVal = Math.max(...safeVals, safeTarget ?? 0, 1);
  const yMax = maxVal * 1.1;
  const targetRatio = safeTarget !== null ? Math.min(0.95, safeTarget / yMax) : null;
  const targetLinePx = targetRatio !== null ? Math.round(targetRatio * 102) : null;
  const highlightIdx = safeVals.reduce((best, value, idx, arr) => (value >= arr[best] ? idx : best), 0);
  const isDense = safeVals.length > 8;
  const isVeryDense = safeVals.length >= 20;
  const rightMeta = safeTarget !== null && targetLabel
    ? (
      <span>
        <span className="stat-target-badge">{targetLabel}</span>
        {note}
      </span>
    )
    : <span>{note}</span>;

  return (
    <ChartSection title={title} note={rightMeta} wide={wide}>
      <div className="stat-bars-wrap">
        <div
          className={`stat-bars${isDense ? ' stat-bars--dense' : ''}${isVeryDense ? ' stat-bars--very-dense' : ''}`}
          data-very-dense={isVeryDense ? 'true' : undefined}
          style={{ ['--cols' as string]: String(safeVals.length) }}
        >
          {targetLinePx !== null ? (
            <div className="stat-target-line" style={{ insetBlockEnd: `calc(25px + ${targetLinePx}px)` }} />
          ) : null}
          {safeVals.map((value, index) => {
            const label = labels[index] ?? '';
            let barPx = 0;
            if (value > 0) {
              const rawPx = Math.max(6, Math.round((value / yMax) * 102));
              if (safeTarget !== null && targetLinePx !== null) {
                barPx = value >= safeTarget
                  ? Math.max(rawPx, targetLinePx)
                  : (targetLinePx > 1 ? Math.min(rawPx, targetLinePx - 1) : 1);
              } else {
                barPx = rawPx;
              }
            }
            const isPeak = index === highlightIdx;
            const keepLabel = !isVeryDense
              || index === 0
              || index === safeVals.length - 1
              || ((index + 1) % 5 === 0 && index < safeVals.length - 2);
            const skipDenseLabel = isDense
              && !isVeryDense
              && index > 0
              && index < safeVals.length - 1
              && index % 2 === 1;
            const displayValue = isDense ? formatDenseBarValue(value, unit) : `${value}${unit}`;
            const tipBody = safeTarget !== null
              ? `数值：${value}${unit}（${value >= safeTarget ? '已达目标' : `距目标差 ${(safeTarget - value).toFixed(unit === 'h' ? 1 : 0)}${unit}`}）`
              : `数值：${value}${unit}`;
            return (
              <div
                className={`stat-bar-col${isPeak ? ' is-peak' : ''}${keepLabel ? ' is-label-keep' : ''}${skipDenseLabel ? ' is-dense-label-skip' : ''}`}
                key={`${title}-${label}-${index}`}
                tabIndex={0}
                aria-label={`${title} ${label} ${value}${unit}`}
                onMouseEnter={(event) => tip.onTip(event.currentTarget, `${title} · ${label}`, tipBody)}
                onFocus={(event) => tip.onTip(event.currentTarget, `${title} · ${label}`, tipBody)}
                onMouseLeave={tip.offTip}
                onBlur={tip.offTip}
              >
                <div className="stat-bar-track">
                  {displayValue ? <span className="stat-bar-val">{displayValue}</span> : null}
                  <div
                    className={`stat-bar-fill${isPeak ? '' : ' is-muted'}${value <= 0 ? ' is-zero' : ''}`}
                    style={{ blockSize: barPx } as React.CSSProperties}
                  />
                </div>
                <span className="stat-bar-label">{label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </ChartSection>
  );
};

const RankChartSection: React.FC<{
  title: string;
  rows: Array<{ name: string; value: number; suffix?: string }>;
  note: string;
  max?: number;
  emptyMessage?: string;
  tip: StatTipHandlers;
}> = ({ title, rows, note, max, emptyMessage, tip }) => {
  if (!rows.length) {
    return <EmptyChartSection title={title} message={emptyMessage ?? '暂无数据，记录后将自动统计'} note={note} />;
  }

  const safeRows = rows.map((row) => ({ ...row, value: toSafeNonNegative(row.value) }));
  const allPercent = safeRows.every((row) => (row.suffix ?? '%') === '%');
  const safeMax = max !== undefined && Number.isFinite(max) && max > 0 ? max : undefined;
  const maxVal = safeMax ?? (allPercent ? 100 : Math.max(...safeRows.map((row) => row.value), 1));

  return (
    <ChartSection title={title} note={note}>
      <div className="stat-rank-list">
        {safeRows.map((row, index) => {
          const rawPct = row.value <= 0 ? 0 : Math.min(100, Math.round((row.value / maxVal) * 100));
          const barWidthPct = row.value <= 0 ? 0 : Math.max(4, rawPct);
          const suffix = row.suffix ?? '%';
          const tipBody = `${title}：${row.value}${suffix}（占比基准 ${rawPct}%）`;
          return (
            <div
              className="stat-rank-row"
              key={`${title}-${row.name}-${index}`}
              tabIndex={0}
              aria-label={`${row.name} ${row.value}${suffix}`}
              onMouseEnter={(event) => tip.onTip(event.currentTarget, row.name, tipBody)}
              onFocus={(event) => tip.onTip(event.currentTarget, row.name, tipBody)}
              onMouseLeave={tip.offTip}
              onBlur={tip.offTip}
            >
              <span>{row.name}</span>
              <span>{row.value}{suffix}</span>
              <div className="stat-rank-row__bar"><span style={{ width: `${barWidthPct}%` }} /></div>
            </div>
          );
        })}
      </div>
    </ChartSection>
  );
};

const PieChartSection: React.FC<{
  title: string;
  data: DistributionPoint[];
  totalNote: string;
  tip: StatTipHandlers;
}> = ({ title, data, totalNote, tip }) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const legendScrollbar = useTransientScrollbar();
  const rows = useMemo(() => {
    const positiveByName = new Map<string, number>();
    data.forEach((item) => {
      if (!Number.isFinite(item.value) || item.value <= 0) return;
      positiveByName.set(item.name, (positiveByName.get(item.name) ?? 0) + item.value);
    });
    const positiveData = Array.from(positiveByName.entries()).map(([name, value]) => ({ name, value }));
    const total = positiveData.reduce((sum, item) => sum + item.value, 0);
    if (total <= 0) return [];
    // 图例最多 5 行：前 4 项单列，其余合并；若前 4 项已含「其他」，合并项改称「其余项」避免重名。
    const head = positiveData.length > PIE_MAX_LEGEND_ROWS ? positiveData.slice(0, PIE_MAX_LEGEND_ROWS - 1) : positiveData;
    const tail = positiveData.length > PIE_MAX_LEGEND_ROWS ? positiveData.slice(PIE_MAX_LEGEND_ROWS - 1) : [];
    const merged: DistributionPoint[] = head.map((item) => ({ name: item.name, value: item.value }));
    if (tail.length === 1) {
      merged.push({ name: tail[0].name, value: tail[0].value });
    } else if (tail.length > 1) {
      const headNames = new Set(head.map((item) => item.name));
      const overflowLabel = !headNames.has('其他')
        ? '其他'
        : !headNames.has('其余项')
          ? '其余项'
          : '其他（合并）';
      merged.push({ name: overflowLabel, value: tail.reduce((sum, item) => sum + item.value, 0) });
    }
    const pcts = allocatePercentagesLargestRemainder(merged.map((item) => item.value));
    return merged.map((item, index) => ({
      name: item.name,
      exactPct: (item.value / total) * 100,
      pct: pcts[index] ?? 0,
    }));
  }, [data]);

  if (!rows.length) {
    return <EmptyChartSection title={title} message="暂无分布数据" note={totalNote} />;
  }

  const active = rows[Math.min(activeIndex, rows.length - 1)] ?? rows[0];
  const slices = rows.map((row, index) => {
    const start = rows.slice(0, index).reduce((sum, item) => sum + item.exactPct, 0);
    const end = index === rows.length - 1 ? 100 : Math.min(100, start + row.exactPct);
    return `${PIE_TONES[index % PIE_TONES.length]} ${start.toFixed(4)}% ${end.toFixed(4)}%`;
  }).join(', ');

  return (
    <ChartSection title={title} note={totalNote}>
      <div className="stat-pie-wrap">
        <div
          className="stat-pie"
          role="img"
          aria-label={`${title}：${rows.map((row) => `${row.name} ${row.pct}%`).join('，')}`}
          style={{ background: `conic-gradient(${slices})` }}
        >
          <div className="stat-pie__hole" data-pie-hole>
            <span>{active.pct}%</span>
            <small>{active.name}</small>
          </div>
        </div>
        <dl
          className={`stat-pie-legend ${legendScrollbar.scrollbarClassName}`}
          data-testid="statistics-legend-scroll"
          onScroll={(event) => {
            legendScrollbar.handleScroll(event);
            tip.offTip();
          }}
        >
          {rows.map((row, index) => (
            <div
              className="stat-pie-legend-row"
              key={`${title}-${row.name}-${index}`}
              tabIndex={0}
              aria-label={`${row.name} 占比 ${row.pct}%`}
              onMouseEnter={(event) => {
                setActiveIndex(index);
                tip.onTip(event.currentTarget, row.name, `占 ${row.pct}%（${totalNote}）`);
              }}
              onFocus={(event) => {
                setActiveIndex(index);
                tip.onTip(event.currentTarget, row.name, `占 ${row.pct}%（${totalNote}）`);
              }}
              onMouseLeave={() => {
                setActiveIndex(0);
                tip.offTip();
              }}
              onBlur={() => {
                setActiveIndex(0);
                tip.offTip();
              }}
            >
              <dt>
                <span className="status-dot" style={{ background: PIE_TONES[index % PIE_TONES.length] }} />
                <span className="stat-pie-legend-label">{row.name}</span>
              </dt>
              <dd>{row.pct}%</dd>
            </div>
          ))}
        </dl>
      </div>
    </ChartSection>
  );
};

const QuadrantSection: React.FC<{ title: string; cells: Array<{ name: string; value: number }>; totalNote: string }> = ({
  title,
  cells,
  totalNote,
}) => {
  if (!cells.length) {
    return <EmptyChartSection title={title} message="暂无数据，记录后将自动统计" note={totalNote} />;
  }

  return (
    <ChartSection title={title} note={totalNote}>
      <div className="stat-quadrant-grid">
        {cells.map((cell) => (
          <div className="stat-quadrant-cell" key={`${title}-${cell.name}`}>
            <strong>{toSafeNonNegative(cell.value)}</strong>
            <span>{cell.name}</span>
          </div>
        ))}
      </div>
    </ChartSection>
  );
};

const HABIT_MATRIX_STATUS_LABELS: Record<HabitMatrixCell['status'], string> = {
  done: '已完成打卡',
  missed: '未打卡',
  not_due: '休息日（无需打卡）',
};

const HabitMatrixSection: React.FC<{
  title: string;
  rows: HabitMatrixRow[];
  note: string;
  wide?: boolean;
  tip: StatTipHandlers;
}> = ({
  title,
  rows,
  note,
  wide,
  tip,
}) => {
  if (!rows.length) {
    return <EmptyChartSection title={title} message="暂无习惯，添加习惯后将自动统计" note={note} wide={wide} />;
  }

  return (
    <ChartSection title={title} note={note} wide={wide}>
      <div className="stat-habit-block">
        {rows.map((row) => {
          const cells: HabitMatrixCell[] = row.cells?.length
            ? row.cells
            : row.week.map((done, idx) => ({ date: `第 ${idx + 1} 天`, status: done ? 'done' : 'missed' }));
          return (
            <div className="stat-habit-row" key={row.id}>
              <span>{row.name}</span>
              {cells.map((cell, idx) => {
                const statusLabel = HABIT_MATRIX_STATUS_LABELS[cell.status];
                const stateClass = cell.status === 'done'
                  ? ' is-on'
                  : cell.status === 'not_due'
                    ? ' is-rest'
                    : ' is-missed';
                return (
                  <button
                    type="button"
                    className={`stat-habit-cell${stateClass}`}
                    data-status={cell.status}
                    key={`${row.id}-${cell.date}-${idx}`}
                    aria-label={`${row.name} ${cell.date} ${statusLabel}`}
                    aria-pressed={cell.status === 'done'}
                    onMouseEnter={(event) => tip.onTip(event.currentTarget, `${row.name} · ${cell.date}`, statusLabel)}
                    onFocus={(event) => tip.onTip(event.currentTarget, `${row.name} · ${cell.date}`, statusLabel)}
                    onMouseLeave={tip.offTip}
                    onBlur={tip.offTip}
                  />
                );
              })}
            </div>
          );
        })}
        <div className="stat-habit-legend"><span>6 天前</span><span>今天</span></div>
      </div>
    </ChartSection>
  );
};

const MiniListSection: React.FC<{
  title: string;
  rows: Array<{ id?: string; name: string; meta: string }>;
  note: string;
  wide?: boolean;
}> = ({ title, rows, note, wide }) => {
  if (!rows.length) {
    return <EmptyChartSection title={title} message="暂无数据，记录后将自动统计" note={note} wide={wide} />;
  }

  return (
    <ChartSection title={title} note={note} wide={wide}>
      <div className="stat-mini-list">
        {rows.map((row, index) => (
          <div className="stat-mini-row" key={row.id ?? `${title}-${row.name}-${index}`}>
            <strong>{row.name}</strong>
            <span>{row.meta}</span>
          </div>
        ))}
      </div>
    </ChartSection>
  );
};

const ProgressListSection: React.FC<{
  title: string;
  rows: Array<{ id: string; name: string; percent: number; meta: string }>;
  note: string;
}> = ({ title, rows, note }) => {
  if (!rows.length) {
    return <EmptyChartSection title={title} message="暂无进度项目，新建项目后将自动统计" note={note} wide />;
  }

  return (
    <ChartSection title={title} note={note} wide>
      <div className="stat-progress-list">
        {rows.map((row) => (
          <div className="stat-progress-row" key={row.id}>
            <div className="stat-progress-row__top"><strong>{row.name}</strong><span>{row.meta}</span></div>
            <div className="tm-progress-meter" style={{ width: '100%', height: 6, borderRadius: 4 }}>
              <span style={{ width: `${Math.min(100, toSafeNonNegative(row.percent))}%`, borderRadius: 4 }} />
            </div>
          </div>
        ))}
      </div>
    </ChartSection>
  );
};

const HourStripSection: React.FC<{
  title: string;
  slots: Array<{ label: string; minutes: number }>;
  note: string;
  wide?: boolean;
  emptyMessage?: string;
  tip: StatTipHandlers;
}> = ({ title, slots, note, wide, emptyMessage, tip }) => {
  const safeSlots = slots.map((slot) => ({ ...slot, minutes: toSafeNonNegative(slot.minutes) }));
  const activeSlots = safeSlots.filter((slot) => slot.minutes > 0);
  if (!activeSlots.length) {
    return <EmptyChartSection title={title} message={emptyMessage ?? '暂无专注记录，记录后将自动统计'} note={note} wide={wide} />;
  }

  const maxMinutes = Math.max(...safeSlots.map((slot) => slot.minutes), 1);

  return (
    <ChartSection title={title} note={note} wide={wide}>
      <div className="stat-hour-strip">
        {safeSlots.map((slot) => (
          <div
            className="stat-hour-cell"
            key={`${title}-${slot.label}`}
            tabIndex={0}
            aria-label={`时段 ${slot.label} 累计专注 ${slot.minutes} 分钟`}
            onMouseEnter={(event) => tip.onTip(event.currentTarget, `时段 ${slot.label}`, `累计专注 ${slot.minutes} 分钟`)}
            onFocus={(event) => tip.onTip(event.currentTarget, `时段 ${slot.label}`, `累计专注 ${slot.minutes} 分钟`)}
            onMouseLeave={tip.offTip}
            onBlur={tip.offTip}
          >
            <span>{slot.label}</span>
            <div className="stat-hour-bar">
              <span style={{ height: slot.minutes <= 0 ? '0%' : `${Math.max(8, Math.round((slot.minutes / maxMinutes) * 100))}%` }} />
            </div>
            <strong>{slot.minutes}</strong>
          </div>
        ))}
      </div>
    </ChartSection>
  );
};

const StackSection: React.FC<{
  title: string;
  rows: Array<{ name: string; value: number }>;
  note: string;
  wide?: boolean;
  tip: StatTipHandlers;
}> = ({ title, rows, note, wide, tip }) => {
  const activeRows = rows
    .map((row) => ({ ...row, value: toSafeNonNegative(row.value) }))
    .filter((row) => row.value > 0);
  if (!activeRows.length) {
    return <EmptyChartSection title={title} message="暂无数据，记录后将自动统计" note={note} wide={wide} />;
  }

  return (
    <ChartSection title={title} note={note} wide={wide}>
      <div className="stat-stack">
        {activeRows.map((row, index) => (
          <span
            key={`${title}-${row.name}`}
            style={{ flex: `${row.value} 1 0`, background: PIE_TONES[index % PIE_TONES.length] }}
            tabIndex={0}
            aria-label={`${row.name} ${row.value}%`}
            onMouseEnter={(event) => tip.onTip(event.currentTarget, row.name, `${title}占比 ${row.value}%`)}
            onFocus={(event) => tip.onTip(event.currentTarget, row.name, `${title}占比 ${row.value}%`)}
            onMouseLeave={tip.offTip}
            onBlur={tip.offTip}
          />
        ))}
      </div>
      <div className="stat-stack-legend">
        {activeRows.map((row, index) => (
          <span key={`${title}-legend-${row.name}`}>
            <i style={{ background: PIE_TONES[index % PIE_TONES.length] }} />
            {row.name} {row.value}%
          </span>
        ))}
      </div>
    </ChartSection>
  );
};

const HEAT_LEGEND_SWATCHES = [
  'color-mix(in oklab, var(--lm-paper-line) 55%, var(--lm-paper-surface))',
  'color-mix(in oklab, var(--lm-paper-accent) 24%, var(--lm-paper-surface))',
  'color-mix(in oklab, var(--lm-paper-accent) 48%, var(--lm-paper-surface))',
  'color-mix(in oklab, var(--lm-paper-accent) 74%, var(--lm-paper-surface))',
  'var(--lm-paper-accent)',
];

const HeatmapPrototypeSection: React.FC<{
  title: string;
  cells: HeatmapCell[];
  note: string;
  window: StatHeatWindow;
  onWindowChange: (value: StatHeatWindow) => void;
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
  tip: StatTipHandlers;
}> = ({ title, cells, note, window: heatWindow, onWindowChange, selectedDate, onSelectDate, tip }) => {
  const [hoverDate, setHoverDate] = useState<string | null>(null);

  const selectedIdx = useMemo(() => {
    if (!cells.length) return 0;
    if (selectedDate) {
      const matched = cells.findIndex((cell) => cell.date === selectedDate);
      if (matched >= 0) return matched;
    }
    return Math.max(0, cells.length - 1);
  }, [cells, selectedDate]);

  const hoverIdx = useMemo(() => {
    if (!hoverDate) return null;
    const matched = cells.findIndex((cell) => cell.date === hoverDate);
    return matched >= 0 ? matched : null;
  }, [cells, hoverDate]);

  useEffect(() => {
    if (hoverDate && !cells.some((cell) => cell.date === hoverDate)) {
      setHoverDate(null);
    }
  }, [cells, hoverDate]);

  const activeCell = cells[hoverIdx ?? selectedIdx] ?? cells[cells.length - 1] ?? null;

  if (!cells.length) {
    return (
      <ChartSection title={title} note={note} wide>
        <div className="stat-empty-body">暂无推进记录，在「项目陪跑」推进一次后将自动统计</div>
      </ChartSection>
    );
  }

  return (
    <ChartSection
      title={title}
      note={note}
      wide
      headingRight={(
        <DSSegmented
          size="sm"
          shape="rounded"
          options={HEAT_WINDOW_OPTIONS}
          value={heatWindow}
          onChange={(value) => onWindowChange(value as StatHeatWindow)}
          aria-label="热力图时间窗口"
          data-testid="stat-heat-window"
        />
      )}
    >
      <div className="stat-heat-readout" data-testid="stat-heat-readout">
        <span>
          已选 <strong>{activeCell?.label ?? ''}</strong> · {activeCell?.projects || '当天未记录推进'}
        </span>
        <span className="stat-heat-readout__tag">
          {activeCell && activeCell.value > 0 ? `当日推进 ${formatHeatCellProgress(activeCell)}` : '当日无推进记录'}
        </span>
      </div>
      <div className="stat-heatmap-grid" data-testid="stat-heatmap-grid">
        {cells.map((cell, idx) => (
          <button
            type="button"
            className={`stat-heat-cell${idx === selectedIdx ? ' is-selected' : ''}`}
            key={cell.date}
            data-heat-idx={idx}
            data-lvl={cell.level}
            aria-label={cell.value > 0
              ? `${cell.label ?? cell.date} 推进 ${formatHeatCellProgress(cell)}`
              : `${cell.label ?? cell.date} 当日无推进记录`}
            aria-pressed={idx === selectedIdx}
            onMouseEnter={(event) => {
              setHoverDate(cell.date);
              tip.onTip(event.currentTarget, cell.label ?? cell.date, cell.projects || '当天未记录推进');
            }}
            onMouseLeave={() => {
              setHoverDate(null);
              tip.offTip();
            }}
            onFocus={(event) => {
              setHoverDate(cell.date);
              tip.onTip(event.currentTarget, cell.label ?? cell.date, cell.projects || '当天未记录推进');
            }}
            onBlur={() => {
              setHoverDate(null);
              tip.offTip();
            }}
            onClick={() => onSelectDate(cell.date)}
          />
        ))}
      </div>
      <div className="stat-heat-footer" data-testid="stat-heat-footer">
        <span>{cells[0]?.label ?? ''}</span>
        <span>{cells[Math.floor(cells.length / 2)]?.label ?? ''}</span>
        <span className="stat-heat-scale">
          少
          {HEAT_LEGEND_SWATCHES.map((bg, i) => (
            <i key={i} style={{ background: bg }} />
          ))}
          多 · 今天 {cells[cells.length - 1]?.label ?? ''}
        </span>
      </div>
    </ChartSection>
  );
};

const HeatmapLongSection: React.FC<{
  title: string;
  cells: HeatmapCell[];
  note: string;
  window: StatHeatWindow;
  onWindowChange: (value: StatHeatWindow) => void;
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
  tip: StatTipHandlers;
}> = ({ title, cells, note, window: heatWindow, onWindowChange, selectedDate, onSelectDate, tip }) => {
  const scrollbar = useTransientScrollbar();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [hoverDate, setHoverDate] = useState<string | null>(null);

  const selectedIdx = useMemo(() => {
    if (!cells.length) return 0;
    if (selectedDate) {
      const matched = cells.findIndex((cell) => cell.date === selectedDate);
      if (matched >= 0) return matched;
    }
    return Math.max(0, cells.length - 1);
  }, [cells, selectedDate]);

  const hoverIdx = useMemo(() => {
    if (!hoverDate) return null;
    const matched = cells.findIndex((cell) => cell.date === hoverDate);
    return matched >= 0 ? matched : null;
  }, [cells, hoverDate]);

  useEffect(() => {
    if (hoverDate && !cells.some((cell) => cell.date === hoverDate)) {
      setHoverDate(null);
    }
  }, [cells, hoverDate]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
  }, [heatWindow, cells.length]);

  const activeCell = cells[hoverIdx ?? selectedIdx] ?? cells[cells.length - 1] ?? null;

  return (
    <ChartSection
      title={title}
      note={note}
      wide
      headingRight={(
        <DSSegmented
          size="sm"
          shape="rounded"
          options={HEAT_WINDOW_OPTIONS}
          value={heatWindow}
          onChange={(value) => onWindowChange(value as StatHeatWindow)}
          aria-label="热力图时间窗口"
          data-testid="stat-heat-window"
        />
      )}
    >
      <div className="stat-heat-readout" data-testid="stat-heat-readout">
        <span>
          已选 <strong>{activeCell?.label ?? ''}</strong> · {activeCell?.projects || '当天未记录推进'}
        </span>
        <span className="stat-heat-readout__tag">
          {activeCell && activeCell.value > 0 ? `当日推进 ${formatHeatCellProgress(activeCell)}` : '当日无推进记录'}
        </span>
      </div>
      <div
        ref={scrollContainerRef}
        className={`statistics-heatmap-scroll ${scrollbar.scrollbarClassName}`}
        data-testid="statistics-heatmap-scroll"
        onScroll={(event) => {
          scrollbar.handleScroll(event);
          tip.offTip();
        }}
      >
        <div className="stat-heatmap-grid--long" data-testid="stat-heatmap-grid--long">
          {cells.map((cell, idx) => (
            <button
              type="button"
              key={cell.date}
              className={`stat-heat-cell-long${idx === selectedIdx ? ' is-selected' : ''}`}
              data-level={cell.level}
              aria-label={cell.value > 0
                ? `${cell.label ?? cell.date} 推进 ${formatHeatCellProgress(cell)}`
                : `${cell.label ?? cell.date} 当日无推进记录`}
              aria-pressed={idx === selectedIdx}
              onMouseEnter={(event) => {
                setHoverDate(cell.date);
                tip.onTip(event.currentTarget, cell.label ?? cell.date, cell.projects || '当天未记录推进');
              }}
              onMouseLeave={() => {
                setHoverDate(null);
                tip.offTip();
              }}
              onFocus={(event) => {
                setHoverDate(cell.date);
                tip.onTip(event.currentTarget, cell.label ?? cell.date, cell.projects || '当天未记录推进');
              }}
              onBlur={() => {
                setHoverDate(null);
                tip.offTip();
              }}
              onClick={() => onSelectDate(cell.date)}
            />
          ))}
        </div>
      </div>
      <div className="stat-heat-footer" data-testid="stat-heat-footer">
        <span>{cells[0]?.label ?? ''}</span>
        <span>{cells[Math.floor(cells.length / 2)]?.label ?? ''}</span>
        <span className="stat-heat-scale">
          少
          {HEAT_LEGEND_SWATCHES.map((bg, i) => (
            <i key={i} style={{ background: bg }} />
          ))}
          多 · 今天 {cells[cells.length - 1]?.label ?? ''}
        </span>
      </div>
    </ChartSection>
  );
};

const buildDimensionCharts = (
  categoryKey: StatisticsCategoryKey,
  model: StatisticsViewModel,
  tip: StatTipHandlers,
  heatWindow: StatHeatWindow,
  onHeatWindowChange: (value: StatHeatWindow) => void,
  selectedHeatDate: string | null,
  onSelectHeatDate: (date: string) => void,
): React.ReactNode[] => {
  const buckets = model.buckets;
  const bucketLabels = buckets.map((bucket: StatBucket) => bucket.label);
  const dayBucketLabels = model.dayBuckets.map((bucket) => bucket.label);
  const isWideTrend = model.rangeType === 'year' || (model.rangeType === 'custom' && buckets.length > 7);

  switch (categoryKey) {
    case 'focus': {
      const unallocatedFocus = toSafeNonNegative(model.focusUnallocatedMinutes);
      const unallocatedEmptyMessage = unallocatedFocus > 0
        ? `共 ${unallocatedFocus} 分钟专注未记录开始时间，暂无法按时段展示`
        : undefined;
      const hourRows = model.focusHourDistribution
        .filter((slot) => Number.isFinite(slot.minutes) && slot.minutes > 0)
        .sort((a, b) => b.minutes - a.minutes)
        .map((slot) => ({ name: slot.label, value: toSafeNonNegative(slot.minutes), suffix: ' 分' }));
      const peakFocusBucket = Math.max(0, ...model.focusBucketSeries.map((v) => toSafeNonNegative(v)));
      const peakFocusHour = Math.max(0, ...model.focusHourDistribution.map((slot) => toSafeNonNegative(slot.minutes)));
      return [
        <BarChartSection
          key="focus-trend"
          title={`${RANGE_SHORT_NAMES[model.rangeType].short}专注时长（分钟）`}
          vals={model.focusBucketSeries}
          labels={bucketLabels}
          note={model.rangeType === 'today' && unallocatedFocus > 0
            ? `峰值 ${peakFocusBucket} 分（含 ${unallocatedFocus} 分未记开始时间）`
            : `峰值 ${peakFocusBucket} 分`}
          unit="分"
          wide={isWideTrend}
          emptyMessage={model.rangeType === 'today' ? unallocatedEmptyMessage : undefined}
          tip={tip}
        />,
        <RankChartSection
          key="hour-rank"
          title="时段效率排行"
          rows={hourRows}
          note={unallocatedFocus > 0 ? `按累计分钟（含 ${unallocatedFocus} 分未记开始时间）` : '按累计分钟'}
          emptyMessage={unallocatedEmptyMessage}
          tip={tip}
        />,
        <RankChartSection
          key="task-rank"
          title="专注任务排行"
          rows={model.focusTaskRanking.map((row) => ({ name: row.name, value: toSafeNonNegative(row.minutes), suffix: ' 分' }))}
          note="按累计分钟"
          tip={tip}
        />,
        <HourStripSection
          key="hour-strip"
          title="24 小时专注分布（分钟）"
          slots={model.focusHourDistribution}
          note={unallocatedFocus > 0
            ? `峰值 ${peakFocusHour} 分（含 ${unallocatedFocus} 分未记开始时间）`
            : `峰值 ${peakFocusHour} 分`}
          wide={isWideTrend}
          emptyMessage={unallocatedEmptyMessage}
          tip={tip}
        />,
      ];
    }
    case 'tasks': {
      const taskCompleted = toSafeNonNegative(model.taskSummary.completed);
      const taskSkipped = toSafeNonNegative(model.taskSummary.skipped);
      const taskActiveTotal = toSafeNonNegative(
        model.taskSummary.activeTotal ?? Math.max(0, toSafeNonNegative(model.taskSummary.total) - taskSkipped),
      );
      const taskActiveNote = taskSkipped > 0
        ? `共 ${taskActiveTotal} 项（已排除 ${taskSkipped} 次跳过）`
        : `共 ${taskActiveTotal} 项`;
      const taskTrend = (
        <BarChartSection
          key="task-trend"
          title={`${RANGE_SHORT_NAMES[model.rangeType].short}任务完成数`}
          vals={model.taskBucketCompleted}
          labels={dayBucketLabels}
          note={`共 ${taskCompleted} 项`}
          unit="项"
          wide={isWideTrend}
          tip={tip}
        />
      );
      const quadrant = <QuadrantSection key="quadrant" title="四象限分布" cells={model.taskQuadrants} totalNote={taskActiveNote} />;
      const overdue = (
        <MiniListSection
          key="overdue"
          title="逾期与临期任务"
          rows={model.taskOverdueItems.map((item) => ({ name: item.title, meta: item.meta }))}
          note={`${toSafeNonNegative(model.taskOverdueCount)} 项逾期`}
          wide={isWideTrend}
        />
      );
      const taskTypePie = <PieChartSection key="task-type" title="任务类型占比" data={model.taskTypePie} totalNote={taskActiveNote} tip={tip} />;
      return isWideTrend
        ? [taskTrend, quadrant, taskTypePie, overdue]
        : [taskTrend, quadrant, overdue, taskTypePie];
    }
    case 'progress':
      return [
        <ProgressListSection
          key="progress-overview"
          title="项目推进总览"
          rows={model.progressProjects.map((project) => ({ id: project.id, name: project.title, percent: project.percent, meta: project.progressText }))}
          note={`共 ${model.progressTotalCount} 个项目`}
        />,
        heatWindow === '60' ? (
          <HeatmapPrototypeSection
            key="heatmap"
            title="近 60 天项目推进热力分布"
            cells={model.heatmapCells}
            note={`连续保持 ${model.heatRecentStreakDays} 天`}
            window={heatWindow}
            onWindowChange={onHeatWindowChange}
            selectedDate={selectedHeatDate}
            onSelectDate={onSelectHeatDate}
            tip={tip}
          />
        ) : (
          <HeatmapLongSection
            key="heatmap-long"
            title="项目推进热力分布（长视图）"
            cells={model.heatmapCells}
            note={HEAT_WINDOW_OPTIONS.find((option) => option.value === heatWindow)?.label ?? ''}
            window={heatWindow}
            onWindowChange={onHeatWindowChange}
            selectedDate={selectedHeatDate}
            onSelectDate={onSelectHeatDate}
            tip={tip}
          />
        ),
        <MiniListSection
          key="recent-progress"
          title="最近推进记录"
          rows={model.recentProgressRecords.map((record) => ({
            id: record.id,
            name: `${record.date.slice(5).replace('-', '.')} ${record.title}`,
            meta: record.deltaText,
          }))}
          note="最近 5 条"
          wide
        />,
      ];
    case 'habits': {
      const habitRank = (
        <RankChartSection
          key="habit-rank"
          title="习惯完成率"
          rows={model.habitRanking.map((row) => ({ name: row.name, value: toSafeNonNegative(row.percent) }))}
          note={RANGE_SHORT_NAMES[model.rangeType].short}
          tip={tip}
        />
      );
      const habitMatrix = (
        <HabitMatrixSection
          key="habit-matrix"
          title="最近 7 天打卡矩阵"
          rows={model.habitMatrix}
          note="最近 7 天"
          wide={isWideTrend}
          tip={tip}
        />
      );
      const habitStreak = (
        <MiniListSection
          key="habit-streak"
          title="区间连续记录"
          rows={model.habitStats.perHabit
            .filter((row) => Number.isFinite(row.longestStreak) && row.longestStreak > 0)
            .sort((a, b) => b.longestStreak - a.longestStreak)
            .slice(0, 5)
            .map((row) => {
              const rangeStreak = toSafeNonNegative(row.longestStreak);
              const curStreak = toSafeNonNegative(row.currentStreak);
              return {
                id: row.habitId,
                name: row.title,
                meta: curStreak > rangeStreak
                  ? `区间 ${rangeStreak} 天 · 当前 ${curStreak} 天`
                  : `连续 ${rangeStreak} 天`,
              };
            })}
          note={`${RANGE_SHORT_NAMES[model.rangeType].short}最长 ${toSafeNonNegative(model.habitStats.longestStreak)} 天`}
        />
      );
      const habitTrend = (
        <BarChartSection
          key="habit-trend"
          title={`${RANGE_SHORT_NAMES[model.rangeType].short}习惯完成率（%）`}
          vals={model.habitBucketSeries}
          labels={dayBucketLabels}
          note={`${RANGE_SHORT_NAMES[model.rangeType].short} ${toSafeNonNegative(model.habitStats.checkinCount)} 次打卡`}
          unit="%"
          wide={isWideTrend}
          tip={tip}
        />
      );
      return isWideTrend
        ? [habitTrend, habitRank, habitStreak, habitMatrix]
        : [habitRank, habitMatrix, habitStreak, habitTrend];
    }
    case 'sleep': {
      const bedTotal = model.sleepBedDistribution.reduce((sum, row) => sum + toSafeNonNegative(row.value), 0);
      const bedPcts = bedTotal > 0
        ? allocatePercentagesLargestRemainder(model.sleepBedDistribution.map((row) => row.value))
        : [];
      const bedRows = bedTotal > 0
        ? model.sleepBedDistribution.map((row, idx) => ({ name: row.label, value: bedPcts[idx] ?? 0 }))
        : [];
      const positiveQuality = model.sleepQualityDistribution.filter((row) => Number.isFinite(row.value) && row.value > 0);
      const qualityTotal = positiveQuality.reduce((sum, row) => sum + row.value, 0);
      const qualityPcts = qualityTotal > 0
        ? allocatePercentagesLargestRemainder(positiveQuality.map((row) => row.value))
        : [];
      const qualityRows = qualityTotal > 0
        ? positiveQuality.map((row, idx) => ({ name: row.name, value: qualityPcts[idx] ?? 0 }))
        : [];
      const rawSleepQuality = model.sleepMetrics.find((metric) => metric.id === 'sleep-quality')?.value;
      const safeSleepQuality = rawSleepQuality && Number.isFinite(Number(rawSleepQuality)) ? rawSleepQuality : '0.0';
      return [
        <BarChartSection
          key="sleep-trend"
          title={`${RANGE_SHORT_NAMES[model.rangeType].short}睡眠时长（小时）`}
          vals={model.sleepBucketSeries}
          labels={dayBucketLabels}
          note={`平均 ${(toSafeNonNegative(model.sleepAvgDurationMinutes) / 60).toFixed(1)}h`}
          unit="h"
          // 作息达标口径（净睡眠 ≥ 7h）作为真实目标线，对应原型的「目标 7.5h」虚线。
          target={7}
          targetLabel="目标 7h"
          wide={isWideTrend}
          tip={tip}
        />,
        <RankChartSection key="bed-rank" title="入睡时间分布" rows={bedRows} note={RANGE_SHORT_NAMES[model.rangeType].short} tip={tip} />,
        <MiniListSection
          key="sleep-tags"
          title="睡前标签频次"
          rows={model.sleepTagFrequency.map((row) => ({ name: row.name, meta: `记录 ${toSafeNonNegative(row.count)} 晚` }))}
          note={`共 ${toSafeNonNegative(model.sleepRecordedNights)} 晚`}
        />,
        <StackSection key="sleep-quality" title="睡眠质量分布" rows={qualityRows} note={`平均 ${safeSleepQuality}`} wide={isWideTrend} tip={tip} />,
      ];
    }
    case 'diet': {
      const mealTotal = model.mealCountDistribution.reduce((sum, row) => sum + toSafeNonNegative(row.count), 0);
      const mealPcts = mealTotal > 0
        ? allocatePercentagesLargestRemainder(model.mealCountDistribution.map((row) => row.count))
        : [];
      const mealRows = mealTotal > 0
        ? model.mealCountDistribution.map((row, idx) => ({ name: row.name, value: mealPcts[idx] ?? 0 }))
        : [];
      const safeWaterGoal = toSafeNonNegative(model.waterGoal, 2000) || 2000;
      const safeTotalWaterMl = toSafeNonNegative(model.waterGoalStats.totalMl);
      const safeAvgWaterPerDay = toSafeNonNegative(model.avgWaterPerDay);
      return [
        <BarChartSection
          key="water-trend"
          title={`${RANGE_SHORT_NAMES[model.rangeType].short}饮水分布（mL）`}
          vals={model.waterBucketSeries}
          labels={bucketLabels}
          note={model.rangeType === 'today'
            ? `今日累计 ${safeTotalWaterMl} / ${safeWaterGoal} mL`
            : `平均 ${safeAvgWaterPerDay} mL（达标线按当前目标展示，历史达标按当日记录目标计算）`}
          unit="mL"
          // 今日视图柱子为 2 小时分段水量，不叠加全天达标线；其余区间柱子为日均水量，叠加真实日饮水目标线。
          target={model.rangeType === 'today' ? null : safeWaterGoal}
          targetLabel={model.rangeType === 'today' ? undefined : `达标线 ${safeWaterGoal} mL`}
          wide={isWideTrend}
          tip={tip}
        />,
        <RankChartSection key="meal-rank" title="餐次记录分布" rows={mealRows} note={RANGE_SHORT_NAMES[model.rangeType].short} tip={tip} />,
        <MiniListSection
          key="favorites"
          title="常吃清单"
          rows={model.dietFavorites}
          note={`共 ${model.dietFavorites.length} 道`}
        />,
        <StackSection key="takeout" title="自煮与外食比例" rows={model.takeoutSplit} note={RANGE_SHORT_NAMES[model.rangeType].short} wide={isWideTrend} tip={tip} />,
      ];
    }
    default: {
      const safeWaterGoalDays = toSafeNonNegative(model.waterGoalStats.goalDays);
      const safeWaterRecordedDays = toSafeNonNegative(model.waterGoalStats.recordedDays);
      const safeFocusTotal = toSafeNonNegative(model.focusTotalMinutes);
      const safeFocusPrev = toSafeNonNegative(model.focusPrevMinutes);
      const focusDelta = safeFocusTotal - safeFocusPrev;
      const peakFocusBucket = Math.max(0, ...model.focusBucketSeries.map((v) => toSafeNonNegative(v)));
      const unallocatedFocus = toSafeNonNegative(model.focusUnallocatedMinutes);
      const goalRows = [
        { name: '任务计划完成', value: toSafeNonNegative(model.taskCompletionRate) },
        { name: '睡眠时长达标', value: toSafeNonNegative(model.sleepGoalRate) },
        { name: '每日饮水达标', value: safeWaterRecordedDays > 0
          ? Math.min(100, Math.round((safeWaterGoalDays / safeWaterRecordedDays) * 100))
          : 0 },
      ];
      const trendChart = (
        <BarChartSection
          key="all-focus"
          title={`专注投入分布趋势（${RANGE_SHORT_NAMES[model.rangeType].short}）`}
          vals={model.focusBucketSeries}
          labels={bucketLabels}
          note={model.rangeType === 'today' && unallocatedFocus > 0
            ? `峰值 ${peakFocusBucket} 分（含 ${unallocatedFocus} 分未记开始时间）`
            : `峰值 ${peakFocusBucket} 分`}
          unit="分"
          wide={isWideTrend}
          emptyMessage={model.rangeType === 'today' && unallocatedFocus > 0
            ? `共 ${unallocatedFocus} 分钟专注未记录开始时间，暂无法按时段展示`
            : undefined}
          tip={tip}
        />
      );
      const heatChart = heatWindow === '60' ? (
        <HeatmapPrototypeSection
          key="heatmap"
          title="近 60 天项目推进热力分布"
          cells={model.heatmapCells}
          note={`连续保持 ${toSafeNonNegative(model.heatRecentStreakDays)} 天`}
          window={heatWindow}
          onWindowChange={onHeatWindowChange}
          selectedDate={selectedHeatDate}
          onSelectDate={onSelectHeatDate}
          tip={tip}
        />
      ) : (
        <HeatmapLongSection
          key="heatmap-long"
          title="项目推进热力分布（长视图）"
          cells={model.heatmapCells}
          note={HEAT_WINDOW_OPTIONS.find((option) => option.value === heatWindow)?.label ?? ''}
          window={heatWindow}
          onWindowChange={onHeatWindowChange}
          selectedDate={selectedHeatDate}
          onSelectDate={onSelectHeatDate}
          tip={tip}
        />
      );
      const pieChart = <PieChartSection key="all-pie" title="时间与精力去向占比" data={model.focusDistribution} totalNote={`总计 ${safeFocusTotal} 分钟`} tip={tip} />;
      const goalChart = <RankChartSection key="all-goal" title="各维度目标达成" rows={goalRows} note={RANGE_SHORT_NAMES[model.rangeType].short} tip={tip} />;
      const miniChart = (
        <MiniListSection
          key="all-mini"
          title={`${RANGE_SHORT_NAMES[model.rangeType].short}极值与达成`}
          rows={[
            { name: `专注较${RANGE_SHORT_NAMES[model.rangeType].prev}`, meta: `${focusDelta >= 0 ? '+' : ''}${focusDelta} 分` },
            { name: '喝水达标', meta: `${safeWaterGoalDays} / ${safeWaterRecordedDays} 天` },
            { name: '任务完成率', meta: `${toSafeNonNegative(model.taskCompletionRate)}%` },
            { name: '最长单次专注', meta: `${toSafeNonNegative(model.focusLongestSession)} 分钟` },
          ]}
          note="客观汇总"
          wide={isWideTrend}
        />
      );
      // 卡片顺序照原型（原型行 34868-34882）：
      // 宽趋势视图 = 趋势（整行）→ 热力图 → 去向占比 | 各维度目标达成 → 极值与达成（整行）；
      // 其余区间 = 趋势 | 去向占比 → 热力图 → 极值与达成 | 各维度目标达成。
      // 整行卡必须排在成对卡之后或整行卡之后，否则会留下半行空白。
      return isWideTrend
        ? [trendChart, heatChart, pieChart, goalChart, miniChart]
        : [trendChart, pieChart, heatChart, miniChart, goalChart];
    }
  }
};

const buildKpiCells = (
  categoryKey: StatisticsCategoryKey,
  model: StatisticsViewModel,
  heatWindow: StatHeatWindow,
): KpiCellSpec[] => {
  const { short, prev } = RANGE_SHORT_NAMES[model.rangeType];
  const focusTotalMinutes = toSafeNonNegative(model.focusTotalMinutes);
  const focusPrevMinutes = toSafeNonNegative(model.focusPrevMinutes);
  const focusSessionCount = toSafeNonNegative(model.focusSessionCount);
  const focusLongestSession = toSafeNonNegative(model.focusLongestSession);
  const focusPeakMinutes = toSafeNonNegative(model.focusPeakDay.minutes);
  const focusDelta = focusTotalMinutes - focusPrevMinutes;
  const taskTotal = toSafeNonNegative(model.taskSummary.total);
  const taskCompleted = toSafeNonNegative(model.taskSummary.completed);
  const taskSkipped = toSafeNonNegative(model.taskSummary.skipped);
  const taskActiveTotal = toSafeNonNegative(
    model.taskSummary.activeTotal ?? Math.max(0, taskTotal - taskSkipped),
  );
  const taskPending = toSafeNonNegative(
    model.taskSummary.pending ?? Math.max(0, taskTotal - taskCompleted - taskSkipped),
  );
  const taskOverdueCount = toSafeNonNegative(model.taskOverdueCount);
  const taskCompletionRate = toSafeNonNegative(model.taskCompletionRate);
  const overduePct = taskActiveTotal > 0
    ? Math.min(100, Math.round((taskOverdueCount / taskActiveTotal) * 100))
    : 0;
  const habitCheckinCount = toSafeNonNegative(model.habitStats.checkinCount);
  const habitSlots = toSafeNonNegative(model.habitStats.dueCount);
  const habitLongestStreak = toSafeNonNegative(model.habitStats.longestStreak);
  const validHabitTrend = model.habitTrend.filter((point) => Number.isFinite(point.value));
  const habitAvgRate = validHabitTrend.length > 0
    ? Math.round(validHabitTrend.reduce((sum, point) => sum + toSafeNonNegative(point.value), 0) / validHabitTrend.length)
    : 0;
  const elapsedDaysCount = toSafeNonNegative(model.elapsedDaysCount);
  const avgFocusDaily = elapsedDaysCount > 0 ? Math.round(focusTotalMinutes / elapsedDaysCount) : 0;
  const sleepRecordedNights = toSafeNonNegative(model.sleepRecordedNights);
  const sleepAvgDurationMinutes = toSafeNonNegative(model.sleepAvgDurationMinutes);
  const sleepGoalRate = toSafeNonNegative(model.sleepGoalRate);
  const safeNightAwakenings = model.sleepAvgNightAwakenings !== null && Number.isFinite(model.sleepAvgNightAwakenings)
    ? toSafeNonNegative(model.sleepAvgNightAwakenings)
    : null;
  const nightAwakeningNote = safeNightAwakenings === null
    ? '暂无夜醒记录'
    : `${sleepRecordedNights} 晚记录样本`;
  const rawSleepQuality = model.sleepMetrics.find((metric) => metric.id === 'sleep-quality')?.value;
  const safeSleepQuality = rawSleepQuality && Number.isFinite(Number(rawSleepQuality)) ? rawSleepQuality : '0.0';
  const waterGoalDays = toSafeNonNegative(model.waterGoalStats.goalDays);
  const waterRecordedDays = toSafeNonNegative(model.waterGoalStats.recordedDays);
  const avgWaterPerDay = toSafeNonNegative(model.avgWaterPerDay);
  const diningOutRate = toSafeNonNegative(model.diningOutRate);
  const dietRecordCount = toSafeNonNegative(model.dietRecordCount);
  const dietCostTotal = toSafeNonNegative(model.dietCostTotal);

  switch (categoryKey) {
    case 'focus':
      return [
        { label: '累计专注时长', value: <>{focusTotalMinutes}<KpiUnit>分</KpiUnit></>, note: `日均 ${avgFocusDaily} 分钟` },
        { label: '完成番茄数', value: <>{focusSessionCount}<KpiUnit>个</KpiUnit></>, note: `较${prev} ${focusDelta >= 0 ? '+' : ''}${focusDelta} 分` },
        { label: '最长单次专注', value: <>{focusLongestSession}<KpiUnit>分</KpiUnit></>, note: focusSessionCount ? `场均 ${Math.round(focusTotalMinutes / focusSessionCount)} 分钟` : '暂无记录' },
        { label: '峰值日专注', value: <>{focusPeakMinutes}<KpiUnit>分</KpiUnit></>, note: model.focusPeakDay.label },
      ];
    case 'tasks':
      return [
        { label: '任务完成率', value: `${taskCompletionRate}%`, note: `完成 ${taskCompleted} 项` },
        { label: '已逾期', value: <>{taskOverdueCount}<KpiUnit>项</KpiUnit></>, note: overduePct > 0 ? `占总计 ${overduePct}%` : '0 项逾期' },
        { label: '区间任务', value: <>{taskTotal}<KpiUnit>项</KpiUnit></>, note: `跳过 ${taskSkipped} 次` },
        { label: '待办任务', value: <>{taskPending}<KpiUnit>项</KpiUnit></>, note: `${short}待收尾` },
      ];
    case 'progress': {
      const activeHeatDays = model.heatmapCells.filter((cell) => cell.level > 0).length;
      const heatWindowLabel = HEAT_WINDOW_OPTIONS.find((option) => option.value === heatWindow)?.label ?? '近 60 天';
      return [
        { label: '进行中项目', value: <>{toSafeNonNegative(model.progressActiveCount)}<KpiUnit>项</KpiUnit></>, note: `总体进度 ${toSafeNonNegative(model.projPercentAverage)}%` },
        { label: `${short}推进次数`, value: <>{toSafeNonNegative(model.progressPushCount)}<KpiUnit>次</KpiUnit></>, note: `推进 ${toSafeNonNegative(model.progressMinutes)} 分钟` },
        { label: '连续推进天数', value: <>{toSafeNonNegative(model.heatRecentStreakDays)}<KpiUnit>天</KpiUnit></>, note: `${heatWindowLabel}活跃 ${activeHeatDays} 天` },
        { label: '已完成项目', value: <>{toSafeNonNegative(model.progressCompletedCount)}<KpiUnit>项</KpiUnit></>, note: `共 ${toSafeNonNegative(model.progressTotalCount)} 个项目` },
      ];
    }
    case 'habits':
      return [
        { label: `${short}打卡`, value: <>{habitCheckinCount}<KpiUnit>次</KpiUnit></>, note: `完成率 ${model.habitStats.perHabit.length && habitSlots ? Math.round((habitCheckinCount / habitSlots) * 100) : 0}%` },
        { label: '日均打卡率', value: `${habitAvgRate}%`, note: '按日均值' },
        { label: '区间最长连续', value: <>{habitLongestStreak}<KpiUnit>天</KpiUnit></>, note: model.habitStats.perHabit.length ? `当前连胜 ${toSafeNonNegative(model.habitStats.currentStreak)} 天` : '暂无习惯' },
        { label: '未打卡次数', value: <>{Math.max(0, habitSlots - habitCheckinCount)}<KpiUnit>次</KpiUnit></>, note: `应打卡 ${habitSlots} 次` },
      ];
    case 'sleep':
      return [
        { label: '平均睡眠', value: `${(sleepAvgDurationMinutes / 60).toFixed(1)}h`, note: `目标 7h` },
        { label: '平均入睡', value: model.sleepAvgBedTimeText, note: `规律度 ${model.sleepRegularity.label}` },
        {
          label: '平均夜醒',
          value: safeNightAwakenings === null ? '—' : <>{safeNightAwakenings}<KpiUnit>次</KpiUnit></>,
          note: nightAwakeningNote,
        },
        { label: '睡眠评分', value: <>{safeSleepQuality}<KpiUnit>/ 5</KpiUnit></>, note: '主观评分均值' },
      ];
    case 'diet': {
      const snackCount = toSafeNonNegative(model.mealCountDistribution.find((row) => row.name === '加餐')?.count);
      const mealCount = model.mealCountDistribution.reduce((sum, row) => sum + toSafeNonNegative(row.count), 0);
      return [
        { label: '日均饮水', value: <>{avgWaterPerDay}<KpiUnit>mL</KpiUnit></>, note: `达标 ${waterGoalDays} / ${waterRecordedDays} 天` },
        { label: '日均餐次', value: <>{elapsedDaysCount > 0 ? Math.round((mealCount / elapsedDaysCount) * 10) / 10 : 0}<KpiUnit>餐</KpiUnit></>, note: `加餐 ${snackCount} 次` },
        { label: '外食比例', value: `${diningOutRate}%`, note: `记录 ${dietRecordCount} 餐` },
        { label: '饮食支出', value: <>{dietCostTotal}<KpiUnit>元</KpiUnit></>, note: `${short}合计` },
      ];
    }
    default:
      return [
        { label: '累计专注时长', value: <>{focusTotalMinutes}<KpiUnit>分</KpiUnit></>, note: `较${prev} ${focusDelta >= 0 ? '+' : ''}${focusDelta} 分` },
        { label: '计划任务完成率', value: `${taskCompletionRate}%`, note: `已完成 ${taskCompleted} 项` },
        { label: '平均睡眠时长', value: `${(sleepAvgDurationMinutes / 60).toFixed(1)}h`, note: `作息达标 ${sleepGoalRate}%` },
        { label: '日均饮水达成', value: <>{avgWaterPerDay}<KpiUnit>mL</KpiUnit></>, note: `达标 ${waterGoalDays} / ${waterRecordedDays} 天` },
      ];
  }
};

const DIMENSION_EMPTY: Record<StatisticsCategoryKey, { title: string; message: string; note: string }> = {
  all: { title: '当前还没有统计数据', message: '你在「每日总结」「任务管理」「专注时钟」「健康记录」「项目陪跑」中新建任意记录后，这里会立刻汇总展示真实统计。', note: '全空白状态' },
  focus: { title: '专注投入明细', message: '暂无专注记录，前往「专注时钟」开始或补录一次专注后将自动统计', note: '0 条记录' },
  tasks: { title: '任务分布与清单', message: '暂无任务记录，前往「任务管理」或「每日总结」新建任务后将自动统计', note: '0 项任务' },
  progress: { title: '项目推进总览', message: '暂无进度项目，前往「项目陪跑」新建项目后将自动统计', note: '0 个项目' },
  habits: { title: '习惯打卡情况', message: '暂无习惯条目，前往「项目陪跑 → 习惯打卡」添加习惯后将自动统计', note: '0 项习惯' },
  sleep: { title: '睡眠趋势与记录', message: '暂无睡眠记录，前往「健康记录 → 睡眠作息」补记一晚后将自动统计', note: '0 晚记录' },
  diet: { title: '饮食与饮水记录', message: '暂无饮食与饮水记录，前往「每日总结」或「健康记录」记一笔后将自动汇总', note: '暂无记录' },
};

const hasDimensionData = (categoryKey: StatisticsCategoryKey, model: StatisticsViewModel): boolean => {
  switch (categoryKey) {
    case 'focus':
      return toSafeNonNegative(model.focusSessionCount) > 0;
    case 'tasks':
      return toSafeNonNegative(model.taskSummary.total) > 0;
    case 'progress':
      return model.progressProjects.length > 0 || toSafeNonNegative(model.progressPushCount) > 0;
    case 'habits':
      return model.habitStats.perHabit.length > 0;
    case 'sleep': {
      const sleepRecordsValue = model.sleepMetrics.find((metric) => metric.id === 'sleep-records')?.value;
      return toSafeNonNegative(model.sleepRecordedNights) > 0
        || (sleepRecordsValue !== undefined && sleepRecordsValue !== '0' && toSafeNonNegative(Number(sleepRecordsValue)) > 0);
    }
    case 'diet':
      return toSafeNonNegative(model.dietRecordCount) > 0 || toSafeNonNegative(model.waterGoalStats.totalMl) > 0;
    default:
      return hasDimensionData('focus', model) || hasDimensionData('tasks', model)
        || hasDimensionData('progress', model) || hasDimensionData('habits', model)
        || hasDimensionData('sleep', model) || hasDimensionData('diet', model);
  }
};

const StatisticsScene: React.FC<StatisticsSceneProps> = ({
  data,
  rangeType,
  dateRange,
  onRangeTypeChange,
  onDateRangeChange,
  onExport,
  exportLoading = false,
  logicalToday,
  initialCategoryKey,
}) => {
  const { message } = App.useApp();
  const [activeCategoryKey, setActiveCategoryKey] = useState<StatisticsCategoryKey>(initialCategoryKey ?? 'all');
  const [isNarrow, setIsNarrow] = useState(false);
  const leftRail = useResponsiveRailState({ isNarrow, defaultWideOpen: true });
  const {
    open: leftOpen,
    toggle: toggleLeftRail,
    closeNarrow: closeLeftNarrow,
  } = leftRail;
  const [heatWindow, setHeatWindow] = useState<StatHeatWindow>('60');
  const [selectedHeatDate, setSelectedHeatDate] = useState<string | null>(null);
  const [rangePickerOpen, setRangePickerOpen] = useState(false);
  const [tip, setTip] = useState<StatTipState>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const backdropRef = useRef<HTMLButtonElement>(null);
  const toggleLeftBtnRef = useRef<HTMLButtonElement>(null);
  const tablistRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const customRangeBtnRef = useRef<HTMLButtonElement>(null);
  const suppressNextToggleClickRef = useRef(false);
  const wasNarrowDrawerOpenRef = useRef(false);
  const drawerReturnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (initialCategoryKey) {
      setActiveCategoryKey(initialCategoryKey);
    }
  }, [initialCategoryKey]);

  const activeCategory = getStatisticsCategory(activeCategoryKey);
  const rangeMeta = RANGE_SHORT_NAMES[rangeType];
  const rangeLabel = useMemo(() => formatStatisticsRangeLabel(rangeType, dateRange), [dateRange, rangeType]);
  const effectiveLogicalToday = logicalToday && isValidCalendarDate(logicalToday)
    ? logicalToday
    : formatLogicalDate(undefined, data.settings?.schedule?.dayStartHour);
  const todayForModel = useMemo(
    () => dayjs(effectiveLogicalToday).startOf('day'),
    [effectiveLogicalToday],
  );
  const baseModel = useMemo(
    () => buildStatisticsViewModel({
      data,
      dateRange,
      rangeLabel,
      rangeType,
      heatWindow: '60',
      today: todayForModel,
    }),
    [data, dateRange, rangeLabel, rangeType, todayForModel],
  );
  // 热力图窗口切换仅重算 heatmapCells，避免重算整页所有统计维度（UX-07）。
  const heatmapCells = useMemo(() => {
    const projectTasks = getProjectTasksForStats(data.tasks || []);
    const activeProjectTaskIds = new Set(projectTasks.map((task) => task.id));
    const allProgressRecords = (data.progressRecords || []).filter(
      (record) => !record.deletedAt && Number.isFinite(record.delta) && activeProjectTaskIds.has(record.taskId),
    );
    return buildProgressHeatmapCells(
      allProgressRecords,
      heatWindow,
      todayForModel,
      new Map(projectTasks.map((task) => [task.id, task.title])),
    );
  }, [data.progressRecords, data.tasks, heatWindow, todayForModel]);
  const model = useMemo(
    () => ({ ...baseModel, heatmapCells }),
    [baseModel, heatmapCells],
  );

  // 统一读数气泡（动态测量 tooltipRef 尺寸并钳制/翻转，鼠标离开后保留位置淡出）
  const tipHandlers = useMemo<StatTipHandlers>(() => ({
    onTip: (element, title, body) => {
      const rect = element.getBoundingClientRect();
      const horizontalMargin = Math.min(132, Math.floor(window.innerWidth / 2));
      const left = Math.max(horizontalMargin, Math.min(window.innerWidth - horizontalMargin, rect.left + rect.width / 2));
      const flipToBottom = rect.top < 80;
      const top = flipToBottom
        ? Math.min(window.innerHeight - 24, rect.bottom)
        : rect.top;
      setTip({
        title,
        body,
        anchorRect: {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
        left,
        top,
        placement: flipToBottom ? 'bottom' : 'top',
        visible: true,
      });
    },
    offTip: () => setTip((prev) => (prev && prev.visible ? { ...prev, visible: false } : prev)),
  }), []);

  useLayoutEffect(() => {
    if (!tip?.visible || !tooltipRef.current) return;
    const tipRect = tooltipRef.current.getBoundingClientRect();
    if (tipRect.width <= 0 && tipRect.height <= 0) return;

    const halfWidth = Math.ceil(tipRect.width / 2) + 12;
    const minLeft = Math.min(halfWidth, window.innerWidth / 2);
    const maxLeft = Math.max(minLeft, window.innerWidth - minLeft);
    const nextLeft = Math.max(minLeft, Math.min(maxLeft, tip.anchorRect.left + tip.anchorRect.width / 2));

    const neededHeight = Math.ceil(tipRect.height) + 16;
    const spaceAbove = tip.anchorRect.top;
    const spaceBelow = window.innerHeight - tip.anchorRect.bottom;
    const flipToBottom = spaceAbove < neededHeight && spaceBelow >= spaceAbove;
    const maxBottomTop = Math.max(8, window.innerHeight - Math.ceil(tipRect.height) - 16);
    const nextTop = flipToBottom
      ? Math.min(maxBottomTop, tip.anchorRect.bottom)
      : Math.max(neededHeight, tip.anchorRect.top);
    const nextPlacement: 'top' | 'bottom' = flipToBottom ? 'bottom' : 'top';

    if (nextLeft !== tip.left || nextTop !== tip.top || nextPlacement !== tip.placement) {
      setTip((prev) => (prev && prev.visible
        ? { ...prev, left: nextLeft, top: nextTop, placement: nextPlacement }
        : prev));
    }
  }, [tip]);

  // 顶栏时间页签滑块（原型 syncSegmented：thumb 宽 = 活动项宽、位移与 2px 内距对齐，ResizeObserver 跟随）
  const syncThumb = useCallback(() => {
    const list = tablistRef.current;
    if (!list) return;
    const thumb = list.querySelector<HTMLElement>(':scope > .seg-thumb');
    const active = list.querySelector<HTMLElement>('.tm-tab[aria-pressed="true"]');
    if (!thumb) return;
    if (!active || rangeType === 'custom') {
      thumb.hidden = true;
      thumb.style.opacity = '0';
      return;
    }
    thumb.hidden = false;
    thumb.style.opacity = '';
    if (!active.offsetWidth) return;
    const thumbLeft = Number.parseFloat(getComputedStyle(thumb).left);
    const insetStart = Number.isFinite(thumbLeft) ? thumbLeft : 2;
    thumb.style.inlineSize = `${active.offsetWidth}px`;
    thumb.style.transform = `translateX(${active.offsetLeft - insetStart}px)`;
  }, [rangeType]);

  useLayoutEffect(() => {
    syncThumb();
  }, [syncThumb, rangeType, isNarrow, leftOpen]);

  useEffect(() => {
    syncThumb();
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => syncThumb());
    if (observer && tablistRef.current) observer.observe(tablistRef.current);
    return () => {
      observer?.disconnect();
    };
  }, [syncThumb]);

  // 窄屏容器断点（与 stat-prototype.css `@container stat-stage (inline-size < 1100px)` 严格同步；
  // 使用 useLayoutEffect 在首帧绘制前完成同步判定，避免窄屏初始闪现左栏再收起）。
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const applyWidth = (width: number) => {
      if (!width || width <= 0) {
        setIsNarrow(false);
        return;
      }
      setIsNarrow(width < STAT_NARROW_SHELL_WIDTH);
    };
    const readShellWidth = () => {
      const rectWidth = shell.getBoundingClientRect().width;
      return rectWidth > 0 ? rectWidth : shell.clientWidth;
    };
    applyWidth(readShellWidth());
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        const entryWidth = entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect?.width;
        const nextWidth = typeof entryWidth === 'number' && entryWidth > 0
          ? entryWidth
          : readShellWidth();
        applyWidth(nextWidth);
      });
      observer.observe(shell);
      return () => observer.disconnect();
    }
    const onResize = () => applyWidth(readShellWidth());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const narrowDrawerOpen = isNarrow && leftOpen;

  const hasExternalBlockingOverlay = useCallback(() => {
    if (document.querySelector('.ant-drawer-open')) return true;
    if (!hasVisibleAntdOverlay()) return false;
    const candidates = document.querySelectorAll(
      '.ant-modal-wrap, .ant-modal, .ant-drawer, .ant-popover, .ant-select-dropdown, .ant-picker-dropdown, .ant-dropdown, .ant-popconfirm, .paper-modal, .paper-modal__shell, .paper-modal--stack-top, .paper-modal-backdrop, .modal-backdrop, .fullscreen-overlay, .lm-fullscreen-overlay, dialog[open], [aria-modal="true"]',
    );
    return Array.from(candidates).some(
      (element) => element !== railRef.current && !railRef.current?.contains(element) && isOverlayElementVisible(element),
    );
  }, []);

  // 窄屏抽屉打开时切入焦点并记录返回锚点；收起时把焦点还给触发展开按钮。
  useEffect(() => {
    const wasOpen = wasNarrowDrawerOpenRef.current;
    wasNarrowDrawerOpenRef.current = narrowDrawerOpen;
    if (!wasOpen && narrowDrawerOpen) {
      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      drawerReturnFocusRef.current = activeEl && activeEl !== document.body && !railRef.current?.contains(activeEl)
        ? activeEl
        : toggleLeftBtnRef.current;
      const target = railRef.current?.querySelector<HTMLElement>('.tm-rail-item[aria-pressed="true"]')
        ?? railRef.current?.querySelector<HTMLElement>('button:not([disabled])');
      target?.focus();
      return;
    }
    if (wasOpen && !narrowDrawerOpen && isNarrow) {
      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const lostFocusInsideDrawer = !activeEl
        || activeEl === document.body
        || Boolean(railRef.current?.contains(activeEl))
        || activeEl === backdropRef.current;
      if (lostFocusInsideDrawer) {
        const fallback = drawerReturnFocusRef.current?.isConnected
          ? drawerReturnFocusRef.current
          : toggleLeftBtnRef.current;
        fallback?.focus();
      }
      drawerReturnFocusRef.current = null;
    } else if (!narrowDrawerOpen) {
      drawerReturnFocusRef.current = null;
    }
  }, [isNarrow, narrowDrawerOpen]);

  // Esc 隐藏气泡并收起窄屏抽屉；窄屏抽屉打开时 Tab 焦点循环锁在抽屉内。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Tab' && narrowDrawerOpen && railRef.current) {
        if (hasExternalBlockingOverlay()) return;
        const focusables = Array.from(
          railRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => !element.hasAttribute('hidden'));
        if (!focusables.length) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (!active || !railRef.current.contains(active)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
          return;
        }
        if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
          return;
        }
        if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
          return;
        }
        return;
      }
      if (event.repeat || event.key !== 'Escape') return;
      if (hasExternalBlockingOverlay()) return;
      setTip((prev) => (prev && prev.visible ? { ...prev, visible: false } : prev));
      if (narrowDrawerOpen) {
        event.preventDefault();
        event.stopPropagation();
        closeLeftNarrow();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeLeftNarrow, hasExternalBlockingOverlay, narrowDrawerOpen]);

  // 切维度 / 区间 / 热力窗口 / 数据更新 / 侧栏显隐：隐藏气泡；切维度滚动归顶（原型 resetScroll）
  useEffect(() => {
    setTip((prev) => (prev && prev.visible ? { ...prev, visible: false } : prev));
  }, [activeCategoryKey, rangeType, dateRange, heatWindow, data, leftOpen, isNarrow]);

  const isTipVisible = Boolean(tip?.visible);
  useEffect(() => {
    if (!isTipVisible) return;
    const hideTip = () => {
      setTip((prev) => (prev && prev.visible ? { ...prev, visible: false } : prev));
    };
    window.addEventListener('resize', hideTip);
    window.addEventListener('scroll', hideTip, true);
    return () => {
      window.removeEventListener('resize', hideTip);
      window.removeEventListener('scroll', hideTip, true);
    };
  }, [isTipVisible]);

  // 当弹窗展开时，记录点中自定义日历按钮自身的 mousedown，避免 win capture 先关闭后 click 又立即重开。
  useEffect(() => {
    if (!rangePickerOpen) return;
    const handleWindowMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && customRangeBtnRef.current?.contains(target)) {
        suppressNextToggleClickRef.current = true;
      }
    };
    window.addEventListener('mousedown', handleWindowMouseDown, true);
    return () => window.removeEventListener('mousedown', handleWindowMouseDown, true);
  }, [rangePickerOpen]);

  useEffect(() => {
    if (stageRef.current) stageRef.current.scrollTop = 0;
  }, [activeCategoryKey]);

  const switchCategory = useCallback((categoryKey: StatisticsCategoryKey) => {
    setActiveCategoryKey(categoryKey);
    if (isNarrow) closeLeftNarrow();
  }, [closeLeftNarrow, isNarrow]);

  const handleCustomRange = (value: [dayjs.Dayjs | null, dayjs.Dayjs | null] | null) => {
    if (value?.[0] && value?.[1]) {
      const start = value[0].isAfter(value[1], 'day') ? value[1] : value[0];
      const end = value[0].isAfter(value[1], 'day') ? value[0] : value[1];
      const normalizedRange: StatisticsDateRange = [start.startOf('day'), end.endOf('day')];
      if (resolveRangeDaysCount(normalizedRange) > MAX_CUSTOM_RANGE_DAYS) {
        message?.warning?.(`自定义区间单次最多选择 ${MAX_CUSTOM_RANGE_DAYS} 天`);
        setRangePickerOpen(false);
        return;
      }
      onDateRangeChange(normalizedRange);
      onRangeTypeChange('custom');
    }
    setRangePickerOpen(false);
  };

  const dimBadges = useMemo(() => ({
    all: '总表',
    focus: `${(toSafeNonNegative(model.focusTotalMinutes) / 60).toFixed(1)}h`,
    tasks: `${toSafeNonNegative(model.taskCompletionRate)}%`,
    progress: `${toSafeNonNegative(model.projPercentAverage)}%`,
    habits: `${toSafeNonNegative(model.habitStats.checkinCount)} / ${toSafeNonNegative(model.habitStats.dueCount)}`,
    sleep: `${(toSafeNonNegative(model.sleepAvgDurationMinutes) / 60).toFixed(1)}h`,
    diet: `${(toSafeNonNegative(model.waterGoalStats.totalMl) / 1000).toFixed(1)}L`,
  }), [model]);

  const highlights = useMemo(() => {
    const focusDelta = toSafeNonNegative(model.focusTotalMinutes) - toSafeNonNegative(model.focusPrevMinutes);
    return [
      { label: `专注较${rangeMeta.prev}`, value: `${focusDelta >= 0 ? '+' : ''}${focusDelta} 分` },
      { label: '喝水达标', value: `${toSafeNonNegative(model.waterGoalStats.goalDays)} / ${toSafeNonNegative(model.waterGoalStats.recordedDays)} 天` },
      { label: '任务完成率', value: `${toSafeNonNegative(model.taskCompletionRate)}%` },
    ];
  }, [model, rangeMeta.prev]);

  const dimensionEmpty = !hasDimensionData(activeCategoryKey, model);
  const charts = dimensionEmpty
    ? [
      <EmptyChartSection
        key="dimension-empty"
        title={DIMENSION_EMPTY[activeCategoryKey].title}
        message={DIMENSION_EMPTY[activeCategoryKey].message}
        note={DIMENSION_EMPTY[activeCategoryKey].note}
        wide
      />,
      ...(activeCategoryKey === 'all' ? [(
        <MiniListSection
          key="module-counts"
          title="各模块当前记录数"
          rows={[
            { name: '专注记录', meta: `${model.focusSessionCount} 条` },
            { name: '区间任务', meta: `${model.taskSummary.total} 项` },
            { name: '项目', meta: `${model.progressProjects.length} 个` },
            { name: '习惯', meta: `${model.habitStats.perHabit.length} 项` },
            { name: '睡眠记录', meta: `${model.sleepMetrics.find((metric) => metric.id === 'sleep-records')?.value ?? 0} 晚` },
            { name: '饮食记录', meta: `${model.dietRecordCount} 条` },
          ]}
          note="实时汇总"
          wide
        />
      )] : []),
    ]
    : buildDimensionCharts(
        activeCategoryKey,
        model,
        tipHandlers,
        heatWindow,
        setHeatWindow,
        selectedHeatDate,
        setSelectedHeatDate,
      );

  const stageHeadGlyphs: Record<StatisticsCategoryKey, string> = {
    all: statsGlyph,
    focus: focusGlyph,
    tasks: taskGlyph,
    progress: projectGlyph,
    habits: calendarGlyph,
    sleep: sleepGlyph,
    diet: dietGlyph,
  };

  const tooltipNode = tip ? (
    <div
      ref={tooltipRef}
      className={`stat-tooltip${tip.visible ? ' is-visible' : ''}${tip.placement === 'bottom' ? ' is-bottom' : ''}`}
      data-testid="stat-tooltip"
      data-placement={tip.placement}
      role="tooltip"
      aria-hidden={!tip.visible}
      style={{ left: tip.left, top: tip.top }}
    >
      <strong>{tip.title}</strong>
      <span>{tip.body}</span>
    </div>
  ) : null;

  return (
    <PaperPage
      variant="workbench"
      className="statistics-figma-scene"
      data-testid="statistics-figma-scene"
      data-surface="paper"
      data-category={activeCategoryKey}
    >
      <div className="stat-shell" ref={shellRef} data-testid="stat-shell">
        <header className="wb-topbar" data-testid="stat-topbar">
          <div className="wb-topbar__left">
            <DSGhostButton
              ref={toggleLeftBtnRef}
              size="sm"
              iconOnly
              icon={getSidebarToggleIconName(leftOpen)}
              className="sidebar-toggle"
              data-testid="stat-toggle-left-btn"
              data-side="left"
              aria-expanded={leftOpen}
              aria-controls="stat-left-rail"
              aria-label="切换统计维度栏"
              title="切换统计维度栏"
              onClick={toggleLeftRail}
            />

            <div className="tm-tablist" role="group" aria-label="统计时间范围" ref={tablistRef} data-testid="stat-range-tabs">
              <span className="seg-thumb" aria-hidden hidden={rangeType === 'custom'} />
              {RANGE_TABS.map((tab) => (
                <button
                  type="button"
                  className="tm-tab"
                  key={tab.key}
                  data-stat-range={tab.key}
                  aria-pressed={rangeType === tab.key}
                  onClick={() => onRangeTypeChange(tab.key as StatisticsRangeType)}
                >
                  <FigmaIcon name={tab.icon} size={14} className="i" aria-hidden />
                  {tab.label}
                </button>
              ))}
            </div>

            <span className="cal-semester-note" id="stat-range-label" data-testid="stat-range-label">{rangeLabel}</span>
          </div>

          <div className="wb-topbar__right">
            <DSGhostButton
              ref={customRangeBtnRef}
              size="sm"
              iconOnly
              icon="calendar"
              active={rangeType === 'custom'}
              aria-expanded={rangePickerOpen}
              data-testid="stat-custom-range-button"
              aria-label="选择自定义区间"
              title="选择自定义区间"
              onClick={() => {
                if (suppressNextToggleClickRef.current) {
                  suppressNextToggleClickRef.current = false;
                  return;
                }
                setRangePickerOpen((open) => !open);
              }}
            />
            <div className="stat-range-picker-host" aria-hidden="true">
              <RangePicker
                open={rangePickerOpen}
                value={dateRange}
                format="YYYY-MM-DD"
                disabledDate={(current, info) => isCustomRangeDateDisabled(current, info?.from)}
                onChange={(value) => handleCustomRange(value as [dayjs.Dayjs | null, dayjs.Dayjs | null] | null)}
                onOpenChange={(open) => {
                  if (!open) setRangePickerOpen(false);
                }}
                allowClear={false}
                classNames={datePickerClassNames}
              />
            </div>
            {/* 顶栏主按钮文案照原型原文「导出报告」（原型行 24476），不再沿用旧叫法「导出统计图」。 */}
            <DSButton
              htmlType="button"
              mode="primary"
              data-testid="statistics-export-button"
              onClick={onExport}
              disabled={exportLoading}
              icon={<FigmaIcon name="download" size={15} aria-hidden />}
            >
              导出报告
            </DSButton>
          </div>
        </header>

        <div className="wb-workbench" data-testid="stat-workbench">
          <button
            ref={backdropRef}
            type="button"
            className="stat-rail-backdrop"
            data-testid="stat-rail-backdrop"
            aria-label="收起统计维度栏"
            hidden={!narrowDrawerOpen}
            onClick={closeLeftNarrow}
          />
          <aside
            ref={railRef}
            id="stat-left-rail"
            className="wb-left-rail scroll-hint-y"
            data-testid="stat-left-rail"
            aria-label="统计维度导航"
            role={isNarrow ? 'dialog' : undefined}
            aria-modal={narrowDrawerOpen ? true : undefined}
            hidden={!leftOpen}
          >
            <nav aria-label="统计类别" className="tm-rail-group">
              <div className="tm-rail-heading">数据板块</div>
              {STATISTICS_CATEGORIES.map((category) => (
                <button
                  type="button"
                  className="tm-rail-item"
                  key={category.key}
                  data-stat-cat={category.key}
                  aria-pressed={activeCategoryKey === category.key}
                  onClick={() => switchCategory(category.key)}
                >
                  <FigmaIcon name={category.iconKey} size={15} className="i" aria-hidden />
                  <span className="tm-rail-item__left">{category.fullLabel}</span>
                  <span className="tm-rail-count" data-testid={`stat-badge-${category.key}`}>{dimBadges[category.key]}</span>
                </button>
              ))}
            </nav>

            <div className="stat-rail-highlights">
              <div className="tm-rail-heading" data-testid="stat-rail-highlights-title">{rangeMeta.short}速览</div>
              <div className="stat-rail-highlights__list" data-testid="stat-rail-highlights">
                {highlights.map((row) => (
                  <div className="stat-rail-highlights__row" key={row.label}>
                    <span>{row.label}</span>
                    <strong>{row.value}</strong>
                  </div>
                ))}
              </div>
            </div>
          </aside>

          <div
            className="wb-center-stage scroll-hint-y"
            id="stat-center-stage"
            ref={stageRef}
            data-testid="stat-center-stage"
            onScroll={() => setTip((prev) => (prev && prev.visible ? { ...prev, visible: false } : prev))}
          >
            <div className="stat-stage-head">
              <div className="stat-stage-head__title">
                <img className="stat-stage-head__glyph" src={stageHeadGlyphs[activeCategoryKey]} alt="" />
                <h2>{activeCategory.fullLabel}</h2>
              </div>
              <span className="stat-stage-head__meta">{rangeMeta.short}数据 · {rangeLabel}</span>
            </div>

            <KpiStrip cells={buildKpiCells(activeCategoryKey, model, heatWindow)} />

            <div className="stat-chart-grid" data-testid="stat-chart-grid">{charts}</div>
          </div>
        </div>
      </div>
      {tooltipNode ? (typeof document !== 'undefined' ? createPortal(tooltipNode, document.body) : tooltipNode) : null}
    </PaperPage>
  );
};

export default StatisticsScene;
