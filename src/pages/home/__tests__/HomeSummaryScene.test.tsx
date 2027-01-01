import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';

import HomeGoalsCard from '../HomeGoalsCard';
import HomeHabitsCard from '../HomeHabitsCard';
import HomeHero from '../HomeHero';
import HomeJournalCard from '../HomeJournalCard';
import HomeSummaryScene from '../HomeSummaryScene';
import {
  HOME_CARD_COLUMN_GROUPS_THREE,
  HOME_CARD_ORDER,
  buildHomeCardColumns,
} from '../homeCardLayout';
import { resolveHomeColumnCount } from '../useHomeColumnCount';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

const sceneSource = nodeFs.readFileSync('src/pages/home/HomeSummaryScene.tsx', 'utf8');
const sceneCss = nodeFs.readFileSync('src/pages/home/HomeSummaryScene.css', 'utf8');

const getCssBlock = (cssText: string, selectorPattern: RegExp) => {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
};

describe('HomeSummaryScene layout', () => {
  it('keeps three columns at the design width even with a 15px scrollbar gutter', () => {
    expect(resolveHomeColumnCount(960)).toBe(3);
    expect(resolveHomeColumnCount(945)).toBe(3);
    expect(resolveHomeColumnCount(920)).toBe(2);
    expect(resolveHomeColumnCount(720)).toBe(2);
    expect(resolveHomeColumnCount(719)).toBe(1);
    expect(resolveHomeColumnCount(625)).toBe(1);
    expect(resolveHomeColumnCount(585)).toBe(1);
  });

  it('keeps the two-column and one-column reading order', () => {
    expect(HOME_CARD_ORDER).toEqual(['sleep', 'goals', 'diet', 'habits', 'focus', 'journal']);
  });

  it('splits into the three confirmed semantic columns', () => {
    expect(HOME_CARD_COLUMN_GROUPS_THREE).toEqual([
      ['journal'],
      ['goals', 'habits'],
      ['focus', 'sleep', 'diet'],
    ]);
    expect(buildHomeCardColumns(HOME_CARD_ORDER, 3)).toEqual([
      ['journal'],
      ['goals', 'habits'],
      ['focus', 'sleep', 'diet'],
    ]);
  });

  it('filters hidden cards inside the three semantic columns', () => {
    expect(buildHomeCardColumns(['journal', 'goals', 'sleep', 'diet'], 3)).toEqual([
      ['journal'],
      ['goals'],
      ['sleep', 'diet'],
    ]);
  });

  it('splits into two balanced columns in the existing reading order', () => {
    expect(buildHomeCardColumns(HOME_CARD_ORDER, 2)).toEqual([
      ['sleep', 'goals', 'diet'],
      ['habits', 'focus', 'journal'],
    ]);
  });

  it('falls back to one column in the existing reading order', () => {
    expect(buildHomeCardColumns(HOME_CARD_ORDER, 1)).toEqual([HOME_CARD_ORDER]);
  });

  it('omits page-level drag safe band now that the 38px L-shell titlebar owns window dragging', () => {
    render(<HomeSummaryScene hero={<div data-testid="mock-hero" />} cards={{}} />);

    expect(screen.queryByTestId('home-summary-drag-band')).not.toBeInTheDocument();
    expect(sceneSource).not.toContain('lm-home-drag-band');
  });

  it('filters empty columns when cards are hidden, balances two-column splits, and shows empty hint when all hidden', () => {
    expect(buildHomeCardColumns(['goals', 'sleep'], 3)).toEqual([
      ['goals'],
      ['sleep'],
    ]);
    expect(buildHomeCardColumns(['sleep', 'goals', 'diet', 'habits'], 2)).toEqual([
      ['sleep', 'goals'],
      ['diet', 'habits'],
    ]);
    expect(buildHomeCardColumns([], 3)).toEqual([]);

    const { rerender } = render(
      <HomeSummaryScene
        hero={<div data-testid="mock-hero" />}
        cards={{
          goals: <div data-testid="mock-goals" />,
          sleep: <div data-testid="mock-sleep" />,
        }}
      />,
    );

    const columns = screen.getByTestId('home-summary-columns');
    expect(columns).toHaveAttribute('data-rendered-columns', '2');
    expect(columns).toHaveAttribute('data-lead-journal', 'false');
    expect(columns.querySelectorAll('.lm-home-column')).toHaveLength(2);
    expect(columns.querySelectorAll('.lm-home-column[data-column-role="status"]')).toHaveLength(0);

    rerender(
      <HomeSummaryScene
        hero={<div data-testid="mock-hero" />}
        cards={{
          journal: <div data-testid="mock-journal" />,
          goals: <div data-testid="mock-goals" />,
          focus: <div data-testid="mock-focus" />,
          sleep: <div data-testid="mock-sleep" />,
          diet: <div data-testid="mock-diet" />,
        }}
      />,
    );
    const threeCols = screen.getByTestId('home-summary-columns');
    expect(threeCols).toHaveAttribute('data-rendered-columns', '3');
    expect(threeCols.querySelectorAll('.lm-home-column[data-column-role="status"]')).toHaveLength(1);
    expect(threeCols.querySelector('.lm-home-column[data-column-index="2"]')).toHaveAttribute('data-column-role', 'status');

    rerender(<HomeSummaryScene hero={<div data-testid="mock-hero" />} cards={{}} />);
    expect(screen.getByTestId('home-summary-empty')).toBeInTheDocument();
  });

  it('scopes journal body font size away from headings, removes block-content-editable min-height 100%, and preserves focus track contrast', () => {
    const h1Block = getCssBlock(sceneCss, /\.lm-home-journal__editor \.block-h1\s*\{([\s\S]*?)\n\}/);
    const h2Block = getCssBlock(sceneCss, /\.lm-home-journal__editor \.block-h2\s*\{([\s\S]*?)\n\}/);
    const h3Block = getCssBlock(sceneCss, /\.lm-home-journal__editor \.block-h3\s*\{([\s\S]*?)\n\}/);
    expect(h1Block).toContain('font-size: 20px');
    expect(h2Block).toContain('font-size: 17px');
    expect(h3Block).toContain('font-size: 15px');

    const sharedEditorBlock = getCssBlock(
      sceneCss,
      /\.lm-home-journal__editor \.ProseMirror,\s*\.lm-home-journal__editor \.block-content-editable,\s*\.lm-home-journal__editor \.block-item:not\(\.blockquote-wrapper\),\s*\.lm-home-journal__editor \.block-content\s*\{([\s\S]*?)\n\}/,
    );
    expect(sharedEditorBlock).not.toContain('min-height: 100%');
    expect(sharedEditorBlock).not.toContain('font-size: 14px');

    const focusSegBlock = getCssBlock(sceneCss, /\.lm-home-focus__segment\s*\{([\s\S]*?)\n\}/);
    expect(focusSegBlock).toContain('color-mix(in srgb, var(--lm-paper-accent) 76%, var(--lm-paper-surface))');
    expect(sceneCss).toContain("html[data-color-mode='dark'] .lm-home-focus__segment");
  });

  it('anchors palm shadow and theme glow to y=0, decards non-journal sections, and adapts dark warm-charcoal 4x6 themes', () => {
    const rootBlock = getCssBlock(sceneCss, /\.lm-home-summary\s*\{([\s\S]*?)\n\}/);
    expect(rootBlock).toContain('padding-top: 46px');

    const glowBlock = getCssBlock(sceneCss, /\.lm-home-summary::before\s*\{([\s\S]*?)\n\}/);
    expect(glowBlock).toContain('top: 0');
    expect(glowBlock).toContain('right: 0');

    const palmBlock = getCssBlock(sceneCss, /\.lm-home-palm-shadow\s*\{([\s\S]*?)\n\}/);
    expect(palmBlock).toContain('top: 0');
    expect(palmBlock).toContain('right: 0');

    expect(sceneCss).not.toContain('.lm-home-drag-band');
    expect(sceneCss).not.toContain('134px');

    const heroBlock = getCssBlock(sceneCss, /\.lm-home-hero\s*\{([\s\S]*?)\n\}/);
    expect(heroBlock).toContain('border-bottom: 1px solid var(--lm-paper-line)');

    const surfaceBlock = getCssBlock(sceneCss, /\.lm-home-card--surface\s*\{([\s\S]*?)\n\}/);
    expect(surfaceBlock).toContain('background: var(--lm-paper-surface)');

    const sectionBlock = getCssBlock(sceneCss, /\.lm-home-card--section\s*\{([\s\S]*?)\n\}/);
    expect(sectionBlock).toContain('background: transparent');
    expect(sectionBlock).toContain('border: 0');

    expect(sceneCss).toContain('--lm-home-veil-wash');
    expect(sceneCss).toContain("data-column-role='status'");
    const titleBlock = getCssBlock(sceneCss, /\r?\n\.lm-home-card__title\s*\{([\s\S]*?)\r?\n\}/);
    expect(titleBlock).toContain('color: var(--lm-paper-text)');
    expect(titleBlock).toContain('font-weight: 640');

    expect(sceneCss).toContain("html[data-color-mode='dark'] .lm-home-summary::before");
    expect(sceneCss).toContain("html[data-color-mode='dark'] .lm-home-palm-shadow");
    expect(sceneCss).toContain("html[data-color-mode='dark'] .lm-home-date-button img");
    expect(sceneCss).not.toContain('.lm-home-check.is-checked img');
    expect(sceneCss).not.toContain('.lm-home-check img');
    expect(sceneCss).toContain('.lm-home-check .lm-ds-checkmark');
  });

  it('renders topbar 导出长图 button without 本周总结 even when journal card is hidden, and marks goals/habits lists with scroll edge fade', () => {
    const onExportSummary = vi.fn();
    render(
      <HomeSummaryScene
        hero={(
          <HomeHero
            dateLabel="2026年12月25日"
            weekdayLabel="星期五"
            weekLabel="第 52 周"
            currentDate="2026-12-25"
            pastDate="2026-12-24"
            viewMode="today"
            greetingTitle="早上好"
            quote="专注当下"
            metrics={{ focusMinutes: 0, completedTasks: 0, totalTasks: 1, journalChars: 0, planCount: 0 }}
            onSelectToday={vi.fn()}
            onSelectYesterday={vi.fn()}
            onSelectPast={vi.fn()}
            onOpenWeek={vi.fn()}
            onExportSummary={onExportSummary}
          />
        )}
        cards={{
          goals: (
            <HomeGoalsCard
              tasks={[{
                id: 't1',
                title: '整理周报',
                color: '#2A8851',
                completed: false,
                recurring: false,
                dateLabel: '今天',
                dateTone: 'muted',
                task: { id: 't1', title: '整理周报', status: 'todo' } as never,
              }]}
              onAdd={vi.fn()}
              onOpenTomorrowPlan={vi.fn()}
              onToggle={vi.fn()}
              onOpenTask={vi.fn()}
            />
          ),
          habits: (
            <HomeHabitsCard
              habits={[{
                id: 'h1',
                title: '早起喝水',
                completed: false,
                streak: 3,
                secondaryLabel: '每天',
                type: 'boolean',
                value: 0,
                goal: 1,
                unit: '次',
                habit: { id: 'h1', title: '早起喝水', type: 'boolean', goal: 1 } as never,
              }]}
              onToggle={vi.fn()}
              onIncrement={vi.fn()}
              onStartFocus={vi.fn()}
            />
          ),
        }}
      />,
    );

    expect(screen.queryByTestId('home-week-review-entry')).not.toBeInTheDocument();
    const hero = screen.getByTestId('home-summary-hero');
    expect(hero.querySelector('.lm-home-hero__topline-sep')).toBeInTheDocument();
    const exportBtn = screen.getByTestId('home-export-summary-image');
    expect(exportBtn).toHaveTextContent('导出长图');
    fireEvent.click(exportBtn);
    expect(onExportSummary).toHaveBeenCalledTimes(1);

    const exportBtnBlock = getCssBlock(sceneCss, /\.lm-home-export-btn\s*\{([\s\S]*?)\n\}/);
    expect(exportBtnBlock).not.toContain('margin-inline-start: auto');
    expect(exportBtnBlock).toContain('height: 26px');
    const exportBtnHoverBlock = getCssBlock(sceneCss, /\.lm-home-export-btn:hover:not\(:disabled\)\s*\{([\s\S]*?)\n\}/);
    expect(exportBtnHoverBlock).toContain('var(--lm-paper-accent-soft)');

    expect(screen.getByTestId('home-goals-list')).toHaveClass('lm-scroll-fade-y');
    expect(screen.getByTestId('home-habits-list')).toHaveClass('lm-scroll-fade-y');
    expect(sceneCss).not.toContain('min-height: 440px');
  });

  it('shows 导出中… and disables click on topbar export button while exporting', () => {
    const onExportSummary = vi.fn();
    render(
      <HomeHero
        dateLabel="2026年12月25日"
        weekdayLabel="星期五"
        weekLabel="第 52 周"
        currentDate="2026-12-25"
        pastDate="2026-12-24"
        viewMode="today"
        greetingTitle="早上好"
        quote="专注当下"
        exporting
        metrics={{ focusMinutes: 0, completedTasks: 0, totalTasks: 1, journalChars: 0, planCount: 0 }}
        onSelectToday={vi.fn()}
        onSelectYesterday={vi.fn()}
        onSelectPast={vi.fn()}
        onOpenWeek={vi.fn()}
        onExportSummary={onExportSummary}
      />,
    );

    const exportBtn = screen.getByTestId('home-export-summary-image');
    expect(exportBtn).toBeDisabled();
    expect(exportBtn).toHaveAttribute('aria-busy', 'true');
    expect(exportBtn).toHaveTextContent('导出中…');
    fireEvent.click(exportBtn);
    expect(onExportSummary).not.toHaveBeenCalled();
  });

  it('T05-02 & T05-08: hides the 4th tomorrow metric when disabled and enforces 3-col flex/topline/@container rules', () => {
    render(
      <HomeHero
        dateLabel="2026 年 12 月 25 日"
        weekdayLabel="星期五"
        weekLabel="第 52 周"
        currentDate="2026-12-25"
        pastDate="2026-12-24"
        viewMode="today"
        greetingTitle="早上好"
        quote="专注当下"
        metrics={{ focusMinutes: 0, completedTasks: 0, totalTasks: 1, journalChars: 0, planCount: 3 }}
        showTomorrowPlan={false}
        onSelectToday={vi.fn()}
        onSelectYesterday={vi.fn()}
        onSelectPast={vi.fn()}
        onOpenWeek={vi.fn()}
        onOpenTomorrowPlan={vi.fn()}
        onExportSummary={vi.fn()}
      />,
    );

    const metrics = screen.getByTestId('home-summary-metrics');
    expect(metrics.querySelectorAll('.lm-home-metric')).toHaveLength(3);
    expect(screen.queryByText('添加计划')).not.toBeInTheDocument();
    expect(screen.queryByTestId('home-hero-tomorrow-plan')).not.toBeInTheDocument();

    const goalsHabitsBlock = getCssBlock(
      sceneCss,
      /\.lm-home-card--goals,\s*\.lm-home-card--habits,\s*\.lm-home-card--projects\s*\{([\s\S]*?)\n\}/,
    );
    expect(goalsHabitsBlock).toContain('flex: 0 0 auto');

    const toplineBlock = getCssBlock(sceneCss, /\.lm-home-hero__topline\s*\{([\s\S]*?)\n\}/);
    expect(toplineBlock).toContain('flex-wrap: wrap');

    const weekChipBlock = getCssBlock(sceneCss, /\.lm-home-week-chip\s*\{([\s\S]*?)\n\}/);
    expect(weekChipBlock).toContain('flex-shrink: 0');
    expect(weekChipBlock).toContain('white-space: nowrap');

    expect(sceneCss).toContain('container-type: inline-size');
    expect(sceneCss).toContain('container-name: home-summary');
    expect(sceneCss).toContain('container-name: home-column');
    expect(sceneCss).toContain('@container home-summary (inline-size < 940px)');
    expect(sceneCss).toContain('@container home-summary (inline-size < 720px)');
    expect(sceneCss).toContain('@container home-summary (inline-size < 620px)');
    expect(sceneCss).toContain('@container home-column (inline-size < 280px)');
  });

  it('SH-012: resets stage and column scroll positions when activeDate changes', () => {
    const { rerender } = render(
      <HomeSummaryScene
        activeDate="2027-01-01"
        hero={<div data-testid="mock-hero" />}
        cards={{
          journal: <div data-testid="mock-journal" />,
          goals: <div data-testid="mock-goals" />,
          focus: <div data-testid="mock-focus" />,
        }}
      />,
    );

    const scene = screen.getByTestId('home-summary-page');
    const stage = screen.getByTestId('home-summary-stage');
    const cols = Array.from(scene.querySelectorAll<HTMLElement>('.lm-home-column'));
    expect(cols.length).toBeGreaterThan(0);

    scene.scrollTop = 40;
    stage.scrollTop = 60;
    cols.forEach((col, i) => {
      col.scrollTop = 80 + i * 20;
    });

    rerender(
      <HomeSummaryScene
        activeDate="2026-12-31"
        hero={<div data-testid="mock-hero" />}
        cards={{
          journal: <div data-testid="mock-journal" />,
          goals: <div data-testid="mock-goals" />,
          focus: <div data-testid="mock-focus" />,
        }}
      />,
    );

    expect(scene.scrollTop).toBe(0);
    expect(stage.scrollTop).toBe(0);
    cols.forEach((col) => {
      expect(col.scrollTop).toBe(0);
    });
  });

  it('keeps home-journal-more accessible in readOnly mode for export while disabling mutating actions', async () => {
    const onExport = vi.fn();
    const onClear = vi.fn();
    const onTemplate = vi.fn();
    render(
      <HomeJournalCard
        view={{ value: '只读日记内容', chars: 6, updatedLabel: '10:00' }}
        modalOpen={false}
        readOnly
        targetDate="2027-01-01"
        onChange={vi.fn()}
        onExpand={vi.fn()}
        onExport={onExport}
        onClear={onClear}
        onTemplate={onTemplate}
      />,
    );

    const moreBtn = screen.getByTestId('home-journal-more');
    expect(moreBtn).not.toBeDisabled();
    fireEvent.click(moreBtn);
    const exportItem = await screen.findByText('导出图片');
    const clearItem = screen.getByText('清空内容').closest('[role="menuitem"]');
    const templateItem = screen.getByText('模板设置').closest('[role="menuitem"]');
    expect(clearItem).toHaveAttribute('aria-disabled', 'true');
    expect(templateItem).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(exportItem);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(onClear).not.toHaveBeenCalled();
    expect(onTemplate).not.toHaveBeenCalled();
  });
});
