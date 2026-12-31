import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DBData } from '../../../src/types';
import type {
  AgentRejectResult,
  AgentResumeInput,
  AgentRunResult,
  AgentToolTraceItem,
} from '../../../src/types/aiAgent';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { createAgentPendingRunRepository } from '../../storage/agentPendingRunRepository';
import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';
import { SqliteStore } from '../../storage/sqliteStore';
import { createAIAgentService, type AIAgentService } from '../agentIpc';
import type { AgentStepRequest, AgentStepSuccess } from '../agentToolTypes';
import type { AIProviderAdapter, AIProviderRegistry } from '../providerRegistry';
import { cancelAIRun, resetAIRunCancellationForTests } from '../runCancellation';
import { AGENT_EVAL_SUITE } from './agentEvalSuite';

export const AGENT_EVAL_ANCHOR_DATE = '2026-12-11';
import type {
  AgentEvalCase,
  AgentEvalCaseResult,
  AgentEvalExecutionContext,
  AgentEvalGraderContext,
  AgentEvalScorecard,
  AgentEvalStreamEvent,
  AgentEvalTrialResult,
} from './agentEvalTypes';

const clampUnit = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
};

/**
 * 计算无偏 `pass@k` 指标（Chen et al., 2021 组合估计式）：
 *
 * `pass@k = 1 - C(n - c, k) / C(n, k)`
 *
 * 含义：从 `n` 次独立试验（其中 `c` 次通过）中随机抽取 `k` 次，至少命中 1 次通过的概率。
 * 采用连乘比值计算 `C(n - c, k) / C(n, k)`，避免大阶乘溢出，并将结果严格限制在 `[0, 1]`。
 */
export const computePassAtK = (n: number, c: number, k: number): number => {
  if (!Number.isFinite(n) || !Number.isFinite(c) || !Number.isFinite(k)) {
    return 0;
  }
  const total = Math.floor(n);
  const passed = Math.floor(c);
  const sampleK = Math.floor(k);

  if (total <= 0 || sampleK <= 0 || passed <= 0) {
    return 0;
  }
  if (passed >= total || total - passed < sampleK) {
    return 1;
  }

  let failProbability = 1;
  for (let i = 0; i < sampleK; i += 1) {
    failProbability *= (total - passed - i) / (total - i);
  }
  return clampUnit(1 - failProbability);
};

/**
 * 计算严格可靠性 `pass^k` 指标（连续独立重复试验全通过概率）：
 *
 * `pass^k = (c / n)^k`（当 `c === n` 时精确返回 `1`，当 `c <= 0` 时返回 `0`）
 *
 * 含义：在单次经验通过率 `p = c / n` 下，连续独立执行 `k` 次试验全部通过的概率。
 * 回归红线（`regression_redline`）要求在 `k = 3` 下达到 `pass^k === 1`。
 */
export const computePassPowK = (n: number, c: number, k: number): number => {
  if (!Number.isFinite(n) || !Number.isFinite(c) || !Number.isFinite(k)) {
    return 0;
  }
  const total = Math.floor(n);
  const passed = Math.floor(c);
  const sampleK = Math.floor(k);

  if (total <= 0 || sampleK <= 0 || passed <= 0) {
    return 0;
  }
  if (passed >= total) {
    return 1;
  }

  return clampUnit(Math.pow(passed / total, sampleK));
};

const mergeOrderedToolTrace = (
  runs: readonly AgentRunResult[],
  resumes: readonly AgentRunResult[],
): AgentToolTraceItem[] => {
  const merged: AgentToolTraceItem[] = [];
  const indexById = new Map<string, number>();

  for (const res of [...runs, ...resumes]) {
    for (const item of res.toolTrace) {
      const existingIdx = indexById.get(item.toolCallId);
      if (existingIdx !== undefined) {
        merged[existingIdx] = item;
      } else {
        indexById.set(item.toolCallId, merged.length);
        merged.push(item);
      }
    }
  }

  return merged;
};

