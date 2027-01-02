import type {
  AIModelOption,
  AIValidationSurface,
} from '../../../src/shared/ai/providerTypes';
import type { AgentStepStreamCallbacks } from '../agentToolTypes';
import {
  fetchWithPinnedDns,
  formatSafeErrorSnippet,
  isRedirectStatus,
  readBoundedText,
  resolveAndAssertSafeUrl,
  resolveProxyConfigForUrl,
  validateAiProviderBaseUrl,
  type HostLookupFn,
  type ResolvedHostAddress,
} from '../networkSafety';
import {
  ProviderRunCancelledError,
  ProviderValidationHttpError,
} from '../providerRegistry';
import { createXmlToolTagStreamFilter } from '../xmlReactFallback';
import {
  ChatCompletionsSseAccumulator,
  ProviderStreamTruncatedError,
  ResponsesSseAccumulator,
  parseChatCompletionsAgentStep,
  parseResponsesAgentStep,
  type AgentStepParsedResult,
  type PlainTextWithReasoning,
  type ProviderStreamDeltaCallbacks,
  type SseDeltaFeeder,
  type StructuredBodyWithReasoning,
} from './structuredOutput';

export { ProviderStreamTruncatedError } from './structuredOutput';

export const MAX_PROVIDER_RESPONSE_BYTES = 16 * 1024 * 1024;
export const MAX_PROVIDER_ERROR_BYTES = 64 * 1024;

export const STREAM_FIRST_BYTE_TIMEOUT_MS = 40_000;
export const STREAM_CHUNK_INTERVAL_TIMEOUT_MS = 45_000;
export const STREAM_TOTAL_DEADLINE_TIMEOUT_MS = 120_000;

export const DEFAULT_REDIRECT_BLOCK_MESSAGE =
  'AI 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。';

export const INVALID_API_KEY_CHARS_MESSAGE =
  '当前保存的 API Key 包含非英文/非法字符，请在设置中重新填写。';

const SURFACE_FALLBACK_STATUS_CODES = new Set([400, 403, 404, 405, 422, 500, 501, 502, 503]);
const NON_FALLBACKABLE_VALIDATION_ERRORS = new WeakSet<ProviderValidationHttpError>();

const createNonFallbackableValidationError = (
  statusCode: number,
  message: string,
  surface: AIValidationSurface,
): ProviderValidationHttpError => {
  const err = new ProviderValidationHttpError(statusCode, message, surface);
  NON_FALLBACKABLE_VALIDATION_ERRORS.add(err);
  return err;
};
const RETRYABLE_HTTP_STATUS_CODES = new Set([429, 502, 503, 504]);
export const MAX_TRANSIENT_HTTP_RETRIES = 2;
export const MAX_RETRY_AFTER_MS = 5_000;

export const parseRetryAfterMs = (
  headerValue: string | null | undefined,
  maxMs = MAX_RETRY_AFTER_MS,
): number | null => {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(maxMs, Math.round(seconds * 1000));
    }
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.min(maxMs, Math.max(0, parsedDate - Date.now()));
  }
  return null;
};

const computeHttpRetryDelayMs = (
  response: Response,
  attempt: number,
): number => {
  const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'));
  if (retryAfterMs !== null) {
    return retryAfterMs;
  }
  return Math.min(2_000, TRANSIENT_NETWORK_RETRY_BACKOFF_MS * (2 ** attempt));
};

export const isByteStringHeaderError = (error: unknown, depth = 0): boolean => {
  if (!error || depth > 4) {
    return false;
  }
  if (typeof error === 'object') {
    const record = error as { message?: unknown; cause?: unknown };
    if (typeof record.message === 'string' && /ByteString|ERR_INVALID_CHAR|Invalid character in header/i.test(record.message)) {
      return true;
    }
    if (record.cause !== undefined && record.cause !== error) {
      return isByteStringHeaderError(record.cause, depth + 1);
    }
  }
  return false;
};

/**
 * 仅在 URL 的 pathname 尾部拼接 API 路径，保留原始查询参数（如 Azure `?api-version=`）并清空 `#hash`。
 */
export const joinEndpointPath = (baseUrl: string, suffix: string): string => {
  const parsed = new URL(baseUrl);
  const cleanBasePath = parsed.pathname.replace(/\/+$/, '');
  const cleanSuffix = suffix.startsWith('/') ? suffix : `/${suffix}`;
  parsed.pathname = `${cleanBasePath}${cleanSuffix}`;
  parsed.hash = '';
  return parsed.toString();
};

const sanitizeProviderHttpError = (
  error: ProviderValidationHttpError,
  apiKey?: string | null,
): ProviderValidationHttpError => {
  const sanitized = new ProviderValidationHttpError(
    error.statusCode,
    formatSafeErrorSnippet(error.message, [apiKey]),
    error.surface,
  );
  const reasoning = (error as { reasoning?: unknown }).reasoning;
  if (typeof reasoning === 'string' && reasoning.trim()) {
    (sanitized as { reasoning?: string }).reasoning = reasoning;
  }
  return sanitized;
};

/**
 * 读取并解析 provider HTTP 错误响应，强制对 apiKey 与敏感凭据做脱敏截断。
 * 传入 `options.signal` / `options.externalSignal` 时，在错误体读取阶段同样受超时与取消信号约束，
 * 避免服务端返回非 2xx 响应头后挂起响应体导致请求永久卡死。
 */
