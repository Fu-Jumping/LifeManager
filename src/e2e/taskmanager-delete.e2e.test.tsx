import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import TaskManager from '../pages/TaskManager';
import { softDeleteTask } from '../commands/tasks';
import { getDB } from '../services/db';

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(async (_key: string, value: unknown) => value),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('../commands/tasks', () => ({
  saveTask: vi.fn(),
  softDeleteTask: vi.fn(async () => ({
    changed: true,
    tasks: [
      {
        id: 't1',
        title: '待删除任务',
        status: 'todo',
        color: '#1677ff',
        deletedAt: '2026-06-20T00:00:00.000Z',
      },
    ],
  })),
}));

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

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('TaskManager 删除流程 (e2e-like)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getDB as any).mockResolvedValue({
      tasks: [{ id: 't1', title: '待删除任务', status: 'todo', color: '#1677ff' }],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });
  });

  it('列表视图删除按钮可用，确认后触发软删除命令', async () => {
    render(<TaskManager />);

    await screen.findByText('待删除任务');

    const deleteButtons = screen.getAllByRole('button', { name: '删除' });
    fireEvent.click(deleteButtons[0]);

    const popconfirm = await waitFor(() => {
      const popup = document.querySelector('.ant-popconfirm');
      expect(popup).toBeInTheDocument();
      expect(popup).toHaveTextContent('确定删除此任务吗？');
      return popup as HTMLElement;
    });
    const confirmBtn = popconfirm.querySelector('.ant-popconfirm-buttons .ant-btn-primary');
    expect(confirmBtn).toBeInTheDocument();
    fireEvent.click(confirmBtn as HTMLElement);

    await waitFor(() => {
      expect(softDeleteTask).toHaveBeenCalledWith('t1');
    });
  });
});
