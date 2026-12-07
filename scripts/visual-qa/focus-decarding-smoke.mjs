import { _electron as electron } from 'playwright';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Batch C 专注时钟页临时实机目检（隔离数据目录启动；结束后自动退出，不触碰 5173 与真实数据）。
const outDir = path.resolve('artifacts/visual-qa/focus-decarding-smoke');
const userDataDir = path.join(outDir, 'userdata');
const journalRoot = path.join(outDir, 'journals');
const reportPath = path.join(outDir, 'focus-smoke.json');

const report = {
  startedAt: new Date().toISOString(),
  checks: [],
  screenshots: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  forbiddenRequests: [],
};

const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[focus-smoke] ${passed ? 'PASS' : 'FAIL'} ${name}: ${evidence ?? ''}`);
};

const capture = async (page, name) => {
  const filePath = path.join(outDir, name);
  await page.screenshot({ path: filePath, animations: 'disabled' });
  report.screenshots.push(filePath);
};

const seedData = async (page) => {
  await page.evaluate(async () => {
    const today = '2026-12-06';
    const db = await window.electronAPI.dbRead();
    const now = new Date().toISOString();
    const nextTasks = [
      ...(db.tasks || []),
      {
        id: 'smoke-task-1',
        title: '整理高等数学第三章错题',
        status: 'todo',
        planDate: today,
        startDate: today,
        scene: '专注',
        quadrant: 'q2',
        color: '#2a8851',
        isDailyPlan: false,
        timeSpent: 0,
        estMinutes: 25,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'smoke-task-done',
        title: '晨间复盘（已完成）',
        status: 'completed',
        planDate: today,
        startDate: today,
        isDailyPlan: false,
        timeSpent: 20,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const nextLogs = [
      ...(db.focusLogs || []),
      { id: 'smoke-log-1', date: today, startTime: '09:00', endTime: '09:40', duration: 40, tag: '高等数学' },
      { id: 'smoke-log-2', date: today, startTime: '10:00', endTime: '10:35', duration: 35, tag: '英语阅读' },
      { id: 'smoke-log-3', date: '2026-12-05', startTime: '20:00', endTime: '20:50', duration: 50, tag: '算法' },
    ];
    const nextHabits = [
      ...(db.habits || []),
      {
        id: 'smoke-habit-1',
        title: '冥想',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: now,
      },
    ];
    await window.electronAPI.dbUpdate('tasks', nextTasks);
    await window.electronAPI.dbUpdate('focusLogs', nextLogs);
    await window.electronAPI.dbUpdate('habits', nextHabits);
  });
};

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
await mkdir(journalRoot, { recursive: true });

let app;
try {
  app = await electron.launch({
    args: [path.resolve('.')],
    env: {
      ...process.env,
      LM_USER_DATA_DIR: userDataDir,
      LM_JOURNAL_ROOT: journalRoot,
      NODE_ENV: 'production',
    },
    timeout: 60_000,
  });

  const page = await app.firstWindow();
  await page.addInitScript(() => {
    sessionStorage.setItem('splashShown', 'true');
  });
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText ?? 'unknown';
    if (errorText.includes('ERR_ABORTED') || errorText.includes('NS_BINDING_ABORTED')) return;
    report.failedRequests.push(`${request.method()} ${request.url()}: ${errorText}`);
  });
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('figma-greenhouse') || /-greenhouse-/.test(url)) {
      report.forbiddenRequests.push(url);
    }
  });

  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  await seedData(page);

  await page.getByTestId('sidebar-nav-3').click();
  const scene = page.getByTestId('focus-paper-scene');
  await scene.waitFor({ state: 'visible', timeout: 30_000 });
  check('场景挂载', await scene.isVisible(), 'focus-paper-scene visible');
  check('温室负向守卫', report.forbiddenRequests.length === 0, `forbidden=${report.forbiddenRequests.length}`);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(500);

  const shellBox = await page.getByTestId('focus-paper-scene').boundingBox();
  const surfaceBox = await page.getByTestId('lm-content-surface').boundingBox();
  const fillsSurface = Boolean(
    shellBox && surfaceBox
    && Math.abs(shellBox.x - surfaceBox.x) < 2
    && Math.abs(shellBox.y - surfaceBox.y) < 2
    && Math.abs(shellBox.width - surfaceBox.width) < 2
    && Math.abs(shellBox.height - surfaceBox.height) < 2,
  );
  check('画布铺满内容区', fillsSurface, `scene=${JSON.stringify(shellBox)} surface=${JSON.stringify(surfaceBox)}`);

  const railText = await page.getByTestId('focus-left-rail').innerText();
  check('左栏标题与目标', railText.includes('今日专注') && railText.includes('整理高等数学第三章错题'), railText.slice(0, 60));
  check('已完成折叠组', await page.getByTestId('focus-done-group').isVisible(), 'done-group');
  check('最近专注与统计来源', railText.includes('最近专注') && railText.includes('分'), railText.slice(-80));

  const statText = await page.getByTestId('focus-today-stat').innerText();
  check('今日统计 pill', statText.includes('75 分钟') && statText.includes('2 次完成'), statText);

  const hasGarbled = await page.evaluate(() => document.body.innerText.includes('\uFFFD'));
  check('中文无乱码', !hasGarbled, `garbled=${hasGarbled}`);

  const fontOk = await page.evaluate(() => {
    const button = document.querySelector('[data-testid="focus-primary-btn"]');
    const input = document.querySelector('[data-testid="focus-quick-input"]');
    const expected = /Segoe UI|PingFang SC|Microsoft YaHei/;
    return expected.test(getComputedStyle(button).fontFamily) && expected.test(getComputedStyle(input).fontFamily);
  });
  check('控件继承纸面字体', fontOk, 'button/input font-family');

  // 浮层：目标 pill 打开目标选择
  await page.getByTestId('focus-task-pill').click();
  const taskPop = page.getByTestId('focus-task-pop');
  await taskPop.getByPlaceholder('搜索今日任务，或输入自由专注主题').waitFor({ state: 'visible', timeout: 5_000 });
  check('目标选择浮层', await taskPop.getByText('整理高等数学第三章错题').isVisible(), 'task-pop content');
  await page.keyboard.press('Escape');

  // 成长浮层：统计 pill
  await page.getByTestId('focus-stat-pill').click();
  const growthPop = page.getByTestId('focus-growth-pop');
  await growthPop.getByTestId('focus-total-count').waitFor({ state: 'visible', timeout: 5_000 });
  check('成长浮层三格 + 成就', (
    await growthPop.getByTestId('focus-total-count').innerText() === '3'
    && await growthPop.getByTestId('focus-today-count').innerText() === '2'
    && await growthPop.getByTestId('focus-today-minutes').innerText() === '75'
    && await growthPop.getByTestId('focus-growth-achievements').isVisible()
  ), 'growth grid + achievements');
  await page.keyboard.press('Escape');

  // 计时参数浮层：坞钮
  await page.getByTestId('focus-dock-timer').click();
  const timerPop = page.getByTestId('focus-timer-pop');
  await timerPop.waitFor({ state: 'visible', timeout: 5_000 });
  check('计时参数浮层', await timerPop.getByText('正计时从 0 开始累计').isVisible(), 'timer-pop stopwatch desc');
  await page.keyboard.press('Escape');

  // 左栏三点菜单
  await page.getByTestId('focus-rail-more').click();
  check('左栏菜单', await page.getByText('隐藏已完成任务').isVisible(), 'rail-menu');
  await page.keyboard.press('Escape');

  // 番茄钟模式：dock 参数文案
  await page.getByRole('button', { name: '番茄钟' }).click();
  await page.waitForTimeout(300);
  const dockTimerText = await page.getByTestId('focus-dock-timer').innerText();
  check('番茄钟 dock 文案', dockTimerText.includes('25m') && dockTimerText.includes('4 轮'), dockTimerText);

  // 修 4：番茄钟参数浮层未开始可交互（写真实设置源），开始后禁用
  await page.getByTestId('focus-dock-timer').click();
  const paramPop = page.getByTestId('focus-timer-pop');
  await paramPop.waitFor({ state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(400); /* 等浮层开启动画结束，避免 Playwright 稳定性检查抖动 */
  const chipsActive = await paramPop.getByRole('button', { name: '25m' }).evaluate((el) => el.classList.contains('is-active'));
  check('25m chips 选中高亮', chipsActive, `is-active=${chipsActive}`);
  const pomoStepperVisible = await paramPop.locator('#focus-pomo-stepper').isVisible();
  check('预设态步进器隐藏（原型 24224）', !pomoStepperVisible, `visible=${pomoStepperVisible}`);
  const addRound = paramPop.getByRole('button', { name: '增加一轮' });
  await addRound.waitFor({ state: 'visible', timeout: 5_000 });
  check('番茄钟参数未开始可调', await addRound.isEnabled(), 'round stepper enabled');
  await addRound.click();
  await page.waitForTimeout(800);
  const roundsValText = await page.locator('#focus-rounds-val').first().innerText().catch(() => 'n/a');
  console.log(`[focus-smoke] debug rounds-val after click: ${roundsValText}`);
  const roundsInDb = await page.evaluate(async () => {
    const db = await window.electronAPI.dbRead();
    return db?.settings?.focus?.pomodoro?.rounds;
  });
  check('轮数写入设置源（db）', roundsInDb === 5, `db.rounds=${roundsInDb}`);
  const dockTimerAfterAdd = await page.getByTestId('focus-dock-timer').innerText();
  check('轮数写入设置源（dock 文案）', dockTimerAfterAdd.includes('5 轮'), dockTimerAfterAdd);
  await page.getByTestId('focus-dock-timer').click();
  await page.waitForTimeout(300);
  const popOpenAttr = await paramPop.getAttribute('data-open');
  check('参数浮层二次点击关闭', !(await paramPop.isVisible()), `timer-pop closed by second trigger click (data-open=${popOpenAttr})`);

  // 修 3：stat pill 成长浮层二次点击关闭
  await page.getByTestId('focus-stat-pill').click();
  await page.getByTestId('focus-total-count').waitFor({ state: 'visible', timeout: 5_000 });
  await page.getByTestId('focus-stat-pill').click();
  await page.waitForTimeout(300);
  check('成长浮层二次点击关闭', !(await page.getByTestId('focus-total-count').isVisible()), 'growth-pop closed');

  // 修 1：收栏后边缘唤出，移入栏区保持、点任务行可用
  await page.getByTitle('切换左侧目标与记录栏').click();
  await page.waitForTimeout(400);
  const sceneBox = await page.getByTestId('focus-paper-scene').boundingBox();
  await page.mouse.move(sceneBox.x + 8, sceneBox.y + 300);
  await page.waitForTimeout(400); /* 等 240ms 栏弹出过渡完成，栏矩形就位 */
  await page.mouse.move(sceneBox.x + 120, sceneBox.y + 300);
  await page.waitForTimeout(200);
  const wakeBox = await page.getByTestId('focus-left-rail').boundingBox();
  check('边缘唤出且移入栏区保持', Boolean(wakeBox && wakeBox.x >= 0 && wakeBox.width > 200), `rail=${JSON.stringify(wakeBox)}`);
  await page.getByTestId('focus-quick-input').click();
  check('唤醒栏内输入框可聚焦', await page.getByTestId('focus-quick-input').isVisible(), 'quick-input clickable');
  await page.keyboard.press('Escape');

  // 补录弹窗：专注内容字段 + 关联习惯控件在视口内（原型 24696-24710）
  await page.getByRole('button', { name: '补录' }).click();
  const contentLabel = page.getByText('专注内容', { exact: true });
  await contentLabel.waitFor({ state: 'visible', timeout: 5_000 });
  check('补录含专注内容字段', await contentLabel.isVisible(), 'content field');
  await page.waitForTimeout(400);
  const habitBox = await page.getByTestId('supplementary-habit-select').boundingBox();
  const viewportH = await page.evaluate(() => window.innerHeight);
  check('关联习惯控件在视口内', Boolean(habitBox && habitBox.y + habitBox.height < viewportH), `box=${JSON.stringify(habitBox)} vh=${viewportH}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.getByTitle('切换左侧目标与记录栏').click();
  await page.waitForTimeout(300);

  await capture(page, 'focus-normal.png');
  await capture(page, 'focus-default-fixed.png');

  // 沉浸进出（IPC 链）
  const setWindowFullscreen = page.getByTitle('进入全屏专注');
  await setWindowFullscreen.click();
  const fullscreenScene = page.getByTestId('focus-fullscreen-scene');
  await fullscreenScene.waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(500);
  check('沉浸场景挂载', await fullscreenScene.isVisible(), 'focus-fullscreen-scene');
  check('沉浸 hint', await page.getByTestId('focus-immersive-hint').isVisible(), 'hint');
  const fsPillBox = await page.getByTestId('focus-fullscreen-task-pill').boundingBox();
  check('沉浸目标胶囊居中于环上方', Boolean(fsPillBox && fsPillBox.x > 300 && fsPillBox.y > 80), JSON.stringify(fsPillBox));
  const fsFontOk = await page.evaluate(() => {
    const button = document.querySelector('[data-testid="focus-dock-bar"] .focus-dock__btn');
    return /Segoe UI|PingFang SC|Microsoft YaHei/.test(getComputedStyle(button).fontFamily);
  });
  check('沉浸控件继承纸面字体', fsFontOk, 'fullscreen dock font');
  await capture(page, 'focus-immersive.png');
  await page.getByTestId('focus-immersive-hint').click();
  await scene.waitFor({ state: 'visible', timeout: 15_000 });
  check('退出沉浸恢复', await scene.isVisible(), 'scene restored');
  await page.waitForTimeout(600);

  // 深色暖炭
  await page.evaluate(async () => {
    const db = await window.electronAPI.dbRead();
    await window.electronAPI.dbUpdate('settings', {
      ...db.settings,
      interface: {
        ...db.settings.interface,
        colorModePref: 'dark',
        themeTimeAuto: false,
      },
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-color-mode') === 'dark', { timeout: 30_000 });
  await page.getByTestId('sidebar-nav-3').click();
  await scene.waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(400);
  await capture(page, 'focus-dark.png');
  check('深色模式渲染', await scene.isVisible(), 'dark scene');

  const overflow = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="focus-paper-scene"]');
    return el ? el.scrollWidth - el.clientWidth : -1;
  });
  check('无横向溢出', overflow <= 1, `overflow=${overflow}px`);

  check('无页面错误', report.pageErrors.length === 0, `pageErrors=${report.pageErrors.length}`);
} catch (error) {
  check('流程异常', false, String(error));
} finally {
  if (app) {
    await app.close().catch(() => undefined);
  }
}

await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
const failed = report.checks.filter((item) => !item.passed);
console.log(`[focus-smoke] done. passed=${report.checks.length - failed.length}/${report.checks.length}`);
process.exit(failed.length > 0 ? 1 : 0);
