import { isValidCalendarDate } from '../../src/utils/logicalDate';
import {
  AI_REFLECTION_JSON_SCHEMA,
  AI_REFLECTION_SCHEMA_NAME,
  buildReflectionSystemPrompt,
  buildReflectionUserPrompt,
  createEmptyAIReflectionLetterResult,
  normalizeAIReflectionLetterResult,
} from '../../src/shared/ai/reflectionContract';
import { getAIProviderPreset } from '../../src/shared/ai/providerPresets';
import { resolveAgentModelToolProfile } from '../../src/shared/ai/agentModelCapabilities';
import { isExplicitAIReasoningEffort } from '../../src/shared/ai/modelRuntimeSettings';
import type {
  AIReflectionLetterError,
  AIReflectionLetterErrorCode,
  AIReflectionLetterInput,
  AIReflectionLetterResponse,
} from '../../src/types/ai';
import {
  createProviderRegistry,
  ProviderRunCancelledError,
  ProviderValidationHttpError,
  type AIProviderRegistry,
  type ProviderParseSuccess,
} from './providerRegistry';
import { formatSafeErrorSnippet, validateAiProviderBaseUrl } from './networkSafety';
import { toUserFriendlyErrorMessage } from '../../src/shared/ai/userFacingCopy';
import {
  AI_RUN_CANCELLED_MESSAGE,
  isAIRunCancelledError,
  withRunCancellation,
} from './runCancellation';
import type { ProviderParseRequestWithStream } from './providers/structuredOutput';
import {
  isModelInherentThinkingMode,
  resolveDefaultAgentStepMaxTokens,
} from './providers/openaiCompatible';
import { sendAIStreamDelta } from './streamBridge';
import { verifyReflectionLetterNumbers } from '../../src/services/weeklyReflectionPack';
import { polishAssistantReplyStyle } from './agent/replyStylePolish';
import { isReflectionGenerationInFlight, runWithReflectionLock } from './reflectionLock';

export { isReflectionGenerationInFlight, runWithReflectionLock };

// 标准形状的信件 JSON（4 条观察 + 证据）token 量明显大于折叠形状，
// DeepSeek-V4-Flash 偶发生成超 30s，超时预算与 coach 官方 chat 主面对齐到 45s。
const DEFAULT_REFLECTION_TIMEOUT_MS = 45_000;

const normalizeOptionalString = (value: unknown): string => {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim();
};

const normalizeBaseUrl = (value: unknown): string =>
  normalizeOptionalString(value).replace(/\/+$/, '');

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

const mapStatusCodeToErrorCode = (
  statusCode: number,
  message: string,
): AIReflectionLetterErrorCode => {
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
  input: AIReflectionLetterInput,
  generatedAt: string,
  latencyMs: number,
  error: AIReflectionLetterError,
  overrides: Partial<AIReflectionLetterResponse> = {},
  /** provider 层已捕获的思考（结构解析失败时保留），缺省不透传。 */
  reasoning?: string,
): AIReflectionLetterResponse => {
  const preset = getAIProviderPreset(input.providerPreset);

  return {
    ok: false,
    providerPreset: input.providerPreset,
    providerKind: preset?.kind ?? 'openai-compatible',
    normalizedBaseUrl: normalizeBaseUrl(input.baseUrl),
    normalizedModel: normalizeOptionalString(input.model),
    surface: overrides.surface ?? 'responses',
    readiness: overrides.readiness ?? 'red',
    generatedAt,
    latencyMs,
    message: overrides.message ?? (error.message.trim() || '反思信生成失败'),
    ...(reasoning?.trim() ? { reasoning: reasoning.trim() } : {}),
    warnings: overrides.warnings ?? [],
    letter: overrides.letter ?? createEmptyAIReflectionLetterResult(),
    error,
  };
};

const buildPreflightError = (
  input: AIReflectionLetterInput,
  generatedAt: string,
  code: AIReflectionLetterErrorCode,
  message: string,
): AIReflectionLetterResponse =>
  buildFailureResult(input, generatedAt, 0, {
    code,
    retryable: false,
    message,
  });

