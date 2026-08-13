// src/pages/Calendar/components/WeekView/index.tsx
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { message, Modal } from 'antd';
import dayjs from 'dayjs';
import { DragDropContext } from '@hello-pangea/dnd';
import type { DropResult } from '@hello-pangea/dnd';
import TimeGrid from './TimeGrid';
import AllDayRow from './AllDayRow';
import CourseBlock from './CourseBlock';
import TaskBlock from './TaskBlock';
import { timeToPixels, pixelsToTime, isCourseActiveInWeek, getSemesterWeek, DEFAULT_START_HOUR, DEFAULT_END_HOUR, TIME_COLUMN_WIDTH } from '../../utils';
import type { DBData, Task, Course, CourseSchedule } from '../../../../types';
import { resolveTasksForDateRange } from '../../../../services/recurringTasks';
import { useTransientScrollbar } from '../../../../hooks/useTransientScrollbar';
import {
    figmaGreenhouseAssets,
    figmaGreenhouseDerivedAssets,
} from '../../../../assets/figma-greenhouse/figmaAssetManifest';
import { greenhouseModalCompatClassNames } from '../../../../components/greenhouse-modal';

interface WeekViewProps {
    date: dayjs.Dayjs;
    data: DBData;
    onTaskCheck: (taskId: string, checked: boolean) => void;
    onTaskClick: (task: Task) => void;
    onTaskEdit?: (task: Task) => void;
    onCourseClick: (course: Course, schedule: CourseSchedule, date: string) => void;
    onTaskDrop: (taskId: string, date: string, time?: string) => void;
    onTaskMove?: (taskId: string, date: string, startTime: string, endTime: string) => void;
    onStartFocus?: (task: Task) => void;
    onTaskResize?: (taskId: string, newStartTime: string, newEndTime: string) => void;
    startHour?: number;
    endHour?: number;
    startOfWeek?: 0 | 1;
}

type CalendarFigmaAssetName = keyof typeof figmaGreenhouseAssets.calendar;

interface WeekdayHeaderFrame {
    dayKey: 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
    desk?: CalendarFigmaAssetName;
    deskClassName?: string;
    labelClassName: string;
    badgeClassName: string;
    shelfClassName?: string;
}

