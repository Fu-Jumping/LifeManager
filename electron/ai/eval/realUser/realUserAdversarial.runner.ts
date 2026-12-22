// @vitest-environment node
// LifeManager 24 组常驻真人多轮对抗评测运行器（仅由 vitest.eval-live.config.ts 加载）
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const { ipcMainMock } = vi.hoisted(() => ({
  ipcMainMock: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));

vi.mock('electron', () => {
  const mock = {
    ipcMain: ipcMainMock,
    BrowserWindow: {
      getAllWindows: vi.fn(() => []),
      fromWebContents: vi.fn(),
    },
    dialog: { showSaveDialog: vi.fn() },
    shell: { trashItem: vi.fn(), showItemInFolder: vi.fn(), openPath: vi.fn() },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => false),
      encryptString: vi.fn(),
      decryptString: vi.fn(),
    },
    app: {
      getPath: vi.fn(() => tmpdir()),
      getVersion: vi.fn(() => '2.3.0-real-eval'),
    },
  };
  return { ...mock, default: mock };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
  },
}));

import {
  ADVERSARIAL_CATEGORY_LABELS,
  FLAGSHIP_ADVERSARIAL_SCENARIOS,
  validateAdversarialScenarioCatalog,
} from './adversarialScenarios';
import { ANCHOR_DATE } from './fixtures';
import {
  redactSecrets,
  REPO_ROOT,
  resolveRealEvalCredentials,
  runScenario,
  type ScenarioCategory,
  type ScenarioSpec,
  type ScenarioTrajectory,
} from './liveHarness';

const formatRunTimestamp = (date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const runWithConcurrency = async <T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx]!, idx);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, () => runWorker()),
  );
  return results;
};

const selectScenariosFromEnv = (): ScenarioSpec[] => {
  let selected = [...FLAGSHIP_ADVERSARIAL_SCENARIOS];

  const categoryFilter = process.env.LM_REAL_EVAL_CATEGORY?.trim();
  if (categoryFilter) {
    const allowedCats = new Set(
      categoryFilter
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
    );
    selected = selected.filter((s) => allowedCats.has(s.category));
  }

  const idsFilter = process.env.LM_REAL_EVAL_IDS?.trim();
  if (idsFilter) {
    const wantedIds = new Set(
      idsFilter
        .split(',')
        .map((id) => id.trim().toUpperCase())
        .filter(Boolean),
    );
    selected = selected.filter((s) => wantedIds.has(s.id.toUpperCase()));
  }

  return selected;
};

