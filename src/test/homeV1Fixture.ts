import dayjs from 'dayjs';

import { mergeSettings } from '../shared/settings';
import type {
  DailyWater,
  DBData,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  SleepRecord,
  Task,
  TaskStatus,
} from '../types';

const NOW = '2026-11-23T21:00:00+08:00';

const dateKey = (offset: number): string => dayjs().add(offset, 'day').format('YYYY-MM-DD');

const createTask = (
  overrides: Partial<Task> & Pick<Task, 'id' | 'title'>,
): Task => ({
  status: 'todo' as TaskStatus,
  isDailyPlan: true,
  planDate: dateKey(0),
  timeSpent: 0,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const createSleep = (
  offset: number,
  duration: number,
  quality: SleepRecord['quality'],
): SleepRecord => ({
  id: `home-v1-sleep-${offset}`,
  date: dateKey(offset),
  bedTime: '23:30',
  wakeTime: '13:57',
  duration,
  quality,
  tags: offset === 0 ? ['meditation', 'reading'] : [],
  createdAt: NOW,
  updatedAt: NOW,
});

const createDiet = (
  offset: number,
  time: string,
  type: DietRecord['type'],
  name: string,
): DietRecord => ({
  id: `home-v1-diet-${offset}`,
  date: dateKey(0),
  time,
  type,
  name,
  tags: [],
  createdAt: NOW,
  updatedAt: NOW,
});

const createFocus = (
  offset: number,
  index: number,
  startTime: string,
  endTime: string,
  duration: number,
): FocusLog => ({
  id: `home-v1-focus-${offset}-${index}`,
  date: dateKey(offset),
  startTime,
  endTime,
  duration,
  tag: '学习',
  content: '',
  createdAt: NOW,
  updatedAt: NOW,
});

const waterIntakes = Array.from({ length: 8 }, (_, index) => ({
  intakeId: `home-v1-water-intake-${index}`,
  time: `${String(8 + index * 1.5 | 0).padStart(2, '0')}:00`,
  amount: 200,
  createdAt: NOW,
  updatedAt: NOW,
}));

const createHabit = (
  id: string,
  title: string,
  type: Habit['type'],
  goal: number,
  unit: string,
): Habit => ({
  id,
  title,
  type,
  goal,
  unit,
  frequency: { type: 'daily' },
  timeOfDay: 'any',
  archived: false,
  createdAt: NOW,
  updatedAt: NOW,
});

const createHabitRecord = (
  habit: Habit,
  offset: number,
  value: number,
): HabitRecord => ({
  id: `home-v1-record-${habit.id}-${offset}`,
  habitId: habit.id,
  date: dateKey(offset),
  value,
  completed: value >= habit.goal,
  createdAt: NOW,
  updatedAt: NOW,
});

export const buildHomeV1FixtureDb = (): DBData => {
  const water: DailyWater = {
    id: 'home-v1-water',
    date: dateKey(0),
    amount: 1600,
    goal: 2000,
    goalUpdatedAt: NOW,
    intakes: waterIntakes,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const wakeHabit = createHabit('home-v1-habit-wake', '早起', 'boolean', 1, '次');
  const readHabit = createHabit('home-v1-habit-read', '阅读', 'time', 30, '分钟');
  const runHabit = createHabit('home-v1-habit-run', '1km 校园跑', 'boolean', 1, '次');

  const habitRecords: HabitRecord[] = [
    ...Array.from({ length: 14 }, (_, index) => createHabitRecord(wakeHabit, -index, 1)),
    ...Array.from({ length: 7 }, (_, index) => createHabitRecord(readHabit, -index - 1, 30)),
    ...Array.from({ length: 7 }, (_, index) => createHabitRecord(runHabit, -index - 1, 1)),
  ];

  const journalText = [
    '亲爱的付老师不知道你能不能看出来主页我想整一个纵向的瀑布流布局。简要地说就是卡片在这三列自动排布使纵向的总高度最短。右边可能需要一滚动条。',
    '我经过深思熟虑觉得瀑布流还是不太合适，等我稍微改一改布局。',
    '今日计划和明日目标我觉得本质上是一个东西就放一起了。主页的东西好像就这些了。子任务我没整因为我还没用明白是什么。',
    '种一棵树最好的时间是 10 年前，其次是现在。这个地方我不想放编辑按钮了也没有人想在这么小的地方写东西太憋屈了要写点开写吧这就当个预览得了。',
  ].join('\n\n');

  return {
    tasks: [
      createTask({
        id: 'home-v1-task-lifemanager',
        title: 'LifeManager',
        planDate: dateKey(-1),
        startDate: dateKey(-1),
        endDate: dateKey(0),
        color: '#ec8b09',
      }),
      createTask({
        id: 'home-v1-task-contest',
        title: '职业大赛提交',
        planDate: dateKey(0),
        color: '#fd442f',
      }),
      createTask({
        id: 'home-v1-task-online',
        title: '网课',
        dateMode: 'recurring',
        planDate: dateKey(0),
        startDate: dateKey(-7),
        color: '#926bfd',
        recurringRule: { frequency: 'daily', interval: 1 },
      }),
      createTask({
        id: 'home-v1-task-english',
        title: '英语课演讲',
        planDate: dateKey(7),
        startDate: dateKey(0),
        endDate: dateKey(7),
        color: '#70b450',
      }),
      createTask({
        id: 'home-v1-task-sensory',
        title: '感官科学课演讲',
        planDate: dateKey(15),
        startDate: dateKey(0),
        endDate: dateKey(15),
        color: '#34a360',
      }),
      createTask({
        id: 'home-v1-task-avatar',
        title: '更换群头像',
        planDate: dateKey(10),
        startDate: dateKey(0),
        endDate: dateKey(10),
        color: '#166aff',
        recurringRule: { frequency: 'weekly', interval: 1, byDay: [dayjs().day()] },
      }),
    ],
    taskOccurrences: [],
    habits: [wakeHabit, readHabit, runHabit],
    habitRecords,
    focusLogs: [
      createFocus(0, 0, '08:10', '08:45', 35),
      createFocus(0, 1, '10:05', '10:56', 51),
      createFocus(0, 2, '13:30', '14:20', 50),
      createFocus(0, 3, '16:00', '16:28', 28),
      createFocus(0, 4, '19:00', '20:04', 64),
      createFocus(-1, 0, '09:00', '11:36', 156),
    ],
    progressRecords: [],
    countdowns: [],
    journals: {
      [dateKey(0)]: {
        date: dateKey(0),
        lifeLog: journalText,
        showInLibrary: true,
        updatedAt: `${dateKey(0)}T13:00:00+08:00`,
      },
      [dateKey(-1)]: {
        date: dateKey(-1),
        lifeLog: '昨天写下的记录：把今日总结的骨架先搭起来。',
        showInLibrary: true,
        updatedAt: `${dateKey(-1)}T22:15:00+08:00`,
      },
    },
    dailyStats: [],
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [],
    sleepRecords: [
      createSleep(0, 867, 5),
      createSleep(-1, 448, 4),
      createSleep(-2, 405, 3),
      createSleep(-3, 405, 3),
      createSleep(-4, 405, 4),
      createSleep(-5, 405, 3),
      createSleep(-6, 405, 4),
    ],
    dietRecords: [
      createDiet(0, '07:00', 'breakfast', '吐司和牛奶'),
      createDiet(1, '07:30', 'snack', '咖啡'),
      createDiet(2, '11:52', 'lunch', '汉堡薯条炸鸡'),
      createDiet(3, '14:50', 'snack', '柠檬茶'),
      createDiet(4, '18:00', 'dinner', '火锅和冰淇淋'),
    ],
    dietFavorites: [],
    waterRecords: [water],
    aiChatSessions: [],
    aiChatMessages: [],
    aiActionProposals: [],
    aiActionExecutions: [],
    aiAssistantProfiles: [],
    aiExternalToolConfigs: [],
    settings: mergeSettings({
      general: { username: 'Full-champion' },
      schedule: { dayStartHour: 0 },
      diet: { dailyWaterGoal: 2000 },
      dailySummary: {
        sections: {
          sleep: true,
          focus: true,
          diet: true,
          journal: true,
          tasks: true,
          projectProgress: false,
          habits: true,
          tomorrowTasks: false,
        },
      },
    }),
  };
};
