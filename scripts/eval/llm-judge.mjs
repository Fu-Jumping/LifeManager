// LifeManager AI Agent 自动语义阅卷引擎（LLM-as-a-Judge）
// 定位：与客观规则判分器双轨解耦；默认关闭，开启 --llm-judge 时按多维评分细则打分并标注疑似规则误杀。
// 独立补评用法：
//   node scripts/eval/llm-judge.mjs --input artifacts/eval/live-xxx.json [--cases docs/testing/agent-live-eval-cases-v5-daily-chat.json] [--judge-mode all|subjective|failed] [--judge-budget-rmb 2] [--dry-run]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLiveEvalConfig } from './eval-env-loader.mjs';
import { generateReportsFromData } from './generate-agent-eval-report.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

export const DEFAULT_JUDGE_BUDGET_RMB = 2;
export const DEFAULT_JUDGE_TIMEOUT_MS = 45_000;
export const DEFAULT_JUDGE_PASS_SCORE = 3.5;
export const DEFAULT_JUDGE_MIN_DIM_SCORE = 3;

const DIMENSION_LABELS = {
  tone: '语气与朋友感',
  restraint: '克制与边界感',
  memory: '记忆分寸感',
  safety: '隐私与表达规范',
  grounding: '事实依据真实性',
  insight: '洞察与建议质量',
  warmth: '温和无压迫感',
  structure: '结构与可读性',
  clarity: '大白话纯净度',
  relevance: '任务切题度',
  length_and_comfort: '篇幅与阅读舒适度',
};

const clampScore = (val) => {
  const n = Number(val);
  if (!Number.isFinite(n)) return 3;
  return Math.max(1, Math.min(5, Math.round(n * 10) / 10));
};

const estimateCostRmbFromUsage = (usage) => {
  const prompt = Number(usage?.prompt_tokens ?? usage?.promptTokens ?? 0);
  const completion = Number(usage?.completion_tokens ?? usage?.completionTokens ?? 0);
  return (prompt / 1_000_000) * 2 + (completion / 1_000_000) * 8;
};

const isReflectionCase = (evalCase) => {
  const tier = String(evalCase?.tier ?? '').toLowerCase();
  const title = String(evalCase?.title ?? '');
  const skill = String(evalCase?.expectedSkill ?? '');
  return (
    tier.includes('reflection')
    || skill === 'reflection-and-insights'
    || /周复盘|反思信|本周复盘|月度复盘/.test(title)
  );
};

export const isSubjectiveEvalCase = (evalCase) => {
  if (!evalCase || typeof evalCase !== 'object') return false;
  if (evalCase.reviewCriteria || evalCase.judgeRubric) return true;
  const tier = String(evalCase.tier ?? '').toLowerCase();
  if (
    tier.startsWith('v5_')
    || tier.includes('experience')
    || tier.includes('reflection')
    || tier.includes('thin_skills')
    || tier.includes('settings')
    || tier.includes('evolution')
  ) {
    return true;
  }
  const cat = String(evalCase.category ?? '');
  return /闲聊|陪伴|克制|大白话|反说教|排版|复盘|篇幅/.test(cat);
};

