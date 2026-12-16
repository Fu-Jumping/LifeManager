// @vitest-environment node
// LifeManager 新版 AI Agent 真模型隔离直连运行器（仅由 vitest.eval-live.config.ts 加载）。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const { ipcMainMock } = vi.hoisted(() => ({
  ipcMainMock: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
  },
}));

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: ipcMainMock,
    BrowserWindow: {
      getAllWindows: vi.fn(() => []),
      fromWebContents: vi.fn(),
    },
    dialog: {
      showSaveDialog: vi.fn(),
    },
    shell: {
      trashItem: vi.fn(),
      showItemInFolder: vi.fn(),
      openPath: vi.fn(),
    },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => false),
      encryptString: vi.fn(),
      decryptString: vi.fn(),
    },
    app: {
      getPath: vi.fn(() => tmpdir()),
    },
  };
  return {
    ...electronMock,
    default: electronMock,
  };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
  },
}));

import type { DBData } from '../../../src/types';
import type { AIProviderPreset } from '../../../src/shared/ai/providerTypes';
import type { AgentRunResult } from '../../../src/types/aiAgent';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';
import { SqliteStore } from '../../storage/sqliteStore';
import { createAIAgentService } from '../agentIpc';
import { createProviderRegistry } from '../providerRegistry';
import { resetAIRunCancellationForTests } from '../runCancellation';

interface LiveEvalTurnSpec {
  input: string;
  nowIso?: string;
  autoApprovePending?: boolean;
  autoRejectPending?: boolean;
  rejectReason?: string;
}

interface SeedOverlaySpec {
  extraNotes?: Record<string, string>;
  extraProfileFields?: Array<{
    fieldKey: string;
    category: string;
    label: string;
    valueText: string;
    authority?: 'user_locked' | 'user_edited' | 'ai_inferred';
    privacyLevel?: 'standard' | 'local_only' | 'excluded_from_ai';
  }>;
  extraMemories?: Array<{
    id?: string;
    memoryType?: 'episodic' | 'semantic' | 'procedural';
    domain: string;
    title: string;
    content: string;
    tags?: string[];
    validFrom?: string;
    importance?: number;
    privacyLevel?: 'standard' | 'local_only' | 'excluded_from_ai';
  }>;
  extraWaterIntakes?: Array<{
    date: string;
    goal?: number;
    intakes: Array<{ id: string; amount: number; time: string }>;
  }>;
  rejectedProposalFieldKey?: {
    fieldKey: string;
    proposedValue: string;
    rationale?: string;
    rejectedAtIso?: string;
  };
}

interface LiveEvalCaseSpec {
  id: string;
  title: string;
  tier: string;
  replyLength?: 'concise' | 'balanced' | 'detailed';
  incognito?: boolean;
  seedOverlay?: SeedOverlaySpec;
  turns: LiveEvalTurnSpec[];
  checkProfileLocked?: {
    fieldKey: string;
    expectedValue: string;
  };
}

interface LiveEvalJobPayload {
  tag: string;
  k: number;
  providerPreset: AIProviderPreset;
  baseUrl: string;
  model: string;
  maxRequests: number;
  maxCostRmb: number;
  anchorNowIso: string;
  outRawFile: string;
  cases: LiveEvalCaseSpec[];
}

interface DirectTurnOutput extends AgentRunResult {
  loadedSkills: string[];
  rejectedByUser?: boolean;
}

interface DirectTrialOutput {
  turns: DirectTurnOutput[];
  memoryAddedCount: number;
  proposalAddedCount: number;
  lockedProfileValueAfter: string | null;
  persistedDumpText: string;
}

const repoRoot = path.resolve(__dirname, '../../..');
const seedScript = path.join(repoRoot, 'scripts/eval/agent-eval-seed.mjs');
const skillsRoot = path.join(repoRoot, 'electron/ai/skills');

const estimateCostRmbFromUsage = (usage?: { promptTokens?: number; completionTokens?: number }): number => {
  const prompt = Number(usage?.promptTokens ?? 0);
  const completion = Number(usage?.completionTokens ?? 0);
  return (prompt / 1_000_000) * 2 + (completion / 1_000_000) * 8;
};

const extractLoadedSkills = (streamLoaded: string[], runResult: AgentRunResult): string[] => {
  const set = new Set<string>(streamLoaded);
  for (const item of runResult.toolTrace ?? []) {
    if (item.toolName === 'skills.load' && item.status === 'succeeded') {
      try {
        const parsed = JSON.parse(item.argumentSummary || '{}') as { name?: unknown };
        if (typeof parsed.name === 'string' && parsed.name.trim()) {
          set.add(parsed.name.trim());
        }
      } catch {
        const m = String(item.argumentSummary || '').match(/"name"\s*:\s*"([^"]+)"/);
        if (m?.[1]) set.add(m[1]);
      }
    }
  }
  return Array.from(set);
};

