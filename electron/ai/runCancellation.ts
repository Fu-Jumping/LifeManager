import * as electron from 'electron';
import { assertMainWindowSender } from '../ipcSenderGuard';
import { ProviderRunCancelledError } from './providerRegistry';

const { ipcMain } = electron;

export const AI_CANCEL_RUN_CHANNEL = 'ai:cancel-run';
export const AI_RUN_CANCEL_TOMBSTONE_TTL_MS = 30_000;
export const DEFAULT_MAX_CANCEL_TOMBSTONES = 1024;
export const AI_RUN_CANCELLED_MESSAGE = '已手动停止生成。';

export const isAIRunCancelledError = (
  error: unknown,
  signal?: AbortSignal,
): boolean =>
  Boolean(signal?.aborted)
  || error instanceof ProviderRunCancelledError
  || (error instanceof Error && error.name === 'ProviderRunCancelledError');

export interface AIRunRegistration {
  runId: string;
  signal: AbortSignal | undefined;
  cleanup: () => void;
}

export interface AIRunCancellationRegistry {
  registerAIRun: (runId?: string | null) => AIRunRegistration;
  cancelAIRun: (runId?: string | null) => boolean;
  clearCancellationTombstone: (runId?: string | null) => void;
  cancelAllAIRuns: () => number;
  withRunCancellation: <T>(
    runId: string | null | undefined,
    task: (signal: AbortSignal | undefined) => Promise<T>,
  ) => Promise<T>;
  resetForTests: () => void;
}

const normalizeRunId = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

/** 创建按 runId 维护 AbortController 与有界短时墓碑表的取消注册表。 */
export const createAIRunCancellationRegistry = (options: {
  tombstoneTtlMs?: number;
  maxTombstones?: number;
  now?: () => number;
} = {}): AIRunCancellationRegistry => {
  const tombstoneTtlMs = options.tombstoneTtlMs ?? AI_RUN_CANCEL_TOMBSTONE_TTL_MS;
  const maxTombstones = Math.max(1, options.maxTombstones ?? DEFAULT_MAX_CANCEL_TOMBSTONES);
  const now = options.now ?? (() => Date.now());
  const activeControllers = new Map<string, Set<AbortController>>();
  const cancelledTombstones = new Map<string, number>();

  const pruneExpiredTombstones = (currentTimeMs: number) => {
    for (const [id, expiresAt] of cancelledTombstones.entries()) {
      if (expiresAt <= currentTimeMs) {
        cancelledTombstones.delete(id);
      }
    }
  };

  const setTombstone = (runId: string, expiresAt: number, currentTimeMs: number) => {
    pruneExpiredTombstones(currentTimeMs);
    if (cancelledTombstones.has(runId)) {
      cancelledTombstones.delete(runId);
    }
    cancelledTombstones.set(runId, expiresAt);
    while (cancelledTombstones.size > maxTombstones) {
      const oldest = cancelledTombstones.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      cancelledTombstones.delete(oldest);
    }
  };

  const isTombstoned = (runId: string, currentTimeMs: number): boolean => {
    pruneExpiredTombstones(currentTimeMs);
    const expiresAt = cancelledTombstones.get(runId);
    return expiresAt !== undefined && expiresAt > currentTimeMs;
  };

  const registerAIRun = (rawRunId?: string | null): AIRunRegistration => {
    const runId = normalizeRunId(rawRunId);
    if (!runId) {
      return {
        runId: '',
        signal: undefined,
        cleanup: () => {},
      };
    }

    const controller = new AbortController();
    const currentTimeMs = now();
    if (isTombstoned(runId, currentTimeMs)) {
      controller.abort(new Error('cancelled'));
      return {
        runId,
        signal: controller.signal,
        cleanup: () => {},
      };
    }

    let controllers = activeControllers.get(runId);
    if (!controllers) {
      controllers = new Set<AbortController>();
      activeControllers.set(runId, controllers);
    }
    controllers.add(controller);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      const group = activeControllers.get(runId);
      if (!group) {
        return;
      }
      group.delete(controller);
      if (group.size === 0) {
        activeControllers.delete(runId);
      }
    };

    return {
      runId,
      signal: controller.signal,
      cleanup,
    };
  };

  const cancelAIRun = (rawRunId?: string | null): boolean => {
    const runId = normalizeRunId(rawRunId);
    if (!runId) {
      return false;
    }

    const currentTimeMs = now();
    setTombstone(runId, currentTimeMs + tombstoneTtlMs, currentTimeMs);

    const group = activeControllers.get(runId);
    if (group) {
      for (const controller of group) {
        if (!controller.signal.aborted) {
          controller.abort(new Error('cancelled'));
        }
      }
    }

    return true;
  };

  const withRunCancellation = async <T>(
    runId: string | null | undefined,
    task: (signal: AbortSignal | undefined) => Promise<T>,
  ): Promise<T> => {
    const registration = registerAIRun(runId);
    try {
      return await task(registration.signal);
    } finally {
      registration.cleanup();
    }
  };

  const clearCancellationTombstone = (rawRunId?: string | null): void => {
    const runId = normalizeRunId(rawRunId);
    if (!runId) {
      return;
    }
    cancelledTombstones.delete(runId);
  };

  const resetForTests = () => {
    activeControllers.clear();
    cancelledTombstones.clear();
  };

  const cancelAllAIRuns = (): number => {
    let count = 0;
    const currentTimeMs = now();
    const expiresAt = currentTimeMs + tombstoneTtlMs;
    for (const [id, controllers] of Array.from(activeControllers.entries())) {
      setTombstone(id, expiresAt, currentTimeMs);
      for (const controller of controllers) {
        if (!controller.signal.aborted) {
          controller.abort(new Error('cancelled'));
          count += 1;
        }
      }
    }
    return count;
  };

  return {
    registerAIRun,
    cancelAIRun,
    clearCancellationTombstone,
    cancelAllAIRuns,
    withRunCancellation,
    resetForTests,
  };
};

const defaultRegistry = createAIRunCancellationRegistry();

export const registerAIRun = defaultRegistry.registerAIRun;
export const cancelAIRun = defaultRegistry.cancelAIRun;
export const clearAIRunCancellationTombstone = defaultRegistry.clearCancellationTombstone;
export const cancelAllAIRuns = defaultRegistry.cancelAllAIRuns;
export const withRunCancellation = defaultRegistry.withRunCancellation;
export const resetAIRunCancellationForTests = defaultRegistry.resetForTests;

/** 注册主进程 AI 运行取消通道（ai:cancel-run）。 */
export const setupAIRunCancellation = (): void => {
  ipcMain.removeHandler(AI_CANCEL_RUN_CHANNEL);
  ipcMain.handle(AI_CANCEL_RUN_CHANNEL, (event, runId: unknown): boolean => {
    assertMainWindowSender(event, AI_CANCEL_RUN_CHANNEL);
    if (typeof runId !== 'string') {
      return false;
    }
    return cancelAIRun(runId);
  });
};
