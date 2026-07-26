import { App } from 'antd';
import dayjs from 'dayjs';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepRecord } from '../../../types';
import SleepHealthSection from './SleepHealthSection';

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
  default: () => null,
}));

const createSleepRecord = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: overrides.id ?? 'sleep-1',
  date: overrides.date ?? '2026-05-10',
  bedTime: overrides.bedTime ?? '23:00',
  wakeTime: overrides.wakeTime ?? '07:00',
  duration: overrides.duration ?? 480,
  quality: overrides.quality ?? 4,
  tags: overrides.tags ?? [],
  createdAt: overrides.createdAt ?? '2026-05-10T00:00:00.000Z',
  updatedAt: overrides.updatedAt ?? '2026-05-10T07:00:00.000Z',
  deletedAt: null,
  sleepLatencyMinutes: overrides.sleepLatencyMinutes ?? 18,
  nightAwakenings: overrides.nightAwakenings ?? 1,
  wakeEnergy: overrides.wakeEnergy ?? 4,
});

describe('SleepHealthSection layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the sleep greenhouse three-column workspace and transient history scroll', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord(),
        createSleepRecord({ id: 'sleep-2', date: '2026-05-09', duration: 450, quality: 3 }),
        createSleepRecord({ id: 'sleep-3', date: '2026-05-08', duration: 510, quality: 5 }),
      ],
    });

    render(
      <App>
        <SleepHealthSection selectedDate={dayjs('2026-05-10')} />
      </App>,
    );

    expect(await screen.findByTestId('health-sleep-layout')).toBeInTheDocument();
    expect(screen.getByTestId('health-sleep-history-panel')).toBeInTheDocument();
    expect(screen.getByTestId('health-sleep-main-panel')).toBeInTheDocument();
    expect(screen.getByTestId('health-sleep-trend-panel')).toBeInTheDocument();
    expect(screen.getByTestId('health-sleep-import-panel')).toBeInTheDocument();
    expect(screen.getByTestId('health-sleep-tip-panel')).toBeInTheDocument();
    expect(screen.getByTestId('health-sleep-history-scroll')).toHaveClass('transient-scrollbars');
    expect(screen.getByText('23:00 - 07:00')).toBeInTheDocument();
    expect(screen.getByText(/平均睡眠时长/)).toBeInTheDocument();
    expect(screen.getByText('手动导入设备CSV')).toBeInTheDocument();
  });
});
