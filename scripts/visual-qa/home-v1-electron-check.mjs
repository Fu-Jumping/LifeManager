import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/home-v1');
const isolated = path.resolve('.design/home-v1-userdata');
const journalRoot = path.join(isolated, 'journals');
await mkdir(outDir, { recursive: true });

const anchorNow = new Date();
const report = {
  startedAt: anchorNow.toISOString(),
  anchorDate: `${anchorNow.getFullYear()}-${String(anchorNow.getMonth() + 1).padStart(2, '0')}-${String(anchorNow.getDate()).padStart(2, '0')}`,
  anchorWeekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][anchorNow.getDay()],
  steps: [],
  consoleErrors: [],
  pageErrors: [],
};
const step = (name, data = {}) => {
  report.steps.push({ name, at: new Date().toISOString(), ...data });
  console.log('[step]', name, JSON.stringify(data));
};

const browser = await chromium.connectOverCDP('http://127.0.0.1:9334');
const context = browser.contexts()[0];
const pages = context.pages();
const page = pages.find((candidate) => candidate.url().startsWith('http://localhost:5173'))
  ?? pages.find((candidate) => candidate.url().startsWith('http'));
if (!page) throw new Error('app page not found');
page.on('console', (message) => {
  if (message.type() === 'error') report.consoleErrors.push(message.text());
});
page.on('pageerror', (error) => report.pageErrors.push(String(error)));

const runWindowState = () => {
  const output = execFileSync('pwsh', ['-NoProfile', '-File', '.design/figma-refresh-v1/notes/window-state.ps1'], { encoding: 'utf8' });
  step('win32-window-state', { output: output.trim() });
  return output;
};

await page.waitForSelector('[data-testid="home-summary-page"]', { timeout: 60000 });
await page.evaluate(() => localStorage.setItem('sidebarCollapsed', 'false'));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="home-summary-page"]', { timeout: 60000 });
await page.waitForTimeout(1000);
step('home-loaded', {
  date: await page.locator('[data-testid="home-summary-date-button"]').innerText(),
  sidebarWidth: await page.locator('[data-testid="lm-app-sidebar"]').evaluate((el) => el.getBoundingClientRect().width),
});

const measure = () => page.evaluate(() => {
  const rect = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
  };
  return {
    inner: { width: innerWidth, height: innerHeight },
    sidebar: rect('[data-testid="lm-app-sidebar"]'),
    titlebar: rect('[data-testid="lm-shell-titlebar"]'),
    surface: rect('[data-testid="lm-content-surface"]'),
    columns: document.querySelector('[data-testid="home-summary-page"]')?.getAttribute('data-column-count'),
    stage: rect('[data-testid="home-summary-stage"]'),
    cards: [...document.querySelectorAll('.lm-home-card')].map((el) => {
      const r = el.getBoundingClientRect();
      return { testId: el.getAttribute('data-testid'), width: Math.round(r.width), height: Math.round(r.height), top: Math.round(r.top) };
    }),
    scroll: (() => {
      const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
      return viewport ? { scrollHeight: viewport.scrollHeight, clientHeight: viewport.clientHeight } : null;
    })(),
  };
});

await page.setViewportSize({ width: 1220, height: 800 });
await page.waitForTimeout(800);
step('geometry-1220x800', await measure());
await page.screenshot({ path: path.join(outDir, 'electron-1220x800.png') });

await page.setViewportSize({ width: 1180, height: 860 });
await page.waitForTimeout(800);
step('geometry-1180x860', await measure());
await page.screenshot({ path: path.join(outDir, 'electron-1180x860.png') });

await page.setViewportSize({ width: 1920, height: 1080 });
await page.waitForTimeout(800);
step('geometry-1920x1080', await measure());
await page.screenshot({ path: path.join(outDir, 'electron-1920x1080.png') });

await page.setViewportSize({ width: 1220, height: 800 });
await page.waitForTimeout(500);

// 窗口按钮：最大化 / 还原（先确保处于普通态）
if (await page.getByTitle('向下还原').count()) {
  await page.getByTitle('向下还原').click();
  await page.waitForTimeout(800);
}
await page.getByTitle('最大化').click();
await page.getByTitle('向下还原').waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined);
await page.waitForTimeout(400);
step('maximize', {
  restoreButtonVisible: await page.getByTitle('向下还原').count(),
  maxButtonVisible: await page.getByTitle('最大化').count(),
});
await page.getByTitle('向下还原').click();
await page.getByTitle('最大化').waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined);
await page.waitForTimeout(400);
step('restore', {
  maxButtonVisible: await page.getByTitle('最大化').count(),
});

// 窗口按钮：最小化 / 恢复（Win32 验证 + 恢复）
await page.getByTitle('最小化').click();
await page.waitForTimeout(900);
runWindowState();
await page.waitForTimeout(700);
step('after-restore', { homeVisible: await page.getByTestId('home-summary-page').isVisible() });

