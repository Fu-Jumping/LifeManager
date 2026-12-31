import { render, screen, fireEvent, within, act, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import HabitTracker from './HabitTracker';
import { ProjectCompanionToastContext } from './ProjectCompanion/pcToastContext';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';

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

describe('HabitTracker 跨界面同步与核心逻辑修复', () => {
  let focusSubscriber: ((snapshot: any) => void) | null = null;
  let dbSubscriber: ((payload: { key: any; value: any }) => void) | null = null;

  beforeEach(() => {
    invalidateRawDbSnapshot();
    focusSubscriber = null;
    dbSubscriber = null;
    localStorage.removeItem('focus_active');

    const db: any = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      settings: {
        schedule: {
          dayStartHour: 0,
        },
      },
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
      dbSubscribeUpdated: vi.fn((cb: (payload: { key: any; value: any }) => void) => {
        dbSubscriber = cb;
        return () => {
          if (dbSubscriber === cb) dbSubscriber = null;
        };
      }),
      focusSessionGetSnapshot: vi.fn(async () => ({ status: 'idle' })),
      focusSessionSubscribe: vi.fn((cb: (snapshot: any) => void) => {
        focusSubscriber = cb;
        return () => {
          if (focusSubscriber === cb) focusSubscriber = null;
        };
      }),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('接收 habits 更新事件后界面立即展示', async () => {
    render(<HabitTracker />);

    const manageTab = await screen.findByRole('tab', { name: /习惯管理/ });
    act(() => {
      fireEvent.click(manageTab);
    });

    expect(screen.queryByText('跑步')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
        detail: {
          key: 'habits',
          value: [{
            id: 'h1',
            title: '跑步',
            type: 'time',
            goal: 30,
            unit: '分钟',
            color: '#1677ff',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: new Date().toISOString(),
          }],
        },
      }));
    });

    const managePanel = screen.getByRole('tabpanel', { name: '习惯管理' }) as HTMLElement;
    expect(managePanel).toBeTruthy();
    expect(await within(managePanel).findByText('跑步')).toBeInTheDocument();
  });

  it('HAB-02: calculateStreak 在今天到期未完成时从昨天回溯，跳过非排期休息日且对无排期习惯有限终止', async () => {
    vi.useFakeTimers();
    // 2026-12-18 为周五 (day=5)
    vi.setSystemTime(new Date(2026, 11, 18, 10, 0, 0));

    (window as any).__test_db__.habits = [
      {
        id: 'h-weekly',
        title: '周一三五训练',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'weekly', days: [1, 3, 5] },
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'h-empty-days',
        title: '无排期习惯',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'weekly', days: [] },
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    (window as any).__test_db__.habitRecords = [
      // 周五(12-18)未打卡，周三(12-16)/周一(12-14)/上周五(12-11)已打卡，周二/周四/周末均为休息日
      { id: 'r1', habitId: 'h-weekly', date: '2026-12-16', value: 1, completed: true },
      { id: 'r2', habitId: 'h-weekly', date: '2026-12-14', value: 1, completed: true },
      { id: 'r3', habitId: 'h-weekly', date: '2026-12-11', value: 1, completed: true },
    ];

    render(<HabitTracker />);
    await act(async () => {
      await Promise.resolve();
    });

    const card = screen.getByTestId('habit-scene-card-h-weekly');
    expect(card).toHaveTextContent('连续 3 天');
  });

  it('HAB-04: custom 间隔按自然日差值计算，且早于创建日返回 false', async () => {
    vi.useFakeTimers();
    // 创建于 2026-12-15 23:30，当前为 2026-12-16 08:00（不足 24 小时但跨了 1 个自然日，间隔 2 天不应到期）
    vi.setSystemTime(new Date(2026, 11, 16, 8, 0, 0));

    (window as any).__test_db__.habits = [
      {
        id: 'h-custom',
        title: '隔天拉伸',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'custom', interval: 2 },
        archived: false,
        createdAt: new Date(2026, 11, 15, 23, 30, 0).toISOString(),
      },
    ];

    render(<HabitTracker />);
    await act(async () => {
      await Promise.resolve();
    });

    // 12-16 (diff = 1) 不到期，清单中不显示
    expect(screen.queryByTestId('habit-scene-card-h-custom')).not.toBeInTheDocument();

    // 切到 12-15 (diff = 0) 到期
    const prevDotButton = screen.getByRole('button', { name: '12月15日' });
    fireEvent.click(prevDotButton);
    expect(screen.getByTestId('habit-scene-card-h-custom')).toBeInTheDocument();

    // 切到 12-14 (diff = -1，早于创建日) 不到期
    fireEvent.click(screen.getByRole('button', { name: '12月14日' }));
    expect(screen.queryByTestId('habit-scene-card-h-custom')).not.toBeInTheDocument();
  });

  it('HAB-05: 防止同一习惯同日连点重复提交，保存失败时弹错并释放锁', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 17, 10, 0, 0));

    (window as any).__test_db__.habits = [
      {
        id: 'h-lock',
        title: '俯卧撑',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    let rejectFirstSave: ((err: Error) => void) | null = null;
    let resolveSecondSave: ((val: any) => void) | null = null;
    let callCount = 0;

    (window as any).electronAPI.dbUpdate = vi.fn((key: string, value: any) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((_, reject) => {
          rejectFirstSave = reject;
        });
      }
      (window as any).__test_db__[key] = value;
      return new Promise((resolve) => {
        resolveSecondSave = () => resolve((window as any).__test_db__);
      });
    });

    render(
      <AntdApp>
        <HabitTracker />
      </AntdApp>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const checkBtn = screen.getByRole('button', { name: /完成俯卧撑打卡/ });
    // 连续点击两次，在途锁应拦截第二次请求
    fireEvent.click(checkBtn);
    fireEvent.click(checkBtn);

    await act(async () => {
      await Promise.resolve();
    });
    expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledTimes(1);
    expect(checkBtn).toBeDisabled();

    // 第一次保存失败后释放锁并弹出错误提示
    await act(async () => {
      rejectFirstSave?.(new Error('sqlite busy'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('打卡保存失败，请重试')).toBeInTheDocument();
    expect(checkBtn).not.toBeDisabled();

    // 解锁后可以再次提交并完成
    fireEvent.click(checkBtn);
    await act(async () => {
      await Promise.resolve();
    });
    expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveSecondSave?.((window as any).__test_db__);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: /取消俯卧撑打卡/ })).toBeInTheDocument();
  });

  it('HAB-06 & dayStartHour: 实时订阅专注态与主进程 DB 变更，初始选中日与打卡日遵循 dayStartHour', async () => {
    vi.useFakeTimers();
    // 凌晨 02:30，dayStartHour = 4 => 逻辑今天应为 2026-12-16
    vi.setSystemTime(new Date(2026, 11, 17, 2, 30, 0));

    (window as any).__test_db__.settings = { schedule: { dayStartHour: 4 } };
    (window as any).__test_db__.habits = [
      {
        id: 'h-focus',
        title: '深度阅读',
        type: 'time',
        goal: 25,
        unit: '分钟',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    // 故意把 localStorage.focus_active 置为 '1'，而真实快照为 idle，验证不再依赖 localStorage
    localStorage.setItem('focus_active', '1');
    (window as any).electronAPI.focusSessionGetSnapshot = vi.fn(async () => ({ status: 'idle' }));

    render(<HabitTracker />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // 初始日期应落到逻辑今天 2026年12月16日
    const dateInput = screen.getByLabelText('选择日期') as HTMLInputElement;
    expect(dateInput.value).toBe('2026年12月16日');

    const focusBtn = screen.getByRole('button', { name: '开始深度阅读专注' });
    expect(focusBtn).not.toBeDisabled();

    // 专注快照变为 running / paused 时实时禁用，变为 completed/idle 时恢复
    act(() => {
      focusSubscriber?.({ status: 'running' });
    });
    expect(focusBtn).toBeDisabled();

    act(() => {
      focusSubscriber?.({ status: 'paused' });
    });
    expect(focusBtn).toBeDisabled();

    act(() => {
      focusSubscriber?.({ status: 'completed' });
    });
    expect(focusBtn).not.toBeDisabled();

    // AUD-220: readRawDbSnapshot() 按需绑定 dbSubscribeUpdated，组件自身不额外重复挂载监听
    expect((window as any).electronAPI.dbSubscribeUpdated).toHaveBeenCalledTimes(1);

    // 监听 DB_UPDATED_EVENT 更新 habitRecords 后界面立即反映已完成
    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
        detail: {
          key: 'habitRecords',
          value: [
            {
              id: 'rec-logical',
              habitId: 'h-focus',
              date: '2026-12-16',
              value: 25,
              completed: true,
            },
          ],
        },
      }));
    });
    expect(screen.getByRole('button', { name: /取消深度阅读打卡/ })).toBeInTheDocument();
  });

  it('HAB-03 & PC-14: 点击「今天」后保持自动跟进逻辑日期；手动锁定旧日期后若因跨界成为未来日期仍拦截打卡', async () => {
    vi.useFakeTimers();
    // 场景 1（PC-14）：开始时 dayStartHour=0，点击「今天」后切换 dayStartHour=4，应自动同步到新的逻辑今天 2026-12-16
    vi.setSystemTime(new Date(2026, 11, 17, 2, 30, 0));

    (window as any).__test_db__.habits = [
      {
        id: 'h-future',
        title: '早睡',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    render(
      <AntdApp>
        <HabitTracker />
      </AntdApp>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    // 先切到过去日期 12-15，再点「今天」回到 12-17：应恢复自动跟进
    fireEvent.click(screen.getByRole('button', { name: '12月15日' }));
    expect((screen.getByLabelText('选择日期') as HTMLInputElement).value).toBe('2026年12月15日');
    fireEvent.click(screen.getByRole('button', { name: /今天/ }));
    expect((screen.getByLabelText('选择日期') as HTMLInputElement).value).toBe('2026年12月17日');

    // 设置变更为 dayStartHour=4：因已点回「今天」，自动跟进至新逻辑今天 2026-12-16
    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
        detail: {
          key: 'settings',
          value: { schedule: { dayStartHour: 4 } },
        },
      }));
    });
    expect((screen.getByLabelText('选择日期') as HTMLInputElement).value).toBe('2026年12月16日');

    // 场景 2（HAB-03）：先处于 12-17 10:00 手动选中昨日 12-16（锁定非今天），若时钟与 dayStartHour 边界使 12-16 变为未来日期，按钮禁用并拦截写库
    act(() => {
      vi.setSystemTime(new Date(2026, 11, 17, 10, 0, 0));
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
        detail: {
          key: 'settings',
          value: { schedule: { dayStartHour: 0 } },
        },
      }));
    });
    fireEvent.click(screen.getByRole('button', { name: '12月16日' }));
    expect((screen.getByLabelText('选择日期') as HTMLInputElement).value).toBe('2026年12月16日');

    act(() => {
      vi.setSystemTime(new Date(2026, 11, 16, 2, 30, 0));
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
        detail: {
          key: 'settings',
          value: { schedule: { dayStartHour: 4 } },
        },
      }));
    });

    const btn = screen.getByRole('button', { name: /完成早睡打卡（未到打卡日期）/ });
    expect(btn).toBeDisabled();
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
  });

  it('stats modal browses months independently without mutating main selectedDate', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 17, 10, 0, 0));

    (window as any).__test_db__.habits = [
      {
        id: 'h-stats',
        title: '统计测试习惯',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        color: '#2a8851',
        archived: false,
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ];

    render(
      <AntdApp>
        <HabitTracker />
      </AntdApp>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const mainDateInput = screen.getByLabelText('选择日期') as HTMLInputElement;
    expect(mainDateInput.value).toBe('2026年12月17日');

    fireEvent.click(screen.getByRole('button', { name: '统计测试习惯统计' }));
    const statsModal = screen.getByTestId('habit-stats-modal');
    expect(statsModal).toBeInTheDocument();
    expect(within(statsModal).getByText('2026年12月')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '统计上个月' }));
    expect(within(statsModal).getByText('2026年11月')).toBeInTheDocument();
    // 主界面选中日期保持 2026年12月17日不变
    expect(mainDateInput.value).toBe('2026年12月17日');
  });

  it('HLTH-15, HLTH-17 & HLTH-18: supports startOfWeek=0 in stats calendar, D-04 monthly clamping, and active rollover', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 3, 30, 23, 55, 0)); // 2026-04-30 (小月月末)

    (window as any).__test_db__.settings = {
      schedule: { dayStartHour: 0, startOfWeek: 0 },
    };
    (window as any).__test_db__.habits = [
      {
        id: 'h-month-end',
        title: '月末复盘',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'monthly', days: [31] },
        archived: false,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const { rerender } = render(
      <AntdApp>
        <HabitTracker active />
      </AntdApp>,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // D-04：每月 31 日习惯在 4 月 30 日应自动吸附到期
    expect(screen.getByTestId('habit-scene-card-h-month-end')).toBeInTheDocument();

    // startOfWeek=0：主月历与统计弹窗月历均从周日开头
    const mainHeaders = Array.from(document.querySelectorAll('.pc-habit-cal-weekday')).map((el) => el.textContent);
    expect(mainHeaders).toEqual(['日', '一', '二', '三', '四', '五', '六']);

    fireEvent.click(screen.getByRole('button', { name: '月末复盘统计' }));
    const statsModal = screen.getByTestId('habit-stats-modal');
    const statsHeaders = Array.from(statsModal.querySelectorAll('thead th')).map((el) => el.textContent?.trim());
    expect(statsHeaders[0]).toBe('日');

    // HLTH-18：保活失活期间跨零点，切回 active=true 自动跟进到 2026年5月1日
    rerender(
      <AntdApp>
        <HabitTracker active={false} />
      </AntdApp>,
    );
    act(() => {
      vi.setSystemTime(new Date(2026, 4, 1, 0, 5, 0));
    });
    rerender(
      <AntdApp>
        <HabitTracker active />
      </AntdApp>,
    );

    const dateInput = screen.getByLabelText('选择日期') as HTMLInputElement;
    expect(dateInput.value).toBe('2026年5月1日');
  });

  it('PC-3 & PC-14: stats modal month buttons use DSGhostButton (styled outside .pc-shell) and clicking 今天 keeps auto day rollover working', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 3, 30, 23, 55, 0));

    (window as any).__test_db__.habits = [
      {
        id: 'h-rollover',
        title: '晚间拉伸',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-04-01T00:00:00.000Z',
      },
    ];

    const { rerender } = render(
      <AntdApp>
        <HabitTracker active />
      </AntdApp>,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // PC-3: 习惯统计弹窗挂载在 PaperModal portal 下（不在 .pc-shell 内），翻月按钮使用 DSGhostButton 而非裸 .pc-icon-btn
    fireEvent.click(screen.getByRole('button', { name: '晚间拉伸统计' }));
    const statsModal = screen.getByTestId('habit-stats-modal');
    const prevMonthBtn = within(statsModal).getByRole('button', { name: '统计上个月' });
    const nextMonthBtn = within(statsModal).getByRole('button', { name: '统计下个月' });
    expect(prevMonthBtn).toHaveClass('lm-ds-ghost-btn');
    expect(nextMonthBtn).toHaveClass('lm-ds-ghost-btn');
    expect(prevMonthBtn).not.toHaveClass('pc-icon-btn');
    expect(nextMonthBtn).not.toHaveClass('pc-icon-btn');
    fireEvent.click(within(statsModal).getByRole('button', { name: '关闭习惯统计' }));

    // PC-14: 先选昨天 4月29日，再点「今天」回到 4月30日，跨零点切回 active 时应自动滚到 5月1日
    fireEvent.click(screen.getByRole('button', { name: '4月29日' }));
    expect((screen.getByLabelText('选择日期') as HTMLInputElement).value).toBe('2026年4月29日');
    fireEvent.click(screen.getByRole('button', { name: /今天/ }));
    expect((screen.getByLabelText('选择日期') as HTMLInputElement).value).toBe('2026年4月30日');

    rerender(
      <AntdApp>
        <HabitTracker active={false} />
      </AntdApp>,
    );
    act(() => {
      vi.setSystemTime(new Date(2026, 4, 1, 0, 5, 0));
    });
    rerender(
      <AntdApp>
        <HabitTracker active />
      </AntdApp>,
    );

    expect((screen.getByLabelText('选择日期') as HTMLInputElement).value).toBe('2026年5月1日');
  });

  it('LM-075: excludes days before habit createdAt from weekly completion rate unless recorded', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 8, 12, 0, 0));

    (window as any).__test_db__.habits = [
      {
        id: 'h-midweek',
        title: '周中新建习惯',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-05-06T08:00:00.000Z',
        updatedAt: '2026-05-06T08:00:00.000Z',
      },
    ];
    (window as any).__test_db__.habitRecords = [
      {
        id: 'r-0506',
        habitId: 'h-midweek',
        date: '2026-05-06',
        value: 1,
        completed: true,
        createdAt: '2026-05-06T09:00:00.000Z',
        updatedAt: '2026-05-06T09:00:00.000Z',
      },
      {
        id: 'r-0507',
        habitId: 'h-midweek',
        date: '2026-05-07',
        value: 1,
        completed: true,
        createdAt: '2026-05-07T09:00:00.000Z',
        updatedAt: '2026-05-07T09:00:00.000Z',
      },
      {
        id: 'r-0508',
        habitId: 'h-midweek',
        date: '2026-05-08',
        value: 1,
        completed: true,
        createdAt: '2026-05-08T09:00:00.000Z',
        updatedAt: '2026-05-08T09:00:00.000Z',
      },
    ];

    render(
      <AntdApp>
        <HabitTracker active />
      </AntdApp>,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // 本周为 5/4–5/10（7 天），但习惯 5/6 才创建 -> 分母应为 5 天（5/6–5/10）而非 7 天，即 3 / 5（60%）
    expect(screen.getAllByText(/3 \/ 5/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/60/).length).toBeGreaterThan(0);
  });

  it('uses persisted record.completed for check-in toast so unchecking a legacy goal=0 habit does not toast completed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 8, 12, 0, 0));

    (window as any).__test_db__.habits = [
      {
        id: 'h-zero-goal',
        title: '历史零目标习惯',
        type: 'boolean',
        goal: 0,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-05-01T08:00:00.000Z',
        updatedAt: '2026-05-01T08:00:00.000Z',
      },
    ];
    (window as any).__test_db__.habitRecords = [
      {
        id: 'rec-zero-goal',
        habitId: 'h-zero-goal',
        date: '2026-05-08',
        value: 1,
        completed: true,
        createdAt: '2026-05-08T08:00:00.000Z',
        updatedAt: '2026-05-08T08:00:00.000Z',
      },
    ];

    const toastSpy = vi.fn();
    render(
      <AntdApp>
        <ProjectCompanionToastContext.Provider value={toastSpy}>
          <HabitTracker active />
        </ProjectCompanionToastContext.Provider>
      </AntdApp>,
    );

    const cancelBtn = await screen.findByRole('button', { name: /取消历史零目标习惯打卡/ });
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith('已取消「历史零目标习惯」打卡');
    });
    expect(toastSpy).not.toHaveBeenCalledWith('已完成「历史零目标习惯」打卡');

    // Re-checking in an unchecked legacy goal=0 habit must write effective goal 1 instead of 0
    const checkInBtn = await screen.findByRole('button', { name: /完成历史零目标习惯打卡/ });
    fireEvent.click(checkInBtn);
    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith('已完成「历史零目标习惯」打卡');
    });
    expect((window as any).__test_db__.habitRecords[0].value).toBe(1);
    expect((window as any).__test_db__.habitRecords[0].completed).toBe(true);
  });
});
