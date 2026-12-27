import { isIncognitoChatSessionId } from '../shared/ai/chatCollections';
import { getAIProviderPreset } from '../shared/ai/providerPresets';
import {
  safeLocalStorageGetItem,
  safeLocalStorageRemoveItem,
  safeLocalStorageSetItem,
} from '../utils/storage';
import type {
  AIProviderKind,
  AIProviderPreset,
  AIProviderReadiness,
  AIValidationSurface,
} from '../shared/ai/providerTypes';
import type {
  AIAssistantClarificationQuestion,
  AIAssistantCoachResponse,
  AIAssistantCoachResult,
  AIAssistantEntryContext,
  AIAssistantParseError,
  AIAssistantParsePayload,
  AIAssistantParseResult,
  AIAssistantRecallResult,
  AIAssistantTaskCandidate,
  AIAssistantTaskUpdateCandidate,
  AIMemoryDraft,
} from '../types/ai';

export const AI_ASSISTANT_DRAFT_STORAGE_KEY = 'lifemanager:ai-assistant-draft';
export const MAX_DRAFT_SCOPES = 30;
export const MAX_DRAFT_TEXT_CHARS = 50_000;
const AI_ASSISTANT_DRAFT_STORAGE_VERSION = 2;
const AI_ASSISTANT_ROOT_DRAFT_SCOPE = 'source:ai-assistant';

type AIAssistantDraftScopeInput = AIAssistantEntryContext | string | null | undefined;

export interface AIAssistantClarificationThreadDraft {
  baseInput: string;
  followUps: string[];
}

export type AIAssistantClarificationSelectionDraft = Record<string, string[]>;

export interface AIAssistantLocalDraftSnapshot {
  savedAt: string;
  input: string;
  followUpInput: string;
  clarificationThread: AIAssistantClarificationThreadDraft;
  clarificationSelections: AIAssistantClarificationSelectionDraft;
  parseResult: AIAssistantParseResult | null;
  recallQuery?: string;
  recallResult?: AIAssistantRecallResult | null;
  coachInput?: string;
  coachResult?: AIAssistantCoachResponse | null;
  chatComposerText?: string;
  chatComposerSessionId?: string;
  chatInspectorOpen?: boolean;
  chatInspectorSelection?: AIAssistantChatInspectorSelectionDraft | null;
}

export type AIAssistantChatInspectorTabDraft =
  | 'candidates'
  | 'actions'
  | 'evidence'
  | 'history';

export interface AIAssistantChatInspectorSelectionDraft {
  tab: AIAssistantChatInspectorTabDraft;
  blockId?: string;
  candidatePath?: string;
  proposalId?: string;
  executionId?: string;
  citationId?: string;
}

