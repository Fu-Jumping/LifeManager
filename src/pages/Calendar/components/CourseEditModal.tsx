// src/pages/Calendar/components/CourseEditModal.tsx
import React, { useEffect, useRef, useState } from 'react';
import {
  App,
  Form,
  InputNumber,
  Popconfirm,
  Select,
  TimePicker,
} from 'antd';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import {
  getCurrentSemester,
  saveCourse,
  saveCourseException,
  softDeleteCourse,
  softDeleteCourseException,
} from '../../../commands/calendar';
import { appRepository } from '../../../repositories/appRepository';
import { calendarRepository } from '../../../repositories/calendarRepository';
import {
  hasCourseScheduleMigrationCandidate,
  planCourseExceptionReconciliation,
} from '../utils';
import type { Course, CourseException, CourseSchedule, Semester } from '../../../types';
import { PaperModal } from '../../../components/paper';
import {
  DSButton,
  DSInput,
  DSSegmented,
  FigmaIcon,
} from '../../../components/design-system';

const CALENDAR_PAPER_FLOATING_PANEL_CLASS = 'paper-floating calendar-paper-floating-panel';

const { Option } = Select;

interface CourseEditModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  course?: Course | null;
  timeFormat?: '12h' | '24h';
}

const DAY_OPTIONS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 7, label: '周日' },
];

const PRESET_COLORS = [
  { value: '#10B981', label: '翡翠绿' },
  { value: '#f5222d', label: '朱砂红' },
  { value: '#fa8c16', label: '琥珀橙' },
  { value: '#fadb14', label: '明黄' },
  { value: '#1677ff', label: '晴空蓝' },
  { value: '#722ed1', label: '葡萄紫' },
  { value: '#eb2f96', label: '玫瑰粉' },
  { value: '#13c2c2', label: '青碧色' },
  { value: '#a0d911', label: '青柠绿' },
  { value: '#2f54eb', label: '靛青蓝' },
  { value: '#faad14', label: '金盏黄' },
  { value: '#d4380d', label: '砖红' },
] as const;

const WEEK_TYPE_OPTIONS = [
  { value: 'all', label: '每周' },
  { value: 'odd', label: '单周' },
  { value: 'even', label: '双周' },
] as const;

const DEFAULT_COURSE_START_WEEK = 1;
const DEFAULT_COURSE_END_WEEK = 16;

const HiddenScheduleIdField: React.FC<{ value?: string }> = () => null;

const serializeCourseFormValues = (values: Record<string, unknown>): string => {
  const rawSchedule = Array.isArray(values.schedule) ? values.schedule : [];
  const normalizedSchedule = rawSchedule.map((item) => {
    const slot = (item ?? {}) as Record<string, unknown>;
    const timeRange = Array.isArray(slot.timeRange) ? slot.timeRange : [];
    const startVal = timeRange[0];
    const endVal = timeRange[1];
    const startText = dayjs.isDayjs(startVal) && startVal.isValid() ? startVal.format('HH:mm') : '';
    const endText = dayjs.isDayjs(endVal) && endVal.isValid() ? endVal.format('HH:mm') : '';
    return {
      id: typeof slot.id === 'string' ? slot.id : '',
      dayOfWeek: slot.dayOfWeek === 0 ? 7 : (slot.dayOfWeek ?? null),
      startTime: startText,
      endTime: endText,
      locationBuilding: typeof slot.locationBuilding === 'string' ? slot.locationBuilding : '',
      locationRoom: typeof slot.locationRoom === 'string' ? slot.locationRoom : '',
      weekType: typeof slot.weekType === 'string' ? slot.weekType : 'all',
      startWeek: slot.startWeek ?? null,
      endWeek: slot.endWeek ?? null,
    };
  });
  return JSON.stringify({
    name: typeof values.name === 'string' ? values.name : '',
    teacher: typeof values.teacher === 'string' ? values.teacher : '',
    color: typeof values.color === 'string' ? values.color : '',
    defaultLocation: typeof values.defaultLocation === 'string' ? values.defaultLocation : '',
    schedule: normalizedSchedule,
  });
};

