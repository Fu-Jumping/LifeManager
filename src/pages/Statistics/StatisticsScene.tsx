import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { DatePicker, Tooltip } from 'antd';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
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
import { greenhouseModalFloatingPanelClassNames } from '../../components/greenhouse-modal';
import type { StatisticsExportTemplate, StatisticsRangeType } from '../Statistics/exportLogic';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../assets/figma-greenhouse/figmaAssetManifest';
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

const statisticsAssets = figmaGreenhouseAssets.statistics;
const statisticsGroups = figmaGreenhouseAssetGroups.statistics;
const chartColors = ['#4e8748', '#7ca35d', '#d9a84e', '#6f9fb4', '#b56f8d', '#9a8d4f'];

const getAssetUrl = (fileName: keyof typeof statisticsAssets) => statisticsAssets[fileName];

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
  icon: keyof typeof statisticsGroups.metricIcons;
  tone?: string;
}> = ({ label, value, unit, icon, tone = 'green' }) => (
  <article className={`statistics-metric-card statistics-metric-card--${tone}`}>
    <div className="statistics-metric-card__inner">
      <p>{label}</p>
      <div className="statistics-metric-card__value">
        <img src={getAssetUrl(statisticsGroups.metricIcons[icon])} alt="" />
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
        <img src={getAssetUrl(statisticsGroups.chartDecorations.titlePlant)} alt="" />
        <strong>{title}</strong>
        {unit ? <span>{unit}</span> : null}
      </div>
      <div className="statistics-chart-card__plot">{children}</div>
    </div>
    <img className="statistics-chart-card__decor statistics-chart-card__decor--vine" src={getAssetUrl(statisticsGroups.chartDecorations.leftVine)} alt="" />
    <img className="statistics-chart-card__decor statistics-chart-card__decor--leaf" src={getAssetUrl(statisticsGroups.chartDecorations.sideLeaf)} alt="" />
  </article>
);

const EmptyChartState: React.FC<{ text: string }> = ({ text }) => (
  <div className="statistics-empty-state">{text}</div>
);

const TrendBarChart: React.FC<{ data: TrendPoint[]; name: string; unit?: string; color?: string; emptyText?: string }> = ({
  data,
  name,
  unit,
  color = '#4e8748',
  emptyText = '暂无趋势数据',
}) => {
  const hasData = data.some((item) => item.value > 0);
  if (!hasData) return <EmptyChartState text={emptyText} />;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 10, right: 18, bottom: 0, left: -10 }}>
        <CartesianGrid vertical={false} stroke="#dfe4cf" strokeDasharray="4 6" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: '#206236', fontSize: 12 }} />
        <YAxis tickLine={false} axisLine={false} tick={{ fill: '#78916d', fontSize: 12 }} />
        <RechartsTooltip formatter={(value) => [`${value}${unit ?? ''}`, name]} />
        <Bar dataKey="value" name={name} fill={color} radius={[8, 8, 3, 3]} barSize={28} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
};

const TrendLineChart: React.FC<{ data: TrendPoint[]; name: string; unit?: string; color?: string; emptyText?: string }> = ({
  data,
  name,
  unit,
  color = '#4e8748',
  emptyText = '暂无趋势数据',
}) => {
  const hasData = data.some((item) => item.value > 0);
  if (!hasData) return <EmptyChartState text={emptyText} />;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 12, right: 18, bottom: 0, left: -8 }}>
        <CartesianGrid vertical={false} stroke="#dfe4cf" strokeDasharray="4 6" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: '#206236', fontSize: 12 }} />
        <YAxis tickLine={false} axisLine={false} tick={{ fill: '#78916d', fontSize: 12 }} />
        <RechartsTooltip formatter={(value) => [`${value}${unit ?? ''}`, name]} />
        <Line dataKey="value" name={name} stroke={color} strokeWidth={3} dot={{ r: 4, fill: color }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
};

