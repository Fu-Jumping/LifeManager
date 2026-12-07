/**
 * decarding-batch-c-prototype-capture.mjs
 *
 * 对 docs/design/2026-11-29-decarding-prototype.html（去卡片化设计原型）做逐页逐状态截图，
 * 浅色 / 深色两种模式各截一遍，供之后与真实应用同尺寸截图做对比。
 *
 * - 只读原型文件，不写任何应用数据；
 * - 用 Playwright chromium 以 file:// 方式打开原型（独立无头浏览器，不触碰 5173 开发实例）；
 * - 支持参数 --viewport=WxH 指定内容区尺寸；之后可用 --page/--state/--mode 截单个状态；
 * - 默认跑法：1440x900 与 1180x860 两种尺寸各跑一遍全部状态；
 * - 输出 artifacts/visual-qa/decarding-batch-c-prototype/：
 *     <page>-<state>-<mode>-<size>.png
 *     prototype-shots.json（每个状态一行，含触发方式与横向滚动检查）
 *     prototype-sample-content.json（原型各页示例内容，供真实应用注入对照数据）
 *     capture-report.json（运行报告：资源加载、控制台错误）
 *
 * 用法示例：
 *   node scripts/visual-qa/decarding-batch-c-prototype-capture.mjs
 *   node scripts/visual-qa/decarding-batch-c-prototype-capture.mjs --viewport=1440x900
 *   node scripts/visual-qa/decarding-batch-c-prototype-capture.mjs --viewport=1440x900 --page=focus --state=default --mode=light
 */

