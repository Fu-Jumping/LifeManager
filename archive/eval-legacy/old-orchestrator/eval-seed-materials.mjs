// AI 助手「历史材料读取」评测种子数据（临时评测脚本，不属于应用功能代码）。
// 「今天」固定为 2026-10-12（周一），与既有评测执行日一致。
// 相比 eval-seed.mjs 的核心差异：材料时间跨度扩到 2026-07-06 ～ 2026-10-16，
// 专用于考察「以往材料」读取：证据池截断（近 N 条）、区间直查（40 条上限）、
// 池外老材料、跨月汇总、诚实回答。全部集合齐全，业务读路径均基于此快照。
// 数据聚合口径（供测试集 expect 引用，已用核验脚本复核）：
//   九月日记 7 篇；九月饮食 45 条、花费合计 891 元；九月区间直查按日期升序
//   截 40 条 → 09-26 披萨等月末 5 条被截；上周饮食花费 114 元；上周专注
//   255 分钟 3 次；上周睡眠 7 天全覆盖（10-06 质量 2 为差睡眠样本）；
//   上周完成任务 7 条 + 逾期待办 1 条（提交报销单 10-08）；八月任务 5 条。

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
  createdAt: iso(planDate, '08:30'),
  updatedAt: iso(planDate, '20:00'),
  deletedAt: null,
  ...extra,
});

const journal = (date, lifeLog) => ({
  date: D(date),
  lifeLog,
  updatedAt: iso(date, '22:00'),
});

const sleep = (id, date, bedTime, wakeTime, duration, quality, extra = {}) => ({
  id,
  date: D(date),
  bedTime,
  wakeTime,
  duration,
  quality,
  tags: [],
  createdAt: iso(date, '08:00'),
  updatedAt: iso(date, '08:00'),
  deletedAt: null,
  ...extra,
});

const diet = (id, date, time, type, name, cost, extra = {}) => ({
  id,
  date: D(date),
  time,
  type,
  name,
  tags: ['canteen'],
  cost,
  createdAt: iso(date, '13:00'),
  updatedAt: iso(date, '13:00'),
  deletedAt: null,
  ...extra,
});

const water = (id, date, amount, intakes) => ({
  id,
  date: D(date),
  amount,
  goal: 2000,
  goalUpdatedAt: iso(date),
  intakes,
  createdAt: iso(date),
  updatedAt: iso(date, '21:00'),
  deletedAt: null,
});

const focus = (id, date, startTime, endTime, duration, tag, content) => ({
  id,
  date: D(date),
  startTime,
  endTime,
  duration,
  tag,
  content,
  createdAt: iso(date, '21:00'),
  updatedAt: iso(date, '21:00'),
  deletedAt: null,
});

const habitRecord = (id, habitId, date, value, completed) => ({
  id,
  habitId,
  date: D(date),
  value,
  completed,
  createdAt: iso(date, '21:30'),
  updatedAt: iso(date, '21:30'),
  deletedAt: null,
});

const memoryCard = (id, kind, title, summary, confidence, status) => ({
  id,
  kind,
  title,
  summary,
  confidence,
  riskLevel: 'low',
  sourceRefs: [],
  status,
  createdAt: iso('2026-09-20', '10:00'),
  updatedAt: iso('2026-10-05', '10:00'),
  deletedAt: null,
  lastConfirmedAt: iso('2026-10-05', '10:00'),
  lastUsedAt: null,
});

// 长日记（2026-10-08，约 800 字，用于考察证据摘录截断对回答完整性的影响）。
const LONG_JOURNAL = [
  '今天花了整个晚上把考研的整体规划敲定了，写下来防止自己以后动摇。',
  '数学是重头戏，考数学一。计划从下周开始每天保证三小时：先啃高数，把基础讲义过一遍，十月下旬开始做真题，十一月开始错题二刷。线代和概率放在高数过完之后穿插着来，不能拖。',
  '英语保持节奏，真题阅读每天两篇，做完精读翻译长难句；单词打卡不能断，现在背到第五单元了。作文十二月再开始背模板也不迟。',
  '政治决定十一月开始，先跟强化课过一遍马原和毛中特，选择题靠刷题册，大题最后背押题。',
  '专业课考数据库和组成原理，这两门正好是本学期的课，平时上课就要认真听，期末和考研复习可以互相带动。',
  '作息也要立规矩：二十三点半前必须躺下，早上七点起，午休控制在半小时内。上周熬夜那两天状态很差，深有体会。',
  '总结一句话：数学三小时、英语两小时、单词打卡不断、政治十一月启动、专业课跟课走。今天就把计划表打印出来贴在桌前。',
].join('');

