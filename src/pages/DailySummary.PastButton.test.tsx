import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import DailySummary from './DailySummary';
import dayjs from 'dayjs';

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
    
    const todayLabel = await screen.findByText('今日');
    await waitFor(() => {
        expect(todayLabel.closest('.ant-segmented-item')).toHaveClass('ant-segmented-item-selected');
    });
  }, 30000);

  it('选择昨天时自动切换到昨日视图', async () => {
    render(<DailySummary />);
    fireEvent.click(await screen.findByRole('button', { name: '自选' }));
    
    await waitFor(() => {
      expect(screen.getByTestId('select-yesterday')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-yesterday'));
    
    const yesterdayLabel = await screen.findByText('昨日');
    await waitFor(() => {
        expect(yesterdayLabel.closest('.ant-segmented-item')).toHaveClass('ant-segmented-item-selected');
    });
  }, 30000);

  it('选择自选日期时 Segmented 不应有选中项', async () => {
    render(<DailySummary />);
    fireEvent.click(await screen.findByRole('button', { name: '自选' }));
    
    await waitFor(() => {
      expect(screen.getByTestId('select-past')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('select-past'));
    
    const todayLabel = await screen.findByText('今日');
    const yesterdayLabel = await screen.findByText('昨日');
    
    await waitFor(() => {
        expect(todayLabel.closest('.ant-segmented-item')).not.toHaveClass('ant-segmented-item-selected');
        expect(yesterdayLabel.closest('.ant-segmented-item')).not.toHaveClass('ant-segmented-item-selected');
    });
  }, 30000);
});