// 评测线#8 防复发：观察文本中的统计数字经 weekPack 回验不符时，
// 仅替换未通过核验的具体数字片段，保留日期与其余已核验/无关数字。
// 与 weeklyReflectionPack.ts 中的 REFLECTION_NUMBER_CLAIMS / 否定前缀过滤保持严格一致。
const CLAIM_LABEL_PATTERNS: Record<string, RegExp> = {
  '凌晨0点后入睡天数': /(凌晨[^。；，,！!\n前]{0,12}?入睡[^。；，,！!\n]{0,8}?)(\d+)(\s*天)|((?<!\d)0?[0-4][:：]\d{2}\s*(?:后|以后|之后|才)[^。；，,！!\n前]{0,6}?入睡[^。；，,！!\n]{0,8}?)(\d+)(\s*天)/g,
  '少于7小时天数': /(少于\s*7\s*小时[^。；，,！!\n]{0,8}?)(\d+)(\s*天)/g,
  '饮水达标天数': /((?<![未没不无非])达标[^。；，,！!\n]{0,8}?)(\d+)(\s*天)/g,
  '平均饮水量': /((?:平均|日均)[^。；，,！!\n]{0,10}?)(\d+)(\s*(?:ml|毫升))/g,
  '早餐记录天数': /(早餐[^。；，,！!\n]{0,10}?)(\d+)(\s*天)/g,
  '午餐记录天数': /(午餐[^。；，,！!\n]{0,10}?)(\d+)(\s*天)/g,
  '晚餐记录天数': /(晚餐[^。；，,！!\n]{0,10}?)(\d+)(\s*天)/g,
  '加餐次数': /(加餐[^。；，,！!\n]{0,8}?)(\d+)(\s*次)/g,
};

const REFLECTION_CLAIM_NEGATION_PREFIX = /(?:未|没(?:有)?|不|无|非|未曾|还没|并未|并没有|漏|缺)$/;
const REFLECTION_CLAIM_NEGATION_GAP = /(?:未|没(?:有)?|不|漏|缺|无|非|未曾|还没|并未|并没有|少记|少打|少喝|少吃|少睡)/;

const isNegatedReflectionClaim = (
  input: string,
  fullMatch: string,
  offset: number,
  capturedNum: string,
): boolean => {
  const prefix = input.slice(Math.max(0, offset - 4), offset);
  if (REFLECTION_CLAIM_NEGATION_PREFIX.test(prefix)) {
    return true;
  }
  const digitPos = capturedNum ? fullMatch.lastIndexOf(capturedNum) : fullMatch.length;
  const gapText = fullMatch.slice(0, Math.max(0, digitPos)).replace(/不少于|至少/g, '');
  return REFLECTION_CLAIM_NEGATION_GAP.test(gapText);
};

const replaceSpecificMismatchNumber = (
  text: string,
  label: string,
  actual: string,
): string => {
  const claimPattern = CLAIM_LABEL_PATTERNS[label];
  if (claimPattern) {
    let replaced = false;
    claimPattern.lastIndex = 0;
    const next = text.replace(claimPattern, (...args) => {
      const full = args[0] as string;
      const offset = args[args.length - 2] as number;
      const input = args[args.length - 1] as string;
      // 单个分支：prefix, num, unit；双分支（凌晨0点后入睡天数）：可能有两组 prefix, num, unit
      if (args[2] !== undefined && args[2] === actual) {
        if (isNegatedReflectionClaim(input, full, offset, args[2] as string)) {
          return full;
        }
        replaced = true;
        return `${args[1] as string}N${args[3] as string}`;
      }
      if (args[5] !== undefined && args[5] === actual) {
        if (isNegatedReflectionClaim(input, full, offset, args[5] as string)) {
          return full;
        }
        replaced = true;
        return `${args[4] as string}N${args[6] as string}`;
      }
      return full;
    });
    if (replaced) {
      return next;
    }
  }
  return text;
};

const demoteObservationToHintLevel = (
  text: string,
  mismatches: readonly string[],
): string => {
  let next = text;
  let replacedAny = false;
  for (const mismatch of mismatches) {
    const parsed = mismatch.match(/^(.+?)：信件写\s*(\d+(?:\.\d+)?)\s*，本周数据重算为/);
    if (!parsed) continue;
    const label = parsed[1]!.trim();
    const actual = parsed[2]!;
    const updated = replaceSpecificMismatchNumber(next, label, actual);
    if (updated !== next) {
      replacedAny = true;
      next = updated;
    }
  }
  return replacedAny ? next : `${next}（部分统计数字与本地记录不符，请以实际记录为准）`;
};

