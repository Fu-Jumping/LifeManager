// 阶段 5B-Integration AI 纸面视觉验收：
// 1220/1180/1920 三档截取 AI 工作台空态与对话态，验证纸面材质、五主题、
// 无温室素材、无横向裁切、内部滚动；输出 artifacts/visual-qa/ai-paper/metadata.json。
// 用法：先启动 renderer-only Vite（LM_RENDERER_ONLY=1，127.0.0.1:5180），再：
//   node scripts/visual-qa/ai-paper-parity.mjs --base-url http://127.0.0.1:5180
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1].replace(/\/$/, '')
  : 'http://127.0.0.1:5180';

const outputDir = path.resolve('artifacts/visual-qa/ai-paper');
const viewports = [
  { width: 1220, height: 800 },
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
];
const themes = ['emerald', 'sunrise', 'sunset', 'mist', 'sky'];
const checks = [];
const captures = [];
const errors = [];

const check = (name, passed, detail) => {
  checks.push({ name, passed: Boolean(passed), detail });
};

await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ deviceScaleFactor: 1 });
const forbiddenRequests = [];
page.on('request', (request) => {
  const url = request.url();
    // 负向守卫：确认已拆除的温室素材路径与装饰不再出现（GUARDRAILS.md §0）。
  if (/figma-greenhouse|daily-summary-garden|greenhouse-modal[\\/].*(?:png|webp|jpg)/i.test(url)) {
    forbiddenRequests.push(url);
  }
});

const openAiWorkbench = async () => {
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="lm-app-shell"]', { timeout: 30_000 });
  await page.waitForTimeout(5200); // splash 最短展示 4500ms
  await page.locator('.sidebar-item', { hasText: 'AI 助手' }).first().click();
  await page.waitForSelector('.aiwb-root', { timeout: 30_000 });
  await page.waitForTimeout(900);
};

const capture = async (name) => {
  const file = path.join(outputDir, `${name}.png`);
  await page.screenshot({ path: file });
  captures.push({ name, path: file });
  return file;
};

const measure = async () => page.evaluate(() => {
  const root = document.querySelector('.aiwb-root');
  const workspace = document.querySelector('.aiwb-workspace');
  const card = document.querySelector('.aiwb-composer');
  const rail = document.querySelector('.aiwb-rail');
  const panel = document.querySelector('.aiwb-panel');
  const composer = document.querySelector('.aiwb-composer');
  const headerPill = document.querySelector('.aiwb-header-pill');
  const messageList = document.querySelector('.aiwb-stream');
  const startupCenter = document.querySelector('.aiwb-startup-center');
  const cs = (el) => (el ? getComputedStyle(el) : null);
  const rootStyle = cs(root);
  const cardStyle = cs(card);
  const listStyle = cs(messageList);
  const doc = document.documentElement;
  const readVar = (name, el) => (el ? getComputedStyle(el).getPropertyValue(name).trim() : '');
  return {
    workbench: {
      root: Boolean(root),
      workspace: Boolean(workspace),
      card: Boolean(card),
      rail: Boolean(rail),
      panel: Boolean(panel),
      composer: Boolean(composer),
      headerPill: Boolean(headerPill),
      messageList: Boolean(messageList),
      startupCenter: Boolean(startupCenter),
    },
    bodyBackground: getComputedStyle(document.body).backgroundColor,
    rootBackground: rootStyle?.backgroundColor ?? null,
    rootBackgroundImage: rootStyle?.backgroundImage ?? null,
    rootBackdrop: rootStyle?.backdropFilter ?? rootStyle?.webkitBackdropFilter ?? null,
    rootColor: rootStyle?.color ?? null,
    rootFont: rootStyle?.fontFamily ?? null,
    cardBackground: cardStyle?.backgroundColor ?? null,
    cardRadius: cardStyle?.borderRadius ?? null,
    cardShadow: cardStyle?.boxShadow ?? null,
    cardBorderWidth: cardStyle?.borderTopWidth ?? null,
    railWidth: cs(rail)?.width ?? null,
    panelWidth: cs(panel)?.width ?? null,
    messageOverflowY: listStyle?.overflowY ?? null,
    messageScrollable: messageList ? messageList.scrollHeight > messageList.clientHeight : null,
    startupCenter: Boolean(startupCenter),
    horizontalOverflow: doc.scrollWidth > doc.clientWidth + 1,
    rootHorizontalOverflow: root ? root.scrollWidth > root.clientWidth + 1 : null,
    sharedGreenhouseNodes: document.querySelectorAll('.lm-shared-greenhouse-background').length,
    greenhouseDecorInRoot: root ? root.querySelectorAll('[class*="vine"], [class*="leaf"], [class*="mist"], [class*="condensation"], [class*="specular"]').length : 0,
    paperTokens: {
      bg: readVar('--lm-paper-bg', doc),
      surface: readVar('--lm-paper-surface', doc),
      text: readVar('--lm-paper-text', doc),
      line: readVar('--lm-paper-line', doc),
    },
    awbTokens: {
      bg: readVar('--awb-bg', root),
      surface: readVar('--awb-surface', root),
      primary: readVar('--awb-primary', root),
      text: readVar('--awb-text', root),
      cardRadius: readVar('--awb-radius-card', root),
    },
    overlays: {
      greenhouseShell: Boolean(document.querySelector('.greenhouse-modal__shell')),
      candidateFloatingSelect: Boolean(document.querySelector('.greenhouse-modal-floating--select, [class*="greenhouse-modal-floating"]')),
    },
  };
});

