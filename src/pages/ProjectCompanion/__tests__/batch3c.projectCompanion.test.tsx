import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HabitForm from '../../../components/HabitForm';
import ProgressTaskItem from '../../../components/ProgressTaskItem';
import CountdownFormModal from '../../../components/countdown/CountdownFormModal';
import { countdownRepository } from '../../../repositories/countdownRepository';
import { migrateLegacyTaskLogsToRecords } from '../../../services/progressRecords';
import { mergeSettings } from '../../../shared/settings';
import type { Countdown, DBData, Habit, Task } from '../../../types';
import { isHabitDueOnDate } from '../../../utils/habitSchedule';
import CountdownTimer from '../../CountdownTimer';
import CountdownTimerScene, { ALL_COUNTDOWN_CATEGORY } from '../../CountdownTimer/CountdownTimerScene';
import ProjectCompanionProgressView from '../components/ProjectCompanionProgressView';
import ProjectQuickEditModal from '../components/ProjectQuickEditModal';
import { ProjectCompanionToastContext } from '../pcToastContext';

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
  readCountdownsMock,
  applyTaskProgressMock,
} = vi.hoisted(() => ({
  dbState: {
    current: null as DBData | null,
  },
  getDbMock: vi.fn<() => Promise<DBData>>(),
  updateDbMock: vi.fn<(key: keyof DBData, value: unknown) => Promise<DBData>>(),
  readCountdownsMock: vi.fn<() => Promise<Countdown[]>>(),
  applyTaskProgressMock: vi.fn(),
}));

vi.mock('../../../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/db')>();
  return {
    ...actual,
    getDB: () => getDbMock(),
    updateDB: (key: keyof DBData, value: unknown) => updateDbMock(key, value),
  };
});

vi.mock('../../../repositories/countdownRepository', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../repositories/countdownRepository')>();
  return {
    ...actual,
    countdownRepository: {
      ...actual.countdownRepository,
      readAll: () => readCountdownsMock(),
    },
  };
});

vi.mock('../../../commands/taskProgress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../commands/taskProgress')>();
  return {
    ...actual,
    applyTaskProgress: (...args: Parameters<typeof actual.applyTaskProgress>) =>
      applyTaskProgressMock(...args),
  };
});

