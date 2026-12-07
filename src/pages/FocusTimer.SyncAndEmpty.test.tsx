import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import FocusTimer from './FocusTimer';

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

describe('FocusTimer 今日目标侧边栏同步与空态', () => {
  beforeEach(() => {
    localStorage.clear();

    const today = dayjs().format('YYYY-MM-DD');
    const db: any = {
      tasks: [
        {
          id: 't1',
          title: 'Task A',
          status: 'todo',
          startDate: today,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 't2',
          title: 'Deleted Task',
          status: 'todo',
          startDate: today,
          deletedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      settings: {},
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
    };
  });

  it('今日任务不展示已删除任务', async () => {
    render(<FocusTimer />);

    const goalCard = screen.getByTestId('focus-left-rail');
    await within(goalCard).findByText('Task A');
    expect(screen.queryByText('Deleted Task')).not.toBeInTheDocument();
  });

  it('空态不展示 antd 默认 No data', async () => {
    (window as any).__test_db__.tasks = [];
    render(<FocusTimer />);

    const goalCard = screen.getByTestId('focus-left-rail');
    await within(goalCard).findByText('今天没有待办任务，输入框回车即可新增。');
    const noDataDescriptions = within(goalCard)
      .queryAllByText('No data')
      .filter(el => el.classList.contains('ant-empty-description'));
    expect(noDataDescriptions.length).toBe(0);

    const habitTab = within(goalCard).getByRole('button', { name: '习惯打卡' });
    act(() => {
      fireEvent.click(habitTab);
    });

    await within(goalCard).findByText('今天没有打卡习惯。');
    const noDataDescriptionsAfterTab = within(goalCard)
      .queryAllByText('No data')
      .filter(el => el.classList.contains('ant-empty-description'));
    expect(noDataDescriptionsAfterTab.length).toBe(0);
  });

  it('新建习惯后侧边栏立即同步显示', async () => {
    (window as any).__test_db__.habits = [];
    render(<FocusTimer />);

    const goalCard = screen.getByTestId('focus-left-rail');
    const habitTab = await within(goalCard).findByRole('button', { name: '习惯打卡' });
    act(() => {
      fireEvent.click(habitTab);
    });

    await within(goalCard).findByText('今天没有打卡习惯。');

    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
        detail: {
          key: 'habits',
          value: [{
            id: 'h1',
            title: '跑步',
            type: 'boolean',
            goal: 1,
            unit: '次',
            color: '#1677ff',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: new Date().toISOString(),
          }],
        },
      }));
    });

    expect(await within(goalCard).findByText('跑步')).toBeInTheDocument();
  });

  it('今日习惯列表不显示已 tombstone 的习惯', async () => {
    (window as any).__test_db__.habits = [
      {
        id: 'h1',
        title: 'Active Habit',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'h2',
        title: 'Deleted Habit',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: new Date().toISOString(),
        deletedAt: new Date().toISOString(),
      },
    ];

    render(<FocusTimer />);

    const goalCard = screen.getByTestId('focus-left-rail');
    const habitTab = await within(goalCard).findByRole('button', { name: '习惯打卡' });
    act(() => {
      fireEvent.click(habitTab);
    });

    expect(await within(goalCard).findByText('Active Habit')).toBeInTheDocument();
    expect(screen.queryByText('Deleted Habit')).not.toBeInTheDocument();
  });

  it('勾选完成基于最新 DB，避免已删任务被写回', async () => {
    render(<FocusTimer />);

    const goalCard = screen.getByTestId('focus-left-rail');
    await within(goalCard).findByText('Task A');
    (window as any).__test_db__.tasks = [];

    const title = within(goalCard).getByText('Task A');
    const targetRow = title.closest('.focus-target-flat-row') as HTMLElement;
    expect(targetRow).toBeTruthy();

    act(() => {
      fireEvent.click(within(targetRow).getByRole('checkbox', { name: '完成任务' }));
    });

    await waitFor(() => {
      expect(within(goalCard).queryByText('Task A')).not.toBeInTheDocument();
    });

    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
  });
});