import { chromium } from 'playwright';
import { mkdir, writeFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const PROTOTYPE_PATH = path.join(repoRoot, 'docs', 'design', '2026-11-29-decarding-prototype.html');
const DEFAULT_OUT_DIR = path.join(repoRoot, 'artifacts', 'visual-qa', 'decarding-batch-c-prototype');

/* ---------------- 参数解析 ---------------- */

function parseArgs(argv) {
  const args = { viewport: null, page: null, state: null, mode: null, theme: 'emerald', outDir: null };
  for (const raw of argv) {
    const arg = String(raw);
    if (arg.startsWith('--viewport=')) args.viewport = arg.slice('--viewport='.length);
    else if (arg.startsWith('--page=')) args.page = arg.slice('--page='.length);
    else if (arg.startsWith('--state=')) args.state = arg.slice('--state='.length);
    else if (arg.startsWith('--mode=')) args.mode = arg.slice('--mode='.length);
    else if (arg.startsWith('--theme=')) args.theme = arg.slice('--theme='.length);
    else if (arg.startsWith('--out-dir=')) args.outDir = arg.slice('--out-dir='.length);
    else if (arg === '--help' || arg === '-h') args.help = true;
    else {
      throw new Error(`未知参数：${arg}（支持 --viewport=WxH、--page=、--state=、--mode=、--theme=、--out-dir=）`);
    }
  }
  return args;
}

function parseViewport(spec) {
  const m = /^(\d+)[xX](\d+)$/.exec(spec || '');
  if (!m) throw new Error(`--viewport 需要 WxH 形式（如 1440x900），收到：${spec}`);
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (width < 320 || height < 480 || width > 7680 || height > 4320) {
    throw new Error(`视口尺寸超出合理范围（320..7680 x 480..4320）：${spec}`);
  }
  return { width, height };
}

/* ---------------- 状态清单 ----------------
 * 每个状态描述：所属页面、导航触发、状态动作（真实点击 / showModal）。
 * trigger 字段写入 prototype-shots.json，说明「在原型里怎么触发」。
 */

const PROTO_FILE = 'docs/design/2026-11-29-decarding-prototype.html';

const STATES = [
  // —— 专注时钟 #page-focus-timer ——
  {
    page: 'focus', pageId: 'focus-timer', navId: 'nav-focus-timer', state: 'default',
    trigger: '点左侧栏导航 #nav-focus-timer 进入，保持默认番茄钟待开始态（25:00 · 4 轮）',
    actions: [],
  },
  {
    page: 'focus', pageId: 'focus-timer', navId: 'nav-focus-timer', state: 'stopwatch',
    trigger: '进入专注时钟后点顶栏模式页签「正计时」按钮 [data-focus-mode="stopwatch"]',
    actions: [{ kind: 'click', selector: '[data-focus-mode="stopwatch"]', fallbackDom: true }],
  },
  {
    page: 'focus', pageId: 'focus-timer', navId: 'nav-focus-timer', state: 'countdown',
    trigger: '进入专注时钟后点顶栏模式页签「倒计时」按钮 [data-focus-mode="custom"]',
    actions: [{ kind: 'click', selector: '[data-focus-mode="custom"]', fallbackDom: true }],
  },
  {
    page: 'focus', pageId: 'focus-timer', navId: 'nav-focus-timer', state: 'timer-pop',
    trigger: '进入专注时钟后点底部控制坞「计时参数」按钮 #focus-dock-timer（invoker command 展开 #focus-timer-pop 浮层）',
    actions: [
      { kind: 'click', selector: '#focus-dock-timer' },
      { kind: 'wait-open', selector: '#focus-timer-pop', expect: 'popover', timeout: 4000 },
    ],
  },
  {
    page: 'focus', pageId: 'focus-timer', navId: 'nav-focus-timer', state: 'manual-dialog',
    trigger: '进入专注时钟后点左栏「最近专注」标题行的「补录」按钮（commandfor="focus-manual-dialog" show-modal，打开 #focus-manual-dialog）',
    actions: [
      { kind: 'click', selector: 'button[commandfor="focus-manual-dialog"][command="show-modal"]' },
      { kind: 'wait-open', selector: '#focus-manual-dialog', openAttr: 'open', timeout: 4000 },
    ],
  },
  {
    page: 'focus', pageId: 'focus-timer', navId: 'nav-focus-timer', state: 'immersive',
    trigger: '进入专注时钟后点顶栏右侧「进入全屏专注」按钮 #focus-immersive-btn（切 is-immersive 禅意布局；无头浏览器不真正请求系统全屏）',
    actions: [
      { kind: 'click', selector: '#focus-immersive-btn' },
      { kind: 'wait-class', selector: '#focus-shell', className: 'is-immersive', timeout: 4000 },
    ],
  },

  // —— 健康记录 #page-health ——
  {
    page: 'health', pageId: 'health', navId: 'nav-health', state: 'diet',
    trigger: '点左侧栏导航 #nav-health 进入，保持默认「饮食与饮水」页签',
    actions: [],
  },
  {
    page: 'health', pageId: 'health', navId: 'nav-health', state: 'diet-composer',
    trigger: '饮食与饮水页内聚焦「记录这一餐吃了什么…」输入框 #diet-meal-input，展开补录面板（composer is-open）',
    actions: [
      { kind: 'focus', selector: '#diet-meal-input' },
      { kind: 'wait-class', selector: '#diet-composer', className: 'is-open', timeout: 4000 },
    ],
  },
  {
    page: 'health', pageId: 'health', navId: 'nav-health', state: 'diet-edit',
    trigger: '饮食与饮水页内把鼠标悬停到第一条饮食时间线记录上（.tl-row hover 显出操作区），点「编辑」按钮（.tl-act[data-act="edit"]，进入编辑态、面板展开为「保存修改」）',
    actions: [
      { kind: 'hover', selector: '#diet-list .tl-row' },
      { kind: 'click', selector: '#diet-list .tl-row .tl-act[data-act="edit"]' },
      { kind: 'wait-text', selector: '#diet-submit-btn', text: '保存修改', timeout: 4000 },
    ],
  },
  {
    page: 'health', pageId: 'health', navId: 'nav-health', state: 'sleep',
    trigger: '进入健康记录后点顶栏页签「睡眠作息」按钮 [data-health-section="sleep"]',
    actions: [{ kind: 'click', selector: '[data-health-section="sleep"]' }],
  },
  {
    page: 'health', pageId: 'health', navId: 'nav-health', state: 'sleep-csv',
    trigger: '睡眠作息页内点顶栏右上「导入 CSV」按钮 #health-csv-btn（commandfor="health-csv-dialog" show-modal，打开 #health-csv-dialog）',
    actions: [
      { kind: 'click', selector: '[data-health-section="sleep"]' },
      { kind: 'click', selector: '#health-csv-btn' },
      { kind: 'wait-open', selector: '#health-csv-dialog', openAttr: 'open', timeout: 4000 },
    ],
  },

  // —— 项目陪跑 #page-project ——
  {
    page: 'project', pageId: 'project', navId: 'nav-project', state: 'progress',
    trigger: '点左侧栏导航 #nav-project 进入，保持默认「进度项目」分栏',
    actions: [],
  },
  {
    page: 'project', pageId: 'project', navId: 'nav-project', state: 'habits',
    trigger: '进入项目陪跑后点顶栏页签「习惯打卡」按钮 [data-pc-section="habits"]',
    actions: [{ kind: 'click', selector: '[data-pc-section="habits"]' }],
  },
  {
    page: 'project', pageId: 'project', navId: 'nav-project', state: 'countdowns',
    trigger: '进入项目陪跑后点顶栏页签「重要日子」按钮 [data-pc-section="countdowns"]',
    actions: [{ kind: 'click', selector: '[data-pc-section="countdowns"]' }],
  },
  {
    page: 'project', pageId: 'project', navId: 'nav-project', state: 'edit-dialog',
    trigger: '进度项目分栏内点右侧项目详情面板「编辑项目」按钮 #pc-detail-edit-btn（调用 openPcModal(progress, p1)，打开 #new-project-dialog）',
    actions: [
      { kind: 'click', selector: '#pc-detail-edit-btn' },
      { kind: 'wait-open', selector: '#new-project-dialog', openAttr: 'open', timeout: 4000 },
    ],
  },
  {
    page: 'project', pageId: 'project', navId: 'nav-project', state: 'create-dialog',
    trigger: '进度项目分栏内点顶栏右侧「新建项目」按钮 #pc-new-btn（openPcModal(progress)，打开空白 #new-project-dialog）',
    actions: [
      { kind: 'click', selector: '#pc-new-btn' },
      { kind: 'wait-open', selector: '#new-project-dialog', openAttr: 'open', timeout: 4000 },
    ],
  },

  // —— 数据统计 #page-statistics ——
  {
    page: 'statistics', pageId: 'statistics', navId: 'nav-statistics', state: 'overview-week',
    trigger: '点左侧栏导航 #nav-statistics 进入，保持默认「全部总览 · 本周」',
    actions: [],
  },
  {
    page: 'statistics', pageId: 'statistics', navId: 'nav-statistics', state: 'overview-today',
    trigger: '进入数据统计后点顶栏时间范围页签「今日」按钮 [data-stat-range="today"]',
    actions: [{ kind: 'click', selector: '[data-stat-range="today"]' }],
  },
  {
    page: 'statistics', pageId: 'statistics', navId: 'nav-statistics', state: 'overview-month',
    trigger: '进入数据统计后点顶栏时间范围页签「本月」按钮 [data-stat-range="month"]',
    actions: [{ kind: 'click', selector: '[data-stat-range="month"]' }],
  },
  {
    page: 'statistics', pageId: 'statistics', navId: 'nav-statistics', state: 'overview-year',
    trigger: '进入数据统计后点顶栏时间范围页签「本年」按钮 [data-stat-range="year"]',
    actions: [{ kind: 'click', selector: '[data-stat-range="year"]' }],
  },
  {
    page: 'statistics', pageId: 'statistics', navId: 'nav-statistics', state: 'cat-focus',
    trigger: '数据统计（本周）左侧维度目录点「专注投入」按钮 [data-stat-cat="focus"]（窄视口下左栏自动收起，需先点顶栏「切换统计维度栏」按钮 #stat-toggle-left-btn 展开）',
    actions: [
      { kind: 'open-stat-rail' },
      { kind: 'click', selector: '[data-stat-cat="focus"]' },
    ],
  },
  {
    page: 'statistics', pageId: 'statistics', navId: 'nav-statistics', state: 'cat-sleep',
    trigger: '数据统计（本周）左侧维度目录点「睡眠记录」按钮 [data-stat-cat="sleep"]（窄视口下左栏自动收起，需先点顶栏「切换统计维度栏」按钮 #stat-toggle-left-btn 展开）',
    actions: [
      { kind: 'open-stat-rail' },
      { kind: 'click', selector: '[data-stat-cat="sleep"]' },
    ],
  },
  {
    page: 'statistics', pageId: 'statistics', navId: 'nav-statistics', state: 'export-dialog',
    trigger: '数据统计顶栏右侧点「导出报告」按钮（commandfor="stat-export-dialog" show-modal，打开 #stat-export-dialog）',
    actions: [
      { kind: 'click', selector: 'button[commandfor="stat-export-dialog"][command="show-modal"]' },
      { kind: 'wait-open', selector: '#stat-export-dialog', openAttr: 'open', timeout: 4000 },
    ],
  },
];

/* ---------------- 原型示例内容（整理自原型源码中的示例数据） ----------------
 * 来源：docs/design/2026-11-29-decarding-prototype.html
 *   state.tasks（25463-25471）、focusState（30064-30137）、healthState（31641-31694）、
 *   HEALTH_SLEEP_SEED（31624-31639）、pcState（33273-33301）、
 *   统计页 summary（34315-34349）与 STAT_HEAT_DATA（34196-34212）。
 */

const SAMPLE_CONTENT = {
  _meta: {
    prototype: PROTO_FILE,
    demoDate: '2026-11-29（周日）· 原型固定演示日 HEALTH_BASE { y: 2026, m: 10, d: 29 }，演示时刻 14:38',
    note: '供之后给真实应用注入一一对应的示例数据，再做同尺寸截图对比。颜色为任务/项目标签色（hex）。',
  },
  focus: {
    timerDefaults: { mode: 'pomodoro', digits: '25:00', sub: '预计 21:05 完成本轮', round: '第 1/4 轮', pomodoroMinutes: 25, rounds: 4, breakMinutes: 5, customMinutes: 45 },
    selectedTask: { id: 't1', title: '整理高等数学第三章错题', color: '#2a8851' },
    todayStat: '今日 95 分钟 · 3 次完成',
    growthPop: { 累计次数: 12, 今日次数: 3, 今日分钟: 95 },
    targetTasks: [
      { id: 't1', title: '整理高等数学第三章错题', status: 'in_progress', color: '#2a8851', estMinutes: 60, spentMinutes: 45 },
      { id: 't2', title: '确认纸面版式样板页改造方案', status: 'completed', color: '#1688be', estMinutes: 40, spentMinutes: 40 },
      { id: 't3', title: '英语听力真题与网课复听', status: 'todo', color: '#7950c9', estMinutes: 30, spentMinutes: 0 },
      { id: 't4', title: '提交本周项目进度与复盘行动', status: 'todo', color: '#d98b16', estMinutes: 45, spentMinutes: 15 },
      { id: 't7', title: 'LifeManager 接口联调收尾', status: 'todo', color: '#d92e22', estMinutes: 50, spentMinutes: 10 },
      { id: 't8', title: '英语六级真题冲刺（项目）', status: 'in_progress', color: '#1688be', estMinutes: 300, spentMinutes: 180 },
    ],
    habitTargets: [
      { title: '早起一杯温水（300mL）', unit: '每日一次', color: '#1688be', done: true },
      { title: '英语听力磨耳朵 20 分钟', unit: '学习习惯', color: '#7950c9', done: false },
      { title: '晚间拉伸与眼保健操', unit: '护眼放松', color: '#2a8851', done: false },
    ],
    recentLogs: [
      { date: '11.29', label: '确认纸面版式样板页改造方案', duration: 40 },
      { date: '11.29', label: '整理高等数学第三章错题', duration: 35 },
      { date: '11.28', label: '英语六级真题冲刺', duration: 50 },
    ],
    tracks: ['林间微风（当前 · 65%）', '雨落青石', '图书馆轻响', '壁炉柴火轻爆', '午后咖啡馆低语', '夜航轻音乐 · Piano Study.mp3（本地）'],
    backdrop: '自定义背景（assets/focus-bg-placeholder.jpg）',
    manualDialogPresets: ['15 分钟', '25 分钟', '45 分钟', '60 分钟'],
  },
  health: {
    waterGoalMl: 2000,
    waterByDate: { '2026-11-29': 1400, '2026-11-28': 2100, '2026-11-27': 1800, '2026-11-26': 2000, '2026-11-25': 2200, '2026-11-24': 1600, '2026-11-23': 2000 },
    meals: [
      { date: '2026-11-29', time: '08:10', type: '早餐', name: '全麦吐司 + 温牛奶 + 水煮蛋', feeling: '刚刚好', source: '自制' },
      { date: '2026-11-29', time: '12:25', type: '午餐', name: '黑椒鸡胸肉杂粮碗', feeling: '能量足', source: '食堂' },
      { date: '2026-11-29', time: '15:30', type: '加餐', name: '美式咖啡 + 一小把巴旦木', feeling: '刚刚好', source: '自制' },
      { date: '2026-11-28', time: '08:05', type: '早餐', name: '燕麦酸奶蓝莓碗', feeling: '清淡', source: '自制' },
      { date: '2026-11-28', time: '12:40', type: '午餐', name: '番茄牛腩饭 + 时蔬', feeling: '偏饱', source: '食堂' },
      { date: '2026-11-28', time: '18:40', type: '晚餐', name: '清蒸鲈鱼 + 青菜豆腐汤', feeling: '清淡', source: '堂食' },
      { date: '2026-11-27', time: '08:20', type: '早餐', name: '豆浆 + 玉米 + 煎蛋', feeling: '刚刚好', source: '食堂' },
      { date: '2026-11-27', time: '12:30', type: '午餐', name: '鸡胸肉杂粮便当', feeling: '能量足', source: '外卖' },
      { date: '2026-11-27', time: '19:10', type: '晚餐', name: '菌菇鸡汤面', feeling: '刚刚好', source: '自制' },
      { date: '2026-11-26', time: '12:15', type: '午餐', name: '照烧鸡腿饭', feeling: '偏饱', source: '外卖' },
      { date: '2026-11-26', time: '18:35', type: '晚餐', name: '番茄鸡蛋面（少油）', feeling: '清淡', source: '自制' },
      { date: '2026-11-25', time: '08:00', type: '早餐', name: '燕麦酸奶蓝莓碗', feeling: '清淡', source: '自制' },
      { date: '2026-11-25', time: '12:30', type: '午餐', name: '牛肉荞麦面', feeling: '能量足', source: '食堂' },
      { date: '2026-11-25', time: '18:20', type: '晚餐', name: '虾仁滑蛋 + 西兰花', feeling: '刚刚好', source: '自制' },
      { date: '2026-11-24', time: '08:15', type: '早餐', name: '全麦三明治 + 黑咖啡', feeling: '刚刚好', source: '自制' },
      { date: '2026-11-24', time: '13:05', type: '午餐', name: '日式咖喱鸡排饭', feeling: '偏饱', source: '堂食' },
      { date: '2026-11-23', time: '08:30', type: '早餐', name: '牛奶燕麦粥', feeling: '清淡', source: '自制' },
      { date: '2026-11-23', time: '12:20', type: '午餐', name: '鸡胸肉杂粮便当', feeling: '能量足', source: '外卖' },
      { date: '2026-11-23', time: '18:45', type: '晚餐', name: '冬瓜排骨汤 + 杂粮饭', feeling: '刚刚好', source: '自制' },
    ],
    favorites: ['燕麦酸奶蓝莓碗（早餐·清淡）', '鸡胸肉杂粮便当（午餐·能量足）', '番茄鸡蛋面（少油）（晚餐·刚刚好）', '全麦吐司 + 温牛奶 + 水煮蛋（早餐·刚刚好）', '牛肉荞麦面（午餐·能量足）', '美式咖啡 + 一小把巴旦木（加餐·刚刚好）'],
    feelings: ['刚刚好', '能量足', '清淡', '偏饱'],
    sleepGoalNet: '7h（达标口径：净睡眠 ≥ 7 小时的天数占比）',
    sleepSeed: [
      { date: '2026-11-23', bed: '23:20', wake: '07:00', latency: 10, quality: 5, energy: 5, awakenings: 0, factors: ['日间运动'] },
      { date: '2026-11-24', bed: '00:15', wake: '07:10', latency: 25, quality: 3, energy: 3, awakenings: 2, factors: ['睡前刷屏'] },
      { date: '2026-11-25', bed: '23:30', wake: '07:05', latency: 12, quality: 4, energy: 4, awakenings: 1, factors: ['日间运动'] },
      { date: '2026-11-26', bed: '23:50', wake: '06:50', latency: 15, quality: 4, energy: 4, awakenings: 1, factors: [] },
      { date: '2026-11-27', bed: '23:20', wake: '07:00', latency: 10, quality: 5, energy: 5, awakenings: 0, factors: ['日间运动'] },
      { date: '2026-11-28', bed: '00:15', wake: '07:10', latency: 25, quality: 3, energy: 3, awakenings: 2, factors: ['睡前刷屏'] },
      { date: '2026-11-29', bed: '23:40', wake: '07:00', latency: 15, quality: 4, energy: 4, awakenings: 1, factors: ['睡前阅读'], note: '睡前读了 20 分钟，入睡很快' },
    ],
    sleepKpiDay: { date: '2026-11-29', net: '7h 05m（23:40 入睡 → 07:00 起床，入睡耗时 15m）', compare: '较前一晚 −05m，目标 23:00 入睡 · 实际晚 40m' },
    csvDialog: { vendors: ['华为运动健康', '小米运动健康', '通用表格手动映射'], mockButton: '导入 2 条记录' },
  },
  project: {
    projects: [
      { id: 'p1', title: '英语六级真题冲刺', kind: '计数推进', current: 6, total: 10, unit: '套', step: 1, color: '#1688be', status: 'in_progress', due: '2026-12-12' },
      { id: 'p2', title: '毕设论文初稿撰写', kind: '时长累计', current: 900, total: 1500, unit: '分钟', step: 30, color: '#2a8851', status: 'in_progress', due: '2026-12-28' },
      { id: 'p3', title: '高数错题二刷巩固', kind: '天数坚持', current: 14, total: 14, unit: '天', step: 1, color: '#7950c9', status: 'completed', due: '2026-11-28' },
    ],
    logs: [
      { projectId: 'p1', date: '11.29', delta: '+1 套', note: '完成 2024 年 6 月第一套精读' },
      { projectId: 'p2', date: '11.29', delta: '+60 分钟', note: '补全实验设计第三章' },
      { projectId: 'p3', date: '11.28', delta: '+1 天', note: '全部收口完成' },
    ],
    habits: [
      { title: '早起一杯温水（300mL）', note: '唤醒肠胃，开启晨间状态', freqPerWeek: 7, category: '健康', baseStreak: 5, color: '#1688be', week: [1, 1, 1, 1, 1, 1, 1] },
      { title: '英语听力磨耳朵 20 分钟', note: '精听真题音频并复述要点', freqPerWeek: 7, category: '学习', baseStreak: 0, color: '#7950c9', week: [1, 1, 0, 1, 1, 1, 0] },
      { title: '晚间拉伸与护眼', note: '睡前远离屏幕 15 分钟', freqPerWeek: 5, category: '作息', baseStreak: 0, color: '#2a8851', week: [0, 1, 1, 0, 1, 0, 0] },
    ],
    countdowns: [
      { title: '英语六级全国统考', category: '考试', date: '2026-12-12', motto: '稳步每天一套题', color: '#d92e22' },
      { title: '期末开题答辩', category: '学业', date: '2026-12-26', motto: '结构先于细节', color: '#1688be' },
      { title: '寒假回家', category: '生活', date: '2027-01-18', motto: '好好休息', color: '#2a8851' },
    ],
    editDialogFields: { progress: ['名称', '推进方式（计数推进/时长累计/天数坚持）', '单位', '总量', '单次步长', '截止日期', '色板（默认 #1688be）'] },
  },
  statistics: {
    ranges: { today: '2026.11.29（今天）', week: '2026.11.23 - 11.29', month: '2026 年 11 月', year: '2026 全年' },
    categories: [
      { id: 'all', name: '全部总览', badge: '总表' },
      { id: 'focus', name: '专注投入', badgeWeek: '6.3h' },
      { id: 'tasks', name: '任务完成', badgeWeek: '82%' },
      { id: 'progress', name: '项目与热力图', badgeWeek: '73%' },
      { id: 'habits', name: '习惯坚持', badgeWeek: '25 / 35' },
      { id: 'sleep', name: '睡眠记录', badgeWeek: '7.2h' },
      { id: 'diet', name: '饮食与饮水', badgeWeek: '1.7L' },
    ],
    summaryWeek: { focusMins: 375, focusAvg: 54, focusDelta: '+18%', tomatoes: 15, interrupts: 9, taskRate: '82%', taskDone: 21, taskOverdue: 1, onTime: '76%', avgHandle: 42, avgSleep: '7.2h', avgBed: '23:40', wakeCount: '1.2', sleepScore: '3.8', sleepNights: 7, avgWater: '1680mL', waterDays: '5 / 7 天', habitDone: '25 / 35', habitRate: '71%', projPct: '73%', projPush: 5, dietBadge: '1.7L', snackCount: 2, mealCount: 21 },
    summaryMonth: { focusMins: 1480, tomatoes: 58, taskRate: '79%', taskDone: 84, avgSleep: '7.1h', waterDays: '21 / 29 天', habitDone: '96 / 140', projPct: '76%' },
    summaryYear: { focusMins: 16420, tomatoes: 642, taskRate: '81%', taskDone: 964, avgSleep: '7.2h', waterDays: '248 / 333 天', habitDone: '1180 / 1665', projPct: '82%' },
    heatmap: '近 60 天推进热力图（每日 0-4 级），涉及项目：英语六级真题、毕设论文初稿、高数错题二刷',
    exportDialog: { options: ['本周简洁数据长图（PNG）', '本周统计摘要文本（Markdown）'] },
    weekHighlights: ['专注较上周 +18%', '喝水达标 5 / 7 天', '任务完成率 82%'],
  },
};

/* ---------------- 截图核心 ---------------- */

const protoUrl = (mode, theme) => {
  const fileUrl = `file:///${PROTOTYPE_PATH.replace(/\\/g, '/')}`;
  return `${fileUrl}?mode=${mode}&theme=${theme}`;
};

class CaptureError extends Error {}

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];

