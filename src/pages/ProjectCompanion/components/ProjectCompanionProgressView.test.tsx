import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProgressRecord, Task } from '../../../types';
import { applyTaskProgress, setProjectTaskStatus, softDeleteProgressRecord } from '../../../commands/taskProgress';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { ProjectCompanionToastContext, type ProjectCompanionToastOptions } from '../pcToastContext';
import ProjectCompanionProgressView from './ProjectCompanionProgressView';

vi.mock('../../../commands/taskProgress', () => ({
  applyTaskProgress: vi.fn(async () => ({
    changed: true,
    record: {
      id: 'rec-created-1',
      taskId: 'speaking',
      date: '2026-08-18',
      unitType: 'count',
      delta: 1,
      source: 'manager',
      createdAt: '2026-08-18T08:00:00.000Z',
    },
  })),
  setProjectTaskStatus: vi.fn(async () => ({ changed: true })),
  softDeleteProgressRecord: vi.fn(async () => ({ changed: true })),
}));

vi.mock('../../../commands/tasks', () => ({
  softDeleteTask: vi.fn(async () => ({ changed: true })),
}));

const task = (id: string, title: string, currentCount: number): Task => ({
  id,
  title,
  status: 'todo',
  dateMode: 'progress',
  startDate: '2026-08-01',
  endDate: '2026-08-31',
  projectMeta: { kind: 'stage', status: 'in_progress' },
  progressConfig: { type: 'count', total: 10, currentCount, unit: '次' },
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
});

const record = (id: string, taskId: string, date: string, delta: number): ProgressRecord => ({
  id,
  taskId,
  date,
  unitType: 'count',
  delta,
  source: 'manager',
  createdAt: `${date}T08:00:00.000Z`,
});

const renderView = (tasks: Task[], progressRecords: ProgressRecord[] = [], stepOverrides?: Record<string, number>) => {
  const onView = vi.fn();
  const onCreateProject = vi.fn();
  const onEditProject = vi.fn();
  render(
    <AntdApp>
      <ProjectCompanionProgressView
        tasks={tasks}
        progressRecords={progressRecords}
        onTaskRefresh={vi.fn()}
        onView={onView}
        onCreateProject={onCreateProject}
        onEditProject={onEditProject}
        stepOverrides={stepOverrides}
      />
    </AntdApp>,
  );
  return { onView, onCreateProject, onEditProject };
};

