import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import DailySummary from './DailySummary';
import { getDB, updateDB } from '../services/db';

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

describe('DailySummary dayStartHour 默认视图', () => {
  const RealDate = Date;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('未到开始时间时默认显示“昨日”，且不初始化 journals', async () => {
    const fixed = new RealDate(2026, 2, 8, 3, 0, 0);
    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) return fixed;
        return new RealDate(...args);
      }
      static now() {
        return fixed.getTime();
      }
    }
    globalThis.Date = MockDate as unknown as DateConstructor;

    (getDB as any).mockResolvedValue({
      settings: {
        schedule: { dayStartHour: 4 },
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

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    // 三态日期控件已迁入 Hero 日期弹层：先打开弹层再读取互斥选中态。
    fireEvent.click(await screen.findByTestId('home-summary-date-button'));

    const yesterdayButton = await screen.findByTestId('home-summary-view-yesterday');
    expect(yesterdayButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('home-summary-view-today')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('home-summary-view-past')).toHaveAttribute('aria-pressed', 'false');

    expect(updateDB).not.toHaveBeenCalled();
  });
});