interface AIAssistantDraftStorageEnvelope {
  version: number;
  scopes: Record<string, AIAssistantLocalDraftSnapshot>;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const normalizeRawString = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const truncateDraftText = (value: string, maxChars = MAX_DRAFT_TEXT_CHARS): string => {
  if (value.length <= maxChars) {
    return value;
  }
  let end = maxChars;
  if (end > 0) {
    const lastCode = value.charCodeAt(end - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      end -= 1;
    }
  }
  return value.slice(0, end);
};

const normalizeStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
      .map((item) => normalizeString(item))
      .filter(Boolean)
    : [];

const isChatInspectorTab = (
  value: unknown,
): value is AIAssistantChatInspectorTabDraft =>
  value === 'candidates'
  || value === 'actions'
  || value === 'evidence'
  || value === 'history';

const normalizeOptionalDraftString = (value: unknown): string | undefined => {
  const normalized = normalizeString(value);
  return normalized ? normalized : undefined;
};

const normalizeChatInspectorSelection = (
  value: unknown,
): AIAssistantChatInspectorSelectionDraft | null => {
  if (!isPlainObject(value) || !isChatInspectorTab(value.tab)) {
    return null;
  }

  return {
    tab: value.tab,
    ...(normalizeOptionalDraftString(value.blockId) ? { blockId: normalizeOptionalDraftString(value.blockId) } : {}),
    ...(normalizeOptionalDraftString(value.candidatePath) ? { candidatePath: normalizeOptionalDraftString(value.candidatePath) } : {}),
    ...(normalizeOptionalDraftString(value.proposalId) ? { proposalId: normalizeOptionalDraftString(value.proposalId) } : {}),
    ...(normalizeOptionalDraftString(value.executionId) ? { executionId: normalizeOptionalDraftString(value.executionId) } : {}),
    ...(normalizeOptionalDraftString(value.citationId) ? { citationId: normalizeOptionalDraftString(value.citationId) } : {}),
  };
};

const normalizeNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

const normalizeProviderPreset = (value: unknown): AIProviderPreset => {
  if (typeof value !== 'string') {
    return 'openai';
  }

  const preset = getAIProviderPreset(value as AIProviderPreset);
  return preset?.id ?? 'openai';
};

const normalizeProviderKind = (value: unknown, fallback: AIProviderKind): AIProviderKind =>
  value === 'azure-openai' || value === 'openai-compatible' ? value : fallback;

const normalizeSurface = (value: unknown): AIValidationSurface =>
  value === 'chat-completions' ? 'chat-completions' : 'responses';

const normalizeReadiness = (value: unknown): AIProviderReadiness => {
  if (value === 'yellow' || value === 'red') {
    return value;
  }

  return 'green';
};

const normalizeParseErrorCode = (
  value: unknown,
): AIAssistantParseError['code'] => {
  switch (value) {
    case 'missing-api-key':
    case 'missing-base-url':
    case 'missing-model':
    case 'timeout':
    case 'network':
    case 'unauthorized':
    case 'forbidden':
    case 'not-found':
    case 'rate-limit':
    case 'bad-request':
    case 'bad-response':
    case 'server-error':
    case 'missing-input':
    case 'invalid-json':
    case 'invalid-schema':
      return value;
    default:
      return 'unknown';
  }
};

const normalizeParseError = (value: unknown): AIAssistantParseError | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const message = normalizeString(value.message);
  if (!message) {
    return null;
  }

  return {
    code: normalizeParseErrorCode(value.code),
    retryable: value.retryable === true,
    ...(typeof value.statusCode === 'number' ? { statusCode: value.statusCode } : {}),
    message,
  };
};

const normalizeStoredClarificationQuestions = (
  value: unknown,
): AIAssistantClarificationQuestion[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item): AIAssistantClarificationQuestion[] => {
    if (!isPlainObject(item)) {
      return [];
    }
    const id = normalizeString(item.id);
    const question = normalizeString(item.question);
    const options = Array.isArray(item.options)
      ? item.options.flatMap((opt) => {
        if (!isPlainObject(opt)) {
          return [];
        }
        const optId = normalizeString(opt.id);
        const label = normalizeString(opt.label);
        if (!optId || !label) {
          return [];
        }
        return [{
          id: optId,
          label,
          contextAppend: normalizeString(opt.contextAppend),
        }];
      })
      : [];
    if (!id || !question) {
      return [];
    }
    return [{
      id,
      question,
      selectionMode: item.selectionMode === 'multiple' ? 'multiple' : 'single',
      options,
    }];
  });
};

const normalizeStoredTaskCandidates = (value: unknown): AIAssistantTaskCandidate[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item): AIAssistantTaskCandidate[] => {
    if (!isPlainObject(item)) {
      return [];
    }
    const title = normalizeString(item.title);
    if (!title) {
      return [];
    }
    return [{
      ...(item as unknown as AIAssistantTaskCandidate),
      title,
      isDailyPlan: item.isDailyPlan === true,
    }];
  });
};

const normalizeStoredTaskUpdateCandidates = (value: unknown): AIAssistantTaskUpdateCandidate[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item): AIAssistantTaskUpdateCandidate[] => {
    if (!isPlainObject(item)) {
      return [];
    }
    const targetHint = normalizeString(item.targetHint);
    if (!targetHint) {
      return [];
    }
    return [{
      ...(item as unknown as AIAssistantTaskUpdateCandidate),
      targetHint,
    }];
  });
};

const normalizeStoredMemoryDrafts = (value: unknown): AIMemoryDraft[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item): AIMemoryDraft[] => {
    if (!isPlainObject(item)) {
      return [];
    }
    const title = normalizeString(item.title);
    const summary = normalizeString(item.summary);
    if (!title || !summary) {
      return [];
    }
    return [{
      ...(item as unknown as AIMemoryDraft),
      title,
      summary,
      confidence: typeof item.confidence === 'number' && Number.isFinite(item.confidence)
        ? item.confidence
        : 0.5,
      riskLevel: item.riskLevel === 'high' || item.riskLevel === 'medium' ? item.riskLevel : 'low',
      sourceRefs: Array.isArray(item.sourceRefs) ? item.sourceRefs : [],
    }];
  });
};