try {
  for (const viewport of viewports) {
    const suffix = `${viewport.width}x${viewport.height}`;
    await page.setViewportSize(viewport);
    await openAiWorkbench();

    await capture(`ai-paper-${suffix}-empty`);
    const empty = await measure();
    const requiredWorkbench = ['root', 'workspace', 'rail', 'panel', 'composer', 'headerPill', 'startupCenter'];
    check(`${suffix} 工作台结构完整`, requiredWorkbench.every((key) => empty.workbench[key]), empty.workbench);
    check(`${suffix} 暖白底`, empty.bodyBackground === 'rgb(251, 249, 246)', empty.bodyBackground);
    check(`${suffix} 工作台白底无背景图与绿色基底`, empty.rootBackground === 'rgb(255, 255, 255)' && empty.rootBackgroundImage === 'none', { bg: empty.rootBackground, image: empty.rootBackgroundImage });
    check(`${suffix} 输入框与画布底色区分（12px 圆角）`, empty.cardBackground === 'rgb(246, 243, 238)' && empty.cardBackground !== empty.rootBackground && empty.cardRadius === '12px' && (empty.cardShadow === 'none' || /rgba\(43, 37, 30/.test(empty.cardShadow)), { bg: empty.cardBackground, rootBg: empty.rootBackground, radius: empty.cardRadius, shadow: empty.cardShadow });
    check(`${suffix} 近黑文字`, empty.rootColor === 'rgb(27, 28, 26)', empty.rootColor);
    check(`${suffix} 无玻璃模糊`, empty.rootBackdrop == null || empty.rootBackdrop === 'none', empty.rootBackdrop);
    check(`${suffix} 纸面字体栈`, /Segoe UI|Microsoft YaHei|PingFang SC/.test(empty.rootFont), empty.rootFont);
    check(`${suffix} 无横向裁切`, !empty.horizontalOverflow && !empty.rootHorizontalOverflow, { doc: empty.horizontalOverflow, root: empty.rootHorizontalOverflow });
    check(`${suffix} 无共享温室背景与温室装饰`, empty.sharedGreenhouseNodes === 0 && empty.greenhouseDecorInRoot === 0, { nodes: empty.sharedGreenhouseNodes, decor: empty.greenhouseDecorInRoot });
    check(`${suffix} 消息区内部滚动或空态`, ['auto', 'scroll'].includes(empty.messageOverflowY) || empty.startupCenter, { overflowY: empty.messageOverflowY, startupCenter: empty.startupCenter });
    const awb = empty.awbTokens;
    check(`${suffix} 令牌解析为纸面值`, awb.bg === '#FBF9F6' && awb.surface === '#FFFFFF' && awb.primary === '#2A8851' && awb.text === '#1B1C1A' && awb.cardRadius === '12px', awb);

    // 对话态：发送消息后候选/消息流出现，检查内部滚动与会话侧栏不撑破布局。
    const input = page.getByRole('textbox', { name: 'AI 输入' });
    if (await input.count()) {
      await input.fill('帮我总结今天，规划明天');
      await page.getByRole('button', { name: '发送' }).click();
      await page.waitForTimeout(2600);
      await capture(`ai-paper-${suffix}-conversation`);
      const conversation = await measure();
      check(`${suffix} 对话态无横向裁切`, !conversation.horizontalOverflow && !conversation.rootHorizontalOverflow, { doc: conversation.horizontalOverflow, root: conversation.rootHorizontalOverflow });
      check(`${suffix} 对话态保留纸面白底`, conversation.rootBackground === 'rgb(255, 255, 255)', conversation.rootBackground);
    } else {
      check(`${suffix} 对话输入可用`, false, '未找到 AI 输入');
    }

    // 模型选择浮层：白底、12px 圆角、轻阴影。
    const modelTrigger = page.getByTestId('ai-chat-model-trigger');
    if (await modelTrigger.count()) {
      await modelTrigger.click();
      await page.waitForSelector('[data-testid="ai-chat-model-menu"]', { timeout: 5_000 });
      await capture(`ai-paper-${suffix}-model-select`);
      const menuStyle = await page.evaluate(() => {
        const menu = document.querySelector('[data-testid="ai-chat-model-menu"]');
        const cs = menu ? getComputedStyle(menu) : null;
        return { bg: cs?.backgroundColor ?? null, radius: cs?.borderRadius ?? null, shadow: cs?.boxShadow ?? null, backdrop: cs?.backdropFilter ?? null };
      });
      check(`${suffix} 模型选择纸面浮层`, menuStyle.bg === 'rgb(255, 255, 255)' && menuStyle.radius === '12px' && /rgba\(43, 37, 30/.test(menuStyle.shadow ?? ''), menuStyle);
      await page.keyboard.press('Escape');
    } else {
      check(`${suffix} 模型选择入口可用`, false, '未找到模型触发按钮');
    }

    // 检查器：若处于折叠态先通过右边缘展开按钮打开，再点击第二个页签验证面板宽度（340px）。
    const isPanelOpen = (await page.locator('.aiwb-panel').getAttribute('data-open').catch(() => null)) === 'true';
    const expandBtn = page.getByTestId('ai-inspector-expand-toggle');
    if (await expandBtn.count()) {
      await expandBtn.click();
      await page.waitForTimeout(260);
    } else if (!isPanelOpen) {
      check(`${suffix} 检查器展开按钮可用`, false, '检查器未展开且未找到 ai-inspector-expand-toggle');
    }
    const tabs = page.locator('.aiwb-rail__tab');
    if (await tabs.count() > 1) {
      await tabs.nth(1).click();
      await page.waitForTimeout(260);
      await capture(`ai-paper-${suffix}-inspector`);
      const inspector = await page.evaluate(() => {
        const panel = document.querySelector('.aiwb-panel');
        const cs = panel ? getComputedStyle(panel) : null;
        return { open: panel?.getAttribute('data-open') ?? null, width: cs?.width ?? null, bg: cs?.backgroundColor ?? null };
      });
      check(`${suffix} 检查器侧栏展开`, inspector.open === 'true' && inspector.width === '340px', inspector);
      await tabs.nth(0).click();
    } else {
      check(`${suffix} 检查器页签可用`, false, '未找到详情页签');
    }
  }

  // 五主题：只改变强调色，中性 token 不变；通过真实 data-theme 切换并截图。
  await page.setViewportSize(viewports[0]);
  await openAiWorkbench();
  const neutral = [];
  for (const theme of themes) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
      document.body.dataset.theme = value;
    }, theme);
    await page.waitForTimeout(250);
    const snapshot = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        accent: cs.getPropertyValue('--lm-paper-accent').trim(),
        bg: cs.getPropertyValue('--lm-paper-bg').trim(),
        surface: cs.getPropertyValue('--lm-paper-surface').trim(),
        text: cs.getPropertyValue('--lm-paper-text').trim(),
        line: cs.getPropertyValue('--lm-paper-line').trim(),
      };
    });
    neutral.push(snapshot);
    await capture(`ai-paper-theme-${theme}`);
  }
  check('五主题强调色各不相同', new Set(neutral.map((n) => n.accent)).size === themes.length, neutral.map((n) => n.accent));
  for (const token of ['bg', 'surface', 'text', 'line']) {
    check(`五主题中性 token ${token} 不变`, new Set(neutral.map((n) => n[token])).size === 1, neutral.map((n) => n[token]));
  }
  // 严守 GUARDRAILS.md §0：温室素材与场景已彻底拆除，不得出现任何相关请求。
  check('无已拆除温室素材请求', forbiddenRequests.length === 0, { count: forbiddenRequests.length, sample: forbiddenRequests.slice(0, 3) });
} catch (error) {
  errors.push(String(error?.stack ?? error));
} finally {
  await browser.close();
}

const metadata = {
  generatedAt: new Date().toISOString(),
  baseUrl,
  expectedScreenshotCount: 17,
  capturedScreenshotCount: captures.length,
  checkCount: checks.length,
  failedCheckCount: checks.filter((c) => !c.passed).length,
  anomalyCount: errors.length,
  checks,
  captures,
  errors,
};

await writeFile(
  path.join(outputDir, 'metadata.json'),
  `${JSON.stringify(metadata, null, 2)}\n`,
  'utf8',
);
console.log(JSON.stringify({
  generatedAt: metadata.generatedAt,
  capturedScreenshotCount: metadata.capturedScreenshotCount,
  checkCount: metadata.checkCount,
  failedCheckCount: metadata.failedCheckCount,
  anomalyCount: metadata.anomalyCount,
  failedChecks: checks.filter((c) => !c.passed),
  errors,
}, null, 2));

if (metadata.failedCheckCount > 0 || metadata.anomalyCount > 0 || captures.length < metadata.expectedScreenshotCount) {
  process.exitCode = 1;
}
