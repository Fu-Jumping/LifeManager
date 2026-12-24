import { useId } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AgentMiniChartSeries,
  AgentMiniChartSpec,
} from '../../types/aiWorkbench';
import './chatRichContent.css';

/** AI 对话内置迷你图表卡片默认色板，沿用纸面主题 --chart-c1..c6。 */
const DEFAULT_SERIES_COLORS = [
  'var(--chart-c1, #2A8851)',
  'var(--chart-c2, #7A8B74)',
  'var(--chart-c3, #B08963)',
  'var(--chart-c4, #567D9C)',
  'var(--chart-c5, #8F7BA8)',
  'var(--chart-c6, #C07A58)',
];

const SAFE_COLOR_PATTERN = /^[#a-zA-Z0-9(),.\s%_-]+$/;

const AXIS_TICK_STYLE = {
  fontSize: 12,
  fill: 'var(--awb-text-muted, var(--lm-paper-text-secondary, rgba(27, 28, 26, 0.7)))',
};

const TOOLTIP_CONTENT_STYLE = {
  backgroundColor: 'var(--awb-surface-elevated, var(--lm-paper-surface-elevated, #ffffff))',
  borderColor: 'var(--awb-border, var(--lm-paper-line, rgba(27, 28, 26, 0.1)))',
  borderRadius: '8px',
  color: 'var(--awb-text, var(--lm-paper-text, #1b1c1a))',
  fontSize: '12px',
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseSeriesItem = (item: unknown): AgentMiniChartSeries | null => {
  if (!isPlainObject(item)) {
    return null;
  }
  if (typeof item.key !== 'string' || item.key.trim().length === 0) {
    return null;
  }
  if (typeof item.label !== 'string' || item.label.trim().length === 0) {
    return null;
  }
  if (item.color !== undefined && item.color !== null && typeof item.color !== 'string') {
    return null;
  }
  if (item.unit !== undefined && item.unit !== null && typeof item.unit !== 'string') {
    return null;
  }

  const normalized: AgentMiniChartSeries = {
    key: item.key.trim(),
    label: item.label.trim(),
  };

  if (typeof item.color === 'string' && item.color.trim().length > 0) {
    const trimmedColor = item.color.trim();
    if (!SAFE_COLOR_PATTERN.test(trimmedColor)) {
      return null;
    }
    normalized.color = trimmedColor;
  }

  if (typeof item.unit === 'string' && item.unit.trim().length > 0) {
    normalized.unit = item.unit.trim();
  }

  return normalized;
};

const parseDataRecord = (
  row: unknown,
  seriesKeys: ReadonlySet<string>,
): Record<string, string | number | null> | null => {
  if (!isPlainObject(row)) {
    return null;
  }

  const normalized: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    if (seriesKeys.has(key)) {
      if (value === undefined) {
        continue;
      }
      if (value === null || (typeof value === 'number' && Number.isFinite(value))) {
        normalized[key] = value;
      } else {
        return null;
      }
    } else if (
      value === null
      || typeof value === 'string'
      || (typeof value === 'number' && Number.isFinite(value))
    ) {
      normalized[key] = value;
    } else {
      return null;
    }
  }
  return normalized;
};

/**
 * 解析并严格校验 `chart` / `lm-chart` 围栏 JSON 为 AgentMiniChartSpec；
 * 非法 JSON、缺关键字段或非标量数据行统一返回 null，便于调用方降级为代码块。
 */
// eslint-disable-next-line react-refresh/only-export-components
export const parseAgentMiniChartSpec = (
  rawJson: string,
): AgentMiniChartSpec | null => {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed)) {
    return null;
  }

  if (typeof parsed.title !== 'string' || parsed.title.trim().length === 0) {
    return null;
  }

  if (parsed.kind !== 'line' && parsed.kind !== 'bar') {
    return null;
  }

  if (typeof parsed.xKey !== 'string' || parsed.xKey.trim().length === 0) {
    return null;
  }

  if (
    parsed.subtitle !== undefined
    && parsed.subtitle !== null
    && typeof parsed.subtitle !== 'string'
  ) {
    return null;
  }

  if (
    parsed.sampleDays !== undefined
    && parsed.sampleDays !== null
    && (
      typeof parsed.sampleDays !== 'number'
      || !Number.isFinite(parsed.sampleDays)
      || parsed.sampleDays < 0
    )
  ) {
    return null;
  }

  if (!Array.isArray(parsed.series) || parsed.series.length === 0) {
    return null;
  }

  const series: AgentMiniChartSeries[] = [];
  const seriesKeys = new Set<string>();
  for (const rawSeries of parsed.series) {
    const validSeries = parseSeriesItem(rawSeries);
    if (!validSeries || seriesKeys.has(validSeries.key)) {
      return null;
    }
    seriesKeys.add(validSeries.key);
    series.push(validSeries);
  }

  if (!Array.isArray(parsed.data)) {
    return null;
  }

  const data: Array<Record<string, string | number | null>> = [];
  for (const rawRow of parsed.data) {
    const validRow = parseDataRecord(rawRow, seriesKeys);
    if (!validRow) {
      return null;
    }
    data.push(validRow);
  }

  const spec: AgentMiniChartSpec = {
    title: parsed.title.trim(),
    kind: parsed.kind,
    xKey: parsed.xKey.trim(),
    series,
    data,
  };

  if (typeof parsed.subtitle === 'string' && parsed.subtitle.trim().length > 0) {
    spec.subtitle = parsed.subtitle.trim();
  }

  if (typeof parsed.sampleDays === 'number') {
    spec.sampleDays = parsed.sampleDays;
  }

  return spec;
};

