#!/usr/bin/env node
/**
 * 青竹移动端双机零冲突自动打卡与 Git 同步脚本（M0 冻结）。
 *
 * 功能：
 * 1. 按 `--track=A|B|M0|M8` 强制校验当前工作区所有改动严格落在对应白名单内，杜绝跨轨污染与合并冲突；
 * 2. 运行本轨自动化门禁检查（typecheck / lint / test；A 轨若触及 electron/external 同步补跑桌面单测）；
 * 3. 仅更新当前轨道专属打卡文件（`docs/plans/progress/track-a.json` 或 `track-b.json`）；
 * 4. 按 GUARDRAILS 2.3.1 规范自动执行 git commit；
 * 5. 自动执行 `git pull --rebase origin feat/mobile-main` 与 `git push origin feat/mobile-main`（并发推送自动重试最多 3 次）。
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '../..');
export const TARGET_BRANCH = 'feat/mobile-main';

export const ALLOWED_COMMIT_TYPES = new Set([
  'feat',
  'fix',
  'docs',
  'test',
  'refactor',
  'chore',
]);

/**
 * A 轨与 B 轨可写白名单严格物理互斥（交集恒为空集）。
 * 规则：以 `/` 结尾表示目录前缀匹配；否则表示精确文件匹配。
 */
export const TRACK_WHITELISTS = Object.freeze({
  A: Object.freeze([
    'mobile/src/tracks/trackA/',
    'mobile/src/storage/',
    'mobile/src/ai/',
    'mobile/src/sync/',
    'mobile/eas.json',
    'mobile/app.json',
    'electron/external/',
    'docs/plans/progress/track-a.json',
  ]),
  B: Object.freeze([
    'mobile/src/tracks/trackB/',
    'mobile/src/components/paper/',
    'mobile/src/theme/',
    'docs/plans/progress/track-b.json',
  ]),
  M0: Object.freeze([
    '.gitignore',
    'eslint.config.js',
    'mobile/',
    'docs/plans/2027-01-01-mobile-dual-platform-plan.md',
    'docs/plans/progress/',
  ]),
  M8: Object.freeze([
    'mobile/',
    'electron/external/',
    'website/',
    'docs/ai/',
    'docs/plans/progress/',
    'scripts/',
  ]),
});

export function normalizeRepoPath(filePath) {
  return String(filePath).replace(/\\/g, '/').replace(/^\.\/+/, '').trim();
}

export function isPathAllowedForTrack(track, rawFilePath) {
  const rules = TRACK_WHITELISTS[track];
  if (!rules) {
    throw new Error(`未知轨道标识: ${track}（仅支持 A / B / M0 / M8）`);
  }
  const normalized = normalizeRepoPath(rawFilePath);
  if (!normalized || normalized.startsWith('..')) {
    return false;
  }
  return rules.some((rule) =>
    rule.endsWith('/') ? normalized.startsWith(rule) : normalized === rule,
  );
}

export function validateChangedFilesForTrack(track, changedFiles) {
  const allowed = [];
  const forbidden = [];
  for (const raw of changedFiles) {
    const file = normalizeRepoPath(raw);
    if (!file) continue;
    if (isPathAllowedForTrack(track, file)) {
      allowed.push(file);
    } else {
      forbidden.push(file);
    }
  }
  return {
    ok: forbidden.length === 0,
    allowed,
    forbidden,
  };
}

export function formatCommitMessage({ type = 'feat', summary, details = [] }) {
  if (!ALLOWED_COMMIT_TYPES.has(type)) {
    throw new Error(`非法提交类型 "${type}"，允许值：${Array.from(ALLOWED_COMMIT_TYPES).join(', ')}`);
  }
  const cleanSummary = String(summary ?? '').trim();
  if (!cleanSummary) {
    throw new Error('提交摘要（--summary）不能为空');
  }
  const bullets = details
    .map((item) => String(item).trim())
    .filter(Boolean)
    .map((item) => (item.startsWith('- ') ? item : `- ${item}`));

  if (bullets.length === 0) {
    bullets.push(`- ${cleanSummary}`);
  }
  return {
    subject: `${type}: ${cleanSummary}`,
    body: bullets.join('\n'),
  };
}

export function parseGitPorcelainPaths(output) {
  const paths = [];
  for (const line of String(output ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const raw = line.slice(3).trim();
    const renamedParts = raw.split(' -> ');
    const target = renamedParts[renamedParts.length - 1].replace(/^"|"$/g, '');
    if (target) paths.push(normalizeRepoPath(target));
  }
  return Array.from(new Set(paths));
}

function runCommand(cmd, args, cwd = REPO_ROOT) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function runStreamingCommand(cmd, args, cwd = REPO_ROOT, useShell = false) {
  execFileSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: useShell,
  });
}

