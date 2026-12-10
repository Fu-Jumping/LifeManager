// 全站通用弹窗（PaperModal）高度回归量尺：计划清单 33 个弹窗形态中 27 个逐个打开（截图 + 机器量高），
//   6 个经核实「界面操作不可达」（无任何正常入口，见 STATES 里的 unreachableReason），默认跳过并如实记录：
//   03 任务详情内嵌补充弹窗、25 今天还没有日记（创建失败态）、26 重命名弹窗、31a/31b 饮食记录弹窗、32 餐盘图标弹窗。
//   （这些弹窗组件本身存在且样式补丁存在，但当前版本没有任何界面路径能打开它们；不得为拍弹窗改产品代码。）
// 用途：全站统一修复（docs/plans/2026-12-07-paper-modal-global-height-fix-plan.md）前各拍一套留底、修复后对比。
// 做法：照 decarding-batch-c-electron-check.mjs 的成熟套路——构建产物 + NODE_ENV=production 启动，
//   LM_USER_DATA_DIR / LM_JOURNAL_ROOT 指到 artifacts 下自己的隔离目录，绝不读写 %APPDATA%\lifemanager；
//   示例数据用 window.electronAPI.dbUpdate 注入最小集；1440x900 浅/深 + 960x900 浅共三趟。
// 输出：artifacts/visual-qa/paper-modal-height/<phase>/ 下的 shots/、report.json、summary.txt。
// 默认只量不判（修复前数字本来就是坏的）；带 --expect=fixed 时按修复后期望断言：应变紧凑形态
//   标题区 ≤84px（纯标题 68、标题下带说明行 81 都合格）、按钮区没有算合格 / 有则 ≤72px（标准 64，内容撑高最多 70）、
//   空白带 <8px；上轮已单独修过的形态与修复前基准（before/report.json 同形态同趟次）相差 ≤2px
//   （例外：29 导出本周期统计总结按钮区 89→64 属预期，按紧凑标准判）。断言不过退出码 1。
// 退出码：全部形态成功打开并截图 0；有形态失败（或 --expect 断言不过）1；脚本自身异常 2；卡死被看门狗结束 3。
// 用法：
//   修复前：node scripts/visual-qa/paper-modal-height-regression.mjs --phase=before
//   修复后：node scripts/visual-qa/paper-modal-height-regression.mjs --phase=after --expect=fixed
// 迭代可用 --only=01,05 只跑部分形态（输出会清空重建，谨慎用于正式留底）。
import { _electron as electron } from 'playwright';
import { readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* ---------------- 参数 ---------------- */

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');

const readArg = (name) => {
  const hit = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const PHASE = (readArg('phase') ?? readArg('out') ?? process.env.LM_PAPER_REGRESSION_PHASE ?? 'before')
  .replace(/[^\w-]/g, '') || 'before';
const EXPECT_FIXED = (readArg('expect') ?? process.env.LM_PAPER_REGRESSION_EXPECT) === 'fixed';
const ONLY_IDS = (() => {
  const raw = readArg('only') ?? process.env.LM_PAPER_REGRESSION_ONLY;
  return raw ? new Set(raw.split(',').map((item) => item.trim()).filter(Boolean)) : null;
})();

/* ---------------- 目录与输出 ---------------- */

const baseDir = path.join(repoRoot, 'artifacts', 'visual-qa', 'paper-modal-height');
const outDir = path.join(baseDir, PHASE);
const shotsDir = path.join(outDir, 'shots');
const userDataDir = path.join(outDir, 'userdata');
const journalRoot = path.join(outDir, 'journals');
const notesRoot = path.join(outDir, 'notes-root');
const reportPath = path.join(outDir, 'report.json');
const summaryPath = path.join(outDir, 'summary.txt');

// 负向断言：隔离目录绝不允许指向用户真实数据目录 %APPDATA%\lifemanager（读都不读）。
const REAL_APPDATA_PATTERN = /[\\/]AppData[\\/]+(Roaming|Local)[\\/]+lifemanager/i;
const assertIsolated = (value, label) => {
  if (REAL_APPDATA_PATTERN.test(value)) {
    throw new Error(`隔离断言失败：${label} 指向了用户真实数据目录（${value}），拒绝启动`);
  }
  if (!value.startsWith(path.join(repoRoot, 'artifacts'))) {
    throw new Error(`隔离断言失败：${label} 不在仓库 artifacts 目录下（${value}）`);
  }
};

/* ---------------- 报告骨架 ---------------- */

const report = {
  phase: PHASE,
  expectFixed: EXPECT_FIXED,
  onlyIds: ONLY_IDS ? [...ONLY_IDS] : null,
  startedAt: new Date().toISOString(),
  userDataDir,
  journalRoot,
  isolationChecked: false,
  zoomFactor: null,
  states: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  baselineWarnings: [],
  error: null,
  stalled: false,
};

const markProgress = (step) => {
  progress.lastStep = step;
  progress.lastStepAt = Date.now();
};

/* ---------------- 防卡死：进度打点 + 卡住自动收尾 + 随时落盘 ---------------- */

const STALL_LIMIT_MS = Number(process.env.LM_REG_STALL_MINUTES ?? 6) * 60_000;
const progress = { lastStep: '启动', lastStepAt: Date.now() };
let activeApp = null;
const appProcesses = new Map();

const finalizeReport = () => {
  report.finishedAt = new Date().toISOString();
  report.stateCount = report.states.length;
  report.okStateCount = report.states.filter((s) => s.ok).length;
};

const flushReport = async () => {
  finalizeReport();
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
};

const writeSummary = async () => {
  const lines = [];
  lines.push(`PaperModal 高度回归（${PHASE}）  ${report.startedAt}`);
  lines.push(`期望模式：${EXPECT_FIXED ? 'expect=fixed（按修复后期望断言）' : '只量不判'}`);
  lines.push('说明：单位为像素；空白带=内容盒（扣掉内衬垫）底边到最后一个子元素底边的距离，内容溢出可滚动时为负值并标注。');
  lines.push('');
  for (const s of report.skippedStates ?? []) {
    lines.push(`跳过 ${s.num} ${s.name}：${s.reason}`);
    lines.push('');
  }
  for (const state of report.states) {
    lines.push(`${state.num} ${state.name}${state.patched ? '（上轮已单独修过）' : ''}`);
    if (!state.results?.length) {
      lines.push('    （没有成功打开，无数据）');
      continue;
    }
    for (const r of state.results) {
      if (!r.ok) {
        lines.push(`    [${r.mode} ${r.size}] 失败：${String(r.error ?? '').slice(0, 120)}`);
        continue;
      }
      const m = r.metrics ?? {};
      const scrollable = (m.bodyScrollHeight ?? 0) > (m.bodyClientHeight ?? 0) + 2;
      const gapShown = scrollable ? `${m.gapInsideContent}(内容溢出可滚动)` : m.gapInsideContent;
      lines.push(
        `    [${r.mode} ${r.size}] 标题区=${m.headerHeight ?? '?'} 按钮区=${m.footerHeight ?? '?'} `
        + `内容区=${m.bodyHeight ?? '?'} 空白带=${gapShown ?? '?'} 外壳=${m.shellHeight ?? '?'} `
        + `截图=${path.basename(r.screenshot ?? '')}`,
      );
    }
  }
  if (report.error) lines.push(`\n脚本异常：${String(report.error).slice(0, 300)}`);
  await writeFile(summaryPath, `${lines.join('\n')}\n`, 'utf8');
};

const killOwnApp = async () => {
  const app = activeApp;
  activeApp = null;
  if (!app) return;
  const proc = appProcesses.get(app);
  const pid = proc?.pid;
  try {
    await Promise.race([app.close(), new Promise((resolve) => setTimeout(resolve, 8_000))]);
  } catch {
    // 关不掉就走下面按进程号结束
  }
  if (proc && proc.exitCode === null && Number.isFinite(pid)) {
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  }
};

const stallWatchdog = setInterval(() => {
  const idleMs = Date.now() - progress.lastStepAt;
  if (idleMs < STALL_LIMIT_MS || report.stalled) return;
  report.stalled = true;
  report.error = `脚本卡住：在「${progress.lastStep}」停留超过 ${Math.round(idleMs / 1000)} 秒没有任何进展`;
  console.error(`[modal-height-qa] ${report.error}`);
  clearInterval(stallWatchdog);
  flushReport()
    .catch(() => undefined)
    .then(() => writeSummary().catch(() => undefined))
    .then(() => killOwnApp())
    .then(() => process.exit(3));
}, 20_000);
stallWatchdog.unref?.();

/* ---------------- Electron 启动 ---------------- */

const launchApp = async () => {
  const app = await electron.launch({
    args: [repoRoot],
    env: { ...process.env, LM_USER_DATA_DIR: userDataDir, LM_JOURNAL_ROOT: journalRoot, NODE_ENV: 'production' },
    timeout: 90_000,
  });
  activeApp = app;
  appProcesses.set(app, app.process());
  const page = await app.firstWindow();
  await page.addInitScript(() => sessionStorage.setItem('splashShown', 'true'));
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText ?? 'unknown';
    if (errorText.includes('ERR_ABORTED') || errorText.includes('NS_BINDING_ABORTED')) return;
    report.failedRequests.push(`${request.method()} ${request.url()}: ${errorText}`);
  });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 90_000 });
  return { app, page };
};

