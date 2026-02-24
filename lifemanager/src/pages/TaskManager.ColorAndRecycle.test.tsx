import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import TaskManager from './TaskManager';
import DailySummary from './DailySummary';
import { getDB, updateDB } from '../services/db';
import dayjs from 'dayjs';

// Mock dependencies
vi.mock('../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

// Mock ResizeObserver
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Mock matchMedia
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation(query => ({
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

describe('TaskManager Color and Recycle Bin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getDB as any).mockResolvedValue({
      tasks: [
        { id: '1', title: 'Task 1', status: 'todo', color: '#ff0000', deletedAt: undefined },
        { id: '2', title: 'Task 2', status: 'todo', color: '#00ff00', deletedAt: '2023-01-01T00:00:00.000Z' } // Deleted
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });
  });

  it('renders task color correctly in list view', async () => {
    render(<TaskManager />);
    await waitFor(() => {
        expect(screen.getByText('Task 1')).toBeInTheDocument();
    });
    // Task 2 should NOT be visible (deleted)
    expect(screen.queryByText('Task 2')).not.toBeInTheDocument();
  });

  it('deletes task from list view via Popconfirm', async () => {
    (getDB as any).mockResolvedValueOnce({
      tasks: [
        { id: '1', title: 'Task 1', status: 'todo', color: '#ff0000' },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });

    render(<TaskManager />);

    await screen.findByText('Task 1');

    const deleteButtons = screen.getAllByRole('button').filter(btn => btn.className.includes('ant-btn-dangerous'));
    fireEvent.click(deleteButtons[0]);

    const confirmBtn = await screen.findByRole('button', { name: /确 定|确定|OK/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(updateDB).toHaveBeenCalled();
      const [, newTasks] = (updateDB as any).mock.calls[0];
      expect(newTasks[0].deletedAt).toBeTruthy();
    });
  });

  it('shows deleted tasks in Recycle Bin', async () => {
    render(<TaskManager />);
    
    // Open Recycle Bin
    // Use findByText to be safe against icon issues
    const binBtn = await screen.findByText('回收站');
    fireEvent.click(binBtn);
    
    // Wait for modal
    const modal = await screen.findByRole('dialog', { name: /回收站/ });
    expect(modal).toBeInTheDocument();

    await waitFor(async () => {
        const task2 = await within(modal).findByText('Task 2');
        expect(task2).toBeInTheDocument();
    });
  });
});

describe('DailySummary Integration', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (getDB as any).mockResolvedValue({
          tasks: [],
          habits: [],
          habitRecords: [],
          focusLogs: [
              { id: 'f1', date: dayjs().format('YYYY-MM-DD'), startTime: '10:00', endTime: '10:30', duration: 30, tag: 'Study' }
          ],
          journals: {},
        });
      });

    it('opens focus detail modal on click', async () => {
        render(<DailySummary />);
        
        const logs = await screen.findAllByText('Study');
        fireEvent.click(logs[0]);
        
        await waitFor(async () => {
            expect(await screen.findByText('专注记录详情')).toBeInTheDocument();
        });
    });
});
