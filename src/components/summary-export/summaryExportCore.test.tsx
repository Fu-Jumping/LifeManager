import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import {
  VALID_EXPORT_THEMES,
  buildExportRootCssVars,
  getExportPalette,
  resolveExportColorMode,
  resolveExportDotColor,
} from './exportThemeTokens';
import {
  buildHourlyFocusBuckets,
  computeInclusiveDayCount,
  formatExportIsoWeekBadge,
  formatExportYearHeader,
  formatMealMeta,
  resolveRangeLayoutMode,
} from './exportFormatters';
import { resolveYearWeekNumber } from '../../utils/logicalDate';
import {
  AreaTrendChart,
  CalendarHeatmap,
  DailyBarTrendChart,
  FocusDonutChart,
  FocusRibbonChart,
} from './exportSvgCharts';
import {
  buildNormalizedFocusSegments,
  computeCroppedFocusAxis,
  computeDayPeriodTotals,
  mergeConsecutiveFocusLogs,
} from './exportFocusMath';
import { ExportMarkdownContent } from './ExportMarkdownContent';
import { decodeCommonHtmlEntities, stripMarkdownToPlainText } from '../../utils/markdownPlainText';

describe('summary-export core', () => {
  it('provides 12 complete pure hex/rgba palettes without color-mix or color(srgb)', () => {
    const colorModes = ['light', 'dark'] as const;
    for (const colorMode of colorModes) {
      for (const theme of VALID_EXPORT_THEMES) {
        const palette = getExportPalette(theme, colorMode);
        expect(palette.chartColors).toHaveLength(6);
        expect(palette.heatBg).toHaveLength(5);
        expect(palette.heatBorder).toHaveLength(5);
        expect(palette.heatText).toHaveLength(5);

        const cssVars = buildExportRootCssVars(palette) as Record<string, string>;
        const allValues = [
          ...Object.values(palette).flatMap((v) => (Array.isArray(v) ? v : [v])),
          ...Object.values(cssVars),
        ];
        for (const value of allValues) {
          if (typeof value === 'string') {
            expect(value).not.toContain('color-mix(');
            expect(value).not.toContain('color(');
          }
        }
      }
    }

    expect(resolveExportColorMode('dark', false)).toBe('dark');
    expect(resolveExportColorMode(undefined, true)).toBe('dark');
    expect(resolveExportColorMode(undefined, false)).toBe('light');
    expect(resolveExportDotColor('#2A8851', 'light', '#2A8851')).toBe('#2A8851');
    expect(resolveExportDotColor('#2A8851', 'dark', '#2A8851')).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('computes hourly focus buckets accurately with midnight wrap, overlap clamp, paused scale, and same-minute logs', () => {
    const buckets = buildHourlyFocusBuckets([
      { id: '1', date: '2026-12-25', startTime: '09:00', endTime: '10:00', duration: 60, tag: '学习' },
      { id: '2', date: '2026-12-25', startTime: '09:15', endTime: '09:45', duration: 30, tag: '学习' },
      { id: '3', date: '2026-12-25', startTime: '23:30', endTime: '00:30', duration: 60, tag: '夜读' },
      { id: '4', date: '2026-12-25', startTime: '14:00', endTime: '16:00', duration: 60, tag: '暂停缩放' },
      { id: '5', date: '2026-12-25', startTime: '18:05', endTime: '18:05', duration: 20, tag: '速记' },
      { id: '6', date: '2026-12-25', startTime: 'bad', endTime: 'time', duration: 15, tag: '无效' },
    ]);

    expect(buckets).toHaveLength(24);
    expect(buckets[9].value).toBe(60);
    expect(buckets[23].value).toBe(30);
    expect(buckets[0].value).toBe(30);
    expect(buckets[14].value).toBe(30);
    expect(buckets[15].value).toBe(30);
    expect(buckets[18].value).toBe(20);
  });

  it('merges consecutive pomodoro sessions and crops timeline axis to at least 4 hours', () => {
    const logs = [
      { id: 'p1', date: '2026-12-25', startTime: '10:00', endTime: '10:25', duration: 25, tag: '数学' },
      { id: 'p2', date: '2026-12-25', startTime: '10:30', endTime: '10:55', duration: 25, tag: '数学' },
      { id: 'p3', date: '2026-12-25', startTime: '11:30', endTime: '12:00', duration: 30, tag: '英语' },
    ];
    const merged = mergeConsecutiveFocusLogs(logs, 15);
    expect(merged).toHaveLength(2);
    expect(merged[0].count).toBe(2);
    expect(merged[0].totalDuration).toBe(50);

    const { segments } = buildNormalizedFocusSegments(logs);
    const axis = computeCroppedFocusAxis(segments);
    expect(axis.axisEnd - axis.axisStart).toBeGreaterThanOrEqual(240);
  });

  it('formats range metadata, meal tags and auto-selects weekly vs monthly layout mode', () => {
    expect(computeInclusiveDayCount('2026-12-01', '2026-12-08')).toBe(8);
    expect(resolveRangeLayoutMode('2026-12-01', '2026-12-08')).toBe('weekly');
    expect(resolveRangeLayoutMode('2026-12-01', '2026-12-20')).toBe('monthly');
    expect(formatExportYearHeader('2026-12-28', '2027-01-03')).toBe('2026 - 2027 年');
    expect(formatMealMeta({ tags: ['homemade'], cost: 12 })).toBe('自制 · ¥12');
    expect(formatMealMeta({ tags: ['takeout'], cost: 24.5 })).toBe('外卖 · ¥24.5');
  });

  it('renders SVG charts cleanly for populated, single-point, long-year and empty inputs', () => {
    const palette = getExportPalette('emerald', 'light');
    const { rerender, container } = render(
      <div>
        <FocusRibbonChart
          logs={[{ id: '1', date: '2026-12-25', startTime: '10:00', endTime: '12:00', duration: 120, tag: '开发' }]}
          palette={palette}
        />
        <FocusDonutChart items={[{ name: '开发', value: 120 }]} totalMinutes={120} palette={palette} />
        <DailyBarTrendChart
          days={[{ date: '2026-12-25', value: 120, label: '星期五' }]}
          avgMinutes={120}
          palette={palette}
        />
        <AreaTrendChart
          days={[{ date: '2026-12-25', value: 45, label: '12/25' }]}
          palette={palette}
        />
        <CalendarHeatmap
          startDate="2026-12-01"
          endDate="2026-12-31"
          dailyFocus={[{ date: '2026-12-25', value: 120, label: '12/25' }]}
          palette={palette}
        />
      </div>,
    );

    expect(screen.getByTestId('daily-summary-export-focus-ribbon')).toBeInTheDocument();
    expect(screen.getByTestId('export-area-peak-dot')).toBeInTheDocument();
    expect(container.querySelector('[data-single-point="true"]')).toBeInTheDocument();
    expect(screen.getByTestId('export-calendar-heatmap')).toBeInTheDocument();

    rerender(
      <div>
        <FocusDonutChart items={[]} totalMinutes={0} palette={palette} />
        <DailyBarTrendChart days={[{ date: '2026-12-25', value: 0, label: '周五' }]} avgMinutes={0} palette={palette} />
        <AreaTrendChart days={[{ date: '2026-12-25', value: 0, label: '12/25' }]} palette={palette} />
        <CalendarHeatmap
          startDate="2026-01-01"
          endDate="2026-12-31"
          dailyFocus={[{ date: '2026-06-01', value: 300, label: '06/01' }]}
          palette={palette}
        />
      </div>,
    );

    expect(screen.getByText('暂无数据')).toBeInTheDocument();
    expect(screen.getAllByText('暂无趋势数据')).toHaveLength(2);
    expect(screen.getByTestId('export-monthly-heatmap')).toBeInTheDocument();
  });

  it('renders static Markdown safely with image titles, spaces, and protocol filtering', () => {
    const palette = getExportPalette('sunrise', 'dark');
    render(
      <ExportMarkdownContent
        palette={palette}
        allowExternalImages
        markdown={[
          '#### 小节标题',
          '> 引用内容',
          '包含 `code`、*斜体*、~~删除~~、[安全](https://example.com) 与 [危险](javascript:alert(1))',
          '- [x] 已完成事项',
          '![太空图](<https://example.com/my pic.png>)',
          '![标题图](https://example.com/with-title.png "说明")',
          '![空图]()',
        ].join('\n')}
      />,
    );

    expect(screen.getByRole('heading', { level: 4, name: '小节标题' })).toBeInTheDocument();
    expect(document.querySelector('blockquote')).toHaveTextContent('引用内容');
    expect(document.querySelector('code')).toHaveTextContent('code');
    expect(document.querySelector('em')).toHaveTextContent('斜体');
    expect(document.querySelector('del')).toHaveTextContent('删除');
    expect(screen.getByRole('link', { name: '安全' })).toHaveAttribute('href', 'https://example.com');
    expect(screen.queryByRole('link', { name: '危险' })).not.toBeInTheDocument();
    expect(document.querySelector('[data-markdown-task-checked="true"]')).toHaveTextContent('已完成事项');

    const imgs = Array.from(document.querySelectorAll('.lm-export-md__image img')) as HTMLImageElement[];
    expect(imgs).toHaveLength(2);
    expect(imgs[0]).toHaveAttribute('src', 'https://example.com/my pic.png');
    expect(imgs[0]).toHaveAttribute('crossorigin', 'anonymous');
    expect(imgs[1]).toHaveAttribute('src', 'https://example.com/with-title.png');
  });

  it('TM-20: shifts early-morning segments by dayStartHour for merge, axis, and period totals', () => {
    const logs = [
      { id: 'n1', date: '2026-12-25', startTime: '23:30', endTime: '00:30', duration: 60, tag: '写代码' },
      { id: 'n2', date: '2026-12-25', startTime: '00:35', endTime: '02:30', duration: 115, tag: '写代码' },
    ];
    const { segments } = buildNormalizedFocusSegments(logs, 4);
    expect(segments[0]).toMatchObject({ start: 1410, end: 1470 });
    expect(segments[1]).toMatchObject({ start: 1475, end: 1590 });

    const merged = mergeConsecutiveFocusLogs(logs, 15, 4);
    expect(merged).toHaveLength(1);
    expect(merged[0].totalDuration).toBe(175);

    const totals = computeDayPeriodTotals(segments, 4);
    expect(totals.morning.mins).toBe(0);
    expect(totals.evening.mins).toBe(175);
    expect(totals.evening.overnightMins).toBe(145);

    const axis = computeCroppedFocusAxis(segments, 4);
    expect(axis.axisStart).toBe(1380);
    expect(axis.axisEnd).toBeGreaterThanOrEqual(1620);

    const palette = getExportPalette('emerald', 'light');
    render(<FocusRibbonChart logs={logs} palette={palette} dayStartHour={4} />);
    expect(screen.getByText('上午 04–12')).toBeInTheDocument();
  });

  it('TM-49: aligns Sunday-start week badge with resolveYearWeekNumber for 2027', () => {
    const expected = resolveYearWeekNumber('2027-01-03', 0);
    expect(expected).toEqual({ year: 2027, week: 2 });
    expect(formatExportIsoWeekBadge('2027-01-03', { endDate: '2027-01-09', startOfWeek: 0 })).toBe(
      `${expected.year} 年 第 ${expected.week} 周`,
    );
    expect(formatExportIsoWeekBadge('2024-12-30')).toBe('2025 年 第 1 周');
    expect(formatExportIsoWeekBadge('2026-12-27', { endDate: '2027-01-02', startOfWeek: 0 })).toBe('2026 年 第 53 周');
    expect(formatExportIsoWeekBadge('2025-12-28', { endDate: '2026-01-03', startOfWeek: 0 })).toBe('2026 年 第 1 周');
  });

  it('TM-54: prefixes month heatmap labels with YY.MM when custom range >42d crosses years', () => {
    const palette = getExportPalette('emerald', 'light');
    render(
      <CalendarHeatmap
        startDate="2025-05-01"
        endDate="2026-05-15"
        dailyFocus={[
          { date: '2025-05-05', value: 120, label: '05/05' },
          { date: '2026-05-05', value: 180, label: '05/05' },
        ]}
        palette={palette}
      />,
    );

    const heatmap = screen.getByTestId('export-monthly-heatmap');
    expect(heatmap).toHaveTextContent('25.05');
    expect(heatmap).toHaveTextContent('26.05');
    expect(heatmap).not.toHaveTextContent('5月');
  });

  it('renders nested blockquotes, headings, tables, images, and hr inside blockquotes', () => {
    const palette = getExportPalette('emerald', 'light');
    render(
      <ExportMarkdownContent
        palette={palette}
        allowExternalImages
        markdown={[
          '> ### 引用内标题',
          '> > 嵌套引用段落',
          '> ---',
          '> | 项目 | 状态 |',
          '> | --- | --- |',
          '> | 导出 | 完成 |',
          '> ![引用配图](https://example.com/quoted.png)',
        ].join('\n')}
      />,
    );

    const outerQuote = document.querySelector('blockquote');
    expect(outerQuote).not.toBeNull();
    expect(outerQuote?.querySelector('h3')).toHaveTextContent('引用内标题');
    expect(outerQuote?.querySelector('blockquote')).toHaveTextContent('嵌套引用段落');
    expect(outerQuote?.querySelector('hr.lm-export-md__hr')).not.toBeNull();
    expect(outerQuote?.querySelector('table.lm-export-md__table')).toHaveTextContent('完成');
    const img = outerQuote?.querySelector('img');
    expect(img).toHaveAttribute('src', 'https://example.com/quoted.png');
  });

  it('formats odd-hour AreaTrendChart midpoint as .5h instead of rounding up by +30m', () => {
    const palette = getExportPalette('emerald', 'light');
    const { container } = render(
      <AreaTrendChart
        days={[
          { date: '2026-04-01', value: 150, label: '04/01' },
          { date: '2026-04-02', value: 120, label: '04/02' },
        ]}
        palette={palette}
      />,
    );
    const svgTexts = Array.from(container.querySelectorAll('svg text')).map((n) => n.textContent);
    expect(svgTexts).toContain('3h');
    expect(svgTexts).toContain('1.5h');
    expect(svgTexts).not.toContain('2h');
  });

  it('rejects lone UTF-16 surrogates in decodeCommonHtmlEntities and strips balanced-paren image URLs cleanly', () => {
    expect(decodeCommonHtmlEntities('&#55296; &#xD800; &#xDFFF; &#65;')).toBe('&#55296; &#xD800; &#xDFFF; A');
    expect(stripMarkdownToPlainText('今天吃了 ![午餐](lifemanager-file://media/photo_(1).png) 真香')).toBe(
      '今天吃了 [图片：午餐] 真香',
    );
  });

  it('RC-04 & RC-13: renders nested blockquotes with headings, images, tables, and hr, and marks >=4-col tables dense', () => {
    const palette = getExportPalette('emerald', 'light');
    const { container } = render(
      <ExportMarkdownContent
        palette={palette}
        allowExternalImages
        markdown={[
          '> ### 引用内标题',
          '> > 二级嵌套引用内容',
          '> ![引用配图](https://example.com/quote-img.png)',
          '> | 列1 | 列2 | 列3 | 列4 |',
          '> | --- | --- | --- | --- |',
          '> | 值1 | 值2 | 值3 | 值4 |',
          '> ---',
        ].join('\n')}
      />,
    );

    const outerQuote = container.querySelector('blockquote') as HTMLElement;
    expect(outerQuote).not.toBeNull();
    expect(outerQuote.querySelector('h3')).toHaveTextContent('引用内标题');
    const nestedQuote = outerQuote.querySelector('blockquote') as HTMLElement;
    expect(nestedQuote).not.toBeNull();
    expect(nestedQuote).toHaveTextContent('二级嵌套引用内容');
    const img = outerQuote.querySelector('.lm-export-md__image img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', 'https://example.com/quote-img.png');
    const table = outerQuote.querySelector('table.lm-export-md__table') as HTMLTableElement;
    expect(table).not.toBeNull();
    expect(table).toHaveClass('lm-export-md__table--dense');
    expect(table).toHaveAttribute('data-col-count', '4');
    expect(table.textContent).toContain('值4');
    expect(outerQuote.querySelector('hr.lm-export-md__hr')).not.toBeNull();
  });

  it('DC-12 & DC-15 & DC-16#5: fixes AreaTrendChart odd-hour midpoint, FocusDonutChart sizing & >6 Other merge, and FocusRibbonChart anchors & dayStartHour=12', () => {
    const palette = getExportPalette('emerald', 'light');
    const eightTags = [
      { name: '数学', value: 120 },
      { name: '英语', value: 100 },
      { name: '专业课', value: 80 },
      { name: '阅读', value: 60 },
      { name: '复盘', value: 40 },
      { name: '整理', value: 30 },
      { name: '练字', value: 20 },
      { name: '冥想', value: 10 },
    ];
    const totalMins = eightTags.reduce((s, x) => s + x.value, 0);

    const { container, rerender } = render(
      <div>
        <AreaTrendChart
          days={[
            { date: '2026-12-01', value: 180, label: '12/01' },
            { date: '2026-12-02', value: 60, label: '12/02' },
          ]}
          palette={palette}
        />
        <FocusDonutChart
          items={eightTags}
          totalMinutes={totalMins}
          palette={palette}
          legendTestId="donut-8-tags"
        />
        <FocusRibbonChart
          logs={[
            { id: 'r1', date: '2026-12-25', startTime: '23:30', endTime: '02:00', duration: 150, tag: '夜读' },
          ]}
          palette={palette}
          dayStartHour={4}
        />
      </div>,
    );

    // AreaTrendChart odd-hour max (180m = 3h) midpoint must be 1.5h, not 2h
    const areaTexts = Array.from(
      container.querySelectorAll('svg[aria-label="专注趋势面积图"] text'),
    ).map((el) => el.textContent);
    expect(areaTexts).toContain('1.5h');
    expect(areaTexts).toContain('3h');

    // FocusDonutChart merges >6 tags into 6th slice + legend row "其他" and percentages sum to 100%
    const legend = screen.getByTestId('donut-8-tags');
    const legendRows = Array.from(legend.querySelectorAll('.lm-export-donut-legend__row'));
    expect(legendRows).toHaveLength(6);
    expect(legendRows[5]).toHaveTextContent('其他');
    const donutSlices = container.querySelectorAll('svg[aria-label="专注分布环形图"] circle[data-chart-fill]');
    expect(donutSlices).toHaveLength(6);
    const pctSum = Array.from(legend.querySelectorAll('.lm-export-donut-legend__pct')).reduce(
      (sum, el) => sum + Number.parseInt(el.textContent || '0', 10),
      0,
    );
    expect(pctSum).toBe(100);

    // FocusRibbonChart first/last tick anchors prevent right-edge clipping of 次日X:00
    const ribbonTexts = Array.from(
      container.querySelectorAll('svg[aria-label="专注时间轴"] g text'),
    );
    expect(ribbonTexts.length).toBeGreaterThanOrEqual(2);
    expect(ribbonTexts[0]).toHaveAttribute('text-anchor', 'start');
    expect(ribbonTexts[ribbonTexts.length - 1]).toHaveAttribute('text-anchor', 'end');

    // Long center duration (>=7 and >=9 chars) reduces font-size; dayStartHour=12 uses 午后 12–18 instead of 上午 00–12
    rerender(
      <div>
        <FocusDonutChart
          items={[{ name: '总计', value: 6510 }]}
          totalMinutes={6510}
          palette={palette}
        />
        <FocusRibbonChart
          logs={[
            { id: 'n1', date: '2026-12-25', startTime: '14:00', endTime: '15:00', duration: 60, tag: '午后' },
            { id: 'n2', date: '2026-12-25', startTime: '01:00', endTime: '02:00', duration: 60, tag: '凌晨' },
          ]}
          palette={palette}
          dayStartHour={12}
        />
      </div>,
    );

    const centerStrong = container.querySelector('.lm-export-donut-center strong') as HTMLElement;
    expect(centerStrong).toHaveTextContent('108h 30m');
    expect(centerStrong).toHaveAttribute('data-compact-center', 'true');
    expect(centerStrong.style.fontSize).toBe('15px');
    expect(screen.getByText('午后 12–18')).toBeInTheDocument();
    expect(screen.getByText('跨零点 00–12')).toBeInTheDocument();
    expect(screen.queryByText('上午 00–12')).not.toBeInTheDocument();
  });

  it('renders clean fallbacks when block or inline markdown images fail to load', () => {
    const palette = getExportPalette('emerald', 'light');
    const { container } = render(
      <ExportMarkdownContent
        palette={palette}
        allowExternalImages
        markdown={[
          '![损坏大图](https://example.com/broken-block.png)',
          '段落里的 ![损坏小图](https://example.com/broken-inline.png) 文本',
        ].join('\n\n')}
      />,
    );

    const blockImg = container.querySelector('.lm-export-md__image img') as HTMLImageElement;
    const inlineImg = container.querySelector('.lm-export-md__inline-img') as HTMLImageElement;
    expect(blockImg).not.toBeNull();
    expect(inlineImg).not.toBeNull();

    fireEvent.error(blockImg);
    fireEvent.error(inlineImg);

    expect(container.querySelector('[data-image-fallback="true"]')).toHaveTextContent('图片无法加载：损坏大图');
    expect(container.textContent).toContain('[图片无法加载：损坏小图]');
    expect(container.querySelectorAll('img')).toHaveLength(0);
  });
});
