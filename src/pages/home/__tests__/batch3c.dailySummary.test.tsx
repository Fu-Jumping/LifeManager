import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TomorrowPlanningModal from '../../../components/TomorrowPlanningModal';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import {
  createInitialExternalAgentLeaseState,
  resetExternalAgentLeaseStateForTests,
  setExternalAgentLeaseState,
} from '../../../services/externalAgentLeaseState';
import { mergeSettings } from '../../../shared/settings';
import type { DBData, Task } from '../../../types';
import { parsePureCalendarDateParts } from '../../../utils/logicalDate';
import { isRegularTaskVisibleOnDate } from '../../../utils/taskDateVisibility';
import { getGreetingMessage } from '../../../utils/timeUtils';
import DailySummary from '../../DailySummary';
import HomeDietCard from '../HomeDietCard';
import HomeJournalCard from '../HomeJournalCard';
import { buildHomeSummaryModel, formatHomeClock } from '../homeModel';

const ANCHOR_ISO = '2026-12-26T10:00:00';
const ANCHOR_DATE = '2026-12-26';

const createEmptyDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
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
  dietFavorites: [],
  waterRecords: [],
  settings: mergeSettings(undefined),
  ...overrides,
});

const {
  dbState,
  getDbMock,
  updateDbMock,
  writeDbMock,
  upsertEntryMock,
} = vi.hoisted(() => ({
  dbState: {
    current: null as DBData | null,
  },
  getDbMock: vi.fn<() => Promise<DBData>>(),
  updateDbMock: vi.fn<(key: keyof DBData, value: unknown) => Promise<DBData>>(),
  writeDbMock: vi.fn<(patch: Partial<DBData>) => Promise<DBData>>(),
  upsertEntryMock: vi.fn(),
}));

vi.mock('../../../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/db')>();
  return {
    ...actual,
    getDB: () => getDbMock(),
    updateDB: (key: keyof DBData, value: unknown) => updateDbMock(key, value),
    writeDB: (patch: Partial<DBData>) => writeDbMock(patch),
  };
});