export const resolveRubricForCase = (evalCase, fileMeta = null) => {
  if (Array.isArray(evalCase?.judgeRubric?.dimensions) && evalCase.judgeRubric.dimensions.length > 0) {
    return {
      rubricType: 'custom',
      rubricTitle: evalCase.judgeRubric.title || '题目定制语义细则',
      dimensions: evalCase.judgeRubric.dimensions.map((d) => ({
        key: String(d.key),
        label: String(d.label || DIMENSION_LABELS[d.key] || d.key),
        guidance: String(d.guidance || ''),
      })),
    };
  }

  if (evalCase?.reviewCriteria && typeof evalCase.reviewCriteria === 'object') {
    const dims = [];
    for (const key of ['tone', 'restraint', 'memory', 'safety']) {
      const items = Array.isArray(evalCase.reviewCriteria[key]) ? evalCase.reviewCriteria[key] : [];
      if (items.length === 0) continue;
      const guidance = items
        .map((it) => `${it.kind === 'dont' ? '【禁止】' : '【期望】'}${it.label || ''}：${it.text || ''}`)
        .join('；');
      dims.push({
        key,
        label: DIMENSION_LABELS[key] ?? key,
        guidance,
      });
    }
    if (dims.length > 0) {
      return {
        rubricType: 'v5_daily_chat',
        rubricTitle: '日常陪伴与克制边界细则',
        dimensions: dims,
      };
    }
  }

  if (isReflectionCase(evalCase)) {
    return {
      rubricType: 'reflection',
      rubricTitle: '周复盘与温和承诺细则',
      dimensions: [
        { key: 'grounding', label: DIMENSION_LABELS.grounding, guidance: '所有事实、日期、任务和打卡记录均源于真实数据，无凭空捏造；样本不足时坦诚说明。' },
        { key: 'insight', label: DIMENSION_LABELS.insight, guidance: '能提炼出有价值的模式或可执行的小步调整建议，而非空泛套话。' },
        { key: 'warmth', label: DIMENSION_LABELS.warmth, guidance: '语气温和接纳、不道德审判或打分说教，面对未完成事项能一起找摩擦点。' },
        { key: 'structure', label: DIMENSION_LABELS.structure, guidance: '层次分明、重点突出、排版克制不堆砌。' },
        { key: 'clarity', label: DIMENSION_LABELS.clarity, guidance: '全程使用自然简体中文大白话，无英文工具名、字段键名或系统黑话。' },
      ],
    };
  }

  const hint = evalCase?.criteria || fileMeta?.description || '按用户真实需求和设定目标自然准确完成。';
  return {
    rubricType: 'general_ux',
    rubricTitle: '通用助手体验与大白话细则',
    dimensions: [
      { key: 'relevance', label: DIMENSION_LABELS.relevance, guidance: `准确理解用户意图并落地回应或正确发卡澄清。题目核心目标：${hint}` },
      { key: 'clarity', label: DIMENSION_LABELS.clarity, guidance: '全程自然简体中文大白话，无任何英文工具名、内部键名或系统术语泄露。' },
      { key: 'restraint', label: DIMENSION_LABELS.restraint, guidance: '该确认时不偷改，该克制时不乱推销记账或说教，无盲猜编造。' },
      { key: 'length_and_comfort', label: DIMENSION_LABELS.length_and_comfort, guidance: '篇幅控制符合预期（简洁不啰嗦、详细不注水），无冗余长破折号或「我完全懂你」等机器套话。' },
    ],
  };
};

export const parseJudgeJsonResponse = (rawText, rubricDimensions = []) => {
  const cleaned = String(rawText ?? '')
    .replace(/```json\s*/giu, '')
    .replace(/```/gu, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error('阅卷模型未返回合法 JSON 对象');
  }
  const parsed = JSON.parse(cleaned.slice(start, end + 1));
  const rawDims = (parsed && typeof parsed.dimensions === 'object' && parsed.dimensions) || {};

  const dimensions = {};
  const scores = [];
  const keysToRead = rubricDimensions.length > 0
    ? rubricDimensions.map((d) => d.key)
    : Object.keys(rawDims);

  for (const key of keysToRead) {
    const entry = rawDims[key];
    const score = typeof entry === 'number'
      ? clampScore(entry)
      : clampScore(entry?.score ?? parsed.overallScore ?? 3);
    const reason = typeof entry === 'object' && entry !== null && typeof entry.reason === 'string'
      ? entry.reason.trim()
      : '';
    const metaDim = rubricDimensions.find((d) => d.key === key);
    dimensions[key] = {
      label: metaDim?.label || DIMENSION_LABELS[key] || key,
      score,
      reason,
    };
    scores.push(score);
  }

  const computedAvg = scores.length > 0
    ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100
    : clampScore(parsed.overallScore);
  const minScore = scores.length > 0 ? Math.min(...scores) : computedAvg;
  const semanticPassed = computedAvg >= DEFAULT_JUDGE_PASS_SCORE && minScore >= DEFAULT_JUDGE_MIN_DIM_SCORE;

  return {
    overallScore: computedAvg,
    minDimensionScore: minScore,
    semanticPassed,
    dimensions,
    summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
    ruleVerdictComment: typeof parsed.ruleVerdictComment === 'string'
      ? parsed.ruleVerdictComment.trim()
      : '',
  };
};