const closeOwnApp = async (app) => {
  if (activeApp === app) activeApp = null;
  await Promise.race([app.close(), new Promise((resolve) => setTimeout(resolve, 15_000))]).catch(() => undefined);
  const proc = appProcesses.get(app);
  if (proc && proc.exitCode === null && Number.isFinite(proc.pid)) {
    spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  }
  for (let i = 0; i < 40 && proc && proc.exitCode === null; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  appProcesses.delete(app);
};

/* ---------------- 主题 / 导航 ---------------- */

const setColorMode = async (page, mode) => {
  await page.evaluate(async ({ nextMode }) => {
    const db = await window.electronAPI.dbRead();
    await window.electronAPI.dbUpdate('settings', {
      ...db.settings,
      interface: {
        ...db.settings.interface,
        colorModePref: nextMode,
        themeAccent: 'emerald',
        themeTimeAuto: false,
      },
    });
  }, { nextMode: mode });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 90_000 });
  await page.waitForFunction(
    (nextMode) => document.documentElement.getAttribute('data-color-mode') === nextMode,
    mode,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(1200);
};

const PAGE_NAV = {
  daily: { nav: '1', scene: 'home-summary-page' },
  task: { nav: '2', scene: 'task-manager-figma-scene' },
  focus: { nav: '3', scene: 'focus-paper-scene' },
  statistics: { nav: '4', scene: 'statistics-figma-scene' },
  calendar: { nav: '7', scene: 'calendar-paper-scene' },
  health: { nav: '8', scene: 'health-record-figma-scene' },
  notes: { nav: '9', scene: 'notes-figma-scene' },
  journal: { nav: '10', scene: 'journal-library-workbench' },
  ai: { nav: '11', scene: null },
  project: { nav: '12', scene: 'project-companion-page' },
};

// 稳妥点击：常规点击失败时按 Esc 解卡重试，最后兜底直接触发界面的点击事件（与真实点击走同一处理函数）。
// 背景：偶发整窗点击被卡住的拖拽状态/瞬时悬浮层挡住，Playwright 一直等不到「可点击」，卡死整趟。
const clickResilient = async (page, click, domSelector, { label = '', forceAfterRetry = true, domText = '' } = {}) => {
  try {
    await click({ timeout: 12_000 });
    return;
  } catch {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(400);
  }
  try {
    await click({ timeout: 12_000 });
    return;
  } catch {
    // 继续兜底
  }
  if (forceAfterRetry) {
    try {
      await click({ timeout: 10_000, force: true });
      return;
    } catch {
      // 继续兜底
    }
  }
  await page.evaluate(({ selector, text, fallbackLabel }) => {
    const candidates = [...document.querySelectorAll(selector)];
    const el = text ? candidates.find((node) => (node.textContent || '').includes(text)) : candidates[0];
    if (!el) throw new Error(`兜底点击找不到元素：${selector}（${fallbackLabel || text || '无标签'}）`);
    el.click();
  }, { selector: domSelector, text: domText, fallbackLabel: label });
};

const gotoPage = async (page, pageKey) => {
  const { nav, scene } = PAGE_NAV[pageKey];
  await clickResilient(
    page,
    (options) => page.getByTestId(`sidebar-nav-${nav}`).click(options),
    `[data-testid="sidebar-nav-${nav}"]`,
    { label: `导航 ${pageKey}` },
  );
  if (scene) {
    await page.getByTestId(scene).waitFor({ state: 'visible', timeout: 60_000 });
  } else if (pageKey === 'ai') {
    await page.locator('.aiwb-workspace').waitFor({ state: 'visible', timeout: 60_000 });
  }
  await page.evaluate((sceneId) => {
    const root = sceneId ? document.querySelector(`[data-testid="${sceneId}"]`) : document.body;
    if (!root) return;
    root.querySelectorAll('*').forEach((node) => {
      if (node.scrollTop > 0) node.scrollTop = 0;
    });
  }, scene);
  await page.mouse.move(400, 12);
  await page.waitForTimeout(450);
};

/* ---------------- 弹窗可见性 / 量高 ---------------- */

const countVisibleShells = (page) => page.evaluate(() => (
  [...document.querySelectorAll('.paper-modal__shell')].filter((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  }).length
));

const waitShellCount = async (page, expected, timeout = 15_000) => {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (Date.now() > deadline) throw new Error(`等待可见弹窗外壳数量 >= ${expected} 超时（当前 ${await countVisibleShells(page)}）`);
    if ((await countVisibleShells(page)) >= expected) return;
    await page.waitForTimeout(250);
  }
};

const waitTestId = async (page, testId, timeout = 15_000) => {
  await page.getByTestId(testId).first().waitFor({ state: 'visible', timeout });
};

// 量最上面一层可见弹窗（同屏有多个时取 DOM 里最后一个，即二级弹窗）
const measureTopShell = (page) => page.evaluate(() => {
  const shells = [...document.querySelectorAll('.paper-modal__shell')].filter((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  });
  const shell = shells[shells.length - 1] ?? null;
  if (!shell) return null;
  const header = shell.querySelector('.paper-modal__header');
  const body = shell.querySelector('.paper-modal__body');
  const footer = shell.querySelector('.paper-modal__footer');
  const bodyRect = body ? body.getBoundingClientRect() : null;
  const bodyStyle = body ? getComputedStyle(body) : null;
  const paddingBottom = bodyStyle ? Number.parseFloat(bodyStyle.paddingBottom) || 0 : 0;
  let maxBottom = null;
  let lastChild = null;
  if (body) {
    let best = -Infinity;
    for (const child of body.children) {
      const r = child.getBoundingClientRect();
      const cs = getComputedStyle(child);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (r.width <= 0 && r.height <= 0) continue;
      if (r.bottom > best) {
        best = r.bottom;
        lastChild = `${child.tagName.toLowerCase()}.${String(child.className).slice(0, 48)}`;
      }
    }
    if (Number.isFinite(best)) maxBottom = best;
  }
  return {
    shellHeight: Math.round(shell.getBoundingClientRect().height),
    shellOffsetHeight: shell.offsetHeight,
    headerHeight: header ? header.offsetHeight : null,
    footerHeight: footer ? footer.offsetHeight : null,
    bodyHeight: body ? body.offsetHeight : null,
    bodyScrollHeight: body ? body.scrollHeight : null,
    bodyClientHeight: body ? body.clientHeight : null,
    bodyPaddingBottom: Math.round(paddingBottom),
    // 到内容区边框盒底边的原始距离（内容溢出可滚动时为负值）
    gapToBodyBottom: (bodyRect && maxBottom != null) ? Math.round(bodyRect.bottom - maxBottom) : null,
    // 空白带口径：内容盒（扣掉内衬垫）底边到最后一个子元素底边的距离
    gapInsideContent: (bodyRect && maxBottom != null)
      ? Math.round((bodyRect.bottom - paddingBottom) - maxBottom)
      : null,
    lastChild,
    visibleShellCount: shells.length,
  };
});