const CourseEditModal: React.FC<CourseEditModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  course,
  timeFormat,
}) => {
  const is12Hours = timeFormat === '12h';
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const submittingRef = useRef(false);
  const dirtyRef = useRef(false);
  const initialFormSnapshotRef = useRef<string | null>(null);
  const currentSemesterRef = useRef<Semester | undefined>(undefined);
  const discardConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const [snapshotCourse, setSnapshotCourse] = useState<Course | null>(course ?? null);
  const [currentSemesterId, setCurrentSemesterId] = useState('default');
  const [currentSemesterTotalWeeks, setCurrentSemesterTotalWeeks] = useState(DEFAULT_COURSE_END_WEEK);
  const maxExistingEndWeek = Math.max(0, ...(course?.schedule ?? []).map((item) => item.endWeek || 0));
  const maxScheduleWeek = Math.max(currentSemesterTotalWeeks, 20, maxExistingEndWeek);

  useEffect(() => {
    let alive = true;

    const initForm = async () => {
      if (!visible) {
        return;
      }

      submittingRef.current = false;
      dirtyRef.current = false;
      initialFormSnapshotRef.current = null;
      setLoading(false);
      setSnapshotCourse(course ?? null);

      let currentSemester: Awaited<ReturnType<typeof getCurrentSemester>> = undefined;
      try {
        currentSemester = await getCurrentSemester();
      } catch (error) {
        console.error('Failed to load current semester:', error);
        if (alive) {
          message.error('加载学期信息失败，已使用默认配置');
        }
      }
      if (!alive) {
        return;
      }

      currentSemesterRef.current = currentSemester;
      setCurrentSemesterTotalWeeks(currentSemester?.totalWeeks || DEFAULT_COURSE_END_WEEK);

      if (course) {
        const normalizedSchedules = course.schedule.map((schedule) => ({
          ...schedule,
          id: schedule.id || uuidv4(),
        }));
        const normalizedCourse: Course = {
          ...course,
          schedule: normalizedSchedules,
        };
        setSnapshotCourse(normalizedCourse);
        setCurrentSemesterId(course.semesterId);
        const initialValues = {
          name: course.name,
          teacher: course.teacher,
          color: course.color,
          defaultLocation: course.defaultLocation,
          schedule: normalizedSchedules.map((schedule) => {
            const parts = (schedule.location || '').split(' ');
            let locationBuilding = '';
            let locationRoom = schedule.location || '';
            if (parts.length >= 2) {
              locationBuilding = parts[0];
              locationRoom = parts.slice(1).join(' ');
            }

            return {
              ...schedule,
              dayOfWeek: schedule.dayOfWeek === 0 ? 7 : schedule.dayOfWeek,
              timeRange: [
                dayjs(schedule.startTime, 'HH:mm'),
                dayjs(schedule.endTime, 'HH:mm'),
              ],
              locationBuilding,
              locationRoom,
            };
          }),
        };
        form.setFieldsValue(initialValues);
        dirtyRef.current = false;
        initialFormSnapshotRef.current = serializeCourseFormValues(initialValues);
        return;
      }

      form.resetFields();
      setCurrentSemesterId(currentSemester?.id || 'default');
      const defaultValues = {
        color: '#10B981',
        schedule: [
          {
            dayOfWeek: 1,
            weekType: 'all',
            startWeek: DEFAULT_COURSE_START_WEEK,
            endWeek: currentSemester?.totalWeeks || DEFAULT_COURSE_END_WEEK,
          },
        ],
      };
      form.setFieldsValue(defaultValues);
      dirtyRef.current = false;
      initialFormSnapshotRef.current = serializeCourseFormValues(defaultValues);
    };

    void initForm();

    return () => {
      alive = false;
    };
  }, [visible, course, form]);

  const handleOk = async () => {
    if (!visible || submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);
    let succeeded = false;
    try {
      const values = await form.validateFields();

      const schedules: CourseSchedule[] = values.schedule.map((schedule: {
        id?: string;
        dayOfWeek: number;
        timeRange: [dayjs.Dayjs, dayjs.Dayjs];
        locationBuilding?: string;
        locationRoom?: string;
        weekType: CourseSchedule['weekType'];
        startWeek: number;
        endWeek: number;
      }) => {
        const start = schedule.timeRange?.[0];
        const end = schedule.timeRange?.[1];
        if (!dayjs.isDayjs(start) || !start.isValid() || !dayjs.isDayjs(end) || !end.isValid()) {
          throw new Error('请选择有效的上课时间段');
        }
        if (
          !Number.isInteger(schedule.startWeek)
          || !Number.isInteger(schedule.endWeek)
          || schedule.startWeek < 1
          || schedule.endWeek < schedule.startWeek
          || schedule.endWeek > maxScheduleWeek
        ) {
          throw new Error('周次必须为有效整数范围');
        }
        return {
          id: schedule.id || uuidv4(),
          dayOfWeek: schedule.dayOfWeek,
          startTime: start.format('HH:mm'),
          endTime: end.format('HH:mm'),
          location:
            schedule.locationBuilding || schedule.locationRoom
              ? `${schedule.locationBuilding || ''} ${schedule.locationRoom || ''}`.trim()
              : undefined,
          weekType: schedule.weekType,
          startWeek: schedule.startWeek,
          endWeek: schedule.endWeek,
        };
      });

      const nowIso = new Date().toISOString();
      const targetCourse = snapshotCourse ?? course;

      if (targetCourse) {
        await saveCourse({
          ...targetCourse,
          name: values.name.trim(),
          teacher: values.teacher,
          color: values.color,
          defaultLocation: values.defaultLocation,
          schedule: schedules,
        }, nowIso, { rejectIfDeleted: true });

        const oldSchedules = targetCourse.schedule ?? [];
        if (hasCourseScheduleMigrationCandidate(oldSchedules, schedules)) {
          let existingExceptions: CourseException[] = [];
          try {
            const read = await calendarRepository.readCourseExceptions();
            if (Array.isArray(read)) {
              existingExceptions = read;
            }
          } catch {
            existingExceptions = [];
          }
          if (existingExceptions.some((item) => !item.deletedAt && item.courseId === targetCourse.id)) {
            let startOfWeek: 0 | 1 = 1;
            try {
              const settings = await appRepository.readCollection('settings');
              if (settings?.schedule?.startOfWeek === 0 || settings?.schedule?.startOfWeek === 1) {
                startOfWeek = settings.schedule.startOfWeek;
              }
            } catch {
              startOfWeek = 1;
            }
            const loadedSemester = currentSemesterRef.current;
            const applicableSemester =
              loadedSemester
              && !loadedSemester.deletedAt
              && (!targetCourse.semesterId || targetCourse.semesterId === 'default' || targetCourse.semesterId === loadedSemester.id)
                ? loadedSemester
                : undefined;
            const { updates, deleteIds } = planCourseExceptionReconciliation({
              courseId: targetCourse.id,
              oldSchedules,
              newSchedules: schedules,
              courseExceptions: existingExceptions,
              semester: applicableSemester,
              startOfWeek,
            });
            for (const updatedException of updates) {
              await saveCourseException(updatedException, nowIso);
            }
            for (const deleteId of deleteIds) {
              await softDeleteCourseException(deleteId, nowIso);
            }
          }
        }

        message.success('课程已更新');
      } else {
        await saveCourse({
          id: uuidv4(),
          name: values.name.trim(),
          teacher: values.teacher,
          color: values.color,
          defaultLocation: values.defaultLocation,
          schedule: schedules,
          createdAt: nowIso,
          updatedAt: nowIso,
          semesterId: currentSemesterId || 'default',
          deletedAt: null,
        });
        message.success('课程已创建');
      }

      succeeded = true;
      dirtyRef.current = false;
      initialFormSnapshotRef.current = null;
      onSuccess();
    } catch (error) {
      if ((error as { errorFields?: unknown[] } | null)?.errorFields) {
        return;
      }
      console.error(error);
      message.error('保存失败');
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setLoading(false);
      }
    }
  };

  const handleDelete = async () => {
    const targetCourse = course ?? snapshotCourse;
    if (!visible || !targetCourse || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    let succeeded = false;
    try {
      const result = await softDeleteCourse(targetCourse.id);
      succeeded = true;
      if (result.changed) {
        message.success('课程已删除');
      }
      onSuccess();
    } catch (error) {
      console.error(error);
      message.error('删除失败');
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!visible) {
      discardConfirmRef.current?.destroy();
      discardConfirmRef.current = null;
      dirtyRef.current = false;
      initialFormSnapshotRef.current = null;
    }
  }, [visible]);

  useEffect(() => () => {
    discardConfirmRef.current?.destroy();
    discardConfirmRef.current = null;
  }, []);

  // AntD 6 的 form.setFieldsValue 回填初值会自动把字段标为 touched，
  // 因此不能依赖 form.isFieldsTouched()，改用显式修改标记与初始快照比对。
  const hasUnsavedChanges = () => {
    if (!dirtyRef.current) return false;
    if (initialFormSnapshotRef.current === null) return true;
    return serializeCourseFormValues(form.getFieldsValue(true)) !== initialFormSnapshotRef.current;
  };

  const confirmBeforeClose = () => {
    if (submittingRef.current) return false;
    if (!hasUnsavedChanges()) return true;
    if (!discardConfirmRef.current) {
      discardConfirmRef.current = modal.confirm({
        title: '尚未保存修改，是否直接关闭？',
        content: '关闭后将丢失当前未保存的课程内容。',
        okText: '直接关闭',
        cancelText: '继续编辑',
        okType: 'danger',
        onOk: () => {
          discardConfirmRef.current = null;
          dirtyRef.current = false;
          initialFormSnapshotRef.current = null;
          onCancel();
        },
        onCancel: () => {
          discardConfirmRef.current = null;
        },
      });
    }
    return false;
  };

  const handleRequestClose = () => {
    if (confirmBeforeClose()) {
      onCancel();
    }
  };

  const selectClassNames = { popup: { root: CALENDAR_PAPER_FLOATING_PANEL_CLASS } };
  const timePickerClassNames = { popup: { root: CALENDAR_PAPER_FLOATING_PANEL_CLASS } };

  return (
    <>
      {!visible ? <Form form={form} component={false} /> : null}
      <PaperModal
        className="calendar-paper-modal"
        title={course ? '编辑课程' : '新建课程'}
        open={visible}
        subtitle={course ? '调整课程信息与上课时间' : '添加课程到当前学期'}
        onBeforeClose={confirmBeforeClose}
        onClose={onCancel}
        closeDisabled={loading}
        kind="form"
        size="wide"
        width={700}
        fixedFooter
        closeLabel="关闭课程编辑"
        dataTestId="course-edit-paper-modal"
        footer={[
          course ? (
            <Popconfirm
              key="delete"
              title="确定删除这门课程吗？"
              onConfirm={handleDelete}
              disabled={loading}
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true, loading, disabled: loading }}
              classNames={{ root: CALENDAR_PAPER_FLOATING_PANEL_CLASS }}
            >
              <DSButton
                intent="danger"
                mode="outlined"
                disabled={loading}
                icon={<FigmaIcon name="trash" size={16} />}
                className="task-edit-paper-form__delete"
                data-testid="course-edit-delete"
              >
                删除
              </DSButton>
            </Popconfirm>
          ) : null,
          <DSButton key="cancel" mode="outlined" disabled={loading} onClick={handleRequestClose}>
            取消
          </DSButton>,
          <DSButton key="submit" loading={loading} disabled={loading} onClick={handleOk}>
            保存
          </DSButton>,
        ]}
      >
        <Form form={form} layout="vertical" disabled={loading} className="paper-form-stack course-edit-paper-form" onValuesChange={() => { dirtyRef.current = true; }}>
          <section className="paper-section-card">
            <div className="paper-form-row">
              <Form.Item
                name="name"
                label="课程名称"
                rules={[{ required: true, whitespace: true, message: '请输入课程名称' }]}
                style={{ flex: 2 }}
              >
                <DSInput placeholder="例如：高等数学" />
              </Form.Item>
              <Form.Item name="teacher" label="教师" style={{ flex: 1 }}>
                <DSInput placeholder="选填" />
              </Form.Item>
              <Form.Item name="color" label="颜色" style={{ flex: 1 }}>
                <Select aria-label="课程颜色" classNames={selectClassNames}>
                  {PRESET_COLORS.map((color) => (
                    <Option key={color.value} value={color.value} label={color.label}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span
                          aria-hidden="true"
                          style={{
                            width: 14,
                            height: 14,
                            background: color.value,
                            borderRadius: 4,
                            flexShrink: 0,
                          }}
                        />
                        <span>{color.label}</span>
                      </span>
                    </Option>
                  ))}
                </Select>
              </Form.Item>
            </div>
          </section>

          <section className="paper-section-card">
            <Form.Item name="defaultLocation" label="默认地点" style={{ marginBottom: 0 }}>
              <DSInput placeholder="例如：A101" />
            </Form.Item>
          </section>

          <section className="paper-section-card">
            <Form.List
              name="schedule"
              rules={[
                {
                  validator: async (_, schedules) => {
                    if (!Array.isArray(schedules) || schedules.length === 0) {
                      return Promise.reject(new Error('请至少添加一条上课时间'));
                    }
                    return Promise.resolve();
                  },
                },
              ]}
            >
              {(fields, { add, remove }, { errors }) => (
                <div className="course-edit-schedule-stack">
                  {fields.map(({ key, name, ...restField }) => (
                    <div key={key} className="course-edit-paper-schedule-card">
                      <Form.Item {...restField} name={[name, 'id']} noStyle>
                        <HiddenScheduleIdField />
                      </Form.Item>
                      {fields.length > 1 ? (
                        <DSButton
                          size="sm"
                          iconOnly
                          mode="outlined"
                          className="course-edit-schedule-remove"
                          icon={<FigmaIcon name="minus-circle" size={14} />}
                          aria-label="删除这条上课时间"
                          data-testid={`course-edit-remove-schedule-${name}`}
                          onClick={() => {
                            dirtyRef.current = true;
                            remove(name);
                          }}
                        />
                      ) : null}

                      <div className="course-edit-schedule-row">
                        <Form.Item
                          {...restField}
                          name={[name, 'dayOfWeek']}
                          rules={[{ required: true, message: '请选择星期' }]}
                          style={{ width: 100, marginBottom: 0 }}
                        >
                          <Select placeholder="星期" classNames={selectClassNames}>
                            {DAY_OPTIONS.map((item) => (
                              <Option key={item.value} value={item.value}>
                                {item.label}
                              </Option>
                            ))}
                          </Select>
                        </Form.Item>
                        <Form.Item
                          {...restField}
                          name={[name, 'timeRange']}
                          rules={[
                            { required: true, message: '请选择时间段' },
                            {
                              validator(_, value) {
                                if (!Array.isArray(value) || value.length !== 2 || !value[0] || !value[1]) {
                                  return Promise.resolve();
                                }
                                if (!dayjs.isDayjs(value[0]) || !value[0].isValid() || !dayjs.isDayjs(value[1]) || !value[1].isValid()) {
                                  return Promise.reject(new Error('请选择有效的时间段'));
                                }
                                const startMin = (value[0].hour() * 60) + value[0].minute();
                                const endMin = (value[1].hour() * 60) + value[1].minute();
                                if (endMin <= startMin) {
                                  return Promise.reject(new Error('结束时间必须晚于开始时间'));
                                }
                                return Promise.resolve();
                              },
                            },
                          ]}
                          style={{ width: 200, marginBottom: 0 }}
                        >
                          <TimePicker.RangePicker
                            use12Hours={is12Hours}
                            format={is12Hours ? 'hh:mm A' : 'HH:mm'}
                            placeholder={['开始时间', '结束时间']}
                            classNames={timePickerClassNames}
                          />
                        </Form.Item>
                        <div className="course-edit-location-group">
                          <Form.Item {...restField} name={[name, 'locationBuilding']} noStyle>
                            <DSInput placeholder="教学楼" />
                          </Form.Item>
                          <Form.Item {...restField} name={[name, 'locationRoom']} noStyle>
                            <DSInput placeholder="教室" />
                          </Form.Item>
                        </div>
                      </div>

                      <div className="course-edit-week-row">
                        <span className="course-edit-week-label">周次</span>
                        <Form.Item
                          {...restField}
                          name={[name, 'startWeek']}
                          initialValue={DEFAULT_COURSE_START_WEEK}
                          rules={[
                            { required: true, message: '请输入开始周' },
                            {
                              validator(_, value) {
                                if (value !== undefined && value !== null && !Number.isInteger(value)) {
                                  return Promise.reject(new Error('周次必须为整数'));
                                }
                                return Promise.resolve();
                              },
                            },
                          ]}
                          style={{ marginBottom: 0 }}
                        >
                          <InputNumber
                            min={1}
                            max={maxScheduleWeek}
                            precision={0}
                            size="small"
                            style={{ width: 60 }}
                            className="course-edit-week-input"
                          />
                        </Form.Item>
                        <span className="course-edit-week-label">-</span>
                        <Form.Item
                          {...restField}
                          name={[name, 'endWeek']}
                          initialValue={currentSemesterTotalWeeks}
                          dependencies={[['schedule', name, 'startWeek']]}
                          rules={[
                            { required: true, message: '请输入结束周' },
                            ({ getFieldValue }) => ({
                              validator(_, value) {
                                if (value !== undefined && value !== null && !Number.isInteger(value)) {
                                  return Promise.reject(new Error('周次必须为整数'));
                                }
                                const startWeek = getFieldValue(['schedule', name, 'startWeek']);
                                if (
                                  typeof startWeek === 'number'
                                  && typeof value === 'number'
                                  && value < startWeek
                                ) {
                                  return Promise.reject(new Error('结束周不能小于开始周'));
                                }
                                return Promise.resolve();
                              },
                            }),
                          ]}
                          style={{ marginBottom: 0 }}
                        >
                          <InputNumber
                            min={1}
                            max={maxScheduleWeek}
                            precision={0}
                            size="small"
                            style={{ width: 60 }}
                            className="course-edit-week-input"
                          />
                        </Form.Item>
                        <Form.Item
                          {...restField}
                          name={[name, 'weekType']}
                          initialValue="all"
                          style={{ marginBottom: 0, marginLeft: 8 }}
                        >
                          <DSSegmented
                            options={[...WEEK_TYPE_OPTIONS]}
                            size="sm"
                            aria-label="周类型"
                            className="course-edit-modal__week-type"
                            data-testid="course-edit-week-type-switch"
                          />
                        </Form.Item>
                      </div>
                    </div>
                  ))}
                  <Form.ErrorList errors={errors} />
                  <DSButton
                    mode="outlined"
                    className="course-edit-add-schedule"
                    icon={<FigmaIcon name="plus" size={14} />}
                    onClick={() => {
                      dirtyRef.current = true;
                      add({
                        dayOfWeek: 1,
                        weekType: 'all',
                        startWeek: DEFAULT_COURSE_START_WEEK,
                        endWeek: currentSemesterTotalWeeks,
                      });
                    }}
                  >
                    新增上课时间
                  </DSButton>
                </div>
              )}
            </Form.List>
          </section>
        </Form>
      </PaperModal>
    </>
  );
};

export default CourseEditModal;
