import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/home-v1');
await mkdir(outDir, { recursive: true });
const report = { steps: [] };
const step = (name, data = {}) => { report.steps.push({ name, ...data }); console.log('[step]', name, JSON.stringify(data)); };

const browser = await chromium.connectOverCDP('http://127.0.0.1:9334');
const context = browser.contexts()[0];
const pages = context.pages();
const page = pages.find((p) => p.url().startsWith('http://localhost:5173')) ?? pages.find((p) => p.url().startsWith('http'));
await page.waitForSelector('[data-testid="home-summary-page"]', { timeout: 60000 });
await page.evaluate(() => localStorage.setItem('sidebarCollapsed', 'false'));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="home-summary-page"]', { timeout: 60000 });
await page.waitForTimeout(1200);

if (await page.getByTitle('向下还原').count()) {
  await page.getByTitle('向下还原').click();
  await page.waitForTimeout(1200);
}
step('normalized-window', { maximizeButton: await page.getByTitle('最大化').count() });

await page.setViewportSize({ width: 1220, height: 800 });
await page.waitForTimeout(2600);
await page.screenshot({ path: path.join(outDir, 'electron-1220x800.png') });
step('shot-1220');

await page.setViewportSize({ width: 1180, height: 860 });
await page.waitForTimeout(2000);
await page.screenshot({ path: path.join(outDir, 'electron-1180x860.png') });
step('shot-1180');

await page.setViewportSize({ width: 1920, height: 1080 });
await page.waitForTimeout(2000);
await page.screenshot({ path: path.join(outDir, 'electron-1920x1080.png') });
step('shot-1920');

await page.setViewportSize({ width: 1220, height: 800 });
await page.waitForTimeout(1600);

const cardText = await page.locator('.lm-home-journal__editor').innerText();
await page.getByTestId('home-journal-expand').click();
const modal = page.locator('[data-testid="home-journal-modal"]');
await modal.waitFor({ state: 'visible', timeout: 30000 });
await page.waitForFunction(() => {
  const modal = document.querySelector('[data-testid="home-journal-modal"]');
  return Boolean(modal && modal.innerText.includes('种一棵树最好的时间'));
}, undefined, { timeout: 10000 }).catch(() => undefined);
const modalText = await modal.innerText();
step('modal-shared-content', {
  cardHasText: cardText.includes('种一棵树最好的时间'),
  modalHasText: modalText.includes('种一棵树最好的时间'),
});
await page.screenshot({ path: path.join(outDir, 'electron-journal-modal.png') });
await page.getByTestId('home-journal-cancel').click();
await modal.waitFor({ state: 'hidden', timeout: 30000 });

await page.getByTestId('sidebar-nav-7').click();
await page.waitForSelector('[data-testid="calendar-paper-scene"]', { timeout: 30000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: path.join(outDir, 'electron-calendar-frame.png') });
await page.getByTestId('sidebar-nav-1').click();
await page.waitForSelector('[data-testid="home-summary-page"]', { timeout: 30000 });
await page.waitForTimeout(800);
step('frame-consistency', {});

await page.getByTitle('关闭').click().catch(() => undefined);
await new Promise((resolve) => setTimeout(resolve, 2500));
let electronProcesses = '';
try {
  electronProcesses = execFileSync('tasklist', { encoding: 'utf8' });
} catch {
  electronProcesses = '';
}
const stillRunning = /electron\.exe/i.test(electronProcesses);
step('close-button-process-check', { stillRunning });
report.finishedAt = new Date().toISOString();
await writeFile(path.join(outDir, 'electron-visual-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
try { await browser.close(); } catch {}
