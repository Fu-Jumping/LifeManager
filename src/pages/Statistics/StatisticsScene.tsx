import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { DatePicker, Tooltip } from 'antd';
import { DownloadOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';

import type { DBData } from '../../types';
import type { StatisticsExportTemplate, StatisticsRangeType } from './exportLogic';
import { PaperButton, PaperPage } from '../../components/paper';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import { buildStatisticsViewModel } from './statisticsMetrics';
import type { StatisticsViewModel, DistributionPoint, TrendPoint } from './statisticsMetrics';
import {
  getStatisticsCategory,
  getStatisticsScreenLabel,
  STATISTICS_CATEGORIES,
  type StatisticsCategoryKey,
  type StatisticsScreenId,
} from './statisticsPageModel';
import type { StatisticsDateRange } from './statisticsRange';
import { formatStatisticsRangeLabel } from './statisticsRange';
import './StatisticsScene.css';

const { RangePicker } = DatePicker;

type StatisticsSceneProps = {
  data: DBData;
  rangeType: StatisticsRangeType;
  dateRange: StatisticsDateRange;
  onRangeTypeChange: (rangeType: StatisticsRangeType) => void;
  onDateRangeChange: (dateRange: StatisticsDateRange) => void;
  onExport: () => void;
  exportTemplate?: StatisticsExportTemplate | null;
  startOfWeek: 0 | 1;
};

// 纸面图表的中性色；强调色始终来自 --lm-paper-accent，不随主题复制第二套色板。
const PAPER_ACCENT_FALLBACK = '#2A8851';
const NEUTRAL_CHART_COLORS = ['#8A8F85', '#B4B9B0', '#D4D8D1', '#9DA395', '#C6CBC3', '#E0E3DE'];
const AXIS_LABEL_COLOR = '#6F736C';
const GRID_LINE_COLOR = '#E3E1DC';

const readPaperAccent = (): string => {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return PAPER_ACCENT_FALLBACK;
  }
  const value = window.getComputedStyle(document.documentElement)
    .getPropertyValue('--lm-paper-accent')
    .trim();
  return value || PAPER_ACCENT_FALLBACK;
};

// 主题通过 documentElement 的 data-theme 切换；属性变化时重读一次 token。
const usePaperAccent = (): string => {
  const [accent, setAccent] = useState(readPaperAccent);

  useEffect(() => {
    const sync = () => setAccent(readPaperAccent());
    const observer = typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(sync);
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style'],
    });
    window.addEventListener('resize', sync);
    sync();
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, []);

  return accent;
};

type PaperSegmentOption<T extends string> = {
  value: T;
  label: React.ReactNode;
  ariaLabel: string;
};

function PaperSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
  testId,
}: {
  options: PaperSegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  testId?: string;
}) {
  return (
    <div
      className={`statistics-segmented ${className}`.trim()}
      role="tablist"
      aria-label={ariaLabel}
      data-testid={testId}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={option.ariaLabel}
            className={`statistics-segmented__button${selected ? ' is-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

const StatisticsScrollArea: React.FC<{
  children: React.ReactNode;
  className?: string;
  testId: string;
}> = ({ children, className, testId }) => {
  const scrollbar = useTransientScrollbar();

  return (
    <div
      className={`statistics-scroll-area ${scrollbar.scrollbarClassName}${className ? ` ${className}` : ''}`}
      data-testid={testId}
      onScroll={scrollbar.handleScroll}
    >
      {children}
    </div>
  );
};

const StatisticsMetricCard: React.FC<{
  label: string;
  value: string;
  unit?: string;
  metricId: string;
}> = ({ label, value, unit, metricId }) => (
  <article className="statistics-metric-card" data-metric-id={metricId}>
    <div className="statistics-metric-card__inner">
      <p>{label}</p>
      <div className="statistics-metric-card__value">
        <strong>{value}</strong>
        {unit ? <span>{unit}</span> : null}
      </div>
    </div>
  </article>
);

const StatisticsChartCard: React.FC<{
  title: string;
  unit?: string;
  children: React.ReactNode;
  className?: string;
}> = ({ title, unit, children, className }) => (
  <article
    className={`statistics-chart-card${className ? ` ${className}` : ''}`}
    data-chart-title={title}
  >
    <div className="statistics-chart-card__inner">
      <div className="statistics-chart-card__title">
        <strong>{title}</strong>
        {unit ? <span>{unit}</span> : null}
      </div>
      <div className="statistics-chart-card__plot">{children}</div>
    </div>
  </article>
);

const EmptyChartState: React.FC<{ text: string }> = ({ text }) => (
  <div className="statistics-empty-state">{text}</div>
);

const TrendBarChart: React.FC<{
  data: TrendPoint[];
  name: string;
  unit?: string;
  color?: string;
  emptyText?: string;
}> = ({
  data,
  name,
  unit,
  color = PAPER_ACCENT_FALLBACK,
  emptyText = '暂无趋势数据',
}) => {
  const hasData = data.some((item) => item.value > 0);
  if (!hasData) return <EmptyChartState text={emptyText} />;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 10, right: 18, bottom: 0, left: -10 }}>
        <CartesianGrid vertical={false} stroke={GRID_LINE_COLOR} strokeDasharray="4 6" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: AXIS_LABEL_COLOR, fontSize: 12 }} />
        <YAxis tickLine={false} axisLine={false} tick={{ fill: AXIS_LABEL_COLOR, fontSize: 12 }} />
        <RechartsTooltip formatter={(value) => [`${value}${unit ?? ''}`, name]} />
        <Bar dataKey="value" name={name} fill={color} radius={[6, 6, 2, 2]} barSize={28} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
};

const TrendLineChart: React.FC<{
  data: TrendPoint[];
  name: string;
  unit?: string;
  color?: string;
  emptyText?: string;
}> = ({
  data,
  name,
  unit,
  color = PAPER_ACCENT_FALLBACK,
  emptyText = '暂无趋势数据',
}) => {
  const hasData = data.some((item) => item.value > 0);
  if (!hasData) return <EmptyChartState text={emptyText} />;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 12, right: 18, bottom: 0, left: -8 }}>
        <CartesianGrid vertical={false} stroke={GRID_LINE_COLOR} strokeDasharray="4 6" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: AXIS_LABEL_COLOR, fontSize: 12 }} />
        <YAxis tickLine={false} axisLine={false} tick={{ fill: AXIS_LABEL_COLOR, fontSize: 12 }} />
        <RechartsTooltip formatter={(value) => [`${value}${unit ?? ''}`, name]} />
        <Line dataKey="value" name={name} stroke={color} strokeWidth={3} dot={{ r: 4, fill: color }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
};

const DistributionPie: React.FC<{
  data: DistributionPoint[];
  unit?: string;
  accent: string;
}> = ({ data, unit = '', accent }) => {
  if (!data.length) return <EmptyChartState text="暂无分布数据" />;

  const colors = [accent, ...NEUTRAL_CHART_COLORS];

  return (
    <div className="statistics-pie-layout">
      <ResponsiveContainer width="52%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius="54%" outerRadius="78%" paddingAngle={2} isAnimationActive={false}>
            {data.map((entry, index) => (
              <Cell key={entry.name} fill={colors[index % colors.length]} />
            ))}
          </Pie>
          <RechartsTooltip formatter={(value) => [`${value}${unit}`, '数量']} />
        </PieChart>
      </ResponsiveContainer>
      <StatisticsScrollArea className="statistics-pie-legend" testId="statistics-legend-scroll">
        {data.map((item, index) => (
          <span key={item.name}>
            <i style={{ background: colors[index % colors.length] }} />
            <b>{item.name}</b>
            <em>{item.value}{unit}</em>
          </span>
        ))}
      </StatisticsScrollArea>
    </div>
  );
};

const Heatmap: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
  <StatisticsScrollArea className="statistics-heatmap-scroll" testId="statistics-heatmap-scroll">
    <div className="statistics-heatmap-grid" data-testid="statistics-heatmap-grid">
      {model.heatmapCells.map((cell) => (
        <span
          key={cell.date}
          title={`${cell.date}: ${cell.value}`}
          data-level={cell.level}
          aria-label={`${cell.date} ${cell.value}`}
        />
      ))}
    </div>
  </StatisticsScrollArea>
);

const OverviewScreen: React.FC<{ model: StatisticsViewModel; accent: string }> = ({ model, accent }) => (
  <div className="statistics-screen-grid statistics-screen-grid--overview">
    <div className="statistics-summary-band">
      <div className="statistics-summary-band__cards">
        {model.overviewMetrics.slice(0, 4).map((metric) => (
          <StatisticsMetricCard key={metric.id} metricId={metric.id} label={metric.label} value={metric.value} unit={metric.unit} />
        ))}
      </div>
    </div>
    <StatisticsChartCard title="专注趋势" unit="分钟">
      <TrendBarChart data={model.focusTrend} name="专注" unit="分钟" color={accent} emptyText="暂无专注记录" />
    </StatisticsChartCard>
    <StatisticsChartCard title="习惯趋势" unit="%">
      <TrendLineChart data={model.habitTrend} name="习惯完成率" unit="%" color={accent} emptyText="暂无习惯打卡" />
    </StatisticsChartCard>
    <div className="statistics-overview-side">
      {model.overviewMetrics.slice(4, 6).map((metric) => (
        <StatisticsMetricCard key={metric.id} metricId={metric.id} label={metric.label} value={metric.value} unit={metric.unit} />
      ))}
      <StatisticsChartCard title="睡眠趋势" unit="小时" className="statistics-chart-card--compact-trend">
        <TrendLineChart data={model.sleepTrend} name="睡眠时长" unit="小时" color={NEUTRAL_CHART_COLORS[0]} emptyText="暂无睡眠记录" />
      </StatisticsChartCard>
    </div>
  </div>
);

const FocusSummaryScreen: React.FC<{ model: StatisticsViewModel; accent: string }> = ({ model, accent }) => (
  <div className="statistics-screen-grid statistics-screen-grid--focus">
    <div className="statistics-summary-band">
      <div className="statistics-summary-band__cards statistics-summary-band__cards--four">
        {model.focusMetrics.map((metric) => (
          <StatisticsMetricCard key={metric.id} metricId={metric.id} label={metric.label} value={metric.value} unit={metric.unit} />
        ))}
      </div>
    </div>
    <StatisticsChartCard title="专注时长趋势" unit="（分钟）">
      <TrendBarChart data={model.focusTrend} name="专注时长" unit="分钟" color={accent} emptyText="暂无专注记录" />
    </StatisticsChartCard>
    <StatisticsChartCard title="习惯打卡完成率趋势" unit="（%）">
      <TrendLineChart data={model.habitTrend} name="完成率" unit="%" color={accent} emptyText="暂无习惯打卡" />
    </StatisticsChartCard>
  </div>
);

const FocusDetailScreen: React.FC<{ model: StatisticsViewModel; accent: string }> = ({ model, accent }) => (
  <div className="statistics-screen-grid statistics-screen-grid--two">
    <StatisticsChartCard title="专注内容分布" className="statistics-chart-card--large">
      <DistributionPie data={model.focusDistribution} unit="分钟" accent={accent} />
    </StatisticsChartCard>
    <StatisticsChartCard title="任务完成情况">
      <DistributionPie data={model.taskDistribution} accent={accent} />
    </StatisticsChartCard>
    <StatisticsChartCard title="习惯打卡趋势" unit="（%）">
      <TrendLineChart data={model.habitTrend} name="完成率" unit="%" color={accent} emptyText="暂无习惯打卡" />
    </StatisticsChartCard>
  </div>
);

const ProgressSummaryScreen: React.FC<{ model: StatisticsViewModel; accent: string }> = ({ model, accent }) => (
  <div className="statistics-screen-grid statistics-screen-grid--progress">
    <section className="statistics-progress-kpis">
      <div className="statistics-section-title">
        <h2>进度追踪</h2>
      </div>
      {model.progressMetrics.map((metric) => (
        <article className={`statistics-progress-kpi statistics-progress-kpi--${metric.tone}`} key={metric.id}>
          <div>
            <span>{metric.title}</span>
            <strong>{metric.value}</strong>
          </div>
        </article>
      ))}
    </section>
    <StatisticsChartCard title="贡献热力图(最近半年)" className="statistics-chart-card--heatmap">
      <Heatmap model={model} />
    </StatisticsChartCard>
  </div>
);

const ProgressDetailScreen: React.FC<{ model: StatisticsViewModel; accent: string }> = ({ model, accent }) => (
  <div className="statistics-screen-grid statistics-screen-grid--two">
    <article className="statistics-detail-card">
      <h3>项目明细</h3>
      <StatisticsScrollArea testId="statistics-project-list-scroll">
        {model.progressProjects.length ? model.progressProjects.map((project) => (
          <div className="statistics-project-row" key={project.id}>
            <div>
              <strong style={{ color: project.color || undefined }}>{project.title}</strong>
              <span>{project.kindLabel} · {project.statusLabel}</span>
            </div>
            <em>{project.progressText}</em>
            <i><b style={{ width: `${Math.min(100, project.percent)}%`, background: project.color || accent }} /></i>
          </div>
        )) : <EmptyChartState text="暂无项目数据" />}
      </StatisticsScrollArea>
    </article>
    <article className="statistics-detail-card">
      <h3>进度记录</h3>
      <StatisticsScrollArea testId="statistics-progress-records-scroll">
        {model.progressRecords.length ? model.progressRecords.map((record) => (
          <div className="statistics-record-row" key={record.id}>
            <strong>{record.date}</strong>
            <span>{record.delta} {record.unitType === 'minute' ? '分钟' : record.unitType === 'day' ? '天' : '次'}</span>
            <em>{record.note || '无备注'}</em>
          </div>
        )) : <EmptyChartState text="暂无进度记录" />}
      </StatisticsScrollArea>
    </article>
  </div>
);

const SleepSummaryScreen: React.FC<{ model: StatisticsViewModel; accent: string }> = ({ model, accent }) => (
  <div className="statistics-screen-grid statistics-screen-grid--sleep">
    <div className="statistics-metric-column">
      {model.sleepMetrics.map((metric) => (
        <StatisticsMetricCard key={metric.id} metricId={metric.id} label={metric.label} value={metric.value} unit={metric.unit} />
      ))}
    </div>
    <StatisticsChartCard title="睡眠趋势与质量" className="statistics-chart-card--large">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={model.sleepTrend} margin={{ top: 12, right: 18, bottom: 0, left: -8 }}>
          <CartesianGrid vertical={false} stroke={GRID_LINE_COLOR} strokeDasharray="4 6" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: AXIS_LABEL_COLOR, fontSize: 12 }} />
          <YAxis yAxisId="left" tickLine={false} axisLine={false} tick={{ fill: AXIS_LABEL_COLOR, fontSize: 12 }} />
          <YAxis yAxisId="right" orientation="right" domain={[0, 5]} tickLine={false} axisLine={false} tick={{ fill: AXIS_LABEL_COLOR, fontSize: 12 }} />
          <RechartsTooltip />
          <Line yAxisId="left" dataKey="value" name="时长(h)" stroke={accent} strokeWidth={3} dot={{ r: 4 }} isAnimationActive={false} />
          <Line yAxisId="right" dataKey="quality" name="质量" stroke={NEUTRAL_CHART_COLORS[0]} strokeWidth={3} dot={{ r: 4 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </StatisticsChartCard>
  </div>
);

const SleepDetailScreen: React.FC<{ model: StatisticsViewModel; accent: string }> = ({ model, accent }) => (
  <div className="statistics-screen-grid statistics-screen-grid--two">
    <StatisticsChartCard title="睡眠质量走势">
      <TrendLineChart data={model.sleepTrend.map((item) => ({ ...item, value: item.quality }))} name="质量" color={accent} emptyText="暂无睡眠记录" />
    </StatisticsChartCard>
    <article className="statistics-detail-card">
      <h3>影响因素</h3>
      <StatisticsScrollArea testId="statistics-factor-list-scroll">
        {model.sleepFactors.length ? model.sleepFactors.map((factor) => (
          <div className="statistics-factor-row" key={factor.name}>
            <strong>{factor.name}</strong>
            <span>{factor.diff > 0 ? '+' : ''}{factor.diff}</span>
            <em>{factor.count} 次</em>
          </div>
        )) : <EmptyChartState text="暂无足够影响因素" />}
      </StatisticsScrollArea>
    </article>
  </div>
);

const DietSummaryScreen: React.FC<{ model: StatisticsViewModel; accent: string }> = ({ model, accent }) => (
  <div className="statistics-screen-grid statistics-screen-grid--diet">
    <div className="statistics-summary-band statistics-summary-band--compact">
      <div className="statistics-summary-band__cards statistics-summary-band__cards--four">
        {model.dietMetrics.map((metric) => (
          <StatisticsMetricCard key={metric.id} metricId={metric.id} label={metric.label} value={metric.value} unit={metric.unit} />
        ))}
      </div>
    </div>
    <StatisticsChartCard title="饮水趋势" unit="ml" className="statistics-chart-card--large">
      <TrendBarChart data={model.waterTrend} name="饮水量" unit="ml" color={accent} emptyText="暂无饮水记录" />
    </StatisticsChartCard>
  </div>
);

const DietDetailScreen: React.FC<{ model: StatisticsViewModel; accent: string }> = ({ model, accent }) => (
  <div className="statistics-screen-grid statistics-screen-grid--three">
    <StatisticsChartCard title="食材类型">
      <DistributionPie data={model.ingredientDistribution} accent={accent} />
    </StatisticsChartCard>
    <StatisticsChartCard title="饮食来源">
      <DistributionPie data={model.foodSourceDistribution} accent={accent} />
    </StatisticsChartCard>
    <StatisticsChartCard title="用餐感受">
      <DistributionPie data={model.feelingDistribution} accent={accent} />
    </StatisticsChartCard>
  </div>
);

const renderScreen = (screenId: StatisticsScreenId, model: StatisticsViewModel, accent: string) => {
  switch (screenId) {
    case 'overview':
      return <OverviewScreen model={model} accent={accent} />;
    case 'focus-summary':
      return <FocusSummaryScreen model={model} accent={accent} />;
    case 'focus-detail':
      return <FocusDetailScreen model={model} accent={accent} />;
    case 'progress-summary':
      return <ProgressSummaryScreen model={model} accent={accent} />;
    case 'progress-detail':
      return <ProgressDetailScreen model={model} accent={accent} />;
    case 'progress-heatmap':
      return (
        <StatisticsChartCard title="贡献热力图(最近半年)" className="statistics-chart-card--fullscreen-heatmap">
          <Heatmap model={model} />
        </StatisticsChartCard>
      );
    case 'sleep-summary':
      return <SleepSummaryScreen model={model} accent={accent} />;
    case 'sleep-detail':
      return <SleepDetailScreen model={model} accent={accent} />;
    case 'diet-summary':
      return <DietSummaryScreen model={model} accent={accent} />;
    case 'diet-detail':
      return <DietDetailScreen model={model} accent={accent} />;
    default:
      return <OverviewScreen model={model} accent={accent} />;
  }
};

const isFormFieldTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], .ant-picker, .ant-select'));
};

const StatisticsScene: React.FC<StatisticsSceneProps> = ({
  data,
  rangeType,
  dateRange,
  onRangeTypeChange,
  onDateRangeChange,
  onExport,
  startOfWeek,
}) => {
  const [activeCategoryKey, setActiveCategoryKey] = useState<StatisticsCategoryKey>('all');
  const [pageIndex, setPageIndex] = useState(0);
  const accent = usePaperAccent();
  const rangeTypes: Array<[StatisticsRangeType, string]> = [
    ['today', '今日'],
    ['week', '本周'],
    ['month', '本月'],
    ['custom', '自定义'],
  ];
  const activeCategory = getStatisticsCategory(activeCategoryKey);
  const activeScreens = activeCategory.screens;
  const activeScreenId = activeScreens[Math.min(pageIndex, activeScreens.length - 1)] ?? 'overview';
  const rangeLabel = useMemo(() => formatStatisticsRangeLabel(rangeType, dateRange), [dateRange, rangeType]);
  const model = useMemo(() => buildStatisticsViewModel({ data, dateRange, rangeLabel }), [data, dateRange, rangeLabel]);

  const switchCategory = useCallback((categoryKey: StatisticsCategoryKey) => {
    setActiveCategoryKey(categoryKey);
    setPageIndex(0);
  }, []);

  const goPrev = useCallback(() => {
    setPageIndex((current) => Math.max(0, current - 1));
  }, []);

  const goNext = useCallback(() => {
    setPageIndex((current) => Math.min(activeScreens.length - 1, current + 1));
  }, [activeScreens.length]);

  const renderRangePicker = () => {
    if (rangeType === 'today') {
      return <span data-testid="statistics-range-label">{rangeLabel}</span>;
    }

    if (rangeType === 'week') {
      return (
        <DatePicker
          picker="week"
          value={dateRange[0]}
          format={(value) => (value ? `${value.format('YYYY')} 第 ${value.isoWeek()} 周` : '')}
          onChange={(value) => {
            if (!value) return;
            const start = startOfWeek === 1
              ? value.startOf('isoWeek')
              : value.startOf('day').subtract(value.day(), 'day');
            onDateRangeChange([start, start.add(6, 'day').endOf('day')]);
          }}
          allowClear={false}
        />
      );
    }

    if (rangeType === 'month') {
      return (
        <DatePicker
          picker="month"
          value={dateRange[0]}
          format="YYYY 年 MM 月"
          onChange={(value) => {
            if (value) onDateRangeChange([value.startOf('month'), value.endOf('month')]);
          }}
          allowClear={false}
        />
      );
    }

    return (
      <RangePicker
        value={dateRange}
        format="YYYY-MM-DD"
        onChange={(value) => {
          if (value?.[0] && value[1]) onDateRangeChange([value[0].startOf('day'), value[1].endOf('day')]);
        }}
        allowClear={false}
      />
    );
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isFormFieldTarget(event.target)) return;
      if (event.key === 'ArrowLeft') {
        goPrev();
      } else if (event.key === 'ArrowRight') {
        goNext();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [goNext, goPrev]);

  return (
    <PaperPage
      variant="workbench"
      className="statistics-figma-scene"
      data-testid="statistics-figma-scene"
      data-surface="paper"
      data-category={activeCategoryKey}
    >
      <div className="statistics-workspace" data-testid="statistics-workspace">
        <header className="statistics-topbar" data-testid="statistics-topbar">
          <div className="statistics-topbar__range">
            <PaperSegmentedControl
              className="statistics-range-tabs"
              options={rangeTypes.map(([value, label]) => ({ value, label, ariaLabel: label }))}
              value={rangeType}
              onChange={(value) => onRangeTypeChange(value as StatisticsRangeType)}
              ariaLabel="统计区间"
              testId="statistics-range-tabs"
            />
            <div
              className={`statistics-range-picker statistics-range-picker--${rangeType}`}
              data-testid="statistics-range-picker"
            >
              {renderRangePicker()}
            </div>
          </div>
          <PaperSegmentedControl
            className="statistics-category-nav"
            options={STATISTICS_CATEGORIES.map((category) => ({
              value: category.key,
              label: (
                <Tooltip title={category.fullLabel}>
                  <span data-short-label={category.shortLabel}>{category.shortLabel}</span>
                </Tooltip>
              ),
              ariaLabel: category.fullLabel,
            }))}
            value={activeCategoryKey}
            onChange={switchCategory}
            ariaLabel="统计分类"
            testId="statistics-category-nav"
          />
          <PaperButton
            type="primary"
            icon={<DownloadOutlined />}
            className="statistics-export-button"
            data-testid="statistics-export-button"
            onClick={onExport}
          >
            导出统计图
          </PaperButton>
        </header>

        <main
          className="statistics-stage"
          data-testid="statistics-horizontal-stage"
          data-active-category={activeCategoryKey}
        >
          <button className="statistics-stage__arrow statistics-stage__arrow--left" type="button" onClick={goPrev} disabled={pageIndex === 0} aria-label="上一屏">
            <LeftOutlined />
          </button>
          <div
            className="statistics-stage__track"
            style={{ transform: `translateX(-${pageIndex * 100}%)` }}
            data-active-category={activeCategoryKey}
          >
            {activeScreens.map((screenId) => (
              <section className="statistics-page-shell" data-testid="statistics-page-shell" data-screen-id={screenId} key={screenId}>
                {renderScreen(screenId, model, accent)}
              </section>
            ))}
          </div>
          <button className="statistics-stage__arrow statistics-stage__arrow--right" type="button" onClick={goNext} disabled={pageIndex >= activeScreens.length - 1} aria-label="下一屏">
            <RightOutlined />
          </button>
        </main>

        <footer className="statistics-section-pager" data-testid="statistics-section-pager">
          <span>{activeCategory.fullLabel}</span>
          <strong>{getStatisticsScreenLabel(activeScreenId)}</strong>
          <div>
            {activeScreens.map((screenId, index) => (
              <button
                type="button"
                aria-label={`分页：${activeCategory.fullLabel}第 ${index + 1} 屏`}
                className={index === pageIndex ? 'is-active' : ''}
                onClick={() => setPageIndex(index)}
                key={screenId}
              />
            ))}
          </div>
        </footer>
      </div>
    </PaperPage>
  );
};

export default StatisticsScene;