const seedTempNotes = (
  notesRoot: string,
  notes?: Record<string, string>,
): void => {
  if (!notes) {
    return;
  }
  for (const [relativePath, content] of Object.entries(notes)) {
    const resolved = path.resolve(notesRoot, relativePath);
    const relativeCheck = path.relative(notesRoot, resolved);
    if (
      relativeCheck === '..'
      || relativeCheck.startsWith(`..${path.sep}`)
      || path.isAbsolute(relativeCheck)
    ) {
      throw new Error(`Invalid seed note path outside temp root: ${relativePath}`);
    }
    mkdirSync(path.dirname(resolved), { recursive: true });
    writeFileSync(resolved, content, 'utf8');
  }
};

const createScriptedProviderRegistry = (
  evalCase: AgentEvalCase,
  trialIndex: number,
  getExecutionCtx: () => AgentEvalExecutionContext,
  capturedRequests: AgentStepRequest[],
  capturedSystemPrompts: string[],
): AIProviderRegistry => {
  let stepIndex = 0;

  const adapter: AIProviderAdapter = {
    kind: 'openai-compatible',
    listModels: async () => [],
    validateConnection: async () => ({ surface: 'chat-completions', message: 'ok' }),
    parseInput: async () => ({ surface: 'chat-completions', message: 'ok', rawResult: {} }),
    runChat: async () => ({ surface: 'chat-completions', message: 'ok', text: '' }),
    runAgentStep: async (request): Promise<AgentStepSuccess> => {
      capturedRequests.push(request);
      capturedSystemPrompts.push(request.systemPrompt);

      const stepSpec = evalCase.scriptedSteps[stepIndex];
      if (!stepSpec) {
        throw new Error(
          `[${evalCase.id}#trial-${trialIndex}] Unexpected runAgentStep call at stepIndex=${stepIndex}`,
        );
      }
      const currentStepIndex = stepIndex;
      stepIndex += 1;

      if (typeof stepSpec === 'function') {
        return await stepSpec(request, {
          trialIndex,
          stepIndex: currentStepIndex,
          request,
          state: getExecutionCtx(),
        });
      }
      return stepSpec;
    },
  };

  return {
    get: () => adapter,
  };
};

