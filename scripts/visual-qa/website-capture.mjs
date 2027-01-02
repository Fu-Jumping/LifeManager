import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const summariesOnly = process.argv.includes('--summaries');
const heroOnly = process.argv.includes('--hero');
assert.deepEqual(process.argv.slice(2), summariesOnly ? ['--summaries'] : heroOnly ? ['--hero'] : [], '可用参数为 --summaries 或 --hero');
const scale = heroOnly ? 2 : 1;
const ANCHOR_DATE = '2026-12-30';
const CAPTURE_TIME = ANCHOR_DATE + 'T10:15:00+08:00';
const viewport = heroOnly ? { width: 1440, height: 900 } : { width: 1600, height: 1000 };
const output = path.join(repoRoot, 'website/assets');
const week = ['2026-12-28', '2026-12-29', ANCHOR_DATE, '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'];
const weekEndTime = week[6] + 'T20:30:00+08:00';
const scenes = {
  study: '#438FC4',
  internship: '#3E9E75',
  life: '#E6A143',
  self_growth: '#9678CE',
  club: '#DF826A',
};

// 同一周的虚构日程。四个页面均从相同的隔离样例库读取。
const tasks = [
  [0, '08:30', '10:00', '整理阅读摘录', 'self_growth', 'completed'],
  [0, '13:30', '15:30', '访谈提纲初稿', 'internship', 'completed'],
  [1, '09:30', '11:30', '用户访谈', 'internship', 'completed'],
  [1, '15:00', '16:30', '摄影社选片', 'club', 'completed'],
  [2, '08:00', '09:00', '晨间散步', 'life', 'completed'],
  [2, '09:00', '10:00', '梳理课程重点', 'study', 'completed'],
  [2, '10:00', '11:30', '阅读《设计心理学》', 'self_growth'],
  [2, '13:30', '15:00', '整理访谈笔记', 'internship'],
  [2, '15:30', '16:30', '校对调研报告', 'study', 'in_review'],
  [2, '17:30', '18:15', '傍晚慢跑', 'life'],
  [3, '09:00', '11:00', '汇报彩排', 'study', 'blocked'],
  [3, '14:30', '16:30', '年度回顾', 'self_growth'],
  [4, '10:00', '12:00', '新年市集', 'life'],
  [4, '14:00', '15:30', '手作体验课', 'club', 'blocked'],
  [5, '08:30', '11:30', '湖边骑行', 'life'],
  [5, '15:30', '17:00', '城市摄影分享', 'club', 'in_review'],
  [6, '10:00', '11:30', '读书会', 'self_growth'],
  [6, '13:00', '15:00', '预习交互设计', 'study'],
  [2, '18:30', '19:30', '社团海报', 'club', 'in_review'],
  [3, '18:30', '20:00', '跨年聚餐', 'life'],
  [4, '17:30', '18:30', '新年照片冲印', 'life', 'blocked'],
  [6, '18:00', '19:30', '整理相册', 'life'],
  [3, undefined, undefined, '交互原型评审', 'internship', 'in_review'],
  [5, undefined, undefined, '场地预约', 'club', 'blocked'],
].map(([day, startTime, endTime, title, scene, status = 'todo'], index) => ({
  id: 'week-' + index, title, scene, status, color: scenes[scene],
  dateMode: 'single', isDailyPlan: true, planDate: week[day], startTime, endTime,
  quadrant: scene === 'study' ? 'q1' : 'q2', timeSpent: 0,
  createdAt: week[0] + 'T07:00:00+08:00', updatedAt: CAPTURE_TIME,
}));

const journal = [
  '## 清晨的散步',
  '今天绕湖多走了一圈。经过图书馆时，看到有人对着一扇玻璃门犹豫了几秒，先拉了一下，才发现应该推。',
  '## 一个小问题',
  '如果必须贴一张纸告诉人们怎么开门，那扇门本身还能改进吗？',
  '带着这个问题，读一章《设计心理学》。',
  '## 下午的访谈笔记',
  '- 标出大家操作时停顿的地方',
  '- 把当时看到的提示和实际动作放在一起',
].join('\n');