vi.mock('../../../services/journalLibrary', () => ({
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

vi.mock('../../../hooks/useAphorism', () => ({
  useDailyQuote: () => '保持稳步推进。',
}));

vi.mock('../../../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    readOnly,
  }: {
    value?: string;
    onChange?: (val?: string) => void;
    readOnly?: boolean;
  }) => (
    <textarea
      aria-label="今日记录编辑器"
      value={value ?? ''}
      readOnly={Boolean(readOnly)}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

const makeTask = (overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => ({
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

describe('Batch 3C — Daily Summary & Home', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(ANCHOR_ISO));
    localStorage.clear();
    resetExternalAgentLeaseStateForTests();
    dbState.current = createEmptyDb();
    vi.clearAllMocks();

    getDbMock.mockImplementation(async () => dbState.current ?? createEmptyDb());
    updateDbMock.mockImplementation(async (key, value) => {
      const next = {
        ...(dbState.current ?? createEmptyDb()),
        [key]: value,
      };
      dbState.current = next;
      return next;
    });
    writeDbMock.mockImplementation(async (patch) => {
      const next = {
        ...(dbState.current ?? createEmptyDb()),
        ...patch,
      };
      dbState.current = next;
      return next;
    });
    upsertEntryMock.mockImplementation(async ({ date, content }: { date: string; content: string }) => ({
      success: true,
      journal: {
        date,
        lifeLog: content,
        updatedAt: new Date().toISOString(),
      },
    }));
  });

  afterEach(() => {
    cleanup();
    resetExternalAgentLeaseStateForTests();
    vi.useRealTimers();
  });

  describe('AUD-224: HomeDietCard water trend visibility & HomeJournalCard ordered list preview', () => {
    it('hides trend icon at 0 mL and renders it when waterAmount > 0', () => {
      const { container, rerender } = render(
        <HomeDietCard
          view={{
            waterAmount: 0,
            waterGoal: 2000,
            waterPercent: 0,
            cupCount: 8,
            filledCups: 0,
            meals: [],
            hiddenMealCount: 0,
          }}
          onOpenHealth={() => undefined}
        />,
      );

      expect(container.querySelector('.lm-home-diet__trend')).toBeNull();

      rerender(
        <HomeDietCard
          view={{
            waterAmount: 600,
            waterGoal: 2000,
            waterPercent: 30,
            cupCount: 8,
            filledCups: 2,
            meals: [],
            hiddenMealCount: 0,
          }}
          onOpenHealth={() => undefined}
        />,
      );

      expect(container.querySelector('.lm-home-diet__trend')).not.toBeNull();
    });

    it('renders sequential 1., 2. markers for ordered lists alongside ul bullets and inline formatting', () => {
      render(
        <HomeJournalCard
          modalOpen
          view={{
            value: [
              '1. 完成**重点**复盘',
              '2. 整理*笔记*与 `code`',
              '- 普通无序条目',
              '1. 新一段第一项',
              '2. 新一段第二项',
            ].join('\n'),
            chars: 40,
            updatedLabel: '10:00',
          }}
          onChange={() => undefined}
          onExpand={() => undefined}
          onExport={() => undefined}
          onClear={() => undefined}
          onTemplate={() => undefined}
        />,
      );

      const preview = screen.getByTestId('home-journal-preview');
      expect(preview.textContent).toContain('1.');
      expect(preview.textContent).toContain('2.');
      expect(preview.textContent).toContain('·');
      expect(preview.querySelector('strong')?.textContent).toBe('重点');
      expect(preview.querySelector('em')?.textContent).toBe('笔记');
      expect(preview.querySelector('code')?.textContent).toBe('code');

      const listRows = Array.from(preview.querySelectorAll('.lm-home-journal__preview-list-item'));
      const texts = listRows.map((el) => el.textContent?.trim() ?? '');
      expect(texts).toHaveLength(5);
      expect(texts[0]).toMatch(/^1\.\s/);
      expect(texts[1]).toMatch(/^2\.\s/);
      expect(texts[2]).toMatch(/^·\s/);
      expect(texts[3]).toMatch(/^1\.\s/);
      expect(texts[4]).toMatch(/^2\.\s/);
    });

    it('uses defined Paper tokens for hr, code, and table blocks in HomeJournalCard preview', () => {
      render(
        <HomeJournalCard
          modalOpen
          view={{
            value: [
              '---',
              '```ts',
              'const x = 1;',
              '```',
              '| 列1 | 列2 |',
              '| --- | --- |',
              '| 值1 | 值2 |',
            ].join('\n'),
            chars: 20,
            updatedLabel: '10:00',
          }}
          onChange={() => undefined}
          onExpand={() => undefined}
          onExport={() => undefined}
          onClear={() => undefined}
          onTemplate={() => undefined}
        />,
      );

      const preview = screen.getByTestId('home-journal-preview');
      const hr = preview.querySelector('hr');
      const pre = preview.querySelector('pre');
      const th = preview.querySelector('th');
      const td = preview.querySelector('td');
      expect(hr?.getAttribute('style') ?? '').toContain('var(--lm-paper-line)');
      expect(pre?.getAttribute('style') ?? '').toContain('var(--lm-paper-surface-subtle)');
      expect(pre?.getAttribute('style') ?? '').toContain('var(--lm-paper-line)');
      expect(th?.getAttribute('style') ?? '').toContain('var(--lm-paper-surface-subtle)');
      expect(th?.getAttribute('style') ?? '').toContain('var(--lm-paper-line)');
      expect(td?.getAttribute('style') ?? '').toContain('var(--lm-paper-line)');
      expect(preview.innerHTML).not.toContain('--lm-paper-line-soft');
      expect(preview.innerHTML).not.toContain('--lm-paper-inset-bg');
    });

    it('counts visible Markdown characters consistently inside expanded HomeJournalModal', async () => {
      dbState.current = createEmptyDb({
        journals: {
          [ANCHOR_DATE]: {
            date: ANCHOR_DATE,
            lifeLog: '**加粗**',
            updatedAt: '2026-12-26T09:00:00.000Z',
          },
        },
      });

      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      const expandBtn = await screen.findByTestId('home-journal-expand');
      fireEvent.click(expandBtn);

      const modal = await screen.findByTestId('home-journal-modal');
      expect(modal).toHaveTextContent('2 字');
      expect(modal).not.toHaveTextContent('6 字');
    });
  });

  describe('AUD-235: formatHomeClock validation & buildHomeSummaryModel invalid currentDate guard', () => {
    it('rejects out-of-range clock strings and accepts valid ones', () => {
      expect(formatHomeClock('99:99')).toBe('');
      expect(formatHomeClock('25:70')).toBe('');
      expect(formatHomeClock('9:05')).toBe('09:05');
    });

    it('returns safe non-NaN labels without wall-clock fallback when currentDate is invalid', () => {
      const db = createEmptyDb();
      for (const invalidDate of ['invalid', '2026-02-31']) {
        const model = buildHomeSummaryModel(db, invalidDate, undefined, { logicalToday: invalidDate });
        expect(model.dateLabel).toBe('日期无效');
        expect(model.weekdayLabel).toBe('');
        expect(model.weekLabel).toBe('');
        expect(model.dateLabel).not.toContain('NaN');
        expect(model.weekLabel).not.toContain('NaN');
        expect(model.dateLabel).not.toContain('2026 年 12 月 26 日');
        expect(model.metrics.planCount).toBe(0);
      }
    });
  });

  describe('AUD-243: TomorrowPlanningModal async settings guard, DB_UPDATED_EVENT, range tasks & close reset', () => {
    it('waits for settings before rendering tomorrow date and recovers cleanly when getDB rejects', async () => {
      vi.setSystemTime(new Date('2026-12-26T02:00:00'));

      let resolveDb: ((db: DBData) => void) | null = null;
      getDbMock.mockImplementationOnce(
        () => new Promise<DBData>((resolve) => {
          resolveDb = resolve;
        }),
      );

      const { rerender } = render(
        <AntdApp>
          <TomorrowPlanningModal
            visible
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );

      // Should not flicker wrong physical tomorrow (2026-12-27) while settings are pending
      expect(screen.queryByText(/2026-12-27/)).not.toBeInTheDocument();
      expect(screen.getByTestId('tomorrow-plan-loading')).toBeInTheDocument();

      await act(async () => {
        resolveDb?.(createEmptyDb({
          settings: mergeSettings({ schedule: { dayStartHour: 4 } }),
        }));
      });

      await waitFor(() => {
        expect(screen.queryByTestId('tomorrow-plan-loading')).not.toBeInTheDocument();
      });
      // At 02:00 with dayStartHour: 4, logicalToday is 2026-12-25 so tomorrow is 2026-12-26
      expect(screen.getByText('明日计划 (2026-12-26)')).toBeInTheDocument();

      // Reopen with rejected getDB -> recovers out of loading state
      getDbMock.mockRejectedValueOnce(new Error('load failed'));
      rerender(
        <AntdApp>
          <TomorrowPlanningModal
            visible={false}
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );
      rerender(
        <AntdApp>
          <TomorrowPlanningModal
            visible
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.queryByTestId('tomorrow-plan-loading')).not.toBeInTheDocument();
      });
    });

    it('ignores stale first fetchTasks finally when reopened before slow request settles', async () => {
      vi.setSystemTime(new Date('2026-12-26T02:00:00'));

      let resolveFirst: ((db: DBData) => void) | null = null;
      let resolveSecond: ((db: DBData) => void) | null = null;
      getDbMock
        .mockImplementationOnce(
          () => new Promise<DBData>((resolve) => {
            resolveFirst = resolve;
          }),
        )
        .mockImplementationOnce(
          () => new Promise<DBData>((resolve) => {
            resolveSecond = resolve;
          }),
        );

      const { rerender } = render(
        <AntdApp>
          <TomorrowPlanningModal
            visible
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );

      expect(screen.getByTestId('tomorrow-plan-loading')).toBeInTheDocument();

      // Close and quickly reopen while the first getDB() call is still pending
      rerender(
        <AntdApp>
          <TomorrowPlanningModal
            visible={false}
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );
      rerender(
        <AntdApp>
          <TomorrowPlanningModal
            visible
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );

      expect(screen.getByTestId('tomorrow-plan-loading')).toBeInTheDocument();

      // Stale first request settles -> must NOT prematurely exit loading before second request finishes
      await act(async () => {
        resolveFirst?.(createEmptyDb({
          settings: mergeSettings({ schedule: { dayStartHour: 0 } }),
        }));
        await Promise.resolve();
      });

      expect(screen.getByTestId('tomorrow-plan-loading')).toBeInTheDocument();
      expect(screen.queryByText(/2026-12-27/)).not.toBeInTheDocument();

      // Fresh second request settles with dayStartHour: 4 -> displays logical tomorrow (2026-12-26)
      await act(async () => {
        resolveSecond?.(createEmptyDb({
          settings: mergeSettings({ schedule: { dayStartHour: 4 } }),
        }));
      });

      await waitFor(() => {
        expect(screen.queryByTestId('tomorrow-plan-loading')).not.toBeInTheDocument();
      });
      expect(screen.getByText('明日计划 (2026-12-26)')).toBeInTheDocument();
    });

    it('syncs on DB_UPDATED_EVENT, handles same-day/degenerate range tasks without pool duplication, and resets nested modal on close', async () => {
      const targetTomorrow = '2026-12-27';
      const sameDayRangeTask = makeTask({
        id: 'range-same-day',
        title: '同日范围任务',
        dateMode: 'range',
        planDate: targetTomorrow,
        startDate: targetTomorrow,
        endDate: targetTomorrow,
      });
      const degenerateRangeTask = makeTask({
        id: 'range-degenerate',
        title: '缺起点范围任务',
        dateMode: 'range',
        endDate: targetTomorrow,
      });
      const multiDayRangeTask = makeTask({
        id: 'range-multi-day',
        title: '真正跨天任务',
        dateMode: 'range',
        startDate: '2026-12-26',
        endDate: '2026-12-28',
      });

      dbState.current = createEmptyDb({
        tasks: [sameDayRangeTask, degenerateRangeTask, multiDayRangeTask],
      });

      const { rerender } = render(
        <AntdApp>
          <TomorrowPlanningModal
            visible
            targetDate={targetTomorrow}
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByText('同日范围任务')).toBeInTheDocument();
      });
      expect(screen.getByTestId(`tomorrow-plan-remove-${sameDayRangeTask.id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`tomorrow-plan-remove-${degenerateRangeTask.id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`tomorrow-plan-readonly-${multiDayRangeTask.id}`)).toBeInTheDocument();

      // Open task pool and ensure neither same-day nor degenerate range tasks are duplicated in pool
      fireEvent.click(screen.getByTestId('tomorrow-plan-open-pool'));
      expect(screen.getAllByText('同日范围任务')).toHaveLength(1);
      expect(screen.getAllByText('缺起点范围任务')).toHaveLength(1);

      // Remove same-day range task -> converts cleanly out of tomorrow plan into pool
      fireEvent.click(screen.getByTestId(`tomorrow-plan-remove-${sameDayRangeTask.id}`));
      await waitFor(() => {
        const stored = dbState.current?.tasks.find((item) => item.id === sameDayRangeTask.id);
        expect(stored?.dateMode).toBe('single');
        expect(stored?.planDate).toBeUndefined();
      });

      // DB_UPDATED_EVENT pushes a new task while modal is open
      const pushedTask = makeTask({
        id: 'task-pushed-event',
        title: '外部广播新任务',
        dateMode: 'single',
        planDate: targetTomorrow,
        startDate: targetTomorrow,
      });
      act(() => {
        window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
          detail: {
            key: 'tasks',
            value: [...(dbState.current?.tasks ?? []), pushedTask],
          },
        }));
      });
      await waitFor(() => {
        expect(screen.getByText('外部广播新任务')).toBeInTheDocument();
      });

      // Open nested add-task modal, fill title, close TomorrowPlanningModal, then reopen -> reset cleanly
      fireEvent.click(screen.getByRole('button', { name: /添加新任务/ }));
      const addDialog = await screen.findByTestId('tomorrow-add-task-paper-modal');
      const titleInput = within(addDialog).getByLabelText('任务名称');
      fireEvent.change(titleInput, { target: { value: '未保存草稿' } });
      expect((titleInput as HTMLInputElement).value).toBe('未保存草稿');

      rerender(
        <AntdApp>
          <TomorrowPlanningModal
            visible={false}
            targetDate={targetTomorrow}
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );
      rerender(
        <AntdApp>
          <TomorrowPlanningModal
            visible
            targetDate={targetTomorrow}
            onCancel={() => undefined}
            onSuccess={() => undefined}
          />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.queryByTestId('tomorrow-add-task-paper-modal')).not.toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: /添加新任务/ }));
      const reopenedAddDialog = await screen.findByTestId('tomorrow-add-task-paper-modal');
      expect((within(reopenedAddDialog).getByLabelText('任务名称') as HTMLInputElement).value).toBe('');
    });
  });

  describe('AUD-244: year 0000-0099 date parsing & archived task visibility', () => {
    it('parses year 0050 dates without 1900 offset and excludes archived tasks', () => {
      expect(parsePureCalendarDateParts('0050-01-01')).toEqual({
        year: 50,
        month: 1,
        day: 1,
      });

      const archivedTask = makeTask({
        id: 'archived-1',
        title: '已归档任务',
        planDate: ANCHOR_DATE,
        startDate: ANCHOR_DATE,
        archived: true,
      });
      expect(isRegularTaskVisibleOnDate(archivedTask, ANCHOR_DATE)).toBe(false);
    });
  });

  describe('AUD-274: tone fallback, single export error toast & lease retry recovery', () => {
    it('falls back safely when companion.tone is invalid', () => {
      const settings = mergeSettings(undefined);
      const invalidSettings = {
        ...settings,
        companion: {
          ...settings.companion,
          tone: 'unknown_tone' as never,
        },
      };
      const result = getGreetingMessage('小明', invalidSettings, {
        now: new Date(ANCHOR_ISO),
      });
      expect(result.greeting.length).toBeGreaterThan(0);
      expect(result.supportingText.length).toBeGreaterThan(0);
    });

    it('emits only a single error toast when export save fails and retries auto-init after external lease clears', async () => {
      dbState.current = createEmptyDb({
        journals: {
          [ANCHOR_DATE]: {
            date: ANCHOR_DATE,
            lifeLog: '初始记录',
            updatedAt: '2026-12-26T09:00:00.000Z',
          },
        },
      });

      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      const editor = await screen.findByLabelText('今日记录编辑器');
      upsertEntryMock.mockRejectedValueOnce(new Error('disk full'));
      fireEvent.change(editor, { target: { value: '未保存的新正文' } });

      fireEvent.click(screen.getByTestId('home-export-summary-image'));

      await waitFor(() => {
        expect(upsertEntryMock).toHaveBeenCalledTimes(1);
      });

      await waitFor(() => {
        const notices = document.querySelectorAll('.ant-message-error');
        expect(notices.length).toBe(1);
      });
    });

    it('does not lock failedAutoInitDatesRef permanently when auto-init fails due to external write lease', async () => {
      dbState.current = createEmptyDb({
        journals: {},
        settings: mergeSettings({
          dailySummary: {
            journalTemplates: {
              version: 3,
              autoApplyOnNewDay: true,
              defaultTemplateId: 'preset-morning-three',
              customTemplates: [],
            },
          },
        }),
      });

      const leaseError = Object.assign(new Error('只读观战模式：外部写入占用'), {
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      upsertEntryMock.mockRejectedValueOnce(leaseError);

      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(upsertEntryMock).toHaveBeenCalledTimes(1);
      });

      // Lease activates then clears -> DailySummary clears failedAutoInitDatesRef and retries successfully
      act(() => {
        setExternalAgentLeaseState({
          ...createInitialExternalAgentLeaseState(),
          mode: 'active_write_lease',
          leaseId: 'lease-1',
          clientId: 'codex',
        });
      });
      act(() => {
        setExternalAgentLeaseState(createInitialExternalAgentLeaseState());
      });

      await waitFor(() => {
        expect(upsertEntryMock).toHaveBeenCalledTimes(2);
      });
    });
  });

  describe('AUD-286: useLogicalToday async onBeforeDateChange & drift timer reschedule', () => {
    it('awaits async onBeforeDateChange before updating logicalToday and reschedules boundary timer on drift rollover', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-26T23:59:30'));

      let resolveBeforeChange: (() => void) | null = null;
      let useAsyncOnChange = true;
      const beforeChangeCalls: Array<[string, string]> = [];
      const onBeforeDateChange = vi.fn<(prev: string, next: string) => void | Promise<void>>((prev, next) => {
        beforeChangeCalls.push([prev, next]);
        if (!useAsyncOnChange) {
          return undefined;
        }
        return new Promise<void>((resolve) => {
          resolveBeforeChange = resolve;
        });
      });

      const { result, unmount } = renderHook(() =>
        useLogicalToday(0, { onBeforeDateChange }),
      );

      expect(result.current).toBe('2026-12-26');

      // Advance past midnight (boundary timer is 30s + 50ms)
      await act(async () => {
        vi.advanceTimersByTime(31_000);
      });

      expect(onBeforeDateChange).toHaveBeenCalledWith('2026-12-26', '2026-12-27');
      // Must wait until Promise settles before changing logicalToday
      expect(result.current).toBe('2026-12-26');

      await act(async () => {
        resolveBeforeChange?.();
        await Promise.resolve();
      });

      expect(result.current).toBe('2026-12-27');

      // Now simulate system sleep jump past 2026-12-28 00:05:00 and let driftIntervalId (60s) detect it
      useAsyncOnChange = false;
      vi.setSystemTime(new Date('2026-12-28T00:05:00'));

      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });

      expect(result.current).toBe('2026-12-28');
      expect(beforeChangeCalls).toContainEqual(['2026-12-27', '2026-12-28']);

      // Confirm next boundary timer was rescheduled cleanly to 2026-12-29 00:00:00 (not firing immediately)
      const countAfterDrift = onBeforeDateChange.mock.calls.length;
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(onBeforeDateChange.mock.calls.length).toBe(countAfterDrift);

      unmount();
    });
  });
});
