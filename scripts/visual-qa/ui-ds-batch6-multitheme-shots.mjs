// 第 6 批收口：真实 Electron 窗口多外观 / 多主题总巡检截图。
// 覆盖：浅色翠绿、深色暖炭（沃土）、浅色琥珀、浅色苍青、深色丹枫；
// 页面：首页、周历、任务管理、专注时钟、健康记录、AI 助手。
// 输出：artifacts/quality-gate/ui-ds-batch6/screenshots/<场景>-<页面>.png
// 报告：artifacts/quality-gate/ui-ds-batch6/multitheme-report.json
// 安全：只使用仓库 artifacts 下的隔离 userData / journals，不碰真实 %APPDATA%\lifemanager；
//      端口从 5200 起扫描，显式排除 5173；结束时只结束本脚本启动的进程树。
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, mkdirSync, createWriteStream, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const runtimeDir = path.join(repoRoot, 'artifacts', 'visual-qa', 'ui-ds-batch6-runtime', stamp);
const userDataDir = path.join(runtimeDir, 'userdata');
const journalRoot = path.join(runtimeDir, 'journals');
const shotsDir = path.join(repoRoot, 'artifacts', 'quality-gate', 'ui-ds-batch6', 'screenshots');
const reportPath = path.join(repoRoot, 'artifacts', 'quality-gate', 'ui-ds-batch6', 'multitheme-report.json');
const logPath = path.join(runtimeDir, 'dev.log');

const NODE_BIN = process.execPath;
const resolveNpmCliPath = () => {
  if (process.env.npm_execpath?.endsWith('npm-cli.js') && existsSync(process.env.npm_execpath)) {
    return process.env.npm_execpath;
  }
  const execDir = path.dirname(NODE_BIN);
  const candidates = [
    path.join(execDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(execDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
};
const NPM_CLI_PATH = resolveNpmCliPath();
const PORT_SCAN_START = 5200;
const PORTS_TO_EXCLUDE = [5173];
const GLOBAL_DEADLINE_MS = 420_000;

const scenarios = [
  { id: 'light-emerald', label: '浅色翠绿', colorMode: 'light', theme: 'emerald' },
  { id: 'dark-soil', label: '深色暖炭（沃土）', colorMode: 'dark', theme: 'soil' },
  { id: 'light-sunrise', label: '浅色琥珀', colorMode: 'light', theme: 'sunrise' },
  { id: 'light-mist', label: '浅色苍青', colorMode: 'light', theme: 'mist' },
  { id: 'dark-sunset', label: '深色丹枫', colorMode: 'dark', theme: 'sunset' },
];

const pages = [
  { id: 'home', nav: '1', selector: '[data-testid="home-summary-page"]' },
  { id: 'calendar', nav: '7', selector: '[data-testid="calendar-paper-scene"]' },
  { id: 'task-manager', nav: '2', selector: '[data-testid="task-manager-figma-scene"]' },
  { id: 'focus', nav: '3', selector: '[data-testid="focus-paper-scene"]' },
  { id: 'health', nav: '8', selector: '[data-testid="health-record-figma-scene"]' },
  { id: 'ai', nav: '11', selector: '[data-testid="ai-chat-topbar"]' },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const report = {
  startedAt: new Date().toISOString(),
  runtimeDir,
  shotsDir,
  scenarios: [],
  consoleErrors: [],
  pageErrors: [],
  failures: [],
  ok: false,
};

const isPortFree = (port) => new Promise((resolve) => {
  const server = net.createServer();
  server.once('error', () => resolve(false));
  server.once('listening', () => server.close(() => resolve(true)));
  server.listen(port, '127.0.0.1');
});

const findFreePort = async ({ start, exclude = [] }) => {
  for (let port = start; port < start + 200; port += 1) {
    if (exclude.includes(port)) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error(`在 ${start}..${start + 199} 范围内没有找到空闲端口`);
};

const killProcessTree = (pid) => {
  if (!pid || !Number.isFinite(pid)) return;
  spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
};

const waitForRendererPage = async (browser, prefixes, deadlineAt) => {
  while (Date.now() < deadlineAt) {
    const page = browser.contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => prefixes.some((prefix) => candidate.url().startsWith(prefix)));
    if (page) return page;
    await sleep(250);
  }
  const seen = browser.contexts().flatMap((context) => context.pages()).map((candidate) => candidate.url());
  throw new Error(`30s 内未找到渲染进程页面。实际页面: ${seen.join(' | ') || '（无）'}`);
};

let child = null;
let browser = null;

const writeReport = () => {
  report.finishedAt = new Date().toISOString();
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
};

const setAppearance = async (page, scenario) => {
  await page.evaluate(async ({ colorMode, theme }) => {
    const api = window.electronAPI;
    if (!api?.dbRead || !api?.dbUpdate) throw new Error('electronAPI dbRead/dbUpdate 不可用');
    const db = await api.dbRead();
    const settings = db.settings || {};
    settings.interface = {
      ...(settings.interface || {}),
      colorModePref: colorMode,
      themeAccent: theme,
      themeTimeAuto: false,
    };
    await api.dbUpdate('settings', settings);
  }, { colorMode: scenario.colorMode, theme: scenario.theme });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('lm-app-shell').waitFor({ state: 'visible', timeout: 90_000 });
  await page.waitForTimeout(500);
  const applied = await page.evaluate(() => ({
    colorMode: document.documentElement.getAttribute('data-color-mode'),
    theme: document.documentElement.getAttribute('data-theme'),
  }));
  if (applied.colorMode !== scenario.colorMode || applied.theme !== scenario.theme) {
    throw new Error(`外观未生效：期望 ${scenario.colorMode}/${scenario.theme}，实际 ${applied.colorMode}/${applied.theme}`);
  }
};

const capturePage = async (page, scenario, pageDef) => {
  await page.getByTestId(`sidebar-nav-${pageDef.nav}`).click();
  await page.locator(pageDef.selector).first().waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(900);
  const metrics = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="lm-app-shell"]');
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      documentScrollWidth: document.documentElement.scrollWidth,
      shellScrollWidth: root?.scrollWidth ?? null,
      replacementCharCount: (document.body.innerText.match(/\uFFFD/g) || []).length,
      colorMode: document.documentElement.getAttribute('data-color-mode'),
      theme: document.documentElement.getAttribute('data-theme'),
    };
  });
  if (metrics.documentScrollWidth > metrics.innerWidth + 1) {
    report.failures.push(`${scenario.id}/${pageDef.id} 出现横向溢出：${metrics.documentScrollWidth} > ${metrics.innerWidth}`);
  }
  if (metrics.replacementCharCount > 0) {
    report.failures.push(`${scenario.id}/${pageDef.id} 出现 ${metrics.replacementCharCount} 个乱码替换字符`);
  }
  const shotPath = path.join(shotsDir, `${scenario.id}-${pageDef.id}.png`);
  await page.screenshot({ path: shotPath });
  return { page: pageDef.id, shotPath, metrics };
};

