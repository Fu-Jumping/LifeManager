import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('WeeklyReviewModal B-35 aiReflection export wiring', () => {
  afterEach(() => {
    cleanup();
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('passes resolved reflectionLetters summary into WeeklySummaryExport', async () => {
    const captureProps = vi.fn();
    vi.doMock('../../../components/MarkdownEditor', () => ({
      default: () => <div data-testid="weekly-review-editor" />,
    }));
    vi.doMock('../../../components/WeeklySummaryExport', () => ({
      default: (props: any) => {
        captureProps(props);
        return <div data-testid="weekly-summary-export-mock" />;
      },
    }));
    vi.doMock('../../../utils/exportCapture', () => ({
      buildExportHtml2CanvasOptions: vi.fn(() => ({})),
      captureElementToPngDataUrl: vi.fn(async () => 'data:image/png;base64,AA=='),
    }));
    vi.doMock('../../../utils/defaultExportPathFlow', () => ({
      runExportWithDefaultPath: vi.fn(async () => ({ status: 'saved', filePath: 'C:\\Exports\\weekly.png' })),
    }));
    vi.doMock('../../../utils/exportRender', () => ({
      waitForExportContainerReady: vi.fn(async () => undefined),
    }));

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
      reflectionLetters: [
        {
          id: 'letter-1',
          weekStart: '2026-03-09',
          weekEnd: '2026-03-15',
          observations: [
            {
              dimension: 'focus',
              dataStatus: 'sufficient',
              text: '本周节奏稳定，重点完成了复习与整理。',
              evidence: ['累计专注 6 小时'],
            },
          ],
          suggestedAction: {
            title: '保持早间专注时段',
            status: 'confirmed',
          },
          encouragement: '稳步推进就很棒。',
          createdAt: '2026-03-15T12:00:00.000Z',
          updatedAt: '2026-03-15T12:00:00.000Z',
        },
      ],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      settings: {
        general: { exportPath: 'C:\\Exports' },
      },
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    const { default: WeeklyReviewModal } = await import('./WeeklyReviewModal');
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

    const exportBtn = await screen.findByTestId('weekly-review-export-button');
    fireEvent.click(exportBtn);

    await waitFor(() => expect(captureProps).toHaveBeenCalled());
    const lastCallProps = captureProps.mock.calls[captureProps.mock.calls.length - 1][0];
    expect(lastCallProps.aiReflection).toEqual({
      observations: [
        {
          dimension: '专注',
          status: '数据充足',
          text: '本周节奏稳定，重点完成了复习与整理。',
          evidence: '累计专注 6 小时',
        },
      ],
      action: '保持早间专注时段',
      actionAccepted: true,
      encouragement: '稳步推进就很棒。',
      windowStart: '2026-03-09',
      windowEnd: '2026-03-15',
      isExactMatch: true,
    });
  });
});
