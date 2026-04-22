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

  it('次日初始化时仅将明日计划中的明确列表项转换为今日待办', async () => {
    const RealDate = Date;
    const fixed = new RealDate(2026, 2, 19, 10, 0, 0);
    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return fixed;
        }
        return new RealDate(...args);
      }

      static now() {
        return fixed.getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;

    const db: any = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {
        '2026-03-18': {
          date: '2026-03-18',
          lifeLog: '',
          tomorrowPlan: [
            '明天先复盘今天',
            '- 清理收件箱',
            '1. 跑步 30 分钟',
            '- [ ] 阅读 20 页',
            '普通段落，不应转成任务',
          ].join('\n'),
        },
      },
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    try {
      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      await screen.findByTestId('daily-summary-tomorrow-header');

      await waitFor(() => {
        expect(db.tasks).toHaveLength(3);
      });

      expect(db.tasks.map((task: any) => task.title)).toEqual([
        '清理收件箱',
        '跑步 30 分钟',
        '阅读 20 页',
      ]);
      expect(db.tasks.every((task: any) => task.planDate === '2026-03-19')).toBe(true);
      expect(db.tasks.every((task: any) => task.isDailyPlan)).toBe(true);
    } finally {
      globalThis.Date = RealDate;
    }
  });

  it('可直接将明日计划草稿中的列表项生成到明日任务', async () => {
    const RealDate = Date;
    const fixed = new RealDate(2026, 2, 18, 10, 0, 0);

    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return fixed;
        }
        return new RealDate(...args);
      }

      static now() {
        return fixed.getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;

    const db: any = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {
        '2026-03-18': {
          date: '2026-03-18',
          lifeLog: '',
          tomorrowPlan: '',
        },
      },
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    try {
      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      const tomorrowPlanInput = await screen.findByTestId('daily-summary-tomorrow-plan-input');
      fireEvent.change(tomorrowPlanInput, {
        target: {
          value: ['先记个提醒', '- 清理收件箱', '1. 复盘本周', '普通段落'].join('\n'),
        },
      });

      fireEvent.click(await screen.findByRole('button', { name: '从草稿生成任务' }));

      await waitFor(() => {
        expect(db.tasks).toHaveLength(2);
      });

      expect(db.tasks.map((task: any) => task.title)).toEqual(['清理收件箱', '复盘本周']);
      expect(db.tasks.every((task: any) => task.planDate === '2026-03-19')).toBe(true);
      expect(await screen.findByText('清理收件箱')).toBeInTheDocument();
      expect(screen.getByText('复盘本周')).toBeInTheDocument();
    } finally {
      globalThis.Date = RealDate;
    }
  });

  it('次日初始化时会跳过昨天草稿里已提前生成过的同名任务', async () => {
    const RealDate = Date;
    const fixed = new RealDate(2026, 2, 19, 10, 0, 0);

    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return fixed;
        }
        return new RealDate(...args);
      }

      static now() {
        return fixed.getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;

    const db: any = {
      tasks: [
        {
          id: 'existing-task',
          title: '清理收件箱',
          status: 'todo',
          isDailyPlan: true,
          planDate: '2026-03-19',
          timeSpent: 0,
          createdAt: '2026-03-18T22:00:00.000Z',
          updatedAt: '2026-03-18T22:00:00.000Z',
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {
        '2026-03-18': {
          date: '2026-03-18',
          lifeLog: '',
          tomorrowPlan: [
            '- 清理收件箱',
            '1. 跑步 30 分钟',
            '- [ ] 阅读 20 页',
          ].join('\n'),
        },
      },
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    try {
      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      await screen.findByTestId('daily-summary-tomorrow-header');

      await waitFor(() => {
        expect(db.tasks).toHaveLength(3);
      });

      expect(db.tasks.map((task: any) => task.title)).toEqual([
        '清理收件箱',
        '跑步 30 分钟',
        '阅读 20 页',
      ]);
    } finally {
      globalThis.Date = RealDate;
    }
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
      const tomorrowCard = startPlanBtn.closest('.ant-card') as HTMLElement;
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
      const updatedTomorrowCard = updatedStartPlanBtn.closest('.ant-card') as HTMLElement;

      await waitFor(() => {
        expect(
          within(updatedTomorrowCard).getByText('\u6d4b\u8bd5\u4efb\u52a1'),
        ).toBeInTheDocument();
      });
    },
    60000,
  );
});
