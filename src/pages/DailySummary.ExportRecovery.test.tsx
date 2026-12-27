import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import DailySummary from './DailySummary';

const { captureElementToPngDataUrlMock, updateDeviceSettingsMock } = vi.hoisted(() => ({
  captureElementToPngDataUrlMock: vi.fn(async () => 'data:image/png;base64,mock'),
  updateDeviceSettingsMock: vi.fn(async () => ({
    settings: {
      general: { exportPath: 'D:\\SafeExports' },
    },
  })),
}));

vi.mock('../commands/settings', () => ({
  updateDeviceSettings: updateDeviceSettingsMock,
}));

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => 'Test Quote',
}));

vi.mock('../components/DailySummaryExport', () => ({
  default: () => <div data-testid="daily-summary-export" />,
}));

vi.mock('../utils/exportCapture', () => ({
  captureElementToPngDataUrl: captureElementToPngDataUrlMock,
  buildExportHtml2CanvasOptions: vi.fn(() => ({
    useCORS: true,
    scale: 2,
    backgroundColor: '#ffffff',
    width: 1600,
    height: 2400,
    windowWidth: 1600,
    windowHeight: 2400,
    scrollX: 0,
    scrollY: 0,
  })),
  ExportTooLargeError: class ExportTooLargeErrorMock extends Error {},
}));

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

if (!(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('DailySummary export path recovery flow (T04-03)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('opens the recovery modal ("设置路径 / 本次仅导出") when saveImage rejects with a permission error on default path', async () => {
    const db = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {
        '2026-03-20': {
          date: '2026-03-20',
          lifeLog: '',
        },
      },
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      settings: {
        general: { username: 'Tester', theme: 'light', exportPath: 'C:\\Program Files\\Locked' },
        schedule: {
          startHour: 8,
          endHour: 22,
          startOfWeek: 1,
          dayStartHour: 0,
          timeFormat: '24h',
          dateFormat: 'YYYY-MM-DD',
          dateSeparator: '-',
        },
        focus: {
          defaultDuration: 30,
          allowManualEntry: true,
          sounds: { enabled: true, volume: 50 },
        },
        notifications: {
          dailySummary: { enabled: false, time: '21:00' },
          focusReminder: { enabled: false, interval: 30 },
        },
        interface: { showSplashScreen: false, closeAction: 'ask' },
        diet: { dailyWaterGoal: 2000 },
        dailySummary: {
          sections: {
            sleep: true,
            focus: true,
            diet: true,
            journal: true,
            tasks: true,
            projectProgress: true,
            habits: true,
            tomorrowTasks: true,
          },
        },
      },
    };

    const saveImageMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('EPERM: operation not permitted'))
      .mockResolvedValueOnce({ canceled: false, filePath: 'D:\\Temp\\summary.png' });

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async () => db),
      saveImage: saveImageMock,
      selectMedia: vi.fn(async () => ({ canceled: false, baseDir: 'D:\\SafeExports', filePaths: [] })),
    };

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('home-journal-more'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '导出图片' }));
    fireEvent.click(await screen.findByTestId('home-export-confirm-save'));

    expect(await screen.findByText(/默认导出路径当前不可用/, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByText('设置默认导出路径').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '设置路径' })).toBeInTheDocument();

    const exportOnceBtn = screen.getByRole('button', { name: '本次仅导出' });
    fireEvent.click(exportOnceBtn);

    await waitFor(() => {
      expect(saveImageMock).toHaveBeenCalledTimes(2);
      expect(saveImageMock).toHaveBeenLastCalledWith(
        'data:image/png;base64,mock',
        expect.stringMatching(/^LifeManager_DailySummary_\d{4}-\d{2}-\d{2}\.png$/),
        undefined,
      );
    });
  });
});