describe('ProjectCompanionProgressView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the flat KPI strip, project rows and the selected detail panel', () => {
    const speaking = task('speaking', '英语口语提升路线', 4);
    const health = task('health', '健康生活计划', 7);
    const { onView, onEditProject } = renderView([
      speaking,
      health,
      { ...task('ordinary', '普通任务', 2), dateMode: 'single', projectMeta: undefined, progressConfig: undefined },
    ], [record('record-1', speaking.id, '2026-08-18', 2)]);

    expect(screen.getByTestId('project-companion-progress-view')).toBeInTheDocument();
    // 原型命名「进度项目」（原型行 33441）。
    expect(screen.getByText('进度项目')).toBeInTheDocument();
    // KPI 4 格（原型 33446-33451）。
    expect(screen.getByTestId('project-companion-progress-active-count')).toHaveTextContent('2');
    expect(screen.getByTestId('project-companion-progress-avg-percent')).toHaveTextContent('55');
    expect(screen.getByTestId('project-companion-progress-record-count')).toHaveTextContent('1');
    expect(screen.getByTestId('project-companion-progress-completed-count')).toHaveTextContent('0');

    // 项目行徽标显示推进方式（原型行 33478：计数推进），非任务管理分类。
    expect(screen.getAllByText('计数推进').length).toBeGreaterThan(0);
    expect(screen.queryByText('阶段型项目')).not.toBeInTheDocument();
    expect(screen.queryByText('持续型项目')).not.toBeInTheDocument();

    // 行内一步直达快捷推进按钮与自定义推进下拉触发器。
    expect(screen.getByTestId('project-companion-quick-advance-speaking')).toHaveTextContent('+1 次');
    expect(screen.getByTestId('project-companion-quick-advance-health')).toHaveTextContent('+1 次');
    expect(screen.getByTestId('project-companion-custom-advance-trigger-speaking')).toBeInTheDocument();

    // 底部详情面板移除易混淆步长调整器，改为直观的直点快捷推进按钮组与选填备注框。
    const detail = screen.getByTestId('project-companion-progress-detail');
    expect(screen.queryByLabelText('备注推进数量')).not.toBeInTheDocument();
    expect(detail.querySelector('.pc-stepper')).toBeNull();
    const quickGroup = within(detail).getByTestId('project-companion-detail-quick-advance-group');
    expect(within(quickGroup).getByTestId('project-companion-detail-quick-advance-1')).toHaveTextContent('+1 次');
    expect(within(quickGroup).getByTestId('project-companion-detail-quick-advance-5')).toHaveTextContent('+5 次');
    expect(within(detail).getByLabelText('推进备注（选填）')).not.toBeRequired();

    // 选中详情面板（默认选中第一行）；无独立补录按钮行（原型行 33578-33604）。
    expect(screen.queryByTestId('project-companion-progress-supplement')).not.toBeInTheDocument();
    expect(screen.getByText('截止 2026.08.31 · 已完成 4 / 10 次')).toBeInTheDocument();
    expect(screen.getByText('+2 次')).toBeInTheDocument();

    // 详情面板 head「项目详情」= 详情弹窗入口（补录/完整编辑/删除）。
    fireEvent.click(screen.getAllByRole('button', { name: '项目详情' })[0]);
    expect(onView).toHaveBeenCalledWith(speaking);

    // 行内编辑钮 = 原型紧凑编辑弹窗（原型 openPcModal，原型行 33546-33548）。
    fireEvent.click(screen.getAllByRole('button', { name: '编辑 英语口语提升路线' })[0]);
    expect(onEditProject).toHaveBeenCalledWith(speaking);
  });

  it('honours the step override from the quick edit modal on the quick-advance button and detail quick presets', () => {
    renderView([task('speaking', '英语口语提升路线', 4)], [], { speaking: 5 });

    expect(screen.getByTestId('project-companion-quick-advance-speaking')).toHaveTextContent('+5 次');
    const quickGroup = screen.getByTestId('project-companion-detail-quick-advance-group');
    const quickButtons = within(quickGroup).getAllByRole('button');
    // stepOverride=5 与默认 +5 去重，仅呈现 +1 次 与 +5 次
    expect(quickButtons.map((btn) => btn.textContent?.trim())).toEqual(['+1 次', '+5 次']);
  });

  it('H-05: advances progress immediately on detail +1/+5 and minute +15/+30 buttons with undo toast', async () => {
    const speaking = task('speaking', '英语真题冲刺', 2);
    speaking.progressConfig = { type: 'count', total: 10, currentCount: 2, unit: '套' };
    const listening: Task = {
      ...task('listening', '听力精听', 30),
      progressConfig: { type: 'time', total: 120, currentCount: 30, unit: '分钟' },
    };
    const toastSpy = vi.fn<(msg: string, opts?: ProjectCompanionToastOptions) => void>();
    const onTaskRefresh = vi.fn();

    render(
      <AntdApp>
        <ProjectCompanionToastContext.Provider value={toastSpy}>
          <ProjectCompanionProgressView
            tasks={[speaking, listening]}
            progressRecords={[]}
            onTaskRefresh={onTaskRefresh}
            onView={vi.fn()}
            onCreateProject={vi.fn()}
            onEditProject={vi.fn()}
          />
        </ProjectCompanionToastContext.Provider>
      </AntdApp>,
    );

    const plusOne = screen.getByTestId('project-companion-detail-quick-advance-1');
    const plusFive = screen.getByTestId('project-companion-detail-quick-advance-5');
    expect(plusOne).toHaveTextContent('+1 套');
    expect(plusFive).toHaveTextContent('+5 套');
    // 按钮文案已带 "+" 前缀，刻意不叠加 plus 图标以避免渲染 "++1 套"
    expect(plusOne).toHaveClass('lm-ds-btn', 'lm-ds-btn--outlined', 'lm-ds-btn--themed');
    expect(plusFive).toHaveClass('lm-ds-btn', 'lm-ds-btn--outlined', 'lm-ds-btn--themed');
    expect(plusOne.querySelector('[data-figma-icon="plus"]')).toBeNull();
    expect(plusFive.querySelector('[data-figma-icon="plus"]')).toBeNull();

    fireEvent.click(plusOne);
    await waitFor(() => {
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'speaking',
        mode: 'delta',
        value: 1,
        deltaNote: '快捷推进',
      }));
    });
    expect(toastSpy).toHaveBeenCalledWith(
      expect.stringContaining('英语真题冲刺 已推进'),
      expect.objectContaining({ actionLabel: '撤销', onAction: expect.any(Function) }),
    );

    fireEvent.click(plusFive);
    await waitFor(() => {
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'speaking',
        mode: 'delta',
        value: 5,
        deltaNote: '快捷推进',
      }));
    });

    // 切换到分钟时长型项目：详情区呈现 +15 分钟 与 +30 分钟 直点按钮
    const rows = screen.getAllByTestId('project-companion-progress-row');
    fireEvent.click(rows[1]);
    const plus15 = screen.getByTestId('project-companion-detail-quick-advance-15');
    const plus30 = screen.getByTestId('project-companion-detail-quick-advance-30');
    expect(plus15).toHaveTextContent('+15 分钟');
    expect(plus30).toHaveTextContent('+30 分钟');

    fireEvent.click(plus15);
    await waitFor(() => {
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'listening',
        mode: 'delta',
        value: 15,
      }));
    });
  });

  it('H-05: allows submitting note form with empty note without browser required blocking', async () => {
    const speaking = task('speaking', '英语真题冲刺', 2);
    const toastSpy = vi.fn<(msg: string, opts?: ProjectCompanionToastOptions) => void>();

    render(
      <AntdApp>
        <ProjectCompanionToastContext.Provider value={toastSpy}>
          <ProjectCompanionProgressView
            tasks={[speaking]}
            progressRecords={[]}
            onTaskRefresh={vi.fn()}
            onView={vi.fn()}
            onCreateProject={vi.fn()}
            onEditProject={vi.fn()}
          />
        </ProjectCompanionToastContext.Provider>
      </AntdApp>,
    );

    const noteInput = screen.getByLabelText('推进备注（选填）') as HTMLInputElement;
    expect(noteInput).not.toBeRequired();
    expect(noteInput.placeholder).toContain('备注（选填）');

    // 不填备注直接点击「记一次推进」：立刻落库默认步长并以「快捷推进」入账
    fireEvent.click(screen.getByRole('button', { name: '记一次推进' }));
    await waitFor(() => {
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'speaking',
        mode: 'delta',
        value: 1,
        deltaNote: '快捷推进',
      }));
    });
    expect(toastSpy).toHaveBeenCalledWith(
      expect.stringContaining('已记录推进'),
      expect.objectContaining({ actionLabel: '撤销' }),
    );

    // 填写备注后提交：使用用户输入的备注并清空输入框
    fireEvent.change(noteInput, { target: { value: '完成第 7 套完形与阅读' } });
    fireEvent.click(screen.getByRole('button', { name: '记一次推进' }));
    await waitFor(() => {
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'speaking',
        mode: 'delta',
        value: 1,
        deltaNote: '完成第 7 套完形与阅读',
      }));
    });
    expect(noteInput.value).toBe('');
  });

  it('advances immediately on one-click +1 button, supports custom popover advance, and triggers undo via toast action', async () => {
    const speaking = task('speaking', '英语口语提升路线', 4);
    const toastSpy = vi.fn<(msg: string, opts?: ProjectCompanionToastOptions) => void>();
    const onTaskRefresh = vi.fn();

    render(
      <AntdApp>
        <ProjectCompanionToastContext.Provider value={toastSpy}>
          <ProjectCompanionProgressView
            tasks={[speaking]}
            progressRecords={[]}
            onTaskRefresh={onTaskRefresh}
            onView={vi.fn()}
            onCreateProject={vi.fn()}
            onEditProject={vi.fn()}
          />
        </ProjectCompanionToastContext.Provider>
      </AntdApp>,
    );

    // 1. 一步直达点击「+1 次」立刻落库并弹出带撤销动作的轻提示
    fireEvent.click(screen.getByTestId('project-companion-quick-advance-speaking'));
    await waitFor(() => {
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'speaking',
        mode: 'delta',
        value: 1,
      }));
    });
    expect(toastSpy).toHaveBeenCalledWith(
      expect.stringContaining('英语口语提升路线 已推进 +1 次'),
      expect.objectContaining({ actionLabel: '撤销', onAction: expect.any(Function) }),
    );

    // 2. 点击轻提示里的撤销回调，调用 softDeleteProgressRecord 撤回刚创建的流水
    const undoAction = toastSpy.mock.calls[0]?.[1]?.onAction;
    await act(async () => {
      await undoAction?.();
    });
    expect(softDeleteProgressRecord).toHaveBeenCalledWith('rec-created-1');

    // 3. 点右侧下拉箭头打开自定义推进浮层，点「+3 次」预设立刻推进 3 次且不改写主按钮默认「+1 次」
    fireEvent.click(screen.getByTestId('project-companion-custom-advance-trigger-speaking'));
    const popover = await screen.findByTestId('project-companion-custom-advance-popover-speaking');
    fireEvent.click(within(popover).getByRole('button', { name: '+3 次' }));
    await waitFor(() => {
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'speaking',
        mode: 'delta',
        value: 3,
      }));
    });
    expect(screen.getByTestId('project-companion-quick-advance-speaking')).toHaveTextContent('+1 次');
  });

  it('shows the paper empty state with the home 3D icon when no project tasks exist', () => {
    const { onCreateProject } = renderView([]);

    expect(screen.getByTestId('project-companion-progress-empty')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-progress-empty')).toHaveAttribute('data-paper-empty-icon', 'metricTasks');
    expect(screen.getByTestId('project-companion-progress-empty')).toHaveAttribute('data-material', 'paper');
    expect(screen.getByText('还没有项目型任务')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /创建第一个项目/ }));
    expect(onCreateProject).toHaveBeenCalledTimes(1);
  });

  it('renders the selected detail records and drops the due segment when no end date exists', () => {
    const noDue = { ...task('speaking', '英语口语提升路线', 4), endDate: undefined };
    renderView([noDue], [record('record-1', noDue.id, '2026-08-18', -1)]);

    expect(screen.getByTestId('project-companion-progress-detail')).toBeInTheDocument();
    // 无截止日期时不显示「截止」段（原型格式「截止 X · 已完成 a / b 单位」）。
    expect(screen.getByText('已完成 4 / 10 次')).toBeInTheDocument();
    expect(screen.getByText('-1 次')).toBeInTheDocument();
    expect(screen.queryByText('暂无推进记录')).not.toBeInTheDocument();
  });

  it('PRJ-02: resets filter to all and selects the project when clicking a completed item in the feed', async () => {
    const active = task('active', '英语阅读计划', 2);
    const done: Task = {
      ...task('done', '已完成项目', 10),
      status: 'completed',
      projectMeta: { kind: 'stage', status: 'completed', completedAt: '2026-08-18', completionSource: 'auto' },
    };
    const RailWrapper = () => {
      const [railNode, setRailNode] = useState<HTMLElement | null>(null);
      const ref = useRef<HTMLElement | null>(null);
      return (
        <AntdApp>
          <aside ref={(el) => { ref.current = el; setRailNode(el); }} data-testid="test-rail" />
          <ProjectCompanionProgressView
            tasks={[active, done]}
            progressRecords={[record('rec-done', done.id, '2026-08-18', 2)]}
            onTaskRefresh={vi.fn()}
            onView={vi.fn()}
            onCreateProject={vi.fn()}
            onEditProject={vi.fn()}
            railNode={railNode}
            railVisible
          />
        </AntdApp>
      );
    };

    render(<RailWrapper />);

    // 先切换到「进行中」筛选，此时列表只剩 active
    const filterGroup = screen.getByRole('group', { name: '项目状态筛选' });
    fireEvent.click(within(filterGroup).getByRole('button', { name: /进行中/ }));
    expect(screen.getAllByTestId('project-companion-progress-row')).toHaveLength(1);
    expect(screen.getByTestId('project-companion-progress-detail')).toHaveTextContent('英语阅读计划');

    // 点击左栏流水中已完成项目的记录：自动重置筛选为「全部项目」并选中已完成项目
    const feedRow = screen.getByTestId('project-companion-progress-feed').querySelector('.pc-feed-row') as HTMLElement;
    fireEvent.click(feedRow);

    await waitFor(() => {
      expect(within(filterGroup).getByRole('button', { name: /全部项目/ })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getAllByTestId('project-companion-progress-row')).toHaveLength(2);
      expect(screen.getByTestId('project-companion-progress-detail')).toHaveTextContent('已完成项目');
    });
  });

  it('PRJ-04 & PRJ-05: overwrites stale stepValues from lastSavedStep, allows empty step draft, and excludes mismatched historical minute units', () => {
    const p1 = task('speaking', '英语口语', 4);
    const minuteRecord: ProgressRecord = {
      id: 'rec-min',
      taskId: p1.id,
      date: '2026-08-18',
      unitType: 'minute',
      delta: 30,
      source: 'focus',
      createdAt: '2026-08-18T10:00:00.000Z',
    };
    const countRecord: ProgressRecord = {
      id: 'rec-cnt',
      taskId: p1.id,
      date: '2026-08-18',
      unitType: 'count',
      delta: 2,
      source: 'manual',
      createdAt: '2026-08-18T11:00:00.000Z',
    };

    const { rerender } = render(
      <AntdApp>
        <ProjectCompanionProgressView
          tasks={[p1]}
          progressRecords={[minuteRecord, countRecord]}
          onTaskRefresh={vi.fn()}
          onView={vi.fn()}
          onCreateProject={vi.fn()}
          onEditProject={vi.fn()}
          lastSavedStep={null}
        />
      </AntdApp>,
    );

    // 历史 minute 流水被 unitType 过滤排除（既不渲染也不误读为「次」），仅当前匹配单位记录计入与展示
    expect(screen.queryByText('+30 分钟')).not.toBeInTheDocument();
    expect(screen.queryByText('+30 次')).not.toBeInTheDocument();
    expect(screen.getByText('+2 次')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-progress-record-count')).toHaveTextContent('1条');
    expect(screen.getByTestId('project-companion-quick-advance-speaking')).toHaveTextContent('+1 次');

    // 快编保存后 lastSavedStep 覆写旧 stepValues，同步更新主按钮文案并并入详情快捷按钮组
    rerender(
      <AntdApp>
        <ProjectCompanionProgressView
          tasks={[p1]}
          progressRecords={[minuteRecord, countRecord]}
          onTaskRefresh={vi.fn()}
          onView={vi.fn()}
          onCreateProject={vi.fn()}
          onEditProject={vi.fn()}
          lastSavedStep={{ taskId: p1.id, step: 7, seq: 1 }}
        />
      </AntdApp>,
    );
    expect(screen.getByTestId('project-companion-quick-advance-speaking')).toHaveTextContent('+7 次');
    expect(screen.getByTestId('project-companion-detail-quick-advance-7')).toHaveTextContent('+7 次');
  });

  it('PRJ-07: filters archived tasks, shows paused/not_started badges & rail counts, and clears paused on advance', async () => {
    const pausedTask: Task = {
      ...task('paused-1', '搁置项目', 2),
      projectMeta: { kind: 'stage', status: 'paused', manualStatus: 'paused' },
    };
    const notStartedTask: Task = {
      ...task('future-1', '未开始项目', 0),
      startDate: '2099-01-01',
      endDate: '2099-12-31',
      projectMeta: { kind: 'stage', status: 'not_started' },
    };
    const archivedTask: Task = {
      ...task('arch-1', '已归档项目', 3),
      archived: true,
    };

    const RailWrapper = () => {
      const [railNode, setRailNode] = useState<HTMLElement | null>(null);
      return (
        <AntdApp>
          <aside ref={setRailNode} />
          <ProjectCompanionProgressView
            tasks={[pausedTask, notStartedTask, archivedTask]}
            progressRecords={[]}
            onTaskRefresh={vi.fn()}
            onView={vi.fn()}
            onCreateProject={vi.fn()}
            onEditProject={vi.fn()}
            railNode={railNode}
            railVisible
          />
        </AntdApp>
      );
    };

    render(<RailWrapper />);

    expect(screen.queryByText('已归档项目')).not.toBeInTheDocument();
    expect(screen.getAllByText('搁置').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('未开始').length).toBeGreaterThanOrEqual(2);

    // 点击搁置项目的快捷推进按钮：单条原子命令传入 clearManualStatus: true，不拆成两次写盘
    fireEvent.click(screen.getByTestId('project-companion-quick-advance-paused-1'));

    await waitFor(() => {
      expect(setProjectTaskStatus).not.toHaveBeenCalled();
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'paused-1',
        mode: 'delta',
        clearManualStatus: true,
      }));
    });

    // T07-06：未开始（未来开始日期）的次数项目应禁用推进控件并提示「项目尚未开始」
    const futureQuickBtn = screen.getByTestId('project-companion-quick-advance-future-1');
    expect(futureQuickBtn).toBeDisabled();
    expect(futureQuickBtn).toHaveAttribute('title', '项目尚未开始');
    expect(screen.getByTestId('project-companion-custom-advance-trigger-future-1')).toBeDisabled();
  });

  it('PRJ-08: disables detail stepper/note for completed projects and blocks day-limit projects', () => {
    const todayStr = formatLogicalDate(undefined, 0);
    const completedTask: Task = {
      ...task('done-1', '已完成详情禁用测试', 10),
      status: 'completed',
      projectMeta: { kind: 'stage', status: 'completed', completedAt: todayStr, completionSource: 'auto' },
    };

    const { rerender } = render(
      <AntdApp>
        <ProjectCompanionProgressView
          tasks={[completedTask]}
          progressRecords={[]}
          onTaskRefresh={vi.fn()}
          onView={vi.fn()}
          onCreateProject={vi.fn()}
          onEditProject={vi.fn()}
        />
      </AntdApp>,
    );

    const detail = screen.getByTestId('project-companion-progress-detail');
    expect(within(detail).getByTestId('project-companion-detail-quick-advance-1')).toBeDisabled();
    expect(within(detail).getByTestId('project-companion-detail-quick-advance-5')).toBeDisabled();
    expect(detail.querySelector('input[type="text"]')).toBeDisabled();
    expect(screen.getByRole('button', { name: '记一次推进' })).toBeDisabled();

    // 天数坚持项目当日已记录达上限后禁用推进按钮；未开始项目显示「项目尚未开始」（TASK-18）
    const dayTask: Task = {
      ...task('day-1', '早起打卡项目', 1),
      startDate: todayStr,
      endDate: undefined,
      progressConfig: { type: 'count', total: 21, currentCount: 1, unit: '天' },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };
    rerender(
      <AntdApp>
        <ProjectCompanionProgressView
          tasks={[dayTask]}
          progressRecords={[]}
          onTaskRefresh={vi.fn()}
          onView={vi.fn()}
          onCreateProject={vi.fn()}
          onEditProject={vi.fn()}
        />
      </AntdApp>,
    );

    const advBtn = screen.getByTestId('project-companion-quick-advance-day-1');
    expect(advBtn).toBeDisabled();
    expect(advBtn).toHaveAttribute('title', '今日天数已记录');
    expect(screen.getByTestId('project-companion-custom-advance-trigger-day-1')).toBeDisabled();
    expect(screen.getByTestId('project-companion-detail-quick-advance-1')).toBeDisabled();
    expect(screen.getByTestId('project-companion-detail-quick-advance-5')).toBeDisabled();
    expect(screen.getByRole('button', { name: '记一次推进' })).toBeDisabled();

    const futureDayTask: Task = {
      ...task('day-future', '未来打卡项目', 0),
      startDate: '2099-01-01',
      endDate: undefined,
      progressConfig: { type: 'count', total: 21, currentCount: 0, unit: '天' },
      projectMeta: { kind: 'continuous', status: 'not_started' },
    };
    rerender(
      <AntdApp>
        <ProjectCompanionProgressView
          tasks={[futureDayTask]}
          progressRecords={[]}
          onTaskRefresh={vi.fn()}
          onView={vi.fn()}
          onCreateProject={vi.fn()}
          onEditProject={vi.fn()}
        />
      </AntdApp>,
    );

    const futureAdvBtn = screen.getByTestId('project-companion-quick-advance-day-future');
    expect(futureAdvBtn).toBeDisabled();
    expect(futureAdvBtn).toHaveAttribute('title', '项目尚未开始');
    expect(screen.getByTestId('project-companion-detail-quick-advance-1')).toBeDisabled();
    expect(screen.getByTestId('project-companion-detail-quick-advance-5')).toBeDisabled();
    expect(screen.getByRole('button', { name: '记一次推进' })).toBeDisabled();
  });

  it('TASK-09: refreshes day limit and project status after crossing dayStartHour boundary', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 3, 59, 59));
    try {
      const dayTask: Task = {
        ...task('day-rollover', '跨换日点项目', 1),
        startDate: '2026-05-09',
        endDate: undefined,
        progressConfig: { type: 'count', total: 21, currentCount: 1, unit: '天' },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
      };

      render(
        <AntdApp>
          <ProjectCompanionProgressView
            tasks={[dayTask]}
            progressRecords={[]}
            dayStartHour={4}
            onTaskRefresh={vi.fn()}
            onView={vi.fn()}
            onCreateProject={vi.fn()}
            onEditProject={vi.fn()}
          />
        </AntdApp>,
      );

      expect(screen.getByTestId('project-companion-quick-advance-day-rollover')).toBeDisabled();
      expect(screen.getByTestId('project-companion-quick-advance-day-rollover')).toHaveAttribute('title', '今日天数已记录');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });

      await waitFor(() => {
        expect(screen.getByTestId('project-companion-quick-advance-day-rollover')).not.toBeDisabled();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears manualStatus not_started on advance, labels day+time as 天数坚持, supports keyboard row selection and filtered empty state', async () => {
    const notStartedTask: Task = {
      ...task('ns-1', '未开始冲刺', 1),
      projectMeta: { kind: 'stage', status: 'not_started', manualStatus: 'not_started' },
    };
    const dayTimeTask: Task = {
      ...task('dt-1', '每日阅读天数', 1),
      progressConfig: { type: 'time', total: 21, currentCount: 1, unit: '天' },
    };
    const RailWrapper = () => {
      const [railNode, setRailNode] = useState<HTMLElement | null>(null);
      return (
        <AntdApp>
          <aside ref={setRailNode} />
          <ProjectCompanionProgressView
            tasks={[notStartedTask, dayTimeTask]}
            progressRecords={[record('rec-neg', notStartedTask.id, '2026-08-18', -2)]}
            onTaskRefresh={vi.fn()}
            onView={vi.fn()}
            onCreateProject={vi.fn()}
            onEditProject={vi.fn()}
            railNode={railNode}
            railVisible
          />
        </AntdApp>
      );
    };

    render(<RailWrapper />);

    // unit === '天' 优先显示「天数坚持」而非「时长累计」
    expect(screen.getByText('天数坚持')).toBeInTheDocument();
    expect(screen.queryByText('时长累计')).not.toBeInTheDocument();

    // 左栏负向流水使用 .is-negative
    expect(document.querySelector('.pc-feed-row__val.is-negative')).toHaveTextContent('-2 次');

    // 行键盘选中
    const rows = screen.getAllByTestId('project-companion-progress-row');
    expect(rows[1]).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(rows[1], { key: 'Enter' });
    expect(screen.getByTestId('project-companion-progress-detail')).toHaveTextContent('每日阅读天数');

    // 推进未开始项目时通过单条原子命令传 clearManualStatus: true
    fireEvent.click(screen.getByTestId('project-companion-quick-advance-ns-1'));
    await waitFor(() => {
      expect(setProjectTaskStatus).not.toHaveBeenCalled();
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'ns-1',
        clearManualStatus: true,
      }));
    });

    // 筛选无结果时统一展示 .pc-empty，并可一键回全部
    const filterGroup = screen.getByRole('group', { name: '项目状态筛选' });
    fireEvent.click(within(filterGroup).getByRole('button', { name: /搁置/ }));
    const emptyText = screen.getByText('当前筛选下没有项目');
    expect(emptyText).toBeInTheDocument();
    expect(emptyText.closest('.pc-empty')).not.toBeNull();
    expect(document.querySelector('.pc-proj-list .paper-empty-state')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '查看全部项目' }));
    expect(screen.getAllByTestId('project-companion-progress-row')).toHaveLength(2);
  });

  it('PC-10: does not revert manualStatus when undo softDeleteProgressRecord returns changed=false', async () => {
    const pausedTask: Task = {
      ...task('paused-undo', '搁置撤回测试', 2),
      projectMeta: { kind: 'stage', status: 'paused', manualStatus: 'paused' },
    };
    const toastSpy = vi.fn<(msg: string, opts?: ProjectCompanionToastOptions) => void>();
    vi.mocked(softDeleteProgressRecord).mockResolvedValueOnce({ changed: false, progressRecords: [] });

    render(
      <AntdApp>
        <ProjectCompanionToastContext.Provider value={toastSpy}>
          <ProjectCompanionProgressView
            tasks={[pausedTask]}
            progressRecords={[]}
            onTaskRefresh={vi.fn()}
            onView={vi.fn()}
            onCreateProject={vi.fn()}
            onEditProject={vi.fn()}
          />
        </ProjectCompanionToastContext.Provider>
      </AntdApp>,
    );

    fireEvent.click(screen.getByTestId('project-companion-quick-advance-paused-undo'));
    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledTimes(1);
    });
    vi.mocked(setProjectTaskStatus).mockClear();

    const undoAction = toastSpy.mock.calls[0]?.[1]?.onAction;
    await act(async () => {
      await undoAction?.();
    });

    expect(softDeleteProgressRecord).toHaveBeenCalledTimes(1);
    expect(setProjectTaskStatus).not.toHaveBeenCalled();
  });

  it('PC-12 & T07-03 & T07-04: supports fractional hours (0.5 / 1.5), distinct 0.5h pills, and rejects <= 0 or over-max custom inputs', async () => {
    const hourTask: Task = {
      ...task('hour-1', '专业课精听', 0),
      timeSpent: 60,
      progressConfig: { type: 'time', total: 10, currentCount: 60, unit: '小时' },
    };

    renderView([hourTask], [], { 'hour-1': 0.5 });

    // T07-03：0.5 小时快捷推进按钮保持 +0.5 小时，不被四舍五入进位成 +1 小时
    const quickGroup = screen.getByTestId('project-companion-detail-quick-advance-group');
    expect(within(quickGroup).getByTestId('project-companion-detail-quick-advance-0.5')).toHaveTextContent('+0.5 小时');
    expect(within(quickGroup).getByTestId('project-companion-detail-quick-advance-1')).toHaveTextContent('+1 小时');

    // 1. 点击「确认推进」按钮提交 0.5 小时（form 带 noValidate，不被原生整数校验拦截）
    fireEvent.click(screen.getByTestId('project-companion-custom-advance-trigger-hour-1'));
    const popover = await screen.findByTestId('project-companion-custom-advance-popover-hour-1');
    const form = popover.querySelector('form.pc-advance-popover__custom') as HTMLFormElement;
    expect(form).toHaveAttribute('novalidate');

    const input = within(popover).getByLabelText('自定义推进数量 专业课精听') as HTMLInputElement;
    expect(input).toHaveAttribute('step', '0.5');
    fireEvent.change(input, { target: { value: '0.5' } });
    fireEvent.click(within(popover).getByRole('button', { name: '确认推进' }));

    await waitFor(() => {
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'hour-1',
        mode: 'delta',
        value: 0.5,
      }));
    });

    // 2. 按 Enter 提交 1.5 小时：不再被 parseInt 截断为 1
    fireEvent.click(screen.getByTestId('project-companion-custom-advance-trigger-hour-1'));
    const popover2 = await screen.findByTestId('project-companion-custom-advance-popover-hour-1');
    const input2 = within(popover2).getByLabelText('自定义推进数量 专业课精听') as HTMLInputElement;
    fireEvent.change(input2, { target: { value: '1.5' } });
    fireEvent.keyDown(input2, { key: 'Enter', code: 'Enter', keyCode: 13 });

    await waitFor(() => {
      expect(applyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'hour-1',
        mode: 'delta',
        value: 1.5,
      }));
    });

    // 3. T07-04：输入超过 total (20 > 10)、0 或负数：弹出明确警告且不调用 applyTaskProgress
    vi.mocked(applyTaskProgress).mockClear();
    fireEvent.click(screen.getByTestId('project-companion-custom-advance-trigger-hour-1'));
    const popover3 = await screen.findByTestId('project-companion-custom-advance-popover-hour-1');
    const input3 = within(popover3).getByLabelText('自定义推进数量 专业课精听') as HTMLInputElement;

    fireEvent.change(input3, { target: { value: '20' } });
    fireEvent.click(within(popover3).getByRole('button', { name: '确认推进' }));
    expect(await screen.findByText('单次推进数量不能超过目标总量（10 小时）')).toBeInTheDocument();
    expect(applyTaskProgress).not.toHaveBeenCalled();

    fireEvent.change(input3, { target: { value: '0' } });
    fireEvent.click(within(popover3).getByRole('button', { name: '确认推进' }));
    expect(await screen.findByText('推进数量必须大于 0')).toBeInTheDocument();
    expect(applyTaskProgress).not.toHaveBeenCalled();

    fireEvent.change(input3, { target: { value: '-5' } });
    fireEvent.click(within(popover3).getByRole('button', { name: '确认推进' }));
    expect(applyTaskProgress).not.toHaveBeenCalled();
  });

  it('T07-04: rejects fractional custom advance on count projects instead of truncating to integer', async () => {
    const countTask = task('count-1', '刷题计划', 2);
    renderView([countTask]);

    fireEvent.click(screen.getByTestId('project-companion-custom-advance-trigger-count-1'));
    const popover = await screen.findByTestId('project-companion-custom-advance-popover-count-1');
    const input = within(popover).getByLabelText('自定义推进数量 刷题计划') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1.8' } });
    fireEvent.click(within(popover).getByRole('button', { name: '确认推进' }));

    expect(await screen.findByText('当前项目只能输入整数推进数量')).toBeInTheDocument();
    expect(applyTaskProgress).not.toHaveBeenCalled();
  });

  it('PC-16: keeps stable order for progress records sharing the exact same createdAt timestamp', () => {
    const speaking = task('speaking', '同时间戳排序', 4);
    const sameTs = '2026-08-18T10:00:00.000Z';
    const records: ProgressRecord[] = [
      { id: 'r-first', taskId: 'speaking', date: '2026-08-18', unitType: 'count', delta: 1, note: '第一条同毫秒', source: 'manager', createdAt: sameTs },
      { id: 'r-second', taskId: 'speaking', date: '2026-08-18', unitType: 'count', delta: 2, note: '第二条同毫秒', source: 'manager', createdAt: sameTs },
      { id: 'r-third', taskId: 'speaking', date: '2026-08-18', unitType: 'count', delta: 3, note: '第三条同毫秒', source: 'manager', createdAt: sameTs },
    ];

    renderView([speaking], records);

    const logRows = screen.getAllByTestId('project-companion-progress-log-row');
    expect(logRows.map((row) => row.querySelector('.pc-log-row__note')?.textContent)).toEqual([
      '第一条同毫秒',
      '第二条同毫秒',
      '第三条同毫秒',
    ]);
  });

  it('T07-13: dismisses open custom advance popover when active switches to false', async () => {
    const speaking = task('speaking', '切换页签浮层关闭', 4);
    const { rerender } = render(
      <AntdApp>
        <ProjectCompanionProgressView
          tasks={[speaking]}
          progressRecords={[]}
          active
          onTaskRefresh={vi.fn()}
          onView={vi.fn()}
          onCreateProject={vi.fn()}
          onEditProject={vi.fn()}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByTestId('project-companion-custom-advance-trigger-speaking'));
    expect(await screen.findByTestId('project-companion-custom-advance-popover-speaking')).toBeInTheDocument();

    rerender(
      <AntdApp>
        <ProjectCompanionProgressView
          tasks={[speaking]}
          progressRecords={[]}
          active={false}
          onTaskRefresh={vi.fn()}
          onView={vi.fn()}
          onCreateProject={vi.fn()}
          onEditProject={vi.fn()}
        />
      </AntdApp>,
    );

    await waitFor(() => {
      const triggerBtn = screen.getByTestId('project-companion-custom-advance-trigger-speaking');
      expect(triggerBtn).not.toHaveClass('ant-popover-open');
      const popoverEl = screen.queryByTestId('project-companion-custom-advance-popover-speaking');
      const popoverRoot = popoverEl?.closest('.ant-popover');
      expect(
        !popoverEl
        || popoverRoot?.classList.contains('ant-popover-hidden')
        || popoverRoot?.classList.contains('ant-zoom-big-leave'),
      ).toBe(true);
    });
  });

  it('prevents native form submission on IME composition Enter in both note bar and custom advance popover, and closes popover on logical day change', async () => {
    const speaking = task('speaking-ime', '输入法防误提交项目', 4);
    const { rerender } = render(
      <AntdApp>
        <ProjectCompanionProgressView
          tasks={[speaking]}
          progressRecords={[]}
          logicalTodayStr="2026-08-18"
          active
          onTaskRefresh={vi.fn()}
          onView={vi.fn()}
          onCreateProject={vi.fn()}
          onEditProject={vi.fn()}
        />
      </AntdApp>,
    );

    const noteInput = screen.getByLabelText('推进备注（选填）');
    fireEvent.change(noteInput, { target: { value: 'zhongwen' } });
    const noteEnterNotCancelled = fireEvent.keyDown(noteInput, {
      key: 'Enter',
      code: 'Enter',
      keyCode: 229,
    });
    expect(noteEnterNotCancelled).toBe(false);
    expect(applyTaskProgress).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('project-companion-custom-advance-trigger-speaking-ime'));
    const popover = await screen.findByTestId('project-companion-custom-advance-popover-speaking-ime');
    const customInput = within(popover).getByLabelText('自定义推进数量 输入法防误提交项目');
    const customEnterNotCancelled = fireEvent.keyDown(customInput, {
      key: 'Enter',
      code: 'Enter',
      keyCode: 229,
    });
    expect(customEnterNotCancelled).toBe(false);
    expect(applyTaskProgress).not.toHaveBeenCalled();

    // 跨逻辑日刷新时自动收起已打开的自定义推进浮层
    rerender(
      <AntdApp>
        <ProjectCompanionProgressView
          tasks={[speaking]}
          progressRecords={[]}
          logicalTodayStr="2026-08-19"
          active
          onTaskRefresh={vi.fn()}
          onView={vi.fn()}
          onCreateProject={vi.fn()}
          onEditProject={vi.fn()}
        />
      </AntdApp>,
    );

    await waitFor(() => {
      const triggerBtn = screen.getByTestId('project-companion-custom-advance-trigger-speaking-ime');
      expect(triggerBtn).not.toHaveClass('ant-popover-open');
    });
  });
});
