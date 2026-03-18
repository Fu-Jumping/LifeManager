import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import DailySummary from './DailySummary';

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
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

describe('DailySummary 明日计划同步', () => {
  beforeEach(() => {
    const db: any = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };
  });

  it('新增明日任务后主界面无需切换即可更新', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const startPlanBtn = await screen.findByRole('button', { name: /开始计划/ }, { timeout: 20000 });
    const tomorrowCard = startPlanBtn.closest('.ant-card') as HTMLElement;
    expect(tomorrowCard).toBeTruthy();
    expect(within(tomorrowCard).getByText('暂无明日计划')).toBeInTheDocument();

    fireEvent.click(startPlanBtn);

    const planningDialog = await screen.findByRole('dialog');
    const planningScope = within(planningDialog);

    fireEvent.click(planningScope.getByRole('button', { name: /添加新任务/ }));

    const titleInput = await screen.findByPlaceholderText('请输入任务名称');
    fireEvent.change(titleInput, { target: { value: '测试任务' } });

    const addTaskDialog = titleInput.closest('[role="dialog"]') as HTMLElement;
    const okButton = within(addTaskDialog).getByRole('button', { name: /确 定|OK|确定/i });
    fireEvent.click(okButton);

    await waitFor(() => {
      expect(within(tomorrowCard).queryByText('暂无明日计划')).not.toBeInTheDocument();
    });

    fireEvent.click(planningScope.getByRole('button', { name: /完成计划/ }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const updatedStartPlanBtn = screen.getByRole('button', { name: /开始计划/ });
    const updatedTomorrowCard = updatedStartPlanBtn.closest('.ant-card') as HTMLElement;

    await waitFor(() => {
      expect(within(updatedTomorrowCard).getByText('测试任务')).toBeInTheDocument();
    });
  }, 60000);
});

