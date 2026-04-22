import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import DailySummary from './DailySummary';

const { updateDeviceSettingsMock, capturedDailySummaryExportProps } = vi.hoisted(() => ({
  updateDeviceSettingsMock: vi.fn(async () => ({
    settings: {
      general: { exportPath: 'D:\\Exports' },
    },
  })),
  capturedDailySummaryExportProps: [] as Record<string, any>[],
}));

vi.mock('../commands/settings', () => ({
  updateDeviceSettings: updateDeviceSettingsMock,
}));

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));

vi.mock('../components/DailySummaryExport', () => ({
  default: (props: Record<string, any>) => {
    capturedDailySummaryExportProps.push(props);
    return <div data-testid="daily-summary-export" />;
  },
}));

vi.mock('../utils/exportCapture', () => ({
  captureElementToPngDataUrl: vi.fn(async () => 'data:image/png;base64,mock'),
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
  it('persists the selected export directory through settings command', async () => {
    capturedDailySummaryExportProps.length = 0;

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
          tomorrowPlan: '',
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
            journal: false,
            tasks: true,
            projectProgress: true,
            habits: true,
            tomorrowPlan: false,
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

    fireEvent.click(await screen.findByTestId('daily-summary-export-button'));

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
        journal: false,
        tomorrowPlan: false,
        sleep: true,
      }),
    );
  });
});