const DistributionPie: React.FC<{ data: DistributionPoint[]; unit?: string }> = ({ data, unit = '' }) => {
  if (!data.length) return <EmptyChartState text="暂无分布数据" />;

  return (
    <div className="statistics-pie-layout">
      <ResponsiveContainer width="52%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius="54%" outerRadius="78%" paddingAngle={2} isAnimationActive={false}>
            {data.map((entry, index) => (
              <Cell key={entry.name} fill={chartColors[index % chartColors.length]} />
            ))}
          </Pie>
          <RechartsTooltip formatter={(value) => [`${value}${unit}`, '数量']} />
        </PieChart>
      </ResponsiveContainer>
      <StatisticsScrollArea className="statistics-pie-legend" testId="statistics-legend-scroll">
        {data.map((item, index) => (
          <span key={item.name}>
            <i style={{ background: chartColors[index % chartColors.length] }} />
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

const OverviewScreen: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
  <div className="statistics-screen-grid statistics-screen-grid--overview">
    <div
      className="statistics-summary-band"
      data-summary-floor-asset={statisticsGroups.background.workspaceFloor}
    >
      <div className="statistics-summary-band__rail" />
      <div className="statistics-summary-band__cards">
        {model.overviewMetrics.slice(0, 4).map((metric) => (
          <StatisticsMetricCard key={metric.id} {...metric} icon={metric.icon as keyof typeof statisticsGroups.metricIcons} />
        ))}
      </div>
      <img className="statistics-summary-band__plant statistics-summary-band__plant--left" src={getAssetUrl(statisticsGroups.summaryDecorations[0])} alt="" />
      <img className="statistics-summary-band__plant statistics-summary-band__plant--mid-a" src={getAssetUrl(statisticsGroups.summaryDecorations[1])} alt="" />
      <img className="statistics-summary-band__plant statistics-summary-band__plant--mid-b" src={getAssetUrl(statisticsGroups.summaryDecorations[2])} alt="" />
      <img className="statistics-summary-band__plant statistics-summary-band__plant--right" src={getAssetUrl(statisticsGroups.summaryDecorations[5])} alt="" />
      <img className="statistics-summary-band__floor" src={getAssetUrl(statisticsGroups.background.workspaceFloor)} alt="" aria-hidden="true" />
    </div>
    <StatisticsChartCard title="专注趋势" unit="分钟">
      <TrendBarChart data={model.focusTrend} name="专注" unit="分钟" emptyText="暂无专注记录" />
    </StatisticsChartCard>
    <StatisticsChartCard title="习惯趋势" unit="%">
      <TrendLineChart data={model.habitTrend} name="习惯完成率" unit="%" color="#6b9c50" emptyText="暂无习惯打卡" />
    </StatisticsChartCard>
    <div className="statistics-overview-side">
      {model.overviewMetrics.slice(4, 6).map((metric) => (
        <StatisticsMetricCard key={metric.id} {...metric} icon={metric.icon as keyof typeof statisticsGroups.metricIcons} />
      ))}
      <StatisticsChartCard title="睡眠趋势" unit="小时" className="statistics-chart-card--compact-trend">
        <TrendLineChart data={model.sleepTrend} name="睡眠时长" unit="小时" color="#6f9fb4" emptyText="暂无睡眠记录" />
      </StatisticsChartCard>
    </div>
  </div>
);

const FocusSummaryScreen: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
  <div className="statistics-screen-grid statistics-screen-grid--focus">
    <div
      className="statistics-summary-band"
      data-summary-floor-asset={statisticsGroups.background.workspaceFloor}
    >
      <div className="statistics-summary-band__rail" />
      <div className="statistics-summary-band__cards">
        {model.focusMetrics.map((metric) => (
          <StatisticsMetricCard key={metric.id} {...metric} icon={metric.icon as keyof typeof statisticsGroups.metricIcons} />
        ))}
      </div>
      <img className="statistics-summary-band__plant statistics-summary-band__plant--left" src={getAssetUrl(statisticsGroups.summaryDecorations[0])} alt="" />
      <img className="statistics-summary-band__plant statistics-summary-band__plant--mid-a" src={getAssetUrl(statisticsGroups.summaryDecorations[1])} alt="" />
      <img className="statistics-summary-band__plant statistics-summary-band__plant--mid-b" src={getAssetUrl(statisticsGroups.summaryDecorations[3])} alt="" />
      <img className="statistics-summary-band__plant statistics-summary-band__plant--right" src={getAssetUrl(statisticsGroups.summaryDecorations[5])} alt="" />
      <img className="statistics-summary-band__floor" src={getAssetUrl(statisticsGroups.background.workspaceFloor)} alt="" aria-hidden="true" />
    </div>
    <StatisticsChartCard title="专注时长趋势" unit="（分钟）">
      <TrendBarChart data={model.focusTrend} name="专注时长" unit="分钟" emptyText="暂无专注记录" />
    </StatisticsChartCard>
    <StatisticsChartCard title="习惯打卡完成率趋势" unit="（%）">
      <TrendLineChart data={model.habitTrend} name="完成率" unit="%" color="#4e8748" emptyText="暂无习惯打卡" />
    </StatisticsChartCard>
  </div>
);

const FocusDetailScreen: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
  <div className="statistics-screen-grid statistics-screen-grid--two">
    <StatisticsChartCard title="专注内容分布" className="statistics-chart-card--large">
      <DistributionPie data={model.focusDistribution} unit="分钟" />
    </StatisticsChartCard>
    <StatisticsChartCard title="任务完成情况">
      <DistributionPie data={model.taskDistribution} />
    </StatisticsChartCard>
    <StatisticsChartCard title="习惯打卡趋势" unit="（%）">
      <TrendLineChart data={model.habitTrend} name="完成率" unit="%" emptyText="暂无习惯打卡" />
    </StatisticsChartCard>
  </div>
);

const ProgressSummaryScreen: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
  <div className="statistics-screen-grid statistics-screen-grid--progress">
    <section className="statistics-progress-kpis">
      <div className="statistics-section-title">
        <img src={getAssetUrl(statisticsGroups.progressDecorations.sectionPlant)} alt="" />
        <h2>进度追踪</h2>
      </div>
      {model.progressMetrics.map((metric) => (
        <article className={`statistics-progress-kpi statistics-progress-kpi--${metric.tone}`} key={metric.id}>
          <div>
            <img src={getAssetUrl(statisticsGroups.metricIcons[metric.icon as keyof typeof statisticsGroups.metricIcons])} alt="" />
            <span>{metric.title}</span>
            <strong>{metric.value}</strong>
          </div>
          <img src={getAssetUrl(
            metric.tone === 'green'
              ? statisticsGroups.progressDecorations.countPlant
              : metric.tone === 'blue'
                ? statisticsGroups.progressDecorations.durationPlant
                : statisticsGroups.progressDecorations.dayPlant,
          )} alt="" />
        </article>
      ))}
    </section>
    <StatisticsChartCard title="贡献热力图(最近半年)" className="statistics-chart-card--heatmap">
      <Heatmap model={model} />
    </StatisticsChartCard>
  </div>
);

const ProgressDetailScreen: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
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
            <i><b style={{ width: `${Math.min(100, project.percent)}%`, background: project.color || undefined }} /></i>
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

const SleepSummaryScreen: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
  <div className="statistics-screen-grid statistics-screen-grid--sleep">
    <div className="statistics-metric-column">
      {model.sleepMetrics.map((metric) => (
        <StatisticsMetricCard key={metric.id} {...metric} icon={metric.icon as keyof typeof statisticsGroups.metricIcons} />
      ))}
    </div>
    <StatisticsChartCard title="睡眠趋势与质量" className="statistics-chart-card--large">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={model.sleepTrend} margin={{ top: 12, right: 18, bottom: 0, left: -8 }}>
          <CartesianGrid vertical={false} stroke="#dfe4cf" strokeDasharray="4 6" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: '#206236', fontSize: 12 }} />
          <YAxis yAxisId="left" tickLine={false} axisLine={false} tick={{ fill: '#78916d', fontSize: 12 }} />
          <YAxis yAxisId="right" orientation="right" domain={[0, 5]} tickLine={false} axisLine={false} tick={{ fill: '#78916d', fontSize: 12 }} />
          <RechartsTooltip />
          <Line yAxisId="left" dataKey="value" name="时长(h)" stroke="#6f9fb4" strokeWidth={3} dot={{ r: 4 }} isAnimationActive={false} />
          <Line yAxisId="right" dataKey="quality" name="质量" stroke="#d9a84e" strokeWidth={3} dot={{ r: 4 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </StatisticsChartCard>
  </div>
);

const SleepDetailScreen: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
  <div className="statistics-screen-grid statistics-screen-grid--two">
    <StatisticsChartCard title="睡眠质量走势">
      <TrendLineChart data={model.sleepTrend.map((item) => ({ ...item, value: item.quality }))} name="质量" color="#d9a84e" emptyText="暂无睡眠记录" />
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

const DietSummaryScreen: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
  <div className="statistics-screen-grid statistics-screen-grid--diet">
    <div
      className="statistics-summary-band statistics-summary-band--compact"
      data-summary-floor-asset={statisticsGroups.background.workspaceFloor}
    >
      <div className="statistics-summary-band__rail" />
      <div className="statistics-summary-band__cards">
        {model.dietMetrics.map((metric) => (
          <StatisticsMetricCard key={metric.id} {...metric} icon={metric.icon as keyof typeof statisticsGroups.metricIcons} />
        ))}
      </div>
      <img className="statistics-summary-band__plant statistics-summary-band__plant--left" src={getAssetUrl(statisticsGroups.summaryDecorations[0])} alt="" />
      <img className="statistics-summary-band__plant statistics-summary-band__plant--right" src={getAssetUrl(statisticsGroups.summaryDecorations[5])} alt="" />
      <img className="statistics-summary-band__floor" src={getAssetUrl(statisticsGroups.background.workspaceFloor)} alt="" aria-hidden="true" />
    </div>
    <StatisticsChartCard title="饮水趋势" unit="ml" className="statistics-chart-card--large">
      <TrendBarChart data={model.waterTrend} name="饮水量" unit="ml" color="#6f9fb4" emptyText="暂无饮水记录" />
    </StatisticsChartCard>
  </div>
);