const normalizeStoredParsePayload = (value: unknown): AIAssistantParsePayload => {
  const raw = isPlainObject(value) ? value : {};
  return {
    clarifications: normalizeStringArray(raw.clarifications),
    clarificationQuestions: normalizeStoredClarificationQuestions(raw.clarificationQuestions),
    tasks: normalizeStoredTaskCandidates(raw.tasks),
    taskUpdates: normalizeStoredTaskUpdateCandidates(raw.taskUpdates),
    ...(Array.isArray(raw.projectProgressCandidates)
      ? { projectProgressCandidates: raw.projectProgressCandidates as AIAssistantParsePayload['projectProgressCandidates'] }
      : {}),
    dailySummaryDraft: isPlainObject(raw.dailySummaryDraft) && normalizeString(raw.dailySummaryDraft.appendText)
      ? {
        appendText: normalizeString(raw.dailySummaryDraft.appendText),
        ...(typeof raw.dailySummaryDraft.showInLibrary === 'boolean'
          ? { showInLibrary: raw.dailySummaryDraft.showInLibrary }
          : {}),
      }
      : null,
    weeklyReviewDraft: isPlainObject(raw.weeklyReviewDraft)
      ? (raw.weeklyReviewDraft as AIAssistantParsePayload['weeklyReviewDraft'])
      : null,
    sleepCandidate: isPlainObject(raw.sleepCandidate)
      ? (raw.sleepCandidate as AIAssistantParsePayload['sleepCandidate'])
      : null,
    focusCandidates: Array.isArray(raw.focusCandidates)
      ? (raw.focusCandidates as AIAssistantParsePayload['focusCandidates'])
      : [],
    dietCandidates: Array.isArray(raw.dietCandidates)
      ? (raw.dietCandidates as AIAssistantParsePayload['dietCandidates'])
      : [],
    habitRecordCandidates: Array.isArray(raw.habitRecordCandidates)
      ? (raw.habitRecordCandidates as AIAssistantParsePayload['habitRecordCandidates'])
      : [],
    habitCandidates: Array.isArray(raw.habitCandidates)
      ? (raw.habitCandidates as AIAssistantParsePayload['habitCandidates'])
      : [],
    waterCandidate: isPlainObject(raw.waterCandidate) && Array.isArray(raw.waterCandidate.intakes)
      ? (raw.waterCandidate as unknown as AIAssistantParsePayload['waterCandidate'])
      : null,
    memoryDrafts: normalizeStoredMemoryDrafts(raw.memoryDrafts),
    unclassifiedText: normalizeString(raw.unclassifiedText),
  };
};

const normalizeStoredCoachResult = (value: Record<string, unknown>): AIAssistantCoachResult => ({
  summary: normalizeString(value.summary),
  suggestions: normalizeStringArray(value.suggestions),
  clarifications: normalizeStringArray(value.clarifications),
  taskCandidates: normalizeStoredTaskCandidates(value.taskCandidates),
  taskUpdates: normalizeStoredTaskUpdateCandidates(value.taskUpdates),
  memoryDrafts: normalizeStoredMemoryDrafts(value.memoryDrafts),
});

const normalizeParseResult = (value: unknown): AIAssistantParseResult | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const providerPreset = normalizeProviderPreset(value.providerPreset);
  const preset = getAIProviderPreset(providerPreset);
  const providerKind = normalizeProviderKind(value.providerKind, preset?.kind ?? 'openai-compatible');
  const ok = value.ok !== false;

  const baseResult = {
    providerPreset,
    providerKind,
    normalizedBaseUrl: normalizeString(value.normalizedBaseUrl),
    normalizedModel: normalizeString(value.normalizedModel),
    surface: normalizeSurface(value.surface),
    readiness: normalizeReadiness(value.readiness),
    parsedAt: normalizeString(value.parsedAt) || new Date(0).toISOString(),
    latencyMs: normalizeNumber(value.latencyMs),
    message: normalizeString(value.message) || (ok ? '解析完成' : '解析失败'),
    warnings: normalizeStringArray(value.warnings),
    parsed: normalizeStoredParsePayload(value.parsed),
  };

  if (ok) {
    return {
      ...baseResult,
      ok: true,
      error: null,
    };
  }

  const error = normalizeParseError(value.error) ?? {
    code: 'unknown',
    retryable: false,
    message: '解析失败',
  };

  return {
    ...baseResult,
    ok: false,
    error,
  };
};

