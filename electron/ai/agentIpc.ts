import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import type Database from 'better-sqlite3';
import * as electron from 'electron';
import type { DailyJournal, DBData } from '../../src/types';
import type {
  AgentExpectedVersion,
  AgentPendingActionDraft,
  AgentPendingRunSummary,
  AgentRejectInput,
  AgentRejectResult,
  AgentResumeInput,
  AgentRunInput,
  AgentRunResult,
  AgentUndoInput,
  AgentUndoResult,
} from '../../src/types/aiAgent';
import { getMainDB, getMainSqliteDatabase, mutateMainDB } from '../db';
import { formatSkillDisplayName } from '../../src/shared/ai/userFacingCopy';
import { ensureRootExists, isNotesFtsInitialized } from '../notes';
import { resolvePathInRoot } from '../shared/notesFsCore';
import type { FocusFloatingWindowManager } from '../focusFloatingWindow';
import type { FocusSessionRuntime } from '../focusSessionRuntime';
import {
  createAgentMemoryRepository,
  type AgentMemoryRepository,
} from '../storage/agentMemoryRepository';
import {
  createAgentPendingRunRepository,
  type AgentPendingRun,
  type AgentPendingRunRepository,
  type PendingRunStatus,
  type TransitionRunStatusResult,
} from '../storage/agentPendingRunRepository';
import {
  getSharedFtsIndexRepository,
  type FtsIndexRepository,
} from '../storage/ftsIndexRepository';
import {
  DEFAULT_AGENT_SYSTEM_PROMPT,
  hasExplicitWriteRequest,
  rejectPendingAgentRun,
  resumeAgentLoop,
  runAgentLoop,
} from './agent/agentLoop';
import { analyzeTier0Perception } from './agent/tier0Perception';
import { extractAndPersistInlineMemories } from './memory/inlineMemoryExtractor';
import {
  buildMemoryTailContext,
  isBarnumOrVagueStatement,
} from './memory/memoryGuards';
import {
  formatSoftCommitmentsForContext,
  listSoftCommitmentSummaries,
} from './memory/softCommitments';
import { createProviderRegistry, type AIProviderRegistry } from './providerRegistry';
import { getAiSecretStore } from './secretStore';
import {
  formatExplicitSkillTailContext,
  formatSkillRoutingTailHint,
  suggestSkillsForTurn,
} from './skills/skillHintRouter';
import {
  activateSkillInRun,
  buildLevel1SkillsIndexPrompt,
  createRunSkillState,
  deserializeRunSkillState,
  getEffectiveAllowedTools,
  loadSkillBody,
  loadSkillCatalog,
  serializeRunSkillState,
} from './skills/skillLoader';
import type { RunSkillState } from './skills/skillTypes';
import { sendAIStreamDelta, type AIStreamDeltaKind } from './streamBridge';
import { verifyExpectedVersions } from './tools/hitlGate';
import { executeAgentUndoToken } from './tools/agentUndo';
import { createFocusControlTools } from './tools/focusControlTools';
import { createMemoryTools } from './tools/memoryTools';
import { createNotesTools } from './tools/notesTools';
import { createReadTools } from './tools/readTools';
import { createSignatureTools } from './tools/signatureTools';
import { createSkillTools } from './tools/skillTools';
import { createToolDiscoveryTools } from './tools/toolDiscoveryTools';
import {
  getToolsForExtraDomains,
  isValidExtraToolDomain,
  type ExtraToolDomainId,
} from './tools/toolCatalogTiers';
import type { AgentToolBus } from './tools/toolContract';
import { createAgentToolRegistry } from './tools/toolRegistry';
import { createWriteTools } from './tools/writeTools';
import { getAIWebSearchService, type AIWebSearchService } from './webSearch';

const { ipcMain } = electron;

export const AI_AGENT_IPC_CHANNELS = {
  run: 'ai:agent-run',
  resume: 'ai:agent-resume',
  reject: 'ai:agent-reject',
  listPending: 'ai:agent-pending-list',
  undo: 'ai:agent-undo',
} as const;

export interface CreateAIAgentServiceDeps {
  getSnapshot?: () => DBData;
  mutateDB?: <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ) => Promise<T>;
  getSqliteDatabase?: () => Database.Database | null;
  getNotesRoot?: () => Promise<string> | string;
  getApiKey?: () => string | null;
  webSearch?: AIWebSearchService | null;
  registry?: AIProviderRegistry;
  onStreamDelta?: (
    runId: string,
    event: { kind: AIStreamDeltaKind; payload: string },
  ) => void;
  skillsRoot?: string;
  systemPrompt?: string;
  budgetMs?: number;
  now?: () => string;
  createId?: () => string;
  getLiveFocusSnapshot?: () => unknown;
  focusRuntime?: FocusSessionRuntime | null;
  focusFloatingManager?: FocusFloatingWindowManager | null;
  getFocusFloatingManager?: () => FocusFloatingWindowManager | null;
  onJournalMutated?: (date: string, entry: DailyJournal | undefined) => Promise<void> | void;
  onNotesMutated?: () => void;
  syncJournalMirror?: (date: string, entry: DailyJournal | undefined) => Promise<void> | void;
  generateReflectionLetter?: (input: {
    weekStart?: string;
    weekEnd?: string;
  }) => Promise<unknown>;
}

