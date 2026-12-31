import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';

import TaskManager from './TaskManager';
import { getDB } from '../services/db';

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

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

describe('TaskManager gantt grid regression', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    (getDB as any).mockResolvedValue({
      tasks: Array.from({ length: 40 }, (_, index) => {
        const date = dayjs().add(index % 10, 'day').format('YYYY-MM-DD');
        return {
          id: `task-${index + 1}`,
          title: `Grid Task ${index + 1}`,
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          startDate: date,
          endDate: date,
          createdAt: dayjs().toISOString(),
          updatedAt: dayjs().toISOString(),
        };
      }),
      habits: [],
      habitRecords: [],
      focusLogs: [],
      taskOccurrences: [],
      journals: {},
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sizes the gantt content layer to cover all date columns and task rows', async () => {
    render(<TaskManager />);

    await screen.findByText('Grid Task 1');

    const tabs = screen.getAllByRole('tab');
    fireEvent.click(tabs[4] as Element);

    const content = await screen.findByTestId('task-gantt-content');

    expect(content).toHaveStyle({
      width: '1480px',
      height: '1960px',
    });
    expect(content).toHaveAttribute('data-visible-day-count', '32');

    expect(screen.getByTestId('task-gantt-grid-background')).toBeInTheDocument();
  });

  it('renders recurring occurrences as one row with multiple visible segments', async () => {
    (getDB as any).mockResolvedValueOnce({
      tasks: [
        {
          id: 'recurring-task',
          title: 'Daily recurring',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring',
          startDate: dayjs().format('YYYY-MM-DD'),
          recurringRule: {
            frequency: 'daily',
            interval: 1,
          },
          createdAt: dayjs().toISOString(),
          updatedAt: dayjs().toISOString(),
        },
      ],
      taskOccurrences: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });

    render(<TaskManager />);

    await screen.findByText('Daily recurring');

    const tabs = screen.getAllByRole('tab');
    fireEvent.click(tabs[4] as Element);

    expect(await screen.findByTestId('task-gantt-row-label-recurring-task')).toBeInTheDocument();
    expect(screen.getAllByTestId('task-gantt-segment-recurring-task').length).toBeGreaterThan(3);
  });

  it('uses Chinese gantt controls and headers in the active gantt view', async () => {
    render(<TaskManager />);

    await screen.findByText('Grid Task 1');

    fireEvent.click(screen.getByRole('tab', { name: /甘特图/ }));
    await screen.findByTestId('task-gantt-content');

    expect(await screen.findByText('前30天')).toBeInTheDocument();
    expect(screen.getByText('后10天')).toBeInTheDocument();
    expect(screen.getByText('任务')).toBeInTheDocument();
    expect(screen.queryByText('Prev 30d')).not.toBeInTheDocument();
    expect(screen.queryByText('Today')).not.toBeInTheDocument();
    expect(screen.queryByText('Next 30d')).not.toBeInTheDocument();
    expect(screen.queryByText('后30天')).not.toBeInTheDocument();
    expect(screen.queryByText('Task')).not.toBeInTheDocument();
  });

  it('keeps stateless transient-scrollbars class on the default task list container without is-scrolling', async () => {
    render(<TaskManager />);

    const scrollContainer = await screen.findByTestId('task-manager-table-scroll');
    expect(scrollContainer).toHaveClass('transient-scrollbars');
    expect(scrollContainer).not.toHaveClass('is-scrolling');

    fireEvent.scroll(scrollContainer, { target: { scrollTop: 96 } });
    expect(scrollContainer.scrollTop).toBe(96);
    expect(scrollContainer).toHaveClass('transient-scrollbars');
    expect(scrollContainer).not.toHaveClass('is-scrolling');
  });

  it('renders Chinese recurring and empty-state labels in the active gantt implementation', async () => {
    (getDB as any).mockResolvedValueOnce({
      tasks: [
        {
          id: 'recurring-task',
          title: 'Daily recurring',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring',
          startDate: dayjs().format('YYYY-MM-DD'),
          recurringRule: {
            frequency: 'daily',
            interval: 1,
          },
          createdAt: dayjs().toISOString(),
          updatedAt: dayjs().toISOString(),
        },
      ],
      taskOccurrences: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });

    render(<TaskManager />);

    await screen.findByText('Daily recurring');
    fireEvent.click(screen.getByRole('tab', { name: /甘特图/ }));

    const ganttContent = await screen.findByTestId('task-gantt-content');
    expect(await within(ganttContent).findByText('重复')).toBeInTheDocument();
    expect(screen.queryByText('Recurring')).not.toBeInTheDocument();
  });

  it('keeps the gantt table visible without an empty grid note when there are no dated tasks', async () => {
    (getDB as any).mockResolvedValueOnce({
      tasks: [
        {
          id: 'undated-task',
          title: 'Undated task',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: dayjs().toISOString(),
          updatedAt: dayjs().toISOString(),
        },
      ],
      taskOccurrences: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });

    render(<TaskManager />);

    await screen.findByText('Undated task');
    fireEvent.click(screen.getByRole('tab', { name: /甘特图/ }));

    expect(await screen.findByTestId('task-gantt-content')).toBeInTheDocument();
    expect(screen.getByTestId('task-gantt-grid-background')).toBeInTheDocument();
    expect(screen.getByTestId('task-gantt-header-label')).toBeInTheDocument();
    expect(screen.queryByTestId('task-gantt-empty-grid-note')).not.toBeInTheDocument();
    expect(screen.queryByText('当前范围暂无任务')).not.toBeInTheDocument();
    expect(screen.queryByText('暂无带日期的任务')).not.toBeInTheDocument();
    expect(screen.queryByText('No dated tasks')).not.toBeInTheDocument();
  });

  it('applies transient scrollbar behavior to calendar view container', async () => {
    render(<TaskManager />);

    await screen.findByText('Grid Task 1');
    fireEvent.click(screen.getByRole('tab', { name: /日历/ }));

    const scrollContainer = await screen.findByTestId('task-manager-calendar-scroll');
    expect(scrollContainer).toHaveClass('transient-scrollbars');
  });

  it('keeps kanban status columns in a responsive full-width grid without fixed narrow columns', async () => {
    render(<TaskManager />);

    await screen.findByText('Grid Task 1');
    fireEvent.click(screen.getByRole('tab', { name: /看板/ }));

    const todoColumn = await screen.findByTestId('task-kanban-column-todo');
    const style = todoColumn.getAttribute('style') || '';
    expect(todoColumn).toHaveClass('task-manager-kanban__column');
    expect(style).not.toContain('width: 320px');
  });

  it('supports dragging to resize the gantt left label column', async () => {
    render(<TaskManager />);

    await screen.findByText('Grid Task 1');
    fireEvent.click(screen.getByRole('tab', { name: /甘特图/ }));
    await screen.findByTestId('task-gantt-content');

    const header = screen.getByTestId('task-gantt-header-label');
    const handle = screen.getByTestId('task-gantt-label-resize-handle');
    const beforeStyle = header.getAttribute('style') || '';
    expect(beforeStyle).toContain('width: 200px');

    fireEvent.mouseDown(handle, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 280 });
    fireEvent.mouseUp(window);

    const afterStyle = header.getAttribute('style') || '';
    expect(afterStyle).toContain('width: 280px');
  });

  it('keeps the gantt view anchored on today when clicking 今天 while all tasks are outside the default window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 15, 10, 0, 0));

    (getDB as any).mockResolvedValueOnce({
      tasks: [
        {
          id: 'far-future-task',
          title: 'Far future task',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'range',
          startDate: '2026-08-20',
          endDate: '2026-08-25',
          createdAt: '2026-05-15T00:00:00.000Z',
          updatedAt: '2026-05-15T00:00:00.000Z',
        },
      ],
      taskOccurrences: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });

    render(<TaskManager />);

    await screen.findByText('Far future task');
    fireEvent.click(screen.getByRole('tab', { name: /甘特图/ }));

    const content = await screen.findByTestId('task-gantt-content');
    expect(content.getAttribute('data-range-start')).not.toBe('2026-05-14');

    const ganttSection = content.closest('.task-manager-gantt') as HTMLElement;
    fireEvent.click(within(ganttSection).getByRole('button', { name: '今天' }));
    expect(content).toHaveAttribute('data-range-start', '2026-05-14');
  });

  it('releases gantt label resize on lostpointercapture and ignores secondary pointers', async () => {
    render(<TaskManager />);

    await screen.findByText('Grid Task 1');
    fireEvent.click(screen.getByRole('tab', { name: /甘特图/ }));
    await screen.findByTestId('task-gantt-content');

    const header = screen.getByTestId('task-gantt-header-label');
    const handle = screen.getByTestId('task-gantt-label-resize-handle');

    fireEvent.pointerDown(handle, { clientX: 200, button: 0, pointerId: 1 });
    // 非当前 pointerId 的移动与抬起不得干扰或提前结束拖拽
    fireEvent.pointerMove(window, { clientX: 340, pointerId: 2 });
    expect(header.getAttribute('style') || '').toContain('width: 200px');

    fireEvent.pointerMove(window, { clientX: 260, pointerId: 1 });
    expect(header.getAttribute('style') || '').toContain('width: 260px');

    // 系统回收指针捕获时立即清理拖拽监听，后续移动不再改宽度
    handle.dispatchEvent(new Event('lostpointercapture'));
    fireEvent.pointerMove(window, { clientX: 320, pointerId: 1 });
    expect(header.getAttribute('style') || '').toContain('width: 260px');
  });
});