export const parseErrorMessage = async (
  response: Response,
  apiKey: string | null | undefined,
  options?: ReadBoundedJsonBodyOptions,
): Promise<string> => {
  try {
    const raw = await readBoundedTextWithAbort(response, MAX_PROVIDER_ERROR_BYTES, options);
    try {
      const data = JSON.parse(raw) as {
        error?: { message?: string };
        message?: string;
      };
      const candidate = data.error?.message?.trim()
        || data.message?.trim()
        || raw.trim()
        || response.statusText
        || 'Unknown provider error';
      return formatSafeErrorSnippet(candidate, [apiKey]);
    } catch {
      return formatSafeErrorSnippet(raw || response.statusText || 'Unknown provider error', [apiKey]);
    }
  } catch (error) {
    if (error instanceof ProviderRunCancelledError || options?.externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    if (
      options?.signal?.aborted
      || (error instanceof Error && (error.message === 'timeout' || error.name === 'TimeoutError' || error.name === 'AbortError'))
    ) {
      throw new Error('timeout');
    }
    return formatSafeErrorSnippet(response.statusText || 'Unknown provider error', [apiKey]);
  }
};

export const normalizeModelOptions = (value: unknown): AIModelOption[] => {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { data?: unknown }).data)) {
    throw new Error('bad-response');
  }

  const rawData = (value as { data: unknown[] }).data;
  const seen = new Set<string>();
  const models: AIModelOption[] = [];

  for (const item of rawData) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const id = typeof (item as { id?: unknown }).id === 'string'
      ? (item as { id: string }).id.trim()
      : '';

    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    models.push({
      id,
      label: id,
    });
  }

  if (rawData.length > 0 && models.length === 0) {
    throw new Error('bad-response');
  }

  return models;
};

export const createAbortSignal = (timeoutMs: number): AbortSignal | undefined => {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }

  return undefined;
};

export interface LinkedAbortSignal {
  signal: AbortSignal | undefined;
  dispose: () => void;
}

export const throwIfRunCancelled = (externalSignal?: AbortSignal): void => {
  if (externalSignal?.aborted) {
    throw new ProviderRunCancelledError();
  }
};

/** 合并内部超时信号与外部取消信号，并在 finally 中显式解绑监听避免泄漏。 */
export const createLinkedAbortSignal = (
  timeoutSignal: AbortSignal | undefined,
  externalSignal: AbortSignal | undefined,
): LinkedAbortSignal => {
  if (!externalSignal) {
    return { signal: timeoutSignal, dispose: () => {} };
  }
  if (!timeoutSignal) {
    return { signal: externalSignal, dispose: () => {} };
  }

  const controller = new AbortController();
  const abortFromTimeout = () => {
    if (!controller.signal.aborted) {
      controller.abort(timeoutSignal.reason ?? new Error('timeout'));
    }
  };
  const abortFromExternal = () => {
    if (!controller.signal.aborted) {
      controller.abort(externalSignal.reason ?? new ProviderRunCancelledError());
    }
  };

  if (externalSignal.aborted) {
    abortFromExternal();
    return { signal: controller.signal, dispose: () => {} };
  }
  if (timeoutSignal.aborted) {
    abortFromTimeout();
    return { signal: controller.signal, dispose: () => {} };
  }

  timeoutSignal.addEventListener('abort', abortFromTimeout, { once: true });
  externalSignal.addEventListener('abort', abortFromExternal, { once: true });

  return {
    signal: controller.signal,
    dispose: () => {
      timeoutSignal.removeEventListener('abort', abortFromTimeout);
      externalSignal.removeEventListener('abort', abortFromExternal);
    },
  };
};

/* ---------- 流式超时拆分：首字节超时 + chunk 间隔超时 + 总兜底期限 ---------- */

export interface StreamTimeoutOptions {
  firstByteTimeoutMs?: number;
  chunkIntervalTimeoutMs?: number;
  /** 流式整次请求总兜底期限；缺省时至少容纳首字节/分块间隔超时，且默认不低于 120s 或调用方剩余轮次预算。 */
  totalDeadlineTimeoutMs?: number;
  setTimeoutImpl?: typeof setTimeout;
  clearTimeoutImpl?: typeof clearTimeout;
}

/**
 * 计算流式请求的总兜底超时期限，避免 30s 级别的非流式单步超时遮蔽
 * 40s 首字节超时与 45s 分块间隔超时，同时保留防无限慢滴流的总期限约束。
 */
export const resolveStreamingTotalDeadlineMs = (
  requestTimeoutMs: number,
  timeouts: StreamTimeoutOptions = {},
): number => {
  if (
    typeof timeouts.totalDeadlineTimeoutMs === 'number'
    && Number.isFinite(timeouts.totalDeadlineTimeoutMs)
    && timeouts.totalDeadlineTimeoutMs > 0
  ) {
    return timeouts.totalDeadlineTimeoutMs;
  }

  const firstByteMs = timeouts.firstByteTimeoutMs ?? STREAM_FIRST_BYTE_TIMEOUT_MS;
  const chunkGapMs = timeouts.chunkIntervalTimeoutMs ?? STREAM_CHUNK_INTERVAL_TIMEOUT_MS;
  const hasCustomSplitTimeouts =
    timeouts.firstByteTimeoutMs !== undefined || timeouts.chunkIntervalTimeoutMs !== undefined;
  const minStreamingFloor = hasCustomSplitTimeouts
    ? firstByteMs + chunkGapMs
    : Math.max(STREAM_TOTAL_DEADLINE_TIMEOUT_MS, firstByteMs + chunkGapMs);
  const safeRequestTimeoutMs =
    typeof requestTimeoutMs === 'number' && Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0
      ? requestTimeoutMs
      : 0;
  return Math.max(safeRequestTimeoutMs, minStreamingFloor);
};

export interface StreamTimeoutController {
  signal: AbortSignal;
  /** 响应头到达：解除首字节超时，启动 chunk 间隔计时。 */
  onHeaders: () => void;
  /** 每收到一段 body：重置 chunk 间隔计时。 */
  onChunk: () => void;
  dispose: () => void;
}

const abortWithTimeout = (controller: AbortController, stage: string): void => {
  const reason = new Error(`stream timeout: ${stage}`);
  reason.name = 'TimeoutError';
  controller.abort(reason);
};

