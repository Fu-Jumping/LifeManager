// electron/db.ts
import { app, ipcMain } from 'electron';
import { JSONFilePreset } from 'lowdb/node';
import type { Low } from 'lowdb';
import path from 'path';
import { migrateTasksToProjectModel, syncProjectTasks } from '../src/services/projectMigration';

// Define types here locally to avoid importing from src which might cause issues in electron build
type TaskStatus = 'todo' | 'blocked' | 'in_review' | 'completed';
type TaskScene = 'study' | 'internship' | 'life' | 'club' | 'self_growth' | 'finance';
type TaskQuadrant = 'q1' | 'q2' | 'q3' | 'q4' | 'someday';
type ProjectKind = 'stage' | 'continuous';
type ProjectStatus = 'not_started' | 'in_progress' | 'paused' | 'completed';
type ProjectManualStatus = 'not_started' | 'paused';

interface Task {
  id: string;
  title: string;
  description?: string;
  
  status: TaskStatus;
  scene?: TaskScene;
  quadrant?: TaskQuadrant;
  
  // 规划日期：
  // - 有值且为今天 -> 今日行动
  // - 有值且为明天 -> 明日预设
  // - 无值 -> 任务池
  planDate?: string;
  
  // 标记是否为每日精选/重要任务
  isDailyPlan: boolean;
  
  // 时间管理
  estimatedTime?: number;       // 预估时间 (分钟)
  timeSpent: number;            // 已投入时间 (自动累计，毫秒或分钟)

  startTime?: string;           // 计划开始时间 HH:mm
  endTime?: string;             // 计划结束时间 HH:mm
  
  // New Date Fields
  dateMode?: 'single' | 'range' | 'recurring' | 'progress';
  startDate?: string;
  endDate?: string;
  recurringRule?: {
    frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
    interval: number;
    byDay?: number[];
    until?: string;
  };
  progressConfig?: {
    type: 'time' | 'count';
    total: number;
    unit: string;
    currentCount?: number;
    logs?: {
      date: string;
      value: number;
      absoluteValue: number;
      timestamp: number;
    }[];
  };
  projectMeta?: {
    kind: ProjectKind;
    status: ProjectStatus;
    manualStatus?: ProjectManualStatus | null;
    completedAt?: string;
    reopenedAt?: string;
    completionSource?: 'auto' | 'manual';
  };
  parentTaskId?: string;
  
  createdAt: string;
  updatedAt: string;
}

interface Habit {
  id: string;
  title: string;
  type: 'boolean' | 'count' | 'time';
  goal: number;
  unit: string;
  frequency: {
    type: 'daily' | 'weekly' | 'monthly' | 'custom';
    days?: number[];
    interval?: number;
  };
  timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'any';
  icon?: string;
  color?: string;
  archived: boolean;
  createdAt: string;
}

interface HabitRecord {
  id: string;
  habitId: string;
  date: string;
  value: number;
  completed: boolean;
  note?: string;
}

interface FocusLog {
  id: string;
  taskId?: string;              // 核心关联：指向具体的 Task ID
  date: string;
  startTime: string;
  endTime: string;
  duration: number;
  
  // 兼容性保留，用于非任务类的临时专注
  tag: string;
  content?: string;
}

interface Countdown {
  id: string;
  title: string;
  targetDate: string; // YYYY-MM-DD HH:mm:ss
  category: string;
  color?: string;
  createdAt: string;
}

interface DailyJournal {
  date: string;
  lifeLog: string;
  tomorrowPlan: string;
  showInLibrary?: boolean;
}

// Course Related Types
interface CourseSchedule {
  id: string;
  dayOfWeek: number;   // 1-7 (Mon-Sun)
  startTime: string;   // HH:mm
  endTime: string;     // HH:mm
  location?: string;   // Classroom
  
  weekType: 'all' | 'odd' | 'even'; // Every week | Odd weeks | Even weeks
  startWeek: number;   // e.g. 1
  endWeek: number;     // e.g. 16
}

interface Course {
  id: string;
  name: string;
  teacher?: string;
  color: string;
  defaultLocation?: string;
  
  schedule: CourseSchedule[];
  
  semesterId: string;
  createdAt: string;
}

interface CourseException {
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

interface Semester {
  id: string;
  name: string;         // e.g. "2025-2026 First Semester"
  startDate: string;    // YYYY-MM-DD
  totalWeeks: number;   // e.g. 20
  isCurrent: boolean;
}

interface WeeklyReview {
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

type ProgressUnitType = 'count' | 'minute' | 'day';

interface ProgressRecord {
  id: string;
  taskId: string;
  date: string;
  unitType: ProgressUnitType;
  delta: number;
  note?: string;
  source?: string;
  revisedFromId?: string;
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string;
}

interface DBData {
  tasks: Task[];
  habits: Habit[];
  habitRecords: HabitRecord[];
  focusLogs: FocusLog[];
  progressRecords: ProgressRecord[];
  countdowns: Countdown[];
  journals: { [date: string]: DailyJournal };
  
