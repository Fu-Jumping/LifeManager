import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import DailyDietOverview from './DailyDietOverview';

describe('DailyDietOverview', () => {
  it('ignores deleted diet and water records in the daily summary card', () => {
    render(
      <DailyDietOverview
        date="2026-03-01"
        onNavigate={vi.fn()}
        dietRecords={[
          {
            id: 'diet-active',
            date: '2026-03-01',
            time: '08:00',
            type: 'breakfast',
            name: 'Active breakfast',
            tags: [],
            createdAt: '2026-03-01T08:00:00.000Z',
            updatedAt: '2026-03-01T08:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'diet-deleted',
            date: '2026-03-01',
            time: '12:00',
            type: 'lunch',
            name: 'Deleted lunch',
            tags: [],
            createdAt: '2026-03-01T12:00:00.000Z',
            updatedAt: '2026-03-01T12:00:00.000Z',
            deletedAt: '2026-03-01T13:00:00.000Z',
          },
        ]}
        waterRecord={{
          id: 'water:2026-03-01',
          date: '2026-03-01',
          amount: 1600,
          goal: 2000,
          goalUpdatedAt: '2026-03-01T00:00:00.000Z',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T08:00:00.000Z',
          deletedAt: '2026-03-01T09:00:00.000Z',
          intakes: [],
        }}
      />,
    );

    expect(screen.getByText('08:00')).toBeInTheDocument();
    expect(screen.queryByText('12:00')).not.toBeInTheDocument();
    expect(screen.getByText('0%')).toBeInTheDocument();
  });
});
