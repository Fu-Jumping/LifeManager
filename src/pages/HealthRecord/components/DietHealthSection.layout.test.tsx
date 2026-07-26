import { App } from 'antd';
import dayjs from 'dayjs';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import DietHealthSection from './DietHealthSection';

vi.mock('../../../commands/wellness', () => ({
  saveDietFavorite: vi.fn(),
}));

vi.mock('../../../services/db', () => ({
  getDB: vi.fn(async () => ({
    dietFavorites: [],
  })),
}));

vi.mock('../../DietRecord/components/WaterTracker', () => ({
  default: ({ date }: { date: string }) => <div data-testid="water-tracker">{date}</div>,
}));

vi.mock('../../DietRecord/components/DietQuickEntryCard', () => ({
  default: ({ date }: { date: string }) => (
    <div data-testid="diet-quick-entry-card">{date}</div>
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
  it('keeps timeline, quick entry, water, and favorites in the diet greenhouse columns', () => {
    render(
      <App>
        <DietHealthSection selectedDate={dayjs('2026-05-10')} />
      </App>,
    );

    const timelineColumn = screen.getByTestId('health-diet-timeline-column');
    const entryColumn = screen.getByTestId('health-diet-entry-column');
    const sideColumn = screen.getByTestId('health-diet-side-column');

    expect(screen.getByTestId('health-diet-layout')).toBeInTheDocument();
    expect(timelineColumn).toContainElement(screen.getByTestId('diet-timeline'));
    expect(entryColumn).toContainElement(screen.getByTestId('diet-quick-entry-card'));
    expect(sideColumn).toContainElement(screen.getByTestId('water-tracker'));
    expect(sideColumn).toContainElement(screen.getByTestId('diet-favorites-panel'));
    expect(screen.getByTestId('health-diet-timeline-scroll')).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('health-diet-entry-scroll')).toHaveClass('transient-scrollbars');
    expect(sideColumn).toHaveClass('transient-scrollbars');
  });
});