const habits = [
  ['walk', '晨间散步', 'boolean', 1, '次'],
  ['read', '专心阅读', 'time', 25, '分钟'],
  ['stretch', '起身拉伸', 'count', 3, '次'],
].map(([id, title, type, goal, unit]) => ({
  id, title, type, goal, unit, frequency: { type: 'daily' }, archived: false,
  createdAt: week[0] + 'T07:00:00+08:00',
}));
const snapshot = {
  tasks,
  journals: {
    [ANCHOR_DATE]: { date: ANCHOR_DATE, lifeLog: journal, updatedAt: ANCHOR_DATE + 'T09:55:00+08:00' },
  },
  habits,
  habitRecords: [
    ...week.slice(0, 3).map(date => ({
      id: 'walk-' + date, habitId: 'walk', date, value: 1, completed: true,
    })),
    { id: 'stretch-am', habitId: 'stretch', date: ANCHOR_DATE, value: 1, completed: false },
  ],
  sleepRecords: [
    ['23:30', '07:00', 450], ['23:20', '06:40', 440], ['23:15', '07:05', 470],
  ].map(([bedTime, wakeTime, duration], i) => ({
    id: 'sleep-' + i, date: week[i], bedTime, wakeTime, duration, quality: 4, tags: [],
    createdAt: week[i] + 'T07:10:00+08:00', updatedAt: week[i] + 'T07:10:00+08:00',
  })),
  dietRecords: [
    ['07:30', 'breakfast', '全麦吐司和牛奶'], ['09:55', 'snack', '拿铁'],
  ].map(([time, type, name]) => ({
    id: type, date: ANCHOR_DATE, time, type, name, tags: [],
    createdAt: CAPTURE_TIME, updatedAt: CAPTURE_TIME,
  })),
  waterRecords: [{
    id: 'water', date: ANCHOR_DATE, amount: 600, goal: 2000, goalUpdatedAt: CAPTURE_TIME,
    intakes: ['07:15', '08:50', '09:55'].map(time => ({
      intakeId: 'water-' + time, time, amount: 200, createdAt: CAPTURE_TIME, updatedAt: CAPTURE_TIME,
    })),
    createdAt: CAPTURE_TIME, updatedAt: CAPTURE_TIME,
  }],
  focusLogs: [
    { id: 'study', date: ANCHOR_DATE, tag: '梳理课程重点', startTime: '09:00', endTime: '09:50', duration: 50 },
    { id: 'photo', date: week[1], tag: '摄影社选片', startTime: '15:00', endTime: '15:45', duration: 45 },
  ],
  courses: [
    [1, '交互设计', '设计楼 201', '10:15', '12:00'],
    [2, '用户研究', '设计楼 302', '13:00', '14:45'],
    [4, '视觉传达', '设计楼 106', '11:15', '12:30'],
  ].map(([dayOfWeek, name, location, startTime, endTime]) => ({
    id: 'course-' + dayOfWeek, name, color: scenes.study, semesterId: 'fall',
    schedule: [{
      id: 'session-' + dayOfWeek, dayOfWeek, location, startTime, endTime, weekType: 'all', startWeek: 1, endWeek: 18,
    }],
  })),
  semesters: [{ id: 'fall', name: '秋季学期', startDate: '2026-09-07', totalWeeks: 20, isCurrent: true }],
  settings: {
    general: { theme: 'emerald', username: '小竹', signature: '保持好奇' },
    interface: { showSplashScreen: false, colorModePref: 'light', themeAccent: 'emerald' },
    schedule: { startHour: 8, endHour: 23, startOfWeek: 1 },
    focus: { defaultDuration: 25, sounds: { enabled: false } },
  },
};

const originals = new Map();
async function capture(page, name) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(750);
  const text = await page.locator('body').innerText();
  if (!text.includes('整理访谈笔记') || /测试|验收|加载失败|\uFFFD|undefined/.test(text)) {
    throw new Error('Unexpected content in ' + name);
  }
  if (name === 'daily' || name === 'hero') {
    for (const marker of ['小竹', '清晨的散步', '起身拉伸', '专心阅读', '今天绕湖多走了一圈']) {
      assert.ok(text.includes(marker), '每日总结缺少样例内容 ' + marker);
    }
  }
  if (name === 'tasks') {
    const board = page.getByTestId('task-manager-kanban-board-scroll');
    assert.ok(await board.evaluate(el => el.scrollWidth <= el.clientWidth), '任务列未完整显示');
  }
  // 由桌面窗口按设备像素截图，避免浏览器自动化工具将图像缩至 CSS 像素。
  const handle = await desktop.browserWindow(page);
  const png = await handle.evaluate(async win => (await win.webContents.capturePage()).toPNG().toString('base64'));
  const image = Buffer.from(png, 'base64');
  const dimensions = [image.readUInt32BE(16), image.readUInt32BE(20)];
  assert.deepEqual(dimensions, [viewport.width * scale, viewport.height * scale], '窗口应保持完整的截图尺寸');
  const webp = execFileSync('magick', ['png:-', '-strip', '-define', 'webp:lossless=true', 'webp:-'], { input: image, maxBuffer: 8 * 1024 * 1024 });
  originals.set(name + '.webp', webp);
  console.log(name, webp.length);
}