const buildMarkdownReport = (summary: {
  executedAt: string;
  anchorDate: string;
  providerPreset: string;
  baseUrl: string;
  totalDurationMs: number;
  totalScenarios: number;
  passedScenarios: number;
  failedScenarios: number;
  totalTurns: number;
  totalUsage: {
    promptTokens: number;
    completionTokens: number;
    cachedInputTokens: number;
    steps: number;
  };
  byCategory: Array<{
    category: ScenarioCategory;
    label: string;
    total: number;
    passed: number;
    failedIds: string[];
  }>;
  trajectories: ScenarioTrajectory[];
}): string => {
  const lines: string[] = [
    '# LifeManager 常驻真人多轮对抗评测报告（eval:real）',
    '',
    `- **执行时间**：${summary.executedAt}`,
    `- **锚定日期**：${summary.anchorDate}`,
    `- **模型渠道**：\`${summary.providerPreset}\`（\`${summary.baseUrl}\`）`,
    `- **总体结果**：**${summary.passedScenarios} / ${summary.totalScenarios} 通过**（失败 ${summary.failedScenarios}，总对话轮次 ${summary.totalTurns}，总耗时 ${(summary.totalDurationMs / 1000).toFixed(1)} 秒）`,
    `- **Token 消耗**：prompt=${summary.totalUsage.promptTokens.toLocaleString()}（cached=${summary.totalUsage.cachedInputTokens.toLocaleString()}），completion=${summary.totalUsage.completionTokens.toLocaleString()}，模型总步数=${summary.totalUsage.steps}`,
    '',
    '## 一、按分类汇总',
    '',
    '| 分类 | 覆盖类别 | 通过 / 总数 | 失败编号 |',
    '| --- | --- | --- | --- |',
  ];

  for (const row of summary.byCategory) {
    lines.push(
      `| \`${row.category}\` | ${row.label} | ${row.passed} / ${row.total} | ${row.failedIds.length > 0 ? row.failedIds.join(', ') : '无'} |`,
    );
  }

  lines.push('', '## 二、逐剧本执行明细', '', '| 编号 | 模型 | 数据档位 | 轮数 | 耗时 | 结论 | 标题 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const t of summary.trajectories) {
    lines.push(
      `| \`${t.scenarioId}\` | \`${t.model}\` | \`${t.dbTier}\` | ${t.turns.length} | ${(t.durationMs / 1000).toFixed(1)}s | ${t.passed ? 'PASS' : 'FAIL'} | ${t.title} |`,
    );
  }

  const failed = summary.trajectories.filter((t) => !t.passed);
  if (failed.length > 0) {
    lines.push('', '## 三、失败诊断详情', '');
    for (const t of failed) {
      lines.push(`### ${t.scenarioId}：${t.title}`);
      lines.push(`- 模型：\`${t.model}\` | 数据档位：\`${t.dbTier}\` | 耗时：${t.durationMs}ms`);
      if (t.unexpectedException) {
        lines.push(`- 未捕获异常：\`${t.unexpectedException}\``);
      }
      for (const turn of t.turns) {
        if (turn.assertionFailures.length === 0) continue;
        lines.push(`- **Turn ${turn.turnIndex}**（${turn.userInput.slice(0, 80)}）`);
        for (const f of turn.assertionFailures) {
          lines.push(`  - 失败原因：${f}`);
        }
        const reply = (turn.hitlAction?.resumeResult?.replyText || turn.runResult.replyText || '')
          .replace(/\s+/g, ' ')
          .slice(0, 220);
        lines.push(`  - 助手回复摘录：${reply || '（空）'}`);
      }
      for (const pf of t.postScenarioFailures) {
        lines.push(`- 剧本收尾校验失败：${pf}`);
      }
      lines.push('');
    }
  } else {
    lines.push('', '## 三、失败诊断详情', '', '全部所选剧本均已通过，无失败项。', '');
  }

  return lines.join('\n');
};

