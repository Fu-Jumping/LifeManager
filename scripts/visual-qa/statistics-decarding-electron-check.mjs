// 数据统计页 Batch C 去卡片化实机验收（隔离数据目录，绝不触碰 %APPDATA%\lifemanager）。
// 覆盖计划 §8.3「数据统计」小节：四页签 × 维度目录徽标、热力图默认 60 天 + 点选读数 + 三档窗口、
// 左栏三态（展开 / 收起 / 窄屏抽屉）、柱 hover 气泡、时段分布在非今日区间非空、导出弹窗确认后
// PNG 真实落盘到隔离目录、AI 悬浮球共存、顶栏对称、深浅两态与乱码守卫。
import { _electron as electron } from 'playwright';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/statistics-decarding-check');
const userDataDir = path.join(outDir, 'userdata');
const journalRoot = path.join(outDir, 'journals');
const exportDir = path.join(outDir, 'exports');
// 每次跑用全新隔离目录，避免上一轮残留数据导致唯一键冲突。
await rm(outDir, { recursive: true, force: true });
await mkdir(userDataDir, { recursive: true });
await mkdir(journalRoot, { recursive: true });
await mkdir(exportDir, { recursive: true });

const anchorNow = new Date();
const report = {
  startedAt: anchorNow.toISOString(),
  anchorDate: `${anchorNow.getFullYear()}-${String(anchorNow.getMonth() + 1).padStart(2, '0')}-${String(anchorNow.getDate()).padStart(2, '0')}`,
  anchorWeekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][anchorNow.getDay()],
  userDataDir,
  checks: [],
  screenshots: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
};
const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence: String(evidence ?? '').slice(0, 300) });
  console.log(`[stat-decarding-qa] ${passed ? 'PASS' : 'FAIL'} ${name}${evidence !== undefined ? ` — ${evidence}` : ''}`);
};
const capture = async (page, name) => {
  const filePath = path.join(outDir, name);
  await page.mouse.move(2, 2);
  await page.waitForTimeout(120);
  await page.screenshot({ path: filePath, animations: 'disabled' });
  report.screenshots.push(filePath);
};