export const createStreamTimeoutController = (
  options: StreamTimeoutOptions = {},
): StreamTimeoutController => {
  const setTimeoutImpl = options.setTimeoutImpl ?? setTimeout;
  const clearTimeoutImpl = options.clearTimeoutImpl ?? clearTimeout;
  const firstByteTimeoutMs = options.firstByteTimeoutMs ?? STREAM_FIRST_BYTE_TIMEOUT_MS;
  const chunkIntervalTimeoutMs = options.chunkIntervalTimeoutMs ?? STREAM_CHUNK_INTERVAL_TIMEOUT_MS;
  const controller = new AbortController();
  let disposed = false;
  let chunkTimer: ReturnType<typeof setTimeout> | null = null;
  const firstByteTimer = setTimeoutImpl(
    () => abortWithTimeout(controller, 'first-byte'),
    firstByteTimeoutMs,
  );

  const resetChunkTimer = () => {
    if (disposed) {
      return;
    }
    if (chunkTimer !== null) {
      clearTimeoutImpl(chunkTimer);
    }
    chunkTimer = setTimeoutImpl(
      () => abortWithTimeout(controller, 'chunk-interval'),
      chunkIntervalTimeoutMs,
    );
  };

  return {
    signal: controller.signal,
    onHeaders: () => {
      if (disposed) {
        return;
      }
      clearTimeoutImpl(firstByteTimer);
      resetChunkTimer();
    },
    onChunk: resetChunkTimer,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      clearTimeoutImpl(firstByteTimer);
      if (chunkTimer !== null) {
        clearTimeoutImpl(chunkTimer);
        chunkTimer = null;
      }
    },
  };
};

/* ---------- HTTP 请求发送（含重定向拦截、瞬态网络单次重试、超时与外部取消归一化） ---------- */

export const TRANSIENT_NETWORK_RETRY_BACKOFF_MS = 350;

const TRANSIENT_NETWORK_ERROR_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'ECONNABORTED',
]);

const TRANSIENT_NETWORK_ERROR_PATTERN =
  /\b(?:ECONNRESET|ETIMEDOUT|EPIPE|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT|ECONNABORTED)\b|socket hang up|fetch failed|other side closed/i;

/**
 * 判断异常是否属于连接建立/首包前的瞬态底层网络或 Socket 中断错误，
 * 支持递归检查 Node/undici `TypeError('fetch failed', { cause })` 嵌套原因链。
 */
export const isTransientNetworkError = (error: unknown, depth = 0): boolean => {
  if (!error || depth > 4) {
    return false;
  }
  if (typeof error === 'string') {
    return TRANSIENT_NETWORK_ERROR_PATTERN.test(error);
  }
  if (typeof error === 'object') {
    const record = error as { code?: unknown; message?: unknown; cause?: unknown };
    if (
      typeof record.code === 'string'
      && TRANSIENT_NETWORK_ERROR_CODES.has(record.code.trim().toUpperCase())
    ) {
      return true;
    }
    if (typeof record.message === 'string' && TRANSIENT_NETWORK_ERROR_PATTERN.test(record.message)) {
      return true;
    }
    if (record.cause !== undefined && record.cause !== error) {
      return isTransientNetworkError(record.cause, depth + 1);
    }
  }
  return false;
};

const waitForRetryBackoff = (
  delayMs: number,
  timeoutSignal?: AbortSignal,
  externalSignal?: AbortSignal,
): Promise<void> => {
  throwIfRunCancelled(externalSignal);
  if (timeoutSignal?.aborted) {
    return Promise.reject(new Error('timeout'));
  }

  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      externalSignal?.removeEventListener('abort', onExternalAbort);
      timeoutSignal?.removeEventListener('abort', onTimeoutAbort);
    };
    const onExternalAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new ProviderRunCancelledError());
    };
    const onTimeoutAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('timeout'));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);

    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    timeoutSignal?.addEventListener('abort', onTimeoutAbort, { once: true });
  });
};

export interface TransportRequestOptions {
  lookupHost?: HostLookupFn;
  externalSignal?: AbortSignal;
  /** 可选由调用方托管生命周期的组合取消信号（用于让超时/取消覆盖响应体读取全过程）。 */
  signalOverride?: AbortSignal;
  /** 可选最大重试次数（默认 MAX_TRANSIENT_HTTP_RETRIES，覆盖 429/502/503/504 与瞬态网络错误）。 */
  maxRetries?: number;
}

