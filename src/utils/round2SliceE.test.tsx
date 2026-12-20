import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import { isCourseVisibleInSemester } from '../pages/Calendar/utils';
import { buildStatisticsViewModel } from '../pages/Statistics/statisticsMetrics';
import { isSafeExternalLinkUrl } from './urlUtils';
import CalendarInspector from '../pages/Calendar/components/CalendarInspector';
import type { Course, DBData, Semester, Task } from '../types';

describe('Round 2 Slice E regressions (S-13, S-04, B-19, S-06)', () => {
  it('S-13: filters courses linked to deleted or non-current semesters', () => {
    const sem1: Semester = {
      id: 'sem-1',
      name: '2026 春',
      startDate: '2026-03-01',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    };
    const semDeleted: Semester = {
      id: 'sem-old',
      name: '2025 秋',
      startDate: '2025-09-01',
      totalWeeks: 18,
      isCurrent: false,
      deletedAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const makeCourse = (semesterId: string, deletedAt?: string | null): Course => ({
      id: `c-${semesterId}`,
      name: '课程',
      color: '#1677ff',
      semesterId,
      schedule: [],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: deletedAt ?? null,
    });

    expect(isCourseVisibleInSemester(makeCourse('sem-1'), sem1, [sem1, semDeleted])).toBe(true);
    expect(isCourseVisibleInSemester(makeCourse('default'), sem1, [sem1, semDeleted])).toBe(true);
    expect(isCourseVisibleInSemester(makeCourse('sem-old'), sem1, [sem1, semDeleted])).toBe(false);
    expect(isCourseVisibleInSemester(makeCourse('sem-other'), sem1, [sem1, semDeleted])).toBe(false);
    expect(isCourseVisibleInSemester(makeCourse('sem-1', '2026-03-02T00:00:00.000Z'), sem1, [sem1, semDeleted])).toBe(false);
  });

  it('S-04: excludes orphaned progressRecords belonging to deleted or missing project tasks', () => {
    const activeProject: Task = {
      id: 'proj-active',
      title: '活跃项目',
      status: 'todo',
      dateMode: 'progress',
      startDate: '2026-05-01',
      projectMeta: { kind: 'continuous', status: 'in_progress' },
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    };
    const deletedProject: Task = {
      ...activeProject,
      id: 'proj-deleted',
      title: '已删项目',
      deletedAt: '2026-05-02T00:00:00.000Z',
    };
    const db = {
      tasks: [activeProject, deletedProject],
      taskOccurrences: [],
      progressRecords: [
        { id: 'pr-1', taskId: 'proj-active', date: '2026-05-03', delta: 2, unitType: 'count', createdAt: '2026-05-03T10:00:00.000Z', updatedAt: '2026-05-03T10:00:00.000Z' },
        { id: 'pr-2', taskId: 'proj-deleted', date: '2026-05-03', delta: 5, unitType: 'count', createdAt: '2026-05-03T11:00:00.000Z', updatedAt: '2026-05-03T11:00:00.000Z' },
        { id: 'pr-3', taskId: 'proj-missing', date: '2026-05-03', delta: 3, unitType: 'count', createdAt: '2026-05-03T12:00:00.000Z', updatedAt: '2026-05-03T12:00:00.000Z' },
      ],
      focusLogs: [],
      habits: [],
      habitRecords: [],
      sleepRecords: [],
      dietRecords: [],
      dietFavorites: [],
      waterRecords: [],
      countdowns: [],
      journals: {},
      weeklyReviews: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      settings: { schedule: { startOfWeek: 1, dayStartHour: 0 } },
    } as unknown as DBData;

    const vm = buildStatisticsViewModel({
      data: db,
      dateRange: [dayjs('2026-05-01'), dayjs('2026-05-07')],
      rangeLabel: '本周',
      rangeType: 'week',
      today: dayjs('2026-05-07'),
    });

    expect(vm.progressPushCount).toBe(1);
    expect(vm.progressRecords.map((item) => item.id)).toEqual(['pr-1']);
    expect(vm.recentProgressRecords.map((item) => item.id)).toEqual(['pr-1']);
  });

  it('B-19: rejects protocol-relative, root-relative, file, and javascript URLs', () => {
    expect(isSafeExternalLinkUrl('https://example.com/path')).toBe(true);
    expect(isSafeExternalLinkUrl('mailto:test@example.com')).toBe(true);
    expect(isSafeExternalLinkUrl('#heading')).toBe(true);
    expect(isSafeExternalLinkUrl('//evil.example/a')).toBe(false);
    expect(isSafeExternalLinkUrl('/etc/passwd')).toBe(false);
    expect(isSafeExternalLinkUrl('\\\\server\\share\\file')).toBe(false);
    expect(isSafeExternalLinkUrl('file:///C:/Windows/System32')).toBe(false);
    expect(isSafeExternalLinkUrl('javascript:alert(1)')).toBe(false);
  });

  it('S-06: allows linking a new task and prunes ghost deleted IDs when fewer than 3 active tasks remain', async () => {
    const course: Course = {
      id: 'course-1',
      name: '高等数学',
      color: '#1677ff',
      semesterId: 'sem-1',
      schedule: [{ id: 'sch-1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 16 }],
      linkedTaskIds: ['ghost-1', 'ghost-2', 'active-1'],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    };
    const activeTask1: Task = {
      id: 'active-1',
      title: '练习题一',
      status: 'todo',
      dateMode: 'single',
      planDate: '2026-05-04',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    };
    const activeTask2: Task = {
      ...activeTask1,
      id: 'active-2',
      title: '练习题二',
    };
    const onCoursePatch = vi.fn(async (_id: string, updater: (latest: Course) => Course) => {
      updater(course);
    });
    const weekStart = dayjs('2026-05-04');
    const weekDays = Array.from({ length: 7 }, (_, i) => weekStart.add(i, 'day'));

    render(
      <AntdApp>
        <CalendarInspector
          open
          weekDays={weekDays}
          weekNum={1}
          startHour={8}
          endHour={22}
          startOfWeek={1}
          courses={[course]}
          weekTasks={[activeTask1, activeTask2]}
          allTasks={[activeTask1, activeTask2]}
          courseExceptions={[]}
          layers={{ courses: true, study: true, work: true, life: true }}
          selected={{ type: 'course', id: 'course-1', scheduleId: 'sch-1' }}
          onClose={vi.fn()}
          onSelect={vi.fn()}
          onCourseEdit={vi.fn()}
          onCourseDetail={vi.fn()}
          onCourseUpdate={vi.fn()}
          onCoursePatch={onCoursePatch}
          onToggleCourseSkip={vi.fn()}
          onStartFocusCourse={vi.fn()}
          onTaskEdit={vi.fn()}
          onTaskOpen={vi.fn()}
          onTaskCheck={vi.fn()}
          onTaskRename={vi.fn()}
          onTaskSceneChange={vi.fn()}
          onTaskUnslot={vi.fn()}
          onStartFocus={vi.fn()}
          onQuickSchedule={vi.fn()}
          onOpenWeeklyReview={vi.fn()}
        />
      </AntdApp>,
    );

    const select = await screen.findByLabelText('选择要关联的任务');
    fireEvent.change(select, { target: { value: 'active-2' } });
    fireEvent.click(screen.getByRole('button', { name: '添加' }));

    await waitFor(() => {
      expect(onCoursePatch).toHaveBeenCalledTimes(1);
    });
    const updater = onCoursePatch.mock.calls[0][1];
    expect(updater(course).linkedTaskIds).toEqual(['active-1', 'active-2']);
  });
});