async function waitForAssetsSettled(page) {
  await page.waitForFunction(() => document.readyState === 'complete', null, { timeout: 30000 });
  await page.evaluate(async () => {
    await (document.fonts?.ready ?? Promise.resolve());
    const images = [...document.querySelectorAll('img')];
    await Promise.all(images.map((img) => (
      img.complete && img.naturalWidth > 0
        ? Promise.resolve()
        : new Promise((resolve) => { img.addEventListener('load', resolve, { once: true }); img.addEventListener('error', resolve, { once: true }); })
    )));
  });
}

async function checkAssetsLoaded(page) {
  return page.evaluate(() => {
    const broken = [...document.querySelectorAll('img')]
      .filter((img) => !(img.complete && img.naturalWidth > 0))
      .map((img) => img.getAttribute('src'));
    return { brokenImages: broken };
  });
}

async function measureHorizontalScroll(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    const scrollWidth = Math.max(doc.scrollWidth, body ? body.scrollWidth : 0);
    const clientWidth = Math.min(doc.clientWidth, body ? body.clientWidth : doc.clientWidth);
    return { scrollWidth, clientWidth, hScroll: scrollWidth > clientWidth + 1 };
  });
}

async function runStateActions(page, stateDef, logger) {
  for (const action of stateDef.actions) {
    if (action.kind === 'click') {
      const locator = page.locator(action.selector).first();
      try {
        await locator.click({ timeout: 8000 });
      } catch (err) {
        if (action.fallbackDom) {
          // 窄视口下原型左栏浮层可能盖住目标按钮的命中区；DOM click 与真实点击触发同一处理器
          await page.evaluate((selector) => document.querySelector(selector)?.click(), action.selector);
        } else {
          throw err;
        }
      }
    } else if (action.kind === 'open-stat-rail') {
      // 窄视口（统计舞台宽 < 980）下左维度栏自动收起；宽视口下已展开、不能再点（会收起）
      await page.waitForFunction(() => {
        const btn = document.getElementById('stat-toggle-left-btn');
        return Boolean(btn);
      }, null, { timeout: 4000 });
      await page.evaluate(() => {
        const btn = document.getElementById('stat-toggle-left-btn');
        if (btn && btn.getAttribute('aria-expanded') === 'false') btn.click();
      });
      await page.locator('#stat-left-rail:not([hidden])').waitFor({ state: 'visible', timeout: 4000 });
    } else if (action.kind === 'hover') {
      await page.locator(action.selector).first().hover({ timeout: 8000 });
    } else if (action.kind === 'focus') {
      await page.locator(action.selector).first().focus();
    } else if (action.kind === 'wait-open') {
      if (action.expect === 'popover') {
        // 原型的 popover 浮层打开后以 :popover-open 伪类反映状态（元素未必带 open 属性）
        await page.waitForFunction((selector) => (
          document.querySelector(selector)?.matches(':popover-open') ?? false
        ), action.selector, { timeout: action.timeout ?? 4000 });
      } else {
        // dialog.showModal() 后 open 是空字符串属性，等 [open] 存在即可
        await page.locator(`${action.selector}[open]`).waitFor({ state: 'attached', timeout: action.timeout ?? 4000 });
      }
    } else if (action.kind === 'wait-class') {
      await page.waitForFunction(({ selector, className }) => (
        document.querySelector(selector)?.classList.contains(className)
      ), { selector: action.selector, className: action.className }, { timeout: action.timeout ?? 4000 });
    } else if (action.kind === 'wait-text') {
      await page.waitForFunction(({ selector, text }) => (
        (document.querySelector(selector)?.textContent || '').includes(text)
      ), { selector: action.selector, text: action.text }, { timeout: action.timeout ?? 4000 });
    } else {
      throw new CaptureError(`未知动作类型：${action.kind}`);
    }
  }
  void logger;
}