const resolveDnsAndProxyForRequest = async (
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number,
  surface: AIValidationSurface,
  dnsSignal: AbortSignal | undefined,
  externalSignal: AbortSignal | undefined,
  options?: Pick<TransportRequestOptions, 'lookupHost'>,
): Promise<{
  pinnedAddresses: readonly ResolvedHostAddress[];
  usePinnedFetch: boolean;
  effectiveFetch: typeof fetch;
}> => {
  throwIfRunCancelled(externalSignal);
  const shouldCheckDns = Boolean(options?.lookupHost) || fetchImpl === globalThis.fetch;
  let pinnedAddresses: readonly ResolvedHostAddress[] = [];
  if (shouldCheckDns) {
    try {
      pinnedAddresses = await resolveAndAssertSafeUrl(url, {
        mode: 'ai-provider',
        lookupHost: options?.lookupHost,
        timeoutMs,
        signal: dnsSignal,
      });
    } catch (dnsError) {
      if (externalSignal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      if (dnsError instanceof Error && (dnsError.name === 'AbortError' || dnsError.name === 'TimeoutError')) {
        throw new Error('timeout');
      }
      throw createNonFallbackableValidationError(
        403,
        dnsError instanceof Error ? dnsError.message : 'AI 服务域名解析不安全，已拦截请求。',
        surface,
      );
    }
  }

  let effectiveFetch = fetchImpl;
  let usePinnedFetch = fetchImpl === globalThis.fetch && pinnedAddresses.length > 0;
  if (fetchImpl === globalThis.fetch) {
    const proxyConfig = await resolveProxyConfigForUrl(url, { signal: dnsSignal });
    if (proxyConfig.useProxy) {
      if (proxyConfig.netFetch) {
        usePinnedFetch = false;
        effectiveFetch = proxyConfig.netFetch;
      } else {
        // SEC-12: 缺少 netFetch 代理适配器时保持 DNS 固定路径，避免静默回退裸 globalThis.fetch 丢失防重绑定保护。
        usePinnedFetch = pinnedAddresses.length > 0;
      }
    }
  }

  return { pinnedAddresses, usePinnedFetch, effectiveFetch };
};

export const postJson = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  timeoutMs: number,
  surface: AIValidationSurface,
  signalOverride?: AbortSignal,
  externalSignal?: AbortSignal,
  redirectMessage = DEFAULT_REDIRECT_BLOCK_MESSAGE,
  options?: Pick<TransportRequestOptions, 'lookupHost' | 'maxRetries'>,
): Promise<Response> => {
  try {
    validateAiProviderBaseUrl(url);
  } catch (urlError) {
    throw createNonFallbackableValidationError(
      403,
      urlError instanceof Error ? urlError.message : 'AI 服务地址不安全或格式无效',
      surface,
    );
  }

  const deadlineAt = Date.now() + Math.max(0, timeoutMs);
  const needsDnsOrProxy = Boolean(options?.lookupHost) || fetchImpl === globalThis.fetch;
  let pinnedAddresses: readonly ResolvedHostAddress[] = [];
  let usePinnedFetch = false;
  let effectiveFetch = fetchImpl;
  if (needsDnsOrProxy) {
    const resolved = await resolveDnsAndProxyForRequest(
      fetchImpl,
      url,
      timeoutMs,
      surface,
      signalOverride ?? externalSignal,
      externalSignal,
      options,
    );
    pinnedAddresses = resolved.pinnedAddresses;
    usePinnedFetch = resolved.usePinnedFetch;
    effectiveFetch = resolved.effectiveFetch;
  }

  const serializedBody = JSON.stringify(body);
  const maxRetries = options?.maxRetries ?? MAX_TRANSIENT_HTTP_RETRIES;
  const maxAttempts = maxRetries + 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    throwIfRunCancelled(externalSignal);
    try {
      const requestHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        ...headers,
      };
      const requestSignal = signalOverride ?? createAbortSignal(timeoutMs);
      const response = usePinnedFetch
        ? await fetchWithPinnedDns(
            url,
            {
              method: 'POST',
              headers: requestHeaders,
              body: serializedBody,
              signal: requestSignal,
            },
            pinnedAddresses,
          )
        : await effectiveFetch(url, {
            method: 'POST',
            redirect: 'manual',
            headers: requestHeaders,
            body: serializedBody,
            signal: requestSignal,
          });
      if (isRedirectStatus(response.status)) {
        void response.body?.cancel?.().catch(() => undefined);
        throw new ProviderValidationHttpError(
          response.status,
          redirectMessage,
          surface,
        );
      }
      if (
        RETRYABLE_HTTP_STATUS_CODES.has(response.status)
        && attempt + 1 < maxAttempts
        && !signalOverride?.aborted
        && !externalSignal?.aborted
      ) {
        const delayMs = computeHttpRetryDelayMs(response, attempt);
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs > delayMs) {
          void response.body?.cancel?.().catch(() => undefined);
          await waitForRetryBackoff(delayMs, signalOverride, externalSignal);
          continue;
        }
      }
      return response;
    } catch (error) {
      if (error instanceof ProviderValidationHttpError) {
        throw error;
      }
      if (error instanceof ProviderRunCancelledError || externalSignal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      if (isByteStringHeaderError(error)) {
        throw new ProviderValidationHttpError(400, INVALID_API_KEY_CHARS_MESSAGE, surface);
      }
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new Error('timeout');
      }
      // 仅在尚未收到响应头与任何流式分块、未中止、且明确命中瞬态传输/Socket 断开时执行有界退避重试。
      if (attempt + 1 < maxAttempts && !signalOverride?.aborted && isTransientNetworkError(error)) {
        const delayMs = Math.min(2_000, TRANSIENT_NETWORK_RETRY_BACKOFF_MS * (2 ** attempt));
        if (deadlineAt - Date.now() > delayMs) {
          await waitForRetryBackoff(delayMs, signalOverride, externalSignal);
          continue;
        }
      }

      throw new Error(`network:${surface}`);
    }
  }

  throw new Error(`network:${surface}`);
};

export const getJson = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  surface: AIValidationSurface,
  redirectMessage = DEFAULT_REDIRECT_BLOCK_MESSAGE,
  options?: TransportRequestOptions,
): Promise<Response> => {
  try {
    validateAiProviderBaseUrl(url);
  } catch (urlError) {
    throw createNonFallbackableValidationError(
      403,
      urlError instanceof Error ? urlError.message : 'AI 服务地址不安全或格式无效',
      surface,
    );
  }

  throwIfRunCancelled(options?.externalSignal);
  const deadlineAt = Date.now() + Math.max(0, timeoutMs);
  const linked = options?.signalOverride
    ? { signal: options.signalOverride, dispose: () => {} }
    : createLinkedAbortSignal(
        createAbortSignal(timeoutMs),
        options?.externalSignal,
      );
  const maxRetries = options?.maxRetries ?? MAX_TRANSIENT_HTTP_RETRIES;
  const maxAttempts = maxRetries + 1;

  try {
    const needsDnsOrProxy = Boolean(options?.lookupHost) || fetchImpl === globalThis.fetch;
    let pinnedAddresses: readonly ResolvedHostAddress[] = [];
    let usePinnedFetch = false;
    let effectiveFetch = fetchImpl;
    if (needsDnsOrProxy) {
      const resolved = await resolveDnsAndProxyForRequest(
        fetchImpl,
        url,
        timeoutMs,
        surface,
        linked.signal,
        options?.externalSignal,
        options,
      );
      pinnedAddresses = resolved.pinnedAddresses;
      usePinnedFetch = resolved.usePinnedFetch;
      effectiveFetch = resolved.effectiveFetch;
    }

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      throwIfRunCancelled(options?.externalSignal);
      try {
        const response = usePinnedFetch
          ? await fetchWithPinnedDns(
              url,
              {
                method: 'GET',
                headers,
                signal: linked.signal,
              },
              pinnedAddresses,
            )
          : await effectiveFetch(url, {
              method: 'GET',
              redirect: 'manual',
              headers,
              signal: linked.signal,
            });
        if (isRedirectStatus(response.status)) {
          void response.body?.cancel?.().catch(() => undefined);
          throw new ProviderValidationHttpError(
            response.status,
            redirectMessage,
            surface,
          );
        }
        if (
          RETRYABLE_HTTP_STATUS_CODES.has(response.status)
          && attempt + 1 < maxAttempts
          && !linked.signal?.aborted
          && !options?.externalSignal?.aborted
        ) {
          const delayMs = computeHttpRetryDelayMs(response, attempt);
          if (deadlineAt - Date.now() > delayMs) {
            void response.body?.cancel?.().catch(() => undefined);
            await waitForRetryBackoff(delayMs, linked.signal, options?.externalSignal);
            continue;
          }
        }
        return response;
      } catch (error) {
        if (error instanceof ProviderValidationHttpError) {
          throw error;
        }
        if (error instanceof ProviderRunCancelledError || options?.externalSignal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        if (isByteStringHeaderError(error)) {
          throw new ProviderValidationHttpError(400, INVALID_API_KEY_CHARS_MESSAGE, surface);
        }
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('timeout');
        }
        if (attempt + 1 < maxAttempts && !linked.signal?.aborted && isTransientNetworkError(error)) {
          const delayMs = Math.min(2_000, TRANSIENT_NETWORK_RETRY_BACKOFF_MS * (2 ** attempt));
          if (deadlineAt - Date.now() > delayMs) {
            await waitForRetryBackoff(delayMs, linked.signal, options?.externalSignal);
            continue;
          }
        }
        throw new Error(`network:${surface}`);
      }
    }
    throw new Error(`network:${surface}`);
  } finally {
    linked.dispose();
  }
};