/* ---------------- 文件写权限拒绝（25 号形态要用） ---------------- */

// icacls 临时拒绝/恢复某文件的「写数据」（WD）权限，只作用于本脚本沙箱目录里的文件。
const icaclsDenyWrite = (target) => new Promise((resolve) => {
  const child = spawn('icacls', [target, '/deny', '*S-1-1-0:(WD,AD)'], { stdio: 'ignore' });
  child.on('exit', () => resolve());
  child.on('error', () => resolve());
});
const icaclsRestore = (target) => new Promise((resolve) => {
  const child = spawn('icacls', [target, '/remove:d', '*S-1-1-0'], { stdio: 'ignore' });
  child.on('exit', () => resolve());
  child.on('error', () => resolve());
});
const denyWriteAccess = (target) => icaclsDenyWrite(target);
const allowWriteAccess = (target) => icaclsRestore(target);

/* ---------------- 关闭残留弹层 ---------------- */

const hasOpenAntModal = (page) => page.evaluate(() => (
  [...document.querySelectorAll('.ant-modal-wrap')].some((w) => {
    const cs = getComputedStyle(w);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number.parseFloat(cs.opacity || '1') > 0.05;
  })
));

const closeAnyOverlay = async (page) => {
  for (let i = 0; i < 6; i += 1) {
    const open = await page.evaluate(() => ({
      popover: Boolean(document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden), .ant-dropdown:not(.ant-dropdown-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden)')),
      paperModal: [...document.querySelectorAll('[class*="paper-modal"]')].some((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      }),
    }));
    const modalOpen = await hasOpenAntModal(page);
    if (!modalOpen && !open.popover && !open.paperModal) return;
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(350);
  }
};

/* ---------------- 示例数据注入（最小集） ---------------- */

const seedData = (page) => page.evaluate(async () => {
  const now = new Date().toISOString();
  const pad = (v) => String(v).padStart(2, '0');
  const fmt = (offset) => {
    const d = new Date(Date.now() - offset * 86400000);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  // 本周周一（周一起始为默认配置）：用于课程周次与复盘信件窗口
  const monday = new Date();
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + 6);
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayDow = ((new Date().getDay() + 6) % 7) + 1; // 1=周一 … 7=周日

  const db = await window.electronAPI.dbRead();

  const tasks = [
    // status/scene 必须用组件查表的合法键值（todo/blocked/in_review/completed；study/life/...），
    // 否则任务详情弹窗按键直查会崩（TASK_STATUSES 无 in_progress 键）。
    { id: 'qa-t1', title: '整理高等数学第三章错题', desc: '回归验收示例任务（只读详情用）', status: 'todo', scene: 'study', quadrant: 'q1', date: fmt(0), startDate: fmt(0), planDate: fmt(0), color: '#2a8851', isDailyPlan: false, timeSpent: 45, estMinutes: 60, createdAt: now, updatedAt: now },
    { id: 'qa-t2', title: '确认纸面版式样板页改造方案', status: 'completed', scene: 'life', quadrant: 'q1', date: fmt(0), startDate: fmt(0), planDate: fmt(0), color: '#1688be', isDailyPlan: false, timeSpent: 40, estMinutes: 40, createdAt: now, updatedAt: now },
    { id: 'qa-t3', title: '英语听力真题与网课复听', status: 'todo', scene: 'study', quadrant: 'q2', date: fmt(0), startDate: fmt(0), planDate: fmt(0), color: '#7950c9', isDailyPlan: false, timeSpent: 0, estMinutes: 30, createdAt: now, updatedAt: now },
    // 普通任务 + 时间型进度配置：任务详情内嵌「补录」二级弹窗要用
    { id: 'qa-t6', title: '回归验收：时间型进度普通任务', desc: '详情里应出现补录入口', status: 'todo', scene: 'study', quadrant: 'q2', date: fmt(0), startDate: fmt(0), planDate: fmt(0), color: '#d98b16', isDailyPlan: false, timeSpent: 90, estMinutes: 600, progressConfig: { type: 'time', total: 600, unit: '分钟', currentCount: 90 }, createdAt: now, updatedAt: now },
    // 进度型任务：项目陪跑进度面板选中后点「编辑项目」开详情用（进度面板按 in_progress 展示，合法）
    { id: 'qa-p1', title: '英语六级真题冲刺', status: 'in_progress', scene: 'study', dateMode: 'progress', startDate: fmt(20), color: '#1688be', isDailyPlan: false, timeSpent: 0, progressConfig: { type: 'count', total: 10, unit: '套', currentCount: 6 }, createdAt: now, updatedAt: now },
    // 时长型进度任务：进度详情内嵌「补录」入口只对时长型出现
    { id: 'qa-p2', title: '毕设论文写作冲刺', status: 'in_progress', scene: 'study', dateMode: 'progress', startDate: fmt(30), color: '#2a8851', isDailyPlan: false, timeSpent: 0, progressConfig: { type: 'time', total: 1500, unit: '分钟', currentCount: 900 }, createdAt: now, updatedAt: now },
  ];
  const focusLogs = [
    { id: 'qa-f1', date: fmt(0), startTime: '09:00', endTime: '09:40', duration: 40, tag: '确认纸面版式样板页改造方案', createdAt: now, updatedAt: now },
    { id: 'qa-f2', date: fmt(0), startTime: '10:00', endTime: '10:35', duration: 35, tag: '整理高等数学第三章错题', createdAt: now, updatedAt: now },
    { id: 'qa-f3', date: fmt(1), startTime: '20:00', endTime: '20:50', duration: 50, tag: '英语六级真题冲刺', createdAt: now, updatedAt: now },
  ];
  const sleepRecords = [0, 1, 2].map((offset, i) => ({
    id: `qa-sleep-${i}`,
    date: fmt(offset),
    bedTime: '23:30',
    wakeTime: '07:00',
    duration: 420,
    latency: 12,
    quality: 4,
    wakeEnergy: 4,
    awakenings: 0,
    tags: ['reading'],
    note: '',
    createdAt: now,
    updatedAt: now,
  }));
  const waterRecords = [{
    id: 'qa-water-0',
    date: fmt(0),
    amount: 1400,
    goal: 2000,
    goalUpdatedAt: now,
    intakes: [{ id: 'qa-wi-1', amount: 700, time: '09:30' }, { id: 'qa-wi-2', amount: 700, time: '15:00' }],
    createdAt: now,
    updatedAt: now,
  }];
  const dietRecords = [0, 0, 1].map((offset, i) => ({
    id: `qa-diet-${i}`,
    date: fmt(offset),
    time: ['08:10', '12:25', '12:40'][i],
    type: ['breakfast', 'lunch', 'lunch'][i],
    name: ['全麦吐司 + 温牛奶 + 水煮蛋', '黑椒鸡胸肉杂粮碗', '番茄牛腩饭 + 时蔬'][i],
    feeling: 'perfect',
    source: '自制',
    tags: ['homemade'],
    cost: 15,
    createdAt: now,
    updatedAt: now,
  }));
  const semesters = [{
    id: 'qa-semester-1',
    name: '回归验收学期',
    startDate: iso(new Date(monday.getTime() - 21 * 86400000)), // 学期第 4 周
    totalWeeks: 20,
    isCurrent: true,
    createdAt: now,
    updatedAt: now,
  }];
  const courses = [{
    id: 'qa-course-1',
    name: '高等数学（回归验收）',
    teacher: '验收老师',
    color: '#1688be',
    defaultLocation: '教学楼 301',
    schedule: [{
      id: 'qa-schedule-1',
      dayOfWeek: todayDow,
      startTime: '10:00',
      endTime: '11:40',
      weekType: 'all',
      startWeek: 1,
      endWeek: 20,
    }],
    semesterId: 'qa-semester-1',
    note: '',
    createdAt: now,
    updatedAt: now,
  }];
  const reflectionLetters = [{
    id: 'qa-letter-1',
    weekStart: iso(monday),
    weekEnd: iso(sunday),
    generatedAt: now,
    providerModel: 'qa-seed',
    observations: [
      { dimension: 'task', text: '本周任务推进节奏稳定。', dataStatus: 'sufficient', evidence: ['qa-seed'] },
      { dimension: 'focus', text: '专注时段集中在上午。', dataStatus: 'sufficient', evidence: ['qa-seed'] },
    ],
    suggestedAction: { title: '把高数错题本第三章过一遍', status: 'suggested' },
    encouragement: '稳住节奏，按部就班。',
    privacyLevel: 'S1-local',
    derivedFrom: ['qa-seed'],
    createdAt: now,
    updatedAt: now,
  }];

  const merge = (key, items) => window.electronAPI.dbUpdate(key, [...(db[key] || []), ...items]);
  await merge('tasks', tasks);
  await merge('focusLogs', focusLogs);
  await merge('sleepRecords', sleepRecords);
  await merge('waterRecords', waterRecords);
  await merge('dietRecords', dietRecords);
  await merge('semesters', semesters);
  await merge('courses', courses);
  await merge('reflectionLetters', reflectionLetters);
  window.localStorage.setItem('focusTimerLastMode', 'pomodoro');
});