const normalizeClarificationThread = (
  value: unknown,
  fallbackInput: string,
): AIAssistantClarificationThreadDraft => {
  if (!isPlainObject(value)) {
    return {
      baseInput: fallbackInput,
      followUps: [],
    };
  }

  return {
    baseInput: truncateDraftText(normalizeString(value.baseInput)) || fallbackInput,
    followUps: normalizeStringArray(value.followUps),
  };
};

const normalizeClarificationSelections = (
  value: unknown,
  parseResult: AIAssistantParseResult | null,
): AIAssistantClarificationSelectionDraft => {
  if (!isPlainObject(value) || !parseResult) {
    return {};
  }

  const validQuestionOptions = new Map(
    parseResult.parsed.clarificationQuestions.map((question) => [
      question.id,
      new Set(question.options.map((option) => option.id)),
    ]),
  );

  const normalizedEntries = Object.entries(value).flatMap(([questionId, selectedOptionIds]) => {
    const validOptions = validQuestionOptions.get(questionId);
    if (!validOptions) {
      return [];
    }

    const selections = normalizeStringArray(selectedOptionIds)
      .filter((optionId, index, array) => array.indexOf(optionId) === index)
      .filter((optionId) => validOptions.has(optionId));

    return selections.length > 0 ? [[questionId, selections] as const] : [];
  });

  return Object.fromEntries(normalizedEntries);
};

const normalizeRecallSummary = (value: unknown): AIAssistantRecallResult['summary'] | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const confidence = value.confidence === 'high' || value.confidence === 'low' ? value.confidence : 'medium';
  const dominantSource = (
    value.dominantSource === 'confirmed-memory'
    || value.dominantSource === 'history-only'
    || value.dominantSource === 'mixed'
    || value.dominantSource === 'none'
  )
    ? value.dominantSource
    : 'none';

  return {
    confidence,
    confidenceLabel: normalizeString(value.confidenceLabel),
    dominantSource,
    dominantSourceLabel: normalizeString(value.dominantSourceLabel),
    confirmedMemoryCount: normalizeNumber(value.confirmedMemoryCount),
    historyEvidenceCount: normalizeNumber(value.historyEvidenceCount),
    citationCount: normalizeNumber(value.citationCount),
    rationale: normalizeString(value.rationale),
    boundaryHint: normalizeString(value.boundaryHint),
  };
};

const normalizeRecallResult = (value: unknown): AIAssistantRecallResult | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const query = normalizeString(value.query);
  const answer = normalizeString(value.answer);
  const summary = normalizeRecallSummary(value.summary);

  if (!query || !answer || !summary) {
    return null;
  }

  const citations = Array.isArray(value.citations)
    ? value.citations.flatMap((citation) => {
      if (!isPlainObject(citation)) {
        return [];
      }

      const evidenceId = normalizeString(citation.evidenceId);
      const label = normalizeString(citation.label);
      const sourceId = normalizeString(citation.sourceId);
      const sourceType = citation.sourceType;
      if (
        !evidenceId
        || !label
        || !sourceId
        || typeof sourceType !== 'string'
      ) {
        return [];
      }

      return [{
        evidenceId,
        label,
        sourceType: sourceType as AIAssistantRecallResult['citations'][number]['sourceType'],
        sourceId,
        ...(normalizeString(citation.date) ? { date: normalizeString(citation.date) } : {}),
        ...(normalizeString(citation.excerpt) ? { excerpt: normalizeString(citation.excerpt) } : {}),
      }];
    })
    : [];

  const matchedEvidence = Array.isArray(value.matchedEvidence)
    ? value.matchedEvidence.flatMap((evidence) => {
      if (!isPlainObject(evidence)) {
        return [];
      }

      const id = normalizeString(evidence.id);
      const sourceId = normalizeString(evidence.sourceId);
      const title = normalizeString(evidence.title);
      const summaryText = normalizeString(evidence.summary);
      const sourceType = evidence.sourceType;
      if (!id || !sourceId || !title || !summaryText || typeof sourceType !== 'string') {
        return [];
      }

      return [{
        id,
        sourceType: sourceType as AIAssistantRecallResult['matchedEvidence'][number]['sourceType'],
        sourceId,
        title,
        summary: summaryText,
        ...(normalizeString(evidence.date) ? { date: normalizeString(evidence.date) } : {}),
        ...(normalizeString(evidence.excerpt) ? { excerpt: normalizeString(evidence.excerpt) } : {}),
        ...(normalizeString(evidence.memoryId) ? { memoryId: normalizeString(evidence.memoryId) } : {}),
        ...(typeof evidence.score === 'number' && Number.isFinite(evidence.score) ? { score: evidence.score } : {}),
      }];
    })
    : [];

  return {
    query,
    answer,
    summary,
    citations,
    matchedEvidence,
  };
};

