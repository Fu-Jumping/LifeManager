import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import DailySummary from './DailySummary';
import { getDB, updateDB } from '../services/db';

const upsertEntryMock = vi.fn();

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => ({
    readDir: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    search: vi.fn(),
    getRoot: vi.fn(),
    openRoot: vi.fn(),
    openPath: vi.fn(),
    reveal: vi.fn(),
    upsertEntry: upsertEntryMock,
  }),
}));

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

const buildEmptyDb = (dayStartHour = 4) => ({
  settings: {
    schedule: { dayStartHour },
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
  journals: {
    '2026-03-07': { date: '2026-03-07', lifeLog: '逻辑今天日志' },
    '2026-03-08': { date: '2026-03-08', lifeLog: '新逻辑日日志' },
  },
  dailyStats: [],
});

describe('DailySummary dayStartHour 逻辑今天与跨换日点刷新', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    upsertEntryMock.mockResolvedValue({ success: true, journals: buildEmptyDb().journals });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('未到开始时间时默认显示逻辑“今日”（昨日自然日），且不调用旧 updateDB', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 2, 8, 3, 0, 0));

    (getDB as any).mockResolvedValue(buildEmptyDb(4));

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const dateButton = await screen.findByTestId('home-summary-date-button');
    expect(dateButton).toHaveTextContent('2026 年 3 月 7 日');

    fireEvent.click(dateButton);
    const todayButton = await screen.findByTestId('home-summary-view-today');
    expect(todayButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('home-summary-view-yesterday')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('home-summary-view-past')).toHaveAttribute('aria-pressed', 'false');

    // 切换到逻辑昨日应展示 2026-03-06
    fireEvent.click(screen.getByTestId('home-summary-view-yesterday'));
    await waitFor(() => {
      expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent('2026 年 3 月 6 日');
    });

    expect(updateDB).not.toHaveBeenCalled();
  });

  it('跨越 dayStartHour 换日点时每分钟检测并自动刷新页面日期锚点', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 2, 8, 3, 59, 30));

    (getDB as any).mockResolvedValue(buildEmptyDb(4));

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const dateButton = await screen.findByTestId('home-summary-date-button');
    expect(dateButton).toHaveTextContent('2026 年 3 月 7 日');

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });

    await waitFor(() => {
      expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent('2026 年 3 月 8 日');
    });
  });

  it('TM-03: 无 2026-03-08 初始日记且开启自动套用模板时，凌晨 01:30 绝不生成明天幽灵日记', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 2, 8, 1, 30, 0));

    (getDB as any).mockResolvedValue({
      ...buildEmptyDb(4),
      settings: {
        ...buildEmptyDb(4).settings,
        dailySummary: {
          journalTemplates: {
            autoApplyOnNewDay: true,
            defaultTemplateId: 'tpl-default',
            customTemplates: [
              {
                id: 'tpl-default',
                name: '默认晨间模板',
                content: '## {{date}} 复盘',
                updatedAt: '2026-03-01T00:00:00.000Z',
              },
            ],
          },
        },
      },
      journals: {},
    });

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const dateButton = await screen.findByTestId('home-summary-date-button');
    expect(dateButton).toHaveTextContent('2026 年 3 月 7 日');

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalled();
    });

    const createdDates = upsertEntryMock.mock.calls.map((call) => call[0]?.date);
    expect(createdDates).not.toContain('2026-03-08');
    expect(createdDates).toContain('2026-03-07');
  });
});
