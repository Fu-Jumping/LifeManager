import * as electron from 'electron';
import { getAIProviderPreset } from '../../src/shared/ai/providerPresets';
import { isProviderFallbackSurface } from '../../src/shared/ai/surfacePolicy';
import {
  buildAIAssistantSystemPrompt,
  buildAIAssistantUserPrompt,
} from '../../src/shared/ai/prompts';
import {
  AI_ASSISTANT_PARSE_JSON_SCHEMA,
  AI_ASSISTANT_PARSE_SCHEMA_NAME,
  createEmptyAIAssistantParsePayload,
  normalizeAIAssistantParsePayloadWithReport,
} from '../../src/shared/ai/schemas';
import type { AIAssistantParseNormalizationIssue } from '../../src/shared/ai/schemas';
import {
  applyAIAssistantCandidateDateResolution,
  applyAIAssistantTaskPlanDateResolution,
} from '../../src/shared/ai/taskDateResolution';
import { applyCapturePhraseFallback, stripSpuriousEmptyJournalDraft } from '../../src/shared/ai/capturePhraseLexicon';
import type {
  AIAssistantParsePayload,
  AIAssistantParseError,
  AIAssistantParseErrorCode,
  AIAssistantParseInput,
  AIAssistantParseResult,
  AIAssistantTaskCandidate,
} from '../../src/types/ai';
import { getAiSecretStore } from './secretStore';
import {
  createProviderRegistry,
  ProviderRunCancelledError,
  ProviderValidationHttpError,
  type AIProviderRegistry,
} from './providerRegistry';
import {
  AI_RUN_CANCELLED_MESSAGE,
  isAIRunCancelledError,
  withRunCancellation,
} from './runCancellation';
import type { ProviderParseRequestWithStream } from './providers/structuredOutput';
import { sendAIStreamDelta } from './streamBridge';
import { formatSafeErrorSnippet, validateAiProviderBaseUrl } from './networkSafety';

const { ipcMain } = electron;

const DEFAULT_PARSE_TIMEOUT_MS = 20_000;
const OFFICIAL_CHAT_PRIMARY_PARSE_TIMEOUT_MS = 45_000;

const getParseTimeoutMs = (
  providerPreset: AIAssistantParseInput['providerPreset'],
): number => {
  const preset = getAIProviderPreset(providerPreset);
  if (preset?.endpointTier === 'official' && preset.primarySurface === 'chat-completions') {
    return OFFICIAL_CHAT_PRIMARY_PARSE_TIMEOUT_MS;
  }

  return DEFAULT_PARSE_TIMEOUT_MS;
};

const normalizeOptionalString = (value: unknown): string => {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim();
};

const normalizeBaseUrl = (value: unknown): string =>
  normalizeOptionalString(value).replace(/\/+$/, '');

const normalizeBoolean = (value: unknown): boolean => value === true;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** runId 存在时构造 provider 流式回调（经 streamBridge 转发）；缺省 undefined 走旧整段路径。 */
const buildOnDeltaFromRunId = (runId: unknown): ProviderParseRequestWithStream['onDelta'] => {
  const normalizedRunId = typeof runId === 'string' ? runId.trim() : '';
  if (!normalizedRunId) {
    return undefined;
  }

  return {
    onTextDelta: (text: string) => {
      if (text) {
        sendAIStreamDelta(normalizedRunId, { kind: 'text-delta', payload: text });
      }
    },
    onReasoningDelta: (text: string) => {
      if (text) {
        sendAIStreamDelta(normalizedRunId, { kind: 'reasoning-delta', payload: text });
      }
    },
  };
};

const EXPLICIT_SECTION_DEFINITIONS = [
  {
    key: 'study',
    aliases: ['学习情况'],
  },
  {
    key: 'todayLife',
    aliases: ['今日生活'],
  },
  {
    key: 'todayPlan',
    aliases: ['今日计划'],
  },
  {
    key: 'tomorrowPlan',
    aliases: ['明日计划'],
  },
] as const;

type ExplicitSectionKey = (typeof EXPLICIT_SECTION_DEFINITIONS)[number]['key'];
type DailySummarySectionKey = Extract<ExplicitSectionKey, 'study' | 'todayLife'>;

type ExplicitSectionMap = Record<ExplicitSectionKey, string>;

interface DailySummaryMarkdownSection {
  title: string;
  content: string;
}

interface DailySummaryMarkdownOptions {
  preferredSections?: DailySummaryMarkdownSection[];
}

