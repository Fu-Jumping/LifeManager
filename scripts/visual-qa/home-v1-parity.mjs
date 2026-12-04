import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const baseUrl = 'http://127.0.0.1:5180';
const outDir = path.resolve('artifacts/visual-qa/home-v1');
await mkdir(outDir, { recursive: true });

const viewports = [
  { width: 1220, height: 800, name: 'home-1220x800' },
  { width: 1180, height: 860, name: 'home-1180x860' },
  { width: 1920, height: 1080, name: 'home-1920x1080' },
  { width: 860, height: 860, name: 'home-860x860-1col' },
];

const browser = await chromium.launch({ channel: 'chrome' });
const results = [];
for (const viewport of viewports) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1 });
  await context.addInitScript(() => { localStorage.setItem('sidebarCollapsed', 'false'); });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/?lmVisualPage=daily-summary`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('[data-testid="home-summary-page"]', { timeout: 60000 });
  await page.waitForTimeout(800);

  const metrics = await page.evaluate(() => {
    const rect = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return {
        left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height),
        bottom: Math.round(r.bottom), right: Math.round(r.right),
        overflowY: s.overflowY, fontFamily: s.fontFamily, fontSize: s.fontSize, color: s.color, background: s.backgroundColor,
      };
    };
    const cards = [...document.querySelectorAll('.lm-home-card')].map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        testId: el.getAttribute('data-testid'),
        surface: el.getAttribute('data-home-surface'),
        background: cs.backgroundColor,
        borderWidth: cs.borderTopWidth,
        left: Math.round(r.left),
        top: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    });
    const home = document.querySelector('[data-testid="home-summary-page"]');
    const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
    const heroEl = document.querySelector('[data-testid="home-summary-hero"]');
    const heroStyle = heroEl ? getComputedStyle(heroEl) : null;
    const windowControls = rect('.window-controls');
    const heroMetrics = rect('[data-testid="home-summary-metrics"]');
    return {
      shell: rect('[data-testid="lm-app-shell"]'),
      sidebar: rect('[data-testid="lm-app-sidebar"]'),
      titlebar: rect('[data-testid="lm-shell-titlebar"]'),
      windowControls,
      dragBand: rect('[data-testid="home-summary-drag-band"]'),
      palmShadow: rect('.lm-home-palm-shadow'),
      surface: rect('[data-testid="lm-content-surface"]'),
      viewport: rect('[data-testid="lm-page-viewport"]'),
      home: home ? { scrollHeight: home.scrollHeight, clientHeight: home.clientHeight } : null,
      viewportScroll: viewport ? { scrollHeight: viewport.scrollHeight, clientHeight: viewport.clientHeight, scrollTop: viewport.scrollTop } : null,
      columns: home?.getAttribute('data-column-count'),
      stage: rect('[data-testid="home-summary-stage"]'),
      hero: rect('[data-testid="home-summary-hero"]'),
      heroMetrics,
      windowControlsNoCollision: windowControls && heroMetrics ? windowControls.bottom <= heroMetrics.top : null,
      heroDivider: heroStyle ? { width: heroStyle.borderBottomWidth, color: heroStyle.borderBottomColor } : null,
      cards,
      titleFont: document.querySelector('.lm-home-hero__title') ? getComputedStyle(document.querySelector('.lm-home-hero__title')).fontFamily : null,
      titleSize: document.querySelector('.lm-home-hero__title') ? getComputedStyle(document.querySelector('.lm-home-hero__title')).fontSize : null,
    };
  });

  await page.screenshot({ path: path.join(outDir, `${viewport.name}.png`), fullPage: false });

  if (viewport.name === 'home-1180x860') {
    await page.evaluate(() => {
      const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
      if (viewport) viewport.scrollTop = viewport.scrollHeight;
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(outDir, 'home-1180x860-bottom.png'), fullPage: false });
  }

  results.push({ viewport, metrics });
  await context.close();
}

{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await context.addInitScript(() => { localStorage.setItem('sidebarCollapsed', 'false'); });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/?lmVisualPage=daily-summary`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('[data-testid="home-summary-page"]', { timeout: 60000 });
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-color-mode', 'dark');
  });
  await page.waitForTimeout(600);
  const darkMetrics = await page.evaluate(() => {
    const home = document.querySelector('[data-testid="home-summary-page"]');
    const journal = document.querySelector('[data-testid="home-journal-card"]');
    const goals = document.querySelector('[data-testid="home-goals-card"]');
    const palm = document.querySelector('.lm-home-palm-shadow');
    return {
      colorMode: document.documentElement.getAttribute('data-color-mode'),
      homeBg: home ? getComputedStyle(home).backgroundColor : null,
      journalBg: journal ? getComputedStyle(journal).backgroundColor : null,
      goalsBg: goals ? getComputedStyle(goals).backgroundColor : null,
      palmOpacity: palm ? getComputedStyle(palm).opacity : null,
      palmTop: palm ? Math.round(palm.getBoundingClientRect().top) : null,
    };
  });
  await page.screenshot({ path: path.join(outDir, 'home-1440x900-dark.png'), fullPage: false });
  results.push({ viewport: { width: 1440, height: 900, name: 'home-1440x900-dark' }, darkMetrics });
  await context.close();
}

for (const [name, visualPage, testId] of [
  ['frame-calendar-1220x800', 'calendar', 'calendar-paper-scene'],
  ['frame-task-manager-1220x800', 'task-manager', 'task-manager-figma-scene'],
]) {
  const context = await browser.newContext({ viewport: { width: 1220, height: 800 }, deviceScaleFactor: 1 });
  await context.addInitScript(() => { localStorage.setItem('sidebarCollapsed', 'false'); });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/?lmVisualPage=${visualPage}`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector(`[data-testid="${testId}"]`, { timeout: 60000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: false });
  results.push({ otherPage: visualPage, title: await page.title() });
  await context.close();
}

await browser.close();
await writeFile(path.join(outDir, 'geometry.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.map((item) => item.metrics ? {
  viewport: item.viewport,
  columns: item.metrics.columns,
  stage: item.metrics.stage,
  cards: item.metrics.cards,
  home: item.metrics.home,
  viewportScroll: item.metrics.viewportScroll,
  titleFont: item.metrics.titleFont,
  titleSize: item.metrics.titleSize,
} : item), null, 2));
