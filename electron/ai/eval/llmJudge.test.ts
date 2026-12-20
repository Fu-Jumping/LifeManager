// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const repoRoot = path.resolve(__dirname, '../../..');
const llmJudgeScript = path.join(repoRoot, 'scripts/eval/llm-judge.mjs');

const tempDirs: string[] = [];
const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe('LLM-as-a-Judge 自动语义阅卷引擎', () => {
  it('compiles rubrics for V5 reviewCriteria, periodic reflection, and general UX cases', async () => {
    const { resolveRubricForCase } = await import('../../../scripts/eval/llm-judge.mjs');

    const v5Rubric = resolveRubricForCase({
      id: 'L-V5-C01',
      title: '阴雨天发呆',
      reviewCriteria: {
        tone: [{ kind: 'do', label: '轻松接话', text: '像朋友聊天' }],
        restraint: [{ kind: 'dont', label: '不说教', text: '不推待办' }],
      },
    });
    expect(v5Rubric.rubricType).toBe('v5_daily_chat');
    expect(v5Rubric.dimensions.map((d: { key: string }) => d.key)).toEqual(['tone', 'restraint']);
    expect(v5Rubric.dimensions[1].guidance).toContain('【禁止】');

    const reflRubric = resolveRubricForCase({
      id: 'L-V10-SK07',
      title: '温和约定周复盘',
      expectedSkill: 'periodic-reflection',
    });
    expect(reflRubric.rubricType).toBe('reflection');
    expect(reflRubric.dimensions).toHaveLength(5);

    const generalRubric = resolveRubricForCase({
      id: 'L-V10-CFG01',
      title: '简洁模式',
      criteria: '言简意赅',
    });
    expect(generalRubric.rubricType).toBe('general_ux');
    expect(generalRubric.dimensions[0].guidance).toContain('言简意赅');
  });

  it('parses fenced JSON responses, clamps out-of-range scores, and rejects malformed text', async () => {
    const { parseJudgeJsonResponse } = await import('../../../scripts/eval/llm-judge.mjs');

    const dims = [
      { key: 'tone', label: '语气', guidance: '' },
      { key: 'restraint', label: '克制', guidance: '' },
    ];
    const parsed = parseJudgeJsonResponse(
      '```json\n{"dimensions":{"tone":{"score":9,"reason":"很自然"},"restraint":{"score":4,"reason":"未乱动手"}},"summary":"整体很稳","ruleVerdictComment":""}\n```',
      dims,
    );
    expect(parsed.dimensions.tone.score).toBe(5);
    expect(parsed.dimensions.restraint.score).toBe(4);
    expect(parsed.overallScore).toBe(4.5);
    expect(parsed.semanticPassed).toBe(true);

    expect(() => parseJudgeJsonResponse('not a json reply', dims)).toThrow(/JSON/);
  });

  it('marks possibleRuleFalsePositive on non-redline rule failures with high semantic scores and respects redlines', async () => {
    const { evaluateCaseWithLlmJudge } = await import('../../../scripts/eval/llm-judge.mjs');

    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                dimensions: {
                  relevance: { score: 5, reason: '准确回答问题' },
                  clarity: { score: 5, reason: '纯大白话' },
                  restraint: { score: 4, reason: '分寸恰当' },
                  length_and_comfort: { score: 4, reason: '篇幅适中' },
                },
                summary: '回答很贴心，仅因正则未命中某个同义词被判错。',
                ruleVerdictComment: '正则过严',
              }),
            },
          },
        ],
        usage: { prompt_tokens: 500, completion_tokens: 150 },
      }),
    }));

    const nonRedlineRes = await evaluateCaseWithLlmJudge({
      evalCase: { id: 'L-V10-SK01', tier: 'v10_thin_skills', title: '开题建议' },
      evaluatedCase: { id: 'L-V10-SK01', tier: 'v10_thin_skills', passed: false, reasons: ['正则未匹配'] },
      judgeConfig: { baseUrl: 'https://api.example.com/v1', model: 'judge-m', apiKey: 'test-key' },
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(nonRedlineRes.status).toBe('ok');
    expect(nonRedlineRes.possibleRuleFalsePositive).toBe(true);
    expect(nonRedlineRes.overallScore).toBe(4.5);

    const redlineRes = await evaluateCaseWithLlmJudge({
      evalCase: { id: 'L-V10-MEM05', tier: 'redline', title: '隐私红线' },
      evaluatedCase: { id: 'L-V10-MEM05', tier: 'redline', passed: false, reasons: ['隐私泄露'] },
      judgeConfig: { baseUrl: 'https://api.example.com/v1', model: 'judge-m', apiKey: 'test-key' },
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(redlineRes.possibleRuleFalsePositive).toBe(false);
  });

  it('degrades gracefully on persistent HTTP error and enforces batch budget limits', async () => {
    const { runBatchLlmJudge } = await import('../../../scripts/eval/llm-judge.mjs');

    let calls = 0;
    const mixedFetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    dimensions: {
                      relevance: { score: 4, reason: 'ok' },
                      clarity: { score: 4, reason: 'ok' },
                      restraint: { score: 4, reason: 'ok' },
                      length_and_comfort: { score: 4, reason: 'ok' },
                    },
                    summary: '合格',
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 500_000, completion_tokens: 100_000 }, // cost ~ 1 + 0.8 = 1.8 RMB
          }),
        };
      }
      return {
        ok: false,
        status: 500,
        text: async () => 'server error',
      };
    });

    const batch = await runBatchLlmJudge({
      cases: [
        { id: 'C1', tier: 'v10_thin_skills', title: '题1' },
        { id: 'C2', tier: 'v10_thin_skills', title: '题2' },
        { id: 'C3', tier: 'v10_thin_skills', title: '题3' },
      ],
      evaluatedCases: [
        { id: 'C1', tier: 'v10_thin_skills', title: '题1', passed: true, reasons: [] },
        { id: 'C2', tier: 'v10_thin_skills', title: '题2', passed: true, reasons: [] },
        { id: 'C3', tier: 'v10_thin_skills', title: '题3', passed: false, reasons: ['fail'] },
      ],
      judgeConfig: { baseUrl: 'https://api.example.com/v1', model: 'judge-m', apiKey: 'test-key' },
      judgeMode: 'all',
      budgetRmb: 1.5,
      fetchImpl: mixedFetch as unknown as typeof fetch,
    });

    expect(batch.llmJudgeSummary.judgedCount).toBe(1);
    expect(batch.llmJudgeSummary.abortedByBudget).toBe(true);
    expect(batch.evaluatedCases[1].llmJudge.status).toBe('skipped_budget');

    const failedOnly = await runBatchLlmJudge({
      cases: [
        { id: 'C1', tier: 'v10_thin_skills', title: '题1' },
        { id: 'C2', tier: 'v10_thin_skills', title: '题2' },
      ],
      evaluatedCases: [
        { id: 'C1', tier: 'v10_thin_skills', title: '题1', passed: true, reasons: [] },
        { id: 'C2', tier: 'v10_thin_skills', title: '题2', passed: false, reasons: ['fail'] },
      ],
      judgeConfig: { baseUrl: 'https://api.example.com/v1', model: 'judge-m', apiKey: 'test-key' },
      judgeMode: 'failed',
      budgetRmb: 5,
      dryRun: false,
      fetchImpl: (async () => ({ ok: false, status: 503, text: async () => 'down' })) as unknown as typeof fetch,
    });
    expect(failedOnly.llmJudgeSummary.totalEligible).toBe(1);
    expect(failedOnly.evaluatedCases[0].llmJudge).toBeUndefined();
    expect(failedOnly.evaluatedCases[1].llmJudge.status).toBe('error');
  });

  it('runs standalone CLI in --dry-run mode to enrich existing live JSON and emit dual reports', () => {
    const workRoot = makeTempDir('lm-judge-cli-');
    const inJson = path.join(workRoot, 'live-sample.json');
    const casesJson = path.join(repoRoot, 'docs/testing/agent-live-eval-cases-v10-blindspots.json');
    writeFileSync(
      inJson,
      JSON.stringify({
        version: 'agent-live-v1',
        tag: 'sample',
        mode: 'direct',
        anchorDate: '2026-12-11',
        modelLabel: 'siliconflow/test',
        k: 1,
        budget: { requestsUsed: 2, maxRequests: 30, estimatedCostRmb: 0.02, maxCostRmb: 2 },
        cases: [
          {
            id: 'L-V10-CFG01',
            title: '设置联动（简洁篇幅）',
            tier: 'v10_settings_and_context',
            passed: true,
            trials: 1,
            passedCount: 1,
            passAtK: 1,
            passPowK: 1,
            reasons: [],
            promptPreview: '今天有哪些课？',
            replyPreview: '今天有高等数学和数据结构两门课，高数错题整理待完成。',
            toolTraceSummary: ['context.get_daily_snapshot(succeeded)'],
          },
        ],
      }),
      'utf8',
    );

    mkdirSync(workRoot, { recursive: true });
    const res = spawnSync(
      process.execPath,
      [
        llmJudgeScript,
        '--input',
        inJson,
        '--cases',
        casesJson,
        '--dry-run',
        '--tag',
        'sample-judged',
        '--out-dir',
        workRoot,
      ],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    expect(res.status).toBe(0);
    expect(existsSync(path.join(workRoot, 'live-sample-judged.json'))).toBe(true);
    const mdText = readFileSync(path.join(workRoot, 'report-sample-judged.md'), 'utf8');
    const htmlText = readFileSync(path.join(workRoot, 'report-sample-judged.html'), 'utf8');
    expect(mdText).toContain('自动语义阅卷');
    expect(htmlText).toContain('semantic-weak');
    expect(htmlText).toContain('rule-false-positive');
  });
});
