export type StartupPreloadPriority = 'high' | 'background';

export interface StartupPreloadOptions {
  priority?: StartupPreloadPriority;
  delayMs?: number;
  concurrency?: number;
}

type StartupPreloadTask = () => unknown | Promise<unknown>;

interface StartupPreloadEntry {
  task: StartupPreloadTask;
  priority: StartupPreloadPriority;
  concurrency: number;
  cancelled: boolean;
}

const queuedTasks: Record<StartupPreloadPriority, StartupPreloadEntry[]> = {
  high: [],
  background: [],
};
const runningTaskCounts: Record<StartupPreloadPriority, number> = {
  high: 0,
  background: 0,
};

const normalizeConcurrency = (value: number | undefined): number => (
  Number.isFinite(value) && Number(value) > 0 ? Math.floor(Number(value)) : 2
);

const pump = (priority: StartupPreloadPriority): void => {
  const queue = queuedTasks[priority];
  while (queue.length > 0) {
    const nextEntry = queue[0];
    if (!nextEntry || nextEntry.cancelled) {
      queue.shift();
      continue;
    }
    if (runningTaskCounts[priority] >= nextEntry.concurrency) {
      return;
    }

    queue.shift();
    nextEntry.cancelled = true;
    runningTaskCounts[priority] += 1;
    void Promise.resolve()
      .then(() => nextEntry.task())
      .catch(() => undefined)
      .finally(() => {
        runningTaskCounts[priority] -= 1;
        pump(priority);
      });
  }
};

const scheduleTaskOnHost = (
  task: () => void,
  priority: StartupPreloadPriority,
  delayMs: number,
): (() => void) => {
  const schedulerApi = (
    globalThis as typeof globalThis & {
      scheduler?: {
        postTask?: (
          callback: () => void,
          options?: { priority?: 'user-blocking' | 'user-visible' | 'background'; delay?: number; signal?: AbortSignal },
        ) => Promise<unknown>;
      };
    }
  ).scheduler;

  if (schedulerApi?.postTask) {
    const controller = new AbortController();
    schedulerApi.postTask(task, {
      priority: priority === 'high' ? 'user-blocking' : 'background',
      signal: controller.signal,
      ...(delayMs > 0 ? { delay: delayMs } : {}),
    }).catch(() => undefined);
    return () => controller.abort();
  }

  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    if (delayMs > 0) {
      let cancelled = false;
      let idleCallbackId: number | null = null;
      const timerId = window.setTimeout(() => {
        if (cancelled) return;
        idleCallbackId = window.requestIdleCallback(task, { timeout: 1 });
      }, delayMs);
      return () => {
        cancelled = true;
        window.clearTimeout(timerId);
        if (idleCallbackId !== null) {
          window.cancelIdleCallback(idleCallbackId);
        }
      };
    }
    const idleCallbackId = window.requestIdleCallback(task, {
      timeout: 1,
    });
    return () => window.cancelIdleCallback(idleCallbackId);
  }

  const timerId = window.setTimeout(task, delayMs);
  return () => window.clearTimeout(timerId);
};

export const scheduleStartupPreload = (
  task: StartupPreloadTask,
  options: StartupPreloadOptions = {},
): (() => void) => {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return () => undefined;
  }

  const priority = options.priority ?? 'background';
  const delayMs = Math.max(0, options.delayMs ?? 0);
  const concurrency = normalizeConcurrency(options.concurrency);
  const entry: StartupPreloadEntry = {
    task,
    priority,
    concurrency,
    cancelled: false,
  };

  const runner = () => {
    if (entry.cancelled) return;
    const queue = queuedTasks[priority];
    if (runningTaskCounts[priority] >= entry.concurrency) {
      queue.push(entry);
      return;
    }

    entry.cancelled = true;
    runningTaskCounts[priority] += 1;
    void Promise.resolve()
      .then(() => task())
      .catch(() => undefined)
      .finally(() => {
        runningTaskCounts[priority] -= 1;
        pump(priority);
      });
  };

  const cancelHostTask = scheduleTaskOnHost(runner, priority, delayMs);

  return () => {
    entry.cancelled = true;
    const queuedIndex = queuedTasks[priority].indexOf(entry);
    if (queuedIndex >= 0) {
      queuedTasks[priority].splice(queuedIndex, 1);
    }
    cancelHostTask();
  };
};

export const preloadImage = (
  url: string,
  options: StartupPreloadOptions = {},
): (() => void) => {
  let disposed = false;
  let linkEl: HTMLLinkElement | null = null;

  const cleanup = scheduleStartupPreload(() => {
    if (disposed) return;

    const link = document.createElement('link');
    link.setAttribute('rel', 'preload');
    link.setAttribute('as', 'image');
    link.href = url;
    document.head.appendChild(link);
    linkEl = link;
  }, options);

  return () => {
    disposed = true;
    linkEl?.remove();
    linkEl = null;
    cleanup();
  };
};

export const resetStartupPreloadForTests = (): void => {
  queuedTasks.high.length = 0;
  queuedTasks.background.length = 0;
  runningTaskCounts.high = 0;
  runningTaskCounts.background = 0;
};