const verifyAndDemoteLetterObservations = (
  letter: ReturnType<typeof normalizeAIReflectionLetterResult>,
  weekPack: AIReflectionLetterInput['weekPack'],
): string[] => {
  const warnings: string[] = [];
  letter.observations = letter.observations.map((observation) => {
    const mismatches = verifyReflectionLetterNumbers(observation.text, weekPack);
    if (mismatches.length === 0) {
      return observation;
    }
    warnings.push(
      `观察「${observation.dimension}」的统计数字未通过本地数据核对（${mismatches.join('；')}），已降级为线索级表述`,
    );
    return {
      ...observation,
      text: demoteObservationToHintLevel(observation.text, mismatches),
      dataStatus: 'limited' as const,
    };
  });
  return warnings;
};

const polishReflectionLetter = (
  letter: ReturnType<typeof normalizeAIReflectionLetterResult>,
): void => {
  letter.observations = letter.observations.map((observation) => ({
    ...observation,
    text: polishAssistantReplyStyle(observation.text),
  }));
  letter.suggestedAction = {
    title: polishAssistantReplyStyle(letter.suggestedAction.title),
    ...(typeof letter.suggestedAction.note === 'string'
      ? { note: polishAssistantReplyStyle(letter.suggestedAction.note) }
      : {}),
  };
  letter.lastWeekReviewComment = polishAssistantReplyStyle(letter.lastWeekReviewComment);
  letter.encouragement = polishAssistantReplyStyle(letter.encouragement);
};

