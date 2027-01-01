import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Select } from 'antd';
import { DSSegmented } from '../../../components/design-system';
import { PaperPopover } from '../../../components/paper';
import type { Dayjs } from 'dayjs';
import type { AppSettings, Task } from '../../../types';
import { getProjectEffectiveRange, getProjectStatus, isProjectTask, PROJECT_STATUS_META } from '../../../services/projectRules';
import { resolveTaskDateBounds } from '../../../shared/taskDateAnchor';
import { TASK_STATUSES } from '../../../utils/constants';
import { formatTime } from '../../../utils/dateFormatting';
import { parseStrictDateInput, resolveLogicalDate } from '../../../utils/logicalDate';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { hasVisibleOverlay } from '../../../utils/overlayVisibility';
import TaskManagerDateTaskPopup from './TaskManagerDateTaskPopup';
import TaskManagerEmptyState from './TaskManagerEmptyState';

type TaskManagerCalendarViewProps = {
  tasks: Task[];
  settings?: AppSettings | null;
  logicalDate?: string;
  panelDate?: string;
  panelMode?: 'month' | 'year';
  selectedTaskId?: string | null;
  onPanelChange?: (nextDate: string, nextMode: 'month' | 'year') => void;
  onView: (task: Task) => void;
  onAddTask?: () => void;
};

const addTaskToDateMap = (map: Map<string, Task[]>, date: string, task: Task) => {
  if (!date) return;
  const list = map.get(date) ?? [];
  if (!list.some((item) => item.id === task.id)) {
    list.push(task);
    map.set(date, list);
  }
};