const normalizeCoachResult = (value: unknown): AIAssistantCoachResponse | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const providerPreset = normalizeProviderPreset(value.providerPreset);
  const preset = getAIProviderPreset(providerPreset);
  const providerKind = normalizeProviderKind(value.providerKind, preset?.kind ?? 'openai-compatible');
  const ok = value.ok !== false;
  const coached = isPlainObject(value.coached) ? value.coached : null;

  if (!coached) {
    return null;
  }

  const baseResult = {
    providerPreset,
    providerKind,
    normalizedBaseUrl: normalizeString(value.normalizedBaseUrl),
    normalizedModel: normalizeString(value.normalizedModel),
    surface: normalizeSurface(value.surface),
    readiness: normalizeReadiness(value.readiness),
    coachedAt: normalizeString(value.coachedAt) || new Date(0).toISOString(),
    latencyMs: normalizeNumber(value.latencyMs),
    message: normalizeString(value.message) || (ok ? '陪跑建议已生成' : '陪跑建议生成失败'),
    warnings: normalizeStringArray(value.warnings),
    coached: normalizeStoredCoachResult(coached),
  };

  if (ok) {
    return {
      ...baseResult,
      ok: true,
      error: null,
    };
  }

  return {
    ...baseResult,
    ok: false,
    error: normalizeParseError(value.error) ?? {
      code: 'unknown',
      retryable: false,
      message: '陪跑建议生成失败',
    },
  };
};

const hasDraftContent = (snapshot: AIAssistantLocalDraftSnapshot): boolean =>
  Boolean(
    snapshot.input
    || snapshot.followUpInput
    || snapshot.clarificationThread.baseInput
    || snapshot.clarificationThread.followUps.length > 0
    || Object.keys(snapshot.clarificationSelections).length > 0
    || snapshot.parseResult
    || snapshot.recallQuery?.trim()
    || snapshot.recallResult
    || snapshot.coachInput?.trim()
    || snapshot.coachResult
    || snapshot.chatComposerText?.trim(),
  );

const normalizeDraftSnapshot = (
  value: unknown,
): AIAssistantLocalDraftSnapshot | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const input = truncateDraftText(normalizeString(value.input));
  const followUpInput = truncateDraftText(normalizeString(value.followUpInput));
  const parseResult = normalizeParseResult(value.parseResult);
  const snapshot: AIAssistantLocalDraftSnapshot = {
    savedAt: normalizeString(value.savedAt) || new Date(0).toISOString(),
    input,
    followUpInput,
    clarificationThread: normalizeClarificationThread(value.clarificationThread, input),
    clarificationSelections: normalizeClarificationSelections(value.clarificationSelections, parseResult),
    parseResult,
    recallQuery: truncateDraftText(normalizeString(value.recallQuery)),
    recallResult: normalizeRecallResult(value.recallResult),
    coachInput: truncateDraftText(normalizeString(value.coachInput)),
    coachResult: normalizeCoachResult(value.coachResult),
    chatComposerText: truncateDraftText(normalizeRawString(value.chatComposerText)),
    ...(normalizeOptionalDraftString(value.chatComposerSessionId)
      ? { chatComposerSessionId: normalizeOptionalDraftString(value.chatComposerSessionId) }
      : {}),
    chatInspectorOpen: value.chatInspectorOpen === true,
    chatInspectorSelection: normalizeChatInspectorSelection(value.chatInspectorSelection),
  };

  return hasDraftContent(snapshot) ? snapshot : null;
};

