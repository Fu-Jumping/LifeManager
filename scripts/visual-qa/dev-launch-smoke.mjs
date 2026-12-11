// 开发模式启动冒烟（流程最后一步：用隔离环境做一次真实的 npm run dev 启动验证）。
// 行为：
//   1. 自动找两个空闲端口（显式避开 5173 上用户自己的开发实例）：一个给 vite dev server，
//      一个给 Electron 的 --remote-debugging-port（CDP）。
//   2. 在仓库根目录启动：node <npm-cli.js> run dev -- --port <空闲端口> --strictPort，
//      环境变量 LM_USER_DATA_DIR / LM_JOURNAL_ROOT 指向 artifacts/visual-qa/decarding-batch-c/dev-launch/
//      下的独立临时目录（不写 %APPDATA%\lifemanager），LM_ELECTRON_EXTRA_ARGS 注入 CDP 端口
//      （消费点见 build/viteElectronDev.ts startElectronDevApp）。
//   3. chromium.connectOverCDP 连上 Electron 窗口，断言：应用外壳出现、默认缩放 1.1、
//      依次打开专注/健康/项目/统计四页（sidebar-nav-3/8/12/4）且无控制台错误，各截一张图。
//   4. 写 artifacts/visual-qa/decarding-batch-c/dev-launch/evidence.json
//      （ok、port、screenshots、consoleErrors、logPath、note）。
//   5. 无论成败，finally 里用 taskkill /PID <pid> /T /F 结束自己启动的整棵进程树；
//      只杀本脚本 spawn 出来的根进程，绝不碰 5173 端口上的用户实例。
// 退出码：全部通过 0；冒烟失败 1；自身异常 2。
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, mkdirSync, rmSync, createWriteStream, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
// 可选：LM_DEV_LAUNCH_OUT_DIR 覆盖输出目录（缺省保持原路径）。
// 用途：本机安全删除垫片对单次批量删除有上限，历史 userdata 累积后清空旧目录会被拦下，
// 此时可指定一个干净目录做同一套断言，避免为了清目录去动历史证据。
const outDir = process.env.LM_DEV_LAUNCH_OUT_DIR
  ? path.resolve(process.env.LM_DEV_LAUNCH_OUT_DIR)
  : path.resolve('artifacts', 'visual-qa', 'decarding-batch-c', 'dev-launch');
const userDataDir = path.join(outDir, 'userdata');
const journalRoot = path.join(outDir, 'journals');
const logPath = path.join(outDir, 'dev-launch.log');
const evidencePath = path.join(outDir, 'evidence.json');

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
const PORT_SCAN_START = 5200; // 从 5200 起向上扫描，天然避开 5173；再显式排除一次兜底
const PORTS_TO_EXCLUDE = [5173];
const GLOBAL_DEADLINE_MS = 420_000; // 整个冒烟的硬上限，超时杀进程树按失败收尾

const evidence = {
  ok: false,
  port: null,
  screenshots: [],
  consoleErrors: [],
  logPath,
  note: '',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isPortFree = (port) => new Promise((resolve) => {
  const server = net.createServer();
  server.once('error', () => resolve(false));
  server.once('listening', () => server.close(() => resolve(true)));
  server.listen(port, '127.0.0.1');
});

async function findFreePort({ start, exclude = [] }) {
  for (let port = start; port < start + 200; port += 1) {
    if (exclude.includes(port)) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error(`在 ${start}..${start + 199} 范围内没有找到空闲端口（排除 ${exclude.join(',')}）`);
}

const killProcessTree = (pid) => {
  if (!pid || !Number.isFinite(pid)) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-pid, 'SIGKILL'); // detached 模式下的进程组
    } catch {
      // 进程可能已退出，忽略
    }
  }
};

const waitForCdp = async (cdpPort, deadlineAt) => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (Date.now() > deadlineAt) throw new Error('等待 CDP 端口超时（dev 启动过慢或失败，详见 logPath）');
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    } catch {
      await sleep(2000);
    }
  }
  throw new Error('CDP 重试次数用尽');
};