const DAILY_SUMMARY_SECTION_LABELS: Record<DailySummarySectionKey, string> = {
  study: '学习情况',
  todayLife: '今日生活',
};

const DAILY_SUMMARY_DEFAULT_HEADING = '## 今日记录';

const createEmptyExplicitSectionMap = (): ExplicitSectionMap => ({
  study: '',
  todayLife: '',
  todayPlan: '',
  tomorrowPlan: '',
});

const normalizeSectionHeader = (value: string): string => value
  .trim()
  .replace(/^(?:\[|【|\(|（|<|《|「|『)+/, '')
  .replace(/[\]】)）>》」』]+$/g, '')
  .replace(/[：:]+$/g, '')
  .trim();

const matchExplicitSectionKey = (line: string): ExplicitSectionKey | null => {
  const normalized = normalizeSectionHeader(line);
  const matched = EXPLICIT_SECTION_DEFINITIONS.find((item) => item.aliases.includes(normalized));
  return matched?.key ?? null;
};

const parseExplicitSections = (input: string): ExplicitSectionMap | null => {
  const lines = input
    .split(/\r?\n/)
    .map((line) => line.trim());
  const sections = createEmptyExplicitSectionMap();
  let currentSection: ExplicitSectionKey | null = null;
  let hasExplicitSection = false;

  lines.forEach((line) => {
    if (!line) {
      if (currentSection) {
        sections[currentSection] = sections[currentSection]
          ? `${sections[currentSection]}\n`
          : sections[currentSection];
      }
      return;
    }

    const matchedSection = matchExplicitSectionKey(line);
    if (matchedSection) {
      currentSection = matchedSection;
      hasExplicitSection = true;
      return;
    }

    if (!currentSection) {
      return;
    }

    sections[currentSection] = sections[currentSection]
      ? `${sections[currentSection]}\n${line}`
      : line;
  });

  return hasExplicitSection ? sections : null;
};

const trimStructuredBlock = (value: string): string => value
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line.length > 0)
  .join('\n');

const normalizeLineBreaks = (value: string): string => value.replace(/\r\n?/g, '\n');

