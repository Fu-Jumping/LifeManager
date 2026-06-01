import React from 'react';
import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import DietTimeline from '../components/DietTimeline';
import { getDB } from '../../../services/db';

const { softDeleteDietRecordMock } = vi.hoisted(() => ({
  softDeleteDietRecordMock: vi.fn(async () => ({ changed: true })),
}));

vi.mock('../../../commands/wellness', () => ({
  softDeleteDietRecord: softDeleteDietRecordMock,
}));

vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

describe('DietTimeline', () => {
  const date = '2026-03-01';
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    (window as any).electronAPI = {
      authorizeMediaPaths: vi.fn(async () => []),
    };

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [
        {
          id: 'r1',
          date,
          time: '12:30',
          type: 'lunch',
          name: 'Test Lunch',
          image: 'lifemanager-file:///C:/fake.jpg',
          tags: ['canteen', 'spicy'],
          feeling: 'perfect',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    consoleErrorSpy.mockRestore();
    delete (window as any).electronAPI;
  });

  it('renders image records and authorizes local media paths before display', async () => {
    render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByText('Test Lunch')).toBeInTheDocument();
      expect(screen.getByText('12:30')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Test Lunch' })).toBeInTheDocument();
    });

    await waitFor(() => {
      expect((window as any).electronAPI.authorizeMediaPaths).toHaveBeenCalledWith(['C:/fake.jpg']);
    });

    expect(consoleErrorSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('`wrapperStyle` is deprecated'),
    );
  });

  it('deletes records through wellness command', async () => {
    const { container } = render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    await screen.findByText('Test Lunch');

    const deleteButton = container.querySelector('[data-testid="diet-timeline-delete-r1"]');
    if (!deleteButton) {
      throw new Error('Delete button not found');
    }
    fireEvent.click(deleteButton);

    const confirmButton = document.querySelector('.ant-modal-confirm-btns .ant-btn-dangerous');
    if (!confirmButton) {
      throw new Error('Confirm delete button not found');
    }
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(softDeleteDietRecordMock).toHaveBeenCalledWith('r1');
    });
  });

  it('uses dietRecords event payload to refresh the timeline without reading a stale snapshot', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [],
    });

    render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    await screen.findByText('今天还没有记录哦，快去吃点好吃的吧！');

    window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
      detail: {
        key: 'dietRecords',
        value: [
          {
            id: 'r2',
            date,
            time: '18:20',
            type: 'dinner',
            name: 'Event Dinner',
            tags: [],
            createdAt: '2026-03-01T18:20:00.000Z',
            updatedAt: '2026-03-01T18:20:00.000Z',
            deletedAt: null,
          },
        ],
      },
    }));

    expect(await screen.findByText('Event Dinner')).toBeInTheDocument();
    expect(getDB).toHaveBeenCalledTimes(1);
  });
});
