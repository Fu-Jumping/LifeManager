import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Popconfirm } from 'antd';
import { DSButton, DSGhostButton, DSTag } from '../../../components/design-system';
import { paperFloatingPanelClassNames } from '../../../components/paper';
import dayjs from 'dayjs';
import type { AppSettings, DBData, Task } from '../../../types';
import { getProjectEffectiveRange, getProjectStatus, isProjectTask } from '../../../services/projectRules';
import { resolveTaskDateBounds } from '../../../shared/taskDateAnchor';
import { buildTaskOccurrenceRecordId, resolveTasksForDateRange } from '../../../services/recurringTasks';
import { formatDateRange } from '../../../utils/dateFormatting';
import {
  diffCalendarDaysUtc,
  formatLogicalDate,
  isValidCalendarDate,
  parsePureCalendarDateParts,
  parseStrictDateInput,
  resolveLogicalDate,
  type ParsedCalendarDateParts,
} from '../../../utils/logicalDate';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import TaskManagerEmptyState from './TaskManagerEmptyState';

type TaskManagerGanttViewProps = {
  tasks: Task[];
  recurringTemplates?: Task[];
  filterRecurringOccurrences?: (occurrences: Task[]) => Task[];
  filterFocusKey?: string;
  taskOccurrences?: NonNullable<DBData['taskOccurrences']>;
  settings?: AppSettings | null;
  logicalDate?: string;
  dayStartHour?: number;
  selectedTaskId?: string | null;
  onView: (task: Task) => void;
  onAddTask?: () => void;
  onTaskUpdate?: (task: Task) => boolean | void | Promise<boolean | void>;
  onDelete?: (task: Task) => boolean | void | Promise<boolean | void>;
};

const DEFAULT_GANTT_LABEL_COLUMN_WIDTH = 200;
const MIN_GANTT_LABEL_COLUMN_WIDTH = 160;
const MAX_GANTT_LABEL_COLUMN_WIDTH = 480;
const GANTT_MIN_TIMELINE_WIDTH = 160;
const getMaxGanttLabelWidth = (containerWidth: number) => (
  containerWidth > 0
    ? Math.min(MAX_GANTT_LABEL_COLUMN_WIDTH, Math.max(MIN_GANTT_LABEL_COLUMN_WIDTH, containerWidth - GANTT_MIN_TIMELINE_WIDTH))
    : MAX_GANTT_LABEL_COLUMN_WIDTH
);
const clampGanttLabelWidth = (width: number, containerWidth: number) => (
  Math.max(MIN_GANTT_LABEL_COLUMN_WIDTH, Math.min(getMaxGanttLabelWidth(containerWidth), width))
);
const GANTT_DAYS_BEFORE_TODAY = 1;
const GANTT_DAYS_AFTER_TODAY = 30;
const GANTT_VISIBLE_DAY_OFFSETS = GANTT_DAYS_BEFORE_TODAY + GANTT_DAYS_AFTER_TODAY;
const GANTT_BACK_STEP_DAYS = 30;
const GANTT_FORWARD_STEP_DAYS = 10;
const GANTT_VIRTUAL_ROW_THRESHOLD = 50;
const GANTT_VIRTUAL_OVERSCAN = 6;
const GANTT_COLUMN_OVERSCAN = 3;

const getDefaultGanttStartDate = (todayDate: dayjs.Dayjs) => (
  todayDate.subtract(GANTT_DAYS_BEFORE_TODAY, 'day').startOf('day')
);

const getTodayAnchoredPastGanttStartDate = (todayDate: dayjs.Dayjs) => (
  todayDate.startOf('day').subtract(GANTT_VISIBLE_DAY_OFFSETS, 'day')
);

const getTaskDateBounds = (task: Task, contextDate: string, dayStartHour?: number) => {
  if (isProjectTask(task)) {
    const range = getProjectEffectiveRange(task, contextDate, dayStartHour);
    const startValue = range.startDate || range.endDate;
    const endValue = range.endDate || range.startDate;
    if (!startValue || !endValue) return null;
    const start = parseStrictDateInput(startValue)?.startOf('day') ?? null;
    const end = parseStrictDateInput(endValue)?.startOf('day') ?? null;
    if (!start || !end) return null;
    return end.isBefore(start, 'day')
      ? { start: end, end: start }
      : { start, end };
  }

  const resolvedBounds = resolveTaskDateBounds(task);
  const startValue = resolvedBounds.startDate ?? resolvedBounds.singleDate;
  const endValue = resolvedBounds.endDate ?? resolvedBounds.singleDate ?? startValue;
  if (!startValue || !endValue) return null;

  const start = parseStrictDateInput(startValue)?.startOf('day') ?? null;
  const end = parseStrictDateInput(endValue)?.startOf('day') ?? null;
  if (!start || !end) return null;

  return end.isBefore(start, 'day')
    ? { start: end, end: start }
    : { start, end };
};

const overlapsRange = (
  bounds: NonNullable<ReturnType<typeof getTaskDateBounds>>,
  rangeStart: dayjs.Dayjs,
  rangeEnd: dayjs.Dayjs,
) => !bounds.end.isBefore(rangeStart, 'day') && !bounds.start.isAfter(rangeEnd, 'day');

const addCalendarDaysYmd = (ymd: string, deltaDays: number): string | null => {
  if (!Number.isFinite(deltaDays)) {
    return null;
  }
  const [year, month, day] = ymd.split('-').map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }
  const utc = new Date(Date.UTC(year, month - 1, day + deltaDays));
  if (!Number.isFinite(utc.getTime())) {
    return null;
  }
  const utcYear = utc.getUTCFullYear();
  if (utcYear < 1 || utcYear > 9999) {
    return null;
  }
  const y = String(utcYear).padStart(4, '0');
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const formatCalendarYmd = (year: number, month: number, day: number): string => (
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
);

const getUtcDaysInMonth = (year: number, month: number): number => (
  new Date(Date.UTC(year, month, 0)).getUTCDate()
);

const getUtcDayOfWeek = (parts: ParsedCalendarDateParts): number => (
  new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
);

const getUtcWeekStartYmd = (parts: ParsedCalendarDateParts, startOfWeek: 0 | 1): string | null => {
  const offset = (getUtcDayOfWeek(parts) - startOfWeek + 7) % 7;
  return addCalendarDaysYmd(formatCalendarYmd(parts.year, parts.month, parts.day), -offset);
};