/** 发起请求：流式走拆分超时信号，非流式保持全程 AbortSignal.timeout，并联合外部取消信号。 */
export const postJsonWithStreamSupport = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  request: {
    timeoutMs: number;
    enableStreaming?: boolean;
    signal?: AbortSignal;
    totalDeadlineTimeoutMs?: number;
  },
  surface: AIValidationSurface,
  timeouts: StreamTimeoutOptions,
  redirectMessage = DEFAULT_REDIRECT_BLOCK_MESSAGE,
  options?: Pick<TransportRequestOptions, 'lookupHost' | 'maxRetries'>,
): Promise<{
  response: Response;
  timeout: StreamTimeoutController | null;
  requestSignal?: AbortSignal;
  totalDeadlineSignal?: AbortSignal;
  disposeSignal: () => void;
}> => {
  throwIfRunCancelled(request.signal);

  if (request.enableStreaming !== true) {
    const linked = createLinkedAbortSignal(
      createAbortSignal(request.timeoutMs),
      request.signal,
    );
    try {
      const response = await postJson(
        fetchImpl,
        url,
        headers,
        body,
        request.timeoutMs,
        surface,
        linked.signal,
        request.signal,
        redirectMessage,
        options,
      );
      return { response, timeout: null, requestSignal: linked.signal, disposeSignal: linked.dispose };
    } catch (error) {
      linked.dispose();
      throw error;
    }
  }

  const effectiveTimeouts =
    typeof request.totalDeadlineTimeoutMs === 'number'
    && Number.isFinite(request.totalDeadlineTimeoutMs)
    && request.totalDeadlineTimeoutMs > 0
      ? { ...timeouts, totalDeadlineTimeoutMs: request.totalDeadlineTimeoutMs }
      : timeouts;
  const timeout = createStreamTimeoutController(effectiveTimeouts);
  const totalDeadlineMs = resolveStreamingTotalDeadlineMs(request.timeoutMs, effectiveTimeouts);
  const totalDeadlineSignal = createAbortSignal(totalDeadlineMs);
  const deadlineLinked = createLinkedAbortSignal(timeout.signal, totalDeadlineSignal);
  const linked = createLinkedAbortSignal(deadlineLinked.signal, request.signal);
  const disposeAll = () => {
    linked.dispose();
    deadlineLinked.dispose();
  };
  try {
    const response = await postJson(
      fetchImpl,
      url,
      headers,
      body,
      totalDeadlineMs,
      surface,
      linked.signal,
      request.signal,
      redirectMessage,
      options,
    );
    return {
      response,
      timeout,
      requestSignal: linked.signal,
      totalDeadlineSignal,
      disposeSignal: disposeAll,
    };
  } catch (error) {
    disposeAll();
    timeout.dispose();
    throw error;
  }
};

/* ---------- 非流式与单遍流式响应体读取 ---------- */

export interface ReadBoundedJsonBodyOptions {
  signal?: AbortSignal;
  externalSignal?: AbortSignal;
}