const TaskManagerCalendarView: React.FC<TaskManagerCalendarViewProps> = ({
  tasks,
  settings,
  logicalDate,
  panelDate,
  panelMode,
  selectedTaskId = null,
  onPanelChange,
  onView,
  onAddTask,
}) => {
  const calendarScrollbar = useTransientScrollbar();
  const calendarRootRef = useRef<HTMLElement | null>(null);
  const [compactCalendar, setCompactCalendar] = useState(false);
  const [popupDate, setPopupDate] = useState<string | null>(null);
  const resolvedLogicalToday = useMemo(() => {
    const parsed = logicalDate ? parseStrictDateInput(logicalDate) : null;
    if (parsed) {
      return parsed.startOf('day');
    }
    return resolveLogicalDate(undefined, settings?.schedule?.dayStartHour);
  }, [logicalDate, settings?.schedule?.dayStartHour]);
  const resolvedLogicalTodayKey = useMemo(
    () => resolvedLogicalToday.format('YYYY-MM-DD'),
    [resolvedLogicalToday],
  );
  const [internalPanelDate, setInternalPanelDate] = useState<string>(() => resolvedLogicalTodayKey);
  const [internalPanelMode, setInternalPanelMode] = useState<'month' | 'year'>('month');
  const [visibleLimit, setVisibleLimit] = useState(() => (window.innerHeight < 900 ? 2 : 3));
  const selectClassNames = { popup: { root: 'paper-floating task-manager-paper-select-popup' } };

  const currentPanelDate = useMemo(() => {
    const parsed = parseStrictDateInput(panelDate ?? internalPanelDate);
    return parsed ?? resolvedLogicalToday;
  }, [internalPanelDate, panelDate, resolvedLogicalToday]);
  const currentPanelMode = panelMode ?? internalPanelMode;

  useEffect(() => {
    const updateLimit = () => setVisibleLimit(window.innerHeight < 900 ? 2 : 3);
    window.addEventListener('resize', updateLimit);
    return () => window.removeEventListener('resize', updateLimit);
  }, []);

  useEffect(() => {
    const root = calendarRootRef.current;
    if (!root) return undefined;
    const syncCompact = (width: number) => {
      if (width > 0) {
        setCompactCalendar(width < 660);
      }
    };
    syncCompact(root.clientWidth);
    if (typeof ResizeObserver === 'undefined') {
      const onResize = () => syncCompact(root.clientWidth);
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const observer = new ResizeObserver((entries) => {
      syncCompact(entries[0]?.contentRect?.width ?? root.clientWidth);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, Task[]>();
    const windowStart = currentPanelDate.startOf('month').subtract(1, 'month').startOf('month');
    const windowEnd = currentPanelDate.endOf('month').add(1, 'month').endOf('month');

    tasks.forEach((task) => {
      if (task.occurrenceMeta) {
        const targetDate =
          task.occurrenceMeta.effectiveDate ||
          task.occurrenceMeta.occurrenceDate ||
          task.planDate ||
          task.startDate;
        if (targetDate) {
          addTaskToDateMap(map, targetDate, task);
        }
        return;
      }

      if (isProjectTask(task)) {
        const range = getProjectEffectiveRange(task, resolvedLogicalTodayKey, settings?.schedule?.dayStartHour);
        const startRaw = range.startDate || range.endDate;
        const endRaw = range.endDate || range.startDate;
        if (!startRaw || !endRaw) return;

        const parsedStart = parseStrictDateInput(startRaw)?.startOf('day') ?? null;
        const parsedEnd = parseStrictDateInput(endRaw)?.startOf('day') ?? null;
        if (!parsedStart || !parsedEnd) return;

        const rangeStart = parsedEnd.isBefore(parsedStart, 'day') ? parsedEnd : parsedStart;
        const rangeEnd = parsedEnd.isBefore(parsedStart, 'day') ? parsedStart : parsedEnd;
        if (rangeEnd.isBefore(windowStart, 'day') || rangeStart.isAfter(windowEnd, 'day')) {
          return;
        }

        let cursor = rangeStart.isBefore(windowStart, 'day') ? windowStart.clone() : rangeStart.clone();
        const clampedEnd = rangeEnd.isAfter(windowEnd, 'day') ? windowEnd : rangeEnd;
        while (cursor.isBefore(clampedEnd, 'day') || cursor.isSame(clampedEnd, 'day')) {
          addTaskToDateMap(map, cursor.format('YYYY-MM-DD'), task);
          cursor = cursor.add(1, 'day');
        }
        return;
      }

      const resolvedBounds = resolveTaskDateBounds(task);
      const isRangeTask = resolvedBounds.mode === 'range' && Boolean(resolvedBounds.startDate && resolvedBounds.endDate);

      if (isRangeTask) {
        const startRaw = resolvedBounds.startDate!;
        const endRaw = resolvedBounds.endDate!;

        const parsedStart = parseStrictDateInput(startRaw)?.startOf('day') ?? null;
        const parsedEnd = parseStrictDateInput(endRaw)?.startOf('day') ?? null;
        if (!parsedStart || !parsedEnd) return;

        const rangeStart = parsedEnd.isBefore(parsedStart, 'day') ? parsedEnd : parsedStart;
        const rangeEnd = parsedEnd.isBefore(parsedStart, 'day') ? parsedStart : parsedEnd;
        if (rangeEnd.isBefore(windowStart, 'day') || rangeStart.isAfter(windowEnd, 'day')) {
          return;
        }

        let cursor = rangeStart.isBefore(windowStart, 'day') ? windowStart.clone() : rangeStart.clone();
        const clampedEnd = rangeEnd.isAfter(windowEnd, 'day') ? windowEnd : rangeEnd;
        while (cursor.isBefore(clampedEnd, 'day') || cursor.isSame(clampedEnd, 'day')) {
          addTaskToDateMap(map, cursor.format('YYYY-MM-DD'), task);
          cursor = cursor.add(1, 'day');
        }
        return;
      }

      const singleDate = resolvedBounds.singleDate ?? resolvedBounds.startDate ?? resolvedBounds.endDate;
      if (singleDate) {
        addTaskToDateMap(map, singleDate, task);
      }
    });

    return map;
  }, [currentPanelDate, resolvedLogicalTodayKey, settings?.schedule?.dayStartHour, tasks]);

  const tasksByMonth = useMemo(() => {
    if (currentPanelMode !== 'year') {
      return new Map<string, number>();
    }
    const counts = new Map<string, Set<string>>();
    const yearStart = currentPanelDate.startOf('year');
    const yearEnd = currentPanelDate.endOf('year');

    const incrementMonth = (monthKey: string, taskId: string) => {
      const set = counts.get(monthKey) ?? new Set<string>();
      set.add(taskId);
      counts.set(monthKey, set);
    };

    tasks.forEach((task) => {
      if (task.occurrenceMeta) {
        const targetDate =
          task.occurrenceMeta.effectiveDate ||
          task.occurrenceMeta.occurrenceDate ||
          task.planDate ||
          task.startDate;
        if (targetDate) {
          const parsed = parseStrictDateInput(targetDate);
          if (parsed && parsed.year() === currentPanelDate.year()) {
            incrementMonth(parsed.format('YYYY-MM'), task.id);
          }
        }
        return;
      }

      if (isProjectTask(task)) {
        const range = getProjectEffectiveRange(task, resolvedLogicalTodayKey, settings?.schedule?.dayStartHour);
        const startRaw = range.startDate || range.endDate;
        const endRaw = range.endDate || range.startDate;
        if (!startRaw || !endRaw) return;
        const parsedStart = parseStrictDateInput(startRaw)?.startOf('day') ?? null;
        const parsedEnd = parseStrictDateInput(endRaw)?.startOf('day') ?? null;
        if (!parsedStart || !parsedEnd) return;
        const rangeStart = parsedEnd.isBefore(parsedStart, 'day') ? parsedEnd : parsedStart;
        const rangeEnd = parsedEnd.isBefore(parsedStart, 'day') ? parsedStart : parsedEnd;
        if (rangeEnd.isBefore(yearStart, 'day') || rangeStart.isAfter(yearEnd, 'day')) return;
        let cursor = (rangeStart.isBefore(yearStart, 'day') ? yearStart : rangeStart).startOf('month');
        const clampedEnd = (rangeEnd.isAfter(yearEnd, 'day') ? yearEnd : rangeEnd).startOf('month');
        while (cursor.isBefore(clampedEnd, 'month') || cursor.isSame(clampedEnd, 'month')) {
          incrementMonth(cursor.format('YYYY-MM'), task.id);
          cursor = cursor.add(1, 'month');
        }
        return;
      }

      const resolvedBounds = resolveTaskDateBounds(task);
      const isRangeTask = resolvedBounds.mode === 'range' && Boolean(resolvedBounds.startDate && resolvedBounds.endDate);

      if (isRangeTask) {
        const startRaw = resolvedBounds.startDate!;
        const endRaw = resolvedBounds.endDate!;
        const parsedStart = parseStrictDateInput(startRaw)?.startOf('day') ?? null;
        const parsedEnd = parseStrictDateInput(endRaw)?.startOf('day') ?? null;
        if (!parsedStart || !parsedEnd) return;
        const rangeStart = parsedEnd.isBefore(parsedStart, 'day') ? parsedEnd : parsedStart;
        const rangeEnd = parsedEnd.isBefore(parsedStart, 'day') ? parsedStart : parsedEnd;
        if (rangeEnd.isBefore(yearStart, 'day') || rangeStart.isAfter(yearEnd, 'day')) return;
        let cursor = (rangeStart.isBefore(yearStart, 'day') ? yearStart : rangeStart).startOf('month');
        const clampedEnd = (rangeEnd.isAfter(yearEnd, 'day') ? yearEnd : rangeEnd).startOf('month');
        while (cursor.isBefore(clampedEnd, 'month') || cursor.isSame(clampedEnd, 'month')) {
          incrementMonth(cursor.format('YYYY-MM'), task.id);
          cursor = cursor.add(1, 'month');
        }
        return;
      }

      const singleDate = resolvedBounds.singleDate ?? resolvedBounds.startDate ?? resolvedBounds.endDate;
      if (singleDate) {
        const parsed = parseStrictDateInput(singleDate);
        if (parsed && parsed.year() === currentPanelDate.year()) {
          incrementMonth(parsed.format('YYYY-MM'), task.id);
        }
      }
    });

    return new Map(Array.from(counts.entries(), ([key, set]) => [key, set.size]));
  }, [currentPanelDate, currentPanelMode, resolvedLogicalTodayKey, settings?.schedule?.dayStartHour, tasks]);

  const hasVisibleTasksInActiveView = useMemo(() => {
    if (currentPanelMode === 'year') {
      for (const count of tasksByMonth.values()) {
        if (count > 0) return true;
      }
      return false;
    }

    const activeMonthPrefix = currentPanelDate.format('YYYY-MM');
    for (const [dateKey, list] of tasksByDate.entries()) {
      if (dateKey.startsWith(activeMonthPrefix) && list.length > 0) {
        return true;
      }
    }
    return false;
  }, [currentPanelDate, currentPanelMode, tasksByDate, tasksByMonth]);

  useEffect(() => {
    if (!popupDate) return;
    const count = tasksByDate.get(popupDate)?.length ?? 0;
    if (compactCalendar ? count === 0 : count <= visibleLimit) {
      setPopupDate(null);
    }
  }, [compactCalendar, popupDate, tasksByDate, visibleLimit]);

  useEffect(() => {
    if (!popupDate) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.repeat || event.defaultPrevented || isImeComposingEvent(event)) return;
      if (hasVisibleOverlay('.ant-modal-wrap, .ant-modal, .ant-drawer, .ant-select-dropdown, .ant-picker-dropdown, .ant-dropdown, .ant-popconfirm, .paper-modal, .paper-modal__shell, dialog[open], [aria-modal="true"]')) {
        return;
      }
      event.preventDefault();
      setPopupDate(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [popupDate]);

  const syncPanelState = (nextDate: Dayjs, nextMode: 'month' | 'year') => {
    const formattedDate = nextDate.format('YYYY-MM-DD');
    setPopupDate(null);
    setInternalPanelDate(formattedDate);
    setInternalPanelMode(nextMode);
    onPanelChange?.(formattedDate, nextMode);
  };

  const renderDateCell = (value: Dayjs) => {
    const date = value.format('YYYY-MM-DD');
    const dayTasks = [...(tasksByDate.get(date) ?? [])]
      .sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? '') || a.title.localeCompare(b.title));
    const visibleTasks = dayTasks.slice(0, visibleLimit);
    const hiddenCount = Math.max(dayTasks.length - visibleTasks.length, 0);

    if (compactCalendar && dayTasks.length > 0) {
      const completedCount = dayTasks.filter((task) => {
        const projectStatus = isProjectTask(task)
          ? getProjectStatus(task, resolvedLogicalTodayKey, settings?.schedule?.dayStartHour)
          : null;
        return projectStatus ? projectStatus === 'completed' : task.status === 'completed';
      }).length;
      return (
        <div className="task-manager-calendar__date-cell task-manager-calendar__date-cell--compact">
          <PaperPopover
            open={popupDate === date}
            onOpenChange={(nextOpen) => setPopupDate((prev) => (nextOpen ? date : (prev === date ? null : prev)))}
            trigger="click"
            placement="bottomLeft"
            overlayClassName="task-manager-paper-popover task-manager-date-popup-popover"
            destroyOnHidden
            fresh
            content={popupDate === date ? (
              <TaskManagerDateTaskPopup
                dateLabel={value.format('M月D日')}
                dateKey={date}
                logicalDate={resolvedLogicalTodayKey}
                tasks={dayTasks}
                settings={settings}
                onClose={() => setPopupDate(null)}
                onTaskClick={(task) => {
                  setPopupDate(null);
                  onView(task);
                }}
              />
            ) : <span aria-hidden="true" />}
          >
            <button
              type="button"
              className="task-manager-calendar__compact-summary"
              aria-label={`${value.format('M月D日')} 共 ${dayTasks.length} 项任务，已完成 ${completedCount} 项`}
              title={dayTasks.map((t) => t.title).join('、')}
              onClick={(event) => event.stopPropagation()}
            >
              <span className="task-manager-calendar__compact-dots" aria-hidden="true">
                {dayTasks.slice(0, 3).map((task) => {
                  const isDone = isProjectTask(task)
                    ? getProjectStatus(task, resolvedLogicalTodayKey, settings?.schedule?.dayStartHour) === 'completed'
                    : task.status === 'completed';
                  return (
                    <span
                      key={task.id}
                      className="task-manager-calendar__status-dot"
                      data-status={isDone ? 'completed' : 'pending'}
                    />
                  );
                })}
              </span>
              <span className="task-manager-calendar__compact-count">{dayTasks.length}项</span>
            </button>
          </PaperPopover>
        </div>
      );
    }

    return (
      <div className="task-manager-calendar__date-cell">
        <ul className="task-manager-calendar__task-list">
          {visibleTasks.map((task) => {
            const projectStatus = isProjectTask(task)
              ? getProjectStatus(task, resolvedLogicalTodayKey, settings?.schedule?.dayStartHour)
              : null;
            const statusLabel = projectStatus
              ? PROJECT_STATUS_META[projectStatus].label
              : (TASK_STATUSES[task.status] || TASK_STATUSES.todo).label;
            const isCompleted = projectStatus ? projectStatus === 'completed' : task.status === 'completed';
            const isSelected = Boolean(selectedTaskId && selectedTaskId === task.id);

            return (
              <li key={task.id}>
                <button
                  type="button"
                  aria-current={isSelected ? 'true' : undefined}
                  className={[
                    'task-manager-calendar__task',
                    isCompleted ? 'task-manager-calendar__task--completed' : '',
                    isSelected ? 'task-manager-calendar__task--selected' : '',
                  ].filter(Boolean).join(' ')}
                  onClick={(event) => {
                    event.stopPropagation();
                    onView(task);
                  }}
                  title={task.title}
                >
                  <span
                    className="task-manager-calendar__status-dot"
                    data-status={isCompleted ? 'completed' : 'pending'}
                    aria-hidden="true"
                  />
                  <span>{task.title}</span>
                  {task.startTime ? <em>{formatTime(task.startTime, settings || undefined)}</em> : null}
                  <i>{statusLabel}</i>
                </button>
              </li>
            );
          })}
        </ul>
        {hiddenCount > 0 ? (
          <PaperPopover
            open={popupDate === date}
            onOpenChange={(nextOpen) => setPopupDate((prev) => (nextOpen ? date : (prev === date ? null : prev)))}
            trigger="click"
            placement="bottomLeft"
            overlayClassName="task-manager-paper-popover task-manager-date-popup-popover"
            destroyOnHidden
            fresh
            content={popupDate === date ? (
              <TaskManagerDateTaskPopup
                dateLabel={value.format('M月D日')}
                dateKey={date}
                logicalDate={resolvedLogicalTodayKey}
                tasks={dayTasks}
                settings={settings}
                onClose={() => setPopupDate(null)}
                onTaskClick={(task) => {
                  setPopupDate(null);
                  onView(task);
                }}
              />
            ) : <span aria-hidden="true" />}
          >
            <button
              type="button"
              className="task-manager-calendar__more"
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              更多 {hiddenCount}
            </button>
          </PaperPopover>
        ) : null}
      </div>
    );
  };

  const renderMonthCell = (value: Dayjs) => {
    const count = tasksByMonth.get(value.format('YYYY-MM')) ?? 0;
    if (count === 0) return null;
    return (
      <div className="task-manager-calendar__month-cell">
        <span className="task-manager-calendar__month-badge" data-testid={`task-manager-calendar-month-count-${value.format('YYYY-MM')}`}>
          {count} 项任务
        </span>
      </div>
    );
  };

  return (
    <section ref={calendarRootRef} className="task-manager-calendar">
      <div
        data-testid="task-manager-calendar-scroll"
        className={`task-manager-calendar__scroll ${calendarScrollbar.scrollbarClassName}`}
        onScroll={(event) => {
          calendarScrollbar.handleScroll(event);
          if (popupDate) {
            setPopupDate(null);
          }
        }}
      >
        <Calendar
          fullscreen
          value={currentPanelDate}
          mode={currentPanelMode}
          onPanelChange={(nextDate, nextMode) => syncPanelState(nextDate, nextMode)}
          onSelect={(nextDate, info) => {
            if (info.source === 'month') {
              syncPanelState(nextDate, 'month');
            }
          }}
          fullCellRender={(current, info) => {
            if (info.type === 'date') {
              const isToday = current.isSame(resolvedLogicalToday, 'day');
              return (
                <div
                  className={`ant-picker-cell-inner ant-picker-calendar-date${isToday ? ' ant-picker-calendar-date-today' : ''}`}
                >
                  <div className="ant-picker-calendar-date-value">
                    {String(current.date()).padStart(2, '0')}
                  </div>
                  <div className="ant-picker-calendar-date-content">
                    {renderDateCell(current)}
                  </div>
                </div>
              );
            }
            if (info.type === 'month') {
              const isCurrentMonth = current.isSame(resolvedLogicalToday, 'month');
              const months = info.locale?.shortMonths || current.localeData().monthsShort();
              return (
                <div
                  className={`ant-picker-cell-inner ant-picker-calendar-date${isCurrentMonth ? ' ant-picker-calendar-date-today' : ''}`}
                >
                  <div className="ant-picker-calendar-date-value">
                    {months[current.month()] ?? `${current.month() + 1}月`}
                  </div>
                  <div className="ant-picker-calendar-date-content">
                    {renderMonthCell(current)}
                  </div>
                </div>
              );
            }
            return info.originNode;
          }}
          headerRender={({ value, type, onChange, onTypeChange }) => {
            const localeData = value.localeData();
            const months = Array.from({ length: 12 }, (_, index) => localeData.monthsShort(value.clone().month(index)));
            const year = value.year();
            const month = value.month();
            const yearOptions = Array.from({ length: 20 }, (_, index) => year - 10 + index);

            return (
              <div className="task-manager-calendar__header task-manager-translucent-header">
                <div className="task-manager-calendar__pickers">
                  <Select
                    aria-label="选择年份"
                    value={year}
                    popupMatchSelectWidth={false}
                    classNames={selectClassNames}
                    onChange={(nextYear) => {
                      const nextValue = value.clone().year(nextYear);
                      onChange(nextValue);
                      syncPanelState(nextValue, type);
                    }}
                    options={yearOptions.map((item) => ({ value: item, label: `${item}` }))}
                  />
                  <Select
                    aria-label="选择月份"
                    value={month}
                    popupMatchSelectWidth={false}
                    classNames={selectClassNames}
                    onChange={(nextMonth) => {
                      const nextValue = value.clone().month(nextMonth);
                      onChange(nextValue);
                      syncPanelState(nextValue, type);
                    }}
                  >
                    {months.map((label, index) => (
                      <Select.Option key={index} value={index} className="month-item">
                        {label}
                      </Select.Option>
                    ))}
                  </Select>
                </div>
                <DSSegmented
                  options={[
                    { value: 'month', label: '月' },
                    { value: 'year', label: '年' },
                  ]}
                  value={type}
                  onChange={(nextMode) => {
                    const resolvedMode = nextMode as 'month' | 'year';
                    onTypeChange(resolvedMode);
                    syncPanelState(value, resolvedMode);
                  }}
                  aria-label="日历视图切换"
                  fixedWidth
                  className="task-manager-calendar__view-switch"
                  data-testid="task-manager-calendar-view-switch"
                />
              </div>
            );
          }}
        />
      </div>
      {!hasVisibleTasksInActiveView ? (
        <TaskManagerEmptyState
          view="calendar"
          density="compact"
          description={currentPanelMode === 'year' ? '当前年份暂无任务' : '当前月份暂无任务'}
          className="task-manager-calendar__empty-overlay"
          onAddTask={onAddTask}
        />
      ) : null}
    </section>
  );
};

export default TaskManagerCalendarView;