const normalizeMarkdownWhitespace = (value: string): string => normalizeLineBreaks(value)
  .split('\n')
  .map((line) => line.replace(/\s+$/g, ''))
  .join('\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

const hasMarkdownStructure = (value: string): boolean => (
  /(^|\n)\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+|- \[[ xX]\]\s+|>\s+|```)/.test(
    normalizeLineBreaks(value),
  )
);

const trimSectionContent = (value: string): string => trimStructuredBlock(value);

const buildDailySummarySectionsFromExplicitMap = (
  explicitSections: ExplicitSectionMap | null,
): DailySummaryMarkdownSection[] => {
  if (!explicitSections) {
    return [];
  }

  return (['study', 'todayLife'] as const)
    .map((key) => ({
      title: DAILY_SUMMARY_SECTION_LABELS[key],
      content: trimSectionContent(explicitSections[key]),
    }))
    .filter((section) => section.content.length > 0);
};

const parseInlineDailySummarySection = (
  value: string,
): Partial<Record<DailySummarySectionKey, string[]>> => {
  const lines = normalizeLineBreaks(value).split('\n');
  const sections: Partial<Record<DailySummarySectionKey, string[]>> = {};

  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }

    const match = /^(?:\[|【|\(|（)?\s*(学习情况|今日生活)\s*(?:\]|】|\)|）)?[：:]\s*(.+)$/.exec(trimmed);
    if (!match) {
      return;
    }

    const key: DailySummarySectionKey = match[1] === '学习情况' ? 'study' : 'todayLife';
    const content = match[2]?.trim();
    if (!content) {
      return;
    }

    sections[key] = sections[key] ?? [];
    sections[key]?.push(content);
  });

  return sections;
};

const stripDailySummaryListPrefix = (value: string): string => value
  .replace(/^-+\s*\[[ xX]\]\s+/, '')
  .replace(/^[·•●▪■◆◇○◦]+\s*/, '')
  .replace(/^[-*+]\s+/, '')
  .replace(/^\d+[.、)\]]\s*/, '')
  .trim();

const splitDailySummaryLines = (value: string): string[] => normalizeLineBreaks(value)
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line.length > 0)
  .map((line) => stripDailySummaryListPrefix(line))
  .filter((line) => line.length > 0);

const buildDailySummaryMarkdownList = (
  heading: string,
  value: string,
): string => {
  const items = splitDailySummaryLines(value);
  if (items.length === 0) {
    return '';
  }

  return `${heading}\n${items.map((item) => `- ${item}`).join('\n')}`;
};

const buildDailySummaryMarkdownFromSections = (
  sections: DailySummaryMarkdownSection[],
): string => sections
  .map((section) => buildDailySummaryMarkdownList(`## ${section.title}`, section.content))
  .filter((block) => block.length > 0)
  .join('\n\n');

const resolveDailySummarySectionsFromText = (value: string): DailySummaryMarkdownSection[] => {
  const explicitSections = parseExplicitSections(value);
  if (explicitSections) {
    return buildDailySummarySectionsFromExplicitMap(explicitSections);
  }

  const inlineSections = parseInlineDailySummarySection(value);
  return (['study', 'todayLife'] as const)
    .map((key) => ({
      title: DAILY_SUMMARY_SECTION_LABELS[key],
      content: (inlineSections[key] ?? []).join('\n'),
    }))
    .filter((section) => trimSectionContent(section.content).length > 0);
};

const formatDailySummaryAppendTextAsMarkdown = (
  value: string,
  options: DailySummaryMarkdownOptions = {},
): string => {
  const normalized = normalizeLineBreaks(value).trim();
  if (!normalized) {
    return '';
  }

  if (hasMarkdownStructure(normalized)) {
    return normalizeMarkdownWhitespace(normalized);
  }

  const preferredSections = (options.preferredSections ?? [])
    .map((section) => ({
      title: section.title.trim(),
      content: trimSectionContent(section.content),
    }))
    .filter((section) => section.title && section.content);
  // D11g（2026-11-12 行为锁定）：用户原文含显式分段时，preferredSections 会整体
  // 替换模型的 appendText——这是「本地词表优于模型自觉」的既有取舍：模型对同一段
  // 输入的无结构改写不比原文分段更可信；代价是模型基于上下文补充的句子会被丢弃，
  // 属已知并接受的取舍（此前零注释零测试，现补齐防止误判为缺陷）。
  const matchedSections = preferredSections.length > 0
    ? preferredSections
    : resolveDailySummarySectionsFromText(normalized);
  const sectionMarkdown = buildDailySummaryMarkdownFromSections(matchedSections);
  if (sectionMarkdown) {
    return sectionMarkdown;
  }

  return buildDailySummaryMarkdownList(DAILY_SUMMARY_DEFAULT_HEADING, normalized);
};

const buildAppendDraft = (
  value: string,
  options: DailySummaryMarkdownOptions = {},
): { appendText: string } | null => {
  const appendText = formatDailySummaryAppendTextAsMarkdown(value, options);
  return appendText ? { appendText } : null;
};

const splitSectionTaskLines = (value: string): string[] => value
  .split(/\r?\n/)
  .map((line) => line.trim())
  .map((line) => line.replace(/^[·•●▪■◆◇○◦\-*]+\s*/, ''))
  .map((line) => line.replace(/^\d+[.、)\]]\s*/, ''))
  .map((line) => line.trim())
  .filter((line) => line.length > 0);

const getEffectiveTodayDate = (context: AIAssistantParseInput['context']): string =>
  normalizeOptionalString(context.activeDate) || normalizeOptionalString(context.currentDate);

