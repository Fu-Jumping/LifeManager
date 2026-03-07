import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import ProgressTaskItem from './ProgressTaskItem';

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('ProgressTaskItem', () => {
  beforeEach(() => {
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({ tasks: [], progressRecords: [] })),
      dbUpdate: vi.fn(async () => ({ tasks: [], progressRecords: [] })),
    };
  });

  it('时长型补录提供“修改累计/添加增量”两种模式', async () => {
    const task: any = {
      id: 'p1',
      title: 'Progress Time',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
    };

    render(<ProgressTaskItem task={task} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);

    fireEvent.click(screen.getByText('补录'));
    expect(await screen.findByText('修改累计')).toBeInTheDocument();
    expect(screen.getByText('添加增量')).toBeInTheDocument();
  });

  it('时长型任务未完成时进度环内显示百分比而非开始按钮', () => {
    const task: any = {
      id: 'p2',
      title: 'Progress Time 2',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
    };

    render(<ProgressTaskItem task={task} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);
    expect(screen.getByText('50%')).toBeInTheDocument();
  });
});
