// Batch C 四页去卡片化真机桌面端检查脚本（隔离数据目录，绝不触碰 %APPDATA%\lifemanager 与 5173 开发实例）。
// 覆盖 docs/plans/2026-12-05-batch-c-four-pages-decarding-plan.md §8 实机验收方案：
//   110% 缩放断言、示例数据注入（对齐原型示例内容清单）、1440×900 / 1180×860 / 1920×1080 × 浅色深色
//   × 四页全部状态的截图矩阵、绿/橙/紫主题抽检、空态与超长文案独立数据目录轮次、
//   每张截图的机器断言（横向滚动 / 顶栏对称 / 控件字体 / 乱码 / greenhouse 负向 / AI 悬浮球遮挡）、
//   原型同尺寸配对截图（复用 decarding-batch-c-prototype-capture.mjs 导出的函数）、
//   关键交互 + 关闭重启持久化断言、控制台/页面错误/失败请求收尾清零。
// 退出码：全部通过 0；有检查未通过 1；脚本自身异常 2；卡死被看门狗结束 3。
// 只跑一部分（迭代用）：LM_BATCH_PAGES=focus,health,project,statistics  LM_BATCH_MODES=light,dark
//   LM_BATCH_SIZES=1440x900,1180x860,1920x1080；输出到 decarding-batch-c-partial，不覆盖全量结果。
// 只跑「关键交互 + 关闭重启后的持久化核对」（迭代用）：LM_BATCH_INTERACTIONS_ONLY=1；
//   不拍任何截图，输出同样放到 decarding-batch-c-partial。
import { _electron as electron } from 'playwright';
import { mkdir, rm, writeFile, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  captureShot as capturePrototypeShot,
  launchPrototypeBrowser,
  PROTOTYPE_STATES,
} from './decarding-batch-c-prototype-capture.mjs';

/* ---------------- 只跑一部分的开关（迭代用） ---------------- */
// 不设就跑全量。LM_BATCH_PAGES=statistics,project  LM_BATCH_MODES=light  LM_BATCH_SIZES=1440x900
// 设了任意一个就是「部分运行」：输出改放到 decarding-batch-c-partial 目录，不覆盖全量运行的报告与截图。
const splitEnv = (name) => {
  const raw = process.env[name]?.trim();
  return raw ? new Set(raw.split(',').map((item) => item.trim()).filter(Boolean)) : null;
};
const FILTER_PAGES = splitEnv('LM_BATCH_PAGES');
const FILTER_MODES = splitEnv('LM_BATCH_MODES');
const FILTER_SIZES = splitEnv('LM_BATCH_SIZES');
// 「只跑关键交互」开关：跳过全部截图轮次，只做 关键交互 → 关闭重启 → 持久化核对 → 错误清零。
const INTERACTIONS_ONLY = process.env.LM_BATCH_INTERACTIONS_ONLY === '1';
const isPartialRun = Boolean(FILTER_PAGES || FILTER_MODES || FILTER_SIZES || INTERACTIONS_ONLY);
// 关键交互会依次改动四个页面的数据，没法按页面拆开：按页面 / 模式 / 尺寸筛过的部分运行不做它，全量和「只跑关键交互」才做。
const runInteractionRounds = !isPartialRun || INTERACTIONS_ONLY;
const pageEnabled = (pageKey) => !FILTER_PAGES || FILTER_PAGES.has(pageKey);
const modeEnabled = (mode) => !FILTER_MODES || FILTER_MODES.has(mode);
const sizeEnabled = (size) => !FILTER_SIZES || FILTER_SIZES.has(size.label);

/* ---------------- 目录与输出 ---------------- */

const outDir = path.resolve(`artifacts/visual-qa/decarding-batch-c${isPartialRun ? '-partial' : ''}`);
const appShotDir = path.join(outDir, 'app');
const prototypeDir = path.resolve('artifacts/visual-qa/decarding-batch-c-prototype'); // 只读取，绝不清空
const mainUserData = path.join(outDir, 'userdata');
const mainJournalRoot = path.join(outDir, 'journals');
const emptyUserData = path.join(outDir, 'userdata-empty');
const emptyJournalRoot = path.join(outDir, 'journals-empty');
const longUserData = path.join(outDir, 'userdata-long');
const longJournalRoot = path.join(outDir, 'journals-long');
const exportDir = path.join(outDir, 'exports');
const pairsPath = path.join(outDir, 'pairs.json');
const reportPath = path.join(outDir, 'electron-check.json');

/* ---------------- 报告骨架 ---------------- */

const report = {
  startedAt: new Date().toISOString(),
  anchorDate: new Date().toISOString().slice(0, 10),
  anchorWeekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date().getDay()],
  userDataDir: mainUserData,
  journalRoot: mainJournalRoot,
  checks: [],
  pairs: [],
  screenshots: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  error: null,
};

const check = (name, passed, evidence, pageKey = 'shell') => {
  const entry = { name, page: pageKey, passed: Boolean(passed), evidence: typeof evidence === 'string' ? evidence : JSON.stringify(evidence)?.slice(0, 1200) ?? String(evidence) };
  report.checks.push(entry);
  markProgress(`检查 ${pageKey}/${name}`);
  console.log(`[batch-c-qa] ${passed ? 'PASS' : 'FAIL'} [${pageKey}] ${name}${passed ? '' : ` — ${entry.evidence?.slice(0, 400)}`}`);
  return passed;
};

/* ---------------- 防卡死：进度打点 + 卡住自动收尾 + 随时落盘 ---------------- */
// 某一步如果一直等不到页面回应（页面卡死时 page.evaluate 没有超时），脚本会永远停在那里且不写报告。
// 这里记录最近一次有进展的时刻，超过 STALL_LIMIT_MS 没有任何进展就记录失败、落盘报告、结束自己启动的应用并退出。

const STALL_LIMIT_MS = Number(process.env.LM_BATCH_STALL_MINUTES ?? 6) * 60_000;
const progress = { lastStep: '启动', lastStepAt: Date.now() };
let activeApp = null;
// 应用关掉之后再问 Playwright 要进程会报错，所以启动时就把进程对象记下来
const appProcesses = new Map();

function markProgress(step) {
  progress.lastStep = step;
  progress.lastStepAt = Date.now();
}

const finalizeReportNumbers = () => {
  report.finishedAt = new Date().toISOString();
  report.checkCount = report.checks.length;
  report.failedCheckCount = report.checks.filter((entry) => !entry.passed).length;
  report.pairCount = report.pairs.length;
  report.lastProgress = { ...progress };
};

const flushReport = async () => {
  finalizeReportNumbers();
  await writeFile(pairsPath, `${JSON.stringify(report.pairs, null, 2)}\n`, 'utf8');
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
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
  console.error(`[batch-c-qa] ${report.error}`);
  check('Electron: 脚本未卡死', false, report.error, 'shell');
  clearInterval(stallWatchdog);
  flushReport()
    .catch(() => undefined)
    .then(() => killOwnApp())
    .then(() => process.exit(3));
}, 20_000);
stallWatchdog.unref?.();

/* ---------------- Electron 启动与收集器 ---------------- */

const launchApp = async (userDataDir, journalRoot) => {
  const app = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, LM_USER_DATA_DIR: userDataDir, LM_JOURNAL_ROOT: journalRoot, NODE_ENV: 'production' },
    timeout: 90_000,
  });
  activeApp = app;
  appProcesses.set(app, app.process());
  const page = await app.firstWindow();
  await page.addInitScript(() => sessionStorage.setItem('splashShown', 'true'));
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(`[${path.basename(userDataDir)}] ${message.text()}`);
  });
  page.on('pageerror', (error) => report.pageErrors.push(`[${path.basename(userDataDir)}] ${String(error)}`));
  page.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText ?? 'unknown';
    if (errorText.includes('ERR_ABORTED') || errorText.includes('NS_BINDING_ABORTED')) return;
    report.failedRequests.push(`${request.method()} ${request.url()}: ${errorText}`);
  });
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('figma-greenhouse') || /-greenhouse-/.test(url)) {
      report.failedRequests.push(`forbidden-greenhouse ${url}`);
    }
  });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 90_000 });
  return { app, page };
};

// 结束本轮自己启动的应用（只动这里记录的那一个），并解除记录；关不掉就按进程号结束整棵进程树
const closeOwnApp = async (app) => {
  if (activeApp === app) activeApp = null;
  await Promise.race([app.close(), new Promise((resolve) => setTimeout(resolve, 15_000))]).catch(() => undefined);
  const proc = appProcesses.get(app);
  if (proc && proc.exitCode === null && Number.isFinite(proc.pid)) {
    spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  }
  // 等进程真正退出：下一轮用同一个数据目录启动时，上一轮若还没退干净，新实例会把自己当成「重复打开」直接退出
  for (let i = 0; i < 40 && proc && proc.exitCode === null; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  appProcesses.delete(app);
};

// 启动偶尔会撞上「上一个实例刚退、数据目录锁还没释放」，这时隔 3 秒再试一次
const launchAppWithRetry = async (userDataDir, journalRoot) => {
  try {
    return await launchApp(userDataDir, journalRoot);
  } catch (error) {
    if (!/has been closed|Target page, context or browser has been closed/.test(String(error))) throw error;
    console.warn(`[batch-c-qa] 启动失败一次，3 秒后重试：${String(error).slice(0, 120)}`);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return launchApp(userDataDir, journalRoot);
  }
};

/* ---------------- 模式 / 主题 / 导航 ---------------- */

const setColorMode = async (page, mode, theme = 'emerald') => {
  await page.evaluate(async ({ nextMode, nextTheme }) => {
    const db = await window.electronAPI.dbRead();
    await window.electronAPI.dbUpdate('settings', {
      ...db.settings,
      interface: {
        ...db.settings.interface,
        colorModePref: nextMode,
        themeAccent: nextTheme,
        themeTimeAuto: false,
      },
    });
  }, { nextMode: mode, nextTheme: theme });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 90_000 });
  await page.waitForFunction(({ nextMode, nextTheme }) => (
    document.documentElement.getAttribute('data-color-mode') === nextMode
    && document.documentElement.getAttribute('data-theme') === nextTheme
  ), { nextMode: mode, nextTheme: theme }, { timeout: 30_000 });
  await page.waitForTimeout(400);
};