/* ---------------- 33 个弹窗形态定义 ----------------
 * patched=true 表示上一轮已单独修过（修后外观应保持不变，不作紧凑断言）。
 * waitTestId：弹窗本体有专属 data-testid 的直接等它；没有的等「可见外壳数量」。
 */

const STATES = [
  {
    num: '01', id: 'task-create', name: '新建任务', page: 'task', patched: false,
    run: async (page) => {
      await gotoPage(page, 'task');
      await page.getByRole('button', { name: '新建任务' }).first().click();
      await waitTestId(page, 'task-edit-paper-modal');
    },
  },
  {
    // 注意：任务管理页点任务打开的是侧边检视面板；TaskInfoModal 实际挂在每日总结页的目标卡上
    num: '02', id: 'task-info', name: '任务详情（只读查看）', page: 'daily', patched: false,
    run: async (page) => {
      await gotoPage(page, 'daily');
      await page.getByTestId('home-task-qa-t1').locator('button').first().click();
      await waitTestId(page, 'task-info-paper-modal');
    },
  },
  {
    // 2026-12-07 核实：详情弹窗的「补录」分支要求任务是进度模式+时长类型，但这类任务在所有挂载点
    // （每日总结/专注/日历/周复盘）都会先按 isProjectTask 分流到进度详情弹窗；而详情内的「编辑」
    // 也会先关闭详情再开编辑弹窗，不存在「详情原地刷新出补录」的正常路径。界面操作不可达，脚本
    // 默认跳过并如实记录；其内嵌补充弹窗与 09（进度详情内嵌补充）是同族同尺寸档形态。
    num: '03', id: 'task-info-supplement', name: '任务详情内嵌补充弹窗', page: 'daily', patched: false,
    unreachableReason: '「补录」分支要求进度模式+时长类型，但这类任务全站都会路由到进度详情弹窗（09），详情内编辑又会先关闭详情，界面操作不可达',
    run: async (page) => {
      await gotoPage(page, 'daily');
      await page.getByTestId('home-task-qa-t6').locator('button').first().click();
      await waitTestId(page, 'task-info-paper-modal');
      await page.getByTestId('task-info-paper-modal').getByRole('button', { name: /补\s*录/ }).first().click();
      await waitShellCount(page, 2);
    },
  },
  {
    num: '04', id: 'task-date-config', name: '日期与项目设置', page: 'task', patched: false,
    run: async (page) => {
      await gotoPage(page, 'task');
      await page.getByRole('button', { name: '新建任务' }).first().click();
      await waitTestId(page, 'task-edit-paper-modal');
      await page.getByTestId('task-edit-paper-modal').getByRole('button', { name: '打开日期配置' }).first().click();
      await waitTestId(page, 'task-date-config-paper-modal');
    },
  },
  {
    num: '05', id: 'recycle-bin', name: '回收站', page: 'task', patched: false,
    run: async (page) => {
      await gotoPage(page, 'task');
      await page.locator('button[title="回收站"]').first().click();
      await waitTestId(page, 'recycle-bin-paper-modal');
    },
  },
  {
    num: '06', id: 'tomorrow-plan', name: '明日计划（一级）', page: 'daily', patched: false,
    run: async (page) => {
      await gotoPage(page, 'daily');
      await page.locator('[aria-label="打开明日计划"]').first().click();
      await waitTestId(page, 'tomorrow-planning-paper-modal');
    },
  },
  {
    num: '07', id: 'tomorrow-add', name: '添加新任务（明日计划内二级）', page: 'daily', patched: false,
    run: async (page) => {
      await gotoPage(page, 'daily');
      await page.locator('[aria-label="打开明日计划"]').first().click();
      await waitTestId(page, 'tomorrow-planning-paper-modal');
      await page.getByTestId('tomorrow-planning-paper-modal').getByRole('button', { name: '添加新任务' }).first().click();
      await waitTestId(page, 'tomorrow-add-task-paper-modal');
    },
  },
  {
    // 入口：进度面板点任务行选中，下方详情区出现「编辑项目」按钮，点它打开进度详情弹窗
    num: '08', id: 'progress-info', name: '进度任务详情（只读）', page: 'project', patched: false,
    run: async (page) => {
      await gotoPage(page, 'project');
      await page.getByTestId('project-companion-tab-progress').click();
      await page.waitForTimeout(600);
      await page.getByTestId('project-companion-page').getByText('英语六级真题冲刺').first().click();
      await page.waitForTimeout(400);
      await page.getByTestId('project-companion-page').getByRole('button', { name: '编辑项目' }).first().click();
      await waitTestId(page, 'progress-task-paper-modal');
    },
  },
  {
    // 「补录」入口只对时长型进度任务出现，用 qa-p2（1500 分钟）
    num: '09', id: 'progress-supplement', name: '进度详情内嵌补充弹窗', page: 'project', patched: false,
    run: async (page) => {
      await gotoPage(page, 'project');
      await page.getByTestId('project-companion-tab-progress').click();
      await page.waitForTimeout(600);
      await page.getByTestId('project-companion-page').getByText('毕设论文写作冲刺').first().click();
      await page.waitForTimeout(400);
      await page.getByTestId('project-companion-page').getByRole('button', { name: '编辑项目' }).first().click();
      await waitTestId(page, 'progress-task-paper-modal');
      await page.locator('[aria-label="project-detail-supplement-trigger"]').first().click();
      await waitTestId(page, 'progress-task-supplement-paper-modal');
    },
  },
  {
    num: '10', id: 'habit-form', name: '新建 / 编辑习惯', page: 'project', patched: false,
    run: async (page) => {
      await gotoPage(page, 'project');
      await page.getByTestId('project-companion-tab-habits').click();
      await page.getByTestId('habit-tracker-figma-scene').waitFor({ state: 'visible', timeout: 15_000 });
      await page.getByTestId('project-companion-create-button').click();
      await waitShellCount(page, 1);
      await page.waitForTimeout(400);
    },
  },
  {
    num: '11', id: 'countdown-form', name: '新建 / 编辑重要日子', page: 'project', patched: false,
    run: async (page) => {
      await gotoPage(page, 'project');
      await page.getByTestId('project-companion-tab-countdowns').click();
      await page.getByTestId('countdown-timer-figma-scene').waitFor({ state: 'visible', timeout: 15_000 });
      await page.getByTestId('project-companion-create-button').click();
      await waitShellCount(page, 1);
      await page.waitForTimeout(400);
    },
  },
  {
    num: '12', id: 'focus-manual', name: '补录今日专注记录', page: 'focus', patched: true,
    run: async (page) => {
      await gotoPage(page, 'focus');
      await page.locator('button[title="补录专注记录"]').first().click();
      await waitTestId(page, 'supplementary-focus-paper-modal');
    },
  },
  {
    num: '13', id: 'focus-recent-detail', name: '专注记录详情', page: 'focus', patched: true,
    run: async (page) => {
      await gotoPage(page, 'focus');
      // 背景：上一形态（12 号补录）收尾按 Esc 关弹窗时，Esc 会先落到专注页快捷键；
      // 窗口有效宽 <900（960 宽在 110% 缩放下约 873）时按设计收起左栏，最近记录行随之
      // 平移出视野、真实点击不到。因此点记录前先确认左栏未收起，收起就点左上角展开按钮
      // 恢复（不依赖上一步留下的左栏状态）。
      const railCollapsed = () => page.evaluate(() => (
        Boolean(document.querySelector('.focus-shell.is-rail-hidden'))
      ));
      if (await railCollapsed()) {
        await page.getByTestId('focus-toggle-left').click();
        await page.waitForFunction(
          () => !document.querySelector('.focus-shell.is-rail-hidden'),
          undefined,
          { timeout: 8_000 },
        );
      }
      await clickResilient(
        page,
        (options) => page.getByTestId('focus-recent-record').first().click(options),
        '[data-testid="focus-recent-record"]',
        { label: '最近专注记录' },
      );
      await waitTestId(page, 'focus-record-detail-paper-modal');
    },
  },
  {
    num: '14', id: 'sleep-record', name: '记录 / 编辑睡眠', page: 'health', patched: true,
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-sleep').click();
      await page.getByTestId('sleep-full-edit-button').click();
      await waitTestId(page, 'sleep-record-paper-modal');
    },
  },
  {
    num: '15', id: 'ai-reflection-consent', name: '发起本周复盘前确认', page: 'ai', patched: false,
    run: async (page) => {
      await gotoPage(page, 'ai');
      const newChat = page.getByTestId('ai-chat-sidebar-new');
      if (await newChat.count()) {
        await newChat.first().click();
        await page.waitForTimeout(600);
      }
      await page.getByRole('button', { name: '发起本周复盘' }).first().click();
      await waitTestId(page, 'reflection-consent-modal');
    },
  },
  {
    num: '16', id: 'settings', name: '用户选项（设置）', page: 'daily', patched: false,
    run: async (page) => {
      await gotoPage(page, 'daily');
      await clickResilient(
        page,
        (options) => page.getByRole('button', { name: '打开设置' }).first().click(options),
        '[aria-label="打开设置"]',
        { label: '打开设置' },
      );
      await waitTestId(page, 'user-options-paper-shell');
    },
  },
  {
    num: '17', id: 'course-list', name: '课程列表', page: 'calendar', patched: false,
    run: async (page) => {
      await gotoPage(page, 'calendar');
      await page.locator('#cal-course-manage-btn').click();
      await waitTestId(page, 'course-list-paper-modal');
    },
  },
  {
    num: '18', id: 'course-detail', name: '课程详情', page: 'calendar', patched: false,
    run: async (page) => {
      await gotoPage(page, 'calendar');
      // 周视图课块实际渲染类名是 cal-event-block is-course（WeekView/CourseBlock 是未挂载的旧组件）；
      // 课块随当前时刻指示线高频重建，先等挂载，再直接触发界面点击事件（与真实点击同一处理函数）。
      // 点课块先打开右侧「课程详情」抽屉，PaperModal 弹窗要再点抽屉里的「完整详情」。
      await page.locator('.cal-event-block.is-course').first().waitFor({ state: 'attached', timeout: 40_000 });
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        const el = document.querySelector('.cal-event-block.is-course');
        if (!el) throw new Error('课块仍未挂载');
        el.click();
      });
      await page.getByText('完整详情').first().click({ timeout: 15_000 });
      await waitTestId(page, 'course-detail-paper-modal');
    },
  },
  {
    num: '19', id: 'course-edit', name: '新建 / 编辑课程', page: 'calendar', patched: false,
    run: async (page) => {
      await gotoPage(page, 'calendar');
      await page.locator('#cal-course-manage-btn').click();
      await waitTestId(page, 'course-list-paper-modal');
      await page.getByTestId('course-list-paper-modal').getByRole('button', { name: '添加新课程' }).click();
      await waitTestId(page, 'course-edit-paper-modal');
    },
  },
  {
    num: '20', id: 'semester-config', name: '学期配置', page: 'calendar', patched: false,
    run: async (page) => {
      await gotoPage(page, 'calendar');
      await page.locator('#cal-semester-btn').click();
      await waitTestId(page, 'semester-config-paper-modal');
    },
  },
  {
    num: '21', id: 'reflection-launcher', name: '周复盘（启动器）', page: 'calendar', patched: false,
    run: async (page) => {
      await gotoPage(page, 'calendar');
      let launcherBtn = page.getByRole('button', { name: '打开本周总结' });
      if (!(await launcherBtn.count()) || !(await launcherBtn.first().isVisible())) {
        await page.locator('#cal-overview-btn').click().catch(() => {});
        await page.waitForTimeout(400);
        launcherBtn = page.getByRole('button', { name: '打开本周总结' });
      }
      await launcherBtn.first().click();
      await waitTestId(page, 'weekly-reflection-launcher-modal');
    },
  },
  {
    num: '22', id: 'reflection-action', name: '确认本份复盘的行动（二级）', page: 'calendar', patched: false,
    run: async (page) => {
      await gotoPage(page, 'calendar');
      let launcherBtn = page.getByRole('button', { name: '打开本周总结' });
      if (!(await launcherBtn.count()) || !(await launcherBtn.first().isVisible())) {
        await page.locator('#cal-overview-btn').click().catch(() => {});
        await page.waitForTimeout(400);
        launcherBtn = page.getByRole('button', { name: '打开本周总结' });
      }
      await launcherBtn.first().click();
      await waitTestId(page, 'weekly-reflection-launcher-modal');
      await page.getByTestId('weekly-reflection-launcher-modal').getByRole('button', { name: /查\s*看/ }).first().click();
      await page.waitForTimeout(300);
      await page.locator('[data-testid^="weekly-reflection-letter-confirm-"]').first().click();
      await waitTestId(page, 'weekly-reflection-launcher-action-modal');
    },
  },
  {
    num: '23', id: 'template-settings', name: '今日记录模板设置', page: 'daily', patched: false,
    run: async (page) => {
      await gotoPage(page, 'daily');
      await clickResilient(
        page,
        (options) => page.locator('[aria-label="今日记录模板设置"]').first().click(options),
        '[aria-label="今日记录模板设置"]',
        { label: '模板设置' },
      );
      await waitTestId(page, 'daily-summary-template-paper-modal');
    },
  },
  {
    num: '24', id: 'home-journal', name: '今日记录（首页日记展开）', page: 'daily', patched: false,
    run: async (page) => {
      await gotoPage(page, 'daily');
      await page.getByTestId('home-journal-expand').click();
      await waitTestId(page, 'home-journal-modal');
    },
  },
  {
    num: '25', id: 'journal-empty', name: '今天还没有日记（日记库空状态）', page: 'journal', patched: false,
    unreachableReason: '只在新建立即失败时出现；当前空库路径不再稳定触发，自动化下无法可靠复现（见 docs/ai/TESTING.md）',
    run: async (page) => {
      // 侧栏默认没有「日记库」入口（App.tsx 过滤了 key 10），入口在笔记页顶部的「日记库」页签。
      // 空弹窗不是自动弹：要点「新建今日日记」且创建失败才弹。
      await gotoPage(page, 'notes');
      await clickResilient(
        page,
        (options) => page.locator('[data-notes-lib="journals"]').first().click(options),
        '[data-notes-lib="journals"]',
        { label: '日记库页签' },
      );
      await page.getByTestId('journal-library-workbench').waitFor({ state: 'visible', timeout: 30_000 });
      // 确定性逼出「创建失败 → 弹窗」：把日记根目录换成同名「文件」。
      // 点「新建今日日记」后：主库写入照常成功，但「创建后同步目录树」在根目录不可用时返回失败，
      // createTodayJournal 返回失败 → 弹出「今天还没有日记」。只动本脚本的沙箱目录。
      await rm(journalRoot, { recursive: true, force: true });
      await writeFile(journalRoot, '', 'utf8');
      await page.waitForTimeout(300);
      // 弹窗等待前允许重试一次点击
      const emptyShell = page.locator('.paper-modal__shell', { hasText: '今天还没有日记' }).first();
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await clickResilient(
          page,
          (options) => page.locator('#notes-new-btn').first().click(options),
          '#notes-new-btn',
          { label: '新建今日日记' },
        );
        try {
          await emptyShell.waitFor({ state: 'visible', timeout: 12_000 });
          break;
        } catch {
          if (attempt === 1) throw new Error('「新建今日日记」后没有弹出「今天还没有日记」');
        }
      }
    },
    cleanup: async () => {
      // 删掉占位文件、把日记根目录建回来，保证后续趟次环境一致
      await rm(journalRoot, { recursive: true, force: true });
      await mkdir(journalRoot, { recursive: true });
    },
  },
  {
    num: '27', id: 'notes-create', name: '新建笔记', page: 'notes', patched: false,
    // cleanup 里点「创建」真建一条笔记，供 26 重命名用
    run: async (page) => {
      await gotoPage(page, 'notes');
      // 上一个形态（25）可能把笔记页停在「日记库」页签，先切回「笔记文档」页签
      await clickResilient(
        page,
        (options) => page.locator('[data-notes-lib="notes"]').first().click(options),
        '[data-notes-lib="notes"]',
        { label: '笔记文档页签' },
      );
      await clickResilient(
        page,
        (options) => page.locator('[aria-label="新建笔记"]').first().click(options),
        '[aria-label="新建笔记"]',
        { label: '新建笔记' },
      );
      await waitTestId(page, 'notes-create-paper-modal');
      await page.getByTestId('notes-create-paper-modal').locator('input').first().fill('回归验收笔记');
    },
    cleanup: async (page) => {
      // antd 会对两字按钮自动插空格（「创建」渲染成「创 建」），name 必须用容忍空格的正则
      const submit = page.getByTestId('notes-create-paper-modal').getByRole('button', { name: /创\s*建/ });
      await submit.first().click({ timeout: 8000 }).catch((error) => console.warn('[modal-height-qa] 27 点击创建失败：', String(error?.message ?? error).slice(0, 140)));
      await page.waitForTimeout(1200);
      const info = await page.evaluate(() => {
        const modal = document.querySelector('[data-testid="notes-create-paper-modal"] .paper-modal__body');
        const button = [...document.querySelectorAll('[data-testid="notes-create-paper-modal"] button')]
          .find((b) => (b.textContent || '').includes('创建'));
        let topAtButton = null;
        let buttonRect = null;
        if (button) {
          const r = button.getBoundingClientRect();
          buttonRect = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
          const top = document.elementFromPoint(buttonRect.x, buttonRect.y);
          topAtButton = top ? `${top.tagName}.${String(top.className).slice(0, 60)}` : null;
        }
        const shells = [...document.querySelectorAll('[data-testid="notes-create-paper-modal"]')];
        const allButtons = [...document.querySelectorAll('button')]
          .filter((b) => /创\s*建|保\s*存/.test((b.textContent || '')))
          .map((b) => ({
            text: (b.textContent || '').trim().slice(0, 12),
            visible: b.getBoundingClientRect().width > 0,
            insideTestid: Boolean(b.closest('[data-testid="notes-create-paper-modal"]')),
            cls: String(b.className).slice(0, 40),
          }));
        return {
          shellCount: shells.length,
          shellHasBody: shells.map((s) => Boolean(s.querySelector('.paper-modal__body'))),
          shellHasFooterButtons: shells.map((s) => s.querySelectorAll('button').length),
          allButtons,
          modalOpen: Boolean(modal),
          message: document.querySelector('.ant-message')?.textContent ?? '',
          inputValue: document.querySelector('[data-testid="notes-create-paper-modal"] input')?.value ?? null,
          buttonRect,
          topAtButton,
          bodyPointerEvents: getComputedStyle(document.body).pointerEvents,
          activeElement: document.activeElement ? `${document.activeElement.tagName}.${String(document.activeElement.className).slice(0, 40)}` : null,
        };
      }).catch(() => null);
      console.log('[modal-height-qa] 27 创建后状态:', JSON.stringify(info));
      await closeAnyOverlay(page);
    },
  },
  {
    // 2026-12-07 核实：当前文件树组件的「重命名」菜单走行内改名（startRename），
    // 打开 notes-rename-paper-modal 的 onRename 回调在现用组件里没有任何调用点，弹窗不可达。
    num: '26', id: 'notes-rename', name: '重命名', page: 'notes', patched: false,
    unreachableReason: '重命名弹窗的触发回调在现用文件树组件中无调用点（菜单走行内改名），界面不可达',
    run: async (page) => {
      await gotoPage(page, 'notes');
      const row = page.locator('.notes-doc-row').first();
      await row.waitFor({ state: 'visible', timeout: 20_000 });
      await row.hover();
      const more = row.locator('[aria-label="更多操作"]').first();
      await clickResilient(
        page,
        (options) => more.click(options),
        '.notes-doc-row [aria-label="更多操作"]',
        { label: '更多操作', forceAfterRetry: false },
      );
      await page.waitForTimeout(500);
      await clickResilient(
        page,
        (options) => page.getByRole('menuitem', { name: '重命名' }).first().click(options),
        'li[role="menuitem"]',
        { label: '重命名菜单项', forceAfterRetry: false, domText: '重命名' },
      );
      await waitTestId(page, 'notes-rename-paper-modal');
    },
  },
  {
    num: '28', id: 'pc-quick-create', name: '新建 / 编辑项目', page: 'project', patched: true,
    run: async (page) => {
      await gotoPage(page, 'project');
      await page.getByTestId('project-companion-tab-progress').click();
      await page.waitForTimeout(400);
      await page.getByTestId('project-companion-create-button').click();
      await waitShellCount(page, 1);
      await page.waitForTimeout(400);
    },
  },
  {
    num: '29', id: 'stat-export', name: '导出本周期统计总结', page: 'statistics', patched: true,
    run: async (page) => {
      await gotoPage(page, 'statistics');
      await page.getByTestId('statistics-export-button').click();
      await waitTestId(page, 'stat-export-modal');
    },
  },
  {
    num: '30', id: 'sleep-csv', name: '导入手表/手环睡眠 CSV', page: 'health', patched: true,
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-sleep').click();
      await page.getByTestId('health-csv-btn').click();
      await waitTestId(page, 'sleep-csv-import-paper-modal');
    },
  },
  {
    // 2026-12-07 核实：DietEntryModal 组件在全应用没有任何挂载点（健康页饮食页签用的是快速记录卡
    // 与时间线的行内编辑，独立饮食页=健康页）；2026-12-09 组件文件已随第 1 批死代码清理删除，
    // 脚本默认跳过并如实记录。
    num: '31a', id: 'diet-composer', name: '记一笔饮食', page: 'health', patched: true,
    unreachableReason: 'DietEntryModal 组件已删除（原全应用无挂载点），界面不可达',
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-diet').click();
      await page.getByTestId('diet-quick-entry-card').locator('input, textarea').first().click();
      await waitTestId(page, 'diet-entry-paper-modal');
    },
  },
  {
    num: '31b', id: 'diet-edit', name: '编辑饮食记录', page: 'health', patched: true,
    unreachableReason: '同 31a：DietEntryModal 已删除，界面不可达',
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-diet').click();
      const row = page.getByTestId('diet-timeline-row').first();
      await row.hover();
      await row.locator('.tl-act[data-act="edit"], button:has-text("编辑")').first().click({ timeout: 6_000 });
      await waitTestId(page, 'diet-entry-paper-modal');
    },
  },
  {
    // DietIconPicker 只被 DietEntryModal 引用；两者均已于 2026-12-09 随第 1 批死代码清理删除
    num: '32', id: 'diet-icon-picker', name: '配置你的餐盘（图标多选）', page: 'health', patched: true,
    unreachableReason: 'DietIconPicker 与 DietEntryModal 均已删除，全应用无挂载点，界面不可达',
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-diet').click();
      await page.getByTestId('diet-quick-entry-card').locator('input, textarea').first().click();
      await waitTestId(page, 'diet-entry-paper-modal');
      await page.locator('[title="点击配置餐盘图标"]').first().click();
      await waitTestId(page, 'diet-icon-picker-paper-modal');
    },
  },
  {
    num: '33', id: 'water-goal', name: '设置每日饮水目标', page: 'health', patched: true,
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-diet').click();
      await page.getByTestId('water-goal-settings').first().click();
      await waitTestId(page, 'water-goal-paper-modal');
    },
  },
];

