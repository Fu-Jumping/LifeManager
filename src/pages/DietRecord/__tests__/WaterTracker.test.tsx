import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import WaterTracker from '../components/WaterTracker';
import { getDB, updateDB } from '../../../services/db';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

const { updateUserSettingsMock } = vi.hoisted(() => ({
  updateUserSettingsMock: vi.fn(async () => ({
    settings: {
      diet: { dailyWaterGoal: 2500 },
    },
  })),
}));

vi.mock('../../../commands/settings', () => ({
  updateUserSettings: updateUserSettingsMock,
}));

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
    
    fireEvent.click(screen.getByLabelText('add-water-200'));
    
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
    
    fireEvent.click(screen.getByLabelText('add-water-500'));
    
    await waitFor(() => {
      expect(updateDB).toHaveBeenCalledWith('waterRecords', expect.arrayContaining([
        expect.objectContaining({
          date: mockDate,
          amount: 1500
        })
      ]));
    });
  });

  it('persists daily water goal through settings command', async () => {
    render(<WaterTracker date={mockDate} />);

    await waitFor(() => screen.getByText('1000 / 2000 ml'));

    fireEvent.click(screen.getByTestId('water-goal-settings'));

    const goalInput = await screen.findByRole('spinbutton');
    fireEvent.change(goalInput, { target: { value: '2500' } });

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(updateUserSettingsMock).toHaveBeenCalledWith({
        diet: {
          dailyWaterGoal: 2500,
        },
      });
    });
  });
});