// 导航到其他页面并返回
await page.getByTestId('sidebar-nav-7').click();
await page.waitForSelector('[data-testid="calendar-paper-scene"]', { timeout: 30000 });
await page.waitForTimeout(900);
await page.screenshot({ path: path.join(outDir, 'electron-calendar-frame.png') });
step('navigate-calendar', { surface: await page.locator('[data-testid="lm-content-surface"]').evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
}) });
await page.getByTestId('sidebar-nav-1').click();
await page.waitForSelector('[data-testid="home-summary-page"]', { timeout: 30000 });
await page.waitForTimeout(900);
step('navigate-home');

// 日期切换
await page.getByTestId('home-summary-date-button').click();
await page.getByTestId('home-summary-view-yesterday').click();
await page.waitForTimeout(600);
const yesterdayDate = await page.locator('[data-testid="home-summary-date-button"]').innerText();
await page.getByTestId('home-summary-date-button').click();
await page.getByTestId('home-summary-view-today').click();
await page.waitForTimeout(600);
const todayDate = await page.locator('[data-testid="home-summary-date-button"]').innerText();
step('date-switch', { yesterdayDate, todayDate });

// 卡片内编辑
const journalCard = page.locator('[data-testid="home-journal-card"]');
await journalCard.scrollIntoViewIfNeeded();
const journalEditor = page.locator('.lm-home-journal__editor');
await journalEditor.waitFor({ state: 'visible', timeout: 30000 });
const editorBlock = journalEditor.locator('[contenteditable="true"]').last();
await editorBlock.waitFor({ state: 'visible', timeout: 30000 });
const marker = 'E2E-卡片编辑-' + Date.now();
await editorBlock.click();
await page.keyboard.press('End');
await page.keyboard.type(marker);
await page.waitForTimeout(1400);
step('journal-card-edit', { marker, containsMarker: (await journalEditor.innerText()).includes(marker) });

await page.getByTestId('home-summary-date-button').click();
await page.getByTestId('home-summary-view-yesterday').click();
await page.waitForTimeout(500);
await page.getByTestId('home-summary-date-button').click();
await page.getByTestId('home-summary-view-today').click();
await page.waitForTimeout(800);
step('journal-card-after-date-switch', { containsMarker: (await journalEditor.innerText()).includes(marker) });

// 放大弹窗：共享内容 + 保存后卡片同步
await page.getByTestId('home-journal-expand').click();
const modal = page.locator('[data-testid="home-journal-modal"]');
await modal.waitFor({ state: 'visible', timeout: 30000 });
const modalEditor = modal.locator('[contenteditable="true"]').last();
const modalTextBefore = await modal.innerText();
const modalMarker = 'E2E-弹窗保存-' + Date.now();
await modalEditor.click();
await page.keyboard.press('End');
await page.keyboard.type(modalMarker);
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, 'electron-journal-modal.png') });
await page.getByTestId('home-journal-save').click();
await modal.waitFor({ state: 'hidden', timeout: 30000 });
await page.waitForTimeout(1400);
step('journal-modal-save', {
  modalTextShared: modalTextBefore.includes(marker),
  containsModalMarker: (await journalEditor.innerText()).includes(modalMarker),
});

await page.getByTestId('home-journal-expand').click();
await modal.waitFor({ state: 'visible', timeout: 30000 });
const modalTextReopened = await modal.innerText();
step('journal-modal-reopen', { containsModalMarker: modalTextReopened.includes(modalMarker) });
await page.screenshot({ path: path.join(outDir, 'electron-journal-modal-reopened.png') });
await page.getByTestId('home-journal-cancel').click();
await modal.waitFor({ state: 'hidden', timeout: 30000 });

// 隔离的 journal 镜像文件
const today = new Date();
const pad = (value) => String(value).padStart(2, '0');
const dateKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
const mirrorPath = path.join(journalRoot, dateKey.slice(0, 4), dateKey.slice(0, 7), `${dateKey}.md`);
let mirrorText = '';
try {
  mirrorText = await readFile(mirrorPath, 'utf8');
} catch {
  mirrorText = '';
}
step('journal-mirror', {
  path: mirrorPath,
  exists: Boolean(mirrorText),
  containsCardMarker: mirrorText.includes(marker),
  containsModalMarker: mirrorText.includes(modalMarker),
});

// 关闭按钮（隔离数据目录；最后执行）
// 窗口关闭后 page 会立即失效，不能再用 page.waitForTimeout。
await page.getByTitle('关闭').click().catch(() => undefined);
await new Promise((resolve) => setTimeout(resolve, 2500));
let electronProcesses = '';
try {
  electronProcesses = execFileSync('tasklist', { encoding: 'utf8' });
} catch {
  electronProcesses = '';
}
const closed = !/electron\.exe/i.test(electronProcesses);
step('close-button', { closedByProcess: closed });

report.finishedAt = new Date().toISOString();
report.closed = Boolean(closed);
await writeFile(path.join(outDir, 'electron-check.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
