import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CourseDetailModal from './CourseDetailModal';

const { setTaskCompletedMock } = vi.hoisted(() => ({
  setTaskCompletedMock: vi.fn(async () => ({ changed: true, tasks: [] })),
}));

vi.mock('../../../commands/tasks', () => ({
  setTaskCompleted: setTaskCompletedMock,
}));

describe('CourseDetailModal command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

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
});
