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

  it('不再渲染明日计划文本草稿输入和从草稿生成任务入口', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    await screen.findByTestId('daily-summary-tomorrow-header');

    expect(screen.queryByTestId('daily-summary-tomorrow-plan-input')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '从草稿生成任务' })).not.toBeInTheDocument();
  });

  it('移除 AI 规划明天入口并保留开始计划入口', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    await screen.findByTestId('daily-summary-tomorrow-header');

    expect(screen.queryByTestId('daily-summary-tomorrow-ai-planning')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /开始计划/ })).toBeInTheDocument();
  });

  it(
    '新增明日任务后主界面无需切换即可更新',
    async () => {
      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      const startPlanBtn = await screen.findByRole(
        'button',
        { name: /\u5f00\u59cb\u8ba1\u5212/ },
        { timeout: 20000 },
      );
      const tomorrowCard = screen.getByTestId('daily-summary-tomorrow-panel');
      expect(tomorrowCard).toBeTruthy();
      expect(
        within(tomorrowCard).getByText('\u6682\u65e0\u660e\u65e5\u8ba1\u5212'),
      ).toBeInTheDocument();

      fireEvent.click(startPlanBtn);

      const planningDialog = await screen.findByRole('dialog', undefined, {
        timeout: 5000,
      });
      const planningScope = within(planningDialog);

      fireEvent.click(
        planningScope.getByRole('button', { name: /\u6dfb\u52a0\u65b0\u4efb\u52a1/ }),
      );

      const titleInput = await screen.findByPlaceholderText(
        '\u8bf7\u8f93\u5165\u4efb\u52a1\u540d\u79f0',
        undefined,
        { timeout: 5000 },
      );
      fireEvent.change(titleInput, { target: { value: '\u6d4b\u8bd5\u4efb\u52a1' } });

      const addTaskDialog = titleInput.closest('[role="dialog"]') as HTMLElement;
      const okButton = within(addTaskDialog).getByRole('button', {
        name: /\u786e\u5b9a|ok/i,
      });
      fireEvent.click(okButton);

      await waitFor(() => {
        expect(
          within(tomorrowCard).queryByText('\u6682\u65e0\u660e\u65e5\u8ba1\u5212'),
        ).not.toBeInTheDocument();
      });

      fireEvent.click(
        planningScope.getByRole('button', { name: /\u5b8c\u6210\u8ba1\u5212/ }),
      );

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      const updatedStartPlanBtn = await screen.findByRole('button', {
        name: /\u5f00\u59cb\u8ba1\u5212/,
      }, {
        timeout: 20000,
      });
      expect(updatedStartPlanBtn).toBeInTheDocument();
      const updatedTomorrowCard = screen.getByTestId('daily-summary-tomorrow-panel');

      await waitFor(() => {
        expect(
          within(updatedTomorrowCard).getByText('\u6d4b\u8bd5\u4efb\u52a1'),
        ).toBeInTheDocument();
      });
    },
    60000,
  );
});
