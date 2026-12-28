import '@testing-library/jest-dom';
import type React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';

import DailySummary from './DailySummary';
import { DB_UPDATED_EVENT } from '../services/db';
import { buildHomeV1FixtureDb } from '../test/homeV1Fixture';

const upsertEntryMock = vi.fn();
const updateDbMock = vi.fn();
const getDbMock = vi.fn();
const setTaskCompletedMock = vi.fn<(...args: unknown[]) => Promise<{ changed: boolean }>>(async () => ({ changed: true }));
const capturedTomorrowModalProps: Array<Record<string, unknown>> = [];
const RealDate = Date;
let currentDb = buildHomeV1FixtureDb();

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: (...args: unknown[]) => getDbMock(...args),
  updateDB: (...args: unknown[]) => updateDbMock(...args),
}));

vi.mock('../commands/tasks', () => ({
  setTaskCompleted: (...args: unknown[]) => setTaskCompletedMock(...args),
}));

vi.mock('../components/TomorrowPlanningModal', () => ({
  default: (props: Record<string, unknown>) => {
    capturedTomorrowModalProps.push(props);
    return props.visible ? <div data-testid="tomorrow-planning-modal-mock" data-target-date={String(props.targetDate ?? '')} /> : null;
  },
}));

vi.mock('../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => ({
    readDir: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    search: vi.fn(),
    getRoot: vi.fn(),
    openRoot: vi.fn(),
    openPath: vi.fn(),
    reveal: vi.fn(),
    upsertEntry: upsertEntryMock,
  }),
}));

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => '你的汗水，是成功的阶梯。',
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    placeholder,
  }: {
    value: string;
    onChange: (value?: string) => void;
    placeholder?: string;
  }) => (
    <textarea
      aria-label="今日记录编辑器"
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

vi.mock('../components/DailySummaryExport', () => ({
  default: () => <div data-testid="daily-summary-export" />,
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

const today = () => dayjs().format('YYYY-MM-DD');
const yesterday = () => dayjs().subtract(1, 'day').format('YYYY-MM-DD');

const renderHome = () => render(
  <AntdApp>
    <DailySummary />
  </AntdApp>,
);

// 「今日记录编辑器」在所有稳定状态下恰好可访问 1 个（卡片内或弹层内二选一）。
// 弹层关闭动画期间卡片编辑器与弹层编辑器会短暂同时可访问，并发负载下动画计时
// 可能超过默认 1 秒，导致 findByRole 报「找到多个」或「找不到」。这里等到恰好
// 1 个再取，同时覆盖编辑器尚在准备（0 个）的瞬态；断言语义不变。
const getEditor = async () => {
  await waitFor(() => {
    expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' }).length).toBe(1);
  }, { timeout: 5000 });
  return screen.getByRole('textbox', { name: '今日记录编辑器' });
};

const openDatePicker = async () => {
  fireEvent.click(screen.getByTestId('home-summary-date-button'));
  await screen.findByTestId('home-summary-date-popover');
};

describe('DailySummary home v1 layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedTomorrowModalProps.length = 0;
    localStorage.clear();
    localStorage.setItem('sidebarCollapsed', 'false');

    const fixed = new RealDate(2026, 2, 18, 12, 0, 0);
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(fixed.getTime());
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }

      static now() {
        return fixed.getTime();
      }
    }
    globalThis.Date = MockDate as unknown as DateConstructor;
    currentDb = buildHomeV1FixtureDb();
    getDbMock.mockImplementation(async () => currentDb);

    upsertEntryMock.mockImplementation(async ({ date, lifeLog }: { date: string; lifeLog: string }) => {
      currentDb.journals[date] = {
        ...(currentDb.journals[date] ?? { date }),
        date,
        lifeLog,
        updatedAt: `${date}T13:00:00+08:00`,
      };
      return {
        success: true,
        journal: currentDb.journals[date],
        journals: currentDb.journals,
        filePath: '',
      };
    });
  });

  afterEach(() => {
    cleanup();
    globalThis.Date = RealDate;
  });

  it('renders the hero and all six cards', async () => {
    renderHome();
    await screen.findByTestId('home-summary-page');

    expect(screen.getByTestId('home-sleep-card')).toHaveAttribute('data-home-surface', 'section');
    expect(screen.getByTestId('home-goals-card')).toHaveAttribute('data-home-surface', 'section');
    expect(screen.getByTestId('home-diet-card')).toHaveAttribute('data-home-surface', 'section');
    expect(screen.getByTestId('home-habits-card')).toHaveAttribute('data-home-surface', 'section');
    expect(screen.getByTestId('home-focus-card')).toHaveAttribute('data-home-surface', 'section');
    expect(screen.getByTestId('home-journal-card')).toHaveAttribute('data-home-surface', 'surface');
    expect(screen.getByTestId('home-summary-page')).toHaveAttribute('data-column-count', '3');
    expect(screen.getByTestId('home-summary-metrics')).toHaveTextContent('专注时长');
    expect(screen.getByTestId('home-summary-metrics')).toHaveTextContent('完成计划');
  });

  it('edits the journal inline, debounces the save and keeps content across date switches', async () => {
    renderHome();
    await screen.findByTestId('home-summary-page');
    const editor = await getEditor();
    expect(editor).toHaveValue(currentDb.journals[today()].lifeLog);

    fireEvent.change(editor, { target: { value: '卡片里写的新内容' } });
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({ date: today(), lifeLog: '卡片里写的新内容' }));
    }, { timeout: 2500 });

    await openDatePicker();
    fireEvent.click(screen.getByTestId('home-summary-view-yesterday'));
    await waitFor(() => {
      expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent(
        dayjs().subtract(1, 'day').format('YYYY 年 M 月 D 日'),
      );
    });
    expect(await getEditor()).toHaveValue(currentDb.journals[yesterday()].lifeLog);

    await openDatePicker();
    fireEvent.click(screen.getByTestId('home-summary-view-today'));
    expect(await getEditor()).toHaveValue('卡片里写的新内容');
  });

  it('shares the journal state with the wide modal and keeps the card in sync after save', async () => {
    renderHome();
    await screen.findByTestId('home-summary-page');
    const editor = await getEditor();
    fireEvent.change(editor, { target: { value: '卡片内编辑的内容' } });

    fireEvent.click(screen.getByTestId('home-journal-expand'));
    const modalEditor = await getEditor();
    expect(modalEditor).toHaveValue('卡片内编辑的内容');
    expect(screen.getByTestId('home-journal-preview')).toBeInTheDocument();

    fireEvent.change(modalEditor, { target: { value: '宽弹窗里保存的最终内容' } });
    fireEvent.click(screen.getByTestId('home-journal-close'));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: today(),
        lifeLog: '宽弹窗里保存的最终内容',
      }));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('home-journal-preview')).not.toBeInTheDocument();
    });
    expect(await getEditor()).toHaveValue('宽弹窗里保存的最终内容');

    fireEvent.click(screen.getByTestId('home-journal-expand'));
    expect(await getEditor()).toHaveValue('宽弹窗里保存的最终内容');
  });

  it('keeps the saved journal when the page is re-entered', async () => {
    const first = renderHome();
    await screen.findByTestId('home-summary-page');
    const editor = await getEditor();
    fireEvent.change(editor, { target: { value: '重新进入仍然存在' } });
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalled();
    }, { timeout: 2500 });
    first.unmount();

    renderHome();
    await screen.findByTestId('home-summary-page');
    expect(await getEditor()).toHaveValue('重新进入仍然存在');
  });

  it('flushes pending debounced journal edits synchronously when switching dates', async () => {
    renderHome();
    await screen.findByTestId('home-summary-page');

    const editor = await getEditor();
    fireEvent.change(editor, { target: { value: '切日前的未落盘草稿' } });
    expect(upsertEntryMock).not.toHaveBeenCalled();

    // 防抖尚未到 400ms 即切换日期，应立即冲洗保存今天草稿
    await openDatePicker();
    fireEvent.click(screen.getByTestId('home-summary-view-yesterday'));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: today(),
        lifeLog: '切日前的未落盘草稿',
      }));
    });

    const yesterdayEditor = await getEditor();
    fireEvent.change(yesterdayEditor, { target: { value: '昨日的新草稿' } });

    await openDatePicker();
    fireEvent.click(screen.getByTestId('home-summary-view-today'));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: yesterday(),
        lifeLog: '昨日的新草稿',
      }));
    });
    expect(await getEditor()).toHaveValue('切日前的未落盘草稿');
  });

  it('discards stale fetch responses and protects pending drafts against stale DB snapshots', async () => {
    let resolveStaleFocusFetch: ((value: typeof currentDb) => void) | null = null;
    const staleDbSnapshot = {
      ...buildHomeV1FixtureDb(),
      journals: {
        ...buildHomeV1FixtureDb().journals,
        [today()]: {
          date: today(),
          lifeLog: '过期快照里的旧日记',
          updatedAt: `${today()}T08:00:00+08:00`,
        },
      },
    };

    getDbMock
      .mockResolvedValueOnce(currentDb)
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveStaleFocusFetch = resolve;
      }))
      .mockResolvedValue(currentDb);

    renderHome();
    await screen.findByTestId('home-summary-page');

    const editor = await getEditor();
    fireEvent.change(editor, { target: { value: '本地正在输入的最新草稿' } });

    // 触发一次较早的窗口聚焦拉取（稍后才返回过期快照）
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    // 外部派发一个旧版 journals 事件时，不得覆盖本地待保存草稿
    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'journals',
            value: staleDbSnapshot.journals,
          },
        }),
      );
    });
    expect(await getEditor()).toHaveValue('本地正在输入的最新草稿');

    // 再发起一次更新的快照拉取（如任务勾选），然后让早先的过期 fetch 晚返回
    const firstTaskCheck = screen.getByTestId(`home-task-check-${currentDb.tasks[0].id}`);
    fireEvent.click(firstTaskCheck);

    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalled();
    });

    await act(async () => {
      resolveStaleFocusFetch?.(staleDbSnapshot);
    });

    expect(await getEditor()).toHaveValue('本地正在输入的最新草稿');
  });

  it('refreshes habits card when DB_UPDATED_EVENT fires for habits or habitRecords', async () => {
    renderHome();
    await screen.findByTestId('home-summary-page');

    expect(screen.getByTestId('home-habits-card')).toHaveTextContent('早起');
    expect(screen.getByTestId('home-habits-card')).not.toHaveTextContent('冥想 10 分钟');

    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'habits',
            value: [
              ...currentDb.habits,
              {
                id: 'habit-new',
                title: '冥想 10 分钟',
                type: 'boolean',
                goal: 1,
                unit: '次',
                frequency: { type: 'daily' },
                archived: false,
                createdAt: `${today()}T07:00:00.000Z`,
              },
            ],
          },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('home-habits-card')).toHaveTextContent('冥想 10 分钟');
    });

    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'habitRecords',
            value: [
              ...currentDb.habitRecords,
              {
                id: 'hr-new',
                habitId: 'habit-new',
                date: today(),
                value: 1,
                completed: true,
                createdAt: `${today()}T12:00:00.000Z`,
                updatedAt: `${today()}T12:00:00.000Z`,
              },
            ],
          },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('home-habits-card')).toHaveTextContent('1/1 次');
    });
  });

  it('passes logical tomorrow targetDate to TomorrowPlanningModal during pre-dawn dayStartHour window', async () => {
    const preDawn = new RealDate(2026, 2, 18, 2, 0, 0);
    class PreDawnDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(preDawn.getTime());
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }
      static now() {
        return preDawn.getTime();
      }
    }
    globalThis.Date = PreDawnDate as unknown as DateConstructor;

    const base = buildHomeV1FixtureDb();
    currentDb = {
      ...base,
      settings: {
        ...base.settings!,
        schedule: {
          ...base.settings!.schedule,
          dayStartHour: 4,
        },
        dailySummary: {
          ...base.settings!.dailySummary!,
          sections: {
            ...base.settings!.dailySummary!.sections,
            tomorrowTasks: true,
          },
        },
      },
    };

    renderHome();
    await screen.findByTestId('home-summary-page');
    // 2026-03-18 02:00 且 dayStartHour=4 -> 逻辑今天是 2026-03-17
    expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent('2026 年 3 月 17 日');

    fireEvent.click(screen.getByTestId('home-goals-tomorrow-plan'));
    const modal = await screen.findByTestId('tomorrow-planning-modal-mock');
    expect(modal).toHaveAttribute('data-target-date', '2026-03-18');
  });

  it('keeps "{name}，..." greetings intact without slicing to bare @username and avoids duplicating custom name', async () => {
    const base = buildHomeV1FixtureDb();
    currentDb = {
      ...base,
      tasks: [
        ...base.tasks,
        ...Array.from({ length: 4 }, (_, idx) => ({
          id: `busy-${idx}`,
          title: `Busy task ${idx}`,
          status: 'todo' as const,
          isDailyPlan: true,
          planDate: today(),
          timeSpent: 0,
          createdAt: `${today()}T08:00:00+08:00`,
          updatedAt: `${today()}T08:00:00+08:00`,
        })),
      ],
      focusLogs: [],
      settings: {
        ...base.settings!,
        general: { ...base.settings!.general, username: 'AccountOwner' },
        companion: {
          ...base.settings!.companion,
          useCustomName: true,
          customName: '阿晴',
          nameUsage: 'always',
        },
      },
    };

    renderHome();
    const hero = await screen.findByTestId('home-summary-hero');
    const titleLine = hero.querySelector('.lm-home-hero__title-line');
    expect(titleLine?.textContent).toContain('@阿晴');
    expect(titleLine?.textContent).not.toContain('AccountOwner');
    expect(titleLine?.textContent?.trim()).not.toBe('@阿晴');
  });

  it('keeps HomeJournalModal open and preserves pending draft when flushJournalSave fails on close', async () => {
    renderHome();
    await screen.findByTestId('home-summary-page');

    fireEvent.click(screen.getByTestId('home-journal-expand'));
    const modalEditor = await getEditor();
    fireEvent.change(modalEditor, { target: { value: '需要重试的草稿' } });

    upsertEntryMock.mockRejectedValueOnce(new Error('disk write failed'));
    fireEvent.click(screen.getByTestId('home-journal-close'));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: today(),
        lifeLog: '需要重试的草稿',
      }));
    });

    // 保存失败时弹窗仍保持打开，用户可再次点击关闭重试
    expect(screen.getByTestId('home-journal-modal')).toBeInTheDocument();

    upsertEntryMock.mockResolvedValueOnce({
      success: true,
      journal: { date: today(), lifeLog: '需要重试的草稿', updatedAt: `${today()}T13:05:00+08:00` },
      journals: { ...currentDb.journals, [today()]: { date: today(), lifeLog: '需要重试的草稿' } },
      filePath: '',
    });
    fireEvent.click(screen.getByTestId('home-journal-close'));

    await waitFor(() => {
      expect(screen.queryByTestId('home-journal-preview')).not.toBeInTheDocument();
    });
    expect(await getEditor()).toHaveValue('需要重试的草稿');
  });

  it('keeps tomorrow plan reachable from Hero metric when tasks card is hidden', async () => {
    const base = buildHomeV1FixtureDb();
    currentDb = {
      ...base,
      settings: {
        ...base.settings!,
        dailySummary: {
          ...base.settings!.dailySummary!,
          sections: {
            ...base.settings!.dailySummary!.sections,
            tasks: false,
            tomorrowTasks: true,
          },
        },
      },
    };

    renderHome();
    await screen.findByTestId('home-summary-page');

    expect(screen.queryByTestId('home-goals-card')).not.toBeInTheDocument();
    const heroTomorrowBtn = screen.getByTestId('home-hero-tomorrow-plan');
    fireEvent.click(heroTomorrowBtn);
    expect(await screen.findByTestId('tomorrow-planning-modal-mock')).toBeInTheDocument();
  });

  it('increments over-goal count habits without silently capping down to goal', async () => {
    const base = buildHomeV1FixtureDb();
    currentDb = {
      ...base,
      habits: [
        {
          id: 'habit-count-over',
          title: '喝水打卡',
          type: 'count',
          goal: 3,
          unit: '杯',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: `${today()}T07:00:00.000Z`,
        },
      ],
      habitRecords: [
        {
          id: 'hr-over',
          habitId: 'habit-count-over',
          date: today(),
          value: 5,
          completed: true,
          createdAt: `${today()}T08:00:00.000Z`,
          updatedAt: `${today()}T08:00:00.000Z`,
        },
      ],
    };

    const dbUpdateSpy = vi.fn(async (key: string, value: unknown) => {
      (currentDb as unknown as Record<string, unknown>)[key] = value;
      return currentDb;
    });
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => currentDb),
      dbUpdate: dbUpdateSpy,
    };

    renderHome();
    await screen.findByTestId('home-habits-card');
    expect(screen.getByTestId('home-habits-card')).toHaveTextContent('5/3 杯');

    fireEvent.click(screen.getByTestId('home-habit-plus-habit-count-over'));
    await waitFor(() => {
      expect(screen.getByTestId('home-habits-card')).toHaveTextContent('6/3 杯');
    });
  });

  it('NOTES-10: flushes pending journal before dayStartHour rollover and pins opened date inside HomeJournalModal', async () => {
    let currentTime = new RealDate(2026, 2, 18, 3, 59, 30);
    class MutableClockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(currentTime.getTime());
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }
      static now() {
        return currentTime.getTime();
      }
    }
    globalThis.Date = MutableClockDate as unknown as DateConstructor;

    const base = buildHomeV1FixtureDb();
    currentDb = {
      ...base,
      journals: {
        '2026-03-17': {
          date: '2026-03-17',
          lifeLog: '旧内容',
          updatedAt: '2026-03-17T23:00:00+08:00',
        },
      },
      settings: {
        ...base.settings!,
        schedule: {
          ...base.settings!.schedule,
          dayStartHour: 4,
        },
      },
    };

    renderHome();
    await screen.findByTestId('home-summary-page');
    // 03:59 with dayStartHour=4 -> logical today is 2026-03-17
    expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent('2026 年 3 月 17 日');

    // Open HomeJournalModal on 2026-03-17 and type (within 400ms debounce, not saved yet)
    fireEvent.click(screen.getByTestId('home-journal-expand'));
    const modalEditor = await getEditor();
    expect(modalEditor).toHaveValue('旧内容');
    upsertEntryMock.mockClear();

    fireEvent.change(modalEditor, { target: { value: '凌晨四点前写下的前半段' } });
    expect(upsertEntryMock).not.toHaveBeenCalled();

    // Advance clock past dayStartHour=4 -> logical today becomes 2026-03-18, trigger rollover check via focus
    currentTime = new RealDate(2026, 2, 18, 4, 0, 5);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    // Pending draft for 2026-03-17 must be flushed immediately on rollover
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-17',
        lifeLog: '凌晨四点前写下的前半段',
      }));
    });

    // Background page rolls over to 2026-03-18, while the open modal stays pinned to 2026-03-17!
    await waitFor(() => {
      expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent('2026 年 3 月 18 日');
    });
    expect(screen.getByTestId('home-journal-modal')).toHaveTextContent('2026 年 3 月 17 日');
    expect(await getEditor()).toHaveValue('凌晨四点前写下的前半段');

    // Continuing to type in the open modal writes to 2026-03-17, NOT 2026-03-18
    upsertEntryMock.mockClear();
    fireEvent.change(await getEditor(), { target: { value: '凌晨四点前写下的前半段，跨点后继续写完' } });
    fireEvent.click(screen.getByTestId('home-journal-close'));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-17',
        lifeLog: '凌晨四点前写下的前半段，跨点后继续写完',
      }));
    });
    expect(
      upsertEntryMock.mock.calls.some(
        ([payload]) => payload?.date === '2026-03-18' && String(payload?.lifeLog ?? '').includes('跨点后继续写完'),
      ),
    ).toBe(false);
  });
});
