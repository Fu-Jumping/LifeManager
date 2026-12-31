import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CourseEditModal from './CourseEditModal';
import { getDB, updateDB } from '../../../services/db';

const {
  getCurrentSemesterMock,
  saveCourseMock,
  updateCourseWithExceptionReconciliationMock,
  softDeleteCourseMock,
  saveCourseExceptionMock,
  softDeleteCourseExceptionMock,
} = vi.hoisted(() => ({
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
  updateCourseWithExceptionReconciliationMock: vi.fn(async (course) => ({
    created: false,
    course,
    courses: [course],
  })),
  softDeleteCourseMock: vi.fn(async () => ({
    changed: true,
    courses: [],
  })),
  saveCourseExceptionMock: vi.fn(async (courseException) => ({
    created: false,
    courseException,
    courseExceptions: [courseException],
  })),
  softDeleteCourseExceptionMock: vi.fn(async () => ({
    changed: true,
    courseExceptions: [],
  })),
}));

vi.mock('../../../commands/calendar', () => ({
  getCurrentSemester: getCurrentSemesterMock,
  saveCourse: saveCourseMock,
  updateCourseWithExceptionReconciliation: updateCourseWithExceptionReconciliationMock,
  softDeleteCourse: softDeleteCourseMock,
  saveCourseException: saveCourseExceptionMock,
  softDeleteCourseException: softDeleteCourseExceptionMock,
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
      expect(updateCourseWithExceptionReconciliationMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'course-1',
          name: 'Linear Algebra',
          teacher: 'Prof. Li',
          color: '#1677ff',
          semesterId: 'semester-1',
        }),
        expect.any(String),
        expect.objectContaining({ rejectIfDeleted: true }),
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
    expect(updateCourseWithExceptionReconciliationMock).not.toHaveBeenCalled();
    expect(document.querySelector('.ant-message-error')).toBeNull();

    // 修正为合法周次 endWeek >= startWeek 后即可正常保存
    fireEvent.change(endWeekInput, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() => {
      expect(updateCourseWithExceptionReconciliationMock).toHaveBeenCalledTimes(1);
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
    await screen.findByRole('button', { name: '翡翠绿' });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      const errorTexts = Array.from(document.querySelectorAll('.ant-form-item-explain-error')).map(
        (el) => el.textContent,
      );
      expect(errorTexts).toContain('请输入课程名称');
      expect(errorTexts).toContain('结束时间必须晚于开始时间');
    }, { timeout: 5000 });
    expect(screen.getAllByRole('spinbutton')[1]).toHaveAttribute('aria-valuemax', '20');
    expect(updateCourseWithExceptionReconciliationMock).not.toHaveBeenCalled();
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
      expect(updateCourseWithExceptionReconciliationMock).toHaveBeenCalledTimes(1);
    });
    const savedCourse = updateCourseWithExceptionReconciliationMock.mock.calls[0]?.[0];
    expect(savedCourse.schedule[0].id).toBe('schedule-1');
    expect(savedCourse.schedule[1].id).toBe('schedule-sun');
    expect(savedCourse.schedule[1].dayOfWeek).toBe(7);
  });

  it('T09-01 (1/2): closes without discard confirmation when untouched after setFieldsValue in edit and create modes', async () => {
    const onCancel = vi.fn();
    const { rerender } = render(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={onCancel}
          onSuccess={() => undefined}
          course={{
            id: 'course-untouched',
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

    await screen.findByDisplayValue('Linear Algebra', {}, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('尚未保存修改，是否直接关闭？')).not.toBeInTheDocument();

    // 新建模式下未修改直接关闭，同样不弹确认框
    onCancel.mockClear();
    rerender(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={onCancel}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );
    await screen.findByRole('button', { name: '翡翠绿' }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('尚未保存修改，是否直接关闭？')).not.toBeInTheDocument();
  });

  it('T09-01 (2/2): prompts discard confirmation on real edits or adding slots and skips prompt after reverting', async () => {
    const onCancel = vi.fn();
    render(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={onCancel}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );
    await screen.findByRole('button', { name: '翡翠绿' }, { timeout: 5000 });

    // 修改字段后再改回原值，视为无未保存修改
    const nameInput = screen.getByPlaceholderText('例如：高等数学');
    fireEvent.change(nameInput, { target: { value: '概率论' } });
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    expect(onCancel).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: '直接关闭' }, { timeout: 5000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));

    fireEvent.change(nameInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    // 仅点击“新增上课时间”也触发未保存确认
    onCancel.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /新增上课时间/ }));
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    expect(onCancel).not.toHaveBeenCalled();
    const confirmBtns = await screen.findAllByRole('button', { name: '直接关闭' }, { timeout: 5000 });
    fireEvent.click(confirmBtns[confirmBtns.length - 1]);
    await waitFor(() => {
      expect(onCancel).toHaveBeenCalledTimes(1);
    });
  });

  it('T09-04: migrates matching CourseExceptions when slot startTime changes and soft-deletes orphaned exceptions when slot is removed', async () => {
    getCurrentSemesterMock.mockResolvedValue({
      id: 'semester-1',
      name: '2026 春',
      startDate: '2026-05-04',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      deletedAt: null,
    });
    vi.mocked(getDB).mockResolvedValue({
      courseExceptions: [
        {
          id: 'exc-am',
          courseId: 'course-1',
          originalDate: '2026-05-04',
          originalStartTime: '08:00',
          type: 'cancel',
          reason: '早课停课',
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'exc-pm-mod',
          courseId: 'course-1',
          originalDate: '2026-05-04',
          originalStartTime: '14:00',
          type: 'modify',
          newDate: '2026-05-05',
          newStartTime: '10:00',
          newEndTime: '11:40',
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'exc-pm-note',
          courseId: 'course-1',
          originalDate: '2026-05-04',
          originalStartTime: '14:00',
          type: 'note',
          note: '带习题册',
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
          deletedAt: null,
        },
      ],
      settings: { schedule: { startOfWeek: 1 } },
    } as any);

    const course = {
      id: 'course-1',
      name: '高等数学',
      teacher: 'Prof. Li',
      color: '#1677ff',
      defaultLocation: 'A101',
      semesterId: 'semester-1',
      schedule: [
        {
          id: 'slot-am',
          dayOfWeek: 1,
          startTime: '08:00',
          endTime: '09:40',
          location: 'A101',
          weekType: 'all' as const,
          startWeek: 1,
          endWeek: 16,
        },
        {
          id: 'slot-pm',
          dayOfWeek: 1,
          startTime: '14:00',
          endTime: '15:40',
          location: 'A102',
          weekType: 'all' as const,
          startWeek: 1,
          endWeek: 16,
        },
      ],
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      deletedAt: null,
    };

    const { rerender } = render(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={course}
        />
      </AntdApp>,
    );

    await screen.findByDisplayValue('高等数学');
    const startInputs = screen.getAllByPlaceholderText('开始时间');
    const endInputs = screen.getAllByPlaceholderText('结束时间');
    fireEvent.click(startInputs[1]);
    fireEvent.change(startInputs[1], { target: { value: '14:30' } });
    fireEvent.keyDown(startInputs[1], { key: 'Enter', code: 'Enter' });
    fireEvent.keyDown(endInputs[1], { key: 'Enter', code: 'Enter' });
    const okBtn = document.querySelector<HTMLButtonElement>('.ant-picker-ok button');
    if (okBtn) {
      fireEvent.click(okBtn);
    }

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(updateCourseWithExceptionReconciliationMock).toHaveBeenCalledTimes(1);
    });
    expect(updateCourseWithExceptionReconciliationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'course-1',
        schedule: expect.arrayContaining([
          expect.objectContaining({ id: 'slot-pm', startTime: '14:30' }),
        ]),
      }),
      expect.any(String),
      expect.objectContaining({ rejectIfDeleted: true }),
    );
    expect(saveCourseExceptionMock).not.toHaveBeenCalled();
    expect(softDeleteCourseExceptionMock).not.toHaveBeenCalled();

    // 删除下午时段时，统一经原子命令 updateCourseWithExceptionReconciliation 提交，不再分散写异常集合
    vi.clearAllMocks();
    rerender(
      <AntdApp>
        <CourseEditModal
          visible={false}
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={course}
        />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={course}
        />
      </AntdApp>,
    );

    await screen.findByDisplayValue('高等数学');
    fireEvent.click(screen.getByTestId('course-edit-remove-schedule-1'));
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(updateCourseWithExceptionReconciliationMock).toHaveBeenCalledTimes(1);
    });
    expect(updateCourseWithExceptionReconciliationMock.mock.calls[0]?.[0]?.schedule).toHaveLength(1);
    expect(softDeleteCourseExceptionMock).not.toHaveBeenCalled();
  });

  it('T09-10 (1/2): lists active cancel/modify CourseExceptions in CourseEditModal and restores them via softDeleteCourseException', async () => {
    const onExceptionChanged = vi.fn();
    vi.mocked(getDB).mockResolvedValue({
      courseExceptions: [
        {
          id: 'exc-cancel-1',
          courseId: 'course-1',
          originalDate: '2026-05-04',
          originalStartTime: '08:00',
          type: 'cancel',
          reason: '本周调休',
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'exc-mod-1',
          courseId: 'course-1',
          originalDate: '2026-05-11',
          originalStartTime: '08:00',
          type: 'modify',
          newDate: '2026-05-12',
          newStartTime: '10:00',
          newEndTime: '11:40',
          newLocation: 'B202',
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'exc-other-course',
          courseId: 'course-2',
          originalDate: '2026-05-04',
          type: 'cancel',
          deletedAt: null,
        },
      ],
      settings: { schedule: { startOfWeek: 1 } },
    } as any);

    render(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          onExceptionChanged={onExceptionChanged}
          course={{
            id: 'course-1',
            name: '高等数学',
            teacher: 'Prof. Li',
            color: '#1677ff',
            defaultLocation: 'A101',
            semesterId: 'semester-1',
            schedule: [
              {
                id: 'slot-1',
                dayOfWeek: 1,
                startTime: '08:00',
                endTime: '09:40',
                location: 'A101',
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: '2026-05-01T00:00:00.000Z',
            updatedAt: '2026-05-01T00:00:00.000Z',
            deletedAt: null,
          }}
        />
      </AntdApp>,
    );

    const section = await screen.findByTestId('course-edit-exceptions-section');
    expect(section).toHaveTextContent('调休与调课记录');
    expect(section).toHaveTextContent('2 条');
    expect(section).toHaveTextContent('已调休');
    expect(section).toHaveTextContent('已调课');
    expect(section).toHaveTextContent('05/04 08:00');
    expect(section).toHaveTextContent('改至 05/12 10:00–11:40 · B202');
    expect(screen.queryByTestId('course-edit-exception-row-exc-other-course')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('course-edit-restore-exception-exc-cancel-1'));

    await waitFor(() => {
      expect(softDeleteCourseExceptionMock).toHaveBeenCalledWith('exc-cancel-1');
    });
    expect(onExceptionChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('course-edit-exception-row-exc-cancel-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('course-edit-exception-row-exc-mod-1')).toBeInTheDocument();
  });

  it('T09-10 (2/2): warns clearly when schedule weeks exceed configured semester totalWeeks and hides warning when within bounds or unconfigured', async () => {
    getCurrentSemesterMock.mockResolvedValueOnce({
      id: 'sem-short',
      name: '12周短学期',
      startDate: '2026-05-04',
      totalWeeks: 12,
      isCurrent: true,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      deletedAt: null,
    });

    const { rerender } = render(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={{
            id: 'course-short-sem',
            name: '专题研讨',
            color: '#10B981',
            semesterId: 'sem-short',
            schedule: [
              {
                id: 'slot-1',
                dayOfWeek: 1,
                startTime: '09:00',
                endTime: '10:30',
                weekType: 'all',
                startWeek: 1,
                endWeek: 12,
              },
            ],
            createdAt: '2026-05-01T00:00:00.000Z',
            updatedAt: '2026-05-01T00:00:00.000Z',
            deletedAt: null,
          }}
        />
      </AntdApp>,
    );

    await screen.findByDisplayValue('专题研讨');
    expect(screen.queryByTestId('course-edit-week-overflow-warning-0')).not.toBeInTheDocument();

    const weekInputs = screen.getAllByRole('spinbutton');
    fireEvent.change(weekInputs[1], { target: { value: '18' } });

    const warning = await screen.findByTestId('course-edit-week-overflow-warning-0');
    expect(warning).toHaveTextContent('当前学期共 12 周，第 13–18 周超出学期总周数，不会在周历显示');

    // 改回 12 周后警告消失
    fireEvent.change(weekInputs[1], { target: { value: '12' } });
    await waitFor(() => {
      expect(screen.queryByTestId('course-edit-week-overflow-warning-0')).not.toBeInTheDocument();
    });

    // 未配置学期时不显示超周警告
    getCurrentSemesterMock.mockResolvedValueOnce(undefined as any);
    rerender(
      <AntdApp>
        <CourseEditModal
          visible={false}
          onCancel={() => undefined}
          onSuccess={() => undefined}
        />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={{
            id: 'course-no-sem',
            name: '通识选修',
            color: '#10B981',
            semesterId: 'default',
            schedule: [
              {
                id: 'slot-1',
                dayOfWeek: 1,
                startTime: '09:00',
                endTime: '10:30',
                weekType: 'all',
                startWeek: 1,
                endWeek: 18,
              },
            ],
            createdAt: '2026-05-01T00:00:00.000Z',
            updatedAt: '2026-05-01T00:00:00.000Z',
            deletedAt: null,
          }}
        />
      </AntdApp>,
    );
    await screen.findByDisplayValue('通识选修');
    expect(screen.queryByTestId('course-edit-week-overflow-warning-0')).not.toBeInTheDocument();
  });

  it('shows inline week-range validation error instead of silently clamping when submitting out-of-range weeks after blur', async () => {
    render(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={{
            id: 'course-week-bounds',
            name: '计算机网络',
            color: '#10B981',
            semesterId: 'semester-1',
            schedule: [
              {
                id: 'slot-1',
                dayOfWeek: 1,
                startTime: '09:00',
                endTime: '10:30',
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: '2026-05-01T00:00:00.000Z',
            updatedAt: '2026-05-01T00:00:00.000Z',
            deletedAt: null,
          }}
        />
      </AntdApp>,
    );

    await screen.findByDisplayValue('计算机网络');
    const weekInputs = screen.getAllByRole('spinbutton');
    fireEvent.change(weekInputs[1], { target: { value: '99' } });
    // 模拟真实浏览器点击「保存」前先触发失焦，确保不会被静默夹回 maxScheduleWeek 而绕过校验
    fireEvent.blur(weekInputs[1]);
    expect(weekInputs[1]).toHaveValue('99');
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    expect(await screen.findByText(/周次范围需在 1–\d+ 之间/, undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(updateCourseWithExceptionReconciliationMock).not.toHaveBeenCalled();
    expect(document.querySelector('.ant-message-error')).toBeNull();
  });

  it('rejects non-integer week text (1.5 / 3abc) after blur instead of silently saving stale week values', async () => {
    render(
      <AntdApp>
        <CourseEditModal
          visible
          onCancel={() => undefined}
          onSuccess={() => undefined}
          course={{
            id: 'course-week-non-integer',
            name: '编译原理',
            color: '#10B981',
            semesterId: 'semester-1',
            schedule: [
              {
                id: 'slot-1',
                dayOfWeek: 2,
                startTime: '14:00',
                endTime: '15:30',
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: '2026-05-01T00:00:00.000Z',
            updatedAt: '2026-05-01T00:00:00.000Z',
            deletedAt: null,
          }}
        />
      </AntdApp>,
    );

    await screen.findByDisplayValue('编译原理');
    const weekInputs = screen.getAllByRole('spinbutton');
    fireEvent.change(weekInputs[1], { target: { value: '1.5' } });
    fireEvent.blur(weekInputs[1]);
    expect(weekInputs[1]).toHaveValue('1.5');
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    expect(await screen.findByText('周次必须为整数', undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(updateCourseWithExceptionReconciliationMock).not.toHaveBeenCalled();

    fireEvent.change(weekInputs[1], { target: { value: '3abc' } });
    fireEvent.blur(weekInputs[1]);
    expect(weekInputs[1]).toHaveValue('3abc');
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    expect(await screen.findByText('周次必须为整数', undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(updateCourseWithExceptionReconciliationMock).not.toHaveBeenCalled();
  });
});
