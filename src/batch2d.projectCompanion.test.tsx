import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, ProgressRecord, Task } from './types';

// 锚定测试基准时间（GUARDRAILS §2.9）
const ANCHOR_DATE = '2026-12-26';
const ANCHOR_NOW_ISO = '2026-12-26T10:00:00.000Z';

const mockApplyTaskProgress = vi.fn();
const mockSoftDeleteProgressRecord = vi.fn();
const mockSaveProjectTaskModeUpdate = vi.fn();

vi.mock('./commands/taskProgress', async () => {
  const actual = await vi.importActual<typeof import('./commands/taskProgress')>('./commands/taskProgress');
  return {
    ...actual,
    applyTaskProgress: (...args: unknown[]) => mockApplyTaskProgress(...args),
    softDeleteProgressRecord: (...args: unknown[]) => mockSoftDeleteProgressRecord(...args),
    saveProjectTaskModeUpdate: (...args: unknown[]) => mockSaveProjectTaskModeUpdate(...args),
  };
});

import { createTaskProgressCommands } from './commands/taskProgress';
import ProjectCompanionProgressView from './pages/ProjectCompanion/components/ProjectCompanionProgressView';
import ProjectQuickEditModal from './pages/ProjectCompanion/components/ProjectQuickEditModal';
import {
  ProjectCompanionToastContext,
  type ProjectCompanionToastOptions,
} from './pages/ProjectCompanion/pcToastContext';

const createProjectTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'proj-1',
  title: '六级刷题计划',
  status: 'todo',
  dateMode: 'progress',
  startDate: '2026-12-01',
  projectMeta: {
    kind: 'continuous',
    status: 'in_progress',
  },
  progressConfig: {
    type: 'count',
    total: 20,
    unit: '套',
    currentCount: 2,
  },
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-25T00:00:00.000Z',
  ...overrides,
});