/**
 * AI 对话内置 Recharts 迷你图表卡片：支持折线/柱状图、副标题、样本天数徽标与空数据兜底。
 */
export const ChatMiniChartBlock = ({ spec }: { spec: AgentMiniChartSpec }) => {
  const titleId = useId();
  const unitByKey = new Map<string, string>();
  for (const item of spec.series) {
    if (item.unit) {
      unitByKey.set(item.key, item.unit);
    }
  }
  const hasFiniteSeriesValue = spec.data.some((row) =>
    spec.series.some((seriesItem) => {
      const rawValue = row[seriesItem.key];
      return typeof rawValue === 'number' && Number.isFinite(rawValue);
    }),
  );

  const formatTooltipValue = (
    value: unknown,
    name: unknown,
    entry?: { dataKey?: unknown },
  ): [string, string] => {
    const key = typeof entry?.dataKey === 'string' ? entry.dataKey : '';
    const unit = unitByKey.get(key);
    const valueText = value === null || value === undefined ? '--' : String(value);
    const labelText = name === null || name === undefined ? key : String(name);
    return [unit ? `${valueText} ${unit}` : valueText, labelText];
  };

  const sharedChildren = (
    <>
      <CartesianGrid
        strokeDasharray="3 3"
        stroke="var(--awb-border, var(--lm-paper-line, rgba(27, 28, 26, 0.1)))"
        vertical={false}
      />
      <XAxis
        dataKey={spec.xKey}
        tick={AXIS_TICK_STYLE}
        axisLine={{
          stroke: 'var(--awb-border, var(--lm-paper-line, rgba(27, 28, 26, 0.1)))',
        }}
        tickLine={false}
      />
      <YAxis
        tick={AXIS_TICK_STYLE}
        axisLine={false}
        tickLine={false}
        width={40}
      />
      <Tooltip
        contentStyle={TOOLTIP_CONTENT_STYLE}
        labelStyle={{
          color: 'var(--awb-text-muted, var(--lm-paper-text-secondary, rgba(27, 28, 26, 0.7)))',
          marginBottom: 4,
        }}
        itemStyle={{
          color: 'var(--awb-text, var(--lm-paper-text, #1b1c1a))',
        }}
        cursor={
          spec.kind === 'bar'
            ? { fill: 'var(--lm-paper-fill, rgba(27, 28, 26, 0.06))' }
            : {
                stroke: 'var(--awb-border-strong, var(--lm-paper-line-strong, rgba(27, 28, 26, 0.18)))',
                strokeDasharray: '3 3',
              }
        }
        formatter={formatTooltipValue}
      />
      <Legend
        wrapperStyle={{
          fontSize: 12,
          color: 'var(--awb-text-muted, var(--lm-paper-text-secondary, rgba(27, 28, 26, 0.7)))',
        }}
      />
    </>
  );

  return (
    <figure className="aiwb-minichart" aria-labelledby={titleId}>
      <div className="aiwb-minichart__head">
        <div className="aiwb-minichart__heading">
          <h4 id={titleId} className="aiwb-minichart__title">
            {spec.title}
          </h4>
          {spec.subtitle ? (
            <p className="aiwb-minichart__subtitle">{spec.subtitle}</p>
          ) : null}
        </div>
        {typeof spec.sampleDays === 'number' ? (
          <span className="aiwb-minichart__badge">
            样本 {spec.sampleDays} 天
          </span>
        ) : null}
      </div>

      {!hasFiniteSeriesValue ? (
        <p className="aiwb-minichart__empty" role="status">
          暂无可视化数据
        </p>
      ) : (
        <div className="aiwb-minichart__canvas">
          <ResponsiveContainer width="100%" height={220}>
            {spec.kind === 'line' ? (
              <LineChart
                data={spec.data}
                margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
              >
                {sharedChildren}
                {spec.series.map((seriesItem, index) => {
                  const color =
                    seriesItem.color
                    ?? DEFAULT_SERIES_COLORS[index % DEFAULT_SERIES_COLORS.length];
                  const displayName = seriesItem.unit
                    ? `${seriesItem.label} (${seriesItem.unit})`
                    : seriesItem.label;
                  return (
                    <Line
                      key={seriesItem.key}
                      type="monotone"
                      dataKey={seriesItem.key}
                      name={displayName}
                      stroke={color}
                      strokeWidth={2.5}
                      dot={{
                        r: 3,
                        fill: 'var(--awb-surface, var(--lm-paper-surface, #ffffff))',
                        stroke: color,
                        strokeWidth: 2,
                      }}
                      activeDot={{ r: 5 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  );
                })}
              </LineChart>
            ) : (
              <BarChart
                data={spec.data}
                margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
              >
                {sharedChildren}
                {spec.series.map((seriesItem, index) => {
                  const color =
                    seriesItem.color
                    ?? DEFAULT_SERIES_COLORS[index % DEFAULT_SERIES_COLORS.length];
                  const displayName = seriesItem.unit
                    ? `${seriesItem.label} (${seriesItem.unit})`
                    : seriesItem.label;
                  return (
                    <Bar
                      key={seriesItem.key}
                      dataKey={seriesItem.key}
                      name={displayName}
                      fill={color}
                      radius={[4, 4, 0, 0]}
                      isAnimationActive={false}
                    />
                  );
                })}
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
};
