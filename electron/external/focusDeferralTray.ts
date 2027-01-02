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
  maxRetriesPerItem?: number;
  onItemQuarantined?: (item: FocusDeferralItem, error: string) => void;
}

export interface FlushFocusDeferralResult {
  flushedCount: number;
  flushedItems: FocusDeferralItem[];
  failedCount: number;
  remainingItems: FocusDeferralItem[];
  errors: Array<{ itemId: string; error: string }>;
}

export interface FocusDeferralTray {
  enqueueFocusCompletion: (
    focusLog: Omit<FocusLog, 'id'>,
    summary?: string,
  ) => FocusDeferralItem;
  removeDeferredItem?: (itemId: string) => void;
  waitForPersistence?: () => Promise<boolean>;
  getPendingItems: () => FocusDeferralItem[];
  getPendingCount: () => number;
  flushPendingFocusCompletions: () => Promise<FlushFocusDeferralResult>;
  clear: () => void;
}

interface QuarantinedFocusDeferralEntry {
  item: FocusDeferralItem;
  error: string;
  quarantinedAt: string;
}

const MAX_QUARANTINED_ENTRIES = 100;

const cloneItem = <T>(value: T): T => structuredClone(value);

const backupCorruptFile = (filePath: string, reason: unknown): void => {
  console.error(`[focusDeferralTray] persisted file corrupted (${filePath}):`, reason);
  try {
    if (fs.existsSync(filePath)) {
      fs.renameSync(filePath, `${filePath}.corrupt-${Date.now()}`);
    }
  } catch (renameErr) {
    console.error(`[focusDeferralTray] failed to archive corrupt file (${filePath}):`, renameErr);
  }
};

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
      backupCorruptFile(persistPath, 'root value is not an array');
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
  } catch (error) {
    backupCorruptFile(persistPath, error);
    return [];
  }
};

const loadPersistedQuarantine = (
  quarantinePath?: string,
): QuarantinedFocusDeferralEntry[] => {
  if (!quarantinePath) {
    return [];
  }
  try {
    if (!fs.existsSync(quarantinePath)) {
      return [];
    }
    const raw = fs.readFileSync(quarantinePath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      backupCorruptFile(quarantinePath, 'root value is not an array');
      return [];
    }
    return parsed
      .filter(
        (entry): entry is QuarantinedFocusDeferralEntry =>
          Boolean(entry)
          && typeof entry === 'object'
          && Boolean((entry as QuarantinedFocusDeferralEntry).item)
          && typeof (entry as QuarantinedFocusDeferralEntry).item === 'object'
          && typeof (entry as QuarantinedFocusDeferralEntry).error === 'string',
      )
      .slice(-MAX_QUARANTINED_ENTRIES);
  } catch (error) {
    backupCorruptFile(quarantinePath, error);
    return [];
  }
};

