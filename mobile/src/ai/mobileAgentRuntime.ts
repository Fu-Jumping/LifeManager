import type {
  MobileAgentResumeInput,
  MobileAgentTurnInput,
  MobileCorrelationReport,
  MobileEnergyBudget,
  MobileNoteMeta,
  MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import type {
  AgentExpectedVersion,
  AgentMemoryCenterSnapshot,
  AgentPendingActionDraft,
  AgentPendingRunSummary,
  AgentRunResult,
  AgentToolTraceItem,
  AIChatStreamEvent,
  AIProviderPreset,
  AppSettings,
  MemoryStatus,
  ProfileFieldUpsertRequest,
  UserProfileFieldView,
} from '@/shared/desktopCore';
import type { AgentPendingRunRecord } from '@/storage/aiMemoryRepository';
import { normalizeNotePosixPath } from '@/storage/notesFilesystem';
import type { SqlitePlatformAdapterInternals } from '@/storage/sqlitePlatformAdapter';
import {
  applyGuardedProfileMutation,
  buildMemoryCenterSnapshot,
  buildMemoryTailContext,
} from './memoryEngine';
import {
  applyModifiedArgs,
  captureExpectedVersions,
  classifyWriteRisk,
  computeIdempotencyKey,
  hasForbiddenIdentityArgModification,
  hashCanonicalEntity,
  isNotesWriteTool,
  isWellnessWriteTool,
  LOCAL_RECORDS_READ_TOOLS,
  verifyExpectedVersions,
} from './riskPolicyAndOcc';
import {
  computeEnergyBudgetForDate,
  computeMobileCorrelationReport,
} from './signatureTools';
import {
  callOpenAiCompatibleStep,
  stripInternalToolMarkup,
  THINKING_AGENT_STEP_MAX_TOKENS,
  type AgentChatMessage,
} from './sseClient';
import {
  analyzeTier0Perception,
  CRISIS_HARD_STOP_REPLY,
  resolveLogicalToday,
} from './tier0Perception';
import { createMobileToolRegistry } from './toolRegistry';
import {
  createMonotonicClock,
  generateStableId,
  getOwnRecordValue,
  isValidIsoDate,
  type MobileChatHistoryRecord,
  type MobileLiveFocusSnapshot,
  type MobileToolExecutionContext,
} from './toolTypes';
import { createUndoEngine, type NotesTrashEntry } from './undoEngine';

const DEFAULT_MODEL_BY_PRESET: Partial<Record<AIProviderPreset, string>> = {
  openai: 'gpt-4.1-mini',
  deepseek: 'deepseek-chat',
  'dashscope-qwen': 'qwen-plus',
  'gemini-openai': 'gemini-2.5-flash',
  'moonshot-kimi': 'kimi-k2-0905-preview',
  siliconflow: 'Qwen/Qwen3-8B',
  zhipu: 'glm-4.5-flash',
  'new-api': 'gpt-4.1-mini',
};

const resolveDefaultModelForPreset = (preset: AIProviderPreset): string =>
  DEFAULT_MODEL_BY_PRESET[preset] ?? 'deepseek-chat';

const MAX_AGENT_STEPS = 6;
const PENDING_RUN_TTL_MS = 24 * 60 * 60 * 1000;

const INCOGNITO_BLOCKED_MEMORY_TOOLS: ReadonlySet<string> = new Set([
  'memory.save_fact',
  'memory.save_commitment',
  'memory.update',
  'memory.forget',
  'memory.consolidate',
  'memory.audit_list',
  'memory.search',
  'profile.get',
  'memory.list_commitments',
  'profile.propose_update',
  'chat.search_history',
]);

const isIncognitoSessionId = (sessionId: string): boolean =>
  sessionId.trim().toLowerCase().startsWith('incognito:');

const isIncognitoPendingRecord = (record: Pick<AgentPendingRunRecord, 'sessionId' | 'stateJson'>): boolean => {
  if (isIncognitoSessionId(record.sessionId)) {
    return true;
  }
  try {
    const parsed: unknown = JSON.parse(record.stateJson);
    return isPlainRecord(parsed) && parsed.incognito === true;
  } catch {
    return false;
  }
};

const resolveTargetCount = (args: Record<string, unknown>): number | undefined => {
  if (Array.isArray(args.records)) return args.records.length;
  if (Array.isArray(args.taskIds)) return args.taskIds.length;
  if (Array.isArray(args.items)) return args.items.length;
  return undefined;
};

const SYSTEM_PROMPT = [
  '你是青竹（Qingzhu）移动端生活与成长助手，使用自然、诚实、克制的简体中文回复。',
  '1. 低风险查询与安全记录可直接执行并说明结果与可撤销方式；涉及删除、覆盖、批量改期、笔记修改或高影响任务改动时必须等待用户审批确认。',
  '2. 绝对禁止硬删除、清空全库或接触任何 API 密钥与私密凭证。',
  '3. 分析跨维度规律时必须遵守 5 天同日有效样本门槛，样本不足时坦诚说明暂不能下结论。',
  '4. 绝不输出任何内部工具调用标签（如 <tool_call>、<think>、DSML 等）。',
].join('\n');

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const addMsToIso = (baseIso: string, deltaMs: number): string => {
  const parsed = Date.parse(baseIso);
  if (!Number.isFinite(parsed)) {
    return baseIso;
  }
  return new Date(parsed + deltaMs).toISOString();
};

const summarizeArgs = (args: Record<string, unknown>): string => {
  try {
    const raw = JSON.stringify(args);
    return raw.length > 140 ? `${raw.slice(0, 140)}…` : raw;
  } catch {
    return '{}';
  }
};

const buildExpectedVersionRefsForTool = (
  toolName: string,
  args: Record<string, unknown>,
  logicalToday: string,
  notesTrash?: ReadonlyMap<string, { path: string; content: string; meta?: MobileNoteMeta | null; deletedAt: string }>,
): Array<{ collection: string; entityId: string; date?: string; notePath?: string }> => {
  if (toolName === 'notes.create_dir' && typeof args.dirPath === 'string' && args.dirPath.trim()) {
    const dir = args.dirPath.trim().replace(/\/+$/, '');
    let readmePath = `${dir}/README.md`;
    try {
      readmePath = normalizeNotePosixPath(`${dir}/README.md`);
    } catch {
      // Keep raw fallback path; tool validation/execution will reject invalid traversal paths.
    }
    return [{ collection: 'notes', entityId: readmePath, notePath: readmePath }];
  }
  if (toolName === 'notes.restore' && typeof args.trashId === 'string' && args.trashId.trim()) {
    const entry = notesTrash?.get(args.trashId.trim());
    if (entry) {
      return [{ collection: 'notes', entityId: entry.path, notePath: entry.path }];
    }
    return [];
  }
  if (toolName === 'notes.rename' || toolName === 'notes.move') {
    const refs: Array<{ collection: string; entityId: string; notePath?: string }> = [];
    if (typeof args.sourcePath === 'string' && args.sourcePath.trim()) {
      const p = args.sourcePath.trim();
      refs.push({ collection: 'notes', entityId: p, notePath: p });
    }
    if (typeof args.targetPath === 'string' && args.targetPath.trim()) {
      const p = args.targetPath.trim();
      refs.push({ collection: 'notes', entityId: p, notePath: p });
    }
    return refs;
  }
  if (toolName === 'notes.meta_set' && typeof args.relativePath === 'string' && args.relativePath.trim()) {
    const p = args.relativePath.trim();
    return [{ collection: 'notesMeta', entityId: p, notePath: p }];
  }
  if (toolName.startsWith('notes.') && typeof args.relativePath === 'string' && args.relativePath.trim()) {
    const p = args.relativePath.trim();
    return [{ collection: 'notes', entityId: p, notePath: p }];
  }
  if (toolName === 'focusLog.delete' || toolName === 'focusLog.replace' || toolName === 'focusLog.restore') {
    if (typeof args.logId === 'string' && args.logId.trim()) {
      return [{ collection: 'focusLogs', entityId: args.logId.trim() }];
    }
  }
  if (toolName === 'habit.archive' || toolName === 'habit.update') {
    if (typeof args.habitId === 'string' && args.habitId.trim()) {
      return [{ collection: 'habits', entityId: args.habitId.trim() }];
    }
  }
  if (toolName === 'dietFavorite.soft_delete' && typeof args.favoriteId === 'string' && args.favoriteId.trim()) {
    return [{ collection: 'dietFavorites', entityId: args.favoriteId.trim() }];
  }
  if (toolName === 'dietFavorite.upsert' && typeof args.id === 'string' && args.id.trim()) {
    return [{ collection: 'dietFavorites', entityId: args.id.trim() }];
  }
  if (toolName === 'habit.checkIn') {
    const habitId = typeof args.habitId === 'string' && args.habitId.trim() ? args.habitId.trim() : '';
    const date = typeof args.date === 'string' && args.date.trim() ? args.date.trim() : logicalToday;
    const refs: Array<{ collection: string; entityId: string; date?: string }> = [];
    if (habitId) {
      refs.push({ collection: 'habits', entityId: habitId });
      refs.push({ collection: 'habitRecords', entityId: `${habitId}:${date}`, date });
    }
    return refs;
  }
  if (toolName === 'water.set_goal') {
    return [{ collection: 'settings', entityId: 'settings' }];
  }
  if (toolName === 'water.softDeleteIntake' || toolName === 'water.restore_intake') {
    const date = typeof args.date === 'string' && args.date.trim() ? args.date.trim() : logicalToday;
    const entityId = typeof args.intakeId === 'string' && args.intakeId.trim() ? args.intakeId.trim() : date;
    return [{ collection: 'waterRecords', entityId, date }];
  }
  if (toolName === 'water.setAmount') {
    const date = typeof args.date === 'string' && args.date.trim() ? args.date.trim() : logicalToday;
    return [{ collection: 'waterRecords', entityId: date, date }];
  }
  if (toolName === 'sleep.upsert') {
    const date = typeof args.date === 'string' && args.date.trim() ? args.date.trim() : logicalToday;
    return [{ collection: 'sleepRecords', entityId: date, date }];
  }
  if (toolName === 'sleep.batch_upsert' && Array.isArray(args.records)) {
    const seen = new Set<string>();
    const refs: Array<{ collection: string; entityId: string; date?: string }> = [];
    for (const raw of args.records) {
      if (isPlainRecord(raw) && isValidIsoDate(raw.date) && !seen.has(raw.date)) {
        seen.add(raw.date);
        refs.push({ collection: 'sleepRecords', entityId: raw.date, date: raw.date });
      }
    }
    return refs;
  }
  if (toolName === 'taskOccurrence.upsert') {
    const taskId = typeof args.taskId === 'string' && args.taskId.trim() ? args.taskId.trim() : '';
    const occDate = typeof args.occurrenceDate === 'string' && args.occurrenceDate.trim()
      ? args.occurrenceDate.trim()
      : logicalToday;
    return taskId
      ? [{ collection: 'taskOccurrences', entityId: `${taskId}:${occDate}`, date: occDate }]
      : [];
  }
  if (toolName === 'semester.soft_delete' && typeof args.semesterId === 'string' && args.semesterId.trim()) {
    return [{ collection: 'semesters', entityId: args.semesterId.trim() }];
  }
  if (toolName === 'semester.upsert' && typeof args.id === 'string' && args.id.trim()) {
    return [{ collection: 'semesters', entityId: args.id.trim() }];
  }
  if (toolName === 'course.softDelete' && typeof args.courseId === 'string' && args.courseId.trim()) {
    return [{ collection: 'courses', entityId: args.courseId.trim() }];
  }
  if (toolName === 'course.setException' && typeof args.courseId === 'string' && args.courseId.trim()) {
    return [{ collection: 'courses', entityId: args.courseId.trim() }];
  }
  if (toolName === 'course.upsert' && typeof args.id === 'string' && args.id.trim()) {
    return [{ collection: 'courses', entityId: args.id.trim() }];
  }
  if (toolName === 'courseException.soft_delete' && typeof args.exceptionId === 'string' && args.exceptionId.trim()) {
    return [{ collection: 'courseExceptions', entityId: args.exceptionId.trim() }];
  }
  if (toolName === 'countdown.softDelete' && typeof args.countdownId === 'string' && args.countdownId.trim()) {
    return [{ collection: 'countdowns', entityId: args.countdownId.trim() }];
  }
  if (toolName === 'countdown.upsert' && typeof args.id === 'string' && args.id.trim()) {
    return [{ collection: 'countdowns', entityId: args.id.trim() }];
  }
  if (toolName === 'weeklyReview.softDelete' && typeof args.reviewId === 'string' && args.reviewId.trim()) {
    return [{ collection: 'weeklyReviews', entityId: args.reviewId.trim() }];
  }
  if (toolName === 'weeklyReview.replace' || toolName === 'weeklyReview.append') {
    const startDate = typeof args.startDate === 'string' && args.startDate.trim()
      ? args.startDate.trim()
      : logicalToday;
    return [{ collection: 'weeklyReviews', entityId: startDate, date: startDate }];
  }
  if (toolName === 'reflectionLetter.generate_or_save') {
    const weekStart = typeof args.weekStart === 'string' && args.weekStart.trim()
      ? args.weekStart.trim()
      : logicalToday;
    return [{ collection: 'reflectionLetters', entityId: weekStart, date: weekStart }];
  }
  if (
    (toolName === 'reflectionLetter.soft_delete' || toolName === 'reflectionLetter.act')
    && typeof args.letterId === 'string'
    && args.letterId.trim()
  ) {
    return [{ collection: 'reflectionLetters', entityId: args.letterId.trim() }];
  }
  if (
    (toolName === 'memory.forget' || toolName === 'memory.update')
    && typeof args.memoryId === 'string'
    && args.memoryId.trim()
  ) {
    return [{ collection: 'memoryItems', entityId: args.memoryId.trim() }];
  }
  if (typeof args.taskId === 'string' && args.taskId.trim()) {
    return [{ collection: 'tasks', entityId: args.taskId.trim() }];
  }
  if (Array.isArray(args.taskIds)) {
    return args.taskIds
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      .map((id) => ({ collection: 'tasks', entityId: id.trim() }));
  }
  if (toolName.startsWith('journal.')) {
    const date = typeof args.date === 'string' && args.date.trim() ? args.date.trim() : logicalToday;
    return [{ collection: 'journals', entityId: date, date }];
  }
  if (typeof args.recordId === 'string' && args.recordId.trim()) {
    if (toolName.startsWith('diet.')) return [{ collection: 'dietRecords', entityId: args.recordId.trim() }];
    if (toolName.startsWith('sleep.')) return [{ collection: 'sleepRecords', entityId: args.recordId.trim() }];
    if (toolName.startsWith('habitRecord.')) return [{ collection: 'habitRecords', entityId: args.recordId.trim() }];
    if (toolName.startsWith('taskProgress.')) return [{ collection: 'progressRecords', entityId: args.recordId.trim() }];
  }
  if (toolName === 'settings.update_public') {
    return [{ collection: 'settings', entityId: 'settings' }];
  }
  return [];
};

const parsePendingActionsFromStateJson = (stateJson: string): AgentPendingActionDraft[] => {
  try {
    const parsed: unknown = JSON.parse(stateJson);
    if (!isPlainRecord(parsed) || !Array.isArray(parsed.pendingActions)) {
      return [];
    }
    return parsed.pendingActions as AgentPendingActionDraft[];
  } catch {
    return [];
  }
};

const buildToolLabel = (toolName: string): string => {
  const labels: Record<string, string> = {
    'task.create': '创建任务（可微调字段）',
    'task.updateFields': '修改任务字段',
    'task.softDelete': '移入任务回收站',
    'tasks.batch_reschedule': '批量改期任务',
    'tasks.batch_update': '批量修改任务',
    'journal.replaceDay': '替换当日日记',
    'notes.create_note': '新建笔记',
    'notes.append_to_note': '追加笔记内容',
    'notes.update_note': '更新笔记内容',
    'course.setException': '登记调停课异常',
    'memory.forget': '遗忘长期记忆',
    'weeklyReview.replace': '替换周复盘',
    'weeklyReview.softDelete': '删除周复盘',
    'settings.update_public': '调整高敏偏好开关',
    'web.search': '确认执行联网搜索',
  };
  return labels[toolName] ?? `确认执行 ${toolName}`;
};

const buildPendingSummary = (toolName: string, args: Record<string, unknown>): string => {
  if (toolName === 'web.search' && typeof args.query === 'string' && args.query.trim()) {
    return `${buildToolLabel(toolName)}：「${args.query.trim()}」`;
  }
  if (typeof args.title === 'string' && args.title.trim()) {
    return `${buildToolLabel(toolName)}：「${args.title.trim()}」`;
  }
  if (typeof args.relativePath === 'string' && args.relativePath.trim()) {
    return `${buildToolLabel(toolName)}：「${args.relativePath.trim()}」`;
  }
  if (typeof args.date === 'string' && args.date.trim()) {
    return `${buildToolLabel(toolName)}（${args.date.trim()}）`;
  }
  return buildToolLabel(toolName);
};

const formatWebSearchSummary = (baseSummary: string, data: Record<string, unknown>): string => {
  const answer = typeof data.answer === 'string' ? data.answer.trim() : '';
  const rawCitations = Array.isArray(data.citations) ? data.citations : [];
  const citationLines = rawCitations
    .filter(isPlainRecord)
    .slice(0, 5)
    .map((item, idx) => {
      const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '';
      const url = typeof item.url === 'string' && item.url.trim() ? item.url.trim() : '';
      const snippet = typeof item.snippet === 'string' && item.snippet.trim() ? item.snippet.trim() : '';
      const heading = title ? `${idx + 1}. ${title}` : `${idx + 1}. ${url || '参考来源'}`;
      const parts = [heading];
      if (url && url !== title) {
        parts.push(`（${url}）`);
      }
      if (snippet) {
        parts.push(`：${snippet}`);
      }
      return parts.join('');
    });
  const sections = [baseSummary];
  if (answer) {
    sections.push(answer);
  }
  if (citationLines.length > 0) {
    sections.push(`参考来源：\n${citationLines.join('\n')}`);
  }
  return sections.join('\n');
};

export interface CreateMobileAgentRuntimeDeps {
  internals: SqlitePlatformAdapterInternals;
  anchorDate?: string;
  fetchImpl?: typeof fetch;
  now?: () => string;
}

export type MobileAgentRuntime = MobilePlatformAdapter['ai'] & {
  getToolCatalogSummary: () => { coreCount: number; extraCount: number; totalCount: number };
};

/**
 * 创建移动端完整 AI 智能体运行时（支持真流式 SSE + 多步工具循环 + Tier 0/A/B/C 分级 + OCC/幂等 + 撤销引擎 + 免密钥演示沙盒）。
 */
export function createMobileAgentRuntime(
  deps: CreateMobileAgentRuntimeDeps,
): MobileAgentRuntime {
  const { internals } = deps;
  const anchorDate = deps.anchorDate ?? internals.anchorDate;
  const makeNowIso = createMonotonicClock(deps.now);
  const registry = createMobileToolRegistry();
  const notesTrash = new Map<string, NotesTrashEntry>();
  const undoEngine = createUndoEngine(internals, makeNowIso, notesTrash);
  const chatHistory: MobileChatHistoryRecord[] = [];
  const incognitoPendingRuns = new Map<string, AgentPendingRunRecord>();
  const incognitoCommittedIdempotency = new Map<
    string,
    { runId: string; toolCallId: string; committedAt: string }
  >();
  const resumingRunIds = new Set<string>();

  const savePendingRunRecord = async (
    isIncognito: boolean,
    params: {
      runId: string;
      sessionId: string;
      assistantMessageId: string;
      stateJson: Record<string, unknown>;
      expectedVersions: AgentExpectedVersion[];
      idempotencyKey: string;
      status: 'awaiting_approval';
      expiresAt: string;
      createdAt: string;
      updatedAt: string;
    },
  ): Promise<void> => {
    if (isIncognito) {
      incognitoPendingRuns.set(params.runId, {
        runId: params.runId,
        sessionId: params.sessionId,
        assistantMessageId: params.assistantMessageId,
        stateJson: JSON.stringify(params.stateJson),
        expectedVersions: [...params.expectedVersions],
        idempotencyKey: params.idempotencyKey,
        status: params.status,
        expiresAt: params.expiresAt,
        createdAt: params.createdAt,
        updatedAt: params.updatedAt,
      });
      return;
    }
    await internals.aiMemory.savePendingRun(params);
    internals.emitChange('memory', params.runId);
  };
  const liveFocus: MobileLiveFocusSnapshot = {
    status: 'idle',
    mode: 'pomodoro',
    taskId: null,
    label: '专注计时',
    durationMinutes: 25,
    elapsedSeconds: 0,
    idlePreviewMinutes: 25,
    floatingVisible: false,
    startedAt: null,
    updatedAt: makeNowIso(),
  };
  let runSeq = 0;

  const emitEvent = (
    onStream: ((event: AIChatStreamEvent) => void) | undefined,
    runId: string,
    kind: AIChatStreamEvent['kind'],
    payload: string,
    stepIndex?: number,
  ): void => {
    onStream?.({
      runId,
      kind,
      payload,
      at: makeNowIso(),
      ...(stepIndex !== undefined ? { stepIndex } : {}),
    });
  };

  const readMemoryVersion = async (
    memoryId: string,
  ): Promise<{ updatedAt: string | null; contentHash: string | null } | null> => {
    const withDeleted = await internals.aiMemory.getMemoryItem(memoryId, { includeDeleted: true });
    if (!withDeleted) {
      return null;
    }
    const withoutDeleted = await internals.aiMemory.getMemoryItem(memoryId, { includeDeleted: false });
    const deletedFlag = withoutDeleted === null ? 'deleted' : 'live';
    return {
      updatedAt: withDeleted.lastConfirmedAt ?? null,
      contentHash: `${withDeleted.status}::${deletedFlag}::${withDeleted.title}::${withDeleted.content}`,
    };
  };

  const readNoteMetaHash = async (notePath: string): Promise<string | null> => {
    try {
      const normalizedPath = normalizeNotePosixPath(notePath);
      const allMeta = await internals.notesFs.readMeta();
      const entry = getOwnRecordValue(allMeta, normalizedPath);
      return entry !== undefined ? hashCanonicalEntity(entry) : null;
    } catch {
      return null;
    }
  };

  const captureVersionsWithNotesAndMemory = async (
    refs: readonly { collection: string; entityId: string; date?: string; notePath?: string }[],
  ): Promise<AgentExpectedVersion[]> => {
    const snap = await internals.collections.getSnapshot();
    const versions = captureExpectedVersions(snap, refs);
    const enriched: AgentExpectedVersion[] = [];
    for (const v of versions) {
      if (v.collection === 'notesMeta') {
        const sha = await readNoteMetaHash(v.notePath ?? v.entityId);
        enriched.push({
          ...v,
          expectedContentHash: sha,
        });
      } else if (v.collection === 'notes' || v.notePath) {
        let sha: string | null = null;
        try {
          const doc = await internals.notesFs.readNote(v.notePath ?? v.entityId);
          sha = doc?.sha256 ?? null;
        } catch {
          sha = null;
        }
        enriched.push({
          ...v,
          expectedContentHash: sha,
        });
      } else if (v.collection === 'memoryItems') {
        const ver = await readMemoryVersion(v.entityId);
        enriched.push({
          ...v,
          expectedUpdatedAt: ver?.updatedAt ?? null,
          expectedContentHash: ver?.contentHash ?? null,
        });
      } else {
        enriched.push(v);
      }
    }
    return enriched;
  };

  const createToolContext = async (
    sessionId: string,
    runId: string,
    toolCallId: string,
    logicalToday: string,
    loadedExtraDomains: Set<string>,
    settings: AppSettings,
  ): Promise<MobileToolExecutionContext> => ({
    internals,
    undoEngine,
    liveFocus,
    notesTrash,
    chatHistory,
    nowIso: makeNowIso(),
    logicalToday,
    sessionId,
    runId,
    toolCallId,
    settings,
    loadedExtraDomains,
    fetchImpl: deps.fetchImpl ?? globalThis.fetch,
    webSearchKey: await internals.secretStore.getWebSearchKey(),
  });

  const isLocalRecordsReadBlocked = (toolName: string, settings: AppSettings): boolean => {
    if (settings.ai?.allowLocalRecordsRead !== false) return false;
    return LOCAL_RECORDS_READ_TOOLS.has(toolName);
  };

  const executeToolSafely = async (
    registered: NonNullable<ReturnType<typeof registry.getTool>>,
    args: Record<string, unknown>,
    ctx: MobileToolExecutionContext,
  ) => {
    try {
      return await registered.execute(args, ctx);
    } catch (err) {
      return {
        kind: 'blocked' as const,
        code: 'execution_error',
        message: err instanceof Error ? err.message : '工具执行时发生异常',
        recoverable: true,
      };
    }
  };

  const runDemoSandboxTurn = async (
    input: MobileAgentTurnInput,
    runId: string,
    assistantMessageId: string,
    perception: ReturnType<typeof analyzeTier0Perception>,
    settings: AppSettings,
    isIncognito: boolean,
    onStream?: (event: AIChatStreamEvent) => void,
  ): Promise<AgentRunResult> => {
    const nowIso = makeNowIso();
    const loadedExtraDomains = new Set<string>();
    const toolTrace: AgentToolTraceItem[] = [];
    const normalized = input.input.trim();
    const activeDate = isValidIsoDate(input.activeDate) ? input.activeDate : perception.logicalToday;

    emitEvent(onStream, runId, 'status', '免密钥演示沙盒已启动，正在读取本地状态…', 0);
    emitEvent(
      onStream,
      runId,
      'reasoning-delta',
      '已进入免密钥演示沙盒：先读取本地真实快照，再根据意图演示只读洞察、可撤销低风险写入或待审批确认卡。',
      0,
    );

    const ctx = await createToolContext(
      input.sessionId,
      runId,
      'tc-demo-read-1',
      activeDate,
      loadedExtraDomains,
      settings,
    );

    // 1. 精力预算请求
    if (/精力|预算|负荷|课表|排期/.test(normalized)) {
      if (isLocalRecordsReadBlocked('planning.get_energy_budget', settings)) {
        const blockedMsg = '【免密钥演示沙盒】当前已关闭「读取本地记录」权限开关，已拦截精力预算查询。';
        toolTrace.push({
          toolCallId: 'tc-demo-energy-1',
          toolName: 'planning.get_energy_budget',
          step: 0,
          riskTier: 'read',
          status: 'blocked',
          argumentSummary: summarizeArgs({ startDate: activeDate, endDate: activeDate }),
          errorCode: 'local_records_read_blocked',
          errorMessage: blockedMsg,
          durationMs: 1,
        });
        emitEvent(onStream, runId, 'text-delta', blockedMsg, 0);
        emitEvent(onStream, runId, 'done', '', 0);
        if (!isIncognito) {
          chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
          chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: blockedMsg, createdAt: nowIso });
        }
        return {
          ok: true,
          status: 'completed',
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          route: perception.route,
          emotionLevel: perception.emotionLevel,
          circadianWindow: perception.circadianWindow,
          replyText: blockedMsg,
          toolTrace,
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        };
      }
      emitEvent(onStream, runId, 'tool-call-start', 'planning.get_energy_budget', 0);
      const budgetTool = registry.getTool('planning.get_energy_budget')!;
      const outcome = await executeToolSafely(budgetTool, { startDate: activeDate, endDate: activeDate }, ctx);
      const summary = outcome.kind === 'ok' ? outcome.summary : outcome.message;
      toolTrace.push({
        toolCallId: 'tc-demo-energy-1',
        toolName: 'planning.get_energy_budget',
        step: 0,
        riskTier: 'read',
        status: outcome.kind === 'ok' ? 'succeeded' : 'blocked',
        argumentSummary: summarizeArgs({ startDate: activeDate, endDate: activeDate }),
        resultSummary: summary,
        durationMs: 4,
      });
      emitEvent(onStream, runId, 'tool-call-result', summary, 0);
      const replyText = `【免密钥演示沙盒】${summary} 你也可以点击下方按钮查看完整精力预算与深度专注建议。`;
      emitEvent(onStream, runId, 'text-delta', replyText, 0);
      emitEvent(onStream, runId, 'done', '', 0);
      if (!isIncognito) {
        chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
        chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: replyText, createdAt: nowIso });
      }
      return {
        ok: true,
        status: 'completed',
        runId,
        sessionId: input.sessionId,
        assistantMessageId,
        route: perception.route,
        emotionLevel: perception.emotionLevel,
        circadianWindow: perception.circadianWindow,
        replyText,
        reasoning: '演示沙盒执行精力预算测算。',
        reasoningSteps: [{ step: 0, text: '调用 planning.get_energy_budget 汇总睡眠、课表与历史峰值时段。' }],
        toolTrace,
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 6 },
      };
    }

    // 2. 关联洞察请求（强制 5 天样本门槛）
    if (/关联|规律|相关性|趋势|睡眠.*专注/.test(normalized)) {
      if (isLocalRecordsReadBlocked('patterns.correlate', settings)) {
        const blockedMsg = '【免密钥演示沙盒】当前已关闭「读取本地记录」权限开关，已拦截多维规律分析。';
        toolTrace.push({
          toolCallId: 'tc-demo-corr-1',
          toolName: 'patterns.correlate',
          step: 0,
          riskTier: 'read',
          status: 'blocked',
          argumentSummary: summarizeArgs({ dimensions: ['sleep', 'focus', 'mood'], endDate: activeDate }),
          errorCode: 'local_records_read_blocked',
          errorMessage: blockedMsg,
          durationMs: 1,
        });
        emitEvent(onStream, runId, 'text-delta', blockedMsg, 0);
        emitEvent(onStream, runId, 'done', '', 0);
        if (!isIncognito) {
          chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
          chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: blockedMsg, createdAt: nowIso });
        }
        return {
          ok: true,
          status: 'completed',
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          route: perception.route,
          emotionLevel: perception.emotionLevel,
          circadianWindow: perception.circadianWindow,
          replyText: blockedMsg,
          toolTrace,
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        };
      }
      emitEvent(onStream, runId, 'tool-call-start', 'patterns.correlate', 0);
      const corrTool = registry.getTool('patterns.correlate')!;
      const outcome = await executeToolSafely(
        corrTool,
        { dimensions: ['sleep', 'focus', 'mood'], endDate: activeDate },
        ctx,
      );
      const summary = outcome.kind === 'ok' ? outcome.summary : outcome.message;
      toolTrace.push({
        toolCallId: 'tc-demo-corr-1',
        toolName: 'patterns.correlate',
        step: 0,
        riskTier: 'read',
        status: outcome.kind === 'ok' ? 'succeeded' : 'blocked',
        argumentSummary: summarizeArgs({ dimensions: ['sleep', 'focus', 'mood'], endDate: activeDate }),
        resultSummary: summary,
        durationMs: 5,
      });
      emitEvent(onStream, runId, 'tool-call-result', summary, 0);
      const replyText = `【免密钥演示沙盒】${summary}`;
      emitEvent(onStream, runId, 'text-delta', replyText, 0);
      emitEvent(onStream, runId, 'done', '', 0);
      if (!isIncognito) {
        chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
        chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: replyText, createdAt: nowIso });
      }
      return {
        ok: true,
        status: 'completed',
        runId,
        sessionId: input.sessionId,
        assistantMessageId,
        route: perception.route,
        emotionLevel: perception.emotionLevel,
        circadianWindow: perception.circadianWindow,
        replyText,
        reasoning: '演示沙盒执行多维关联分析（遵守 5 天同日样本门槛）。',
        reasoningSteps: [{ step: 0, text: '调用 patterns.correlate 检查有效同日交叉样本天数。' }],
        toolTrace,
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 7 },
      };
    }

    // 3. 明确饮水/专注低风险自动记录（演示真实 Tier A + 一键撤销）
    if (/喝水|饮水|\d+\s*ml/i.test(normalized)) {
      const mlMatch = normalized.match(/(\d{2,4})\s*ml/i);
      const amount = mlMatch ? Number(mlMatch[1]) : 300;
      if (settings.ai?.allowWellnessWrites === false) {
        const blockedMsg = '【免密钥演示沙盒】当前已关闭「允许 AI 写入健康记录」开关，已拦截饮水写入。';
        toolTrace.push({
          toolCallId: 'tc-demo-water-1',
          toolName: 'water.setAmount',
          step: 0,
          riskTier: 'tier_a',
          status: 'blocked',
          argumentSummary: summarizeArgs({ date: activeDate, amount, mode: 'add' }),
          errorCode: 'wellness_write_blocked',
          errorMessage: blockedMsg,
          durationMs: 1,
        });
        emitEvent(onStream, runId, 'text-delta', blockedMsg, 0);
        emitEvent(onStream, runId, 'done', '', 0);
        if (!isIncognito) {
          chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
          chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: blockedMsg, createdAt: nowIso });
        }
        return {
          ok: true,
          status: 'completed',
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          route: perception.route,
          emotionLevel: perception.emotionLevel,
          circadianWindow: perception.circadianWindow,
          replyText: blockedMsg,
          toolTrace,
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        };
      }
      if (settings.ai?.autoLowRiskWrites === false) {
        const draftArgs: Record<string, unknown> = { date: activeDate, amount, mode: 'add' };
        const toolCallId = `tc-${runId}-water-approve-1`;
        const idempotencyKey = computeIdempotencyKey(runId, toolCallId, 'water.setAmount', draftArgs);
        const refs = buildExpectedVersionRefsForTool('water.setAmount', draftArgs, activeDate, notesTrash);
        const expectedVersions = await captureVersionsWithNotesAndMemory(refs);
        const pendingAction: AgentPendingActionDraft = {
          toolCallId,
          toolName: 'water.setAmount',
          riskTier: 'tier_b',
          label: '记录饮水量',
          summary: `追加 ${activeDate} 饮水 ${amount}ml`,
          args: draftArgs,
          expectedVersions,
          idempotencyKey,
        };
        const expiresAt = addMsToIso(nowIso, PENDING_RUN_TTL_MS);

        await savePendingRunRecord(isIncognito, {
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          stateJson: { pendingActions: [pendingAction], incognito: isIncognito, activeDate },
          expectedVersions,
          idempotencyKey,
          status: 'awaiting_approval',
          expiresAt,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        toolTrace.push({
          toolCallId,
          toolName: 'water.setAmount',
          step: 0,
          riskTier: 'tier_b',
          status: 'awaiting_approval',
          argumentSummary: summarizeArgs(draftArgs),
          resultSummary: isIncognito ? '已生成仅本次会话可见的饮水待确认审批卡' : '已生成饮水待确认审批卡并持久化至本地数据库',
          durationMs: 3,
        });

        emitEvent(onStream, runId, 'proposal-created', JSON.stringify(pendingAction), 0);

        const replyText = [
          `【免密钥演示沙盒】当前已关闭「低风险自动写入」，已为你准备好追加 ${amount}ml 饮水的待确认审批卡（${activeDate}）。`,
          '请先在下方确认卡里核对或调整毫升数，再点击「确认写入」或「暂不执行」。',
        ].join('\n\n');
        emitEvent(onStream, runId, 'text-delta', replyText, 0);
        emitEvent(onStream, runId, 'done', '', 0);
        if (!isIncognito) {
          chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
          chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: replyText, createdAt: nowIso });
        }
        return {
          ok: true,
          status: 'awaiting_approval',
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          route: perception.route,
          emotionLevel: perception.emotionLevel,
          circadianWindow: perception.circadianWindow,
          replyText,
          reasoning: '演示沙盒检测到 autoLowRiskWrites === false，改为生成 Tier B 审批卡等待用户确认。',
          reasoningSteps: [{ step: 0, text: '依据「低风险自动写入」关闭状态，将 water.setAmount 转为待审批确认卡并写入 agent_pending_runs。' }],
          toolTrace,
          pendingActions: [pendingAction],
          pendingExpiresAt: expiresAt,
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 6 },
        };
      }
      const waterTool = registry.getTool('water.setAmount')!;
      emitEvent(onStream, runId, 'tool-call-start', 'water.setAmount', 0);
      const outcome = await executeToolSafely(waterTool, { date: activeDate, amount, mode: 'add' }, ctx);
      const summary = outcome.kind === 'ok' ? outcome.summary : outcome.message;
      toolTrace.push({
        toolCallId: 'tc-demo-water-1',
        toolName: 'water.setAmount',
        step: 0,
        riskTier: 'tier_a',
        status: outcome.kind === 'ok' ? 'succeeded' : 'blocked',
        argumentSummary: summarizeArgs({ date: activeDate, amount, mode: 'add' }),
        resultSummary: summary,
        undoToken: outcome.kind === 'ok' ? outcome.undoToken : undefined,
        durationMs: 6,
      });
      emitEvent(onStream, runId, 'tool-call-result', summary, 0);
      const replyText = `【免密钥演示沙盒】${summary} 这属于低风险自动记录，你可以随时点击卡片上的「撤销」一键恢复。`;
      emitEvent(onStream, runId, 'text-delta', replyText, 0);
      emitEvent(onStream, runId, 'done', '', 0);
      if (!isIncognito) {
        chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
        chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: replyText, createdAt: nowIso });
      }
      return {
        ok: true,
        status: 'completed',
        runId,
        sessionId: input.sessionId,
        assistantMessageId,
        route: perception.route,
        emotionLevel: perception.emotionLevel,
        circadianWindow: perception.circadianWindow,
        replyText,
        reasoning: '演示沙盒执行低风险饮水追加并生成真实撤销凭证。',
        reasoningSteps: [{ step: 0, text: '识别饮水记录意图，直接调用 water.setAmount 并登记逆操作日志。' }],
        toolTrace,
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 8 },
      };
    }

    // 4. 默认演示轮次：真实读取快照 + 持久化真实 Tier B 审批卡
    let snapSummary = '已跳过本地记录读取（当前权限开关已关闭）。';
    if (isLocalRecordsReadBlocked('context.get_daily_snapshot', settings)) {
      toolTrace.push({
        toolCallId: 'tc-demo-snap-1',
        toolName: 'context.get_daily_snapshot',
        step: 0,
        riskTier: 'read',
        status: 'blocked',
        argumentSummary: summarizeArgs({ date: activeDate }),
        errorCode: 'local_records_read_blocked',
        errorMessage: '当前已关闭「读取本地记录」权限开关。',
        durationMs: 1,
      });
    } else {
      const snapTool = registry.getTool('context.get_daily_snapshot')!;
      emitEvent(onStream, runId, 'tool-call-start', 'context.get_daily_snapshot', 0);
      const snapOutcome = await executeToolSafely(snapTool, { date: activeDate }, ctx);
      snapSummary = snapOutcome.kind === 'ok' ? snapOutcome.summary : snapOutcome.message;
      toolTrace.push({
        toolCallId: 'tc-demo-snap-1',
        toolName: 'context.get_daily_snapshot',
        step: 0,
        riskTier: 'read',
        status: snapOutcome.kind === 'ok' ? 'succeeded' : 'blocked',
        argumentSummary: summarizeArgs({ date: activeDate }),
        resultSummary: snapSummary,
        durationMs: 4,
      });
      emitEvent(onStream, runId, 'tool-call-result', snapSummary, 0);
    }

    const draftArgs: Record<string, unknown> = {
      title: normalized && normalized.length <= 28 && !/你好|演示|体验/.test(normalized)
        ? normalized
        : '完成分布式系统真题复盘',
      planDate: activeDate,
      startTime: '19:30',
      endTime: '20:30',
      estimatedTime: 60,
      description: '由免密钥演示沙盒生成的待审批任务草稿，支持在确认前直接微调任意字段。',
      scene: 'study',
      quadrant: 'q1',
      isDailyPlan: true,
    };
    const toolCallId = `tc-${runId}-approve-1`;
    const idempotencyKey = computeIdempotencyKey(runId, toolCallId, 'task.create', draftArgs);
    const expectedVersions = await captureVersionsWithNotesAndMemory([]);
    const pendingAction: AgentPendingActionDraft = {
      toolCallId,
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '创建任务（可微调字段）',
      summary: `新建任务「${String(draftArgs.title)}」并加入 ${activeDate} 计划`,
      args: draftArgs,
      expectedVersions,
      idempotencyKey,
    };
    const expiresAt = addMsToIso(nowIso, PENDING_RUN_TTL_MS);

    await savePendingRunRecord(isIncognito, {
      runId,
      sessionId: input.sessionId,
      assistantMessageId,
      stateJson: { pendingActions: [pendingAction], incognito: isIncognito, activeDate },
      expectedVersions,
      idempotencyKey,
      status: 'awaiting_approval',
      expiresAt,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    toolTrace.push({
      toolCallId,
      toolName: 'task.create',
      step: 0,
      riskTier: 'tier_b',
      status: 'awaiting_approval',
      argumentSummary: summarizeArgs(draftArgs),
      resultSummary: isIncognito ? '已生成仅本次会话可见的待确认审批卡' : '已生成待确认审批卡并持久化至本地数据库',
      durationMs: 3,
    });

    emitEvent(onStream, runId, 'proposal-created', JSON.stringify(pendingAction), 0);

    const replyText = [
      `【免密钥演示沙盒】${snapSummary}`,
      `已为你准备好一条待确认的任务草稿「${String(draftArgs.title)}」（${activeDate} 19:30–20:30，预计 60 分钟）。`,
      '请先在下方确认卡里勾选或微调任意字段，再点击「确认写入」或「暂不执行」。',
    ].join('\n\n');
    emitEvent(onStream, runId, 'text-delta', replyText, 0);
    emitEvent(onStream, runId, 'done', '', 0);

    if (!isIncognito) {
      chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
      chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: replyText, createdAt: nowIso });
    }

    return {
      ok: true,
      status: 'awaiting_approval',
      runId,
      sessionId: input.sessionId,
      assistantMessageId,
      route: perception.route,
      emotionLevel: perception.emotionLevel,
      circadianWindow: perception.circadianWindow,
      replyText,
      reasoning: '免密钥演示沙盒读取真实本地记录并持久化待审批任务草稿。',
      reasoningSteps: [{ step: 0, text: '先调用 context.get_daily_snapshot 读取当天状态，再创建 Tier B 审批卡写入 agent_pending_runs。' }],
      toolTrace,
      pendingActions: [pendingAction],
      pendingExpiresAt: expiresAt,
      usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 10 },
    };
  };

  return {
    getToolCatalogSummary: () => registry.getCatalogSummary(),

    async runTurn(input, onStream) {
      runSeq += 1;
      const nowIso = makeNowIso();
      const runId = generateStableId('run', nowIso, runSeq);
      const assistantMessageId = `msg-${runId}`;
      const settings = await internals.collections.getSettings();
      const dayStartHour = settings.schedule?.dayStartHour ?? 0;
      const startOfWeek: 0 | 1 = settings.schedule?.startOfWeek === 0 ? 0 : 1;
      const isIncognito = input.incognito === true || isIncognitoSessionId(input.sessionId);
      const perception = analyzeTier0Perception(input.input, {
        nowIso,
        dayStartHour,
        startOfWeek,
        replyLength: input.replyLength ?? settings.ai?.replyLength,
        hasHistory: isIncognito ? false : chatHistory.some((m) => m.sessionId === input.sessionId),
      });

      // Tier 0 危机硬拦截：无条件优先于演示模式与外部大模型，严禁触发任何工具。
      if (perception.crisisHardStop) {
        emitEvent(onStream, runId, 'status', '检测到高风险痛苦情绪，已启用安全陪伴通道', 0);
        emitEvent(onStream, runId, 'text-delta', CRISIS_HARD_STOP_REPLY, 0);
        emitEvent(onStream, runId, 'done', '', 0);
        if (!isIncognito) {
          chatHistory.push({ sessionId: input.sessionId, role: 'user', content: input.input, createdAt: nowIso });
          chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: CRISIS_HARD_STOP_REPLY, createdAt: nowIso });
        }
        return {
          ok: true,
          status: 'completed',
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          route: 'fast_path',
          emotionLevel: 'crisis',
          circadianWindow: perception.circadianWindow,
          replyText: CRISIS_HARD_STOP_REPLY,
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 1 },
        };
      }

      // 歧义无目标修改/删除拦截
      if (perception.route === 'clarify_first' && perception.clarificationPrompt) {
        const replyText = `${perception.clarificationPrompt.question}\n- ${perception.clarificationPrompt.options.join('\n- ')}`;
        emitEvent(onStream, runId, 'text-delta', replyText, 0);
        emitEvent(onStream, runId, 'done', '', 0);
        return {
          ok: true,
          status: 'clarify_required',
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          route: 'clarify_first',
          emotionLevel: perception.emotionLevel,
          circadianWindow: perception.circadianWindow,
          replyText,
          clarificationPrompt: perception.clarificationPrompt,
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 1 },
        };
      }

      const apiKey = await internals.secretStore.getRawApiKey();
      const useDemoSandbox = input.demoMode === true || !apiKey || !apiKey.trim();
      if (useDemoSandbox) {
        return runDemoSandboxTurn(input, runId, assistantMessageId, perception, settings, isIncognito, onStream);
      }

      const providerPreset = input.providerPreset ?? settings.ai?.providerPreset ?? 'deepseek';
      const baseUrl = input.baseUrl ?? settings.ai?.baseUrl;
      const model =
        input.model?.trim()
        || settings.ai?.model?.trim()
        || resolveDefaultModelForPreset(providerPreset);
      const activeDate = isValidIsoDate(input.activeDate) ? input.activeDate : perception.logicalToday;
      const loadedExtraDomains = new Set<string>();
      const memoryTail = isIncognito
        ? ''
        : await buildMemoryTailContext(internals.aiMemory, input.input, activeDate);
      const explicitSkillHint =
        typeof input.explicitSkill === 'string' && input.explicitSkill.trim().length > 0
          ? `[指定场景技能]: ${input.explicitSkill.trim()}（请优先结合 skills.load 加载对应指南）`
          : '';
      const fastPathHint = perception.fastPathGuidance
        ? `[情绪与语气提示]: ${perception.fastPathGuidance}`
        : '';
      const activeDateHint =
        input.activeDate && isValidIsoDate(input.activeDate)
          ? `[当前查看日期]: ${activeDate}`
          : '';
      const userTail = [
        input.input.trim(),
        activeDateHint,
        explicitSkillHint,
        fastPathHint,
        perception.dynamicTailContext,
        memoryTail,
      ]
        .filter((s) => s.trim().length > 0)
        .join('\n\n');

      const messages: AgentChatMessage[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        ...(isIncognito
          ? []
          : chatHistory
              .filter((m) => m.sessionId === input.sessionId)
              .slice(-8)
              .map((m) => ({ role: m.role, content: m.content }))),
        { role: 'user', content: userTail },
      ];

      const toolTrace: AgentToolTraceItem[] = [];
      const pendingActions: AgentPendingActionDraft[] = [];
      const reasoningSteps: Array<{ step: number; text: string }> = [];
      let totalPromptTokens = 0;
      let totalCompletionTokens = 0;
      let totalCachedTokens = 0;
      let executedSteps = 0;
      let xmlFallbackSteps = 0;
      let lengthTruncatedRetries = 0;
      let lastFinishReason = 'stop';
      let disableToolsForRetry = false;
      let maxTokensOverride: number | undefined;
      let finalReply = '';

      for (let step = 0; step < MAX_AGENT_STEPS; step += 1) {
        if (step > 0) {
          emitEvent(onStream, runId, 'reset', '', step);
        }
        const activeTools = disableToolsForRetry
          ? []
          : registry.getActiveTools(loadedExtraDomains).map((t) => t.definition);
        disableToolsForRetry = false;
        executedSteps = step + 1;

        const stepResult = await callOpenAiCompatibleStep({
          providerPreset,
          baseUrl,
          apiKey: apiKey!,
          model,
          messages,
          tools: activeTools,
          maxTokens: maxTokensOverride,
          stepIndex: step,
          stream: settings.ai?.enableStreaming !== false,
          fetchImpl: deps.fetchImpl ?? globalThis.fetch,
          onTextDelta: (chunk) => emitEvent(onStream, runId, 'text-delta', chunk, step),
          onReasoningDelta: (chunk) => emitEvent(onStream, runId, 'reasoning-delta', chunk, step),
        });
        maxTokensOverride = undefined;

        if (!stepResult.ok) {
          emitEvent(onStream, runId, 'error', stepResult.error?.message ?? '模型调用失败', step);
          return {
            ok: false,
            status: 'error',
            runId,
            sessionId: input.sessionId,
            assistantMessageId,
            route: perception.route,
            emotionLevel: perception.emotionLevel,
            circadianWindow: perception.circadianWindow,
            replyText: stepResult.error?.message ?? '模型调用失败，请稍后重试。',
            toolTrace,
            usageSummary: {
              promptTokens: totalPromptTokens,
              completionTokens: totalCompletionTokens,
              cachedInputTokens: totalCachedTokens,
              steps: executedSteps,
              durationMs: 12,
            },
            error: stepResult.error
              ? {
                  code: stepResult.error.code,
                  message: stepResult.error.message,
                  retryable: stepResult.error.retryable,
                  statusCode: stepResult.error.statusCode,
                }
              : { code: 'unknown', message: '模型调用失败', retryable: true },
          };
        }

        totalPromptTokens += stepResult.usage.promptTokens;
        totalCompletionTokens += stepResult.usage.completionTokens;
        totalCachedTokens += stepResult.usage.cachedInputTokens;
        lastFinishReason = stepResult.finishReason;
        if (stepResult.toolCalls.some((tc) => tc.id.startsWith('xml_tc_'))) {
          xmlFallbackSteps += 1;
        }
        if (stepResult.reasoning.trim()) {
          reasoningSteps.push({ step, text: stepResult.reasoning.trim() });
        }

        if (stepResult.toolCalls.length === 0) {
          // ISS-058：思考耗尽 max_tokens 导致正文为空且 finish_reason === 'length' 时自动抬高至 8192 重试一次
          if (!stepResult.text.trim() && stepResult.finishReason === 'length' && lengthTruncatedRetries < 1) {
            lengthTruncatedRetries += 1;
            maxTokensOverride = THINKING_AGENT_STEP_MAX_TOKENS;
            disableToolsForRetry = true;
            messages.push({
              role: 'assistant',
              content: '（思考达到单次长度上限，准备直接给出答复）',
            });
            messages.push({
              role: 'user',
              content: '上一轮思考达到了单次长度上限，请直接用简洁简体中文给出最终答复，不要再调用工具。',
            });
            continue;
          }
          const clean = stripInternalToolMarkup(stepResult.text);
          finalReply =
            stepResult.finishReason === 'length' && clean
              ? `${clean}\n\n（以上回答因达到单次输出长度上限而被截断，你可以回复“继续”让我接着写完。）`
              : clean || '已完成当前步骤，如有需要请继续告诉我。';
          emitEvent(onStream, runId, 'replace-final-reply', finalReply, step);
          break;
        }

        messages.push({
          role: 'assistant',
          content: stepResult.text,
          ...(stepResult.reasoning.trim() ? { reasoningContent: stepResult.reasoning.trim() } : {}),
          toolCalls: stepResult.toolCalls,
        });

        for (const call of stepResult.toolCalls) {
          emitEvent(onStream, runId, 'tool-call-start', call.name, step);
          if (call.parseError || !call.argumentsParsed) {
            const msg = `参数解析失败：${call.parseError ?? '非合法 JSON 对象'}`;
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier: 'read',
              status: 'failed',
              argumentSummary: call.argumentsRaw.slice(0, 100),
              errorMessage: msg,
              durationMs: 1,
            });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ error: msg }) });
            continue;
          }

          const registered = registry.getTool(call.name);
          const rawArgs = call.argumentsParsed;
          const rawRiskTier = classifyWriteRisk({
            toolName: call.name,
            args: rawArgs,
            targetCount: resolveTargetCount(rawArgs),
            allowWellnessWrites: settings.ai?.allowWellnessWrites,
            autoLowRiskWrites: settings.ai?.autoLowRiskWrites,
          });
          const riskTier =
            call.name === 'web.search' && settings.ai?.outboundPolicy === 'confirm-local'
              ? 'tier_b'
              : rawRiskTier;

          if (riskTier === 'tier_c') {
            const msg = '该操作涉及永久删除、清空全库或高敏密钥，已被安全门禁永久禁止。';
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier: 'tier_c',
              status: 'blocked',
              argumentSummary: summarizeArgs(rawArgs),
              errorMessage: msg,
              durationMs: 1,
            });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, message: msg }) });
            continue;
          }

          if (!registered) {
            const msg = `未找到工具「${call.name}」。如需低频工具，请先调用 tools.load_extra。`;
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier,
              status: 'failed',
              argumentSummary: summarizeArgs(rawArgs),
              errorMessage: msg,
              durationMs: 1,
            });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ error: msg }) });
            continue;
          }

          if (isIncognito && INCOGNITO_BLOCKED_MEMORY_TOOLS.has(call.name)) {
            const msg = registered.readOnly
              ? '当前处于无痕对话模式，已禁止读取长期记忆、用户画像、审计日志或历史对话。'
              : '当前处于无痕对话模式，已禁止写入或修改长期记忆及用户画像。';
            toolTrace.push({ toolCallId: call.id, toolName: call.name, step, riskTier, status: 'blocked', argumentSummary: summarizeArgs(rawArgs), errorCode: 'incognito_blocked', errorMessage: msg, durationMs: 1 });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, code: 'incognito_blocked', message: msg }) });
            continue;
          }
          if (call.name === 'web.search' && settings.ai?.enableWebSearch === false) {
            const msg = '当前未开启联网搜索开关，已拦截联网搜索请求。';
            toolTrace.push({ toolCallId: call.id, toolName: call.name, step, riskTier, status: 'blocked', argumentSummary: summarizeArgs(rawArgs), errorCode: 'web_search_disabled', errorMessage: msg, durationMs: 1 });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, code: 'web_search_disabled', message: msg }) });
            continue;
          }
          if (isLocalRecordsReadBlocked(call.name, settings)) {
            const msg = '当前已关闭「读取本地记录」权限开关。';
            toolTrace.push({ toolCallId: call.id, toolName: call.name, step, riskTier, status: 'blocked', argumentSummary: summarizeArgs(rawArgs), errorMessage: msg, durationMs: 1 });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, message: msg }) });
            continue;
          }
          if (isWellnessWriteTool(call.name) && settings.ai?.allowWellnessWrites === false) {
            const msg = '当前已关闭「允许 AI 写入健康记录」开关。';
            toolTrace.push({ toolCallId: call.id, toolName: call.name, step, riskTier, status: 'blocked', argumentSummary: summarizeArgs(rawArgs), errorMessage: msg, durationMs: 1 });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, message: msg }) });
            continue;
          }
          if (isNotesWriteTool(call.name) && settings.ai?.notesReadOnly === true) {
            const msg = '当前已开启「笔记只读」模式，无法写入笔记。';
            toolTrace.push({ toolCallId: call.id, toolName: call.name, step, riskTier, status: 'blocked', argumentSummary: summarizeArgs(rawArgs), errorMessage: msg, durationMs: 1 });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, message: msg }) });
            continue;
          }

          let args = rawArgs;
          if (registered.validateArgs) {
            const validation = registered.validateArgs(rawArgs);
            if (!validation.ok) {
              const msg = validation.error ?? '工具参数校验未通过';
              toolTrace.push({
                toolCallId: call.id,
                toolName: call.name,
                step,
                riskTier,
                status: 'blocked',
                argumentSummary: summarizeArgs(rawArgs),
                errorCode: 'invalid_args',
                errorMessage: msg,
                durationMs: 1,
              });
              messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, code: 'invalid_args', message: msg }) });
              continue;
            }
            args = validation.normalized ?? rawArgs;
          }

          if (riskTier === 'tier_b') {
            const refs = buildExpectedVersionRefsForTool(call.name, args, activeDate, notesTrash);
            const expectedVersions = await captureVersionsWithNotesAndMemory(refs);
            const idempotencyKey = computeIdempotencyKey(runId, call.id, call.name, args);
            const draft: AgentPendingActionDraft = {
              toolCallId: call.id,
              toolName: call.name,
              riskTier: 'tier_b',
              label: buildToolLabel(call.name),
              summary: buildPendingSummary(call.name, args),
              args,
              expectedVersions,
              idempotencyKey,
            };
            pendingActions.push(draft);
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier: 'tier_b',
              status: 'awaiting_approval',
              argumentSummary: summarizeArgs(args),
              resultSummary: '已生成待确认审批卡',
              durationMs: 2,
            });
            emitEvent(onStream, runId, 'proposal-created', JSON.stringify(draft), step);
            continue;
          }

          const ctx = await createToolContext(
            input.sessionId,
            runId,
            call.id,
            activeDate,
            loadedExtraDomains,
            settings,
          );
          const outcome = await executeToolSafely(registered, args, ctx);
          if (outcome.kind === 'ok') {
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier,
              status: 'succeeded',
              argumentSummary: summarizeArgs(args),
              resultSummary: outcome.summary,
              ...(outcome.undoToken ? { undoToken: outcome.undoToken } : {}),
              durationMs: 3,
            });
            emitEvent(onStream, runId, 'tool-call-result', outcome.summary, step);
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify(outcome.data) });
          } else {
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier,
              status: 'blocked',
              argumentSummary: summarizeArgs(args),
              errorCode: outcome.code,
              errorMessage: outcome.message,
              durationMs: 2,
            });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, code: outcome.code, message: outcome.message }) });
          }
        }

        if (pendingActions.length > 0) {
          const expiresAt = addMsToIso(nowIso, PENDING_RUN_TTL_MS);
          await savePendingRunRecord(isIncognito, {
            runId,
            sessionId: input.sessionId,
            assistantMessageId,
            stateJson: { pendingActions, incognito: isIncognito, activeDate },
            expectedVersions: pendingActions.flatMap((a) => a.expectedVersions),
            idempotencyKey: pendingActions[0].idempotencyKey,
            status: 'awaiting_approval',
            expiresAt,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          finalReply =
            stripInternalToolMarkup(stepResult.text)
            || `已准备好 ${pendingActions.length} 项待确认操作，请在确认卡核对或修改字段后提交。`;
          emitEvent(onStream, runId, 'replace-final-reply', finalReply, step);
          emitEvent(onStream, runId, 'done', '', step);
          return {
            ok: true,
            status: 'awaiting_approval',
            runId,
            sessionId: input.sessionId,
            assistantMessageId,
            route: perception.route,
            emotionLevel: perception.emotionLevel,
            circadianWindow: perception.circadianWindow,
            replyText: finalReply,
            ...(reasoningSteps.length > 0 ? { reasoning: reasoningSteps.map((s) => s.text).join('\n'), reasoningSteps } : {}),
            toolTrace,
            pendingActions,
            pendingExpiresAt: expiresAt,
            usageSummary: {
              promptTokens: totalPromptTokens,
              completionTokens: totalCompletionTokens,
              cachedInputTokens: totalCachedTokens,
              steps: executedSteps,
              durationMs: 15,
            },
            diagnostics: {
              xmlFallbackSteps,
              salvagedTextToolCallSteps: 0,
              lengthTruncatedRetries,
              lastFinishReason,
            },
          };
        }
      }

      if (!finalReply) {
        finalReply = '已完成多步处理。如需继续调整，请告诉我下一步安排。';
        emitEvent(onStream, runId, 'replace-final-reply', finalReply, executedSteps);
      }
      if (!isIncognito) {
        chatHistory.push({ sessionId: input.sessionId, role: 'user', content: input.input, createdAt: nowIso });
        chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: finalReply, createdAt: nowIso });
      }
      emitEvent(onStream, runId, 'done', '', executedSteps);
      return {
        ok: true,
        status: 'completed',
        runId,
        sessionId: input.sessionId,
        assistantMessageId,
        route: perception.route,
        emotionLevel: perception.emotionLevel,
        circadianWindow: perception.circadianWindow,
        replyText: finalReply,
        ...(reasoningSteps.length > 0 ? { reasoning: reasoningSteps.map((s) => s.text).join('\n'), reasoningSteps } : {}),
        toolTrace,
        usageSummary: {
          promptTokens: totalPromptTokens,
          completionTokens: totalCompletionTokens,
          cachedInputTokens: totalCachedTokens,
          steps: Math.max(1, executedSteps),
          durationMs: 15,
        },
        diagnostics: {
          xmlFallbackSteps,
          salvagedTextToolCallSteps: 0,
          lengthTruncatedRetries,
          lastFinishReason,
        },
      };
    },

    async resumePending(input: MobileAgentResumeInput, onStream) {
      if (resumingRunIds.has(input.runId)) {
        return {
          ok: false,
          status: 'error',
          runId: input.runId,
          sessionId: '',
          assistantMessageId: '',
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'midday',
          replyText: '该审批单正在处理中，请勿重复点击。',
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
          error: { code: 'in_flight', message: '该审批单正在处理中', retryable: false },
        };
      }
      resumingRunIds.add(input.runId);
      try {
        const nowIso = makeNowIso();
        const inMemoryPending = incognitoPendingRuns.get(input.runId) ?? null;
        const pendingRun = inMemoryPending ?? await internals.aiMemory.getPendingRun(input.runId);
        if (!pendingRun) {
          return {
            ok: false,
            status: 'error',
            runId: input.runId,
            sessionId: '',
            assistantMessageId: '',
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'midday',
            replyText: '未找到该待审批记录，可能已被处理或过期。',
            toolTrace: [],
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
            error: { code: 'not_found', message: '未找到待审批运行记录', retryable: false },
          };
        }
        if (pendingRun.status !== 'awaiting_approval') {
          return {
            ok: false,
            status: 'error',
            runId: input.runId,
            sessionId: pendingRun.sessionId,
            assistantMessageId: pendingRun.assistantMessageId,
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'midday',
            replyText: `该审批单当前状态为 ${pendingRun.status}，无法重复执行。`,
            toolTrace: [],
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
            error: { code: 'status_mismatch', message: '该审批单已处理过', retryable: false },
          };
        }
        if (
          pendingRun.expiresAt
          && Number.isFinite(Date.parse(pendingRun.expiresAt))
          && Number.isFinite(Date.parse(nowIso))
          && Date.parse(pendingRun.expiresAt) <= Date.parse(nowIso)
        ) {
          if (inMemoryPending) {
            inMemoryPending.status = 'expired';
            inMemoryPending.updatedAt = nowIso;
          } else {
            await internals.aiMemory.transitionPendingRunStatus(
              input.runId,
              'awaiting_approval',
              'expired',
              nowIso,
            );
            internals.emitChange('memory', input.runId);
          }
          return {
            ok: false,
            status: 'error',
            runId: input.runId,
            sessionId: pendingRun.sessionId,
            assistantMessageId: pendingRun.assistantMessageId,
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'midday',
            replyText: '该审批单已超过 24 小时有效期并自动过期，请重新发起请求。',
            toolTrace: [],
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
            error: { code: 'expired', message: '待审批运行已过期', retryable: false },
          };
        }

        const parsedState = (() => {
          try {
            const parsed: unknown = JSON.parse(pendingRun.stateJson);
            return isPlainRecord(parsed) ? parsed : {};
          } catch {
            return {};
          }
        })();
        const isIncognitoRun =
          Boolean(inMemoryPending)
          || parsedState.incognito === true
          || isIncognitoSessionId(pendingRun.sessionId);

        const actions = parsePendingActionsFromStateJson(pendingRun.stateJson);
        const approvedSet = new Set(input.approvedToolCallIds);
        const selectedActions = actions.filter((a) => approvedSet.has(a.toolCallId));
        if (selectedActions.length === 0) {
          return {
            ok: false,
            status: 'error',
            runId: input.runId,
            sessionId: pendingRun.sessionId,
            assistantMessageId: pendingRun.assistantMessageId,
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'midday',
            replyText: '未勾选任何待执行操作，请至少选择一项后再提交。',
            toolTrace: [],
            committedMutations: false,
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
            error: { code: 'no_actions_selected', message: '未勾选任何待执行项', retryable: true },
          };
        }
        const toolTrace: AgentToolTraceItem[] = [];
        const summaries: string[] = [];
        let committedMutations = false;
        let recoverableFailures = 0;

        // Phase 1: Atomic Pre-Flight validation (settings, policies, OCC, Tier C, args) before any tool runs.
        const latestSettings = await internals.collections.getSettings();
        const resumeActiveDate =
          typeof parsedState.activeDate === 'string' && isValidIsoDate(parsedState.activeDate)
            ? parsedState.activeDate
            : resolveLogicalToday(nowIso, latestSettings.schedule?.dayStartHour);
        const preflightSnapshot = await internals.collections.getSnapshot();
        const readNoteContentHash = async (notePath: string): Promise<string | null> => {
          try {
            return (await internals.notesFs.readNote(notePath))?.sha256 ?? null;
          } catch {
            return null;
          }
        };
        const failPreflightPolicy = (
          action: AgentPendingActionDraft,
          code: string,
          message: string,
          argsForSummary: Record<string, unknown>,
        ): AgentRunResult => {
          toolTrace.push({
            toolCallId: action.toolCallId,
            toolName: action.toolName,
            step: 0,
            riskTier: 'tier_b',
            status: 'blocked',
            argumentSummary: summarizeArgs(argsForSummary),
            errorCode: code,
            errorMessage: message,
            durationMs: 1,
          });
          return {
            ok: false,
            status: 'error',
            runId: input.runId,
            sessionId: pendingRun.sessionId,
            assistantMessageId: pendingRun.assistantMessageId,
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'midday',
            replyText: message,
            toolTrace,
            committedMutations: false,
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 2 },
            error: {
              code,
              message,
              retryable: code !== 'incognito_blocked' && code !== 'tool_not_found',
            },
          };
        };
        const preparedActions: Array<{
          action: AgentPendingActionDraft;
          alreadyCommitted: boolean;
          finalArgs: Record<string, unknown>;
          tool: ReturnType<typeof registry.getTool>;
        }> = [];

        for (const action of selectedActions) {
          const alreadyCommitted = isIncognitoRun
            ? incognitoCommittedIdempotency.has(action.idempotencyKey)
            : await internals.aiMemory.hasIdempotencyKey(action.idempotencyKey, nowIso);
          if (alreadyCommitted) {
            preparedActions.push({
              action,
              alreadyCommitted: true,
              finalArgs: action.args,
              tool: registry.getTool(action.toolName),
            });
            continue;
          }

          const edited = input.modifiedArgsByToolCallId?.[action.toolCallId];
          if (hasForbiddenIdentityArgModification(action, edited)) {
            const msg = '检测到修改了受保护的目标编号或日期主键字段，已拒绝执行以防误改其他记录。';
            toolTrace.push({
              toolCallId: action.toolCallId,
              toolName: action.toolName,
              step: 0,
              riskTier: 'tier_b',
              status: 'blocked',
              argumentSummary: summarizeArgs(action.args),
              errorCode: 'identity_arg_modified',
              errorMessage: msg,
              durationMs: 1,
            });
            return {
              ok: false,
              status: 'error',
              runId: input.runId,
              sessionId: pendingRun.sessionId,
              assistantMessageId: pendingRun.assistantMessageId,
              route: 'agent_loop',
              emotionLevel: 'neutral',
              circadianWindow: 'midday',
              replyText: msg,
              toolTrace,
              committedMutations: false,
              usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 2 },
              error: { code: 'identity_arg_modified', message: msg, retryable: false },
            };
          }

          const occCheck = await verifyExpectedVersions({
            snapshot: preflightSnapshot,
            expectedVersions: action.expectedVersions,
            readNoteContentHash,
            readNoteMetaHash,
            readMemoryVersion,
          });
          if (!occCheck.ok) {
            const msg = `审批期间原数据已被改动（${occCheck.conflicts.map((c) => c.collection).join('、')}），已拦截写入以防覆盖最新内容。`;
            toolTrace.push({
              toolCallId: action.toolCallId,
              toolName: action.toolName,
              step: 0,
              riskTier: 'tier_b',
              status: 'blocked',
              argumentSummary: summarizeArgs(action.args),
              errorCode: 'occ_conflict',
              errorMessage: msg,
              durationMs: 2,
            });
            return {
              ok: false,
              status: 'error',
              runId: input.runId,
              sessionId: pendingRun.sessionId,
              assistantMessageId: pendingRun.assistantMessageId,
              route: 'agent_loop',
              emotionLevel: 'neutral',
              circadianWindow: 'midday',
              replyText: msg,
              toolTrace,
              committedMutations: false,
              usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 3 },
              error: { code: 'occ_conflict', message: msg, retryable: false },
            };
          }

          let finalArgs = edited ? applyModifiedArgs(action.args, edited, action.toolName) : action.args;
          const reRisk = classifyWriteRisk({
            toolName: action.toolName,
            args: finalArgs,
            targetCount: resolveTargetCount(finalArgs),
            allowWellnessWrites: latestSettings.ai?.allowWellnessWrites,
            autoLowRiskWrites: latestSettings.ai?.autoLowRiskWrites,
          });
          if (reRisk === 'tier_c') {
            const msg = '修改后的参数触及永久禁止的高危操作（Tier C），已拦截执行。';
            toolTrace.push({
              toolCallId: action.toolCallId,
              toolName: action.toolName,
              step: 0,
              riskTier: 'tier_c',
              status: 'blocked',
              argumentSummary: summarizeArgs(finalArgs),
              errorCode: 'tier_c_blocked',
              errorMessage: msg,
              durationMs: 1,
            });
            return {
              ok: false,
              status: 'error',
              runId: input.runId,
              sessionId: pendingRun.sessionId,
              assistantMessageId: pendingRun.assistantMessageId,
              route: 'agent_loop',
              emotionLevel: 'neutral',
              circadianWindow: 'midday',
              replyText: msg,
              toolTrace,
              committedMutations: false,
              usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 2 },
              error: { code: 'tier_c_blocked', message: msg, retryable: false },
            };
          }

          const tool = registry.getTool(action.toolName);
          if (isIncognitoRun && INCOGNITO_BLOCKED_MEMORY_TOOLS.has(action.toolName)) {
            const msg = tool?.readOnly
              ? '该审批源自无痕对话，已禁止读取长期记忆、用户画像、审计日志或历史对话。'
              : '该审批源自无痕对话，已禁止写入或修改长期记忆及用户画像。';
            return failPreflightPolicy(action, 'incognito_blocked', msg, finalArgs);
          }
          if (!tool) {
            return failPreflightPolicy(action, 'tool_not_found', `未找到工具 ${action.toolName}。`, finalArgs);
          }
          if (isLocalRecordsReadBlocked(action.toolName, latestSettings)) {
            return failPreflightPolicy(
              action,
              'local_records_read_blocked',
              '当前已关闭「读取本地记录」权限开关，已拦截本次读取操作。',
              finalArgs,
            );
          }
          if (isNotesWriteTool(action.toolName) && latestSettings.ai?.notesReadOnly === true) {
            return failPreflightPolicy(
              action,
              'notes_read_only',
              '当前已开启「笔记只读」模式，已拦截笔记写入。',
              finalArgs,
            );
          }
          if (isWellnessWriteTool(action.toolName) && latestSettings.ai?.allowWellnessWrites === false) {
            return failPreflightPolicy(
              action,
              'wellness_write_blocked',
              '当前已关闭「允许 AI 写入健康记录」开关，已拦截健康数据写入。',
              finalArgs,
            );
          }
          if (action.toolName === 'web.search') {
            if (latestSettings.ai?.outboundPolicy === 'local-only') {
              return failPreflightPolicy(
                action,
                'outbound_local_only',
                '当前外发策略为「仅本地」，已拦截联网搜索请求。',
                finalArgs,
              );
            }
            if (latestSettings.ai?.enableWebSearch === false) {
              return failPreflightPolicy(
                action,
                'web_search_disabled',
                '当前未开启联网搜索开关，已拦截联网搜索请求。',
                finalArgs,
              );
            }
          }
          if (tool.validateArgs) {
            const validation = tool.validateArgs(finalArgs);
            if (!validation.ok) {
              const msg = validation.error ?? '审批参数校验未通过';
              toolTrace.push({
                toolCallId: action.toolCallId,
                toolName: action.toolName,
                step: 0,
                riskTier: 'tier_b',
                status: 'blocked',
                argumentSummary: summarizeArgs(finalArgs),
                errorCode: 'invalid_args',
                errorMessage: msg,
                durationMs: 1,
              });
              return {
                ok: false,
                status: 'error',
                runId: input.runId,
                sessionId: pendingRun.sessionId,
                assistantMessageId: pendingRun.assistantMessageId,
                route: 'agent_loop',
                emotionLevel: 'neutral',
                circadianWindow: 'midday',
                replyText: msg,
                toolTrace,
                committedMutations: false,
                usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 2 },
                error: { code: 'invalid_args', message: msg, retryable: true },
              };
            }
            finalArgs = validation.normalized ?? finalArgs;
          }

          preparedActions.push({
            action,
            alreadyCommitted: false,
            finalArgs,
            tool,
          });
        }

        // Phase 2: Execute pre-validated actions.
        for (const prepared of preparedActions) {
          const { action, alreadyCommitted, finalArgs, tool } = prepared;
          if (alreadyCommitted) {
            summaries.push(`「${action.summary}」此前已执行过，已跳过重复写入。`);
            toolTrace.push({
              toolCallId: action.toolCallId,
              toolName: action.toolName,
              step: 0,
              riskTier: 'tier_b',
              status: 'succeeded',
              fromCache: true,
              argumentSummary: summarizeArgs(action.args),
              resultSummary: '幂等拦截：跳过重复写入',
              durationMs: 1,
            });
            continue;
          }
          if (!tool) {
            continue;
          }

          const ctx = await createToolContext(
            pendingRun.sessionId,
            input.runId,
            action.toolCallId,
            resumeActiveDate,
            new Set<string>(),
            latestSettings,
          );
          const outcome = await executeToolSafely(tool, finalArgs, ctx);
          if (outcome.kind === 'ok') {
            if (!tool.readOnly) {
              committedMutations = true;
            }
            if (isIncognitoRun) {
              incognitoCommittedIdempotency.set(action.idempotencyKey, {
                runId: input.runId,
                toolCallId: action.toolCallId,
                committedAt: nowIso,
              });
            } else {
              await internals.aiMemory.recordIdempotencyKey({
                key: action.idempotencyKey,
                runId: input.runId,
                toolCallId: action.toolCallId,
                nowIso,
              });
            }
            const formattedSummary =
              action.toolName === 'web.search'
                ? formatWebSearchSummary(outcome.summary, outcome.data)
                : outcome.summary;
            summaries.push(formattedSummary);
            toolTrace.push({
              toolCallId: action.toolCallId,
              toolName: action.toolName,
              step: 0,
              riskTier: 'tier_b',
              status: 'succeeded',
              argumentSummary: summarizeArgs(finalArgs),
              resultSummary: outcome.summary,
              ...(outcome.undoToken ? { undoToken: outcome.undoToken } : {}),
              durationMs: 4,
            });
            emitEvent(onStream, input.runId, 'tool-call-result', outcome.summary, 0);
          } else {
            if (outcome.recoverable) {
              recoverableFailures += 1;
            }
            summaries.push(outcome.message);
            toolTrace.push({
              toolCallId: action.toolCallId,
              toolName: action.toolName,
              step: 0,
              riskTier: 'tier_b',
              status: 'blocked',
              argumentSummary: summarizeArgs(finalArgs),
              errorCode: outcome.code,
              errorMessage: outcome.message,
              durationMs: 2,
            });
          }
        }

        if (!committedMutations && recoverableFailures > 0) {
          const errSummary = summaries.join('\n') || '参数校验未通过或操作被拦截，请调整后重试。';
          return {
            ok: false,
            status: 'error',
            runId: input.runId,
            sessionId: pendingRun.sessionId,
            assistantMessageId: pendingRun.assistantMessageId,
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'midday',
            replyText: errSummary,
            toolTrace,
            committedMutations: false,
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 3 },
            error: {
              code: toolTrace.find((t) => Boolean(t.errorCode))?.errorCode ?? 'invalid_args',
              message: errSummary,
              retryable: true,
            },
          };
        }

        if (inMemoryPending) {
          inMemoryPending.status = 'resumed';
          inMemoryPending.updatedAt = nowIso;
        } else {
          await internals.aiMemory.transitionPendingRunStatus(
            input.runId,
            'awaiting_approval',
            'resumed',
            nowIso,
          );
          internals.emitChange('memory', input.runId);
        }
        const replyText = summaries.length > 0 ? summaries.join('\n') : '未勾选任何待执行项，本次未写入数据。';
        emitEvent(onStream, input.runId, 'text-delta', replyText, 0);
        emitEvent(onStream, input.runId, 'done', '', 0);
        return {
          ok: true,
          status: 'completed',
          runId: input.runId,
          sessionId: pendingRun.sessionId,
          assistantMessageId: pendingRun.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'midday',
          replyText,
          toolTrace,
          committedMutations,
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        };
      } finally {
        resumingRunIds.delete(input.runId);
      }
    },

    async rejectPending(runId, _reason) {
      if (resumingRunIds.has(runId)) {
        return { ok: false, message: '该审批单正在执行中，无法同时取消。' };
      }
      const nowIso = makeNowIso();
      const inMemoryPending = incognitoPendingRuns.get(runId);
      if (inMemoryPending) {
        if (inMemoryPending.status !== 'awaiting_approval') {
          return { ok: false, message: '未找到该待审批记录或状态已变更。' };
        }
        inMemoryPending.status = 'rejected';
        inMemoryPending.updatedAt = nowIso;
        return { ok: true, message: '已取消本次待确认写入，未改动你的本地记录。' };
      }
      const transition = await internals.aiMemory.transitionPendingRunStatus(
        runId,
        'awaiting_approval',
        'rejected',
        nowIso,
      );
      internals.emitChange('memory', runId);
      if (!transition.ok) {
        return { ok: false, message: '未找到该待审批记录或状态已变更。' };
      }
      return { ok: true, message: '已取消本次待确认写入，未改动你的本地记录。' };
    },

    async undoAction(undoToken, force) {
      return undoEngine.undo(undoToken, force);
    },

    async listPendingRuns(sessionId) {
      const nowIso = makeNowIso();
      const nowMs = Date.parse(nowIso);
      const explicitIncognitoSession =
        typeof sessionId === 'string' && isIncognitoSessionId(sessionId);

      for (const rec of incognitoPendingRuns.values()) {
        if (rec.status === 'awaiting_approval') {
          const expMs = Date.parse(rec.expiresAt);
          if (Number.isFinite(expMs) && Number.isFinite(nowMs) && expMs <= nowMs) {
            rec.status = 'expired';
            rec.updatedAt = nowIso;
          }
        }
      }

      const records = await internals.aiMemory.listPendingRuns(sessionId, nowIso);
      const byRunId = new Map<string, AgentPendingRunRecord>();

      for (const rec of records) {
        if (rec.status !== 'awaiting_approval') continue;
        if (!explicitIncognitoSession && isIncognitoPendingRecord(rec)) continue;
        byRunId.set(rec.runId, rec);
      }

      if (explicitIncognitoSession) {
        for (const rec of incognitoPendingRuns.values()) {
          if (rec.status === 'awaiting_approval' && rec.sessionId === sessionId) {
            byRunId.set(rec.runId, rec);
          }
        }
      }

      return [...byRunId.values()].map<AgentPendingRunSummary>((r) => ({
        runId: r.runId,
        sessionId: r.sessionId,
        assistantMessageId: r.assistantMessageId,
        status: r.status,
        pendingActions: parsePendingActionsFromStateJson(r.stateJson),
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));
    },

    async getMemoryCenterSnapshot(query): Promise<AgentMemoryCenterSnapshot> {
      return buildMemoryCenterSnapshot(internals.aiMemory, anchorDate, makeNowIso(), query);
    },

    async upsertProfileField(
      req: ProfileFieldUpsertRequest,
    ): Promise<{ ok: boolean; field?: UserProfileFieldView }> {
      const outcome = await applyGuardedProfileMutation(internals.aiMemory, {
        fieldKey: req.fieldKey,
        category: req.category,
        label: req.label,
        proposedValue: req.valueText,
        rationale: '用户在记忆中心手动更新',
        evidenceRefs: [],
        actor: 'user',
        lock: req.lock,
        privacyLevel: req.privacyLevel,
        nowIso: makeNowIso(),
      });
      if (outcome.kind === 'blocked') {
        return { ok: false };
      }
      if (outcome.kind === 'updated') {
        internals.emitChange('memory', req.fieldKey);
        return { ok: outcome.result.ok, field: outcome.result.field };
      }
      return { ok: true };
    },

    async setProfileFieldLock(fieldKey, locked) {
      const updated = await internals.aiMemory.setProfileFieldLock(fieldKey, locked, makeNowIso());
      internals.emitChange('memory', fieldKey);
      return { ok: Boolean(updated) };
    },

    async resolveProfileProposal(proposalId, decision, editedValue) {
      const res = await internals.aiMemory.resolveProfileProposal(proposalId, decision, {
        nowIso: makeNowIso(),
        editedValueText: editedValue,
      });
      internals.emitChange('memory', proposalId);
      return { ok: res.ok };
    },

    async updateMemoryItem(id, patch: { title?: string; content?: string; pinned?: boolean; status?: MemoryStatus }) {
      const updated = await internals.aiMemory.updateMemoryItem(id, {
        ...patch,
        actor: 'user',
        nowIso: makeNowIso(),
      });
      internals.emitChange('memory', id);
      return { ok: Boolean(updated) };
    },

    async forgetMemoryItem(id) {
      const ok = await internals.aiMemory.forgetMemoryItem(id, {
        soft: true,
        actor: 'user',
        reason: 'memory_center_forget',
        nowIso: makeNowIso(),
      });
      internals.emitChange('memory', id);
      return { ok };
    },

    async correlatePatterns(days): Promise<MobileCorrelationReport> {
      const snapshot = await internals.collections.getSnapshot();
      return computeMobileCorrelationReport(snapshot, anchorDate, days);
    },

    async getEnergyBudget(date): Promise<MobileEnergyBudget> {
      const snapshot = await internals.collections.getSnapshot();
      return computeEnergyBudgetForDate(snapshot, date || anchorDate);
    },
  };
}