const DietDetailScreen: React.FC<{ model: StatisticsViewModel }> = ({ model }) => (
  <div className="statistics-screen-grid statistics-screen-grid--three">
    <StatisticsChartCard title="食材类型">
      <DistributionPie data={model.ingredientDistribution} />
    </StatisticsChartCard>
    <StatisticsChartCard title="饮食来源">
      <DistributionPie data={model.foodSourceDistribution} />
    </StatisticsChartCard>
    <StatisticsChartCard title="用餐感受">
      <DistributionPie data={model.feelingDistribution} />
    </StatisticsChartCard>
  </div>
);

const renderScreen = (screenId: StatisticsScreenId, model: StatisticsViewModel) => {
  switch (screenId) {
    case 'overview':
      return <OverviewScreen model={model} />;
    case 'focus-summary':
      return <FocusSummaryScreen model={model} />;
    case 'focus-detail':
      return <FocusDetailScreen model={model} />;
    case 'progress-summary':
      return <ProgressSummaryScreen model={model} />;
    case 'progress-detail':
      return <ProgressDetailScreen model={model} />;
    case 'progress-heatmap':
      return (
        <StatisticsChartCard title="贡献热力图(最近半年)" className="statistics-chart-card--fullscreen-heatmap">
          <Heatmap model={model} />
        </StatisticsChartCard>
      );
    case 'sleep-summary':
      return <SleepSummaryScreen model={model} />;
    case 'sleep-detail':
      return <SleepDetailScreen model={model} />;
    case 'diet-summary':
      return <DietSummaryScreen model={model} />;
    case 'diet-detail':
      return <DietDetailScreen model={model} />;
    default:
      return <OverviewScreen model={model} />;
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
  const rangeTypes: Array<[StatisticsRangeType, string]> = [
    ['today', '今日'],
    ['week', '本周'],
    ['month', '本月'],
    ['custom', '自定义'],
  ];
  const activeCategory = getStatisticsCategory(activeCategoryKey);
  const activeCategoryIndex = Math.max(0, STATISTICS_CATEGORIES.findIndex((category) => category.key === activeCategoryKey));
  const datePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };
  const activeRangeIndex = Math.max(0, rangeTypes.findIndex(([value]) => value === rangeType));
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
          classNames={datePickerClassNames}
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
          classNames={datePickerClassNames}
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
        classNames={datePickerClassNames}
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
    <div
      className="statistics-figma-scene"
      data-testid="statistics-figma-scene"
      data-background-source="app-shared-greenhouse"
      data-background-asset="daily-summary-garden/garden-ground.png"
    >
      <section className="statistics-workspace" data-testid="statistics-workspace">
        <header className="statistics-topbar" data-testid="statistics-topbar">
          <div className="statistics-topbar__range">
            <div
              className="statistics-range-tabs"
              role="radiogroup"
              aria-label="统计区间"
              style={{
                '--statistics-range-index': activeRangeIndex,
                '--statistics-range-count': rangeTypes.length,
              } as React.CSSProperties}
            >
              <span
                className="statistics-range-tabs__thumb"
                data-testid="statistics-range-tabs-thumb"
                aria-hidden="true"
              />
              {rangeTypes.map(([value, label]) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={rangeType === value}
                  className={rangeType === value ? 'is-active' : ''}
                  key={value}
                  onClick={() => onRangeTypeChange(value as StatisticsRangeType)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div
              className={`statistics-range-picker statistics-range-picker--${rangeType}`}
              data-testid="statistics-range-picker"
            >
              {renderRangePicker()}
            </div>
          </div>
          <nav
            className="statistics-category-nav"
            data-testid="statistics-category-nav"
            aria-label="统计分类"
            style={{
              '--statistics-category-index': activeCategoryIndex,
              '--statistics-category-count': STATISTICS_CATEGORIES.length,
            } as React.CSSProperties}
          >
            <span className="statistics-category-nav__thumb" aria-hidden="true" />
            {STATISTICS_CATEGORIES.map((category) => {
              const iconAsset = statisticsGroups.categoryNav[category.iconKey];
              return (
                <React.Fragment key={category.key}>
                  <Tooltip title={category.fullLabel}>
                    <button
                      type="button"
                      className={activeCategoryKey === category.key ? 'is-active' : ''}
                      aria-label={category.fullLabel}
                      onClick={() => switchCategory(category.key)}
                    >
                      <img src={getAssetUrl(iconAsset)} data-asset-name={iconAsset} alt="" />
                      <span>{category.shortLabel}</span>
                    </button>
                  </Tooltip>
                </React.Fragment>
              );
            })}
          </nav>
          <button
            type="button"
            className="statistics-export-button"
            data-testid="statistics-export-button"
            onClick={onExport}
          >
            <img src={getAssetUrl(statisticsGroups.topBar.exportIcon)} data-asset-name={statisticsGroups.topBar.exportIcon} alt="" aria-hidden="true" />
            导出统计图
          </button>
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
                {renderScreen(screenId, model)}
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
      </section>
    </div>
  );
};

export default StatisticsScene;
