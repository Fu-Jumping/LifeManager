import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import DailySummaryExport from './DailySummaryExport';
import { ExportMarkdownContent } from './summary-export/ExportMarkdownContent';
import { getExportPalette } from './summary-export/exportThemeTokens';
import type { Task } from '../types';

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => '保持专注与热爱',
}));

const baseProps = {
  date: '2026-03-18',
  stats: {
    focus: '1h',
    words: 20,
    completion: '1/1',
    tomorrow: 0,
  },
  focusLogs: [],
  tasks: [] as Task[],
  habits: [],
  habitRecords: [],
  journal: '',
  tomorrowTasks: [],
};

describe('DailySummaryExport', () => {
  it('formats Chinese weekday standalone via zh-cn locale and renders 10-cup water progress in ml', () => {
    render(
      <DailySummaryExport
        {...baseProps}
        waterRecord={{
          id: 'w1',
          date: '2026-03-18',
          amount: 1200,
          goal: 2000,
          goalUpdatedAt: '2026-03-18T08:00:00.000Z',
          intakes: [],
          createdAt: '2026-03-18T08:00:00.000Z',
          updatedAt: '2026-03-18T08:00:00.000Z',
        }}
      />,
    );

    expect(screen.getAllByText('星期三').length).toBeGreaterThanOrEqual(1);
    const dietSection = document.querySelector('[data-section-id="diet"]') as HTMLElement;
    expect(dietSection.textContent).toContain('1,200');
    expect(dietSection.textContent).toContain('2,000 ml');
    expect(dietSection.textContent).toContain('60%');
    expect(dietSection.querySelectorAll('.lm-export-water-cups img')).toHaveLength(10);
  });

  it('renders focus ribbon and donut charts for valid focus logs including cross-midnight and defensive times', () => {
    render(
      <DailySummaryExport
        {...baseProps}
        focusLogs={[
          {
            id: 'f-overlap-1',
            date: '2026-03-18',
            startTime: '09:00',
            endTime: '10:00',
            duration: 60,
            tag: '学习',
            createdAt: '2026-03-18T09:00:00.000Z',
            updatedAt: '2026-03-18T10:00:00.000Z',
          },
          {
            id: 'f-midnight',
            date: '2026-03-18',
            startTime: '23:30',
            endTime: '00:30',
            duration: 60,
            tag: '夜读',
            createdAt: '2026-03-18T23:30:00.000Z',
            updatedAt: '2026-03-19T00:30:00.000Z',
          },
          {
            id: 'f-malformed',
            date: '2026-03-18',
            startTime: 'bad-time',
            endTime: 'invalid',
            duration: 15,
            tag: '异常',
            createdAt: '2026-03-18T00:00:00.000Z',
            updatedAt: '2026-03-18T00:15:00.000Z',
          },
        ]}
      />,
    );

    expect(screen.getByTestId('daily-summary-export-focus-ribbon')).toBeInTheDocument();
    const legend = screen.getByTestId('daily-summary-export-focus-legend');
    expect(legend.textContent).toContain('学习');
    expect(legend.textContent).toContain('夜读');
  });

  it('guards whitespace journal and empty images, and renders h4/blockquote/code/italic/strike/safe links', () => {
    const { rerender } = render(
      <DailySummaryExport
        {...baseProps}
        journal={'   \n  '}
      />,
    );
    expect(screen.getByText('今日未写日记')).toBeInTheDocument();

    rerender(
      <DailySummaryExport
        {...baseProps}
        journal={[
          '#### 四级标题',
          '> 引用内容',
          '包含 `inlineCode`、*斜体*、~~删除线~~、[安全链接](https://example.com) 和 [危险](javascript:alert(1))',
          '![空图]()',
        ].join('\n')}
      />,
    );

    expect(screen.getByRole('heading', { level: 4, name: '四级标题' })).toBeInTheDocument();
    expect(document.querySelector('blockquote')).toHaveTextContent('引用内容');
    expect(document.querySelector('code')).toHaveTextContent('inlineCode');
    expect(document.querySelector('.lm-export-md em')).toHaveTextContent('斜体');
    expect(document.querySelector('del')).toHaveTextContent('删除线');
    const safeLink = screen.getByRole('link', { name: '安全链接' });
    expect(safeLink).toHaveAttribute('href', 'https://example.com');
    expect(screen.queryByRole('link', { name: '危险' })).not.toBeInTheDocument();
    expect(document.querySelector('.lm-export-md__image')).toBeNull();
  });

  it('renders empty state when all progress tasks resolve to null metrics and clamps percent to 100%', () => {
    const invalidProjectTask = {
      id: 'proj-null',
      title: '无有效配置项目',
      status: 'todo',
      isDailyPlan: false,
      dateMode: 'progress',
      timeSpent: 0,
      createdAt: '2026-03-18T08:00:00.000Z',
      updatedAt: '2026-03-18T08:00:00.000Z',
    } as Task;

    const { rerender } = render(
      <DailySummaryExport
        {...baseProps}
        sectionVisibility={{
          sleep: false,
          focus: false,
          diet: false,
          journal: false,
          tasks: false,
          projectProgress: true,
          habits: false,
          tomorrowTasks: false,
        }}
        tasks={[invalidProjectTask]}
      />,
    );
    expect(screen.getByText('暂无进行中的子项目')).toBeInTheDocument();

    const over100Project = {
      ...invalidProjectTask,
      id: 'proj-over',
      title: '超额完成项目',
      startDate: '2026-03-10',
      endDate: '2026-03-20',
      projectMeta: {
        kind: 'stage',
        status: 'completed',
        completedAt: '2026-03-18',
      },
      progressConfig: {
        type: 'count',
        total: 10,
        currentCount: 15,
        unit: '章',
      },
    } as Task;

    rerender(
      <DailySummaryExport
        {...baseProps}
        sectionVisibility={{
          sleep: false,
          focus: false,
          diet: false,
          journal: false,
          tasks: false,
          projectProgress: true,
          habits: false,
          tomorrowTasks: false,
        }}
        tasks={[over100Project]}
      />,
    );
    const bar = document.querySelector('.lm-export-progress-fill') as HTMLElement;
    expect(bar.style.width).toBe('100%');
  });

  it('honors dayStartHour for custom habits and late-night created project tasks', () => {
    const lateNightCreatedAt = new Date(2026, 3, 11, 1, 30, 0).toISOString();
    render(
      <DailySummaryExport
        {...baseProps}
        date="2026-04-10"
        dayStartHour={4}
        sectionVisibility={{
          sleep: true,
          focus: true,
          diet: true,
          journal: true,
          tasks: true,
          projectProgress: true,
          habits: true,
          tomorrowTasks: true,
        }}
        focusLogs={[
          {
            id: 'same-minute-log',
            date: '2026-04-10',
            startTime: '09:05',
            endTime: '09:05',
            duration: 20,
            tag: '速记专注',
            createdAt: '',
            updatedAt: '',
          },
        ]}
        habits={[
          {
            id: 'h-custom',
            title: '凌晨隔日习惯',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'custom', interval: 2 },
            archived: false,
            createdAt: new Date(2026, 3, 11, 2, 0, 0).toISOString(),
          },
        ]}
        tasks={[
          {
            id: 'proj-late-night',
            title: '深夜新建项目',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'progress',
            progressConfig: { type: 'count', total: 10, currentCount: 3, unit: '章' },
            projectMeta: { kind: 'continuous', status: 'in_progress' },
            timeSpent: 0,
            createdAt: lateNightCreatedAt,
            updatedAt: lateNightCreatedAt,
          },
        ]}
      />,
    );

    expect(screen.getByText('凌晨隔日习惯')).toBeInTheDocument();
    expect(screen.getByText('深夜新建项目')).toBeInTheDocument();
  });

  it('HLT-3 & HLT-7: renders net sleep duration (minus latency), hides empty yesterday diff, and handles nap-only sleep', () => {
    const { rerender } = render(
      <DailySummaryExport
        {...baseProps}
        sleep={{
          id: 'sleep-net',
          date: '2026-03-18',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          sleepLatencyMinutes: 30,
          quality: 4,
          tags: [],
          createdAt: '',
          updatedAt: '',
        }}
      />,
    );

    const sleepSection = document.querySelector('[data-section-id="sleep"]') as HTMLElement;
    expect(sleepSection.textContent).toContain('7h30min');
    expect(sleepSection.textContent).toContain('23:00 — 07:00');
    expect(sleepSection.textContent).not.toContain('较昨日');

    rerender(
      <DailySummaryExport
        {...baseProps}
        sleep={{
          id: 'sleep-net',
          date: '2026-03-18',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          sleepLatencyMinutes: 30,
          quality: 4,
          tags: [],
          createdAt: '',
          updatedAt: '',
        }}
        previousSleep={{
          id: 'sleep-prev',
          date: '2026-03-17',
          bedTime: '23:30',
          wakeTime: '07:00',
          duration: 420,
          quality: 3,
          tags: [],
          createdAt: '',
          updatedAt: '',
        }}
      />,
    );
    expect(document.querySelector('[data-section-id="sleep"]')?.textContent).toContain('较昨日 +30min');

    rerender(
      <DailySummaryExport
        {...baseProps}
        sleep={{
          id: 'sleep-nap-only',
          date: '2026-03-18',
          bedTime: '00:00',
          wakeTime: '00:00',
          duration: 0,
          quality: 3,
          tags: [],
          naps: [
            { id: 'n1', startTime: '13:10', endTime: '13:45', duration: 35, note: '午睡' },
          ],
          createdAt: '',
          updatedAt: '',
        }}
      />,
    );

    const napSection = document.querySelector('[data-section-id="sleep"]') as HTMLElement;
    expect(napSection.textContent).toContain('35min');
    expect(napSection.textContent).toContain('午睡 1 次');
    expect(napSection.textContent).toContain('13:10-13:45');
    expect(napSection.textContent).not.toContain('00:00 — 00:00');
  });

  it('T04-08: blocks external markdown images by default in DailySummaryExport and parses angle-bracketed spaces and quoted titles when allowed', () => {
    const markdown = [
      '![太空图](<https://example.com/my pic.png>)',
      '![标题图](https://example.com/with-title.png "说明文字")',
    ].join('\n');

    const { unmount } = render(
      <DailySummaryExport
        {...baseProps}
        journal={markdown}
      />,
    );
    // AUD-023: 默认拦截外链图片，避免导出时静默发起外部请求
    expect(document.querySelectorAll('.lm-export-md__image img')).toHaveLength(0);
    unmount();

    render(
      <ExportMarkdownContent
        markdown={markdown}
        palette={getExportPalette('emerald', 'light')}
        allowExternalImages
      />,
    );

    const imgs = Array.from(document.querySelectorAll('.lm-export-md__image img')) as HTMLImageElement[];
    expect(imgs).toHaveLength(2);
    expect(imgs[0].getAttribute('src')).toBe('https://example.com/my pic.png');
    expect(imgs[0].getAttribute('alt')).toBe('太空图');
    expect(imgs[1].getAttribute('src')).toBe('https://example.com/with-title.png');
    expect(imgs[1].getAttribute('alt')).toBe('标题图');
  });

  it('stops waiting after the 2s image fallback timeout instead of looping forever when an image stays incomplete', () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const offsetHeightDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        const colKey = (this as HTMLElement).getAttribute?.('data-column-key');
        if (colKey === 'left') return 400;
        if (colKey === 'right') return 420;
        return 100;
      },
    });
    const completeDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete');
    Object.defineProperty(HTMLImageElement.prototype, 'complete', {
      configurable: true,
      get: () => false,
    });

    try {
      render(
        <DailySummaryExport
          {...baseProps}
          tasks={[
            {
              id: 't-1',
              title: '今日任务',
              status: 'completed',
              isDailyPlan: true,
              planDate: '2026-03-18',
              timeSpent: 0,
              createdAt: '2026-03-18T08:00:00.000Z',
              updatedAt: '2026-03-18T08:00:00.000Z',
            },
          ]}
          journal={'今日记录\n\n![慢图](https://example.com/stalled.png)'}
        />,
      );

      const initial2sCalls = setTimeoutSpy.mock.calls.filter((call) => call[1] === 2000).length;
      expect(initial2sCalls).toBe(1);

      act(() => {
        vi.advanceTimersByTime(6_000);
      });

      const final2sCalls = setTimeoutSpy.mock.calls.filter((call) => call[1] === 2000).length;
      expect(final2sCalls).toBe(1);
    } finally {
      if (offsetHeightDesc) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeightDesc);
      } else {
        delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
      }
      if (completeDesc) {
        Object.defineProperty(HTMLImageElement.prototype, 'complete', completeDesc);
      } else {
        delete (HTMLImageElement.prototype as { complete?: boolean }).complete;
      }
      setTimeoutSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('Round 4: renders water progress with default 2000 ml fallback instead of 未记录 when waterRecord.goal is 0', () => {
    render(
      <DailySummaryExport
        {...baseProps}
        waterRecord={{
          id: 'w-missing-goal',
          date: '2026-03-18',
          amount: 1500,
          goal: 0,
          goalUpdatedAt: '2026-03-18T08:00:00.000Z',
          intakes: [],
          createdAt: '2026-03-18T08:00:00.000Z',
          updatedAt: '2026-03-18T08:00:00.000Z',
        }}
      />,
    );

    const dietSection = document.querySelector('[data-section-id="diet"]') as HTMLElement;
    expect(dietSection.textContent).not.toContain('未记录');
    expect(dietSection.textContent).toContain('1,500');
    expect(dietSection.textContent).toContain('2,000 ml');
    expect(dietSection.textContent).toContain('75%');
  });

  it('DC-09 & DC-14 & DC-16#4 & RC-13: handles water goal fallback, 3-col KPI hide, invalid focus startTime caption, deduplicated sleep tags, and Markdown table wide sheet', () => {
    const { container } = render(
      <DailySummaryExport
        {...baseProps}
        sectionVisibility={{
          sleep: true,
          focus: true,
          diet: true,
          journal: true,
          tasks: true,
          projectProgress: true,
          habits: false,
          tomorrowTasks: false,
        }}
        waterRecord={{
          id: 'w-no-goal',
          date: '2026-03-18',
          amount: 1500,
          goal: 0,
          goalUpdatedAt: '',
          intakes: [],
          createdAt: '',
          updatedAt: '',
        }}
        sleep={{
          id: 's-dup-tags',
          date: '2026-03-18',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: ['caffeine', 'caffeine', 'reading'],
          createdAt: '',
          updatedAt: '',
        }}
        focusLogs={[
          { id: 'f-no-start-1', date: '2026-03-18', startTime: '', endTime: '', duration: 30, tag: '复习' },
          { id: 'f-no-start-2', date: '2026-03-18', startTime: 'invalid', endTime: '', duration: 20, tag: '复习' },
        ]}
        tasks={[
          {
            id: 't1',
            title: '完成练习',
            status: 'completed',
            isDailyPlan: true,
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
        ]}
        journal={'| 项目 | 耗时 | 进展 | 备注 |\n| --- | --- | --- | --- |\n| 高数 | 2h | 完成 | 良好 |'}
      />,
    );

    // DC-09: missing/0 goal falls back to 2000 ml instead of 未记录
    const dietSection = container.querySelector('[data-section-id="diet"]') as HTMLElement;
    expect(dietSection.textContent).toContain('1,500');
    expect(dietSection.textContent).toContain('2,000 ml');
    expect(dietSection.textContent).toContain('75%');
    expect(dietSection.textContent).not.toContain('饮水 未记录');

    // DC-14: habits=false && tomorrowTasks=false hides 3rd KPI cell with 3-col grid
    const kpiStrip = container.querySelector('.lm-export-kpi-strip') as HTMLElement;
    expect(kpiStrip).toHaveClass('lm-export-kpi-strip--three-col');
    const kpiLabels = Array.from(kpiStrip.querySelectorAll('.lm-export-kpi-cell__label')).map((el) => el.textContent);
    expect(kpiLabels).toEqual(['专注时长', '完成计划', '今日记录']);

    // DC-16#4: 0 valid startTime shows 共 2 次专注 instead of 归并为 0 个连续时段; sleep tags deduplicated
    expect(screen.getByText('共 2 次专注')).toBeInTheDocument();
    expect(screen.queryByText(/归并为 0 个连续时段/)).not.toBeInTheDocument();
    const sleepTags = Array.from(container.querySelectorAll('[data-section-id="sleep"] .lm-export-sq-tag')).map(
      (el) => el.textContent,
    );
    expect(sleepTags).toEqual(['咖啡因', '阅读']);

    // RC-13: Markdown table forces stacked-long-journal wide sheet
    expect(document.getElementById('daily-summary-export')).toHaveAttribute('data-daily-layout', 'stacked-long-journal');
    expect(container.querySelector('.lm-export-journal-sheet')).toHaveClass('lm-export-journal-sheet--wide');
  });

  it('RC-06: breaks out of 2000ms pending-image wait loop and completes two-col height rebalance', async () => {
    vi.useFakeTimers();
    const offsetHeightSpy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('data-column-key') === 'left') return 200;
      if (this.getAttribute('data-column-key') === 'right') return 720;
      return 0;
    });
    const completeSpy = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);

    try {
      render(
        <DailySummaryExport
          {...baseProps}
          tasks={[
            {
              id: 't1',
              title: '任务一',
              status: 'completed',
              isDailyPlan: true,
              timeSpent: 0,
              createdAt: '',
              updatedAt: '',
            },
          ]}
          journal={'今日图文记录\n\n![慢图](https://example.com/slow.png)'}
        />,
      );

      // Initially starts in two-col waiting for pending image
      expect(document.getElementById('daily-summary-export')).toHaveAttribute('data-daily-layout', 'two-col');

      // After 2000ms timeout, imageWaitTimedOutRef skips waiting and rebalances to stacked-long-journal
      act(() => {
        vi.advanceTimersByTime(2100);
      });
      expect(document.getElementById('daily-summary-export')).toHaveAttribute('data-daily-layout', 'stacked-long-journal');
    } finally {
      completeSpy.mockRestore();
      offsetHeightSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('hides broken meal photo thumbnail smoothly when image loading fails', () => {
    render(
      <DailySummaryExport
        {...baseProps}
        dietRecords={[
          {
            id: 'meal-1',
            date: '2026-03-18',
            type: 'lunch',
            name: '番茄牛肉面',
            time: '12:15',
            tags: [],
            image: 'data:image/png;base64,broken',
            createdAt: '',
            updatedAt: '',
          },
        ]}
      />,
    );

    const thumb = document.querySelector('.lm-export-meal-card__thumb img') as HTMLImageElement;
    expect(thumb).not.toBeNull();
    fireEvent.error(thumb);
    expect(document.querySelector('.lm-export-meal-card__thumb')).toBeNull();
    expect(document.body.textContent).toContain('番茄牛肉面');
  });
});