const PAGE_NAV = {
  focus: { nav: 'sidebar-nav-3', scene: 'focus-paper-scene' },
  health: { nav: 'sidebar-nav-8', scene: 'health-record-figma-scene' },
  project: { nav: 'sidebar-nav-12', scene: 'project-companion-page' },
  statistics: { nav: 'sidebar-nav-4', scene: 'statistics-figma-scene' },
};

const gotoPage = async (page, pageKey) => {
  const { nav, scene } = PAGE_NAV[pageKey];
  await page.getByTestId(nav).click({ timeout: 30_000 });
  await page.getByTestId(scene).waitFor({ state: 'visible', timeout: 60_000 });
  // 每个状态从页面顶部开始拍：上一个状态点过的控件可能把内容区滚下去了，重复点导航不会让页面重新回到顶部。
  await page.evaluate((sceneId) => {
    const root = document.querySelector(`[data-testid="${sceneId}"]`);
    if (!root) return;
    root.querySelectorAll('*').forEach((node) => {
      if (node.scrollTop > 0) node.scrollTop = 0;
    });
  }, scene);
  // 点完导航把鼠标挪到标题栏空白处：否则导航的悬停提示气泡会留在截图里，盖住页面左栏的内容。
  await page.mouse.move(400, 12);
  await page.waitForTimeout(450);
};

const TOPBAR_SELECTORS = {
  focus: '.focus-topbar',
  health: '[data-testid="health-topbar"]',
  project: '[data-testid="project-companion-scene-header"]',
  statistics: '[data-testid="stat-topbar"]',
};

/* ---------------- 每张截图的机器断言 ---------------- */

const collectPageMetrics = (page, pageKey) => page.evaluate(({ topbarSelector }) => {
  const doc = document.documentElement;
  const bodyFont = getComputedStyle(document.body).fontFamily;
  const topbar = document.querySelector(topbarSelector);
  const topbarInfo = topbar
    ? (() => {
      const cs = getComputedStyle(topbar);
      const r = topbar.getBoundingClientRect();
      return {
        paddingLeft: Number.parseFloat(cs.paddingLeft),
        paddingRight: Number.parseFloat(cs.paddingRight),
        width: Math.round(r.width),
        scrollWidth: topbar.scrollWidth,
        clientWidth: topbar.clientWidth,
      };
    })()
    : null;

  const controls = [...document.querySelectorAll('button, input, textarea, select')]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return false;
      // 排除外壳层（侧栏 / 标题栏 / 窗口控制钮）：不属于四页页面内容，为全站既有形态
      if (el.closest('[data-testid="lm-app-sidebar"], [data-testid="lm-shell-titlebar"]')) return false;
      if (/[Cc]ontrol-[Cc]lose|window-control/.test(String(el.className))) return false;
      return true;
    })
    .slice(0, 120);
  const bodyControls = controls.filter((el) => getComputedStyle(el).fontFamily !== bodyFont)
    .map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: (el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 24),
      font: getComputedStyle(el).fontFamily.slice(0, 80),
    }));

  const greenhouseNodes = [...document.querySelectorAll('[class*="greenhouse"], [data-testid*="greenhouse"]')]
    .map((el) => `${el.tagName}.${typeof el.className === 'string' ? el.className.slice(0, 60) : ''}`);

  const floatBtn = document.querySelector('[data-testid="global-ai-float-button"]');
  let aiFloat = { present: Boolean(floatBtn) };
  if (floatBtn) {
    const fr = floatBtn.getBoundingClientRect();
    aiFloat.rect = { left: Math.round(fr.left), top: Math.round(fr.top), right: Math.round(fr.right), bottom: Math.round(fr.bottom) };
    aiFloat.covers = [];
    if (fr.width > 0 && fr.height > 0) {
      for (const el of controls) {
        if (floatBtn.contains(el) || el.contains(floatBtn)) continue; // 悬浮球自身子树不算压住内容
        if (el.parentElement === floatBtn.parentElement) continue; // 同容器的兄弟按钮属悬浮球组件自身（如折叠态菜单钮）
        const r = el.getBoundingClientRect();
        if (r.right < fr.left || r.left > fr.right || r.bottom < fr.top || r.top > fr.bottom) continue;
        const cx = Math.min(Math.max(r.left + r.width / 2, fr.left), fr.right);
        const cy = Math.min(Math.max(r.top + r.height / 2, fr.top), fr.bottom);
        const topEl = document.elementFromPoint(cx, cy);
        if (topEl && floatBtn.contains(topEl)) {
          aiFloat.covers.push({
            tag: el.tagName.toLowerCase(),
            text: (el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 24),
            cls: String(el.className).slice(0, 60),
            testid: el.getAttribute('data-testid'),
            aria: el.getAttribute('aria-label'),
            parentCls: String(el.parentElement?.className ?? '').slice(0, 60),
          });
        }
        if (aiFloat.covers.length >= 5) break;
      }
    }
  }

  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: Math.max(doc.scrollWidth, document.body.scrollWidth),
    clientWidth: Math.min(doc.clientWidth, document.body.clientWidth),
    hasReplacementChar: (document.body.innerText || '').includes('\uFFFD'),
    bodyFont,
    topbar: topbarInfo,
    mismatchedFontControls: bodyControls,
    greenhouseNodes,
    aiFloat,
  };
}, { topbarSelector: TOPBAR_SELECTORS[pageKey] });

const assertPageMetrics = async (page, pageKey, label, { skipTopbar = false } = {}) => {
  const m = await collectPageMetrics(page, pageKey);
  check(`${label}: 无横向滚动条`, m.scrollWidth <= m.clientWidth + 1, `scrollWidth=${m.scrollWidth} clientWidth=${m.clientWidth}`, pageKey);
  if (skipTopbar) {
    check(`${label}: 顶栏对称检查（禅意全屏态跳过顶栏）`, true, 'immersive fullscreen: topbar hidden by design', pageKey);
  } else if (m.topbar) {
    check(`${label}: 顶栏左右内边距对称且不超过 24px`, m.topbar.paddingLeft === m.topbar.paddingRight && m.topbar.paddingRight <= 24, m.topbar, pageKey);
  } else {
    check(`${label}: 找到页面顶栏`, false, `selector=${TOPBAR_SELECTORS[pageKey]}`, pageKey);
  }
  check(`${label}: 全部控件继承正文字体`, m.mismatchedFontControls.length === 0, `mismatch=${JSON.stringify(m.mismatchedFontControls).slice(0, 300)}`, pageKey);
  check(`${label}: 无替换字符乱码`, !m.hasReplacementChar, `uFFFD=${m.hasReplacementChar}`, pageKey);
  check(`${label}: 无 greenhouse 类名或测试 id`, m.greenhouseNodes.length === 0, `nodes=${JSON.stringify(m.greenhouseNodes).slice(0, 200)}`, pageKey);
  if (m.aiFloat.present) {
    check(`${label}: AI 悬浮球未压住页面按钮或内容`, (m.aiFloat.covers ?? []).length === 0, JSON.stringify(m.aiFloat.covers ?? []).slice(0, 240), pageKey);
  } else if (pageKey === 'health') {
    check(`${label}: 健康页无 AI 悬浮球（计划 8.6 约定）`, true, 'float absent as designed', pageKey);
  }
  return m;
};

/* ---------------- 原型同尺寸配对 ---------------- */

const protoBrowserSession = { browser: null, knownFiles: new Set() };

const prototypeStateByKey = new Map(PROTOTYPE_STATES.map((s) => [`${s.page}:${s.state}`, s]));

const capturePrototypePair = async ({ pageKey, protoState, mode, theme, width, height }) => {
  if (!protoState) return null;
  const stateDef = prototypeStateByKey.get(`${pageKey}:${protoState}`);
  if (!stateDef) throw new Error(`原型状态未定义：${pageKey}:${protoState}`);
  const sizeLabel = `${width}x${height}`;
  const themeSuffix = theme === 'emerald' ? '' : `-${theme}`;
  const fileName = `${pageKey}-${protoState}-${mode}${themeSuffix}-${sizeLabel}.png`;
  const filePath = path.join(prototypeDir, fileName);
  if (!protoBrowserSession.knownFiles.has(fileName)) {
    const record = await capturePrototypeShot({
      browser: protoBrowserSession.browser,
      width,
      height,
      stateDef,
      mode,
      theme,
      outDir: prototypeDir,
    });
    if (record.pageErrors.length || record.failedRequests.length || record.brokenImages.length) {
      throw new Error(`原型截图异常 ${fileName}: ${JSON.stringify({ pageErrors: record.pageErrors, failedRequests: record.failedRequests, brokenImages: record.brokenImages })}`);
    }
    protoBrowserSession.knownFiles.add(fileName);
  }
  return filePath;
};

/* ---------------- 状态清单（实机动作 ↔ 原型状态） ----------------
 * protoState 为 null 表示原型没有对应状态（如记录详情弹层、空态、超长文案）。
 */

