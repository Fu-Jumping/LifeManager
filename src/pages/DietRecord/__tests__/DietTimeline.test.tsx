import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import DietTimeline from '../components/DietTimeline';
import { getDB, updateDB } from '../../../services/db';

vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

describe('DietTimeline', () => {
  const date = '2026-03-01';

  beforeEach(() => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [
        {
          id: 'r1',
          date,
          time: '12:30',
          type: 'lunch',
          name: '食堂二楼黄焖鸡',
          image: 'lifemanager-file:///C:/fake.jpg',
          tags: ['canteen', 'spicy'],
          feeling: 'perfect',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({});
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders image record with tags without crashing', async () => {
    render(<DietTimeline date={date} />);

    await waitFor(() => {
      expect(screen.getByText('食堂二楼黄焖鸡')).toBeInTheDocument();
      expect(screen.getByText('canteen')).toBeInTheDocument();
      expect(screen.getByText('spicy')).toBeInTheDocument();
    });
  });
});

