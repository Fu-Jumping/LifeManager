import { App } from "antd";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Statistics from "./index";

const { updateDeviceSettingsMock, captureElementToPngDataUrlMock } = vi.hoisted(() => ({
  updateDeviceSettingsMock: vi.fn(async () => ({
    settings: {
      general: { exportPath: "D:\\Exports" },
    },
  })),
  captureElementToPngDataUrlMock: vi.fn(async () => "data:image/png;base64,mock"),
}));

vi.mock("../../commands/settings", () => ({
  updateDeviceSettings: updateDeviceSettingsMock,
}));

vi.mock("../../utils/exportCapture", () => ({
  captureElementToPngDataUrl: captureElementToPngDataUrlMock,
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

vi.mock("../../components/DailySummaryExport", () => ({
  default: () => (
    <div
      data-testid="daily-summary-export"
      ref={(node) => {
        if (node) {
          Object.defineProperty(node, "scrollHeight", {
            configurable: true,
            value: 6789,
          });
          Object.defineProperty(node, "scrollWidth", {
            configurable: true,
            value: 1761,
          });
          node.getBoundingClientRect = () => ({
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 1600,
            bottom: 6789,
            width: 1600,
            height: 6789,
            toJSON: () => ({}),
          });
        }
      }}
    />
  ),
}));

vi.mock("../../components/WeeklySummaryExport", () => ({
  default: () => <div data-testid="weekly-summary-export" />,
}));

vi.mock("../../components/MonthlySummaryExport", () => ({
  default: () => <div data-testid="monthly-summary-export" />,
}));

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  PieChart: ({ children }: any) => <svg>{children}</svg>,
  Pie: ({ children }: any) => <g>{children}</g>,
  Cell: () => <g />,
  Tooltip: () => null,
  Legend: () => null,
  LineChart: ({ children }: any) => <svg>{children}</svg>,
  Line: () => <g />,
  XAxis: () => <g />,
  YAxis: () => <g />,
  CartesianGrid: () => <g />,
  BarChart: ({ children }: any) => <svg>{children}</svg>,
  Bar: () => <g />,
  ReferenceLine: () => <g />,
  AreaChart: ({ children }: any) => <svg>{children}</svg>,
  Area: () => <g />,
  ComposedChart: ({ children }: any) => <svg>{children}</svg>,
  ScatterChart: ({ children }: any) => <svg>{children}</svg>,
  Scatter: () => <g />,
  ZAxis: () => <g />,
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

Object.defineProperty(window, "matchMedia", {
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

describe("Statistics export path persistence", () => {
  beforeEach(() => {
    updateDeviceSettingsMock.mockClear();
    captureElementToPngDataUrlMock.mockClear();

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
        general: { exportPath: "C:\\Exports" },
        schedule: { startOfWeek: 1 },
        focus: {},
        notifications: {},
        interface: {},
        diet: {},
      },
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
      saveImage: vi.fn(async () => ({
        canceled: false,
        filePath: "D:\\Exports\\stats.png",
        normalizedDir: "D:\\Exports",
      })),
    };
  });

  it("persists normalized export directory through settings command after export", async () => {
    render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('stat-topbar')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /今日/ }));
    fireEvent.click(screen.getByTestId("statistics-export-button"));
    fireEvent.click(await screen.findByTestId('stat-export-confirm'));

    await waitFor(
      () => {
        expect(updateDeviceSettingsMock).toHaveBeenCalledWith({
          general: {
            exportPath: "D:\\Exports",
          },
        });
      },
      { timeout: 5000 },
    );
  });

  it("captures daily statistics export with fixed 1600px width and content-driven height", async () => {
    render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('stat-topbar')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /今日/ }));
    fireEvent.click(screen.getByTestId("statistics-export-button"));
    fireEvent.click(await screen.findByTestId('stat-export-confirm'));

    await waitFor(() => {
      expect(captureElementToPngDataUrlMock).toHaveBeenCalledWith(
        expect.objectContaining({
          dataset: expect.objectContaining({ testid: "daily-summary-export" }),
        }),
        expect.objectContaining({
          html2canvas: expect.objectContaining({
            height: 6789,
            windowHeight: 6789,
            width: 1600,
            windowWidth: 1600,
            scrollX: 0,
            scrollY: 0,
          }),
        }),
      );
    });
  });
});
