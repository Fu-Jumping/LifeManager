import { App } from 'antd';
import dayjs from 'dayjs';
import type { UIEventHandler } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import DietHealthSection from './DietHealthSection';

const { getDBMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(async () => ({
    dietFavorites: [],
    dietRecords: [],
  })),
}));

vi.mock('../../../commands/wellness', () => ({
  saveDietFavorite: vi.fn(),
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('../../DietRecord/components/WaterTracker', () => ({
  default: ({ date }: { date: string }) => <div data-testid="water-tracker">{date}</div>,
}));

vi.mock('../../DietRecord/components/DietQuickEntryCard', () => ({
  default: ({
    date,
    fieldScrollTestId,
    fieldScrollClassName,
    onFieldScroll,
  }: {
    date: string;
    fieldScrollTestId?: string;
    fieldScrollClassName?: string;
    onFieldScroll?: UIEventHandler<HTMLDivElement>;
  }) => (
    <div data-testid="diet-quick-entry-card">
      <div
        data-testid={fieldScrollTestId ?? 'diet-quick-entry-fields'}
        className={fieldScrollClassName}
        onScroll={onFieldScroll}
      >
        {date}
      </div>
      <div data-testid="diet-quick-entry-actions">保存到常吃 清空 保存记录</div>
    </div>
  ),
}));

vi.mock('../../DietRecord/components/DietFavoritesPanel', () => ({
  default: ({ date }: { date: string }) => (
    <div data-testid="diet-favorites-panel">{date}</div>
  ),
}));

vi.mock('../../DietRecord/components/DietTimeline', () => ({
  default: ({ date }: { date: string }) => <div data-testid="diet-timeline">{date}</div>,
}));

describe('DietHealthSection layout', () => {
  it('keeps timeline, quick entry, water, and favorites in the diet paper columns', () => {
    render(
      <App>
        <DietHealthSection selectedDate={dayjs('2026-05-10')} />
      </App>,
    );

    const timelineColumn = screen.getByTestId('health-diet-timeline-column');
    const entryColumn = screen.getByTestId('health-diet-entry-column');
    const sideColumn = screen.getByTestId('health-diet-side-column');

    expect(screen.getByTestId('health-diet-layout')).toBeInTheDocument();
    expect(timelineColumn).toHaveClass('health-record-paper-panel');
    expect(entryColumn).toHaveClass('health-record-paper-panel');
    expect(timelineColumn.querySelectorAll('img')).toHaveLength(0);
    expect(entryColumn.querySelectorAll('img')).toHaveLength(0);
    expect(timelineColumn).toContainElement(screen.getByTestId('diet-timeline'));
    expect(entryColumn).toContainElement(screen.getByTestId('diet-quick-entry-card'));
    expect(sideColumn).toContainElement(screen.getByTestId('water-tracker'));
    expect(sideColumn).toContainElement(screen.getByTestId('diet-favorites-panel'));
    expect(screen.getByTestId('health-diet-timeline-scroll')).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('health-diet-entry-scroll')).toHaveClass('transient-scrollbars');
    expect(sideColumn).toHaveClass('transient-scrollbars');
    expect(entryColumn).toContainElement(screen.getByTestId('diet-quick-entry-actions'));
    expect(screen.getByTestId('health-diet-entry-scroll')).not.toContainElement(
      screen.getByTestId('diet-quick-entry-actions'),
    );
    expect(screen.getByRole('radiogroup', { name: '饮食记录显示范围' })).toHaveAttribute(
      'data-active-option',
      'first',
    );
    expect(screen.getByRole('radiogroup', { name: '饮食记录显示范围' })).toHaveAttribute(
      'data-visual-style',
      'paper',
    );
    expect(document.querySelector('.health-diet-timeline-all')).toBeNull();
  });

  it('toggles the timeline between the selected day and recent record dates', async () => {
    getDBMock.mockResolvedValue({
      dietFavorites: [],
      dietRecords: [
        { id: 'd1', date: '2026-05-10', deletedAt: null },
        { id: 'd2', date: '2026-05-10', deletedAt: null },
        { id: 'd3', date: '2026-05-08', deletedAt: null },
        { id: 'd4', date: '2026-05-07', deletedAt: '2026-05-07T00:00:00.000Z' },
      ],
    });

    render(
      <App>
        <DietHealthSection selectedDate={dayjs('2026-05-10')} />
      </App>,
    );

    expect(screen.getAllByTestId('diet-timeline')).toHaveLength(1);
    expect(screen.getByText('5月10日 饮食记录')).toBeInTheDocument();

    const rangeSwitch = screen.getByRole('radiogroup', { name: '饮食记录显示范围' });
    expect(rangeSwitch).toHaveAttribute('data-active-option', 'first');

    fireEvent.click(screen.getByRole('radio', { name: '全部' }));

    await waitFor(() => {
      expect(screen.getAllByTestId('diet-timeline')).toHaveLength(2);
    });
    expect(screen.getByText('最近饮食记录')).toBeInTheDocument();
    const timelines = screen.getAllByTestId('diet-timeline').map((node) => node.textContent);
    expect(timelines).toEqual(['2026-05-10', '2026-05-08']);
    expect(rangeSwitch).toHaveAttribute('data-active-option', 'second');

    fireEvent.click(screen.getByRole('radio', { name: '当天' }));

    expect(screen.getAllByTestId('diet-timeline')).toHaveLength(1);
    expect(screen.getByText('5月10日 饮食记录')).toBeInTheDocument();
    expect(rangeSwitch).toHaveAttribute('data-active-option', 'first');
  });
});
