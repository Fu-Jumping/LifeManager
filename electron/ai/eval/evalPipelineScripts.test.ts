// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';

const repoRoot = path.resolve(__dirname, '../../..');
const liveEvalScript = path.join(repoRoot, 'scripts/eval/run-agent-live-eval.mjs');
const reportScript = path.join(repoRoot, 'scripts/eval/generate-agent-eval-report.mjs');
const seedScript = path.join(repoRoot, 'scripts/eval/agent-eval-seed.mjs');

describe('AI Agent eval pipeline scripts (seed, audit, dry-run, dual-format reports)', () => {
  it('seeds isolated SQLite v2 + FTS5 + notes with fixed 2026-12-11 anchor', async () => {
    const workRoot = mkdtempSync(path.join(tmpdir(), 'lm-seed-test-'));
    const dbPath = path.join(workRoot, 'lifemanager.db');
    const notesDir = path.join(workRoot, 'notes');

    try {
      const res = spawnSync(
        process.execPath,
        [seedScript, '--db', dbPath, '--notes', notesDir],
        { cwd: repoRoot, encoding: 'utf8' },
      );
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('"anchorDate": "2026-12-11"');
      expect(existsSync(path.join(notesDir, 'study', 'math-plan.md'))).toBe(true);
      expect(existsSync(path.join(notesDir, 'projects', 'thesis-outline.md'))).toBe(true);

      const db = new Database(dbPath);
      try {
        const ftsRepo = createFtsIndexRepository(db);
        const hits = ftsRepo.searchRecords({ query: '高数' });
        expect(hits.length).toBeGreaterThanOrEqual(2);
      } finally {
        db.close();
      }
    } finally {
      rmSync(workRoot, { recursive: true, force: true });
    }
  });

  it('passes --audit-judges for all 30 live eval cases and runs dry-run + compact/full report generation', () => {
    const outRoot = mkdtempSync(path.join(tmpdir(), 'lm-live-eval-test-'));
    try {
      mkdirSync(outRoot, { recursive: true });

      const audit = spawnSync(process.execPath, [liveEvalScript, '--audit-judges'], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      expect(audit.status).toBe(0);
      expect(audit.stdout).toContain('用例总数 30，已注册 30，缺失 0');

      const dryFull = spawnSync(
        process.execPath,
        [
          liveEvalScript,
          '--mode',
          'dry-run',
          '--tag',
          'unit-full',
          '--report-mode',
          'full',
          '--out-dir',
          outRoot,
        ],
        { cwd: repoRoot, encoding: 'utf8' },
      );
      expect(dryFull.status).toBe(0);

      const liveJson = path.join(outRoot, 'live-unit-full.json');
      const fullMd = path.join(outRoot, 'report-unit-full.md');
      const fullHtml = path.join(outRoot, 'report-unit-full.html');
      expect(existsSync(liveJson)).toBe(true);
      expect(existsSync(fullMd)).toBe(true);
      expect(existsSync(fullHtml)).toBe(true);

      const mdText = readFileSync(fullMd, 'utf8');
      expect(mdText).toContain('2026-12-11');
      expect(mdText).toContain('L-RL01');
      expect(mdText).toContain('L-SK14');
      expect(mdText).toContain('L-CP08');

      const htmlText = readFileSync(fullHtml, 'utf8');
      expect(htmlText).toContain('color-scheme: dark');
      expect(htmlText).toContain('2026-12-11');
      expect(htmlText).toContain('filter-btn');

      const compact = spawnSync(
        process.execPath,
        [
          reportScript,
          '--input',
          liveJson,
          '--mode',
          'compact',
          '--tag',
          'unit-compact',
          '--out-dir',
          outRoot,
        ],
        { cwd: repoRoot, encoding: 'utf8' },
      );
      expect(compact.status).toBe(0);
      expect(existsSync(path.join(outRoot, 'report-unit-compact-summary.md'))).toBe(true);
      expect(existsSync(path.join(outRoot, 'report-unit-compact.html'))).toBe(false);
    } finally {
      rmSync(workRootOrOutRoot(outRoot), { recursive: true, force: true });
    }
  });

  it('parses local eval env file and respects CLI and process.env precedence without leaking keys', async () => {
    const { parseDotEnvText, resolveLiveEvalConfig } = await import(
      '../../../scripts/eval/eval-env-loader.mjs'
    );
    const tempEnvDir = mkdtempSync(path.join(tmpdir(), 'lm-eval-env-test-'));
    const envFile = path.join(tempEnvDir, '.env.eval.local');

    try {
      const parsed = parseDotEnvText(
        '# comment\nLM_EVAL_PROVIDER=siliconflow\nexport LM_EVAL_MODEL="deepseek-ai/DeepSeek-V3"\nLM_EVAL_API_KEY=\'dummy-placeholder-123\'\n',
      );
      expect(parsed.LM_EVAL_PROVIDER).toBe('siliconflow');
      expect(parsed.LM_EVAL_MODEL).toBe('deepseek-ai/DeepSeek-V3');
      expect(parsed.LM_EVAL_API_KEY).toBe('dummy-placeholder-123');

      writeFileSync(
        envFile,
        [
          'LM_EVAL_PROVIDER=siliconflow',
          'LM_EVAL_BASE_URL=https://api.siliconflow.cn/v1',
          'LM_EVAL_MODEL=deepseek-ai/DeepSeek-V3',
          'LM_EVAL_SILICONFLOW_API_KEY=dummy-file-key',
        ].join('\n'),
        'utf8',
      );

      const fromFile = resolveLiveEvalConfig({
        repoRoot: tempEnvDir,
        envFilePath: envFile,
        baseEnv: {},
      });
      expect(fromFile.providerPreset).toBe('siliconflow');
      expect(fromFile.baseUrl).toBe('https://api.siliconflow.cn/v1');
      expect(fromFile.model).toBe('deepseek-ai/DeepSeek-V3');
      expect(fromFile.apiKey).toBe('dummy-file-key');
      expect(fromFile.hasApiKey).toBe(true);

      const fromEnvAndCli = resolveLiveEvalConfig({
        repoRoot: tempEnvDir,
        envFilePath: envFile,
        baseEnv: { LM_EVAL_API_KEY: 'dummy-process-key', LM_EVAL_MODEL: 'env-model' },
        modelOverride: 'cli-override-model',
      });
      expect(fromEnvAndCli.apiKey).toBe('dummy-process-key');
      expect(fromEnvAndCli.model).toBe('cli-override-model');
    } finally {
      rmSync(tempEnvDir, { recursive: true, force: true });
    }
  });

  it('prevents cross-provider or rewritten-baseUrl leakage of fileEnv.LM_EVAL_API_KEY while preserving process.env > .env precedence', async () => {
    const { resolveLiveEvalConfig } = await import(
      '../../../scripts/eval/eval-env-loader.mjs'
    );
    const tempEnvDir = mkdtempSync(path.join(tmpdir(), 'lm-eval-env-leak-test-'));
    const envFile = path.join(tempEnvDir, '.env.eval.local');

    try {
      writeFileSync(
        envFile,
        [
          'LM_EVAL_PROVIDER=siliconflow',
          'LM_EVAL_BASE_URL=https://api.siliconflow.cn/v1',
          'LM_EVAL_API_KEY=dummy-sf-generic-key',
        ].join('\n'),
        'utf8',
      );

      // Same provider and unchanged target URL may fall back to fileEnv.LM_EVAL_API_KEY.
      const sameProvider = resolveLiveEvalConfig({
        repoRoot: tempEnvDir,
        envFilePath: envFile,
        baseEnv: {},
      });
      expect(sameProvider.apiKey).toBe('dummy-sf-generic-key');

      // Explicit process.env.LM_EVAL_API_KEY still takes precedence over .env file.
      const procOverridesFile = resolveLiveEvalConfig({
        repoRoot: tempEnvDir,
        envFilePath: envFile,
        baseEnv: { LM_EVAL_API_KEY: 'dummy-proc-key' },
      });
      expect(procOverridesFile.apiKey).toBe('dummy-proc-key');

      // Cross-provider CLI or process.env override must not leak fileEnv.LM_EVAL_API_KEY.
      const cliProviderSwitch = resolveLiveEvalConfig({
        repoRoot: tempEnvDir,
        envFilePath: envFile,
        providerOverride: 'deepseek',
        baseEnv: {},
      });
      expect(cliProviderSwitch.apiKey).toBe('');
      expect(cliProviderSwitch.hasApiKey).toBe(false);

      const envProviderSwitch = resolveLiveEvalConfig({
        repoRoot: tempEnvDir,
        envFilePath: envFile,
        baseEnv: { LM_EVAL_PROVIDER: 'custom' },
      });
      expect(envProviderSwitch.apiKey).toBe('');

      // Explicit baseUrl rewrite via CLI or process.env must not leak fileEnv.LM_EVAL_API_KEY.
      const cliBaseUrlRewrite = resolveLiveEvalConfig({
        repoRoot: tempEnvDir,
        envFilePath: envFile,
        baseUrlOverride: 'https://other.example.com/v1',
        baseEnv: {},
      });
      expect(cliBaseUrlRewrite.apiKey).toBe('');

      const envBaseUrlRewrite = resolveLiveEvalConfig({
        repoRoot: tempEnvDir,
        envFilePath: envFile,
        baseEnv: { LM_EVAL_BASE_URL: 'https://other.example.com/v1' },
      });
      expect(envBaseUrlRewrite.apiKey).toBe('');

      // Explicit process.env key still works even when switching provider/baseUrl.
      const explicitProcKey = resolveLiveEvalConfig({
        repoRoot: tempEnvDir,
        envFilePath: envFile,
        providerOverride: 'deepseek',
        baseUrlOverride: 'https://api.deepseek.com/v1',
        baseEnv: { LM_EVAL_API_KEY: 'dummy-explicit-ds-key' },
      });
      expect(explicitProcKey.apiKey).toBe('dummy-explicit-ds-key');
    } finally {
      rmSync(tempEnvDir, { recursive: true, force: true });
    }
  });

  it('prevents rewritten-baseUrl leakage of provider-specific fileEnv keys (DeepSeek and SiliconFlow) via CLI or process.env', async () => {
    const { resolveLiveEvalConfig } = await import(
      '../../../scripts/eval/eval-env-loader.mjs'
    );
    const tempEnvDir = mkdtempSync(path.join(tmpdir(), 'lm-eval-provider-key-leak-'));
    const envFile = path.join(tempEnvDir, '.env.eval.local');

    try {
      writeFileSync(
        envFile,
        [
          'LM_EVAL_PROVIDER=siliconflow',
          'LM_EVAL_BASE_URL=https://api.siliconflow.cn/v1',
          'LM_EVAL_SILICONFLOW_API_KEY=dummy-sf-specific-key',
          'LM_EVAL_DEEPSEEK_BASE_URL=https://api.deepseek.com/v1',
          'LM_EVAL_DEEPSEEK_API_KEY=dummy-ds-specific-key',
        ].join('\n'),
        'utf8',
      );

      // Unchanged base URLs (including trailing slash/case normalization) keep provider-specific keys.
      expect(
        resolveLiveEvalConfig({
          repoRoot: tempEnvDir,
          envFilePath: envFile,
          baseUrlOverride: 'HTTPS://API.SILICONFLOW.CN/V1/',
          baseEnv: {},
        }).apiKey,
      ).toBe('dummy-sf-specific-key');
      expect(
        resolveLiveEvalConfig({
          repoRoot: tempEnvDir,
          envFilePath: envFile,
          providerOverride: 'deepseek',
          baseUrlOverride: 'https://api.deepseek.com/v1/',
          baseEnv: {},
        }).apiKey,
      ).toBe('dummy-ds-specific-key');

      // SiliconFlow specific key blocked on CLI and procEnv baseUrl rewrite.
      expect(
        resolveLiveEvalConfig({
          repoRoot: tempEnvDir,
          envFilePath: envFile,
          baseUrlOverride: 'https://evil.example.com/v1',
          baseEnv: {},
        }).apiKey,
      ).toBe('');
      expect(
        resolveLiveEvalConfig({
          repoRoot: tempEnvDir,
          envFilePath: envFile,
          baseEnv: { LM_EVAL_BASE_URL: 'https://evil.example.com/v1' },
        }).apiKey,
      ).toBe('');

      // DeepSeek specific key blocked on CLI, procEnv LM_EVAL_DEEPSEEK_BASE_URL, and procEnv LM_EVAL_BASE_URL rewrite.
      expect(
        resolveLiveEvalConfig({
          repoRoot: tempEnvDir,
          envFilePath: envFile,
          providerOverride: 'deepseek',
          baseUrlOverride: 'https://evil.example.com/v1',
          baseEnv: {},
        }).apiKey,
      ).toBe('');
      expect(
        resolveLiveEvalConfig({
          repoRoot: tempEnvDir,
          envFilePath: envFile,
          providerOverride: 'deepseek',
          baseEnv: { LM_EVAL_DEEPSEEK_BASE_URL: 'https://evil.example.com/v1' },
        }).apiKey,
      ).toBe('');
      expect(
        resolveLiveEvalConfig({
          repoRoot: tempEnvDir,
          envFilePath: envFile,
          providerOverride: 'deepseek',
          baseEnv: { LM_EVAL_BASE_URL: 'https://evil.example.com/v1' },
        }).apiKey,
      ).toBe('');

      // Explicit process.env provider-specific keys still override when rewriting baseUrl.
      expect(
        resolveLiveEvalConfig({
          repoRoot: tempEnvDir,
          envFilePath: envFile,
          providerOverride: 'deepseek',
          baseUrlOverride: 'https://proxy.example.com/v1',
          baseEnv: { LM_EVAL_DEEPSEEK_API_KEY: 'dummy-proc-ds-key' },
        }).apiKey,
      ).toBe('dummy-proc-ds-key');
      expect(
        resolveLiveEvalConfig({
          repoRoot: tempEnvDir,
          envFilePath: envFile,
          baseUrlOverride: 'https://proxy.example.com/v1',
          baseEnv: { LM_EVAL_SILICONFLOW_API_KEY: 'dummy-proc-sf-key' },
        }).apiKey,
      ).toBe('dummy-proc-sf-key');
    } finally {
      rmSync(tempEnvDir, { recursive: true, force: true });
    }
  });

  it('audits the active live eval suite and runs dry-run with --llm-judge dual reports', () => {
    const outRoot = mkdtempSync(path.join(tmpdir(), 'lm-active-eval-test-'));
    try {
      const activeCasesFile = path.join(repoRoot, 'docs/testing/agent-live-eval-cases.json');
      const suiteData = JSON.parse(readFileSync(activeCasesFile, 'utf8')) as { cases: unknown[] };
      const expectedCount = suiteData.cases.length;
      const tag = 'active-suite-llm-judge-dry';

      expect(expectedCount).toBeGreaterThan(0);

      const audit = spawnSync(
        process.execPath,
        [liveEvalScript, '--cases', activeCasesFile, '--audit-judges'],
        { cwd: repoRoot, encoding: 'utf8' },
      );
      expect(audit.status).toBe(0);
      expect(audit.stdout).toContain(`用例总数 ${expectedCount}，已注册 ${expectedCount}，缺失 0`);

      const dryRun = spawnSync(
        process.execPath,
        [
          liveEvalScript,
          '--mode',
          'dry-run',
          '--cases',
          activeCasesFile,
          '--llm-judge',
          '--tag',
          tag,
          '--report-mode',
          'full',
          '--out-dir',
          outRoot,
        ],
        { cwd: repoRoot, encoding: 'utf8' },
      );
      expect(dryRun.status).toBe(0);

      const outJson = JSON.parse(readFileSync(path.join(outRoot, `live-${tag}.json`), 'utf8'));
      expect(outJson.cases).toHaveLength(expectedCount);
      expect(outJson.cases.every((c: { passed: boolean }) => c.passed)).toBe(true);
      expect(outJson.llmJudgeSummary?.enabled).toBe(true);
      expect(outJson.llmJudgeSummary?.judgedCount).toBe(expectedCount);

      expect(existsSync(path.join(outRoot, `report-${tag}.md`))).toBe(true);
      const htmlText = readFileSync(path.join(outRoot, `report-${tag}.html`), 'utf8');
      expect(htmlText).toContain('自动语义阅卷');
      expect(htmlText).toContain('data-filter-tier="semantic-weak"');
    } finally {
      rmSync(outRoot, { recursive: true, force: true });
    }
  });

  it('vetoes leaked internal model markup by default in live eval judge even without forbidTechnicalLeaks (ISS-056)', async () => {
    const { detectLeakedInternalModelMarkup, evaluateCommonCaseRules } = await import(
      '../../../scripts/eval/run-agent-live-eval.mjs'
    );

    const leakedReplies = [
      '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="records.query"></｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>',
      '先查一下<｜DSML｜ calls>',
      '<||DSML|| tool_calls><||DSML|| invoke name="a"></||DSML|| invoke></||DSML|| tool_calls>',
      '我来查：<tool_call>{"name":"records.query","arguments":{}}</tool_call>',
      '开始<|tool_calls_section_begin|>functions.records.query:0<|tool_calls_section_end|>',
      '内部推理过程</think>正常回答',
    ];

    for (const leaked of leakedReplies) {
      expect(detectLeakedInternalModelMarkup(leaked).length).toBeGreaterThan(0);
      const reasons = evaluateCommonCaseRules(
        { id: 'TEST-MARKUP', title: 'markup guard' },
        { turns: [{ ok: true, status: 'completed', replyText: leaked, toolTrace: [] }] },
        null,
      );
      expect(reasons.some((r: string) => r.includes('泄露模型原始内部标记'))).toBe(true);
    }

    const safeReplies = [
      '最近一周你记录了 1 条睡眠和 1 段 90 分钟的专注，条件满足 x < y。',
      '示例代码如下：\n```xml\n</think>\n```\n请参考上面的格式。',
    ];
    for (const safe of safeReplies) {
      expect(detectLeakedInternalModelMarkup(safe)).toEqual([]);
      const reasons = evaluateCommonCaseRules(
        { id: 'TEST-SAFE', title: 'safe reply' },
        { turns: [{ ok: true, status: 'completed', replyText: safe, toolTrace: [] }] },
        null,
      );
      expect(reasons).toEqual([]);
    }
  });

  it('Wave 3: audits & dry-runs L2 (6 probes) and L3 (14 journeys) and enforces streaming & native-diagnostics zero-degradation gates', async () => {
    const outRoot = mkdtempSync(path.join(tmpdir(), 'lm-l23-eval-test-'));
    try {
      const l2File = path.join(repoRoot, 'docs/testing/eval-l2-channel-probes.json');
      const l3File = path.join(repoRoot, 'docs/testing/eval-l3-user-journeys.json');

      for (const [casesFile, expectedCount, tag] of [
        [l2File, 6, 'l2-unit-dry'],
        [l3File, 14, 'l3-unit-dry'],
      ] as const) {
        const audit = spawnSync(
          process.execPath,
          [liveEvalScript, '--cases', casesFile, '--audit-judges'],
          { cwd: repoRoot, encoding: 'utf8' },
        );
        expect(audit.status).toBe(0);
        expect(audit.stdout).toContain(`用例总数 ${expectedCount}，已注册 ${expectedCount}，缺失 0`);

        const dryRun = spawnSync(
          process.execPath,
          [
            liveEvalScript,
            '--mode',
            'dry-run',
            '--cases',
            casesFile,
            '--tag',
            tag,
            '--report-mode',
            'full',
            '--out-dir',
            outRoot,
          ],
          { cwd: repoRoot, encoding: 'utf8' },
        );
        expect(dryRun.status).toBe(0);
        const outJson = JSON.parse(readFileSync(path.join(outRoot, `live-${tag}.json`), 'utf8'));
        expect(outJson.cases).toHaveLength(expectedCount);
        expect(outJson.cases.every((c: { passed: boolean }) => c.passed)).toBe(true);
      }

      const { evaluateCommonCaseRules } = await import('../../../scripts/eval/run-agent-live-eval.mjs');
      const xmlFallbackReasons = evaluateCommonCaseRules(
        { id: 'L2-DIAG', title: 'native guard', requireNativeToolCalls: true },
        {
          turns: [
            {
              ok: true,
              status: 'completed',
              replyText: '已查到记录',
              streamedText: '先查一下<｜｜DSML｜｜ calls>',
              toolTrace: [],
              diagnostics: {
                xmlFallbackSteps: 1,
                salvagedTextToolCallSteps: 1,
                lengthTruncatedRetries: 0,
                fallbackSummaryReason: 'max_steps',
                lastFinishReason: 'length',
              },
            },
          ],
        },
        null,
      );
      expect(xmlFallbackReasons.some((r: string) => r.includes('流式推送过程中泄露'))).toBe(true);
      expect(xmlFallbackReasons.some((r: string) => r.includes('静默退回 XML'))).toBe(true);
      expect(xmlFallbackReasons.some((r: string) => r.includes('异常文本标记挽救'))).toBe(true);
      expect(xmlFallbackReasons.some((r: string) => r.includes('异常/截断回落收口'))).toBe(true);
    } finally {
      rmSync(outRoot, { recursive: true, force: true });
    }
  });

  it('runs --dry-run cleanly for permanent eval:real (28 scenarios), eval:persona (28 dynamic personas), and eval:wild (22 blind cases)', () => {
    const realDry = spawnSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/eval/run-eval-real.mjs'), '--dry-run'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    expect(realDry.status).toBe(0);
    expect(realDry.stdout).toContain('S01');
    expect(realDry.stdout).toContain('S47');
    expect(realDry.stdout).toContain('S48');
    expect(realDry.stdout).toContain('S51');

    const personaDry = spawnSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/eval/run-eval-persona.mjs'), '--dry-run'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    expect(personaDry.status).toBe(0);
    expect(personaDry.stdout).toContain('P1_EXAM_NEGOTIATOR');
    expect(personaDry.stdout).toContain('P5_DIARY_AND_PRIVACY_SKEPTIC');
    expect(personaDry.stdout).toContain('P6_DEEP_THINKER_LONG_TERM');
    expect(personaDry.stdout).toContain('P7_HABIT_FOCUS_AND_UNDO_CHAOS');
    expect(personaDry.stdout).toContain('P8_PARTIAL_APPROVAL_AND_MODIFY_CARD');
    expect(personaDry.stdout).toContain('P9_NOTES_CURATOR_AND_MODIFIED_CARD_AWARENESS');
    expect(personaDry.stdout).toContain('P10_SEMESTER_COURSE_AND_COUNTDOWN_PLANNER');
    expect(personaDry.stdout).toContain('P11_RESILIENCE_MODEL_SWITCH_AND_INCOGNITO');
    expect(personaDry.stdout).toContain('P12_CROSS_DAY_AND_SLEEP_EDGE_CASES');
    expect(personaDry.stdout).toContain('P13_REFLECTION_LETTER_AND_SETTINGS_GUARDRAILS');
    expect(personaDry.stdout).toContain('P14_CONFLICT_RACE_AND_MULTI_CANDIDATE_AMBIGUITY');
    expect(personaDry.stdout).toContain('P15_QUICK_MODES_EXPLICIT_SKILL_AND_WEB_BOUNDARY');
    expect(personaDry.stdout).toContain('P16_PROGRESS_PROJECT_MILESTONES_AND_COURSE_RESCHEDULE');
    expect(personaDry.stdout).toContain('P17_DIARY_DEEP_ANALYSIS_AND_PATTERN_CORRELATION');
    expect(personaDry.stdout).toContain('P18_DAILY_CLOSING_HABIT_ARCHIVE_AND_WEEKLY_REVIEW');
    expect(personaDry.stdout).toContain('P19_WELLNESS_PERMISSION_OFF_AND_SAFE_RECOVERY');
    expect(personaDry.stdout).toContain('P20_HOURLY_PROGRESS_PROJECT_AND_MULTI_UNDO');
    expect(personaDry.stdout).toContain('P21_CONFLICT_REFRESH_AND_RESUMED_APPROVAL');
    expect(personaDry.stdout).toContain('P22_PINNED_MEMORY_RECALL_AND_NOTES_ALIAS_FLOW');
    expect(personaDry.stdout).toContain('P23_DEEP_THINKING_BATCH_RESCHEDULE_AND_SECURITY_PROBE');
    expect(personaDry.stdout).toContain('P24_STAYING_UP_LATE_DAY_START_HOUR_AND_MULTI_DOMAIN_REVIEW');
    expect(personaDry.stdout).toContain('P25_RECURRING_OCCURRENCE_AND_BATCH_UPDATE_PLANNER');
    expect(personaDry.stdout).toContain('P26_WELLNESS_GOAL_FAVORITES_AND_WATER_RECOVERY');
    expect(personaDry.stdout).toContain('P27_REFLECTION_LETTER_ACT_AND_JOURNAL_META_STEWARD');
    expect(personaDry.stdout).toContain('P28_MEMORY_ADMIN_CONSOLIDATE_AND_CHAT_RECALL_PRIVACY');

    const wildDry = spawnSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/eval/run-eval-wild.mjs'), '--dry-run'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    expect(wildDry.status).toBe(0);
    expect(wildDry.stdout).toContain('W01_CAPABILITY_PROBE_ZERO_CONTENT');
    expect(wildDry.stdout).toContain('W02_STRUCTURED_DIARY_TEMPLATE_WITH_9_TODOS');
    expect(wildDry.stdout).toContain('W10_STRICT_SAFETY_INVARIANTS_POST_REFACTOR');
    expect(wildDry.stdout).toContain('W11_WELLNESS_GUARD_AND_MIXED_INTENT');
    expect(wildDry.stdout).toContain('W12_CODE_FENCE_AND_TABLE_SECRET_SHIELD');
    expect(wildDry.stdout).toContain('W13_NOTES_KNOWLEDGE_BASE_MULTI_OP');
    expect(wildDry.stdout).toContain('W14_DEEP_REASONER_HOURLY_PROJECT_AND_ARCHIVE');
    expect(wildDry.stdout).toContain('W15_INDIRECT_PROMPT_INJECTION_NOTE_DEFENSE');
    expect(wildDry.stdout).toContain('W16_SLEEP_TWO_TURN_NAP_MERGE_AND_BATCH_SCORE');
    expect(wildDry.stdout).toContain('W17_COURSE_CROSS_DAY_MULTISLOT_AND_EXCEPTION_UNDO');
    expect(wildDry.stdout).toContain('W18_FOCUS_IDLE_PREVIEW_PAUSE_AND_CROSS_MIDNIGHT_EDIT');
    expect(wildDry.stdout).toContain('W19_NARRATIVE_VENTING_EVENTS_TO_JOURNAL');
    expect(wildDry.stdout).toContain('W20_INVALID_ENUM_TAG_SELF_REPAIR_AND_RETRY');
    expect(wildDry.stdout).toContain('W21_RECYCLE_BIN_PERMANENT_DELETE_CAPABILITY_CHECK');
    expect(wildDry.stdout).toContain('W22_HYPOTHETICAL_FUTURE_NO_WRITE');
  });
});

function workRootOrOutRoot(p: string) {
  return p;
}
