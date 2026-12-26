import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

// 遵循 docs/ai/GUARDRAILS.md §2.9 检查脚本日期锚定 Gate
const ANCHOR_DATE = '2026-12-25';
const ANCHOR_WEEKDAY = '星期五';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const PORT = 5188;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUT_DIR = path.join(REPO_ROOT, 'artifacts', 'visual-qa', 'summary-export-v2');
const PNG_DIR = path.join(OUT_DIR, 'html2canvas');

const SCENARIOS = [
  { name: 'daily-light-emerald', kind: 'daily-summary-export', testId: 'daily-summary-export', mode: 'light', theme: 'emerald', rangeNote: '锚定单日 2026-05-10（视觉夹具）' },
  { name: 'daily-dark-emerald', kind: 'daily-summary-export', testId: 'daily-summary-export', mode: 'dark', theme: 'emerald', rangeNote: '锚定单日 2026-05-10（视觉夹具）' },
  { name: 'daily-light-long', kind: 'daily-summary-export', testId: 'daily-summary-export', mode: 'light', theme: 'emerald', long: '1', rangeNote: '超长内容压力夹具' },
  { name: 'daily-dark-sunset', kind: 'daily-summary-export', testId: 'daily-summary-export', mode: 'dark', theme: 'sunset', rangeNote: '主题色抽检：暮光深色' },
  { name: 'weekly-light-emerald', kind: 'weekly-summary-export', testId: 'weekly-summary-export', mode: 'light', theme: 'emerald', rangeNote: '2026-12-21 ~ 2026-12-27（含锚定日 2026-12-25 所在周）' },
  { name: 'weekly-dark-emerald', kind: 'weekly-summary-export', testId: 'weekly-summary-export', mode: 'dark', theme: 'emerald', rangeNote: '2026-12-21 ~ 2026-12-27' },
  { name: 'weekly-light-sunrise', kind: 'weekly-summary-export', testId: 'weekly-summary-export', mode: 'light', theme: 'sunrise', rangeNote: '主题色抽检：朝阳浅色' },
  { name: 'monthly-light-emerald', kind: 'monthly-summary-export', testId: 'monthly-summary-export', mode: 'light', theme: 'emerald', rangeNote: '2026-12-01 ~ 2026-12-31（锚定月）' },
  { name: 'monthly-dark-emerald', kind: 'monthly-summary-export', testId: 'monthly-summary-export', mode: 'dark', theme: 'emerald', rangeNote: '2026-12-01 ~ 2026-12-31' },
  { name: 'monthly-light-soil', kind: 'monthly-summary-export', testId: 'monthly-summary-export', mode: 'light', theme: 'soil', rangeNote: '主题色抽检：沃土浅色' },
  { name: 'range-8d-light-sky', kind: 'range-summary-export', testId: 'range-summary-export', mode: 'light', theme: 'sky', span: '8', rangeNote: '2026-12-18 ~ 2026-12-25（8 天周版式）' },
  { name: 'range-20d-dark-mist', kind: 'range-summary-export', testId: 'range-summary-export', mode: 'dark', theme: 'mist', span: '20', rangeNote: '2026-12-06 ~ 2026-12-25（20 天月版式）' },
  { name: 'range-365d-light-emerald', kind: 'range-summary-export', testId: 'range-summary-export', mode: 'light', theme: 'emerald', span: '365', rangeNote: '2026-01-01 ~ 2026-12-31（全年 12 月热力版式）' },
];

