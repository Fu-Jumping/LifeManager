import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEffectiveTimeRange } from '../pages/Calendar/utils';
import TaskEditModal from './TaskEditModal';
import TaskDateConfigModal from './TaskDateConfigModal';

const { themeState } = vi.hoisted(() => ({
  themeState: { currentTheme: 'green' as 'green' | 'blue' },
}));

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({
    currentTheme: themeState.currentTheme,
    setTheme: vi.fn(),
  }),
}));

vi.mock('./MarkdownEditor', () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value: string) => void }) => (
    <textarea aria-label="markdown-editor" value={value || ''} onChange={(e) => onChange?.(e.target.value)} />
  ),
}));

vi.mock('./TaskDatePicker', () => ({
  default: ({ value, onChange }: { value?: any; onChange?: (value: any) => void }) => (
    <div>
      <button
        type="button"
        aria-label="mock-set-continuous-project"
        onClick={() =>
          onChange?.({
            ...value,
            dateMode: 'progress',
            startDate: '2026-03-17',
            endDate: undefined,
            progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
            projectMeta: { kind: 'continuous', status: 'in_progress' },
            projectStatusLocked: false,
          })
        }
      >
        set project
      </button>
      <button
        type="button"
        aria-label="mock-set-recurring"
        onClick={() =>
          onChange?.({
            dateMode: 'recurring',
            startDate: '2026-05-10',
            recurringRule: { frequency: 'daily', interval: 1 },
          })
        }
      >
        set recurring
      </button>
      <button
        type="button"
        aria-label="mock-set-day-project"
        onClick={() =>
          onChange?.({
            dateMode: 'progress',
            startDate: '2026-05-01',
            endDate: undefined,
            progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 0 },
            projectMeta: { kind: 'continuous', status: 'in_progress' },
            projectStatusLocked: false,
          })
        }
      >
        set day project
      </button>
      <button
        type="button"
        aria-label="mock-move-single-date"
        onClick={() =>
          onChange?.({
            dateMode: 'single',
            startDate: '2026-05-09',
          })
        }
      >
        move single date
      </button>
      <button
        type="button"
        aria-label="mock-edit-completed-project-end-date"
        onClick={() =>
          onChange?.({
            ...value,
            dateMode: 'progress',
            startDate: value?.startDate || '2026-05-01',
            endDate: '2026-06-15',
            progressConfig: value?.progressConfig,
            projectMeta: {
              ...value?.projectMeta,
              kind: 'stage',
              status: 'completed',
              manualStatus: null,
            },
            projectStatusLocked: false,
          })
        }
      >
        edit completed project end date
      </button>
      <span>{value?.dateMode || 'single'}</span>
    </div>
  ),
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('TaskEditModal project mode', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    (window as any).__test_db__ = {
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
      waterRecords: [],
      settings: undefined,
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
    };
  });

  it('编辑弹窗显示正常中文文案', () => {
    render(<TaskEditModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />);

    expect(screen.getByTestId('task-edit-paper-modal')).toBeInTheDocument();
    expect(screen.getByText('新建任务')).toBeInTheDocument();
    expect(screen.getByText('任务名称')).toBeInTheDocument();
    expect(screen.getByText('任务状态')).toBeInTheDocument();
    expect(screen.getByText('日期设置')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存任务' })).toBeInTheDocument();
  });

  it('使用纸面兼容弹窗两列布局，并固定底部操作区', () => {
    render(<TaskEditModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />);

    expect(screen.getByTestId('task-edit-paper-modal').closest('.ant-modal')).toHaveClass('paper-modal');
    expect(document.querySelector('.paper-modal--fixed-footer')).toBeInTheDocument();
    expect(document.querySelector('.task-edit-paper-form__grid')).toBeInTheDocument();
    expect(document.querySelector('.task-edit-paper-form__main')).toHaveAttribute('aria-label', '任务内容');
    expect(document.querySelector('.task-edit-paper-form__side')).toHaveAttribute('aria-label', '任务属性');
    expect(document.querySelector('.paper-modal__footer')).toContainElement(
      screen.getByRole('button', { name: '保存任务' }),
    );

    const timeModeSwitch = screen.getByTestId('task-edit-time-mode-switch');
    expect(timeModeSwitch).toHaveClass('lm-ds-segmented');
    expect(timeModeSwitch).not.toHaveClass('paper-segmented-control');
    expect(timeModeSwitch).toHaveAttribute('aria-label', '时间安排');
    expect(screen.getByRole('tab', { name: '全天任务' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: '指定时间' }));
    expect(screen.getByRole('tab', { name: '指定时间' })).toHaveAttribute('aria-selected', 'true');
  });

  it('创建持续型项目时不会写入结束日期，并按自动规则初始化状态', async () => {
    render(<TaskEditModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />);

    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), {
      target: { value: '持续项目' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'mock-set-continuous-project' }));
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    await waitFor(() => {
      expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith('tasks', expect.any(Array));
    });

    const savedTask = (window as any).__test_db__.tasks[0];
    expect(savedTask.dateMode).toBe('progress');
    expect(savedTask.endDate).toBeUndefined();
    expect(savedTask.projectMeta.kind).toBe('continuous');
    expect(savedTask.projectMeta.status).toBe('in_progress');
    expect(savedTask.projectMeta.manualStatus).toBeNull();
  });

  it('普通任务创建流程不应被项目字段污染', async () => {
    render(<TaskEditModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />);

    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), {
      target: { value: '普通任务' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    await waitFor(() => {
      expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith('tasks', expect.any(Array));
    });

    const savedTask = (window as any).__test_db__.tasks[0];
    expect(savedTask.dateMode).toBe('single');
    expect(savedTask.projectMeta).toBeUndefined();
  });
  it('editing an AI-created task keeps scene and color non-empty', () => {
    render(
      <TaskEditModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        task={{
          id: 'ai-task-1',
          title: 'AI created task',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-05-07',
          scene: 'life',
          color: '#10b981',
          createdAt: '2026-05-07T08:00:00.000Z',
          updatedAt: '2026-05-07T08:00:00.000Z',
        }}
      />,
    );

    // 决策 P-5 弹窗桥接：颜色由下拉改为原型 pc-dlg-swatch 色板，编辑态回显为选中方块。
    expect(screen.getByTestId('pc-color-swatch-10b981')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('场景')).toBeInTheDocument();
  });

  it('preserves user inputs when currentTheme changes and supports startTime-only editing (TM-09)', async () => {
    themeState.currentTheme = 'green';
    const { rerender } = render(
      <TaskEditModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        task={{
          id: 'start-only-1',
          title: '仅开始时间任务',
          description: '原始描述',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-05-07',
          startDate: '2026-05-07',
          startTime: '09:30',
          color: '#10b981',
          createdAt: '2026-05-07T08:00:00.000Z',
          updatedAt: '2026-05-07T08:00:00.000Z',
        }}
      />,
    );

    expect(screen.getByRole('tab', { name: '指定时间' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), {
      target: { value: '已编辑名称-不该被清空' },
    });

    themeState.currentTheme = 'blue';
    rerender(
      <TaskEditModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        task={{
          id: 'start-only-1',
          title: '仅开始时间任务',
          description: '原始描述',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-05-07',
          startDate: '2026-05-07',
          startTime: '09:30',
          color: '#10b981',
          createdAt: '2026-05-07T08:00:00.000Z',
          updatedAt: '2026-05-07T08:00:00.000Z',
        }}
      />,
    );

    expect(screen.getByRole('textbox', { name: /任务名称/ })).toHaveValue('已编辑名称-不该被清空');
    expect(screen.getByTestId('pc-color-swatch-10b981')).toHaveAttribute('aria-pressed', 'true');
  });

  it('uses skip occurrence copy when deleting a recurring occurrence in TaskEditModal (TM-05)', () => {
    render(
      <TaskEditModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        task={{
          id: 'rec-1:2026-05-07',
          title: '重复日程实例',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-05-07',
          startDate: '2026-05-07',
          occurrenceMeta: {
            taskId: 'rec-1',
            occurrenceDate: '2026-05-07',
            effectiveDate: '2026-05-07',
            source: 'resolved-recurring-occurrence',
          },
          createdAt: '2026-05-07T08:00:00.000Z',
          updatedAt: '2026-05-07T08:00:00.000Z',
        }}
      />,
    );

    expect(screen.getByRole('button', { name: /跳过此次/ })).toBeInTheDocument();
  });

  it('blocks invalid endDate < startDate in TaskDateConfigModal (TM-09)', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        value={{
          dateMode: 'range',
          startDate: '2026-05-10',
          endDate: '2026-05-05',
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    await screen.findByText('结束');
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    await waitFor(() => {
      expect(screen.getByText('结束日期不能早于开始日期')).toBeInTheDocument();
    }, { timeout: 3000 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('blocks invalid recurringUntil < startDate in TaskDateConfigModal (TM-09)', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        value={{
          dateMode: 'recurring',
          startDate: '2026-05-10',
          recurringRule: {
            frequency: 'daily',
            interval: 1,
            until: '2026-05-05',
          },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    await screen.findByText('截止日期');
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    await waitFor(() => {
      expect(screen.getByText('截止日期不能早于开始日期')).toBeInTheDocument();
    }, { timeout: 3000 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only titles, disables regular status in project mode, and restricts recurring occurrences to single-day picker', async () => {
    render(<TaskEditModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />);

    const titleInput = screen.getByRole('textbox', { name: /任务名称/ });
    fireEvent.change(titleInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));
    expect(await screen.findByText('请输入任务名称', {}, { timeout: 5000 })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'mock-set-continuous-project' }));
    const statusSelect = document.querySelector('.task-edit-paper-form__side .ant-select') as HTMLElement;
    expect(statusSelect).toHaveClass('ant-select-disabled');

    cleanup();

    render(
      <TaskEditModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        task={{
          id: 'rec-occ-1',
          title: '单次日程',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          planDate: '2026-05-07',
          startDate: '2026-05-07',
          occurrenceMeta: {
            taskId: 'rec-1',
            occurrenceDate: '2026-05-07',
            effectiveDate: '2026-05-07',
            source: 'resolved-recurring-occurrence',
          },
          createdAt: '2026-05-07T08:00:00.000Z',
          updatedAt: '2026-05-07T08:00:00.000Z',
        }}
      />,
    );

    expect(screen.queryByRole('button', { name: '打开日期配置' })).not.toBeInTheDocument();
  });

  it('uses stackLevel=2 and updates current progress visibility when switching time unit to day in TaskDateConfigModal', async () => {
    render(
      <TaskDateConfigModal
        open
        value={{
          dateMode: 'progress',
          startDate: '2026-05-01',
          endDate: '2026-05-10',
          progressConfig: { type: 'time', total: 60, unit: '分钟', currentCount: 0 },
          projectMeta: { kind: 'stage', status: 'in_progress' },
        }}
        onCancel={vi.fn()}
        onChange={vi.fn()}
      />,
    );

    expect(document.querySelector('.paper-modal--stack-top')).toBeInTheDocument();
    expect(screen.queryByText('当前进度')).not.toBeInTheDocument();

    const comboboxes = screen.getAllByRole('combobox');
    fireEvent.mouseDown(comboboxes[1]);
    const dayOption = await screen.findByText('天');
    fireEvent.click(dayOption);

    await waitFor(() => {
      expect(screen.getByText('当前进度')).toBeInTheDocument();
    });
  });

  it('preserves count+天 progressConfig when saving TaskDateConfigModal (TASK-08)', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        value={{
          dateMode: 'progress',
          startDate: '2026-05-01',
          progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 3 },
          projectMeta: { kind: 'continuous', status: 'in_progress' },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    await screen.findByText('当前进度');
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].progressConfig).toEqual({
      type: 'count',
      total: 21,
      unit: '天',
      currentCount: 3,
    });
  });

  it('uses logicalToday/dayStartHour for TaskDateConfigModal defaults and project status (TASK-10)', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-05-09"
        dayStartHour={4}
        value={{
          dateMode: 'progress',
          startDate: '2026-05-10',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    await screen.findByText('当前进度');
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].projectMeta?.status).toBe('not_started');
  });

  it('uses local/logical effectiveDate instead of UTC slice when saving project in TaskEditModal (TASK-03)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 2, 0, 0));
    try {
      render(
        <TaskEditModal
          visible
          dayStartHour={4}
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
        />,
      );

      fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), {
        target: { value: '凌晨新建任务' },
      });
      fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

      await waitFor(() => {
        expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith('tasks', expect.any(Array));
      });

      const savedTask = (window as any).__test_db__.tasks[0];
      expect(savedTask.startDate).toBe('2026-05-09');
      expect(savedTask.planDate).toBe('2026-05-09');
    } finally {
      vi.useRealTimers();
    }
  });

  it('CALFOC-2/TASKS-1: saves edits to a resolved recurring occurrence into taskOccurrences instead of failing as deleted', async () => {
    const baseRecurringTask = {
      id: 'rec-1',
      title: '每日例会',
      description: '默认议程',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring' as const,
      startDate: '2026-05-01',
      startTime: '09:00',
      endTime: '09:30',
      scene: 'study' as const,
      quadrant: 'q2' as const,
      color: '#10b981',
      recurringRule: { frequency: 'daily' as const, interval: 1 },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [baseRecurringTask];

    const onSuccess = vi.fn();
    const onCancel = vi.fn();

    render(
      <TaskEditModal
        visible
        onCancel={onCancel}
        onSuccess={onSuccess}
        task={{
          ...baseRecurringTask,
          id: 'rec-1:2026-05-07',
          dateMode: 'single',
          planDate: '2026-05-07',
          startDate: '2026-05-07',
          recurringRule: undefined,
          occurrenceMeta: {
            taskId: 'rec-1',
            occurrenceDate: '2026-05-07',
            effectiveDate: '2026-05-07',
            source: 'resolved-recurring-occurrence',
          },
        }}
      />,
    );

    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), {
      target: { value: '临时加长例会' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'mock-move-single-date' }));
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
    expect(onCancel).not.toHaveBeenCalled();
    expect((window as any).__test_db__.tasks).toHaveLength(1);
    expect((window as any).__test_db__.taskOccurrences).toEqual([
      expect.objectContaining({
        id: 'rec-1:2026-05-07',
        taskId: 'rec-1',
        occurrenceDate: '2026-05-07',
        effectiveDate: '2026-05-09',
        titleOverride: '临时加长例会',
      }),
    ]);
  });

  it('CALFOC-2/TASKS-1: rejects saving a recurring occurrence when base recurring template was deleted', async () => {
    (window as any).__test_db__.tasks = [
      {
        id: 'rec-deleted',
        title: '已删除重复任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'recurring',
        startDate: '2026-05-01',
        recurringRule: { frequency: 'daily', interval: 1 },
        deletedAt: '2026-05-06T08:00:00.000Z',
        createdAt: '2026-05-01T08:00:00.000Z',
        updatedAt: '2026-05-06T08:00:00.000Z',
      },
    ];

    const onSuccess = vi.fn();
    const onCancel = vi.fn();

    render(
      <TaskEditModal
        visible
        onCancel={onCancel}
        onSuccess={onSuccess}
        task={{
          id: 'rec-deleted:2026-05-07',
          title: '已删除重复任务',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          planDate: '2026-05-07',
          startDate: '2026-05-07',
          occurrenceMeta: {
            taskId: 'rec-deleted',
            occurrenceDate: '2026-05-07',
            effectiveDate: '2026-05-07',
            source: 'resolved-recurring-occurrence',
          },
          createdAt: '2026-05-01T08:00:00.000Z',
          updatedAt: '2026-05-01T08:00:00.000Z',
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    await waitFor(() => {
      expect(onCancel).toHaveBeenCalledTimes(1);
    });
    expect(onSuccess).not.toHaveBeenCalled();
    expect((window as any).__test_db__.taskOccurrences).toHaveLength(0);
  });

  it('TASKS-2: resets non-todo status to todo when switching a completed or blocked task to recurring mode', async () => {
    const completedTask = {
      id: 'done-to-rec',
      title: '已完成任务转重复',
      status: 'completed' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single' as const,
      startDate: '2026-05-10',
      planDate: '2026-05-10',
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [completedTask];
    const onSuccess = vi.fn();

    render(
      <TaskEditModal
        visible
        onCancel={vi.fn()}
        onSuccess={onSuccess}
        task={completedTask}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'mock-set-recurring' }));
    const statusSelect = document.querySelector('.task-edit-paper-form__side .ant-select') as HTMLElement;
    expect(statusSelect).toHaveClass('ant-select-disabled');

    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    const saved = (window as any).__test_db__.tasks[0];
    expect(saved.dateMode).toBe('recurring');
    expect(saved.status).toBe('todo');
    expect(saved.projectMeta).toBeUndefined();
    expect(saved.progressConfig).toBeUndefined();
  });

  it('TASKS-3: soft-deletes abandoned progressRecords when switching project progress mode in TaskEditModal', async () => {
    const countProject = {
      id: 'proj-switch',
      title: '模式切换项目',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress' as const,
      startDate: '2026-05-01',
      progressConfig: { type: 'count' as const, total: 10, unit: '次', currentCount: 5 },
      projectMeta: { kind: 'continuous' as const, status: 'in_progress' as const, manualStatus: null },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [countProject];
    (window as any).__test_db__.progressRecords = [
      {
        id: 'old-count-rec',
        taskId: 'proj-switch',
        date: '2026-05-02',
        unitType: 'count',
        delta: 5,
        createdAt: '2026-05-02T08:00:00.000Z',
      },
      {
        id: 'other-task-rec',
        taskId: 'other-proj',
        date: '2026-05-02',
        unitType: 'count',
        delta: 3,
        createdAt: '2026-05-02T08:00:00.000Z',
      },
    ];
    const onSuccess = vi.fn();

    render(
      <TaskEditModal
        visible
        onCancel={vi.fn()}
        onSuccess={onSuccess}
        task={countProject}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'mock-set-day-project' }));
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    const records = (window as any).__test_db__.progressRecords;
    expect(records.find((r: any) => r.id === 'old-count-rec')?.deletedAt).toBeTruthy();
    expect(records.find((r: any) => r.id === 'other-task-rec')?.deletedAt).toBeUndefined();
  });

  it('TASKS-4: preserves completedAt, completionSource, and completedProgressSnapshot when saving TaskDateConfigModal on a manually completed project', async () => {
    const onChange = vi.fn();
    const manualCompletedValue = {
      dateMode: 'progress' as const,
      startDate: '2026-05-01',
      endDate: '2026-05-31',
      progressConfig: { type: 'count' as const, total: 100, unit: '页', currentCount: 40 },
      projectMeta: {
        kind: 'stage' as const,
        status: 'completed' as const,
        manualStatus: null,
        completedAt: '2026-05-10',
        completionSource: 'manual' as const,
        completedProgressSnapshot: { currentBase: 40, totalBase: 100 },
      },
    };

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-05-15"
        value={manualCompletedValue}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    await screen.findByText('当前进度');
    // 修改单位但不回退进度，不应重置手动完成态
    const unitInput = screen.getByLabelText('单位');
    fireEvent.change(unitInput, { target: { value: '章' } });
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    expect(onChange.mock.calls[0][0].projectMeta).toEqual({
      kind: 'stage',
      status: 'completed',
      manualStatus: null,
      completedAt: '2026-05-10',
      completionSource: 'manual',
      completedProgressSnapshot: { currentBase: 40, totalBase: 100 },
    });

    // 若主动调大总目标（100 -> 150）触发进度回退，应自动回落为进行中
    onChange.mockClear();
    const totalInput = screen.getByLabelText('总目标');
    fireEvent.change(totalInput, { target: { value: '150' } });
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].projectMeta?.status).toBe('in_progress');
  });

  it('TASKS-4: keeps manually completed project completed across TaskEditModal save after date config update', async () => {
    const manualProject = {
      id: 'proj-manual-done',
      title: '提前完成项目',
      status: 'completed' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress' as const,
      startDate: '2026-05-01',
      endDate: '2026-05-31',
      progressConfig: { type: 'count' as const, total: 100, unit: '页', currentCount: 40 },
      projectMeta: {
        kind: 'stage' as const,
        status: 'completed' as const,
        manualStatus: null,
        completedAt: '2026-05-10',
        completionSource: 'manual' as const,
        completedProgressSnapshot: { currentBase: 40, totalBase: 100 },
      },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-10T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [manualProject];
    const onSuccess = vi.fn();

    render(
      <TaskEditModal
        visible
        onCancel={vi.fn()}
        onSuccess={onSuccess}
        task={manualProject}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'mock-edit-completed-project-end-date' }));
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    const saved = (window as any).__test_db__.tasks[0];
    expect(saved.status).toBe('completed');
    expect(saved.endDate).toBe('2026-06-15');
    expect(saved.projectMeta).toMatchObject({
      kind: 'stage',
      status: 'completed',
      completedAt: '2026-05-10',
      completionSource: 'manual',
      completedProgressSnapshot: { currentBase: 40, totalBase: 100 },
    });
  });

  it('CALFOC-10: preserves legacy 24:00 endTime instead of wrapping to overnight 00:00 or truncating to 23:59 when saving title edits', async () => {
    const legacyMidnightEndTask = {
      id: 'legacy-2400-task',
      title: '旧版拉满至24点任务',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single' as const,
      startDate: '2026-05-04',
      planDate: '2026-05-04',
      startTime: '22:00',
      endTime: '24:00',
      createdAt: '2026-05-04T08:00:00.000Z',
      updatedAt: '2026-05-04T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [legacyMidnightEndTask];
    const onSuccess = vi.fn();

    render(
      <AntdApp>
        <TaskEditModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
          task={legacyMidnightEndTask}
        />
      </AntdApp>,
    );

    expect(screen.getByRole('tab', { name: '指定时间' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), {
      target: { value: '只改了标题的晚间任务' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    const saved = (window as any).__test_db__.tasks[0];
    expect(saved.title).toBe('只改了标题的晚间任务');
    expect(saved.startTime).toBe('22:00');
    expect(saved.endTime).toBe('24:00');
    expect(resolveEffectiveTimeRange(saved.startTime, saved.endTime)?.isOvernight).toBe(false);
  });

  const createDirtyCheckTask = () => ({
    id: 'desc-dirty-task',
    title: '仅改描述脏检查测试',
    description: '原始描述内容',
    status: 'todo' as const,
    isDailyPlan: false,
    timeSpent: 0,
    dateMode: 'single' as const,
    startDate: '2026-05-04',
    planDate: '2026-05-04',
    createdAt: '2026-05-04T08:00:00.000Z',
    updatedAt: '2026-05-04T08:00:00.000Z',
  });

  it('TASKS-12 (1/4): closes directly on cancel without confirmation when task is untouched', () => {
    const onCancelUntouched = vi.fn();
    render(
      <AntdApp>
        <TaskEditModal
          visible
          onCancel={onCancelUntouched}
          onSuccess={vi.fn()}
          task={createDirtyCheckTask()}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onCancelUntouched).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('尚未保存修改，是否直接关闭？')).not.toBeInTheDocument();
  });

  it('TASKS-12 (2/4): prompts unsaved confirmation when only description is edited, keeps draft on continue, and skips prompt after reverting', async () => {
    const onCancelDirty = vi.fn();
    render(
      <AntdApp>
        <TaskEditModal
          visible
          onCancel={onCancelDirty}
          onSuccess={vi.fn()}
          task={createDirtyCheckTask()}
        />
      </AntdApp>,
    );

    const editor = screen.getByLabelText('markdown-editor');
    fireEvent.change(editor, { target: { value: '补充了一段较长的任务执行步骤' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    expect(onCancelDirty).not.toHaveBeenCalled();
    expect((await screen.findAllByText('尚未保存修改，是否直接关闭？')).length).toBeGreaterThan(0);

    // 点击「继续编辑」保持弹窗打开并保留已输入描述
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(onCancelDirty).not.toHaveBeenCalled();
    expect(editor).toHaveValue('补充了一段较长的任务执行步骤');

    // 将描述改回初始值后取消：恢复干净态，直接关闭
    fireEvent.change(editor, { target: { value: '原始描述内容' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onCancelDirty).toHaveBeenCalledTimes(1);
  });

  it('TASKS-12 (3/4): prompts unsaved confirmation from close button when description is edited and closes after confirmation', async () => {
    const onCancelConfirmClose = vi.fn();
    render(
      <AntdApp>
        <TaskEditModal
          visible
          onCancel={onCancelConfirmClose}
          onSuccess={vi.fn()}
          task={createDirtyCheckTask()}
        />
      </AntdApp>,
    );

    fireEvent.change(screen.getByLabelText('markdown-editor'), { target: { value: '待放弃的新描述' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭任务编辑' }));
    expect((await screen.findAllByText('尚未保存修改，是否直接关闭？')).length).toBeGreaterThan(0);
    expect(onCancelConfirmClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '直接关闭' }));
    await waitFor(() => {
      expect(onCancelConfirmClose).toHaveBeenCalledTimes(1);
    });
  });

  it('TASKS-12 (4/4): prompts unsaved confirmation on cancel when regular form fields like title are edited', async () => {
    const onCancelTitleDirty = vi.fn();
    render(
      <AntdApp>
        <TaskEditModal
          visible
          onCancel={onCancelTitleDirty}
          onSuccess={vi.fn()}
          task={createDirtyCheckTask()}
        />
      </AntdApp>,
    );

    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), { target: { value: '改了标题未保存' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect((await screen.findAllByText('尚未保存修改，是否直接关闭？')).length).toBeGreaterThan(0);
    expect(onCancelTitleDirty).not.toHaveBeenCalled();
  });

  it('T06-08: enforces start !== end timeRange validation, guards IME composition Enter, and resets mirrored project status when exiting project mode', async () => {
    const pausedProjectTask = {
      id: 'proj-paused-to-single',
      title: '搁置项目转单日',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress' as const,
      startDate: '2026-05-01',
      startTime: '14:00',
      endTime: '14:00',
      progressConfig: { type: 'count' as const, total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'continuous' as const, status: 'paused' as const, manualStatus: 'paused' as const },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [pausedProjectTask];
    const onSuccess = vi.fn();

    render(
      <AntdApp>
        <TaskEditModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
          task={pausedProjectTask}
        />
      </AntdApp>,
    );

    // 1. In project mode, status was mirrored to blocked; exiting project mode back to single resets status to todo
    expect(document.querySelector('.task-edit-paper-form__side .ant-select-content-value')?.textContent).toContain('阻塞');
    fireEvent.click(screen.getByRole('button', { name: 'mock-move-single-date' }));
    await waitFor(() => {
      expect(document.querySelector('.task-edit-paper-form__side .ant-select-content-value')?.textContent).toContain('待办');
    });

    // 2. IME composition Enter on title input must not submit
    const titleInput = screen.getByRole('textbox', { name: /任务名称/ });
    fireEvent.keyDown(titleInput, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();

    // 3. Invalid end === start (0-minute block) time range blocks save with explicit error
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));
    expect(await screen.findByText('结束时间不能与开始时间相同', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('LM-056: preserves 24:00 endTime and allows saving overnight and cross-dayStartHour tasks with 次日 badge', async () => {
    const end24Task = {
      id: 'task-end-24',
      title: '深夜复习',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single' as const,
      planDate: '2026-05-01',
      startDate: '2026-05-01',
      startTime: '22:00',
      endTime: '24:00',
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    const crossSwitchTask = {
      id: 'task-cross-switch',
      title: '跨切换时间值守',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single' as const,
      planDate: '2026-05-01',
      startDate: '2026-05-01',
      startTime: '02:00',
      endTime: '05:00',
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [end24Task, crossSwitchTask];
    const onSuccess = vi.fn();

    const { rerender } = render(
      <AntdApp>
        <TaskEditModal visible onCancel={vi.fn()} onSuccess={onSuccess} task={end24Task} dayStartHour={4} />
      </AntdApp>,
    );

    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), { target: { value: '深夜复习（更新）' } });
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect((window as any).__test_db__.tasks.find((t: any) => t.id === 'task-end-24')?.endTime).toBe('24:00');

    rerender(
      <AntdApp>
        <TaskEditModal visible onCancel={vi.fn()} onSuccess={onSuccess} task={crossSwitchTask} dayStartHour={4} />
      </AntdApp>,
    );

    expect(await screen.findByTestId('task-edit-cross-day-badge')).toHaveTextContent('次日');
    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), { target: { value: '跨切换时间值守（更新）' } });
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2));
    const savedCross = (window as any).__test_db__.tasks.find((t: any) => t.id === 'task-cross-switch');
    expect(savedCross?.startTime).toBe('02:00');
    expect(savedCross?.endTime).toBe('05:00');
  });

  it('T06-02: switching a recurring task to single mode in TaskEditModal clears recurringRule and soft-deletes taskOccurrences', async () => {
    const recurringTask = {
      id: 'rec-to-single',
      title: '每日运动',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring' as const,
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily' as const, interval: 1 },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [recurringTask];
    (window as any).__test_db__.taskOccurrences = [
      {
        id: 'rec-to-single:2026-05-02',
        taskId: 'rec-to-single',
        occurrenceDate: '2026-05-02',
        statusOverride: 'completed',
        createdAt: '2026-05-02T08:00:00.000Z',
        updatedAt: '2026-05-02T08:00:00.000Z',
      },
    ];
    const onSuccess = vi.fn();

    render(
      <AntdApp>
        <TaskEditModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
          task={recurringTask}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'mock-move-single-date' }));
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    const saved = (window as any).__test_db__.tasks[0];
    expect(saved.dateMode).toBe('single');
    expect(saved.recurringRule).toBeUndefined();
    expect((window as any).__test_db__.taskOccurrences[0].deletedAt).toBeTruthy();
  });

  it('T07-10: resets timeSpent to 0 when switching a duration project away from minute mode in TaskEditModal', async () => {
    const durationProject = {
      id: 'proj-duration-to-day',
      title: '时长切天数项目',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 120,
      dateMode: 'progress' as const,
      startDate: '2026-05-01',
      progressConfig: { type: 'time' as const, total: 300, unit: '分钟' },
      projectMeta: { kind: 'continuous' as const, status: 'in_progress' as const, manualStatus: null },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [durationProject];
    (window as any).__test_db__.progressRecords = [
      {
        id: 'old-min-rec',
        taskId: 'proj-duration-to-day',
        date: '2026-05-02',
        unitType: 'minute',
        delta: 120,
        createdAt: '2026-05-02T08:00:00.000Z',
      },
    ];
    const onSuccess = vi.fn();

    render(
      <AntdApp>
        <TaskEditModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
          task={durationProject}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'mock-set-day-project' }));
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));

    const resetBtn = await screen.findByRole('button', { name: '清零已投入时长' });
    fireEvent.click(resetBtn);

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    const saved = (window as any).__test_db__.tasks[0];
    expect(saved.timeSpent).toBe(0);
    expect((window as any).__test_db__.progressRecords[0].deletedAt).toBeTruthy();
  });

  it('AUD-005: TaskDateConfigModal aligns preview & status with taskTimeSpent across keep/reset choices, and TaskEditModal detaches focusLogs on reset when exiting minute mode', async () => {
    // 1) TaskDateConfigModal 从 count 切到 time 且 taskTimeSpent=90 >= total(60)：选「保留历史时长」状态自动变为 completed；选「清零重新开始」为 in_progress
    const onConfigChange = vi.fn();
    render(
      <AntdApp>
        <TaskDateConfigModal
          open
          logicalToday="2026-05-15"
          taskTimeSpent={90}
          value={{
            dateMode: 'progress',
            startDate: '2026-05-01',
            progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
            projectMeta: { kind: 'continuous', status: 'in_progress' },
          }}
          onCancel={vi.fn()}
          onChange={onConfigChange}
        />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: '时长' }));

    // 弹 3 按钮确认，先选「保留历史时长」-> 等待状态自动切为 completed
    fireEvent.click(await screen.findByRole('button', { name: '保留历史时长' }));
    await waitFor(() => {
      expect(screen.getByTestId('project-status-select')).toHaveTextContent('完成');
    });

    const totalSpin = screen.getAllByRole('spinbutton')[0] as HTMLInputElement;
    fireEvent.change(totalSpin, { target: { value: '60' } });
    fireEvent.blur(totalSpin);
    fireEvent.click(screen.getByTestId('task-date-config-save'));
    await waitFor(() => expect(onConfigChange).toHaveBeenCalledTimes(1));
    expect(onConfigChange.mock.calls[0][0].resetTimeSpent).toBe(false);
    expect(onConfigChange.mock.calls[0][0].projectMeta?.status).toBe('completed');

    cleanup();

    // 2) TaskEditModal 将 minute 项目转回普通单日任务且已有 90 分钟：选「清零已投入时长」同时解除 focusLogs 关联防止回收站恢复复活
    const minuteProject = {
      id: 'proj-min-to-single',
      title: '时长转普通任务',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 90,
      dateMode: 'progress' as const,
      startDate: '2026-05-01',
      progressConfig: { type: 'time' as const, total: 180, unit: '分钟' },
      projectMeta: { kind: 'continuous' as const, status: 'in_progress' as const, manualStatus: null },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    (window as any).__test_db__.tasks = [minuteProject];
    (window as any).__test_db__.focusLogs = [
      {
        id: 'fl-detach-1',
        taskId: 'proj-min-to-single',
        date: '2026-05-02',
        startTime: '10:00',
        endTime: '11:30',
        duration: 90,
        tag: '专注',
      },
    ];
    const onSuccess = vi.fn();

    render(
      <AntdApp>
        <TaskEditModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
          task={minuteProject}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'mock-move-single-date' }));
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));
    fireEvent.click(await screen.findByRole('button', { name: '清零已投入时长' }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect((window as any).__test_db__.tasks[0].dateMode).toBe('single');
    expect((window as any).__test_db__.tasks[0].timeSpent).toBe(0);
    expect((window as any).__test_db__.focusLogs[0].taskId).toBeUndefined();
  });

  it('validates 23:59 -> 24:00 toggle synchronously via endIs24HourRef without false same-time error', async () => {
    const onSuccess = vi.fn();
    render(
      <AntdApp>
        <TaskEditModal
          visible
          initialDate="2026-05-15"
          initialStartTime="23:59"
          initialEndTime="23:59"
          onCancel={vi.fn()}
          onSuccess={onSuccess}
        />
      </AntdApp>,
    );

    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), {
      target: { value: '午夜前冲刺' },
    });
    const end24Checkbox = screen.getByRole('checkbox', { name: '结束为 24:00' });
    fireEvent.click(end24Checkbox);

    await waitFor(() => {
      expect(screen.queryByText('结束时间不能与开始时间相同')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
    expect((window as any).__test_db__.tasks[0].startTime).toBe('23:59');
    expect((window as any).__test_db__.tasks[0].endTime).toBe('24:00');
  });
});