// --summaries 只接收青竹实际保存的完整 PNG。预先等待导出组件，避免保存完成后节点已卸载。
async function exportPoster(page, button, type, filename, markers) {
  const [poster] = await Promise.all([
    page.waitForFunction(id => {
      const root = document.getElementById(id);
      if (!root?.querySelector('footer')) return null;
      return { width: root.offsetWidth, text: root.innerText };
    }, type + '-summary-export', { timeout: 30000 }),
    button.click(),
  ]);
  const { width, text } = await poster.jsonValue();
  await poster.dispose();
  assert.equal(width, 1080);
  for (const marker of [...markers, '青竹', '导出时间']) {
    assert.ok(text.includes(marker), type + ' 缺少内容 ' + marker);
  }
  assert.doesNotMatch(text, /测试|验收|加载失败|\uFFFD|undefined|[A-Z]:\\|@\S+\./i);
  const source = path.join(exportDir, filename);
  for (let i = 0; i < 300; i++) {
    try {
      // 主进程在完整写入临时文件后才发布目标文件。
      const png = await readFile(source);
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(png.readUInt32BE(16), width * 2);
      assert.ok(png.readUInt32BE(20) > width * 2);
      assert.equal(png.subarray(-8, -4).toString(), 'IEND');
      originals.set('summary-' + type + '.png', png);
      console.log(filename, png.readUInt32BE(16), png.readUInt32BE(20), png.length);
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await delay(100);
    }
  }
  throw new Error('未收到客户端导出的 ' + filename);
}

async function captureSummaries(page) {
  const dir = await page.evaluate(async () => (await window.electronAPI.dbRead()).settings.general.exportPath);
  assert.equal(dir, exportDir, '只允许将示例保存到本轮新建的导出目录');
  await page.getByText('清晨的散步', { exact: true }).first().waitFor();
  await page.getByTestId('home-export-summary-image').click();
  await exportPoster(page, page.getByTestId('home-export-confirm-save'), 'daily',
    '青竹_每日总结_' + ANCHOR_DATE + '.png', ['每日总结', '清晨的散步', '整理访谈笔记']);

  // 周三点击会导出上周。使用同一示例周的最后一天，按客户端的自然周规则导出本周。
  await page.clock.setFixedTime(new Date(weekEndTime));
  await page.evaluate(async review => window.electronAPI.dbUpdate('weeklyReviews', [review]), {
    id: 'review', startDate: week[0], endDate: week[6],
    content: [
      '周二做访谈时，我差点替对方按下了那个按钮。多等了几秒，才听到一句「我以为这里不能点」。',
      '第二天散步时看到图书馆的玻璃门，忽然想起那几秒。下次做原型，先让人试着用，再问他看到了什么。',
    ].join('\n\n'),
    nextWeekPlan: '给同一个按钮画两种样式，请同学试一试，记下他们第一次点在了哪里。',
    createdAt: weekEndTime, updatedAt: weekEndTime,
  });
  await page.reload();
  await page.getByTestId('home-summary-page').waitFor();
  await page.getByText('整理相册', {exact:true}).first().waitFor();
  await page.getByTestId('sidebar-nav-7').press('Enter');
  await page.getByTestId('calendar-paper-scene').waitFor();
  const overview = page.getByRole('button', { name: '本周概览', exact: true });
  if (!await page.getByRole('button', { name: '打开本周总结', exact: true }).isVisible()) await overview.click();
  await page.getByRole('button', { name: '打开本周总结', exact: true }).click();
  await page.getByTestId('weekly-reflection-open-handwritten').click();
  const button = page.getByTestId('weekly-review-export-button');
  assert.match(await button.innerText(), /导出本周/);
  await exportPoster(page, button, 'weekly', '青竹_周回顾_' + week[0] + '_' + week[6] + '.png',
    ['本周总结', '周二做访谈时', '给同一个按钮画两种样式']);
}