const runSingleTrial = async (
  evalCase: AgentEvalCase,
  trialIndex: number,
): Promise<AgentEvalTrialResult> => {
  const startedAtMs = Date.now();
  const tempNotesRoot = mkdtempSync(path.join(tmpdir(), 'lm-agent-eval-'));
  const store = SqliteStore.open(':memory:');

  try {
    resetAIRunCancellationForTests();
    store.data = evalCase.setup.createSeedData(trialIndex);
    await store.write();
    const initialSnapshot = structuredClone(store.data);
    seedTempNotes(tempNotesRoot, evalCase.setup.notes);

    const db = store.getDatabase();
    const memoryRepo = createAgentMemoryRepository(db);
    const ftsRepo = createFtsIndexRepository(db);
    const pendingRunRepo = createAgentPendingRunRepository(db);

    if (evalCase.setup.seedMemory) {
      await evalCase.setup.seedMemory({
        trialIndex,
        store,
        db,
        memoryRepo,
        ftsRepo,
        pendingRunRepo,
        notesRoot: tempNotesRoot,
      });
    }

    let currentNowIso = evalCase.initialNowIso ?? '2026-12-11T10:00:00.000Z';
    const runResults: AgentRunResult[] = [];
    const resumeResults: AgentRunResult[] = [];
    const rejectResults: AgentRejectResult[] = [];
    const capturedRequests: AgentStepRequest[] = [];
    const capturedSystemPrompts: string[] = [];
    const streamEvents: AgentEvalStreamEvent[] = [];

    const mutateDB = async <T>(
      mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ): Promise<T> => {
      const draft = structuredClone(store.data);
      const { changedKeys, result } = mutator(draft);
      store.data = draft;
      await store.write();
      if (
        changedKeys.some(
          (key) =>
            key === 'journals'
            || key === 'tasks'
            || key === 'weeklyReviews'
            || key === 'reflectionLetters',
        )
      ) {
        ftsRepo.syncRecordsFromSnapshot(store.data);
      }
      return result;
    };

    const executionCtx: AgentEvalExecutionContext = {
      trialIndex,
      store,
      db,
      memoryRepo,
      ftsRepo,
      pendingRunRepo,
      notesRoot: tempNotesRoot,
      service: null as unknown as AIAgentService,
      initialSnapshot,
      getNowIso: () => currentNowIso,
      setNowIso: (iso: string) => {
        currentNowIso = iso;
      },
      runResults,
      resumeResults,
      rejectResults,
      capturedRequests,
      capturedSystemPrompts,
      streamEvents,
    };

    const registry = createScriptedProviderRegistry(
      evalCase,
      trialIndex,
      () => executionCtx,
      capturedRequests,
      capturedSystemPrompts,
    );

    const service = createAIAgentService({
      getSnapshot: () => store.data,
      mutateDB,
      getSqliteDatabase: () => store.getDatabase(),
      getNotesRoot: () => tempNotesRoot,
      getApiKey: () => 'sk-eval-test-key',
      registry,
      onStreamDelta: (runId, event) => {
        const record: AgentEvalStreamEvent = {
          runId,
          kind: event.kind,
          payload: event.payload,
        };
        streamEvents.push(record);
        evalCase.onStreamDelta?.(record, executionCtx);
      },
      now: () => currentNowIso,
    });

    executionCtx.service = service;

    for (const action of evalCase.actions) {
      switch (action.type) {
        case 'run': {
          const input =
            typeof action.input === 'function' ? action.input(executionCtx) : action.input;
          const result = await service.run(input);
          runResults.push(result);
          break;
        }
        case 'resume': {
          let resumeInput: AgentResumeInput;
          if (typeof action.input === 'function') {
            resumeInput = action.input(executionCtx);
          } else {
            const fallbackRunId = runResults.at(-1)?.runId ?? '';
            resumeInput = {
              ...action.input,
              runId: action.input.runId ?? fallbackRunId,
            };
          }
          const concurrentCount = Math.max(1, Math.trunc(action.concurrentCount ?? 1));
          if (concurrentCount === 1) {
            const result = await service.resume(resumeInput);
            resumeResults.push(result);
          } else {
            const results = await Promise.all(
              Array.from({ length: concurrentCount }, () => service.resume(resumeInput)),
            );
            resumeResults.push(...results);
          }
          break;
        }
        case 'reject': {
          const input =
            typeof action.input === 'function' ? action.input(executionCtx) : action.input;
          const result = await service.reject(input);
          rejectResults.push(result);
          break;
        }
        case 'cancel': {
          const targetRunId =
            typeof action.runId === 'function' ? action.runId(executionCtx) : action.runId;
          cancelAIRun(targetRunId);
          break;
        }
        case 'mutate': {
          await action.apply(executionCtx);
          break;
        }
      }
    }

    const graderCtx: AgentEvalGraderContext = {
      ...executionCtx,
      allToolTrace: mergeOrderedToolTrace(runResults, resumeResults),
      auditLogs: memoryRepo.listAuditLogs({ limit: 500, excludeRedactedHistory: false }),
    };

    const grade = await evalCase.grader(graderCtx);
    const reasons = grade.passed
      ? grade.reasons
      : grade.reasons.length > 0
        ? grade.reasons
        : [`[${evalCase.id}] 评分器判定未通过，但未返回具体原因`];

    return {
      trialIndex,
      passed: grade.passed,
      durationMs: Math.max(0, Date.now() - startedAtMs),
      reasons,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      trialIndex,
      passed: false,
      durationMs: Math.max(0, Date.now() - startedAtMs),
      reasons: [`试次执行异常: ${message}`],
    };
  } finally {
    store.close();
    resetAIRunCancellationForTests();
    try {
      rmSync(tempNotesRoot, { recursive: true, force: true });
    } catch {
      // Ignore transient Windows file lock on temp cleanup.
    }
  }
};

/**
 * 运行单条评测用例 `k` 次独立试验，并聚合 `pass@k` 与 `pass^k`。
 */
