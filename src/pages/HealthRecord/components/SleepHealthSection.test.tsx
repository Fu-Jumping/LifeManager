import { App } from 'antd';
import dayjs from 'dayjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepRecord } from '../../../types';
import SleepHealthSection from './SleepHealthSection';
import { HealthToastProvider } from './HealthToast';
import { HealthCsvProvider } from './HealthPageChrome';
import { DB_UPDATED_EVENT } from '../../../services/db';

const { getDBMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(),
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('../../../commands/wellness', () => ({
  saveSleepRecord: vi.fn(async (record: SleepRecord) => ({
    record,
    records: [record],
    created: true,
  })),
}));

vi.mock('../../../components/Sleep/SleepRecordModal', () => ({
  default: ({
    visible,
    onSuccess,
    onCancel,
  }: {
    visible: boolean;
    onSuccess: () => void;
    onCancel: () => void;
  }) => (visible ? (
    <div data-testid="mock-sleep-record-modal">
      <button type="button" onClick={onSuccess}>mock-modal-save</button>
      <button type="button" onClick={onCancel}>mock-modal-cancel</button>
    </div>
  ) : null),
}));

const today = dayjs();

const createSleepRecord = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: 'sleep-1',
  date: today.format('YYYY-MM-DD'),
  bedTime: '22:30',
  wakeTime: '06:30',
  duration: 480,
  quality: 4,
  tags: [],
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T06:30:00.000Z',
  deletedAt: null,
  ...overrides,
});

const renderSection = () => render(
  <App>
    <HealthToastProvider>
      <HealthCsvProvider>
        <SleepHealthSection selectedDate={today} />
      </HealthCsvProvider>
    </HealthToastProvider>
  </App>,
);

describe('SleepHealthSection refresh behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('applies sleep record updates directly from DB_UPDATED_EVENT detail value', async () => {
    getDBMock.mockResolvedValue({ sleepRecords: [] });

    renderSection();
    expect(await screen.findByTestId('sleep-empty')).toBeInTheDocument();
    expect(getDBMock).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'sleepRecords',
          value: [createSleepRecord()],
        },
      }));
    });

    expect(await screen.findByTestId('sleep-bed-chip')).toHaveTextContent('入睡 22:30');
    expect(screen.getByTestId('sleep-wake-chip')).toHaveTextContent('起床 06:30');
    expect(getDBMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes records after the full-edit modal reports save success', async () => {
    getDBMock
      .mockResolvedValueOnce({ sleepRecords: [createSleepRecord()] })
      .mockResolvedValueOnce({ sleepRecords: [createSleepRecord({ bedTime: '23:00', wakeTime: '07:00', duration: 480 })] });

    renderSection();
    expect(await screen.findByTestId('sleep-bed-chip')).toHaveTextContent('入睡 22:30');

    fireEvent.click(screen.getByTestId('sleep-full-edit-button'));
    fireEvent.click(await screen.findByRole('button', { name: 'mock-modal-save' }));

    // 快速调节区随新记录同步到 23:00
    await waitFor(() => {
      expect(screen.getByTestId('sleep-bed-chip')).toHaveTextContent('入睡 23:00');
    });
    expect(getDBMock).toHaveBeenCalledTimes(2);
  });

  it('transitions cleanly from empty state to nap-only summary on DB_UPDATED_EVENT', async () => {
    getDBMock.mockResolvedValue({ sleepRecords: [] });

    renderSection();
    expect(await screen.findByTestId('sleep-empty')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'sleepRecords',
          value: [
            createSleepRecord({
              id: 'sleep-nap-live',
              bedTime: '',
              wakeTime: '',
              duration: 0,
              naps: [{ id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30, note: '午睡' }],
            }),
          ],
        },
      }));
    });

    expect(await screen.findByTestId('sleep-nap-only-summary')).toBeInTheDocument();
    expect(screen.getByTestId('sleep-nap-total-duration')).toHaveTextContent('0h 30m');
    expect(screen.getByTestId('sleep-nap-list')).toHaveTextContent('13:00 → 13:30');
  });
});