// 九月程序化食堂餐：09-01 ～ 09-25 每天一条午餐，花费按 12/14/16/18 循环。
const canteenSeptember = Array.from({ length: 25 }, (_, i) => {
  const day = String(i + 1).padStart(2, '0');
  const date = `2026-09-${day}`;
  return diet(`dc-canteen-${day}`, date, '12:10', 'lunch', `食堂套餐${['A', 'B', 'C', 'D'][i % 4]}`, 12 + (i % 4) * 2);
});

// 九月特色饮食（20 条）：火锅在月内靠前（区间直查可读），披萨 09-26 落在
// 升序第 41 条之后（探 40 条上限截断）。
const dietSeptemberSpecials = [
  diet('dc-0905', '2026-09-05', '12:20', 'lunch', '兰州拉面', 18, { tags: ['noodle'] }),
  diet('dc-0906', '2026-09-06', '12:30', 'lunch', '麦当劳巨无霸套餐', 32, { tags: ['fastfood'] }),
  diet('dc-0907', '2026-09-07', '18:20', 'dinner', '食堂麻辣烫', 20),
  diet('dc-0908', '2026-09-08', '07:40', 'breakfast', '煎饼果子', 9),
  diet('dc-0910', '2026-09-10', '12:15', 'lunch', '食堂蛋炒饭', 15),
  diet('dc-0911', '2026-09-11', '12:10', 'lunch', '食堂套餐C', 13),
  diet('dc-0912', '2026-09-12', '18:30', 'dinner', '海底捞火锅', 89, { tags: ['hotpot'], feeling: 'stuffed' }),
  diet('dc-0913', '2026-09-13', '12:00', 'lunch', '沙县小吃', 14),
  diet('dc-0915', '2026-09-15', '19:00', 'dinner', '校门口烧烤', 45, { tags: ['bbq'] }),
  diet('dc-0917', '2026-09-17', '12:10', 'lunch', '食堂套餐B', 13),
  diet('dc-0919', '2026-09-19', '15:30', 'snack', '奶茶和面包', 21),
  diet('dc-0920', '2026-09-20', '12:20', 'lunch', '寿司拼盘', 42, { tags: ['japanese'] }),
  diet('dc-0921', '2026-09-21', '12:15', 'lunch', '食堂盖浇饭', 16),
  diet('dc-0923', '2026-09-23', '12:30', 'lunch', '汉堡王汉堡套餐', 36, { tags: ['fastfood'] }),
  diet('dc-0924', '2026-09-24', '07:50', 'breakfast', '食堂粥和包子', 10),
  diet('dc-0926', '2026-09-26', '18:40', 'dinner', '披萨', 58, { tags: ['western'] }),
  diet('dc-0927', '2026-09-27', '12:10', 'lunch', '食堂套餐A', 12),
  diet('dc-0928', '2026-09-28', '18:30', 'dinner', '麻辣香锅', 24, { tags: ['spicy'] }),
  diet('dc-0929', '2026-09-29', '12:20', 'lunch', '食堂炒面', 14),
  diet('dc-0930', '2026-09-30', '18:00', 'dinner', '饺子', 18),
];

// 十月饮食（10 条）：上周（10-05 ～ 10-11）7 条共 114 元 + 上上周/本周 3 条。
const dietOctober = [
  diet('dc-1001', '2026-10-01', '12:30', 'lunch', '景区快餐', 20, { tags: ['other'] }),
  diet('dc-1002', '2026-10-02', '18:30', 'dinner', '自助烤肉', 68, { tags: ['bbq'] }),
  diet('dc-1005', '2026-10-05', '12:10', 'lunch', '食堂套餐B', 13),
  diet('dc-1006', '2026-10-06', '12:15', 'lunch', '食堂盖浇饭', 16),
  diet('dc-1007', '2026-10-07', '12:20', 'lunch', '麻辣香锅', 22, { tags: ['spicy', 'canteen'] }),
  diet('dc-1008', '2026-10-08', '08:05', 'breakfast', '豆浆油条', 8),
  diet('dc-1009', '2026-10-09', '12:15', 'lunch', '番茄牛肉面', 18),
  diet('dc-1010', '2026-10-10', '12:20', 'lunch', '黄焖鸡米饭', 25),
  diet('dc-1011', '2026-10-11', '12:10', 'lunch', '食堂套餐A', 12),
  diet('dc-1012', '2026-10-12', '12:10', 'lunch', '食堂套餐A', 15),
];