// 执行顺序：日记库空状态放在笔记之前无所谓；notes-create(27) 必须先于 notes-rename(26)。
const RUN_ORDER = [
  '01', '02', '03', '04', '05',
  '06', '07', '23', '24',
  '08', '09', '28', '10', '11',
  '12', '13',
  '14', '30', '31a', '31b', '32', '33',
  '29',
  '17', '19', '20', '21', '22', '18',
  '15', '16',
  '25',
  '27', '26',
];

const enabledStates = () => {
  const byNum = new Map(STATES.map((s) => [s.num, s]));
  const list = RUN_ORDER.map((num) => byNum.get(num)).filter(Boolean);
  if (ONLY_IDS) {
    return list.filter((s) => ONLY_IDS.has(s.num) || ONLY_IDS.has(s.id));
  }
  return list.filter((s) => !s.unreachableReason);
};

// 界面不可达、默认跳过的形态（如实记录进报告与汇总）
const collectSkippedStates = (states) => {
  const byNum = new Map(STATES.map((s) => [s.num, s]));
  const ordered = RUN_ORDER.map((num) => byNum.get(num)).filter(Boolean);
  return ordered
    .filter((s) => s.unreachableReason && !(ONLY_IDS && (ONLY_IDS.has(s.num) || ONLY_IDS.has(s.id))))
    .map((s) => ({ num: s.num, id: s.id, name: s.name, reason: s.unreachableReason }));
};

