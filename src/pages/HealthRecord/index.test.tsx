import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HealthRecordPage from './index';

const { getDBMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(),
}));

vi.mock('../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  updateDB: vi.fn(async () => ({})),
  prewarmDB: vi.fn(async () => ({})),
  replaceAllData: vi.fn(async () => ({})),
}));

vi.mock('./components/SleepHealthSection', () => ({
  default: ({ selectedDate }: { selectedDate: { format: (fmt: string) => string } }) => (
    <div data-testid="mock-sleep-section">{selectedDate.format('YYYY-MM-DD')}</div>
  ),
}));

vi.mock('./components/DietHealthSection', () => ({
  default: ({
    selectedDate,
    todayText,
    dayStartHour,
  }: {
    selectedDate: { format: (fmt: string) => string };
    todayText?: string;
    dayStartHour?: number;
  }) => (
    <div
      data-testid="mock-diet-section"
      data-today-text={todayText ?? ''}
      data-day-start-hour={dayStartHour ?? ''}
    >
      {selectedDate.format('YYYY-MM-DD')}
    </div>
  ),
}));

describe('HealthRecordPage dayStartHour logical today', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('initializes default date and back-to-today action using resolveLogicalDate with dayStartHour', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-05-10T02:30:00'));

    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [],
      settings: {
        diet: { dailyWaterGoal: 2000 },
        schedule: { dayStartHour: 4 },
      },
    });

    render(
      <App>
        <HealthRecordPage />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-09');
    });
    expect(screen.getByTestId('health-date-text')).toHaveTextContent('今天 · 05/09');
    expect(screen.getByTestId('health-back-today-btn')).toHaveAttribute('hidden');

    fireEvent.click(screen.getByTestId('health-prev-day-btn'));
    expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-08');
    expect(screen.getByTestId('health-back-today-btn')).not.toHaveAttribute('hidden');

    fireEvent.click(screen.getByTestId('health-back-today-btn'));
    expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-09');
    expect(screen.getByTestId('health-back-today-btn')).toHaveAttribute('hidden');
  });

  it('HLTH-18: rolls default selectedDate forward on focus after crossing dayStartHour boundary, unless locked to history', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 3, 55, 0)); // 逻辑今天 2026-05-09

    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [],
      settings: {
        diet: { dailyWaterGoal: 2000 },
        schedule: { dayStartHour: 4 },
      },
    });

    render(
      <App>
        <HealthRecordPage />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-09');
      expect(screen.getByTestId('health-date-text')).toHaveTextContent('今天 · 05/09');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // 跨过 04:00 换日点并触发窗口聚焦：未锁定历史日时自动跟进到 2026-05-10
    act(() => {
      vi.setSystemTime(new Date(2026, 4, 10, 4, 5, 0));
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-10');
    });
    expect(screen.getByTestId('health-date-text')).toHaveTextContent('今天 · 05/10');
  });

  it('T11-13: forwards rolled todayText and dayStartHour down to DietHealthSection', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 3, 55, 0));

    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [],
      settings: {
        diet: { dailyWaterGoal: 2000 },
        schedule: { dayStartHour: 4 },
      },
    });

    render(
      <App>
        <HealthRecordPage />
      </App>,
    );

    fireEvent.click(screen.getByTestId('health-tab-diet'));
    const dietSection = await screen.findByTestId('mock-diet-section');
    await waitFor(() => {
      expect(dietSection).toHaveAttribute('data-today-text', '2026-05-09');
      expect(dietSection).toHaveAttribute('data-day-start-hour', '4');
    });
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      vi.setSystemTime(new Date(2026, 4, 10, 4, 5, 0));
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => {
      expect(dietSection).toHaveAttribute('data-today-text', '2026-05-10');
    });
  });

  it('TM-80: resets custom-date lock when stepping back to logical today via next-day button', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 3, 55, 0)); // 逻辑今天 2026-05-09

    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [],
      settings: {
        diet: { dailyWaterGoal: 2000 },
        schedule: { dayStartHour: 4 },
      },
    });

    render(
      <App>
        <HealthRecordPage />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-09');
    });

    fireEvent.click(screen.getByTestId('health-prev-day-btn'));
    expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-08');

    fireEvent.click(screen.getByTestId('health-next-day-btn'));
    expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-09');

    act(() => {
      vi.setSystemTime(new Date(2026, 4, 10, 4, 5, 0));
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-10');
    });
  });
});