  // New Collections
  courses: Course[];
  courseExceptions: CourseException[];
  semesters: Semester[];
  weeklyReviews: WeeklyReview[];
}

const defaultData: DBData = {
  tasks: [],
  habits: [
    { 
      id: '1', 
      title: '早起', 
      type: 'boolean', 
      goal: 1, 
      unit: '次', 
      frequency: { type: 'daily' }, 
      timeOfDay: 'morning',
      icon: 'Sun', 
      color: '#f59e0b',
      archived: false,
      createdAt: new Date().toISOString()
    },
    { 
      id: '2', 
      title: '运动', 
      type: 'time', 
      goal: 30, 
      unit: '分钟', 
      frequency: { type: 'weekly', days: [1, 3, 5] }, 
      timeOfDay: 'evening',
      icon: 'Run', 
      color: '#10b981',
      archived: false,
      createdAt: new Date().toISOString()
    },
    { 
      id: '3', 
      title: '阅读', 
      type: 'time', 
      goal: 30, 
      unit: '分钟', 
      frequency: { type: 'daily' }, 
      timeOfDay: 'any',
      icon: 'Book', 
      color: '#3b82f6',
      archived: false,
      createdAt: new Date().toISOString()
    },
  ],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
};

let db: Low<DBData>;

export const getMainDB = (): Low<DBData> => {
  if (!db) {
    throw new Error('Database has not been initialized');
  }
  return db;
};

export const setupDB = async () => {
  const userDataPath = app.getPath('userData');
  const dbPath = path.join(userDataPath, 'db.json');
  console.log('Database path:', dbPath);

  db = await JSONFilePreset<DBData>(dbPath, defaultData);
  
  // Ensure new fields exist
  if (!db.data.countdowns) {
      db.data.countdowns = [];
      await db.write();
  }
  
  let needsMigration = false;
  if (!db.data.courses) {
      db.data.courses = [];
      needsMigration = true;
  }
  if (!db.data.courseExceptions) {
      db.data.courseExceptions = [];
      needsMigration = true;
  }
  if (!db.data.semesters) {
      db.data.semesters = [];
      needsMigration = true;
  }
  if (!db.data.weeklyReviews) {
      db.data.weeklyReviews = [];
      needsMigration = true;
  }
  if (!db.data.progressRecords) {
      db.data.progressRecords = [];
      needsMigration = true;
  }
  
  if (needsMigration) {
      await db.write();
      console.log('[DB Migration] Initialized new collections for Weekly Calendar.');
  }
  
  // Migration: Migrate tasks to new date structure
  if (db.data.tasks) {
      let hasMigration = false;
      const migratedTasks = db.data.tasks.map(task => {
          const updated = { ...task };
          
          if (!updated.dateMode) {
              updated.dateMode = 'single';
              hasMigration = true;
          }
          
          if (updated.planDate && !updated.startDate) {
              updated.startDate = updated.planDate;
              hasMigration = true;
          }

          // Migrate Status if needed (should be fine as string union is compatible if only using todo/completed)
          
          // Set default quadrant if missing
          if (!updated.quadrant) {
              updated.quadrant = 'q2'; // Default to Important Not Urgent
              hasMigration = true;
          }
          
          return updated;
      });
      
      if (hasMigration) {
          db.data.tasks = migratedTasks;
          await db.write();
          console.log('[DB Migration] Migrated tasks to new date structure and attributes.');
      }

      const migratedProjects = migrateTasksToProjectModel(db.data.tasks as any);
      if (migratedProjects.changed) {
          db.data.tasks = migratedProjects.tasks as any;
          await db.write();
          console.log('[DB Migration] Migrated legacy progress tasks to project model.');
      }

      const syncedProjects = syncProjectTasks(db.data.tasks as any);
      if (syncedProjects.changed) {
          db.data.tasks = syncedProjects.tasks as any;
          await db.write();
          console.log('[DB Migration] Synced project task status.');
      }
  }

  // Setup IPC handlers
  ipcMain.handle('db:read', () => {
    return db.data;
  });

  ipcMain.handle('db:write', async (_, data: Partial<DBData>) => {
    db.data = { ...db.data, ...data };
    await db.write();
    return db.data;
  });

  ipcMain.handle('db:update', async (_, key: keyof DBData, value: any) => {
    console.log(`[DB Update] Key: ${key}, Incoming value length: ${Array.isArray(value) ? value.length : 'N/A'}`);

    // Direct assignment instead of spread to ensure reference is updated correctly by lowdb
    (db.data as any)[key] = value;

    console.log(`[DB Update] Data in memory BEFORE write. Tasks count: ${db.data.tasks?.length}`);

    await db.write();

    console.log(`[DB Update] Data in memory AFTER write. Tasks count: ${db.data.tasks?.length}`);

    // Return a deep copy to avoid any reference issues
    return JSON.parse(JSON.stringify(db.data));
  });

  ipcMain.handle('db:clear-all', async (_event, opts?: { keepSettings?: boolean }) => {
    const keepSettings = opts?.keepSettings !== false;
    const current = db.data as any;
    const settings = keepSettings ? current.settings : undefined;

    db.data = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      ...(keepSettings ? { settings } : {}),
    } as any;

    await db.write();
    return JSON.parse(JSON.stringify(db.data));
  });

  // Specific handlers for granular updates can be added here
};