function parseCliArgs(argv) {
  const parsed = {
    track: '',
    milestone: '',
    percent: null,
    status: 'completed',
    type: 'feat',
    summary: '',
    details: [],
    dryRun: false,
    skipPush: false,
    skipChecks: false,
  };

  for (const arg of argv) {
    if (arg === '--dry-run') parsed.dryRun = true;
    else if (arg === '--skip-push') parsed.skipPush = true;
    else if (arg === '--skip-checks') parsed.skipChecks = true;
    else if (arg.startsWith('--track=')) parsed.track = arg.slice('--track='.length).toUpperCase();
    else if (arg.startsWith('--milestone=')) parsed.milestone = arg.slice('--milestone='.length).trim();
    else if (arg.startsWith('--percent=')) parsed.percent = Number(arg.slice('--percent='.length));
    else if (arg.startsWith('--status=')) parsed.status = arg.slice('--status='.length).trim();
    else if (arg.startsWith('--type=')) parsed.type = arg.slice('--type='.length).trim();
    else if (arg.startsWith('--summary=')) parsed.summary = arg.slice('--summary='.length).trim();
    else if (arg.startsWith('--details=')) {
      parsed.details = arg
        .slice('--details='.length)
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return parsed;
}

function resolveProgressFile(track) {
  if (track === 'B' || track === 'M8') return path.resolve(REPO_ROOT, 'docs/plans/progress/track-b.json');
  return path.resolve(REPO_ROOT, 'docs/plans/progress/track-a.json');
}

function updateTrackProgressFile({
  track,
  milestone,
  percent,
  status,
  summary,
  details,
  checksRun,
  dryRun,
}) {
  const progressPath = resolveProgressFile(track);
  const existing = existsSync(progressPath)
    ? JSON.parse(readFileSync(progressPath, 'utf8'))
    : {
        track: track === 'B' ? 'B' : 'A',
        machineLabel: track === 'B' ? '本电脑 · Codex（B 轨：先多版原型比稿 → 八大日常页面 → 最终合流）' : '另一台电脑（A 轨：底层数据、AI 助手与无线同步）',
        branch: TARGET_BRANCH,
        percent: 0,
        currentMilestone: 'M0',
        status: 'ready',
        updatedAt: '',
        lastSummary: '',
        checks: [],
        milestones: [],
      };

  const nowIso = new Date().toISOString();
  const nextMilestones = Array.isArray(existing.milestones) ? [...existing.milestones] : [];
  const idx = nextMilestones.findIndex((m) => m.id === milestone);
  const milestoneRecord = {
    id: milestone,
    title: idx >= 0 && nextMilestones[idx].title ? nextMilestones[idx].title : summary || milestone,
    status,
    percent: Number.isFinite(percent) ? percent : existing.percent,
    summary: summary || (idx >= 0 ? nextMilestones[idx].summary : ''),
    details,
    updatedAt: nowIso,
  };
  if (idx >= 0) {
    nextMilestones[idx] = { ...nextMilestones[idx], ...milestoneRecord };
  } else {
    nextMilestones.push(milestoneRecord);
  }

  const normalizedPercent = Number.isFinite(percent)
    ? Math.max(0, Math.min(100, percent))
    : existing.percent;
  const resolvedTrackStatus =
    status === 'failed'
      ? 'failed'
      : normalizedPercent >= 100
        ? 'completed'
        : normalizedPercent > 0
          ? 'in_progress'
          : 'ready';

  const updated = {
    ...existing,
    branch: TARGET_BRANCH,
    percent: normalizedPercent,
    currentMilestone: milestone,
    status: resolvedTrackStatus,
    updatedAt: nowIso,
    lastSummary: summary || existing.lastSummary,
    checks: checksRun,
    milestones: nextMilestones,
  };

  if (!dryRun) {
    mkdirSync(path.dirname(progressPath), { recursive: true });
    writeFileSync(progressPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
  }
  return progressPath;
}

function runVerificationSuite(changedFiles, dryRun) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const checks = [
    { label: '移动端类型检查', cmd: npmCmd, args: ['--prefix', 'mobile', 'run', 'typecheck'] },
    { label: '移动端代码规范检查', cmd: npmCmd, args: ['--prefix', 'mobile', 'run', 'lint'] },
    { label: '移动端自动化测试', cmd: npmCmd, args: ['--prefix', 'mobile', 'run', 'test'] },
  ];

  const touchedDesktopExternal = changedFiles.some((f) => f.startsWith('electron/external/'));
  if (touchedDesktopExternal) {
    checks.push({
      label: '桌面端同步服务测试',
      cmd: npxCmd,
      args: ['vitest', 'run', '--config', 'vitest.electron.config.ts', 'electron/external'],
    });
  }

  const results = [];
  for (const check of checks) {
    console.log(`[auto-sync] 正在执行：${check.label} (${check.cmd} ${check.args.join(' ')})`);
    if (!dryRun) {
      runStreamingCommand(check.cmd, check.args, REPO_ROOT, process.platform === 'win32');
    }
    results.push({
      label: check.label,
      command: `${check.cmd} ${check.args.join(' ')}`,
      passed: true,
    });
  }
  return results;
}

function pullRebaseAndPushWithRetry(maxAttempts = 3) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const remoteExists = runCommand('git', ['ls-remote', '--heads', 'origin', TARGET_BRANCH]).trim();
      if (remoteExists) {
        console.log(`[auto-sync] 第 ${attempt} 次同步：执行 git pull --rebase origin ${TARGET_BRANCH}`);
        runStreamingCommand('git', ['pull', '--rebase', 'origin', TARGET_BRANCH]);
      }
      console.log(`[auto-sync] 第 ${attempt} 次同步：执行 git push -u origin ${TARGET_BRANCH}`);
      runStreamingCommand('git', ['push', '-u', 'origin', TARGET_BRANCH]);
      return;
    } catch (err) {
      if (attempt === maxAttempts) {
        throw err;
      }
      console.warn(`[auto-sync] 推送发生并发竞争，准备进行第 ${attempt + 1} 次变基重试...`);
    }
  }
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (!opts.track || !TRACK_WHITELISTS[opts.track]) {
    console.error('用法：node mobile/scripts/auto-sync-milestone.mjs --track=A|B|M0|M8 --milestone=M1-A --percent=25 --summary="中文摘要" [--type=feat] [--details="点1|点2"] [--dry-run] [--skip-push]');
    process.exit(1);
  }
  if (!opts.milestone) {
    console.error('[auto-sync] 缺少必填参数 --milestone');
    process.exit(1);
  }

  const currentBranch = runCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (currentBranch !== TARGET_BRANCH) {
    console.error(`[auto-sync] 分支门禁阻断：当前在 "${currentBranch}"，仅允许在 "${TARGET_BRANCH}" 执行同步。`);
    process.exit(2);
  }

  const porcelain = runCommand('git', ['status', '--porcelain', '-uall']);
  const changedFiles = parseGitPorcelainPaths(porcelain);

  if (opts.track !== 'M0') {
    const check = validateChangedFilesForTrack(opts.track, changedFiles);
    if (!check.ok) {
      console.error(`[auto-sync] 目录白名单门禁阻断！${opts.track} 轨检测到越界改动：`);
      for (const bad of check.forbidden) {
        console.error(`  - ${bad}`);
      }
      console.error('请撤销或移出越界改动后再重试，绝不允许跨轨修改对方文件。');
      process.exit(2);
    }
  }

  const checksRun = opts.skipChecks ? [] : runVerificationSuite(changedFiles, opts.dryRun);

  const progressPath = updateTrackProgressFile({
    track: opts.track,
    milestone: opts.milestone,
    percent: opts.percent,
    status: opts.status,
    summary: opts.summary || `完成 ${opts.milestone}`,
    details: opts.details,
    checksRun,
    dryRun: opts.dryRun,
  });

  if (opts.dryRun) {
    console.log(`[auto-sync] Dry-run 通过：白名单校验通过（共检查 ${changedFiles.length} 个变更文件），目标打卡文件：${progressPath}`);
    return;
  }

  const postPorcelain = runCommand('git', ['status', '--porcelain', '-uall']);
  const allToStage = parseGitPorcelainPaths(postPorcelain);
  const finalCheck = validateChangedFilesForTrack(opts.track, allToStage);
  if (!finalCheck.ok) {
    console.error('[auto-sync] 提交前二次白名单校验发现越界文件：', finalCheck.forbidden);
    process.exit(2);
  }

  if (finalCheck.allowed.length === 0) {
    console.log('[auto-sync] 工作区无待提交改动，直接执行远端同步确认。');
    if (!opts.skipPush) {
      pullRebaseAndPushWithRetry(3);
    }
    return;
  }

  runStreamingCommand('git', ['add', '--', ...finalCheck.allowed]);

  const commit = formatCommitMessage({
    type: opts.type,
    summary: opts.summary || `完成移动端 ${opts.milestone} 阶段里程碑`,
    details:
      opts.details.length > 0
        ? opts.details
        : [
            `完成 ${opts.milestone}（${opts.track} 轨进度更新至 ${opts.percent ?? 0}%）`,
            `已通过检查：${checksRun.map((c) => c.label).join('、') || '跳过检查'}`,
            '同步更新双机进度看板打卡记录',
          ],
  });

  runStreamingCommand('git', ['commit', '-m', commit.subject, '-m', commit.body]);

  if (!opts.skipPush) {
    pullRebaseAndPushWithRetry(3);
  }
  console.log(`[auto-sync] ${opts.milestone} 已自动完成提交与云端同步！`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
