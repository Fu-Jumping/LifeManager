import type { Task } from '../types';
import { isValidCalendarDate } from '../utils/logicalDate';

export type TaskDateAnchorMode = 'single' | 'range' | 'progress' | 'recurring' | 'none';

export interface ResolvedTaskDateBounds {
  mode: TaskDateAnchorMode;
  singleDate?: string;
  startDate?: string;
  endDate?: string;
}

const pickValidDate = (value?: string | null): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return isValidCalendarDate(trimmed) ? trimmed : undefined;
};

const sortDatePair = (first: string, second: string): [string, string] => (
  first <= second ? [first, second] : [second, first]
);

/**
 * 任务日期锚点单一真源（甘特、日历、筛选、周期摘要与统计页共用）：
 * - dateMode === 'single' 时严格忽略残留 endDate，仅取 startDate || planDate || endDate 作为单日锚点；
 * - range 或未指定 dateMode 但同时具备有效双端时按 [min, max] 排序返回。
 */
export const resolveTaskDateBounds = (
  task: Pick<Task, 'dateMode' | 'planDate' | 'startDate' | 'endDate' | 'recurringRule'>,
): ResolvedTaskDateBounds => {
  const plan = pickValidDate(task.planDate);
  const start = pickValidDate(task.startDate);
  const end = pickValidDate(task.endDate);

  if (task.dateMode === 'single') {
    const anchor = start ?? plan ?? end;
    if (!anchor) {
      return { mode: 'none' };
    }
    return {
      mode: 'single',
      singleDate: anchor,
      startDate: anchor,
    };
  }

  if (task.dateMode === 'recurring') {
    const anchor = start ?? plan;
    const until = pickValidDate(task.recurringRule?.until);
    return {
      mode: 'recurring',
      ...(anchor ? { startDate: anchor } : {}),
      ...(until ? { endDate: until } : {}),
    };
  }

  if (task.dateMode === 'progress') {
    if (start && end) {
      const [minDate, maxDate] = sortDatePair(start, end);
      return {
        mode: 'progress',
        startDate: minDate,
        endDate: maxDate,
      };
    }
    const anchor = start ?? plan;
    if (!anchor && !end) {
      return { mode: 'progress' };
    }
    return {
      mode: 'progress',
      ...(anchor ? { startDate: anchor } : {}),
      ...(end ? { endDate: end } : {}),
    };
  }

  if (task.dateMode === 'range') {
    const primaryStart = start ?? plan;
    if (primaryStart && end) {
      const [minDate, maxDate] = sortDatePair(primaryStart, end);
      return {
        mode: 'range',
        startDate: minDate,
        endDate: maxDate,
      };
    }
    const only = primaryStart ?? end;
    if (!only) {
      return { mode: 'none' };
    }
    return {
      mode: 'range',
      startDate: only,
      endDate: only,
    };
  }

  if (start && end) {
    if (start === end) {
      return {
        mode: 'single',
        singleDate: start,
        startDate: start,
      };
    }
    const [minDate, maxDate] = sortDatePair(start, end);
    return {
      mode: 'range',
      startDate: minDate,
      endDate: maxDate,
    };
  }

  if (plan && end && plan !== end) {
    const [minDate, maxDate] = sortDatePair(plan, end);
    return {
      mode: 'range',
      startDate: minDate,
      endDate: maxDate,
    };
  }

  const only = start ?? plan ?? end;
  if (!only) {
    return { mode: 'none' };
  }
  return {
    mode: 'single',
    singleDate: only,
    startDate: only,
  };
};
