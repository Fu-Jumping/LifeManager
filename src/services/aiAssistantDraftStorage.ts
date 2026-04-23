import { normalizeAIAssistantParsePayload } from '../shared/ai/schemas';
import { getAIProviderPreset } from '../shared/ai/providerPresets';
import type {
  AIProviderKind,
  AIProviderPreset,
  AIProviderReadiness,
  AIValidationSurface,
} from '../shared/ai/providerTypes';
import type {
  AIAssistantParseError,
  AIAssistantParseResult,
} from '../types/ai';

export const AI_ASSISTANT_DRAFT_STORAGE_KEY = 'lifemanager:ai-assistant-draft';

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
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const normalizeStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
      .map((item) => normalizeString(item))
      .filter(Boolean)
    : [];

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
    parsed: normalizeAIAssistantParsePayload(value.parsed),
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
    baseInput: normalizeString(value.baseInput) || fallbackInput,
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

const hasDraftContent = (snapshot: AIAssistantLocalDraftSnapshot): boolean =>
  Boolean(
    snapshot.input
    || snapshot.followUpInput
    || snapshot.clarificationThread.baseInput
    || snapshot.clarificationThread.followUps.length > 0
    || Object.keys(snapshot.clarificationSelections).length > 0
    || snapshot.parseResult,
  );

const normalizeDraftSnapshot = (
  value: unknown,
): AIAssistantLocalDraftSnapshot | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const input = normalizeString(value.input);
  const followUpInput = normalizeString(value.followUpInput);
  const parseResult = normalizeParseResult(value.parseResult);
  const snapshot: AIAssistantLocalDraftSnapshot = {
    savedAt: normalizeString(value.savedAt) || new Date(0).toISOString(),
    input,
    followUpInput,
    clarificationThread: normalizeClarificationThread(value.clarificationThread, input),
    clarificationSelections: normalizeClarificationSelections(value.clarificationSelections, parseResult),
    parseResult,
  };

  return hasDraftContent(snapshot) ? snapshot : null;
};

export const readLocalAIAssistantDraft = (): AIAssistantLocalDraftSnapshot | null => {
  try {
    const raw = window.localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const snapshot = normalizeDraftSnapshot(JSON.parse(raw));
    if (!snapshot) {
      window.localStorage.removeItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
      return null;
    }

    return snapshot;
  } catch {
    window.localStorage.removeItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
    return null;
  }
};

export const writeLocalAIAssistantDraft = (
  snapshot: AIAssistantLocalDraftSnapshot,
): void => {
  if (!hasDraftContent(snapshot)) {
    window.localStorage.removeItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
    return;
  }

  window.localStorage.setItem(
    AI_ASSISTANT_DRAFT_STORAGE_KEY,
    JSON.stringify(snapshot),
  );
};

export const clearLocalAIAssistantDraft = (): void => {
  window.localStorage.removeItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
};