/* ---------------- 期望断言（仅 --expect=fixed 时） ---------------- */

// 应变紧凑形态的把关标准（常量集中在这，不散在判断里）：
// 标题区 ≤84px：纯标题 68、标题下带一行说明 81 都算合格；
// 按钮区：没有按钮区算合格，有则 ≤72px（标准 64，内容撑高的最多 70）；
// 空白带 <8px：内容溢出可滚动的弹窗没有空白带概念，跳过该条。
const COMPACT_HEADER_MAX = 84;
const COMPACT_FOOTER_MAX = 72;
const COMPACT_GAP_MAX = 8;

// 上轮已单独修过的形态（patched=true）不按紧凑值断言，改与修复前基准对比：
// 标题区、按钮区、外壳高度与 before/report.json 同形态同趟次相差都不超过 2px 才算合格（修后外观应保持不变）。
// 例外：「导出本周期统计总结」（29）按钮区会从 89 降到 64，属本次全站收紧的预期变化，
// 按应变紧凑一类用上面的紧凑标准判，不做基准对比。
const BASELINE_TOLERANCE = 2;
const PATCHED_AS_COMPACT_IDS = new Set(['stat-export']);
const BASELINE_REPORT_PATH = path.join(baseDir, 'before', 'report.json');
const BASELINE_FIELD_LABELS = { headerHeight: '标题区', footerHeight: '按钮区', shellHeight: '外壳' };

