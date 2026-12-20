import { randomUUID } from 'node:crypto';
import type { FocusDeferralItem } from '../../src/shared/externalAgentTypes';
import type { FocusLog } from '../../src/types';

export interface FocusDeferralTrayDeps {
  persistFocusSession: (log: Omit<FocusLog, 'id'>) => Promise<void>;
  createId?: () => string;
  now?: () => string;
  onChange?: (items: FocusDeferralItem[]) => void;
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

export const createFocusDeferralTray = (
  deps: FocusDeferralTrayDeps,
): FocusDeferralTray => {
  const createId = deps.createId ?? (() => randomUUID());
  const now = deps.now ?? (() => new Date().toISOString());

  let queue: FocusDeferralItem[] = [];
  let activeFlushPromise: Promise<FlushFocusDeferralResult> | null = null;

  const notifyChange = () => {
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
          queue = queue.slice(1);
          flushedCount += 1;
          notifyChange();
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