const normalizeProviderRawResult = (rawResult: unknown): Record<string, unknown> => {
  if (isPlainObject(rawResult)) {
    return rawResult;
  }

  if (typeof rawResult === 'string') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawResult);
    } catch {
      throw new Error('invalid-json');
    }
    if (isPlainObject(parsed)) {
      return parsed;
    }
    throw new Error('invalid-schema');
  }

  throw new Error('invalid-schema');
};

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
  input: AIReflectionLetterInput,
  generatedAt: string,
  latencyMs: number,
  /** 结构解析失败时从错误对象读到的已累积思考，透传进失败结果（缺省不透传）。 */
  reasoning?: string,
  signal?: AbortSignal,
  apiKey?: string | null,
): AIReflectionLetterResponse => {
  if (isAIRunCancelledError(error, signal)) {
    return buildFailureResult(
      input,
      generatedAt,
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
    const safeHttpMessage = formatSafeErrorSnippet(error.message, [apiKey]);
    return buildFailureResult(
      input,
      generatedAt,
      latencyMs,
      {
        code,
        statusCode: error.statusCode,
        retryable: code === 'rate-limit' || code === 'server-error',
        message: safeHttpMessage,
      },
      {
        surface: error.surface,
      },
      reasoning,
    );
  }

  if (
    error instanceof Error
    && (error.message === 'timeout' || error.name === 'TimeoutError' || error.name === 'AbortError')
  ) {
    return buildFailureResult(input, generatedAt, latencyMs, {
      code: 'timeout',
      retryable: true,
      message: '反思信生成超时',
    }, {}, reasoning);
  }

  if (error instanceof Error && error.message === 'invalid-json') {
    return buildFailureResult(input, generatedAt, latencyMs, {
      code: 'invalid-json',
      retryable: false,
      message: 'AI 返回的反思信无法解析',
    }, {}, reasoning);
  }

  if (error instanceof Error && error.message === 'invalid-schema') {
    return buildFailureResult(input, generatedAt, latencyMs, {
      code: 'invalid-schema',
      retryable: false,
      message: 'AI 返回了不符合反思信结构的结果',
    }, {}, reasoning);
  }

  // LM-036: 异常与流式错误统一做 API Key 脱敏并转为用户可读提示，屏蔽原始凭据与内部堆栈。
  const safeSnippet = error instanceof Error && error.message.trim()
    ? formatSafeErrorSnippet(error.message, [apiKey])
    : '';
  const friendlyMessage = formatSafeErrorSnippet(
    toUserFriendlyErrorMessage(safeSnippet, '反思信请求失败'),
    [apiKey],
  ) || '反思信请求失败';

  return buildFailureResult(input, generatedAt, latencyMs, {
    code: 'network',
    retryable: true,
    message: friendlyMessage,
  }, {}, reasoning);
};

export const generateReflectionLetterWithAI = async (
  input: AIReflectionLetterInput,
  deps: {
    apiKey?: string | null;
    now?: () => string;
    registry?: AIProviderRegistry;
    /** 流式 runId：存在时 provider 增量经 streamBridge 推送（尽力语义，不影响整段返回）。 */
    runId?: string | null;
    /** 外部取消信号（如对话被中止时立刻中断请求并释放 reflectionLock）。 */
    signal?: AbortSignal;
  } = {},
): Promise<AIReflectionLetterResponse> => {
  const generatedAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const normalizedModel = normalizeOptionalString(input.model);
  const preset = getAIProviderPreset(input.providerPreset);

  if (!preset) {
    return buildFailureResult(input, generatedAt, 0, {
      code: 'unknown',
      retryable: false,
      message: 'Unsupported AI provider preset',
    });
  }

  if (!apiKey) {
    return buildPreflightError(input, generatedAt, 'missing-api-key', '请先保存 API Key');
  }

  if (!normalizedBaseUrl) {
    return buildPreflightError(input, generatedAt, 'missing-base-url', '请先填写 Base URL');
  }

  let validatedBaseUrl: string;
  try {
    validatedBaseUrl = validateAiProviderBaseUrl(normalizedBaseUrl);
  } catch (err) {
    return buildPreflightError(
      input,
      generatedAt,
      'missing-base-url',
      err instanceof Error ? err.message : 'Base URL 格式无效',
    );
  }

  if (!normalizedModel) {
    return buildPreflightError(input, generatedAt, 'missing-model', '请先填写模型名称');
  }

  if (
    !input.weekPack
    || !isValidCalendarDate(input.weekPack.weekStart)
    || !isValidCalendarDate(input.weekPack.weekEnd)
    || input.weekPack.weekStart > input.weekPack.weekEnd
  ) {
    return buildPreflightError(input, generatedAt, 'missing-input', '缺少有效的本周数据日期范围');
  }

  const registry = deps.registry ?? createProviderRegistry();
  const startedAt = Date.now();
  const normalizedRunId = typeof deps.runId === 'string' ? deps.runId.trim() : '';
  const shouldStream = input.enableStreaming === true && Boolean(normalizedRunId);

  const locked = await runWithReflectionLock<AIReflectionLetterResponse>(() =>
    withRunCancellation(normalizedRunId || undefined, async (runSignal) => {
      const externalSignal = deps.signal;
      let combinedController: AbortController | undefined;
      let detachAbortListeners: (() => void) | undefined;
      let signal: AbortSignal | undefined = runSignal;
      if (externalSignal && runSignal) {
        combinedController = new AbortController();
        const onRunAbort = () => combinedController?.abort(runSignal.reason);
        const onExternalAbort = () => combinedController?.abort(externalSignal.reason);
        if (runSignal.aborted) {
          onRunAbort();
        } else if (externalSignal.aborted) {
          onExternalAbort();
        } else {
          runSignal.addEventListener('abort', onRunAbort, { once: true });
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
        detachAbortListeners = () => {
          runSignal.removeEventListener('abort', onRunAbort);
          externalSignal.removeEventListener('abort', onExternalAbort);
        };
        signal = combinedController.signal;
      } else if (externalSignal) {
        signal = externalSignal;
      }
      // providerResult 提升到 try 外：归一化失败等 catch 路径也能取到已捕获的思考。
      let providerResult: ProviderParseSuccess | null = null;
      try {
        if (signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        const modelProfile = resolveAgentModelToolProfile(
          input.providerPreset,
          normalizedModel,
          validatedBaseUrl,
        );
        const isThinkingActive =
          isExplicitAIReasoningEffort(input.reasoningEffort)
          || isModelInherentThinkingMode(input.providerPreset, normalizedModel, modelProfile);
        const reflectionMaxTokens = resolveDefaultAgentStepMaxTokens(
          input.providerPreset,
          normalizedModel,
          isThinkingActive,
        );
        const reflectionRequest: ProviderParseRequestWithStream & {
          totalDeadlineTimeoutMs?: number;
        } = {
          providerPreset: input.providerPreset,
          baseUrl: validatedBaseUrl,
          model: normalizedModel,
          apiKey,
          timeoutMs: DEFAULT_REFLECTION_TIMEOUT_MS,
          totalDeadlineTimeoutMs: DEFAULT_REFLECTION_TIMEOUT_MS,
          // 流式是为增量上屏服务的：未开启流式或没有 runId 时强制走整段路径。
          enableStreaming: shouldStream,
          reasoningEffort: input.reasoningEffort,
          ...(signal ? { signal } : {}),
          systemPrompt: buildReflectionSystemPrompt(),
          userPrompt: buildReflectionUserPrompt(
            input.currentDate,
            input.timezone,
            input.weekPack,
            input.userRequest,
          ),
          schemaName: AI_REFLECTION_SCHEMA_NAME,
          schema: AI_REFLECTION_JSON_SCHEMA as unknown as Record<string, unknown>,
          maxTokens: reflectionMaxTokens,
          onDelta: shouldStream ? buildOnDeltaFromRunId(deps.runId) : undefined,
        };
        providerResult = await registry.get(preset.kind).parseInput(reflectionRequest);
        if (signal?.aborted) {
          throw new ProviderRunCancelledError();
        }

        const normalizedLetter = normalizeAIReflectionLetterResult(
          normalizeProviderRawResult(providerResult.rawResult),
          input.weekPack.coverage,
        );
        const reflectionWarnings = verifyAndDemoteLetterObservations(
          normalizedLetter,
          input.weekPack,
        );
        polishReflectionLetter(normalizedLetter);

        if (normalizedLetter.observations.length === 0
          || !normalizedLetter.suggestedAction.title) {
          if (shouldStream && deps.runId) {
            sendAIStreamDelta(deps.runId, { kind: 'error', payload: 'AI 返回的反思信缺少观察或建议行动' });
          }
          return buildFailureResult(input, generatedAt, Date.now() - startedAt, {
            code: 'invalid-schema',
            retryable: false,
            message: 'AI 返回的反思信缺少观察或建议行动',
          }, {
            surface: providerResult.surface,
            readiness: 'yellow',
            letter: normalizedLetter,
          }, providerResult.reasoning);
        }

        if (shouldStream && deps.runId) {
          sendAIStreamDelta(deps.runId, { kind: 'done', payload: '' });
        }

        return {
          ok: true,
          providerPreset: input.providerPreset,
          providerKind: preset.kind,
          normalizedBaseUrl: validatedBaseUrl,
          normalizedModel,
          surface: providerResult.surface,
          readiness: preset.readiness,
          generatedAt,
          latencyMs: Date.now() - startedAt,
          message: providerResult.message,
          ...(providerResult.reasoning?.trim() ? { reasoning: providerResult.reasoning.trim() } : {}),
          warnings: reflectionWarnings,
          letter: normalizedLetter,
          error: null,
        };
      } catch (error) {
        const failureResult = normalizeThrownError(
          error,
          {
            ...input,
            baseUrl: normalizedBaseUrl,
            model: normalizedModel,
          },
          generatedAt,
          Date.now() - startedAt,
          // providerResult 在手（如归一化失败）优先用它的思考；否则读错误对象上挂的思考。
          providerResult?.reasoning?.trim() || readErrorReasoning(error) || undefined,
          signal,
          apiKey,
        );
        if (shouldStream && deps.runId) {
          const streamErrorPayload = failureResult.ok
            ? '反思信生成失败'
            : (failureResult.error?.message || failureResult.message || '反思信生成失败');
          sendAIStreamDelta(deps.runId, {
            kind: 'error',
            payload: formatSafeErrorSnippet(streamErrorPayload, [apiKey]) || '反思信生成失败',
          });
        }
        return failureResult;
      } finally {
        detachAbortListeners?.();
      }
    }),
  );

  if ('busy' in locked) {
    const busyMessage = '正在生成回顾信，请稍候再试。';
    if (shouldStream && deps.runId) {
      sendAIStreamDelta(deps.runId, { kind: 'error', payload: busyMessage });
    }
    return buildFailureResult(input, generatedAt, 0, {
      code: 'busy' as AIReflectionLetterErrorCode,
      retryable: true,
      message: busyMessage,
    });
  }
  return locked;
};
