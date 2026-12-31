import React from 'react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Task, TaskOccurrenceRecord } from '../../../types';
import TaskInfoModal from '../../../components/TaskInfoModal';
import CountdownFormModal from '../../../components/countdown/CountdownFormModal';
import { formatRelativeTaskDate, sortTaskManagerTableTasks } from '../taskManagerTableColumns';
import { useTaskManagerDerivedData } from '../hooks/useTaskManagerDerivedData';
import { useTaskManagerViewState } from '../hooks/useTaskManagerViewState';
import TaskManagerTodayProgress from '../components/TaskManagerTodayProgress';
import TaskManagerInspectorPanel from '../components/TaskManagerInspectorPanel';
import TaskManagerGanttView from '../components/TaskManagerGanttView';

if (!(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const buildTask = (overrides: Partial<Task> = {}): Task => ({
  id: overrides.id ?? 't-1',
  title: overrides.title ?? '任务',
  status: overrides.status ?? 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-05-01T00:00:00.000Z',
  updatedAt: '2026-05-01T00:00:00.000Z',
  ...overrides,
});

describe('Wave 2 time logic regressions (TM-14, TM-17, TM-42, TM-44, TM-45, TM-46, TM-72, TM-73)', () => {
  it('TM-14: formats continuous projects without overdue red styling and judges single-day stage projects by endDate', () => {
    const ongoing = buildTask({
      id: 'cont-1',
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
    });
    const ongoingFmt = formatRelativeTaskDate(ongoing, '2026-05-10');
    expect(ongoingFmt.date).toContain('至今');
    expect(ongoingFmt.tone).not.toBe('overdue');

    const completedCont = buildTask({
      id: 'cont-2',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 10 },
      projectMeta: { kind: 'continuous', status: 'completed', completedAt: '2026-05-08', manualStatus: null },
    });
    const doneFmt = formatRelativeTaskDate(completedCont, '2026-05-10');
    expect(doneFmt.date).toContain('~');
    expect(doneFmt.tone).toBe('plain');

    const singleDayStage = buildTask({
      id: 'stage-1',
      dateMode: 'progress',
      startDate: '2026-05-09',
      endDate: '2026-05-09',
      progressConfig: { type: 'count', total: 3, unit: '次', currentCount: 1 },
      projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
    });
    expect(formatRelativeTaskDate(singleDayStage, '2026-05-10').tone).toBe('overdue');
  });

  it('TM-44: sorts table tasks by effectiveDate + logical day minutes and puts all-day tasks last', () => {
    const earlyMorning = buildTask({ id: 'late-night', startDate: '2026-05-10', startTime: '01:00' });
    const morning = buildTask({ id: 'morning', startDate: '2026-05-10', startTime: '09:00' });
    const allDay = buildTask({ id: 'all-day', startDate: '2026-05-10' });
    const movedLater = buildTask({
      id: 'moved',
      startDate: '2026-05-01',
      startTime: '08:00',
      occurrenceMeta: {
        taskId: 'rec',
        occurrenceDate: '2026-05-01',
        effectiveDate: '2026-05-11',
        source: 'resolved-recurring-occurrence',
      },
    });
    const sortedAsc = sortTaskManagerTableTasks([allDay, earlyMorning, movedLater, morning], 'time', 'ascend', '2026-05-10', 4);
    expect(sortedAsc.map((t) => t.id)).toEqual(['morning', 'late-night', 'all-day', 'moved']);
  });

  it('TM-17 & TM-45: keeps scopeCounts identical across views and surfaces overdue rescheduled occurrences', () => {
    const recTpl = buildTask({
      id: 'rec-daily',
      title: '每日打卡',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });
    const occurrences: TaskOccurrenceRecord[] = [
      {
        id: 'rec-daily:2026-05-04',
        taskId: 'rec-daily',
        occurrenceDate: '2026-05-04',
        effectiveDate: '2026-05-08',
        createdAt: '2026-05-04T00:00:00.000Z',
        updatedAt: '2026-05-04T00:00:00.000Z',
      },
    ];
    const { result } = renderHook(() => {
      const viewState = useTaskManagerViewState({
        restoreState: { activeView: 'table', activeDate: '2026-05-10' },
      });
      const derived = useTaskManagerDerivedData({
        tasks: [recTpl],
        taskOccurrences: occurrences,
        viewState,
      });
      return { viewState, derived };
    });

    const tableCounts = result.current.derived.scopeCounts.timeScopes;
    expect(tableCounts.overdue).toBe(1);

    act(() => {
      result.current.viewState.setTimeScopeFilter('overdue');
    });
    expect(result.current.derived.filteredTasks.map((t) => t.id)).toEqual(['rec-daily:2026-05-04']);

    act(() => {
      result.current.viewState.setActiveTab('calendar');
    });
    expect(result.current.derived.scopeCounts.timeScopes.today).toBe(tableCounts.today);
    expect(result.current.derived.scopeCounts.timeScopes.week).toBe(tableCounts.week);
    expect(result.current.derived.scopeCounts.timeScopes.overdue).toBe(tableCounts.overdue);

    act(() => {
      result.current.viewState.setActiveTab('gantt');
    });
    expect(result.current.derived.scopeCounts.timeScopes.today).toBe(tableCounts.today);
    expect(result.current.derived.scopeCounts.timeScopes.week).toBe(tableCounts.week);
  });

  it('TM-42: excludes paused and not_started projects from TaskManagerTodayProgress denominator', () => {
    const active = buildTask({ id: 'a', startDate: '2026-05-10', planDate: '2026-05-10', status: 'completed' });
    const pausedCont = buildTask({
      id: 'p-paused',
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 1 },
      projectMeta: { kind: 'continuous', status: 'paused', manualStatus: 'paused' },
    });
    const notStartedCont = buildTask({
      id: 'p-ns',
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
      projectMeta: { kind: 'continuous', status: 'not_started', manualStatus: 'not_started' },
    });
    render(
      <TaskManagerTodayProgress
        tasks={[active, pausedCont, notStartedCont]}
        logicalDate="2026-05-10"
      />,
    );
    expect(screen.getByTestId('task-manager-today-progress')).toHaveTextContent('1/1');
  });

  it('TM-46: allows postponing overdue single task in TaskInfoModal and blocks future count project +1 in inspector', () => {
    const overdue = buildTask({ id: 'ov-1', dateMode: 'single', startDate: '2026-05-08', planDate: '2026-05-08' });
    render(
      <AntdApp>
        <TaskInfoModal open task={overdue} todayDate="2026-05-10" onClose={vi.fn()} onEdit={vi.fn()} />
      </AntdApp>,
    );
    expect(screen.getByRole('button', { name: '推迟到明天' })).toBeInTheDocument();

    const futureCountProject = buildTask({
      id: 'future-count',
      dateMode: 'progress',
      startDate: '2026-05-15',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 0 },
      projectMeta: { kind: 'continuous', status: 'not_started', manualStatus: null },
    });
    render(
      <AntdApp>
        <TaskManagerInspectorPanel
          task={futureCountProject}
          logicalDate="2026-05-10"
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDelete={vi.fn()}
          onTaskRefresh={vi.fn()}
        />
      </AntdApp>,
    );
    const blockedButtons = screen.getAllByTitle('项目尚未开始，暂不能打卡');
    expect(blockedButtons).toHaveLength(2);
    blockedButtons.forEach((btn) => expect(btn).toBeDisabled());
  });

  it('TM-72: resets Gantt user range lock on clicking 今天 so subsequent logicalDate rollover advances range', () => {
    const task = buildTask({ id: 'g-1', dateMode: 'single', startDate: '2026-05-15', planDate: '2026-05-15' });
    const { rerender } = render(
      <AntdApp>
        <TaskManagerGanttView tasks={[task]} logicalDate="2026-05-10" onView={vi.fn()} />
      </AntdApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: '后10天' }));
    fireEvent.click(screen.getByRole('button', { name: '今天' }));
    rerender(
      <AntdApp>
        <TaskManagerGanttView tasks={[task]} logicalDate="2026-05-12" onView={vi.fn()} />
      </AntdApp>,
    );
    expect(screen.getByTestId('task-gantt-content')).toHaveAttribute('data-range-start', '2026-05-11');
  });

  it('TM-73: keeps CountdownFormModal draft when dayStartHour changes while open', () => {
    const { rerender } = render(
      <AntdApp>
        <CountdownFormModal open countdown={null} dayStartHour={0} onClose={vi.fn()} onSave={vi.fn()} />
      </AntdApp>,
    );
    const titleInput = screen.getByPlaceholderText('例如：期末考试、纪念日') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '草稿不丢失' } });
    rerender(
      <AntdApp>
        <CountdownFormModal open countdown={null} dayStartHour={4} onClose={vi.fn()} onSave={vi.fn()} />
      </AntdApp>,
    );
    expect(titleInput.value).toBe('草稿不丢失');
  });
});