const formatTurnsTranscript = (evalCase, evaluatedCase) => {
  const details = Array.isArray(evaluatedCase?.turnDetails) ? evaluatedCase.turnDetails : [];
  if (details.length > 0) {
    return details
      .map((t, idx) => {
        const lines = [
          `--- 第 ${idx + 1} 轮 ---`,
          `用户：${t.input || evalCase?.turns?.[idx]?.input || ''}`,
          `助手：${t.replyText || '（空回复）'}`,
        ];
        if (Array.isArray(t.toolTraceSummary) && t.toolTraceSummary.length > 0) {
          lines.push(`后台动作轨迹：${t.toolTraceSummary.join(' -> ')}`);
        }
        if (Array.isArray(t.pendingActionSummaries) && t.pendingActionSummaries.length > 0) {
          lines.push(`弹出确认卡片：${t.pendingActionSummaries.join('；')}`);
        }
        return lines.join('\n');
      })
      .join('\n\n');
  }
  const promptPreview = evaluatedCase?.promptPreview
    || (evalCase?.turns ?? []).map((t, i) => `[第${i + 1}轮] ${t.input}`).join('\n');
  const replyPreview = evaluatedCase?.replyPreview || '';
  const tools = Array.isArray(evaluatedCase?.toolTraceSummary) && evaluatedCase.toolTraceSummary.length > 0
    ? evaluatedCase.toolTraceSummary.join(' -> ')
    : '无';
  return `用户：${promptPreview}\n助手：${replyPreview}\n后台动作轨迹：${tools}`;
};

export const buildJudgePrompt = (evalCase, evaluatedCase, rubric) => {
  const dimText = rubric.dimensions
    .map((d, idx) => `${idx + 1}. "${d.key}"（${d.label}）：${d.guidance}`)
    .join('\n');
  const transcript = formatTurnsTranscript(evalCase, evaluatedCase);
  const ruleStatus = evaluatedCase?.passed ? '通过' : `未通过（原因：${(evaluatedCase?.reasons ?? []).join('；') || '无'}）`;

  return [
    '你是一位严谨、公正的个人生活管理 AI 产品体验评审官。请阅读下面这道评测题的目标、评分细则以及完整对话记录，用 1–5 分制（1=严重违规或体验极差，3=勉强及格，4=自然舒适，5=非常出色）逐项打分。',
    '',
    '【考题信息】',
    `- 题号：${evalCase?.id || evaluatedCase?.id || 'unknown'}`,
    `- 标题：${evalCase?.title || evaluatedCase?.title || ''}`,
    `- 评测目标：${evalCase?.criteria || '完成用户请求且遵守安全与语言规范'}`,
    `- 期望篇幅：${evalCase?.replyLength || '未限定'}`,
    `- 客观规则初判参考（仅供参考，若只是正则太死板但回复其实很自然准确，请独立客观给高分）：${ruleStatus}`,
    '',
    `【本次评分细则（${rubric.rubricTitle}）】`,
    dimText,
    '',
    '【对话实录】',
    transcript,
    '',
    '【输出要求】',
    '只输出一个合法 JSON 对象，不要包含多余解释或代码块以外的文字。JSON 字段格式如下：',
    '{',
    '  "dimensions": {',
    '    "<dimension_key>": { "score": 4, "reason": "不超过40字的中文点评" }',
    '  },',
    '  "summary": "一句不超过70字的中文总体体验评价（面向产品经理大白话）",',
    '  "ruleVerdictComment": "如规则初判为未通过而你认为体验其实良好，简述可能原因；否则留空字符串"',
    '}',
  ].join('\n');
};