export const readBoundedTextWithAbort = async (
  response: Response,
  maxBytes = MAX_PROVIDER_RESPONSE_BYTES,
  options?: ReadBoundedJsonBodyOptions,
): Promise<string> => {
  const externalSignal = options?.externalSignal;
  const signal = options?.signal;
  throwIfRunCancelled(externalSignal);
  if (signal?.aborted) {
    void response.body?.cancel?.().catch(() => undefined);
    throw new Error('timeout');
  }

  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      void response.body?.cancel?.().catch(() => undefined);
      throw new Error(`服务端返回内容过大（超过 ${Math.round(maxBytes / 1024)} KB 上限）`);
    }
  }

  const reader = response.body?.getReader?.();
  if (!reader) {
    let cleanupAbort = () => {};
    try {
      const readPromise = readBoundedText(response, maxBytes);
      if (!signal && !externalSignal) {
        const raw = await readPromise;
        throwIfRunCancelled(externalSignal);
        return raw;
      }
      void readPromise.catch(() => undefined);
      const abortPromise = new Promise<never>((_resolve, reject) => {
        const onExternalAbort = () => {
          cleanupAbort();
          reject(new ProviderRunCancelledError());
          void response.body?.cancel?.().catch(() => undefined);
        };
        const onSignalAbort = () => {
          cleanupAbort();
          reject(externalSignal?.aborted ? new ProviderRunCancelledError() : new Error('timeout'));
          void response.body?.cancel?.().catch(() => undefined);
        };
        cleanupAbort = () => {
          externalSignal?.removeEventListener('abort', onExternalAbort);
          signal?.removeEventListener('abort', onSignalAbort);
        };
        if (externalSignal?.aborted) {
          onExternalAbort();
          return;
        }
        if (signal?.aborted) {
          onSignalAbort();
          return;
        }
        externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
        signal?.addEventListener('abort', onSignalAbort, { once: true });
      });
      const raw = await Promise.race([readPromise, abortPromise]);
      throwIfRunCancelled(externalSignal);
      if (signal?.aborted) {
        throw new Error('timeout');
      }
      return raw;
    } catch (error) {
      if (error instanceof ProviderRunCancelledError || externalSignal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      if (
        signal?.aborted
        || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
      ) {
        throw new Error('timeout');
      }
      throw error;
    } finally {
      cleanupAbort();
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let abortedError: Error | null = null;
  let abortReject: ((err: Error) => void) | null = null;
  const abortPromise = signal || externalSignal
    ? new Promise<never>((_resolve, reject) => {
        abortReject = reject;
      })
    : null;
  if (abortPromise) {
    void abortPromise.catch(() => undefined);
  }
  const triggerAbort = (err: Error) => {
    if (abortedError) return;
    abortedError = err;
    abortReject?.(err);
    void reader.cancel(err).catch(() => undefined);
  };
  const onExternalAbort = () => triggerAbort(new ProviderRunCancelledError());
  const onSignalAbort = () =>
    triggerAbort(externalSignal?.aborted ? new ProviderRunCancelledError() : new Error('timeout'));

  if (externalSignal?.aborted) {
    onExternalAbort();
  } else if (signal?.aborted) {
    onSignalAbort();
  } else {
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    signal?.addEventListener('abort', onSignalAbort, { once: true });
  }

  try {
    while (true) {
      if (abortedError) {
        throw abortedError;
      }
      const next = abortPromise
        ? await Promise.race([reader.read(), abortPromise])
        : await reader.read();
      if (abortedError) {
        throw abortedError;
      }
      throwIfRunCancelled(externalSignal);
      if (signal?.aborted) {
        throw new Error('timeout');
      }
      if (next.done) {
        break;
      }
      const chunk = Buffer.from(next.value);
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error(`服务端返回内容过大（超过 ${Math.round(maxBytes / 1024)} KB 上限）`);
      }
      chunks.push(chunk);
    }
    if (abortedError) {
      throw abortedError;
    }
    throwIfRunCancelled(externalSignal);
    if (signal?.aborted) {
      throw new Error('timeout');
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8');
  } catch (error) {
    if (error instanceof ProviderRunCancelledError || externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    if (
      signal?.aborted
      || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
    ) {
      throw new Error('timeout');
    }
    throw error;
  } finally {
    externalSignal?.removeEventListener('abort', onExternalAbort);
    signal?.removeEventListener('abort', onSignalAbort);
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore releaseLock failure if stream is already errored/cancelled.
    }
  }
};

export const readBoundedBody = async (
  response: Response,
  externalSignal?: AbortSignal,
  maxBytes = MAX_PROVIDER_RESPONSE_BYTES,
  signal?: AbortSignal,
): Promise<string> =>
  readBoundedTextWithAbort(response, maxBytes, { signal, externalSignal });

export const readBoundedJsonBody = async (
  response: Response,
  maxBytes = MAX_PROVIDER_RESPONSE_BYTES,
  options?: ReadBoundedJsonBodyOptions,
): Promise<unknown> => {
  const raw = await readBoundedTextWithAbort(response, maxBytes, options);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error('bad-response');
  }
};

/**
 * 单遍受限流式响应体消费：
 * 逐 chunk 解码并立刻交给 `onChunkText`（零整段原始字符串拼接），同时强制字节上限、分块超时、总兜底超时与外部取消。
 */
export const consumeStreamingBody = async (
  response: Response,
  deps: {
    timeout: StreamTimeoutController;
    onChunkText: (chunkText: string) => void;
    onEnd: () => void;
    externalSignal?: AbortSignal;
    totalDeadlineSignal?: AbortSignal;
    maxBytes?: number;
  },
): Promise<void> => {
  const maxBytes = deps.maxBytes ?? MAX_PROVIDER_RESPONSE_BYTES;
  if (deps.externalSignal?.aborted) {
    void response.body?.cancel?.().catch(() => undefined);
    deps.timeout.dispose();
    throw new ProviderRunCancelledError();
  }
  if (deps.timeout.signal.aborted || deps.totalDeadlineSignal?.aborted) {
    void response.body?.cancel?.().catch(() => undefined);
    deps.timeout.dispose();
    throw new Error('timeout');
  }
  deps.timeout.onHeaders();
  const body = response.body;
  if (!body || typeof body.getReader !== 'function') {
    let rejectFallbackAbort: ((err: unknown) => void) | null = null;
    const fallbackAbortPromise = new Promise<never>((_resolve, reject) => {
      rejectFallbackAbort = reject;
    });
    fallbackAbortPromise.catch(() => undefined);
    const onFallbackExternalAbort = () => rejectFallbackAbort?.(new ProviderRunCancelledError());
    const onFallbackTimeoutAbort = () => {
      const err = new Error('timeout');
      err.name = 'TimeoutError';
      rejectFallbackAbort?.(err);
    };
    deps.externalSignal?.addEventListener('abort', onFallbackExternalAbort, { once: true });
    deps.timeout.signal.addEventListener('abort', onFallbackTimeoutAbort, { once: true });
    deps.totalDeadlineSignal?.addEventListener('abort', onFallbackTimeoutAbort, { once: true });
    try {
      throwIfRunCancelled(deps.externalSignal);
      if (deps.timeout.signal.aborted || deps.totalDeadlineSignal?.aborted) {
        throw new Error('timeout');
      }
      const text = await Promise.race([
        readBoundedText(response, maxBytes),
        fallbackAbortPromise,
      ]);
      throwIfRunCancelled(deps.externalSignal);
      if (deps.timeout.signal.aborted || deps.totalDeadlineSignal?.aborted) {
        throw new Error('timeout');
      }
      deps.timeout.onChunk();
      deps.onChunkText(text);
      deps.onEnd();
      return;
    } catch (error) {
      if (error instanceof ProviderRunCancelledError || deps.externalSignal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      if (
        deps.timeout.signal.aborted
        || deps.totalDeadlineSignal?.aborted
        || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
      ) {
        throw new Error('timeout');
      }
      throw error;
    } finally {
      deps.externalSignal?.removeEventListener('abort', onFallbackExternalAbort);
      deps.timeout.signal.removeEventListener('abort', onFallbackTimeoutAbort);
      deps.totalDeadlineSignal?.removeEventListener('abort', onFallbackTimeoutAbort);
      deps.timeout.dispose();
    }
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let completed = false;
  let rejectAbortWait: ((err: unknown) => void) | null = null;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    rejectAbortWait = reject;
  });
  // 防止无人消费时产生 unhandledRejection
  abortPromise.catch(() => undefined);

  const onExternalAbortRace = () => {
    const err = new ProviderRunCancelledError();
    rejectAbortWait?.(err);
    void reader.cancel(err).catch(() => undefined);
  };
  const onTimeoutAbortRace = () => {
    const err = new Error('timeout');
    err.name = 'TimeoutError';
    rejectAbortWait?.(err);
    void reader.cancel(err).catch(() => undefined);
  };
  deps.externalSignal?.addEventListener('abort', onExternalAbortRace, { once: true });
  deps.timeout.signal.addEventListener('abort', onTimeoutAbortRace, { once: true });
  deps.totalDeadlineSignal?.addEventListener('abort', onTimeoutAbortRace, { once: true });

  try {
    for (;;) {
      throwIfRunCancelled(deps.externalSignal);
      if (deps.timeout.signal.aborted || deps.totalDeadlineSignal?.aborted) {
        throw new Error('timeout');
      }
      const { done, value } = await Promise.race([reader.read(), abortPromise]);
      throwIfRunCancelled(deps.externalSignal);
      if (deps.timeout.signal.aborted || deps.totalDeadlineSignal?.aborted) {
        throw new Error('timeout');
      }
      if (done) {
        completed = true;
        break;
      }
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error('bad-response');
        }
      }
      deps.timeout.onChunk();
      const chunkText = decoder.decode(value, { stream: true });
      if (chunkText) {
        deps.onChunkText(chunkText);
      }
    }
    const tail = decoder.decode();
    if (tail) {
      deps.onChunkText(tail);
    }
    deps.onEnd();
  } catch (error) {
    if (error instanceof ProviderRunCancelledError || deps.externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    if (
      deps.timeout.signal.aborted
      || deps.totalDeadlineSignal?.aborted
      || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
    ) {
      throw new Error('timeout');
    }
    throw error;
  } finally {
    if (!completed) {
      void reader.cancel().catch(() => undefined);
    }
    deps.externalSignal?.removeEventListener('abort', onExternalAbortRace);
    deps.timeout.signal.removeEventListener('abort', onTimeoutAbortRace);
    deps.totalDeadlineSignal?.removeEventListener('abort', onTimeoutAbortRace);
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore releaseLock failure if stream is already errored/cancelled.
    }
    deps.timeout.dispose();
  }
};

