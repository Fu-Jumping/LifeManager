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
  reflectionLetters: [
    {
      id: 'cal-paper-reflection-1',
      weekStart: FIGMA_GREENHOUSE_WEEK_START,
      weekEnd: FIGMA_GREENHOUSE_DATE,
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

export const buildFigmaGreenhouseCalendarPaperQaDb = (): DBData => {
  const calendarDb = buildFigmaGreenhouseCalendarDb();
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

export const buildFigmaGreenhouseCalendarInteractionQaDb = (): DBData => {
  const calendarDb = buildFigmaGreenhouseCalendarDb();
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

export const buildFigmaGreenhouseProjectCompanionDb = (): DBData => {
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
  const calendarDb = buildFigmaGreenhouseCalendarDb();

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

export const buildFigmaGreenhouseTaskManagerDb = (): DBData => {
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
    ...buildFigmaGreenhouseCalendarDb(),
    tasks,
    progressRecords,
    taskOccurrences: [],
  };
};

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

const shiftFixtureDate = (offsetDays: number): string => {
  const date = new Date(`${FIGMA_GREENHOUSE_DATE}T00:00:00.000Z`);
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
    date: FIGMA_GREENHOUSE_DATE,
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
    date: FIGMA_GREENHOUSE_DATE,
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
    date: FIGMA_GREENHOUSE_DATE,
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
  date: FIGMA_GREENHOUSE_DATE,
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

export const buildFigmaGreenhouseHealthDb = (): DBData => ({
  ...buildFigmaGreenhouseCalendarDb(),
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