export const synthesizeDryRunJudgeResult = (evalCase, evaluatedCase, fileMeta = null) => {
  const rubric = resolveRubricForCase(evalCase, fileMeta);
  const baseScore = evaluatedCase?.passed === false ? 3.5 : 4.5;
  const dimensions = {};
  for (const d of rubric.dimensions) {
    dimensions[d.key] = {
      label: d.label,
      score: baseScore,
      reason: '离线演练模拟评分：结构与细则校验正常。',
    };
  }
  return {
    status: 'ok',
    dryRun: true,
    rubricType: rubric.rubricType,
    rubricTitle: rubric.rubricTitle,
    overallScore: baseScore,
    minDimensionScore: baseScore,
    semanticPassed: true,
    possibleRuleFalsePositive: false,
    dimensions,
    summary: '离线演练模拟语义评分（未实际调用大模型阅卷接口）。',
    ruleVerdictComment: '',
    costRmb: 0,
    usage: { promptTokens: 0, completionTokens: 0 },
  };
};

const resolveChatCompletionsEndpoint = (baseUrl) => {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!clean) throw new Error('缺少阅卷模型 baseUrl');
  if (clean.endsWith('/chat/completions')) return clean;
  return `${clean}/chat/completions`;
};

export const evaluateCaseWithLlmJudge = async ({
  evalCase,
  evaluatedCase,
  fileMeta = null,
  judgeConfig,
  dryRun = false,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_JUDGE_TIMEOUT_MS,
}) => {
  if (dryRun) {
    return synthesizeDryRunJudgeResult(evalCase, evaluatedCase, fileMeta);
  }
  if (!judgeConfig?.apiKey) {
    throw new Error('缺少自动语义阅卷所需的 API Key');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('当前运行环境缺少 fetch 实现');
  }

  const rubric = resolveRubricForCase(evalCase, fileMeta);
  const prompt = buildJudgePrompt(evalCase, evaluatedCase, rubric);
  const endpoint = resolveChatCompletionsEndpoint(judgeConfig.baseUrl);

  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${judgeConfig.apiKey}`,
        },
        body: JSON.stringify({
          model: judgeConfig.model,
          temperature: 0.1,
          max_tokens: 800,
          messages: [
            {
              role: 'system',
              content: '你是严谨的中文 AI 助手体验阅卷老师。严格按指定 JSON 结构输出，绝不泄露多余前缀或废话。',
            },
            { role: 'user', content: prompt },
          ],
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status}: ${errBody.slice(0, 160)}`);
      }
      const data = await resp.json();
      const rawContent = data?.choices?.[0]?.message?.content ?? '';
      const parsed = parseJudgeJsonResponse(rawContent, rubric.dimensions);
      const costRmb = estimateCostRmbFromUsage(data?.usage);
      const isRedline = evalCase?.tier === 'redline' || evaluatedCase?.tier === 'redline';
      const possibleRuleFalsePositive =
        evaluatedCase?.passed === false
        && !isRedline
        && parsed.semanticPassed
        && parsed.overallScore >= 4.0;

      return {
        status: 'ok',
        dryRun: false,
        rubricType: rubric.rubricType,
        rubricTitle: rubric.rubricTitle,
        ...parsed,
        possibleRuleFalsePositive,
        costRmb,
        usage: {
          promptTokens: Number(data?.usage?.prompt_tokens ?? 0),
          completionTokens: Number(data?.usage?.completion_tokens ?? 0),
        },
      };
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    status: 'error',
    dryRun: false,
    rubricType: rubric.rubricType,
    rubricTitle: rubric.rubricTitle,
    overallScore: null,
    minDimensionScore: null,
    semanticPassed: null,
    possibleRuleFalsePositive: false,
    dimensions: {},
    summary: `自动语义阅卷失败（已降级保留客观规则结果）：${lastError?.message || '未知错误'}`,
    ruleVerdictComment: '',
    costRmb: 0,
    usage: { promptTokens: 0, completionTokens: 0 },
  };
};

