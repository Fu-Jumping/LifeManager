import os from 'node:os';

const SAFE_CONSOLE_PATCH_MARKER = Symbol.for('lifemanager.safeMainProcessLoggingInstalled');
const SAFE_STREAM_ERROR_PATCH_MARKER = Symbol.for('lifemanager.safeStreamErrorListenerInstalled');
const IGNORABLE_STREAM_WRITE_CODES = new Set(['EPIPE', 'ERR_STREAM_DESTROYED']);
const IGNORABLE_STREAM_WRITE_MESSAGES = ['broken pipe'];

const BEARER_TOKEN_REGEX = /\bBearer\s+\S+/gi;
const SK_TOKEN_REGEX = /\bsk-[A-Za-z0-9_-]{8,}/g;
const SECRET_PREFIX_REGEX = /\b(?:sk_(?:live|test)_[A-Za-z0-9_-]{8,}|pk-[A-Za-z0-9_-]{8,}|pk_(?:live|test)_[A-Za-z0-9_-]{8,}|ds-[A-Za-z0-9_-]{8,}|tvly-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{16,}|gh[po]_[A-Za-z0-9]{16,}|xoxb-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{16}|lmfg_[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g;
const PEM_KEY_BLOCK_REGEX = /-----BEGIN\s+[A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END\s+[A-Z ]*PRIVATE KEY-----|$)/g;
const JSON_SECRET_FIELD_REGEX = /"(api[_-]?key|token|secret|password|authorization|pairingToken)"\s*:\s*"[^"]*"/gi;
const KEY_VALUE_SECRET_REGEX = /(api[_-]?key|token|secret|password|authorization|pairingToken)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;'"&]+)/gi;
const SENSITIVE_OBJECT_KEY_REGEX = /^(?:api[_-]?key|searchapikey|tavilyapikey|bochaapikey|token|pairingtoken|secret|password|passwd|authorization|cookie|set-cookie|credential)$/i;
const URL_IN_TEXT_REGEX = /[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s'"<>]+/g;
const STACK_FRAME_LINE_REGEX = /^\s+at\s+/;

type ConsoleMethodName = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'trace';

type SafeConsoleLike = Partial<Record<ConsoleMethodName, (...args: unknown[]) => unknown>> & {
  [SAFE_CONSOLE_PATCH_MARKER]?: boolean;
};

type SafeErrorStreamLike = {
  on?: (event: 'error', listener: (error: unknown) => void) => unknown;
  [SAFE_STREAM_ERROR_PATCH_MARKER]?: boolean;
};

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildHomeDirRegexes = (): RegExp[] => {
  let rawHome = '';
  try {
    rawHome = os.homedir();
  } catch {
    return [];
  }
  if (!rawHome || typeof rawHome !== 'string') {
    return [];
  }
  const trimmed = rawHome.replace(/[\\/]+$/, '');
  if (trimmed.length <= 1) {
    return [];
  }
  const backslashForm = trimmed.replace(/\//g, '\\');
  const slashForm = trimmed.replace(/\\/g, '/');
  const doubleBackslashForm = backslashForm.replace(/\\/g, '\\\\');
  const variants = Array.from(new Set([doubleBackslashForm, backslashForm, slashForm]))
    .sort((left, right) => right.length - left.length);
  const flags = process.platform === 'win32' || process.platform === 'darwin' ? 'gi' : 'g';
  return variants.map((variant) => new RegExp(escapeRegExp(variant), flags));
};

export const redactSensitiveText = (text: string): string => {
  if (!text) {
    return '';
  }

  let redacted = text
    .replace(PEM_KEY_BLOCK_REGEX, '[REDACTED_PRIVATE_KEY]')
    .replace(BEARER_TOKEN_REGEX, 'Bearer [REDACTED]')
    .replace(SK_TOKEN_REGEX, 'sk-[REDACTED]')
    .replace(SECRET_PREFIX_REGEX, '[REDACTED]')
    .replace(JSON_SECRET_FIELD_REGEX, '"$1":"[REDACTED]"')
    .replace(KEY_VALUE_SECRET_REGEX, '$1=[REDACTED]');

  for (const homeRegex of buildHomeDirRegexes()) {
    redacted = redacted.replace(homeRegex, '<USER_HOME>');
  }

  return redacted;
};

export const sanitizePathForLog = (targetPath: string): string => {
  if (!targetPath || typeof targetPath !== 'string') {
    return '';
  }
  const redacted = redactSensitiveText(targetPath.trim());
  const normalized = redacted.replace(/\\/g, '/');
  const segments = normalized.split('/').filter((segment) => segment.length > 0 && segment !== '.');
  if (segments.length === 0) {
    return redacted;
  }
  if (segments.length <= 2) {
    return segments.join('/');
  }
  return `.../${segments.slice(-2).join('/')}`;
};

export const sanitizeUrlForLog = (rawUrl: string): string => {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return '';
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const tail = segments.length > 0 ? segments[segments.length - 1] : '';
    const base = `${parsed.protocol}//${parsed.host}/${tail}`;
    return redactSensitiveText(base);
  } catch {
    const withoutQueryOrHash = trimmed.split(/[?#]/, 1)[0] ?? trimmed;
    return redactSensitiveText(withoutQueryOrHash);
  }
};

export const sanitizeErrorTextForRenderer = (
  err: unknown,
  fallback = '检查更新失败，请稍后重试',
): string => {
  let rawMessage = '';
  if (err instanceof Error) {
    rawMessage = err.message;
  } else if (typeof err === 'string') {
    rawMessage = err;
  } else if (err && typeof err === 'object' && 'message' in err) {
    const messageValue = (err as { message?: unknown }).message;
    rawMessage = typeof messageValue === 'string' ? messageValue : '';
  } else if (err !== null && err !== undefined) {
    rawMessage = String(err);
  }

  if (!rawMessage) {
    return fallback;
  }

  const lines = rawMessage.split(/\r?\n/);
  const nonStackLines: string[] = [];
  for (const line of lines) {
    if (STACK_FRAME_LINE_REGEX.test(line)) {
      break;
    }
    nonStackLines.push(line);
  }

  const withoutUrls = nonStackLines
    .join(' ')
    .replace(URL_IN_TEXT_REGEX, (matchedUrl) => sanitizeUrlForLog(matchedUrl));

  const cleaned = redactSensitiveText(withoutUrls).replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === 'Error' || cleaned === 'undefined' || cleaned === 'null') {
    return fallback;
  }

  if (cleaned.length > 240) {
    return `${cleaned.slice(0, 237)}...`;
  }
  return cleaned;
};

const sanitizeErrorForLog = (err: Error): Error => {
  const sanitizedMessage = redactSensitiveText(err.message);
  const sanitized = new Error(sanitizedMessage);
  sanitized.name = err.name || 'Error';
  if (typeof err.stack === 'string' && err.stack.length > 0) {
    sanitized.stack = redactSensitiveText(err.stack);
  } else {
    sanitized.stack = `${sanitized.name}: ${sanitizedMessage}`;
  }
  const errorCode = (err as { code?: unknown }).code;
  if (typeof errorCode === 'string' || typeof errorCode === 'number') {
    (sanitized as { code?: string | number }).code =
      typeof errorCode === 'string' ? redactSensitiveText(errorCode) : errorCode;
  }
  return sanitized;
};

const MAX_CONSOLE_SANITIZE_DEPTH = 5;

const sanitizeConsoleArgInternal = (
  arg: unknown,
  depth: number,
  seen: WeakSet<object>,
): unknown => {
  if (typeof arg === 'string') {
    return redactSensitiveText(arg);
  }
  if (arg instanceof Error) {
    return sanitizeErrorForLog(arg);
  }
  if (!arg || typeof arg !== 'object') {
    return arg;
  }
  if (depth >= MAX_CONSOLE_SANITIZE_DEPTH) {
    return Array.isArray(arg) ? '[Array]' : '[Object]';
  }
  if (seen.has(arg)) {
    return '[Circular]';
  }
  seen.add(arg);
  if (Array.isArray(arg)) {
    return arg.map((item) => sanitizeConsoleArgInternal(item, depth + 1, seen));
  }
  const proto = Object.getPrototypeOf(arg);
  if (proto !== Object.prototype && proto !== null) {
    return arg;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(arg as Record<string, unknown>)) {
    if (SENSITIVE_OBJECT_KEY_REGEX.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = sanitizeConsoleArgInternal(value, depth + 1, seen);
    }
  }
  return out;
};

const sanitizeConsoleArg = (arg: unknown): unknown =>
  sanitizeConsoleArgInternal(arg, 0, new WeakSet<object>());

const readErrorField = (error: unknown, key: 'code' | 'message'): string => {
  if (!error || typeof error !== 'object' || !(key in error)) {
    return '';
  }

  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
};

const isIgnorableStreamWriteError = (error: unknown): boolean => {
  const code = readErrorField(error, 'code');
  if (IGNORABLE_STREAM_WRITE_CODES.has(code)) {
    return true;
  }

  const message = error instanceof Error ? error.message : readErrorField(error, 'message');
  const lowerMessage = message.toLowerCase();
  return IGNORABLE_STREAM_WRITE_MESSAGES.some((keyword) => lowerMessage.includes(keyword));
};

const wrapConsoleMethod = (
  method: (...args: unknown[]) => unknown,
  targetConsole: SafeConsoleLike,
) => (...args: unknown[]) => {
  const sanitizedArgs = args.map(sanitizeConsoleArg);
  try {
    return method.apply(targetConsole, sanitizedArgs);
  } catch (error) {
    if (isIgnorableStreamWriteError(error)) {
      return undefined;
    }

    throw error;
  }
};

export const patchConsoleWithSafeWrites = (targetConsole: SafeConsoleLike): void => {
  if (targetConsole[SAFE_CONSOLE_PATCH_MARKER]) {
    return;
  }

  const methodNames: ConsoleMethodName[] = ['log', 'info', 'warn', 'error', 'debug', 'trace'];

  for (const methodName of methodNames) {
    const method = targetConsole[methodName];
    if (typeof method !== 'function') {
      continue;
    }

    targetConsole[methodName] = wrapConsoleMethod(method, targetConsole);
  }

  Object.defineProperty(targetConsole, SAFE_CONSOLE_PATCH_MARKER, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });
};

export const attachSafeStreamErrorListener = (
  stream: SafeErrorStreamLike | null | undefined,
): void => {
  if (!stream || typeof stream.on !== 'function' || stream[SAFE_STREAM_ERROR_PATCH_MARKER]) {
    return;
  }

  stream.on('error', (error: unknown) => {
    if (isIgnorableStreamWriteError(error)) {
      return;
    }

    throw error;
  });

  Object.defineProperty(stream, SAFE_STREAM_ERROR_PATCH_MARKER, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });
};

export const installSafeMainProcessLogging = (): void => {
  patchConsoleWithSafeWrites(console as SafeConsoleLike);
  attachSafeStreamErrorListener(process.stdout as unknown as SafeErrorStreamLike);
  attachSafeStreamErrorListener(process.stderr as unknown as SafeErrorStreamLike);
};
