// src/types/index.ts

import type { TaskScene, TaskQuadrant, TaskStatus } from '../utils/constants';

export type { TaskScene, TaskQuadrant, TaskStatus };
export type TaskType = 'study' | 'life' | 'habit';
export type DateMode = 'single' | 'range' | 'recurring' | 'progress';
export type ProjectKind = 'stage' | 'continuous';
export type ProjectStatus = 'not_started' | 'in_progress' | 'paused' | 'completed';
export type ProjectManualStatus = Exclude<ProjectStatus, 'in_progress' | 'completed'>;

export type ProgressUnitType = 'count' | 'minute' | 'day';

export interface ProjectMeta {
  kind: ProjectKind;
  status: ProjectStatus;
  manualStatus?: ProjectManualStatus | null;
  completedAt?: string;
  reopenedAt?: string;
  completionSource?: 'auto' | 'manual';
}

export interface ProgressRecord {
  id: string;
  taskId: string;
  date: string; // YYYY-MM-DD
  unitType: ProgressUnitType;
  delta: number;
  note?: string;
  source?: 'manual' | 'detail' | 'daily' | 'manager' | 'focus' | 'import';
  revisedFromId?: string;
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string;
}

export interface Task {
  id: string;
  title: string;
  description?: string; // Markdown supported
  
  status: TaskStatus;
  scene?: TaskScene;
  quadrant?: TaskQuadrant;
  
  // 规划日期 (Deprecated: Use startDate instead for new logic, but kept for compatibility)
  // - 有值且为今天 -> 今日行动
  // - 有值且为明天 -> 明日预设
  // - 无值 -> 任务池
  planDate?: string;
  
  planDate?: string;

  // New Date Fields
  dateMode?: DateMode; // Default 'single'
  startDate?: string; // YYYY-MM-DD (Replaces planDate concept)
  endDate?: string;   // YYYY-MM-DD (For range mode)
  projectMeta?: ProjectMeta;
  
  recurringRule?: {
    frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
    interval: number; // e.g. Every 2 weeks
    byDay?: number[]; // e.g. [1, 3, 5] (Mon, Wed, Fri)
    until?: string;   // End date
  };

  progressConfig?: {
    type: 'time' | 'count';
    total: number;       // 目标总量 (时长为分钟，次数为数量)
    unit: string;        // 单位 (时长型固定为'分钟'，次数型自定义)
    currentCount?: number; // 次数型专用当前值 (时长型直接使用 task.timeSpent)
    logs?: {
      date: string;     // YYYY-MM-DD
      value: number;    // Change value (+1, +5, etc.) or absolute? Let's store change for "contribution"
      absoluteValue: number; // The value after change
      timestamp: number;
    }[];
  };
  
  parentTaskId?: string; // For generated instances of recurring tasks

  // 标记是否为每日精选/重要任务
  isDailyPlan: boolean;
  
  // 时间管理
  estimatedTime?: number;       // 预估时间 (分钟)
  timeSpent: number;            // 已投入时间 (自动累计，毫秒或分钟)
  
  startTime?: string;           // 计划开始时间 HH:mm
  endTime?: string;             // 计划结束时间 HH:mm
  
  createdAt: string;
  updatedAt: string;
  
  // Visuals
  color?: string; // Hex color code
  
  // Deletion
  deletedAt?: string; // ISO string if soft deleted
  
  // Archiving
  archived?: boolean;
}

export type HabitType = 'boolean' | 'count' | 'time';
export type HabitFrequency = 'daily' | 'weekly' | 'monthly' | 'custom';

export interface Habit {
  id: string;
  title: string;
  type: HabitType;
  goal: number;
  unit: string;
  
  frequency: {
    type: HabitFrequency;
    days?: number[]; // 1-7 for weekly, 1-31 for monthly
    interval?: number; // Every X days
  };
  
  timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'any';
  icon?: string;
  color?: string;
  archived: boolean;
  createdAt: string;
}

export interface HabitRecord {
  id: string;
  habitId: string;
  date: string; // YYYY-MM-DD
  value: number;
  completed: boolean;
  note?: string;
}

export interface FocusLog {
  id: string;
  taskId?: string;              // 核心关联：指向具体的 Task ID
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  duration: number; // minutes
  
  // 兼容性保留，用于非任务类的临时专注
  tag: string;
  content?: string; // Markdown supported
  
  isConcurrent?: boolean; // Allow time overlap
}

export interface Countdown {
  id: string;
  title: string;
  targetDate: string; // YYYY-MM-DD HH:mm:ss
  category: string;
  color?: string;
  createdAt: string;
}

export interface DailyJournal {
  date: string; // YYYY-MM-DD
  lifeLog: string; // HTML/Markdown
  tomorrowPlan: string;
}

export interface DailyStat {
  date: string; // YYYY-MM-DD
  focusDuration: number; // minutes
}

// Course Related Types
export interface CourseSchedule {
  id: string;
  dayOfWeek: number;   // 1-7 (Mon-Sun)
  startTime: string;   // HH:mm
  endTime: string;     // HH:mm
  location?: string;   // Classroom
  