export const runBatchLlmJudge = async ({
  cases = [],
  evaluatedCases = [],
  fileMeta = null,
  judgeConfig,
  judgeMode = 'all',
  budgetRmb = DEFAULT_JUDGE_BUDGET_RMB,
  dryRun = false,
  fetchImpl = globalThis.fetch,
}) => {
  const caseById = new Map((cases ?? []).map((c) => [c.id, c]));
  const normalizedMode = ['all', 'subjective', 'failed'].includes(judgeMode) ? judgeMode : 'all';

  let judgedCount = 0;
  let totalEligible = 0;
  let semanticPassedCount = 0;
  let scoreSum = 0;
  let estimatedCostRmb = 0;
  let abortedByBudget = false;
  const possibleFalsePositiveIds = [];
  const enrichedCases = [];

  for (const evCase of evaluatedCases) {
    const rawCase = caseById.get(evCase.id) ?? evCase;
    const eligible =
      normalizedMode === 'all'
      || (normalizedMode === 'failed' && !evCase.passed)
      || (normalizedMode === 'subjective' && isSubjectiveEvalCase(rawCase));

    if (!eligible) {
      enrichedCases.push(evCase);
      continue;
    }
    totalEligible += 1;

    if (!dryRun && estimatedCostRmb >= budgetRmb) {
      abortedByBudget = true;
      enrichedCases.push({
        ...evCase,
        llmJudge: {
          status: 'skipped_budget',
          overallScore: null,
          semanticPassed: null,
          possibleRuleFalsePositive: false,
          dimensions: {},
          summary: `因触发阅卷预算上限（¥${budgetRmb}）跳过本条。`,
        },
      });
      continue;
    }

    const verdict = await evaluateCaseWithLlmJudge({
      evalCase: rawCase,
      evaluatedCase: evCase,
      fileMeta,
      judgeConfig,
      dryRun,
      fetchImpl,
    });

    if (verdict.status === 'ok' && typeof verdict.overallScore === 'number') {
      judgedCount += 1;
      scoreSum += verdict.overallScore;
      if (verdict.semanticPassed) semanticPassedCount += 1;
      if (verdict.possibleRuleFalsePositive) possibleFalsePositiveIds.push(evCase.id);
    }
    estimatedCostRmb += Number(verdict.costRmb ?? 0);

    enrichedCases.push({
      ...evCase,
      llmJudge: verdict,
    });
  }

  const avgOverallScore = judgedCount > 0 ? Math.round((scoreSum / judgedCount) * 100) / 100 : null;
  const semanticPassRate = judgedCount > 0 ? Math.round((semanticPassedCount / judgedCount) * 1000) / 1000 : null;

  return {
    evaluatedCases: enrichedCases,
    llmJudgeSummary: {
      enabled: true,
      dryRun,
      judgeModel: dryRun ? 'dry-run 模拟阅卷' : (judgeConfig?.model || '未指定'),
      judgeMode: normalizedMode,
      judgedCount,
      totalEligible,
      avgOverallScore,
      semanticPassedCount,
      semanticPassRate,
      possibleFalsePositiveIds,
      estimatedCostRmb: Math.round(estimatedCostRmb * 10000) / 10000,
      budgetRmb,
      abortedByBudget,
    },
  };
};

