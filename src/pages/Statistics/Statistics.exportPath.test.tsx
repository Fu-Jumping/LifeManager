import { App } from "antd";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Statistics from "./index";

const { updateDeviceSettingsMock } = vi.hoisted(() => ({
  updateDeviceSettingsMock: vi.fn(async () => ({
    settings: {
      general: { exportPath: "D:\\Exports" },
    },
  })),
}));

vi.mock("../../commands/settings", () => ({
  updateDeviceSettings: updateDeviceSettingsMock,
}));

vi.mock("../../utils/exportCapture", () => ({
  captureElementToPngDataUrl: vi.fn(async () => "data:image/png;base64,mock"),
}));

vi.mock("../../components/DailySummaryExport", () => ({
  default: () => <div data-testid="daily-summary-export" />,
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
      expect(screen.getAllByRole("radio").length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole("radio", { name: /\u4eca\u65e5/ }));
    fireEvent.click(screen.getByTestId("statistics-export-button"));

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
});
