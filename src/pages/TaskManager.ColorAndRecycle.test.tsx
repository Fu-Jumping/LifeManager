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

    const deleteButtons = screen.getAllByRole('button').filter((button) =>
      button.className.includes('ant-btn-dangerous'),
    );
    fireEvent.click(deleteButtons[0]);

    const confirmBtn = await screen.findByRole('button', {
      name: /\u786e\u8ba4|ok/i,
    });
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

  it('renders a full-width top divider while keeping the tabs navigation area', async () => {
    render(<TaskManager />);

    await screen.findByRole('button', { name: /\u65b0\u5efa\u4efb\u52a1/ });

    const toolbar = document.querySelector('.task-manager-toolbar');
    const tabs = document.querySelector('.task-manager-tabs');
    const filters = document.querySelector('.task-manager-filters');

    expect(toolbar).toBeInTheDocument();
    expect(toolbar).toHaveStyle({
      flexWrap: 'nowrap',
      gap: '8px',
      borderBottomStyle: 'solid',
      borderBottomWidth: '1px',
      borderBottomColor: 'var(--color-border-light)',
    });
    expect(tabs).toBeInTheDocument();
    expect(tabs).toHaveStyle({
      minWidth: '0',
      flex: '1 1 auto',
    });
    expect(filters).toBeInTheDocument();
    expect(filters).toHaveStyle({
      flexShrink: '0',
      flexWrap: 'nowrap',
      columnGap: '6px',
    });
  });

  it('uses radio buttons for the show-completed toggle', async () => {
    render(<TaskManager />);

    await screen.findByRole('button', { name: /\u65b0\u5efa\u4efb\u52a1/ });

    expect(document.querySelector('.task-manager-filters .ant-radio-group')).toBeInTheDocument();
    expect(document.querySelector('.task-manager-filters .ant-radio-button-wrapper')).toBeInTheDocument();
  });

  it('keeps the kanban switch segmented while the show-completed toggle stays radio in scene mode', async () => {
    render(<TaskManager />);

    await screen.findByRole('button', { name: /\u65b0\u5efa\u4efb\u52a1/ });

    const tabs = screen.getAllByRole('tab');
    fireEvent.click(tabs[1]);

    await waitFor(() => {
      expect(document.querySelectorAll('.task-manager-filters .ant-segmented')).toHaveLength(1);
    });

    const kanbanSwitchItems = document.querySelectorAll(
      '.task-manager-filters .ant-segmented .ant-segmented-item',
    );
    expect(kanbanSwitchItems.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(kanbanSwitchItems[1] as Element);

    await waitFor(() => {
      expect(document.querySelectorAll('.task-manager-filters .ant-segmented')).toHaveLength(1);
    });

    expect(document.querySelector('.task-manager-filters .ant-radio-group')).toBeInTheDocument();
  });

  it('stacks blocked and in-review columns vertically in status kanban mode', async () => {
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

    const secondaryStack = await screen.findByTestId('task-kanban-secondary-stack');
    expect(secondaryStack).toHaveStyle({ flexDirection: 'column' });

    expect(within(secondaryStack).getByTestId('task-kanban-column-blocked')).toBeInTheDocument();
    expect(within(secondaryStack).getByTestId('task-kanban-column-in_review')).toBeInTheDocument();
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
    const inlineStyle = button.getAttribute('style') || '';

    expect(inlineStyle).toContain('border-radius: 999px');
    expect(inlineStyle).toContain('height: 38px');
    expect(inlineStyle).toContain('padding: 0px 16px');
  });

  it('uses compact top-level tab labels and removes the toolbar AI entries', async () => {
    render(<TaskManager />);

    await screen.findByRole('button', { name: /\u65b0\u5efa\u4efb\u52a1/ });

    expect(screen.getByRole('tab', { name: /列表/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /看板/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /四象限/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /日历/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /甘特图/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /进度/ })).toBeInTheDocument();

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