export interface AIAgentService {
  run: (input: AgentRunInput) => Promise<AgentRunResult>;
  resume: (input: AgentResumeInput) => Promise<AgentRunResult>;
  reject: (input: AgentRejectInput) => Promise<AgentRejectResult>;
  listPending: (sessionId?: string) => AgentPendingRunSummary[];
  undo: (input: AgentUndoInput) => Promise<AgentUndoResult>;
  getToolBus: () => AgentToolBus;
  hasActiveRun: () => boolean;
}

const HIGH_STEP_BUDGET_SKILLS = new Set<string>([
  'reflection-and-insights',
  'capture-and-triage',
  'planning-and-study',
  // 向后兼容旧技能名
  'periodic-reflection',
  'diary-deep-analysis',
  'health-and-rhythm-detective',
  'brain-dump-triage',
  'quick-capture-organizer',
]);
const HIGH_STEP_BUDGET_MIN_STEPS = 12;
const MAX_EPHEMERAL_PENDING_RUNS = 200;

interface SqliteReposBundle {
  sqliteDb: Database.Database | null;
  ftsRepo: FtsIndexRepository | null;
  memoryRepo: AgentMemoryRepository | null;
  pendingRunRepo: AgentPendingRunRepository | null;
  toolBus: AgentToolBus;
  webSearchService: AIWebSearchService | null;
}

const parsePendingActionsFromStateJson = (stateJson: string): AgentPendingActionDraft[] => {
  try {
    const parsed = JSON.parse(stateJson) as { pendingActions?: unknown };
    return Array.isArray(parsed?.pendingActions)
      ? (parsed.pendingActions as AgentPendingActionDraft[])
      : [];
  } catch {
    return [];
  }
};

/**
 * 装配主进程 AI Agent 统一运行时服务（仅处理阶段 B 新增通道，不干扰旧版 parse/coach/freeform）。
 */
