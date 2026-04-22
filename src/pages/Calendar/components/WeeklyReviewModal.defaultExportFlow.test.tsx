import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WeeklyReviewModal from './WeeklyReviewModal';

const { runExportWithDefaultPathMock } = vi.hoisted(() => ({
  runExportWithDefaultPathMock: vi.fn(async () => undefined),
}));

vi.mock('../../../utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: runExportWithDefaultPathMock,
}));

vi.mock('../../../utils/exportCapture', () => ({
  captureElementToPngDataUrl: vi.fn(async () => 'data:image/png;base64,mock'),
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
    });
  });
});