try {
  if (!NPM_CLI_PATH || !existsSync(NPM_CLI_PATH)) {
    throw new Error(`未找到 npm-cli.js（当前 Node：${NODE_BIN}，请通过 npm 运行或确认 Node 目录附带 npm-cli.js）`);
  }
  mkdirSync(userDataDir, { recursive: true });
  mkdirSync(journalRoot, { recursive: true });
  mkdirSync(shotsDir, { recursive: true });

  const vitePort = await findFreePort({ start: PORT_SCAN_START, exclude: PORTS_TO_EXCLUDE });
  const cdpPort = await findFreePort({ start: vitePort + 1, exclude: [...PORTS_TO_EXCLUDE, vitePort] });
  report.vitePort = vitePort;
  report.cdpPort = cdpPort;

  const logStream = createWriteStream(logPath, { encoding: 'utf8' });
  const appUrl = `http://127.0.0.1:${vitePort}`;
  child = spawn(
    NODE_BIN,
    [NPM_CLI_PATH, 'run', 'dev', '--', '--port', String(vitePort), '--strictPort'],
    {
      cwd: repoRoot,
      detached: true,
      env: {
        ...process.env,
        LM_USER_DATA_DIR: userDataDir,
        LM_JOURNAL_ROOT: journalRoot,
        LM_ELECTRON_EXTRA_ARGS: `--remote-debugging-port=${cdpPort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout.on('data', (chunk) => logStream.write(chunk));
  child.stderr.on('data', (chunk) => logStream.write(chunk));

  const deadlineAt = Date.now() + GLOBAL_DEADLINE_MS;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (Date.now() > deadlineAt) throw new Error('等待 CDP 端口超时');
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
      break;
    } catch {
      await sleep(2000);
    }
  }
  if (!browser) throw new Error('CDP 连接失败');

  const page = await waitForRendererPage(browser, [appUrl, `http://localhost:${vitePort}`], deadlineAt);
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('lm-app-shell').waitFor({ state: 'visible', timeout: 90_000 });

  for (const scenario of scenarios) {
    await setAppearance(page, scenario);
    const scenarioReport = { id: scenario.id, label: scenario.label, colorMode: scenario.colorMode, theme: scenario.theme, pages: [] };
    for (const pageDef of pages) {
      scenarioReport.pages.push(await capturePage(page, scenario, pageDef));
    }
    report.scenarios.push(scenarioReport);
    console.log(`[multitheme] ${scenario.id} done`);
  }

  report.ok = report.failures.length === 0
    && report.consoleErrors.length === 0
    && report.pageErrors.length === 0;
  writeReport();
  console.log(`[multitheme] ok=${report.ok} scenarios=${report.scenarios.length} shots=${report.scenarios.length * pages.length} failures=${report.failures.length}`);
  process.exitCode = report.ok ? 0 : 1;
} catch (error) {
  report.error = String(error?.stack ?? error);
  writeReport();
  console.error('[multitheme] failed:', error);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch { /* ignore close failure */ }
  killProcessTree(child?.pid);
  await sleep(1500);
}