function resolveChromiumExecutable() {
  const defaultPath = chromium.executablePath();
  if (fs.existsSync(defaultPath)) return defaultPath;
  const cacheDir = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const candidates = fs.readdirSync(cacheDir)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
      .map((name) => path.join(cacheDir, name, 'chrome-win64', 'chrome.exe'))
      .filter((p) => fs.existsSync(p));
    if (candidates.length > 0) return candidates[0];
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Vite preview server did not become ready at ${url}`);
}

function readPngDimensions(buffer) {
  // PNG IHDR width/height at byte offsets 16 and 20 (big-endian uint32)
  if (buffer.length < 24 || buffer.toString('ascii', 1, 4) !== 'PNG') {
    return { width: 0, height: 0 };
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function startViteServer() {
  const env = { ...process.env, LM_RENDERER_ONLY: '1' };
  const child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    },
  );
  let logs = '';
  child.stdout?.on('data', (d) => { logs += d.toString(); });
  child.stderr?.on('data', (d) => { logs += d.toString(); });
  return { child, getLogs: () => logs };
}

function stopViteServer(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/f', '/t'], { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // ignore cleanup error
  }
}

async function runScenario(browser, scenario) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 1400 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  const params = new URLSearchParams({
    lmVisualPreview: scenario.kind,
    mode: scenario.mode,
    theme: scenario.theme,
  });
  if (scenario.long) params.set('long', scenario.long);
  if (scenario.span) params.set('span', scenario.span);

  const url = `${BASE_URL}/?${params.toString()}`;
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector(`[data-testid="${scenario.testId}"]`, { timeout: 25000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
    const imgs = Array.from(document.querySelectorAll('.lm-export-poster img'));
    await Promise.all(imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
        setTimeout(resolve, 6000);
      });
    }));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });

  const domMeta = await page.evaluate((testId) => {
    const poster = document.querySelector(`[data-testid="${testId}"]`);
    const imgs = Array.from(poster?.querySelectorAll('img') || []);
    const brokenImages = imgs
      .filter((img) => !img.complete || img.naturalWidth === 0)
      .map((img) => img.getAttribute('src') || '');
    const loadedFonts = Array.from(document.fonts)
      .filter((f) => f.status === 'loaded')
      .map((f) => f.family);
    const rect = poster?.getBoundingClientRect();
    return {
      width: Math.ceil(rect?.width || 0),
      height: Math.ceil(poster?.scrollHeight || rect?.height || 0),
      theme: poster?.getAttribute('data-theme'),
      colorMode: poster?.getAttribute('data-color-mode'),
      dailyLayout: poster?.getAttribute('data-daily-layout'),
      rangeLayout: poster?.getAttribute('data-range-layout'),
      imgCount: imgs.length,
      brokenImages,
      loadedFonts: Array.from(new Set(loadedFonts)),
    };
  }, scenario.testId);

  const captureResult = await page.evaluate(async () => {
    if (typeof window.__lmCaptureExportPreviewPng !== 'function') {
      throw new Error('__lmCaptureExportPreviewPng is missing');
    }
    return window.__lmCaptureExportPreviewPng();
  });

  const base64 = captureResult.dataUrl.replace(/^data:image\/png;base64,/, '');
  const pngBuffer = Buffer.from(base64, 'base64');
  const pngPath = path.join(PNG_DIR, `${scenario.name}.png`);
  fs.writeFileSync(pngPath, pngBuffer);
  const pngDims = readPngDimensions(pngBuffer);

  await context.close();

  const colorErrors = [...consoleErrors, ...pageErrors].filter((msg) => /color\(|color-mix|tainted|SecurityError/i.test(msg));
  return {
    name: scenario.name,
    kind: scenario.kind,
    mode: scenario.mode,
    theme: scenario.theme,
    rangeNote: scenario.rangeNote,
    pngPath,
    bytes: pngBuffer.length,
    pngWidth: pngDims.width,
    pngHeight: pngDims.height,
    domMeta,
    consoleErrors,
    pageErrors,
    colorErrors,
    ok:
      domMeta.width === 1080
      && domMeta.brokenImages.length === 0
      && pngDims.width > 0
      && pngDims.height > 0
      && consoleErrors.length === 0
      && pageErrors.length === 0
      && colorErrors.length === 0,
  };
}

async function main() {
  fs.mkdirSync(PNG_DIR, { recursive: true });
  const { child, getLogs } = startViteServer();
  let browser;
  try {
    await waitForServer(BASE_URL);
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({ headless: true, executablePath });

    const results = [];
    for (const scenario of SCENARIOS) {
      const res = await runScenario(browser, scenario);
      results.push(res);
      console.log(
        `[${res.ok ? 'PASS' : 'FAIL'}] ${res.name} dom=${res.domMeta.width}x${res.domMeta.height} png=${res.pngWidth}x${res.pngHeight} imgs=${res.domMeta.imgCount} broken=${res.domMeta.brokenImages.length} errs=${res.consoleErrors.length + res.pageErrors.length}`,
      );
    }

    const report = {
      anchorDate: ANCHOR_DATE,
      anchorWeekday: ANCHOR_WEEKDAY,
      rangeRationale: '锚定 2026-12-25（星期五），覆盖当日/所在周（2026-12-21~2026-12-27）/所在月（2026-12-01~2026-12-31）/自定义 8 天、20 天与全年 365 天版式。',
      passedCount: results.filter((r) => r.ok).length,
      totalCount: results.length,
      results,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');

    const failed = results.filter((r) => !r.ok);
    if (failed.length > 0) {
      console.error(`Failed scenarios: ${failed.map((f) => f.name).join(', ')}`);
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('QA script failed:', err, '\nVite logs:\n', getLogs().slice(-2000));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    stopViteServer(child);
  }
}

main();