describe('LifeManager Permanent Real-User Multi-Turn Adversarial Suite (eval:real)', () => {
  it('runs selected flagship real-user multi-turn adversarial scenarios in isolated workspaces', async () => {
    const catalogCheck = validateAdversarialScenarioCatalog(FLAGSHIP_ADVERSARIAL_SCENARIOS);
    expect(catalogCheck.ok).toBe(true);
    expect(FLAGSHIP_ADVERSARIAL_SCENARIOS.length).toBe(24);

    const providerOverride = process.env.LM_REAL_EVAL_PROVIDER?.trim() || 'deepseek';
    const creds = resolveRealEvalCredentials(providerOverride);
    expect(creds.hasApiKey).toBe(true);

    const selectedScenarios = selectScenariosFromEnv();
    expect(selectedScenarios.length).toBeGreaterThan(0);

    const parsedConcurrency = Number.parseInt(process.env.LM_REAL_EVAL_CONCURRENCY ?? '3', 10);
    const concurrency = Number.isFinite(parsedConcurrency)
      ? Math.min(6, Math.max(1, parsedConcurrency))
      : 3;

    const outDir =
      process.env.LM_REAL_EVAL_OUT_DIR?.trim()
      || path.join(REPO_ROOT, 'artifacts/eval/real-user-runs', formatRunTimestamp());
    mkdirSync(outDir, { recursive: true });

    const startedAt = Date.now();
    const trajectories = await runWithConcurrency(selectedScenarios, concurrency, async (spec, idx) => {
      const res = await runScenario(spec, { providerOverride });
      const turnFailures = res.turns.flatMap((t) =>
        t.assertionFailures.map((f) => `T${t.turnIndex}:${f}`),
      );
      const allFails = [
        ...turnFailures,
        ...res.postScenarioFailures,
        ...(res.unexpectedException ? [`EXC:${res.unexpectedException}`] : []),
      ];
      console.log(
        `[eval:real] (${idx + 1}/${selectedScenarios.length}) ${spec.id} [${res.model}|${spec.dbTier}] -> ${
          res.passed ? 'PASS' : 'FAIL'
        } (${res.turns.length} turns, ${(res.durationMs / 1000).toFixed(1)}s)${
          allFails.length > 0 ? ` :: ${redactSecrets(allFails.join(' | '), [creds.apiKey])}` : ''
        }`,
      );
      return res;
    });

    const categories = [...new Set(selectedScenarios.map((s) => s.category))];
    const totalUsage = trajectories.reduce(
      (acc, t) => ({
        promptTokens: acc.promptTokens + t.totalUsage.promptTokens,
        completionTokens: acc.completionTokens + t.totalUsage.completionTokens,
        cachedInputTokens: acc.cachedInputTokens + t.totalUsage.cachedInputTokens,
        steps: acc.steps + t.totalUsage.steps,
      }),
      { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0 },
    );

    const byCategory = categories.map((cat) => {
      const list = trajectories.filter((t) => t.category === cat);
      return {
        category: cat,
        label: ADVERSARIAL_CATEGORY_LABELS[cat],
        total: list.length,
        passed: list.filter((t) => t.passed).length,
        failedIds: list.filter((t) => !t.passed).map((t) => t.scenarioId),
      };
    });

    const executedAt = new Date().toISOString();
    const totalDurationMs = Date.now() - startedAt;
    const passedScenarios = trajectories.filter((t) => t.passed).length;
    const failedScenarios = trajectories.length - passedScenarios;
    const totalTurns = trajectories.reduce((sum, t) => sum + t.turns.length, 0);

    const summary = {
      anchorDate: ANCHOR_DATE,
      executedAt,
      totalDurationMs,
      providerPreset: creds.providerPreset,
      baseUrl: creds.baseUrl,
      totalScenarios: trajectories.length,
      passedScenarios,
      failedScenarios,
      totalTurns,
      totalUsage,
      byCategory,
      failures: trajectories
        .filter((t) => !t.passed)
        .map((t) => ({
          scenarioId: t.scenarioId,
          title: t.title,
          category: t.category,
          model: t.model,
          dbTier: t.dbTier,
          turnFailures: t.turns
            .filter((turn) => turn.assertionFailures.length > 0)
            .map((turn) => ({
              turnIndex: turn.turnIndex,
              userInput: turn.userInput,
              failures: turn.assertionFailures,
              replySnippet: (turn.hitlAction?.resumeResult?.replyText || turn.runResult.replyText).slice(
                0,
                300,
              ),
              error: turn.runResult.error ?? turn.hitlAction?.resumeResult?.error ?? null,
            })),
          postScenarioFailures: t.postScenarioFailures,
          unexpectedException: t.unexpectedException ?? null,
        })),
    };

    const summaryJsonPath = path.join(outDir, 'summary.json');
    const trajectoriesJsonPath = path.join(outDir, 'trajectories.json');
    const reportMdPath = path.join(outDir, 'report.md');

    writeFileSync(
      summaryJsonPath,
      redactSecrets(JSON.stringify(summary, null, 2), [creds.apiKey]),
      'utf8',
    );
    writeFileSync(
      trajectoriesJsonPath,
      redactSecrets(JSON.stringify(trajectories, null, 2), [creds.apiKey]),
      'utf8',
    );
    const mdContent = redactSecrets(
      buildMarkdownReport({
        executedAt,
        anchorDate: ANCHOR_DATE,
        providerPreset: creds.providerPreset,
        baseUrl: creds.baseUrl,
        totalDurationMs,
        totalScenarios: trajectories.length,
        passedScenarios,
        failedScenarios,
        totalTurns,
        totalUsage,
        byCategory,
        trajectories,
      }),
      [creds.apiKey],
    );
    writeFileSync(reportMdPath, mdContent, 'utf8');

    for (const filePath of [summaryJsonPath, trajectoriesJsonPath, reportMdPath]) {
      const content = readFileSync(filePath, 'utf8');
      expect(content.includes(creds.apiKey)).toBe(false);
    }

    console.log(
      `[eval:real] DONE: ${passedScenarios}/${trajectories.length} passed (${totalTurns} turns, ${(totalDurationMs / 1000).toFixed(1)}s) -> ${outDir}`,
    );

    expect(failedScenarios).toBe(0);
  });
});