export const getLocalAIAssistantDraftScopeKey = (
  entryContext?: AIAssistantEntryContext | null,
): string => {
  if (!entryContext) {
    return AI_ASSISTANT_ROOT_DRAFT_SCOPE;
  }

  const fallbackActiveDate = entryContext.activeDate ?? '';

  switch (entryContext.source) {
    case 'daily-summary':
      return `source:daily-summary|activeDate:${entryContext.sourceState?.activeDate ?? fallbackActiveDate}`;
    case 'task-manager':
      return `source:task-manager|activeView:${entryContext.sourceState?.activeView ?? ''}|activeDate:${entryContext.sourceState?.activeDate ?? fallbackActiveDate}`;
    case 'calendar':
      return `source:calendar|viewedDate:${entryContext.sourceState?.viewedDate ?? fallbackActiveDate}`;
    case 'weekly-review':
      return `source:weekly-review|weekStartDate:${entryContext.sourceState?.weekStartDate ?? fallbackActiveDate}`;
    case 'health-record':
      return `source:health-record|activeSection:${entryContext.sourceState?.activeSection ?? 'sleep'}|selectedDate:${entryContext.sourceState?.selectedDate ?? fallbackActiveDate}`;
    case 'diet-record':
      return `source:diet-record|selectedDate:${entryContext.sourceState?.selectedDate ?? fallbackActiveDate}`;
    default:
      return AI_ASSISTANT_ROOT_DRAFT_SCOPE;
  }
};

export const getLocalAIAssistantSessionDraftScopeKey = (
  entryContext?: AIAssistantEntryContext | null,
  sessionId?: string | null,
): string => {
  const baseScopeKey = getLocalAIAssistantDraftScopeKey(entryContext);
  const trimmedSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!trimmedSessionId || isIncognitoChatSessionId(trimmedSessionId)) {
    return baseScopeKey;
  }
  return `${baseScopeKey}|session:${trimmedSessionId}`;
};

const resolveDraftScopeKey = (scopeInput?: AIAssistantDraftScopeInput): string =>
  typeof scopeInput === 'string'
    ? scopeInput
    : getLocalAIAssistantDraftScopeKey(scopeInput);

const parseSavedAtMs = (savedAt: string): number => {
  const parsed = Date.parse(savedAt);
  return Number.isFinite(parsed) ? parsed : 0;
};

const sortScopeEntriesBySavedAtDesc = (
  entries: Array<[string, AIAssistantLocalDraftSnapshot]>,
  protectedScopeKey?: string,
): Array<[string, AIAssistantLocalDraftSnapshot]> =>
  [...entries].sort(([keyA, snapA], [keyB, snapB]) => {
    const diff = parseSavedAtMs(snapB.savedAt) - parseSavedAtMs(snapA.savedAt);
    if (diff !== 0) {
      return diff;
    }
    const isoDiff = snapB.savedAt.localeCompare(snapA.savedAt);
    if (isoDiff !== 0) {
      return isoDiff;
    }
    if (protectedScopeKey) {
      if (keyA === protectedScopeKey && keyB !== protectedScopeKey) {
        return -1;
      }
      if (keyB === protectedScopeKey && keyA !== protectedScopeKey) {
        return 1;
      }
    }
    return keyA.localeCompare(keyB);
  });

const capDraftScopes = (
  scopes: Record<string, AIAssistantLocalDraftSnapshot>,
  maxScopes = MAX_DRAFT_SCOPES,
  protectedScopeKey?: string,
): { scopes: Record<string, AIAssistantLocalDraftSnapshot>; evicted: boolean } => {
  const entries = Object.entries(scopes);
  if (entries.length <= maxScopes) {
    return { scopes, evicted: false };
  }
  const sorted = sortScopeEntriesBySavedAtDesc(entries, protectedScopeKey);
  if (protectedScopeKey && scopes[protectedScopeKey]) {
    const protectedEntry: [string, AIAssistantLocalDraftSnapshot] = [
      protectedScopeKey,
      scopes[protectedScopeKey],
    ];
    const others = sorted
      .filter(([key]) => key !== protectedScopeKey)
      .slice(0, Math.max(0, maxScopes - 1));
    return {
      scopes: Object.fromEntries([protectedEntry, ...others]),
      evicted: true,
    };
  }
  return {
    scopes: Object.fromEntries(sorted.slice(0, maxScopes)),
    evicted: true,
  };
};