const getNextDate = (date: string): string => {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return date;
  }

  parsed.setDate(parsed.getDate() + 1);
  const year = parsed.getFullYear();
  const month = `${parsed.getMonth() + 1}`.padStart(2, '0');
  const day = `${parsed.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const normalizeTaskWithDefaultPlanDate = (
  task: AIAssistantTaskCandidate,
  todayDate: string,
  tomorrowDate: string,
): AIAssistantTaskCandidate => ({
  ...task,
  planDate: task.planDate ?? (task.isDailyPlan ? tomorrowDate : todayDate),
});

const mergeExplicitSectionTasks = (
  existingTasks: AIAssistantTaskCandidate[],
  explicitSections: ExplicitSectionMap,
  context: AIAssistantParseInput['context'],
): AIAssistantTaskCandidate[] => {
  const todayDate = getEffectiveTodayDate(context);
  if (!todayDate) {
    return existingTasks;
  }

  const tomorrowDate = getNextDate(todayDate);
  const normalizedExistingTasks = existingTasks.map((task) => (
    normalizeTaskWithDefaultPlanDate(task, todayDate, tomorrowDate)
  ));
  const seenKeys = new Set(
    normalizedExistingTasks.map((task) => `${task.title}::${task.isDailyPlan}`),
  );

  const explicitTasks: AIAssistantTaskCandidate[] = [
    ...splitSectionTaskLines(explicitSections.todayPlan).map((title) => ({
      title,
      isDailyPlan: false,
      planDate: todayDate,
    })),
    ...splitSectionTaskLines(explicitSections.tomorrowPlan).map((title) => ({
      title,
      isDailyPlan: true,
      planDate: tomorrowDate,
    })),
  ].filter((task) => {
    const key = `${task.title}::${task.isDailyPlan}`;
    if (seenKeys.has(key)) {
      return false;
    }

    seenKeys.add(key);
    return true;
  });

  return [...normalizedExistingTasks, ...explicitTasks];
};

const backfillExplicitSectionPayload = (
  payload: AIAssistantParsePayload,
  normalizedInput: string,
  context: AIAssistantParseInput['context'],
  explicitSectionsFromInput?: ExplicitSectionMap | null,
): AIAssistantParsePayload => {
  const explicitSections = explicitSectionsFromInput ?? parseExplicitSections(normalizedInput);
  if (!explicitSections) {
    return payload;
  }

  const preferredSections = buildDailySummarySectionsFromExplicitMap(explicitSections);
  const sectionDraft = buildAppendDraft(
    [explicitSections.study, explicitSections.todayLife]
      .map((section) => trimStructuredBlock(section))
      .filter(Boolean)
      .join('\n\n'),
    { preferredSections },
  );
  // D8（2026-11-12）：空草稿守卫保留的「空文本 + 显式 showInLibrary」visibility-only
  // 草稿不得挡住分段回填——appendText 为空时视同缺席，把原文分段内容并入草稿并
  // 保留显式可见性标记；否则「学习情况：…（记到日记）」类输入的分段内容会被丢弃。
  const existingDraft = payload.dailySummaryDraft;
  const existingDraftIsEmptyShell = Boolean(existingDraft) && !existingDraft?.appendText?.trim();
  const dailySummaryDraft = sectionDraft
    ? (existingDraftIsEmptyShell
      ? { ...sectionDraft, showInLibrary: existingDraft?.showInLibrary }
      : (existingDraft ?? sectionDraft))
    : existingDraft;

  return {
    ...payload,
    dailySummaryDraft,
    tasks: mergeExplicitSectionTasks(payload.tasks, explicitSections, context),
  };
};

const applyDailySummaryMarkdownFormatting = (
  payload: AIAssistantParsePayload,
  options: DailySummaryMarkdownOptions = {},
): AIAssistantParsePayload => {
  if (!payload.dailySummaryDraft) {
    return payload;
  }

  return {
    ...payload,
    dailySummaryDraft: {
      ...payload.dailySummaryDraft,
      appendText: formatDailySummaryAppendTextAsMarkdown(
        payload.dailySummaryDraft.appendText,
        options,
      ),
    },
  };
};

const applyDeterministicTaskDateResolution = (
  payload: AIAssistantParsePayload,
  context: AIAssistantParseInput['context'],
  /** R35：原始用户输入文本作为候选日期锚点交叉校验来源（模型自算 ISO 不比原文锚点可信）。 */
  userText?: string,
): AIAssistantParsePayload =>
  applyAIAssistantCandidateDateResolution(
    applyAIAssistantTaskPlanDateResolution(payload, getEffectiveTodayDate(context), {
      ...(userText ? { userText } : {}),
    }),
    getEffectiveTodayDate(context),
  );

// 2026-11-10 G3 立项①②收敛兜底：周期短语/数量/中文数字金额即使有提示词条目，
// 模型填写收敛率仍不稳定（真实链路三轮回归实证 E13/E14/E17/E18 未收敛）。
// 按「本地词表优于模型自觉」同款哲学，从原文确定性提取并就近标题锚定挂载到
// 缺失字段；模型已填的字段一律不覆盖。
const applyDeterministicCapturePhraseFallback = (
  payload: AIAssistantParsePayload,
  userText: string | undefined,
  context: AIAssistantParseInput['context'],
): AIAssistantParsePayload => {
  const normalizedUserText = userText?.trim();
  if (!normalizedUserText) {
    return payload;
  }
  if (!payload.tasks.some((task) => !task.recurring || !task.dateRange)
    && !payload.dietCandidates.some((diet) => !diet.quantityText)
    && !payload.dietCandidates.some((diet) => diet.cost === undefined)) {
    return payload;
  }

  const fallback = applyCapturePhraseFallback(
    payload.tasks,
    payload.dietCandidates,
    normalizedUserText,
    // 区间短语需要「今天」当锚点才能换算起止日期（周期 / 数量 / 金额不需要）。
    { anchorDate: getEffectiveTodayDate(context) },
  );
  if (fallback.tasks === payload.tasks && fallback.dietCandidates === payload.dietCandidates) {
    return payload;
  }

  return {
    ...payload,
    tasks: [...fallback.tasks],
    dietCandidates: [...fallback.dietCandidates],
  };
};

// 空日记草稿噪音守卫（2.1.34 观察处理③）：任务/健康类输入偶发附带空
// dailySummaryDraft（showInLibrary:false 形态，落在 2.1.11 visibility-only 语义
// 上，规范化层不能一刀切置空）。确定性窄判定——空文本 + 显式 false 且输入无
// 日记/可见性意图词才置空；语义拥有者在 capturePhraseLexicon
// （stripSpuriousEmptyJournalDraft），此处只做接线与空文本早退。
const applyDeterministicEmptyJournalDraftGuard = (
  payload: AIAssistantParsePayload,
  userText?: string,
): AIAssistantParsePayload => {
  const normalizedUserText = userText?.trim();
  if (!normalizedUserText) {
    return payload;
  }
  return stripSpuriousEmptyJournalDraft(payload, normalizedUserText);
};

const buildNormalizationWarnings = (
  issues: AIAssistantParseNormalizationIssue[],
): string[] => {
  const droppedCount = issues.filter((issue) => (
    issue.code === 'dropped-empty-candidate'
    || issue.code === 'dropped-invalid-candidate'
    || issue.code === 'missing-required-field'
    || issue.code === 'invalid-type'
    || issue.code === 'invalid-enum'
    || issue.code === 'invalid-date'
    || issue.code === 'invalid-time'
    || issue.code === 'invalid-number'
  )).length;
  const normalizedCount = issues.filter((issue) => issue.code === 'normalized-field').length;

  return [
    droppedCount > 0 ? `已忽略 ${droppedCount} 条不完整或无效的 AI 候选。` : '',
    normalizedCount > 0 ? `已自动修正 ${normalizedCount} 个候选字段格式。` : '',
  ].filter(Boolean).slice(0, 5);
};

const mapStatusCodeToErrorCode = (
  statusCode: number,
  message: string,
): AIAssistantParseErrorCode => {
  if (statusCode === 200) {
    return message.toLowerCase().includes('invalid json')
      ? 'invalid-json'
      : 'invalid-schema';
  }
  if (statusCode === 400) {
    return 'bad-request';
  }
  if (statusCode === 401) {
    return 'unauthorized';
  }
  if (statusCode === 403) {
    return 'forbidden';
  }
  if (statusCode === 404) {
    return 'not-found';
  }
  if (statusCode === 429) {
    return 'rate-limit';
  }
  if (statusCode >= 500) {
    return 'server-error';
  }

  return 'unknown';
};

const buildFailureResult = (
  input: AIAssistantParseInput,
  parsedAt: string,
  latencyMs: number,
  error: AIAssistantParseError,
  overrides: Partial<AIAssistantParseResult> = {},
  /** provider 层挂在错误对象上的已累积思考（结构解析失败时保留），缺省不透传。 */
  reasoning?: string,
): AIAssistantParseResult => {
  const preset = getAIProviderPreset(input.providerPreset);

  return {
    ok: false,
    providerPreset: input.providerPreset,
    providerKind: preset?.kind ?? 'openai-compatible',
    normalizedBaseUrl: normalizeBaseUrl(input.baseUrl),
    normalizedModel: normalizeOptionalString(input.model),
    surface: overrides.surface ?? 'responses',
    readiness: overrides.readiness ?? 'red',
    parsedAt,
    latencyMs,
    message: overrides.message ?? '解析失败',
    ...(reasoning?.trim() ? { reasoning: reasoning.trim() } : {}),
    warnings: overrides.warnings ?? [],
    parsed: overrides.parsed ?? createEmptyAIAssistantParsePayload(),
    error,
  };
};

const buildPreflightError = (
  input: AIAssistantParseInput,
  parsedAt: string,
  code: AIAssistantParseErrorCode,
  message: string,
): AIAssistantParseResult =>
  buildFailureResult(input, parsedAt, 0, {
    code,
    retryable: false,
    message,
  });

const normalizeProviderRawResult = (rawResult: unknown): Record<string, unknown> => {
  if (isPlainObject(rawResult)) {
    return rawResult;
  }

  if (typeof rawResult === 'string') {
    try {
      const parsed = JSON.parse(rawResult);
      if (isPlainObject(parsed)) {
        return parsed;
      }
      throw new Error('invalid-schema');
    } catch {
      throw new Error('invalid-json');
    }
  }

  throw new Error('invalid-schema');
};

const isInvalidJsonError = (error: unknown): boolean => (
  error instanceof Error
  && (
    error.message === 'invalid-json'
    || error.message.includes('invalid JSON')
    || error.message.includes('invalid JSON content')
  )
);

// 结构化解析失败：HTTP 200 但内容不是合法 JSON 对象（含空结构响应）。超时/限流/服务端错误不算。
const isStructureParseError = (error: unknown): boolean => (
  error instanceof ProviderValidationHttpError && error.statusCode === 200
);

/** 读取 provider 层挂在错误对象上的已累积思考（见 structuredOutput 的 attachReasoningToError），无则空串。 */
const readErrorReasoning = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) {
    return '';
  }
  const reasoning = (error as { reasoning?: unknown }).reasoning;
  return typeof reasoning === 'string' ? reasoning.trim() : '';
};

const normalizeThrownError = (
  error: unknown,
  input: AIAssistantParseInput,
  parsedAt: string,
  latencyMs: number,
  /** 结构解析失败时从错误对象读到的已累积思考，透传进失败结果（缺省不透传）。 */
  reasoning?: string,
  signal?: AbortSignal,
): AIAssistantParseResult => {
  if (isAIRunCancelledError(error, signal)) {
    return buildFailureResult(
      input,
      parsedAt,
      latencyMs,
      {
        code: 'cancelled',
        retryable: false,
        message: AI_RUN_CANCELLED_MESSAGE,
      },
      {
        message: AI_RUN_CANCELLED_MESSAGE,
      },
      reasoning,
    );
  }

  if (error instanceof ProviderValidationHttpError) {
    const code = mapStatusCodeToErrorCode(error.statusCode, error.message);
    return buildFailureResult(
      input,
      parsedAt,
      latencyMs,
      {
        code,
        statusCode: error.statusCode,
        retryable: code === 'rate-limit' || code === 'server-error',
        message: error.message,
      },
      {
        surface: error.surface,
      },
      reasoning,
    );
  }

  if (error instanceof Error && error.message === 'timeout') {
    return buildFailureResult(input, parsedAt, latencyMs, {
      code: 'timeout',
      retryable: true,
      message: '解析超时',
    }, {}, reasoning);
  }

  if (
    error instanceof Error
    && (error.name === 'TimeoutError' || error.name === 'AbortError')
  ) {
    return buildFailureResult(input, parsedAt, latencyMs, {
      code: 'timeout',
      retryable: true,
      message: '解析超时',
    }, {}, reasoning);
  }

  if (error instanceof Error && error.message === 'invalid-json') {
    return buildFailureResult(input, parsedAt, latencyMs, {
      code: 'invalid-json',
      retryable: false,
      message: 'AI 返回的结构化结果无法解析',
    }, {}, reasoning);
  }

  if (error instanceof Error && error.message === 'invalid-schema') {
    return buildFailureResult(input, parsedAt, latencyMs, {
      code: 'invalid-schema',
      retryable: false,
      message: 'AI 返回了不符合项目结构的结果',
    }, {}, reasoning);
  }

  return buildFailureResult(input, parsedAt, latencyMs, {
    code: 'network',
    retryable: true,
    message:
      error instanceof Error && error.message.trim()
        ? error.message
        : '解析请求失败',
  }, {}, reasoning);
};

export const parseAIInput = async (
  input: AIAssistantParseInput,
  deps: {
    apiKey?: string | null;
    now?: () => string;
    registry?: AIProviderRegistry;
    /** 流式 runId：存在时 provider 增量与重试状态经 streamBridge 推送（尽力语义）。 */
    runId?: string | null;
  } = {},
): Promise<AIAssistantParseResult> => {
  const parsedAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const normalizedModel = normalizeOptionalString(input.model);
  // 流式是为增量上屏服务的：没有 runId 就没有订阅者，强制走整段路径省掉 SSE 分帧开销。
  const enableStreaming = normalizeBoolean(input.enableStreaming) && Boolean(deps.runId);
  const normalizedInput = normalizeOptionalString(input.input);
  const preset = getAIProviderPreset(input.providerPreset);

  if (!preset) {
    return buildFailureResult(input, parsedAt, 0, {
      code: 'unknown',
      retryable: false,
      message: 'Unsupported AI provider preset',
    });
  }

  if (!apiKey) {
    return buildPreflightError(input, parsedAt, 'missing-api-key', '请先保存 API Key');
  }

  if (!normalizedBaseUrl) {
    return buildPreflightError(input, parsedAt, 'missing-base-url', '请先填写 Base URL');
  }

  let validatedBaseUrl = normalizedBaseUrl;
  try {
    validatedBaseUrl = validateAiProviderBaseUrl(normalizedBaseUrl);
  } catch (err) {
    return buildPreflightError(
      input,
      parsedAt,
      'missing-base-url',
      err instanceof Error ? err.message : 'Base URL 格式无效',
    );
  }

  if (!normalizedModel) {
    return buildPreflightError(input, parsedAt, 'missing-model', '请先填写模型名称');
  }

  if (!normalizedInput) {
    return buildPreflightError(input, parsedAt, 'missing-input', '请输入你想让 AI 整理的内容');
  }

  const registry = deps.registry ?? createProviderRegistry();
  const startedAt = Date.now();
  const timeoutMs = getParseTimeoutMs(input.providerPreset);
  const parseRequestBase = {
    providerPreset: input.providerPreset,
    baseUrl: normalizedBaseUrl,
    model: normalizedModel,
    apiKey,
    timeoutMs,
    reasoningEffort: input.reasoningEffort,
    systemPrompt: buildAIAssistantSystemPrompt(),
    // P4-S3：上一轮未确认候选随载荷透传（IPC 对象零改动），渲染「未确认候选」块。
    userPrompt: buildAIAssistantUserPrompt(normalizedInput, input.context, input.chatHistory, input.recentCandidates),
    schemaName: AI_ASSISTANT_PARSE_SCHEMA_NAME,
    schema: AI_ASSISTANT_PARSE_JSON_SCHEMA as unknown as Record<string, unknown>,
  };

  // DeepSeek-V4-Flash 等模型偶发不守 JSON 结构。流式→非流式重发之外，
  // 非流式的结构化解析失败再带纠偏说明补发一次；超时/限流/服务端错误不重试。
  const PARSE_STRUCTURE_RETRY_NOTE = [
    '注意：上一次输出没有符合要求的 JSON 结构。请重新生成，严格只输出一个 JSON 对象，'
    + '字段为 clarifications、clarificationQuestions、tasks、taskUpdates、projectProgressCandidates、'
    + 'dailySummaryDraft、weeklyReviewDraft、sleepCandidate、focusCandidates、dietCandidates、'
    + 'habitRecordCandidates、habitCandidates、waterCandidate、memoryDrafts、unclassifiedText；'
    + '不要输出 JSON 以外的任何内容。',
  ].join('');

  const notifyParseStatus = (message: string) => {
    if (deps.runId) {
      sendAIStreamDelta(deps.runId, { kind: 'status', payload: message });
    }
  };

  // 重试换新请求前先发 reset 清空渲染端已累积的正文/思考，避免新旧尝试的增量重复串接。
  const notifyRetryAttempt = (message: string) => {
    if (deps.runId) {
      sendAIStreamDelta(deps.runId, { kind: 'reset', payload: '' });
      notifyParseStatus(message);
    }
  };

  return withRunCancellation(deps.runId, async (signal) => {
    const requestParse = (userPrompt: string, withStreaming: boolean) => {
      if (signal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      const parseRequest: ProviderParseRequestWithStream = {
        ...parseRequestBase,
        userPrompt,
        enableStreaming: withStreaming,
        ...(signal ? { signal } : {}),
        onDelta: buildOnDeltaFromRunId(deps.runId),
      };
      return registry.get(preset.kind).parseInput(parseRequest);
    };

    try {
      let providerResult;

      try {
        providerResult = await requestParse(parseRequestBase.userPrompt, enableStreaming);
      } catch (firstError) {
        if (isAIRunCancelledError(firstError, signal)) {
          throw new ProviderRunCancelledError();
        }
        if (enableStreaming && isInvalidJsonError(firstError)) {
          // capture 阶段反馈（流式#8）：重试链路每次尝试前发 reset + status，缓解长等待无反馈。
          notifyRetryAttempt('流式解析失败，正在改用整段重试…');
          try {
            providerResult = await requestParse(parseRequestBase.userPrompt, false);
          } catch (secondError) {
            if (isAIRunCancelledError(secondError, signal)) {
              throw new ProviderRunCancelledError();
            }
            if (!isStructureParseError(secondError)) {
              throw secondError;
            }
            notifyRetryAttempt('第 2 次结构纠偏重试中…');
            providerResult = await requestParse(
              `${parseRequestBase.userPrompt}\n\n${PARSE_STRUCTURE_RETRY_NOTE}`,
              false,
            );
          }
        } else if (isStructureParseError(firstError)) {
          notifyRetryAttempt('第 2 次结构纠偏重试中…');
          providerResult = await requestParse(
            `${parseRequestBase.userPrompt}\n\n${PARSE_STRUCTURE_RETRY_NOTE}`,
            false,
          );
        } else {
          throw firstError;
        }
      }

      if (signal?.aborted) {
        throw new ProviderRunCancelledError();
      }

      const explicitSectionsFromInput = parseExplicitSections(normalizedInput);
      const normalizationReport = normalizeAIAssistantParsePayloadWithReport(
        normalizeProviderRawResult(providerResult.rawResult),
        // 健康记录候选（习惯打卡等）缺省日期补 activeDate，与提示词语义一致
        {
          activeDate:
            normalizeOptionalString(input.context.activeDate)
            || normalizeOptionalString(input.context.currentDate),
        },
      );
      const normalizedPayload = applyDailySummaryMarkdownFormatting(
        backfillExplicitSectionPayload(
          applyDeterministicTaskDateResolution(
            applyDeterministicCapturePhraseFallback(
              applyDeterministicEmptyJournalDraftGuard(
                normalizationReport.payload,
                normalizedInput,
              ),
              normalizedInput,
              input.context,
            ),
            input.context,
            normalizedInput,
          ),
          normalizedInput,
          input.context,
          explicitSectionsFromInput,
        ),
        {
          preferredSections: buildDailySummarySectionsFromExplicitMap(explicitSectionsFromInput),
        },
      );
      const usedFallbackSurface = isProviderFallbackSurface(
        input.providerPreset,
        providerResult.surface,
      );
      const warnings = usedFallbackSurface
        ? [
            '当前 provider 使用兼容回退链路，结构化稳定性较弱。',
            ...buildNormalizationWarnings(normalizationReport.issues),
          ]
        : buildNormalizationWarnings(normalizationReport.issues);

      return {
        ok: true,
        providerPreset: input.providerPreset,
        providerKind: preset.kind,
        normalizedBaseUrl: validatedBaseUrl,
        normalizedModel,
        surface: providerResult.surface,
        readiness: usedFallbackSurface ? 'yellow' : preset.readiness,
        parsedAt,
        latencyMs: Date.now() - startedAt,
        message: providerResult.message,
        ...(providerResult.reasoning?.trim() ? { reasoning: providerResult.reasoning.trim() } : {}),
        warnings,
        parsed: normalizedPayload,
        error: null,
      };
    } catch (error) {
      const cancelled = isAIRunCancelledError(error, signal);
      const safeMsg = cancelled
        ? AI_RUN_CANCELLED_MESSAGE
        : formatSafeErrorSnippet(
          error instanceof Error && error.message ? error.message : '解析失败',
          [apiKey],
        );
      if (deps.runId) {
        sendAIStreamDelta(deps.runId, {
          kind: 'error',
          payload: safeMsg,
        });
      }
      const normalized = normalizeThrownError(
        error,
        {
          ...input,
          baseUrl: validatedBaseUrl,
          model: normalizedModel,
          input: normalizedInput,
        },
        parsedAt,
        Date.now() - startedAt,
        // 结构解析失败时保留 provider 已累积的思考（挂在错误对象上），供渲染端透出。
        readErrorReasoning(error) || undefined,
        signal,
      );
      if (!cancelled && normalized.error) {
        normalized.error.message = formatSafeErrorSnippet(normalized.error.message, [apiKey]);
        normalized.message = formatSafeErrorSnippet(normalized.message, [apiKey]);
      }
      return normalized;
    }
  });
};

export const setupAIInputParsing = (): void => {
  ipcMain.removeHandler('ai:parse-input');

  ipcMain.handle(
    'ai:parse-input',
    async (_event, input: AIAssistantParseInput, runId?: string) => {
      const apiKey = getAiSecretStore().readApiKey();
      return parseAIInput(input, { apiKey, runId });
    },
  );
};
