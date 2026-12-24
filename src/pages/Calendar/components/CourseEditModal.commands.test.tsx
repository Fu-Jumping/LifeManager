import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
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
      <AntdApp>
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
        />
      </AntdApp>,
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
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
    expect(updateDB).not.toHaveBeenCalled();
  });

  it('soft deletes a course through calendar command instead of direct db write', async () => {
    render(
      <AntdApp>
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
        />
      </AntdApp>,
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
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
        />
      </AntdApp>,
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
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );

    const weekLabel = await screen.findByText('周次');

    expect(weekLabel.className).toContain('course-edit-week-label');
    expect(weekLabel.getAttribute('style')).toBeNull();
  });

  it('CAL-13: does not show global save error on validation errors and enforces startWeek <= endWeek', async () => {
    render(
      <AntdApp>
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
        />
      </AntdApp>,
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
    expect(document.querySelector('.ant-message-error')).toBeNull();

    // 修正为合法周次 endWeek >= startWeek 后即可正常保存
    fireEvent.change(endWeekInput, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() => {
      expect(saveCourseMock).toHaveBeenCalledTimes(1);
    });
  });

  it('validates endTime > startTime, empty course name in Chinese, and allows 20 weeks without configured semester', async () => {
    getCurrentSemesterMock.mockResolvedValueOnce(undefined as any);
    render(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={{
            id: 'course-bad-time',
            name: '   ',
            teacher: 'Prof. Li',
            color: '#10B981',
            defaultLocation: 'A101',
            semesterId: 'default',
            schedule: [
              {
                id: 'schedule-1',
                dayOfWeek: 1,
                startTime: '10:00',
                endTime: '09:00',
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
        />
      </AntdApp>,
    );

    await screen.findByDisplayValue('Prof. Li');
    await screen.findByText('翡翠绿');
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      const errorTexts = Array.from(document.querySelectorAll('.ant-form-item-explain-error')).map(
        (el) => el.textContent,
      );
      expect(errorTexts).toContain('请输入课程名称');
      expect(errorTexts).toContain('结束时间必须晚于开始时间');
    }, { timeout: 5000 });
    expect(screen.getAllByRole('spinbutton')[1]).toHaveAttribute('aria-valuemax', '20');
    expect(saveCourseMock).not.toHaveBeenCalled();
  });

  it('CAL-15: displays course time range in 12h AM/PM format when timeFormat is 12h', async () => {
    render(
      <AntdApp>
        <CourseEditModal
          visible
          timeFormat="12h"
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={{
            id: 'course-12h',
            name: 'Evening Seminar',
            color: '#1677ff',
            semesterId: 'semester-1',
            schedule: [
              {
                id: 'schedule-12h',
                dayOfWeek: 1,
                startTime: '14:00',
                endTime: '15:30',
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
            deletedAt: null,
          }}
        />
      </AntdApp>,
    );

    expect(await screen.findByDisplayValue('02:00 PM')).toBeInTheDocument();
    expect(screen.getByDisplayValue('03:30 PM')).toBeInTheDocument();
  });

  it('CAL-3 & CAL-19: preserves CourseSchedule.id across edits and normalizes legacy Sunday dayOfWeek 0 to 7', async () => {
    render(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={{
            id: 'course-preserve-ids',
            name: 'Operating Systems',
            teacher: 'Prof. Zhang',
            color: '#1677ff',
            defaultLocation: 'A101',
            semesterId: 'semester-1',
            schedule: [
              {
                id: 'schedule-1',
                dayOfWeek: 1,
                startTime: '08:00',
                endTime: '09:40',
                location: 'A101',
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
              {
                id: 'schedule-sun',
                dayOfWeek: 0,
                startTime: '14:00',
                endTime: '15:40',
                location: 'B202',
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
            deletedAt: null,
          }}
        />
      </AntdApp>,
    );

    await screen.findByDisplayValue('Operating Systems');
    // Legacy dayOfWeek === 0 renders as 周日 instead of raw "0"
    expect(screen.getByText('周日')).toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(saveCourseMock).toHaveBeenCalledTimes(1);
    });
    const savedCourse = saveCourseMock.mock.calls[0]?.[0];
    expect(savedCourse.schedule[0].id).toBe('schedule-1');
    expect(savedCourse.schedule[1].id).toBe('schedule-sun');
    expect(savedCourse.schedule[1].dayOfWeek).toBe(7);
  });
});