const hasOversizedDraftText = (raw: unknown): boolean => {
  if (!isPlainObject(raw)) {
    return false;
  }
  return (
    (typeof raw.input === 'string' && raw.input.trim().length > MAX_DRAFT_TEXT_CHARS)
    || (typeof raw.chatComposerText === 'string' && raw.chatComposerText.length > MAX_DRAFT_TEXT_CHARS)
    || (typeof raw.followUpInput === 'string' && raw.followUpInput.trim().length > MAX_DRAFT_TEXT_CHARS)
    || (typeof raw.coachInput === 'string' && raw.coachInput.trim().length > MAX_DRAFT_TEXT_CHARS)
    || (typeof raw.recallQuery === 'string' && raw.recallQuery.trim().length > MAX_DRAFT_TEXT_CHARS)
  );
};

const readRawDraftStorage = (): unknown => {
  const raw = safeLocalStorageGetItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
  if (!raw) {
    return null;
  }

  return JSON.parse(raw);
};

const normalizeDraftEnvelope = (
  value: unknown,
): { envelope: AIAssistantDraftStorageEnvelope; changed: boolean } => {
  if (isPlainObject(value) && value.version === AI_ASSISTANT_DRAFT_STORAGE_VERSION && isPlainObject(value.scopes)) {
    let changed = false;
    const normalizedEntries = Object.entries(value.scopes).flatMap(([scopeKey, snapshot]) => {
      if (hasOversizedDraftText(snapshot)) {
        changed = true;
      }
      const normalizedSnapshot = normalizeDraftSnapshot(snapshot);
      if (!normalizedSnapshot) {
        changed = true;
        return [];
      }
      return [[scopeKey, normalizedSnapshot] as const];
    });

    const rawScopes = Object.fromEntries(normalizedEntries);
    const capped = capDraftScopes(rawScopes, MAX_DRAFT_SCOPES);
    if (capped.evicted) {
      changed = true;
    }

    return {
      envelope: {
        version: AI_ASSISTANT_DRAFT_STORAGE_VERSION,
        scopes: capped.scopes,
      },
      changed,
    };
  }

  return {
    envelope: {
      version: AI_ASSISTANT_DRAFT_STORAGE_VERSION,
      scopes: {},
    },
    changed: value !== null && value !== undefined,
  };
};

const persistDraftEnvelope = (
  envelope: AIAssistantDraftStorageEnvelope,
  protectedScopeKey?: string,
): boolean => {
  const entries = Object.entries(envelope.scopes);
  if (entries.length === 0) {
    return safeLocalStorageRemoveItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
  }

  if (safeLocalStorageSetItem(AI_ASSISTANT_DRAFT_STORAGE_KEY, JSON.stringify(envelope))) {
    return true;
  }

  if (entries.length <= 1) {
    return false;
  }

  const keepCount = Math.max(1, Math.ceil(entries.length / 2));
  const { scopes: reducedScopes } = capDraftScopes(
    envelope.scopes,
    keepCount,
    protectedScopeKey,
  );
  const reducedEnvelope: AIAssistantDraftStorageEnvelope = {
    version: AI_ASSISTANT_DRAFT_STORAGE_VERSION,
    scopes: reducedScopes,
  };
  const persisted = safeLocalStorageSetItem(
    AI_ASSISTANT_DRAFT_STORAGE_KEY,
    JSON.stringify(reducedEnvelope),
  );
  if (persisted) {
    envelope.scopes = reducedScopes;
  }
  return persisted;
};