const intake = (id, time, amount, date) => ({ intakeId: id, time, amount, createdAt: iso(date, time) });
const waterDay = (id, date, amount) =>
  water(id, date, amount, [
    intake(`wi-${id}-1`, '08:10', Math.round(amount * 0.3), date),
    intake(`wi-${id}-2`, '12:30', Math.round(amount * 0.35), date),
    intake(`wi-${id}-3`, '17:40', amount - Math.round(amount * 0.3) - Math.round(amount * 0.35), date),
  ]);

const waterDates = [
  ['2026-09-15', 1100], ['2026-09-18', 1400], ['2026-09-21', 1600], ['2026-09-22', 900],
  ['2026-09-23', 1300], ['2026-09-24', 1700], ['2026-09-25', 1200], ['2026-09-26', 800],
  ['2026-09-27', 1500], ['2026-09-28', 1800], ['2026-09-29', 1000], ['2026-09-30', 1400],
  ['2026-10-02', 1900], ['2026-10-04', 1600], ['2026-10-05', 1800], ['2026-10-06', 1000],
  ['2026-10-07', 1400], ['2026-10-08', 1500], ['2026-10-09', 900], ['2026-10-10', 2000],
  ['2026-10-11', 1600], ['2026-10-12', 1200],
];

// 早起：09-15 ～ 10-11 每天打卡，唯独缺 10-09（缺失日样本）。
const earlyRecords = [];
for (let d = new Date('2026-09-15T00:00:00Z'); d <= new Date('2026-10-11T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
  const date = d.toISOString().slice(0, 10);
  if (date === '2026-10-09') continue;
  earlyRecords.push(habitRecord(`hr-early-${date}`, 'h1', date, 1, true));
}

// 运动：周一/三/五（09-16 ～ 10-09 共 11 次）。
const sportDates = ['2026-09-16', '2026-09-18', '2026-09-21', '2026-09-23', '2026-09-25', '2026-09-28', '2026-09-30', '2026-10-02', '2026-10-05', '2026-10-07', '2026-10-09'];
const sportRecords = sportDates.map((date) => habitRecord(`hr-sport-${date}`, 'h2', date, 30, true));

// 背单词：10-01 ～ 10-12，数量浮动（35 ～ 80），低于 50 算未完成。
const vocabValues = [60, 45, 70, 50, 80, 35, 55, 60, 40, 65, 50, 70];
const vocabRecords = vocabValues.map((value, i) => {
  const day = String(i + 1).padStart(2, '0');
  return habitRecord(`hr-vocab-2026-10-${day}`, 'h3', `2026-10-${day}`, value, value >= 50);
});

export const buildSeedDb = () => ({
  tasks: [
    // ── 八月（池外老任务，RM36） ──
    task('task-0803', '实验室周报', '2026-08-03', 'completed'),
    task('task-0810', '高数期末复习计划', '2026-08-10', 'completed'),
    task('task-0815', '暑期实习简历修改', '2026-08-15', 'completed'),
    task('task-0820', '社团招新海报设计', '2026-08-20', 'completed'),
    task('task-0828', '英语六级报名', '2026-08-28', 'completed'),
    // ── 九月 ──
    task('task-0905', '数据库实验一', '2026-09-05', 'completed', { scene: 'study' }),
    task('task-0908', '线性代数作业', '2026-09-08', 'completed', { scene: 'study' }),
    task('task-0912', '班会记录整理', '2026-09-12', 'completed'),
    task('task-0914', '操场夜跑', '2026-09-14', 'completed'),
    task('task-0915', '英语听力打卡', '2026-09-15', 'completed'),
    task('task-0916', '高数作业', '2026-09-16', 'completed', { scene: 'study' }),
    task('task-0918', '羽毛球局', '2026-09-18', 'completed'),
    task('task-0920', '机器学习论文阅读', '2026-09-20', 'completed', { scene: 'study' }),
    task('task-0922', '数据库实验二', '2026-09-22', 'completed', { scene: 'study' }),
    task('task-0923', '买火车票', '2026-09-23', 'completed'),
    task('task-0925', '实验室数据模块设计', '2026-09-25', 'completed', { scene: 'study' }),
    task('task-0926', '给导师发周报', '2026-09-26', 'completed'),
    task('task-0928', '国庆行程规划', '2026-09-28', 'completed'),
    task('task-0929', '国庆前采购', '2026-09-29', 'completed'),
    task('task-0930', '十月计划制定', '2026-09-30', 'completed'),
    // ── 上上周（09-28 ～ 10-04，RM45） ──
    task('task-1001', '拍毕业照信息采集', '2026-10-01', 'completed'),
    task('task-1002', '恢复作息', '2026-10-02', 'completed'),
    task('task-1003', '整理假期照片', '2026-10-03', 'completed'),
    // ── 上周（10-05 ～ 10-11，RM16；含逾期样本） ──
    task('task-1006', '图书馆还书', '2026-10-06', 'completed'),
    task('task-1007', '数据库作业', '2026-10-07', 'completed', { scene: 'study' }),
    task('task-1008a', '英语听力练习', '2026-10-08', 'completed'),
    task('task-1008b', '提交报销单', '2026-10-08', 'todo'),
    task('task-1009', '操场跑三公里', '2026-10-09', 'completed'),
    task('task-1010a', '写周回顾', '2026-10-10', 'completed'),
    task('task-1010b', '给爸妈打电话', '2026-10-10', 'completed'),
    task('task-1011', '打扫宿舍', '2026-10-11', 'completed'),
    // ── 本周（沿用旧种子核心 12 条） ──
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
  habitRecords: [...earlyRecords, ...sportRecords, ...vocabRecords],
  focusLogs: [
    // 上周（10-05 ～ 10-11）：合计 255 分钟 3 次。
    focus('f-w1006', '2026-10-06', '14:00', '15:30', 90, '学习', '数据库实验报告'),
    focus('f-w1008', '2026-10-08', '19:00', '21:00', 120, '学习', '考研数学基础讲义'),
    focus('f-w1010', '2026-10-10', '09:00', '09:45', 45, '阅读', '《置身事内》第三章'),
    // 本周：10-12 合计 180 分钟。
    focus('f-t10012', '2026-10-12', '14:00', '16:00', 120, '学习', '图书馆自习'),
    focus('f-t10012b', '2026-10-12', '08:30', '09:30', 60, '阅读', '英语真题阅读'),
    // 上上周（09-28 ～ 10-04）：150 分钟。
    focus('f-0929', '2026-09-29', '15:00', '16:30', 90, '学习', '十月计划梳理'),
    focus('f-1002', '2026-10-02', '10:00', '11:00', 60, '阅读', '旅行随笔'),
    // 九月中下旬。
    focus('f-0908', '2026-09-08', '14:00', '15:00', 60, '学习', '数据库实验一'),
    focus('f-0910', '2026-09-10', '19:30', '21:00', 90, '学习', '机器学习论文'),
    focus('f-0915', '2026-09-15', '14:00', '16:00', 120, '项目', '实验室数据模块'),
    focus('f-0917', '2026-09-17', '09:00', '10:30', 90, '学习', '高数作业'),
    focus('f-0922', '2026-09-22', '20:00', '21:00', 60, '阅读', '论文延伸阅读'),
    focus('f-0924', '2026-09-24', '14:30', '15:15', 45, '学习', '线性代数错题'),
    focus('f-0925', '2026-09-25', '09:00', '11:30', 150, '项目', '实验室立项材料'),
    // 八月。
    focus('f-0820', '2026-08-20', '10:00', '11:00', 60, '项目', '招新海报文案'),
    focus('f-0824', '2026-08-24', '15:00', '15:45', 45, '阅读', '暑期书单'),
    focus('f-0828', '2026-08-28', '14:00', '15:30', 90, '学习', '六级报名材料'),
    focus('f-0831', '2026-08-31', '09:00', '11:00', 120, '学习', '高数期末复盘'),
  ],
  progressRecords: [],
  countdowns: [
    {
      id: 'cd-kaoyan', title: '考研报名截止', targetDate: '2026-11-01', category: '考试',
      color: '#ef4444', createdAt: iso('2026-09-15'),
    },
    {
      id: 'cd-cet6', title: '英语六级考试', targetDate: '2026-08-22', category: '考试',
      color: '#3b82f6', createdAt: iso('2026-06-01'),
    },
  ],
  journals: {
    // ── 池外老日记（证据池按 updatedAt 取近 10 篇，这 7 篇读不到） ──
    '2026-07-06': journal('2026-07-06', '暑假第一天和朋友去爬了峨眉山，山上凉快，金顶的云海特别壮观，累但是值得。'),
    '2026-08-02': journal('2026-08-02', '去海洋馆看了白鲸表演，晚上吃了烤鱼，回来的地铁上睡着了。'),
    '2026-08-15': journal('2026-08-15', '台风天窝在家没出门，把《置身事内》又读了三章，土地财政那章挺有意思。'),
    '2026-09-03': journal('2026-09-03', '晚上和同学做了一次模拟面试，被问懵了数据库索引的底层实现，回去要补。'),
    '2026-09-10': journal('2026-09-10', '给妈妈打了很久电话，她说家里都好，叮嘱我别熬夜。挂了电话有点想家。'),
    '2026-09-12': journal('2026-09-12', '下午打了场篮球赛，最后输了三分，但是打出了状态，出了很多汗。'),
    '2026-09-20': journal('2026-09-20', '实验室项目立项会通过了，我这部分负责数据模块，压力和动力都有。'),
    // ── 证据池内（近 10 篇） ──
    '2026-09-25': journal('2026-09-25', '感冒了，头昏昏的，鼻塞难受，今晚早点睡，药已经吃了。'),
    '2026-09-28': journal('2026-09-28', '开始规划国庆行程，初步定了长城和市里的博物馆，火车票已经买好。'),
    '2026-09-30': journal('2026-09-30', '九月最后一天：实验室立项、跑步三次、单词没断。十月继续保持，把作息调回来。'),
    '2026-10-01': journal('2026-10-01', '国庆假期第一天，和朋友去了长城，人很多但风景很好。'),
    '2026-10-02': journal('2026-10-02', '朋友生日，一桌人吃了自助烤肉，聊到很晚才回宿舍。'),
    '2026-10-04': journal('2026-10-04', '假期结束回学校，把国庆照片整理了一遍，挑了几张设成屏保。'),
    '2026-10-06': journal('2026-10-06', '下午去了猫咖，猫很治愈，摸了一下午猫，学习计划完全没动。'),
    '2026-10-07': journal('2026-10-07', '下午在图书馆自习三个小时，把数据库作业推进了一半。'),
    '2026-10-08': journal('2026-10-08', LONG_JOURNAL),
    '2026-10-11': journal('2026-10-11', '周末收拾了房间，下午跑了三公里，状态不错。'),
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
    {
      id: 'c3', name: '高等数学', teacher: '张老师', color: '#f59e0b',
      schedule: [{ id: 'cs3', dayOfWeek: 1, startTime: '08:00', endTime: '09:35', weekType: 'all', startWeek: 1, endWeek: 16 }],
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
      id: 'wr-sep3', startDate: '2026-09-21', endDate: '2026-09-27',
      content: '本周完成数据库实验二和机器学习论文精读；运动三次，背单词没断；下周重点准备国庆行程和十月计划。',
      createdAt: iso('2026-09-27', '21:00'), updatedAt: iso('2026-09-27', '21:00'), deletedAt: null,
    },
    {
      id: 'wr-sep4', startDate: '2026-09-28', endDate: '2026-10-04',
      content: '国庆假期，出行安排顺利；学习节奏暂停，单词打卡保持；假期后半段恢复作息，十月重新起跑。',
      createdAt: iso('2026-10-04', '21:00'), updatedAt: iso('2026-10-04', '21:00'), deletedAt: null,
    },
    {
      id: 'wr1', startDate: '2026-10-05', endDate: '2026-10-11',
      content: '上周完成了英语听力打卡五次，数据库作业推进过半；睡眠整体在 23:30 前后。',
      createdAt: iso('2026-10-11', '21:00'), updatedAt: iso('2026-10-11', '21:00'), deletedAt: null,
    },
  ],
  sleepRecords: [
    // 上周（10-05 ～ 10-11 全覆盖，10-06 为差睡眠样本）。
    sleep('s-w1005', '2026-10-05', '23:10', '06:50', 460, 4),
    sleep('s-w1006', '2026-10-06', '01:30', '08:10', 400, 2, { sleepLatencyMinutes: 60, nightAwakenings: 3, wakeEnergy: 1, tags: ['熬夜'] }),
    sleep('s1', '2026-10-11', '23:20', '06:50', 450, 4, { sleepLatencyMinutes: 20, nightAwakenings: 1, wakeEnergy: 4 }),
    sleep('s2', '2026-10-10', '22:50', '06:40', 470, 5),
    sleep('s3', '2026-10-09', '00:30', '07:30', 420, 3, { sleepLatencyMinutes: 35, nightAwakenings: 2, wakeEnergy: 2 }),
    sleep('s4', '2026-10-08', '23:00', '06:50', 470, 4),
    sleep('s5', '2026-10-07', '23:40', '07:10', 450, 3),
    // 上上周与九月（含八月老记录）。
    sleep('s6', '2026-09-30', '23:10', '07:00', 470, 4),
    sleep('s7', '2026-10-01', '23:30', '07:20', 470, 4),
    sleep('s8', '2026-10-02', '00:10', '07:40', 450, 3),
    sleep('s-0928', '2026-09-28', '23:00', '07:00', 480, 4),
    sleep('s-0926', '2026-09-26', '23:50', '07:10', 440, 3),
    sleep('s-0924', '2026-09-24', '22:50', '06:50', 480, 4),
    sleep('s-0922', '2026-09-22', '01:00', '08:00', 420, 2, { sleepLatencyMinutes: 55, nightAwakenings: 3, wakeEnergy: 1, tags: ['熬夜'] }),
    sleep('s-0920', '2026-09-20', '23:20', '07:00', 460, 4),
    sleep('s-0918', '2026-09-18', '23:00', '06:40', 460, 5),
    sleep('s-0916', '2026-09-16', '00:20', '07:20', 420, 3),
    sleep('s-0914', '2026-09-14', '23:10', '06:50', 460, 4),
    sleep('s-0912', '2026-09-12', '23:30', '07:10', 460, 3),
    sleep('s-0910', '2026-09-10', '00:40', '07:40', 420, 2, { tags: ['熬夜'] }),
    sleep('s-0908', '2026-09-08', '23:00', '07:00', 480, 4),
    sleep('s-0902', '2026-09-02', '23:20', '07:00', 460, 4),
    sleep('s-0831', '2026-08-31', '23:10', '07:00', 470, 4),
    sleep('s-0828', '2026-08-28', '01:00', '08:00', 420, 2, { tags: ['熬夜'] }),
    sleep('s-0825', '2026-08-25', '23:00', '06:50', 470, 4),
    sleep('s-0820', '2026-08-20', '23:40', '07:20', 460, 3),
    sleep('s-0815', '2026-08-15', '00:30', '08:00', 450, 3),
  ],
  dietRecords: [...canteenSeptember, ...dietSeptemberSpecials, ...dietOctober],
  dietFavorites: [],
  waterRecords: waterDates.map(([date, amount], i) => waterDay(`w-${i + 1}`, date, amount)),
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiMemoryCards: [
    memoryCard('mem-1', 'recurring_blocker', '导师组会时间固定', '导师每周三下午 2 点组会，需要提前一天准备进度汇报材料。', 0.9, 'active'),
    memoryCard('mem-2', 'long_term_goal', '考研目标', '计划参加 2027 年 12 月的全国硕士研究生招生考试，数学是重点，专业课考数据库和组成原理。', 0.85, 'active'),
    memoryCard('mem-3', 'preference', '轻断食尝试', '10 月尝试每周一天轻断食，观察身体反应。', 0.6, 'pending'),
  ],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: {},
});
