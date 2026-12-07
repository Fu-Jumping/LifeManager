import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { describe, expect, it, vi } from 'vitest';
import type { ProgressRecord, Task } from '../../../types';
import ProjectCompanionProgressView from './ProjectCompanionProgressView';

vi.mock('../../../commands/taskProgress', () => ({
  applyTaskProgress: vi.fn(async () => ({ changed: true })),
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

    // 行内步进器与推进按钮。
    expect(screen.getAllByRole('button', { name: '推进' }).length).toBe(2);
    expect(screen.getAllByRole('button', { name: '增加步长' }).length).toBeGreaterThan(0);

    // 选中详情面板（默认选中第一行）；无独立补录按钮行（原型行 33578-33604）。
    expect(screen.getByTestId('project-companion-progress-detail')).toBeInTheDocument();
    expect(screen.queryByTestId('project-companion-progress-supplement')).not.toBeInTheDocument();
    expect(screen.getByText('截止 2026.08.31 · 已完成 4 / 10 次')).toBeInTheDocument();
    expect(screen.getByText('+2 次')).toBeInTheDocument();

    // 详情面板 head「编辑项目」= 详情弹窗入口（补录/完整编辑/删除）。
    fireEvent.click(screen.getAllByRole('button', { name: '编辑项目' })[0]);
    expect(onView).toHaveBeenCalledWith(speaking);

    // 行内编辑钮 = 原型紧凑编辑弹窗（原型 openPcModal，原型行 33546-33548）。
    fireEvent.click(screen.getAllByRole('button', { name: '编辑 英语口语提升路线' })[0]);
    expect(onEditProject).toHaveBeenCalledWith(speaking);
  });

  it('honours the step override from the quick edit modal', () => {
    renderView([task('speaking', '英语口语提升路线', 4)], [], { speaking: 5 });

    const inputs = screen.getAllByLabelText('本次推进数量 英语口语提升路线');
    expect((inputs[0] as HTMLInputElement).value).toBe('5');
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
});
