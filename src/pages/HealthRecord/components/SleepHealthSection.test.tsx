import { App } from 'antd';
import dayjs from 'dayjs';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepRecord } from '../../../types';
import SleepHealthSection from './SleepHealthSection';
import { DB_UPDATED_EVENT } from '../../../services/db';

const { getDBMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(),
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('../../../commands/wellness', () => ({
  saveSleepRecord: vi.fn(async (record) => ({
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

const createSleepRecord = (): SleepRecord => ({
  id: 'sleep-1',
  date: '2026-03-01',
  bedTime: '22:30',
  wakeTime: '06:30',
  duration: 480,
  quality: 4,
  tags: [],
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T06:30:00.000Z',
  deletedAt: null,
});

const renderSection = () => render(
  <App>
    <SleepHealthSection selectedDate={dayjs('2026-03-01')} />
  </App>,
);

describe('SleepHealthSection refresh behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('applies sleep record updates directly from DB_UPDATED_EVENT detail value', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [],
    });

    renderSection();
    expect(await screen.findByText('当天还没有睡眠记录')).toBeInTheDocument();
    expect(getDBMock).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'sleepRecords',
          value: [createSleepRecord()],
        },
      }));
    });

    expect(await screen.findByText('22:30 - 06:30')).toBeInTheDocument();
    expect(getDBMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes records after modal reports save success', async () => {
    const savedRecord = createSleepRecord();
    getDBMock
      .mockResolvedValueOnce({ sleepRecords: [] })
      .mockResolvedValueOnce({ sleepRecords: [savedRecord] });

    renderSection();
    expect(await screen.findByText('当天还没有睡眠记录')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '记录睡眠' }));
    fireEvent.click(await screen.findByRole('button', { name: 'mock-modal-save' }));

    expect(await screen.findByText('22:30 - 06:30')).toBeInTheDocument();
    expect(getDBMock).toHaveBeenCalledTimes(2);
  });
});