// 修复前基准按「形态 id|趟次模式|趟次尺寸」建索引，首次用到时才读文件
let baselineIndex = null;
const loadBaselineIndex = () => {
  if (baselineIndex) return baselineIndex;
  baselineIndex = new Map();
  try {
    const report = JSON.parse(readFileSync(BASELINE_REPORT_PATH, 'utf8'));
    for (const state of report.states ?? []) {
      for (const result of state.results ?? []) {
        if (result.metrics) baselineIndex.set(`${state.id}|${result.mode}|${result.size}`, result.metrics);
      }
    }
  } catch (error) {
    baselineIndex.readError = String(error?.message ?? error).slice(0, 200);
  }
  return baselineIndex;
};

const expectAssertions = (stateDef, metrics, pass) => {
  const failures = [];
  // 上轮已单独修过的形态：与修复前基准对比（例外形态见 PATCHED_AS_COMPACT_IDS 注释）
  if (stateDef.patched && !PATCHED_AS_COMPACT_IDS.has(stateDef.id)) {
    const baseline = loadBaselineIndex();
    const key = `${stateDef.id}|${pass.mode}|${pass.size}`;
    const baseMetrics = baseline.get(key);
    if (baseMetrics) {
      for (const [field, label] of Object.entries(BASELINE_FIELD_LABELS)) {
        const before = baseMetrics[field];
        const now = metrics[field];
        if (before == null && now == null) continue; // 两边都没有该区（如无按钮区），视为一致
        if (before == null || now == null || Math.abs(now - before) > BASELINE_TOLERANCE) {
          failures.push(`${label}与修复前基准相差应 ≤${BASELINE_TOLERANCE}（基准 ${before ?? '缺失'}，实际 ${now ?? '缺失'}）`);
        }
      }
    } else {
      const warning = `修复前基准对比不可用（${baseline.readError ? `基准报告读取失败：${baseline.readError}` : `基准里找不到 ${key}`}），已记录指标但不作为失败`;
      if (!report.baselineWarnings.includes(warning)) report.baselineWarnings.push(warning);
    }
    return failures;
  }
  if (metrics.headerHeight == null || metrics.headerHeight > COMPACT_HEADER_MAX) {
    failures.push(`标题区期望 ≤${COMPACT_HEADER_MAX}，实际 ${metrics.headerHeight}`);
  }
  if (metrics.footerHeight != null && metrics.footerHeight > COMPACT_FOOTER_MAX) {
    failures.push(`按钮区期望 ≤${COMPACT_FOOTER_MAX}，实际 ${metrics.footerHeight}`);
  }
  // 内容本来就超出可视区、需要滚动的弹窗没有「空白带」概念，跳过该条断言
  const scrollable = (metrics.bodyScrollHeight ?? 0) > (metrics.bodyClientHeight ?? 0) + 2;
  if (!scrollable && (metrics.gapInsideContent == null || metrics.gapInsideContent >= COMPACT_GAP_MAX)) {
    failures.push(`空白带期望 < ${COMPACT_GAP_MAX}，实际 ${metrics.gapInsideContent}`);
  }
  return failures;
};

/* ---------------- 单个形态：打开 → 量高 → 截图 → 关闭 ---------------- */

const STATE_TIMEOUT_MS = Number(process.env.LM_REG_STATE_SECONDS ?? 75) * 1000;

const withStateTimeout = async (label, fn) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`形态超时（${Math.round(STATE_TIMEOUT_MS / 1000)}s）：${label}`)), STATE_TIMEOUT_MS);
  });
  const work = fn();
  work.catch(() => {}); // 超时后原任务再失败也不触发未处理拒绝
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

const runStateOnce = async (page, stateDef, { mode, sizeLabel }) => {
  const shotName = `${stateDef.num}-${stateDef.id}-${mode}-${sizeLabel}.png`;
  const shotPath = path.join(shotsDir, shotName);
  const label = `${stateDef.num} ${stateDef.name} ${mode} ${sizeLabel}`;
  markProgress(`拍摄 ${label}`);
  console.log(`[modal-height-qa] 拍摄 ${label}`);

  await stateDef.run(page);
  await page.waitForTimeout(450);
  const metrics = await measureTopShell(page);
  if (!metrics) throw new Error('弹窗外壳不可见，量不到高度');
  await page.screenshot({ path: shotPath, animations: 'disabled' });

  const record = {
    mode,
    size: sizeLabel,
    ok: true,
    screenshot: shotPath,
    metrics,
    expectFailures: EXPECT_FIXED ? expectAssertions(stateDef, metrics, { mode, size: sizeLabel }) : [],
  };
  const tail = record.expectFailures.length ? `（期望断言不过：${record.expectFailures.join('；')}）` : '';
  const scrollable = (metrics.bodyScrollHeight ?? 0) > (metrics.bodyClientHeight ?? 0) + 2;
  const gapShown = scrollable ? `${metrics.gapInsideContent}(内容溢出可滚动)` : metrics.gapInsideContent;
  console.log(`[modal-height-qa] 完成 ${label} 标题=${metrics.headerHeight} 按钮=${metrics.footerHeight} 空白带=${gapShown} 外壳=${metrics.shellHeight}${tail}`);
  return record;
};

