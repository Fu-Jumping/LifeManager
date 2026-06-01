import type {
  Course,
  DBData,
  DailyWater,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  Semester,
  SleepRecord,
  Task,
} from '../types';
import type { DailySummaryExportPropsForTest } from '../components/DailySummaryExport';

export const FIGMA_GREENHOUSE_DATE = '2026-05-10';
export const FIGMA_GREENHOUSE_WEEK_START = '2026-05-04';

const now = '2026-05-10T08:00:00.000Z';

const createDailyTask = (overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => ({
  status: 'todo',
  isDailyPlan: true,
  planDate: FIGMA_GREENHOUSE_DATE,
  timeSpent: 0,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

export const buildFigmaGreenhouseCalendarDb = (): DBData => ({
  tasks: [
    createDailyTask({
      id: 'cal-all-day-1',
      title: '形式化方法看尽可能推进',
      planDate: '2026-05-04',
      color: '#6f973f',
    }),
    createDailyTask({
      id: 'cal-all-day-2',
      title: '周项目复盘',
      planDate: '2026-05-05',
      color: '#70a48f',
    }),
    createDailyTask({
      id: 'cal-task-1',
      title: '英语阅读',
      planDate: '2026-05-06',
      startTime: '08:00',
      endTime: '10:00',
      color: '#ddf3f2',
    }),
    createDailyTask({
      id: 'cal-task-2',
      title: '数学整理错题',
      status: 'todo',
      planDate: '2026-05-08',
      startTime: '14:00',
      endTime: '16:00',
      timeSpent: 35,
      color: '#e8f3dd',
    }),
  ],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [
    {
      id: 'course-1',
      name: '形式化方法',
      teacher: '陈老师',
      color: '#6f973f',
      defaultLocation: 'A305',
      semesterId: 'semester-1',
      schedule: [
        {
          id: 'course-1-mon',
          dayOfWeek: 1,
          startTime: '08:00',
          endTime: '10:00',
          weekType: 'all',
          startWeek: 1,
          endWeek: 18,
          location: 'A305',
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'course-2',
      name: '软件工程',
      teacher: '李老师',
      color: '#8fb36e',
      defaultLocation: 'B201',
      semesterId: 'semester-1',
      schedule: [
        {
          id: 'course-2-thu',
          dayOfWeek: 4,
          startTime: '10:00',
          endTime: '12:00',
          weekType: 'all',
          startWeek: 1,
          endWeek: 18,
          location: 'B201',
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ] as Course[],
  courseExceptions: [],
  semesters: [
    {
      id: 'semester-1',
      name: '2025-2026 第二学期',
      startDate: '2026-03-09',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: now,
      updatedAt: now,
    },
  ] as Semester[],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
});

const buildHabitRecords = (habits: Habit[]): HabitRecord[] =>
  habits.map((habit, index) => ({
    id: `habit-record-${index}`,
    habitId: habit.id,
    date: FIGMA_GREENHOUSE_DATE,
    value: 1,
    completed: index % 3 !== 0,
    createdAt: now,
    updatedAt: now,
  }));

const buildWaterRecord = (): DailyWater => ({
  id: 'water-1',
  date: FIGMA_GREENHOUSE_DATE,
  amount: 1000,
  goal: 2000,
  goalUpdatedAt: now,
  intakes: [
    {
      intakeId: 'water-intake-1',
      time: '17:00',
      amount: 1000,
      createdAt: now,
      updatedAt: now,
    },
  ],
  createdAt: now,
  updatedAt: now,
});

type ExportFixtureScale = false | true | 'ultra';

const resolveExportFixtureScale = (long: ExportFixtureScale) => {
  if (long === 'ultra') {
    return {
      isLong: true,
      focusCount: 72,
      taskCount: 56,
      habitCount: 28,
      journalCount: 72,
      tomorrowCount: 24,
      wordCount: 36000,
    };
  }

  if (long) {
    return {
      isLong: true,
      focusCount: 36,
      taskCount: 28,
      habitCount: 14,
      journalCount: 30,
      tomorrowCount: 12,
      wordCount: 18000,
    };
  }

  return {
    isLong: false,
    focusCount: 6,
    taskCount: 8,
    habitCount: 4,
    journalCount: 4,
    tomorrowCount: 3,
    wordCount: 9999,
  };
};

const buildFocusLogsByCount = (count: number): FocusLog[] =>
  Array.from({ length: count }, (_, index) => {
    const hour = 8 + (index % 10);
    return {
      id: `focus-${index}`,
      date: FIGMA_GREENHOUSE_DATE,
      startTime: `${String(hour).padStart(2, '0')}:00`,
      endTime: `${String(hour).padStart(2, '0')}:45`,
      duration: 45,
      tag: index % 2 ? '复习' : '自主学习',
    };
  });

const buildExportTasksByCount = (count: number): Task[] =>
  Array.from({ length: count }, (_, index) =>
    createDailyTask({
      id: `task-${index}`,
      title: `复习计划 ${index + 1}`,
      status: index % 3 === 0 ? 'completed' : 'todo',
      timeSpent: index % 3 === 0 ? 30 : 0,
      dateMode: index % 5 === 0 ? 'progress' : undefined,
      progressConfig: index % 5 === 0
        ? { type: 'count', total: 10, currentCount: index % 10, unit: '次' }
        : undefined,
      startDate: index % 5 === 0 ? '2026-05-01' : undefined,
    }),
  );

const buildHabitsByCount = (count: number): Habit[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `habit-${index}`,
    title: `${7 + index}点起床`,
    type: 'boolean',
    goal: 1,
    unit: '次',
    frequency: { type: 'daily' },
    archived: false,
    createdAt: now,
    updatedAt: now,
  }));

export const buildFigmaGreenhouseExportProps = (long: ExportFixtureScale = false): DailySummaryExportPropsForTest => {
  const scale = resolveExportFixtureScale(long);
  const tasks = buildExportTasksByCount(scale.taskCount);
  const habits = buildHabitsByCount(scale.habitCount);
  const sleep: SleepRecord = {
    id: 'sleep-1',
    date: FIGMA_GREENHOUSE_DATE,
    bedTime: '23:00',
    wakeTime: '07:00',
    duration: 480,
    quality: 3,
    tags: ['reading'],
    createdAt: now,
    updatedAt: now,
  };
  const dietRecords: DietRecord[] = [
    {
      id: 'diet-1',
      date: FIGMA_GREENHOUSE_DATE,
      time: '17:00',
      type: 'dinner',
      name: '晚餐',
      tags: ['healthy'],
      createdAt: now,
      updatedAt: now,
    },
  ];

  return {
    date: FIGMA_GREENHOUSE_DATE,
    stats: {
      focus: '9h',
      words: scale.wordCount,
      completion: '1/1',
      tomorrow: 1,
    },
    focusLogs: buildFocusLogsByCount(scale.focusCount),
    tasks,
    habits,
    habitRecords: buildHabitRecords(habits),
    journal: Array.from(
      { length: scale.journalCount },
      (_, index) => `今日学习记录第 ${index + 1} 条：保持复盘，继续推进。`,
    ).join('\n\n'),
    tomorrowTasks: tasks.slice(0, scale.tomorrowCount),
    sleep,
    dietRecords,
    waterRecord: buildWaterRecord(),
    sectionVisibility: {
      sleep: true,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    },
  };
};
