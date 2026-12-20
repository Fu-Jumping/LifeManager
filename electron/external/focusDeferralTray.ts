import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { atomicWriteFileSafe } from './atomicFile';
import type { FocusDeferralItem } from '../../src/shared/externalAgentTypes';
import type { FocusLog } from '../../src/types';

export interface FocusDeferralTrayDeps {
  persistFocusSession: (log: Omit<FocusLog, 'id'>) => Promise<void>;
  createId?: () => string;
  now?: () => string;
  onChange?: (items: FocusDeferralItem[]) => void;
  /** 可选落盘文件路径，用于在崩溃或退出超时时保留待入库专注记录。 */
  persistPath?: string;
}

export interface FlushFocusDeferralResult {
  flushedCount: number;
  failedCount: number;
  remainingItems: FocusDeferralItem[];
  errors: Array<{ itemId: string; error: string }>;
}

export interface FocusDeferralTray {
  enqueueFocusCompletion: (
    focusLog: Omit<FocusLog, 'id'>,
    summary?: string,
  ) => FocusDeferralItem;
  getPendingItems: () => FocusDeferralItem[];
  getPendingCount: () => number;
  flushPendingFocusCompletions: () => Promise<FlushFocusDeferralResult>;
  clear: () => void;
}

const cloneItem = <T>(value: T): T => structuredClone(value);

const loadPersistedQueue = (persistPath?: string): FocusDeferralItem[] => {
  if (!persistPath) {
    return [];
  }
  try {
    if (!fs.existsSync(persistPath)) {
      return [];
    }
    const raw = fs.readFileSync(persistPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item): item is FocusDeferralItem =>
        Boolean(item)
        && typeof item === 'object'
        && typeof (item as FocusDeferralItem).id === 'string'
        && typeof (item as FocusDeferralItem).enqueuedAt === 'string'
        && Boolean((item as FocusDeferralItem).focusLog)
        && typeof (item as FocusDeferralItem).focusLog === 'object',
    );
  } catch {
    return [];
  }
};

export const createFocusDeferralTray = (
  deps: FocusDeferralTrayDeps,
): FocusDeferralTray => {
  const createId = deps.createId ?? (() => randomUUID());
  const now = deps.now ?? (() => new Date().toISOString());

  let queue: FocusDeferralItem[] = loadPersistedQueue(deps.persistPath);
  let activeFlushPromise: Promise<FlushFocusDeferralResult> | null = null;
  let persistChain: Promise<void> = Promise.resolve();

  const persistQueueBestEffort = () => {
    const persistPath = deps.persistPath;
    if (!persistPath) {
      return;
    }
    const snapshot = JSON.stringify(queue, null, 2);
    persistChain = persistChain
      .then(async () => {
        if (queue.length === 0) {
          await fs.promises.rm(persistPath, { force: true }).catch(() => undefined);
          return;
        }
        await atomicWriteFileSafe(persistPath, snapshot, { mode: 0o600 });
      })
      .catch(() => undefined);
  };

  const notifyChange = () => {
    persistQueueBestEffort();
    deps.onChange?.(cloneItem(queue));
  };

  const enqueueFocusCompletion = (
    focusLog: Omit<FocusLog, 'id'>,
    summary?: string,
  ): FocusDeferralItem => {
    const item: FocusDeferralItem = {
      id: createId(),
      enqueuedAt: now(),
      focusLog: cloneItem(focusLog),
      ...(summary ? { summary } : {}),
    };
    queue = [...queue, item];
    notifyChange();
    return cloneItem(item);
  };

  const getPendingItems = (): FocusDeferralItem[] => cloneItem(queue);

  const getPendingCount = (): number => queue.length;

  const flushPendingFocusCompletions = async (): Promise<FlushFocusDeferralResult> => {
    if (activeFlushPromise) {
      return activeFlushPromise;
    }

    activeFlushPromise = (async (): Promise<FlushFocusDeferralResult> => {
      let flushedCount = 0;
      let failedCount = 0;
      const errors: Array<{ itemId: string; error: string }> = [];

      while (queue.length > 0) {
        const head = queue[0]!;
        try {
          await deps.persistFocusSession(cloneItem(head.focusLog));
          const prevLen = queue.length;
          queue = queue.filter((item) => item.id !== head.id);
          if (queue.length !== prevLen) {
            flushedCount += 1;
            notifyChange();
          } else {
            // 若在落库途中被 clear() 清空且新入队了其他条目，按 ID 跳过删错，继续处理后续项
            flushedCount += 1;
          }
        } catch (error) {
          failedCount += 1;
          errors.push({
            itemId: head.id,
            error: error instanceof Error ? error.message : String(error),
          });
          // 保留失败项及后续顺序项，避免乱序或静默丢失
          break;
        }
      }

      await persistChain;
      return {
        flushedCount,
        failedCount,
        remainingItems: cloneItem(queue),
        errors,
      };
    })();

    try {
      return await activeFlushPromise;
    } finally {
      activeFlushPromise = null;
    }
  };

  const clear = (): void => {
    if (queue.length === 0) return;
    queue = [];
    notifyChange();
  };

  return {
    enqueueFocusCompletion,
    getPendingItems,
    getPendingCount,
    flushPendingFocusCompletions,
    clear,
  };
};