const getInitialGanttStartDate = (
  tasks: Task[],
  recurringTemplates: Task[],
  taskOccurrences: NonNullable<DBData['taskOccurrences']>,
  todayKey: string,
  dayStartHour?: number,
  startOfWeek?: 0 | 1,
  filterRecurringOccurrences?: (occurrences: Task[]) => Task[],
) => {
  const todayDate = parseStrictDateInput(todayKey)?.startOf('day') ?? resolveLogicalDate(undefined, dayStartHour);
  const defaultStart = getDefaultGanttStartDate(todayDate);
  const defaultEnd = defaultStart.add(GANTT_VISIBLE_DAY_OFFSETS, 'day');
  const defaultStartKey = defaultStart.format('YYYY-MM-DD');
  const defaultEndKey = defaultEnd.format('YYYY-MM-DD');
  const activeTasks = tasks.filter((task) => !task.deletedAt);
  const datedBounds = activeTasks
    .filter((task) => task.dateMode !== 'recurring')
    .map((task) => getTaskDateBounds(task, todayKey, dayStartHour))
    .filter((bounds): bounds is NonNullable<ReturnType<typeof getTaskDateBounds>> => Boolean(bounds));

  const hasDirectDefaultRangeTask = datedBounds.some((bounds) => overlapsRange(bounds, defaultStart, defaultEnd));
  const rawDefaultRecurring = resolveTasksForDateRange(
    {
      tasks: recurringTemplates,
      taskOccurrences,
    },
    {
      startDate: defaultStartKey,
      endDate: defaultEndKey,
      startOfWeek,
    },
  );
  const filteredDefaultRecurring = filterRecurringOccurrences
    ? filterRecurringOccurrences(rawDefaultRecurring)
    : rawDefaultRecurring;
  const hasRecurringDefaultRangeTask = filteredDefaultRecurring.length > 0;

  if (hasDirectDefaultRangeTask || hasRecurringDefaultRangeTask) {
    return defaultStart;
  }

  const recurringPastEnds: dayjs.Dayjs[] = [];
  const recurringFutureStarts: dayjs.Dayjs[] = [];
  const recurringTemplateById = new Map(recurringTemplates.map((template) => [template.id, template] as const));
  const activeOccurrencesById = new Map<string, NonNullable<DBData['taskOccurrences']>[number]>();
  const occurrenceCountByTaskId = new Map<string, number>();

  for (const occurrence of taskOccurrences) {
    if (occurrence.deletedAt) {
      continue;
    }
    activeOccurrencesById.set(occurrence.id, occurrence);
    occurrenceCountByTaskId.set(
      occurrence.taskId,
      (occurrenceCountByTaskId.get(occurrence.taskId) ?? 0) + 1,
    );

    if (
      occurrence.statusOverride === 'skipped'
      || !occurrence.effectiveDate
      || !isValidCalendarDate(occurrence.effectiveDate)
    ) {
      continue;
    }
    const template = recurringTemplateById.get(occurrence.taskId);
    if (!template) {
      continue;
    }
    if (occurrence.effectiveDate >= defaultStartKey && occurrence.effectiveDate <= defaultEndKey) {
      continue;
    }
    const resolved = resolveTasksForDateRange(
      { tasks: [template], taskOccurrences: [occurrence] },
      { startDate: occurrence.effectiveDate, endDate: occurrence.effectiveDate, startOfWeek },
    );
    const visible = filterRecurringOccurrences ? filterRecurringOccurrences(resolved) : resolved;
    if (visible.length === 0) {
      continue;
    }
    const occDate = parseStrictDateInput(occurrence.effectiveDate)?.startOf('day') ?? null;
    if (!occDate) {
      continue;
    }
    if (occurrence.effectiveDate < defaultStartKey) {
      recurringPastEnds.push(occDate);
    } else if (occurrence.effectiveDate > defaultEndKey) {
      recurringFutureStarts.push(occDate);
    }
  }

  const resolveCandidateHitDate = (template: Task, dateKey: string): dayjs.Dayjs | null => {
    const occ = activeOccurrencesById.get(buildTaskOccurrenceRecordId(template.id, dateKey));
    if (occ?.statusOverride === 'skipped') {
      return null;
    }
    if (occ?.effectiveDate && occ.effectiveDate !== dateKey) {
      return null;
    }
    const resolved = resolveTasksForDateRange(
      { tasks: [template], taskOccurrences: occ ? [occ] : [] },
      { startDate: dateKey, endDate: dateKey, startOfWeek },
    );
    const visible = filterRecurringOccurrences ? filterRecurringOccurrences(resolved) : resolved;
    if (visible.length === 0) {
      return null;
    }
    const hitDateKey = visible[0].startDate || visible[0].planDate || dateKey;
    return parseStrictDateInput(hitDateKey)?.startOf('day') ?? null;
  };

  const dayAfterDefaultEnd = addCalendarDaysYmd(defaultEndKey, 1) ?? defaultEndKey;
  const dayBeforeDefaultStart = addCalendarDaysYmd(defaultStartKey, -1) ?? defaultStartKey;
  const resolvedStartOfWeek: 0 | 1 = startOfWeek === 0 ? 0 : 1;

  for (const template of recurringTemplates) {
    const anchorStart = template.startDate || template.planDate;
    if (!anchorStart) {
      continue;
    }
    const anchorParts = parsePureCalendarDateParts(anchorStart);
    if (!anchorParts || !template.recurringRule) {
      continue;
    }
    const rawUntil = template.recurringRule.until;
    if (rawUntil && !isValidCalendarDate(rawUntil)) {
      continue;
    }
    const until = rawUntil || undefined;
    if (until && until < anchorStart) {
      continue;
    }

    const frequency = template.recurringRule.frequency;
    const interval = Math.max(1, Math.floor(template.recurringRule.interval || 1));
    const maxChecks = Math.max(16, (occurrenceCountByTaskId.get(template.id) ?? 0) + 8);
    const maxSteps = Math.max(64, maxChecks * 7);
    const weeklyAllowedDays = frequency === 'weekly'
      ? (template.recurringRule.byDay?.length
          ? new Set(
              template.recurringRule.byDay
                .map((day) => (day === 7 ? 0 : day))
                .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
            )
          : new Set([getUtcDayOfWeek(anchorParts)]))
      : null;
    if (weeklyAllowedDays && weeklyAllowedDays.size === 0) {
      continue;
    }

    if (!until || until > defaultEndKey) {
      const searchStartKey = anchorStart > dayAfterDefaultEnd ? anchorStart : dayAfterDefaultEnd;
      const searchParts = parsePureCalendarDateParts(searchStartKey);
      let futureHit: dayjs.Dayjs | null = null;
      let checks = 0;
      let steps = 0;

      if (searchParts) {
        if (frequency === 'daily') {
          const diffDays = diffCalendarDaysUtc(anchorStart, searchStartKey) ?? 0;
          const firstStep = diffDays <= 0 ? 0 : Math.ceil(diffDays / interval);
          for (let step = firstStep; checks < maxChecks && steps < maxSteps; step += 1) {
            steps += 1;
            const dateKey = addCalendarDaysYmd(anchorStart, step * interval);
            if (!dateKey) break;
            if (until && dateKey > until) break;
            checks += 1;
            const hit = resolveCandidateHitDate(template, dateKey);
            if (hit) {
              futureHit = hit;
              break;
            }
          }
        } else if (frequency === 'weekly' && weeklyAllowedDays) {
          const anchorWeekYmd = getUtcWeekStartYmd(anchorParts, resolvedStartOfWeek);
          const searchWeekYmd = getUtcWeekStartYmd(searchParts, resolvedStartOfWeek);
          if (anchorWeekYmd && searchWeekYmd) {
            const weekDiff = Math.round((diffCalendarDaysUtc(anchorWeekYmd, searchWeekYmd) ?? 0) / 7);
            const firstWeekStep = weekDiff <= 0 ? 0 : Math.floor(weekDiff / interval);

            for (let weekStep = firstWeekStep; checks < maxChecks && steps < maxSteps && !futureHit; weekStep += 1) {
              steps += 1;
              const weekStart = addCalendarDaysYmd(anchorWeekYmd, weekStep * interval * 7);
              if (!weekStart) break;
              if (until && weekStart > until) break;
              for (let dayOffset = 0; dayOffset < 7; dayOffset += 1) {
                const dow = (resolvedStartOfWeek + dayOffset) % 7;
                if (!weeklyAllowedDays.has(dow)) continue;
                const dateKey = addCalendarDaysYmd(weekStart, dayOffset);
                if (!dateKey) {
                  checks = maxChecks;
                  break;
                }
                if (dateKey < searchStartKey || dateKey < anchorStart) continue;
                if (until && dateKey > until) {
                  checks = maxChecks;
                  break;
                }
                checks += 1;
                const hit = resolveCandidateHitDate(template, dateKey);
                if (hit) {
                  futureHit = hit;
                  break;
                }
                if (checks >= maxChecks) break;
              }
            }
          }
        } else if (frequency === 'monthly') {
          const anchorTotalMonths = anchorParts.year * 12 + (anchorParts.month - 1);
          const diffMonths = (searchParts.year - anchorParts.year) * 12 + (searchParts.month - anchorParts.month);
          const firstStep = diffMonths <= 0 ? 0 : Math.floor(diffMonths / interval);
          for (let step = firstStep; checks < maxChecks && steps < maxSteps; step += 1) {
            steps += 1;
            const totalMonths = anchorTotalMonths + step * interval;
            const year = Math.floor(totalMonths / 12);
            if (year > 9999) break;
            const month = (totalMonths % 12) + 1;
            const day = Math.min(anchorParts.day, getUtcDaysInMonth(year, month));
            const dateKey = formatCalendarYmd(year, month, day);
            if (dateKey < searchStartKey) continue;
            if (until && dateKey > until) break;
            checks += 1;
            const hit = resolveCandidateHitDate(template, dateKey);
            if (hit) {
              futureHit = hit;
              break;
            }
          }
        } else if (frequency === 'yearly') {
          const diffYears = searchParts.year - anchorParts.year;
          const firstStep = diffYears <= 0 ? 0 : Math.floor(diffYears / interval);
          for (let step = firstStep; checks < maxChecks && steps < maxSteps; step += 1) {
            steps += 1;
            const year = anchorParts.year + step * interval;
            if (year > 9999) break;
            const day = Math.min(anchorParts.day, getUtcDaysInMonth(year, anchorParts.month));
            const dateKey = formatCalendarYmd(year, anchorParts.month, day);
            if (dateKey < searchStartKey) continue;
            if (until && dateKey > until) break;
            checks += 1;
            const hit = resolveCandidateHitDate(template, dateKey);
            if (hit) {
              futureHit = hit;
              break;
            }
          }
        }
      }

      if (futureHit) {
        recurringFutureStarts.push(futureHit);
      }
    }

    if (anchorStart < defaultStartKey) {
      const searchEndKey = until && until < dayBeforeDefaultStart ? until : dayBeforeDefaultStart;
      const searchEndParts = parsePureCalendarDateParts(searchEndKey);
      let pastHit: dayjs.Dayjs | null = null;
      let checks = 0;
      let steps = 0;

      if (searchEndParts && searchEndKey >= anchorStart) {
        if (frequency === 'daily') {
          const diffDays = diffCalendarDaysUtc(anchorStart, searchEndKey) ?? 0;
          const lastStep = Math.floor(diffDays / interval);
          for (let step = lastStep; step >= 0 && checks < maxChecks && steps < maxSteps; step -= 1) {
            steps += 1;
            const dateKey = addCalendarDaysYmd(anchorStart, step * interval);
            if (!dateKey) break;
            checks += 1;
            const hit = resolveCandidateHitDate(template, dateKey);
            if (hit) {
              pastHit = hit;
              break;
            }
          }
        } else if (frequency === 'weekly' && weeklyAllowedDays) {
          const anchorWeekYmd = getUtcWeekStartYmd(anchorParts, resolvedStartOfWeek);
          const endWeekYmd = getUtcWeekStartYmd(searchEndParts, resolvedStartOfWeek);
          if (anchorWeekYmd && endWeekYmd) {
            const weekDiff = Math.round((diffCalendarDaysUtc(anchorWeekYmd, endWeekYmd) ?? 0) / 7);
            const lastWeekStep = Math.floor(weekDiff / interval);

            for (let weekStep = lastWeekStep; weekStep >= 0 && checks < maxChecks && steps < maxSteps && !pastHit; weekStep -= 1) {
              steps += 1;
              const weekStart = addCalendarDaysYmd(anchorWeekYmd, weekStep * interval * 7);
              if (!weekStart) break;
              for (let dayOffset = 6; dayOffset >= 0; dayOffset -= 1) {
                const dow = (resolvedStartOfWeek + dayOffset) % 7;
                if (!weeklyAllowedDays.has(dow)) continue;
                const dateKey = addCalendarDaysYmd(weekStart, dayOffset);
                if (!dateKey) continue;
                if (dateKey > searchEndKey) continue;
                if (dateKey < anchorStart) {
                  checks = maxChecks;
                  break;
                }
                checks += 1;
                const hit = resolveCandidateHitDate(template, dateKey);
                if (hit) {
                  pastHit = hit;
                break;
              }
                if (checks >= maxChecks) break;
              }
            }
          }
        } else if (frequency === 'monthly') {
          const anchorTotalMonths = anchorParts.year * 12 + (anchorParts.month - 1);
          const diffMonths = (searchEndParts.year - anchorParts.year) * 12 + (searchEndParts.month - anchorParts.month);
          const lastStep = Math.floor(diffMonths / interval);
          for (let step = lastStep; step >= 0 && checks < maxChecks && steps < maxSteps; step -= 1) {
            steps += 1;
            const totalMonths = anchorTotalMonths + step * interval;
            const year = Math.floor(totalMonths / 12);
            const month = (totalMonths % 12) + 1;
            const day = Math.min(anchorParts.day, getUtcDaysInMonth(year, month));
            const dateKey = formatCalendarYmd(year, month, day);
            if (dateKey > searchEndKey) continue;
            if (dateKey < anchorStart) break;
            checks += 1;
            const hit = resolveCandidateHitDate(template, dateKey);
            if (hit) {
              pastHit = hit;
              break;
            }
          }
        } else if (frequency === 'yearly') {
          const diffYears = searchEndParts.year - anchorParts.year;
          const lastStep = Math.floor(diffYears / interval);
          for (let step = lastStep; step >= 0 && checks < maxChecks && steps < maxSteps; step -= 1) {
            steps += 1;
            const year = anchorParts.year + step * interval;
            const day = Math.min(anchorParts.day, getUtcDaysInMonth(year, anchorParts.month));
            const dateKey = formatCalendarYmd(year, anchorParts.month, day);
            if (dateKey > searchEndKey) continue;
            if (dateKey < anchorStart) break;
            checks += 1;
            const hit = resolveCandidateHitDate(template, dateKey);
            if (hit) {
              pastHit = hit;
              break;
            }
          }
        }
      }

      if (pastHit) {
        recurringPastEnds.push(pastHit);
      }
    }
  }

  const latestPastEnd = [
    ...datedBounds.filter((bounds) => bounds.end.isBefore(defaultStart, 'day')).map((bounds) => bounds.end),
    ...recurringPastEnds,
  ].reduce<dayjs.Dayjs | null>((latest, candidate) => (
    !latest || candidate.isAfter(latest, 'day') ? candidate : latest
  ), null);

  const earliestFutureStart = [
    ...datedBounds.filter((bounds) => bounds.start.isAfter(defaultEnd, 'day')).map((bounds) => bounds.start),
    ...recurringFutureStarts,
  ].reduce<dayjs.Dayjs | null>((earliest, candidate) => (
    !earliest || candidate.isBefore(earliest, 'day') ? candidate : earliest
  ), null);

  if (latestPastEnd && earliestFutureStart) {
    const pastGap = diffCalendarDaysUtc(latestPastEnd.format('YYYY-MM-DD'), defaultStartKey) ?? 0;
    const futureGap = diffCalendarDaysUtc(defaultEndKey, earliestFutureStart.format('YYYY-MM-DD')) ?? 0;

    if (futureGap < pastGap) {
      return earliestFutureStart.subtract(GANTT_DAYS_BEFORE_TODAY, 'day').startOf('day');
    }

    const todayAnchoredPastStart = getTodayAnchoredPastGanttStartDate(todayDate);
    if (!latestPastEnd.isBefore(todayAnchoredPastStart, 'day')) {
      return todayAnchoredPastStart;
    }

    return latestPastEnd.subtract(GANTT_DAYS_AFTER_TODAY, 'day').startOf('day');
  }

  if (latestPastEnd) {
    const todayAnchoredPastStart = getTodayAnchoredPastGanttStartDate(todayDate);
    if (!latestPastEnd.isBefore(todayAnchoredPastStart, 'day')) {
      return todayAnchoredPastStart;
    }

    return latestPastEnd.subtract(GANTT_DAYS_AFTER_TODAY, 'day').startOf('day');
  }

  if (earliestFutureStart) {
    return earliestFutureStart.subtract(GANTT_DAYS_BEFORE_TODAY, 'day').startOf('day');
  }

  return defaultStart;
};

