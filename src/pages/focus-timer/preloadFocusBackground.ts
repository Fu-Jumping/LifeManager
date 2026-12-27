type ProbeListener = (ok: boolean) => void;

type ProbeEntry = {
  promise: Promise<boolean>;
  listeners: Set<ProbeListener>;
};

const inFlightProbes = new Map<string, ProbeEntry>();

const startProbe = (src: string, initialListener?: ProbeListener): ProbeEntry => {
  const listeners = new Set<ProbeListener>();
  if (initialListener) {
    listeners.add(initialListener);
  }
  let resolvePromise!: (ok: boolean) => void;
  const promise = new Promise<boolean>((resolve) => {
    resolvePromise = resolve;
  });

  const entry: ProbeEntry = { promise, listeners };
  inFlightProbes.set(src, entry);

  const img = new Image();
  let settled = false;
  const finish = (ok: boolean) => {
    if (settled) return;
    settled = true;
    inFlightProbes.delete(src);
    img.onload = null;
    img.onerror = null;
    const snapshot = Array.from(listeners);
    listeners.clear();
    for (const listener of snapshot) {
      listener(ok);
    }
    resolvePromise(ok);
  };

  img.onerror = () => finish(false);
  if (typeof img.decode !== 'function') {
    img.onload = () => finish(true);
  }

  img.src = src;

  if (typeof img.decode === 'function') {
    img.decode()
      .then(() => finish(true))
      .catch(() => {
        if (img.complete && img.naturalWidth > 0) {
          finish(true);
        } else {
          finish(false);
        }
      });
  } else if (img.complete && img.naturalWidth > 0) {
    finish(true);
  }

  return entry;
};

/**
 * 共享背景图预加载/预解码去重器（BUG-02）：
 * - 同一 URL 并发请求（useFocusTimerMedia 破损探测 + FocusBackgroundBackdrop 预解码）复用同一个 Image；
 * - 支持同步订阅回调（保留既有同步 onerror 触发语义，避免测试与 UI 多一拍微任务延迟）；
 * - 结束后立即移出 inFlightProbes，保证用户修复文件并重新选择时可再次探测。
 */
export const preloadFocusBackground = (src: string): Promise<boolean> => {
  if (!src) return Promise.resolve(false);
  if (typeof Image === 'undefined') return Promise.resolve(true);
  const existing = inFlightProbes.get(src);
  if (existing) return existing.promise;
  return startProbe(src).promise;
};

export const subscribeFocusBackgroundProbe = (
  src: string,
  listener: ProbeListener,
): (() => void) => {
  if (!src) {
    listener(false);
    return () => undefined;
  }
  if (typeof Image === 'undefined') {
    listener(true);
    return () => undefined;
  }
  const existing = inFlightProbes.get(src);
  if (existing) {
    existing.listeners.add(listener);
    return () => {
      existing.listeners.delete(listener);
    };
  }
  const entry = startProbe(src, listener);
  return () => {
    entry.listeners.delete(listener);
  };
};
