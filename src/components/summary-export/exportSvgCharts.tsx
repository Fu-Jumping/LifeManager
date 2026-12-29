import React from 'react';
import dayjs from 'dayjs';
import type { FocusLog } from '../../types';
import type { ExportPalette } from './exportThemeTokens';
import {
  computeInclusiveDayCount,
  formatExportClockHHMM,
  formatExportDurationPlain,
  formatShortDayTick,
} from './exportFormatters';
import { normalizeDayStartHour } from '../../utils/logicalDate';
import {
  buildNormalizedFocusSegments,
  computeCroppedFocusAxis,
  computeDayPeriodTotals,
} from './exportFocusMath';
import { toSafeFiniteNonNegative, toSafePositiveNumber } from '../../utils/numberSanitize';

export type ExportSectionIconKind =
  | 'chart'
  | 'habit'
  | 'project'
  | 'health'
  | 'review'
  | 'spark'
  | 'cal'
  | 'clock';

export type MealIconKind = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export const ExportCheckmarkSvg: React.FC<{
  color: string;
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: React.CSSProperties;
}> = ({
  color,
  size = 11,
  strokeWidth = 3,
  className,
  style,
}) => {
  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>`;
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  return (
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flexShrink: 0, width: size, height: size, ...style }}
    />
  );
};

export const ExportSectionIcon: React.FC<{ kind: ExportSectionIconKind; color: string; size?: number }> = ({
  kind,
  color,
  size = 17,
}) => {
  const common = {
    className: 'lm-export-sec-head__svg',
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };

  switch (kind) {
    case 'habit':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="17" rx="3" />
          <path d="M8 2v4M16 2v4M3 10h18M9 15l2 2 4-4" />
        </svg>
      );
    case 'project':
      return (
        <svg {...common}>
          <path d="M4 17l5-5 4 4 7-7" />
          <path d="M15 9h5v5" />
        </svg>
      );
    case 'health':
      return (
        <svg {...common}>
          <path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z" />
        </svg>
      );
    case 'review':
      return (
        <svg {...common}>
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
        </svg>
      );
    case 'spark':
      return (
        <svg {...common}>
          <path d="M12 3l2.1 5.9L20 11l-5.9 2.1L12 19l-2.1-5.9L4 11l5.9-2.1z" />
        </svg>
      );
    case 'cal':
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      );
    case 'chart':
    default:
      return (
        <svg {...common}>
          <path d="M4 19h16" />
          <path d="M7 15v-5" />
          <path d="M12 15V7" />
          <path d="M17 15v-8" />
        </svg>
      );
  }
};

export const MealPeriodIcon: React.FC<{ kind: MealIconKind; color: string }> = ({ kind, color }) => {
  const common = {
    width: 14,
    height: 14,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };
  if (kind === 'breakfast') {
    return (
      <svg {...common}>
        <path d="M12 3v3M5.6 6.6l2.1 2.1M18.4 6.6l-2.1 2.1M3 15h18M7 15a5 5 0 0 1 10 0" />
      </svg>
    );
  }
  if (kind === 'lunch') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  }
  if (kind === 'dinner') {
    return (
      <svg {...common}>
        <path d="M20 14.5A8 8 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5z" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z" />
    </svg>
  );
};

export const FocusRibbonChart: React.FC<{
  logs: FocusLog[];
  palette: ExportPalette;
  dayStartHour?: number;
}> = ({ logs, palette, dayStartHour = 0 }) => {
  const rawClipId = React.useId();
  const clipPathId = `lm-export-ribbon-clip-${rawClipId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const morningStartHour = normalizeDayStartHour(dayStartHour);
  const { segments } = buildNormalizedFocusSegments(logs, morningStartHour);
  if (!segments.length) {
    return (
      <div className="lm-export-tint-block" data-testid="daily-summary-export-focus-ribbon">
        <div className="lm-export-tint-block__head">
          <span className="lm-export-tint-block__title">专注时间轴</span>
        </div>
        <div className="lm-export-empty">暂无可展示的时段分布</div>
      </div>
    );
  }

  const axis = computeCroppedFocusAxis(segments, morningStartHour);
  const periods = computeDayPeriodTotals(segments, morningStartHour);
  const spanLabel = `${formatExportClockHHMM(axis.axisStart)} — ${formatExportClockHHMM(axis.axisEnd)}`;

  const W = 520;
  const H = 104;
  const padL = 26;
  const padR = 26;
  const plotW = W - padL - padR;
  const trackY = 30;
  const trackH = 34;
  const span = Math.max(60, axis.axisEnd - axis.axisStart);
  const xAt = (mins: number) =>
    padL + ((Math.min(axis.axisEnd, Math.max(axis.axisStart, mins)) - axis.axisStart) / span) * plotW;

  const isNoonDayStart = morningStartHour === 12;
  const periodRanges = [
    ...(morningStartHour < 12 ? [{ label: '上午', start: morningStartHour * 60, end: 720 }] : []),
    { label: isNoonDayStart ? '午后' : '下午', start: 720, end: 1080 },
    { label: '晚间', start: 1080, end: 1440 },
  ];
  const morningCellLabel = morningStartHour === 12
    ? '午后 12–18'
    : morningStartHour > 0
      ? `上午 ${String(morningStartHour).padStart(2, '0')}–12`
      : '上午 00–12';
  const noonSplitTotals = isNoonDayStart
    ? segments.reduce(
        (acc, seg) => {
          const segStart = seg.start < 720 ? seg.start + 1440 : seg.start;
          const segEnd = seg.start < 720 ? seg.end + 1440 : seg.end;
          const segSpan = Math.max(1, segEnd - segStart);
          const scale = segSpan > seg.duration ? seg.duration / segSpan : 1;
          const lateOverlap = Math.max(0, Math.min(segEnd, 1440) - Math.max(segStart, 1080));
          const overnightOverlap = Math.max(0, segEnd - Math.max(segStart, 1440));
          if (lateOverlap > 0) {
            acc.lateEvening.mins += lateOverlap * scale;
            acc.lateEvening.count += 1;
          }
          if (overnightOverlap > 0) {
            acc.overnight.mins += overnightOverlap * scale;
            acc.overnight.count += 1;
          }
          return acc;
        },
        {
          lateEvening: { mins: 0, count: 0 },
          overnight: { mins: 0, count: 0 },
        },
      )
    : null;

  const startHr = Math.round(axis.axisStart / 60);
  const endHr = Math.round(axis.axisEnd / 60);
  const spanHrs = endHr - startHr;
  const stepHr = spanHrs <= 6 ? 1 : spanHrs <= 12 ? 2 : spanHrs <= 18 ? 3 : spanHrs <= 24 ? 4 : 6;
  const tickHrs: number[] = [];
  for (let hr = startHr; hr <= endHr; hr += stepHr) {
    tickHrs.push(hr);
  }
  if (tickHrs[tickHrs.length - 1] !== endHr) {
    if (tickHrs.length > 1 && endHr - tickHrs[tickHrs.length - 1] < Math.ceil(stepHr * 0.6)) {
      tickHrs.pop();
    }
    tickHrs.push(endHr);
  }

  return (
    <div className="lm-export-tint-block" data-testid="daily-summary-export-focus-ribbon">
      <div className="lm-export-tint-block__head">
        <span className="lm-export-tint-block__title">专注时间轴</span>
        <span className="lm-export-tint-block__meta">{spanLabel}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} aria-label="专注时间轴" role="img">
        <defs>
          <clipPath id={clipPathId}>
            <rect x={padL} y={trackY} width={plotW} height={trackH} rx="6" />
          </clipPath>
        </defs>
        {periodRanges.map((pr) => {
          const s = Math.max(axis.axisStart, pr.start);
          const e = Math.min(axis.axisEnd, pr.end);
          if (e <= s) return null;
          const pxW = ((e - s) / span) * plotW;
          if (pxW < 52) return null;
          const cx = (xAt(s) + xAt(e)) / 2;
          return (
            <text
              key={pr.label}
              x={cx.toFixed(1)}
              y="18"
              textAnchor="middle"
              fontSize="11"
              fill={palette.textTertiary}
            >
              {pr.label}
            </text>
          );
        })}
        {[720, 1080, 1440]
          .filter((m) => m > axis.axisStart && m < axis.axisEnd)
          .map((m) => {
            const x = xAt(m);
            return (
              <line
                key={m}
                x1={x.toFixed(1)}
                y1="24"
                x2={x.toFixed(1)}
                y2={trackY + trackH + 4}
                stroke={palette.line}
                strokeDasharray="3 3"
              />
            );
          })}
        <rect x={padL} y={trackY} width={plotW} height={trackH} rx="6" fill={palette.fill} />
        <g clipPath={`url(#${clipPathId})`}>
          {segments.map((seg, idx) => {
            const sx = xAt(seg.start);
            const ex = xAt(Math.min(axis.axisEnd, Math.max(seg.start, seg.end)));
            const w = Math.max(3, ex - sx);
            const fill = palette.chartColors[seg.colorIdx % palette.chartColors.length];
            return (
              <rect
                key={`${seg.tag}-${seg.start}-${idx}`}
                x={sx.toFixed(1)}
                y={trackY}
                width={w.toFixed(1)}
                height={trackH}
                rx="2.5"
                fill={fill}
              />
            );
          })}
        </g>
        {tickHrs.map((hr, idx) => {
          const tx = xAt(hr * 60);
          const tickAnchor: 'start' | 'end' | 'middle' =
            tickHrs.length > 1 && idx === 0
              ? 'start'
              : tickHrs.length > 1 && idx === tickHrs.length - 1
                ? 'end'
                : 'middle';
          return (
            <g key={hr}>
              <line
                x1={tx.toFixed(1)}
                y1={trackY + trackH}
                x2={tx.toFixed(1)}
                y2={trackY + trackH + 5}
                stroke={palette.lineStrong}
              />
              <text
                x={tx.toFixed(1)}
                y={H - 6}
                textAnchor={tickAnchor}
                fontSize="11"
                fill={palette.textTertiary}
              >
                {hr > 24 ? `次日${hr - 24}:00` : `${hr}:00`}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="lm-export-period-strip">
        {isNoonDayStart && noonSplitTotals ? (
          <>
            <div className="lm-export-period-cell">
              <span className="lm-export-period-cell__label">{morningCellLabel}</span>
              <span className="lm-export-period-cell__val">
                {periods.afternoon.mins > 0 ? (
                  <>
                    {formatExportDurationPlain(periods.afternoon.mins)}
                    <small>{periods.afternoon.count}段</small>
                  </>
                ) : '—'}
              </span>
            </div>
            <div className="lm-export-period-cell">
              <span className="lm-export-period-cell__label">晚间 18–24</span>
              <span className="lm-export-period-cell__val">
                {noonSplitTotals.lateEvening.mins > 0 ? (
                  <>
                    {formatExportDurationPlain(noonSplitTotals.lateEvening.mins)}
                    <small>{noonSplitTotals.lateEvening.count}段</small>
                  </>
                ) : '—'}
              </span>
            </div>
            <div className="lm-export-period-cell">
              <span className="lm-export-period-cell__label">跨零点 00–12</span>
              <span className="lm-export-period-cell__val">
                {noonSplitTotals.overnight.mins > 0 ? (
                  <>
                    {formatExportDurationPlain(noonSplitTotals.overnight.mins)}
                    <small>{noonSplitTotals.overnight.count}段</small>
                  </>
                ) : '—'}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="lm-export-period-cell">
              <span className="lm-export-period-cell__label">{morningCellLabel}</span>
              <span className="lm-export-period-cell__val">
                {periods.morning.mins > 0 ? (
                  <>
                    {formatExportDurationPlain(periods.morning.mins)}
                    <small>{periods.morning.count}段</small>
                  </>
                ) : '—'}
              </span>
            </div>
            <div className="lm-export-period-cell">
              <span className="lm-export-period-cell__label">下午 12–18</span>
              <span className="lm-export-period-cell__val">
                {periods.afternoon.mins > 0 ? (
                  <>
                    {formatExportDurationPlain(periods.afternoon.mins)}
                    <small>{periods.afternoon.count}段</small>
                  </>
                ) : '—'}
              </span>
            </div>
            <div className="lm-export-period-cell">
              <span className="lm-export-period-cell__label">晚间 18–24</span>
              <span className="lm-export-period-cell__val">
                {periods.evening.mins > 0 ? (
                  <>
                    {formatExportDurationPlain(periods.evening.mins)}
                    <small>{periods.evening.count}段</small>
                    {periods.evening.overnightMins > 0 ? (
                      <small>含跨零点 {formatExportDurationPlain(periods.evening.overnightMins)}</small>
                    ) : null}
                  </>
                ) : '—'}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export interface DonutChartItem {
  name: string;
  value: number;
}

const allocateRoundedPercentages = (values: number[], total: number): number[] => {
  if (!values.length || total <= 0) return values.map(() => 0);
  const exact = values.map((v) => Math.max(0, Math.min(100, (v / total) * 100)));
  const sumValues = values.reduce((sum, v) => sum + v, 0);
  if (Math.abs(sumValues - total) > Math.max(0.5, total * 0.01)) {
    return exact.map((p) => Math.round(p));
  }
  const floors = exact.map((p) => Math.floor(p));
  let remainder = 100 - floors.reduce((sum, n) => sum + n, 0);
  const order = exact
    .map((p, idx) => ({ idx, frac: p - floors[idx]!, val: values[idx]! }))
    .sort((a, b) => (b.frac - a.frac) || (b.val - a.val) || (a.idx - b.idx));
  const result = [...floors];
  for (let i = 0; i < order.length && remainder > 0; i += 1) {
    result[order[i]!.idx] += 1;
    remainder -= 1;
  }
  return result;
};

export const FocusDonutChart: React.FC<{
  items: DonutChartItem[];
  totalMinutes: number;
  palette: ExportPalette;
  legendTestId?: string;
}> = ({ items, totalMinutes, palette, legendTestId }) => {
  const safeItems = items
    .filter((item) => Number.isFinite(item.value) && item.value > 0)
    .slice()
    .sort((a, b) => b.value - a.value);
  const safeTotalMinutes = toSafePositiveNumber(totalMinutes);
  const resolvedTotal = safeTotalMinutes > 0
    ? safeTotalMinutes
    : safeItems.reduce((sum, item) => sum + item.value, 0);

  if (!safeItems.length || !Number.isFinite(resolvedTotal) || resolvedTotal <= 0) {
    return <div className="lm-export-empty">暂无数据</div>;
  }

  const otherSliceColor = palette.colorMode === 'dark' ? '#7E7A74' : '#9E9B94';
  const displayItems: Array<DonutChartItem & { isOther?: boolean; color: string }> =
    safeItems.length > 6
      ? [
          ...safeItems.slice(0, 5).map((item, idx) => ({
            ...item,
            color: palette.chartColors[idx % palette.chartColors.length],
          })),
          {
            name: '其他',
            value: safeItems.slice(5).reduce((sum, item) => sum + item.value, 0),
            isOther: true,
            color: otherSliceColor,
          },
        ]
      : safeItems.map((item, idx) => ({
          ...item,
          color: palette.chartColors[idx % palette.chartColors.length],
        }));

  const percentages = allocateRoundedPercentages(
    displayItems.map((item) => item.value),
    resolvedTotal,
  );

  const r = 52;
  const cx = 74;
  const cy = 74;
  const circumference = 2 * Math.PI * r;
  const slices = displayItems.reduce<
    Array<{ item: DonutChartItem & { isOther?: boolean; color: string }; dash: number; offset: number }>
  >(
    (acc, item) => {
      const prev = acc[acc.length - 1];
      const nextOffset = prev ? prev.offset + ((prev.item.value / resolvedTotal) * circumference) : 0;
      const ratio = item.value / resolvedTotal;
      const dash = Math.max(0, ratio * circumference - (displayItems.length > 1 ? 2.5 : 0));
      acc.push({
        item,
        dash,
        offset: nextOffset,
      });
      return acc;
    },
    [],
  );

  const totalText = formatExportDurationPlain(resolvedTotal);
  const centerFontSize = totalText.length >= 9
    ? '13.5px'
    : totalText.length >= 7
      ? '15px'
      : undefined;

  return (
    <div className="lm-export-donut-layout">
      <div className="lm-export-donut-wrap">
        <svg viewBox="0 0 148 148" width="132" height="132" role="img" aria-label="专注分布环形图">
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={palette.fill}
            strokeWidth="18"
          />
          {slices.map(({ item, dash, offset }, idx) => (
            <circle
              key={`${item.isOther ? '__other__' : item.name}-${idx}`}
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke={item.color}
              strokeWidth="18"
              strokeDasharray={`${dash.toFixed(2)} ${circumference.toFixed(2)}`}
              strokeDashoffset={(-offset).toFixed(2)}
              transform={`rotate(-90 ${cx} ${cy})`}
              data-chart-fill={item.color}
            />
          ))}
        </svg>
        <div className="lm-export-donut-center">
          <strong
            style={centerFontSize ? { fontSize: centerFontSize, lineHeight: 1.15 } : undefined}
            data-compact-center={centerFontSize ? 'true' : undefined}
          >
            {totalText}
          </strong>
          <span>总专注</span>
        </div>
      </div>
      <div className="lm-export-donut-legend" data-testid={legendTestId}>
        {displayItems.map((item, idx) => {
          const pct = percentages[idx] ?? 0;
          return (
            <div className="lm-export-donut-legend__row" key={`${item.isOther ? '__other__' : item.name}-${idx}`}>
              <i className="lm-export-donut-legend__swatch" style={{ background: item.color }} />
              <span className="lm-export-donut-legend__name">{item.name}</span>
              <span className="lm-export-donut-legend__pct">{pct}%</span>
              <span className="lm-export-donut-legend__dur">{formatExportDurationPlain(item.value)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export interface TrendDayPoint {
  date: string;
  value: number;
  label: string;
}

export const DailyBarTrendChart: React.FC<{
  days: TrendDayPoint[];
  avgMinutes: number;
  palette: ExportPalette;
}> = ({ days, avgMinutes, palette }) => {
  const safeDays = days.map((day) => ({
    ...day,
    value: toSafeFiniteNonNegative(day.value),
  }));
  const hasPositive = safeDays.some((day) => day.value > 0);
  if (!safeDays.length || !hasPositive) {
    return <div className="lm-export-empty">暂无趋势数据</div>;
  }

  const safeAvgMinutes = toSafeFiniteNonNegative(avgMinutes);
  const W = 510;
  const H = 196;
  const padL = 38;
  const padR = 12;
  const padT = 26;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const rawMax = Math.max(60, ...safeDays.map((d) => d.value));
  const maxVal = Number.isFinite(rawMax) && rawMax > 0 ? Math.ceil(rawMax / 60) * 60 : 60;
  const step = plotW / safeDays.length;
  const barW = Math.min(34, Math.max(12, step * 0.54));
  const avgY = padT + plotH - (Math.min(safeAvgMinutes, maxVal) / maxVal) * plotH;
  const showValueOnAll = safeDays.length <= 10;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="专注柱状节奏图">
      {[0, maxVal / 2, maxVal].map((v) => {
        const y = padT + plotH - (v / maxVal) * plotH;
        const lbl = v >= 60 ? `${(v / 60).toFixed(v % 60 === 0 ? 0 : 1)}h` : `${Math.round(v)}m`;
        return (
          <g key={v}>
            <line
              x1={padL}
              y1={y}
              x2={W - padR}
              y2={y}
              stroke={palette.line}
              strokeDasharray={v > 0 ? '4 4' : undefined}
            />
            <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill={palette.textTertiary}>
              {lbl}
            </text>
          </g>
        );
      })}
      <line
        x1={padL}
        y1={avgY.toFixed(1)}
        x2={W - padR}
        y2={avgY.toFixed(1)}
        stroke={palette.accent}
        strokeWidth="1.3"
        strokeDasharray="5 4"
        opacity={palette.avgLineOpacity}
      />
      {safeDays.map((d, i) => {
        const val = d.value;
        const h = val > 0 ? Math.max(4, (val / maxVal) * plotH) : 0;
        const x = padL + i * step + (step - barW) / 2;
        const y = padT + plotH - h;
        const isHigh = val >= safeAvgMinutes && val > 0;
        const fill = isHigh ? palette.accent : palette.barLowFill;
        const valText = val >= 60 ? `${(val / 60).toFixed(1)}h` : (val > 0 ? `${Math.round(val)}m` : '0');
        const tickLabel = formatShortDayTick(d.label, d.date);
        const showLabel = safeDays.length <= 10 || i === 0 || i === safeDays.length - 1 || (i % 2 === 0 && i !== safeDays.length - 2);
        return (
          <g key={`${d.date}-${i}`}>
            <rect
              x={x.toFixed(1)}
              y={y.toFixed(1)}
              width={barW.toFixed(1)}
              height={h.toFixed(1)}
              rx="4"
              fill={fill}
            />
            {showValueOnAll ? (
              <text
                x={(x + barW / 2).toFixed(1)}
                y={Math.max(12, y - 6).toFixed(1)}
                textAnchor="middle"
                fontSize="11"
                fontWeight="600"
                fill={palette.textSecondary}
                stroke={palette.surfaceSubtle}
                strokeWidth="4"
                paintOrder="stroke"
              >
                {valText}
              </text>
            ) : null}
            {showLabel ? (
              <text
                x={(x + barW / 2).toFixed(1)}
                y={H - 7}
                textAnchor="middle"
                fontSize="11"
                fill={palette.textSecondary}
              >
                {tickLabel}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
};

export const AreaTrendChart: React.FC<{
  days: TrendDayPoint[];
  avgMinutes?: number;
  palette: ExportPalette;
  gradientId?: string;
}> = ({ days, avgMinutes, palette, gradientId = 'lm-export-area-fill' }) => {
  const safeDays = days.map((d) => ({ ...d, value: toSafeFiniteNonNegative(d.value) }));
  const hasPositive = safeDays.some((day) => day.value > 0);
  if (!safeDays.length || !hasPositive) {
    return <div className="lm-export-empty">暂无趋势数据</div>;
  }

  const W = 908;
  const H = 176;
  const padL = 40;
  const padR = 24;
  const padT = 22;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const rawMax = Math.max(60, ...safeDays.map((d) => d.value));
  const maxVal = Number.isFinite(rawMax) && rawMax > 0 ? Math.ceil(rawMax / 60) * 60 : 60;
  const computedAvg = safeDays.reduce((s, d) => s + d.value, 0) / Math.max(1, safeDays.length);
  const avg = typeof avgMinutes === 'number' && Number.isFinite(avgMinutes) && avgMinutes >= 0
    ? avgMinutes
    : computedAvg;

  const pts = safeDays.map((d, i) => ({
    ...d,
    x: padL + (safeDays.length > 1 ? (i / (safeDays.length - 1)) * plotW : plotW / 2),
    y: padT + plotH - (d.value / maxVal) * plotH,
  }));

  const isSinglePoint = pts.length === 1;
  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = isSinglePoint
    ? ''
    : `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${padT + plotH} L ${pts[0].x.toFixed(1)} ${padT + plotH} Z`;

  let peak = pts[0];
  pts.forEach((p) => {
    if (p.value > peak.value) peak = p;
  });

  const avgY = padT + plotH - (Math.min(avg, maxVal) / maxVal) * plotH;
  const stepTick = Math.max(1, Math.round((safeDays.length - 1) / 5));

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      height={H}
      role="img"
      aria-label="专注趋势面积图"
      data-single-point={isSinglePoint ? 'true' : 'false'}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.accent} stopOpacity="0.22" />
          <stop offset="100%" stopColor={palette.accent} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      {[0, maxVal / 2, maxVal].map((v) => {
        const y = padT + plotH - (v / maxVal) * plotH;
        const lbl = v >= 60 ? `${(v / 60).toFixed(v % 60 === 0 ? 0 : 1)}h` : `${Math.round(v)}m`;
        return (
          <g key={v}>
            <line
              x1={padL}
              y1={y}
              x2={W - padR}
              y2={y}
              stroke={palette.line}
              strokeDasharray={v > 0 ? '4 4' : undefined}
            />
            <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill={palette.textTertiary}>
              {lbl}
            </text>
          </g>
        );
      })}
      <line
        x1={padL}
        y1={avgY.toFixed(1)}
        x2={W - padR}
        y2={avgY.toFixed(1)}
        stroke={palette.accent}
        strokeWidth="1.2"
        strokeDasharray="5 4"
        opacity={palette.avgLineOpacity}
      />
      {!isSinglePoint ? (
        <>
          <path d={areaPath} fill={`url(#${gradientId})`} />
          <path
            d={linePath}
            fill="none"
            stroke={palette.accent}
            strokeWidth="2.4"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </>
      ) : null}
      {peak.value > 0 ? (() => {
        const peakAnchor: 'start' | 'end' | 'middle' =
          peak.x < padL + 110
            ? 'start'
            : peak.x > W - padR - 110
              ? 'end'
              : 'middle';
        const peakLabelX =
          peakAnchor === 'start'
            ? Math.max(padL, peak.x - 6)
            : peakAnchor === 'end'
              ? Math.min(W - padR, peak.x + 6)
              : peak.x;
        return (
          <g data-testid="export-area-peak-dot">
            <circle
              cx={peak.x.toFixed(1)}
              cy={peak.y.toFixed(1)}
              r={isSinglePoint ? '6' : '4.5'}
              fill={palette.surface}
              stroke={palette.accent}
              strokeWidth="2.5"
            />
            <text
              x={peakLabelX.toFixed(1)}
              y={Math.max(14, peak.y - 10).toFixed(1)}
              textAnchor={peakAnchor}
              fontSize="11.5"
              fontWeight="650"
              fill={palette.accentStrong}
            >
              峰值 {formatShortDayTick(peak.label, peak.date)} · {formatExportDurationPlain(peak.value)}
            </text>
          </g>
        );
      })() : null}
      {pts
        .filter((_, i) => i === 0 || i === pts.length - 1 || (i % stepTick === 0 && pts.length - 1 - i >= Math.ceil(stepTick * 0.65)))
        .map((p, idx) => (
          <text
            key={`${p.date}-${idx}`}
            x={p.x.toFixed(1)}
            y={H - 7}
            textAnchor="middle"
            fontSize="11"
            fill={palette.textTertiary}
          >
            {formatShortDayTick(p.label, p.date)}
          </text>
        ))}
    </svg>
  );
};

export const ProjectSparkline: React.FC<{
  values?: number[];
  palette: ExportPalette;
}> = ({ values, palette }) => {
  if (!values || !values.length) return null;
  const W = 92;
  const H = 24;
  const safeValues = values.map((v) => toSafeFiniteNonNegative(v));
  const rawMax = Math.max(1, ...safeValues);
  const max = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 1;
  if (safeValues.length === 1) {
    const val = safeValues[0];
    const y = H - 3 - (val / max) * (H - 6);
    return (
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
        <circle cx={W / 2} cy={y.toFixed(1)} r="3" fill={palette.accent} />
      </svg>
    );
  }
  const pts = safeValues
    .map((safeV, i) => {
      const x = 3 + (i / (safeValues.length - 1)) * (W - 6);
      const y = H - 3 - (safeV / max) * (H - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        stroke={palette.accent}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

const getHeatLevel = (value: number, maxPositive: number): 0 | 1 | 2 | 3 | 4 => {
  if (!Number.isFinite(value) || value <= 0 || maxPositive <= 0) return 0;
  const ratio = value / maxPositive;
  if (ratio >= 0.78) return 4;
  if (ratio >= 0.52) return 3;
  if (ratio >= 0.28) return 2;
  return 1;
};

export const CalendarHeatmap: React.FC<{
  startDate: string;
  endDate: string;
  dailyFocus: TrendDayPoint[];
  startOfWeek?: 0 | 1;
  palette: ExportPalette;
}> = ({ startDate, endDate, dailyFocus, startOfWeek = 1, palette }) => {
  const dayCount = computeInclusiveDayCount(startDate, endDate);
  const start = dayjs(startDate).startOf('day');
  const end = dayjs(endDate).startOf('day');
  const valueByDate = new Map<string, number>();
  dailyFocus.forEach((d) => {
    valueByDate.set(d.date, toSafeFiniteNonNegative(d.value));
  });

  const legend = (
    <span className="lm-export-heat-legend">
      <span>少</span>
      {([0, 1, 2, 3, 4] as const).map((lvl) => (
        <span
          key={lvl}
          className="lm-export-heat-legend__box"
          style={{
            background: palette.heatBg[lvl],
            borderColor: palette.heatBorder[lvl],
          }}
        />
      ))}
      <span>多</span>
    </span>
  );

  // 超长区间（如全年导出 > 42 天）按月 / 季 / 年聚合热力卡，防止过多格子把长图撑爆
  if (dayCount > 42) {
    const monthTotals = new Map<string, { label: string; value: number }>();
    if (start.isValid() && end.isValid() && !start.isAfter(end)) {
      let cur = start.startOf('month');
      const lastMonth = end.startOf('month');
      const isCrossYear = start.year() !== end.year();
      let guard = 0;
      while ((cur.isBefore(lastMonth) || cur.isSame(lastMonth, 'month')) && guard < 1200) {
        const key = cur.format('YYYY-MM');
        monthTotals.set(key, { label: isCrossYear ? cur.format('YY.MM') : cur.format('M月'), value: 0 });
        cur = cur.add(1, 'month');
        guard += 1;
      }
    }
    dailyFocus.forEach((d) => {
      const key = d.date.slice(0, 7);
      const entry = monthTotals.get(key);
      if (entry) {
        entry.value += toSafeFiniteNonNegative(d.value);
      }
    });
    const months = Array.from(monthTotals.entries());

    let title = '月度专注热力图';
    let metaLabel: string | null = null;
    let cellsToRender: Array<[string, { label: string; value: number }]> = months;

    if (months.length > 36) {
      const quarterTotals = new Map<string, { label: string; value: number }>();
      months.forEach(([key, m]) => {
        const year = key.slice(0, 4);
        const monthNum = Number(key.slice(5, 7));
        const quarterNum = Math.floor((monthNum - 1) / 3) + 1;
        const qKey = `${year}-Q${quarterNum}`;
        const existing = quarterTotals.get(qKey);
        if (existing) {
          existing.value += m.value;
        } else {
          quarterTotals.set(qKey, { label: `${year} Q${quarterNum}`, value: m.value });
        }
      });
      const quarters = Array.from(quarterTotals.entries());

      if (quarters.length <= 36) {
        title = '季度专注热力图';
        metaLabel = `共 ${months.length} 个月 · 按季度聚合`;
        cellsToRender = quarters;
      } else {
        const yearTotals = new Map<string, { label: string; value: number }>();
        months.forEach(([key, m]) => {
          const yKey = key.slice(0, 4);
          const existing = yearTotals.get(yKey);
          if (existing) {
            existing.value += m.value;
          } else {
            yearTotals.set(yKey, { label: `${yKey}年`, value: m.value });
          }
        });
        const years = Array.from(yearTotals.entries());
        title = '年度专注热力图';
        if (years.length > 36) {
          metaLabel = `共 ${years.length} 年 · 仅展示前 36 年`;
          cellsToRender = years.slice(0, 36);
        } else {
          metaLabel = `共 ${months.length} 个月 · 按年度聚合`;
          cellsToRender = years;
        }
      }
    }

    const maxCellValue = Math.max(0, ...cellsToRender.map(([, cell]) => cell.value));

    return (
      <div className="lm-export-tint-block" data-testid="export-monthly-heatmap">
        <div className="lm-export-tint-block__head">
          <div style={{ display: 'inline-flex', alignItems: 'baseline', gap: '8px' }}>
            <span className="lm-export-tint-block__title">{title}</span>
            {metaLabel ? <span className="lm-export-tint-block__meta">{metaLabel}</span> : null}
          </div>
          {legend}
        </div>
        <div className="lm-export-month-heat-grid">
          {cellsToRender.map(([key, m]) => {
            const lvl = getHeatLevel(m.value, maxCellValue);
            const valStr = m.value > 0 ? formatExportDurationPlain(m.value) : '—';
            return (
              <div
                key={key}
                className="lm-export-month-heat-cell"
                data-level={lvl}
                style={{
                  background: palette.heatBg[lvl],
                  borderColor: palette.heatBorder[lvl],
                  color: palette.heatText[lvl],
                }}
              >
                <span className="lm-export-cal-heat-cell__day">{m.label}</span>
                <span className="lm-export-cal-heat-cell__val">{valStr}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // 月历/区间日历热力图（<= 42 天）
  const calStart = start.startOf('month');
  const calEnd = end.endOf('month');
  const sameMonth = start.isSame(end, 'month');
  const gridStart = sameMonth ? calStart : start;
  const gridEnd = sameMonth ? calEnd : end;

  const firstDayOfWeek = gridStart.day(); // 0=Sun..6=Sat
  const leadingEmpty = startOfWeek === 1 ? (firstDayOfWeek + 6) % 7 : firstDayOfWeek;
  const weekdays = startOfWeek === 1
    ? ['一', '二', '三', '四', '五', '六', '日']
    : ['日', '一', '二', '三', '四', '五', '六'];

  const maxDaily = Math.max(0, ...dailyFocus.map((d) => toSafeFiniteNonNegative(d.value)));
  const cells: Array<{ key: string; dayLabel?: string; value?: number; kind: 'empty' | 'out' | 'in' }> = [];

  for (let i = 0; i < leadingEmpty; i += 1) {
    cells.push({ key: `lead-${i}`, kind: 'empty' });
  }

  let cursor = gridStart.clone();
  while (cursor.isBefore(gridEnd) || cursor.isSame(gridEnd, 'day')) {
    const dateKey = cursor.format('YYYY-MM-DD');
    const inRange = (cursor.isAfter(start, 'day') || cursor.isSame(start, 'day'))
      && (cursor.isBefore(end, 'day') || cursor.isSame(end, 'day'));
    if (!inRange) {
      cells.push({ key: dateKey, dayLabel: String(cursor.date()), kind: 'out' });
    } else {
      cells.push({
        key: dateKey,
        dayLabel: sameMonth ? String(cursor.date()) : cursor.format('M/D'),
        value: valueByDate.get(dateKey) || 0,
        kind: 'in',
      });
    }
    cursor = cursor.add(1, 'day');
  }

  return (
    <div className="lm-export-tint-block" data-testid="export-calendar-heatmap">
      <div className="lm-export-tint-block__head">
        <span className="lm-export-tint-block__title">专注日历热力图</span>
        {legend}
      </div>
      <div className="lm-export-cal-weekdays">
        {weekdays.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="lm-export-cal-grid">
        {cells.map((cell) => {
          if (cell.kind === 'empty') {
            return <div key={cell.key} className="lm-export-cal-cell is-empty" />;
          }
          if (cell.kind === 'out') {
            return (
              <div
                key={cell.key}
                className="lm-export-cal-cell is-out"
                style={{ background: palette.heatOutBg, borderColor: palette.line }}
              >
                <span className="lm-export-cal-heat-cell__day">{cell.dayLabel}</span>
              </div>
            );
          }
          const val = cell.value || 0;
          const lvl = getHeatLevel(val, maxDaily);
          const valStr = val > 0 ? (val >= 60 ? `${(val / 60).toFixed(1)}h` : `${Math.round(val)}m`) : '';
          return (
            <div
              key={cell.key}
              className="lm-export-cal-cell"
              data-level={lvl}
              style={{
                background: palette.heatBg[lvl],
                borderColor: palette.heatBorder[lvl],
                color: palette.heatText[lvl],
              }}
            >
              <span className="lm-export-cal-heat-cell__day">{cell.dayLabel}</span>
              {valStr ? <span className="lm-export-cal-heat-cell__val">{valStr}</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
};