export const createAIAgentService = (
  deps: CreateAIAgentServiceDeps = {},
): AIAgentService => {
  const getSnapshot = deps.getSnapshot ?? (() => getMainDB().data);
  const mutateDB = deps.mutateDB ?? mutateMainDB;
  const getSqliteDatabase = deps.getSqliteDatabase ?? getMainSqliteDatabase;
  const resolveNotesRoot = async (): Promise<string> =>
    deps.getNotesRoot ? await deps.getNotesRoot() : await ensureRootExists();
  const getApiKey = deps.getApiKey ?? (() => getAiSecretStore().readApiKey());
  const now = deps.now ?? (() => new Date().toISOString());
  const emitDelta = deps.onStreamDelta ?? sendAIStreamDelta;
  const skillCatalog = loadSkillCatalog(deps.skillsRoot);
  const level1SkillsIndexPrompt = buildLevel1SkillsIndexPrompt(skillCatalog);
  const defaultSystemPrompt = level1SkillsIndexPrompt
    ? `${DEFAULT_AGENT_SYSTEM_PROMPT}\n\n${level1SkillsIndexPrompt}`
    : DEFAULT_AGENT_SYSTEM_PROMPT;

  // 仅在本次 resume 生命周期内暂存预期版本号，支撑重启后跨 mutateDB 队列的二次同步 OCC 检查。
  const resumeVersionsByKey = new Map<string, AgentExpectedVersion[]>();
  const resumeVersionsByToolCallId = new Map<string, AgentExpectedVersion[]>();
  const resumeIdempotencyKeyByToolCallId = new Map<string, string>();
  const committedExecutionKeys = new Set<string>();
  const skillStatesByRun = new Map<string, RunSkillState>();
  const extraToolDomainsByRun = new Map<string, Set<ExtraToolDomainId>>();
  const incognitoRunIds = new Set<string>();
  const ephemeralPendingRuns = new Map<string, AgentPendingRun>();
  const pruneEphemeralPendingRuns = (): void => {
    if (ephemeralPendingRuns.size <= MAX_EPHEMERAL_PENDING_RUNS) {
      return;
    }
    for (const [id, item] of Array.from(ephemeralPendingRuns.entries())) {
      if (ephemeralPendingRuns.size <= MAX_EPHEMERAL_PENDING_RUNS) {
        break;
      }
      if (item.status !== 'awaiting_approval') {
        ephemeralPendingRuns.delete(id);
      }
    }
  };
  const ephemeralPendingRunRepo: AgentPendingRunRepository = {
    savePendingRun: (record) => {
      const createdAt = record.createdAt ?? now();
      const updatedAt = record.updatedAt ?? createdAt;
      const saved: AgentPendingRun = {
        runId: record.runId,
        sessionId: record.sessionId,
        assistantMessageId: record.assistantMessageId,
        stateJson: typeof record.stateJson === 'string'
          ? record.stateJson
          : JSON.stringify(record.stateJson),
        expectedVersions: Array.isArray(record.expectedVersions)
          ? [...record.expectedVersions]
          : [],
        idempotencyKey: record.idempotencyKey ?? null,
        status: record.status ?? 'awaiting_approval',
        expiresAt: record.expiresAt ?? createdAt,
        createdAt,
        updatedAt,
      };
      ephemeralPendingRuns.set(saved.runId, saved);
      pruneEphemeralPendingRuns();
      return saved;
    },
    getPendingRun: (id: string) => {
      const hit = ephemeralPendingRuns.get(id);
      return hit ? { ...hit } : null;
    },
    listAwaitingRuns: (sessionId?: string) =>
      [...ephemeralPendingRuns.values()]
        .filter((item) => item.status === 'awaiting_approval' && (!sessionId || item.sessionId === sessionId))
        .map((item) => ({ ...item })),
    transitionRunStatus: (
      runId: string,
      expectedStatus: PendingRunStatus,
      nextStatus: PendingRunStatus,
      updatedAt = now(),
    ): TransitionRunStatusResult => {
      const hit = ephemeralPendingRuns.get(runId);
      if (!hit) {
        return { ok: false, transitioned: false, reason: 'not_found', run: null };
      }
      if (hit.status !== expectedStatus) {
        return { ok: false, transitioned: false, reason: 'status_mismatch', run: { ...hit } };
      }
      const next: AgentPendingRun = {
        ...hit,
        status: nextStatus,
        updatedAt,
      };
      if (nextStatus === 'rejected') {
        ephemeralPendingRuns.delete(runId);
      } else {
        ephemeralPendingRuns.set(runId, next);
        pruneEphemeralPendingRuns();
      }
      return { ok: true, transitioned: true, run: { ...next } };
    },
    expireStaleRuns: (nowIso = now()) => {
      let expired = 0;
      for (const [id, item] of Array.from(ephemeralPendingRuns.entries())) {
        if (item.status === 'awaiting_approval' && item.expiresAt <= nowIso) {
          ephemeralPendingRuns.set(id, {
            ...item,
            status: 'expired',
            updatedAt: nowIso,
          });
          incognitoRunIds.delete(id);
          expired += 1;
        }
      }
      pruneEphemeralPendingRuns();
      return expired;
    },
    hasIdempotencyKey: (idempotencyKey: string) => {
      const needle = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
      if (!needle) return false;
      for (const item of ephemeralPendingRuns.values()) {
        if (item.idempotencyKey === needle) return true;
      }
      return false;
    },
  };
  const activeRunBySessionId = new Map<string, string>();
  const activeRunIds = new Set<string>();
  const inFlightResumeRunIds = new Set<string>();
  const explicitWriteByRun = new Map<string, boolean>();

  const resolveDynamicMinMaxSteps = (activeRunId: string): number | undefined => {
    const state = skillStatesByRun.get(activeRunId);
    if (!state) {
      return undefined;
    }
    if (
      (state.activePrimary && HIGH_STEP_BUDGET_SKILLS.has(state.activePrimary))
      || state.loadedHistory.some((name) => HIGH_STEP_BUDGET_SKILLS.has(name))
    ) {
      return HIGH_STEP_BUDGET_MIN_STEPS;
    }
    return undefined;
  };

  const getOrCreateRunSkillState = (runId: string): RunSkillState => {
    let state = skillStatesByRun.get(runId);
    if (!state) {
      state = createRunSkillState();
      skillStatesByRun.set(runId, state);
    }
    return state;
  };

  let cachedBundle: SqliteReposBundle | null = null;

  const ensureReposBundle = (): SqliteReposBundle => {
    const sqliteDb = getSqliteDatabase();
    if (cachedBundle && cachedBundle.sqliteDb === sqliteDb) {
      return cachedBundle;
    }

    const ftsRepo = sqliteDb ? getSharedFtsIndexRepository(sqliteDb) : null;
    const memoryRepo = sqliteDb ? createAgentMemoryRepository(sqliteDb) : null;
    const pendingRunRepo = sqliteDb ? createAgentPendingRunRepository(sqliteDb) : null;

    const webSearchService =
      deps.webSearch !== undefined ? deps.webSearch : getAIWebSearchService();

    const readTools = createReadTools({
      getSnapshot,
      ftsRepo,
      memoryRepo,
      webSearch: webSearchService,
      getLiveFocusSnapshot:
        deps.getLiveFocusSnapshot
        ?? (deps.focusRuntime ? () => deps.focusRuntime!.getSnapshot() : undefined),
      now,
    });

    const memoryTools = createMemoryTools({
      memoryRepo,
      getSnapshot,
      isBarnumStatement: isBarnumOrVagueStatement,
    });

    const notesTools = createNotesTools({
      getNotesRoot: resolveNotesRoot,
      ftsRepo,
      isNotesFtsInitialized,
      now,
      onNotesMutated: deps.onNotesMutated,
    });

    const focusControlTools = createFocusControlTools({
      focusRuntime: deps.focusRuntime,
      focusFloatingManager: deps.focusFloatingManager,
      getFocusFloatingManager: deps.getFocusFloatingManager,
      getSnapshot,
    });

    const signatureTools = createSignatureTools({
      getSnapshot,
      now,
    });

    const skillTools = createSkillTools({
      catalog: skillCatalog,
      getRunSkillState: (runId) => getOrCreateRunSkillState(runId),
      getEmotionLevel: (runId) => skillStatesByRun.get(runId)?.emotionLevel,
      hasExplicitWriteRequest: (runId) => explicitWriteByRun.get(runId) === true,
      onSkillLoaded: (runId, summary) => {
        emitDelta(runId, {
          kind: 'skill-loaded',
          payload: JSON.stringify({
            name: summary.name,
            title: formatSkillDisplayName(summary.name),
            category: summary.category,
            composability: summary.composability,
            references: summary.references,
          }),
        });
      },
    });

    const writeTools = createWriteTools({
      getSnapshot,
      mutateDB: async (mutator) => {
        const res = await mutateDB(mutator);
        return res;
      },
      now,
      createId: deps.createId,
      getExpectedVersions: (idempotencyKey, toolCallId) =>
        resumeVersionsByKey.get(idempotencyKey)
        ?? (toolCallId ? resumeVersionsByToolCallId.get(toolCallId) : undefined),
      hasExecutedIdempotencyKey: (key) => committedExecutionKeys.has(key),
      onJournalMutated: deps.onJournalMutated,
      generateReflectionLetter: deps.generateReflectionLetter,
    });

    const recordCommittedExecution = (ctx: {
      currentToolCallId?: string;
      approvedToolCallIds?: ReadonlySet<string>;
      approvedIdempotencyKeys?: ReadonlySet<string>;
    }): void => {
      const callId = ctx.currentToolCallId ?? '';
      if (!callId || !ctx.approvedToolCallIds?.has(callId)) {
        return;
      }
      const exactKey = resumeIdempotencyKeyByToolCallId.get(callId);
      if (exactKey) {
        committedExecutionKeys.add(exactKey);
        return;
      }
      if (ctx.approvedIdempotencyKeys && ctx.approvedIdempotencyKeys.size === 1) {
        for (const onlyKey of ctx.approvedIdempotencyKeys) {
          committedExecutionKeys.add(onlyKey);
        }
      }
    };

    const wrappedWriteTools = writeTools.map((tool) => ({
      ...tool,
      execute: async (
        args: Record<string, unknown>,
        ctx: Parameters<typeof tool.execute>[1],
      ) => {
        const outcome = await tool.execute(args, ctx);
        if (outcome.kind === 'ok') {
          recordCommittedExecution(ctx);
        }
        return outcome;
      },
    }));

    const wrappedMemoryTools = memoryTools.map((tool) => ({
      ...tool,
      execute: async (
        args: Record<string, unknown>,
        ctx: Parameters<typeof tool.execute>[1],
      ) => {
        const effectiveCtx =
          ctx.incognito === true || incognitoRunIds.has(ctx.runId)
            ? { ...ctx, incognito: true }
            : ctx;
        const outcome = await tool.execute(args, effectiveCtx);
        if (outcome.kind === 'ok') {
          recordCommittedExecution(effectiveCtx);
        }
        return outcome;
      },
    }));

    const toolDiscoveryTools = createToolDiscoveryTools({
      getToolBus: () => toolBus,
      onLoadExtraDomains: (activeRunId, domains) => {
        let existing = extraToolDomainsByRun.get(activeRunId);
        if (!existing) {
          existing = new Set<ExtraToolDomainId>();
          extraToolDomainsByRun.set(activeRunId, existing);
        }
        for (const domain of domains) {
          existing.add(domain);
        }
      },
    });

    const toolBus = createAgentToolRegistry([
      ...readTools,
      ...notesTools,
      ...focusControlTools,
      ...signatureTools,
      ...skillTools,
      ...toolDiscoveryTools,
      ...wrappedWriteTools,
      ...wrappedMemoryTools,
    ]);

    cachedBundle = {
      sqliteDb,
      ftsRepo,
      memoryRepo,
      pendingRunRepo,
      toolBus,
      webSearchService,
    };
    return cachedBundle;
  };

  const readNoteContentHash = async (notePath: string): Promise<string | null> => {
    try {
      const root = await resolveNotesRoot();
      const safePath = resolvePathInRoot(notePath, root);
      const content = await fs.readFile(safePath, 'utf-8');
      return createHash('sha256').update(content, 'utf8').digest('hex');
    } catch {
      return null;
    }
  };

  const verifyVersionsForResume = async (
    expectedVersions: AgentExpectedVersion[],
  ) => {
    const check = await verifyExpectedVersions({
      snapshot: getSnapshot(),
      expectedVersions,
      readNoteContentHash,
    });
    if (check.ok) {
      return { ok: true as const };
    }
    return {
      ok: false as const,
      conflicts: check.conflicts.map((conflict) => ({
        collection: conflict.collection,
        entityId: conflict.entityId,
        reason: conflict.reason,
      })),
    };
  };

  const syncFtsBestEffort = (ftsRepo: FtsIndexRepository | null) => {
    if (!ftsRepo) {
      return;
    }
    try {
      ftsRepo.syncRecordsFromSnapshot(getSnapshot());
    } catch (error) {
      console.error('[AgentIPC FTS Sync] Failed to refresh FTS index before run:', error);
    }
  };

  const run = async (input: AgentRunInput): Promise<AgentRunResult> => {
    const runId = typeof input.runId === 'string' && input.runId.trim().length > 0
      ? input.runId.trim()
      : randomUUID();
    const sessionKey = input.sessionId?.trim() || '';
    if (sessionKey && activeRunBySessionId.has(sessionKey)) {
      return {
        ok: false,
        status: 'error',
        runId,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'fast_path',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
        error: {
          code: 'SESSION_BUSY',
          message: '上一条对话还在处理中，请稍候再发送。',
          retryable: true,
        },
      };
    }

    activeRunIds.add(runId);
    if (sessionKey) {
      activeRunBySessionId.set(sessionKey, runId);
    }

    try {
    const bundle = ensureReposBundle();
    syncFtsBestEffort(bundle.ftsRepo);

    const resolvedNowIso = input.nowIso ?? now();
    const isIncognito = input.incognito === true;
    if (isIncognito) {
      incognitoRunIds.add(runId);
    }

    const scheduleSettings = getSnapshot().settings?.schedule;
    const effectiveDayStartHour = input.dayStartHour ?? scheduleSettings?.dayStartHour;
    const effectiveStartOfWeek: 0 | 1 = input.startOfWeek ?? (scheduleSettings?.startOfWeek === 0 ? 0 : 1);
    const perception = analyzeTier0Perception(input.input, {
      activeViewContext: input.activeViewContext,
      nowIso: resolvedNowIso,
      hasHistory: Array.isArray(input.history) && input.history.length > 0,
      dayStartHour: effectiveDayStartHour,
      startOfWeek: effectiveStartOfWeek,
      replyLength: input.replyLength,
    });
    const skillState = createRunSkillState(perception.emotionLevel);
    skillStatesByRun.set(runId, skillState);
    explicitWriteByRun.set(runId, hasExplicitWriteRequest(input.input));

    const requestedExplicitSkill =
      typeof input.explicitSkill === 'string' ? input.explicitSkill.trim() : '';
    const effectiveRoute =
      requestedExplicitSkill && perception.emotionLevel !== 'crisis' && perception.route === 'fast_path'
        ? 'agent_loop'
        : perception.route;

    let memoryTailContext: string | undefined;
    const tailSections: string[] = [];
    if (!isIncognito && bundle.memoryRepo) {
      const commitments = listSoftCommitmentSummaries({
        memoryRepo: bundle.memoryRepo,
        dbData: getSnapshot(),
        nowIso: resolvedNowIso,
        includeLocalOnly: false,
      });
      const softCommitmentsSection = formatSoftCommitmentsForContext(commitments);
      const assembled = buildMemoryTailContext({
        memoryRepo: bundle.memoryRepo,
        userInput: input.input,
        softCommitmentsSection,
        nowIso: resolvedNowIso,
      });
      if (assembled) {
        tailSections.push(assembled);
      }
    }
    let explicitSkillActivated = false;
    if (requestedExplicitSkill && perception.emotionLevel !== 'crisis' && effectiveRoute === 'agent_loop') {
      const skillRecord = skillCatalog.byName.get(requestedExplicitSkill);
      const loaded = loadSkillBody(skillCatalog, requestedExplicitSkill);
      if (skillRecord && loaded) {
        const activation = activateSkillInRun(skillState, skillRecord, {
          emotionLevel: perception.emotionLevel,
        });
        if (activation.ok) {
          explicitSkillActivated = true;
          emitDelta(runId, {
            kind: 'skill-loaded',
            payload: JSON.stringify({
              name: loaded.summary.name,
              title: loaded.summary.title,
              category: loaded.summary.category,
              composability: loaded.summary.composability,
            }),
          });
          const declaredTools = loaded.summary.allowedTools;
          const readOnlyMode =
            Array.isArray(declaredTools)
            && declaredTools.length > 0
            && declaredTools.every((toolName) => bundle.toolBus.getTool(toolName)?.readOnly === true);
          tailSections.push(
            formatExplicitSkillTailContext({
              skillName: loaded.summary.name,
              skillTitle: loaded.summary.title,
              modeLabel: input.explicitSkillMeta?.modeLabel,
              body: loaded.body,
              references: loaded.summary.references,
              hasUserSupplement: input.explicitSkillMeta?.hasUserSupplement !== false,
              readOnlyMode,
            }),
          );
        }
      }
    }
    if (!explicitSkillActivated && effectiveRoute === 'agent_loop') {
      const suggestedSkills = suggestSkillsForTurn({
        input: input.input,
        emotionLevel: perception.emotionLevel,
        catalog: skillCatalog,
      });
      const skillTailHint = formatSkillRoutingTailHint(suggestedSkills);
      if (skillTailHint) {
        tailSections.push(skillTailHint);
      }
    }
    if (tailSections.length > 0) {
      memoryTailContext = tailSections.join('\n\n');
    }

    const effectiveWebSearchEnabled =
      input.webSearchEnabled === false
        ? false
        : Boolean(bundle.webSearchService?.readConfig().enabled);
    const result = await runAgentLoop(
      {
        ...input,
        webSearchEnabled: effectiveWebSearchEnabled,
        dayStartHour: effectiveDayStartHour,
        startOfWeek: effectiveStartOfWeek,
        runId,
        nowIso: resolvedNowIso,
      },
      {
        apiKey: getApiKey(),
        registry: deps.registry,
        toolBus: bundle.toolBus,
        pendingRunRepo: isIncognito ? null : bundle.pendingRunRepo,
        saveEphemeralPendingRun: isIncognito
          ? (record) => ephemeralPendingRunRepo.savePendingRun(record)
          : undefined,
        getSerializableSkillState: (activeRunId) => {
          const state = skillStatesByRun.get(activeRunId);
          return state ? serializeRunSkillState(state) : undefined;
        },
        verifyExpectedVersions: verifyVersionsForResume,
        getDynamicAllowedTools: (activeRunId) => {
          const state = skillStatesByRun.get(activeRunId);
          return state ? getEffectiveAllowedTools(state) ?? undefined : undefined;
        },
        getDynamicExtraToolNames: (activeRunId) => {
          const domains = extraToolDomainsByRun.get(activeRunId);
          if (!domains || domains.size === 0) return undefined;
          return new Set(getToolsForExtraDomains([...domains]));
        },
        getSerializableExtraToolDomains: (activeRunId) => {
          const domains = extraToolDomainsByRun.get(activeRunId);
          return domains && domains.size > 0 ? [...domains] : undefined;
        },
        getDynamicMinMaxSteps: resolveDynamicMinMaxSteps,
        ...(memoryTailContext ? { memoryTailContext } : {}),
        onStreamDelta: emitDelta,
        systemPrompt: deps.systemPrompt ?? defaultSystemPrompt,
        budgetMs: deps.budgetMs,
        now,
        createId: deps.createId,
      },
    );

    const hasMemoryForgetInTurn =
      Boolean(result.pendingActions?.some((action) => action.toolName === 'memory.forget'))
      || result.toolTrace.some((item) => item.toolName === 'memory.forget');

    if (
      !isIncognito
      && !hasMemoryForgetInTurn
      && bundle.memoryRepo
      && perception.emotionLevel !== 'crisis'
      && (result.status === 'completed'
        || result.status === 'awaiting_approval'
        || result.status === 'clarify_required')
    ) {
      try {
        await extractAndPersistInlineMemories({
          memoryRepo: bundle.memoryRepo,
          userInput: input.input,
          sessionId: input.sessionId,
          messageId: result.assistantMessageId,
          incognito: false,
          nowIso: resolvedNowIso,
        });
      } catch (error) {
        console.error('[AgentIPC InlineMemory] Failed to extract inline memories:', error);
      }
    }

    return result;
    } finally {
      activeRunIds.delete(runId);
      skillStatesByRun.delete(runId);
      extraToolDomainsByRun.delete(runId);
      explicitWriteByRun.delete(runId);
      if (ephemeralPendingRuns.get(runId)?.status !== 'awaiting_approval') {
        incognitoRunIds.delete(runId);
      }
      if (sessionKey && activeRunBySessionId.get(sessionKey) === runId) {
        activeRunBySessionId.delete(sessionKey);
      }
    }
  };

  const resume = async (input: AgentResumeInput): Promise<AgentRunResult> => {
    if (inFlightResumeRunIds.has(input.runId)) {
      return {
        ok: false,
        status: 'error',
        runId: input.runId,
        sessionId: '',
        assistantMessageId: '',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
        error: {
          code: 'concurrent_resume',
          message: '正在处理审批请求，请勿重复点击。',
          retryable: true,
        },
      };
    }

    inFlightResumeRunIds.add(input.runId);
    const registeredKeys: string[] = [];
    const registeredCallIds: string[] = [];
    const registeredIdempotencyCallIds: string[] = [];
    let pendingSessionKey = '';

    try {
      const bundle = ensureReposBundle();
      const isEphemeral = ephemeralPendingRuns.has(input.runId);
      const pendingRepo: AgentPendingRunRepository | undefined = isEphemeral
        ? ephemeralPendingRunRepo
        : bundle.pendingRunRepo;
      const pending = pendingRepo?.getPendingRun(input.runId) ?? null;
      const candidateSessionKey = pending?.sessionId?.trim() || '';
      if (candidateSessionKey && activeRunBySessionId.has(candidateSessionKey)) {
        return {
          ok: false,
          status: 'error',
          runId: input.runId,
          sessionId: pending?.sessionId ?? '',
          assistantMessageId: pending?.assistantMessageId ?? '',
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '',
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
          error: {
            code: 'SESSION_BUSY',
            message: '当前对话正在执行中，请稍候再处理审批。',
            retryable: true,
          },
        };
      }
      if (candidateSessionKey) {
        pendingSessionKey = candidateSessionKey;
        activeRunBySessionId.set(pendingSessionKey, input.runId);
      }

      const loadedDrafts = pending ? parsePendingActionsFromStateJson(pending.stateJson) : [];
      for (const draft of loadedDrafts) {
        if (draft.toolCallId && draft.idempotencyKey) {
          resumeIdempotencyKeyByToolCallId.set(draft.toolCallId, draft.idempotencyKey);
          registeredIdempotencyCallIds.push(draft.toolCallId);
        }
        if (Array.isArray(draft.expectedVersions) && draft.expectedVersions.length > 0) {
          if (draft.idempotencyKey) {
            resumeVersionsByKey.set(draft.idempotencyKey, draft.expectedVersions);
            registeredKeys.push(draft.idempotencyKey);
          }
          if (draft.toolCallId) {
            resumeVersionsByToolCallId.set(draft.toolCallId, draft.expectedVersions);
            registeredCallIds.push(draft.toolCallId);
          }
        }
      }

      const effectiveWebSearchEnabled =
        input.webSearchEnabled === false
          ? false
          : Boolean(bundle.webSearchService?.readConfig().enabled);
      return await resumeAgentLoop(
        {
          ...input,
          webSearchEnabled: effectiveWebSearchEnabled,
        },
        {
          apiKey: getApiKey(),
          registry: deps.registry,
          toolBus: bundle.toolBus,
          pendingRunRepo: pendingRepo,
          ...(isEphemeral
            ? {
                saveEphemeralPendingRun: (record) => {
                  incognitoRunIds.add(record.runId);
                  ephemeralPendingRunRepo.savePendingRun(record);
                },
              }
            : {}),
          getDynamicAllowedTools: (activeRunId) => {
            const state = skillStatesByRun.get(activeRunId);
            return state ? getEffectiveAllowedTools(state) ?? undefined : undefined;
          },
          getDynamicExtraToolNames: (activeRunId) => {
            const domains = extraToolDomainsByRun.get(activeRunId);
            if (!domains || domains.size === 0) return undefined;
            return new Set(getToolsForExtraDomains([...domains]));
          },
          getSerializableExtraToolDomains: (activeRunId) => {
            const domains = extraToolDomainsByRun.get(activeRunId);
            return domains && domains.size > 0 ? [...domains] : undefined;
          },
          restoreExtraToolDomains: (activeRunId, rawDomains) => {
            const valid = rawDomains.filter(isValidExtraToolDomain);
            if (valid.length > 0) {
              extraToolDomainsByRun.set(activeRunId, new Set(valid));
            }
          },
          getDynamicMinMaxSteps: resolveDynamicMinMaxSteps,
          getSerializableSkillState: (activeRunId) => {
            const state = skillStatesByRun.get(activeRunId);
            return state ? serializeRunSkillState(state) : undefined;
          },
          restoreRunSkillState: (activeRunId, rawState) => {
            const restored = deserializeRunSkillState(rawState, skillCatalog);
            if (restored) {
              skillStatesByRun.set(activeRunId, restored);
            }
          },
          verifyExpectedVersions: verifyVersionsForResume,
          onStreamDelta: emitDelta,
          systemPrompt: deps.systemPrompt ?? defaultSystemPrompt,
          budgetMs: deps.budgetMs,
          now,
          createId: deps.createId,
        });
    } finally {
      inFlightResumeRunIds.delete(input.runId);
      skillStatesByRun.delete(input.runId);
      extraToolDomainsByRun.delete(input.runId);
      if (ephemeralPendingRuns.get(input.runId)?.status !== 'awaiting_approval') {
        incognitoRunIds.delete(input.runId);
      }
      if (pendingSessionKey && activeRunBySessionId.get(pendingSessionKey) === input.runId) {
        activeRunBySessionId.delete(pendingSessionKey);
      }
      for (const key of registeredKeys) {
        resumeVersionsByKey.delete(key);
      }
      for (const callId of registeredCallIds) {
        resumeVersionsByToolCallId.delete(callId);
      }
      for (const callId of registeredIdempotencyCallIds) {
        resumeIdempotencyKeyByToolCallId.delete(callId);
      }
    }
  };

  const reject = async (input: AgentRejectInput): Promise<AgentRejectResult> => {
    const bundle = ensureReposBundle();
    const isEphemeral = ephemeralPendingRuns.has(input.runId);
    const pendingRepo: AgentPendingRunRepository | undefined = isEphemeral
      ? ephemeralPendingRunRepo
      : bundle.pendingRunRepo;
    const outcome = await rejectPendingAgentRun(input, {
      pendingRunRepo: pendingRepo,
      now,
    });
    if (isEphemeral && outcome.ok) {
      incognitoRunIds.delete(input.runId);
    }
    return outcome;
  };

  const listPending = (sessionId?: string): AgentPendingRunSummary[] => {
    const bundle = ensureReposBundle();
    const nowIso = now();
    ephemeralPendingRunRepo.expireStaleRuns(nowIso);
    const mergedById = new Map<string, AgentPendingRun>();
    if (bundle.pendingRunRepo) {
      bundle.pendingRunRepo.expireStaleRuns(nowIso);
      for (const row of bundle.pendingRunRepo.listAwaitingRuns(sessionId)) {
        mergedById.set(row.runId, row);
      }
    }
    for (const row of ephemeralPendingRunRepo.listAwaitingRuns(sessionId)) {
      mergedById.set(row.runId, row);
    }
    return [...mergedById.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((row) => ({
        runId: row.runId,
        sessionId: row.sessionId,
        assistantMessageId: row.assistantMessageId,
        status: row.status,
        pendingActions: parsePendingActionsFromStateJson(row.stateJson),
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }));
  };

  const undo = async (input: AgentUndoInput): Promise<AgentUndoResult> => {
    const bundle = ensureReposBundle();
    return executeAgentUndoToken(input, {
      mutateDB,
      syncJournalMirror: deps.syncJournalMirror ?? deps.onJournalMutated,
      memoryRepo: bundle.memoryRepo,
      getNotesRoot: resolveNotesRoot,
      ftsRepo: bundle.ftsRepo,
      onNotesMutated: deps.onNotesMutated,
      now,
    });
  };

  const hasActiveRun = (): boolean =>
    activeRunIds.size > 0 || activeRunBySessionId.size > 0 || inFlightResumeRunIds.size > 0;

  return {
    run,
    resume,
    reject,
    listPending,
    undo,
    getToolBus: () => ensureReposBundle().toolBus,
    hasActiveRun,
  };
};

let activeAgentService: AIAgentService | null = null;

export type ExternalWriteLeaseGuard = (channel: string) => void;

let externalWriteLeaseGuard: ExternalWriteLeaseGuard | null = null;

export const setExternalWriteLeaseGuard = (guard: ExternalWriteLeaseGuard | null): void => {
  externalWriteLeaseGuard = guard;
};

const assertNoExternalWriteLease = (channel: string): void => {
  externalWriteLeaseGuard?.(channel);
};

export const getSharedAIAgentService = (): AIAgentService | null => activeAgentService;

export const setupAIAgent = (deps?: CreateAIAgentServiceDeps): AIAgentService => {
  activeAgentService = createAIAgentService(deps);

  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.run);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.resume);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.reject);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.listPending);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.undo);

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.run, (_event, input: AgentRunInput) => {
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.run);
    return activeAgentService!.run(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.resume, (_event, input: AgentResumeInput) => {
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.resume);
    return activeAgentService!.resume(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.reject, (_event, input: AgentRejectInput) => {
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.reject);
    return activeAgentService!.reject(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.listPending, (_event, sessionId?: string) =>
    activeAgentService!.listPending(sessionId));

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.undo, (_event, input: AgentUndoInput) => {
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.undo);
    return activeAgentService!.undo(input);
  });

  return activeAgentService;
};