const runState = async (page, stateDef, pass) => {
  const stateRecord = {
    num: stateDef.num,
    id: stateDef.id,
    name: stateDef.name,
    page: stateDef.page,
    patched: stateDef.patched,
    ok: false,
    results: [],
    error: null,
  };
  report.states.push(stateRecord);
  try {
    const result = await withStateTimeout(`${stateDef.num} ${stateDef.name}`, () => runStateOnce(page, stateDef, pass));
    stateRecord.results.push(result);
    stateRecord.ok = EXPECT_FIXED ? result.expectFailures.length === 0 : true;
  } catch (error) {
    stateRecord.error = String(error?.message ?? error).slice(0, 400);
    stateRecord.results.push({ mode: pass.mode, size: pass.sizeLabel, ok: false, error: stateRecord.error });
    console.error(`[modal-height-qa] 失败 ${stateDef.num} ${stateDef.name}（${pass.mode} ${pass.sizeLabel}）：${stateRecord.error}`);
    // 现场诊断截图：失败时的整窗画面（文件名带 FAILED，便于排查入口问题）
    try {
      const debugPath = path.join(shotsDir, `${stateDef.num}-${stateDef.id}-${pass.mode}-${pass.sizeLabel}-FAILED.png`);
      await page.screenshot({ path: debugPath, animations: 'disabled', timeout: 8000 });
      stateRecord.results[0].debugScreenshot = debugPath;
    } catch {
      // 截不出来就算了
    }
  }
  if (stateDef.cleanup) {
    try {
      await withStateTimeout(`${stateDef.num} cleanup`, () => stateDef.cleanup(page, pass));
    } catch (error) {
      console.warn(`[modal-height-qa] 清理失败 ${stateDef.num}：${String(error?.message ?? error).slice(0, 160)}`);
      await closeAnyOverlay(page).catch(() => {});
    }
  } else {
    await closeAnyOverlay(page).catch(() => {});
  }
  await page.waitForTimeout(200);
  await flushReport().catch(() => undefined);
  await writeSummary().catch(() => undefined);
};

/* ---------------- 主流程 ---------------- */

const PASSES = [
  { width: 1440, height: 900, sizeLabel: '1440x900', mode: 'light' },
  { width: 1440, height: 900, sizeLabel: '1440x900', mode: 'dark' },
  { width: 960, height: 900, sizeLabel: '960x900', mode: 'light' },
].filter((pass) => {
  const modes = process.env.LM_REG_MODES?.trim();
  const sizes = process.env.LM_REG_SIZES?.trim();
  const modeOk = !modes || modes.split(',').map((m) => m.trim()).includes(pass.mode);
  const sizeOk = !sizes || sizes.split(',').map((s) => s.trim()).includes(pass.sizeLabel);
  return modeOk && sizeOk;
});

const main = async () => {
  assertIsolated(userDataDir, 'LM_USER_DATA_DIR');
  assertIsolated(journalRoot, 'LM_JOURNAL_ROOT');
  report.isolationChecked = true;

  // 上一个实例刚退、数据目录锁未释放时 rm 会 EBUSY：隔 3 秒重试，最多 4 次
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await rm(outDir, { recursive: true, force: true });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn(`[modal-height-qa] 输出目录暂被占用，3 秒后重试（${attempt + 1}/4）：${String(error?.message ?? error).slice(0, 120)}`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
  await mkdir(shotsDir, { recursive: true });
  await mkdir(userDataDir, { recursive: true });
  await mkdir(journalRoot, { recursive: true });
  // 占住 SQLite 数据库路径（同名目录）：应用启动时打不开 SQLite 会自动回退到可写的 JSON 库
  // （electron/db.ts 的既有回退逻辑，不改产品代码），25 号形态靠临时占住 JSON 库文件逼出「写入失败」。
  await mkdir(path.join(userDataDir, 'lifemanager.db'), { recursive: true });
  // 笔记库默认根是用户真实的「文档\LifeManager\Notes」，必须先建好隔离目录再重定向
  await mkdir(notesRoot, { recursive: true });

  const today = (() => {
    const d = new Date();
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })();

  const states = enabledStates();
  report.skippedStates = collectSkippedStates(states);
  console.log(`[modal-height-qa] phase=${PHASE} expect=${EXPECT_FIXED ? 'fixed' : 'measure-only'} 形态数=${states.length}（另跳过 ${report.skippedStates.length} 个界面不可达形态）趟数=${PASSES.length}`);
  for (const s of report.skippedStates) {
    console.warn(`[modal-height-qa] 跳过 ${s.num} ${s.name}：${s.reason}`);
  }

  const { app, page } = await launchApp();
  try {
    report.zoomFactor = await page.evaluate(() => window.electronAPI.getZoomFactor?.() ?? null);
    console.log(`[modal-height-qa] 默认缩放 zoomFactor=${report.zoomFactor}`);

    // 笔记库隔离：默认根是用户真实的「文档\LifeManager\Notes」，用应用自带接口重定向到隔离目录
    markProgress('重定向笔记库根目录');
    await page.evaluate(async (notesDir) => {
      if (!window.notesAPI?.setRoot) throw new Error('window.notesAPI.setRoot 不可用，笔记库无法隔离');
      await window.notesAPI.setRoot(notesDir);
    }, notesRoot);

    markProgress('注入示例数据');
    await seedData(page);
    // 正向对照：注入的数据确实落在隔离目录的库里
    const seededCounts = await page.evaluate(async () => {
      const db = await window.electronAPI.dbRead();
      return {
        tasks: (db.tasks ?? []).filter((t) => String(t.id).startsWith('qa-')).length,
        courses: (db.courses ?? []).length,
        reflectionLetters: (db.reflectionLetters ?? []).length,
      };
    });
    report.seededCounts = seededCounts;
    if (seededCounts.tasks < 5 || seededCounts.courses < 1 || seededCounts.reflectionLetters < 1) {
      throw new Error(`示例数据注入失败：${JSON.stringify(seededCounts)}`);
    }
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 90_000 });

    for (const pass of PASSES) {
      const passCtx = { ...pass, today };
      await page.setViewportSize({ width: pass.width, height: pass.height });
      await page.waitForTimeout(400);
      markProgress(`切换主题 ${pass.mode} ${pass.sizeLabel}`);
      await setColorMode(page, pass.mode);
      for (const stateDef of states) {
        await runState(page, stateDef, passCtx);
      }
    }
  } finally {
    await closeOwnApp(app);
  }
};

main()
  .catch((error) => {
    report.error = String(error?.stack ?? error);
    console.error('[modal-height-qa] 脚本异常：', report.error);
  })
  .finally(async () => {
    clearInterval(stallWatchdog);
    await killOwnApp().catch(() => undefined);
    await flushReport().catch((error) => console.error('[modal-height-qa] 报告写入失败：', String(error)));
    await writeSummary().catch((error) => console.error('[modal-height-qa] 汇总写入失败：', String(error)));
    const okCount = report.states.filter((s) => s.ok).length;
    console.log(`\n[modal-height-qa] 形态完成 ${okCount}/${report.states.length}（${PHASE}）`);
    console.log(`[modal-height-qa] report: ${reportPath}`);
    console.log(`[modal-height-qa] summary: ${summaryPath}`);
    console.log(`[modal-height-qa] shots: ${shotsDir}`);
    if (report.stalled) process.exitCode = 3;
    else if (report.error) process.exitCode = 2;
    else if (report.states.length === 0 || okCount < report.states.length) process.exitCode = 1;
    else process.exitCode = 0;
  });
