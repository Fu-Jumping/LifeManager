import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WeeklyReviewModal from './WeeklyReviewModal';

const { runExportWithDefaultPathMock } = vi.hoisted(() => ({
  runExportWithDefaultPathMock: vi.fn(async () => undefined),
}));

vi.mock('../../../utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: runExportWithDefaultPathMock,
}));

vi.mock('../../../utils/exportCapture', () => ({
  captureElementToPngDataUrl: vi.fn(async () => 'data:image/png;base64,mock'),
  buildExportHtml2CanvasOptions: vi.fn((element) => {
    const rect = element?.getBoundingClientRect?.() ?? { width: 0, height: 0 };
    const width = Math.ceil(rect.width || 1600);
    const height = Math.ceil(element?.scrollHeight || rect.height || width);
    return {
      useCORS: true,
      scale: 2,
      backgroundColor: null,
      width,
      height,
      windowWidth: width,
      windowHeight: height,
      scrollX: 0,
      scrollY: 0,
    };
  }),
  ExportTooLargeError: class ExportTooLargeErrorMock extends Error {},
}));

vi.mock('../../../components/MarkdownEditor', () => ({
  default: () => <div data-testid="weekly-review-editor" />,
}));

vi.mock('../../../components/WeeklySummaryExport', () => ({
  default: () => <div data-testid="weekly-summary-export" />,
}));

describe('WeeklyReviewModal default export flow', () => {
  beforeEach(() => {
    runExportWithDefaultPathMock.mockClear();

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
      saveImage: vi.fn(async () => ({
        canceled: false,
        filePath: 'C:\\Exports\\weekly.png',
      })),
      selectMedia: vi.fn(async () => ({
        canceled: false,
        baseDir: 'C:\\Exports',
        filePaths: [],
      })),
    };
  });

  it('delegates export path handling to the shared default export flow', async () => {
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

    fireEvent.click(await screen.findByTestId('weekly-review-export-button'));

    await waitFor(() => {
      expect(runExportWithDefaultPathMock).toHaveBeenCalledWith(
        expect.objectContaining({
          exportPath: 'C:\\Exports',
          fileName: expect.stringMatching(/^LifeManager_WeeklyReview_/),
          saveImage: expect.any(Function),
          selectFolder: expect.any(Function),
          persistExportPath: expect.any(Function),
        }),
      );
    }, { timeout: 10000 });
  });

  it('CAL-10: exports the viewed historical week instead of prior week when opened on a past week', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-03-18T10:00:00.000Z'));

    try {
      render(
        <AntdApp>
          <WeeklyReviewModal
            visible
            onCancel={() => undefined}
            startDate={dayjs('2026-03-02')}
            endDate={dayjs('2026-03-08')}
          />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByTestId('weekly-review-export-button'));

      await waitFor(() => {
        expect(runExportWithDefaultPathMock).toHaveBeenCalledWith(
          expect.objectContaining({
            fileName: 'LifeManager_WeeklyReview_2026-03-02_2026-03-08.png',
          }),
        );
      }, { timeout: 10000 });
    } finally {
      vi.useRealTimers();
    }
  });

  afterEach(() => {
    vi.useRealTimers();
  });
});
