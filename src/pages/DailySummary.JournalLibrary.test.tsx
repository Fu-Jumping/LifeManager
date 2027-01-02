import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DailySummary from './DailySummary';
import { DB_UPDATED_EVENT, getDB, updateDB } from '../services/db';
import { registerGlobalToastHandler } from '../services/globalToast';
import {
  getDirtyRendererState,
  resetExternalAgentLeaseStateForTests,
} from '../services/externalAgentLeaseState';

const upsertEntryMock = vi.fn();
const saveConflictBackupMock = vi.fn();
const RealDate = Date;

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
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
    saveConflictBackup: saveConflictBackupMock,
  }),
}));

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => 'Test Quote',
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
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

const buildDB = (overrides: Record<string, unknown> = {}) => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-03-18': {
      date: '2026-03-18',
      lifeLog: '已有内容',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  settings: {
    general: {},
    schedule: {
      dayStartHour: 0,
    },
    focus: {},
    notifications: {},
    interface: {},
    diet: {},
  },
  ...overrides,
});

const getPrimaryEditor = async () => {
  const editors = await screen.findAllByRole('textbox', { name: '今日记录编辑器' }, { timeout: 5000 });
  return editors[0];
};

describe('DailySummary journal library integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetExternalAgentLeaseStateForTests();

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

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(buildDB());
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(buildDB());
    saveConflictBackupMock.mockResolvedValue({ success: true, backupPath: 'C:\\Journals\\.conflicts\\ds.md' });
    upsertEntryMock.mockResolvedValue({
      success: true,
      journal: {
        date: '2026-03-18',
        lifeLog: '已有内容',
      },
      journals: buildDB().journals,
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
    });
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('persists lifeLog through journalLibraryAPI.upsertEntry', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await getPrimaryEditor();
    fireEvent.change(editor, { target: { value: '新的今日记录' } });

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '新的今日记录',
        expectedBaseLifeLog: '已有内容',
      }));
    });

    expect(updateDB).not.toHaveBeenCalledWith('journals', expect.anything());
  });

  it('creates today journal through journalLibraryAPI.upsertEntry when missing', async () => {
    localStorage.setItem('dailyJournalTemplate', '模板内容');
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({ journals: {} }),
    );

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith({
        date: '2026-03-18',
        lifeLog: '模板内容',
        createIfMissing: true,
      });
    });

    expect(updateDB).not.toHaveBeenCalledWith('journals', expect.anything());
  });

  it('refreshes the editor when journals DB updates arrive from outside', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await getPrimaryEditor();
    expect(editor).toHaveValue('已有内容');

    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'journals',
            value: {
              '2026-03-18': {
                date: '2026-03-18',
                lifeLog: '来自日记库的新内容',
              },
            },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('来自日记库的新内容');
    });
  });

  it('does not render legacy AI entries in daily summary even when pending memory cards exist', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({
        tasks: [
          {
            id: 'task-today-open',
            title: '完成实验报告',
            status: 'todo',
            isDailyPlan: true,
            planDate: '2026-03-18',
            timeSpent: 0,
            createdAt: '2026-03-18T08:00:00.000Z',
            updatedAt: '2026-03-18T08:00:00.000Z',
          },
          {
            id: 'task-today-done',
            title: '整理课堂笔记',
            status: 'completed',
            isDailyPlan: true,
            planDate: '2026-03-18',
            timeSpent: 0,
            createdAt: '2026-03-18T08:10:00.000Z',
            updatedAt: '2026-03-18T08:10:00.000Z',
          },
          {
            id: 'task-tomorrow',
            title: '找导师确认选题',
            status: 'todo',
            isDailyPlan: true,
            planDate: '2026-03-19',
            timeSpent: 0,
            createdAt: '2026-03-18T08:20:00.000Z',
            updatedAt: '2026-03-18T08:20:00.000Z',
          },
          {
            id: 'project-1',
            title: '毕业设计收尾',
            status: 'in_progress',
            dateMode: 'progress',
            progressConfig: {
              type: 'count',
              current: 2,
              total: 5,
              unit: '章',
            },
            createdAt: '2026-03-10T08:00:00.000Z',
            updatedAt: '2026-03-18T08:00:00.000Z',
          },
        ],
        focusLogs: [
          {
            id: 'focus-1',
            date: '2026-03-18',
            startTime: '09:00',
            endTime: '10:00',
            duration: 60,
            tag: '实验报告',
            createdAt: '2026-03-18T09:00:00.000Z',
            updatedAt: '2026-03-18T10:00:00.000Z',
          },
          {
            id: 'focus-2',
            date: '2026-03-18',
            startTime: '14:00',
            endTime: '14:30',
            duration: 30,
            tag: '课程复盘',
            createdAt: '2026-03-18T14:00:00.000Z',
            updatedAt: '2026-03-18T14:30:00.000Z',
          },
        ],
        sleepRecords: [
          {
            id: 'sleep-1',
            date: '2026-03-18',
            bedTime: '23:30',
            wakeTime: '07:00',
            duration: 450,
            quality: 4,
            tags: ['reading', 'meditation'],
            sleepLatencyMinutes: 18,
            nightAwakenings: 1,
            wakeEnergy: 4,
            naps: [
              {
                id: 'nap-1',
                startTime: '13:10',
                endTime: '13:40',
                duration: 30,
                note: '午休恢复',
              },
            ],
            createdAt: '2026-03-18T07:00:00.000Z',
            updatedAt: '2026-03-18T07:00:00.000Z',
          },
        ],
        dietRecords: [
          {
            id: 'diet-1',
            date: '2026-03-18',
            time: '08:10',
            type: 'breakfast',
            name: '豆浆和三明治',
            tags: ['canteen'],
            feeling: 'perfect',
            cost: 9,
            createdAt: '2026-03-18T08:10:00.000Z',
            updatedAt: '2026-03-18T08:10:00.000Z',
          },
          {
            id: 'diet-2',
            date: '2026-03-18',
            time: '12:20',
            type: 'lunch',
            name: '鸡胸肉沙拉',
            tags: ['high-protein', 'homemade'],
            feeling: 'light',
            createdAt: '2026-03-18T12:20:00.000Z',
            updatedAt: '2026-03-18T12:20:00.000Z',
          },
        ],
        waterRecords: [
          {
            id: 'water-1',
            date: '2026-03-18',
            amount: 1600,
            goal: 2200,
            goalUpdatedAt: '2026-03-18T08:00:00.000Z',
            intakes: [
              {
                intakeId: 'water-intake-1',
                time: '09:30',
                amount: 500,
                createdAt: '2026-03-18T09:30:00.000Z',
                updatedAt: '2026-03-18T09:30:00.000Z',
              },
              {
                intakeId: 'water-intake-2',
                time: '14:30',
                amount: 1100,
                createdAt: '2026-03-18T14:30:00.000Z',
                updatedAt: '2026-03-18T14:30:00.000Z',
              },
            ],
            createdAt: '2026-03-18T08:00:00.000Z',
            updatedAt: '2026-03-18T14:30:00.000Z',
          },
        ],
        habits: [
          {
            id: 'habit-1',
            title: '早起拉伸',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-03-01T08:00:00.000Z',
          },
          {
            id: 'habit-2',
            title: '晚间阅读',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-03-01T08:00:00.000Z',
          },
        ],
        habitRecords: [
          {
            id: 'habit-record-1',
            habitId: 'habit-1',
            date: '2026-03-18',
            value: 1,
            completed: true,
            createdAt: '2026-03-18T07:30:00.000Z',
            updatedAt: '2026-03-18T07:30:00.000Z',
          },
        ],
        aiMemoryCards: [
          {
            id: 'memory-1',
            status: 'pending',
            title: '早课前要留出20分钟缓冲',
            summary: '避免早课迟到',
            kind: 'routine',
            confidence: 0.7,
            riskLevel: 'medium',
            sourceRefs: [],
            createdAt: '2026-03-18T08:00:00.000Z',
            updatedAt: '2026-03-18T08:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: null,
            lastUsedAt: null,
          },
        ],
      }),
    );

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    await screen.findByTestId('home-journal-more');

    expect(screen.queryByTestId('daily-summary-pending-memory-reminder')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-pending-memory-ai-button')).not.toBeInTheDocument();
    // 页级 AI 入口已按阶段6验收架构收敛为 App 全局悬浮球（见 App.aiAssistantSurface.test.tsx 的全局入口覆盖），
    // 每日总结页内不再渲染任何 AI 入口，这里只断言页级入口与旧提醒均不存在。
    expect(screen.queryByTestId('daily-summary-topbar-ai-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-ai-entry')).not.toBeInTheDocument();
  });

  it('NOTES-2: flushes unsaved debounced journal edits immediately on before-quit flush handshake', async () => {
    let capturedQuitFlush: (() => Promise<void> | void) | null = null;
    const prevElectronAPI = (window as { electronAPI?: unknown }).electronAPI;
    (window as { electronAPI?: unknown }).electronAPI = {
      onBeforeQuitFlush: vi.fn((cb: () => Promise<void> | void) => {
        capturedQuitFlush = cb;
        return () => {
          if (capturedQuitFlush === cb) capturedQuitFlush = null;
        };
      }),
    };

    try {
      const { unmount } = render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      const editor = await getPrimaryEditor();
      upsertEntryMock.mockClear();

      // Type a new edit; 400ms debounce has not fired yet
      fireEvent.change(editor, { target: { value: '关窗前 100ms 刚刚写下的内容' } });
      expect(upsertEntryMock).not.toHaveBeenCalled();
      expect(capturedQuitFlush).toBeTypeOf('function');

      // Main process triggers before-quit flush -> must persist immediately
      await act(async () => {
        await capturedQuitFlush!();
      });

      expect(upsertEntryMock).toHaveBeenCalledTimes(1);
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '关窗前 100ms 刚刚写下的内容',
      }));

      unmount();
      expect(capturedQuitFlush).toBeNull();
    } finally {
      (window as { electronAPI?: unknown }).electronAPI = prevElectronAPI;
    }
  });

  it('NOTES-10: does not clobber concurrent fast typing when createIfMissing auto-init resolves with existing DB entry', async () => {
    const baseDb = buildDB({ journals: {} });
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...baseDb,
      settings: {
        ...baseDb.settings,
        dailySummary: {
          journalTemplates: {
            version: 3 as const,
            customTemplates: [],
            defaultTemplateId: 'preset-evening-review',
            autoApplyOnNewDay: true,
            migratedFromLegacy: true,
          },
        },
      },
    });

    let resolveCreateIfMissing!: (res: {
      success: boolean;
      journal: { date: string; lifeLog: string };
      journals: Record<string, { date: string; lifeLog: string }>;
      filePath: string;
    }) => void;

    upsertEntryMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveCreateIfMissing = resolve;
      }),
    );

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await getPrimaryEditor();
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        createIfMissing: true,
        lifeLog: expect.stringContaining('晚间复盘'),
      }));
    });

    // User immediately starts typing before createIfMissing resolves
    fireEvent.change(editor, { target: { value: '用户抢先输入的新日记' } });
    expect(editor).toHaveValue('用户抢先输入的新日记');

    // Now createIfMissing returns an older entry that existed on disk
    await act(async () => {
      resolveCreateIfMissing({
        success: true,
        journal: { date: '2026-03-18', lifeLog: '后端旧记录不应覆盖' },
        journals: { '2026-03-18': { date: '2026-03-18', lifeLog: '后端旧记录不应覆盖' } },
        filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Editor must preserve the user's concurrent typing, NOT revert to the old DB snapshot
    expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('用户抢先输入的新日记');

    // Debounced save then persists the user's typed content
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '用户抢先输入的新日记',
      }));
    });
  });

  it('T05-01: keeps dirty state until unmount flush succeeds, and preserves draft + notifies on unmount failure', async () => {
    let resolveFlush!: (res: {
      success: boolean;
      journal: { date: string; lifeLog: string };
      journals: Record<string, { date: string; lifeLog: string }>;
      filePath: string;
    }) => void;
    upsertEntryMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFlush = resolve;
      }),
    );

    const view1 = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor1 = await getPrimaryEditor();
    fireEvent.change(editor1, { target: { value: '切页前待冲洗内容' } });
    expect(getDirtyRendererState().isDirty).toBe(true);
    expect(getDirtyRendererState().dirtySourceIds).toContain('daily-summary-journal');

    // Unmount before 400ms debounce fires: dirty state MUST NOT be cleared synchronously
    view1.unmount();
    expect(getDirtyRendererState().isDirty).toBe(true);
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '切页前待冲洗内容',
      }));
    });
    expect(getDirtyRendererState().isDirty).toBe(true);

    // Only after flush save confirms success should dirty state clear
    await act(async () => {
      resolveFlush({
        success: true,
        journal: { date: '2026-03-18', lifeLog: '切页前待冲洗内容' },
        journals: { '2026-03-18': { date: '2026-03-18', lifeLog: '切页前待冲洗内容' } },
        filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getDirtyRendererState().isDirty).toBe(false);

    // Case 2: unmount flush fails -> keep dirty, surface global toast, preserve draft across remount
    const toastSpy = vi.fn();
    const unregisterToast = registerGlobalToastHandler(toastSpy);
    try {
      upsertEntryMock.mockRejectedValueOnce(new Error('disk full'));
      const view2 = render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      const editor2 = await getPrimaryEditor();
      fireEvent.change(editor2, { target: { value: '切页失败不能丢的草稿' } });

      view2.unmount();

      await waitFor(() => {
        expect(toastSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'warning',
            content: expect.stringContaining('草稿'),
          }),
        );
      });
      expect(getDirtyRendererState().isDirty).toBe(true);

      // Remounting DailySummary recovers the unsaved draft instead of reverting to old DB content
      const view3 = render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );
      const editor3 = await getPrimaryEditor();
      expect(editor3).toHaveValue('切页失败不能丢的草稿');
      view3.unmount();
    } finally {
      unregisterToast();
    }
  });

  it('T05-10: skips auto-create when journal section is hidden, reverts failed auto-create cleanly without looping, clears whitespace-only content, and ignores stale focus_active', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      // 1. Journal section disabled -> does not auto-create template journal
      localStorage.setItem('dailyJournalTemplate', '隐藏时不应创建');
      (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
        buildDB({
          journals: {},
          settings: {
            general: {},
            schedule: { dayStartHour: 0 },
            focus: {},
            notifications: {},
            interface: {},
            diet: {},
            dailySummary: {
              sections: {
                sleep: true,
                focus: true,
                diet: true,
                journal: false,
                tasks: true,
                projectProgress: true,
                habits: true,
                tomorrowTasks: false,
              },
            },
          },
        }),
      );

      const hiddenView = render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      await screen.findByTestId('home-focus-card');
      expect(upsertEntryMock).not.toHaveBeenCalled();
      expect(screen.getByTestId('home-summary-metrics')).not.toHaveTextContent('隐藏时不应创建');
      hiddenView.unmount();

      // 2. Journal section enabled & auto-create fails -> reverts optimistic template without infinite retry loop
      upsertEntryMock.mockRejectedValueOnce(new Error('init write failed'));
      (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
        buildDB({ journals: {} }),
      );

      const failView = render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(upsertEntryMock).toHaveBeenCalledTimes(1);
      });
      await waitFor(() => {
        expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('');
      });
      // Give React effects a tick to confirm it does not retry in an infinite loop
      await act(async () => {
        await Promise.resolve();
      });
      expect(upsertEntryMock).toHaveBeenCalledTimes(1);
      failView.unmount();

      // 3. Whitespace-only journal can be cleared & stale localStorage.focus_active does not block start-focus-habit
      localStorage.removeItem('dailyJournalTemplate');
      localStorage.setItem('focus_active', '1');
      const habitFocusListener = vi.fn();
      window.addEventListener('start-focus-habit', habitFocusListener);

      saveConflictBackupMock.mockResolvedValue({ success: true, backupPath: 'C:\\Journals\\.conflicts\\ds.md' });
    upsertEntryMock.mockResolvedValue({
        success: true,
        journal: { date: '2026-03-18', lifeLog: '' },
        journals: { '2026-03-18': { date: '2026-03-18', lifeLog: '' } },
        filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      });
      (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
        buildDB({
          journals: {
            '2026-03-18': { date: '2026-03-18', lifeLog: '   \n  ' },
          },
          habits: [
            {
              id: 'habit-focus-1',
              title: '专注阅读',
              type: 'time',
              goal: 25,
              unit: '分钟',
              frequency: { type: 'daily' },
              archived: false,
              createdAt: '2026-03-01T08:00:00.000Z',
            },
          ],
        }),
      );

      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      const editor = await getPrimaryEditor();
      expect(editor).toHaveValue('   \n  ');

      fireEvent.click(screen.getByTestId('home-journal-more'));
      fireEvent.click(await screen.findByRole('menuitem', { name: '清空内容' }));
      expect(await screen.findByTestId('home-journal-clear-confirm')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('home-journal-clear-confirm-btn'));

      await waitFor(() => {
        expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('');
      });
      expect(screen.getByTestId('home-journal-undo-bar')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('home-journal-undo-btn'));
      await waitFor(() => {
        expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('   \n  ');
      });

      fireEvent.click(screen.getByTestId('home-habit-start-habit-focus-1'));
      expect(habitFocusListener).toHaveBeenCalledTimes(1);
      window.removeEventListener('start-focus-habit', habitFocusListener);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('LM-025: shows conflict bar on JOURNAL_CONFLICT and preserves external baseline across DB_UPDATED_EVENT', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await getPrimaryEditor();
    fireEvent.change(editor, { target: { value: '每日总结本地草稿' } });

    // External journal update arrives while local save is still pending -> baseline must stay '已有内容'
    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'journals',
            value: {
              '2026-03-18': {
                date: '2026-03-18',
                lifeLog: '日记库先保存的新版',
                updatedAt: '2026-03-18T12:00:05.000Z',
              },
            },
          },
        }),
      );
    });

    upsertEntryMock.mockResolvedValueOnce({
      success: false,
      code: 'JOURNAL_CONFLICT',
      error: 'conflict',
      writeConflict: {
        kind: 'concurrent-edit',
        date: '2026-03-18',
        latestContent: '日记库先保存的新版',
        latestUpdatedAt: '2026-03-18T12:00:05.000Z',
        latestSha256: 'sha-ext',
        backupPath: 'C:\\Journals\\.conflicts\\2026-03-18.conflict-1.md',
        detectedAt: '2026-03-18T12:00:06.000Z',
      },
    });

    const bar = await screen.findByTestId('home-journal-conflict-bar', {}, { timeout: 5000 });
    expect(bar).toBeInTheDocument();
    expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-03-18',
      lifeLog: '每日总结本地草稿',
      expectedBaseLifeLog: '已有内容',
    }));

    fireEvent.click(screen.getByTestId('home-journal-conflict-keep-external'));
    await waitFor(() => {
      expect(saveConflictBackupMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        content: '每日总结本地草稿',
      }));
      expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('日记库先保存的新版');
    });
  });

  it('preserves local draft across DB_UPDATED_EVENT and window focus while JOURNAL_CONFLICT is active without retry spam', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await getPrimaryEditor();
    upsertEntryMock.mockResolvedValueOnce({
      success: false,
      code: 'JOURNAL_CONFLICT',
      error: 'conflict',
      writeConflict: {
        kind: 'concurrent-edit',
        date: '2026-03-18',
        latestContent: '外部修改版本',
        latestUpdatedAt: '2026-03-18T12:00:05.000Z',
        latestSha256: 'sha-ext-2',
        backupPath: 'C:\\Journals\\.conflicts\\2026-03-18.conflict-2.md',
        detectedAt: '2026-03-18T12:00:06.000Z',
      },
    });

    fireEvent.change(editor, { target: { value: '不能丢失的本地草稿' } });
    expect(await screen.findByTestId('home-journal-conflict-bar', {}, { timeout: 5000 })).toBeInTheDocument();

    upsertEntryMock.mockClear();

    // External journal broadcast arrives while conflict banner is still open -> local draft must survive
    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'journals',
            value: {
              '2026-03-18': {
                date: '2026-03-18',
                lifeLog: '外部修改版本',
                updatedAt: '2026-03-18T12:00:05.000Z',
              },
            },
          },
        }),
      );
    });
    expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('不能丢失的本地草稿');

    // Window focus triggers fetchData() -> must neither overwrite local draft nor re-submit conflicted draft
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildDB({
        journals: {
          '2026-03-18': {
            date: '2026-03-18',
            lifeLog: '外部修改版本',
            updatedAt: '2026-03-18T12:00:05.000Z',
          },
        },
      }),
    );
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 450));
    });

    expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('不能丢失的本地草稿');
    expect(upsertEntryMock).not.toHaveBeenCalled();

    // Clicking "覆盖为当前草稿" writes the preserved local draft (not the external content)
    upsertEntryMock.mockResolvedValueOnce({
      success: true,
      journal: { date: '2026-03-18', lifeLog: '不能丢失的本地草稿' },
      journals: { '2026-03-18': { date: '2026-03-18', lifeLog: '不能丢失的本地草稿' } },
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
    });
    fireEvent.click(screen.getByTestId('home-journal-conflict-overwrite'));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '不能丢失的本地草稿',
        forceOverwrite: true,
      }));
    });
  });

  it('preserves newer edits typed while an in-flight save hits JOURNAL_CONFLICT', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await getPrimaryEditor();
    let resolveInFlight!: (res: unknown) => void;
    upsertEntryMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveInFlight = resolve;
      }),
    );

    // V1 starts saving after 400ms debounce
    fireEvent.change(editor, { target: { value: '草稿 V1' } });
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledTimes(1);
    }, { timeout: 5000 });

    // User keeps typing V2 while V1 save is still in flight
    fireEvent.change(editor, { target: { value: '草稿 V2 最新输入' } });

    // V1 settles with JOURNAL_CONFLICT -> conflict snapshot must preserve V2, NOT roll back to V1
    await act(async () => {
      resolveInFlight({
        success: false,
        code: 'JOURNAL_CONFLICT',
        error: 'conflict',
        writeConflict: {
          kind: 'concurrent-edit',
          date: '2026-03-18',
          latestContent: '外部修改版本',
          latestUpdatedAt: '2026-03-18T12:00:05.000Z',
          latestSha256: 'sha-ext-v2',
          detectedAt: '2026-03-18T12:00:06.000Z',
        },
      });
      await Promise.resolve();
    });

    expect(await screen.findByTestId('home-journal-conflict-bar')).toBeInTheDocument();

    // External broadcast arrives -> editor must keep V2, not revert to V1
    act(() => {
      window.dispatchEvent(
        new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'journals',
            value: {
              '2026-03-18': {
                date: '2026-03-18',
                lifeLog: '外部修改版本',
                updatedAt: '2026-03-18T12:00:05.000Z',
              },
            },
          },
        }),
      );
    });
    expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('草稿 V2 最新输入');

    upsertEntryMock.mockResolvedValueOnce({
      success: true,
      journal: { date: '2026-03-18', lifeLog: '草稿 V2 最新输入' },
      journals: { '2026-03-18': { date: '2026-03-18', lifeLog: '草稿 V2 最新输入' } },
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
    });
    fireEvent.click(screen.getByTestId('home-journal-conflict-overwrite'));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenLastCalledWith(expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '草稿 V2 最新输入',
        forceOverwrite: true,
      }));
    });
  });

  it('short-circuits queued journal writes after JOURNAL_CONFLICT and preserves newer edits typed during overwrite-local', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await getPrimaryEditor();
    let resolveFirstSave!: (res: unknown) => void;
    upsertEntryMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFirstSave = resolve;
      }),
    );

    // 1) V1 starts saving (in flight)
    fireEvent.change(editor, { target: { value: '排队草稿 V1' } });
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledTimes(1);
    }, { timeout: 5000 });

    // 2) V2 changes and waits past 400ms debounce so a 2nd write is queued behind V1 in journalSaveQueueRef
    fireEvent.change(editor, { target: { value: '排队草稿 V2' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 460));
    });

    // 3) V1 settles with JOURNAL_CONFLICT -> queued V2 MUST short-circuit without calling upsertEntryMock again
    await act(async () => {
      resolveFirstSave({
        success: false,
        code: 'JOURNAL_CONFLICT',
        error: 'conflict',
        writeConflict: {
          kind: 'concurrent-edit',
          date: '2026-03-18',
          latestContent: '外部修改版本',
          latestUpdatedAt: '2026-03-18T12:00:05.000Z',
          latestSha256: 'sha-ext-q',
          detectedAt: '2026-03-18T12:00:06.000Z',
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(await screen.findByTestId('home-journal-conflict-bar')).toBeInTheDocument();
    expect(upsertEntryMock).toHaveBeenCalledTimes(1);

    // 4) Start overwrite-local, then type V3 while overwrite-local is in flight -> V3 must NOT be lost
    let resolveOverwrite!: (res: unknown) => void;
    upsertEntryMock
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveOverwrite = resolve;
        }),
      )
      .mockResolvedValueOnce({
        success: true,
        journal: { date: '2026-03-18', lifeLog: '覆盖期间补写的 V3' },
        journals: { '2026-03-18': { date: '2026-03-18', lifeLog: '覆盖期间补写的 V3' } },
        filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      });

    fireEvent.click(screen.getByTestId('home-journal-conflict-overwrite'));
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledTimes(2);
    });

    fireEvent.change(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0], {
      target: { value: '覆盖期间补写的 V3' },
    });

    await act(async () => {
      resolveOverwrite({
        success: true,
        journal: { date: '2026-03-18', lifeLog: '排队草稿 V2' },
        journals: { '2026-03-18': { date: '2026-03-18', lifeLog: '排队草稿 V2' } },
        filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenLastCalledWith(expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '覆盖期间补写的 V3',
      }));
    }, { timeout: 5000 });
    expect(screen.getAllByRole('textbox', { name: '今日记录编辑器' })[0]).toHaveValue('覆盖期间补写的 V3');
  });
});
