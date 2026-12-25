interface PendingStartupGate {
  adopted: boolean;
  resolve: () => void;
  promise: Promise<void>;
}

let startupReadinessPromise: Promise<void> = Promise.resolve();
let activePendingGate: PendingStartupGate | null = null;

/**
 * 在异步预热模块加载完成前同步占位，防止主界面先于预热模块挂载时误以为启动已就绪。
 * 返回一个仅在尚未被真实 `registerStartupReadiness` 接管时才生效的兜底释放函数。
 */
export const registerPendingStartupReadiness = (): (() => void) => {
  const previousGate = activePendingGate;
  let resolveGate!: () => void;
  const promise = new Promise<void>((resolve) => {
    resolveGate = resolve;
  });

  const gate: PendingStartupGate = {
    adopted: false,
    resolve: resolveGate,
    promise,
  };

  activePendingGate = gate;
  startupReadinessPromise = promise;

  if (previousGate && !previousGate.adopted) {
    previousGate.adopted = true;
    void promise.then(previousGate.resolve, previousGate.resolve);
  }

  return () => {
    if (gate.adopted) return;
    gate.adopted = true;
    if (activePendingGate === gate) {
      activePendingGate = null;
      startupReadinessPromise = Promise.resolve();
    }
    gate.resolve();
  };
};

export const registerStartupReadiness = (promise: Promise<unknown>): void => {
  const nextPromise = Promise.resolve(promise).then(() => undefined);
  startupReadinessPromise = nextPromise;

  const pendingGate = activePendingGate;
  if (pendingGate) {
    pendingGate.adopted = true;
    activePendingGate = null;
    void nextPromise.then(pendingGate.resolve, pendingGate.resolve);
  }
};

export const getStartupReadiness = (): Promise<void> => startupReadinessPromise;

export const resetStartupReadinessForTests = (): void => {
  activePendingGate = null;
  startupReadinessPromise = Promise.resolve();
};
