import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Select } from 'antd';
import { DSSegmented } from '../../../components/design-system';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import type { AppSettings, Task } from '../../../types';
import { TASK_STATUSES } from '../../../utils/constants';
import { formatTime } from '../../../utils/dateFormatting';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import TaskManagerDateTaskPopup from './TaskManagerDateTaskPopup';
import TaskManagerEmptyState from './TaskManagerEmptyState';

type TaskManagerCalendarViewProps = {
  tasks: Task[];
  settings?: AppSettings | null;
  onView: (task: Task) => void;
  onAddTask?: () => void;
};

type PopupState = {
  date: string;
  tasks: Task[];
};

const taskOccursOnDate = (task: Task, value: Dayjs): boolean => {
  const dateStr = value.format('YYYY-MM-DD');
  if (task.dateMode === 'single' || !task.dateMode) {
    return task.startDate === dateStr || task.planDate === dateStr;
  }
  if (task.dateMode === 'range') {
    return Boolean(
      task.startDate
      && task.endDate
      && (
        value.isSame(task.startDate, 'day')
        || value.isSame(task.endDate, 'day')
        || (value.isAfter(task.startDate, 'day') && value.isBefore(task.endDate, 'day'))
      ),
    );
  }
  return task.occurrenceMeta?.occurrenceDate === dateStr || task.planDate === dateStr;
};

const TaskManagerCalendarView: React.FC<TaskManagerCalendarViewProps> = ({
  tasks,
  settings,
  onView,
  onAddTask,
}) => {
  const calendarScrollbar = useTransientScrollbar();
  const [popup, setPopup] = useState<PopupState | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(() => (window.innerHeight < 900 ? 2 : 3));
  const selectClassNames = { popup: { root: 'paper-floating task-manager-paper-select-popup' } };

  useEffect(() => {
    const updateLimit = () => setVisibleLimit(window.innerHeight < 900 ? 2 : 3);
    window.addEventListener('resize', updateLimit);
    return () => window.removeEventListener('resize', updateLimit);
  }, []);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, Task[]>();
    tasks.forEach((task) => {
      const dates = [task.startDate, task.planDate, task.occurrenceMeta?.occurrenceDate]
        .filter((value): value is string => Boolean(value));
      dates.forEach((date) => {
        const list = map.get(date) ?? [];
        if (!list.some((item) => item.id === task.id)) {
          list.push(task);
        }
        map.set(date, list);
      });
    });
    return map;
  }, [tasks]);

  const renderDateCell = (value: Dayjs) => {
    const date = value.format('YYYY-MM-DD');
    const dayTasks = (tasksByDate.get(date) ?? tasks.filter((task) => taskOccursOnDate(task, value)))
      .sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? '') || a.title.localeCompare(b.title));
    const visibleTasks = dayTasks.slice(0, visibleLimit);
    const hiddenCount = Math.max(dayTasks.length - visibleTasks.length, 0);

    return (
      <div className="task-manager-calendar__date-cell">
        <ul className="task-manager-calendar__task-list">
          {visibleTasks.map((task) => {
            const status = TASK_STATUSES[task.status] || TASK_STATUSES.todo;
            return (
              <li key={task.id}>
                <button
                  type="button"
                  className="task-manager-calendar__task"
                  onClick={() => onView(task)}
                  title={task.title}
                >
                  <span
                    className="task-manager-calendar__status-dot"
                    data-status={task.status === 'completed' ? 'completed' : 'pending'}
                    aria-hidden="true"
                  />
                  <span>{task.title}</span>
                  {task.startTime ? <em>{formatTime(task.startTime, settings || undefined)}</em> : null}
                  <i>{status.label}</i>
                </button>
              </li>
            );
          })}
        </ul>
        {hiddenCount > 0 ? (
          <button
            type="button"
            className="task-manager-calendar__more"
            onClick={(event) => {
              event.stopPropagation();
              setPopup({ date, tasks: dayTasks });
            }}
          >
            更多 {hiddenCount}
          </button>
        ) : null}
        {popup?.date === date ? (
          <TaskManagerDateTaskPopup
            dateLabel={value.format('M月D日')}
            tasks={popup.tasks}
            onTaskClick={(task) => {
              setPopup(null);
              onView(task);
            }}
          />
        ) : null}
      </div>
    );
  };

  return (
    <section className="task-manager-calendar">
      <div
        data-testid="task-manager-calendar-scroll"
        className={`task-manager-calendar__scroll ${calendarScrollbar.scrollbarClassName}`}
        onScroll={calendarScrollbar.handleScroll}
      >
        <Calendar
          fullscreen
          cellRender={(current, info) => (info.type === 'date' ? renderDateCell(current) : info.originNode)}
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
                    value={year}
                    popupMatchSelectWidth={false}
                    classNames={selectClassNames}
                    onChange={(nextYear) => onChange(value.clone().year(nextYear))}
                    options={yearOptions.map((item) => ({ value: item, label: `${item}` }))}
                  />
                  <Select
                    value={month}
                    popupMatchSelectWidth={false}
                    classNames={selectClassNames}
                    onChange={(nextMonth) => onChange(value.clone().month(nextMonth))}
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
                  onChange={(value) => onTypeChange(value as 'month' | 'year')}
                  aria-label="日历视图切换"
                  className="task-manager-calendar__view-switch"
                  data-testid="task-manager-calendar-view-switch"
                />
              </div>
            );
          }}
        />
        {tasks.length === 0 ? (
          <TaskManagerEmptyState
            view="calendar"
            density="compact"
            className="task-manager-calendar__empty-overlay"
            onAddTask={onAddTask}
          />
        ) : null}
      </div>
    </section>
  );
};

export default TaskManagerCalendarView;
