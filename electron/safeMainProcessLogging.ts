const SAFE_CONSOLE_PATCH_MARKER = Symbol.for('lifemanager.safeMainProcessLoggingInstalled');
const SAFE_STREAM_ERROR_PATCH_MARKER = Symbol.for('lifemanager.safeStreamErrorListenerInstalled');
const IGNORABLE_STREAM_WRITE_CODES = new Set(['EPIPE', 'ERR_STREAM_DESTROYED']);
const IGNORABLE_STREAM_WRITE_MESSAGES = ['broken pipe'];

type ConsoleMethodName = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'trace';

type SafeConsoleLike = Partial<Record<ConsoleMethodName, (...args: unknown[]) => unknown>> & {
  [SAFE_CONSOLE_PATCH_MARKER]?: boolean;
};

type SafeErrorStreamLike = {
  on?: (event: 'error', listener: (error: unknown) => void) => unknown;
  [SAFE_STREAM_ERROR_PATCH_MARKER]?: boolean;
};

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
  try {
    return method.apply(targetConsole, args);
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
