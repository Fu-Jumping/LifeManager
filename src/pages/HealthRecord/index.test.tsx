import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  default: ({ selectedDate }: { selectedDate: { format: (fmt: string) => string } }) => (
    <div data-testid="mock-diet-section">{selectedDate.format('YYYY-MM-DD')}</div>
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
});