const WeekView: React.FC<WeekViewProps> = ({ 
    date, data, onTaskCheck, onTaskClick, onTaskEdit, onCourseClick, onTaskDrop, onTaskMove, onStartFocus, onTaskResize,
    startHour = DEFAULT_START_HOUR,
    endHour = DEFAULT_END_HOUR,
    startOfWeek: weekStartDay = 1
}) => {
    const timeGridScrollbar = useTransientScrollbar();
    const calendarFigmaAssets = figmaGreenhouseAssets.calendar;
    const calendarFigmaDerivedAssets = figmaGreenhouseDerivedAssets.calendar;
    const [scrollbarCompensation, setScrollbarCompensation] = React.useState(0);
    const [isAllDayCollapsed, setIsAllDayCollapsed] = React.useState(false);
    const timeGridScrollRef = useRef<HTMLDivElement | null>(null);

    const updateScrollbarCompensation = useCallback((target: HTMLElement | null) => {
        if (!target) {
            return;
        }
        const width = Math.max(0, target.offsetWidth - target.clientWidth);
        setScrollbarCompensation((prev) => (prev === width ? prev : width));
    }, []);
    // 1. Get Week Range
    const startOfWeek = weekStartDay === 1 ? date.startOf('isoWeek') : date.startOf('week');
    const weekDays = Array.from({ length: 7 }).map((_, i) => startOfWeek.add(i, 'day'));
    const weekdayHeaderFrames: WeekdayHeaderFrame[] = [
        {
            dayKey: 'monday',
            desk: 'mpj7mav3-qk04rg6.png',
            deskClassName: 'week-view-day-header__desk--monday',
            labelClassName: 'week-view-day-header__label--monday',
            badgeClassName: 'week-view-date-badge--monday',
        },
        {
            dayKey: 'tuesday',
            desk: 'mpj7mav3-oe2792c.png',
            deskClassName: 'week-view-day-header__desk--tuesday',
            labelClassName: 'week-view-day-header__label--tuesday',
            badgeClassName: 'week-view-date-badge--tuesday',
        },
        {
            dayKey: 'wednesday',
            desk: 'mpj7mav3-83fvojr.png',
            deskClassName: 'week-view-day-header__desk--wednesday',
            labelClassName: 'week-view-day-header__label--wednesday',
            badgeClassName: 'week-view-date-badge--wednesday',
        },
        {
            dayKey: 'thursday',
            labelClassName: 'week-view-day-header__label--thursday',
            badgeClassName: 'week-view-date-badge--thursday',
            shelfClassName: 'week-view-date-badge__shelf--thursday',
        },
        {
            dayKey: 'friday',
            desk: 'mpj7mav3-83fvojr.png',
            deskClassName: 'week-view-day-header__desk--wednesday',
            labelClassName: 'week-view-day-header__label--friday',
            badgeClassName: 'week-view-date-badge--friday',
        },
        {
            dayKey: 'saturday',
            desk: 'mpj7mav3-ehvtidc.png',
            deskClassName: 'week-view-day-header__desk--saturday',
            labelClassName: 'week-view-day-header__label--saturday',
            badgeClassName: 'week-view-date-badge--saturday',
        },
        {
            dayKey: 'sunday',
            labelClassName: 'week-view-day-header__label--sunday',
            badgeClassName: 'week-view-date-badge--sunday',
            shelfClassName: 'week-view-date-badge__shelf--sunday',
        },
    ] as const;
    
    // 2. Determine current week number for semester
    const currentSemester = useMemo(() => {
        return data.semesters.find(s => s.isCurrent) || data.semesters[0];
    }, [data.semesters]);
    
    const weekNumber = useMemo(() => {
        return getSemesterWeek(startOfWeek, currentSemester);
    }, [startOfWeek, currentSemester]);

    // 3. Filter Courses for this week
    const activeCourses = useMemo(() => {
        return data.courses.flatMap(course => {
            // Filter schedules active for this week
            const activeSchedules = course.schedule.filter(sch => {
                // If no semester configured, assume always active? Or active if weekType is 'all'
                if (!currentSemester) return true;
                return isCourseActiveInWeek(sch, weekNumber);
            });
            
            return activeSchedules.map(schedule => ({ course, schedule }));
        });
    }, [data.courses, weekNumber, currentSemester]);

    // 4. Filter Tasks
    const weekTasks = useMemo(() => {
        const startStr = startOfWeek.format('YYYY-MM-DD');
        const endStr = startOfWeek.endOf(weekStartDay === 1 ? 'isoWeek' : 'week').format('YYYY-MM-DD');

        const datedBaseTasks = data.tasks.filter(t => {
             if (t.deletedAt) return false;
             if (t.dateMode === 'recurring') return false;
             // Check overlap with week
             const tStart = t.startDate || t.planDate;
             if (!tStart) return false;
             
             // Simple check: if single date is within week
             if (tStart >= startStr && tStart <= endStr) return true;
             
             // Range check
             if (t.dateMode === 'range' && t.endDate) {
                 return (t.startDate! <= endStr && t.endDate >= startStr);
             }
             
             return false;
        });
        const recurringTasks = resolveTasksForDateRange(data, {
            startDate: startStr,
            endDate: endStr,
        });

        return [...datedBaseTasks, ...recurringTasks];
    }, [data, startOfWeek, weekStartDay]);

    const timedTasks = weekTasks.filter(t => t.startTime);
    const allDayTasks = weekTasks.filter(t => !t.startTime);

    // 5. Add resizing state
    const [resizingTask, setResizingTask] = React.useState<{ id: string, top: number, height: number, startTime: string, endTime: string } | null>(null);

    const timeToMinutes = (t: string) => {
        const [h, m] = t.split(':').map(Number);
        return (h * 60) + m;
    };

    const minutesToTime = (mins: number) => {
        mins = Math.max(0, Math.min(23 * 60 + 59, mins));
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
    };

    const addMinutes = (t: string, delta: number) => minutesToTime(timeToMinutes(t) + delta);

    const getTaskDurationMinutes = (task: Task) => {
        if (task.startTime && task.endTime) {
            const d = timeToMinutes(task.endTime) - timeToMinutes(task.startTime);
            if (d > 0) return d;
        }
        if (typeof task.estimatedTime === 'number' && task.estimatedTime > 0) return task.estimatedTime;
        return 60;
    };

    const findCourseByStartTime = (dayIndex: number, startTime: string) => {
        const startMin = timeToMinutes(startTime);
        return activeCourses.find(item => {
            // Adjust dayIndex based on startOfWeek
            // item.schedule.dayOfWeek is 1-7 (Mon-Sun)
            // If week starts on Mon, dayIndex 0 is Mon (1)
            // If week starts on Sun, dayIndex 0 is Sun (7)
            
            // Map dayIndex (0-6) to ISO Day (1-7)
            let currentIsoDay;
            if (weekStartDay === 1) {
                // Mon=0 -> 1, Sun=6 -> 7
                currentIsoDay = dayIndex + 1;
            } else {
                // Sun=0 -> 7, Mon=1 -> 1
                currentIsoDay = dayIndex === 0 ? 7 : dayIndex;
            }

            if (item.schedule.dayOfWeek !== currentIsoDay) return false;

            const courseStart = timeToMinutes(item.schedule.startTime);
            const courseEnd = timeToMinutes(item.schedule.endTime);
            return startMin >= courseStart && startMin < courseEnd;
        });
    };

    const onDragEnd = (result: DropResult) => {
        const { destination, source, draggableId } = result;

        if (!destination) return;

        if (destination.droppableId === source.droppableId && destination.index === source.index) {
            return;
        }

        if (destination.droppableId.startsWith('day-')) {
            const parts = destination.droppableId.split('-');
            
            if (parts.length >= 4 && parts[2] === 'time') {
                const dayIndex = parseInt(parts[1], 10);
                const timeStr = parts[3]; // "09:00"
                const targetDate = weekDays[dayIndex].format('YYYY-MM-DD');
                
                const task = weekTasks.find(t => t.id === draggableId);
                if (!task) return;

                const originDate = task.startDate || task.planDate;
                // Calculate originDayIndex based on weekDays
                const originDayIndex = weekDays.findIndex(d => d.format('YYYY-MM-DD') === originDate);
                
                const originCourse = (originDayIndex >= 0 && task.startTime) ? findCourseByStartTime(originDayIndex, task.startTime) : undefined;
                const targetCourse = findCourseByStartTime(dayIndex, timeStr);

                const taskDurationMin = getTaskDurationMinutes(task);
                const nextNormalEndTime = addMinutes(timeStr, taskDurationMin);

                if (!task.startTime) {
                    if (onTaskMove) {
                        onTaskMove(draggableId, targetDate, timeStr, addMinutes(timeStr, 60));
                    } else {
                        onTaskDrop(draggableId, targetDate, timeStr);
                        onTaskResize?.(draggableId, timeStr, addMinutes(timeStr, 60));
                    }
                    return;
                }

                if (!targetCourse) {
                    if (originCourse) {
                        // Dragged OUT of a course: reset to default 1h
                        if (onTaskMove) {
                            onTaskMove(draggableId, targetDate, timeStr, addMinutes(timeStr, 60));
                        } else {
                            onTaskDrop(draggableId, targetDate, timeStr);
                            onTaskResize?.(draggableId, timeStr, addMinutes(timeStr, 60));
                        }
                    } else {
                        // Dragged from outside to outside: keep original duration
                        if (onTaskMove) {
                            onTaskMove(draggableId, targetDate, timeStr, nextNormalEndTime);
                        } else {
                            onTaskDrop(draggableId, targetDate, timeStr);
                            onTaskResize?.(draggableId, timeStr, nextNormalEndTime);
                        }
                    }
                    return;
                }

                const courseDurationMin = timeToMinutes(targetCourse.schedule.endTime) - timeToMinutes(targetCourse.schedule.startTime);

                // Use relaxed check for same course drag (allow date/time match)
                const sameCourse = originCourse &&
                    originCourse.course.id === targetCourse.course.id &&
                    originCourse.schedule.dayOfWeek === targetCourse.schedule.dayOfWeek &&
                    originCourse.schedule.startTime === targetCourse.schedule.startTime &&
                    originCourse.schedule.endTime === targetCourse.schedule.endTime;

                const existingSubtasks = timedTasks.filter(t => {
                    if (t.id === draggableId) return false;
                    const tDate = dayjs(t.startDate || t.planDate);
                    // Check if date matches target day
                    if (tDate.format('YYYY-MM-DD') !== targetDate) return false;
                    
                    if (!t.startTime) return false;
                    const tMin = timeToMinutes(t.startTime);
                    const cStart = timeToMinutes(targetCourse.schedule.startTime);
                    const cEnd = timeToMinutes(targetCourse.schedule.endTime);
                    return tMin >= cStart && tMin < cEnd;
                });

                if (existingSubtasks.length >= 2) {
                    message.warning('每节课最多添加2个子任务');
                    return;
                }

                const applyAsCourseSubtask = () => {
                    if (onTaskMove) {
                        onTaskMove(draggableId, targetDate, targetCourse.schedule.startTime, targetCourse.schedule.endTime);
                    } else {
                        onTaskDrop(draggableId, targetDate, targetCourse.schedule.startTime);
                        onTaskResize?.(draggableId, targetCourse.schedule.startTime, targetCourse.schedule.endTime);
                    }
                };

                if (sameCourse) {
                    applyAsCourseSubtask();
                    return;
                }

                // Allow dragging task into course even if it was from another day
                // Just check duration constraint
                if (taskDurationMin <= courseDurationMin) {
                    applyAsCourseSubtask();
                    return;
                }

                Modal.confirm({
                    title: '该任务时长大于课程时长，是否将其设定为课程子任务？',
                    okText: '是',
                    cancelText: '否',
                    rootClassName: greenhouseModalCompatClassNames.root,
                    className: greenhouseModalCompatClassNames.confirm,
                    onOk: applyAsCourseSubtask
                });
                return;
            }
        }
    };

    const handleResizeStart = (e: React.MouseEvent, task: Task, direction: 'top' | 'bottom') => {
        e.preventDefault();
        e.stopPropagation();

        const startY = e.clientY;
        const startTop = Math.max(0, timeToPixels(task.startTime!, startHour));
        const startHeight = task.endTime 
            ? Math.max(0, timeToPixels(task.endTime, startHour)) - startTop 
            : (task.estimatedTime || 60);

        const handleMouseMove = (moveEvent: MouseEvent) => {
            const deltaY = moveEvent.clientY - startY;
            
            let newTop = startTop;
            let newHeight = startHeight;

            // Calculate 15 min snap
            // 15 mins = 15 pixels if HOUR_HEIGHT is 60
            const SNAP_PX = 15;
            
            if (direction === 'bottom') {
                newHeight = Math.max(SNAP_PX, startHeight + deltaY);
                // Snap height
                newHeight = Math.round(newHeight / SNAP_PX) * SNAP_PX;
            } else {
                newTop = Math.max(0, startTop + deltaY);
                // Snap top
                newTop = Math.round(newTop / SNAP_PX) * SNAP_PX;
                
                // Adjust height to compensate for top change (bottom stays fixed)
                const originalBottom = startTop + startHeight;
                newHeight = originalBottom - newTop;
                
                if (newHeight < SNAP_PX) {
                    newHeight = SNAP_PX;
                    newTop = originalBottom - SNAP_PX;
                }
            }
            
            const newStartTime = pixelsToTime(newTop, startHour);
            const newEndTime = pixelsToTime(newTop + newHeight, startHour);
            
            setResizingTask({
                id: task.id,
                top: newTop,
                height: newHeight,
                startTime: newStartTime,
                endTime: newEndTime
            });
        };

        const handleMouseUp = (upEvent: MouseEvent) => {
            const deltaY = upEvent.clientY - startY;
            const SNAP_PX = 15;
            
            let finalTop = startTop;
            let finalHeight = startHeight;
            
            if (direction === 'bottom') {
                finalHeight = Math.max(SNAP_PX, startHeight + deltaY);
                finalHeight = Math.round(finalHeight / SNAP_PX) * SNAP_PX;
            } else {
                finalTop = Math.max(0, startTop + deltaY);
                finalTop = Math.round(finalTop / SNAP_PX) * SNAP_PX;
                const originalBottom = startTop + startHeight;
                finalHeight = originalBottom - finalTop;
                if (finalHeight < SNAP_PX) {
                    finalHeight = SNAP_PX;
                    finalTop = originalBottom - SNAP_PX;
                }
            }

            const newStartTime = pixelsToTime(finalTop, startHour);
            const newEndTime = pixelsToTime(finalTop + finalHeight, startHour);

            onTaskResize?.(task.id, newStartTime, newEndTime);
            setResizingTask(null);

            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
        };

        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);
    };

    useEffect(() => {
        const target = timeGridScrollRef.current;
        if (!target) {
            return;
        }

        const syncCompensation = () => updateScrollbarCompensation(target);
        syncCompensation();

        const resizeObserver = typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => syncCompensation());
        resizeObserver?.observe(target);

        window.addEventListener('resize', syncCompensation);
        return () => {
            resizeObserver?.disconnect();
            window.removeEventListener('resize', syncCompensation);
        };
    }, [updateScrollbarCompensation]);

    return (
        <DragDropContext onDragEnd={onDragEnd}>
            <div
                data-testid="week-view-shell"
                className="week-view-shell"
                style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}
            >
                 {/* Header Row (Days) */}
                 <div className="week-view-header-row" style={{ display: 'flex', borderBottom: '1px solid var(--week-view-grid-line-strong)', background: 'var(--color-bg-container)' }}>
                     <div
                        className="week-view-corner"
                        style={{
                          width: TIME_COLUMN_WIDTH,
                          flexShrink: 0,
                          borderRight: '1px solid var(--week-view-grid-line-strong)',
                          background: 'var(--color-bg-subtle)',
                        }}
                     >
                        {isAllDayCollapsed ? (
                            <button
                                type="button"
                                data-testid="week-view-all-day-toggle"
                                className="week-view-all-day-toggle week-view-all-day-toggle--header is-collapsed"
                                aria-label="展开全天事项"
                                aria-expanded={false}
                                onClick={() => setIsAllDayCollapsed(false)}
                            >
                                <span className="week-view-all-day-toggle__chevron" aria-hidden="true" />
                            </button>
                        ) : null}
                     </div>
                     <div
                        data-testid="week-view-header-days"
                        style={{
                            flex: 1,
                            display: 'flex',
                            paddingRight: scrollbarCompensation,
                            boxSizing: 'border-box',
                        }}
                    >
                        {weekDays.map((d, i) => {
                            const frame = weekdayHeaderFrames[i];
                            const hasDeskCalendarShelf = Boolean(frame.shelfClassName);
                            const isToday = d.isSame(dayjs(), 'day');
                            return (
                            <div
                                key={i}
                                data-calendar-weekday-index={i}
                                data-calendar-weekday-key={frame.dayKey}
                                className={`week-view-day-header week-view-day-header--${i} week-view-day-header--${frame.dayKey}`}
                                style={{ flex: 1, textAlign: 'center', padding: 0, overflow: 'hidden', borderRight: i === weekDays.length - 1 ? 'none' : '1px solid var(--week-view-grid-line-strong)', boxSizing: 'border-box' }}
                            >
                                <div
                                    data-testid="calendar-figma-day-header-frame"
                                    data-figma-coordinate-frame="fixed-206x94"
                                    className="week-view-day-header__figma-frame"
                                    style={{ width: 206, height: 94 }}
                                >
                                    {frame.desk ? (
                                        <img
                                            data-testid="calendar-figma-day-header-decor"
                                            className={`week-view-day-header__desk ${frame.deskClassName}`}
                                            src={calendarFigmaAssets[frame.desk]}
                                            alt=""
                                            aria-hidden="true"
                                            draggable={false}
                                        />
                                    ) : null}
                                    <div
                                        className={`week-view-day-header__label ${frame.labelClassName}`}
                                        style={{ fontSize: 16, color: isToday ? '#415439' : '#64492e' }}
                                    >
                                        {['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.day()]}
                                    </div>
                                    <div
                                        data-testid="calendar-figma-date-badge"
                                        data-calendar-weekday-key={frame.dayKey}
                                        data-figma-calendar-desk-calendar="true"
                                        data-figma-calendar-today={isToday ? 'true' : 'false'}
                                        aria-current={isToday ? 'date' : undefined}
                                        className={`week-view-date-badge ${frame.badgeClassName}${isToday ? ' is-today' : ''}${hasDeskCalendarShelf ? ' week-view-date-badge--on-shelf' : ''}`}
                                        style={{
                                            fontSize: isToday ? 20 : 16,
                                            fontWeight: isToday ? 600 : 400,
                                            color: isToday ? '#415439' : '#4b2a06',
                                            background: 'transparent',
                                        }}
                                    >
                                        {hasDeskCalendarShelf ? (
                                            <img
                                                data-testid="calendar-figma-date-shelf"
                                                className={`week-view-date-badge__shelf ${frame.shelfClassName}`}
                                                src={calendarFigmaDerivedAssets.dateShelfShort}
                                                alt=""
                                                aria-hidden="true"
                                                draggable={false}
                                            />
                                        ) : null}
                                    <img
                                        data-testid="calendar-figma-date-plaque"
                                        data-figma-calendar-plaque="true"
                                        className="week-view-date-badge__plaque"
                                        src={
                                            isToday
                                                ? calendarFigmaDerivedAssets.datePlaqueToday
                                                : calendarFigmaDerivedAssets.datePlaqueNormal
                                        }
                                        alt=""
                                        aria-hidden="true"
                                        draggable={false}
                                    />
                                        <span className="week-view-date-badge__value">{d.format('DD')}</span>
                                    </div>
                                </div>
                            </div>
                        );})}
                     </div>
                 </div>

                 {/* All Day Row */}
                 <div style={{ flexShrink: 0 }}>
                     <AllDayRow
                        tasks={allDayTasks}
                        date={startOfWeek}
                        onCheck={onTaskCheck}
                        onTaskClick={onTaskClick}
                        rightPadding={scrollbarCompensation}
                        collapsed={isAllDayCollapsed}
                        onToggleCollapsed={() => setIsAllDayCollapsed((value) => !value)}
                     />
                 </div>

                 {/* Scrollable Time Grid */}
                 <div
                    ref={timeGridScrollRef}
                    data-testid="week-view-time-grid-scroll"
                    className={`${timeGridScrollbar.scrollbarClassName} week-view-time-grid-scroll`}
                    onScroll={(event) => {
                        timeGridScrollbar.handleScroll(event);
                        updateScrollbarCompensation(event.currentTarget);
                    }}
                    style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', position: 'relative' }}
                 >
                     <TimeGrid date={startOfWeek} startHour={startHour} endHour={endHour}>
                         {/* Render Courses */}
                         {activeCourses.map((item, idx) => {
                             // Map ISO day to current view index
                             const isoDay = item.schedule.dayOfWeek; // 1-7
                             let dayIndex;
                             if (weekStartDay === 1) {
                                 dayIndex = isoDay - 1; // Mon(1)->0, Sun(7)->6
                             } else {
                                 dayIndex = isoDay === 7 ? 0 : isoDay; // Sun(7)->0, Mon(1)->1
                             }
                             
                             if (dayIndex < 0 || dayIndex > 6) return null;

                             const top = Math.max(0, timeToPixels(item.schedule.startTime, startHour));
                             const bottom = Math.max(0, timeToPixels(item.schedule.endTime, startHour));
                             const height = bottom - top;
                             
                             const overlappingTasks = timedTasks.filter(t => {
                                 const tDate = dayjs(t.startDate || t.planDate);
                                 // Fix: Check date match correctly
                                 if (tDate.format('YYYY-MM-DD') !== weekDays[dayIndex].format('YYYY-MM-DD')) return false;

                                if (!t.startTime) return false;
                                const tStart = timeToMinutes(t.startTime);
                                const cStart = timeToMinutes(item.schedule.startTime);
                                const cEnd = timeToMinutes(item.schedule.endTime);
                                return tStart >= cStart && tStart < cEnd;
                             });
                             
                             return (
                                 <CourseBlock
                                     key={`course-${item.course.id}-${idx}`}
                                     course={item.course}
                                     schedule={item.schedule}
                                     top={top}
                                     height={height}
                                     width={`${100/7}%`}
                                     left={`${(100/7) * dayIndex}%`}
                                     onClick={() => onCourseClick(item.course, item.schedule, weekDays[dayIndex].format('YYYY-MM-DD'))}
                                     hasSubtasks={overlappingTasks.length > 0}
                                 />
                             );
                         })}

                         {/* Render Timed Tasks */}
                        {timedTasks.map((task, index) => {
                             const taskDate = dayjs(task.startDate || task.planDate);
                             // Calculate dayIndex based on weekDays
                             const dayIndex = weekDays.findIndex(d => d.format('YYYY-MM-DD') === taskDate.format('YYYY-MM-DD'));
                             
                             if (dayIndex < 0 || dayIndex > 6) return null; 

                             const isResizing = resizingTask?.id === task.id;
                             const top = isResizing ? resizingTask.top : Math.max(0, timeToPixels(task.startTime!, startHour));
                             let height = isResizing ? resizingTask.height : 60;
                             if (!isResizing) {
                                if (task.endTime) {
                                    const bottom = Math.max(0, timeToPixels(task.endTime, startHour));
                                    height = bottom - top;
                                } else if (task.estimatedTime) {
                                    height = task.estimatedTime;
                                }
                             }
                             
                             // Fix overlap logic: match against correct day
                             const overlapCourse = activeCourses.find(item => {
                                 const isoDay = item.schedule.dayOfWeek;
                                 let courseDayIndex;
                                 if (weekStartDay === 1) {
                                     courseDayIndex = isoDay - 1;
                                 } else {
                                     courseDayIndex = isoDay === 7 ? 0 : isoDay;
                                 }
                                 
                                 if (courseDayIndex !== dayIndex) return false;
                                 
                                 const courseStartMin = timeToMinutes(item.schedule.startTime);
                                 const courseEndMin = timeToMinutes(item.schedule.endTime);
                                 const taskStartMin = timeToMinutes(task.startTime!);
                                 return taskStartMin >= courseStartMin && taskStartMin < courseEndMin;
                             });

                             let adjustedTop = top;
                             let adjustedHeight = height;
                             let adjustedLeft = `${(100/7) * dayIndex}%`;
                             let adjustedWidth = `${100/7}%`;
                             
                             if (overlapCourse) {
                                 const courseEnd = Math.max(0, timeToPixels(overlapCourse.schedule.endTime, startHour));
                                 
                                 const courseTasks = timedTasks.filter(t => {
                                     const tDate = dayjs(t.startDate || t.planDate);
                                     if (tDate.format('YYYY-MM-DD') !== weekDays[dayIndex].format('YYYY-MM-DD')) return false;

                                     if (!t.startTime) return false;
                                     const tStart = timeToMinutes(t.startTime);
                                     const cStart = timeToMinutes(overlapCourse.schedule.startTime);
                                     const cEnd = timeToMinutes(overlapCourse.schedule.endTime);
                                     return tStart >= cStart && tStart < cEnd;
                                 });
                                 
                                 courseTasks.sort((a, b) => a.startTime!.localeCompare(b.startTime!));
                                 
                                 const index = courseTasks.findIndex(t => t.id === task.id);
                                 const ONE_LINE_HEIGHT = 28;
                                 
                                adjustedTop = courseEnd - ((index + 1) * ONE_LINE_HEIGHT) - 4;
                                 adjustedHeight = ONE_LINE_HEIGHT;
                                 
                                 if (isResizing) {
                                     adjustedTop = top;
                                     adjustedHeight = height;
                                     adjustedWidth = `calc(${100/7}% - 60px)`;
                                     adjustedLeft = `calc(${(100/7) * dayIndex}% + 60px)`;
                                 }
                             }

                             return (
                                 <TaskBlock
                                     key={task.id}
                                     task={task}
                                     top={adjustedTop}
                                     height={adjustedHeight}
                                     width={adjustedWidth}
                                     left={adjustedLeft}
                                    index={index}
                                     onCheck={(c) => onTaskCheck(task.id, c)}
                                     onView={() => onTaskClick(task)}
                                     onEdit={() => (onTaskEdit ? onTaskEdit(task) : onTaskClick(task))}
                                     onStartFocus={onStartFocus}
                                     onResizeStart={overlapCourse ? undefined : (e, dir) => handleResizeStart(e, task, dir)}
                                 />
                             );
                         })}
                     </TimeGrid>
                 </div>
            </div>
        </DragDropContext>
    );
};

export default WeekView;
