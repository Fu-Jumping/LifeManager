import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import TaskInfoModal from './TaskInfoModal';

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('TaskInfoModal', () => {
  beforeEach(() => {
    const today = dayjs().format('YYYY-MM-DD');
    const db: any = {
      tasks: [
        {
          id: 't1',
          title: 'Task A',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          startDate: today,
          planDate: today,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {}
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      })
    };
  });

  it('仅当任务日期为今天时显示“推迟到明天”按钮', () => {
    const today = dayjs().format('YYYY-MM-DD');
    const task = (window as any).__test_db__.tasks[0];

    render(
      <TaskInfoModal
        open
        task={task}
        todayDate={today}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />
    );

    expect(screen.getByText('推迟到明天')).toBeInTheDocument();
  });

  it('点击“推迟到明天”会更新任务日期为明天', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const tomorrow = dayjs(today).add(1, 'day').format('YYYY-MM-DD');
    const task = (window as any).__test_db__.tasks[0];

    render(
      <TaskInfoModal
        open
        task={task}
        todayDate={today}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText('推迟到明天'));

    await waitFor(() => {
      expect((window as any).electronAPI.dbUpdate).toHaveBeenCalled();
    });

    const calls = (window as any).electronAPI.dbUpdate.mock.calls;
    const lastCall = calls[calls.length - 1];
    expect(lastCall[0]).toBe('tasks');
    const updated = lastCall[1].find((t: any) => t.id === 't1');
    expect(updated.startDate).toBe(tomorrow);
    expect(updated.planDate).toBe(tomorrow);
  });
});

