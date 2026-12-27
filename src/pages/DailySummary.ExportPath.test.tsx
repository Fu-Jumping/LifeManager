import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import DailySummary from './DailySummary';

const { updateDeviceSettingsMock, capturedDailySummaryExportProps, captureElementToPngDataUrlMock } = vi.hoisted(() => ({
  updateDeviceSettingsMock: vi.fn(async () => ({
    settings: {
      general: { exportPath: 'D:\\Exports' },
    },
  })),
  capturedDailySummaryExportProps: [] as Record<string, any>[],
  captureElementToPngDataUrlMock: vi.fn(async () => 'data:image/png;base64,mock'),
}));

vi.mock('../commands/settings', () => ({
  updateDeviceSettings: updateDeviceSettingsMock,
}));

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));

vi.mock('../components/DailySummaryExport', () => ({
  default: (props: Record<string, any>) => {
    capturedDailySummaryExportProps.push(props);
    return (
      <div
        data-testid="daily-summary-export"
        ref={(node) => {
          if (node) {
            Object.defineProperty(node, 'scrollHeight', {
              configurable: true,
              value: 4321,
            });
            Object.defineProperty(node, 'scrollWidth', {
              configurable: true,
              value: 1761,
            });
            node.getBoundingClientRect = () => ({
              x: 0,
              y: 0,
              top: 0,
              left: 0,
              right: 1080,
              bottom: 4321,
              width: 1080,
              height: 4321,
              toJSON: () => ({}),
            });
          }
        }}
      />
    );
  },
}));

vi.mock('../utils/exportCapture', () => ({
  captureElementToPngDataUrl: captureElementToPngDataUrlMock,
  buildExportHtml2CanvasOptions: vi.fn((element) => {
    const rect = element?.getBoundingClientRect?.() ?? { width: 0, height: 0 };
    const width = Math.ceil(rect.width || 1080);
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

vi.mock('../utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: vi.fn(async ({ persistExportPath, notify }) => {
    await persistExportPath('D:\\Exports');
    notify('success', '导出成功');
  }),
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

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('DailySummary export path persistence', () => {
  beforeEach(() => {
    capturedDailySummaryExportProps.length = 0;
    captureElementToPngDataUrlMock.mockClear();
  });

  it('persists the selected export directory through settings command', async () => {
    const db: any = {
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
        general: { username: 'Tester', theme: 'light' },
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
            focus: false,
            diet: true,
            // 导出入口已迁至今日记录卡「更多」菜单，需要开启记录分区才能触达。
            journal: true,
            tasks: true,
            projectProgress: true,
            habits: true,
            tomorrowTasks: false,
          },
        },
      },
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
      saveImage: vi.fn(async () => ({ canceled: false, filePath: 'D:\\Exports\\summary.png' })),
      selectMedia: vi.fn(async () => ({ canceled: false, filePaths: ['D:\\Exports'] })),
    };

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('home-journal-more'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '导出图片' }));
    fireEvent.click(await screen.findByTestId('home-export-confirm-save'));

    await waitFor(() => {
      expect(updateDeviceSettingsMock).toHaveBeenCalledWith({
        general: {
          exportPath: 'D:\\Exports',
        },
      });
    });

    expect(capturedDailySummaryExportProps.at(-1)?.sectionVisibility).toEqual(
      expect.objectContaining({
        focus: false,
        journal: true,
        tomorrowTasks: false,
        sleep: true,
      }),
    );
  });

  it('captures daily export with fixed 1080px width and content-driven height', async () => {
    const db: any = {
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
        general: { username: 'Tester', theme: 'light' },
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

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
      saveImage: vi.fn(async () => ({ canceled: false, filePath: 'D:\\Exports\\summary.png' })),
      selectMedia: vi.fn(async () => ({ canceled: false, filePaths: ['D:\\Exports'] })),
    };

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('home-journal-more'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '导出图片' }));
    fireEvent.click(await screen.findByTestId('home-export-confirm-save'));

    await waitFor(() => {
      expect(captureElementToPngDataUrlMock).toHaveBeenCalledWith(
        expect.objectContaining({
          dataset: expect.objectContaining({ testid: 'daily-summary-export' }),
        }),
        expect.objectContaining({
          html2canvas: expect.objectContaining({
            height: 4321,
            windowHeight: 4321,
            width: 1080,
            windowWidth: 1080,
            scrollX: 0,
            scrollY: 0,
          }),
        }),
      );
    });
  });
});
