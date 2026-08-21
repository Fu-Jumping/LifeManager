// src/pages/Calendar/components/CourseEditModal.tsx
import React, { useEffect, useState } from 'react';
import { Button, Form, Input, InputNumber, Popconfirm, Select, Space, TimePicker, message } from 'antd';
import { DeleteOutlined, MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import {
  getCurrentSemester,
  saveCourse,
  softDeleteCourse,
} from '../../../commands/calendar';
import type { Course, CourseSchedule } from '../../../types';
import GreenhouseSegmentedControl from '../../../components/GreenhouseSegmentedControl';
import { GreenhouseModal, greenhouseModalFloatingPanelClassNames } from '../../../components/greenhouse-modal';

const { Option } = Select;

interface CourseEditModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  course?: Course | null;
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
  '#10B981',
  '#f5222d',
  '#fa8c16',
  '#fadb14',
  '#1677ff',
  '#722ed1',
  '#eb2f96',
  '#13c2c2',
  '#a0d911',
  '#2f54eb',
  '#faad14',
  '#d4380d',
];

const DEFAULT_COURSE_START_WEEK = 1;
const DEFAULT_COURSE_END_WEEK = 16;

const CourseEditModal: React.FC<CourseEditModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  course,
}) => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [currentSemesterId, setCurrentSemesterId] = useState('default');
  const [currentSemesterTotalWeeks, setCurrentSemesterTotalWeeks] = useState(DEFAULT_COURSE_END_WEEK);

  useEffect(() => {
    let alive = true;

    const initForm = async () => {
      if (!visible) {
        return;
      }

      const currentSemester = await getCurrentSemester();
      if (!alive) {
        return;
      }

      setCurrentSemesterTotalWeeks(currentSemester?.totalWeeks || DEFAULT_COURSE_END_WEEK);

      if (course) {
        setCurrentSemesterId(course.semesterId);
        form.setFieldsValue({
          name: course.name,
          teacher: course.teacher,
          color: course.color,
          defaultLocation: course.defaultLocation,
          schedule: course.schedule.map((schedule) => {
            const parts = (schedule.location || '').split(' ');
            let locationBuilding = '';
            let locationRoom = schedule.location || '';
            if (parts.length >= 2) {
              locationBuilding = parts[0];
              locationRoom = parts.slice(1).join(' ');
            }

            return {
              ...schedule,
              timeRange: [
                dayjs(schedule.startTime, 'HH:mm'),
                dayjs(schedule.endTime, 'HH:mm'),
              ],
              locationBuilding,
              locationRoom,
            };
          }),
        });
        return;
      }

      form.resetFields();
      setCurrentSemesterId(currentSemester?.id || 'default');
      form.setFieldsValue({
        color: '#10B981',
        schedule: [
          {
            dayOfWeek: 1,
            weekType: 'all',
            startWeek: DEFAULT_COURSE_START_WEEK,
            endWeek: currentSemester?.totalWeeks || DEFAULT_COURSE_END_WEEK,
          },
        ],
      });
    };

    void initForm();

    return () => {
      alive = false;
    };
  }, [visible, course, form]);

  const handleOk = async () => {
    try {
      setLoading(true);
      const values = await form.validateFields();

      const schedules: CourseSchedule[] = values.schedule.map((schedule: any) => ({
        id: schedule.id || uuidv4(),
        dayOfWeek: schedule.dayOfWeek,
        startTime: schedule.timeRange[0].format('HH:mm'),
        endTime: schedule.timeRange[1].format('HH:mm'),
        location:
          schedule.locationBuilding || schedule.locationRoom
            ? `${schedule.locationBuilding || ''} ${schedule.locationRoom || ''}`.trim()
            : undefined,
        weekType: schedule.weekType,
        startWeek: schedule.startWeek,
        endWeek: schedule.endWeek,
      }));

      const nowIso = new Date().toISOString();

      if (course) {
        await saveCourse({
          ...course,
          name: values.name,
          teacher: values.teacher,
          color: values.color,
          defaultLocation: values.defaultLocation,
          schedule: schedules,
        });
        message.success('课程已更新');
      } else {
        await saveCourse({
          id: uuidv4(),
          name: values.name,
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

      onSuccess();
    } catch (error) {
      console.error(error);
      message.error('保存失败');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!course) {
      return;
    }

    try {
      setLoading(true);
      await softDeleteCourse(course.id);
      message.success('课程已删除');
      onSuccess();
    } catch (error) {
      console.error(error);
      message.error('删除失败');
    } finally {
      setLoading(false);
    }
  };

  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };
  const timePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };

  return (
    <>
      <Form form={form} component={false} />
      <GreenhouseModal
        title={course ? '编辑课程' : '新建课程'}
        open={visible}
        subtitle={course ? '调整课程信息与上课时间' : '添加课程到当前学期'}
        onClose={onCancel}
        kind="form"
        size="wide"
        width={700}
        fixedFooter
        closeLabel="关闭课程编辑"
        dataTestId="course-edit-greenhouse-modal"
        footer={[
          course ? (
            <Popconfirm
              key="delete"
              title="确定删除这门课程吗？"
              onConfirm={handleDelete}
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
            >
              <Button danger icon={<DeleteOutlined />} className="task-edit-greenhouse-form__delete">
                删除
              </Button>
            </Popconfirm>
          ) : null,
          <Button key="cancel" onClick={onCancel}>
            取消
          </Button>,
          <Button key="submit" type="primary" loading={loading} onClick={handleOk}>
            保存
          </Button>,
        ]}
      >
        <Form form={form} layout="vertical" className="greenhouse-modal-form-stack course-edit-greenhouse-form">
          <section className="greenhouse-modal-section-card">
          <div className="greenhouse-modal-form-row">
            <Form.Item
              name="name"
              label="课程名称"
              rules={[{ required: true }]}
              style={{ flex: 2 }}
            >
              <Input placeholder="例如：高等数学" />
            </Form.Item>
            <Form.Item name="teacher" label="教师" style={{ flex: 1 }}>
              <Input placeholder="选填" />
            </Form.Item>
            <Form.Item name="color" label="颜色" style={{ flex: 1 }}>
              <Select classNames={selectClassNames}>
                {PRESET_COLORS.map((color) => (
                  <Option key={color} value={color}>
                    <div
                      style={{
                        width: 20,
                        height: 20,
                        background: color,
                        borderRadius: 4,
                      }}
                    />
                  </Option>
                ))}
              </Select>
            </Form.Item>
          </div>
          </section>

          <section className="greenhouse-modal-section-card">
            <Form.Item name="defaultLocation" label="默认地点" style={{ marginBottom: 0 }}>
              <Input placeholder="例如：A101" />
            </Form.Item>
          </section>

          <section className="greenhouse-modal-section-card">
          <Form.List name="schedule">
            {(fields, { add, remove }) => (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {fields.map(({ key, name, ...restField }) => (
                  <div
                    key={key}
                    style={{
                      padding: 16,
                      borderRadius: 8,
                      border: '1px solid rgba(126, 164, 102, 0.24)',
                      background: 'rgba(249, 255, 239, 0.18)',
                      position: 'relative',
                    }}
                  >
                    <Space wrap style={{ display: 'flex', marginBottom: 8 }} align="start">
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
                        rules={[{ required: true, message: '请选择时间段' }]}
                        style={{ width: 200, marginBottom: 0 }}
                      >
                        <TimePicker.RangePicker format="HH:mm" classNames={timePickerClassNames} />
                      </Form.Item>
                      <div style={{ width: 240, maxWidth: '100%' }}>
                        <Space.Compact style={{ width: '100%' }}>
                          <Form.Item name={[name, 'locationBuilding']} noStyle>
                            <Input style={{ width: '50%' }} placeholder="教学楼" />
                          </Form.Item>
                          <Form.Item name={[name, 'locationRoom']} noStyle>
                            <Input style={{ width: '50%' }} placeholder="教室" />
                          </Form.Item>
                        </Space.Compact>
                      </div>
                    </Space>

                    <Space align="center" style={{ marginTop: 8 }}>
                      <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>周次</span>
                      <Form.Item
                        {...restField}
                        name={[name, 'startWeek']}
                        initialValue={DEFAULT_COURSE_START_WEEK}
                        style={{ marginBottom: 0 }}
                      >
                        <InputNumber min={1} max={Math.max(currentSemesterTotalWeeks, DEFAULT_COURSE_END_WEEK)} size="small" style={{ width: 60 }} />
                      </Form.Item>
                      <span>-</span>
                      <Form.Item
                        {...restField}
                        name={[name, 'endWeek']}
                        initialValue={currentSemesterTotalWeeks}
                        style={{ marginBottom: 0 }}
                      >
                        <InputNumber min={1} max={Math.max(currentSemesterTotalWeeks, DEFAULT_COURSE_END_WEEK)} size="small" style={{ width: 60 }} />
                      </Form.Item>
                      <Form.Item
                        {...restField}
                        name={[name, 'weekType']}
                        initialValue="all"
                        style={{ marginBottom: 0, marginLeft: 8 }}
                      >
                        <GreenhouseSegmentedControl
                          options={[
                            { value: 'all', label: '每周' },
                            { value: 'odd', label: '单周' },
                            { value: 'even', label: '双周' },
                          ]}
                          ariaLabel="周类型"
                          className="course-edit-modal__week-type"
                          testId="course-edit-week-type-switch"
                        />
                      </Form.Item>
                    </Space>

                    {fields.length > 1 ? (
                      <Button
                        type="text"
                        danger
                        icon={<MinusCircleOutlined />}
                        onClick={() => remove(name)}
                        style={{ position: 'absolute', top: 8, right: 8 }}
                      />
                    ) : null}
                  </div>
                ))}
                <Button
                  type="dashed"
                   onClick={() => add({
                     dayOfWeek: 1,
                     weekType: 'all',
                     startWeek: DEFAULT_COURSE_START_WEEK,
                     endWeek: currentSemesterTotalWeeks,
                   })}
                  block
                  icon={<PlusOutlined />}
                >
                  新增上课时间
                </Button>
              </div>
            )}
          </Form.List>
          </section>
        </Form>
      </GreenhouseModal>
    </>
  );
};

export default CourseEditModal;