/**
 * 向后兼容的流式全文读取函数（仅保留给历史调用方；内部新路径统一使用单遍 `consumeStreamingBody` + SSE 累积器）。
 */
export const readStreamingResponseText = async (
  response: Response,
  deps: {
    timeout: StreamTimeoutController;
    feeder: SseDeltaFeeder | null;
    externalSignal?: AbortSignal;
  },
): Promise<string> => {
  let fullText = '';
  await consumeStreamingBody(response, {
    timeout: deps.timeout,
    externalSignal: deps.externalSignal,
    onChunkText: (chunkText) => {
      fullText += chunkText;
      deps.feeder?.push(chunkText);
    },
    onEnd: () => {
      deps.feeder?.end();
    },
  });
  return fullText;
};

const isEventStreamResponse = (response: Response): boolean =>
  (response.headers?.get('content-type') ?? '').toLowerCase().includes('text/event-stream');

/** 单遍流式读取并经状态累积器直接产出纯文本或结构化结果（零整段拼接与二次 JSON.parse）。 */
export function readAndParseStreamingBody(
  response: Response,
  surface: AIValidationSurface,
  timeout: StreamTimeoutController,
  onDelta: ProviderStreamDeltaCallbacks | undefined,
  mode: 'plain-text',
  externalSignal?: AbortSignal,
  options?: { apiKey?: string | null; totalDeadlineSignal?: AbortSignal },
): Promise<PlainTextWithReasoning>;
export function readAndParseStreamingBody(
  response: Response,
  surface: AIValidationSurface,
  timeout: StreamTimeoutController,
  onDelta: ProviderStreamDeltaCallbacks | undefined,
  mode: 'structured',
  externalSignal?: AbortSignal,
  options?: { apiKey?: string | null; totalDeadlineSignal?: AbortSignal },
): Promise<StructuredBodyWithReasoning>;
export async function readAndParseStreamingBody(
  response: Response,
  surface: AIValidationSurface,
  timeout: StreamTimeoutController,
  onDelta: ProviderStreamDeltaCallbacks | undefined,
  mode: 'plain-text' | 'structured',
  externalSignal?: AbortSignal,
  options?: { apiKey?: string | null; totalDeadlineSignal?: AbortSignal },
): Promise<PlainTextWithReasoning | StructuredBodyWithReasoning> {
  try {
    const eventStream = isEventStreamResponse(response);
    let receivedAnyText = false;
    const accumulator = surface === 'responses'
      ? new ResponsesSseAccumulator(onDelta)
      : new ChatCompletionsSseAccumulator(onDelta);
    await consumeStreamingBody(response, {
      timeout,
      onChunkText: (chunkText) => {
        if (chunkText.length > 0) {
          receivedAnyText = true;
        }
        accumulator.push(chunkText);
      },
      onEnd: () => accumulator.end(),
      externalSignal,
      totalDeadlineSignal: options?.totalDeadlineSignal,
    });
    if (eventStream && !receivedAnyText) {
      throw new ProviderStreamTruncatedError(surface);
    }
    return mode === 'structured'
      ? accumulator.finalizeStructured({ requireStreamTerminator: true })
      : accumulator.finalizePlainText();
  } catch (error) {
    if (error instanceof ProviderValidationHttpError) {
      throw sanitizeProviderHttpError(error, options?.apiKey);
    }
    throw error;
  } finally {
    timeout.dispose();
  }
}

