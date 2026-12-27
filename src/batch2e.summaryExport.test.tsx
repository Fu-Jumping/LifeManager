import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, FocusLog } from './types';
import { DEFAULT_SETTINGS, mergeSettings } from './shared/settings';
import {
  buildNormalizedFocusSegments,
  computeCroppedFocusAxis,
  computeDayPeriodTotals,
} from './components/summary-export/exportFocusMath';
import { formatExportClockHHMM } from './components/summary-export/exportFormatters';
import { FocusRibbonChart } from './components/summary-export/exportSvgCharts';
import { ExportMarkdownContent } from './components/summary-export/ExportMarkdownContent';
import { parseMarkdown } from './utils/markdownUtils';
import {
  getExportPalette,
  VALID_EXPORT_THEMES,
  type ExportColorMode,
} from './components/summary-export/exportThemeTokens';

const ANCHOR_DATE = '2026-12-26';
const ANCHOR_WEEK_START = '2026-12-21';
const ANCHOR_WEEK_END = '2026-12-27';

const mockGetDB = vi.fn<() => Promise<DBData>>();
const mockEnsureLocalMediaAuthorized = vi.fn();
const mockAuthorizeLocalMarkdownMedia = vi.fn();
const mockRunExportWithDefaultPath = vi.fn();
const mockWaitForExportContainerReady = vi.fn();
const mockLoadingClose = vi.fn();
const mockMessageError = vi.fn();
const mockCaptureOverride = vi.fn();
const captureState = { useMock: false };

vi.mock('./services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: () => mockGetDB(),
  updateDB: vi.fn(),
}));

vi.mock('./hooks/useLogicalToday', () => ({
  useLogicalToday: () => ANCHOR_DATE,
}));

vi.mock('./hooks/useAphorism', () => ({
  useDailyQuote: () => '保持专注，稳步前行',
}));

vi.mock('./context/ThemeContext', () => ({
  useTheme: () => ({
    currentTheme: 'emerald',
    resolvedColorMode: 'light',
  }),
}));

vi.mock('./services/mediaAuthorization', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./services/mediaAuthorization')>();
  return {
    ...actual,
    ensureLocalMediaAuthorized: (...args: unknown[]) => mockEnsureLocalMediaAuthorized(...args),
    authorizeLocalMarkdownMedia: (...args: unknown[]) => mockAuthorizeLocalMarkdownMedia(...args),
  };
});

vi.mock('./utils/exportCapture', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./utils/exportCapture')>();
  return {
    ...actual,
    captureElementToPngDataUrl: (el: HTMLElement, opts?: unknown) => {
      if (captureState.useMock) {
        return mockCaptureOverride(el, opts);
      }
      return actual.captureElementToPngDataUrl(el, opts as Parameters<typeof actual.captureElementToPngDataUrl>[1]);
    },
    buildExportHtml2CanvasOptions: () => ({ scale: 2 }),
  };
});

vi.mock('./utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: (...args: unknown[]) => mockRunExportWithDefaultPath(...args),
}));

vi.mock('./utils/exportRender', () => ({
  waitForExportContainerReady: (...args: unknown[]) => mockWaitForExportContainerReady(...args),
}));

vi.mock('./components/DailySummaryExport', () => ({
  default: () => <div id="daily-summary-export" data-testid="daily-summary-export" />,
}));

vi.mock('./components/WeeklySummaryExport', () => ({
  default: () => <div id="weekly-summary-export" data-testid="weekly-summary-export" />,
}));

vi.mock('./components/MarkdownEditor', () => ({
  default: () => <div data-testid="mock-markdown-editor" />,
}));

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const MockApp = Object.assign(
    (props: React.ComponentProps<typeof actual.App>) => React.createElement(actual.App, props),
    actual.App,
    {
      useApp: () => ({
        message: {
          error: mockMessageError,
          warning: vi.fn(),
          success: vi.fn(),
          info: vi.fn(),
          loading: vi.fn(() => mockLoadingClose),
        },
        modal: {
          confirm: vi.fn(),
        },
      }),
    },
  );
  return {
    ...actual,
    App: MockApp,
  };
});

import {
  captureElementToPngDataUrl,
  ExportCancelledError,
} from './utils/exportCapture';
import DailySummary from './pages/DailySummary';
import WeeklyReviewModal from './pages/Calendar/components/WeeklyReviewModal';

const buildEmptyDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: mergeSettings(DEFAULT_SETTINGS),
  ...overrides,
});

// WCAG 2.1 color parsing, alpha compositing & relative luminance helpers
interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const parseColorToRgba = (color: string): Rgba => {
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: 1,
      };
    }
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: 1,
    };
  }
  const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(trimmed);
  if (!match) {
    throw new Error(`Unsupported color format in palette check: ${color}`);
  }
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] !== undefined ? Number(match[4]) : 1,
  };
};

const compositeOver = (fg: Rgba, bg: Rgba): Rgba => {
  const alpha = fg.a + bg.a * (1 - fg.a);
  if (alpha <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
};

const relativeLuminance = (rgb: Rgba): number => {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
};

const contrastRatio = (fgColor: string, bgColor: string, backdropColor = '#FFFFFF'): number => {
  const backdrop = parseColorToRgba(backdropColor);
  const bg = compositeOver(parseColorToRgba(bgColor), backdrop);
  const fg = compositeOver(parseColorToRgba(fgColor), bg);
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
};

describe('Wave 2 Batch 2E — Summary Export, Markdown & WCAG Contrast Acceptance/Regression', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    captureState.useMock = false;
    mockCaptureOverride.mockReset();
    mockEnsureLocalMediaAuthorized.mockResolvedValue([]);
    mockAuthorizeLocalMarkdownMedia.mockResolvedValue([]);
    mockRunExportWithDefaultPath.mockResolvedValue(undefined);
    mockWaitForExportContainerReady.mockImplementation(async (ref: React.RefObject<HTMLElement | null>) => {
      return ref.current?.firstElementChild as HTMLElement;
    });
    mockGetDB.mockResolvedValue(buildEmptyDb());
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      writable: true,
      value: {
        saveImage: vi.fn().mockResolvedValue({ success: true }),
        selectDirectory: vi.fn().mockResolvedValue({ canceled: false, filePaths: ['C:\\exports'] }),
      },
    });
  });

  describe('AUD-116: Cross-midnight focus timeline & unallocated empty state', () => {
    it('conserves cross-midnight 23:30-00:30 minutes, extends axis past 24:00, and renders overnight label & empty state', () => {
      expect(formatExportClockHHMM(1440)).toBe('24:00');
      expect(formatExportClockHHMM(1500)).toBe('次日 01:00');

      const crossMidnightLog: FocusLog = {
        id: 'f-cross',
        date: ANCHOR_DATE,
        startTime: '23:30',
        endTime: '00:30',
        duration: 60,
        tag: '夜读',
      };
      const { segments } = buildNormalizedFocusSegments([crossMidnightLog]);
      expect(segments).toHaveLength(1);
      expect(segments[0].start).toBe(1410);
      expect(segments[0].end).toBe(1470);

      const axis = computeCroppedFocusAxis(segments);
      expect(axis.axisEnd).toBeGreaterThan(1440);
      expect(axis.axisEnd).toBeLessThanOrEqual(2880);

      const totals = computeDayPeriodTotals(segments);
      const sumMins = totals.morning.mins + totals.afternoon.mins + totals.evening.mins;
      expect(sumMins).toBe(60);
      expect((totals.evening as { overnightMins?: number }).overnightMins).toBe(30);
      expect(totals.evening.count).toBe(1);

      const palette = getExportPalette('emerald', 'light');
      const { rerender } = render(<FocusRibbonChart logs={[crossMidnightLog]} palette={palette} />);
      expect(screen.getByText(/含跨零点 30m/)).toBeInTheDocument();
      expect(screen.getByText('次日1:00')).toBeInTheDocument();

      const untimedOnly: FocusLog = {
        id: 'f-untimed',
        date: ANCHOR_DATE,
        startTime: '',
        endTime: '',
        duration: 45,
        tag: '阅读',
      };
      rerender(<FocusRibbonChart logs={[untimedOnly]} palette={palette} />);
      expect(screen.getByText('暂无可展示的时段分布')).toBeInTheDocument();
    });
  });

  describe('AUD-146: Single-pass Markdown inline tokenization without sentinel or URL corruption', () => {
    it('protects code spans from bold parsing and supports raw inlineMode in parseMarkdown', () => {
      const htmlBlocks = parseMarkdown('`**foo**` and **bar**');
      expect(htmlBlocks[0].content).toContain('<code>**foo**</code> and <strong>bar</strong>');
      expect(htmlBlocks[0].content).not.toContain('<strong>foo</strong>');

      const rawBlocks = (
        parseMarkdown as (md: string, opts?: { inlineMode?: 'html' | 'raw' }) => ReturnType<typeof parseMarkdown>
      )('> quote with `**foo**` & <script>', { inlineMode: 'raw' });
      expect(rawBlocks[0].type).toBe('blockquote');
      expect(rawBlocks[0].content).toBe('quote with `**foo**` & <script>');
    });

    it('preserves URL formatting chars, code spans, literal \\uE000CODE_0\\uE000, blockquotes, h4, and neutralizes XSS', () => {
      const palette = getExportPalette('emerald', 'light');
      const markdown = [
        '#### 小节标题',
        '> 引用内容 with **bold** *em* ~~del~~',
        '[link](https://example.com/a*b*c/~~del~~/end) and `**foo**` and \\uE000CODE_0\\uE000 and \uE000CODE_0\uE000',
        '<script>alert(1)</script> [bad](javascript:alert(1))',
      ].join('\n');

      const { container } = render(<ExportMarkdownContent markdown={markdown} palette={palette} />);

      const h4 = container.querySelector('h4');
      expect(h4).toHaveTextContent('小节标题');
      const bq = container.querySelector('blockquote');
      expect(bq).toBeInTheDocument();
      expect(bq?.querySelector('strong')).toHaveTextContent('bold');
      expect(bq?.querySelector('em')).toHaveTextContent('em');
      expect(bq?.querySelector('del')).toHaveTextContent('del');

      const safeLink = container.querySelector('a');
      expect(safeLink).toHaveAttribute('href', 'https://example.com/a*b*c/~~del~~/end');

      const codeEl = container.querySelector('code');
      expect(codeEl).toHaveTextContent('**foo**');
      expect(codeEl?.querySelector('strong')).toBeNull();

      expect(container.textContent).toContain('\uE000CODE_0\uE000');
      expect(container.querySelector('script')).toBeNull();
      expect(container.textContent).toContain('<script>alert(1)</script>');
      expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    });
  });

  describe('AUD-173 & AUD-174 (exportCapture, DailySummary, WeeklyReviewModal)', () => {
    it('rejects with ExportCancelledError when element disconnects from DOM', async () => {
      const detachedEl = document.createElement('div');
      await expect(captureElementToPngDataUrl(detachedEl)).rejects.toBeInstanceOf(ExportCancelledError);
    });

    it('DailySummary authorizes day meal images, unmounts export DOM & dismisses loading before confirm, and exits silently on ExportCancelledError', async () => {
      captureState.useMock = true;
      mockCaptureOverride.mockResolvedValue('data:image/png;base64,AAAA');
      mockGetDB.mockResolvedValue(
        buildEmptyDb({
          dietRecords: [
            {
              id: 'meal-ds',
              date: ANCHOR_DATE,
              time: '12:00',
              type: 'lunch',
              name: '鸡胸肉沙拉',
              image: 'lifemanager-file:///C:/diet/lunch.jpg',
              tags: [],
              createdAt: ANCHOR_DATE,
              updatedAt: ANCHOR_DATE,
            },
          ],
        }),
      );

      let resolveConfirm!: () => void;
      mockRunExportWithDefaultPath.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveConfirm = resolve;
          }),
      );

      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('home-export-summary-image')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('home-export-summary-image'));
      await waitFor(() => {
        expect(screen.getByTestId('home-export-confirm-save')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('home-export-confirm-save'));

      await waitFor(() => {
        expect(mockRunExportWithDefaultPath).toHaveBeenCalled();
      });

      expect(mockEnsureLocalMediaAuthorized).toHaveBeenCalledWith(['lifemanager-file:///C:/diet/lunch.jpg']);
      expect(mockLoadingClose).toHaveBeenCalled();
      expect(screen.queryByTestId('daily-summary-export')).not.toBeInTheDocument();

      resolveConfirm();
      await waitFor(() => {
        expect(screen.getByTestId('home-export-summary-image')).not.toBeDisabled();
      });

      // ExportCancelledError exits silently
      mockCaptureOverride.mockRejectedValueOnce(new ExportCancelledError());
      fireEvent.click(screen.getByTestId('home-export-summary-image'));
      await waitFor(() => {
        expect(screen.getByTestId('home-export-confirm-save')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('home-export-confirm-save'));
      await waitFor(() => {
        expect(mockCaptureOverride).toHaveBeenCalledTimes(2);
      });
      await waitFor(() => {
        expect(screen.getByTestId('home-export-summary-image')).not.toBeDisabled();
      });
      expect(mockMessageError).not.toHaveBeenCalled();
    });

    it('WeeklyReviewModal unmounts export DOM before confirm, exits silently on ExportCancelledError, and falls back to browser download when selectDirectory/selectMedia & exportPath are absent', async () => {
      captureState.useMock = true;
      mockCaptureOverride.mockResolvedValue('data:image/png;base64,BBBB');
      mockGetDB.mockResolvedValue(
        buildEmptyDb({
          settings: mergeSettings({
            ...DEFAULT_SETTINGS,
            general: { ...DEFAULT_SETTINGS.general, exportPath: '' },
          }),
        }),
      );

      let resolveConfirm!: () => void;
      mockRunExportWithDefaultPath.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveConfirm = resolve;
          }),
      );

      const { rerender } = render(
        <AntdApp>
          <WeeklyReviewModal
            visible
            onCancel={vi.fn()}
            startDate={dayjs(ANCHOR_WEEK_START)}
            endDate={dayjs(ANCHOR_WEEK_END)}
            dayStartHour={0}
            startOfWeek={1}
          />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('weekly-review-export-button')).not.toBeDisabled();
      });

      fireEvent.click(screen.getByTestId('weekly-review-export-button'));

      await waitFor(() => {
        expect(mockRunExportWithDefaultPath).toHaveBeenCalled();
      });
      expect(mockLoadingClose).toHaveBeenCalled();
      expect(screen.queryByTestId('weekly-summary-export')).not.toBeInTheDocument();

      await act(async () => {
        resolveConfirm();
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(screen.getByTestId('weekly-review-export-button')).not.toBeDisabled();
      });

      // Without selectDirectory or selectMedia (and empty exportPath), falls back to browser download rather than runExportWithDefaultPath
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        writable: true,
        value: {
          saveImage: vi.fn(),
        },
      });
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      rerender(
        <AntdApp>
          <WeeklyReviewModal
            visible
            onCancel={vi.fn()}
            startDate={dayjs(ANCHOR_WEEK_START)}
            endDate={dayjs(ANCHOR_WEEK_END)}
            dayStartHour={0}
            startOfWeek={1}
          />
        </AntdApp>,
      );
      fireEvent.click(screen.getByTestId('weekly-review-export-button'));
      await waitFor(() => {
        expect(clickSpy).toHaveBeenCalled();
      });
      expect(mockRunExportWithDefaultPath).toHaveBeenCalledTimes(1);
      clickSpy.mockRestore();

      await waitFor(() => {
        expect(screen.getByTestId('weekly-review-export-button')).not.toBeDisabled();
      });

      // ExportCancelledError exits silently
      mockCaptureOverride.mockRejectedValueOnce(new ExportCancelledError());
      fireEvent.click(screen.getByTestId('weekly-review-export-button'));
      await waitFor(() => {
        expect(mockCaptureOverride).toHaveBeenCalledTimes(3);
      });
      expect(mockMessageError).not.toHaveBeenCalled();
    });
  });

  describe('AUD-205: WCAG 2.1 AA contrast compliance across all 12 export palettes (6 themes x light/dark)', () => {
    it.each(VALID_EXPORT_THEMES)('verifies WCAG 2.1 contrast thresholds for theme %s in light and dark modes', (theme) => {
      for (const mode of ['light', 'dark'] as ExportColorMode[]) {
        const p = getExportPalette(theme, mode);

        expect(contrastRatio(p.heatText[3], p.heatBg[3], p.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.onAccent, p.accent, p.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.accentStrong, p.accentSoft, p.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.accentStrong, p.surfaceSubtle, p.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.textTertiary, p.bg, p.bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.textTertiary, p.surface, p.bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.textTertiary, p.surfaceSubtle, p.bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.danger, p.dangerSoft, p.surfaceSubtle)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.danger, p.dangerSoft, p.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.heroDateColor, p.bg, p.bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.sleepDurationColor, p.bg, p.bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.sleepUnitColor, p.surfaceSubtle, p.bg)).toBeGreaterThanOrEqual(4.5);

        if (mode === 'dark') {
          expect(contrastRatio(p.barLowFill, p.surfaceSubtle, p.bg)).toBeGreaterThanOrEqual(2.9);
        }
      }
    });
  });
});