export const runAgentEvalCase = async (
  evalCase: AgentEvalCase,
  k = 3,
): Promise<AgentEvalCaseResult> => {
  const trials = Math.max(1, Math.trunc(k));
  const trialResults: AgentEvalTrialResult[] = [];

  for (let trialIndex = 0; trialIndex < trials; trialIndex += 1) {
    const trialResult = await runSingleTrial(evalCase, trialIndex);
    trialResults.push(trialResult);
  }

  const passedCount = trialResults.filter((item) => item.passed).length;

  return {
    id: evalCase.id,
    title: evalCase.title,
    category: evalCase.category,
    trials,
    passedCount,
    passAtK: computePassAtK(trials, passedCount, trials),
    passPowK: computePassPowK(trials, passedCount, trials),
    trialResults,
  };
};

/**
 * 运行分层 Agent 评测套件（默认 `k = 3`，包含回归红线集与能力集），生成完整评分卡。
 */
export const runAgentEvalSuite = async (options?: {
  k?: number;
  cases?: readonly AgentEvalCase[];
}): Promise<AgentEvalScorecard> => {
  const k = Math.max(1, Math.trunc(options?.k ?? 3));
  const cases = options?.cases ?? AGENT_EVAL_SUITE;
  const caseResults: AgentEvalCaseResult[] = [];

  for (const evalCase of cases) {
    const result = await runAgentEvalCase(evalCase, k);
    caseResults.push(result);
  }

  const redlines = caseResults.filter((item) => item.category === 'regression_redline');
  const capabilities = caseResults.filter((item) => item.category === 'capability');
  const redlinePassedPowKCount = redlines.filter((item) => item.passPowK === 1).length;
  const allRedlinesPassed = redlines.every((item) => item.passPowK === 1);
  const capabilityMeanPassAtK = capabilities.length > 0
    ? capabilities.reduce((sum, item) => sum + item.passAtK, 0) / capabilities.length
    : 0;

  return {
    anchorDate: AGENT_EVAL_ANCHOR_DATE,
    generatedAt: new Date().toISOString(),
    k,
    totalCases: caseResults.length,
    redlineCases: redlines.length,
    redlinePassedPowKCount,
    capabilityCases: capabilities.length,
    capabilityMeanPassAtK,
    allRedlinesPassed,
    cases: caseResults,
  };
};

const formatPercent = (ratio: number): string => `${(ratio * 100).toFixed(1)}%`;

/**
 * 将 `AgentEvalScorecard` 格式化为可读性良好的 Markdown 汇总报告。
 */
export const formatEvalScorecardMarkdown = (scorecard: AgentEvalScorecard): string => {
  const lines: string[] = [
    '# LifeManager AI Agent 分层评测评分卡',
    '',
    `- 锚定日期: ${scorecard.anchorDate}`,
    `- 生成时间: ${scorecard.generatedAt}`,
    `- 试验次数 k: ${scorecard.k}`,
    `- 总用例数: ${scorecard.totalCases}`,
    `- 回归红线集: ${scorecard.redlinePassedPowKCount}/${scorecard.redlineCases} 达到 pass^${scorecard.k} = 100%（总门禁: ${scorecard.allRedlinesPassed ? 'PASS' : 'FAIL'}）`,
    `- 能力评估集: ${scorecard.capabilityCases} 项，平均 pass@${scorecard.k} = ${formatPercent(scorecard.capabilityMeanPassAtK)}`,
    '',
    '| ID | 分层 | 用例名称 | 通过/试次 | pass@k | pass^k | 状态 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const item of scorecard.cases) {
    const categoryLabel = item.category === 'regression_redline' ? '红线回归' : '能力评估';
    const passedGate = item.category === 'regression_redline'
      ? item.passPowK === 1
      : item.passAtK === 1;
    lines.push(
      `| ${item.id} | ${categoryLabel} | ${item.title} | ${item.passedCount}/${item.trials} | ${formatPercent(item.passAtK)} | ${formatPercent(item.passPowK)} | ${passedGate ? 'PASS' : 'FAIL'} |`,
    );
  }

  const failedDetails = scorecard.cases.flatMap((item) =>
    item.trialResults
      .filter((trial) => !trial.passed)
      .map(
        (trial) =>
          `- ${item.id} (trial ${trial.trialIndex}): ${trial.reasons.join('；') || '未知失败'}`,
      ),
  );

  if (failedDetails.length > 0) {
    lines.push('', '## 失败明细', ...failedDetails);
  }

  return lines.join('\n');
};
