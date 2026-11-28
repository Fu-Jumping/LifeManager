import { chromium } from '@playwright/test';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/settings-paper/electron');
const isolatedDir = path.resolve(process.env.LM_SETTINGS_USER_DATA_DIR ?? '.design/settings-paper-userdata');
const cdpPort = process.env.LM_SETTINGS_CDP_PORT ?? '9341';
const reportPath = path.join(outDir, 'electron-check.json');
const report = {
  startedAt: new Date().toISOString(),
  isolatedDir,
  cdpPort,
  checks: [],
  consoleErrors: [],
  pageErrors: [],
  failedHttpResponses: [],
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
  greenhouseRequests: [],
  screenshots: [],
};
await mkdir(outDir, { recursive: true });

const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[settings-electron-qa] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};

const openSettingsEntry = async (targetPage) => {
  const button = targetPage.getByRole('button', { name: '打开设置' });
  if (await button.isVisible()) {
    await button.click();
  } else {
    await targetPage.getByTestId('lm-sidebar-user-entry').click();
  }
};

let browser;
let page;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  const context = browser.contexts()[0];
  page = context.pages().find((candidate) => candidate.url().startsWith('http'))
    ?? context.pages().find((candidate) => candidate.url().startsWith('file:'));
  if (!page) throw new Error('Electron 主窗口页面未找到');

  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.on('response', (response) => {
    if (response.status() >= 400) {
      report.failedHttpResponses.push({ status: response.status(), url: response.url() });
    }
  });
  page.on('request', (request) => {
    const url = request.url();
    // 只统计真实图片资源；开发态的 ?import 模块请求不是设置弹窗加载的温室素材。
    if (request.resourceType() === 'image'
      && !url.includes('?import')
      && /figma-greenhouse[\\/]/i.test(url)) {
      report.greenhouseRequests.push(url);
    }
  });

  await page.setViewportSize({ width: 1220, height: 800 });
  await page.evaluate(() => localStorage.setItem('sidebarCollapsed', 'false'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  if (!(await page.getByTestId('home-summary-page').isVisible())) {
    await page.getByTestId('sidebar-nav-1').click();
  }
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });

  await openSettingsEntry(page);
  const shell = page.getByTestId('user-options-paper-shell');
  await shell.waitFor({ state: 'visible', timeout: 30_000 });
  await page.getByRole('tab', { name: /基础设置/ }).waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(350);

  const inspection = await page.evaluate(() => {
    const describe = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        backgroundColor: style.backgroundColor,
        color: style.color,
        borderRadius: style.borderRadius,
        backdropFilter: style.backdropFilter,
        boxShadow: style.boxShadow,
        fontFamily: style.fontFamily,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const visibleDecorations = [...document.querySelectorAll(
      '.greenhouse-modal__texture, .greenhouse-modal__mist-layer, .greenhouse-modal__specular-layer, '
      + '.greenhouse-modal__condensation-layer, .greenhouse-modal__vine, .greenhouse-modal__ripple',
    )].filter((element) => {
      const style = getComputedStyle(element);
      return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
    }).map((element) => element.className);
    const scroll = document.querySelector('[data-testid="user-options-continuous-scroll"]');
    return {
      shell: describe('[data-testid="user-options-paper-shell"]'),
      body: describe('.paper-modal__body.settings-paper'),
      card: describe('.user-options-paper__section-card'),
      footer: describe('.paper-modal__footer'),
      visibleDecorations,
      scrollHeight: scroll?.scrollHeight ?? 0,
      clientHeight: scroll?.clientHeight ?? 0,
      horizontalOverflow: scroll ? scroll.scrollWidth > scroll.clientWidth + 1 : null,
    };
  });
  check('隔离 Electron: 弹壳白底 16px 圆角', inspection.shell?.backgroundColor === 'rgb(255, 255, 255)'
    && inspection.shell?.borderRadius === '16px', inspection.shell);
  check('隔离 Electron: 弹体暖白纸面', inspection.body?.backgroundColor === 'rgb(251, 249, 246)', inspection.body);
  check('隔离 Electron: 卡片白底 12px 圆角近黑字', inspection.card?.backgroundColor === 'rgb(255, 255, 255)'
    && inspection.card?.borderRadius === '12px'
    && inspection.card?.color === 'rgb(27, 28, 26)', inspection.card);
  check('隔离 Electron: 无玻璃模糊与可见温室装饰', inspection.body?.backdropFilter === 'none'
    && inspection.card?.backdropFilter === 'none' && inspection.visibleDecorations.length === 0, inspection);
  check('隔离 Electron: 纸面字体', [inspection.body?.fontFamily, inspection.card?.fontFamily]
    .filter(Boolean)
    .every((font) => font.includes('Segoe UI') && font.includes('PingFang SC')), {
    body: inspection.body?.fontFamily,
    card: inspection.card?.fontFamily,
  });
  check('隔离 Electron: 内容可滚动且无横向裁切', inspection.scrollHeight > inspection.clientHeight
    && inspection.horizontalOverflow === false, {
    scrollHeight: inspection.scrollHeight,
    clientHeight: inspection.clientHeight,
    horizontalOverflow: inspection.horizontalOverflow,
  });
  check('隔离 Electron: 底部固定操作区存在', Boolean(inspection.footer), inspection.footer);

  const profileShot = path.join(outDir, 'electron-settings-profile-1220x800.png');
  await page.screenshot({ path: profileShot, animations: 'disabled' });
  report.screenshots.push({ name: 'profile', path: profileShot });

  for (const tab of [
    { key: 'display', label: /显示设置/ },
    { key: 'focus', label: /专注设置/ },
    { key: 'ai', label: /AI 助手/ },
    { key: 'data', label: /数据设置/ },
  ]) {
    await page.locator(`#user-options-tab-${tab.key}`).click();
    await page.waitForTimeout(200);
    check(`隔离 Electron: ${tab.label} 分区可见`, await page.locator(`[data-user-options-section="${tab.key}"]`).isVisible());
  }
  const dangerButton = await page.locator('.user-options-paper__setting-card--danger .ant-btn').evaluate((element) => {
    const style = getComputedStyle(element);
    return { borderRadius: style.borderRadius, backgroundColor: style.backgroundColor, color: style.color };
  });
  check('隔离 Electron: 危险按钮为纸面圆角', dangerButton.borderRadius === '6px', dangerButton);

  const dataShot = path.join(outDir, 'electron-settings-data-1220x800.png');
  await page.screenshot({ path: dataShot, animations: 'disabled' });
  report.screenshots.push({ name: 'data', path: dataShot });

  await page.locator('#user-options-tab-display').click();
  const themeSelect = page.locator('.ant-select').filter({ has: page.locator('#theme') });
  await themeSelect.click();
  await page.locator('.ant-select-item-option').filter({ hasText: '晴空' }).click();
  await page.getByRole('button', { name: '保存设置' }).click();
  await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'sky', null, { timeout: 20_000 });
  await shell.waitFor({ state: 'hidden', timeout: 10_000 });
  check('隔离 Electron: 主题切换并保存', await page.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'sky');
  await openSettingsEntry(page);
  await shell.waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator('#user-options-tab-display').click();
  await page.waitForTimeout(220);
  const themeShot = path.join(outDir, 'electron-settings-theme-sky-1220x800.png');
  await page.screenshot({ path: themeShot, animations: 'disabled' });
  report.screenshots.push({ name: 'theme-sky', path: themeShot });

  await page.locator('#user-options-tab-data').click();
  await page.getByRole('button', { name: '清除所有数据' }).click();
  const confirm = page.locator('.settings-paper-confirm-root .ant-modal');
  await confirm.waitFor({ state: 'visible', timeout: 20_000 });
  const okButton = confirm.getByRole('button', { name: '清除数据' });
  check('隔离 Electron: 清空数据确认初始禁用', await okButton.isDisabled());
  const confirmShot = path.join(outDir, 'electron-settings-clear-data-confirm-1220x800.png');
  await page.screenshot({ path: confirmShot, animations: 'disabled' });
  report.screenshots.push({ name: 'clear-data-confirm', path: confirmShot });
  await confirm.getByPlaceholder('删除').fill('删除');
  check('隔离 Electron: 输入“删除”后启用确认', !(await okButton.isDisabled()));
  await confirm.getByRole('button', { name: /取\s*消/ }).click();
  await confirm.waitFor({ state: 'detached', timeout: 10_000 });

  const scrollTop = await page.locator('[data-testid="user-options-continuous-scroll"]').evaluate((element) => {
    element.scrollTop = 240;
    return element.scrollTop;
  });
  check('隔离 Electron: 内容区真实滚动', scrollTop > 0, { scrollTop });

  const databasePath = path.join(isolatedDir, 'lifemanager.db');
  let databaseEvidence = null;
  try {
    const info = await stat(databasePath);
    databaseEvidence = { path: databasePath, exists: true, size: info.size };
  } catch {
    databaseEvidence = { path: databasePath, exists: false };
  }
  check('隔离 Electron: 数据库只位于隔离目录', databaseEvidence.exists, databaseEvidence);
  check('隔离 Electron: 无温室素材请求', report.greenhouseRequests.length === 0, report.greenhouseRequests);
  check('隔离 Electron: 无页面错误', report.pageErrors.length === 0, report.pageErrors);
  check('隔离 Electron: 无控制台错误', report.consoleErrors.length === 0, report.consoleErrors);
  check('隔离 Electron: 无失败 HTTP 响应', report.failedHttpResponses.length === 0, report.failedHttpResponses);
} catch (error) {
  report.error = String(error?.stack ?? error);
  check('隔离 Electron: 执行完成', false, report.error);
  if (page && !page.isClosed()) {
    const failurePath = path.join(outDir, 'electron-failure.png');
    await page.screenshot({ path: failurePath }).catch(() => undefined);
    report.failureScreenshot = failurePath;
  }
} finally {
  report.finishedAt = new Date().toISOString();
  report.failedCheckCount = report.checks.filter((entry) => !entry.passed).length;
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await browser?.close().catch(() => undefined);
}

console.log(JSON.stringify({
  reportPath,
  checkCount: report.checks.length,
  failedCheckCount: report.failedCheckCount,
  consoleErrors: report.consoleErrors,
  pageErrors: report.pageErrors,
  failedHttpResponses: report.failedHttpResponses,
}, null, 2));
if (report.failedCheckCount > 0) process.exitCode = 1;
