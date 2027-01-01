import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import HomeHero from '../HomeHero';
import HomeJournalModal from '../HomeJournalModal';

const heroProps = {
  dateLabel: '11月25日',
  weekdayLabel: '星期三',
  weekLabel: '第 48 周',
  currentDate: '2026-11-25',
  pastDate: '2026-11-24',
  viewMode: 'today' as const,
  greetingTitle: '你好',
  quote: '记录今天',
  metrics: { focusMinutes: 30, completedTasks: 1, totalTasks: 3, journalChars: 20, planCount: 2 },
  onSelectToday: vi.fn(),
  onSelectYesterday: vi.fn(),
  onSelectPast: vi.fn(),
  onOpenWeek: vi.fn(),
};

describe('Home paper overlays', () => {
  it('opens the date picker through the paper floating skin', async () => {
    render(<HomeHero {...heroProps} />);

    fireEvent.click(screen.getByTestId('home-summary-date-button'));
    expect(await screen.findByTestId('home-summary-date-popover')).toBeInTheDocument();
    expect(document.querySelector('.ant-popover')).toHaveClass('paper-floating');
  });

  it('keeps the date picker open when switching month or year and closes on date selection', async () => {
    const onSelectPast = vi.fn();
    render(<HomeHero {...heroProps} onSelectPast={onSelectPast} />);

    const trigger = screen.getByTestId('home-summary-date-button');
    fireEvent.click(trigger);
    await screen.findByTestId('home-summary-date-popover');

    // 切换 AntD 日历月份下拉框时不触发 onSelectPast 也不关闭弹层
    const monthSelect = document.querySelector('.ant-picker-calendar-month-select') as HTMLElement;
    expect(monthSelect).toBeTruthy();
    const monthCombobox = monthSelect.querySelector('[role="combobox"]') ?? monthSelect;
    fireEvent.mouseDown(monthCombobox);
    await waitFor(() => {
      expect(document.querySelectorAll('.ant-select-item-option').length).toBeGreaterThan(0);
    });
    const octOption = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
      (node) => /10月|Oct/i.test(node.textContent ?? ''),
    ) as HTMLElement | undefined;
    expect(octOption).toBeTruthy();
    fireEvent.click(octOption!);

    expect(onSelectPast).not.toHaveBeenCalled();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    // 点击具体日期格后才触发 onSelectPast 并关闭弹层
    const targetCell = document.querySelector('.ant-picker-cell-in-view[title="2026-10-15"]');
    expect(targetCell).toBeTruthy();
    fireEvent.click(targetCell as HTMLElement);

    expect(onSelectPast).toHaveBeenCalledWith('2026-10-15');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('renders a single close button on the journal modal footer and calls onClose', () => {
    const onClose = vi.fn();
    render(
      <HomeJournalModal
        open
        dateLabel="11月25日"
        value="今天的内容"
        chars={5}
        saving={false}
        onChange={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(screen.getByTestId('home-journal-modal')).toBeInTheDocument();
    expect(document.querySelector('.paper-modal')).toHaveClass('paper-modal');
    expect(screen.queryByTestId('home-journal-cancel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('home-journal-save')).not.toBeInTheDocument();

    const closeBtn = screen.getByTestId('home-journal-close');
    expect(closeBtn).toHaveTextContent(/关\s*闭/);
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('HS-9: HomeHero renders greetingTitle as-is without appending an extra username suffix', () => {
    render(<HomeHero {...heroProps} greetingTitle="早上好。" />);
    const titleLine = screen.getByTestId('home-summary-hero').querySelector('.lm-home-hero__title-line');
    expect(titleLine?.textContent).toBe('早上好');
  });

  it('HS-12: excludes danger PaperModal header actions from accent hover/focus override and applies --lm-paper-danger-strong', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const overlaysCss = readFileSync('src/styles/paper-overlays.css', 'utf8');

    expect(overlaysCss).toContain(
      '.paper-modal-root .paper-modal__header-action:not(.paper-modal__header-action--danger).lm-ds-ghost-btn:not(:disabled):hover',
    );
    expect(overlaysCss).toContain(
      '.paper-modal-root .paper-modal__header-action:not(.paper-modal__header-action--danger).lm-ds-ghost-btn:not(:disabled):focus-visible',
    );
    expect(overlaysCss).toMatch(
      /\.paper-modal-root \.paper-modal__header-action--danger\.lm-ds-ghost-btn:not\(:disabled\):hover[\s\S]*?color:\s*var\(--lm-paper-danger-strong\)\s*!important/,
    );
  });
});