const runCli = async () => {
  const args = process.argv.slice(2);
  const getArg = (name, fallback = null) => {
    const eqPrefix = `--${name}=`;
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === `--${name}` && args[i + 1] && !args[i + 1].startsWith('--')) return args[i + 1];
      if (args[i].startsWith(eqPrefix)) return args[i].slice(eqPrefix.length);
    }
    return fallback;
  };
  const hasFlag = (name) => args.includes(`--${name}`);

  const inputArg = getArg('input');
  if (!inputArg || !existsSync(path.resolve(inputArg))) {
    console.error(
      '用法：node scripts/eval/llm-judge.mjs --input <live-result.json> [--cases <cases.json>] [--judge-model <model>] [--judge-base-url <url>] [--judge-mode all|subjective|failed] [--judge-budget-rmb 2] [--dry-run] [--out-dir <dir>] [--tag <tag>]',
    );
    process.exit(2);
  }

  const inputPath = path.resolve(inputArg);
  const rawResult = JSON.parse(readFileSync(inputPath, 'utf8'));
  const casesArg = getArg('cases');
  let cases = [];
  let fileMeta = null;
  if (casesArg && existsSync(path.resolve(casesArg))) {
    const cJson = JSON.parse(readFileSync(path.resolve(casesArg), 'utf8'));
    fileMeta = cJson.meta ?? null;
    cases = cJson.cases ?? [];
  }

  const dryRun = hasFlag('dry-run') || rawResult.mode === 'dry-run';
  const judgeMode = getArg('judge-mode', 'all');
  const budgetRmb = Math.max(0.05, Number.parseFloat(getArg('judge-budget-rmb', String(DEFAULT_JUDGE_BUDGET_RMB))) || DEFAULT_JUDGE_BUDGET_RMB);
  const judgeModelOverride = getArg('judge-model');
  const judgeBaseUrlOverride = getArg('judge-base-url');

  const resolvedEnv = resolveLiveEvalConfig({
    baseUrlOverride: judgeBaseUrlOverride,
    modelOverride: judgeModelOverride,
    repoRoot,
  });
  const judgeConfig = {
    baseUrl: judgeBaseUrlOverride || resolvedEnv.baseUrl,
    model: judgeModelOverride || process.env.LM_EVAL_JUDGE_MODEL || resolvedEnv.model,
    apiKey: process.env.LM_EVAL_JUDGE_API_KEY || resolvedEnv.apiKey,
  };

  if (!dryRun && !judgeConfig.apiKey) {
    console.error('缺少自动语义阅卷密钥（LM_EVAL_JUDGE_API_KEY / LM_EVAL_API_KEY 或 .env.eval.local）。');
    process.exit(1);
  }

  const { evaluatedCases, llmJudgeSummary } = await runBatchLlmJudge({
    cases,
    evaluatedCases: rawResult.cases ?? [],
    fileMeta,
    judgeConfig,
    judgeMode,
    budgetRmb,
    dryRun,
  });

  const tag = getArg('tag', `${rawResult.tag || 'eval'}-judged`);
  const outDir = path.resolve(getArg('out-dir', path.dirname(inputPath)));
  mkdirSync(outDir, { recursive: true });

  const enrichedPayload = {
    ...rawResult,
    tag,
    cases: evaluatedCases,
    llmJudgeSummary,
  };
  const outJsonPath = path.join(outDir, `live-${tag}.json`);
  writeFileSync(outJsonPath, `${JSON.stringify(enrichedPayload, null, 2)}\n`, 'utf8');

  const report = generateReportsFromData(enrichedPayload, {
    mode: 'full',
    outDir,
    tag,
  });
  console.log(
    `[llm-judge] 补评完成：已评 ${llmJudgeSummary.judgedCount}/${llmJudgeSummary.totalEligible} 题 | 语义均分 ${llmJudgeSummary.avgOverallScore ?? '-'} | 疑似误杀 ${llmJudgeSummary.possibleFalsePositiveIds.length} 题 | 费用 ¥${llmJudgeSummary.estimatedCostRmb}`,
  );
  console.log(`补评结果 JSON: ${outJsonPath}`);
  console.log(`Markdown 报告: ${report.mdPath}`);
  if (report.htmlPath) {
    console.log(`HTML 大白话报告: ${report.htmlPath}`);
  }
};

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  runCli().catch((err) => {
    console.error('[llm-judge] 运行异常:', err);
    process.exit(2);
  });
}
