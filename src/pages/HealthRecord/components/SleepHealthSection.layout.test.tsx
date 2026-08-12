import { App } from 'antd';
import dayjs from 'dayjs';
import { fireEvent, render, screen } from '@testing-library/react';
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
  default: ({ visible }: { visible: boolean }) => (
    visible ? <div data-testid="sleep-record-modal">sleep modal</div> : null
  ),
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

const threeRecords = () => [
  createSleepRecord(),
  createSleepRecord({ id: 'sleep-2', date: '2026-05-09', duration: 450, quality: 3 }),
  createSleepRecord({ id: 'sleep-3', date: '2026-05-08', duration: 510, quality: 5 }),
];

describe('SleepHealthSection layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the sleep greenhouse workspace with main record, import, and right-side trend panels', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: threeRecords(),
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
    expect(screen.queryByTestId('health-sleep-tip-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('health-sleep-history-scroll')).toHaveClass('transient-scrollbars');
    const mainColumn = document.querySelector('.health-sleep-main-column') as HTMLElement;
    const sideColumn = document.querySelector('.health-sleep-side-column') as HTMLElement;
    expect(mainColumn).toContainElement(screen.getByTestId('health-sleep-import-panel'));
    expect(sideColumn).toContainElement(screen.getByTestId('health-sleep-trend-panel'));
    expect(screen.getByText('23:00 - 07:00')).toBeInTheDocument();
    expect(screen.getByText(/平均睡眠时长/)).toBeInTheDocument();
    expect(screen.getByText('手动导入设备CSV')).toBeInTheDocument();
    expect(screen.getByTestId('health-sleep-main-card-bed-fade')).toHaveClass(
      'health-sleep-main-card__bed-shell',
    );
    expect(
      screen.getByRole('radiogroup', { name: '睡眠历史显示范围' }),
    ).toHaveAttribute('data-visual-style', 'statistics-greenhouse');
    const importPanel = screen.getByTestId('health-sleep-import-panel');
    const confirmRow = importPanel.querySelector('.health-sleep-import-panel__confirm-row');
    expect(confirmRow).not.toBeNull();
    expect(confirmRow).toContainElement(screen.getByRole('button', { name: '确认导入' }));
    const gardenDecor = importPanel.querySelector('.health-sleep-import-panel__garden-decor');
    const lowerDecor = importPanel.querySelector('.health-sleep-import-panel__lower-decor');
    expect(gardenDecor).not.toBeNull();
    expect(lowerDecor).not.toBeNull();
    expect(gardenDecor?.parentElement).toBe(importPanel);
    expect(lowerDecor?.parentElement).toBe(importPanel);
    expect(confirmRow).not.toContainElement(gardenDecor);
    expect(confirmRow).not.toContainElement(lowerDecor);
  });

  it('keeps the edit button inside the main sleep card with the pencil icon', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: threeRecords(),
    });

    render(
      <App>
        <SleepHealthSection selectedDate={dayjs('2026-05-10')} />
      </App>,
    );

    const editButton = await screen.findByRole('button', { name: /编辑睡眠/ });
    const mainCard = screen
      .getByTestId('health-sleep-main-panel')
      .querySelector('.health-sleep-main-card');

    expect(mainCard).not.toBeNull();
    expect(mainCard).toHaveClass('health-sleep-main-card--has-record');
    expect(mainCard).toHaveAttribute('data-has-record', 'true');
    expect(mainCard).toHaveAttribute('data-density', 'compact-record');
    expect(mainCard).toContainElement(editButton);
    expect(editButton).toHaveClass('health-sleep-main-card__edit-button--record');
    expect(editButton.querySelector('img')).not.toBeNull();
    expect(mainCard?.textContent).toContain('起床精力 4，夜醒 1 次，入睡耗时 18 分钟');
  });

  it('keeps the empty-state record button in the main card and opens the editor', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [],
    });

    render(
      <App>
        <SleepHealthSection selectedDate={dayjs('2026-05-10')} />
      </App>,
    );

    const recordButton = await screen.findByRole('button', { name: /记录睡眠/ });
    const mainCard = screen
      .getByTestId('health-sleep-main-panel')
      .querySelector('.health-sleep-main-card');

    expect(mainCard).not.toBeNull();
    expect(mainCard).toHaveClass('health-sleep-main-card--empty');
    expect(mainCard).toHaveAttribute('data-has-record', 'false');
    expect(mainCard).toContainElement(recordButton);
    expect(recordButton).toHaveClass('health-sleep-main-card__edit-button--empty');
    expect(screen.getByText('当天还没有睡眠记录')).toBeInTheDocument();
    expect(
      mainCard?.querySelector('[data-generated-ui-asset-name="prop-health-sleep-empty-bed"]'),
    ).not.toBeNull();

    fireEvent.click(recordButton);
    expect(screen.getByTestId('sleep-record-modal')).toBeInTheDocument();
  });

  it('lets users pick a date from history and marks the selected item with a chevron', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: threeRecords(),
    });
    const onSelectDate = vi.fn();

    render(
      <App>
        <SleepHealthSection selectedDate={dayjs('2026-05-10')} onSelectDate={onSelectDate} />
      </App>,
    );

    const historyScroll = await screen.findByTestId('health-sleep-history-scroll');
    const items = Array.from(
      historyScroll.querySelectorAll<HTMLButtonElement>('.health-sleep-history-item'),
    );
    expect(items).toHaveLength(3);

    const selectedItem = items.find((item) => item.classList.contains('is-selected'));
    expect(selectedItem).toBeDefined();
    expect(selectedItem?.textContent).toContain('2026-05-10');
    expect(selectedItem?.querySelector('.health-sleep-history-item__chevron')).not.toBeNull();

    const unselected = items.filter((item) => item !== selectedItem);
    for (const item of unselected) {
      expect(item.querySelector('.health-sleep-history-item__chevron')).toBeNull();
    }

    fireEvent.click(unselected[0]);
    expect(onSelectDate).toHaveBeenCalledTimes(1);
    expect(onSelectDate.mock.calls[0][0].format('YYYY-MM-DD')).toBe('2026-05-09');
  });

  it('alternates inactive history icons between the first and later unselected items', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: threeRecords(),
    });

    render(
      <App>
        <SleepHealthSection selectedDate={dayjs('2026-05-10')} />
      </App>,
    );

    const historyScroll = await screen.findByTestId('health-sleep-history-scroll');
    const items = Array.from(
      historyScroll.querySelectorAll<HTMLButtonElement>('.health-sleep-history-item'),
    );
    const iconSrcOf = (item: HTMLButtonElement) => item.querySelector('img')?.getAttribute('src') ?? '';
    const pathCount = (src: string) => (src.match(/%3cpath/g) ?? []).length;

    // 选中项使用带 Z 字双路径的 active 月亮；首条未选中用 inactive；其余用 alternate。
    expect(pathCount(iconSrcOf(items[0]))).toBe(2);
    expect(pathCount(iconSrcOf(items[1]))).toBe(1);
    expect(pathCount(iconSrcOf(items[2]))).toBe(1);
    expect(iconSrcOf(items[1])).not.toBe(iconSrcOf(items[2]));
  });

  it('toggles the history list between recent 14 days and all records', async () => {
    const manyRecords = Array.from({ length: 16 }, (_, index) => createSleepRecord({
      id: `sleep-${index}`,
      date: dayjs('2026-05-10').subtract(index, 'day').format('YYYY-MM-DD'),
    }));
    getDBMock.mockResolvedValue({
      sleepRecords: manyRecords,
    });

    render(
      <App>
        <SleepHealthSection selectedDate={dayjs('2026-05-10')} />
      </App>,
    );

    const historyScroll = await screen.findByTestId('health-sleep-history-scroll');
    expect(
      historyScroll.querySelectorAll('.health-sleep-history-item'),
    ).toHaveLength(14);
    expect(screen.getByText('历史记录(最近14天)')).toBeInTheDocument();

    const rangeSwitch = screen.getByRole('radiogroup', { name: '睡眠历史显示范围' });
    expect(rangeSwitch).toHaveAttribute('data-active-option', 'first');

    fireEvent.click(screen.getByRole('radio', { name: '全部' }));

    expect(
      historyScroll.querySelectorAll('.health-sleep-history-item'),
    ).toHaveLength(16);
    expect(screen.getByText('历史记录(全部)')).toBeInTheDocument();
    expect(rangeSwitch).toHaveAttribute('data-active-option', 'second');

    fireEvent.click(screen.getByRole('radio', { name: '近14天' }));

    expect(
      historyScroll.querySelectorAll('.health-sleep-history-item'),
    ).toHaveLength(14);
    expect(rangeSwitch).toHaveAttribute('data-active-option', 'first');
  });

  it('renders trend chart labels in M/D form', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: threeRecords(),
    });

    render(
      <App>
        <SleepHealthSection selectedDate={dayjs('2026-05-10')} />
      </App>,
    );

    const trendPanel = await screen.findByTestId('health-sleep-trend-panel');
    expect(trendPanel.textContent).toContain('5/10');
    expect(trendPanel.textContent).toContain('5/9');
    expect(trendPanel.textContent).not.toContain('05/10');
  });
});
