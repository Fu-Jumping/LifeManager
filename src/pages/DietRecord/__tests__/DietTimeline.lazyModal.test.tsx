import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDB, updateDB } from '../../../services/db';

vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

describe('DietTimeline lazy modal loading', () => {
  const date = '2026-03-25';

  beforeEach(() => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [
        {
          id: 'record-1',
          date,
          time: '12:30',
          type: 'lunch',
          name: 'Test Lunch',
          tags: ['canteen'],
          feeling: 'perfect',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({});
  });

  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders records without importing DietEntryModal immediately', async () => {
    vi.doMock('../components/DietEntryModal', () => {
      throw new Error('DietEntryModal should not be imported during initial render');
    });

    const { default: DietTimeline } = await import('../components/DietTimeline');

    render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByText('Test Lunch')).toBeInTheDocument();
    });
  });

  it('delegates editing to the page without importing DietEntryModal', async () => {
    vi.doMock('../components/DietEntryModal', () => ({
      default: ({ visible }: { visible: boolean }) =>
        visible ? <div data-testid="diet-entry-modal">diet entry modal</div> : null,
    }));

    const { default: DietTimeline } = await import('../components/DietTimeline');
    const onEditRecord = vi.fn();

    render(
      <App>
        <DietTimeline date={date} onEditRecord={onEditRecord} />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByText('Test Lunch')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('diet-timeline-edit-record-1'));

    expect(onEditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'record-1',
        name: 'Test Lunch',
      }),
    );
    expect(screen.queryByTestId('diet-entry-modal')).not.toBeInTheDocument();
  });
});
