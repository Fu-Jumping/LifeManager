import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import WaterTracker from '../components/WaterTracker';
import { getDB, updateDB } from '../../../services/db';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

// Mock DB
vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

describe('WaterTracker', () => {
  const mockDate = '2026-03-01';
  const mockWaterRecord = {
    date: mockDate,
    amount: 1000,
    goal: 2000,
    intakes: []
  };

  beforeEach(() => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      waterRecords: [{ ...mockWaterRecord }],
      settings: {}
    });
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({});
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders correctly with initial data', async () => {
    render(<WaterTracker date={mockDate} />);
    
    await waitFor(() => {
      expect(screen.getByText('饮水追踪')).toBeInTheDocument();
      expect(screen.getByText('1000 / 2000 ml')).toBeInTheDocument();
    });
  });

  it('adds 200ml water when cup button is clicked', async () => {
    render(<WaterTracker date={mockDate} />);
    
    await waitFor(() => screen.getByText('1000 / 2000 ml'));
    
    // Find button by icon or tooltip
    const buttons = screen.getAllByRole('button');
    // Assuming first button is 200ml cup (based on order in component)
    fireEvent.click(buttons[0]);
    
    await waitFor(() => {
      expect(updateDB).toHaveBeenCalledWith('waterRecords', expect.arrayContaining([
        expect.objectContaining({
          date: mockDate,
          amount: 1200
        })
      ]));
    });
  });

  it('adds 500ml water when bottle button is clicked', async () => {
    render(<WaterTracker date={mockDate} />);
    
    await waitFor(() => screen.getByText('1000 / 2000 ml'));
    
    const buttons = screen.getAllByRole('button');
    // Second button is 500ml
    fireEvent.click(buttons[1]);
    
    await waitFor(() => {
      expect(updateDB).toHaveBeenCalledWith('waterRecords', expect.arrayContaining([
        expect.objectContaining({
          date: mockDate,
          amount: 1500
        })
      ]));
    });
  });
});
