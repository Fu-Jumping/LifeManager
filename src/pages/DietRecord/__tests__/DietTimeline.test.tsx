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
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({});
  });

  afterEach(() => {
    vi.clearAllMocks();
    consoleErrorSpy.mockRestore();
    delete (window as any).electronAPI;
  });

  it('renders image records and authorizes local media paths before display', async () => {
    render(<DietTimeline date={date} />);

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
});
