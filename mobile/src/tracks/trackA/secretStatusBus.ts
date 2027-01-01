type BusListener = () => void;

const secretListeners = new Set<BusListener>();
const demoOverrideListeners = new Set<BusListener>();

let demoModeOverride = false;

function notifyListeners(listeners: Set<BusListener>): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // 隔离单个订阅者的异常，避免影响其余界面刷新。
    }
  }
}

/** 订阅 AI 密钥状态变更事件（保存、清除或局域网导入后触发）。 */
export function subscribeSecretChange(listener: BusListener): () => void {
  secretListeners.add(listener);
  return () => {
    secretListeners.delete(listener);
  };
}

/** 广播 AI 密钥状态已变更。 */
export function emitSecretChange(): void {
  notifyListeners(secretListeners);
}

/** 读取用户手动开启的免密钥演示模式开关覆盖值。 */
export function getDemoModeOverride(): boolean {
  return demoModeOverride;
}

/** 更新免密钥演示模式覆盖值并通知订阅页面。 */
export function setDemoModeOverride(next: boolean): void {
  if (demoModeOverride === next) {
    return;
  }
  demoModeOverride = next;
  notifyListeners(demoOverrideListeners);
}

/** 订阅免密钥演示模式开关变更。 */
export function subscribeDemoModeOverride(listener: BusListener): () => void {
  demoOverrideListeners.add(listener);
  return () => {
    demoOverrideListeners.delete(listener);
  };
}