export const createFocusDeferralTray = (
  deps: FocusDeferralTrayDeps,
): FocusDeferralTray => {
  const createId = deps.createId ?? (() => randomUUID());
  const now = deps.now ?? (() => new Date().toISOString());
  const maxRetriesPerItem = Math.max(1, Math.floor(deps.maxRetriesPerItem ?? 3));
  const quarantinePath = deps.persistPath ? `${deps.persistPath}.quarantine.json` : undefined;

  let queue: FocusDeferralItem[] = loadPersistedQueue(deps.persistPath);
  const quarantinedEntries: QuarantinedFocusDeferralEntry[] =
    loadPersistedQuarantine(quarantinePath);
  const failureCounts = new Map<string, number>();
  let activeFlushPromise: Promise<FlushFocusDeferralResult> | null = null;
  let persistChain: Promise<void> = Promise.resolve();
  let quarantineChain: Promise<void> = Promise.resolve();
  let persistSeq = 0;
  let quarantineSeq = 0;
  let lastPersistOk = true;
  let lastQuarantineOk = true;

  const persistQueueBestEffort = () => {
    const persistPath = deps.persistPath;
    if (!persistPath) {
      lastPersistOk = true;
      return;
    }
    const seq = ++persistSeq;
    persistChain = persistChain
      .then(async () => {
        if (seq !== persistSeq) {
          return;
        }
        const liveQueue = queue;
        if (liveQueue.length === 0) {
          await fs.promises.rm(persistPath, { force: true });
          lastPersistOk = true;
          return;
        }
        const snapshot = JSON.stringify(liveQueue, null, 2);
        await atomicWriteFileSafe(persistPath, snapshot, { mode: 0o600 });
        lastPersistOk = true;
      })
      .catch((error) => {
        lastPersistOk = false;
        console.error('[focusDeferralTray] persist failed:', error);
      });
  };

  const waitForPersistence = async (): Promise<boolean> => {
    let currentPersist: Promise<void>;
    let currentQuarantine: Promise<void>;
    do {
      currentPersist = persistChain;
      currentQuarantine = quarantineChain;
      await Promise.all([currentPersist, currentQuarantine]);
    } while (currentPersist !== persistChain || currentQuarantine !== quarantineChain);
    return lastPersistOk && lastQuarantineOk;
  };

  const removeDeferredItem = (itemId: string): void => {
    failureCounts.delete(itemId);
    const prevLen = queue.length;
    queue = queue.filter((item) => item.id !== itemId);
    if (queue.length !== prevLen) {
      notifyChange();
    }
  };

  const scheduleQuarantinePersist = () => {
    if (!quarantinePath) {
      lastQuarantineOk = true;
      return;
    }
    const seq = ++quarantineSeq;
    quarantineChain = quarantineChain
      .then(async () => {
        if (seq !== quarantineSeq) {
          return;
        }
        if (quarantinedEntries.length === 0) {
          await fs.promises.rm(quarantinePath, { force: true });
          lastQuarantineOk = true;
          return;
        }
        const snapshot = JSON.stringify(quarantinedEntries, null, 2);
        await atomicWriteFileSafe(quarantinePath, snapshot, { mode: 0o600 });
        lastQuarantineOk = true;
      })
      .catch((error) => {
        lastQuarantineOk = false;
        console.error('[focusDeferralTray] quarantine persist failed:', error);
      });
  };

  const persistQuarantineBestEffort = (entry: QuarantinedFocusDeferralEntry) => {
    quarantinedEntries.push(entry);
    while (quarantinedEntries.length > MAX_QUARANTINED_ENTRIES) {
      quarantinedEntries.shift();
    }
    scheduleQuarantinePersist();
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
      const flushedItems: FocusDeferralItem[] = [];
      const errors: Array<{ itemId: string; error: string }> = [];

      do {
        while (queue.length > 0) {
          const head = queue[0]!;
          try {
            await deps.persistFocusSession(cloneItem(head.focusLog));
            failureCounts.delete(head.id);
            flushedItems.push(cloneItem(head));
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
            const errorMessage = error instanceof Error ? error.message : String(error);
            failedCount += 1;
            errors.push({
              itemId: head.id,
              error: errorMessage,
            });
            if (!queue.some((item) => item.id === head.id)) {
              // 若失败途中已被移除或清空，不再累计失败计数或误入隔离区
              failureCounts.delete(head.id);
              break;
            }
            const nextFailures = (failureCounts.get(head.id) ?? 0) + 1;
            failureCounts.set(head.id, nextFailures);
            if (nextFailures < maxRetriesPerItem) {
              // 保留失败项及后续顺序项，避免乱序或静默丢失
              break;
            }
            // 连续失败达到阈值，移入隔离区并继续冲刷后续有效记录
            failureCounts.delete(head.id);
            queue = queue.filter((item) => item.id !== head.id);
            const quarantinedItem = cloneItem(head);
            console.error(
              `[focusDeferralTray] 专注延后记录 ${head.id} 连续 ${nextFailures} 次入库失败，已隔离: ${errorMessage}`,
            );
            try {
              deps.onItemQuarantined?.(cloneItem(head), errorMessage);
            } catch {
              // Ignore quarantine hook failures
            }
            persistQuarantineBestEffort({
              item: quarantinedItem,
              error: errorMessage,
              quarantinedAt: now(),
            });
            notifyChange();
          }
        }

        await Promise.all([persistChain, quarantineChain]);
      } while (failedCount === 0 && queue.length > 0);

      return {
        flushedCount,
        flushedItems,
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
    failureCounts.clear();
    const hadQuarantine = quarantinedEntries.length > 0;
    quarantinedEntries.length = 0;
    if (hadQuarantine || quarantinePath) {
      scheduleQuarantinePersist();
    }
    if (queue.length === 0) return;
    queue = [];
    notifyChange();
  };

  return {
    enqueueFocusCompletion,
    removeDeferredItem,
    waitForPersistence,
    getPendingItems,
    getPendingCount,
    flushPendingFocusCompletions,
    clear,
  };
};
