import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Countdown, DBData, Habit, HabitRecord } from './types';
import { MAX_SAFE_PROGRESS_VALUE } from './utils/progressTime';

// 锚定测试基准时间（GUARDRAILS §2.9）
const ANCHOR_DATE = '2026-12-26';
const ANCHOR_NOW_ISO = '2026-12-26T10:00:00.000Z';

const mockGetDB = vi.fn();
const mockUpsertHabitRecord = vi.fn();
const mockSaveHabit = vi.fn();
const mockArchiveHabit = vi.fn();

vi.mock('./services/db', async () => {
  const actual = await vi.importActual<typeof import('./services/db')>('./services/db');
  return {
    ...actual,
    getDB: (...args: unknown[]) => mockGetDB(...args),
  };
});

vi.mock('./commands/habits', async () => {
  const actual = await vi.importActual<typeof import('./commands/habits')>('./commands/habits');
  return {
    ...actual,
    upsertHabitRecord: (...args: unknown[]) => mockUpsertHabitRecord(...args),
    saveHabit: (...args: unknown[]) => mockSaveHabit(...args),
    archiveHabit: (...args: unknown[]) => mockArchiveHabit(...args),
  };
});

import { createHabitCommands } from './commands/habits';
import { createCountdownCommands } from './commands/countdowns';
import { DB_UPDATED_EVENT } from './services/db';
import HabitTracker from './pages/HabitTracker';
import HabitTrackerScene from './pages/HabitTracker/HabitTrackerScene';

const createHabitMemoryRepo = (initial: { habits: Habit[]; records: HabitRecord[] }) => {
  let habits = structuredClone(initial.habits);
  let records = structuredClone(initial.records);
  return {
    readHabits: vi.fn(async () => structuredClone(habits)),
    readHabitsRaw: vi.fn(async () => structuredClone(habits)),
    writeHabits: vi.fn(async (next: Habit[]) => {
      habits = structuredClone(next);
      return habits;
    }),
    readHabitRecords: vi.fn(async () => structuredClone(records)),
    readHabitRecordsRaw: vi.fn(async () => structuredClone(records)),
    writeHabitRecords: vi.fn(async (next: HabitRecord[]) => {
      records = structuredClone(next);
      return records;
    }),
    getSnapshot: () => ({ habits, records }),
  };
};

