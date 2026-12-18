import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CourseDetailModal from './CourseDetailModal';
import { updateDB } from '../../../services/db';

const {
  setTaskCompletedMock,
  saveCourseExceptionMock,
  softDeleteCourseExceptionMock,
} = vi.hoisted(() => ({
  setTaskCompletedMock: vi.fn(async () => ({ changed: true, tasks: [] })),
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
      />,
    );

    fireEvent.click(await screen.findByTestId('course-detail-task-toggle-course-task-1'));

    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalledWith('course-task-1', true);
    });
  });

  it('saves a course note through calendar command instead of direct db write', async () => {
    render(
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
      />,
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
      />,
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
      />,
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
      />,
    );

    expect(await screen.findByText('Active preview task')).toBeInTheDocument();
    expect(screen.queryByText('Deleted preview task')).not.toBeInTheDocument();
  });
});
