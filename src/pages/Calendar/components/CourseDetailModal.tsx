// src/pages/Calendar/components/CourseDetailModal.tsx
import React, { useMemo, useState } from 'react';
import { message } from 'antd';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import {
  saveCourseException,
  softDeleteCourseException,
} from '../../../commands/calendar';
import { setTaskCompleted } from '../../../commands/tasks';
import type { Course, CourseException, CourseSchedule, Task } from '../../../types';
import { PaperModal } from '../../../components/paper';
import {
  DSButton,
  DSCheckbox,
  DSGhostButton,
  DSTextarea,
  FigmaIcon,
} from '../../../components/design-system';

interface CourseDetailModalProps {
  visible: boolean;
  onCancel: () => void;
  course: Course | null;
  schedule: CourseSchedule | null;
  date: string | null;
  exceptions: CourseException[];
  tasks?: Task[];
  onEditCourse: (course: Course) => void;
  onAddTask: (date: string, startTime: string, endTime: string) => void;
  onRefresh: () => void;
}

const CourseDetailModal: React.FC<CourseDetailModalProps> = ({
  visible,
  onCancel,
  course,
  schedule,
  date,
  exceptions,
  tasks = [],
  onEditCourse,
  onAddTask,
  onRefresh,
}) => {
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [noteContent, setNoteContent] = useState('');
  const [loading, setLoading] = useState(false);

  const currentNote = useMemo(() => {
    if (!course || !date) {
      return null;
    }

    return (
      exceptions.find(
        (item) =>
          item.courseId === course.id &&
          item.originalDate === date &&
          item.type === 'note' &&
          !item.deletedAt,
      ) ?? null
    );
  }, [course, date, exceptions]);

  const courseTasks = useMemo(() => {
    if (!schedule || !date) {
      return [];
    }

    return tasks.filter((task) => {
      if (task.deletedAt) {
        return false;
      }
      const taskDate = task.startDate || task.planDate;
      if (taskDate !== date || !task.startTime) {
        return false;
      }

      const [courseStartHour, courseStartMinute] = schedule.startTime.split(':').map(Number);
      const [courseEndHour, courseEndMinute] = schedule.endTime.split(':').map(Number);
      const [taskStartHour, taskStartMinute] = task.startTime.split(':').map(Number);
      const courseStart = courseStartHour * 60 + courseStartMinute;
      const courseEnd = courseEndHour * 60 + courseEndMinute;
      const taskStart = taskStartHour * 60 + taskStartMinute;

      return taskStart >= courseStart && taskStart < courseEnd;
    });
  }, [tasks, schedule, date]);

  const handleSaveNote = async () => {
    if (!course || !date) {
      return;
    }

    try {
      setLoading(true);
      const nextNote = noteContent.trim();

      if (currentNote) {
        if (!nextNote) {
          await softDeleteCourseException(currentNote.id);
        } else {
          await saveCourseException({
            ...currentNote,
            note: nextNote,
            deletedAt: null,
          });
        }
      } else if (nextNote) {
        await saveCourseException({
          id: uuidv4(),
          courseId: course.id,
          originalDate: date,
          type: 'note',
          note: nextNote,
        });
      }

      message.success('课程备注已保存');
      setIsEditingNote(false);
      onRefresh();
    } catch (error) {
      console.error(error);
      message.error('保存失败');
    } finally {
      setLoading(false);
    }
  };

  const handleTaskCheck = async (taskId: string, checked: boolean) => {
    try {
      await setTaskCompleted(taskId, checked);
      onRefresh();
    } catch (error) {
      console.error(error);
      message.error('任务状态更新失败');
    }
  };

  if (!course || !schedule || !date) {
    return null;
  }

  return (
    <PaperModal
      className="calendar-paper-modal"
      open={visible}
      onClose={() => {
        setIsEditingNote(false);
        onCancel();
      }}
      title="课程详情"
      subtitle={`${dayjs(date).format('MM月D日 dddd')} · ${schedule.startTime} - ${schedule.endTime}`}
      kind="detail"
      size="compact"
      width={400}
      closeLabel="关闭课程详情"
      dataTestId="course-detail-paper-modal"
    >
      <div className="paper-form-stack course-detail-paper">
        <section
          className="paper-section-card course-detail-head"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            marginBottom: 16,
            paddingRight: 32,
          }}
        >
          <div className="course-detail-swatch" style={{ background: course.color }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="course-detail-name">{course.name}</div>
            <div className="course-detail-meta">
              <span>{dayjs(date).format('MM月D日 dddd')}</span>
            </div>
          </div>
          <DSGhostButton
            size="sm"
            iconOnly
            icon={<FigmaIcon name="edit" size={14} />}
            aria-label="编辑课程"
            data-testid="course-detail-edit-course"
            onClick={() => onEditCourse(course)}
          />
        </section>

        <section className="paper-section-card">
          <div className="course-detail-stack">
            <div className="course-detail-info-row" style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
              <span className="course-detail-info-item">
                <FigmaIcon name="clock" size={14} />
                <span>{schedule.startTime} - {schedule.endTime}</span>
              </span>
              <span className="course-detail-info-item">
                <FigmaIcon name="environment" size={14} />
                <span>{schedule.location || course.defaultLocation || '未设置地点'}</span>
              </span>
            </div>
            {course.teacher ? (
              <span className="course-detail-info-item">
                <FigmaIcon name="user" size={14} />
                <span>{course.teacher}</span>
              </span>
            ) : null}

            <hr className="course-detail-divider" />

            <div>
              <div className="course-detail-section-head">
                <span className="course-detail-section-title">
                  <FigmaIcon name="form" size={14} />
                  <span>课程备注</span>
                </span>
                {!isEditingNote ? (
                  <DSGhostButton
                    size="sm"
                    data-testid="course-detail-note-edit"
                    onClick={() => {
                      setNoteContent(currentNote?.note || '');
                      setIsEditingNote(true);
                    }}
                  >
                    {currentNote ? '编辑' : '新增'}
                  </DSGhostButton>
                ) : null}
              </div>

              {isEditingNote ? (
                <div className="course-detail-note-editor">
                  <DSTextarea
                    rows={3}
                    value={noteContent}
                    onChange={(event) => setNoteContent(event.target.value)}
                    placeholder="记录这次课程的备注或提醒..."
                  />
                  <div className="course-detail-note-actions">
                    <DSButton
                      size="sm"
                      mode="outlined"
                      onClick={() => setIsEditingNote(false)}
                    >
                      取消
                    </DSButton>
                    <DSButton
                      size="sm"
                      loading={loading}
                      data-testid="course-detail-note-save"
                      onClick={handleSaveNote}
                    >
                      保存
                    </DSButton>
                  </div>
                </div>
              ) : (
                <div
                  className={currentNote ? 'course-detail-note' : 'course-detail-note course-detail-note--empty'}
                  style={{
                    background: 'var(--lm-paper-surface-subtle)',
                    padding: 12,
                    borderRadius: 8,
                    minHeight: 40,
                    color: currentNote ? 'var(--lm-paper-text)' : 'var(--lm-paper-text-tertiary)',
                    fontStyle: currentNote ? 'normal' : 'italic',
                    border: '1px solid var(--lm-paper-line)',
                  }}
                >
                  {currentNote?.note || '暂无课程备注'}
                </div>
              )}
            </div>

            <hr className="course-detail-divider" />

            <div>
              <div className="course-detail-section-head">
                <span className="course-detail-section-title">
                  <FigmaIcon name="check-square" size={14} />
                  <span>课程关联任务</span>
                </span>
              </div>

              {courseTasks.length > 0 ? (
                <ul className="course-detail-task-list">
                  {courseTasks.map((task) => {
                    const done = task.status === 'completed';
                    return (
                      <li key={task.id} className="course-detail-task-row">
                        <DSCheckbox
                          checked={done}
                          data-testid={`course-detail-task-toggle-${task.id}`}
                          aria-label={`标记完成 ${task.title}`}
                          onChange={(next) => handleTaskCheck(task.id, next)}
                        />
                        <span className="course-detail-task-main">
                          <span
                            className={
                              done
                                ? 'course-detail-task-title course-detail-task-title--done'
                                : 'course-detail-task-title'
                            }
                          >
                            {task.title}
                          </span>
                          <span className="course-detail-task-time">
                            {task.startTime} - {task.endTime}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              <DSButton
                size="sm"
                mode="outlined"
                className="course-detail-add-task"
                data-testid="course-detail-add-task"
                icon={<FigmaIcon name="plus" size={13} />}
                onClick={() => {
                  if (courseTasks.length >= 2) {
                    message.warning('当前课程时段最多只能关联 2 个任务');
                    return;
                  }
                  onAddTask(date, schedule.startTime, schedule.endTime);
                }}
              >
                新增课程任务
              </DSButton>
            </div>
          </div>
        </section>
      </div>
    </PaperModal>
  );
};

export default CourseDetailModal;
