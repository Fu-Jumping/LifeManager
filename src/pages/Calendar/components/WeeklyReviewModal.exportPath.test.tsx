import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WeeklyReviewModal from './WeeklyReviewModal';

const { updateDeviceSettingsMock } = vi.hoisted(() => ({
  updateDeviceSettingsMock: vi.fn(async () => ({
    settings: {
      general: { exportPath: 'D:\\Exports' },
    },
  })),
}));

vi.mock('../../../commands/settings', () => ({
  updateDeviceSettings: updateDeviceSettingsMock,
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

describe('WeeklyReviewModal export path persistence', () => {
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
        filePath: 'D:\\Exports\\weekly.png',
        normalizedDir: 'D:\\Exports',
      })),
    };
  });

  it('persists normalized export directory through settings command after export', async () => {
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
      expect(updateDeviceSettingsMock).toHaveBeenCalledWith({
        general: {
          exportPath: 'D:\\Exports',
        },
      });
    }, { timeout: 10000 });
  });
});
