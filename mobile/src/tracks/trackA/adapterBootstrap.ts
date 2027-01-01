import {
  MOBILE_ANCHOR_DATE,
  type MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import {
  createSqlitePlatformAdapter,
  type SqlitePlatformAdapterHandle,
} from '@/storage/sqlitePlatformAdapter';

let singletonAdapter: SqlitePlatformAdapterHandle | null = null;

/**
 * A 轨真实平台适配器挂载入口（属于 A 轨独占白名单 `mobile/src/tracks/trackA/**`）。
 * - M1-A 起返回基于 SQLite 行级存储引擎的 `SqlitePlatformAdapter`（`mode: 'sqlite'`）。
 */
export function createTrackAPlatformAdapter(): MobilePlatformAdapter | null {
  if (!singletonAdapter) {
    singletonAdapter = createSqlitePlatformAdapter({
      anchorDate: MOBILE_ANCHOR_DATE,
      isDemoSandbox: true,
      seedDemoData: true,
    });
  }
  return singletonAdapter;
}