const escapeOrSecondClick = async (page) => {
  // PaperModal 偶发不响应单次 Escape：循环确认弹窗已关（最多 3 次）
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(320);
    const paperOpen = await page.evaluate(() => {
      const el = document.querySelector('.paper-modal__body');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    });
    if (!paperOpen) return;
  }
};

const APP_STATES = [
  // —— 专注时钟 ——
  {
    page: 'focus', state: 'default', protoState: 'default',
    run: async (page) => { await gotoPage(page, 'focus'); },
  },
  {
    page: 'focus', state: 'stopwatch', protoState: 'stopwatch',
    run: async (page) => {
      await gotoPage(page, 'focus');
      await page.getByRole('button', { name: '正计时' }).click();
      await page.waitForTimeout(500);
    },
    cleanup: async (page) => {
      await page.getByRole('button', { name: '番茄钟' }).click().catch(() => {});
      await page.waitForTimeout(300);
    },
  },
  {
    page: 'focus', state: 'countdown', protoState: 'countdown',
    run: async (page) => {
      await gotoPage(page, 'focus');
      await page.getByRole('button', { name: '倒计时' }).click();
      await page.waitForTimeout(500);
    },
    cleanup: async (page) => {
      await page.getByRole('button', { name: '番茄钟' }).click().catch(() => {});
      await page.waitForTimeout(300);
    },
  },
  {
    page: 'focus', state: 'timer-pop', protoState: 'timer-pop',
    run: async (page) => {
      await gotoPage(page, 'focus');
      await page.getByTestId('focus-dock-timer').click();
      await page.getByTestId('focus-timer-pop').waitFor({ state: 'visible', timeout: 8_000 });
      await page.waitForTimeout(400);
    },
    cleanup: async (page) => { await escapeOrSecondClick(page); },
  },
  {
    page: 'focus', state: 'manual-dialog', protoState: 'manual-dialog',
    run: async (page) => {
      await gotoPage(page, 'focus');
      await page.locator('button[title="补录专注记录"]').first().click();
      await page.locator('button[title="补录今日专注记录"], [data-testid="supplementary-task-select"]').first().waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(400);
    },
    cleanup: async (page) => { await escapeOrSecondClick(page); },
  },
  {
    page: 'focus', state: 'recent-detail', protoState: null,
    run: async (page) => {
      await gotoPage(page, 'focus');
      await page.getByTestId('focus-recent-record').first().click();
      await page.locator('[data-testid="focus-detail-task-select"], [title="专注记录详情"]').first().waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(400);
    },
    cleanup: async (page) => { await escapeOrSecondClick(page); },
  },
  {
    page: 'focus', state: 'immersive', protoState: 'immersive', skipTopbarCheck: true,
    run: async (page) => {
      await gotoPage(page, 'focus');
      await page.getByTitle('进入全屏专注').click();
      await page.getByTestId('focus-fullscreen-scene').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(600);
    },
    verify: async (page, label) => {
      // 全屏态：外壳隐藏、主画布 100vw×100vh 零圆角（l-shell 同款断言）
      const fs = await page.evaluate(() => {
        const chrome = document.querySelector('[data-testid="lm-app-chrome"]');
        const surface = document.querySelector('[data-testid="lm-content-surface"]');
        const r = surface ? surface.getBoundingClientRect() : null;
        const cs = surface ? getComputedStyle(surface) : null;
        return {
          chromePresent: Boolean(chrome),
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          rect: r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null,
          borderRadius: cs?.borderRadius ?? null,
        };
      });
      check(`${label}: 禅意全屏外壳隐藏且画布铺满`, !fs.chromePresent && fs.rect
        && fs.rect.left === 0 && fs.rect.top === 0
        && Math.abs(fs.rect.width - fs.innerWidth) <= 1
        && Math.abs(fs.rect.height - fs.innerHeight) <= 1
        && fs.borderRadius === '0px', fs, 'focus');
    },
    cleanup: async (page, label) => {
      await page.getByTestId('focus-immersive-hint').click().catch(() => page.keyboard.press('Escape'));
      await page.getByTestId('focus-paper-scene').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(500);
      const restored = await page.evaluate(() => ({
        chromePresent: Boolean(document.querySelector('[data-testid="lm-app-chrome"]')),
      }));
      check(`${label}: 退出禅意全屏后外壳恢复`, restored.chromePresent, restored, 'focus');
    },
  },

  // —— 健康记录 ——
  {
    page: 'health', state: 'diet', protoState: 'diet',
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-diet').click();
      await page.waitForTimeout(400);
    },
  },
  {
    page: 'health', state: 'diet-composer', protoState: 'diet-composer',
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-diet').click();
      await page.getByTestId('diet-quick-entry-card').locator('input, textarea').first().click();
      await page.waitForTimeout(500);
    },
    cleanup: async (page) => { await escapeOrSecondClick(page); },
  },
  {
    page: 'health', state: 'diet-edit', protoState: 'diet-edit',
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-diet').click();
      const row = page.getByTestId('diet-timeline-row').first();
      await row.hover();
      await row.locator('.tl-act[data-act="edit"], button:has-text("编辑")').first().click({ timeout: 6_000 });
      await page.getByTestId('diet-submit-btn').waitFor({ state: 'visible', timeout: 6_000 });
      await page.waitForTimeout(400);
    },
    cleanup: async (page) => { await escapeOrSecondClick(page); },
  },
  {
    page: 'health', state: 'sleep', protoState: 'sleep',
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-sleep').click();
      await page.getByTestId('health-sleep-workspace').waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(400);
    },
  },
  {
    page: 'health', state: 'sleep-record-modal', protoState: null,
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-sleep').click();
      await page.getByTestId('sleep-full-edit-button').click();
      await page.waitForTimeout(700);
    },
    cleanup: async (page) => { await escapeOrSecondClick(page); },
  },
  {
    page: 'health', state: 'sleep-csv', protoState: 'sleep-csv',
    run: async (page) => {
      await gotoPage(page, 'health');
      await page.getByTestId('health-tab-sleep').click();
      await page.getByTestId('health-csv-btn').click();
      await page.getByTestId('sleep-csv-import-confirm').waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(400);
    },
    cleanup: async (page) => { await escapeOrSecondClick(page); },
  },

  // —— 项目陪跑 ——
  {
    page: 'project', state: 'progress', protoState: 'progress',
    run: async (page) => {
      await gotoPage(page, 'project');
      await page.getByTestId('project-companion-tab-progress').click();
      await page.waitForTimeout(400);
    },
  },
  {
    page: 'project', state: 'habits', protoState: 'habits',
    run: async (page) => {
      await gotoPage(page, 'project');
      await page.getByTestId('project-companion-tab-habits').click();
      await page.getByTestId('habit-tracker-figma-scene').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(400);
    },
  },
  {
    page: 'project', state: 'countdowns', protoState: 'countdowns',
    run: async (page) => {
      await gotoPage(page, 'project');
      await page.getByTestId('project-companion-tab-countdowns').click();
      await page.getByTestId('countdown-timer-figma-scene').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(400);
    },
  },
  {
    page: 'project', state: 'create-dialog', protoState: 'create-dialog',
    run: async (page) => {
      await gotoPage(page, 'project');
      await page.getByTestId('project-companion-tab-progress').click();
      await page.getByTestId('project-companion-create-button').click();
      await page.waitForTimeout(700);
    },
    cleanup: async (page) => { await escapeOrSecondClick(page); },
  },

  // —— 数据统计 ——
  {
    page: 'statistics', state: 'overview-week', protoState: 'overview-week',
    run: async (page) => {
      await gotoPage(page, 'statistics');
      await page.getByTestId('stat-range-tabs').getByRole('button', { name: '本周' }).click();
      await page.waitForTimeout(450);
    },
  },
  {
    page: 'statistics', state: 'overview-today', protoState: 'overview-today',
    run: async (page) => {
      await gotoPage(page, 'statistics');
      await page.getByTestId('stat-range-tabs').getByRole('button', { name: '今日' }).click();
      await page.waitForTimeout(450);
    },
  },
  {
    page: 'statistics', state: 'overview-month', protoState: 'overview-month',
    run: async (page) => {
      await gotoPage(page, 'statistics');
      await page.getByTestId('stat-range-tabs').getByRole('button', { name: '本月' }).click();
      await page.waitForTimeout(450);
    },
  },
  {
    page: 'statistics', state: 'overview-year', protoState: 'overview-year',
    run: async (page) => {
      await gotoPage(page, 'statistics');
      await page.getByTestId('stat-range-tabs').getByRole('button', { name: '本年' }).click();
      await page.waitForTimeout(450);
    },
  },
  {
    page: 'statistics', state: 'cat-focus', protoState: 'cat-focus',
    run: async (page) => {
      await gotoPage(page, 'statistics');
      await ensureStatRailOpen(page);
      await page.getByRole('button', { name: /专注投入/ }).click();
      await page.waitForTimeout(450);
    },
  },
  {
    page: 'statistics', state: 'cat-sleep', protoState: 'cat-sleep',
    run: async (page) => {
      await gotoPage(page, 'statistics');
      await ensureStatRailOpen(page);
      await page.getByRole('button', { name: /睡眠记录/ }).click();
      await page.waitForTimeout(450);
    },
  },
  {
    page: 'statistics', state: 'export-dialog', protoState: 'export-dialog',
    run: async (page) => {
      await gotoPage(page, 'statistics');
      await page.getByTestId('statistics-export-button').click();
      await page.getByTestId('stat-export-modal').waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(400);
    },
    cleanup: async (page) => { await escapeOrSecondClick(page); },
  },
];

