import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { App as AntdApp } from 'antd';
import WeeklyReviewModal from './WeeklyReviewModal';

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

    expect(dialog.querySelector('.ant-modal-title')).toBeInTheDocument();
    expect(dialog.querySelector('.ant-btn-primary')).toBeInTheDocument();
    window.removeEventListener('error', onWindowError);
  });
});
