import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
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
    fireEvent.click(await screen.findByTestId('home-summary-date-button'));
    expect(await screen.findByRole('button', { name: '自选' })).toBeInTheDocument();
  }, 30000);

  it('在日历中选择今天后自选视图承载当天日期', async () => {
    render(<DailySummary />);
    fireEvent.click(await screen.findByTestId('home-summary-date-button'));

    await waitFor(() => {
      expect(screen.getByTestId('select-today')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-today'));
    const dateTrigger = screen.getByTestId('home-summary-date-button');
    await waitFor(() => {
      expect(dateTrigger).toHaveAttribute('aria-expanded', 'false');
    });

    // 已验收的纸面首页中，日历选择统一进入自选视图；重新打开弹层读取互斥选中态。
    fireEvent.click(dateTrigger);
    await waitFor(() => {
      expect(screen.getByTestId('home-summary-view-past')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('home-summary-view-today')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('home-summary-view-yesterday')).toHaveAttribute('aria-pressed', 'false');
    });
  }, 30000);

  it('在日历中选择昨天后自选视图承载昨日日期', async () => {
    render(<DailySummary />);
    fireEvent.click(await screen.findByTestId('home-summary-date-button'));

    await waitFor(() => {
      expect(screen.getByTestId('select-yesterday')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-yesterday'));
    const dateTrigger = screen.getByTestId('home-summary-date-button');
    await waitFor(() => {
      expect(dateTrigger).toHaveAttribute('aria-expanded', 'false');
    });

    fireEvent.click(dateTrigger);
    await waitFor(() => {
      expect(screen.getByTestId('home-summary-view-past')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('home-summary-view-today')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('home-summary-view-yesterday')).toHaveAttribute('aria-pressed', 'false');
    });
  }, 30000);

  it('选择自选日期时切换到自选视图并取消今日和昨日选中态', async () => {
    render(<DailySummary />);
    fireEvent.click(await screen.findByTestId('home-summary-date-button'));

    await waitFor(() => {
      expect(screen.getByTestId('select-past')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-past'));
    const dateTrigger = screen.getByTestId('home-summary-date-button');
    await waitFor(() => {
      expect(dateTrigger).toHaveAttribute('aria-expanded', 'false');
    });

    fireEvent.click(dateTrigger);
    await waitFor(() => {
      expect(screen.getByTestId('home-summary-view-today')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('home-summary-view-yesterday')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('home-summary-view-past')).toHaveAttribute('aria-pressed', 'true');
    });
  }, 30000);

  it('打开自选日历时不立即提交默认过去日期', async () => {
    render(<DailySummary />);

    const dateTrigger = await screen.findByTestId('home-summary-date-button');
    fireEvent.click(dateTrigger);

    await waitFor(() => {
      expect(screen.getByTestId('mock-calendar')).toBeInTheDocument();
    });

    expect(screen.getByTestId('home-summary-view-today')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('home-summary-view-past')).toHaveAttribute('aria-pressed', 'false');
    expect(dateTrigger).toHaveAttribute('aria-expanded', 'true');
  }, 30000);

  it('首屏加载后切换日期不会重新进入全页 loading', async () => {
    const deferred: { resolve: ((value: ReturnType<typeof createDbSnapshot>) => void) | null } = { resolve: null };
    (getDB as any)
      .mockResolvedValueOnce(createDbSnapshot())
      .mockImplementationOnce(() => new Promise((resolve) => {
        deferred.resolve = resolve;
      }))
      .mockResolvedValue(createDbSnapshot());

    render(<DailySummary />);

    const dateTrigger = await screen.findByTestId('home-summary-date-button');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    fireEvent.click(dateTrigger);
    await waitFor(() => {
      expect(screen.getByTestId('select-yesterday')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-yesterday'));

    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
    deferred.resolve?.(createDbSnapshot());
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

  it('三态日期控件使用互斥选中结构', async () => {
    render(<DailySummary />);

    // 纸面首页的三态日期控件迁入 Hero 弹层，等价结构为「切换日期」互斥按钮组。
    fireEvent.click(await screen.findByTestId('home-summary-date-button'));
    const modeGroup = await screen.findByRole('group', { name: '切换日期' });
    const todayButton = within(modeGroup).getByTestId('home-summary-view-today');
    const yesterdayButton = within(modeGroup).getByTestId('home-summary-view-yesterday');
    const pastButton = within(modeGroup).getByTestId('home-summary-view-past');

    expect(todayButton).toHaveAttribute('aria-pressed', 'true');
    expect(yesterdayButton).toHaveAttribute('aria-pressed', 'false');
    expect(pastButton).toHaveAttribute('aria-pressed', 'false');
    expect(within(modeGroup).getByRole('button', { name: '自选' })).toBeInTheDocument();
  }, 30000);
});