let exitCode = 2;
let child = null;
let browser = null;
const deadlineAt = Date.now() + GLOBAL_DEADLINE_MS;

try {
  if (!NPM_CLI_PATH || !existsSync(NPM_CLI_PATH)) {
    throw new Error(`未找到 npm-cli.js（当前 Node：${NODE_BIN}，请通过 npm 运行或确认 Node 目录附带 npm-cli.js）`);
  }
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(userDataDir, { recursive: true });
  mkdirSync(journalRoot, { recursive: true });

  const vitePort = await findFreePort({ start: PORT_SCAN_START, exclude: PORTS_TO_EXCLUDE });
  const cdpPort = await findFreePort({ start: vitePort + 1, exclude: [...PORTS_TO_EXCLUDE, vitePort] });
  evidence.port = vitePort;

  const logStream = createWriteStream(logPath, { encoding: 'utf8' });
  const appUrl = `http://127.0.0.1:${vitePort}`;

  // 可选：LM_VITE_EXTRA_ARGS 追加给 `vite` 的参数（空格分隔），缺省则不改变既有行为。
  // 用途：本工作树 node_modules 为符号链接，依赖预构建缓存与主仓库共用，需要把 cacheDir
  // 挪到工作树本地（配合 scripts/visual-qa/vite.dev-smoke.config.ts），避免删除共享缓存。
  const extraArgs = (process.env.LM_VITE_EXTRA_ARGS ?? '').split(' ').filter(Boolean);

  child = spawn(
    NODE_BIN,
    [NPM_CLI_PATH, 'run', 'dev', '--', '--port', String(vitePort), '--strictPort', ...extraArgs],
    {
      cwd: repoRoot,
      detached: true, // Windows 上便于 taskkill /T 整树结束；非 Windows 形成独立进程组
      env: {
        ...process.env,
        LM_USER_DATA_DIR: userDataDir,
        LM_JOURNAL_ROOT: journalRoot,
        LM_ELECTRON_EXTRA_ARGS: `--remote-debugging-port=${cdpPort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const appendLog = (line) => {
    logStream.write(`[${new Date().toISOString()}] ${line}\n`);
  };
  child.stdout.on('data', (chunk) => logStream.write(chunk));
  child.stderr.on('data', (chunk) => logStream.write(chunk));
  child.on('exit', (code) => appendLog(`npm run dev 进程退出，code=${code}`));
  appendLog(`spawn: ${NODE_BIN} ${NPM_CLI_PATH} run dev -- --port ${vitePort} --strictPort`);
  appendLog(`env: LM_USER_DATA_DIR=${userDataDir} LM_JOURNAL_ROOT=${journalRoot} LM_ELECTRON_EXTRA_ARGS=--remote-debugging-port=${cdpPort}`);

  // 全局看门狗：到点强杀自己启动的进程树，让挂起的连接/等待失败，进入失败收尾
  const watchdog = setTimeout(() => {
    appendLog(`全局超时（${Math.round(GLOBAL_DEADLINE_MS / 1000)}s），强制结束进程树`);
    evidence.note = `全局超时（${Math.round(GLOBAL_DEADLINE_MS / 1000)}s）：dev 启动或页面检查未在时限内完成`;
    killProcessTree(child?.pid);
  }, GLOBAL_DEADLINE_MS);
  watchdog.unref();

  browser = await waitForCdp(cdpPort, deadlineAt);
  // 开发窗口加载的是 VITE_DEV_SERVER_URL，而 vite-plugin-electron 会把回环地址统一改写成
  // 字面量 localhost（127.0.0.1 也不例外），所以页面 URL 是 http://localhost:<port>/。
  // 开发模式主进程还会自动打开 DevTools 窗口，页面枚举顺序不稳定：
  // 绝不能回退到 pages[0]（可能是 DevTools 页面，上面永远没有 lm-app-shell）。
  // 这里按两种本机地址前缀精确匹配渲染进程页面，匹配不到就轮询等待直到超时并报出实际页面清单。
  const appUrlPrefixes = [appUrl, `http://localhost:${vitePort}`];
  const findRendererPage = () => browser.contexts()
    .flatMap((context) => context.pages())
    .find((candidate) => appUrlPrefixes.some((prefix) => candidate.url().startsWith(prefix))) ?? null;
  let page = findRendererPage();
  const rendererPageDeadline = Date.now() + 30_000;
  while (!page) {
    if (Date.now() > deadlineAt) throw new Error('全局时限内未等到渲染进程页面');
    if (Date.now() > rendererPageDeadline) {
      const seen = browser.contexts().flatMap((context) => context.pages()).map((candidate) => candidate.url());
      throw new Error(`30s 内未找到渲染进程页面（按 ${appUrlPrefixes.join(' 或 ')} 前缀匹配）。实际页面: ${seen.join(' | ') || '（无）'}`);
    }
    await sleep(200);
    page = findRendererPage();
  }

  page.on('console', (message) => {
    if (message.type() === 'error') evidence.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => evidence.consoleErrors.push(`pageerror: ${String(error)}`));

  // 断言 1：应用外壳出现（L 型外壳 + 每日总结首页）
  await page.getByTestId('lm-app-shell').waitFor({ state: 'visible', timeout: 90_000 });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 90_000 });

  // 断言 2：默认缩放 110%
  const zoom = await page.evaluate(() => window.electronAPI.getZoomFactor?.() ?? null);
  const zoomOk = zoom === 1.1;
  if (!zoomOk) throw new Error(`默认缩放不是 1.1（实际 ${zoom}）`);

  // 断言 3：依次打开四个页面，无控制台错误，各截一张图
  const pageTargets = [
    { nav: 'sidebar-nav-3', scene: 'focus-paper-scene', label: 'focus' },
    { nav: 'sidebar-nav-8', scene: 'health-record-figma-scene', label: 'health' },
    { nav: 'sidebar-nav-12', scene: 'project-companion-page', label: 'project' },
    { nav: 'sidebar-nav-4', scene: 'statistics-figma-scene', label: 'statistics' },
  ];
  const failures = [];
  for (const target of pageTargets) {
    await page.getByTestId(target.nav).click({ timeout: 30_000 });
    await page.getByTestId(target.scene).waitFor({ state: 'visible', timeout: 60_000 });
    await page.waitForTimeout(500);
    const screenshotPath = path.join(outDir, `dev-launch-${target.label}.png`);
    await page.screenshot({ path: screenshotPath, animations: 'disabled' });
    evidence.screenshots.push(screenshotPath);
    if (evidence.consoleErrors.length > 0) {
      failures.push(`${target.label} 页打开后出现控制台错误（共 ${evidence.consoleErrors.length} 条）`);
      break;
    }
  }

  if (failures.length > 0) {
    evidence.note = `失败：${failures.join('；')}`;
    exitCode = 1;
  } else {
    evidence.note = `dev 冒烟通过：vite 端口 ${vitePort}、CDP ${cdpPort}，外壳与四页（focus/health/project/statistics）全部打开，缩放 1.1，无控制台错误`;
    evidence.ok = true;
    exitCode = 0;
  }
} catch (error) {
  evidence.note = `异常：${String(error?.message ?? error).slice(0, 300)}`;
  exitCode = 1;
} finally {
  if (browser) {
    await browser.close().catch(() => undefined);
  }
  if (child && child.pid) {
    killProcessTree(child.pid);
    await sleep(1200); // 给 taskkill /T 一点时间，避免端口释放竞态
  }
  evidence.logPath = logPath;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(`[dev-launch-smoke] ok=${evidence.ok} port=${evidence.port} screenshots=${evidence.screenshots.length} consoleErrors=${evidence.consoleErrors.length}`);
  console.log(`[dev-launch-smoke] note: ${evidence.note}`);
  console.log(`[dev-launch-smoke] evidence: ${evidencePath}`);
  process.exitCode = exitCode;
}
