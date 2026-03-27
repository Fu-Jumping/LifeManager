import { App as AntdApp } from "antd";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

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

describe("Statistics lazy export loading", () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = "";
  });

  it("renders without importing export-only components before export is requested", async () => {
    vi.doMock("../../components/DailySummaryExport", () => {
      throw new Error(
        "DailySummaryExport should not be imported during initial render",
      );
    });
    vi.doMock("../../components/WeeklySummaryExport", () => {
      throw new Error(
        "WeeklySummaryExport should not be imported during initial render",
      );
    });
    vi.doMock("../../components/MonthlySummaryExport", () => {
      throw new Error(
        "MonthlySummaryExport should not be imported during initial render",
      );
    });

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

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    const { default: Statistics } = await import("./index");

    render(
      <AntdApp>
        <Statistics />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(
        screen.getByTestId("statistics-export-button"),
      ).toBeInTheDocument();
    });
  });
});