  weekType: 'all' | 'odd' | 'even'; // Every week | Odd weeks | Even weeks
  startWeek: number;   // e.g. 1
  endWeek: number;     // e.g. 16
}

export interface Course {
  id: string;
  name: string;
  teacher?: string;
  color: string;
  defaultLocation?: string;
  
  schedule: CourseSchedule[];
  
  semesterId: string;
  createdAt: string;
}

export interface CourseException {
  id: string;
  courseId: string;
  originalDate: string; // YYYY-MM-DD
  
  type: 'cancel' | 'modify' | 'note';
  
  // For 'modify'
  newStartTime?: string;
  newEndTime?: string;
  newLocation?: string;
  reason?: string;
  
  // For 'note'
  note?: string;
}

export interface Semester {
  id: string;
  name: string;         // e.g. "2025-2026 First Semester"
  startDate: string;    // YYYY-MM-DD
  totalWeeks: number;   // e.g. 20
  isCurrent: boolean;
}

export interface WeeklyReview {
  id: string;
  startDate: string; // YYYY-MM-DD (Monday)
  endDate: string;   // YYYY-MM-DD (Sunday)
  content: string;   // Markdown content
  nextWeekPlan?: string;
  statsSnapshot?: {
    totalFocusMinutes: number;
    completedTasks: number;
    completionRate: number;
  };
  createdAt: string;
  updatedAt: string;
}

export type SleepQuality = 1 | 2 | 3 | 4 | 5;

export interface SleepRecord {
  id: string;
  date: string;       // YYYY-MM-DD (The "morning of" date)
  bedTime: string;    // HH:mm (e.g., 23:30)
  wakeTime: string;   // HH:mm (e.g., 07:00)
  duration: number;   // minutes
  quality: SleepQuality; 
  tags: string[];     // e.g., 'caffeine', 'late_screen'
  memo?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DBData {
  tasks: Task[];
  habits: Habit[];
  habitRecords: HabitRecord[]; // Changed from habitLogs map
  focusLogs: FocusLog[];
  progressRecords?: ProgressRecord[];
  countdowns: Countdown[];
  journals: { [date: string]: DailyJournal };
  dailyStats?: DailyStat[];
  
  // New Collections
  courses: Course[];
  courseExceptions: CourseException[];
  semesters: Semester[];
  weeklyReviews: WeeklyReview[];
  sleepRecords: SleepRecord[];
  
  // Diet Records
  dietRecords: DietRecord[];
  waterRecords: DailyWater[];
  
  settings?: AppSettings;
}

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type FoodSource = 'canteen' | 'takeout' | 'homemade' | 'restaurant' | 'fruit' | 'snack' | 'drink' | 'other' | 'healthy' | 'unhealthy' | 'high-protein' | 'low-carb' | 'vegan' | 'spicy' | 'sweet' | 'salty' | 'greasy' | 'light';
export type DietFeeling = 'hungry' | 'perfect' | 'full' | 'stuffed' | 'greasy' | 'light';

export interface DietRecord {
  id: string;
  date: string;       // YYYY-MM-DD
  time: string;       // HH:mm
  type: MealType;
  
  name: string;
  image?: string;     // lifemanager-file://...
  icon?: string;      // react-icons identifier (Deprecated: use icons instead)
  icons?: string[];   // Multiple icons support
  tags: FoodSource[];
  
  feeling?: DietFeeling;
  cost?: number;
  healthScore?: 1 | 2 | 3 | 4 | 5;
  
  createdAt: string;
  updatedAt: string;
}

export interface DailyWater {
  date: string;       // YYYY-MM-DD
  amount: number;     // ml
  goal: number;       // ml (default 2000)
  intakes: { time: string; amount: number }[];
}

export interface AppSettings {
  general: {
    username: string;
    avatar?: string;
    theme: 'emerald' | 'soil' | 'sunrise' | 'sunset' | 'auto' | 'light' | 'dark' | 'system'; // Expanded
    signature?: string;
    exportPath?: string; // Default export path for images
    greetings?: {
      morning?: string;
      afternoon?: string;
      evening?: string;
    };
  };
  schedule: {
    startHour: number;
    endHour: number;
    startOfWeek: 1 | 0; // 1=Mon, 0=Sun
    dayStartHour: number; // 0-23, default 0. The hour when "today" effectively starts for DailySummary.
    timeFormat: '12h' | '24h';
    dateFormat: 'YYYY-MM-DD' | 'YYYY年MM月DD日' | 'MM/DD/YYYY' | 'DD.MM.YYYY';
    dateSeparator: '-' | '/' | '.'; // New separator option
  };
  focus: {
    defaultDuration: number; // minutes
    allowManualEntry: boolean;
    sounds: {
      enabled?: boolean;
      volume: number; // 0-100
    };
  };
  notifications: {
    dailySummary: {
      enabled: boolean;
      time: string; // HH:mm
    };
    focusReminder: {
      enabled: boolean;
      interval: number; // minutes
    };
  };
  interface: {
    showSplashScreen: boolean;
    buttonSfxEnabled?: boolean;
  };
  diet: {
    dailyWaterGoal: number;
  };
}
