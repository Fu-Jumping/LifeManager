// src/pages/Calendar/components/CourseDetailModal.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App, Tooltip } from 'antd';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import {
  saveCourseException,
  softDeleteCourseException,
} from '../../../commands/calendar';
import { setProjectTaskStatus } from '../../../commands/taskProgress';
import { setTaskCompleted } from '../../../commands/tasks';
import { getProjectStatus, isProjectTask, resolveProjectStartDate } from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { resolveTasksForDateRange } from '../../../services/recurringTasks';
import { formatLogicalDate } from '../../../utils/logicalDate';
import {
  courseExceptionMatchesSlot,
  formatCalendarTime,
  resolveCourseExceptionsForDate,
  resolveEffectiveTimeRange,
  resolveTaskIntervalsOnDate,
} from '../utils';
import type { Course, CourseException, CourseSchedule, Task, TaskOccurrenceRecord } from '../../../types';
import { PaperModal } from '../../../components/paper';
import {
  DSButton,
  DSCheckbox,
  DSGhostButton,
  DSTag,
  DSTextarea,
  FigmaIcon,
} from '../../../components/design-system';

interface CourseDetailModalProps {
  visible: boolean;
  onCancel: () => void;
  course: Course | null;
  schedule: CourseSchedule | null;
  date: string | null;
  originalDate?: string | null;
  exceptions: CourseException[];
  tasks?: Task[];
  taskOccurrences?: TaskOccurrenceRecord[];
  startOfWeek?: 0 | 1;
  dayStartHour?: number;
  timeFormat?: '12h' | '24h';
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
  originalDate,
  exceptions,
  tasks = [],
  taskOccurrences = [],
  startOfWeek = 1,
  dayStartHour,
  timeFormat,
  onEditCourse,
  onAddTask,
  onRefresh,
}) => {
  const { message } = App.useApp();
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [noteContent, setNoteContent] = useState('');
  const [loading, setLoading] = useState(false);
  const savingNoteRef = useRef(false);
  const pendingTaskIdsRef = useRef<Set<string>>(new Set());
  const [pendingTaskIds, setPendingTaskIds] = useState<Set<string>>(() => new Set());

  const { effectiveExceptionDate, resolvedExceptions } = useMemo(() => {
    if (!course || !date) {
      return { effectiveExceptionDate: null as string | null, resolvedExceptions: undefined };
    }
    const explicitAnchor = originalDate || null;
    if (explicitAnchor) {
      return {
        effectiveExceptionDate: explicitAnchor,
        resolvedExceptions: resolveCourseExceptionsForDate(
          exceptions,
          course.id,
          explicitAnchor,
          schedule?.startTime,
        ),
      };
    }
    const direct = resolveCourseExceptionsForDate(
      exceptions,
      course.id,
      date,
      schedule?.startTime,
    );
    if (!direct.modify && !direct.cancel) {
      const incomingModify = [...exceptions]
        .reverse()
        .find((item) => (
          !item.deletedAt
          && item.courseId === course.id
          && item.type === 'modify'
          && item.newDate === date
          && item.originalDate !== date
          && courseExceptionMatchesSlot(item, schedule?.startTime)
        ));
      if (incomingModify) {
        return {
          effectiveExceptionDate: incomingModify.originalDate,
          resolvedExceptions: resolveCourseExceptionsForDate(
            exceptions,
            course.id,
            incomingModify.originalDate,
            schedule?.startTime,
          ),
        };
      }
    }
    return {
      effectiveExceptionDate: date,
      resolvedExceptions: direct,
    };
  }, [course, date, exceptions, originalDate, schedule?.startTime]);

  const currentNote = resolvedExceptions?.note ?? null;
  const cancelException = resolvedExceptions?.cancel;
  const modifyException = resolvedExceptions?.modify;

  const effectiveStartTime = modifyException?.newStartTime || schedule?.startTime || '';
  const effectiveEndTime = modifyException?.newEndTime || schedule?.endTime || '';
  const effectiveLocation = modifyException?.newLocation
    || currentNote?.newLocation
    || schedule?.location
    || course?.defaultLocation
    || '未设置地点';

  useEffect(() => {
    setIsEditingNote(false);
    setNoteContent(currentNote?.note || '');
  }, [course?.id, currentNote?.note, date, effectiveExceptionDate, schedule?.id, visible]);

  const { courseTasks, slotTasks } = useMemo(() => {
    if (!course || !schedule || !date) {
      return { courseTasks: [] as Task[], slotTasks: [] as Task[] };
    }

    const prevDateStr = dayjs(date).subtract(1, 'day').format('YYYY-MM-DD');
    const courseRange = resolveEffectiveTimeRange(effectiveStartTime, effectiveEndTime);
    const courseIntervals: Array<[number, number]> = [];
    if (courseRange) {
      if (courseRange.isOvernight) {
        if (24 * 60 > courseRange.startMin) {
          courseIntervals.push([courseRange.startMin, 24 * 60]);
        }
      } else if (courseRange.endMin > courseRange.startMin) {
        courseIntervals.push([courseRange.startMin, courseRange.endMin]);
      }
    }
    const linkedSet = new Set(course.linkedTaskIds ?? []);
    const recurring = resolveTasksForDateRange(
      { tasks, taskOccurrences },
      { startDate: prevDateStr, endDate: date, startOfWeek },
    );
    const byId = new Map<string, Task>();
    tasks.forEach((task) => {
      if (!task.deletedAt && task.dateMode !== 'recurring') {
        byId.set(task.id, task);
      }
    });
    recurring.forEach((task) => {
      if (!task.deletedAt) {
        byId.set(task.id, task);
      }
    });

    const matchedLinkedTemplateIds = new Set<string>();
    const overlappingSlotTasks: Task[] = [];
    const matched = Array.from(byId.values()).filter((task) => {
      const overlaps = Boolean(task.startTime && courseIntervals.length > 0)
        && resolveTaskIntervalsOnDate(task, date, prevDateStr).some(([tStart, tEnd]) => (
          courseIntervals.some(([cStart, cEnd]) => tStart < cEnd && tEnd > cStart)
        ));
      if (overlaps) {
        overlappingSlotTasks.push(task);
      }
      if (linkedSet.has(task.id)) {
        return true;
      }
      if (task.occurrenceMeta && linkedSet.has(task.occurrenceMeta.taskId)) {
        const effectiveDate = task.startDate || task.planDate || task.occurrenceMeta.effectiveDate;
        if (effectiveDate === date) {
          matchedLinkedTemplateIds.add(task.occurrenceMeta.taskId);
          return true;
        }
      }
      if (overlaps && task.occurrenceMeta && linkedSet.has(task.occurrenceMeta.taskId)) {
        matchedLinkedTemplateIds.add(task.occurrenceMeta.taskId);
      }
      return overlaps;
    });

    tasks.forEach((task) => {
      if (
        !task.deletedAt
        && task.dateMode === 'recurring'
        && linkedSet.has(task.id)
        && !matchedLinkedTemplateIds.has(task.id)
      ) {
        matched.push(task);
      }
    });

    return { courseTasks: matched, slotTasks: overlappingSlotTasks };
  }, [course, date, effectiveEndTime, effectiveStartTime, schedule, startOfWeek, taskOccurrences, tasks]);

  const handleSaveNote = async () => {
    if (!visible || !course || !date || !effectiveExceptionDate || savingNoteRef.current) {
      return;
    }

    const nextNote = noteContent.trim();
    if (!currentNote && !nextNote) {
      setIsEditingNote(false);
      return;
    }

    savingNoteRef.current = true;
    try {
      setLoading(true);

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
      } else {
        await saveCourseException({
          id: uuidv4(),
          courseId: course.id,
          originalDate: effectiveExceptionDate,
          ...(schedule?.startTime ? { originalStartTime: schedule.startTime } : {}),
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
      savingNoteRef.current = false;
      setLoading(false);
    }
  };

  const handleTaskCheck = async (taskId: string, checked: boolean) => {
    if (pendingTaskIdsRef.current.has(taskId)) return;
    const targetTask = courseTasks.find((item) => item.id === taskId)
      ?? tasks.find((item) => item.id === taskId && !item.deletedAt);
    if (targetTask && targetTask.dateMode === 'recurring' && !targetTask.occurrenceMeta) {
      return;
    }
    const logicalTodayStr = formatLogicalDate(undefined, dayStartHour);
    if (targetTask && isProjectTask(targetTask)) {
      const metrics = resolveTaskProgressMetrics(targetTask, logicalTodayStr, dayStartHour);
      const hasReachedTarget = Boolean(
        metrics && metrics.totalBase > 0 && metrics.currentBase >= metrics.totalBase,
      );
      if (!checked && hasReachedTarget) {
        message.warning('进度已满，如需重新开启请先调低进度或调大目标');
        return;
      }
    }

    pendingTaskIdsRef.current.add(taskId);
    setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    try {
      if (targetTask && isProjectTask(targetTask)) {
        let result = await setProjectTaskStatus({
          taskId,
          date: logicalTodayStr,
          status: checked ? 'completed' : 'in_progress',
        });
        if (!checked && !result.changed) {
          const projectStart = resolveProjectStartDate(targetTask, dayStartHour);
          if (projectStart && dayjs(logicalTodayStr).isBefore(dayjs(projectStart), 'day')) {
            result = await setProjectTaskStatus({
              taskId,
              date: logicalTodayStr,
              status: 'not_started',
            });
          }
        }
        if (result.changed) {
          onRefresh();
        }
        return;
      }
      await setTaskCompleted(taskId, checked);
      onRefresh();
    } catch (error) {
      console.error(error);
      message.error('任务状态更新失败');
    } finally {
      pendingTaskIdsRef.current.delete(taskId);
      setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    }
  };

  if (!course || !schedule || !date) {
    return null;
  }

  const formattedCourseStart = formatCalendarTime(effectiveStartTime, timeFormat);
  const formattedCourseEnd = formatCalendarTime(effectiveEndTime, timeFormat);

  return (
    <PaperModal
      className="calendar-paper-modal"
      open={visible}
      closeDisabled={loading}
      onClose={() => {
        setIsEditingNote(false);
        onCancel();
      }}
      title="课程详情"
      subtitle={`${dayjs(date).format('MM月D日 dddd')} · ${formattedCourseStart} - ${formattedCourseEnd}${cancelException ? ' · 已调休' : modifyException ? ' · 已调课' : ''}`}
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
          }}
        >
          <div className="course-detail-swatch" style={{ background: course.color }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="course-detail-name">{course.name}</div>
            <div className="course-detail-meta">
              <span>{dayjs(date).format('MM月D日 dddd')}</span>
              {cancelException ? (
                <DSTag color="yellow" size="sm">{cancelException.reason || '本周已调休'}</DSTag>
              ) : modifyException ? (
                <DSTag color="blue" size="sm">本周已调课</DSTag>
              ) : null}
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
                <span>{formattedCourseStart} - {formattedCourseEnd}</span>
              </span>
              <span className="course-detail-info-item">
                <FigmaIcon name="environment" size={14} />
                <span>{effectiveLocation}</span>
              </span>
            </div>
            {course.teacher ? (
              <span className="course-detail-info-item">
                <FigmaIcon name="user" size={14} />
                <span>{course.teacher}</span>
              </span>
            ) : null}

            <hr className="course-detail-divider" />

            {course.note?.trim() ? (
              <div>
                <div className="course-detail-section-head">
                  <span className="course-detail-section-title">
                    <FigmaIcon name="book" size={14} />
                    <span>课程长期备注</span>
                  </span>
                </div>
                <div
                  className="course-detail-note"
                  style={{
                    background: 'var(--lm-paper-surface-subtle)',
                    padding: 12,
                    borderRadius: 8,
                    color: 'var(--lm-paper-text)',
                    border: '1px solid var(--lm-paper-line)',
                  }}
                >
                  {course.note}
                </div>
              </div>
            ) : null}

            <div>
              <div className="course-detail-section-head">
                <span className="course-detail-section-title">
                  <FigmaIcon name="form" size={14} />
                  <span>本节课堂备注</span>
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
                    placeholder="记录本节课的课堂备注或提醒..."
                  />
                  <div className="course-detail-note-actions">
                    <DSButton
                      size="sm"
                      mode="outlined"
                      disabled={loading}
                      onClick={() => setIsEditingNote(false)}
                    >
                      取消
                    </DSButton>
                    <DSButton
                      size="sm"
                      loading={loading}
                      disabled={loading}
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
                    const done = isProjectTask(task)
                      ? getProjectStatus(task, formatLogicalDate(undefined, dayStartHour), dayStartHour) === 'completed'
                      : task.status === 'completed';
                    const isUnmatchedRecurringTemplate = task.dateMode === 'recurring' && !task.occurrenceMeta;
                    const taskTimeLabel = task.startTime && task.endTime
                      ? `${formatCalendarTime(task.startTime, timeFormat)} - ${formatCalendarTime(task.endTime, timeFormat)}`
                      : task.startTime
                        ? `${formatCalendarTime(task.startTime, timeFormat)} 起`
                        : (task.startDate || task.planDate || '全天');
                    const checkboxNode = (
                      <DSCheckbox
                        checked={done}
                        disabled={pendingTaskIds.has(task.id) || isUnmatchedRecurringTemplate}
                        data-testid={`course-detail-task-toggle-${task.id}`}
                        aria-label={`标记完成 ${task.title}`}
                        onChange={(next) => handleTaskCheck(task.id, next)}
                      />
                    );
                    return (
                      <li key={task.id} className="course-detail-task-row">
                        {isUnmatchedRecurringTemplate ? (
                          <Tooltip title="该重复任务今日不触发，仅在触发日可打卡">
                            <span style={{ display: 'inline-flex' }}>{checkboxNode}</span>
                          </Tooltip>
                        ) : checkboxNode}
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
                            {isUnmatchedRecurringTemplate ? `${taskTimeLabel} · 今日不触发` : taskTimeLabel}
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
                  if (slotTasks.length >= 3) {
                    message.warning('当前课程时段最多只能安排 3 个任务');
                    return;
                  }
                  onAddTask(date, effectiveStartTime, effectiveEndTime);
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