const makeProjectTask = (overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => ({
  status: 'todo',
  dateMode: 'progress',
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  projectMeta: { kind: 'stage', status: 'in_progress' },
  progressConfig: { type: 'count', total: 10, currentCount: 2, unit: '次' },
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const makeCountdown = (overrides: Partial<Countdown> & Pick<Countdown, 'id' | 'title' | 'targetDate' | 'category'>): Countdown => ({
  isAllDay: true,
  repeatYearly: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const makeHabit = (overrides: Partial<Habit> & Pick<Habit, 'id' | 'title'>): Habit => ({
  type: 'boolean',
  goal: 1,
  unit: '',
  frequency: { type: 'daily' },
  archived: false,
  createdAt: '2026-12-20T01:00:00.000Z',
  updatedAt: '2026-12-20T01:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('Batch 3C — Project Companion, Habits & Countdowns', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(ANCHOR_ISO));
    localStorage.clear();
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
    readCountdownsMock.mockImplementation(async () => dbState.current?.countdowns ?? []);
    applyTaskProgressMock.mockImplementation(async () => ({
      changed: true,
      record: {
        id: 'rec-new',
        taskId: 'proj-1',
        date: ANCHOR_DATE,
        unitType: 'count',
        delta: 1,
        source: 'manager',
        createdAt: ANCHOR_ISO,
      },
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  describe('AUD-211: CountdownTimer unmount guard & migrateLegacyTaskLogsToRecords finite validation', () => {
    it('suppresses state update and error toast when CountdownTimer unmounts before rejected fetch resolves', async () => {
      let rejectRead: ((err: Error) => void) | null = null;
      readCountdownsMock.mockImplementationOnce(
        () => new Promise<Countdown[]>((_, reject) => {
          rejectRead = reject;
        }),
      );
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const { unmount } = render(
        <AntdApp>
          <CountdownTimer />
        </AntdApp>,
      );

      expect(countdownRepository.readAll).toBeDefined();
      unmount();

      await act(async () => {
        rejectRead?.(new Error('countdown load failed'));
        await Promise.resolve();
      });

      expect(screen.queryByText('加载倒数日失败，请重试')).not.toBeInTheDocument();
      consoleErrorSpy.mockRestore();
    });

    it('skips null/empty/boolean/NaN/Infinity legacy log values without mutating existingIds or emitting 0-delta records', () => {
      const badLogs = [
        { date: '2026-12-20', value: null, absoluteValue: 0, timestamp: 1700000001000 },
        { date: '2026-12-20', value: '', absoluteValue: 0, timestamp: 1700000002000 },
        { date: '2026-12-20', value: '   ', absoluteValue: 0, timestamp: 1700000003000 },
        { date: '2026-12-20', value: false, absoluteValue: 0, timestamp: 1700000004000 },
        { date: '2026-12-20', value: Number.NaN, absoluteValue: 0, timestamp: 1700000005000 },
        { date: '2026-12-20', value: Number.POSITIVE_INFINITY, absoluteValue: 0, timestamp: 1700000006000 },
        { date: '2026-12-20', value: 2.5, absoluteValue: 2.5, timestamp: 1700000007000 },
      ] as unknown as NonNullable<Task['progressConfig']>['logs'];

      const countBadLogs = [
        { date: '2026-12-20', value: '', absoluteValue: 0, timestamp: 1700000008000 },
        { date: '2026-12-20', value: 3, absoluteValue: 3, timestamp: 1700000008000 },
      ] as unknown as NonNullable<Task['progressConfig']>['logs'];

      const hourTask = makeProjectTask({
        id: 'hour-proj',
        title: '小时项目',
        progressConfig: {
          type: 'time',
          total: 20,
          unit: '小时',
          currentCount: 0,
          logs: badLogs,
        },
      });
      const countTask = makeProjectTask({
        id: 'count-proj',
        title: '计数项目',
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '次',
          currentCount: 0,
          logs: countBadLogs,
        },
      });

      const migrated = migrateLegacyTaskLogsToRecords(createEmptyDb({
        tasks: [hourTask, countTask],
        progressRecords: [],
      }));

      const records = migrated.progressRecords ?? [];
      expect(records).toHaveLength(2);
      expect(records.every((r) => Number.isFinite(r.delta) && r.delta > 0)).toBe(true);
      expect(records.find((r) => r.taskId === 'hour-proj')?.delta).toBe(150);
      expect(records.find((r) => r.taskId === 'count-proj')?.delta).toBe(3);
    });
  });

  describe('AUD-230: ProjectQuickEditModal idle useLogicalToday & empty CountdownTimerScene interval', () => {
    it('disables useLogicalToday boundary timers when ProjectQuickEditModal is closed', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(ANCHOR_ISO));

      const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
      const setIntervalSpy = vi.spyOn(window, 'setInterval');

      const { rerender, unmount } = render(
        <AntdApp>
          <ProjectQuickEditModal
            open={false}
            dayStartHour={0}
            onClose={() => undefined}
            onSaved={() => undefined}
          />
        </AntdApp>,
      );

      // With open={false}, useLogicalToday({ enabled: false }) must not schedule boundary/drift timers
      const longTimeoutCallsClosed = setTimeoutSpy.mock.calls.filter(
        ([, delay]) => typeof delay === 'number' && delay >= 1000,
      );
      expect(longTimeoutCallsClosed).toHaveLength(0);
      expect(setIntervalSpy).not.toHaveBeenCalled();

      rerender(
        <AntdApp>
          <ProjectQuickEditModal
            open
            dayStartHour={0}
            onClose={() => undefined}
            onSaved={() => undefined}
          />
        </AntdApp>,
      );

      const longTimeoutCallsOpen = setTimeoutSpy.mock.calls.filter(
        ([, delay]) => typeof delay === 'number' && delay >= 1000,
      );
      expect(longTimeoutCallsOpen.length).toBeGreaterThan(0);
      expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 60_000);
      unmount();
    });

    it('skips 1s setInterval in CountdownTimerScene when countdowns.length === 0', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(ANCHOR_ISO));
      const setIntervalSpy = vi.spyOn(window, 'setInterval');

      const { rerender, unmount } = render(
        <CountdownTimerScene
          countdowns={[]}
          filteredCountdowns={[]}
          settings={mergeSettings(undefined)}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={() => undefined}
          onAdd={() => undefined}
          onEdit={() => undefined}
          onDelete={() => undefined}
          active
        />,
      );

      expect(setIntervalSpy).not.toHaveBeenCalled();

      const item = makeCountdown({
        id: 'cd-1',
        title: '考试',
        targetDate: '2026-12-30',
        category: 'Exam',
      });
      rerender(
        <CountdownTimerScene
          countdowns={[item]}
          filteredCountdowns={[item]}
          settings={mergeSettings(undefined)}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={() => undefined}
          onAdd={() => undefined}
          onEdit={() => undefined}
          onDelete={() => undefined}
          active
        />,
      );

      expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 1000);
      unmount();
    });
  });

  describe('AUD-256: zero-target project guard, KPI/detail labels, & custom 其他 category dedupe', () => {
    it('blocks zero-target project advancement via UI and form submit, shows 共 N 个项目 & 项目详情', async () => {
      const zeroTargetTask = makeProjectTask({
        id: 'proj-zero',
        title: '待补全目标项目',
        progressConfig: { type: 'count', total: 0, currentCount: 0, unit: '次' },
      });
      const showToast = vi.fn();

      const { container } = render(
        <AntdApp>
          <ProjectCompanionToastContext.Provider value={showToast}>
            <ProjectCompanionProgressView
              tasks={[zeroTargetTask]}
              progressRecords={[]}
              onTaskRefresh={() => undefined}
              onView={() => undefined}
              onCreateProject={() => undefined}
              onEditProject={() => undefined}
              logicalTodayStr={ANCHOR_DATE}
            />
          </ProjectCompanionToastContext.Provider>
        </AntdApp>,
      );

      expect(screen.getByText('共 1 个项目')).toBeInTheDocument();
      expect(screen.queryByText(/个阶段项目/)).not.toBeInTheDocument();
      expect(screen.getByText('目标未设置')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /项目详情/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '编辑项目' })).not.toBeInTheDocument();

      expect(screen.getByTestId(`project-companion-quick-advance-${zeroTargetTask.id}`)).toBeDisabled();
      const rowAdvanceGroup = container.querySelector('.pc-proj-advance-group') as HTMLElement;
      expect(rowAdvanceGroup).not.toBeNull();
      within(rowAdvanceGroup).getAllByRole('button').forEach((btn) => {
        expect(btn).toBeDisabled();
      });
      const detailAdvanceGroup = screen.getByTestId('project-companion-detail-quick-advance-group');
      within(detailAdvanceGroup).getAllByRole('button').forEach((btn) => {
        expect(btn).toBeDisabled();
      });

      const noteForm = container.querySelector('.pc-note-bar') as HTMLFormElement;
      expect(noteForm).not.toBeNull();
      await act(async () => {
        fireEvent.submit(noteForm);
      });

      expect(applyTaskProgressMock).not.toHaveBeenCalled();
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('目标总量无效'));
    });

    it('normalizes custom 其他 to Other on save and disambiguates legacy 其他 in CountdownTimerScene rail', async () => {
      const onSave = vi.fn();
      const { unmount } = render(
        <AntdApp>
          <CountdownFormModal
            open
            onClose={() => undefined}
            onSave={onSave}
          />
        </AntdApp>,
      );

      fireEvent.change(screen.getByLabelText('标题'), { target: { value: '自定义测试' } });
      // Select "其他" category
      const categoryCombo = screen.getByRole('combobox');
      fireEvent.mouseDown(categoryCombo);
      const otherOption = await screen.findByTitle('其他');
      fireEvent.click(otherOption);

      const customInput = await screen.findByPlaceholderText(/自定义分类/);
      fireEvent.change(customInput, { target: { value: '  其他  ' } });
      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledTimes(1);
      });
      expect(onSave.mock.calls[0]?.[0]?.category).toBe('Other');
      unmount();

      // Now verify rail disambiguates 'Other' and legacy '其他'
      const railRoot = document.createElement('div');
      document.body.appendChild(railRoot);
      const itemStandard = makeCountdown({
        id: 'cd-std',
        title: '标准其他',
        targetDate: '2026-12-28',
        category: 'Other',
      });
      const itemLegacy = makeCountdown({
        id: 'cd-legacy',
        title: '历史自定义其他',
        targetDate: '2026-12-29',
        category: '其他',
      });

      render(
        <CountdownTimerScene
          countdowns={[itemStandard, itemLegacy]}
          filteredCountdowns={[itemStandard, itemLegacy]}
          settings={mergeSettings(undefined)}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={() => undefined}
          onAdd={() => undefined}
          onEdit={() => undefined}
          onDelete={() => undefined}
          railNode={railRoot}
          railVisible
        />,
      );

      expect(within(railRoot).getByText('其他')).toBeInTheDocument();
      expect(within(railRoot).getByText('其他（自定义）')).toBeInTheDocument();
      document.body.removeChild(railRoot);
    });
  });

  describe('AUD-268: habitSchedule integer interval, startDate anchor & timestamp vs logical Dayjs', () => {
    it('rejects fractional interval, keeps Habit.startDate stable across dayStartHour, and distinguishes timestamp vs logical Dayjs', () => {
      const fractionalHabit = makeHabit({
        id: 'h-frac',
        title: '小数间隔',
        frequency: { type: 'custom', interval: 1.9 },
        startDate: '2026-12-20',
      });
      expect(isHabitDueOnDate(fractionalHabit, '2026-12-20', 0)).toBe(false);
      expect(isHabitDueOnDate(fractionalHabit, '2026-12-21', 0)).toBe(false);

      const anchoredHabit = makeHabit({
        id: 'h-anchored',
        title: '每3天一次',
        frequency: { type: 'custom', interval: 3 },
        startDate: '2026-12-20',
        createdAt: '2026-12-20T01:00:00.000Z',
      });
      // Stable at both dayStartHour 0 and 4 because startDate is '2026-12-20'
      expect(isHabitDueOnDate(anchoredHabit, '2026-12-23', 0)).toBe(true);
      expect(isHabitDueOnDate(anchoredHabit, '2026-12-23', 4)).toBe(true);
      expect(isHabitDueOnDate(anchoredHabit, '2026-12-22', 4)).toBe(false);

      // Dayjs timestamp (02:00 with dayStartHour=4 -> logical 2026-12-25) vs logical midnight Dayjs (2026-12-26)
      const dueOn26 = makeHabit({
        id: 'h-26',
        title: '每6天',
        frequency: { type: 'custom', interval: 6 },
        startDate: '2026-12-20',
      });
      expect(isHabitDueOnDate(dueOn26, dayjs('2026-12-26'), 4, { targetDateKind: 'logical' })).toBe(true);
      expect(isHabitDueOnDate(dueOn26, dayjs('2026-12-26T02:00:00'), 4, { targetDateKind: 'timestamp' })).toBe(false);
      expect(isHabitDueOnDate(dueOn26, dayjs('2026-12-26T02:00:00'), 4)).toBe(false);
    });
  });

  describe('AUD-269: ProgressTaskItem count/day routing for { type: time, unit: 天 }', () => {
    it('renders count/day controls instead of time-supplement popover for { type: time, unit: 天 }', () => {
      const dayTimeTask = makeProjectTask({
        id: 'day-time-proj',
        title: '连续早起',
        progressConfig: {
          type: 'time',
          total: 30,
          currentCount: 5,
          unit: '天',
        },
      });

      const { container } = render(
        <AntdApp>
          <ProgressTaskItem
            task={dayTimeTask}
            onStartFocus={() => undefined}
            onUpdate={() => undefined}
          />
        </AntdApp>,
      );

      expect(container.querySelector('.progress-task-item__count-actions')).not.toBeNull();
      expect(container.querySelector('.progress-task-item__time-actions')).toBeNull();
      expect(screen.queryByLabelText('project-supplement-trigger')).not.toBeInTheDocument();
    });
  });

  describe('AUD-280: HabitForm unit & interval bounds, CountdownFormModal snapshot dirty check', () => {
    it('rejects whitespace unit and interval > 3650 in HabitForm', async () => {
      const onSave = vi.fn();
      render(
        <AntdApp>
          <HabitForm
            visible
            onCancel={() => undefined}
            onSave={onSave}
          />
        </AntdApp>,
      );

      fireEvent.change(screen.getByLabelText('习惯名称'), { target: { value: '背单词' } });

      // Switch type to count -> unit becomes required with whitespace check
      const selects = screen.getAllByRole('combobox');
      fireEvent.mouseDown(selects[0]!);
      fireEvent.click(await screen.findByText('计数 (次/个)'));

      const unitInput = screen.getByLabelText('单位');
      fireEvent.change(unitInput, { target: { value: '   ' } });
      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(screen.getByText('请输入单位')).toBeInTheDocument();
      }, { timeout: 5000 });
      expect(onSave).not.toHaveBeenCalled();

      // Fix unit, then switch frequency to custom -> interval max 3650
      fireEvent.change(unitInput, { target: { value: '个' } });
      fireEvent.mouseDown(selects[1]!);
      fireEvent.click(await screen.findByText('自定义间隔'));

      const intervalInput = await screen.findByLabelText('每隔几天');
      fireEvent.change(intervalInput, { target: { value: '4000' } });
      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        const errors = Array.from(document.querySelectorAll('.ant-form-item-explain-error')).map((el) => el.textContent);
        expect(errors).toContain('间隔天数不能超过 3650 天');
      }, { timeout: 5000 });
      expect(onSave).not.toHaveBeenCalled();

      // Set valid boundary 3650 -> saves cleanly
      fireEvent.change(intervalInput, { target: { value: '3650' } });
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
      await waitFor(() => {
        expect(onSave).toHaveBeenCalledTimes(1);
      }, { timeout: 5000 });
      expect(onSave.mock.calls[0]?.[0]?.frequency?.interval).toBe(3650);
    });

    it('closes CountdownFormModal without discard confirm when edited field is reverted to initial snapshot', async () => {
      const existing = makeCountdown({
        id: 'cd-revert',
        title: '初始标题',
        targetDate: '2026-12-30',
        category: 'Life',
        motto: '保持耐心',
      });
      const onClose = vi.fn();

      render(
        <AntdApp>
          <CountdownFormModal
            open
            countdown={existing}
            onClose={onClose}
            onSave={() => undefined}
          />
        </AntdApp>,
      );

      const titleInput = await screen.findByLabelText('标题');
      fireEvent.change(titleInput, { target: { value: '临时修改' } });
      fireEvent.change(titleInput, { target: { value: '初始标题' } });

      fireEvent.click(screen.getByRole('button', { name: '取消' }));

      expect(screen.queryByText('尚未保存修改，是否直接关闭？')).not.toBeInTheDocument();
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
