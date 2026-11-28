import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { describe, expect, it, vi } from 'vitest';
import type { ProgressRecord, Task } from '../../../types';
import ProjectCompanionProgressView from './ProjectCompanionProgressView';

vi.mock('../../../components/ProgressTaskItem', () => ({
  default: ({ task, compact, appearance }: { task: Task; compact?: boolean; appearance?: string }) => (
    <div
      data-testid={`progress-actions-${task.id}`}
      data-compact={String(compact)}
      data-appearance={appearance}
    >
      操作
    </div>
  ),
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

const renderView = (tasks: Task[], progressRecords: ProgressRecord[] = []) => {
  const onView = vi.fn();
  const onCreateProject = vi.fn();
  render(
    <AntdApp>
      <ProjectCompanionProgressView
        tasks={tasks}
        progressRecords={progressRecords}
        onTaskRefresh={vi.fn()}
        onView={onView}
        onCreateProject={onCreateProject}
      />
    </AntdApp>,
  );
  return { onView, onCreateProject };
};

describe('ProjectCompanionProgressView', () => {
  it('renders summary, project cards, recent records and compact progress controls', () => {
    const speaking = task('speaking', '英语口语提升路线', 4);
    const health = task('health', '健康生活计划', 7);
    const { onView, onCreateProject } = renderView([
      speaking,
      health,
      { ...task('ordinary', '普通任务', 2), dateMode: 'single', projectMeta: undefined, progressConfig: undefined },
    ], [record('record-1', speaking.id, '2026-08-18', 2)]);

    expect(screen.getByTestId('project-companion-progress-view')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-progress-active-count')).toHaveTextContent('2');
    expect(screen.getAllByTestId('project-companion-progress-card')).toHaveLength(2);
    expect(screen.getByText('最近记录')).toBeInTheDocument();
    expect(screen.getAllByText('+2 次').length).toBeGreaterThan(0);
    expect(screen.getByTestId('progress-actions-speaking')).toHaveAttribute('data-compact', 'true');
    expect(screen.getByTestId('progress-actions-speaking')).toHaveAttribute('data-appearance', 'paper');

    fireEvent.click(screen.getAllByRole('button', { name: /英语口语提升路线/ })[0]);
    expect(onView).toHaveBeenCalledWith(speaking);
    fireEvent.click(screen.getByRole('button', { name: /新建项目/ }));
    expect(onCreateProject).toHaveBeenCalledTimes(1);
  });

  it('shows a dedicated empty state and keeps the create action available', () => {
    const { onCreateProject } = renderView([]);

    expect(screen.getByTestId('project-companion-progress-empty')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-progress-empty')).toHaveAttribute('data-paper-empty-icon', 'metricTasks');
    expect(screen.getByTestId('project-companion-progress-empty')).toHaveAttribute('data-material', 'paper');
    expect(screen.getByText('还没有项目型任务')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /创建第一个项目/ }));
    expect(onCreateProject).toHaveBeenCalledTimes(1);
  });

  it('renders a generated empty state for the record flow when no project records exist', () => {
    renderView([task('speaking', '英语口语提升路线', 4)]);

    expect(screen.getByTestId('project-companion-progress-record-flow')).toBeInTheDocument();
    expect(screen.getByText('暂无推进记录')).toBeInTheDocument();
    expect(screen.getByText('完成一次推进后，记录会出现在这里。')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-progress-record-scroll').querySelector('[data-paper-empty-icon="metricTasks"]')).toBeInTheDocument();
  });
});