const migrateLegacyDraftIfNeeded = (
  scopeInput?: AIAssistantDraftScopeInput,
): AIAssistantDraftStorageEnvelope => {
  try {
    const rawValue = readRawDraftStorage();
    if (rawValue === null || rawValue === undefined) {
      return {
        version: AI_ASSISTANT_DRAFT_STORAGE_VERSION,
        scopes: {},
      };
    }

    const { envelope: normalizedEnvelope, changed } = normalizeDraftEnvelope(rawValue);

    if (
      isPlainObject(rawValue)
      && rawValue.version === AI_ASSISTANT_DRAFT_STORAGE_VERSION
      && isPlainObject(rawValue.scopes)
    ) {
      if (changed) {
        persistDraftEnvelope(normalizedEnvelope);
      }
      return normalizedEnvelope;
    }

    const legacySnapshot = normalizeDraftSnapshot(rawValue);
    if (!legacySnapshot) {
      persistDraftEnvelope(normalizedEnvelope);
      return normalizedEnvelope;
    }

    const targetScopeKey = resolveDraftScopeKey(scopeInput);
    const nextEnvelope: AIAssistantDraftStorageEnvelope = {
      version: AI_ASSISTANT_DRAFT_STORAGE_VERSION,
      scopes: {
        [targetScopeKey]: legacySnapshot,
      },
    };
    persistDraftEnvelope(nextEnvelope, targetScopeKey);
    return nextEnvelope;
  } catch {
    try {
      try {
        const corruptRaw = safeLocalStorageGetItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
        if (corruptRaw) {
          safeLocalStorageSetItem(
            `${AI_ASSISTANT_DRAFT_STORAGE_KEY}:corrupt-backup`,
            corruptRaw,
          );
        }
      } catch {
        // ignore backup error when storage is unavailable
      }
      safeLocalStorageRemoveItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
    } catch {
      // ignore cleanup error when storage is unavailable
    }
    return {
      version: AI_ASSISTANT_DRAFT_STORAGE_VERSION,
      scopes: {},
    };
  }
};

export const readLocalAIAssistantDraft = (
  scopeInput?: AIAssistantDraftScopeInput,
): AIAssistantLocalDraftSnapshot | null => {
  const envelope = migrateLegacyDraftIfNeeded(scopeInput);
  return envelope.scopes[resolveDraftScopeKey(scopeInput)] ?? null;
};

export const writeLocalAIAssistantDraft = (
  snapshot: AIAssistantLocalDraftSnapshot,
  scopeInput?: AIAssistantDraftScopeInput,
): boolean => {
  const scopeKey = resolveDraftScopeKey(scopeInput);
  const envelope = migrateLegacyDraftIfNeeded(scopeInput);

  if (!hasDraftContent(snapshot)) {
    delete envelope.scopes[scopeKey];
    return persistDraftEnvelope(envelope);
  }

  const normalizedSnapshot = normalizeDraftSnapshot(snapshot);
  if (!normalizedSnapshot) {
    delete envelope.scopes[scopeKey];
    return persistDraftEnvelope(envelope);
  }

  envelope.scopes[scopeKey] = normalizedSnapshot;
  envelope.scopes = capDraftScopes(envelope.scopes, MAX_DRAFT_SCOPES, scopeKey).scopes;
  return persistDraftEnvelope(envelope, scopeKey);
};

export const clearLocalAIAssistantDraft = (
  scopeInput?: AIAssistantDraftScopeInput,
): void => {
  const scopeKey = resolveDraftScopeKey(scopeInput);
  const envelope = migrateLegacyDraftIfNeeded(scopeInput);
  delete envelope.scopes[scopeKey];
  persistDraftEnvelope(envelope);
};

export const findLocalAIAssistantDraftBySessionId = (
  sessionId: string | null | undefined,
): { scopeKey: string; snapshot: AIAssistantLocalDraftSnapshot } | null => {
  const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!trimmed || isIncognitoChatSessionId(trimmed)) {
    return null;
  }
  const envelope = migrateLegacyDraftIfNeeded();
  const suffix = `|session:${trimmed}`;
  const matches = Object.entries(envelope.scopes).filter(
    ([scopeKey, snapshot]) =>
      scopeKey.endsWith(suffix) || snapshot.chatComposerSessionId === trimmed,
  );
  if (matches.length === 0) {
    return null;
  }
  const [scopeKey, snapshot] = sortScopeEntriesBySavedAtDesc(matches)[0]!;
  return { scopeKey, snapshot };
};

export const clearLocalAIAssistantDraftsBySessionId = (
  sessionId: string | null | undefined,
): string[] => {
  const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!trimmed || isIncognitoChatSessionId(trimmed)) {
    return [];
  }
  const envelope = migrateLegacyDraftIfNeeded();
  const suffix = `|session:${trimmed}`;
  const clearedKeys: string[] = [];
  for (const [scopeKey, snapshot] of Object.entries(envelope.scopes)) {
    if (scopeKey.endsWith(suffix) || snapshot.chatComposerSessionId === trimmed) {
      delete envelope.scopes[scopeKey];
      clearedKeys.push(scopeKey);
    }
  }
  if (clearedKeys.length > 0) {
    persistDraftEnvelope(envelope);
  }
  return clearedKeys;
};
