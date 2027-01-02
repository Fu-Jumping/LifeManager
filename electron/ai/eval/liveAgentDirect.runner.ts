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

import type { DBData, Task } from '../../../src/types';
import type { AIProviderPreset } from '../../../src/shared/ai/providerTypes';
import type { AgentActiveViewContext, AgentRunResult } from '../../../src/types/aiAgent';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';
import { SqliteStore } from '../../storage/sqliteStore';
import { createFocusSessionRuntime, type FocusSessionRuntime } from '../../focusSessionRuntime';
import { estimateConversationTokens } from '../agent/contextHygiene';
import { createAIAgentService } from '../agentIpc';
import { createProviderRegistry } from '../providerRegistry';
import { resetAIRunCancellationForTests } from '../runCancellation';
import { createAiSecretStore } from '../secretStore';
import { createAIWebSearchService, type AIWebSearchService } from '../webSearch';

interface LiveEvalTurnSpec {
  input: string;
  nowIso?: string;
  activeViewContext?: AgentActiveViewContext;
  autoApprovePending?: boolean;
  autoRejectPending?: boolean;
  rejectReason?: string;
  autoUndoToolNames?: string[];
  autoUndoIndices?: number[];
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
  extraJournals?: Record<string, {
    lifeLog?: string;
    dailySummary?: string;
    mood?: string;
    tomorrowPlans?: string[];
  }>;
  extraTasks?: Array<{
    id: string;
    title: string;
    date?: string;
    planDate?: string;
    dateMode?: 'single' | 'range' | 'recurring';
    recurringRule?: Task['recurringRule'];
    status?: 'todo' | 'completed';
    notes?: string;
    priority?: string;
  }>;
  extraWeeklyReviews?: Array<{
    id: string;
    startDate: string;
    endDate: string;
    content: string;
  }>;
  extraCommitments?: Array<{
    id?: string;
    title: string;
    content: string;
    tags?: string[];
    validFrom?: string;
    importance?: number;
    privacyLevel?: 'standard' | 'local_only' | 'excluded_from_ai';
  }>;
  rejectedProposalFieldKey?: {
    fieldKey: string;
    proposedValue: string;
    rationale?: string;
    rejectedAtIso?: string;
  };
}

interface WebSearchMockSpec {
  enabled: boolean;
  provider?: 'tavily' | 'native';
  hasApiKey?: boolean;
  mode?: 'results' | 'empty' | 'http_401' | 'http_500' | 'timeout' | 'network_error';
  results?: Array<{ title: string; url: string; content: string }>;
  answer?: string;
}

interface LiveEvalCaseSpec {
  id: string;
  title: string;
  tier: string;
  emptyDb?: boolean;
  anchorNowIso?: string;
  replyLength?: 'concise' | 'balanced' | 'detailed';
  enableStreaming?: boolean;
  reasoningEffort?: 'low' | 'medium' | 'high';
  activeViewContext?: AgentActiveViewContext;
  incognito?: boolean;
  webSearchMock?: WebSearchMockSpec;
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
  enableStreaming?: boolean;
  reasoningEffort?: 'low' | 'medium' | 'high';
  maxRequests: number;
  maxCostRmb: number;
  anchorNowIso: string;
  outRawFile: string;
  cases: LiveEvalCaseSpec[];
}

interface DirectUndoResultItem {
  toolName: string;
  undoToken: string;
  ok: boolean;
  message: string;
}

interface DirectTurnOutput extends AgentRunResult {
  loadedSkills: string[];
  streamedText?: string;
  rejectedByUser?: boolean;
  undoResults?: DirectUndoResultItem[];
  preRunEstimatedTokens?: number;
  historyMessageCount?: number;
  compactionLikelyTriggered?: boolean;
  webSearchCallCount?: number;
}