const APP_STATES_BY_PAGE = APP_STATES.reduce((acc, item) => {
  (acc[item.page] ??= []).push(item);
  return acc;
}, {});

// 窄视口下统计页左维度栏自动收起；先点顶栏开关展开（宽视口下已展开，跳过）。
const ensureStatRailOpen = async (page) => {
  await page.evaluate(() => {
    const btn = document.getElementById('stat-toggle-left-btn') || document.querySelector('[data-testid="stat-toggle-left-btn"]');
    if (btn && btn.getAttribute('aria-expanded') === 'false') btn.click();
  });
  await page.waitForTimeout(350);
};

/* ---------------- 示例数据注入 ----------------
 * 数值与条数对齐 artifacts/visual-qa/decarding-batch-c-prototype/prototype-sample-content.json
 * （原型示例：今日专注 95 分钟 3 次、19 笔饮食、7 晚睡眠、3 项目、3 习惯、3 重要日子等），
 * 日期一律相对运行日，保证“今天”栏有数据。
 */

const fmtOffset = (offset) => {
  const d = new Date(Date.now() - offset * 86400000);
  const pad = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const seedMainData = (page) => page.evaluate(async ({ exportPath }) => {
  const now = new Date().toISOString();
  const fmt = (offset) => {
    const d = new Date(Date.now() - offset * 86400000);
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const db = await window.electronAPI.dbRead();

  // 预置默认导出目录（隔离目录），导出确认后直接落盘、不弹系统对话框。
  await window.electronAPI.dbUpdate('settings', {
    ...db.settings,
    general: { ...db.settings.general, exportPath },
  });

  const tasks = [
    { id: 'qa-t1', title: '整理高等数学第三章错题', desc: '重点复盘中值定理和泰勒展开易错点', status: 'in_progress', scene: '学习', quadrant: 'q1', date: fmt(0), startDate: fmt(0), planDate: fmt(0), color: '#2a8851', isDailyPlan: false, timeSpent: 45, estMinutes: 60, createdAt: now, updatedAt: now },
    { id: 'qa-t2', title: '确认纸面版式样板页改造方案', status: 'completed', scene: '工作', quadrant: 'q1', date: fmt(0), startDate: fmt(0), planDate: fmt(0), color: '#1688be', isDailyPlan: false, timeSpent: 40, estMinutes: 40, createdAt: now, updatedAt: now },
    { id: 'qa-t3', title: '英语听力真题与网课复听', status: 'todo', scene: '学习', quadrant: 'q2', date: fmt(0), startDate: fmt(0), planDate: fmt(0), color: '#7950c9', isDailyPlan: false, timeSpent: 0, estMinutes: 30, createdAt: now, updatedAt: now },
    { id: 'qa-t4', title: '提交本周项目进度与复盘行动', status: 'todo', scene: '工作', quadrant: 'q2', date: fmt(0), startDate: fmt(0), planDate: fmt(0), color: '#d98b16', isDailyPlan: false, timeSpent: 15, estMinutes: 45, createdAt: now, updatedAt: now },
    { id: 'qa-t5', title: 'LifeManager 接口联调收尾', status: 'todo', scene: '工作', quadrant: 'q1', date: fmt(1), startDate: fmt(1), planDate: fmt(1), color: '#d92e22', isDailyPlan: false, timeSpent: 10, estMinutes: 50, createdAt: now, updatedAt: now },
    // 进度项目三条（计数 / 时长 / 完成态），供项目陪跑与统计进度卡
    { id: 'qa-p1', title: '英语六级真题冲刺', status: 'in_progress', scene: '学习', dateMode: 'progress', startDate: fmt(20), color: '#1688be', isDailyPlan: false, timeSpent: 0, progressConfig: { type: 'count', total: 10, unit: '套', currentCount: 6 }, createdAt: now, updatedAt: now },
    { id: 'qa-p2', title: '毕设论文初稿撰写', status: 'in_progress', scene: '学习', dateMode: 'progress', startDate: fmt(30), color: '#2a8851', isDailyPlan: false, timeSpent: 0, progressConfig: { type: 'time', total: 1500, unit: '分钟', currentCount: 900 }, createdAt: now, updatedAt: now },
    { id: 'qa-p3', title: '高数错题二刷巩固', status: 'completed', scene: '学习', dateMode: 'progress', startDate: fmt(20), color: '#7950c9', isDailyPlan: false, timeSpent: 0, progressConfig: { type: 'count', total: 14, unit: '天', currentCount: 14 }, createdAt: now, updatedAt: now },
  ];

  const focusLogs = [
    { id: 'qa-f1', date: fmt(0), startTime: '09:00', endTime: '09:40', duration: 40, tag: '确认纸面版式样板页改造方案', createdAt: now, updatedAt: now },
    { id: 'qa-f2', date: fmt(0), startTime: '10:00', endTime: '10:35', duration: 35, tag: '整理高等数学第三章错题', createdAt: now, updatedAt: now },
    { id: 'qa-f3', date: fmt(0), startTime: '16:00', endTime: '16:20', duration: 20, tag: '英语阅读', createdAt: now, updatedAt: now },
    { id: 'qa-f4', date: fmt(1), startTime: '20:00', endTime: '20:50', duration: 50, tag: '英语六级真题冲刺', createdAt: now, updatedAt: now },
    // 跨午夜一条：昨天 23:30 → 今早 06:30（净 7h）
    { id: 'qa-f5', date: fmt(1), startTime: '23:30', endTime: '06:30', duration: 420, tag: '毕设论文初稿撰写', createdAt: now, updatedAt: now },
    // 近 14 天分布（供统计周/月卡）
    ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map((offset, i) => ({
      id: `qa-fh-${i}`,
      date: fmt(offset),
      startTime: ['08:30', '10:00', '14:00', '16:30', '21:00'][i % 5],
      endTime: '23:00',
      duration: 40 + (i % 4) * 15,
      tag: ['学习', '工作', '阅读', '英语听力'][i % 4],
      createdAt: now,
      updatedAt: now,
    })),
  ];

  const habits = [
    { id: 'qa-hab1', title: '早起一杯温水（300mL）', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, color: '#1688be', createdAt: now, updatedAt: now },
    { id: 'qa-hab2', title: '英语听力磨耳朵 20 分钟', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, color: '#7950c9', createdAt: now, updatedAt: now },
    { id: 'qa-hab3', title: '晚间拉伸与护眼', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, color: '#2a8851', createdAt: now, updatedAt: now },
  ];
  const habitRecords = [];
  // qa-hab1 连续 7 天全勤（连续天数 7）；qa-hab2 近 7 天 5 天；qa-hab3 近 7 天 3 天
  for (let i = 0; i < 7; i += 1) {
    habitRecords.push({ id: `qa-hr1-${i}`, habitId: 'qa-hab1', date: fmt(i), value: 1, completed: true, createdAt: now, updatedAt: now });
    if (i !== 2 && i !== 6) habitRecords.push({ id: `qa-hr2-${i}`, habitId: 'qa-hab2', date: fmt(i), value: 1, completed: true, createdAt: now, updatedAt: now });
    if (i % 2 === 0) habitRecords.push({ id: `qa-hr3-${i}`, habitId: 'qa-hab3', date: fmt(i), value: 1, completed: true, createdAt: now, updatedAt: now });
  }

  const sleepRecords = [];
  // 14 晚睡眠：与原型 HEALTH_SLEEP_SEED 数值一致（bed→wake、入睡耗时、质量、精力、夜醒、归因）
  const seed = [
    ['2026-11-23', '23:20', '07:00', 10, 5, 5, 0, ['exercise']],
    ['2026-11-24', '00:15', '07:10', 25, 3, 3, 2, ['screen']],
    ['2026-11-25', '23:30', '07:05', 12, 4, 4, 1, ['exercise']],
    ['2026-11-26', '23:50', '06:50', 15, 4, 4, 1, []],
    ['2026-11-27', '23:20', '07:00', 10, 5, 5, 0, ['exercise']],
    ['2026-11-28', '00:15', '07:10', 25, 3, 3, 2, ['screen']],
    ['2026-11-29', '23:40', '07:00', 15, 4, 4, 1, ['reading']],
  ];
  const hm = (value) => {
    const [h, m] = value.split(':').map(Number);
    return h * 60 + m;
  };
  seed.forEach(([, bed, wake, latency, quality, energy, awakenings, tags], i) => {
    const bedMin = hm(bed);
    let wakeMin = hm(wake);
    if (wakeMin <= bedMin) wakeMin += 1440;
    const net = wakeMin - bedMin - latency;
    sleepRecords.push({
      id: `qa-sleep-${i}`,
      date: fmt(6 - i),
      bedTime: bed,
      wakeTime: wake,
      duration: net,
      latency,
      quality,
      wakeEnergy: energy,
      awakenings,
      tags,
      note: i === 6 ? '睡前读了 20 分钟，入睡很快' : '',
      createdAt: now,
      updatedAt: now,
    });
  });
  // 更早的 7 晚（凑近 14 天趋势）
  for (let i = 0; i < 7; i += 1) {
    sleepRecords.push({
      id: `qa-sleep-old-${i}`,
      date: fmt(13 - i),
      bedTime: i % 3 === 0 ? '00:05' : '23:35',
      wakeTime: '07:15',
      duration: 380 + (i % 3) * 20,
      latency: 12 + (i % 3) * 6,
      quality: 3 + (i % 2),
      wakeEnergy: 3,
      awakenings: i % 2,
      tags: i % 2 === 0 ? ['caffeine'] : ['reading'],
      note: '',
      createdAt: now,
      updatedAt: now,
    });
  }

  const waterByDate = { 0: 1400, 1: 2100, 2: 1800, 3: 2000, 4: 2200, 5: 1600, 6: 2000 };
  const waterRecords = Object.entries(waterByDate).map(([offset, amount]) => ({
    id: `qa-water-${offset}`,
    date: fmt(Number(offset)),
    amount,
    goal: 2000,
    goalUpdatedAt: now,
    intakes: [{ id: `qa-wi-${offset}-1`, amount: Math.round(amount / 2), time: '09:30' }, { id: `qa-wi-${offset}-2`, amount: amount - Math.round(amount / 2), time: '15:00' }],
    createdAt: now,
    updatedAt: now,
  }));

  const meals = [
    [0, '08:10', 'breakfast', '全麦吐司 + 温牛奶 + 水煮蛋', 'perfect', '自制'],
    [0, '12:25', 'lunch', '黑椒鸡胸肉杂粮碗', 'energetic', '食堂'],
    [0, '15:30', 'snack', '美式咖啡 + 一小把巴旦木', 'perfect', '自制'],
    [1, '08:05', 'breakfast', '燕麦酸奶蓝莓碗', 'light', '自制'],
    [1, '12:40', 'lunch', '番茄牛腩饭 + 时蔬', 'full', '食堂'],
    [1, '18:40', 'dinner', '清蒸鲈鱼 + 青菜豆腐汤', 'light', '堂食'],
    [2, '08:20', 'breakfast', '豆浆 + 玉米 + 煎蛋', 'perfect', '食堂'],
    [2, '12:30', 'lunch', '鸡胸肉杂粮便当', 'energetic', '外卖'],
    [2, '19:10', 'dinner', '菌菇鸡汤面', 'perfect', '自制'],
    [3, '12:15', 'lunch', '照烧鸡腿饭', 'full', '外卖'],
    [3, '18:35', 'dinner', '番茄鸡蛋面（少油）', 'light', '自制'],
    [4, '08:00', 'breakfast', '燕麦酸奶蓝莓碗', 'light', '自制'],
    [4, '12:30', 'lunch', '牛肉荞麦面', 'energetic', '食堂'],
    [4, '18:20', 'dinner', '虾仁滑蛋 + 西兰花', 'perfect', '自制'],
    [5, '08:15', 'breakfast', '全麦三明治 + 黑咖啡', 'perfect', '自制'],
    [5, '13:05', 'lunch', '日式咖喱鸡排饭', 'full', '堂食'],
    [6, '08:30', 'breakfast', '牛奶燕麦粥', 'light', '自制'],
    [6, '12:20', 'lunch', '鸡胸肉杂粮便当', 'energetic', '外卖'],
    [6, '18:45', 'dinner', '冬瓜排骨汤 + 杂粮饭', 'perfect', '自制'],
  ];
  const dietRecords = meals.map(([offset, time, type, name, feeling, source], i) => ({
    id: `qa-diet-${i}`,
    date: fmt(offset),
    time,
    type,
    name,
    feeling,
    source,
    tags: source === '外卖' ? ['takeout'] : ['homemade'],
    cost: 12 + (i % 9),
    createdAt: now,
    updatedAt: now,
  }));

  const dietFavorites = [
    { id: 'qa-fav1', name: '燕麦酸奶蓝莓碗', type: 'breakfast', feeling: 'light', deleted: false, createdAt: now, updatedAt: now },
    { id: 'qa-fav2', name: '鸡胸肉杂粮便当', type: 'lunch', feeling: 'energetic', deleted: false, createdAt: now, updatedAt: now },
    { id: 'qa-fav3', name: '番茄鸡蛋面（少油）', type: 'dinner', feeling: 'perfect', deleted: false, createdAt: now, updatedAt: now },
    { id: 'qa-fav4', name: '全麦吐司 + 温牛奶 + 水煮蛋', type: 'breakfast', feeling: 'perfect', deleted: false, createdAt: now, updatedAt: now },
    { id: 'qa-fav5', name: '牛肉荞麦面', type: 'lunch', feeling: 'energetic', deleted: false, createdAt: now, updatedAt: now },
    { id: 'qa-fav6', name: '美式咖啡 + 一小把巴旦木', type: 'snack', feeling: 'perfect', deleted: false, createdAt: now, updatedAt: now },
  ];

  const progressRecords = [];
  const pushProgress = (taskId, offsets, base) => {
    offsets.forEach((offset, i) => {
      progressRecords.push({
        id: `qa-pr-${taskId}-${i}`,
        taskId,
        date: fmt(offset),
        delta: base + (i % 2),
        unitType: taskId === 'qa-p2' ? 'time' : 'count',
        createdAt: now,
        updatedAt: now,
      });
    });
  };
  pushProgress('qa-p1', [0, 1, 3, 5, 8, 13], 1);
  pushProgress('qa-p2', [0, 2, 4, 7, 11], 30);
  pushProgress('qa-p3', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], 1);
  // 热力图「近半年 / 近一年」窗口验证的历史推进
  [90, 150, 250, 340].forEach((offset, i) => {
    progressRecords.push({ id: `qa-pr-old-${i}`, taskId: 'qa-p1', date: fmt(offset), delta: 1, unitType: 'count', createdAt: now, updatedAt: now });
  });

  const countdowns = [
    { id: 'qa-cd1', title: '英语六级全国统考', category: '考试', targetDate: `${fmt(-13)} 09:00:00`, color: '#d92e22', motto: '稳步每天一套题', createdAt: now, updatedAt: now },
    { id: 'qa-cd2', title: '期末开题答辩', category: '学业', targetDate: `${fmt(-27)} 14:00:00`, color: '#1688be', motto: '结构先于细节', createdAt: now, updatedAt: now },
    { id: 'qa-cd3', title: '寒假回家', category: '生活', targetDate: `${fmt(-50)} 08:00:00`, color: '#2a8851', motto: '', createdAt: now, updatedAt: now },
    { id: 'qa-cd4', title: '毕业五周年', category: '纪念', targetDate: `${fmt(120)} 00:00:00`, color: '#d98b16', motto: '和老同学聚一次', createdAt: now, updatedAt: now },
  ];

  const merge = (key, items) => window.electronAPI.dbUpdate(key, [...(db[key] || []), ...items]);
  await merge('tasks', tasks);
  await merge('focusLogs', focusLogs);
  await merge('habits', habits);
  await merge('habitRecords', habitRecords);
  await merge('sleepRecords', sleepRecords);
  await merge('waterRecords', waterRecords);
  await merge('dietRecords', dietRecords);
  await merge('dietFavorites', dietFavorites);
  await merge('progressRecords', progressRecords);
  await merge('countdowns', countdowns);
  // 专注页默认模式对齐原型（原型 default 态为番茄钟 25:00；实机记住上次模式，首次默认正计时）
  window.localStorage.setItem('focusTimerLastMode', 'pomodoro');
}, { exportPath: exportDir });

const seedLongTextData = (page) => page.evaluate(async () => {
  const now = new Date().toISOString();
  const fmt = (offset) => {
    const d = new Date(Date.now() - offset * 86400000);
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const db = await window.electronAPI.dbRead();
  const LONG_TASK = '这是一个用于验证超长文案显示的非常非常长的任务标题：整理高等数学第三章错题并完成泰勒展开与中值定理的全部易错点复盘、同时把错因归类到错题本的对应章节并生成下周复习计划';
  const LONG_PROJECT = '面向分布式同步链路的跨端数据一致性校验与冲突合并策略验证项目（含离线队列回放、字段级版本向量比对与服务端重放仲裁三阶段）';
  const LONG_DISH = '一盘名字特别长的家常菜：番茄牛腩炖土豆胡萝卜配手擀宽面外加溏心蛋和焯过水的时令绿叶蔬菜拼盘（少油少盐版）';
  const LONG_HABIT = '睡前完成十五分钟的正念呼吸与肩颈拉伸放松练习并且远离一切电子屏幕让眼睛充分休息（含护眼操与远眺两分钟）';
  const LONG_COUNTDOWN = '研究生入学考试初试倒计时（含政治理论、外国语、业务课一数学与业务课二专业课四门科目连续两天的超长完整名称）';
  const tasks = [
    { id: 'qa-long-task', title: LONG_TASK, desc: '超长备注：这条任务描述用来检验左栏目标行、时间线与详情弹层在极端文案下的换行与省略表现是否与原型一致，不应出现横向滚动或文字截断丢失。', status: 'todo', scene: '学习', quadrant: 'q1', date: fmt(0), startDate: fmt(0), planDate: fmt(0), color: '#2a8851', isDailyPlan: false, timeSpent: 0, estMinutes: 60, createdAt: now, updatedAt: now },
    { id: 'qa-long-proj', title: LONG_PROJECT, status: 'in_progress', scene: '学习', dateMode: 'progress', startDate: fmt(10), color: '#1688be', isDailyPlan: false, timeSpent: 0, progressConfig: { type: 'count', total: 30, unit: '次', currentCount: 8 }, createdAt: now, updatedAt: now },
  ];
  const habits = [{ id: 'qa-long-habit', title: LONG_HABIT, type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: now, updatedAt: now }];
  const habitRecords = [{ id: 'qa-long-hr', habitId: 'qa-long-habit', date: fmt(1), value: 1, completed: true, createdAt: now, updatedAt: now }];
  const dietRecords = [{ id: 'qa-long-diet', date: fmt(0), time: '12:00', type: 'lunch', name: LONG_DISH, feeling: 'perfect', tags: ['homemade'], cost: 33, createdAt: now, updatedAt: now }];
  const countdowns = [{ id: 'qa-long-cd', title: LONG_COUNTDOWN, category: '考试', date: fmt(-40), time: null, color: '#d92e22', motto: '一条同样很长很长的寄语：稳住节奏、按部就班、把每一天的推进都记下来，考场上从容不迫', createdAt: now, updatedAt: now }];
  const sleepRecords = [{ id: 'qa-long-sleep', date: fmt(0), bedTime: '23:40', wakeTime: '07:00', duration: 425, latency: 15, quality: 4, wakeEnergy: 4, awakenings: 1, tags: ['reading'], note: '超长睡眠备注：睡前读了很长一段书，从第二章节一直读到第四章，中途没有看手机，入睡比平时快很多，早上醒来精神状态也不错。', createdAt: now, updatedAt: now }];
  const merge = (key, items) => window.electronAPI.dbUpdate(key, [...(db[key] || []), ...items]);
  await merge('tasks', tasks);
  await merge('habits', habits);
  await merge('habitRecords', habitRecords);
  await merge('dietRecords', dietRecords);
  await merge('countdowns', countdowns);
  await merge('sleepRecords', sleepRecords);
}, null);

/* ---------------- 截图 + 配对 + 断言（单个状态） ---------------- */

const runAppState = async ({ page, stateDef, viewport, mode, theme, sizeLabel }) => {
  const { page: pageKey, state } = stateDef;
  const themeSuffix = theme === 'emerald' ? '' : `-${theme}`;
  const fileName = `${pageKey}-${state}-${mode}${themeSuffix}-${sizeLabel}.png`;
  const filePath = path.join(appShotDir, fileName);
  const label = `${pageKey}/${state} ${mode}${themeSuffix} ${sizeLabel}`;
  markProgress(`拍摄 ${label}`);
  console.log(`[batch-c-qa] 拍摄 ${label}`);

  await stateDef.run(page);
  await page.waitForTimeout(350);

  let metrics = null;
  if (stateDef.verify) {
    await stateDef.verify(page, label);
  }
  metrics = await assertPageMetrics(page, pageKey, label, { skipTopbar: Boolean(stateDef.skipTopbarCheck) });

  await page.screenshot({ path: filePath, animations: 'disabled' });
  report.screenshots.push(filePath);

  const prototypePath = await capturePrototypePair({
    pageKey,
    protoState: stateDef.protoState,
    mode,
    theme,
    width: metrics.innerWidth,
    height: metrics.innerHeight,
  });

  report.pairs.push({
    id: fileName.replace(/\.png$/, ''),
    page: pageKey,
    state,
    mode,
    theme,
    size: sizeLabel,
    viewport: { width: viewport.width, height: viewport.height },
    innerWidth: metrics.innerWidth,
    innerHeight: metrics.innerHeight,
    app: filePath,
    prototype: prototypePath,
  });

  if (stateDef.cleanup) {
    await stateDef.cleanup(page, label).catch((err) => check(`${label}: 状态清理`, false, String(err), pageKey));
  }
  await page.waitForTimeout(120);
  // 每拍完一个状态就落盘一次，中途被打断也能留下已完成的检查与配对结果
  await flushReport().catch(() => undefined);
};

/* ---------------- 关键交互（真实操作） ---------------- */

// antd Modal 关闭后 wrap 可能仍留在 DOM（style 不含 display:none），必须用计算样式判断可见性
const hasOpenAntModal = (page) => page.evaluate(() => (
  [...document.querySelectorAll('.ant-modal-wrap')].some((w) => {
    const cs = getComputedStyle(w);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number.parseFloat(cs.opacity || '1') > 0.05;
  })
));

// 关闭可能残留的弹层（antd Modal / 浮层），最多按 6 次 Escape。
const closeAnyOverlay = async (page) => {
  for (let i = 0; i < 6; i += 1) {
    const open = await page.evaluate(() => ({
      popover: Boolean(document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)')),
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

/* ---------------- 定位一次界面操作写进的记录 ----------------
 * 「加一笔水」「习惯打卡」写进的都是应用眼里的「今天」。运行时只要跨一次零点，「今天」就会变，
 * 重启后再按日期去找就会对不上。所以改成：操作前后各读一次数据库，把「新出现或内容变了」的那条记录的编号
 * 记进报告，重启后按编号核对。
 */

// 读某类记录的「记录编号 → 标记」：饮水记录记逐笔饮水条数（mode='grow'），习惯记录记是否已完成（mode='done'）
const readRecordMarks = (page, key, mode) => page.evaluate(async ({ key, mode }) => {
  const db = await window.electronAPI.dbRead();
  return Object.fromEntries((db[key] ?? []).map((record) => [
    record.id,
    mode === 'grow' ? (record.intakes ?? []).length : Boolean(record.completed),
  ]));
}, { key, mode });

// 操作之后找出被写的那条记录：标记比操作前「多了一笔」或「变成已完成」。每 500 毫秒找一次、最多找 12 次，找不到返回 null
const findWrittenRecord = async (page, key, mode, marksBefore) => {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const written = await page.evaluate(async ({ key, mode, marksBefore }) => {
      const db = await window.electronAPI.dbRead();
      const found = (db[key] ?? []).find((record) => (mode === 'grow'
        ? (record.intakes ?? []).length > (marksBefore[record.id] ?? 0)
        : Boolean(record.completed) && marksBefore[record.id] !== true));
      return found
        ? { id: found.id, date: found.date, habitId: found.habitId ?? null, intakes: (found.intakes ?? []).length, completed: Boolean(found.completed) }
        : null;
    }, { key, mode, marksBefore });
    if (written) return written;
    await page.waitForTimeout(500);
  }
  return null;
};

const runInteractions = async (page) => {
  // —— 专注时钟：选中目标 → 开始 → 走秒 → 暂停；补录一条 30 分钟记录 ——
  await gotoPage(page, 'focus');
  await closeAnyOverlay(page);
  const targetRow = page.getByTestId('focus-target-task').first();
  if (await targetRow.count()) {
    await targetRow.click();
    await page.waitForTimeout(500);
  }
  const unavailable = await page.getByTestId('focus-primary-btn').getAttribute('data-unavailable');
  check('专注: 选中目标后可开始', unavailable == null, `data-unavailable=${unavailable}`, 'focus');
  await page.getByTestId('focus-primary-btn').click();
  await page.waitForTimeout(500);
  const startLabel = await page.getByTestId('focus-primary-label').innerText().catch(() => '');
  await page.waitForTimeout(1500);
  const runningText1 = await page.locator('#focus-timer-digits, [data-testid="focus-timer-digits"]').first().innerText().catch(() => '');
  await page.waitForTimeout(1400);
  const runningText2 = await page.locator('#focus-timer-digits, [data-testid="focus-timer-digits"]').first().innerText().catch(() => '');
  check('专注: 开始后计时数字在走', runningText1 !== runningText2 && runningText1.length > 0, `label=${startLabel} before=${runningText1} after=${runningText2}`, 'focus');
  await page.getByTestId('focus-primary-btn').click();
  await page.waitForTimeout(500);
  check('专注: 暂停后主按钮可再次开始', await page.getByTestId('focus-primary-btn').isVisible(), 'primary button back', 'focus');

  // 补录固定记到「昨天 21:00–21:30」，不按运行时钟倒推。应用有两条拒绝规则：不能补录结束时刻晚于现在的记录，
  // 也不能和已有记录时间重叠（跨午夜的老记录会先按天拆开再比）。示例数据里今天 00:00–06:30、09:00–09:40、
  // 10:00–10:35、16:00–16:20 都已被占，按「现在往前推」取值在凌晨、中午前后、傍晚都会撞线或落到未来；
  // 昨天 21:00–21:30 是空档，任何时刻运行它都已经过去。日期和时间一起定下并记进报告，跨零点也不会对不上。
  const supplementDate = fmtOffset(1);
  const supplementTime = '21:00';
  report.supplementaryDate = supplementDate;
  report.supplementaryTime = supplementTime;
  await page.locator('button[title="补录专注记录"]').first().click();
  await page.getByTestId('supplementary-focus-paper-modal').waitFor({ state: 'visible', timeout: 10_000 });
  // 表单默认日期今天、时长 30 分钟；校验要求开始/结束时间至少填一个。日期框里预填的是今天，要整体改成昨天
  // （两种输入方式各试一次）；开始时间用键盘键入（antd TimePicker 受数字键序列驱动）。两项都读回输入框核对。
  const supplementForm = page.locator('[data-testid="supplementary-focus-paper-modal"]');
  const dateInput = supplementForm.locator('.ant-form-item', { hasText: '日期' }).locator('input').first();
  const timeInput = supplementForm.locator('.ant-form-item', { hasText: '开始时间' }).locator('input').first();
  let dateVal = '';
  for (let attempt = 0; attempt < 2 && !dateVal.includes(supplementDate); attempt += 1) {
    if (attempt === 0) {
      await dateInput.fill(supplementDate);
    } else {
      await dateInput.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.type(supplementDate, { delay: 140 });
    }
    await page.keyboard.press('Enter');
    await page.waitForTimeout(450);
    dateVal = await dateInput.inputValue().catch(() => '');
  }
  let timeVal = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await timeInput.click();
    await page.keyboard.type(supplementTime, { delay: 140 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(450);
    timeVal = await timeInput.inputValue().catch(() => '');
    if (timeVal.includes(supplementTime)) break;
  }
  check('专注: 补录日期与开始时间键入成功', dateVal.includes(supplementDate) && timeVal.includes(supplementTime), `dateVal=${dateVal} timeVal=${timeVal}`, 'focus');
  await page.getByRole('button', { name: '保存记录' }).click();
  await page.waitForTimeout(1200);
  let modalClosed = !(await hasOpenAntModal(page));
  if (!modalClosed) {
    // 一次点击未生效（校验消息/动画），重试一次
    await page.getByRole('button', { name: '保存记录' }).click().catch(() => {});
    await page.waitForTimeout(1500);
    modalClosed = !(await hasOpenAntModal(page));
  }
  const paperModalStill = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="supplementary-focus-paper-modal"]');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
  if (!modalClosed || paperModalStill) {
    // 保存未通过：如实记录后强制关闭弹窗，避免卡死后续检查
    const modalError = await page.evaluate(() => document.querySelector('.ant-message, [class*="message-error"], [class*="form-item-input-error"]')?.textContent ?? '');
    check('专注: 补录保存失败（弹窗未关闭）', false, `timeVal=${timeVal} antModalStill=${!modalClosed} paperStill=${paperModalStill} msg=${modalError.slice(0, 60)}`, 'focus');
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(600);
    await closeAnyOverlay(page);
  } else {
    await page.waitForTimeout(600);
    const railText = await page.getByTestId('focus-left-rail').innerText();
    check('专注: 补录后最近专注出现新记录', railText.includes('自主学习'), `railTail=${railText.slice(-90)}`, 'focus');
  }

  // —— 健康记录：加一笔水 + 快速记一笔饮食 ——
  await gotoPage(page, 'health');
  await closeAnyOverlay(page);
  await page.getByTestId('health-tab-diet').click();
  const waterBefore = await page.getByTestId('water-percent-text').innerText().catch(() => '');
  const waterMarksBefore = await readRecordMarks(page, 'waterRecords', 'grow');
  await page.getByTestId('water-quick-200').click();
  await page.waitForTimeout(700);
  const waterAfter = await page.getByTestId('water-percent-text').innerText().catch(() => '');
  check('健康: +200mL 后饮水读数上升', waterBefore !== waterAfter, `before=${waterBefore} after=${waterAfter}`, 'health');
  // 记下这一笔写进了哪条饮水记录，重启后按记录编号核对
  report.interactionWater = await findWrittenRecord(page, 'waterRecords', 'grow', waterMarksBefore);

  const quickInput = page.getByTestId('diet-quick-entry-card').locator('input').first();
  await quickInput.click();
  await quickInput.fill('实机验收番茄鸡蛋面');
  await page.getByTestId('diet-submit-btn').click();
  await page.waitForTimeout(900);
  const timelineText = await page.getByTestId('health-diet-timeline').innerText();
  check('健康: 快速记入后时间线出现新记录', timelineText.includes('实机验收番茄鸡蛋面'), timelineText.slice(0, 120), 'health');

  // —— 项目陪跑：习惯今日打卡 + 行内步进推进 + 倒计时存 motto ——
  await gotoPage(page, 'project');
  await closeAnyOverlay(page);
  await page.getByTestId('project-companion-tab-habits').click();
  await page.getByTestId('habit-tracker-figma-scene').waitFor({ state: 'visible', timeout: 15_000 });
  const todayCheckin = page.getByRole('button', { name: /完成.*打卡/ }).first();
  if (await todayCheckin.count()) {
    const habitMarksBefore = await readRecordMarks(page, 'habitRecords', 'done');
    await todayCheckin.click();
    await page.waitForTimeout(700);
    check('项目: 习惯今日打卡可点击', true, 'clicked today check-in', 'project');
    // 记下这次打卡写的是哪条记录，重启后按记录编号核对
    report.interactionHabit = await findWrittenRecord(page, 'habitRecords', 'done', habitMarksBefore);
  } else {
    check('项目: 找到今日打卡按钮', false, 'no button matched 完成*打卡', 'project');
  }

  await page.getByTestId('project-companion-tab-progress').click();
  await page.waitForTimeout(500);
  // 详情面板「记一次推进」表单（备注推进，applyTaskProgress 写库）
  const progressBefore = await page.evaluate(async () => (await window.electronAPI.dbRead()).progressRecords?.length ?? 0);
  const noteInput = page.locator('.pc-note-bar__input').first();
  const noteSubmit = page.getByRole('button', { name: /记一次推进/ }).first();
  if (await noteInput.count() && await noteSubmit.count()) {
    await noteInput.fill('实机验收备注推进');
    await noteSubmit.click();
    await page.waitForTimeout(1000);
    const progressAfter = await page.evaluate(async () => (await window.electronAPI.dbRead()).progressRecords?.length ?? 0);
    check('项目: 备注推进写库', progressAfter > progressBefore, `records ${progressBefore} -> ${progressAfter}`, 'project');
  } else {
    check('项目: 找到备注推进表单', false, `noteInput=${await noteInput.count()} submit=${await noteSubmit.count()}`, 'project');
  }

  await page.getByTestId('project-companion-tab-countdowns').click();
  await page.getByTestId('countdown-timer-figma-scene').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(400);
  // 倒计时子页的新建入口是顶栏新建钮（P-5：随子页变文案为「新建倒计时」）；弹窗壳为 PaperModal
  await page.getByTestId('project-companion-create-button').click();
  await page.waitForTimeout(700);
  const cdNameInput = page.locator('.paper-modal__body input').first();
  await cdNameInput.waitFor({ state: 'visible', timeout: 10_000 });
  await cdNameInput.fill('实机验收重要日子');
  const mottoItem = page.locator('.paper-modal__body .ant-form-item', { hasText: '一句话备忘' });
  if (await mottoItem.count()) {
    await mottoItem.locator('input').first().fill('实机验收备忘一句话').catch(() => {});
  }
  await page.locator('.paper-modal__footer button', { hasText: /保\s*存|确\s*定/ }).last().click();
  await page.waitForTimeout(1000);
  const countdownSceneText = await page.getByTestId('countdown-timer-figma-scene').innerText();
  const mottoShown = countdownSceneText.includes('实机验收备忘一句话');
  check('项目: 新建重要日子出现在列表', countdownSceneText.includes('实机验收重要日子'), countdownSceneText.slice(0, 160), 'project');
  check('项目: 一句话备忘按拍板显示', mottoShown, `motto in scene=${mottoShown}`, 'project');

  // —— 数据统计：维度切换 + 自定义区间入口 + 导出 PNG 落盘 ——
  await gotoPage(page, 'statistics');
  await closeAnyOverlay(page);
  await page.getByRole('button', { name: /专注投入/ }).click();
  await page.waitForTimeout(500);
  check('统计: 切到专注投入维度', await page.getByText('专注投入', { exact: false }).first().isVisible(), 'cat focus visible', 'statistics');
  await page.getByTestId('stat-custom-range-button').click();
  await page.waitForTimeout(500);
  const rangeDropdownVisible = await page.evaluate(() => Boolean(document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden), .ant-picker-open')));
  check('统计: 自定义时间范围入口可打开', rangeDropdownVisible, 'picker dropdown', 'statistics');
  await escapeOrSecondClick(page);
  // 「本周」统计图不是每天都可导出：应用规则是周日可导、周一自动改导上一周、其余日子直接拦下
  // （src/pages/Statistics/exportLogic.ts）。所以导出前明确切到「今日」页签——今日区间任何一天都可导出，
  // 导出图按应用约定命名为 青竹_数据统计_今日_<日期>.png。
  await page.getByTestId('stat-range-tabs').getByRole('button', { name: '今日' }).click();
  await page.waitForTimeout(500);
  await page.getByTestId('statistics-export-button').click();
  await page.getByTestId('stat-export-modal').waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByTestId('stat-export-confirm').click();
  let exportedPng = '';
  for (let i = 0; i < 30 && !exportedPng; i += 1) {
    await page.waitForTimeout(1000);
    try {
      exportedPng = (await readdir(exportDir)).find((name) => name.endsWith('.png')) ?? '';
    } catch { exportedPng = ''; }
  }
  check('统计: 导出确认后 PNG 真实落盘（验证到触发为止）', Boolean(exportedPng), exportedPng ? path.join(exportDir, exportedPng) : `${exportDir} 下没有出现 PNG`, 'statistics');
};

/* ---------------- 重启持久化 ---------------- */

const verifyRestartPersistence = async (page) => {
  const db = await page.evaluate(async () => window.electronAPI.dbRead());
  // 这里一律不重新取「今天」：补录那条按脚本定好的日期找，加水和习惯打卡按脚本记下的记录编号找（见 runInteractions），
  // 运行时无论哪一步跨了零点都对得上。
  const focusOK = (db.focusLogs ?? []).some((log) => log.tag === '自主学习' && log.date === report.supplementaryDate && log.startTime === report.supplementaryTime);
  check('重启持久化: 补录的专注记录仍在', focusOK, `focusLogs=${(db.focusLogs ?? []).length}`, 'focus');

  const waterWritten = report.interactionWater;
  const waterKept = waterWritten ? (db.waterRecords ?? []).find((record) => record.id === waterWritten.id) : null;
  const waterOK = Boolean(waterKept && (waterKept.intakes ?? []).length >= waterWritten.intakes);
  check('重启持久化: 今日饮水 intakes 仍在', waterOK, JSON.stringify({ written: waterWritten, kept: waterKept ? { date: waterKept.date, amount: waterKept.amount, intakes: waterKept.intakes.length } : null }), 'health');

  const dietOK = (db.dietRecords ?? []).some((record) => record.name === '实机验收番茄鸡蛋面');
  check('重启持久化: 快速记入的饮食记录仍在', dietOK, `dietRecords=${(db.dietRecords ?? []).length}`, 'health');

  const habitWritten = report.interactionHabit;
  const habitKept = habitWritten ? (db.habitRecords ?? []).find((record) => record.id === habitWritten.id) : null;
  check('重启持久化: 今日习惯打卡仍在', Boolean(habitKept && habitKept.completed), JSON.stringify({ written: habitWritten, kept: habitKept ? { date: habitKept.date, completed: habitKept.completed } : null }), 'project');

  const progressCount = (db.progressRecords ?? []).length;
  check('重启持久化: 推进记录仍在', progressCount > 0, `progressRecords=${progressCount}`, 'project');

  const mottoCountdown = (db.countdowns ?? []).find((item) => item.title === '实机验收重要日子');
  check('重启持久化: 新建倒计时（含 motto 字段）仍在', Boolean(mottoCountdown) && Object.prototype.hasOwnProperty.call(mottoCountdown ?? {}, 'motto'), JSON.stringify(mottoCountdown ?? null).slice(0, 200), 'project');

  const exportPathKept = db.settings?.general?.exportPath === exportDir;
  check('重启持久化: 导出目录设置仍在', exportPathKept, `exportPath=${db.settings?.general?.exportPath}`, 'statistics');
};

/* ---------------- 主流程 ---------------- */

const SIZES = [
  { width: 1440, height: 900, label: '1440x900' },
  { width: 1180, height: 860, label: '1180x860' },
];
const WIDE_SIZE = { width: 1920, height: 1080, label: '1920x1080' };
const THEMES_SPOT = ['sunrise', 'sky']; // 绿=emerald 已在矩阵覆盖；橙=sunrise；六主题无纯紫，取最接近的蓝紫 sky（在 coverage 说明）

const filterStates = (statesByPage) => Object.fromEntries(
  Object.entries(statesByPage).filter(([pageKey]) => pageEnabled(pageKey)).map(([pageKey, list]) => [pageKey, list]),
);

const runMatrix = async (page, { statesByPage, modes, sizes, themes = ['emerald'], idPrefix = '' }) => {
  const matrixStates = filterStates(statesByPage);
  if (Object.keys(matrixStates).length === 0) return;
  for (const size of sizes.filter(sizeEnabled)) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(400);
    for (const mode of modes.filter(modeEnabled)) {
      for (const theme of themes) {
        await setColorMode(page, mode, theme);
        for (const pageKey of Object.keys(matrixStates)) {
          for (const stateDef of matrixStates[pageKey]) {
            await runAppState({ page, stateDef, viewport: size, mode, theme, sizeLabel: size.label });
          }
        }
      }
    }
  }
  void idPrefix;
};

const main = async () => {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(appShotDir, { recursive: true });
  await mkdir(mainUserData, { recursive: true });
  await mkdir(mainJournalRoot, { recursive: true });
  await mkdir(emptyUserData, { recursive: true });
  await mkdir(emptyJournalRoot, { recursive: true });
  await mkdir(longUserData, { recursive: true });
  await mkdir(longJournalRoot, { recursive: true });
  await mkdir(exportDir, { recursive: true });

  // 截图配对要用原型浏览器；「只跑关键交互」不拍截图，不用启动。
  if (!INTERACTIONS_ONLY) protoBrowserSession.browser = await launchPrototypeBrowser();

  // ===== 轮次 A：主数据目录（矩阵 + 主题抽检 + 宽屏 + 交互） =====
  {
    const { app, page } = await launchAppWithRetry(mainUserData, mainJournalRoot);
    try {
      const zoom = await page.evaluate(() => window.electronAPI.getZoomFactor?.() ?? null);
      check('默认缩放启动即 110% (1.1)', zoom === 1.1, `zoomFactor=${zoom}`, 'shell');

      await seedMainData(page);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
      await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 90_000 });

      // —— 截图矩阵 / 主题抽检 / 宽屏三段：「只跑关键交互」不拍截图，整段跳过 ——
      if (!INTERACTIONS_ONLY) {
        // —— 截图矩阵：1440×900 与 1180×860 × 浅/深 × 四页全部状态 ——
        await runMatrix(page, { statesByPage: APP_STATES_BY_PAGE, modes: ['light', 'dark'], sizes: SIZES });

        // —— 主题抽检：1440×900 浅色，每页常规态 × sunrise/sky（emerald 已在矩阵中） ——
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.waitForTimeout(400);
        const routineStates = filterStates({
          focus: [APP_STATES_BY_PAGE.focus.find((s) => s.state === 'default')],
          health: [APP_STATES_BY_PAGE.health.find((s) => s.state === 'diet')],
          project: [APP_STATES_BY_PAGE.project.find((s) => s.state === 'progress')],
          statistics: [APP_STATES_BY_PAGE.statistics.find((s) => s.state === 'overview-week')],
        });
        if (modeEnabled('light') && sizeEnabled(SIZES[0])) {
          for (const theme of THEMES_SPOT) {
            await setColorMode(page, 'light', theme);
            for (const [_pageKey, stateDefList] of Object.entries(routineStates)) {
              for (const stateDef of stateDefList) {
                await runAppState({ page, stateDef, viewport: SIZES[0], mode: 'light', theme, sizeLabel: SIZES[0].label });
              }
            }
          }
        }

        // —— 宽屏 1920×1080 浅/深，每页常规态 ——
        await runMatrix(page, { statesByPage: routineStates, modes: ['light', 'dark'], sizes: [WIDE_SIZE] });
      }

      // —— 关键交互（回到 1440×900 浅色 emerald）；按页面 / 模式 / 尺寸筛过的部分运行不做，交互会依次改动四个页面的数据 ——
      if (runInteractionRounds) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await setColorMode(page, 'light', 'emerald');
        markProgress('关键交互');
        await runInteractions(page);
      }
    } finally {
      await closeOwnApp(app);
    }
  }

  // ===== 轮次 B：同一数据目录重启，断言交互轮写入仍在（没有交互轮的部分运行跳过） =====
  if (runInteractionRounds) {
    const { app, page } = await launchAppWithRetry(mainUserData, mainJournalRoot);
    try {
      markProgress('重启后持久化核对');
      await verifyRestartPersistence(page);
    } finally {
      await closeOwnApp(app);
    }
  }

  // ===== 轮次 C：空数据目录（空态）；「只跑关键交互」时跳过 =====
  if (!INTERACTIONS_ONLY) {
    const { app, page } = await launchAppWithRetry(emptyUserData, emptyJournalRoot);
    try {
      const emptyStates = {
        focus: [{ page: 'focus', state: 'empty', protoState: null, run: (p) => gotoPage(p, 'focus') }],
        health: [{ page: 'health', state: 'empty', protoState: null, run: (p) => gotoPage(p, 'health') }],
        project: [{ page: 'project', state: 'empty', protoState: null, run: (p) => gotoPage(p, 'project') }],
        statistics: [{ page: 'statistics', state: 'empty', protoState: null, run: (p) => gotoPage(p, 'statistics') }],
      };
      await runMatrix(page, { statesByPage: emptyStates, modes: ['light', 'dark'], sizes: SIZES });
    } finally {
      await closeOwnApp(app);
    }
  }

  // ===== 轮次 D：超长文案数据目录（超长态）；「只跑关键交互」时跳过 =====
  if (!INTERACTIONS_ONLY) {
    const { app, page } = await launchAppWithRetry(longUserData, longJournalRoot);
    try {
      await seedLongTextData(page);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
      await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 90_000 });
      const longStates = {
        focus: [{ page: 'focus', state: 'longtext', protoState: null, run: (p) => gotoPage(p, 'focus') }],
        health: [{ page: 'health', state: 'longtext', protoState: null, run: async (p) => { await gotoPage(p, 'health'); await p.getByTestId('health-tab-diet').click(); await p.waitForTimeout(400); } }],
        project: [{ page: 'project', state: 'longtext', protoState: null, run: (p) => gotoPage(p, 'project') }],
        statistics: [{ page: 'statistics', state: 'longtext', protoState: null, run: (p) => gotoPage(p, 'statistics') }],
      };
      await runMatrix(page, { statesByPage: longStates, modes: ['light', 'dark'], sizes: SIZES });
    } finally {
      await closeOwnApp(app);
    }
  }

  // ===== 收尾：错误清零断言 =====
  check('Electron: 无控制台错误', report.consoleErrors.length === 0, `${report.consoleErrors.length} 条`, 'shell');
  check('Electron: 无页面错误', report.pageErrors.length === 0, `${report.pageErrors.length} 条`, 'shell');
  check('Electron: 无失败请求（含 greenhouse 负向）', report.failedRequests.length === 0, `${report.failedRequests.length} 条`, 'shell');
};

main()
  .catch((error) => {
    report.error = String(error?.stack ?? error);
    console.error('[batch-c-qa] 脚本异常：', report.error);
    check('Electron: 脚本执行完成', false, report.error, 'shell');
  })
  .finally(async () => {
    clearInterval(stallWatchdog);
    await killOwnApp().catch(() => undefined);
    if (protoBrowserSession.browser) {
      await protoBrowserSession.browser.close().catch(() => undefined);
      protoBrowserSession.browser = null;
    }
    report.partial = isPartialRun;
    await flushReport().catch((error) => console.error('[batch-c-qa] 报告写入失败：', String(error)));
    console.log(`\n[batch-c-qa]${isPartialRun ? '（部分运行）' : ''} 检查 ${report.checkCount - report.failedCheckCount}/${report.checkCount} 通过，成对截图 ${report.pairCount} 组`);
    console.log(`[batch-c-qa] pairs: ${pairsPath}`);
    console.log(`[batch-c-qa] report: ${reportPath}`);
    if (report.error) process.exitCode = 2;
    else if (report.failedCheckCount > 0) process.exitCode = 1;
    else process.exitCode = 0;
  });
