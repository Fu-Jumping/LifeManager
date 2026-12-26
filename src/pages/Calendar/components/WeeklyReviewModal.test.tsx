import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { App as AntdApp } from 'antd';
import WeeklyReviewModal from './WeeklyReviewModal';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => { readFileSync: (path: string, encoding: 'utf8') => string };
  }
).getBuiltinModule('fs');

describe('WeeklyReviewModal packaged editor regression', () => {
  const originalQueryCommandState = (document as any).queryCommandState;

  beforeEach(() => {
    const db: any = {
      tasks: [],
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
      waterRecords: [],
      settings: undefined,
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    (document as any).queryCommandState = vi.fn(() => {
      throw new Error('queryCommandState unavailable');
    });
  });

  afterEach(() => {
    (document as any).queryCommandState = originalQueryCommandState;
  });

  it('keeps the weekly review modal visible while typing after selectionchange', async () => {
    const onWindowError = vi.fn((event: Event) => {
      event.preventDefault();
    });
    window.addEventListener('error', onWindowError);

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    const dialog = await screen.findByRole('dialog');
    const reviewPanel = dialog.querySelector('.ant-tabs-tabpane-active .markdown-editor-container [data-block-id]') as HTMLElement;
    expect(reviewPanel).toBeTruthy();

    act(() => {
      reviewPanel.focus();
    });
    expect(document.activeElement).toBe(reviewPanel);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
    });
    expect(onWindowError).not.toHaveBeenCalled();

    reviewPanel.innerHTML = 'Weekly review smoke text';
    fireEvent.input(reviewPanel);

    await waitFor(() => {
      expect(screen.getAllByText('Weekly review smoke text').length).toBeGreaterThan(0);
    });

    expect(screen.getByTestId('weekly-review-paper-modal')).toHaveClass('paper-modal__shell');
    expect(dialog.querySelector('.paper-modal__title')).toBeInTheDocument();
    expect(dialog.querySelector('.lm-ds-btn--primary')).toBeInTheDocument();
    const fixedFooter = dialog.querySelector('.paper-modal__footer') as HTMLElement | null;
    expect(fixedFooter).not.toBeNull();
    expect(within(fixedFooter!).getByRole('button', { name: /保存/ })).toBeInTheDocument();
    expect(within(fixedFooter!).getByTestId('weekly-review-export-button')).toBeInTheDocument();
    dialog.querySelectorAll<HTMLElement>('[style*="overflow-y: auto"]').forEach((scrollArea) => {
      expect(scrollArea).not.toContainElement(fixedFooter);
    });
    expect(dialog.closest('.paper-modal-root')).not.toBeNull();
    expect(dialog.closest('.ant-modal')).toHaveClass('paper-modal', 'calendar-paper-review-modal');
    expect(dialog.querySelector('.calendar-paper-review-layout')).toHaveClass('calendar-paper-review-layout');
    expect(dialog.querySelector('[style*="80vh"]')).toBeNull();
    const css = nodeFs.readFileSync('src/pages/Calendar/calendar-paper.css', 'utf8');
    expect(css).toContain('.calendar-paper-review-modal .ant-modal-container');
    expect(css).toMatch(/\.calendar-paper-review-modal \.ant-modal-container\s*\{[^}]*max-height:\s*calc\(100dvh - 32px\);/s);
    expect(css).toContain('.calendar-paper-review-modal .ant-modal-body');
    expect(css).toMatch(/\.calendar-paper-review-modal \.ant-modal-body\s*\{[^}]*display:\s*flex;/s);
    expect(css).toContain('.calendar-paper-review-layout');
    expect(css).toMatch(/\.calendar-paper-review-layout\s*\{[^}]*min-height:\s*0;/s);
    expect(css).toMatch(/\.calendar-paper-review-layout\s*\{[^}]*overflow:\s*hidden;/s);
    // 负向守卫：确认已删除的温室装饰选择器不再出现。
    expect(dialog.querySelector('.greenhouse-modal__texture')).toBeNull();
    window.removeEventListener('error', onWindowError);
  });
});