const TaskManagerGanttView: React.FC<TaskManagerGanttViewProps> = ({
  tasks,
  recurringTemplates,
  filterRecurringOccurrences,
  filterFocusKey,
  taskOccurrences = [],
  settings,
  logicalDate,
  dayStartHour,
  selectedTaskId = null,
  onView,
  onAddTask,
  onTaskUpdate,
  onDelete,
}) => {
  const ganttScrollbar = useTransientScrollbar();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [labelColumnWidth, setLabelColumnWidth] = useState(DEFAULT_GANTT_LABEL_COLUMN_WIDTH);
  const effectiveLabelColumnWidth = clampGanttLabelWidth(labelColumnWidth, viewportWidth);
  const [isResizing, setIsResizing] = useState(false);
  const rangeModeRef = useRef<'auto' | 'today' | 'manual'>('auto');
  const prevFilterFocusKeyRef = useRef(filterFocusKey);
  const resolvedDayStartHour = dayStartHour ?? settings?.schedule?.dayStartHour;
  const startOfWeek = settings?.schedule?.startOfWeek;
  const todayKey = logicalDate || formatLogicalDate(undefined, resolvedDayStartHour);
  const todayDate = useMemo(
    () => parseStrictDateInput(todayKey)?.startOf('day') ?? resolveLogicalDate(undefined, resolvedDayStartHour),
    [resolvedDayStartHour, todayKey],
  );
  const effectiveRecurringTemplates = useMemo(
    () => (recurringTemplates ?? tasks).filter(
      (task) => !task.deletedAt && task.dateMode === 'recurring' && Boolean(task.recurringRule),
    ),
    [recurringTemplates, tasks],
  );
  const initialStartDateKey = useMemo(
    () => getInitialGanttStartDate(
      tasks,
      effectiveRecurringTemplates,
      taskOccurrences,
      todayKey,
      resolvedDayStartHour,
      startOfWeek,
      filterRecurringOccurrences,
    ).format('YYYY-MM-DD'),
    [
      effectiveRecurringTemplates,
      filterRecurringOccurrences,
      resolvedDayStartHour,
      startOfWeek,
      taskOccurrences,
      tasks,
      todayKey,
    ],
  );
  const [startDate, setStartDate] = useState(() => parseStrictDateInput(initialStartDateKey) ?? todayDate);
  const visibleDayOffsets = GANTT_VISIBLE_DAY_OFFSETS;
  const cellWidth = 40;
  const headerHeight = 40;
  const baseRowHeight = 48;
  const segmentHeight = 18;
  const segmentGap = 4;
  const rowPaddingY = 12;
  const weekDayLabels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const updateDimensions = () => {
      const nextHeight = container.clientHeight;
      const nextWidth = container.clientWidth;
      setViewportHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      setViewportWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    };

    updateDimensions();

    if (typeof ResizeObserver !== 'function') {
      return;
    }
    const observer = new ResizeObserver(updateDimensions);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (filterFocusKey !== prevFilterFocusKeyRef.current) {
      prevFilterFocusKeyRef.current = filterFocusKey;
      rangeModeRef.current = 'auto';
      setStartDate(parseStrictDateInput(initialStartDateKey) ?? todayDate);
      return;
    }

    if (rangeModeRef.current === 'manual') {
      return;
    }

    if (rangeModeRef.current === 'today') {
      const targetTodayStart = getDefaultGanttStartDate(todayDate);
      if (startDate.format('YYYY-MM-DD') !== targetTodayStart.format('YYYY-MM-DD')) {
        setStartDate(targetTodayStart);
      }
      return;
    }

    if (startDate.format('YYYY-MM-DD') === initialStartDateKey) {
      return;
    }

    setStartDate(parseStrictDateInput(initialStartDateKey) ?? todayDate);
  }, [filterFocusKey, initialStartDateKey, startDate, todayDate]);

  const setUserStartDate = (nextStartDate: dayjs.Dayjs | ((current: dayjs.Dayjs) => dayjs.Dayjs)) => {
    rangeModeRef.current = 'manual';
    setStartDate((current) => (
      typeof nextStartDate === 'function' ? nextStartDate(current) : nextStartDate
    ));
  };

  const allDates = useMemo(() => {
    const dates: dayjs.Dayjs[] = [];
    let cursor = startDate.clone();
    const endDate = startDate.add(visibleDayOffsets, 'day');

    while (cursor.isBefore(endDate, 'day') || cursor.isSame(endDate, 'day')) {
      dates.push(cursor);
      cursor = cursor.add(1, 'day');
    }

    return dates;
  }, [startDate, visibleDayOffsets]);

  const viewEnd = useMemo(() => startDate.add(visibleDayOffsets, 'day'), [startDate, visibleDayOffsets]);

  const rows = useMemo(() => {
    const rawRecurringOccurrences = resolveTasksForDateRange(
      {
        tasks: effectiveRecurringTemplates,
        taskOccurrences,
      },
      {
        startDate: startDate.format('YYYY-MM-DD'),
        endDate: viewEnd.format('YYYY-MM-DD'),
        startOfWeek,
      },
    );
    const recurringOccurrences = filterRecurringOccurrences
      ? filterRecurringOccurrences(rawRecurringOccurrences)
      : rawRecurringOccurrences;

    const recurringByTaskId = recurringOccurrences.reduce<Map<string, Task[]>>((map, occurrenceTask) => {
      const taskId = occurrenceTask.occurrenceMeta?.taskId;
      if (!taskId) return map;

      const current = map.get(taskId) ?? [];
      current.push(occurrenceTask);
      map.set(taskId, current);
      return map;
    }, new Map());

    const buildSegment = (task: Task) => {
      const bounds = getTaskDateBounds(task, todayKey, resolvedDayStartHour);
      if (!bounds) return null;

      const { start: taskStart, end: taskEnd } = bounds;
      if (taskEnd.isBefore(startDate, 'day') || taskStart.isAfter(viewEnd, 'day')) return null;

      const clippedLeft = taskStart.isBefore(startDate, 'day');
      const clippedRight = taskEnd.isAfter(viewEnd, 'day');
      const visibleStart = clippedLeft ? startDate : taskStart;
      const visibleEnd = clippedRight ? viewEnd : taskEnd;
      const startDateKey = startDate.format('YYYY-MM-DD');
      const visibleStartKey = visibleStart.format('YYYY-MM-DD');
      const visibleEndKey = visibleEnd.format('YYYY-MM-DD');
      const startOffset = Math.max(0, diffCalendarDaysUtc(startDateKey, visibleStartKey) ?? 0);
      const durationDays = Math.max(1, (diffCalendarDaysUtc(visibleStartKey, visibleEndKey) ?? 0) + 1);
      const normalizedStartValue = taskStart.format('YYYY-MM-DD');

      return {
        id: task.id,
        task,
        clippedLeft,
        clippedRight,
        startValue: normalizedStartValue,
        startOffset,
        endOffset: startOffset + durationDays - 1,
        barOffset: startOffset * cellWidth + (clippedLeft ? 0 : 4),
        width: Math.max(durationDays * cellWidth - (clippedLeft ? 0 : 4) - (clippedRight ? 0 : 4), 12),
      };
    };

    const buildRowLayout = (segmentTasks: Task[]) => {
      const segments = segmentTasks
        .map(buildSegment)
        .filter((segment): segment is NonNullable<ReturnType<typeof buildSegment>> => Boolean(segment))
        .sort((left, right) => (
          left.startValue.localeCompare(right.startValue)
          || (left.task.startTime ?? '').localeCompare(right.task.startTime ?? '')
          || left.task.id.localeCompare(right.task.id)
        ));

      const laneEndOffsets: number[] = [];
      const layeredSegments = segments.map((segment) => {
        let lane = laneEndOffsets.findIndex((endOffset) => segment.startOffset > endOffset);
        if (lane < 0) {
          lane = laneEndOffsets.length;
          laneEndOffsets.push(segment.endOffset);
        } else {
          laneEndOffsets[lane] = segment.endOffset;
        }

        return { ...segment, lane };
      });

      const laneCount = Math.max(laneEndOffsets.length, 1);
      const blockHeight = laneCount * segmentHeight + Math.max(laneCount - 1, 0) * segmentGap;

      return {
        segments: layeredSegments,
        blockHeight,
        rowHeight: Math.max(baseRowHeight, rowPaddingY * 2 + blockHeight),
      };
    };

    const nonRecurringActiveTasks = tasks.filter((task) => !task.deletedAt && task.dateMode !== 'recurring');
    const rowSourceTasks = [...nonRecurringActiveTasks, ...effectiveRecurringTemplates];

    return rowSourceTasks
      .map((task) => {
        const segmentTasks = task.dateMode === 'recurring'
          ? (recurringByTaskId.get(task.id) ?? [])
          : [task];
        const layout = buildRowLayout(segmentTasks);

        if (layout.segments.length === 0) return null;

        return {
          id: task.id,
          task,
          isRecurring: task.dateMode === 'recurring',
          sortValue: layout.segments[0]?.startValue ?? task.startDate ?? '',
          ...layout,
        };
      })
      .filter((row): row is NonNullable<typeof row> => Boolean(row))
      .sort((left, right) => (
        left.sortValue.localeCompare(right.sortValue)
        || left.task.title.localeCompare(right.task.title)
        || left.task.id.localeCompare(right.task.id)
      ));
  }, [baseRowHeight, cellWidth, effectiveRecurringTemplates, filterRecurringOccurrences, resolvedDayStartHour, rowPaddingY, segmentGap, segmentHeight, startDate, startOfWeek, taskOccurrences, tasks, todayKey, viewEnd]);

  const gridWidth = effectiveLabelColumnWidth + allDates.length * cellWidth;
  const { rowTops, rowsHeight } = useMemo(() => {
    const tops: number[] = [];
    let currentTop = 0;
    for (const row of rows) {
      tops.push(currentTop);
      currentTop += row.rowHeight;
    }
    return { rowTops: tops, rowsHeight: currentTop };
  }, [rows]);
  const contentHeight = headerHeight + Math.max(rowsHeight, 220);

  useEffect(() => {
    if (viewportHeight <= 0) return;
    const maxScrollTop = Math.max(0, headerHeight + rowsHeight - viewportHeight);
    if (scrollTop > maxScrollTop) {
      setScrollTop(maxScrollTop);
      if (scrollContainerRef.current && scrollContainerRef.current.scrollTop > maxScrollTop) {
        scrollContainerRef.current.scrollTop = maxScrollTop;
      }
    }
  }, [headerHeight, rowsHeight, scrollTop, viewportHeight]);

  const virtualWindow = useMemo(() => {
    const total = rows.length;
    if (viewportHeight <= 0 || total <= GANTT_VIRTUAL_ROW_THRESHOLD) {
      return {
        items: rows,
        topPad: 0,
        bottomPad: 0,
      };
    }

    const maxScrollTop = Math.max(0, headerHeight + rowsHeight - viewportHeight);
    const effectiveScrollTop = Math.min(scrollTop, maxScrollTop);
    const visibleTop = Math.max(0, effectiveScrollTop - headerHeight);
    const visibleBottom = Math.max(visibleTop, effectiveScrollTop - headerHeight + viewportHeight);

    let low = 0;
    let high = total - 1;
    let firstVisible = total;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (rowTops[mid] + rows[mid].rowHeight > visibleTop) {
        firstVisible = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }

    let lastVisible = Math.min(total - 1, firstVisible);
    low = Math.min(firstVisible, total - 1);
    high = total - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (rowTops[mid] < visibleBottom) {
        lastVisible = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const startIndex = Math.max(0, firstVisible - GANTT_VIRTUAL_OVERSCAN);
    const endIndex = Math.min(total, lastVisible + 1 + GANTT_VIRTUAL_OVERSCAN);
    const topPad = startIndex < total ? rowTops[startIndex] : rowsHeight;
    const endTop = endIndex < total ? rowTops[endIndex] : rowsHeight;

    return {
      items: rows.slice(startIndex, endIndex),
      topPad,
      bottomPad: Math.max(0, rowsHeight - endTop),
    };
  }, [headerHeight, rowTops, rows, rowsHeight, scrollTop, viewportHeight]);

  const columnWindow = useMemo(() => {
    const total = allDates.length;
    if (viewportWidth <= 0 || total === 0) {
      return {
        dates: allDates,
        leftSpacerWidth: 0,
        rightSpacerWidth: 0,
      };
    }

    const visibleDateWidth = Math.max(0, viewportWidth - effectiveLabelColumnWidth);
    const maxDateScroll = Math.max(0, total * cellWidth - visibleDateWidth);
    const effectiveScrollLeft = Math.min(Math.max(0, scrollLeft), maxDateScroll);
    const firstVisible = Math.floor(effectiveScrollLeft / cellWidth);
    const lastVisible = Math.min(
      total - 1,
      Math.floor((effectiveScrollLeft + visibleDateWidth) / cellWidth),
    );
    const startIndex = Math.max(0, firstVisible - GANTT_COLUMN_OVERSCAN);
    const endIndex = Math.min(total, lastVisible + 1 + GANTT_COLUMN_OVERSCAN);

    return {
      dates: allDates.slice(startIndex, endIndex),
      leftSpacerWidth: startIndex * cellWidth,
      rightSpacerWidth: Math.max(0, (total - endIndex) * cellWidth),
    };
  }, [allDates, cellWidth, effectiveLabelColumnWidth, scrollLeft, viewportWidth]);

  const handleGanttScroll: React.UIEventHandler<HTMLDivElement> = (event) => {
    ganttScrollbar.handleScroll(event);
    const nextScrollTop = event.currentTarget.scrollTop;
    const nextScrollLeft = event.currentTarget.scrollLeft;
    setScrollTop((prev) => (prev === nextScrollTop ? prev : nextScrollTop));
    setScrollLeft((prev) => (prev === nextScrollLeft ? prev : nextScrollLeft));
  };

  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    resizeCleanupRef.current?.();
  }, []);

  const beginLabelResize = (
    startX: number,
    target: HTMLElement,
    pointerId?: number,
  ) => {
    resizeCleanupRef.current?.();

    const startWidth = effectiveLabelColumnWidth;
    setIsResizing(true);

    if (typeof pointerId === 'number') {
      try {
        target.setPointerCapture?.(pointerId);
      } catch {
        // ignore pointer capture failures in unsupported environments
      }
    }

    const isPointerDriven = typeof pointerId === 'number';
    const updateWidth = (clientX: number) => {
      const nextWidth = clampGanttLabelWidth(startWidth + (clientX - startX), viewportWidth);
      setLabelColumnWidth(nextWidth);
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (isPointerDriven && typeof moveEvent.pointerId === 'number' && moveEvent.pointerId !== pointerId) {
        return;
      }
      updateWidth(moveEvent.clientX);
    };
    const onPointerEnd = (endEvent: PointerEvent) => {
      if (isPointerDriven && typeof endEvent.pointerId === 'number' && endEvent.pointerId !== pointerId) {
        return;
      }
      stopResize();
    };
    const onMouseMove = (moveEvent: MouseEvent) => updateWidth(moveEvent.clientX);

    const stopResize = () => {
      target.removeEventListener('lostpointercapture', stopResize);
      if (isPointerDriven) {
        try {
          if (target.hasPointerCapture?.(pointerId)) {
            target.releasePointerCapture?.(pointerId);
          }
        } catch {
          // ignore release failures
        }
      }
      setIsResizing(false);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', stopResize);
      window.removeEventListener('blur', stopResize);
      window.removeEventListener('keydown', onKeyDown);
      if (resizeCleanupRef.current === stopResize) {
        resizeCleanupRef.current = null;
      }
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        stopResize();
      }
    };

    resizeCleanupRef.current = stopResize;
    if (isPointerDriven) {
      target.addEventListener('lostpointercapture', stopResize);
    }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    if (!isPointerDriven) {
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', stopResize);
    }
    window.addEventListener('blur', stopResize);
    window.addEventListener('keydown', onKeyDown);
  };

  const handleLabelPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    beginLabelResize(event.clientX, event.currentTarget, event.pointerId);
  };

  const handleLabelMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (resizeCleanupRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    beginLabelResize(event.clientX, event.currentTarget);
  };

  return (
    <section
      className="task-manager-gantt"
      style={{ '--task-manager-gantt-label-width': `${effectiveLabelColumnWidth}px` } as React.CSSProperties}
    >
      <div className="task-manager-gantt__controls">
        <DSButton
          mode="outlined"
          intent="solid"
          aria-label="前30天"
          onClick={() => setUserStartDate((prev) => prev.subtract(GANTT_BACK_STEP_DAYS, 'day').startOf('day'))}
          icon="arrow-left"
        >
          前30天
        </DSButton>
        <DSButton
          mode="outlined"
          intent="solid"
          aria-label="今天"
          onClick={() => {
            rangeModeRef.current = 'today';
            setStartDate(getDefaultGanttStartDate(todayDate));
          }}
        >
          今天
        </DSButton>
        <DSButton
          mode="outlined"
          intent="solid"
          aria-label="后10天"
          onClick={() => setUserStartDate((prev) => prev.add(GANTT_FORWARD_STEP_DAYS, 'day').startOf('day'))}
          icon="arrow-right"
        >
          后10天
        </DSButton>
        <span className="task-manager-gantt__range-label">{formatDateRange(startDate, viewEnd, settings || undefined)}</span>
      </div>
      <div
        ref={scrollContainerRef}
        data-testid="task-manager-gantt-scroll-container"
        className={`task-manager-gantt__scroll ${ganttScrollbar.scrollbarClassName}`}
        onScroll={handleGanttScroll}
      >
        <div
          data-testid="task-gantt-content"
          className="task-manager-gantt__content"
          data-range-start={startDate.format('YYYY-MM-DD')}
          data-range-end={viewEnd.format('YYYY-MM-DD')}
          data-visible-day-count={allDates.length}
          style={{
            width: gridWidth,
            minHeight: Math.max(contentHeight, viewportHeight),
            height: rowsHeight > 220 && contentHeight >= viewportHeight ? contentHeight : '100%',
          }}
        >
          <div
            data-testid="task-gantt-grid-background"
            className="task-manager-gantt__grid-bg"
            style={{ top: headerHeight }}
          >
            <div
              className="task-manager-gantt__label-bg task-manager-gantt__material"
              style={{ width: effectiveLabelColumnWidth }}
            />
            {columnWindow.leftSpacerWidth > 0 ? (
              <div
                aria-hidden="true"
                data-testid="task-gantt-grid-left-spacer"
                style={{ width: columnWindow.leftSpacerWidth, flexShrink: 0 }}
              />
            ) : null}
            {columnWindow.dates.map((date) => {
              const isWeekend = date.day() === 0 || date.day() === 6;
              const isFirstDay = date.date() === 1;
              const isToday = date.isSame(todayDate, 'day');
              return (
                <div
                  key={date.format('YYYY-MM-DD')}
                  className={[
                    'task-manager-gantt__grid-day',
                    isWeekend ? 'task-manager-gantt__grid-day--weekend' : '',
                    isToday ? 'task-manager-gantt__grid-day--today' : '',
                    isFirstDay ? 'task-manager-gantt__grid-day--month-start' : '',
                  ].filter(Boolean).join(' ')}
                  style={{ width: cellWidth }}
                />
              );
            })}
            {columnWindow.rightSpacerWidth > 0 ? (
              <div
                aria-hidden="true"
                data-testid="task-gantt-grid-right-spacer"
                style={{ width: columnWindow.rightSpacerWidth, flexShrink: 0 }}
              />
            ) : null}
          </div>
          <div className="task-manager-gantt__header" style={{ height: headerHeight }}>
            <div
              data-testid="task-gantt-header-label"
              className={`task-manager-gantt__header-label task-manager-gantt__material${isResizing ? ' task-manager-gantt__header-label--resizing' : ''}`}
              style={{ width: effectiveLabelColumnWidth }}
            >
              任务
              <div
                data-testid="task-gantt-label-resize-handle"
                role="separator"
                aria-label="调整任务列宽"
                aria-orientation="vertical"
                title="拖动调整列宽，双击恢复默认"
                className="task-manager-gantt__resize-handle"
                onPointerDown={handleLabelPointerDown}
                onMouseDown={handleLabelMouseDown}
                onDoubleClick={() => setLabelColumnWidth(DEFAULT_GANTT_LABEL_COLUMN_WIDTH)}
              />
            </div>
            {columnWindow.leftSpacerWidth > 0 ? (
              <div
                aria-hidden="true"
                data-testid="task-gantt-header-left-spacer"
                style={{ width: columnWindow.leftSpacerWidth, flexShrink: 0 }}
              />
            ) : null}
            {columnWindow.dates.map((date) => {
              const isWeekend = date.day() === 0 || date.day() === 6;
              const isFirstDay = date.date() === 1;
              const isToday = date.isSame(todayDate, 'day');
              return (
                <div
                  key={date.format('YYYY-MM-DD')}
                  title={date.format('YYYY-MM-DD')}
                  className={[
                    'task-manager-gantt__header-day',
                    'task-manager-gantt__material',
                    isWeekend ? 'task-manager-gantt__header-day--weekend' : '',
                    isToday ? 'task-manager-gantt__header-day--today' : '',
                    isFirstDay ? 'task-manager-gantt__header-day--month-start' : '',
                  ].filter(Boolean).join(' ')}
                  style={{ width: cellWidth }}
                >
                  <strong>{isFirstDay ? `${date.month() + 1}月` : date.format('DD')}</strong>
                  <span>{isFirstDay ? '1日' : weekDayLabels[date.day()]}</span>
                </div>
              );
            })}
            {columnWindow.rightSpacerWidth > 0 ? (
              <div
                aria-hidden="true"
                data-testid="task-gantt-header-right-spacer"
                style={{ width: columnWindow.rightSpacerWidth, flexShrink: 0 }}
              />
            ) : null}
          </div>
          <div
            className="task-manager-gantt__rows"
            style={
              virtualWindow.topPad > 0 || virtualWindow.bottomPad > 0
                ? { paddingTop: virtualWindow.topPad, paddingBottom: virtualWindow.bottomPad }
                : undefined
            }
          >
            {virtualWindow.items.map((row) => {
              const segmentTopBase = (row.rowHeight - row.blockHeight) / 2;
              const rowCompleted = isProjectTask(row.task)
                ? getProjectStatus(row.task, todayKey, resolvedDayStartHour) === 'completed'
                : row.task.status === 'completed';
              const isRowSelected = Boolean(
                selectedTaskId
                && (row.task.id === selectedTaskId || row.segments.some((seg) => seg.task.id === selectedTaskId)),
              );

              return (
                <div
                  key={row.id}
                  aria-current={isRowSelected ? 'true' : undefined}
                  className={[
                    'task-manager-gantt__row',
                    rowCompleted ? 'task-manager-gantt__row--completed' : '',
                    isRowSelected ? 'tm-selected-row task-manager-gantt__row--selected' : '',
                  ].filter(Boolean).join(' ')}
                  style={{ height: row.rowHeight }}
                >
                  <div
                    data-testid={`task-gantt-row-label-${row.task.id}`}
                    className="task-manager-gantt__row-label task-manager-gantt__material"
                    style={{ width: effectiveLabelColumnWidth }}
                  >
                    <div className="task-manager-gantt__row-copy">
                      <span
                        className="task-manager-gantt__row-color-bar"
                        style={{ backgroundColor: row.task.color || 'var(--lm-paper-accent)' }}
                      />
                      {row.isRecurring ? <DSTag color="blue">重复</DSTag> : null}
                      <button type="button" onClick={() => onView(row.task)} title={row.task.title}>
                        {row.task.title}
                      </button>
                    </div>
                    <div className="task-manager-gantt__row-actions">
                      {!row.isRecurring ? (
                        <DSGhostButton
                          size="sm"
                          iconOnly
                          icon="check-circle"
                          className={rowCompleted ? 'task-manager-action-completed' : undefined}
                          aria-pressed={rowCompleted}
                          title={rowCompleted ? '标记为未完成' : '标记为完成'}
                          aria-label={rowCompleted ? '标记为未完成' : '标记为完成'}
                          onClick={(event) => {
                            event.stopPropagation();
                            const nextStatus = rowCompleted ? 'todo' : 'completed';
                            onTaskUpdate?.({ ...row.task, status: nextStatus });
                          }}
                        />
                      ) : null}
                      {onDelete ? (
                        <Popconfirm
                          title={row.isRecurring ? '确定删除整条重复任务规则吗？' : '确定删除此任务吗？'}
                          description={
                            row.isRecurring
                              ? '将移入回收站并隐藏全部未来重复日程；若仅跳过某一天，请点击右侧对应日期条操作。'
                              : undefined
                          }
                          onConfirm={(event) => {
                            event?.stopPropagation();
                            return onDelete(row.task);
                          }}
                          onCancel={(event) => event?.stopPropagation()}
                          okText={row.isRecurring ? '删除规则' : '删除'}
                          cancelText="取消"
                          okButtonProps={{ danger: true }}
                          classNames={{ root: `${paperFloatingPanelClassNames.popconfirm} task-manager-paper-popconfirm` }}
                        >
                          <DSGhostButton
                            size="sm"
                            iconOnly
                            icon="trash"
                            intent="danger"
                            title={row.isRecurring ? '删除重复规则' : '删除'}
                            aria-label={row.isRecurring ? '删除重复规则' : '删除'}
                          />
                        </Popconfirm>
                      ) : null}
                    </div>
                  </div>
                  {row.segments.map((segment) => {
                    const segmentCompleted = isProjectTask(segment.task)
                      ? getProjectStatus(segment.task, todayKey, resolvedDayStartHour) === 'completed'
                      : segment.task.status === 'completed';
                    const barAccent = segmentCompleted
                      ? 'var(--lm-ds-success-base)'
                      : (segment.task.color || row.task.color || 'var(--lm-paper-accent)');

                    return (
                      <button
                        key={`${segment.id}-${segment.startValue}`}
                        type="button"
                        data-testid={`task-gantt-segment-${row.task.id}`}
                        className={[
                          'task-manager-gantt__segment',
                          segment.width <= 40 ? 'task-manager-gantt__segment--compact' : '',
                          segmentCompleted ? 'task-manager-gantt__segment--completed' : '',
                          segment.clippedLeft ? 'task-manager-gantt__segment--clipped-left' : '',
                          segment.clippedRight ? 'task-manager-gantt__segment--clipped-right' : '',
                        ].filter(Boolean).join(' ')}
                        style={{
                          left: `calc(var(--task-manager-gantt-label-width) + ${segment.barOffset}px)`,
                          top: segmentTopBase + segment.lane * (segmentHeight + segmentGap),
                          width: segment.width,
                          height: segmentHeight,
                          '--gantt-bar-accent': barAccent,
                        } as React.CSSProperties}
                        onClick={() => onView(segment.task)}
                        title={segment.task.title}
                      >
                        {segment.task.title}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
        {rows.length === 0 ? (
          <TaskManagerEmptyState
            view="gantt"
            density="compact"
            className="task-manager-gantt__empty-overlay"
            onAddTask={onAddTask}
          />
        ) : null}
      </div>
    </section>
  );
};

export default TaskManagerGanttView;