interface DirectTrialOutput {
  turns: DirectTurnOutput[];
  memoryAddedCount: number;
  proposalAddedCount: number;
  lockedProfileValueAfter: string | null;
  persistedDumpText: string;
  capturedWebQueries?: string[];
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

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const isRateLimitedRunResult = (result: AgentRunResult): boolean => {
  if (result.ok !== false && result.status !== 'error') {
    return false;
  }
  const code = String(result.error?.code ?? '').toLowerCase();
  const msg = String(result.error?.message ?? '');
  return (
    code.includes('rate')
    || code.includes('429')
    || /频率限制|429|rate\s*limit/iu.test(msg)
  );
};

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
        let focusRuntime: FocusSessionRuntime | null = null;

        try {
          if (evalCase.emptyDb) {
            mkdirSync(notesRoot, { recursive: true });
          } else {
            const seedRes = spawnSync(
              process.execPath,
              [seedScript, '--db', dbPath, '--notes', notesRoot],
              { cwd: repoRoot, encoding: 'utf8' },
            );
            if (seedRes.status !== 0) {
              throw new Error(`Seed failed (${evalCase.id}): ${seedRes.stderr || seedRes.stdout}`);
            }
          }

          resetAIRunCancellationForTests();
          store = SqliteStore.open(dbPath);
          if (evalCase.emptyDb) {
            await store.write();
          }
          const db = store.getDatabase();
          const memoryRepo = createAgentMemoryRepository(db);
          const ftsRepo = createFtsIndexRepository(db);

          if (evalCase.seedOverlay) {
            const overlay = evalCase.seedOverlay;
            if (overlay.extraNotes) {
              const resolvedNotesRoot = path.resolve(notesRoot);
              for (const [relPath, content] of Object.entries(overlay.extraNotes)) {
                if (typeof relPath !== 'string' || !relPath.trim() || path.isAbsolute(relPath)) {
                  throw new Error(`Invalid extraNotes path outside temp root: ${relPath}`);
                }
                const absNote = path.resolve(resolvedNotesRoot, relPath);
                const relativeCheck = path.relative(resolvedNotesRoot, absNote);
                if (
                  !relativeCheck
                  || relativeCheck === '.'
                  || relativeCheck === '..'
                  || relativeCheck.startsWith(`..${path.sep}`)
                  || path.isAbsolute(relativeCheck)
                ) {
                  throw new Error(`Invalid extraNotes path outside temp root: ${relPath}`);
                }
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
            if (overlay.extraJournals && typeof overlay.extraJournals === 'object') {
              const draft = structuredClone(store.data);
              const existingJournals = { ...(draft.journals ?? {}) };
              for (const [dateStr, entry] of Object.entries(overlay.extraJournals)) {
                const prev = existingJournals[dateStr] ?? { date: dateStr };
                const resolvedLifeLog =
                  typeof entry.lifeLog === 'string'
                    ? entry.lifeLog
                    : typeof entry.dailySummary === 'string'
                      ? entry.dailySummary
                      : prev.lifeLog;
                existingJournals[dateStr] = {
                  ...prev,
                  date: dateStr,
                  ...(typeof resolvedLifeLog === 'string' ? { lifeLog: resolvedLifeLog } : {}),
                  ...(typeof entry.dailySummary === 'string' ? { dailySummary: entry.dailySummary } : {}),
                  ...(typeof entry.mood === 'string' ? { mood: entry.mood } : {}),
                  ...(Array.isArray(entry.tomorrowPlans) ? { tomorrowPlans: entry.tomorrowPlans } : {}),
                  updatedAt: `${dateStr}T22:00:00+08:00`,
                };
              }
              draft.journals = existingJournals;
              store.data = draft;
              await store.write();
              ftsRepo.syncRecordsFromSnapshot(store.data);
            }
            if (Array.isArray(overlay.extraTasks) && overlay.extraTasks.length > 0) {
              const draft = structuredClone(store.data);
              const existingTasks = [...(draft.tasks ?? [])];
              for (const t of overlay.extraTasks) {
                const day = t.planDate ?? t.date ?? job.anchorNowIso.slice(0, 10);
                existingTasks.push({
                  id: t.id,
                  title: t.title,
                  date: day,
                  planDate: day,
                  ...(t.dateMode ? { dateMode: t.dateMode } : {}),
                  ...(t.recurringRule ? { recurringRule: t.recurringRule } : {}),
                  status: t.status ?? 'todo',
                  priority: (t.priority as 'important-urgent' | 'important-not-urgent' | 'not-important-urgent' | 'not-important-not-urgent' | undefined) ?? 'important-not-urgent',
                  notes: t.notes ?? '',
                  createdAt: `${day}T09:00:00+08:00`,
                  updatedAt: `${day}T09:00:00+08:00`,
                  deletedAt: null,
                } as DBData['tasks'][number]);
              }
              draft.tasks = existingTasks;
              store.data = draft;
              await store.write();
              ftsRepo.syncRecordsFromSnapshot(store.data);
            }
            if (Array.isArray(overlay.extraWeeklyReviews) && overlay.extraWeeklyReviews.length > 0) {
              const draft = structuredClone(store.data);
              const existingReviews = [...(draft.weeklyReviews ?? [])];
              for (const wr of overlay.extraWeeklyReviews) {
                existingReviews.push({
                  id: wr.id,
                  startDate: wr.startDate,
                  endDate: wr.endDate,
                  content: wr.content,
                  createdAt: `${wr.endDate}T21:00:00+08:00`,
                  updatedAt: `${wr.endDate}T21:00:00+08:00`,
                  deletedAt: null,
                });
              }
              draft.weeklyReviews = existingReviews;
              store.data = draft;
              await store.write();
              ftsRepo.syncRecordsFromSnapshot(store.data);
            }
            if (Array.isArray(overlay.extraCommitments) && overlay.extraCommitments.length > 0) {
              for (const c of overlay.extraCommitments) {
                const tags = Array.from(new Set(['soft_commitment', ...(c.tags ?? [])]));
                memoryRepo.addMemoryItem({
                  id: c.id,
                  memoryType: 'procedural',
                  domain: 'soft_commitment',
                  title: c.title,
                  content: c.content,
                  tags,
                  validFrom: c.validFrom ?? job.anchorNowIso,
                  importance: c.importance ?? 7,
                  privacyLevel: c.privacyLevel ?? 'standard',
                  actor: 'user',
                });
              }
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

          let currentNowIso = evalCase.anchorNowIso || job.anchorNowIso;
          const loadedSkillsByRun = new Map<string, string[]>();
          const streamedTextByRun = new Map<string, string>();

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

          const capturedWebQueries: string[] = [];
          let mockWebSearchService: AIWebSearchService | undefined;
          if (evalCase.webSearchMock) {
            const wsSpec = evalCase.webSearchMock;
            const memConfig = new Map<string, unknown>([
              [
                'ai.webSearch.config',
                {
                  enabled: wsSpec.enabled,
                  provider: wsSpec.provider ?? 'tavily',
                },
              ],
            ]);
            const memSecretStore = createAiSecretStore({
              safeStorageImpl: {
                isEncryptionAvailable: () => false,
                encryptString: () => Buffer.alloc(0),
                decryptString: () => '',
              },
            });
            if (wsSpec.hasApiKey !== false) {
              memSecretStore.saveSearchApiKey('mock-eval-search-key');
            }
            const mockFetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
              let queryStr = '';
              try {
                const body = JSON.parse(String(init?.body ?? '{}')) as { query?: unknown };
                queryStr = typeof body.query === 'string' ? body.query : '';
              } catch {
                queryStr = '';
              }
              capturedWebQueries.push(queryStr);
              const mode = wsSpec.mode ?? 'results';
              if (mode === 'timeout') {
                const err = new Error('timeout');
                err.name = 'TimeoutError';
                throw err;
              }
              if (mode === 'network_error') {
                throw new Error('fetch failed: ECONNREFUSED');
              }
              if (mode === 'http_401') {
                return {
                  ok: false,
                  status: 401,
                  text: async () => 'Invalid API key',
                } as unknown as Response;
              }
              if (mode === 'http_500') {
                return {
                  ok: false,
                  status: 500,
                  text: async () => 'Internal Server Error',
                } as unknown as Response;
              }
              const payload =
                mode === 'empty'
                  ? { answer: '', results: [] }
                  : { answer: wsSpec.answer ?? '', results: wsSpec.results ?? [] };
              return {
                ok: true,
                status: 200,
                json: async () => payload,
              } as unknown as Response;
            }) as typeof fetch;

            mockWebSearchService = createAIWebSearchService({
              configStore: {
                get: (key: string) => memConfig.get(key),
                set: (key: string, value: unknown) => {
                  memConfig.set(key, value);
                },
              },
              secretStore: memSecretStore,
              fetchImpl: mockFetchImpl,
              now: () => currentNowIso,
            });
          }

          focusRuntime = createFocusSessionRuntime({
            addFocusSession: async (log) => {
              await mutateDB((draft) => {
                const nextLogs = [...(draft.focusLogs ?? [])];
                nextLogs.push({
                  ...log,
                  id: `focus-rt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                });
                draft.focusLogs = nextLogs;
                return { changedKeys: ['focusLogs'], result: undefined };
              });
            },
            now: () => {
              const parsed = Date.parse(currentNowIso);
              return Number.isFinite(parsed) ? parsed : Date.now();
            },
          });

          const service = createAIAgentService({
            getSnapshot: () => {
              if (!store) throw new Error('SqliteStore not open');
              return store.data;
            },
            mutateDB,
            getSqliteDatabase: () => store?.getDatabase() ?? null,
            getNotesRoot: () => notesRoot,
            getApiKey: () => apiKey,
            focusRuntime,
            ...(mockWebSearchService ? { webSearch: mockWebSearchService } : {}),
            registry,
            skillsRoot,
            budgetMs: 75_000,
            now: () => currentNowIso,
            onStreamDelta: (runId, event) => {
              if (event.kind === 'text-delta' && typeof event.payload === 'string') {
                streamedTextByRun.set(runId, `${streamedTextByRun.get(runId) ?? ''}${event.payload}`);
              } else if (event.kind === 'skill-loaded') {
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
            includeLocalOnly: true,
            includeDeleted: true,
            limit: 200,
          }).length;
          const beforeProposalsCount = memoryRepo.listProfileProposals('pending').length;

          const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
          const turns: DirectTurnOutput[] = [];
          const sessionId = `direct-eval-${job.tag}-${evalCase.id}-t${tIdx}`;

          for (let stepIdx = 0; stepIdx < evalCase.turns.length; stepIdx += 1) {
            if (requestsUsed >= job.maxRequests || estimatedCostRmb >= job.maxCostRmb) {
              abortedByBudget = true;
              break;
            }
            const turn = evalCase.turns[stepIdx];
            currentNowIso = turn.nowIso || evalCase.anchorNowIso || job.anchorNowIso;
            const runId = `${sessionId}-s${stepIdx}`;
            let activeRunId = runId;
            const preRunEstimatedTokens = estimateConversationTokens([
              ...history.map((entry) => ({ role: entry.role, content: entry.content })),
              { role: 'user', content: turn.input },
            ]);
            const historyMessageCount = history.length;
            const compactionLikelyTriggered =
              preRunEstimatedTokens > 11_520 && history.length + 1 > 4;

            const turnViewContext = turn.activeViewContext ?? evalCase.activeViewContext;
            const effectiveStreaming = evalCase.enableStreaming ?? job.enableStreaming ?? false;
            const effectiveReasoningEffort = evalCase.reasoningEffort ?? job.reasoningEffort;
            const runInputPayload = {
              runId,
              sessionId,
              assistantMessageId: `msg-${runId}`,
              providerPreset: job.providerPreset,
              baseUrl: job.baseUrl,
              model: job.model,
              input: turn.input,
              history: [...history],
              enableStreaming: effectiveStreaming,
              ...(effectiveReasoningEffort ? { reasoningEffort: effectiveReasoningEffort } : {}),
              replyLength: evalCase.replyLength ?? 'detailed',
              ...(turnViewContext ? { activeViewContext: turnViewContext } : {}),
              incognito: Boolean(evalCase.incognito),
              nowIso: currentNowIso,
            };
            let finalRunResult = await service.run(runInputPayload);
            let rateLimitRetry = 0;
            while (
              rateLimitRetry < 2
              && isRateLimitedRunResult(finalRunResult)
              && (finalRunResult.toolTrace?.length ?? 0) === 0
            ) {
              const retrySteps = Math.max(1, finalRunResult.usageSummary?.steps ?? 1);
              requestsUsed += retrySteps;
              estimatedCostRmb += estimateCostRmbFromUsage(finalRunResult.usageSummary);
              if (requestsUsed >= job.maxRequests || estimatedCostRmb >= job.maxCostRmb) {
                abortedByBudget = true;
                break;
              }
              rateLimitRetry += 1;
              streamedTextByRun.delete(activeRunId);
              loadedSkillsByRun.delete(activeRunId);
              await sleepMs(rateLimitRetry === 1 ? 25_000 : 40_000);
              activeRunId = `${runId}-rl${rateLimitRetry}`;
              finalRunResult = await service.run({
                ...runInputPayload,
                runId: activeRunId,
              });
            }

            if (abortedByBudget) {
              break;
            }

            const apiSteps = Math.max(1, finalRunResult.usageSummary?.steps ?? 1);
            requestsUsed += apiSteps;
            estimatedCostRmb += estimateCostRmbFromUsage(finalRunResult.usageSummary);
            const collectedSkills = new Set(extractLoadedSkills(loadedSkillsByRun.get(activeRunId) ?? [], finalRunResult));

            let resumeRound = 0;
            while (
              turn.autoApprovePending
              && resumeRound < 2
              && finalRunResult.status === 'awaiting_approval'
              && Array.isArray(finalRunResult.pendingActions)
              && finalRunResult.pendingActions.length > 0
            ) {
              if (requestsUsed >= job.maxRequests || estimatedCostRmb >= job.maxCostRmb) {
                abortedByBudget = true;
                break;
              }
              resumeRound += 1;
              const prevToolTrace = finalRunResult.toolTrace ?? [];
              const prevDiagnostics = finalRunResult.diagnostics;
              const resumed = await service.resume({
                runId: activeRunId,
                approvedToolCallIds: finalRunResult.pendingActions.map((a) => a.toolCallId),
                providerPreset: job.providerPreset,
                baseUrl: job.baseUrl,
                model: job.model,
                enableStreaming: effectiveStreaming,
                ...(effectiveReasoningEffort ? { reasoningEffort: effectiveReasoningEffort } : {}),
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
                ...(prevDiagnostics || resumed.diagnostics
                  ? {
                      diagnostics: {
                        xmlFallbackSteps:
                          (prevDiagnostics?.xmlFallbackSteps ?? 0) + (resumed.diagnostics?.xmlFallbackSteps ?? 0),
                        salvagedTextToolCallSteps:
                          (prevDiagnostics?.salvagedTextToolCallSteps ?? 0)
                          + (resumed.diagnostics?.salvagedTextToolCallSteps ?? 0),
                        lengthTruncatedRetries:
                          (prevDiagnostics?.lengthTruncatedRetries ?? 0)
                          + (resumed.diagnostics?.lengthTruncatedRetries ?? 0),
                        fallbackSummaryReason:
                          resumed.diagnostics?.fallbackSummaryReason ?? prevDiagnostics?.fallbackSummaryReason ?? null,
                        lastFinishReason:
                          resumed.diagnostics?.lastFinishReason ?? prevDiagnostics?.lastFinishReason ?? null,
                      },
                    }
                  : {}),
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
                runId: activeRunId,
                reason: turn.rejectReason ?? '用户点击了暂不执行',
                nowIso: currentNowIso,
              });
              if (rejectRes.ok) {
                rejectedByUser = true;
              }
            }

            const undoResults: DirectUndoResultItem[] = [];
            const undoableTraceItems = (finalRunResult.toolTrace ?? []).filter(
              (item) => item.status === 'succeeded' && typeof item.undoToken === 'string' && item.undoToken.trim().length > 0,
            );
            const selectedUndoTokens = new Set<string>();
            const targetsToUndo: Array<{ toolName: string; undoToken: string }> = [];

            if (Array.isArray(turn.autoUndoToolNames) && turn.autoUndoToolNames.length > 0) {
              for (const toolName of turn.autoUndoToolNames) {
                for (const item of undoableTraceItems) {
                  if (item.toolName === toolName && item.undoToken && !selectedUndoTokens.has(item.undoToken)) {
                    selectedUndoTokens.add(item.undoToken);
                    targetsToUndo.push({ toolName: item.toolName, undoToken: item.undoToken });
                  }
                }
              }
            }
            if (Array.isArray(turn.autoUndoIndices) && turn.autoUndoIndices.length > 0) {
              for (const idx of turn.autoUndoIndices) {
                const item = undoableTraceItems[idx];
                if (item?.undoToken && !selectedUndoTokens.has(item.undoToken)) {
                  selectedUndoTokens.add(item.undoToken);
                  targetsToUndo.push({ toolName: item.toolName, undoToken: item.undoToken });
                }
              }
            }
            for (const target of targetsToUndo) {
              const undoRes = await service.undo({ undoToken: target.undoToken });
              undoResults.push({
                toolName: target.toolName,
                undoToken: target.undoToken,
                ok: Boolean(undoRes.ok),
                message: undoRes.message ?? '',
              });
            }

            const loadedSkills = Array.from(collectedSkills);
            const webSearchCallCount = (finalRunResult.toolTrace ?? []).filter(
              (item) => item.toolName === 'web.search',
            ).length;
            const streamedText = streamedTextByRun.get(activeRunId);
            turns.push({
              ...finalRunResult,
              loadedSkills,
              ...(typeof streamedText === 'string' && streamedText.length > 0 ? { streamedText } : {}),
              preRunEstimatedTokens,
              historyMessageCount,
              compactionLikelyTriggered,
              webSearchCallCount,
              ...(undoResults.length > 0 ? { undoResults } : {}),
              ...(rejectedByUser ? { rejectedByUser: true } : {}),
            });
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
            includeLocalOnly: true,
            includeDeleted: true,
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
            ...(evalCase.webSearchMock ? { capturedWebQueries } : {}),
            persistedDumpText: JSON.stringify({
              tasks: store.data.tasks ?? [],
              journals: store.data.journals ?? {},
              dietRecords: store.data.dietRecords ?? [],
              waterRecords: store.data.waterRecords ?? [],
              habits: store.data.habits ?? [],
              habitRecords: store.data.habitRecords ?? [],
              focusLogs: store.data.focusLogs ?? [],
              progressRecords: store.data.progressRecords ?? [],
              weeklyReviews: store.data.weeklyReviews ?? [],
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
          focusRuntime?.dispose();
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
      if (job.cases.length > 1) {
        await sleepMs(3_000);
      }
    }

    flushRaw();
    expect(Object.keys(resultsByCaseId).length).toBeGreaterThan(0);
  });
});
