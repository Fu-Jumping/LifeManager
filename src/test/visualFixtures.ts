import type {
  Course,
  Countdown,
  DBData,
  DailyWater,
  DietFavorite,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  ProgressRecord,
  Semester,
  SleepRecord,
  Task,
} from '../types';
import type { DailySummaryExportPropsForTest } from '../components/DailySummaryExport';
import type { WeeklySummaryExportProps } from '../components/WeeklySummaryExport';
import type { MonthlySummaryExportProps } from '../components/MonthlySummaryExport';
import type { RangeSummaryExportProps } from '../components/RangeSummaryExport';

export const VISUAL_FIXTURE_DATE = '2026-05-10';
export const VISUAL_FIXTURE_WEEK_START = '2026-05-04';

const now = '2026-05-10T08:00:00.000Z';

const createDailyTask = (overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => ({
  status: 'todo',
  isDailyPlan: true,
  planDate: VISUAL_FIXTURE_DATE,
  timeSpent: 0,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

export const buildVisualCalendarDb = (): DBData => ({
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
  reflectionLetters: [
    {
      id: 'cal-paper-reflection-1',
      weekStart: VISUAL_FIXTURE_WEEK_START,
      weekEnd: VISUAL_FIXTURE_DATE,
      generatedAt: now,
      observations: [
        {
          dimension: 'task',
          text: '本周完成了课程与复盘任务，建议把一项小行动带到下周。',
          dataStatus: 'sufficient',
          evidence: ['本周任务记录'],
        },
      ],
      suggestedAction: {
        title: '整理一份下周学习计划',
        note: '用于验证周复盘行动确认弹窗。',
        status: 'suggested',
      },
      encouragement: '把下一步写清楚，就已经向前推进了一步。',
      privacyLevel: 'S1-local',
      derivedFrom: ['tasks', 'focusLogs'],
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    },
  ],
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

export const buildVisualCalendarPaperQaDb = (): DBData => {
  const calendarDb = buildVisualCalendarDb();
  return {
    ...calendarDb,
    tasks: [
      ...calendarDb.tasks,
      createDailyTask({
        id: 'cal-paper-progress-1',
        title: '论文阅读进度',
        description: '用于日历进度详情纸面验收的项目型任务。',
        isDailyPlan: false,
        dateMode: 'progress',
        planDate: '2026-05-07',
        startDate: '2026-05-07',
        endDate: '2026-05-17',
        projectMeta: { kind: 'stage', status: 'in_progress' },
        progressConfig: { type: 'count', total: 12, currentCount: 5, unit: '篇' },
        scene: 'study',
        color: '#7aa95a',
      }),
    ],
  };
};

export const buildVisualCalendarInteractionQaDb = (): DBData => {
  const calendarDb = buildVisualCalendarDb();
  return {
    ...calendarDb,
    tasks: [
      ...calendarDb.tasks,
      ...Array.from({ length: 12 }, (_, index) => createDailyTask({
        id: `cal-all-day-overflow-${index + 1}`,
        title: `全天验收任务 ${index + 1}`,
        planDate: '2026-05-04',
        color: '#7aa95a',
      })),
      createDailyTask({
        id: 'cal-focus-today', title: '今日专注任务', planDate: '2026-05-10',
        startTime: '16:00', endTime: '17:00', color: '#5B8DEF',
      }),
      createDailyTask({
        id: 'cal-boundary-task', title: '末小时拖动任务', planDate: '2026-05-10',
        startTime: '21:00', endTime: '23:00', color: '#E5A24A',
      }),
    ],
  };
};

const addDaysToToday = (days: number): string => {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date.toISOString();
};

const dateAtOffset = (days: number): string => addDaysToToday(days).slice(0, 10);

export const buildVisualProjectCompanionDb = (): DBData => {
  const today = new Date().toISOString().slice(0, 10);
  const habits: Habit[] = [
    { id: 'project-habit-reading', title: '晨间阅读', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, color: '#206236', createdAt: now, updatedAt: now },
    { id: 'project-habit-meditation', title: '冥想放松', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, color: '#7c5ac7', createdAt: now, updatedAt: now },
    { id: 'project-habit-exercise', title: '运动 30 分钟', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'weekly', days: [1, 3, 5] }, archived: false, color: '#e87521', createdAt: now, updatedAt: now },
    { id: 'project-habit-writing', title: '写作练习', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, color: '#4f8c5b', createdAt: now, updatedAt: now },
  ];
  const countdowns: Countdown[] = [
    { id: 'project-countdown-trip', title: '公司团建旅行', targetDate: addDaysToToday(6), category: 'Life', color: '#10b981', createdAt: now },
    { id: 'project-countdown-birthday', title: '妈妈生日', targetDate: addDaysToToday(14), category: 'Birthday', color: '#f50', createdAt: now },
    { id: 'project-countdown-project', title: '项目提案截止', targetDate: addDaysToToday(20), category: 'Work', color: '#108ee9', createdAt: now },
    { id: 'project-countdown-graduation', title: '毕业旅行', targetDate: addDaysToToday(28), category: 'Trip', color: '#722ed1', createdAt: now },
  ];
  const projectTasks: Task[] = [
    createDailyTask({
      id: 'project-companion-speaking',
      title: '英语口语提升路线',
      description: '按周拆分口语练习，持续记录每次输出。',
      isDailyPlan: false,
      dateMode: 'progress',
      startDate: dateAtOffset(-18),
      endDate: dateAtOffset(22),
      projectMeta: { kind: 'stage', status: 'in_progress' },
      progressConfig: { type: 'count', total: 20, currentCount: 8, unit: '次' },
      scene: 'study',
      color: '#6f973f',
    }),
    createDailyTask({
      id: 'project-companion-health',
      title: '健康生活计划',
      description: '用连续的时间记录换来更稳定的生活节奏。',
      isDailyPlan: false,
      dateMode: 'progress',
      startDate: dateAtOffset(-35),
      projectMeta: { kind: 'continuous', status: 'in_progress' },
      progressConfig: { type: 'time', total: 24, currentCount: 9, unit: '小时' },
      timeSpent: 9 * 60,
      scene: 'life',
      color: '#5e9fb4',
    }),
    createDailyTask({
      id: 'project-companion-content',
      title: '内容创作计划',
      description: '完成一轮主题内容整理与发布。',
      isDailyPlan: false,
      dateMode: 'progress',
      startDate: dateAtOffset(-42),
      endDate: dateAtOffset(-2),
      projectMeta: { kind: 'stage', status: 'completed', completedAt: dateAtOffset(-2), completionSource: 'auto' },
      progressConfig: { type: 'count', total: 10, currentCount: 10, unit: '篇' },
      status: 'completed',
      scene: 'self_growth',
      color: '#9b7bc4',
    }),
  ];
  const projectProgressRecords: ProgressRecord[] = [
    { id: 'project-record-speaking-today', taskId: 'project-companion-speaking', date: today, unitType: 'count', delta: 1, note: '完成跟读练习', source: 'daily', createdAt: addDaysToToday(0) },
    { id: 'project-record-speaking-yesterday', taskId: 'project-companion-speaking', date: dateAtOffset(-1), unitType: 'count', delta: 2, note: '完成情景对话', source: 'manual', createdAt: addDaysToToday(-1) },
    { id: 'project-record-health-today', taskId: 'project-companion-health', date: today, unitType: 'minute', delta: 45, note: '晚间散步', source: 'focus', createdAt: addDaysToToday(0) },
    { id: 'project-record-health-week', taskId: 'project-companion-health', date: dateAtOffset(-3), unitType: 'minute', delta: 60, note: '完成力量训练', source: 'focus', createdAt: addDaysToToday(-3) },
    { id: 'project-record-content-finished', taskId: 'project-companion-content', date: dateAtOffset(-2), unitType: 'count', delta: 3, note: '完成最后三篇', source: 'manager', createdAt: addDaysToToday(-2) },
  ];
  const calendarDb = buildVisualCalendarDb();

  return {
    ...calendarDb,
    tasks: [...calendarDb.tasks, ...projectTasks],
    progressRecords: projectProgressRecords,
    habits,
    habitRecords: habits.map((habit, index) => ({
      id: `project-habit-record-${index}`,
      habitId: habit.id,
      date: today,
      value: 1,
      completed: index !== 2,
      createdAt: now,
      updatedAt: now,
    })),
    countdowns,
  };
};

export const buildVisualTaskManagerDb = (): DBData => {
  const tasks: Task[] = [
    createDailyTask({
      id: 'tm-task-1',
      title: '整理任务管理温室工作台验收清单',
      description: '核对列表、看板、日历、甘特和进度视图的交互边界。',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      dateMode: 'single',
      planDate: '2026-06-20',
      startDate: '2026-06-20',
      startTime: '09:00',
      endTime: '10:30',
      estimatedTime: 90,
      color: '#6f973f',
    }),
    createDailyTask({
      id: 'tm-task-2',
      title: '跟进课程项目里程碑',
      description: '把阶段任务拆到甘特时间轴里。',
      status: 'in_review',
      scene: 'internship',
      quadrant: 'q2',
      dateMode: 'range',
      planDate: '2026-06-18',
      startDate: '2026-06-18',
      endDate: '2026-06-26',
      startTime: '14:00',
      endTime: '16:00',
      estimatedTime: 120,
      color: '#70a48f',
    }),
    createDailyTask({
      id: 'tm-task-3',
      title: '等待资料确认',
      description: '保持阻塞列和看板数量可见。',
      status: 'blocked',
      scene: 'life',
      quadrant: 'q3',
      dateMode: 'single',
      planDate: '2026-06-21',
      startDate: '2026-06-21',
      startTime: '11:00',
      color: '#d7a64b',
    }),
    createDailyTask({
      id: 'tm-task-4',
      title: '完成阶段复盘草稿',
      status: 'completed',
      scene: 'self_growth',
      quadrant: 'q4',
      dateMode: 'range',
      planDate: '2026-06-10',
      startDate: '2026-06-10',
      endDate: '2026-06-15',
      timeSpent: 45,
      color: '#9b7bc4',
    }),
    createDailyTask({
      id: 'tm-project-1',
      title: '六月成长项目',
      description: '用于进度项目卡和记录流的视觉夹具。',
      status: 'todo',
      scene: 'self_growth',
      quadrant: 'q2',
      dateMode: 'progress',
      planDate: '2026-06-01',
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      projectMeta: {
        kind: 'stage',
        status: 'in_progress',
      },
      progressConfig: {
        type: 'count',
        total: 12,
        currentCount: 5,
        unit: '次',
      },
      color: '#7aa95a',
    }),
    createDailyTask({
      id: 'tm-project-2',
      title: '长期阅读计划',
      description: '用于连续型项目和甘特左列材质检查。',
      status: 'todo',
      scene: 'study',
      quadrant: 'q2',
      dateMode: 'progress',
      planDate: '2026-06-05',
      startDate: '2026-06-05',
      projectMeta: {
        kind: 'continuous',
        status: 'in_progress',
      },
      progressConfig: {
        type: 'time',
        total: 30,
        currentCount: 8,
        unit: '小时',
      },
      timeSpent: 480,
      color: '#5e9fb4',
    }),
    createDailyTask({
      id: 'tm-deleted-task-1',
      title: '已删除的温室弹窗验收任务',
      description: '用于回收站温室卡片和只读详情截图。',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      dateMode: 'single',
      planDate: '2026-06-19',
      startDate: '2026-06-19',
      startTime: '10:00',
      endTime: '11:00',
      estimatedTime: 60,
      color: '#9b7bc4',
      deletedAt: '2026-06-20T09:30:00.000Z',
    }),
    createDailyTask({
      id: 'tm-deleted-project-1',
      title: '已删除的项目型弹窗验收任务',
      description: '用于回收站上方只读项目详情截图。',
      status: 'todo',
      scene: 'self_growth',
      quadrant: 'q2',
      dateMode: 'progress',
      planDate: '2026-06-01',
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      projectMeta: {
        kind: 'stage',
        status: 'in_progress',
      },
      progressConfig: {
        type: 'count',
        total: 12,
        currentCount: 3,
        unit: '次',
      },
      color: '#7aa95a',
      deletedAt: '2026-06-20T08:40:00.000Z',
    }),
  ];

  const progressRecords: ProgressRecord[] = [
    {
      id: 'tm-progress-1',
      taskId: 'tm-project-1',
      date: '2026-06-18',
      unitType: 'count',
      delta: 2,
      note: '完成两次练习',
      source: 'manager',
      createdAt: '2026-06-18T09:00:00.000Z',
      updatedAt: '2026-06-18T09:00:00.000Z',
    },
    {
      id: 'tm-progress-2',
      taskId: 'tm-project-2',
      date: '2026-06-19',
      unitType: 'minute',
      delta: 90,
      note: '阅读一章并整理摘记',
      source: 'focus',
      createdAt: '2026-06-19T20:00:00.000Z',
      updatedAt: '2026-06-19T20:00:00.000Z',
    },
  ];

  return {
    ...buildVisualCalendarDb(),
    tasks,
    progressRecords,
    taskOccurrences: [],
  };
};

const buildHabitRecords = (habits: Habit[]): HabitRecord[] =>
  habits.map((habit, index) => ({
    id: `habit-record-${index}`,
    habitId: habit.id,
    date: VISUAL_FIXTURE_DATE,
    value: 1,
    completed: index % 3 !== 0,
    createdAt: now,
    updatedAt: now,
  }));

const buildWaterRecord = (): DailyWater => ({
  id: 'water-1',
  date: VISUAL_FIXTURE_DATE,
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

const shiftFixtureDate = (offsetDays: number): string => {
  const date = new Date(`${VISUAL_FIXTURE_DATE}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
};

const buildHealthSleepRecords = (): SleepRecord[] =>
  Array.from({ length: 14 }, (_, index) => {
    const date = shiftFixtureDate(-index);
    const duration = 480 - ((index % 4) * 10);

    return {
      id: `health-sleep-${index}`,
      date,
      bedTime: index % 3 === 0 ? '23:10' : '23:00',
      wakeTime: index % 2 === 0 ? '07:00' : '06:50',
      duration,
      quality: ((index % 3) + 3) as SleepRecord['quality'],
      tags: ['regular'],
      sleepLatencyMinutes: 15 + (index % 4) * 5,
      nightAwakenings: index % 3,
      wakeEnergy: ((index % 3) + 3) as SleepRecord['wakeEnergy'],
      naps: index % 5 === 0
        ? [{
            id: `health-nap-${index}`,
            startTime: '13:10',
            endTime: '13:35',
            duration: 25,
            note: '午后短休',
            source: 'manual',
          }]
        : [],
      source: index === 0 ? 'manual' : 'import-huawei',
      createdAt: now,
      updatedAt: now,
    };
  });

const buildHealthDietRecords = (): DietRecord[] => [
  {
    id: 'health-diet-lunch-1',
    date: VISUAL_FIXTURE_DATE,
    time: '12:00',
    type: 'lunch',
    name: '面条',
    icons: ['MdRamenDining', 'FaEgg'],
    icon: 'MdRamenDining',
    tags: ['canteen'],
    feeling: 'full',
    cost: 12,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'health-diet-snack-1',
    date: VISUAL_FIXTURE_DATE,
    time: '15:30',
    type: 'snack',
    name: '酸奶和苹果',
    icons: ['LuMilk', 'FaAppleWhole'],
    icon: 'LuMilk',
    tags: ['fruit', 'healthy'],
    feeling: 'light',
    cost: 8,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'health-diet-dinner-1',
    date: VISUAL_FIXTURE_DATE,
    time: '18:20',
    type: 'dinner',
    name: '黄焖鸡米饭套餐',
    icons: ['FaDrumstickBite', 'FaBowlRice'],
    icon: 'FaDrumstickBite',
    tags: ['canteen'],
    feeling: 'perfect',
    cost: 16,
    createdAt: now,
    updatedAt: now,
  },
];

const buildHealthDietFavorites = (): DietFavorite[] => (
  ['黄焖鸡米饭套餐', '番茄鸡蛋面', '轻食鸡胸饭'].map((name, index) => ({
    id: `health-favorite-${index}`,
    name,
    icons: index === 1 ? ['MdRamenDining', 'FaEgg'] : ['FaDrumstickBite', 'FaBowlRice'],
    tags: index === 2 ? ['healthy'] : ['canteen'],
    feeling: index === 2 ? 'light' : 'perfect',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    lastUsedAt: index === 0 ? now : null,
  }))
);

const buildHealthWaterRecord = (): DailyWater => ({
  id: 'health-water-1',
  date: VISUAL_FIXTURE_DATE,
  amount: 200,
  goal: 2000,
  goalUpdatedAt: now,
  intakes: [
    {
      intakeId: 'health-water-intake-1',
      time: '16:53',
      amount: 200,
      createdAt: now,
      updatedAt: now,
    },
  ],
  createdAt: now,
  updatedAt: now,
});

export const buildVisualHealthDb = (): DBData => ({
  ...buildVisualCalendarDb(),
  sleepRecords: buildHealthSleepRecords(),
  dietRecords: buildHealthDietRecords(),
  dietFavorites: buildHealthDietFavorites(),
  waterRecords: [buildHealthWaterRecord()],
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
      date: VISUAL_FIXTURE_DATE,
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

export const buildVisualExportProps = (long: ExportFixtureScale = false): DailySummaryExportPropsForTest => {
  const scale = resolveExportFixtureScale(long);
  const tasks = buildExportTasksByCount(scale.taskCount);
  const habits = buildHabitsByCount(scale.habitCount);
  const sleep: SleepRecord = {
    id: 'sleep-1',
    date: VISUAL_FIXTURE_DATE,
    bedTime: '23:00',
    wakeTime: '07:00',
    duration: 480,
    quality: 4,
    tags: ['reading'],
    createdAt: now,
    updatedAt: now,
  };
  const previousSleep: SleepRecord = {
    id: 'sleep-prev',
    date: '2026-05-09',
    bedTime: '23:25',
    wakeTime: '07:00',
    duration: 455,
    quality: 3,
    tags: [],
    createdAt: now,
    updatedAt: now,
  };
  const dietRecords: DietRecord[] = [
    {
      id: 'diet-1',
      date: VISUAL_FIXTURE_DATE,
      time: '08:05',
      type: 'breakfast',
      name: '全麦面包、煎蛋、热牛奶',
      tags: ['homemade'],
      cost: 9,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'diet-2',
      date: VISUAL_FIXTURE_DATE,
      time: '12:20',
      type: 'lunch',
      name: '番茄牛腩饭、清炒生菜',
      tags: ['canteen'],
      cost: 18,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'diet-3',
      date: VISUAL_FIXTURE_DATE,
      time: '18:30',
      type: 'dinner',
      name: '杂粮饭、香煎鸡胸配西兰花',
      tags: ['canteen'],
      cost: 20,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const habitStreaks: Record<string, number> = {};
  habits.forEach((habit, index) => {
    habitStreaks[habit.id] = 5 + ((index * 3) % 14);
  });

  return {
    date: VISUAL_FIXTURE_DATE,
    stats: {
      focus: '9h',
      words: scale.wordCount,
      completion: `${tasks.filter((t) => t.status === 'completed').length}/${tasks.length}`,
      tomorrow: Math.min(tasks.length, scale.tomorrowCount),
    },
    focusLogs: buildFocusLogsByCount(scale.focusCount),
    tasks,
    habits,
    habitRecords: buildHabitRecords(habits),
    habitStreaks,
    journal: Array.from(
      { length: scale.journalCount },
      (_, index) => `今日学习记录第 ${index + 1} 条：保持复盘，继续推进。`,
    ).join('\n\n'),
    tomorrowTasks: tasks.slice(0, scale.tomorrowCount),
    sleep,
    previousSleep,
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

const VISUAL_PROJECT_TASKS: Array<Task & { trend?: number[] }> = [
  {
    id: 'vis-proj-1',
    title: '英语六级真题冲刺',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    dateMode: 'progress',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    progressConfig: { type: 'count', total: 10, currentCount: 6, unit: '套' },
    projectMeta: { kind: 'stage', status: 'in_progress' },
    trend: [1, 0, 1, 1, 0, 1, 1],
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'vis-proj-2',
    title: '毕业设计前端原型联调',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 900,
    dateMode: 'progress',
    startDate: '2026-11-15',
    endDate: '2026-12-30',
    progressConfig: { type: 'time', total: 30, currentCount: 15, unit: '小时' },
    projectMeta: { kind: 'stage', status: 'in_progress' },
    trend: [60, 90, 45, 110, 75, 80, 40],
    createdAt: now,
    updatedAt: now,
  },
];

export const buildVisualWeeklyExportProps = (): WeeklySummaryExportProps => ({
  startDate: '2026-12-21',
  endDate: '2026-12-27',
  stats: {
    totalFocus: 1300,
    avgFocus: 186,
    completionRate: '84%',
    completionDetail: '26/31 项',
  },
  dailyFocus: [
    { date: '2026-12-21', value: 165, label: '星期一' },
    { date: '2026-12-22', value: 225, label: '星期二' },
    { date: '2026-12-23', value: 140, label: '星期三' },
    { date: '2026-12-24', value: 260, label: '星期四' },
    { date: '2026-12-25', value: 190, label: '星期五' },
    { date: '2026-12-26', value: 210, label: '星期六' },
    { date: '2026-12-27', value: 110, label: '星期日' },
  ],
  tagDistribution: [
    { name: '分布式系统', value: 468 },
    { name: '英语六级', value: 390 },
    { name: '软件工程', value: 260 },
    { name: '错题复盘', value: 182 },
  ],
  habits: [
    { id: 'wh-1', title: '早起温水 300ml', completedDays: 6, goal: 1, unit: '次', dailyChecks: [true, true, true, true, true, true, false] },
    { id: 'wh-2', title: '英语词汇复习', completedDays: 6, goal: 30, unit: '词', dailyChecks: [true, true, false, true, true, true, true] },
    { id: 'wh-3', title: '晚间五分钟复盘', completedDays: 5, goal: 1, unit: '次', dailyChecks: [true, false, true, true, true, false, true] },
    { id: 'wh-4', title: '户外快走', completedDays: 4, goal: 30, unit: 'min', dailyChecks: [false, true, false, true, false, true, true] },
  ],
  sleepStats: {
    avgDuration: 444,
    avgQuality: 4.1,
    totalRecords: 7,
    influence: {
      positive: [{ name: '睡前阅读', impact: 14.2 }, { name: '傍晚运动', impact: 9.8 }],
      negative: [{ name: '咖啡因', impact: -12.6 }, { name: '睡前屏幕', impact: -8.4 }],
    },
  },
  dietStats: {
    totalWater: 12400,
    avgWater: 1771,
    totalMeals: 20,
    takeoutRate: 20,
    totalCost: 342,
  },
  progressTasks: VISUAL_PROJECT_TASKS,
  reviewContent: '本周复习与项目节奏整体稳定，周二、周四上午的高专注时段推进了大部分难点。\n\n- 分布式系统重点笔记基本梳理完成。\n- 晚间入睡时间仍有两次偏晚，下周需要把睡前收尾提前半小时。',
  nextWeekPlan: '- 完成剩余 4 套真题中的 2 套限时训练。\n- 整理软件工程全部章节复习提纲。\n- 工作日尽量在 23:30 前进入睡前阅读状态。',
  aiReflection: {
    observations: [
      {
        dimension: '专注节奏',
        status: '数据充分 · 结论',
        text: '本周 7 天均有有效专注记录，周二与周四贡献了近四成的总时长。',
        evidence: '依据：本周共记录 21 段专注，上午时段平均单段时长 44 分钟。',
      },
      {
        dimension: '任务与作息',
        status: '数据充分 · 结论',
        text: '任务完成率 84%，但晚睡次日上午启动明显偏慢。',
        evidence: '依据：本周记录 7 条睡眠，睡前屏幕对应平均质量下降 8.4%。',
      },
    ],
    action: '每天 23:15 固定开启「放下手机与睡前阅读」收尾提醒',
    actionAccepted: true,
    encouragement: '这一周已经在高强度推进中稳住了主线节奏，下周把睡眠守住，状态会更轻松。',
  },
});

export const buildVisualMonthlyExportProps = (): MonthlySummaryExportProps => {
  const vals30 = [
    150, 185, 210, 95, 175, 240, 130, 195, 220, 160,
    275, 190, 145, 85, 215, 245, 200, 170, 324, 230,
    140, 180, 210, 255, 195, 225, 165, 190, 240, 205, 180,
  ];
  const dailyFocus = vals30.map((v, idx) => {
    const d = String(idx + 1).padStart(2, '0');
    return { date: `2026-12-${d}`, value: v, label: `12/${d}` };
  });
  const totalFocus = vals30.reduce((sum, v) => sum + v, 0);
  return {
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    stats: {
      totalFocus,
      avgFocus: Math.round(totalFocus / 31),
      completionRate: '82%',
      completionDetail: '74/90 项',
    },
    dailyFocus,
    tagDistribution: [
      { name: '分布式系统', value: Math.round(totalFocus * 0.34) },
      { name: '英语六级', value: Math.round(totalFocus * 0.27) },
      { name: '毕业设计', value: Math.round(totalFocus * 0.21) },
      { name: '错题整理', value: Math.round(totalFocus * 0.11) },
      { name: '日常阅读', value: Math.round(totalFocus * 0.07) },
    ],
    habits: [
      { id: 'mh-1', title: '早起温水 300ml', completedDays: 26, totalDays: 31, goal: 1, unit: '次' },
      { id: 'mh-2', title: '英语词汇复习', completedDays: 22, totalDays: 31, goal: 30, unit: '词' },
      { id: 'mh-3', title: '晚间五分钟复盘', completedDays: 19, totalDays: 31, goal: 1, unit: '次' },
      { id: 'mh-4', title: '户外快走 30 分钟', completedDays: 15, totalDays: 31, goal: 30, unit: 'min' },
    ],
    sleepStats: {
      avgDuration: 452,
      avgQuality: 4.0,
      totalRecords: 28,
      influence: {
        positive: [{ name: '睡前阅读', impact: 12.1 }, { name: '热水澡', impact: 8.5 }],
        negative: [{ name: '咖啡因', impact: -10.3 }, { name: '焦虑/思虑', impact: -9.1 }],
      },
    },
    dietStats: {
      totalWater: 54200,
      avgWater: 1748,
      totalMeals: 86,
      takeoutRate: 22,
      totalCost: 1420.5,
    },
    progressTasks: VISUAL_PROJECT_TASKS,
    startOfWeek: 1,
  };
};

export const buildVisualRangeExportProps = (spanDays: 8 | 20 | 365 = 8): RangeSummaryExportProps => {
  if (spanDays === 365) {
    const dailyFocus = Array.from({ length: 365 }, (_, idx) => {
      const m = Math.floor(idx / 30.5) + 1;
      const d = (idx % 28) + 1;
      const dateStr = `2026-${String(Math.min(12, m)).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      return { date: dateStr, value: 90 + ((idx * 37) % 190), label: dateStr };
    });
    const totalFocus = dailyFocus.reduce((sum, item) => sum + item.value, 0);
    return {
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      logicalToday: '2026-12-25',
      stats: {
        totalFocus,
        avgFocus: Math.round(totalFocus / 365),
        completionRate: '79%',
        completionDetail: '428/542 项',
      },
      dailyFocus,
      tagDistribution: [
        { name: '专业课程', value: Math.round(totalFocus * 0.36) },
        { name: '软件开发', value: Math.round(totalFocus * 0.28) },
        { name: '英语阅读', value: Math.round(totalFocus * 0.2) },
        { name: '复盘写作', value: Math.round(totalFocus * 0.16) },
      ],
      habits: [
        { id: 'rh-1', title: '早起温水', completedDays: 298, totalDays: 365, goal: 1, unit: '次' },
        { id: 'rh-2', title: '晚间复盘', completedDays: 215, totalDays: 365, goal: 1, unit: '次' },
      ],
      sleepStats: { avgDuration: 446, avgQuality: 3.9, totalRecords: 310 },
      dietStats: { totalWater: 612000, avgWater: 1676, totalMeals: 980, takeoutRate: 24, totalCost: 15840 },
      progressTasks: VISUAL_PROJECT_TASKS,
      startOfWeek: 1,
    };
  }

  if (spanDays === 20) {
    const dailyFocus = Array.from({ length: 20 }, (_, idx) => {
      const day = 6 + idx;
      const dStr = `2026-12-${String(day).padStart(2, '0')}`;
      return { date: dStr, value: 110 + ((idx * 43) % 180), label: `12/${String(day).padStart(2, '0')}` };
    });
    const totalFocus = dailyFocus.reduce((sum, item) => sum + item.value, 0);
    return {
      startDate: '2026-12-06',
      endDate: '2026-12-25',
      logicalToday: '2026-12-25',
      stats: {
        totalFocus,
        avgFocus: Math.round(totalFocus / 20),
        completionRate: '81%',
        completionDetail: '47/58 项',
      },
      dailyFocus,
      tagDistribution: [
        { name: '分布式系统', value: Math.round(totalFocus * 0.35) },
        { name: '毕业设计', value: Math.round(totalFocus * 0.3) },
        { name: '英语六级', value: Math.round(totalFocus * 0.2) },
        { name: '复盘写作', value: Math.round(totalFocus * 0.15) },
      ],
      habits: [
        { id: 'rh-m1', title: '早起温水', completedDays: 17, totalDays: 20, goal: 1, unit: '次' },
        { id: 'rh-m2', title: '英语复习', completedDays: 15, totalDays: 20, goal: 30, unit: '词' },
      ],
      sleepStats: { avgDuration: 455, avgQuality: 4.1, totalRecords: 18 },
      dietStats: { totalWater: 34800, avgWater: 1740, totalMeals: 56, takeoutRate: 18, totalCost: 928 },
      progressTasks: VISUAL_PROJECT_TASKS,
      startOfWeek: 1,
    };
  }

  const dailyFocus = Array.from({ length: 8 }, (_, idx) => {
    const day = 18 + idx;
    const dStr = `2026-12-${String(day).padStart(2, '0')}`;
    return { date: dStr, value: 120 + ((idx * 31) % 160), label: `12/${day}` };
  });
  const totalFocus = dailyFocus.reduce((sum, item) => sum + item.value, 0);
  return {
    startDate: '2026-12-18',
    endDate: '2026-12-25',
    logicalToday: '2026-12-25',
    stats: {
      totalFocus,
      avgFocus: Math.round(totalFocus / 8),
      completionRate: '86%',
      completionDetail: '19/22 项',
    },
    dailyFocus,
    tagDistribution: [
      { name: '分布式系统', value: Math.round(totalFocus * 0.4) },
      { name: '软件工程', value: Math.round(totalFocus * 0.32) },
      { name: '英语六级', value: Math.round(totalFocus * 0.28) },
    ],
    habits: [
      { id: 'rh-w1', title: '早起温水', completedDays: 7, totalDays: 8, goal: 1, unit: '次', dailyChecks: [true, true, true, true, true, true, true, false] },
      { id: 'rh-w2', title: '晚间复盘', completedDays: 6, totalDays: 8, goal: 1, unit: '次', dailyChecks: [true, false, true, true, true, true, false, true] },
    ],
    sleepStats: { avgDuration: 460, avgQuality: 4.2, totalRecords: 8 },
    dietStats: { totalWater: 14100, avgWater: 1763, totalMeals: 23, takeoutRate: 17, totalCost: 378 },
    progressTasks: VISUAL_PROJECT_TASKS,
    startOfWeek: 1,
  };
};

// RC-15 视觉 QA 补盲夹具（全部锚定 2026-12-25，零隐式当前时间依赖）
export const VISUAL_EXPORT_ANCHOR_DATE = '2026-12-25';

// 96x64 横构图与 64x96 竖构图本地 PNG Data URI（非正方形，同步验证餐食缩略图 1:1 居中裁切与无裂图）
export const VISUAL_MEAL_PHOTO_LANDSCAPE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAYAAADlNHIOAAAAjklEQVR4nO3RMREAIBDAsFeOKCRhBGQwNEP33mXOXlf/mt8D9QAAaAcAQDsAANoBANAOAIB2AAC0AwCgHQAA7QAAaAcAQDsAANoBANAOAIB2AAC0AwCgHQAA7QAAaAcAQDsAANoBANAOAIB2AAC0AwCgHQAA7QAAaAcAQDsAANoBANAOAIB2AAC0AwCg3QNNz5xIRyIfogAAAABJRU5ErkJggg==';

export const VISUAL_MEAL_PHOTO_PORTRAIT_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABgCAYAAACtxXToAAAA00lEQVR4nO3QMREAIBDAsNfOjBoMgowMdMje66yz789GB2gN0AFaA3SA1gAdoDVAB2gN0AFaA3SA1gAdoDVAB2gN0AFaA3SA1gAdoDVAB2gN0AFaA3SA1gAdoDVAB2gN0AFaA3SA1gAdoDVAB2gN0AFaA3SA1gAdoDVAB2gN0AFaA3SA1gAdoDVAB2gN0AFaA3SA1gAdoDVAB2gN0AFaA3SA1gAdoD00OuvQ2ZepSgAAAABJRU5ErkJggg==';

// 语法合法但字节损坏的 PNG Data URI：立即触发 naturalWidth === 0 且不产生外网错误日志，用于验证 RC-01 破图隐藏后高度重测
export const VISUAL_BROKEN_IMAGE_DATA_URL = 'data:image/png;base64,AAAA';

export type DailyExportVisualVariant =
  | 'default'
  | 'rich-media'
  | 'broken-images'
  | 'cross-midnight'
  | 'zero';

export type WeeklyExportVisualVariant =
  | 'default'
  | 'heavy-tags-100h'
  | 'snapshot-zero';

export type MonthlyExportVisualVariant =
  | 'default'
  | 'odd-peak';

export type RangeExportVisualVariant =
  | 'default'
  | 'compact-12d'
  | 'single-point'
  | 'zero';

export const buildVisualDailyExportVariantProps = (
  variant: DailyExportVisualVariant,
  long: ExportFixtureScale = false,
): DailySummaryExportPropsForTest => {
  if (variant === 'default') {
    return buildVisualExportProps(long);
  }

  if (variant === 'zero') {
    return {
      date: VISUAL_EXPORT_ANCHOR_DATE,
      stats: {
        focus: '0min',
        words: 0,
        completion: '0/0',
        tomorrow: 0,
      },
      focusLogs: [],
      tasks: [],
      habits: [],
      habitRecords: [],
      habitStreaks: {},
      journal: '',
      tomorrowTasks: [],
      sleep: undefined,
      previousSleep: undefined,
      dietRecords: [],
      waterRecord: undefined,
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
  }

  const base = buildVisualExportProps(false);

  if (variant === 'cross-midnight') {
    const crossMidnightLogs: FocusLog[] = [
      {
        id: 'cm-focus-1',
        date: VISUAL_EXPORT_ANCHOR_DATE,
        startTime: '09:15',
        endTime: '11:00',
        duration: 105,
        tag: '分布式系统',
      },
      {
        id: 'cm-focus-2',
        date: VISUAL_EXPORT_ANCHOR_DATE,
        startTime: '14:30',
        endTime: '16:15',
        duration: 105,
        tag: '算法刷题',
      },
      {
        id: 'cm-focus-3',
        date: VISUAL_EXPORT_ANCHOR_DATE,
        startTime: '22:30',
        endTime: '23:50',
        duration: 80,
        tag: '论文精读',
      },
      {
        id: 'cm-focus-4',
        date: VISUAL_EXPORT_ANCHOR_DATE,
        startTime: '00:25',
        endTime: '01:55',
        duration: 90,
        tag: '跨零点收尾',
      },
    ];
    return {
      ...base,
      date: VISUAL_EXPORT_ANCHOR_DATE,
      dayStartHour: 4,
      stats: {
        ...base.stats,
        focus: '6h 20min',
      },
      focusLogs: crossMidnightLogs,
      journal: '今日换日线设为凌晨 4:00，验证跨零点专注记录（00:25–01:55）在专注时间轴末刻度「次日2:00」处对齐且不被裁切。',
    };
  }

  if (variant === 'broken-images') {
    const brokenJournal = [
      '### 破图高度重测夹具（RC-01）',
      '',
      '以下 6 张破图占位会在克隆截图阶段被隐藏，导出 PNG 必须按剩余真实内容重测高度，底部不得残留纯色空白拖尾。',
      '',
      ...Array.from({ length: 6 }, (_, idx) => (
        `![已失效本地截图 ${idx + 1}](${VISUAL_BROKEN_IMAGE_DATA_URL} "失效占位图注 ${idx + 1}：隐藏后应完全收缩高度，不得把原占位高度锁死到画布底部")`
      )),
      '',
      '结尾核验段落：如果底部纯色空白高度在常规页脚留白以内，说明破图隐藏后的自然高度重测已准确生效。',
    ].join('\n\n');

    return {
      ...base,
      date: VISUAL_EXPORT_ANCHOR_DATE,
      dietRecords: [
        {
          id: 'diet-broken-ok',
          date: VISUAL_EXPORT_ANCHOR_DATE,
          time: '08:15',
          type: 'breakfast',
          name: '燕麦杯与蓝莓（有效图）',
          tags: ['homemade'],
          cost: 11,
          image: VISUAL_MEAL_PHOTO_LANDSCAPE_DATA_URL,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'diet-broken-bad',
          date: VISUAL_EXPORT_ANCHOR_DATE,
          time: '12:30',
          type: 'lunch',
          name: '牛肉面（破图占位）',
          tags: ['canteen'],
          cost: 19,
          image: VISUAL_BROKEN_IMAGE_DATA_URL,
          createdAt: now,
          updatedAt: now,
        },
      ],
      journal: brokenJournal,
    };
  }

  // rich-media: 餐食缩略图（横/竖非正方形 data-URI）+ 嵌套二级引用（含表格/分割线/代码块/嵌图）+ 6 列宽表格
  const richMarkdownJournal = [
    '## 今日深度复盘与富文本排版验收',
    '',
    '用于验证餐食缩略图、引用块内递归嵌套结构以及 6 列宽表格在 `1080px` 静态长图中的零溢出渲染。',
    '',
    '> ### 一级引用：架构与复盘摘录',
    '>',
    '> > 二级嵌套引用：把「导出数据聚合」与「安全渲染捕获」收敛为单一事实源，避免三端入口各写一套口径。',
    '>',
    '> ---',
    '>',
    '> | 检视项 | 状态 | 备注说明 |',
    '> | --- | :---: | --- |',
    '> | 嵌套二级引用 | 通过 | 保留缩进与层级卡片底色 |',
    '> | 引用内分割线与代码块 | 通过 | 零截断与正常换行 |',
    '>',
    '> ```ts',
    '> const summary = buildSummaryExportPayload(db, { template: "daily", date: "2026-12-25" });',
    '> ```',
    '>',
    `> ![引用内嵌本地配图](${VISUAL_MEAL_PHOTO_LANDSCAPE_DATA_URL} "引用块内嵌配图渲染验证")`,
    '',
    '### 6 列宽表格零横向溢出检验',
    '',
    '| 维度 | 本日目标 | 实际完成 | 偏差评估 | 关键现象与复盘记录 | 下一步改进动作 |',
    '| --- | --- | --- | :---: | --- | --- |',
    '| 专注投入 | 6.0h | 6.5h | +0.5h | 上午与晚间两个长时段节奏稳健，零频繁切换 | 午休后保留 15 分钟过渡 |',
    '| 核心任务 | 6 项 | 5 项 | -1 项 | 一项长文档审阅耗时超出预期，拆分后收尾顺畅 | 大任务提前按 45 分钟切块 |',
    '| 作息睡眠 | 23:15 入睡 | 23:20 入睡 | -5m | 睡前阅读替代刷屏，入睡耗时明显缩短 | 继续固定 23:00 放手机 |',
    '| 饮食饮水 | 2000ml | 1850ml | -150ml | 三餐规律且记录餐食照片，下午补水略滞后 | 15:00 加一杯温水提醒 |',
  ].join('\n');

  return {
    ...base,
    date: VISUAL_EXPORT_ANCHOR_DATE,
    dietRecords: [
      {
        id: 'diet-rich-1',
        date: VISUAL_EXPORT_ANCHOR_DATE,
        time: '08:10',
        type: 'breakfast',
        name: '全麦吐司、水波蛋与热牛奶',
        tags: ['homemade'],
        cost: 10,
        image: VISUAL_MEAL_PHOTO_LANDSCAPE_DATA_URL,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'diet-rich-2',
        date: VISUAL_EXPORT_ANCHOR_DATE,
        time: '12:15',
        type: 'lunch',
        name: '黑椒牛柳藜麦碗与西兰花',
        tags: ['canteen'],
        cost: 22,
        image: VISUAL_MEAL_PHOTO_PORTRAIT_DATA_URL,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'diet-rich-3',
        date: VISUAL_EXPORT_ANCHOR_DATE,
        time: '18:25',
        type: 'dinner',
        name: '番茄豆腐菌菇汤面',
        tags: ['homemade'],
        cost: 16,
        image: VISUAL_MEAL_PHOTO_LANDSCAPE_DATA_URL,
        createdAt: now,
        updatedAt: now,
      },
    ],
    journal: richMarkdownJournal,
  };
};

export const buildVisualWeeklyExportVariantProps = (
  variant: WeeklyExportVisualVariant = 'default',
): WeeklySummaryExportProps => {
  if (variant === 'default') {
    return buildVisualWeeklyExportProps();
  }

  if (variant === 'snapshot-zero') {
    return {
      startDate: '2026-12-14',
      endDate: '2026-12-20',
      logicalToday: VISUAL_EXPORT_ANCHOR_DATE,
      stats: {
        totalFocus: 0,
        avgFocus: 0,
        completionRate: '0%',
        completionDetail: '0/0 项',
      },
      dailyFocus: Array.from({ length: 7 }, (_, idx) => ({
        date: `2026-12-${String(14 + idx).padStart(2, '0')}`,
        value: 0,
        label: ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'][idx]!,
      })),
      tagDistribution: [],
      habits: [],
      sleepStats: undefined,
      dietStats: undefined,
      progressTasks: [],
      reviewContent: '',
      nextWeekPlan: '',
      usedSnapshotFallback: true,
    };
  }

  // heavy-tags-100h: ≥100h 总专注 + 8 个专注标签合并「其他」+ 三态习惯矩阵（done/missed/not_due）+ 睡眠无评分态 + 非精确复盘信范围标注
  const dailyFocus = [
    { date: '2026-12-21', value: 930, label: '星期一' },
    { date: '2026-12-22', value: 960, label: '星期二' },
    { date: '2026-12-23', value: 900, label: '星期三' },
    { date: '2026-12-24', value: 990, label: '星期四' },
    { date: '2026-12-25', value: 930, label: '星期五' },
    { date: '2026-12-26', value: 900, label: '星期六' },
    { date: '2026-12-27', value: 900, label: '星期日' },
  ];
  const totalFocus = dailyFocus.reduce((sum, item) => sum + item.value, 0); // 6510 min = 108h 30min

  return {
    ...buildVisualWeeklyExportProps(),
    logicalToday: VISUAL_EXPORT_ANCHOR_DATE,
    stats: {
      totalFocus,
      avgFocus: Math.round(totalFocus / 7),
      completionRate: '91%',
      completionDetail: '41/45 项',
    },
    dailyFocus,
    tagDistribution: [
      { name: '分布式系统', value: 1620 },
      { name: '毕业设计', value: 1380 },
      { name: '算法竞赛', value: 1050 },
      { name: '英语精读', value: 840 },
      { name: '软件工程', value: 660 },
      { name: '数据库调优', value: 420 },
      { name: '论文写作', value: 330 },
      { name: '每日复盘', value: 210 },
    ],
    habits: [
      {
        id: 'wh-tri-1',
        title: '隔日力量训练（三态）',
        completedDays: 3,
        dueDays: 4,
        goal: 1,
        unit: '次',
        dailyStates: ['done', 'not_due', 'done', 'not_due', 'missed', 'not_due', 'done'],
      },
      {
        id: 'wh-tri-2',
        title: '工作日早起读书',
        completedDays: 4,
        dueDays: 5,
        goal: 1,
        unit: '次',
        dailyStates: ['done', 'done', 'missed', 'done', 'done', 'not_due', 'not_due'],
      },
      {
        id: 'wh-tri-3',
        title: '每日温水打卡',
        completedDays: 6,
        dueDays: 7,
        goal: 1,
        unit: '次',
        dailyStates: ['done', 'done', 'done', 'done', 'done', 'missed', 'done'],
      },
    ],
    sleepStats: {
      avgDuration: 438,
      avgQuality: null,
      totalRecords: 6,
      influence: {
        positive: [{ name: '睡前阅读', impact: 11.4 }],
        negative: [{ name: '深夜加餐', impact: -9.2 }],
      },
    },
    aiReflection: {
      observations: [
        {
          dimension: '高强度冲刺',
          status: '数据充分 · 结论',
          text: '本周累计投入超过 108 小时，前五项主题占总时长 85%，剩余三项自动归入「其他」保持图例整洁。',
          evidence: '依据：8 类专注标签自动收敛为 5+1 扇区，环形图中心自动切换紧凑字号。',
        },
      ],
      action: '下周将隔日训练与睡眠评分重新补齐',
      actionAccepted: false,
      encouragement: '冲刺周节奏极稳，记得留出恢复缓冲。',
      windowStart: '2026-12-19',
      windowEnd: '2026-12-25',
      isExactMatch: false,
    },
  };
};

export const buildVisualMonthlyExportVariantProps = (
  variant: MonthlyExportVisualVariant = 'default',
): MonthlySummaryExportProps => {
  if (variant === 'default') {
    return buildVisualMonthlyExportProps();
  }

  // odd-peak: 峰值恰好 180 min（3h），校验 AreaTrendChart 中位刻度渲染 1.5h 而非错误取整 2h
  const valsOdd = [
    60, 120, 150, 90, 180, 110, 75, 135, 165, 95,
    180, 125, 80, 50, 140, 170, 115, 100, 180, 130,
    70, 105, 155, 175, 120, 145, 90, 115, 160, 135, 110,
  ];
  const dailyFocus = valsOdd.map((v, idx) => {
    const d = String(idx + 1).padStart(2, '0');
    return { date: `2026-12-${d}`, value: v, label: `12/${d}` };
  });
  const totalFocus = valsOdd.reduce((sum, v) => sum + v, 0);
  return {
    ...buildVisualMonthlyExportProps(),
    logicalToday: VISUAL_EXPORT_ANCHOR_DATE,
    stats: {
      totalFocus,
      avgFocus: Math.round(totalFocus / 31),
      completionRate: '84%',
      completionDetail: '68/81 项',
    },
    dailyFocus,
    sleepStats: {
      avgDuration: 458,
      avgQuality: null,
      totalRecords: 24,
    },
  };
};

export const buildVisualRangeExportVariantProps = (
  variant: RangeExportVisualVariant = 'default',
  spanDays: 8 | 20 | 365 = 8,
): RangeSummaryExportProps => {
  if (variant === 'default') {
    return buildVisualRangeExportProps(spanDays);
  }

  if (variant === 'compact-12d') {
    // 12 天（11–14 天紧凑习惯矩阵）+ 三态 dailyStates + 奇数小时峰值 180min（3h -> 1.5h）
    const vals12 = [90, 150, 120, 180, 75, 135, 165, 110, 180, 95, 140, 125];
    const dailyFocus = vals12.map((v, idx) => {
      const day = 14 + idx;
      const dStr = `2026-12-${String(day).padStart(2, '0')}`;
      return { date: dStr, value: v, label: `12/${day}` };
    });
    const totalFocus = vals12.reduce((sum, v) => sum + v, 0);
    return {
      startDate: '2026-12-14',
      endDate: '2026-12-25',
      logicalToday: VISUAL_EXPORT_ANCHOR_DATE,
      stats: {
        totalFocus,
        avgFocus: Math.round(totalFocus / 12),
        completionRate: '88%',
        completionDetail: '29/33 项',
      },
      dailyFocus,
      tagDistribution: [
        { name: '分布式系统', value: 520 },
        { name: '毕业设计', value: 410 },
        { name: '英语六级', value: 260 },
        { name: '算法题', value: 180 },
        { name: '软件工程', value: 110 },
        { name: '复盘整理', value: 55 },
        { name: '杂项阅读', value: 30 },
      ],
      habits: [
        {
          id: 'rh-12d-1',
          title: '早起温水（12天紧凑）',
          completedDays: 9,
          dueDays: 10,
          totalDays: 12,
          goal: 1,
          unit: '次',
          dailyStates: ['done', 'done', 'not_due', 'done', 'missed', 'done', 'done', 'done', 'not_due', 'done', 'done', 'done'],
        },
        {
          id: 'rh-12d-2',
          title: '隔日拉伸训练',
          completedDays: 5,
          dueDays: 6,
          totalDays: 12,
          goal: 1,
          unit: '次',
          dailyStates: ['done', 'not_due', 'done', 'not_due', 'missed', 'not_due', 'done', 'not_due', 'done', 'not_due', 'done', 'not_due'],
        },
      ],
      sleepStats: { avgDuration: 454, avgQuality: 4.1, totalRecords: 12 },
      dietStats: { totalWater: 21400, avgWater: 1783, totalMeals: 34, takeoutRate: 15, totalCost: 540 },
      progressTasks: VISUAL_PROJECT_TASKS,
      startOfWeek: 1,
    };
  }

  if (variant === 'single-point') {
    // 16 天月视图区间 + 仅 1 个有效专注数据点（180min = 3h -> 中位刻度 1.5h）
    const dailyFocus = [
      { date: '2026-12-25', value: 180, label: '12/25' },
    ];
    return {
      startDate: '2026-12-10',
      endDate: '2026-12-25',
      logicalToday: VISUAL_EXPORT_ANCHOR_DATE,
      stats: {
        totalFocus: 180,
        avgFocus: 11,
        completionRate: '100%',
        completionDetail: '1/1 项',
      },
      dailyFocus,
      tagDistribution: [{ name: '单点冲刺', value: 180 }],
      habits: [
        { id: 'rh-sp-1', title: '单点习惯验证', completedDays: 1, dueDays: 16, totalDays: 16, goal: 1, unit: '次' },
      ],
      sleepStats: { avgDuration: 450, avgQuality: null, totalRecords: 1 },
      dietStats: undefined,
      progressTasks: [],
      startOfWeek: 1,
    };
  }

  // zero: 8 天全零态区间总结
  return {
    startDate: '2026-12-18',
    endDate: '2026-12-25',
    logicalToday: VISUAL_EXPORT_ANCHOR_DATE,
    stats: {
      totalFocus: 0,
      avgFocus: 0,
      completionRate: '0%',
      completionDetail: '0/0 项',
    },
    dailyFocus: Array.from({ length: 8 }, (_, idx) => ({
      date: `2026-12-${String(18 + idx).padStart(2, '0')}`,
      value: 0,
      label: `12/${18 + idx}`,
    })),
    tagDistribution: [],
    habits: [],
    sleepStats: undefined,
    dietStats: undefined,
    progressTasks: [],
    startOfWeek: 1,
  };
};
