// AI 助手评测种子数据（临时评测脚本，不属于应用功能代码）。
// 「今天」固定为 2026-10-12（周一），与评测执行日一致。
// 全部集合齐全但只填充评测需要的记录，业务读路径均基于此快照。

const D = (date) => date; // 日期均为 YYYY-MM-DD 字符串
const iso = (date, time = '12:00') => `${date}T${time}:00+08:00`;

const task = (id, title, planDate, status = 'todo', extra = {}) => ({
  id,
  title,
  status,
  planDate: D(planDate),
  dateMode: 'single',
  startDate: D(planDate),
  quadrant: 'q2',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: iso('2026-10-01', '09:00'),
  updatedAt: iso('2026-10-01', '09:00'),
  deletedAt: null,
  ...extra,
});

export const buildSeedDb = () => ({
  tasks: [
    task('t01', '晨间阅读', '2026-10-12', 'completed'),
    task('t02', '写日报', '2026-10-12'),
    task('t03', '整理错题本', '2026-10-12', 'todo', { scene: 'study' }),
    task('t04', '英语听力练习', '2026-10-16', 'todo', { scene: 'study' }),
    task('t05', '高数作业', '2026-10-14', 'todo', { scene: 'study' }),
    task('t06', '数据库作业', '2026-10-14', 'todo', { scene: 'study' }),
    task('t07', '实验报告', '2026-10-15', 'todo', { scene: 'study' }),
    task('t08', '统计页数据导出', '2026-10-12'),
    task('t09', '统计数据备份导出', '2026-10-12'),
    task('t10', '班会', '2026-10-13'),
    task('t11', '买礼物', '2026-10-13'),
    task('t12', '数据库课程设计', '2026-10-14', 'todo', { scene: 'study' }),
  ],
  taskOccurrences: [],
  habits: [
    {
      id: 'h1', title: '早起', type: 'boolean', goal: 1, unit: '次',
      frequency: { type: 'daily' }, timeOfDay: 'morning', icon: 'Sun', color: '#f59e0b',
      archived: false, createdAt: iso('2026-09-01'), updatedAt: iso('2026-09-01'), deletedAt: null,
    },
    {
      id: 'h2', title: '运动', type: 'time', goal: 30, unit: '分钟',
      frequency: { type: 'weekly', days: [1, 3, 5] }, timeOfDay: 'evening', icon: 'Run', color: '#10b981',
      archived: false, createdAt: iso('2026-09-01'), updatedAt: iso('2026-09-01'), deletedAt: null,
    },
    {
      id: 'h3', title: '背单词', type: 'count', goal: 50, unit: '个',
      frequency: { type: 'daily' }, timeOfDay: 'any', icon: 'Book', color: '#3b82f6',
      archived: false, createdAt: iso('2026-09-01'), updatedAt: iso('2026-09-01'), deletedAt: null,
    },
  ],
  habitRecords: [],
  focusLogs: [
    {
      id: 'f1', date: '2026-10-12', startTime: '14:00', endTime: '16:00',
      duration: 120, tag: '学习', content: '图书馆自习',
      createdAt: iso('2026-10-12', '16:00'), updatedAt: iso('2026-10-12', '16:00'), deletedAt: null,
    },
  ],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-10-01': { date: '2026-10-01', lifeLog: '国庆假期第一天，和朋友去了长城，人很多但风景很好。', updatedAt: iso('2026-10-01', '22:00') },
    '2026-10-07': { date: '2026-10-07', lifeLog: '下午在图书馆自习三个小时，把数据库作业推进了一半。', updatedAt: iso('2026-10-07', '22:00') },
    '2026-10-11': { date: '2026-10-11', lifeLog: '周末收拾了房间，下午跑了三公里，状态不错。', updatedAt: iso('2026-10-11', '22:00') },
  },
  dailyStats: [],
  courses: [
    {
      id: 'c1', name: '数据库', teacher: '王老师', color: '#3b82f6',
      schedule: [{ id: 'cs1', dayOfWeek: 3, startTime: '08:00', endTime: '09:35', weekType: 'all', startWeek: 1, endWeek: 16 }],
      semesterId: 'sem1', createdAt: iso('2026-09-07'), updatedAt: iso('2026-09-07'), deletedAt: null,
    },
    {
      id: 'c2', name: '大学英语', teacher: '李老师', color: '#10b981',
      schedule: [{ id: 'cs2', dayOfWeek: 5, startTime: '10:00', endTime: '11:35', weekType: 'all', startWeek: 1, endWeek: 16 }],
      semesterId: 'sem1', createdAt: iso('2026-09-07'), updatedAt: iso('2026-09-07'), deletedAt: null,
    },
  ],
  courseExceptions: [],
  semesters: [
    {
      id: 'sem1', name: '2026 秋季学期', startDate: '2026-09-07', endDate: '2027-01-10',
      createdAt: iso('2026-09-07'), updatedAt: iso('2026-09-07'),
    },
  ],
  weeklyReviews: [
    {
      id: 'wr1', startDate: '2026-10-05', endDate: '2026-10-11',
      content: '上周完成了英语听力打卡五次，数据库作业推进过半；睡眠整体在 23:30 前后。',
      createdAt: iso('2026-10-11', '21:00'), updatedAt: iso('2026-10-11', '21:00'),
    },
  ],
  sleepRecords: [
    {
      id: 's1', date: '2026-10-11', bedTime: '23:20', wakeTime: '06:50', duration: 450, quality: 4,
      tags: [], sleepLatencyMinutes: 20, nightAwakenings: 1, wakeEnergy: 4, naps: [],
      createdAt: iso('2026-10-11', '08:00'), updatedAt: iso('2026-10-11', '08:00'), deletedAt: null,
    },
    {
      id: 's2', date: '2026-10-10', bedTime: '22:50', wakeTime: '06:40', duration: 470, quality: 5,
      tags: [], createdAt: iso('2026-10-10', '08:00'), updatedAt: iso('2026-10-10', '08:00'), deletedAt: null,
    },
    {
      id: 's3', date: '2026-10-09', bedTime: '00:30', wakeTime: '07:30', duration: 420, quality: 3,
      tags: [], sleepLatencyMinutes: 35, nightAwakenings: 2, wakeEnergy: 2,
      createdAt: iso('2026-10-09', '08:00'), updatedAt: iso('2026-10-09', '08:00'), deletedAt: null,
    },
    {
      id: 's4', date: '2026-10-08', bedTime: '23:00', wakeTime: '06:50', duration: 470, quality: 4,
      tags: [], createdAt: iso('2026-10-08', '08:00'), updatedAt: iso('2026-10-08', '08:00'), deletedAt: null,
    },
    {
      id: 's5', date: '2026-10-07', bedTime: '23:40', wakeTime: '07:10', duration: 450, quality: 3,
      tags: [], createdAt: iso('2026-10-07', '08:00'), updatedAt: iso('2026-10-07', '08:00'), deletedAt: null,
    },
    {
      id: 's6', date: '2026-09-30', bedTime: '23:10', wakeTime: '07:00', duration: 470, quality: 4,
      tags: [], createdAt: iso('2026-09-30', '08:00'), updatedAt: iso('2026-09-30', '08:00'), deletedAt: null,
    },
    {
      id: 's7', date: '2026-10-01', bedTime: '23:30', wakeTime: '07:20', duration: 470, quality: 4,
      tags: [], createdAt: iso('2026-10-01', '08:00'), updatedAt: iso('2026-10-01', '08:00'), deletedAt: null,
    },
    {
      id: 's8', date: '2026-10-02', bedTime: '00:10', wakeTime: '07:40', duration: 450, quality: 3,
      tags: [], createdAt: iso('2026-10-02', '08:00'), updatedAt: iso('2026-10-02', '08:00'), deletedAt: null,
    },
  ],
  dietRecords: [
    {
      id: 'd1', date: '2026-10-12', time: '12:10', type: 'lunch', name: '食堂套餐',
      tags: ['canteen'], feeling: 'full', cost: 15,
      createdAt: iso('2026-10-12', '12:30'), updatedAt: iso('2026-10-12', '12:30'), deletedAt: null,
    },
    {
      id: 'd2', date: '2026-10-07', time: '12:20', type: 'lunch', name: '麻辣香锅',
      tags: ['spicy', 'canteen'], feeling: 'stuffed', cost: 22,
      createdAt: iso('2026-10-07', '12:40'), updatedAt: iso('2026-10-07', '12:40'), deletedAt: null,
    },
    {
      id: 'd3', date: '2026-10-08', time: '08:05', type: 'breakfast', name: '豆浆油条',
      tags: ['canteen'], cost: 8,
      createdAt: iso('2026-10-08', '08:20'), updatedAt: iso('2026-10-08', '08:20'), deletedAt: null,
    },
    {
      id: 'd4', date: '2026-10-09', time: '12:15', type: 'lunch', name: '番茄牛肉面',
      tags: ['canteen'], cost: 18,
      createdAt: iso('2026-10-09', '12:30'), updatedAt: iso('2026-10-09', '12:30'), deletedAt: null,
    },
    {
      id: 'd5', date: '2026-10-01', time: '12:30', type: 'lunch', name: '景区快餐',
      tags: ['other'], cost: 20,
      createdAt: iso('2026-10-01', '13:00'), updatedAt: iso('2026-10-01', '13:00'), deletedAt: null,
    },
  ],
  dietFavorites: [],
  waterRecords: [
    {
      id: 'w1', date: '2026-10-12', amount: 1200, goal: 2000, goalUpdatedAt: iso('2026-10-12'),
      intakes: [
        { intakeId: 'wi1', time: '08:10', amount: 300, createdAt: iso('2026-10-12', '08:10') },
        { intakeId: 'wi2', time: '10:40', amount: 400, createdAt: iso('2026-10-12', '10:40') },
        { intakeId: 'wi3', time: '14:20', amount: 500, createdAt: iso('2026-10-12', '14:20') },
      ],
      createdAt: iso('2026-10-12'), updatedAt: iso('2026-10-12', '14:20'), deletedAt: null,
    },
    {
      id: 'w2', date: '2026-10-08', amount: 1500, goal: 2000, goalUpdatedAt: iso('2026-10-08'),
      intakes: [
        { intakeId: 'wi4', time: '09:00', amount: 700, createdAt: iso('2026-10-08', '09:00') },
        { intakeId: 'wi5', time: '15:00', amount: 800, createdAt: iso('2026-10-08', '15:00') },
      ],
      createdAt: iso('2026-10-08'), updatedAt: iso('2026-10-08', '15:00'), deletedAt: null,
    },
    {
      id: 'w3', date: '2026-10-09', amount: 900, goal: 2000, goalUpdatedAt: iso('2026-10-09'),
      intakes: [
        { intakeId: 'wi6', time: '11:00', amount: 500, createdAt: iso('2026-10-09', '11:00') },
        { intakeId: 'wi7', time: '16:00', amount: 400, createdAt: iso('2026-10-09', '16:00') },
      ],
      createdAt: iso('2026-10-09'), updatedAt: iso('2026-10-09', '16:00'), deletedAt: null,
    },
  ],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: {},
});
