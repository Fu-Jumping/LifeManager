import '@testing-library/jest-dom';
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DailySummary from './DailySummary';
import { DB_UPDATED_EVENT } from '../services/db';
import { buildHomeV1FixtureDb } from '../test/homeV1Fixture';
import type { DBData, HabitRecord, Task } from '../types';
import type { AIAssistantDailySummarySourceState } from '../types/ai';

const getDbMock = vi.fn();
const upsertEntryMock = vi.fn();
const incrementHabitRecordMock = vi.fn();
const upsertHabitRecordMock = vi.fn();
const taskInfoRenderSpy = vi.fn();

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: (...args: unknown[]) => getDbMock(...args),
  updateDB: vi.fn(),
}));

vi.mock('../commands/habits', () => ({
  incrementHabitRecord: (...args: unknown[]) => incrementHabitRecordMock(...args),
  upsertHabitRecord: (...args: unknown[]) => upsertHabitRecordMock(...args),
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
  useDailyQuote: () => '保持稳步推进。',
}));

vi.mock('../components/TaskInfoModal', () => ({
  default: ({ open, task }: { open: boolean; task: Task | null }) => {
    taskInfoRenderSpy(task);
    if (!open || !task) return null;
    return (
      <div
        data-testid="task-info-modal-mock"
        data-task-id={task.id}
        data-task-status={task.status}
      >
        {task.title}
      </div>
    );
  },
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value?: string) => void;
  }) => (
    <textarea
      aria-label="今日记录编辑器"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

const RealDate = Date;

const setMockNow = (date: Date) => {
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) {
        super(date.getTime());
      } else if (args.length === 1) {
        super(args[0] as string | number | Date);
      } else {
        super(...(args as [number, number, number?, number?, number?, number?, number?]));
      }
    }

    static now() {
      return date.getTime();
    }
  }
  globalThis.Date = FixedDate as unknown as DateConstructor;
};

