import { useId, useLayoutEffect, useRef, useState } from 'react';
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
import { SectionErrorBoundary } from '../ErrorBoundary';
import type {
  AgentMiniChartSeries,
  AgentMiniChartSpec,
} from '../../types/aiWorkbench';
import './chatRichContent.css';

const MAX_MINI_CHART_SERIES = 12;
const MAX_MINI_CHART_DATA_POINTS = 500;

const findHiddenAncestor = (element: HTMLElement): HTMLElement | null => {
  if (
    element.hasAttribute('hidden')
    || element.getAttribute('aria-hidden') === 'true'
    || element.style.display === 'none'
    || element.style.visibility === 'hidden'
  ) {
    return element;
  }
  const hiddenAncestor = element.closest<HTMLElement>(
    '[hidden], [aria-hidden="true"], .ant-drawer-content-wrapper-hidden',
  );
  if (hiddenAncestor) {
    return hiddenAncestor;
  }
  const drawerRoot = element.closest<HTMLElement>('.ant-drawer');
  if (drawerRoot && !drawerRoot.classList.contains('ant-drawer-open')) {
    return drawerRoot;
  }
  let curr: HTMLElement | null = element.parentElement;
  while (curr) {
    if (curr.style.display === 'none' || curr.style.visibility === 'hidden') {
      return curr;
    }
    curr = curr.parentElement;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computed = window.getComputedStyle(element);
    if (computed.display === 'none' || computed.visibility === 'hidden') {
      return element;
    }
  }
  return null;
};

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

const FORBIDDEN_MINI_CHART_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf']);
const isForbiddenMiniChartKey = (key: string): boolean =>
  FORBIDDEN_MINI_CHART_KEYS.has(key) || key in Object.prototype;
const MAX_MINI_CHART_TITLE_LENGTH = 120;
const MAX_MINI_CHART_SUBTITLE_LENGTH = 240;
const MAX_MINI_CHART_KEY_LENGTH = 64;
const MAX_MINI_CHART_LABEL_LENGTH = 64;
const MAX_MINI_CHART_COLOR_LENGTH = 64;
const MAX_MINI_CHART_UNIT_LENGTH = 24;
const MAX_MINI_CHART_CELL_STRING_LENGTH = 120;
const MAX_MINI_CHART_ROW_KEYS = 32;
const MAX_MINI_CHART_ABS_VALUE = 1e12;
const MAX_MINI_CHART_SAMPLE_DAYS = 36500;