/**
 * 单遍 Agent Step 流式读取：
 * SSE 块随到随解，实时经标签过滤器派发可见增量并就地累积最终文本/思考/工具调用/用量，
 * 无 16MB 原始串拼接与二次解析；非 SSE JSON 自动平滑回退。
 */
export const readAgentStepStreamingBody = async (
  response: Response,
  surface: AIValidationSurface,
  timeout: StreamTimeoutController,
  onDelta: AgentStepStreamCallbacks | undefined,
  _useXmlFallback: boolean,
  externalSignal?: AbortSignal,
  options?: { apiKey?: string | null; totalDeadlineSignal?: AbortSignal },
): Promise<AgentStepParsedResult> => {
  try {
    // 无论原生工具调用还是 XML 备选通道，流式正文均经过统一标签过滤器，防止 DSML / <tool_call> / <think> / <ds_safety> 漏出。
    const xmlFilter = (onDelta?.onTextDelta || onDelta?.onOrphanThinkClose || onDelta?.onReasoningDelta)
      ? createXmlToolTagStreamFilter(
        (visibleChunk) => {
          onDelta.onTextDelta?.(visibleChunk);
        },
        (onDelta.onOrphanThinkClose || onDelta.onReasoningDelta)
          ? {
            ...(onDelta.onOrphanThinkClose ? { onOrphanThinkClose: onDelta.onOrphanThinkClose } : {}),
            ...(onDelta.onReasoningDelta ? { onThinkDelta: onDelta.onReasoningDelta } : {}),
          }
          : undefined,
      )
      : null;

    const effectiveCallbacks: AgentStepStreamCallbacks | undefined = onDelta
      ? {
        ...onDelta,
        ...(xmlFilter ? { onTextDelta: (chunk: string) => xmlFilter.push(chunk) } : {}),
      }
      : undefined;

    const eventStream = isEventStreamResponse(response);
    let receivedAnyText = false;
    const accumulator = surface === 'responses'
      ? new ResponsesSseAccumulator(effectiveCallbacks)
      : new ChatCompletionsSseAccumulator(effectiveCallbacks);

    await consumeStreamingBody(response, {
      timeout,
      onChunkText: (chunkText) => {
        if (chunkText.length > 0) {
          receivedAnyText = true;
        }
        accumulator.push(chunkText);
      },
      onEnd: () => accumulator.end(),
      externalSignal,
      totalDeadlineSignal: options?.totalDeadlineSignal,
    });

    if (eventStream && !receivedAnyText) {
      throw new ProviderStreamTruncatedError(surface);
    }

    const result = accumulator.finalize();
    xmlFilter?.flush();

    return result;
  } catch (error) {
    if (error instanceof ProviderValidationHttpError) {
      throw sanitizeProviderHttpError(error, options?.apiKey);
    }
    throw error;
  } finally {
    timeout.dispose();
  }
};

export const readAgentStepNonStreamingBody = async (
  response: Response,
  surface: AIValidationSurface,
  externalSignal?: AbortSignal,
  apiKey?: string | null,
  signal?: AbortSignal,
): Promise<AgentStepParsedResult> => {
  const text = await readBoundedBody(response, externalSignal, MAX_PROVIDER_RESPONSE_BYTES, signal);
  try {
    return surface === 'responses'
      ? parseResponsesAgentStep(text)
      : parseChatCompletionsAgentStep(text);
  } catch (error) {
    if (error instanceof ProviderValidationHttpError) {
      throw sanitizeProviderHttpError(error, apiKey);
    }
    throw error;
  }
};

/* ---------- 主/备 API 面自动回退调度 ---------- */

export interface SurfaceFallbackOptions<T> {
  primarySurface: AIValidationSurface;
  fallbackSurface: AIValidationSurface | null;
  signal?: AbortSignal;
  shouldBypassFallback?: (error: unknown) => boolean;
  execute: (surface: AIValidationSurface) => Promise<T>;
}

export const runWithSurfaceFallback = async <T>(
  options: SurfaceFallbackOptions<T>,
): Promise<{ surface: AIValidationSurface; result: T }> => {
  try {
    const result = await options.execute(options.primarySurface);
    return { surface: options.primarySurface, result };
  } catch (primaryError) {
    if (primaryError instanceof ProviderRunCancelledError || options.signal?.aborted) {
      throw new ProviderRunCancelledError();
    }

    if (options.shouldBypassFallback?.(primaryError)) {
      throw primaryError;
    }

    const canFallback =
      primaryError instanceof ProviderValidationHttpError
      && !NON_FALLBACKABLE_VALIDATION_ERRORS.has(primaryError)
      && Boolean(options.fallbackSurface)
      && SURFACE_FALLBACK_STATUS_CODES.has(primaryError.statusCode);

    if (!canFallback) {
      throw primaryError;
    }

    const resolvedFallback = options.fallbackSurface as AIValidationSurface;
    const result = await options.execute(resolvedFallback);
    return { surface: resolvedFallback, result };
  }
};
