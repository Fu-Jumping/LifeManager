import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusLog } from '../../../types';
import {
  AreaTrendChart,
  CalendarHeatmap,
  DailyBarTrendChart,
  FocusRibbonChart,
  type TrendDayPoint,
} from '../exportSvgCharts';
import { getExportPalette } from '../exportThemeTokens';

const ANCHOR_DATE = '2026-12-02';
const ANCHOR_NOW_ISO = '2026-12-02T10:00:00.000Z';

const readWorkspaceText = (filePath: string): string => {
  const nodeProcess = process as NodeJS.Process & {
    getBuiltinModule?: (name: 'fs') => typeof import('node:fs');
  };
  return nodeProcess.getBuiltinModule?.('fs').readFileSync(filePath, 'utf8') ?? '';
};

const palette = getExportPalette('emerald', 'light');

const makeDays = (startDate: string, count: number, peakIndex = -1): TrendDayPoint[] =>
  Array.from({ length: count }, (_, idx) => {
    const d = dayjs(startDate).add(idx, 'day').format('YYYY-MM-DD');
    return {
      date: d,
      label: d,
      value: idx === peakIndex ? 240 : 60,
    };
  });

describe('Batch 3D M3: Summary Export charts & CSS regressions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(ANCHOR_NOW_ISO));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('AUD-221: CalendarHeatmap >36 months & AreaTrendChart edge peak anchoring', () => {
    it('aggregates >36 months into quarterly heatmap without dropping trailing months', () => {
      const dailyFocus: TrendDayPoint[] = [
        { date: '2022-03-15', label: '2022-03-15', value: 120 },
        { date: '2025-11-20', label: '2025-11-20', value: 300 },
      ];

      render(
        <CalendarHeatmap
          startDate="2022-01-01"
          endDate="2025-12-31"
          dailyFocus={dailyFocus}
          palette={palette}
        />,
      );

      const box = screen.getByTestId('export-monthly-heatmap');
      expect(box).toHaveTextContent('季度专注热力图');
      expect(box).toHaveTextContent('共 48 个月');
      expect(box).toHaveTextContent('2025 Q4');
      expect(box).toHaveTextContent('5h');
    });

    it('anchors AreaTrendChart peak text to start/end near edges and middle away from edges', () => {
      const rightPeakDays = makeDays('2026-11-20', 10, 9);
      const { unmount: unmountRight } = render(
        <AreaTrendChart days={rightPeakDays} palette={palette} />,
      );
      const rightText = screen.getByTestId('export-area-peak-dot').querySelector('text');
      expect(rightText).toHaveAttribute('text-anchor', 'end');
      unmountRight();

      const leftPeakDays = makeDays('2026-11-20', 10, 0);
      const { unmount: unmountLeft } = render(
        <AreaTrendChart days={leftPeakDays} palette={palette} />,
      );
      const leftText = screen.getByTestId('export-area-peak-dot').querySelector('text');
      expect(leftText).toHaveAttribute('text-anchor', 'start');
      unmountLeft();

      const midPeakDays = makeDays('2026-11-20', 10, 5);
      render(<AreaTrendChart days={midPeakDays} palette={palette} />);
      const midText = screen.getByTestId('export-area-peak-dot').querySelector('text');
      expect(midText).toHaveAttribute('text-anchor', 'middle');
    });
  });

  describe('AUD-260: SummaryExport.css overflow & wrapping guards', () => {
    it('enforces table-layout, wrapping, and truncation rules without color-mix()', () => {
      const css = readWorkspaceText('src/components/summary-export/SummaryExport.css');

      expect(css).not.toMatch(/color-mix\(/i);
      expect(css).toMatch(/\.lm-export-habit-matrix\s*\{[^}]*table-layout:\s*fixed/s);
      expect(css).toMatch(/\.lm-export-habit-matrix\s+td:first-child\s*\{[^}]*overflow-wrap:\s*anywhere/s);
      expect(css).toMatch(/\.lm-export-habit-matrix--compact\s+th:not\(:first-child\):not\(:last-child\)[^}]*width:\s*44px/s);
      expect(css).toMatch(/\.lm-export-habit-matrix--compact\s+th:last-child\s*\{[^}]*width:\s*74px/s);
      expect(css).toMatch(/\.lm-export-habit-matrix--compact\s+th\s*\{[^}]*white-space:\s*nowrap/s);
      expect(css).toMatch(/\.lm-export-sq-tag\s*\{[^}]*max-width:\s*100%[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis/s);
      expect(css).toMatch(/\.lm-export-meal-card__top\s*\{[^}]*flex-wrap:\s*wrap/s);
      expect(css).toMatch(/\.lm-export-meal-card__meta\s*\{[^}]*max-width:\s*100%[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis/s);
      expect(css).toMatch(/\.lm-export-ai-obs-item\s*\{[^}]*min-width:\s*0/s);
      expect(css).toMatch(/\.lm-export-ai-obs-item__text[^}]*\{[^}]*overflow-wrap:\s*anywhere/s);
      expect(css).toMatch(/\.lm-export-ai-action-row\s*\{[^}]*flex-wrap:\s*wrap[^}]*overflow-wrap:\s*anywhere/s);
      expect(css).toMatch(/\.lm-export-kpi-cell__value\s*\{[^}]*overflow-wrap:\s*anywhere/s);
      expect(css).not.toMatch(/\.lm-export-kpi-cell__value\s*\{[^}]*white-space:\s*nowrap/s);
    });
  });

  describe('AUD-299: 14-day DailyBarTrendChart tick collision & unique FocusRibbonChart clipPath IDs', () => {
    it('omits i=12 tick label on 14-day bar chart so i=12 and i=13 do not collide', () => {
      const days = makeDays('2026-12-01', 14);
      const { container } = render(
        <DailyBarTrendChart days={days} avgMinutes={60} palette={palette} />,
      );

      const texts = Array.from(container.querySelectorAll('svg text')).map((el) => el.textContent);
      expect(texts).toContain('12/01');
      expect(texts).toContain('12/11'); // i=10
      expect(texts).not.toContain('12/13'); // i=12 skipped
      expect(texts).toContain('12/14'); // i=13 kept
    });

    it('generates distinct clipPath IDs across multiple mounted FocusRibbonChart instances', () => {
      const logs: FocusLog[] = [
        {
          id: 'log-1',
          date: ANCHOR_DATE,
          startTime: '09:00',
          endTime: '10:30',
          duration: 90,
          tag: '学习',
          createdAt: ANCHOR_NOW_ISO,
          updatedAt: ANCHOR_NOW_ISO,
        },
      ];

      const { container } = render(
        <>
          <FocusRibbonChart logs={logs} palette={palette} />
          <FocusRibbonChart logs={logs} palette={palette} />
        </>,
      );

      const clipPaths = Array.from(container.querySelectorAll('clipPath'));
      expect(clipPaths).toHaveLength(2);
      const ids = clipPaths.map((el) => el.getAttribute('id')).filter(Boolean);
      expect(ids).toHaveLength(2);
      expect(new Set(ids).size).toBe(2);

      const groups = Array.from(container.querySelectorAll('g[clip-path]'));
      expect(groups.map((g) => g.getAttribute('clip-path'))).toEqual([
        `url(#${ids[0]})`,
        `url(#${ids[1]})`,
      ]);
    });
  });
});