async function gotoPrototype(page, mode, theme) {
  await page.goto(protoUrl(mode, theme), { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('#app-shell').waitFor({ state: 'visible', timeout: 30000 });
  await waitForAssetsSettled(page);
}

async function navigateToPage(page, stateDef) {
  await page.locator(`#${stateDef.navId}`).click({ timeout: 8000 });
  await page.locator(`#page-${stateDef.pageId}:not([hidden])`).waitFor({ state: 'visible', timeout: 8000 });
}

/**
 * 按给定宽高截「某一页 · 某一状态 · 某一模式」。
 * 之后真实应用侧可对同一状态用同一尺寸调用，保证逐像素同宽同高。
 * 供本脚本 CLI 与 decarding-batch-c-electron-check.mjs（import 复用共享 browser）共同使用。
 */
export async function captureShot({ browser, width, height, stateDef, mode, theme, outDir }) {
  const sizeLabel = `${width}x${height}`;
  const themeSuffix = theme === 'emerald' ? '' : `-${theme}`;
  const fileName = `${stateDef.page}-${stateDef.state}-${mode}${themeSuffix}-${sizeLabel}.png`;
  const filePath = path.join(outDir, fileName);

  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  const localConsoleErrors = [];
  const localPageErrors = [];
  const localFailedRequests = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') localConsoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => localPageErrors.push(String(err)));
  page.on('requestfailed', (req) => localFailedRequests.push(`${req.url()} :: ${req.failure()?.errorText || 'unknown'}`));
  page.on('response', (res) => {
    if (res.status() >= 400) localFailedRequests.push(`${res.url()} :: HTTP ${res.status()}`);
  });

  try {
    await gotoPrototype(page, mode, theme);
    await navigateToPage(page, stateDef);
    await runStateActions(page, stateDef);
    // 让 popover/dialog 过渡动画（170ms）与布局稳定下来
    await page.waitForTimeout(420);

    const assets = await checkAssetsLoaded(page);
    const hscroll = await measureHorizontalScroll(page);

    await page.screenshot({ path: filePath, animations: 'disabled' });

    consoleErrors.push(...localConsoleErrors);
    pageErrors.push(...localPageErrors);
    failedRequests.push(...localFailedRequests);

    return {
      page: stateDef.page,
      state: stateDef.state,
      mode,
      theme,
      size: sizeLabel,
      file: fileName,
      trigger: stateDef.trigger,
      hScroll: hscroll.hScroll,
      hScrollWidth: hscroll.scrollWidth,
      viewportWidth: width,
      minViewportWidthObserved: hscroll.hScroll ? hscroll.scrollWidth : width,
      brokenImages: assets.brokenImages,
      consoleErrors: localConsoleErrors,
      pageErrors: localPageErrors,
      failedRequests: localFailedRequests,
    };
  } finally {
    await context.close();
  }
}

/* ---------------- 浏览器可执行文件解析 ----------------
 * 本机 ms-playwright 缓存里装了多个 chromium build（其他 Playwright 版本留下的）。
 * 当前 playwright 包期望的 build 若不存在，就复用缓存里已有的最大 build，
 * 并显式打印所用可执行文件；找不到才报错让用户安装。
 */

// 供外部脚本复用：按本机缓存解析可用的 chromium 并启动（调用方负责 close）。
export async function launchPrototypeBrowser() {
  const launchOptions = await resolveChromiumLaunchOptions();
  return chromium.launch({ headless: true, ...launchOptions });
}

export async function resolveChromiumLaunchOptions() {
  const base = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  try {
    const probe = await chromium.launch({ headless: true });
    await probe.close();
    return { executablePath: null };
  } catch (defaultErr) {
    if (!existsSync(base)) {
      throw new Error(`默认 chromium 缺失且缓存目录不存在：${base}（原始错误：${defaultErr.message.split('\n')[0]}）`);
    }
    const entries = await readdir(base);
    const builds = entries
      .filter((name) => /^chromium-\d+$/.test(name))
      .map((name) => Number(name.slice('chromium-'.length)))
      .sort((a, b) => b - a);
    for (const build of builds) {
      const exe = path.join(base, `chromium-${build}`, 'chrome-win64', 'chrome.exe');
      if (existsSync(exe)) {
        console.log(`[batch-c-proto] 默认 chromium build 不在，复用缓存：${exe}`);
        return { executablePath: exe };
      }
    }
    throw new Error(`ms-playwright 缓存里没有可用的 chromium 可执行文件，请运行 npx playwright install chromium（原始错误：${defaultErr.message.split('\n')[0]}）`);
  }
}

/* ---------------- 主流程 ---------------- */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法：node scripts/visual-qa/decarding-batch-c-prototype-capture.mjs [--viewport=WxH] [--page=focus|health|project|statistics] [--state=...] [--mode=light|dark] [--theme=emerald] [--out-dir=...]');
    process.exit(0);
  }

  const modes = args.mode ? [args.mode] : ['light', 'dark'];
  for (const m of modes) {
    if (!['light', 'dark'].includes(m)) throw new Error(`--mode 只支持 light|dark，收到：${m}`);
  }

  let stateList = STATES;
  if (args.page) {
    stateList = stateList.filter((s) => s.page === args.page);
    if (!stateList.length) throw new Error(`--page=${args.page} 没有匹配的状态（可用：focus/health/project/statistics）`);
  }
  if (args.state) {
    stateList = stateList.filter((s) => s.state === args.state);
    if (!stateList.length) throw new Error(`--state=${args.state} 没有匹配的状态（--page 配合使用，可用值见脚本 STATES 列表）`);
  }

  const outDir = args.outDir
    ? path.resolve(args.outDir)
    : DEFAULT_OUT_DIR;
  await mkdir(outDir, { recursive: true });

  const sizes = args.viewport ? [parseViewport(args.viewport)] : [
    { width: 1440, height: 900 },
    { width: 1180, height: 860 },
  ];

  const launchOptions = await resolveChromiumLaunchOptions();
  const browser = await chromium.launch({ headless: true, ...launchOptions });
  const shots = [];
  const startTime = Date.now();

  try {
    for (const size of sizes) {
      for (const mode of modes) {
        for (const stateDef of stateList) {
          const record = await captureShot({
            browser,
            width: size.width,
            height: size.height,
            stateDef,
            mode,
            theme: args.theme,
            outDir,
          });
          shots.push(record);
          const flag = record.hScroll ? ' [横向滚动]' : '';
          const bad = record.brokenImages.length || record.pageErrors.length || record.failedRequests.length ? ' [异常]' : '';
          console.log(`[batch-c-proto] OK ${record.file}${flag}${bad}`);
        }
      }
    }
  } finally {
    await browser.close();
  }

  // 汇总横向滚动结论：同一状态在两个尺寸下的实测最小可容忍宽度
  const shotsWithMeta = shots.map((shot) => ({
    ...shot,
    prototype: PROTO_FILE,
    note: 'theme 非 emerald 时文件名会带 -<theme>；本批 theme=emerald 故省略。',
  }));

  const shotsPath = path.join(outDir, 'prototype-shots.json');
  await writeFile(shotsPath, `${JSON.stringify(shotsWithMeta, null, 2)}\n`, 'utf8');

  const samplePath = path.join(outDir, 'prototype-sample-content.json');
  await writeFile(samplePath, `${JSON.stringify(SAMPLE_CONTENT, null, 2)}\n`, 'utf8');

  const report = {
    startedAt: new Date(startTime).toISOString(),
    finishedAt: new Date().toISOString(),
    prototype: PROTO_FILE,
    theme: args.theme,
    sizes,
    modes,
    stateCount: stateList.length,
    shotCount: shots.length,
    outDir,
    shotsPath,
    samplePath,
    totalConsoleErrors: consoleErrors.length,
    totalPagesErrors: pageErrors.length,
    totalFailedRequests: failedRequests.length,
    consoleErrors: [...new Set(consoleErrors)],
    pageErrors: [...new Set(pageErrors)],
    failedRequests: [...new Set(failedRequests)],
    horizontalScrollFindings: shotsWithMeta
      .filter((s) => s.hScroll)
      .map((s) => `${s.page}/${s.state}/${s.mode}/${s.size}: scrollWidth=${s.hScrollWidth}`),
  };
  const reportPath = path.join(outDir, 'capture-report.json');
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(`\n[batch-c-proto] 完成 ${shots.length} 张截图 → ${outDir}`);
  console.log(`[batch-c-proto] 清单：${shotsPath}`);
  console.log(`[batch-c-proto] 示例内容：${samplePath}`);
  console.log(`[batch-c-proto] 运行报告：${reportPath}`);

  const hasBlockingIssues = report.pageErrors.length > 0
    || report.failedRequests.length > 0
    || shotsWithMeta.some((s) => s.brokenImages.length > 0);
  if (hasBlockingIssues) {
    console.error('[batch-c-proto] 检测到页面报错 / 资源加载失败，截图不可信，以非零码退出：');
    console.error(JSON.stringify({
      pageErrors: report.pageErrors,
      failedRequests: report.failedRequests,
      brokenImages: shotsWithMeta.filter((s) => s.brokenImages.length).map((s) => ({ file: s.file, broken: s.brokenImages })),
    }, null, 2));
    process.exitCode = 2;
  }
}

// 供外部脚本（decarding-batch-c-electron-check.mjs）查询状态定义与构造 URL
export { STATES as PROTOTYPE_STATES };

// 仅直接运行本文件时执行 CLI 主流程；被 import 时不执行。
const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main().catch((err) => {
    console.error('[batch-c-proto] 失败：', err);
    process.exitCode = 1;
  });
}