const parseSeriesItem = (item: unknown): AgentMiniChartSeries | null => {
  if (!isPlainObject(item)) {
    return null;
  }
  if (typeof item.key !== 'string' || item.key.trim().length === 0) {
    return null;
  }
  const trimmedKey = item.key.trim();
  if (trimmedKey.length > MAX_MINI_CHART_KEY_LENGTH || isForbiddenMiniChartKey(trimmedKey)) {
    return null;
  }
  if (typeof item.label !== 'string' || item.label.trim().length === 0) {
    return null;
  }
  const trimmedLabel = item.label.trim();
  if (trimmedLabel.length > MAX_MINI_CHART_LABEL_LENGTH) {
    return null;
  }
  if (item.color !== undefined && item.color !== null && typeof item.color !== 'string') {
    return null;
  }
  if (item.unit !== undefined && item.unit !== null && typeof item.unit !== 'string') {
    return null;
  }

  const normalized: AgentMiniChartSeries = {
    key: trimmedKey,
    label: trimmedLabel,
  };

  if (typeof item.color === 'string' && item.color.trim().length > 0) {
    const trimmedColor = item.color.trim();
    if (trimmedColor.length > MAX_MINI_CHART_COLOR_LENGTH || !SAFE_COLOR_PATTERN.test(trimmedColor)) {
      return null;
    }
    normalized.color = trimmedColor;
  }

  if (typeof item.unit === 'string' && item.unit.trim().length > 0) {
    const trimmedUnit = item.unit.trim();
    if (trimmedUnit.length > MAX_MINI_CHART_UNIT_LENGTH) {
      return null;
    }
    normalized.unit = trimmedUnit;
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

  const entries = Object.entries(row);
  if (entries.length > MAX_MINI_CHART_ROW_KEYS) {
    return null;
  }
  const normalized = Object.create(null) as Record<string, string | number | null>;
  for (const [key, value] of entries) {
    if (isForbiddenMiniChartKey(key)) {
      continue;
    }
    if (key.length > MAX_MINI_CHART_KEY_LENGTH) {
      return null;
    }
    if (seriesKeys.has(key)) {
      if (value === undefined) {
        continue;
      }
      if (
        value === null
        || (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_MINI_CHART_ABS_VALUE)
      ) {
        normalized[key] = value;
      } else {
        return null;
      }
    } else if (
      value === null
      || (typeof value === 'string' && value.length <= MAX_MINI_CHART_CELL_STRING_LENGTH)
      || (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_MINI_CHART_ABS_VALUE)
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

  if (
    typeof parsed.title !== 'string'
    || parsed.title.trim().length === 0
    || parsed.title.trim().length > MAX_MINI_CHART_TITLE_LENGTH
  ) {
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
    && (typeof parsed.subtitle !== 'string' || parsed.subtitle.trim().length > MAX_MINI_CHART_SUBTITLE_LENGTH)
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
      || parsed.sampleDays > MAX_MINI_CHART_SAMPLE_DAYS
    )
  ) {
    return null;
  }

  if (
    !Array.isArray(parsed.series)
    || parsed.series.length === 0
    || parsed.series.length > MAX_MINI_CHART_SERIES
  ) {
    return null;
  }

  const trimmedXKey = parsed.xKey.trim();
  if (trimmedXKey.length > MAX_MINI_CHART_KEY_LENGTH || isForbiddenMiniChartKey(trimmedXKey)) {
    return null;
  }
  const series: AgentMiniChartSeries[] = [];
  const seriesKeys = new Set<string>();
  for (const rawSeries of parsed.series) {
    const validSeries = parseSeriesItem(rawSeries);
    if (!validSeries || validSeries.key === trimmedXKey || seriesKeys.has(validSeries.key)) {
      return null;
    }
    seriesKeys.add(validSeries.key);
    series.push(validSeries);
  }

  if (!Array.isArray(parsed.data) || parsed.data.length > MAX_MINI_CHART_DATA_POINTS) {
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
    xKey: trimmedXKey,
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

const ChatMiniChartBlockInner = ({ spec }: { spec: AgentMiniChartSpec }) => {
  const titleId = useId();
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canRenderChart, setCanRenderChart] = useState(true);
  const [isNarrowChart, setIsNarrowChart] = useState(false);

  const safeSeries = Array.isArray(spec.series) ? spec.series : [];
  const safeData = Array.isArray(spec.data) ? spec.data : [];

  const unitByKey = new Map<string, string>();
  for (const item of safeSeries) {
    if (item.unit) {
      unitByKey.set(item.key, item.unit);
    }
  }
  const hasFiniteSeriesValue = safeData.some((row) =>
    safeSeries.some((seriesItem) => {
      const rawValue = row[seriesItem.key];
      return typeof rawValue === 'number' && Number.isFinite(rawValue);
    }),
  );

  useLayoutEffect(() => {
    if (!hasFiniteSeriesValue) {
      return undefined;
    }
    const element = canvasRef.current;
    if (!element) {
      return undefined;
    }

    let ancestorObserver: MutationObserver | null = null;
    let observedAncestor: HTMLElement | null = null;

    const syncAncestorObserver = (target: HTMLElement | null) => {
      if (target === observedAncestor) {
        return;
      }
      if (ancestorObserver) {
        ancestorObserver.disconnect();
        ancestorObserver = null;
      }
      observedAncestor = target;
      if (!target || typeof MutationObserver === 'undefined') {
        return;
      }
      ancestorObserver = new MutationObserver(() => {
        syncVisibilityAndSize();
      });
      ancestorObserver.observe(target, {
        attributes: true,
        attributeFilter: ['class', 'hidden', 'aria-hidden', 'style'],
      });
    };

    const syncVisibilityAndSize = () => {
      const hiddenAncestor = findHiddenAncestor(element);
      if (hiddenAncestor) {
        syncAncestorObserver(hiddenAncestor);
        setCanRenderChart(false);
        return;
      }
      syncAncestorObserver(null);
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setIsNarrowChart(rect.width < 360);
        setCanRenderChart(true);
        return;
      }
      // 无真实排版引擎的测试环境（document.body 宽为 0）保持可渲染，
      // 真实浏览器中 0 尺寸容器（例如收起的右侧抽屉）则暂缓挂载 ResponsiveContainer。
      const isHeadlessLayout = typeof document !== 'undefined' && document.body.getBoundingClientRect().width === 0;
      setCanRenderChart(isHeadlessLayout);
    };

    syncVisibilityAndSize();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) {
          return;
        }
        const hiddenAncestor = findHiddenAncestor(element);
        if (hiddenAncestor) {
          syncAncestorObserver(hiddenAncestor);
          setCanRenderChart(false);
          return;
        }
        syncAncestorObserver(null);
        const { width, height } = entry.contentRect;
        if (width > 0) {
          setIsNarrowChart(width < 360);
        }
        setCanRenderChart(width > 0 && height > 0);
      });
      resizeObserver.observe(element);
    }

    return () => {
      syncAncestorObserver(null);
      resizeObserver?.disconnect();
    };
  }, [hasFiniteSeriesValue]);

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
        width={isNarrowChart ? 32 : 40}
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
        <div ref={canvasRef} className="aiwb-minichart__canvas">
          {canRenderChart ? (
            <ResponsiveContainer width="100%" height={220}>
              {spec.kind === 'line' ? (
                <LineChart
                  data={safeData}
                  margin={{ top: 8, right: isNarrowChart ? 6 : 12, left: isNarrowChart ? -8 : 0, bottom: 0 }}
                >
                  {sharedChildren}
                  {safeSeries.map((seriesItem, index) => {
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
                  data={safeData}
                  margin={{ top: 8, right: isNarrowChart ? 6 : 12, left: isNarrowChart ? -8 : 0, bottom: 0 }}
                >
                  {sharedChildren}
                  {safeSeries.map((seriesItem, index) => {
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
          ) : null}
        </div>
      )}
    </figure>
  );
};

/**
 * AI 对话内置 Recharts 迷你图表卡片：支持折线/柱状图、副标题、样本天数徽标、空数据兜底与异常隔离。
 */
export const ChatMiniChartBlock = ({ spec }: { spec: AgentMiniChartSpec }) => {
  const safeSeriesKey = Array.isArray(spec?.series)
    ? spec.series.map((item) => (item && typeof item.key === 'string' ? item.key : '')).join(',')
    : '';
  const safeDataLength = Array.isArray(spec?.data) ? spec.data.length : 0;
  return (
    <SectionErrorBoundary
      resetKey={`${spec?.kind ?? ''}:${spec?.title ?? ''}:${spec?.xKey ?? ''}:${safeSeriesKey}:${safeDataLength}`}
      title="图表暂时无法显示"
      description="这份图表数据格式有异常，暂时无法画出来。"
      retryLabel="重新加载"
    >
      <ChatMiniChartBlockInner spec={spec} />
    </SectionErrorBoundary>
  );
};
