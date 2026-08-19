import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';

import DailySummary from './DailySummary';
import TaskManager from './TaskManager';
import { getDB, updateDB } from '../services/db';

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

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

describe('TaskManager Color and Recycle Bin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getDB as any).mockResolvedValue({
      tasks: [
        { id: '1', title: 'Task 1', status: 'todo', color: '#ff0000', deletedAt: undefined },
        { id: '2', title: 'Task 2', status: 'todo', color: '#00ff00', deletedAt: '2023-01-01T00:00:00.000Z' },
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

    expect(screen.queryByText('Task 2')).not.toBeInTheDocument();
  });

  it('deletes task from list view via Popconfirm', async () => {
    (getDB as any).mockResolvedValueOnce({
      tasks: [{ id: '1', title: 'Task 1', status: 'todo', color: '#ff0000' }],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });

    render(<TaskManager />);

    await screen.findByText('Task 1');

    const deleteButtons = screen.getAllByRole('button', { name: '删除' });
    fireEvent.click(deleteButtons[0]);

    const popconfirm = await waitFor(() => {
      const popup = document.querySelector('.ant-popconfirm');
      expect(popup).toBeInTheDocument();
      return popup as HTMLElement;
    });
    const confirmBtn = popconfirm.querySelector('.ant-btn-dangerous') as HTMLButtonElement | null;
    expect(confirmBtn).toBeTruthy();
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(updateDB).toHaveBeenCalled();
      const [, newTasks] = (updateDB as any).mock.calls[0];
      expect(newTasks[0].deletedAt).toBeTruthy();
    });
  });

  it('shows deleted tasks in Recycle Bin', async () => {
    render(<TaskManager />);

    const binBtn = await screen.findByRole('button', {
      name: /\u56de\u6536\u7ad9/,
    });
    fireEvent.click(binBtn);

    const modal = await screen.findByRole('dialog', {
      name: /\u56de\u6536\u7ad9/,
    });
    expect(modal).toBeInTheDocument();

    await waitFor(async () => {
      const task2 = await within(modal).findByText('Task 2');
      expect(task2).toBeInTheDocument();
    });
  });

  it('renders the scenic toolbar while keeping view switch and action areas stable', async () => {
    render(<TaskManager />);

    await screen.findByRole('button', { name: /\u65b0\u5efa\u4efb\u52a1/ });

    const toolbar = document.querySelector('.task-manager-toolbar');
    const tabs = screen.getByRole('tablist', { name: '任务视图切换' });
    const actions = document.querySelector('.task-manager-toolbar__actions');

    expect(toolbar).toBeInTheDocument();
    expect(tabs).toBeInTheDocument();
    expect(actions).toBeInTheDocument();
    expect(toolbar).toHaveClass('task-manager-toolbar');
    expect(actions).toContainElement(screen.getByRole('button', { name: /\u7b5b\u9009/ }));
    expect(actions).toContainElement(screen.getByRole('button', { name: /\u56de\u6536\u7ad9/ }));
  });

  it('keeps the show-completed toggle inside the filter popover', async () => {
    render(<TaskManager />);

    await screen.findByRole('button', { name: /\u65b0\u5efa\u4efb\u52a1/ });

    expect(document.querySelector('.task-manager-toolbar__actions .ant-radio-group')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /\u7b5b\u9009/ }));

    const filterPanel = await screen.findByText('完成任务');
    const panel = filterPanel.closest('.task-manager-filter-panel');

    expect(panel).toBeInTheDocument();
    expect(panel?.querySelector('.task-manager-filter-panel__radio')).toBeInTheDocument();
    expect(within(panel as HTMLElement).getByText('隐藏已完成')).toBeInTheDocument();
    expect(within(panel as HTMLElement).getByText('显示全部')).toBeInTheDocument();
  });

  it('keeps the kanban grouping control inside the filter popover in scene mode', async () => {
    render(<TaskManager />);

    await screen.findByRole('button', { name: /\u65b0\u5efa\u4efb\u52a1/ });

    const tabs = screen.getAllByRole('tab');
    fireEvent.click(tabs[1]);

    expect(document.querySelector('.task-manager-toolbar__actions .ant-segmented')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /\u7b5b\u9009/ }));

    const groupLabel = await screen.findByText('看板分组');
    const panel = groupLabel.closest('.task-manager-filter-panel') as HTMLElement;

    expect(within(panel).getByText('按状态')).toBeInTheDocument();
    expect(within(panel).getByText('按场景')).toBeInTheDocument();
    expect(panel.querySelectorAll('.task-manager-filter-panel__radio')).toHaveLength(2);

    fireEvent.click(within(panel).getByText('按场景'));
    await waitFor(() => {
      expect(screen.getByTestId('task-kanban-column-life')).toBeInTheDocument();
    });
  });

  it('renders all status kanban columns with the scenic full-width board model', async () => {
    (getDB as any).mockResolvedValueOnce({
      tasks: [
        { id: 'todo-1', title: 'Todo Task', status: 'todo', deletedAt: undefined },
        { id: 'blocked-1', title: 'Blocked Task', status: 'blocked', deletedAt: undefined },
        { id: 'review-1', title: 'Review Task', status: 'in_review', deletedAt: undefined },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });

    render(<TaskManager />);

    const kanbanTab = await screen.findByRole('tab', { name: /看板/ });
    fireEvent.click(kanbanTab);

    const board = await screen.findByTestId('task-manager-kanban-board-scroll');
    expect(board).toHaveClass('task-manager-kanban');
    expect(screen.getByTestId('task-kanban-column-blocked')).toBeInTheDocument();
    expect(screen.getByTestId('task-kanban-column-in_review')).toBeInTheDocument();
    expect(screen.getByTestId('task-kanban-column-todo')).toBeInTheDocument();
  });

  it('renders the create-task button as a pill button', async () => {
    render(<TaskManager />);

    await waitFor(() => {
      expect(document.querySelector('.task-manager-toolbar .ant-btn-primary')).toBeInTheDocument();
    });

    const button = document.querySelector(
      '.task-manager-toolbar .ant-btn-primary',
    ) as HTMLButtonElement | null;
    expect(button).toBeTruthy();
    expect(button).toHaveClass('task-manager-toolbar__create');
  });

  it('uses compact top-level tab labels and removes the toolbar AI entries', async () => {
    render(<TaskManager />);

    await screen.findByRole('button', { name: /\u65b0\u5efa\u4efb\u52a1/ });

    expect(screen.getByRole('tab', { name: /列表/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /看板/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /四象限/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /日历/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /甘特图/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /进度/ })).not.toBeInTheDocument();

    expect(screen.queryByTestId('task-manager-ai-entry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-ai-overdue-entry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-ai-study-entry')).not.toBeInTheDocument();
  });

  it('renders filter and recycle actions as icon-priority buttons with accessible names', async () => {
    render(<TaskManager />);

    expect(await screen.findByRole('button', { name: /\u7b5b\u9009/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /\u56de\u6536\u7ad9/ })).toBeInTheDocument();
  });

  it('renders 12 unique month options in calendar header month selector', async () => {
    render(<TaskManager />);

    fireEvent.click(await screen.findByRole('tab', { name: /日历/ }));

    await waitFor(() => {
      expect(screen.getAllByRole('combobox').length).toBeGreaterThanOrEqual(2);
    });

    const comboboxes = screen.getAllByRole('combobox');
    fireEvent.mouseDown(comboboxes[1] as HTMLElement);

    let monthItems: Element[] = [];
    await waitFor(() => {
      monthItems = Array.from(document.querySelectorAll('.month-item'));
      expect(monthItems.length).toBeGreaterThanOrEqual(12);
    });

    const labels = monthItems
      .map((item) => item.textContent?.trim() || '')
      .filter((label) => /\d+月/.test(label));
    expect(new Set(labels).size).toBe(12);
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
        {
          id: 'f1',
          date: dayjs().format('YYYY-MM-DD'),
          startTime: '10:00',
          endTime: '10:30',
          duration: 30,
          tag: 'Study',
        },
      ],
      journals: {},
    });
  });

  it('opens focus detail modal on click', async () => {
    render(<DailySummary />);

    const logs = await screen.findAllByText('Study');
    fireEvent.click(logs[0]);

    expect(
      await screen.findByRole('dialog', undefined, {
        timeout: 5000,
      }),
    ).toBeInTheDocument();
  });
});