{
  const app = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, LM_USER_DATA_DIR: userDataDir, LM_JOURNAL_ROOT: journalRoot, NODE_ENV: 'production' },
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  page.addInitScript(() => sessionStorage.setItem('splashShown', 'true'));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const loc = msg.location();
      report.consoleErrors.push(`${msg.text()}\nLOCATION: ${loc ? `${loc.url}:${loc.lineNumber}:${loc.columnNumber}` : 'n/a'}`);
    }
  });
  page.on('pageerror', (err) => report.pageErrors.push(String(err)));
  page.on('console', (msg) => { if (msg.text().includes('export-capture') || msg.text().includes('bQ-throw') || msg.text().includes('bQ-info') || msg.text().includes('bQ-debug')) console.log('[qa-live]', msg.text().slice(0, 1200)); });
  page.on('requestfailed', (req) => report.failedRequests.push(req.url()));

  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });

  // 预置默认导出目录（隔离目录），使导出确认后直接落盘、不弹系统对话框。
  await page.evaluate(async (dir) => {
    const db = await window.electronAPI.dbRead();
    await window.electronAPI.dbUpdate('settings', {
      ...db.settings,
      general: { ...db.settings.general, exportPath: dir },
    });
  }, exportDir);

  // 注入示例数据（全部走真实 API，只写隔离目录）。
  await page.evaluate(async () => {
    const fmt = (offset) => {
      const d = new Date(Date.now() - offset * 86400000);
      const pad = (v) => String(v).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const now = new Date().toISOString();
    const db = await window.electronAPI.dbRead();

    const tasks = [
      { id: 'qa-task-1', title: '整理季度复盘', status: 'completed', isDailyPlan: false, timeSpent: 0, startDate: fmt(0), quadrant: 'q1', createdAt: now, updatedAt: now },
      { id: 'qa-task-2', title: '回复导师邮件', status: 'completed', isDailyPlan: false, timeSpent: 0, startDate: fmt(1), quadrant: 'q2', createdAt: now, updatedAt: now },
      { id: 'qa-task-3', title: '整理报销单', status: 'todo', isDailyPlan: false, timeSpent: 0, startDate: fmt(2), quadrant: 'q3', createdAt: now, updatedAt: now },
      { id: 'qa-task-4', title: '预约体检', status: 'todo', isDailyPlan: false, timeSpent: 0, startDate: fmt(0), quadrant: 'q4', createdAt: now, updatedAt: now },
      { id: 'qa-proj-1', title: '毕业论文冲刺', status: 'todo', isDailyPlan: false, timeSpent: 0, scene: 'project', dateMode: 'progress', progressConfig: { type: 'count', total: 30, unit: '次', currentCount: 4 }, startDate: fmt(60), createdAt: now, updatedAt: now },
    ];
    const focusLogs = [];
    const tags = ['学习', '工作', '阅读'];
    for (let i = 0; i < 10; i += 1) {
      focusLogs.push({
        id: `qa-focus-${i}`,
        taskId: i % 3 === 0 ? undefined : `qa-task-${(i % 4) + 1}`,
        habitId: i % 3 === 0 ? 'qa-habit-1' : undefined,
        date: fmt(i % 6),
        startTime: ['08:30', '10:00', '14:00', '16:30', '21:30'][i % 5],
        endTime: '23:00',
        duration: 45 + (i % 4) * 20,
        tag: tags[i % 3],
        createdAt: now,
        updatedAt: now,
      });
    }
    const progressRecords = [0, 1, 2, 3, 5, 8, 13, 21, 55, 90, 150, 250, 340].map((offset, i) => ({
      id: `qa-progress-${i}`,
      taskId: 'qa-proj-1',
      date: fmt(offset),
      delta: 1 + (i % 3),
      unitType: 'count',
      createdAt: now,
      updatedAt: now,
    }));
    const habits = [
      { id: 'qa-habit-1', title: '早起一杯水', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: now, updatedAt: now },
      { id: 'qa-habit-2', title: '睡前阅读', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: now, updatedAt: now },
    ];
    const habitRecords = [];
    for (let i = 0; i < 6; i += 1) {
      habitRecords.push({ id: `qa-hr-1-${i}`, habitId: 'qa-habit-1', date: fmt(i), value: 1, completed: true, createdAt: now, updatedAt: now });
      if (i % 2 === 0) habitRecords.push({ id: `qa-hr-2-${i}`, habitId: 'qa-habit-2', date: fmt(i), value: 1, completed: true, createdAt: now, updatedAt: now });
    }
    const sleepRecords = [];
    for (let i = 0; i <= 13; i += 1) {
      sleepRecords.push({
        id: `qa-sleep-${i}`, date: fmt(i), bedTime: i % 3 === 0 ? '00:20' : '23:10', wakeTime: '07:10',
        duration: 400 + (i % 3) * 25, quality: 3 + (i % 3), tags: i % 2 === 0 ? ['exercise'] : ['caffeine'],
        createdAt: now, updatedAt: now,
      });
    }
    // 区间外记录（40 天前 22:00 入睡）：用于断言「入睡分布只统计所选区间」。
    sleepRecords.push({
      id: 'qa-sleep-outside', date: fmt(20), bedTime: '22:00', wakeTime: '06:30',
      duration: 500, quality: 4, tags: ['reading'], createdAt: now, updatedAt: now,
    });
    const waterRecords = Array.from({ length: 7 }, (_, i) => ({
      id: `qa-water-${i}`, date: fmt(i), amount: 1500 + (i % 4) * 250, goal: 2000, goalUpdatedAt: now,
      intakes: [], createdAt: now, updatedAt: now,
    }));
    const mealTypes = ['breakfast', 'lunch', 'dinner'];
    const dietRecords = Array.from({ length: 9 }, (_, i) => ({
      id: `qa-diet-${i}`, date: fmt(i % 5), time: '12:00', type: mealTypes[i % 3], name: `家常菜 ${i + 1}`,
      tags: i % 3 === 0 ? ['takeout'] : ['homemade'], cost: 12 + i, createdAt: now, updatedAt: now,
    }));

    await window.electronAPI.dbUpdate('tasks', [...(db.tasks || []), ...tasks]);
    await window.electronAPI.dbUpdate('focusLogs', [...(db.focusLogs || []), ...focusLogs]);
    await window.electronAPI.dbUpdate('progressRecords', [...(db.progressRecords || []), ...progressRecords]);
    await window.electronAPI.dbUpdate('habits', [...(db.habits || []), ...habits]);
    await window.electronAPI.dbUpdate('habitRecords', [...(db.habitRecords || []), ...habitRecords]);
    await window.electronAPI.dbUpdate('sleepRecords', [...(db.sleepRecords || []), ...sleepRecords]);
    await window.electronAPI.dbUpdate('waterRecords', [...(db.waterRecords || []), ...waterRecords]);
    await window.electronAPI.dbUpdate('dietRecords', [...(db.dietRecords || []), ...dietRecords]);
  });

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(400);

  await page.getByTestId('sidebar-nav-4').click();
  await page.getByTestId('stat-shell').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(500);

  // 1. 骨架与目录
  check('场景骨架 stat-shell', await page.getByTestId('stat-shell').isVisible());
  check('顶栏四页签', (await page.locator('[data-testid="stat-range-tabs"] .tm-tab').count()) === 4);
  check('左栏 7 维目录', (await page.locator('.tm-rail-item').count()) === 7);
  check('KPI 四格', (await page.locator('.stat-kpi-cell').count()) === 4);
  check('AI 悬浮球共存', await page.getByTestId('global-ai-float-button').isVisible());
  console.log('[qa-timing] errs@scene=', report.consoleErrors.length, JSON.stringify(report.consoleErrors.slice(0, 2)));

  // 2. 本周区间：专注维时段分布非空（独立核对 P1 回归）
  await page.getByRole('button', { name: /专注投入/ }).click();
  await page.waitForTimeout(350);
  const slotCells = await page.locator('.stat-hour-cell').count();
  const slotMinutes = await page.evaluate(() => (
    Array.from(document.querySelectorAll('.stat-hour-cell strong')).reduce((sum, el) => sum + Number(el.textContent || 0), 0)
  ));
  check('本周 24 小时专注分布非空', slotCells === 6 && slotMinutes > 0, `${slotCells} 格 / 合计 ${slotMinutes} 分`);
  const rankRows = await page.locator('.stat-rank-row').count();
  check('本周时段效率排行非空', rankRows > 0, `${rankRows} 行`);
  check('专注任务排行解析习惯名', await page.evaluate(() => (
    Array.from(document.querySelectorAll('.stat-rank-row > span:first-child')).some((el) => el.textContent === '早起一杯水')
  )), '习惯名出现');
  const duplicateFreeFocus = await page.evaluate(() => {
    const names = Array.from(document.querySelectorAll('.stat-rank-row > span:first-child')).map((el) => el.textContent);
    return names.filter((name) => name === '自由专注').length;
  });
  check('无重复「自由专注」行', duplicateFreeFocus <= 1, `${duplicateFreeFocus} 行`);
  await capture(page, 'focus-week.png');

  // 3. 本月 / 本年页签时段分布仍非空
  await page.getByRole('button', { name: '本月' }).click();
  await page.waitForTimeout(400);
  const monthSlotMinutes = await page.evaluate(() => (
    Array.from(document.querySelectorAll('.stat-hour-cell strong')).reduce((sum, el) => sum + Number(el.textContent || 0), 0)
  ));
  check('本月时段分布非空', monthSlotMinutes > 0, `${monthSlotMinutes} 分`);
  await page.getByRole('button', { name: '本年' }).click();
  await page.waitForTimeout(400);
  const yearSlotMinutes = await page.evaluate(() => (
    Array.from(document.querySelectorAll('.stat-hour-cell strong')).reduce((sum, el) => sum + Number(el.textContent || 0), 0)
  ));
  check('本年时段分布非空', yearSlotMinutes > 0, `${yearSlotMinutes} 分`);

  // 4. 项目与热力图维度
  await page.getByRole('button', { name: /项目与热力图/ }).click();
  await page.waitForTimeout(400);
  const heatCells = await page.locator('[data-testid="stat-heatmap-grid"] button').count();
  check('热力图 60 格', heatCells === 60, heatCells);
  const readoutBefore = await page.getByTestId('stat-heat-readout').textContent();
  await page.locator('[data-testid="stat-heatmap-grid"] button').nth(30).click();
  const readoutChanged = await page.getByTestId('stat-heat-readout').textContent();
  // 读数条应从「今天（末格）」切换为点选的那一天（日期随运行日变化，断言相对变化）。
  check('点选更新读数条', Boolean(readoutChanged) && readoutChanged !== readoutBefore && /已选\s*\d{1,2}月\d{2}日/.test(readoutChanged), readoutChanged?.slice(0, 40));
  await page.getByRole('tab', { name: '近半年' }).click();
  await page.waitForTimeout(400);
  const longCells = await page.locator('[data-testid="stat-heatmap-grid--long"] .stat-heat-cell-long').count();
  check('近半年 184 格', longCells === 184, longCells);
  const leveledCells = await page.evaluate(() => (
    document.querySelectorAll('[data-testid="stat-heatmap-grid--long"] .stat-heat-cell-long[data-level="1"], [data-testid="stat-heatmap-grid--long"] .stat-heat-cell-long[data-level="2"], [data-testid="stat-heatmap-grid--long"] .stat-heat-cell-long[data-level="3"], [data-testid="stat-heatmap-grid--long"] .stat-heat-cell-long[data-level="4"]').length
  ));
  check('近半年可见历史活动（含 250 天前）', leveledCells >= 10, leveledCells);
  await page.getByRole('tab', { name: '近 60 天' }).click();
  await page.waitForTimeout(300);
  check('切回近 60 天原型形态', (await page.locator('[data-testid="stat-heatmap-grid"] button').count()) === 60);
  // AI 悬浮球避让（核对 P1 回归）：热力图任意格子与悬浮球矩形不相交
  const floatOverlap = await page.evaluate(() => {
    const floatBtn = document.querySelector('[data-testid="global-ai-float-button"]');
    if (!floatBtn) return 'float-absent';
    const fr = floatBtn.getBoundingClientRect();
    const cells = document.querySelectorAll('[data-testid="stat-heatmap-grid"] button');
    for (const cell of cells) {
      const r = cell.getBoundingClientRect();
      if (r.right < fr.left || r.left > fr.right || r.bottom < fr.top || r.top > fr.bottom) continue;
      const cx = Math.min(Math.max(r.left + r.width / 2, fr.left), fr.right);
      const cy = Math.min(Math.max(r.top + r.height / 2, fr.top), fr.bottom);
      const topEl = document.elementFromPoint(cx, cy);
      if (topEl && floatBtn.contains(topEl)) return ;
    }
    return "clean";
  });
  check("悬浮球不压热力图格子", floatOverlap === "clean", floatOverlap);

  // 5. 睡眠维度区间口径（独立核对 P4 回归）：先切回本周，40 天前的 22:00 记录不应出现
  await page.getByRole('button', { name: '本周' }).click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /睡眠记录/ }).click();
  await page.waitForTimeout(900);
  const sleepCardTitles = await page.evaluate(() => (
    Array.from(document.querySelectorAll('.stat-chart-section .wb-section-heading span:first-child')).map((el) => el.textContent)
  ));
  const bedRowsText = await page.evaluate(() => {
    const section = Array.from(document.querySelectorAll('.stat-chart-section'))
      .find((el) => el.querySelector('.wb-section-heading span')?.textContent === '入睡时间分布');
    return section ? section.textContent : '';
  });
  check(
    '本周入睡分布随区间（无 40 天前 22:00 桶）',
    !bedRowsText.includes('22:00') && bedRowsText.length > 0,
    `${bedRowsText.slice(0, 36)} | cards=${sleepCardTitles.join(',')}`,
  );
  await capture(page, 'sleep-week.png');

  // 6. 顶栏对称
  const topbar = await page.getByTestId('stat-topbar').evaluate((el) => {
    const style = getComputedStyle(el);
    return { left: style.paddingLeft, right: style.paddingRight, noOverflow: el.scrollWidth <= el.clientWidth };
  });
  check('顶栏左右对称', topbar.left === topbar.right && topbar.noOverflow, `${topbar.left}/${topbar.right}`);

  // 7. 左栏收起与展开
  await page.getByTestId('stat-toggle-left-btn').click();
  await page.waitForTimeout(300);
  const railHidden = await page.evaluate(() => document.querySelector('[data-testid="stat-left-rail"]').hidden);
  check('左栏收起', railHidden === true);
  await page.getByTestId('stat-toggle-left-btn').click();
  await page.waitForTimeout(300);

  // 8. 读数气泡
  await page.getByRole('button', { name: /全部总览/ }).click();
  await page.waitForTimeout(400);
  await page.locator('.stat-bar-col').first().hover();
  await page.waitForTimeout(200);
  const tipVisible = await page.evaluate(() => document.querySelector('.stat-tooltip')?.classList.contains('is-visible'));
  check('读数气泡显示', Boolean(tipVisible));
  await page.mouse.move(10, 10);

  // 9. 导出弹窗确认 → PNG 真实落盘到隔离目录（切回今日页签验证每日总结导出合同）
  await page.getByRole('button', { name: '今日' }).click();
  await page.waitForTimeout(400);
  const filesBeforeExport = (await readdir(exportDir)).length;
  await page.getByTestId('statistics-export-button').click();
  await page.getByTestId('stat-export-modal').waitFor({ state: 'visible', timeout: 10_000 });
  check('导出弹窗打开', await page.getByTestId('stat-export-modal').isVisible());
  console.log('[qa-timing] errs@modal=', report.consoleErrors.length);
  await page.evaluate(() => {
    window.__scanResult = null;
    window.__docSample = null;
    const sampleScan = () => {
      if (window.__docSample) return;
      const props = ['color', 'backgroundColor', 'borderTopColor', 'borderBottomColor', 'boxShadow', 'outlineColor', 'backgroundImage'];
      document.querySelectorAll('html, body, .stat-heat-cell, .stat-bar-fill, .tm-rail-item, .stat-shell *').forEach((el) => {
        props.forEach((prop) => {
          const value = getComputedStyle(el)[prop];
          if (value && (value.includes('color(') || value.includes('color-mix')) && !window.__docSample) {
            window.__docSample = el.tagName + '.' + String(el.className).slice(0, 30) + '::' + prop + ' = ' + value.slice(0, 140);
          }
        });
      });
    };
    const sampleTimer = setInterval(sampleScan, 50);
    setTimeout(() => clearInterval(sampleTimer), 4000);
    const scan = () => {
      const host = document.querySelector('[data-export-capture-host]');
      if (!host) return;
      const bad = [];
      ['color', 'backgroundColor', 'borderTopColor', 'borderBottomColor', 'boxShadow', 'outlineColor', 'backgroundImage'].forEach((prop) => {
        host.querySelectorAll('*').forEach((el) => {
          const value = getComputedStyle(el)[prop];
          if (value && (value.includes('color(') || value.includes('color-mix'))) {
            bad.push((el.className || el.tagName).toString().slice(0, 40) + '::' + prop + '=' + value.slice(0, 80));
          }
        });
      });
      if (bad.length && !window.__scanResult) window.__scanResult = bad.slice(0, 6);
    };
    window.__scanTimer = setInterval(scan, 16);
  });
  await page.getByTestId('stat-export-confirm').click();
  await page.waitForTimeout(2500);
  const badColorNodes = await page.evaluate(() => {
    clearInterval(window.__scanTimer);
    return { result: window.__scanResult || 'clean-or-host-unseen', docSample: window.__docSample || 'no-sample' };
  });
  console.log('[stat-decarding-qa] bad color scan:', JSON.stringify(badColorNodes));
  let exportedPng;
  for (let waited = 0; waited <= 20_000; waited += 1000) {
    await page.waitForTimeout(1000);
    const files = await readdir(exportDir);
    exportedPng = files.find((file) => file.endsWith('.png'));
    if (exportedPng) break;
  }
  const filesAfterExport = await readdir(exportDir);
  console.log('[qa-timing] errs@after-export=', report.consoleErrors.length, JSON.stringify(report.consoleErrors.map((e) => e.slice(0, 60))));
  check('导出 PNG 真实落盘', filesAfterExport.length > filesBeforeExport && Boolean(exportedPng), `${exportedPng ?? '无文件'} console=${report.consoleErrors.slice(0, 2).join(' | ')}`);
  check('导出文件名为今日合同', !exportedPng || /^青竹_数据统计_今日_\d{4}-\d{2}-\d{2}\.png$/.test(exportedPng), exportedPng);
  await capture(page, 'after-export.png');

  // 10. 窄屏抽屉（1180×860：画布宽 < 980 容器断点；先确保外壳侧栏展开，避免 74px 收起态把画布宽顶到断点上方）
  await page.setViewportSize({ width: 1180, height: 860 });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const toggle = document.querySelector('[data-testid="sidebar-collapse-toggle"]');
    const shell = document.querySelector('[data-testid="lm-app-shell"]');
    if (toggle && shell && shell.classList.contains('lm-app-shell--sidebar-collapsed')) {
      toggle.click();
    }
  });
  await page.waitForTimeout(800);
  const narrowDebug = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    shellWidth: document.querySelector('[data-testid="stat-shell"]')?.clientWidth,
    zoom: window.electronAPI?.getZoomFactor?.(),
  }));
  const narrowRailVisible = await page.getByTestId('stat-left-rail').isVisible();
  const backdropVisible = await page.evaluate(() => !document.querySelector('[data-testid="stat-rail-backdrop"]')?.hidden);
  check('窄屏自动收起抽屉', !narrowRailVisible && !backdropVisible, `rail=${narrowRailVisible} backdrop=${backdropVisible} ${JSON.stringify(narrowDebug)}`);
  // 点开关钮打开抽屉：rail 以绝对定位抽屉呈现且遮罩出现
  await page.getByTestId('stat-toggle-left-btn').click();
  await page.waitForTimeout(400);
  const drawerOpenRail = await page.getByTestId('stat-left-rail').isVisible();
  const drawerOpenBackdrop = await page.evaluate(() => !document.querySelector('[data-testid="stat-rail-backdrop"]')?.hidden);
  check('窄屏抽屉可打开且遮罩出现', drawerOpenRail && drawerOpenBackdrop, `rail=${drawerOpenRail} backdrop=${drawerOpenBackdrop}`);
  if (drawerOpenBackdrop) {
    await page.getByTestId('stat-rail-backdrop').click();
    await page.waitForTimeout(300);
    check('遮罩点击收抽屉', !(await page.getByTestId('stat-left-rail').isVisible()));
  }
  const narrowOverflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    shell: (() => { const el = document.querySelector('[data-testid="stat-shell"]'); return el.scrollWidth <= el.clientWidth; })(),
  }));
  check('1180×860 无横向溢出', narrowOverflow.doc && narrowOverflow.shell, JSON.stringify(narrowOverflow));
  await capture(page, 'statistics-narrow.png');

  // 11. 乱码守卫
  const hasReplacementChar = await page.evaluate(() => document.body.innerHTML.includes('\uFFFD'));
  check('无乱码字符', !hasReplacementChar);

  // 12. 深色暖炭
  await page.evaluate(async () => {
    const db = await window.electronAPI.dbRead();
    await window.electronAPI.dbUpdate('settings', {
      ...db.settings,
      interface: { ...db.settings.interface, colorModePref: 'dark', themeAccent: 'emerald', themeTimeAuto: false },
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  await page.getByTestId('sidebar-nav-4').click();
  await page.getByTestId('stat-shell').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(400);
  check('深色模式渲染', await page.evaluate(() => document.documentElement.getAttribute('data-color-mode') === 'dark'));
  await capture(page, 'statistics-dark.png');

  const consoleErrors = report.consoleErrors;
  check('无控制台错误', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  check('无页面异常', report.pageErrors.length === 0, report.pageErrors.slice(0, 3).join(' | '));

  await writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  const failed = report.checks.filter((item) => !item.passed);
  console.log(`[stat-decarding-qa] checks=${report.checks.length} failed=${failed.length} report=${path.join(outDir, 'report.json')}`);
  await app.close();
  if (failed.length) process.exitCode = 1;
}