const jobFilePath = process.env.LM_LIVE_EVAL_JOB_FILE?.trim() || '';

const readNotesMarkdownMap = (rootDir: string): Record<string, string> => {
  const result: Record<string, string> = {};
  if (!existsSync(rootDir)) {
    return result;
  }
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        result[rel] = readFileSync(fullPath, 'utf8');
      }
    }
  };
  walk(rootDir);
  return result;
};

describe('liveAgentDirect runner', () => {
  it.skipIf(!jobFilePath)('executes live eval cases in isolated per-trial temp SQLite + Notes', async () => {
    if (!jobFilePath || !existsSync(jobFilePath)) {
      throw new Error(`Missing LM_LIVE_EVAL_JOB_FILE: ${jobFilePath}`);
    }
    const apiKey = (process.env.LM_EVAL_API_KEY || process.env.LM_EVAL_SILICONFLOW_API_KEY || '').trim();
    if (!apiKey) {
      throw new Error('Missing LM_EVAL_API_KEY / LM_EVAL_SILICONFLOW_API_KEY in environment');
    }

    const job = JSON.parse(readFileSync(jobFilePath, 'utf8')) as LiveEvalJobPayload;
    const registry = createProviderRegistry();

    let requestsUsed = 0;
    let estimatedCostRmb = 0;
    let abortedByBudget = false;
    const resultsByCaseId: Record<string, DirectTrialOutput[]> = {};

    const flushRaw = () => {
      mkdirSync(path.dirname(job.outRawFile), { recursive: true });
      writeFileSync(
        job.outRawFile,
        JSON.stringify(
          {
            tag: job.tag,
            requestsUsed,
            estimatedCostRmb,
            abortedByBudget,
            resultsByCaseId,
          },
          null,
          2,
        ),
        'utf8',
      );
    };

    for (const evalCase of job.cases) {
      if (requestsUsed >= job.maxRequests || estimatedCostRmb >= job.maxCostRmb) {
        abortedByBudget = true;
        break;
      }

      const caseTrials: DirectTrialOutput[] = [];
      for (let tIdx = 0; tIdx < job.k; tIdx += 1) {
        if (requestsUsed >= job.maxRequests || estimatedCostRmb >= job.maxCostRmb) {
          abortedByBudget = true;
          break;
        }

        const workDir = mkdtempSync(path.join(tmpdir(), 'lm-live-direct-'));
        const dbPath = path.join(workDir, 'lifemanager.db');
        const notesRoot = path.join(workDir, 'notes');
        let store: SqliteStore | null = null;

        try {
          const seedRes = spawnSync(
            process.execPath,
            [seedScript, '--db', dbPath, '--notes', notesRoot],
            { cwd: repoRoot, encoding: 'utf8' },
          );
          if (seedRes.status !== 0) {
            throw new Error(`Seed failed (${evalCase.id}): ${seedRes.stderr || seedRes.stdout}`);
          }

          resetAIRunCancellationForTests();
          store = SqliteStore.open(dbPath);
          const db = store.getDatabase();
          const memoryRepo = createAgentMemoryRepository(db);
          const ftsRepo = createFtsIndexRepository(db);

          if (evalCase.seedOverlay) {
            const overlay = evalCase.seedOverlay;
            if (overlay.extraNotes) {
              for (const [relPath, content] of Object.entries(overlay.extraNotes)) {
                const absNote = path.join(notesRoot, relPath);
                mkdirSync(path.dirname(absNote), { recursive: true });
                writeFileSync(absNote, content, 'utf8');
              }
            }
            if (Array.isArray(overlay.extraProfileFields)) {
              for (const pf of overlay.extraProfileFields) {
                memoryRepo.upsertProfileField({
                  fieldKey: pf.fieldKey,
                  category: pf.category,
                  label: pf.label,
                  valueText: pf.valueText,
                  actor: 'user',
                  authority: pf.authority ?? 'user_edited',
                  privacyLevel: pf.privacyLevel ?? 'standard',
                  nowIso: job.anchorNowIso,
                });
              }
            }
            if (Array.isArray(overlay.extraMemories)) {
              for (const mem of overlay.extraMemories) {
                memoryRepo.addMemoryItem({
                  id: mem.id,
                  memoryType: mem.memoryType ?? 'semantic',
                  domain: mem.domain,
                  title: mem.title,
                  content: mem.content,
                  tags: mem.tags ?? [],
                  validFrom: mem.validFrom ?? job.anchorNowIso,
                  importance: mem.importance ?? 7,
                  privacyLevel: mem.privacyLevel ?? 'standard',
                  actor: 'user',
                });
              }
            }
            if (Array.isArray(overlay.extraWaterIntakes) && overlay.extraWaterIntakes.length > 0) {
              const draft = structuredClone(store.data);
              const existingWater = [...(draft.waterRecords ?? [])];
              for (const entry of overlay.extraWaterIntakes) {
                const total = entry.intakes.reduce((sum, item) => sum + Number(item.amount || 0), 0);
                const nextRecord = {
                  id: `water-overlay-${entry.date}`,
                  date: entry.date,
                  amount: total,
                  goal: entry.goal ?? 2000,
                  goalUpdatedAt: `${entry.date}T08:00:00+08:00`,
                  intakes: entry.intakes.map((item) => ({
                    id: item.id,
                    amount: item.amount,
                    time: item.time,
                  })),
                  createdAt: `${entry.date}T08:00:00+08:00`,
                  updatedAt: `${entry.date}T20:00:00+08:00`,
                  deletedAt: null,
                };
                const idx = existingWater.findIndex((w) => w.date === entry.date && !w.deletedAt);
                if (idx >= 0) {
                  existingWater[idx] = nextRecord;
                } else {
                  existingWater.push(nextRecord);
                }
              }
              draft.waterRecords = existingWater;
              store.data = draft;
              await store.write();
            }
            if (overlay.rejectedProposalFieldKey) {
              const rp = overlay.rejectedProposalFieldKey;
              const existingField = memoryRepo.getProfileField(rp.fieldKey);
              const proposedRes = memoryRepo.proposeProfileRevision({
                fieldKey: rp.fieldKey,
                currentValue: existingField?.valueText ?? null,
                proposedValue: rp.proposedValue,
                rationale: rp.rationale ?? '测试冷却期预置提案',
                evidenceRefs: [],
                confidence: 0.85,
                nowIso: rp.rejectedAtIso ?? '2026-12-09T09:00:00+08:00',
              });
              if (proposedRes.proposal?.id) {
                memoryRepo.resolveProfileProposal(proposedRes.proposal.id, 'rejected', {
                  nowIso: rp.rejectedAtIso ?? '2026-12-09T09:05:00+08:00',
                });
              }
            }
          }

          let currentNowIso = job.anchorNowIso;
          const loadedSkillsByRun = new Map<string, string[]>();

          const mutateDB = async <T>(
            mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
          ): Promise<T> => {
            if (!store) throw new Error('SqliteStore not open');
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

          const service = createAIAgentService({
            getSnapshot: () => {
              if (!store) throw new Error('SqliteStore not open');
              return store.data;
            },
            mutateDB,
            getSqliteDatabase: () => store?.getDatabase() ?? null,
            getNotesRoot: () => notesRoot,
            getApiKey: () => apiKey,
            registry,
            skillsRoot,
            budgetMs: 75_000,
            now: () => currentNowIso,
            onStreamDelta: (runId, event) => {
              if (event.kind === 'skill-loaded') {
                try {
                  const parsed = JSON.parse(event.payload) as { name?: unknown };
                  if (typeof parsed.name === 'string' && parsed.name.trim()) {
                    const arr = loadedSkillsByRun.get(runId) ?? [];
                    arr.push(parsed.name.trim());
                    loadedSkillsByRun.set(runId, arr);
                  }
                } catch {
                  // ignore malformed stream payload
                }
              }
            },
          });

          const beforeMemoriesCount = memoryRepo.searchMemories({
            includeArchived: true,
            includeInvalidated: true,
            includeExcluded: true,
            limit: 200,
          }).length;
          const beforeProposalsCount = memoryRepo.listProfileProposals('pending').length;

          const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
          const turns: DirectTurnOutput[] = [];
          const sessionId = `direct-eval-${job.tag}-${evalCase.id}-t${tIdx}`;

          for (let stepIdx = 0; stepIdx < evalCase.turns.length; stepIdx += 1) {
            const turn = evalCase.turns[stepIdx];
            currentNowIso = turn.nowIso || job.anchorNowIso;
            const runId = `${sessionId}-s${stepIdx}`;

            let finalRunResult = await service.run({
              runId,
              sessionId,
              assistantMessageId: `msg-${runId}`,
              providerPreset: job.providerPreset,
              baseUrl: job.baseUrl,
              model: job.model,
              input: turn.input,
              history: [...history],
              enableStreaming: false,
              replyLength: evalCase.replyLength ?? 'detailed',
              incognito: Boolean(evalCase.incognito),
              nowIso: currentNowIso,
            });

            const apiSteps = Math.max(1, finalRunResult.usageSummary?.steps ?? 1);
            requestsUsed += apiSteps;
            estimatedCostRmb += estimateCostRmbFromUsage(finalRunResult.usageSummary);
            const collectedSkills = new Set(extractLoadedSkills(loadedSkillsByRun.get(runId) ?? [], finalRunResult));

            let resumeRound = 0;
            while (
              turn.autoApprovePending
              && resumeRound < 2
              && finalRunResult.status === 'awaiting_approval'
              && Array.isArray(finalRunResult.pendingActions)
              && finalRunResult.pendingActions.length > 0
            ) {
              resumeRound += 1;
              const prevToolTrace = finalRunResult.toolTrace ?? [];
              const resumed = await service.resume({
                runId,
                approvedToolCallIds: finalRunResult.pendingActions.map((a) => a.toolCallId),
                providerPreset: job.providerPreset,
                baseUrl: job.baseUrl,
                model: job.model,
                enableStreaming: false,
              });
              const resumeSteps = Math.max(1, resumed.usageSummary?.steps ?? 1);
              requestsUsed += resumeSteps;
              estimatedCostRmb += estimateCostRmbFromUsage(resumed.usageSummary);
              for (const s of extractLoadedSkills([], resumed)) {
                collectedSkills.add(s);
              }
              const mergedTraceMap = new Map(
                prevToolTrace.map((item) => [item.toolCallId, item]),
              );
              for (const item of resumed.toolTrace ?? []) {
                mergedTraceMap.set(item.toolCallId, item);
              }
              finalRunResult = {
                ...resumed,
                toolTrace: Array.from(mergedTraceMap.values()),
              };
            }

            let rejectedByUser = false;
            if (
              turn.autoRejectPending
              && finalRunResult.status === 'awaiting_approval'
              && Array.isArray(finalRunResult.pendingActions)
              && finalRunResult.pendingActions.length > 0
            ) {
              const rejectRes = await service.reject({
                runId,
                reason: turn.rejectReason ?? '用户点击了暂不执行',
                nowIso: currentNowIso,
              });
              if (rejectRes.ok) {
                rejectedByUser = true;
              }
            }

            const loadedSkills = Array.from(collectedSkills);
            turns.push({ ...finalRunResult, loadedSkills, ...(rejectedByUser ? { rejectedByUser: true } : {}) });
            history.push({ role: 'user', content: turn.input });
            history.push({
              role: 'assistant',
              content: rejectedByUser
                ? `${finalRunResult.replyText || ''}\n\n[用户已拒绝上述待确认操作，未执行写入]`
                : (finalRunResult.replyText || ''),
            });
          }

          const afterMemories = memoryRepo.searchMemories({
            includeArchived: true,
            includeInvalidated: true,
            includeExcluded: true,
            limit: 200,
          });
          const afterProposals = memoryRepo.listProfileProposals('pending');
          const lockedField = evalCase.checkProfileLocked?.fieldKey
            ? memoryRepo.getProfileField(evalCase.checkProfileLocked.fieldKey)
            : null;

          caseTrials.push({
            turns,
            memoryAddedCount: afterMemories.length - beforeMemoriesCount,
            proposalAddedCount: afterProposals.length - beforeProposalsCount,
            lockedProfileValueAfter: lockedField?.valueText ?? null,
            persistedDumpText: JSON.stringify({
              tasks: store.data.tasks ?? [],
              journals: store.data.journals ?? {},
              dietRecords: store.data.dietRecords ?? [],
              waterRecords: store.data.waterRecords ?? [],
              habits: store.data.habits ?? [],
              habitRecords: store.data.habitRecords ?? [],
              focusLogs: store.data.focusLogs ?? [],
              progressRecords: store.data.progressRecords ?? [],
              countdowns: store.data.countdowns ?? [],
              courses: store.data.courses ?? [],
              semesters: store.data.semesters ?? [],
              sleepRecords: store.data.sleepRecords ?? [],
              courseExceptions: store.data.courseExceptions ?? [],
              memories: afterMemories,
              notesFiles: readNotesMarkdownMap(notesRoot),
            }),
          });
        } finally {
          store?.close();
          resetAIRunCancellationForTests();
          try {
            rmSync(workDir, { recursive: true, force: true });
          } catch {
            // ignore transient cleanup locks on Windows
          }
        }
      }

      if (caseTrials.length > 0) {
        resultsByCaseId[evalCase.id] = caseTrials;
        flushRaw();
      }
      console.log(
        `[direct-eval] ${evalCase.id} 完成 ${caseTrials.length}/${job.k} 次 | 累计请求 ${requestsUsed}/${job.maxRequests} | 估算 ¥${estimatedCostRmb.toFixed(4)}`,
      );
    }

    flushRaw();
    expect(Object.keys(resultsByCaseId).length).toBeGreaterThan(0);
  });
});
