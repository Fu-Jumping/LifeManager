import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * 专注背景「纸面光影」预设视觉验收：
 * 前置：以 LM_USER_DATA_DIR / LM_JOURNAL_ROOT 隔离目录启动 npm run dev，
 * 并通过 LM_ELECTRON_EXTRA_ARGS=--remote-debugging-port=<port> 暴露 CDP。
 * 用法：node scripts/visual-qa/focus-paper-background-panel-qa.mjs
 * 可用环境变量：LM_FOCUS_BG_CDP_PORT（默认 9347）、LM_FOCUS_BG_OUT_DIR
 *   （默认 artifacts/visual-qa/greenhouse-removal）。
 */
const outDir = path.resolve(process.env.LM_FOCUS_BG_OUT_DIR ?? 'artifacts/visual-qa/greenhouse-removal'); // 历史输出目录名，保留避免破坏既有证据归档
const cdpPort = process.env.LM_FOCUS_BG_CDP_PORT ?? '9347';
const report = {
  startedAt: new Date().toISOString(),
  cdpPort,
  checks: [],
  screenshots: [],
  consoleErrors: [],
  pageErrors: [],
};
await mkdir(outDir, { recursive: true });

const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[focus-bg-panel-qa] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};

let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  const contexts = browser.contexts();
  const page = contexts.flatMap((context) => context.pages())
    .find((candidate) => !candidate.url().includes('focusFloating=1')
      && !candidate.url().startsWith('devtools://'));
  if (!page) throw new Error('No main Electron window found over CDP');
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(error.message));

  await page.setViewportSize({ width: 1220, height: 800 });
  await page.getByTestId('sidebar-nav-3').click({ timeout: 60_000 });
  await page.getByTestId('focus-main-card').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(400);

  // 1. 打开背景图设置面板，等待预设缩略图渲染
  await page.getByTitle('背景图设置').click();
  const paperThumb = page.getByRole('img', { name: '纸面光影' });
  await paperThumb.waitFor({ state: 'visible', timeout: 15_000 });

  const thumbSrc = await paperThumb.getAttribute('src');
  check('预设名为纸面光影且缩略图指向 focus-paper-background.webp', Boolean(thumbSrc?.includes('focus-paper-background.webp')), { thumbSrc });
  // 负向守卫：确认已删除的「沙漏背景 / 植物温室」旧预设不再出现。
  check('无旧沙漏背景/植物温室预设残留', await page.getByRole('img', { name: '沙漏背景' }).count() === 0
    && await page.getByRole('img', { name: '植物温室' }).count() === 0, {
    hourglass: await page.getByRole('img', { name: '沙漏背景' }).count(),
    greenhouse: await page.getByRole('img', { name: '植物温室' }).count(),
  });

  const panelRoot = page.getByTestId('focus-settings-popover');
  const panelShot = path.join(outDir, 'focus-background-panel.png');
  await (panelRoot.count() > 0 ? panelRoot : page.locator('body')).screenshot({ path: panelShot, animations: 'disabled' });
  report.screenshots.push(panelShot);

  // 2. 缩略图特写
  const thumbShot = path.join(outDir, 'focus-background-thumbnail.png');
  await paperThumb.screenshot({ path: thumbShot, animations: 'disabled' });
  report.screenshots.push(thumbShot);

  // 3. 选中预设：普通态主卡应用背景
  await paperThumb.click();
  await page.waitForFunction(() => {
    const card = document.querySelector('[data-testid="focus-main-card"]');
    return Boolean(card && card.style.backgroundImage.includes('focus-paper-background.webp'));
  }, { timeout: 15_000 });

  const selectedEvidence = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="focus-main-card"]');
    return {
      backgroundImage: card?.style.backgroundImage ?? '',
      asset: card?.getAttribute('data-focus-background-asset') ?? '',
      lastBgId: JSON.parse(localStorage.getItem('focusSettings') ?? '{}').lastBgId ?? null,
    };
  });
  check('选中后普通态主卡应用纸面光影背景', selectedEvidence.backgroundImage.includes('focus-paper-background.webp')
    && selectedEvidence.asset === 'focus-paper-background.webp', selectedEvidence);
  check('选中状态持久化到本地缓存', selectedEvidence.lastBgId === 'default-focus-hourglass-background', selectedEvidence.lastBgId);

  const selectedShot = path.join(outDir, 'focus-background-selected.png');
  await page.screenshot({ path: selectedShot, animations: 'disabled' });
  report.screenshots.push(selectedShot);

  // 4. 全屏态共享同一背景（选完后进入全屏）
  await page.getByTitle('进入全屏').click();
  await page.getByTestId('focus-fullscreen-scene').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForFunction(() => {
    const scene = document.querySelector('[data-testid="focus-fullscreen-scene"]');
    return Boolean(scene && scene.style.backgroundImage.includes('focus-paper-background.webp'));
  }, { timeout: 15_000 });
  const fullscreenShot = path.join(outDir, 'focus-background-fullscreen.png');
  await page.screenshot({ path: fullscreenShot, animations: 'disabled' });
  report.screenshots.push(fullscreenShot);
  check('全屏态共享同一纸面光影背景', true, { fullscreenShot });

  check('无页面/控制台错误', report.pageErrors.length === 0 && report.consoleErrors.length === 0, {
    pageErrors: report.pageErrors,
    consoleErrors: report.consoleErrors,
  });
} catch (error) {
  report.error = error instanceof Error ? error.stack || error.message : String(error);
  check('专注背景面板验收执行', false, report.error);
} finally {
  if (browser) await browser.close();
  report.completedAt = new Date().toISOString();
  report.checkCount = report.checks.length;
  report.failedCheckCount = report.checks.filter((entry) => !entry.passed).length;
  await writeFile(path.join(outDir, 'focus-background-panel-qa.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    checkCount: report.checkCount,
    failedCheckCount: report.failedCheckCount,
    screenshots: report.screenshots,
  }, null, 2));
  if (report.failedCheckCount > 0) process.exitCode = 1;
}
