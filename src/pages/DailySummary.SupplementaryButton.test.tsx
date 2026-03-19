import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import DailySummary from './DailySummary';
import { addSupplementaryRecord } from '../services/focusService';
import { getDB } from '../services/db';

vi.mock('../services/focusService', () => ({
  addSupplementaryRecord: vi.fn(),
}));

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

describe('DailySummary Supplementary Button', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getDB as any).mockResolvedValue({
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
    });
  });

  it('renders the supplementary record button', async () => {
    render(<DailySummary />);
    const button = await screen.findByText('补录');
    expect(button).toBeInTheDocument();
  });

  it('opens the modal when button is clicked', async () => {
    render(<DailySummary />);
    const button = await screen.findByText('补录');
    fireEvent.click(button);
    const modalTitle = await screen.findByText('手动添加记录');
    expect(modalTitle).toBeInTheDocument();
  });

  it('shows both task and habit association selectors in the supplementary modal', async () => {
    render(<DailySummary />);
    fireEvent.click(await screen.findByText('补录'));

    const modal = await screen.findByRole('dialog');
    expect(within(modal).getByTestId('supplementary-task-select')).toBeInTheDocument();
    expect(within(modal).getByTestId('supplementary-habit-select')).toBeInTheDocument();
  });

  it('validates that at least one time field is required', async () => {
    render(<DailySummary />);

    fireEvent.click(await screen.findByText('补录'));

    const modal = await screen.findByRole('dialog');
    const submitButton = within(modal).getByRole('button', { name: /确定|ok/i });

    fireEvent.click(submitButton);

    await waitFor(
      () => {
        const errors = screen.getAllByText('开始时间和结束时间至少填写一个');
        expect(errors.length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );

    expect(addSupplementaryRecord).not.toHaveBeenCalled();
  });
});