describe('Wave 2 Batch 2D - Habits & Countdowns Integrity', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date(ANCHOR_NOW_ISO),
      shouldAdvanceTime: true,
    });
    mockGetDB.mockReset();
    mockUpsertHabitRecord.mockReset();
    mockSaveHabit.mockReset();
    mockArchiveHabit.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('AUD-082: HabitTracker request sequencing, goal-change record sync & MAX_SAFE_PROGRESS_VALUE caps', () => {
    it('ignores stale fetchData resolving after handleCheckIn, handleSaveHabit, and handleDeleteHabit, and syncs result.records on goal edit', async () => {
      const habit: Habit = {
        id: 'h-seq',
        title: '每日阅读',
        type: 'count',
        goal: 10,
        unit: '页',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        deletedAt: null,
      };
      const initialRecord: HabitRecord = {
        id: 'hr-seq',
        habitId: 'h-seq',
        date: ANCHOR_DATE,
        value: 5,
        completed: false,
        createdAt: '2026-12-26T08:00:00.000Z',
        deletedAt: null,
      };

      const initialDb: DBData = {
        tasks: [],
        habits: [habit],
        habitRecords: [initialRecord],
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
      };

      let resolveSlowFetch!: (db: DBData) => void;
      mockGetDB
        .mockResolvedValueOnce(structuredClone(initialDb))
        .mockImplementationOnce(
          () =>
            new Promise<DBData>((resolve) => {
              resolveSlowFetch = resolve;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<DBData>((resolve) => {
              resolveSlowFetch = resolve;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<DBData>((resolve) => {
              resolveSlowFetch = resolve;
            }),
        );

      // 1) handleCheckIn 完成后，迟到的 fetchData 返回旧 value=5 应被忽略，保持 value=6
      mockUpsertHabitRecord.mockResolvedValueOnce({
        record: { ...initialRecord, value: 6, completed: false },
        records: [{ ...initialRecord, value: 6, completed: false }],
      });

      render(
        <AntdApp>
          <HabitTracker active={true} />
        </AntdApp>,
      );

      const quickAddBtn = await screen.findByRole('button', { name: '增加每日阅读进度' });
      // 触发一次不带 inline value 的 DB_UPDATED_EVENT 发起慢速 fetchData(false)
      act(() => {
        window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'habitRecords' } }));
      });
      fireEvent.click(quickAddBtn);

      await waitFor(() => {
        expect(mockUpsertHabitRecord).toHaveBeenCalledTimes(1);
      });
      await act(async () => {
        resolveSlowFetch(structuredClone(initialDb));
      });
      // 页面上当前进度应为 6（而不是被旧 fetchData 覆盖成 5）
      expect(
        screen.getByText((_content, el) => el?.tagName === 'SPAN' && /6\s*\/\s*10\s*页/.test(el.textContent ?? '')),
      ).toBeInTheDocument();

      // 2) handleSaveHabit 降低目标从 10 -> 4 时，立即消费 result.records（completed=true）并忽略旧 fetchData
      const updatedHabit: Habit = { ...habit, goal: 4 };
      const updatedRecord: HabitRecord = { ...initialRecord, value: 6, completed: true };
      mockSaveHabit.mockResolvedValueOnce({
        habit: updatedHabit,
        habits: [updatedHabit],
        created: false,
        records: [updatedRecord],
      });

      // 切到习惯管理打开编辑弹窗
      fireEvent.click(screen.getByRole('tab', { name: /习惯管理/ }));
      fireEvent.click(await screen.findByRole('button', { name: '编辑 每日阅读' }));
      const goalInput = await screen.findByRole('spinbutton');
      fireEvent.change(goalInput, { target: { value: '4' } });

      // 再触发慢速 fetchData(false) 与保存并发
      act(() => {
        window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'habits' } }));
      });
      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(mockSaveHabit).toHaveBeenCalledTimes(1);
      });
      await act(async () => {
        resolveSlowFetch(structuredClone(initialDb));
      });

      expect(await screen.findByText(/目标 4 页/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: /今日打卡/ }));
      // 因 result.records 已同步为 completed=true，主打卡按钮变为已完成
      expect(screen.getByRole('button', { name: '取消每日阅读打卡' })).toBeInTheDocument();

      // 3) handleDeleteHabit 完成后，迟到的 fetchData 返回旧列表不得让已删习惯复活
      mockArchiveHabit.mockResolvedValueOnce({
        changed: true,
        habit: { ...updatedHabit, archived: true },
        habits: [{ ...updatedHabit, archived: true }],
      });
      fireEvent.click(screen.getByRole('tab', { name: /习惯管理/ }));
      act(() => {
        window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'habits' } }));
      });
      fireEvent.click(await screen.findByRole('button', { name: '删除 每日阅读' }));
      // 精准定位 Popconfirm 内部确认按钮，避免匹配触发按钮「删除 每日阅读」
      const popconfirmButtons = await waitFor(() => {
        const el = document.querySelector('.ant-popconfirm-buttons') as HTMLElement | null;
        if (!el) throw new Error('Popconfirm buttons not rendered yet');
        return el;
      });
      const confirmDeleteBtn = within(popconfirmButtons).getByRole('button', { name: /删\s*除|确\s*定/ });
      fireEvent.click(confirmDeleteBtn);

      await waitFor(() => {
        expect(mockArchiveHabit).toHaveBeenCalledTimes(1);
      });
      await act(async () => {
        resolveSlowFetch(structuredClone(initialDb));
      });
      expect(screen.queryByText('每日阅读')).not.toBeInTheDocument();
    });

    it('disables +1 button at MAX_SAFE_PROGRESS_VALUE and rejects oversized values in habit commands', async () => {
      const maxedHabit: Habit = {
        id: 'h-max',
        title: '极限计数',
        type: 'count',
        goal: MAX_SAFE_PROGRESS_VALUE,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        deletedAt: null,
      };
      const maxedRecord: HabitRecord = {
        id: 'hr-max',
        habitId: 'h-max',
        date: ANCHOR_DATE,
        value: MAX_SAFE_PROGRESS_VALUE,
        completed: true,
        createdAt: ANCHOR_NOW_ISO,
        deletedAt: null,
      };

      render(
        <AntdApp>
          <HabitTrackerScene
            habits={[maxedHabit]}
            records={[maxedRecord]}
            selectedDate={dayjs(ANCHOR_DATE)}
            logicalTodayStr={ANCHOR_DATE}
            activeTab="dashboard"
            onTabChange={vi.fn()}
            onDateChange={vi.fn()}
            onCheckIn={vi.fn()}
            onViewStats={vi.fn()}
            onStartFocus={vi.fn()}
            onAddHabit={vi.fn()}
            onEditHabit={vi.fn()}
            onDeleteHabit={vi.fn()}
            getRecord={() => maxedRecord}
            calculateStreak={() => 1}
            isHabitDue={() => true}
            focusActive={false}
          />
        </AntdApp>,
      );

      const quickBtn = screen.getByRole('button', { name: '增加极限计数进度' });
      expect(quickBtn).toBeDisabled();

      const repo = createHabitMemoryRepo({ habits: [maxedHabit], records: [maxedRecord] });
      const commands = createHabitCommands({ habitRepository: repo });

      await expect(
        commands.upsertHabitRecord(
          { habitId: 'h-max', date: ANCHOR_DATE, value: MAX_SAFE_PROGRESS_VALUE + 1 },
          ANCHOR_NOW_ISO,
        ),
      ).rejects.toThrow(/超出允许范围/);

      await expect(
        commands.incrementHabitRecord(
          { habitId: 'h-max', date: ANCHOR_DATE, delta: 1 },
          ANCHOR_NOW_ISO,
        ),
      ).rejects.toThrow(/超出允许范围/);

      await expect(
        commands.saveHabit(
          { ...maxedHabit, goal: MAX_SAFE_PROGRESS_VALUE + 1 },
          ANCHOR_NOW_ISO,
        ),
      ).rejects.toThrow(/超出允许范围/);
    });
  });

  describe('AUD-165: rejectIfDeleted rejects physically missing habit or countdown', () => {
    it('throws when saveHabit or saveCountdown is called with rejectIfDeleted: true and item is missing', async () => {
      const habitRepo = createHabitMemoryRepo({ habits: [], records: [] });
      const habitCommands = createHabitCommands({ habitRepository: habitRepo });
      const missingHabit: Habit = {
        id: 'missing-habit',
        title: '不存在的习惯',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: ANCHOR_NOW_ISO,
        deletedAt: null,
      };
      await expect(
        habitCommands.saveHabit(missingHabit, ANCHOR_NOW_ISO, { rejectIfDeleted: true }),
      ).rejects.toThrow(/已被删除或归档/);

      let countdowns: Countdown[] = [];
      const countdownCommands = createCountdownCommands({
        countdownRepo: {
          readAll: vi.fn(async () => countdowns),
          readAllRaw: vi.fn(async () => countdowns),
          findById: vi.fn(async (id: string) => countdowns.find((item) => item.id === id)),
          writeAll: vi.fn(async (next) => {
            countdowns = next;
            return next;
          }),
        },
      });
      await expect(
        countdownCommands.saveCountdown(
          {
            id: 'missing-cd',
            title: '已消失的倒数日',
            targetDate: '2026-12-31',
            category: 'Life',
          },
          ANCHOR_NOW_ISO,
          { rejectIfDeleted: true },
        ),
      ).rejects.toThrow(/已被删除/);
    });
  });

  describe('AUD-166: Active habit enforcement and soft-deleted record note/createdAt sanitization', () => {
    it('rejects check-ins for missing, archived, or deleted habits', async () => {
      const archivedHabit: Habit = {
        id: 'h-arch',
        title: '已归档习惯',
        type: 'count',
        goal: 5,
        unit: '次',
        frequency: { type: 'daily' },
        archived: true,
        createdAt: ANCHOR_NOW_ISO,
        deletedAt: null,
      };
      const deletedHabit: Habit = {
        id: 'h-del',
        title: '已删除习惯',
        type: 'count',
        goal: 5,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: ANCHOR_NOW_ISO,
        deletedAt: ANCHOR_NOW_ISO,
      };
      const repo = createHabitMemoryRepo({
        habits: [archivedHabit, deletedHabit],
        records: [],
      });
      const commands = createHabitCommands({ habitRepository: repo });

      for (const id of ['h-missing', 'h-arch', 'h-del']) {
        await expect(
          commands.upsertHabitRecord({ habitId: id, date: ANCHOR_DATE, value: 1 }, ANCHOR_NOW_ISO),
        ).rejects.toThrow(/不存在或已归档删除/);
        await expect(
          commands.incrementHabitRecord({ habitId: id, date: ANCHOR_DATE, delta: 1 }, ANCHOR_NOW_ISO),
        ).rejects.toThrow(/不存在或已归档删除/);
      }
    });

    it('clears stale note and resets createdAt when reusing a soft-deleted day record', async () => {
      const activeHabit: Habit = {
        id: 'h-reuse',
        title: '喝水习惯',
        type: 'count',
        goal: 3,
        unit: '杯',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        deletedAt: null,
      };
      const softDeletedRecord: HabitRecord = {
        id: 'hr-old-del',
        habitId: 'h-reuse',
        date: ANCHOR_DATE,
        value: 2,
        completed: false,
        note: '陈旧敏感备注',
        createdAt: '2026-12-10T01:02:03.000Z',
        updatedAt: '2026-12-10T01:02:03.000Z',
        deletedAt: '2026-12-11T00:00:00.000Z',
      };

      const repo = createHabitMemoryRepo({
        habits: [activeHabit],
        records: [softDeletedRecord],
      });
      const commands = createHabitCommands({ habitRepository: repo });

      const upsertRes = await commands.upsertHabitRecord(
        { habitId: 'h-reuse', date: ANCHOR_DATE, value: 1 },
        ANCHOR_NOW_ISO,
      );
      expect(upsertRes.record.deletedAt).toBeNull();
      expect(upsertRes.record.note).toBeUndefined();
      expect(upsertRes.record.createdAt).toBe(ANCHOR_NOW_ISO);

      // incrementHabitRecord 复用软删记录时同样不继承旧备注与旧 createdAt
      const repo2 = createHabitMemoryRepo({
        habits: [activeHabit],
        records: [softDeletedRecord],
      });
      const commands2 = createHabitCommands({ habitRepository: repo2 });
      const incRes = await commands2.incrementHabitRecord(
        { habitId: 'h-reuse', date: ANCHOR_DATE, delta: 1 },
        ANCHOR_NOW_ISO,
      );
      expect(incRes.record.deletedAt).toBeNull();
      expect(incRes.record.note).toBeUndefined();
      expect(incRes.record.createdAt).toBe(ANCHOR_NOW_ISO);
    });
  });

  describe('AUD-167: Decimal precision convergence and unified 2-decimal display', () => {
    it('converges 10 increments of 0.1 on goal 1 to exact 1 with completed=true', async () => {
      const decimalHabit: Habit = {
        id: 'h-dec',
        title: '跑步里程',
        type: 'count',
        goal: 1,
        unit: '公里',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: ANCHOR_NOW_ISO,
        deletedAt: null,
      };
      const repo = createHabitMemoryRepo({ habits: [decimalHabit], records: [] });
      const commands = createHabitCommands({ habitRepository: repo });

      let latestResult = await commands.incrementHabitRecord(
        { habitId: 'h-dec', date: ANCHOR_DATE, delta: 0.1 },
        ANCHOR_NOW_ISO,
      );
      for (let i = 1; i < 10; i += 1) {
        latestResult = await commands.incrementHabitRecord(
          { habitId: 'h-dec', date: ANCHOR_DATE, delta: 0.1 },
          ANCHOR_NOW_ISO,
        );
      }

      expect(latestResult.record.value).toBe(1);
      expect(latestResult.record.completed).toBe(true);
    });

    it('renders 1.03, 1.04, and 1.25 consistently (up to 2 decimals) on both dashboard and manage tabs', () => {
      const habits: Habit[] = [
        {
          id: 'h-d1',
          title: '小数习惯甲',
          type: 'count',
          goal: 1.04,
          unit: 'L',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: ANCHOR_NOW_ISO,
          deletedAt: null,
        },
        {
          id: 'h-d2',
          title: '小数习惯乙',
          type: 'count',
          goal: 1.25,
          unit: 'h',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: ANCHOR_NOW_ISO,
          deletedAt: null,
        },
      ];
      const records: HabitRecord[] = [
        {
          id: 'r-d1',
          habitId: 'h-d1',
          date: ANCHOR_DATE,
          value: 1.03,
          completed: false,
          createdAt: ANCHOR_NOW_ISO,
          deletedAt: null,
        },
      ];

      const { rerender } = render(
        <AntdApp>
          <HabitTrackerScene
            habits={habits}
            records={records}
            selectedDate={dayjs(ANCHOR_DATE)}
            logicalTodayStr={ANCHOR_DATE}
            activeTab="dashboard"
            onTabChange={vi.fn()}
            onDateChange={vi.fn()}
            onCheckIn={vi.fn()}
            onViewStats={vi.fn()}
            onStartFocus={vi.fn()}
            onAddHabit={vi.fn()}
            onEditHabit={vi.fn()}
            onDeleteHabit={vi.fn()}
            getRecord={(habitId) => records.find((r) => r.habitId === habitId)}
            calculateStreak={() => 0}
            isHabitDue={() => true}
            focusActive={false}
          />
        </AntdApp>,
      );

      expect(
        screen.getByText((_content, el) => el?.tagName === 'SPAN' && /1\.03\s*\/\s*1\.04\s*L/.test(el.textContent ?? '')),
      ).toBeInTheDocument();
      expect(
        screen.getByText((_content, el) => el?.tagName === 'SPAN' && /0\s*\/\s*1\.25\s*h/.test(el.textContent ?? '')),
      ).toBeInTheDocument();

      rerender(
        <AntdApp>
          <HabitTrackerScene
            habits={habits}
            records={records}
            selectedDate={dayjs(ANCHOR_DATE)}
            logicalTodayStr={ANCHOR_DATE}
            activeTab="manage"
            onTabChange={vi.fn()}
            onDateChange={vi.fn()}
            onCheckIn={vi.fn()}
            onViewStats={vi.fn()}
            onStartFocus={vi.fn()}
            onAddHabit={vi.fn()}
            onEditHabit={vi.fn()}
            onDeleteHabit={vi.fn()}
            getRecord={(habitId) => records.find((r) => r.habitId === habitId)}
            calculateStreak={() => 0}
            isHabitDue={() => true}
            focusActive={false}
          />
        </AntdApp>,
      );

      expect(screen.getByText(/目标 1\.04 L/)).toBeInTheDocument();
      expect(screen.getByText(/目标 1\.25 h/)).toBeInTheDocument();
    });
  });
});
