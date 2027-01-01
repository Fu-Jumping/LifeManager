import type { MobilePlatformAdapter } from '@/contracts/MobilePlatformAdapter';

/**
 * A 轨真实平台适配器挂载入口（属于 A 轨独占白名单 `mobile/src/tracks/trackA/**`）。
 * - M0 阶段返回 `null`，运行时自动回退至冻结的 `MockPlatformAdapter`；
 * - M1-A 起由 1 号电脑在此返回真实 `SqlitePlatformAdapter`（并在 M2-A / M3-A 逐步接管 AI 与局域网同步）。
 */
export function createTrackAPlatformAdapter(): MobilePlatformAdapter | null {
  return null;
}