describe('DailySummary Wave 1 regressions (HS-1, HS-2, HS-6, HS-9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setMockNow(new RealDate(2026, 2, 18, 9, 0, 0));
    upsertEntryMock.mockResolvedValue({ success: true, journals: {} });
  });

  afterEach(() => {
    cleanup();
    globalThis.Date = RealDate;
  });

  it('HS-1: keeps TaskInfoModal open for resolved recurring task occurrences, syncs updates without render loop, and closes when skipped', async () => {
    const base = buildHomeV1FixtureDb();
    const db: DBData = {
      ...base,
      tasks: [
        {
          id: 'rec-daily-1',
          title: '每日晨读',
          status: 'todo',
          isDailyPlan: true,
          dateMode: 'recurring',
          startDate: '2026-03-01',
          recurringRule: { frequency: 'daily', interval: 1 },
          timeSpent: 0,
          createdAt: '2026-03-01T08:00:00.000Z',
          updatedAt: '2026-03-01T08:00:00.000Z',
        },
      ],
      taskOccurrences: [],
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '' },
      },
    };
    getDbMock.mockResolvedValue(db);

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const taskBtn = await screen.findByRole('button', { name: '每日晨读' });
    fireEvent.click(taskBtn);

    const modal = await screen.findByTestId('task-info-modal-mock');
    expect(modal).toHaveAttribute('data-task-id', 'rec-daily-1:2026-03-18');
    expect(modal).toHaveAttribute('data-task-status', 'todo');
    expect(modal).toHaveTextContent('每日晨读');

    // Confirm no infinite re-render loop occurs after settling
    const rendersAfterOpen = taskInfoRenderSpy.mock.calls.length;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(taskInfoRenderSpy.mock.calls.length).toBeLessThanOrEqual(rendersAfterOpen + 2);
    expect(screen.getByTestId('task-info-modal-mock')).toBeInTheDocument();

    // Updating occurrence override updates modal content cleanly
    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'taskOccurrences',
            value: [
              {
                id: 'rec-daily-1:2026-03-18',
                taskId: 'rec-daily-1',
                occurrenceDate: '2026-03-18',
                statusOverride: 'completed',
                titleOverride: '每日晨读（已完成）',
              },
            ],
          },
        }),
      );
    });

    await waitFor(() => {
      const updatedModal = screen.getByTestId('task-info-modal-mock');
      expect(updatedModal).toHaveAttribute('data-task-status', 'completed');
      expect(updatedModal).toHaveTextContent('每日晨读（已完成）');
    });

    // Skipping the occurrence closes TaskInfoModal cleanly
    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'taskOccurrences',
            value: [
              {
                id: 'rec-daily-1:2026-03-18',
                taskId: 'rec-daily-1',
                occurrenceDate: '2026-03-18',
                statusOverride: 'skipped',
              },
            ],
          },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.queryByTestId('task-info-modal-mock')).not.toBeInTheDocument();
    });
  });

  it('HS-2: locks both + and checkbox while incrementHabitRecord is in flight and never leaks optimistic record IDs', async () => {
    const base = buildHomeV1FixtureDb();
    const db: DBData = {
      ...base,
      habits: [
        {
          id: 'habit-water',
          title: '喝水',
          type: 'count',
          goal: 3,
          unit: '杯',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: '2026-03-01T08:00:00.000Z',
        },
      ],
      habitRecords: [],
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '' },
      },
    };
    getDbMock.mockResolvedValue(db);

    let resolveIncrement!: (value: { record: HabitRecord; records: HabitRecord[] }) => void;
    incrementHabitRecordMock.mockImplementation(
      () => new Promise((resolve) => {
        resolveIncrement = resolve;
      }),
    );

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const plusBtn = await screen.findByTestId('home-habit-plus-habit-water');
    const checkBtn = screen.getByTestId('home-habit-check-habit-water');

    fireEvent.click(plusBtn);

    await waitFor(() => {
      expect(plusBtn).toBeDisabled();
      expect(checkBtn).toBeDisabled();
    });
    expect(screen.getByTestId('home-habits-card')).toHaveTextContent('1/3 杯');

    // Concurrent clicks while in flight must be blocked
    fireEvent.click(plusBtn);
    fireEvent.click(checkBtn);
    expect(incrementHabitRecordMock).toHaveBeenCalledTimes(1);
    expect(upsertHabitRecordMock).not.toHaveBeenCalled();

    const realRecord: HabitRecord = {
      id: 'real-uuid-1',
      habitId: 'habit-water',
      date: '2026-03-18',
      value: 1,
      completed: false,
      createdAt: '2026-03-18T09:00:00.000Z',
      updatedAt: '2026-03-18T09:00:00.000Z',
      deletedAt: null,
    };

    await act(async () => {
      resolveIncrement({ record: realRecord, records: [realRecord] });
    });

    await waitFor(() => {
      expect(plusBtn).not.toBeDisabled();
      expect(checkBtn).not.toBeDisabled();
    });

    upsertHabitRecordMock.mockResolvedValueOnce({
      record: { ...realRecord, value: 3, completed: true },
      records: [{ ...realRecord, value: 3, completed: true }],
    });

    fireEvent.click(checkBtn);
    await waitFor(() => {
      expect(upsertHabitRecordMock).toHaveBeenCalledWith({
        id: 'real-uuid-1',
        habitId: 'habit-water',
        date: '2026-03-18',
        value: 3,
      });
    });
  });

  it('HS-6: preserves pre-dawn restoreState date alignment when parent clears restoreState before async getDB resolves', async () => {
    // 2026-12-24 01:30 with dayStartHour=4 -> logical today is 2026-12-23
    setMockNow(new RealDate(2026, 11, 24, 1, 30, 0));

    const base = buildHomeV1FixtureDb();
    const db: DBData = {
      ...base,
      journals: {
        '2026-12-22': { date: '2026-12-22', lifeLog: '逻辑昨日' },
        '2026-12-23': { date: '2026-12-23', lifeLog: '逻辑今日' },
      },
      settings: {
        ...base.settings!,
        schedule: {
          ...base.settings!.schedule,
          dayStartHour: 4,
        },
      },
    };

    let resolveDb!: (value: DBData) => void;
    getDbMock.mockImplementationOnce(
      () => new Promise<DBData>((resolve) => {
        resolveDb = resolve;
      }),
    );

    const Host: React.FC = () => {
      const [restoreState, setRestoreState] = useState<AIAssistantDailySummarySourceState | null>({
        activeDate: '2026-12-23',
      });
      return (
        <AntdApp>
          <DailySummary
            restoreState={restoreState}
            onRestoreStateApplied={() => setRestoreState(null)}
          />
        </AntdApp>
      );
    };

    render(<Host />);

    // Let mount commit & parent onRestoreStateApplied clear restoreState to null before getDB resolves
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      resolveDb(db);
    });

    const dateButton = await screen.findByTestId('home-summary-date-button');
    expect(dateButton).toHaveTextContent('2026 年 12 月 23 日');

    fireEvent.click(dateButton);
    expect(await screen.findByTestId('home-summary-view-today')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('home-summary-view-yesterday')).toHaveAttribute('aria-pressed', 'false');
  });

  it('HS-9: respects companion nameUsage (minimal / balanced / always) and avoids substring replacement corruption', async () => {
    const base = buildHomeV1FixtureDb();
    const buildDbWithCompanion = (
      username: string,
      nameUsage: 'minimal' | 'balanced' | 'always',
      taskCount = 1,
    ): DBData => ({
      ...base,
      tasks: Array.from({ length: taskCount }, (_, idx) => ({
        id: `task-${idx}`,
        title: `Task ${idx}`,
        status: 'todo' as const,
        isDailyPlan: true,
        planDate: '2026-03-18',
        timeSpent: 0,
        createdAt: '2026-03-18T08:00:00.000Z',
        updatedAt: '2026-03-18T08:00:00.000Z',
      })),
      focusLogs: [],
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '' },
      },
      settings: {
        ...base.settings!,
        general: { ...base.settings!.general, username },
        companion: {
          ...base.settings!.companion,
          useCustomName: false,
          customName: '',
          nameUsage,
        },
      },
    });

    // 1) nameUsage: 'minimal' must NEVER append @username
    getDbMock.mockResolvedValueOnce(buildDbWithCompanion('阿晴', 'minimal', 1));
    const view1 = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );
    const title1 = (await screen.findByTestId('home-summary-hero')).querySelector('.lm-home-hero__title-line');
    expect(title1?.textContent).not.toContain('@阿晴');
    expect(title1?.textContent).not.toContain('阿晴');
    view1.unmount();

    // 2) nameUsage: 'balanced' on regular morning scene (day_open) omits @username
    getDbMock.mockResolvedValueOnce(buildDbWithCompanion('阿晴', 'balanced', 1));
    const view2 = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );
    const title2 = (await screen.findByTestId('home-summary-hero')).querySelector('.lm-home-hero__title-line');
    expect(title2?.textContent).not.toContain('@阿晴');
    view2.unmount();

    // 3) nameUsage: 'balanced' on care scene (busy_day, 4+ tasks) includes @username
    getDbMock.mockResolvedValueOnce(buildDbWithCompanion('阿晴', 'balanced', 4));
    const view3 = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );
    const title3 = (await screen.findByTestId('home-summary-hero')).querySelector('.lm-home-hero__title-line');
    expect(title3?.textContent).toContain('@阿晴');
    view3.unmount();

    // 4) Single-character substring username ('好') with nameUsage: 'always' must NOT corrupt '早上好' -> '早上@好'
    getDbMock.mockResolvedValueOnce(buildDbWithCompanion('好', 'always', 1));
    const view4 = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );
    const title4 = (await screen.findByTestId('home-summary-hero')).querySelector('.lm-home-hero__title-line');
    expect(title4?.textContent).toContain('@好');
    expect(title4?.textContent).not.toContain('早上@好');
    view4.unmount();
  });
});