describe('Wave 2 Batch 2D - Project Companion Progress & Quick Edit', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date(ANCHOR_NOW_ISO),
      shouldAdvanceTime: true,
    });
    mockApplyTaskProgress.mockReset();
    mockSoftDeleteProgressRecord.mockReset();
    mockSaveProjectTaskModeUpdate.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('AUD-083: Atomic progress undo with restoreManualStatus & busy toast warning', () => {
    it('restores manualStatus atomically on softDeleteProgressRecord and rolls back progress if task write fails', async () => {
      const pausedProject = createProjectTask({
        id: 'proj-paused',
        projectMeta: {
          kind: 'continuous',
          status: 'in_progress',
          manualStatus: null,
        },
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '章',
          currentCount: 3,
        },
      });
      const rec: ProgressRecord = {
        id: 'pr-1',
        taskId: 'proj-paused',
        date: ANCHOR_DATE,
        unitType: 'count',
        delta: 1,
        source: 'manual',
        createdAt: ANCHOR_NOW_ISO,
      };

      let tasksState = [structuredClone(pausedProject)];
      let progressState = [structuredClone(rec)];

      // 1) 成功路径：单个事务同时软删推进记录并恢复 manualStatus='paused'
      const commands = createTaskProgressCommands({
        appRepo: {
          readSnapshot: async () =>
            ({
              tasks: structuredClone(tasksState),
              progressRecords: structuredClone(progressState),
              settings: { schedule: { dayStartHour: 0 } },
            }) as unknown as DBData,
          writeCollections: async (patch: Partial<DBData>) => {
            if (patch.tasks) tasksState = structuredClone(patch.tasks);
            if (patch.progressRecords) progressState = structuredClone(patch.progressRecords);
          },
          writeCollection: vi.fn(),
        } as unknown as NonNullable<Parameters<typeof createTaskProgressCommands>[0]>['appRepo'],
      });

      const res = await commands.softDeleteProgressRecord('pr-1', ANCHOR_NOW_ISO, {
        restoreManualStatus: 'paused',
      });
      expect(res.changed).toBe(true);
      expect(progressState[0]?.deletedAt).toBe(ANCHOR_NOW_ISO);
      expect(tasksState[0]?.progressConfig?.currentCount).toBe(2);
      expect(tasksState[0]?.projectMeta?.manualStatus).toBe('paused');
      expect(tasksState[0]?.projectMeta?.status).toBe('paused');

      // 2) 回退路径：若任务写盘失败，必须回滚进度的软删，记录保持未删除
      let rollbackProgress = [structuredClone(rec)];
      const rollbackTasks = [structuredClone(pausedProject)];
      const writeProgressAll = vi.fn(async (next: ProgressRecord[]) => {
        rollbackProgress = structuredClone(next);
        return rollbackProgress;
      });
      const writeTaskAll = vi.fn(async () => {
        throw new Error('task disk write failed');
      });

      const fallbackCommands = createTaskProgressCommands({
        appRepo: {
          readSnapshot: async () =>
            ({
              tasks: rollbackTasks,
              progressRecords: rollbackProgress,
              settings: { schedule: { dayStartHour: 0 } },
            }) as unknown as DBData,
        } as unknown as NonNullable<Parameters<typeof createTaskProgressCommands>[0]>['appRepo'],
        progressRepo: {
          readAll: async () => structuredClone(rollbackProgress),
          writeAll: writeProgressAll,
        },
        taskRepo: {
          readAll: async () => structuredClone(rollbackTasks),
          findById: async (id: string) => rollbackTasks.find((item) => item.id === id),
          writeAll: writeTaskAll,
        },
      });

      await expect(
        fallbackCommands.softDeleteProgressRecord('pr-1', ANCHOR_NOW_ISO, {
          restoreManualStatus: 'not_started',
        }),
      ).rejects.toThrow(/task disk write failed/);
      expect(rollbackProgress[0]?.deletedAt).toBeUndefined();
    });

    it('invokes atomic softDeleteProgressRecord with restoreManualStatus on Undo and warns when busy', async () => {
      const pausedTask = createProjectTask({
        id: 'proj-u',
        title: '搁置中项目',
        projectMeta: {
          kind: 'continuous',
          status: 'paused',
          manualStatus: 'paused',
        },
      });
      const busyTask = createProjectTask({
        id: 'proj-busy',
        title: '并发中项目',
        projectMeta: {
          kind: 'continuous',
          status: 'in_progress',
        },
      });

      let latestToastOptions: ProjectCompanionToastOptions | undefined;
      const showToast = vi.fn((_msg: string, options?: ProjectCompanionToastOptions) => {
        latestToastOptions = options;
      });

      mockApplyTaskProgress.mockResolvedValueOnce({
        changed: true,
        task: {
          ...pausedTask,
          projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
        },
        tasks: [],
        progressRecords: [],
        record: {
          id: 'pr-undo-1',
          taskId: 'proj-u',
          date: ANCHOR_DATE,
          unitType: 'count',
          delta: 1,
          createdAt: ANCHOR_NOW_ISO,
        },
        reopened: false,
      });
      mockSoftDeleteProgressRecord.mockResolvedValueOnce({
        changed: true,
        progressRecords: [],
      });

      render(
        <AntdApp>
          <ProjectCompanionToastContext.Provider value={showToast}>
            <ProjectCompanionProgressView
              tasks={[pausedTask, busyTask]}
              progressRecords={[]}
              onTaskRefresh={vi.fn()}
              onView={vi.fn()}
              onCreateProject={vi.fn()}
              onEditProject={vi.fn()}
              logicalTodayStr={ANCHOR_DATE}
              active={true}
            />
          </ProjectCompanionToastContext.Provider>
        </AntdApp>,
      );

      fireEvent.click(screen.getByTestId('project-companion-quick-advance-proj-u'));
      await waitFor(() => {
        expect(latestToastOptions?.actionLabel).toBe('撤销');
      });

      const savedUndoAction = latestToastOptions?.onAction;
      await act(async () => {
        await savedUndoAction?.();
      });

      expect(mockSoftDeleteProgressRecord).toHaveBeenCalledWith('pr-undo-1', undefined, {
        restoreManualStatus: 'paused',
      });

      // 当同一项目正在执行下一次推进（beginTaskAction 占锁中）点撤销时，弹出提示而不丢失状态
      let resolvePauseAdvance!: (val: unknown) => void;
      mockApplyTaskProgress.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePauseAdvance = resolve;
          }),
      );
      fireEvent.click(screen.getByTestId('project-companion-quick-advance-proj-u'));
      await waitFor(() => {
        expect(mockApplyTaskProgress).toHaveBeenCalledTimes(2);
      });
      await act(async () => {
        await savedUndoAction?.();
      });

      expect(await screen.findByText('正在保存其他操作，请稍后再试')).toBeInTheDocument();

      await act(async () => {
        resolvePauseAdvance({ changed: false, tasks: [], progressRecords: [], reopened: false });
      });
    });
  });

  describe('AUD-169: Reject future input.date and avoid total:0 -> 100 coercion on non-project tasks', () => {
    it('returns changed: false for future input.date and does not auto-complete total:0 non-project tasks', async () => {
      const dayProject = createProjectTask({
        id: 'proj-day',
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '天',
          currentCount: 2,
        },
      });
      const zeroTotalNormalTask: Task = {
        id: 'normal-zero',
        title: '非项目零目标任务',
        status: 'todo',
        dateMode: 'single',
        planDate: ANCHOR_DATE,
        progressConfig: {
          type: 'count',
          total: 0,
          unit: '次',
          currentCount: 0,
        },
        isDailyPlan: true,
        timeSpent: 0,
        createdAt: ANCHOR_NOW_ISO,
        updatedAt: ANCHOR_NOW_ISO,
      };

      const writeCollections = vi.fn();
      const commands = createTaskProgressCommands({
        appRepo: {
          readSnapshot: async () =>
            ({
              tasks: [structuredClone(dayProject), structuredClone(zeroTotalNormalTask)],
              progressRecords: [],
              settings: { schedule: { dayStartHour: 0 } },
            }) as unknown as DBData,
          writeCollections,
          writeCollection: vi.fn(),
        } as unknown as NonNullable<Parameters<typeof createTaskProgressCommands>[0]>['appRepo'],
      });

      // 未来日期（2026-12-27 > ANCHOR_DATE 2026-12-26）必须拒绝写入
      const futureRes = await commands.applyTaskProgress(
        {
          taskId: 'proj-day',
          date: '2026-12-27',
          mode: 'delta',
          value: 1,
          source: 'manual',
        },
        ANCHOR_NOW_ISO,
      );
      expect(futureRes.changed).toBe(false);
      expect(writeCollections).not.toHaveBeenCalled();

      // 非项目任务 total: 0 推进后不得把 total 当成 100 或自动标为 completed
      const zeroRes = await commands.applyTaskProgress(
        {
          taskId: 'normal-zero',
          date: ANCHOR_DATE,
          mode: 'delta',
          value: 1,
          source: 'manual',
        },
        ANCHOR_NOW_ISO,
      );
      expect(zeroRes.changed).toBe(true);
      expect(zeroRes.task?.status).toBe('todo');
    });
  });

  describe('AUD-179: Filter progressRecords by current unitType & sort mixed ISO timestamps chronologically', () => {
    it('excludes mismatched unitType records from KPI/feed/detail and sorts mixed-timezone ISO createdAt timestamps', () => {
      const countProject = createProjectTask({
        id: 'proj-filter',
        title: '单位过滤测试项目',
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '章',
          currentCount: 3,
        },
      });

      // 两条匹配 unitType === 'count'（注意混合时区字符串顺序与时间戳顺序相反：
      // "2026-12-26T10:00:00+08:00" = 02:00Z 早于 "2026-12-26T05:00:00.000Z" = 05:00Z！）
      // 另加一条历史 unitType === 'minute'（应被排除）
      const records: ProgressRecord[] = [
        {
          id: 'r-older-plus8',
          taskId: 'proj-filter',
          date: ANCHOR_DATE,
          unitType: 'count',
          delta: 1,
          note: '较早东八区记录',
          createdAt: '2026-12-26T10:00:00+08:00',
        },
        {
          id: 'r-newer-utc',
          taskId: 'proj-filter',
          date: ANCHOR_DATE,
          unitType: 'count',
          delta: 2,
          note: '较新UTC记录',
          createdAt: '2026-12-26T05:00:00.000Z',
        },
        {
          id: 'r-mismatched-minute',
          taskId: 'proj-filter',
          date: ANCHOR_DATE,
          unitType: 'minute',
          delta: 45,
          note: '旧模式分钟记录不应出现',
          createdAt: '2026-12-26T08:00:00.000Z',
        },
      ];

      render(
        <AntdApp>
          <ProjectCompanionProgressView
            tasks={[countProject]}
            progressRecords={records}
            onTaskRefresh={vi.fn()}
            onView={vi.fn()}
            onCreateProject={vi.fn()}
            onEditProject={vi.fn()}
            logicalTodayStr={ANCHOR_DATE}
            active={true}
          />
        </AntdApp>,
      );

      // KPI 推进记录总数应为 2（排除 minute 记录）
      expect(screen.getByTestId('project-companion-progress-record-count')).toHaveTextContent('2条');

      const detailSection = screen.getByTestId('project-companion-progress-detail');
      expect(within(detailSection).queryByText('旧模式分钟记录不应出现')).not.toBeInTheDocument();

      const rows = within(detailSection).getAllByTestId('project-companion-progress-log-row');
      expect(rows).toHaveLength(2);
      // 较新 UTC (05:00Z) 必须排在较早 +08:00 (02:00Z) 之前
      expect(rows[0]).toHaveTextContent('较新UTC记录');
      expect(rows[1]).toHaveTextContent('较早东八区记录');
    });
  });

  describe('AUD-191: ProjectQuickEditModal strict validation, hour min 0.02, max 100000+, & time currentCount', () => {
    it.each([
      { label: 'scientific notation 1e3', rawInput: '1e3' },
      { label: 'decimal 3.9 in integer mode', rawInput: '3.9' },
      { label: 'negative -5', rawInput: '-5' },
      { label: 'empty draft', rawInput: '' },
    ])('shows validation error and blocks save for $label without resetting to min', async ({ rawInput }) => {
      const onSaved = vi.fn();
      render(
        <AntdApp>
          <ProjectQuickEditModal
            open={true}
            task={null}
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        </AntdApp>,
      );

      const titleInput = screen.getByPlaceholderText('例如：英语六级冲刺计划');
      fireEvent.change(titleInput, { target: { value: '校验项目' } });

      const totalInput = screen.getByLabelText('目标总量') as HTMLInputElement;
      fireEvent.change(totalInput, { target: { value: rawInput } });

      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(onSaved).not.toHaveBeenCalled();
        expect(mockSaveProjectTaskModeUpdate).not.toHaveBeenCalled();
      });
      // 无效草稿不应被静默覆盖回 min ("1")
      expect(totalInput.value).toBe(rawInput);
    });

    it('rejects existing task with total: 0 on submit without silently clamping to min', async () => {
      const zeroTask = createProjectTask({
        id: 'proj-zero-total',
        progressConfig: {
          type: 'count',
          total: 0,
          unit: '套',
          currentCount: 0,
        },
      });
      const onSaved = vi.fn();

      render(
        <AntdApp>
          <ProjectQuickEditModal
            open={true}
            task={zeroTask}
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        </AntdApp>,
      );

      const totalInput = screen.getByLabelText('目标总量') as HTMLInputElement;
      expect(totalInput.value).toBe('0');

      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(onSaved).not.toHaveBeenCalled();
        expect(mockSaveProjectTaskModeUpdate).not.toHaveBeenCalled();
      });
    });

    it('preserves 0.1 h / 0.02 h targets without inflating to 0.5 h, allows 100000+, and writes time currentCount', async () => {
      const savedTasks: Task[] = [];
      mockSaveProjectTaskModeUpdate.mockImplementation(async (input: {
        taskId?: string;
        buildNextTask: (latest: Task | undefined, ctx: { logicalToday: string; dayStartHour: number; nowIso: string }) => Task;
      }) => {
        const baseTask = input.taskId
          ? createProjectTask({
              id: input.taskId,
              timeSpent: 90,
              progressConfig: { type: 'time', total: 600, unit: '小时', currentCount: 90 },
            })
          : undefined;
        const nextTask = input.buildNextTask(baseTask, {
          logicalToday: ANCHOR_DATE,
          dayStartHour: 0,
          nowIso: ANCHOR_NOW_ISO,
        });
        savedTasks.push(nextTask);
        return { changed: true, task: nextTask, tasks: [nextTask], progressRecords: [] };
      });

      const hourTask = createProjectTask({
        id: 'proj-hour',
        title: '短时累计项目',
        timeSpent: 90,
        progressConfig: {
          type: 'time',
          total: 0.1,
          unit: '小时',
          currentCount: 90,
        },
      });

      const onSaved = vi.fn();
      const { rerender } = render(
        <AntdApp>
          <ProjectQuickEditModal
            open={true}
            task={hourTask}
            initialStep={0.02}
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        </AntdApp>,
      );

      fireEvent.click(screen.getByRole('button', { name: '保存' }));
      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });
      // 0.1 小时与 0.02 小时不被抬高到 0.5；time 项目保留 currentCount=90
      expect(savedTasks[0]?.progressConfig?.total).toBe(0.1);
      expect(savedTasks[0]?.progressConfig?.currentCount).toBe(90);
      expect(onSaved).toHaveBeenCalledWith(0.02, 'proj-hour');

      // 大目标 100000 不被截断到 99999
      const largeTask = createProjectTask({
        id: 'proj-large',
        title: '十万目标',
        progressConfig: { type: 'count', total: 100000, unit: '词', currentCount: 0 },
      });
      rerender(
        <AntdApp>
          <ProjectQuickEditModal
            open={true}
            task={largeTask}
            initialStep={500}
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        </AntdApp>,
      );

      fireEvent.click(screen.getByRole('button', { name: '保存' }));
      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(2);
      });
      expect(savedTasks[1]?.progressConfig?.total).toBe(100000);
    });
  });
});
