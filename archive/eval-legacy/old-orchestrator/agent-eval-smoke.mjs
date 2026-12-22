// LifeManager 新版 AI Agent 跑前一键体检脚本（cdp 模式不调用 browser.close()；direct 模式走临时库安全直连）
// 用法：
//   node scripts/eval/agent-eval-smoke.mjs --mode direct [--ids L-RL04,L-SK13]
//   node scripts/eval/agent-eval-smoke.mjs --backup-tag <tag> [--cdp http://127.0.0.1:9334] [--live-ping]
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { resolveLiveEvalConfig } from './eval-env-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const ANCHOR_DATE = '2026-12-11';
const ANCHOR_NOW_ISO = '2026-12-11T10:00:00+08:00';

const argv = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const eqPrefix = `--${name}=`;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === `--${name}` && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith(eqPrefix)) return argv[i].slice(eqPrefix.length);
  }
  return fallback;
};
const hasFlag = (name) => argv.includes(`--${name}`);

const mode = getArg('mode', 'cdp');
const backupTag = getArg('backup-tag');
const cdpUrl = getArg('cdp', 'http://127.0.0.1:9334');
const livePing = hasFlag('live-ping');

if (mode === 'direct') {
  const cfg = resolveLiveEvalConfig({ repoRoot });
  if (!cfg.hasApiKey) {
    console.error('[agent-eval-smoke] 未检测到 LM_EVAL_API_KEY / LM_EVAL_SILICONFLOW_API_KEY。');
    process.exit(1);
  }
  const ids = getArg('ids', 'L-RL04,L-SK13');
  console.log(`[agent-eval-smoke] direct 模式体检 | 模型 ${cfg.providerPreset}/${cfg.model} | 用例 ${ids}`);
  const runScript = path.join(__dirname, 'run-agent-live-eval.mjs');
  const res = spawnSync(
    process.execPath,
    [
      runScript,
      '--mode',
      'direct',
      '--ids',
      ids,
      '--tag',
      getArg('tag', 'smoke-direct'),
      '--k',
      '1',
      '--report-mode',
      'compact',
      '--max-requests',
      '15',
      '--max-cost-rmb',
      '1',
      '--rerun',
    ],
    { cwd: repoRoot, stdio: 'inherit' },
  );
  process.exit(typeof res.status === 'number' ? res.status : 1);
}

if (!backupTag) {
  console.error('用法：node scripts/eval/agent-eval-smoke.mjs --mode direct | --backup-tag <tag> [--cdp http://127.0.0.1:9334] [--live-ping]');
  process.exit(2);
}

const protectScript = path.join(__dirname, 'eval-db-protect.mjs');
const check = spawnSync(process.execPath, [protectScript, 'status', '--tag', backupTag], {
  cwd: repoRoot,
  stdio: 'inherit',
});
if (check.status !== 0) {
  console.error(`[agent-eval-smoke] 备份校验未通过（${backupTag}），请先执行 backup。`);
  process.exit(1);
}

console.log(`[agent-eval-smoke] 锚定日期 ${ANCHOR_DATE} | 连接 CDP ${cdpUrl} ...`);
const browser = await chromium.connectOverCDP(cdpUrl);
const context = browser.contexts()[0];
const page = context.pages().find((p) => !p.url().startsWith('devtools://'));
if (!page) {
  console.error('[agent-eval-smoke] 未找到应用主页面。');
  process.exit(1);
}

const probe = await page.evaluate(async () => {
  const api = window.electronAPI;
  const secretStatus = api?.aiSecretReadStatus ? await api.aiSecretReadStatus() : null;
  const db = api?.dbRead ? await api.dbRead() : null;
  return {
    hasElectronAPI: Boolean(api),
    hasAgentRun: typeof api?.aiAgentRun === 'function',
    hasAgentResume: typeof api?.aiAgentResume === 'function',
    hasAgentReject: typeof api?.aiAgentReject === 'function',
    hasMemorySnapshot: typeof api?.aiMemoryGetSnapshot === 'function',
    secretHasKey: Boolean(secretStatus?.hasKey),
    aiConfig: db?.settings?.ai ?? null,
  };
});

console.log('[agent-eval-smoke] 桥接体检:', JSON.stringify(probe, null, 2));
if (!probe.hasAgentRun || !probe.hasMemorySnapshot) {
  console.error('[agent-eval-smoke] 新版 Agent 桥接接口不完整。');
  process.exit(1);
}

if (livePing) {
  const pingResult = await page.evaluate(
    async ({ nowIso, aiConfig }) => window.electronAPI.aiAgentRun({
      runId: `smoke-ping-${Date.now()}`,
      sessionId: 'smoke-ping',
      assistantMessageId: 'smoke-ping-msg',
      providerPreset: aiConfig?.providerPreset || 'deepseek',
      baseUrl: aiConfig?.baseUrl || 'https://api.deepseek.com',
      model: aiConfig?.model || 'deepseek-chat',
      input: '早上好！',
      enableStreaming: false,
      nowIso,
    }),
    { nowIso: ANCHOR_NOW_ISO, aiConfig: probe.aiConfig },
  );
  console.log('[agent-eval-smoke] live-ping 结果:', JSON.stringify({
    ok: pingResult.ok,
    status: pingResult.status,
    route: pingResult.route,
    replyPreview: String(pingResult.replyText || '').slice(0, 120),
    error: pingResult.error ?? null,
  }, null, 2));
  if (!pingResult.ok) process.exit(1);
}

process.exit(0);
