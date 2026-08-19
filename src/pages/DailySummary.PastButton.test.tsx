import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import DailySummary from './DailySummary';
import dayjs from 'dayjs';
import { getDB } from '../services/db';

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(async () => ({
    settings: {
      schedule: { dayStartHour: 0 },
      general: {},
      focus: {},
      notifications: {},
      interface: {},
      diet: {},
    },
    tasks: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    sleepRecords: [],
    dietRecords: [],
    waterRecords: [],
    countdowns: [],
    journals: {},
    dailyStats: [],
  })),
  updateDB: vi.fn(),
}));

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));
vi.mock('../components/PageLoadingState', () => ({
  default: () => <div data-testid="page-loading-state">loading</div>,
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

// Mock antd Calendar to test interaction logic
vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  return {
    ...actual,
    Calendar: ({ onSelect }: any) => (
      <div data-testid="mock-calendar">
        <button data-testid="select-today" onClick={() => onSelect(dayjs())}>Select Today</button>
        <button data-testid="select-yesterday" onClick={() => onSelect(dayjs().subtract(1, 'day'))}>Select Yesterday</button>
        <button data-testid="select-past" onClick={() => onSelect(dayjs().subtract(5, 'day'))}>Select Past</button>
      </div>
    ),
  };
});

describe('DailySummary 自选按钮', () => {
  const createDbSnapshot = () => ({
    settings: {
      schedule: { dayStartHour: 0 },
      general: {},
      focus: {},
      notifications: {},
      interface: {},
      diet: {},
    },
    tasks: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    sleepRecords: [],
    dietRecords: [],
    waterRecords: [],
    countdowns: [],
    journals: {},
    dailyStats: [],
  });

  beforeEach(() => {
    (getDB as any).mockReset();
    (getDB as any).mockResolvedValue(createDbSnapshot());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('渲染名为“自选”的按钮', async () => {
    render(<DailySummary />);
    expect(await screen.findByRole('button', { name: '自选' })).toBeInTheDocument();
  }, 30000);

  it('选择今天时自动切换到今日视图', async () => {
    render(<DailySummary />);
    fireEvent.click(await screen.findByRole('button', { name: '自选' }));
    
    await waitFor(() => {
      expect(screen.getByTestId('select-today')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-today'));

    const todayButton = await screen.findByTestId('daily-summary-view-today');
    await waitFor(() => {
      expect(todayButton).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('daily-summary-view-yesterday')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('daily-summary-view-past')).toHaveAttribute('aria-pressed', 'false');
    });
  }, 30000);

  it('选择昨天时自动切换到昨日视图', async () => {
    render(<DailySummary />);
    fireEvent.click(await screen.findByRole('button', { name: '自选' }));
    
    await waitFor(() => {
      expect(screen.getByTestId('select-yesterday')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-yesterday'));

    const yesterdayButton = await screen.findByTestId('daily-summary-view-yesterday');
    await waitFor(() => {
      expect(yesterdayButton).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('daily-summary-view-today')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('daily-summary-view-past')).toHaveAttribute('aria-pressed', 'false');
    });
  }, 30000);

  it('选择自选日期时切换到自选视图并取消今日和昨日选中态', async () => {
    render(<DailySummary />);
    fireEvent.click(await screen.findByRole('button', { name: '自选' }));
    
    await waitFor(() => {
      expect(screen.getByTestId('select-past')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-past'));

    await waitFor(() => {
      expect(screen.getByTestId('daily-summary-view-today')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('daily-summary-view-yesterday')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('daily-summary-view-past')).toHaveAttribute('aria-pressed', 'true');
    });
  }, 30000);

  it('打开自选日历时不立即提交默认过去日期', async () => {
    render(<DailySummary />);

    const todayButton = await screen.findByTestId('daily-summary-view-today');
    const pastButton = screen.getByTestId('daily-summary-view-past');

    expect(todayButton).toHaveAttribute('aria-pressed', 'true');
    expect(pastButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(pastButton);

    await waitFor(() => {
      expect(screen.getByTestId('mock-calendar')).toBeInTheDocument();
    });

    expect(todayButton).toHaveAttribute('aria-pressed', 'true');
    expect(pastButton).toHaveAttribute('aria-pressed', 'false');
    expect(pastButton).toHaveAttribute('aria-expanded', 'true');
  }, 30000);

  it('首屏加载后切换日期不会重新进入全页 loading', async () => {
    let resolveDeferredFetch: ((value: ReturnType<typeof createDbSnapshot>) => void) | null = null;
    (getDB as any)
      .mockResolvedValueOnce(createDbSnapshot())
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveDeferredFetch = resolve;
      }))
      .mockResolvedValue(createDbSnapshot());

    render(<DailySummary />);

    expect(await screen.findByRole('button', { name: '自选' })).toBeInTheDocument();
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '自选' }));
    await waitFor(() => {
      expect(screen.getByTestId('select-yesterday')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-yesterday'));

    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
    resolveDeferredFetch?.(createDbSnapshot());
  }, 30000);

  it('主滚动容器只在滚动期间显示滚动条样式', async () => {
    render(<DailySummary />);

    const scrollContainer = await screen.findByTestId('daily-summary-scroll-container');
    expect(scrollContainer).toHaveClass('transient-scrollbars');
    expect(scrollContainer).not.toHaveClass('is-scrolling');

    vi.useFakeTimers();
    try {
      fireEvent.scroll(scrollContainer, { target: { scrollTop: 120 } });
      expect(scrollContainer).toHaveClass('is-scrolling');

      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(scrollContainer).not.toHaveClass('is-scrolling');
    } finally {
      vi.useRealTimers();
    }
  }, 30000);

  it('三态日期控件使用与数据统计一致的滑动互斥结构', async () => {
    render(<DailySummary />);

    const controls = await screen.findByTestId('daily-summary-date-controls');
    const slider = await screen.findByTestId('daily-summary-date-slider');
    const todayButton = screen.getByTestId('daily-summary-view-today');
    const yesterdayButton = screen.getByTestId('daily-summary-view-yesterday');
    const pastButton = screen.getByTestId('daily-summary-view-past');

    expect(controls).toHaveClass('daily-summary-date-tabs');
    expect(slider).toHaveClass('daily-summary-date-tabs__thumb');
    expect(todayButton).toHaveClass('daily-summary-date-tabs__button', 'is-active');
    expect(yesterdayButton).toHaveClass('daily-summary-date-tabs__button');
    expect(pastButton).toHaveClass('daily-summary-date-tabs__button');
  }, 30000);

  it('三态日期控件保持受限宽度并保持自选单行', async () => {
    render(<DailySummary />);

    const controls = await screen.findByTestId('daily-summary-date-controls');
    const pastButton = screen.getByTestId('daily-summary-view-past');

    expect(controls).toHaveClass('daily-summary-date-tabs');
    expect(pastButton.textContent).toBe('自选');
  }, 30000);
});
