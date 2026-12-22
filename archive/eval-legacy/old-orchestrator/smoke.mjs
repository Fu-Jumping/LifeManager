// 冒烟验证：CDP 连接 + 密钥状态 + 编排器动态加载 + 单条真实调用（临时评测脚本）。
import { chromium } from '@playwright/test';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9334');
const context = browser.contexts()[0];
const page = context.pages().find((p) => !p.url().startsWith('devtools://'));
console.log('page url:', page.url());

const basic = await page.evaluate(async () => {
  const secret = window.electronAPI?.aiSecretReadStatus
    ? await window.electronAPI.aiSecretReadStatus()
    : null;
  let importOk = false;
  let importError = null;
  try {
    const mod = await import(new URL('/src/services/aiChatOrchestrator.ts', location.href).href);
    importOk = typeof mod.runAIChatTurn === 'function';
    window.__evalSmokeHarness = mod.runAIChatTurn;
  } catch (error) {
    importError = error.message;
  }
  return { hasElectronAPI: Boolean(window.electronAPI), secret, importOk, importError };
});
console.log('basic:', JSON.stringify(basic, null, 2));
if (!basic.importOk) process.exit(1);

// 单条真实调用冒烟：R03（改天再整理笔记 → 不编造日期）
const smoke = await page.evaluate(async () => {
  const { buildSeedDb } = await import(new URL('/src/services/aiChatOrchestrator.ts', location.href).href).catch(() => ({ buildSeedDb: null }));
  // 种子经参数传入，这里只做最小占位（R03 不依赖数据）
  const seed = {
    tasks: [], taskOccurrences: [], habits: [], habitRecords: [], focusLogs: [],
    progressRecords: [], countdowns: [], journals: {}, dailyStats: [], courses: [],
    courseExceptions: [], semesters: [], weeklyReviews: [], sleepRecords: [],
    dietRecords: [], dietFavorites: [], waterRecords: [],
    aiChatSessions: [], aiChatMessages: [], aiActionProposals: [], aiActionExecutions: [],
    aiAssistantProfiles: [], aiExternalToolConfigs: [], reflectionLetters: [], settings: {},
  };
  const result = await window.__evalHarness({
    sessionId: 'smoke-r03',
    text: '改天再整理笔记',
    entry: {
      requestId: 'eval-root', source: 'ai-assistant', currentPage: 'ai-assistant',
      sourceLabel: 'AI 助手', description: 'AI 助手', initialIntent: 'parse',
    },
    snapshot: seed,
    provider: {
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'deepseek-ai/DeepSeek-V4-Flash',
      enableStreaming: false,
    },
    runtimeSettings: { mode: 'standard', model: 'deepseek-ai/DeepSeek-V4-Flash', streaming: false, reasoningEffort: 'default' },
    toolState: { localRecords: true, webSearch: true, knowledgeBase: false, mcp: false },
    activeDate: '2026-10-12',
    weekRange: { start: '2026-10-12', end: '2026-10-18' },
    chatHistory: [],
  });
  return {
    status: result.assistantMessage.status,
    text: result.assistantMessage.blocks.filter((b) => b.kind === 'text').map((b) => b.text).join(' | '),
    candidateKinds: result.assistantMessage.blocks.map((b) => b.kind),
    firstPayload: result.assistantMessage.blocks.find((b) => b.kind === 'candidate-set')?.payload ?? null,
  };
}, undefined);
console.log('smoke R03:', JSON.stringify(smoke, null, 2).slice(0, 1500));
await browser.close();