const normalizePathForCompare = async (targetPath) => {
  const resolved = await realpath(targetPath).catch(() => path.resolve(targetPath));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

// 根目录先执行 npx vite build。沿用产品自己的缩放、标题栏、控件与计时器。
await access(path.join(repoRoot, 'dist/index.html'));
await access(path.join(repoRoot, 'dist-electron/main.js'));
if (!summariesOnly) {
  try {
    execFileSync('magick', ['-version'], { stdio: 'ignore' });
  } catch (error) {
    throw new Error('未检测到 ImageMagick（magick）命令，请先安装并加入 PATH 再执行截图脚本', { cause: error });
  }
}
const sandbox = await mkdtemp(path.join(tmpdir(), 'qingzhu-website-'));
const userData = path.join(sandbox, 'data');
const exportDir = path.join(sandbox, 'exports');
const env = {
  ...process.env, NODE_ENV: 'production', TZ: 'Asia/Shanghai',
  LM_USER_DATA_DIR: userData,
  LM_JOURNAL_ROOT: path.join(sandbox, 'journals'),
  LM_NOTES_ROOT: path.join(sandbox, 'notes'),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
delete env.LM_RENDERER_ONLY;
console.log({ ANCHOR_DATE, week, viewport, sandbox });
let desktop;
try {
  await mkdir(userData);
  if (summariesOnly) {
    await mkdir(exportDir);
    snapshot.settings.general.exportPath = exportDir;
  }
  desktop = await electron.launch({
    args: ['--force-device-scale-factor=' + scale, ...(heroOnly ? ['--disable-lcd-text'] : []), repoRoot], env,
  });
  const active = await desktop.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(await normalizePathForCompare(active), await normalizePathForCompare(userData), '当前不是本轮新建的隔离目录，禁止写入');
  const page = await desktop.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  page.setDefaultTimeout(15000);
  await page.getByTestId('home-summary-page').waitFor({ timeout: 60000 });
  assert.equal(new URL(page.url()).protocol, 'file:');
  await page.clock.setFixedTime(new Date(CAPTURE_TIME));
  await page.addInitScript(() => sessionStorage.setItem('splashShown', 'true'));
  await page.evaluate(async data => {
    const db = await window.electronAPI.dbRead();
    const { settings, ...collections } = data;
    const defaults = db.settings;
    await window.electronAPI.dbUpdate('settings', {
      ...defaults,
      ...Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, { ...defaults[key], ...value }])),
    });
    for (const [key, value] of Object.entries(collections)) {
      await window.electronAPI.dbUpdate(key, value);
    }
  }, snapshot);
  const windowHandle = await desktop.browserWindow(page);
  await windowHandle.evaluate((win, size) => {
    if (win.isMaximized()) win.unmaximize();
    win.setContentSize(size.width, size.height);
  }, viewport);
  await page.reload();
  await page.getByTestId('home-summary-page').waitFor();
  console.log('窗口', await windowHandle.evaluate(win => [win.getContentSize(), win.webContents.getZoomFactor()]),
    await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, document.documentElement.lang]));
  if (summariesOnly) await captureSummaries(page);
  else await captureScreens(page);
  if (errors.length) throw new AggregateError(errors, '页面运行出现异常');
} finally {
  try {
    if (desktop) await desktop.close();
  } finally {
    await rm(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
}
await mkdir(output, { recursive: true });
for (const [name, image] of originals) {
  await writeFile(path.join(output, name), image);
}

async function captureScreens(page) {
  // 在每日总结中展开导航。其余三页按应用的紧凑导航展示，给周历和看板留出空间。
  const sidebar = page.getByTestId('sidebar-collapse-toggle');
  if (await sidebar.getAttribute('aria-label') === '展开侧边栏') await sidebar.click();
  await page.getByTestId('sidebar-nav-7').getByText('周历面板').waitFor();
  if (heroOnly) return capture(page, 'hero');
  await capture(page, 'daily');
  await sidebar.click();
  await page.getByTestId('sidebar-nav-7').click();
  await page.getByTestId('calendar-paper-scene').waitFor();
  await capture(page, 'calendar');
  await page.getByTestId('sidebar-nav-2').click();
  await page.getByTestId('task-manager-figma-scene').waitFor();
  await page.getByRole('tab', { name: '看板' }).click();
  await capture(page, 'tasks');
  await page.getByTestId('sidebar-nav-3').click();
  await page.getByTestId('focus-paper-scene').waitFor();
  await page.getByRole('button', { name: '番茄钟', exact: true }).click();
  await page.getByRole('button', { name: '选择阅读《设计心理学》' }).click();
  try {
    await page.getByTestId('focus-primary-btn').click();
    await page.locator('[data-testid="focus-primary-btn"][data-running="true"]').waitFor({ timeout: 4000 });
    assert.match(await page.getByTestId('focus-digits').innerText(), /^\d{2}:\d{2}$/);
    // 计时开始时自动收栏。在应用中重新展开，保留任务与专注记录供访客对照。
    await page.locator('[data-testid="focus-toggle-left"][aria-expanded="false"]').click();
    await capture(page, 'focus');
  } finally {
    // 结束隔离库内的示例计时，避免退出时停在系统确认框。
    await page.evaluate(() => window.electronAPI.focusSessionStop({ save: false }));
  }
}
