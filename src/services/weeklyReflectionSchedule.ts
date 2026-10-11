import dayjs from 'dayjs';
import type { ReflectionLetter, ReflectionScheduleWeekday } from '../types';

/**
 * 周复盘定时提醒（本地低频）：
 * - 仅周五/周六/周日/周一可选中（用户拍板记录：原话「3天内」实列四天，按四天实现）；
 * - 每周最多一次：到点提示后写 lastPromptedDate，同一天不重复；当周窗口已有复盘信则不再触发；
 * - 只做应用内轻提示，不做系统通知、不后台监录。
 */

export const REFLECTION_SCHEDULE_WEEKDAY_OPTIONS: {
  value: ReflectionScheduleWeekday;
  label: string;
}[] = [
  { value: 'friday', label: '周五' },
  { value: 'saturday', label: '周六' },
  { value: 'sunday', label: '周日' },
  { value: 'monday', label: '周一' },
];

const WEEKDAY_TO_DAY_OF_WEEK: Record<ReflectionScheduleWeekday, number> = {
  sunday: 0,
  monday: 1,
  friday: 5,
  saturday: 6,
};

export const weekdayToDayOfWeek = (weekday: ReflectionScheduleWeekday): number =>
  WEEKDAY_TO_DAY_OF_WEEK[weekday];

export const REFLECTION_SCHEDULE_DEFAULT: {
  enabled: boolean;
  weekday: ReflectionScheduleWeekday;
  lastPromptedDate: string | null;
} = {
  enabled: false,
  weekday: 'sunday',
  lastPromptedDate: null,
};

export interface WeeklyReflectionScheduleInput {
  enabled: boolean;
  weekday: ReflectionScheduleWeekday;
  lastPromptedDate?: string | null;
}

export const isWeeklyReflectionDue = (
  schedule: WeeklyReflectionScheduleInput | undefined | null,
  today: string,
  letters: ReflectionLetter[] | undefined,
): boolean => {
  if (!schedule?.enabled) {
    return false;
  }

  const todayDay = dayjs(today).day();
  if (weekdayToDayOfWeek(schedule.weekday) !== todayDay) {
    return false;
  }

  if (schedule.lastPromptedDate && schedule.lastPromptedDate >= today) {
    return false;
  }

  // 当周（滚动窗口含今天）已有复盘信则不再提示：每周最多一次。
  const coveringLetter = (letters ?? []).some(
    (letter) => !letter.deletedAt && letter.weekStart <= today && today <= letter.weekEnd,
  );
  return !coveringLetter;
};

export const markWeeklyReflectionPrompted = (
  schedule: WeeklyReflectionScheduleInput | undefined | null,
  today: string,
): WeeklyReflectionScheduleInput => ({
  enabled: schedule?.enabled ?? false,
  weekday: schedule?.weekday ?? REFLECTION_SCHEDULE_DEFAULT.weekday,
  lastPromptedDate: today,
});
