import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { message } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CourseEditModal from './CourseEditModal';
import { updateDB } from '../../../services/db';

const { getCurrentSemesterMock, saveCourseMock, softDeleteCourseMock } =
  vi.hoisted(() => ({
    getCurrentSemesterMock: vi.fn(async () => ({
      id: 'semester-1',
      name: '2025-2026 First',
      startDate: '2025-09-01',
      totalWeeks: 20,
      isCurrent: true,
      createdAt: '2025-09-01T00:00:00.000Z',
      updatedAt: '2025-09-01T00:00:00.000Z',
      deletedAt: null,
    })),
    saveCourseMock: vi.fn(async (course) => ({
      created: false,
      course,
      courses: [course],
    })),
    softDeleteCourseMock: vi.fn(async () => ({
      changed: true,
      courses: [],
    })),
  }));

vi.mock('../../../commands/calendar', () => ({
  getCurrentSemester: getCurrentSemesterMock,
  saveCourse: saveCourseMock,
  softDeleteCourse: softDeleteCourseMock,
}));

vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

describe('CourseEditModal command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('saves an edited course through calendar command instead of direct db write', async () => {
    render(
      <CourseEditModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
        course={{
          id: 'course-1',
          name: 'Linear Algebra',
          teacher: 'Prof. Li',
          color: '#1677ff',
          defaultLocation: 'A101',
          semesterId: 'semester-1',
          schedule: [
            {
              id: 'schedule-1',
              dayOfWeek: 1,
              startTime: '09:00',
              endTime: '10:00',
              location: 'A101',
              weekType: 'all',
              startWeek: 1,
              endWeek: 20,
            },
          ],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          deletedAt: null,
        }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(saveCourseMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'course-1',
          name: 'Linear Algebra',
          teacher: 'Prof. Li',
          color: '#1677ff',
          semesterId: 'semester-1',
        }),
      );
    });
    expect(updateDB).not.toHaveBeenCalled();
  });

  it('soft deletes a course through calendar command instead of direct db write', async () => {
    render(
      <CourseEditModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
        course={{
          id: 'course-1',
          name: 'Linear Algebra',
          teacher: 'Prof. Li',
          color: '#1677ff',
          defaultLocation: 'A101',
          semesterId: 'semester-1',
          schedule: [
            {
              id: 'schedule-1',
              dayOfWeek: 1,
              startTime: '09:00',
              endTime: '10:00',
              location: 'A101',
              weekType: 'all',
              startWeek: 1,
              endWeek: 20,
            },
          ],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          deletedAt: null,
        }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /删除/ }));

    await waitFor(() => {
      expect(
        document.querySelector(
          '.ant-popconfirm-buttons .ant-btn-dangerous.ant-btn-primary',
        ),
      ).not.toBeNull();
    });
    fireEvent.click(
      document.querySelector(
        '.ant-popconfirm-buttons .ant-btn-dangerous.ant-btn-primary',
      ) as HTMLButtonElement,
    );

    await waitFor(() => {
      expect(softDeleteCourseMock).toHaveBeenCalledWith('course-1');
    });
    expect(updateDB).not.toHaveBeenCalled();
  });

  it('uses the current semester total weeks for new course schedules and appended time slots', async () => {
    render(
      <CourseEditModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    const weekInputs = await screen.findAllByRole('spinbutton');
    expect(weekInputs[0]).toHaveValue('1');
    expect(weekInputs[1]).toHaveValue('20');

    fireEvent.click(screen.getByRole('button', { name: /新增上课时间/ }));

    const appendedWeekInputs = await screen.findAllByRole('spinbutton');
    expect(appendedWeekInputs[2]).toHaveValue('1');
    expect(appendedWeekInputs[3]).toHaveValue('20');
  });

  it('renders week labels through the paper token class instead of inline colors', async () => {
    render(
      <CourseEditModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    const weekLabel = await screen.findByText('周次');

    expect(weekLabel.className).toContain('course-edit-week-label');
    expect(weekLabel.getAttribute('style')).toBeNull();
  });

  it('CAL-13: does not show global save error on validation errors and enforces startWeek <= endWeek', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => (() => undefined) as any);

    try {
      render(
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={{
            id: 'course-1',
            name: 'Linear Algebra',
            teacher: 'Prof. Li',
            color: '#1677ff',
            defaultLocation: 'A101',
            semesterId: 'semester-1',
            schedule: [
              {
                id: 'schedule-1',
                dayOfWeek: 1,
                startTime: '09:00',
                endTime: '10:00',
                location: 'A101',
                weekType: 'all',
                startWeek: 8,
                endWeek: 4,
              },
            ],
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
            deletedAt: null,
          }}
        />,
      );

      await screen.findByDisplayValue('Linear Algebra');
      fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

      const weekInputs = screen.getAllByRole('spinbutton');
      const endWeekInput = weekInputs[1];
      await waitFor(() => {
        expect(endWeekInput).toHaveAttribute('aria-invalid', 'true');
        expect(endWeekInput.closest('.ant-form-item')).toHaveClass('ant-form-item-has-error');
      });
      expect(saveCourseMock).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();

      // 修正为合法周次 endWeek >= startWeek 后即可正常保存
      fireEvent.change(endWeekInput, { target: { value: '12' } });
      fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
      await waitFor(() => {
        expect(saveCourseMock).toHaveBeenCalledTimes(1);
      });
    } finally {
      errorSpy.mockRestore();
    }
  });
});
