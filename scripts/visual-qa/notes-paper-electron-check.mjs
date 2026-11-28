import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const cdpPort = process.env.LM_NOTES_CDP_PORT ?? '9345';
const outDir = path.resolve('artifacts/visual-qa/notes-paper/electron');
await mkdir(outDir, { recursive: true });

const report = {
  startedAt: new Date().toISOString(),
  cdpPort,
  steps: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
};
const step = (name, data = {}) => {
  report.steps.push({ name, at: new Date().toISOString(), ...data });
  console.log('[notes-electron] step:', name, JSON.stringify(data));
};

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
const context = browser.contexts()[0];
const page = context.pages().find((candidate) => candidate.url().startsWith('http'))
  ?? context.pages()[0];
if (!page) throw new Error('LifeManager renderer page not found');

page.on('console', (message) => {
  if (message.type() === 'error') report.consoleErrors.push(message.text());
});
page.on('pageerror', (error) => report.pageErrors.push(String(error)));
page.on('requestfailed', (request) => {
  report.failedRequests.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? 'unknown'}`);
});

const inspect = () => page.evaluate(() => {
  const root = document.querySelector('[data-testid="notes-figma-scene"]');
  const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
  return {
    paperScene: root?.getAttribute('data-paper-scene') ?? null,
    backgroundSource: root?.getAttribute('data-background-source') ?? null,
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    sharedGreenhouseBackground: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
    sceneBackground: root ? getComputedStyle(root).backgroundColor : null,
    viewportScenic: viewport?.classList.contains('lm-page-viewport--scenic') ?? false,
    viewportSharedGreenhouse: viewport?.classList.contains('lm-page-viewport--shared-greenhouse') ?? false,
    greenhouseImages: [...document.querySelectorAll('img')]
      .map((image) => image.getAttribute('src') || '')
      .filter((src) => /figma-greenhouse|\.figma\//i.test(src)),
    documentScrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    text: (document.body.textContent ?? '').slice(0, 400),
  };
});

try {
  await page.setViewportSize({ width: 1220, height: 800 });
  await page.waitForSelector('[data-testid="home-summary-page"]', { timeout: 60_000 });
  step('home-loaded', await page.evaluate(() => ({
    title: document.title,
    theme: document.documentElement.getAttribute('data-theme'),
  })));

  await page.getByTestId('sidebar-nav-9').click();
  await page.waitForSelector('[data-testid="notes-figma-scene"]', { timeout: 30_000 });
  await page.waitForTimeout(600);
  const notes = await inspect();
  step('notes-paper', notes);
  await page.screenshot({ path: path.join(outDir, 'notes-1220x800.png'), animations: 'disabled' });

  await page.getByRole('button', { name: '打开日记库' }).click();
  await page.waitForSelector('[data-testid="journal-library-workspace"]', { timeout: 30_000 });
  await page.waitForTimeout(600);
  const journals = await inspect();
  step('journals-paper', journals);
  await page.screenshot({ path: path.join(outDir, 'journals-1220x800.png'), animations: 'disabled' });

  const failures = [
    notes.paperScene === 'notes' ? null : 'notes data-paper-scene',
    journals.paperScene === 'journals' ? null : 'journals data-paper-scene',
    notes.sharedGreenhouseBackground === 0 ? null : 'notes shared greenhouse background',
    journals.sharedGreenhouseBackground === 0 ? null : 'journals shared greenhouse background',
    notes.sceneBackground === 'rgb(251, 249, 246)' ? null : 'notes warm-white background',
    journals.sceneBackground === 'rgb(251, 249, 246)' ? null : 'journals warm-white background',
    notes.viewportScenic && !notes.viewportSharedGreenhouse ? null : 'notes scenic but not shared greenhouse',
    journals.viewportScenic && !journals.viewportSharedGreenhouse ? null : 'journals scenic but not shared greenhouse',
    notes.greenhouseImages.length === 0 && journals.greenhouseImages.length === 0 ? null : 'greenhouse runtime images',
    notes.documentScrollWidth <= notes.innerWidth && journals.documentScrollWidth <= journals.innerWidth
      ? null : 'horizontal overflow',
    report.consoleErrors.length === 0 ? null : 'console errors',
    report.pageErrors.length === 0 ? null : 'page errors',
    report.failedRequests.length === 0 ? null : 'failed requests',
  ].filter(Boolean);
  report.failures = failures;
  step('result', { failures, passed: failures.length === 0 });
} catch (error) {
  report.failures = [error instanceof Error ? error.message : String(error)];
  console.error('[notes-electron] failed:', error);
} finally {
  await browser.close();
  report.finishedAt = new Date().toISOString();
  await writeFile(path.join(outDir, 'electron-check.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`[notes-electron] report: ${path.join(outDir, 'electron-check.json')}`);
}

if (report.failures?.length) process.exitCode = 1;
