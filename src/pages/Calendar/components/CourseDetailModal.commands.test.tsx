import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CourseDetailModal from './CourseDetailModal';
import { updateDB } from '../../../services/db';

const {
  setTaskCompletedMock,
  setProjectTaskStatusMock,
  saveCourseExceptionMock,
  softDeleteCourseExceptionMock,
} = vi.hoisted(() => ({
  setTaskCompletedMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  setProjectTaskStatusMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  saveCourseExceptionMock: vi.fn(async (courseException) => ({
    created: true,
    courseException,
    courseExceptions: [courseException],
  })),
  softDeleteCourseExceptionMock: vi.fn(async () => ({
    changed: true,
    courseExceptions: [],
  })),
}));

vi.mock('../../../commands/tasks', () => ({
  setTaskCompleted: setTaskCompletedMock,
}));

vi.mock('../../../commands/taskProgress', () => ({
  setProjectTaskStatus: setProjectTaskStatusMock,
}));

vi.mock('../../../commands/calendar', () => ({
  saveCourseException: saveCourseExceptionMock,
  softDeleteCourseException: softDeleteCourseExceptionMock,
}));

vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

describe('CourseDetailModal command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const findCommonAncestor = (a: HTMLElement, b: HTMLElement) => {
    let current: HTMLElement | null = a;
    while (current && !current.contains(b)) {
      current = current.parentElement;
    }
    return current;
  };

  it('updates a course task status through task command', async () => {
    render(
      <AntdApp>
        <CourseDetailModal
          visible
          onCancel={() => undefined}
          course={{
            id: 'course-1',
            name: 'Linear Algebra',
            color: '#1677ff',
            schedule: [],
            semesterId: 'semester-1',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          }}
          schedule={{
            id: 'schedule-1',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          }}
          date="2026-03-16"
          exceptions={[]}
          tasks={[
            {
              id: 'course-task-1',
              title: 'Preview notes',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              startDate: '2026-03-16',
              planDate: '2026-03-16',
              startTime: '09:15',
              endTime: '09:45',
              createdAt: '2026-03-15T00:00:00.000Z',
              updatedAt: '2026-03-15T00:00:00.000Z',
            },
          ]}
          onEditCourse={() => undefined}
          onAddTask={() => undefined}
          onRefresh={() => undefined}
        />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('course-detail-task-toggle-course-task-1'));

    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalledWith('course-task-1', true);
    });
  });

  it('saves a course note through calendar command instead of direct db write', async () => {
    render(
      <AntdApp>
        <CourseDetailModal
          visible
          onCancel={() => undefined}
          course={{
            id: 'course-1',
            name: 'Linear Algebra',
            color: '#1677ff',
            schedule: [],
            semesterId: 'semester-1',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          }}
          schedule={{
            id: 'schedule-1',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          }}
          date="2026-03-16"
          exceptions={[]}
          tasks={[]}
          onEditCourse={() => undefined}
          onAddTask={() => undefined}
          onRefresh={() => undefined}
        />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('course-detail-note-edit')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('course-detail-note-edit'));

    fireEvent.change(await screen.findByRole('textbox'), {
      target: { value: 'Bring printed slides' },
    });

    await waitFor(() => {
      expect(screen.getByTestId('course-detail-note-save')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('course-detail-note-save'));

    await waitFor(() => {
      expect(saveCourseExceptionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          courseId: 'course-1',
          originalDate: '2026-03-16',
          type: 'note',
          note: 'Bring printed slides',
        }),
      );
    });
    expect(updateDB).not.toHaveBeenCalled();
  });

  it('soft deletes an existing course note through calendar command', async () => {
    render(
      <AntdApp>
        <CourseDetailModal
          visible
          onCancel={() => undefined}
          course={{
            id: 'course-1',
            name: 'Linear Algebra',
            color: '#1677ff',
            schedule: [],
            semesterId: 'semester-1',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          }}
          schedule={{
            id: 'schedule-1',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          }}
          date="2026-03-16"
          exceptions={[
            {
              id: 'exception-1',
              courseId: 'course-1',
              originalDate: '2026-03-16',
              type: 'note',
              note: 'Old note',
              createdAt: '2026-03-16T07:00:00.000Z',
              updatedAt: '2026-03-16T07:00:00.000Z',
              deletedAt: null,
            },
          ]}
          tasks={[]}
          onEditCourse={() => undefined}
          onAddTask={() => undefined}
          onRefresh={() => undefined}
        />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('course-detail-note-edit')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('course-detail-note-edit'));

    fireEvent.change(await screen.findByRole('textbox'), {
      target: { value: '   ' },
    });

    await waitFor(() => {
      expect(screen.getByTestId('course-detail-note-save')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('course-detail-note-save'));

    await waitFor(() => {
      expect(softDeleteCourseExceptionMock).toHaveBeenCalledWith('exception-1');
    });
    expect(updateDB).not.toHaveBeenCalled();
  });

  it('uses theme-aware note styles and wraps course meta rows responsively', async () => {
    render(
      <AntdApp>
        <CourseDetailModal
          visible
          onCancel={() => undefined}
          course={{
            id: 'course-1',
            name: 'Linear Algebra',
            color: '#1677ff',
            schedule: [],
            semesterId: 'semester-1',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          }}
          schedule={{
            id: 'schedule-1',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          }}
          date="2026-03-16"
          exceptions={[]}
          tasks={[]}
          onEditCourse={() => undefined}
          onAddTask={() => undefined}
          onRefresh={() => undefined}
        />
      </AntdApp>,
    );

    const timeText = await screen.findByText('09:00 - 10:00');
    const locationText = screen.getByText('未设置地点');
    const infoRow = findCommonAncestor(timeText, locationText);
    const emptyNote = screen
      .getByText('暂无课程备注')
      .closest('div[style*="min-height: 40px"]');

    expect(infoRow).not.toBeNull();
    expect(infoRow).toHaveStyle({ flexWrap: 'wrap' });
    expect(emptyNote?.getAttribute('style')).toContain('background: var(--lm-paper-surface-subtle)');
    expect(emptyNote?.getAttribute('style')).toContain('color: var(--lm-paper-text-tertiary)');
    expect(emptyNote?.getAttribute('style')).toContain('border: 1px solid var(--lm-paper-line)');
  });

  it('CAL-09: excludes soft-deleted tasks from course detail associated tasks', async () => {
    render(
      <AntdApp>
        <CourseDetailModal
          visible
          onCancel={() => undefined}
          course={{
            id: 'course-1',
            name: 'Linear Algebra',
            color: '#1677ff',
            schedule: [],
            semesterId: 'semester-1',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          }}
          schedule={{
            id: 'schedule-1',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          }}
          date="2026-03-16"
          exceptions={[]}
          tasks={[
            {
              id: 'deleted-course-task',
              title: 'Deleted preview task',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              startDate: '2026-03-16',
              planDate: '2026-03-16',
              startTime: '09:15',
              endTime: '09:45',
              createdAt: '2026-03-15T00:00:00.000Z',
              updatedAt: '2026-03-15T00:00:00.000Z',
              deletedAt: '2026-03-16T08:00:00.000Z',
            },
            {
              id: 'active-course-task',
              title: 'Active preview task',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              startDate: '2026-03-16',
              planDate: '2026-03-16',
              startTime: '09:15',
              endTime: '09:45',
              createdAt: '2026-03-15T00:00:00.000Z',
              updatedAt: '2026-03-15T00:00:00.000Z',
            },
          ]}
          onEditCourse={() => undefined}
          onAddTask={() => undefined}
          onRefresh={() => undefined}
        />
      </AntdApp>,
    );

    expect(await screen.findByText('Active preview task')).toBeInTheDocument();
    expect(screen.queryByText('Deleted preview task')).not.toBeInTheDocument();
  });

  it('applies modify/cancel exceptions, displays course+session notes, linked/recurring tasks, and resets editing state on date change', async () => {
    const baseProps = {
      visible: true,
      onCancel: () => undefined,
      course: {
        id: 'course-1',
        name: 'Linear Algebra',
        color: '#1677ff',
        note: '携带课本和计算器',
        linkedTaskIds: ['linked-allday'],
        schedule: [],
        semesterId: 'semester-1',
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      schedule: {
        id: 'schedule-1',
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:00',
        location: 'A101',
        weekType: 'all' as const,
        startWeek: 1,
        endWeek: 20,
      },
      date: '2026-03-16',
      exceptions: [
        {
          id: 'exc-mod',
          courseId: 'course-1',
          originalDate: '2026-03-16',
          type: 'modify' as const,
          newStartTime: '14:00',
          newEndTime: '15:30',
          newLocation: 'B202',
          createdAt: '2026-03-15T00:00:00.000Z',
          updatedAt: '2026-03-15T00:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'exc-note',
          courseId: 'course-1',
          originalDate: '2026-03-16',
          type: 'note' as const,
          note: '本节随堂小测',
          createdAt: '2026-03-15T00:00:00.000Z',
          updatedAt: '2026-03-15T00:00:00.000Z',
          deletedAt: null,
        },
      ],
      tasks: [
        {
          id: 'linked-allday',
          title: '全天关联作业',
          status: 'todo' as const,
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single' as const,
          startDate: '2026-03-16',
          planDate: '2026-03-16',
          createdAt: '2026-03-15T00:00:00.000Z',
          updatedAt: '2026-03-15T00:00:00.000Z',
        },
        {
          id: 'rec-in-slot',
          title: '循环课堂任务',
          status: 'todo' as const,
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring' as const,
          startDate: '2026-03-09',
          startTime: '14:30',
          recurringRule: { frequency: 'weekly' as const, interval: 1 },
          createdAt: '2026-03-09T00:00:00.000Z',
          updatedAt: '2026-03-09T00:00:00.000Z',
        },
      ],
      onEditCourse: () => undefined,
      onAddTask: () => undefined,
      onRefresh: () => undefined,
    };

    const { rerender } = render(
      <AntdApp>
        <CourseDetailModal {...baseProps} />
      </AntdApp>,
    );

    expect(await screen.findByText('14:00 - 15:30')).toBeInTheDocument();
    expect(screen.getByText('B202')).toBeInTheDocument();
    expect(screen.getByText('本周已调课')).toBeInTheDocument();
    expect(screen.getByText('课程长期备注')).toBeInTheDocument();
    expect(screen.getByText('携带课本和计算器')).toBeInTheDocument();
    expect(screen.getByText('本节课堂备注')).toBeInTheDocument();
    expect(screen.getByText('本节随堂小测')).toBeInTheDocument();
    expect(screen.getByText('全天关联作业')).toBeInTheDocument();
    expect(screen.getByText('2026-03-16')).toBeInTheDocument();
    expect(screen.getByText('循环课堂任务')).toBeInTheDocument();
    expect(screen.getByText('14:30 起')).toBeInTheDocument();

    // 打开编辑框后切换日期，应自动重置 isEditingNote
    fireEvent.click(screen.getByTestId('course-detail-note-edit'));
    expect(screen.getByTestId('course-detail-note-save')).toBeInTheDocument();

    rerender(
      <AntdApp>
        <CourseDetailModal {...baseProps} date="2026-03-23" />
      </AntdApp>,
    );
    await waitFor(() => {
      expect(screen.queryByTestId('course-detail-note-save')).not.toBeInTheDocument();
    });
  });

  it('CAL-15 & CAL-21: matches overlapping and prior-night overnight tasks and formats times in 12h AM/PM', async () => {
    render(
      <AntdApp>
        <CourseDetailModal
          visible
          timeFormat="12h"
          onCancel={() => undefined}
          course={{
            id: 'course-overlap',
            name: 'Algorithms',
            color: '#1677ff',
            schedule: [],
            semesterId: 'semester-1',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          }}
          schedule={{
            id: 'schedule-overlap',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          }}
          date="2026-03-16"
          exceptions={[]}
          tasks={[
            {
              id: 'early-overlap',
              title: 'Early overlap prep',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              dateMode: 'single',
              startDate: '2026-03-16',
              planDate: '2026-03-16',
              startTime: '08:30',
              endTime: '09:30',
              createdAt: '2026-03-15T00:00:00.000Z',
              updatedAt: '2026-03-15T00:00:00.000Z',
            },
            {
              id: 'non-overlap',
              title: 'Before class task',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              dateMode: 'single',
              startDate: '2026-03-16',
              planDate: '2026-03-16',
              startTime: '08:00',
              endTime: '09:00',
              createdAt: '2026-03-15T00:00:00.000Z',
              updatedAt: '2026-03-15T00:00:00.000Z',
            },
          ]}
          onEditCourse={() => undefined}
          onAddTask={() => undefined}
          onRefresh={() => undefined}
        />
      </AntdApp>,
    );

    expect(await screen.findByText('09:00 AM - 10:00 AM')).toBeInTheDocument();
    expect(screen.getByText('Early overlap prep')).toBeInTheDocument();
    expect(screen.getByText('08:30 AM - 09:30 AM')).toBeInTheDocument();
    expect(screen.queryByText('Before class task')).not.toBeInTheDocument();
  });

  it('CALFOC-1: isolates multi-slot same-day notes by originalStartTime and resolves cross-day rescheduled courses onto originalDate', async () => {
    const course = {
      id: 'course-multi',
      name: 'Linear Algebra',
      color: '#1677ff',
      schedule: [
        { id: 'slot-am', dayOfWeek: 1, startTime: '09:00', endTime: '10:30', location: 'A101', weekType: 'all' as const, startWeek: 1, endWeek: 20 },
        { id: 'slot-pm', dayOfWeek: 1, startTime: '14:00', endTime: '15:30', location: 'A102', weekType: 'all' as const, startWeek: 1, endWeek: 20 },
      ],
      semesterId: 'semester-1',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    };
    const exceptions = [
      {
        id: 'note-am',
        courseId: 'course-multi',
        originalDate: '2026-03-16',
        originalStartTime: '09:00',
        type: 'note' as const,
        note: '早课专属备注',
        createdAt: '2026-03-15T00:00:00.000Z',
        updatedAt: '2026-03-15T00:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'mod-pm',
        courseId: 'course-multi',
        originalDate: '2026-03-16',
        originalStartTime: '14:00',
        type: 'modify' as const,
        newDate: '2026-03-17',
        newStartTime: '16:00',
        newEndTime: '17:30',
        newLocation: 'C301',
        createdAt: '2026-03-15T00:00:00.000Z',
        updatedAt: '2026-03-15T00:00:00.000Z',
        deletedAt: null,
      },
    ];

    render(
      <AntdApp>
        <CourseDetailModal
          visible
          onCancel={() => undefined}
          course={course}
          schedule={course.schedule[1]}
          date="2026-03-17"
          originalDate="2026-03-16"
          exceptions={exceptions}
          tasks={[]}
          onEditCourse={() => undefined}
          onAddTask={() => undefined}
          onRefresh={() => undefined}
        />
      </AntdApp>,
    );

    // 下午课已跨日改至 03-17 16:00-17:30 C301，且不应串读早课的 09:00 备注
    expect(await screen.findByText('16:00 - 17:30')).toBeInTheDocument();
    expect(screen.getByText('C301')).toBeInTheDocument();
    expect(screen.queryByText('早课专属备注')).not.toBeInTheDocument();
    expect(screen.getByText('暂无课程备注')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('course-detail-note-edit'));
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '补课带习题册' } });
    fireEvent.click(screen.getByTestId('course-detail-note-save'));

    await waitFor(() => {
      expect(saveCourseExceptionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          courseId: 'course-multi',
          originalDate: '2026-03-16',
          originalStartTime: '14:00',
          type: 'note',
          note: '补课带习题册',
        }),
      );
    });
  });

  it('CAL-2: routes progress project task toggling through setProjectTaskStatus and warns on reopening 100%-reached projects', async () => {
    const onRefresh = vi.fn();
    const projectInProgress = {
      id: 'proj-1',
      title: '课程实验项目',
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress' as const,
      startDate: '2026-03-01',
      endDate: '2026-04-30',
      progressConfig: { type: 'count' as const, total: 10, currentCount: 2, unit: '章' },
      projectMeta: { kind: 'stage' as const, status: 'in_progress' as const, manualStatus: null },
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    };
    const projectFull = {
      id: 'proj-full',
      title: '已满进度项目',
      status: 'completed' as const,
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress' as const,
      startDate: '2026-03-01',
      endDate: '2026-04-30',
      progressConfig: { type: 'count' as const, total: 5, currentCount: 5, unit: '次' },
      projectMeta: { kind: 'stage' as const, status: 'completed' as const, manualStatus: null, completedAt: '2026-03-15' },
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-15T00:00:00.000Z',
    };

    render(
      <AntdApp>
        <CourseDetailModal
          visible
          onCancel={() => undefined}
          course={{
            id: 'course-1',
            name: 'Software Engineering',
            color: '#1677ff',
            linkedTaskIds: ['proj-1', 'proj-full'],
            schedule: [],
            semesterId: 'semester-1',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          }}
          schedule={{
            id: 'schedule-1',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          }}
          date="2026-03-16"
          exceptions={[]}
          tasks={[projectInProgress, projectFull]}
          onEditCourse={() => undefined}
          onAddTask={() => undefined}
          onRefresh={onRefresh}
        />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('course-detail-task-toggle-proj-1'));
    await waitFor(() => {
      expect(setProjectTaskStatusMock).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'proj-1',
        status: 'completed',
      }));
    });
    expect(setTaskCompletedMock).not.toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalled();

    setProjectTaskStatusMock.mockClear();
    fireEvent.click(screen.getByTestId('course-detail-task-toggle-proj-full'));
    expect(await screen.findByText('进度已满，如需重新开启请先调低进度或调大目标')).toBeInTheDocument();
    expect(setProjectTaskStatusMock).not.toHaveBeenCalled();
    expect(setTaskCompletedMock).not.toHaveBeenCalled();
  });

  it('CAL-12 & CAL-20: surfaces linked recurring tasks via occurrenceMeta matching and recomputes recurring tasks when startOfWeek changes', async () => {
    const baseProps = {
      visible: true,
      onCancel: () => undefined,
      course: {
        id: 'course-rec',
        name: 'Probability',
        color: '#1677ff',
        linkedTaskIds: ['rec-daily', 'rec-friday'],
        schedule: [],
        semesterId: 'semester-1',
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      schedule: {
        id: 'schedule-sun',
        dayOfWeek: 7,
        startTime: '09:00',
        endTime: '10:00',
        weekType: 'all' as const,
        startWeek: 1,
        endWeek: 20,
      },
      date: '2026-03-15',
      exceptions: [],
      tasks: [
        {
          id: 'rec-daily',
          title: '每日刷题',
          status: 'todo' as const,
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring' as const,
          startDate: '2026-03-01',
          recurringRule: { frequency: 'daily' as const, interval: 1 },
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
        },
        {
          id: 'rec-friday',
          title: '周五固定测验',
          status: 'todo' as const,
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring' as const,
          startDate: '2026-03-06',
          recurringRule: { frequency: 'weekly' as const, interval: 1, byDay: [5] },
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
        },
        {
          id: 'rec-biweekly',
          title: '隔周周日研讨',
          status: 'todo' as const,
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring' as const,
          startDate: '2026-03-07',
          startTime: '09:15',
          endTime: '09:45',
          recurringRule: { frequency: 'weekly' as const, interval: 2, byDay: [0] },
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
        },
      ],
      onEditCourse: () => undefined,
      onAddTask: () => undefined,
      onRefresh: () => undefined,
    };

    const { rerender } = render(
      <AntdApp>
        <CourseDetailModal {...baseProps} startOfWeek={1} />
      </AntdApp>,
    );

    // CAL-12: Linked daily recurring task appears once (today's occurrence, not duplicated with yesterday) and toggles occurrence ID
    expect(await screen.findAllByText('每日刷题')).toHaveLength(1);
    const dailyToggle = screen.getByTestId('course-detail-task-toggle-rec-daily:2026-03-15');
    fireEvent.click(dailyToggle);
    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalledWith('rec-daily:2026-03-15', true);
    });

    // Linked recurring template without an occurrence on Sunday still renders (disabled checkbox) rather than vanishing
    expect(screen.getByText('周五固定测验')).toBeInTheDocument();
    expect(screen.getByTestId('course-detail-task-toggle-rec-friday')).toBeDisabled();

    // CAL-20: Under startOfWeek=1, 2026-03-07 (Sat) and 2026-03-15 (Sun) are 1 week apart (odd -> absent);
    // switching startOfWeek to 0 puts them 2 weeks apart (even -> appears immediately)
    expect(screen.queryByText('隔周周日研讨')).not.toBeInTheDocument();
    rerender(
      <AntdApp>
        <CourseDetailModal {...baseProps} startOfWeek={0} />
      </AntdApp>,
    );
    expect(await screen.findByText('隔周周日研讨')).toBeInTheDocument();
  });

  it('skips saving empty note when no note exists and uses getProjectStatus for project task checkbox state', async () => {
    const onRefresh = vi.fn();
    render(
      <AntdApp>
        <CourseDetailModal
          visible
          onCancel={() => undefined}
          course={{
            id: 'course-empty-note',
            name: 'Probability',
            color: '#1677ff',
            linkedTaskIds: ['proj-full'],
            schedule: [],
            semesterId: 'semester-1',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          }}
          schedule={{
            id: 'schedule-empty-note',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
            weekType: 'all',
            startWeek: 1,
            endWeek: 20,
          }}
          date="2026-03-16"
          exceptions={[]}
          tasks={[
            {
              id: 'proj-full',
              title: '满进度项目作业',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              dateMode: 'progress',
              startDate: '2026-03-01',
              progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 10 },
              projectMeta: { kind: 'continuous', status: 'in_progress' },
              createdAt: '2026-03-01T00:00:00.000Z',
              updatedAt: '2026-03-16T00:00:00.000Z',
            },
          ]}
          onEditCourse={() => undefined}
          onAddTask={() => undefined}
          onRefresh={onRefresh}
        />
      </AntdApp>,
    );

    // Project task with 10/10 progress renders checked via getProjectStatus even when raw task.status is 'todo'
    const projectToggle = await screen.findByTestId('course-detail-task-toggle-proj-full');
    expect(projectToggle).toBeChecked();

    // Opening empty note editor and saving blank note must be a quiet no-op
    fireEvent.click(screen.getByTestId('course-detail-note-edit'));
    fireEvent.click(screen.getByTestId('course-detail-note-save'));
    await waitFor(() => {
      expect(screen.queryByTestId('course-detail-note-save')).not.toBeInTheDocument();
    });
    expect(saveCourseExceptionMock).not.toHaveBeenCalled();
    expect(softDeleteCourseExceptionMock).not.toHaveBeenCalled();
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
