import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1].replace(/\/$/, '')
  : 'http://127.0.0.1:5173';

const outputDir = path.resolve('artifacts/visual-qa/figma-greenhouse');
const viewports = [
  { width: 1920, height: 1080 },
  { width: 2048, height: 1216 },
  { width: 1180, height: 860 },
];

const pageTargets = [
  { key: 'calendar', query: 'lmVisualPage=calendar', testId: 'calendar-figma-scene' },
  { key: 'notes', query: 'lmVisualPage=notes', testId: 'notes-figma-scene' },
  { key: 'journals', query: 'lmVisualPage=journals', testId: 'notes-figma-scene' },
  { key: 'focus', query: 'lmVisualPage=focus', testId: 'focus-garden-scene' },
];

const metadata = [];

const gotoPreview = async (page, query) => {
  await page.goto(`${baseUrl}/?${query}`, { waitUntil: 'networkidle' });
};

const captureViewport = async (page, target, viewport) => {
  await page.setViewportSize(viewport);
  await gotoPreview(page, target.query);
  const locator = page.getByTestId(target.testId);
  await locator.waitFor({ state: 'visible', timeout: 30_000 });

  const screenshotPath = path.join(outputDir, `${target.key}-${viewport.width}x${viewport.height}.png`);
  await page.screenshot({ path: screenshotPath, fullPage: false });

  metadata.push({
    target: target.key,
    viewport,
    width: viewport.width,
    height: viewport.height,
    scrollHeight: await page.evaluate(() => document.documentElement.scrollHeight),
    screenshotPath,
  });
};

const captureExport = async (page, long = false) => {
  await page.setViewportSize({ width: 1680, height: 1200 });
  await gotoPreview(page, `lmVisualPreview=daily-summary-export${long ? '&long=1' : ''}`);

  const preview = page.getByTestId('daily-summary-export-preview');
  await preview.waitFor({ state: 'visible', timeout: 30_000 });

  const exportRoot = page.locator('#daily-summary-export');
  await exportRoot.waitFor({ state: 'visible', timeout: 30_000 });

  const box = await exportRoot.boundingBox();
  const scrollHeight = await exportRoot.evaluate((element) => element.scrollHeight);

  if (!box || Math.round(box.width) !== 1600) {
    throw new Error(`DailySummaryExport width must be 1600px, got ${box?.width ?? 'missing'}`);
  }

  if (long && scrollHeight <= 2447) {
    throw new Error(`Long DailySummaryExport scrollHeight must exceed 2447px, got ${scrollHeight}`);
  }

  const screenshotPath = path.join(
    outputDir,
    long ? 'daily-summary-export-long-1600.png' : 'daily-summary-export-1600.png',
  );
  await exportRoot.screenshot({ path: screenshotPath });

  metadata.push({
    target: long ? 'daily-summary-export-long' : 'daily-summary-export',
    viewport: { width: 1680, height: 1200 },
    width: Math.round(box.width),
    height: Math.round(box.height),
    scrollHeight,
    screenshotPath,
  });
};

await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

try {
  for (const viewport of viewports) {
    for (const target of pageTargets) {
      await captureViewport(page, target, viewport);
    }
  }

  await captureExport(page, false);
  await captureExport(page, true);

  await writeFile(
    path.join(outputDir, 'metadata.json'),
    `${JSON.stringify(metadata, null, 2)}\n`,
    'utf8',
  );
} finally {
  await browser.close();
}

console.log(`Wrote ${metadata.length} Figma greenhouse QA captures to ${outputDir}`);
