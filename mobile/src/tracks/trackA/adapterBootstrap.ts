import {
  MOBILE_ANCHOR_DATE,
  type MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import { createMobileAgentRuntime } from '@/ai/mobileAgentRuntime';
import {
  createSqlitePlatformAdapter,
  type SqlitePlatformAdapterHandle,
} from '@/storage/sqlitePlatformAdapter';

let singletonAdapter: SqlitePlatformAdapterHandle | null = null;

/**
 * A 轨真实平台适配器挂载入口（属于 A 轨独占白名单 `mobile/src/tracks/trackA/**`）。
 * - M1-A 起返回基于 SQLite 行级存储引擎的 `SqlitePlatformAdapter`（`mode: 'sqlite'`）。
 * - M2-A 起挂载真实移动端 AI 智能体运行时（`createMobileAgentRuntime`）。
 */
export function createTrackAPlatformAdapter(): MobilePlatformAdapter | null {
  if (!singletonAdapter) {
    let runtime: ReturnType<typeof createMobileAgentRuntime> | null = null;
    let initReady: Promise<void> | null = null;

    const ensureReadyRuntime = async () => {
      if (!singletonAdapter) {
        throw new Error('SQLite 平台适配器尚未初始化完成');
      }
      if (!initReady) {
        initReady = singletonAdapter.db.getSnapshot().then(() => undefined);
      }
      await initReady;
      if (!runtime) {
        runtime = createMobileAgentRuntime({
          internals: singletonAdapter.getInternals(),
          anchorDate: MOBILE_ANCHOR_DATE,
        });
      }
      return runtime;
    };

    const aiDelegate: MobilePlatformAdapter['ai'] = {
      runTurn: async (input, onStream) => (await ensureReadyRuntime()).runTurn(input, onStream),
      resumePending: async (input, onStream) =>
        (await ensureReadyRuntime()).resumePending(input, onStream),
      rejectPending: async (runId, reason) =>
        (await ensureReadyRuntime()).rejectPending(runId, reason),
      undoAction: async (undoToken, force) =>
        (await ensureReadyRuntime()).undoAction(undoToken, force),
      listPendingRuns: async (sessionId) =>
        (await ensureReadyRuntime()).listPendingRuns(sessionId),
      getMemoryCenterSnapshot: async (query) =>
        (await ensureReadyRuntime()).getMemoryCenterSnapshot(query),
      upsertProfileField: async (req) =>
        (await ensureReadyRuntime()).upsertProfileField(req),
      setProfileFieldLock: async (fieldKey, locked) =>
        (await ensureReadyRuntime()).setProfileFieldLock(fieldKey, locked),
      resolveProfileProposal: async (proposalId, decision, editedValue) =>
        (await ensureReadyRuntime()).resolveProfileProposal(proposalId, decision, editedValue),
      updateMemoryItem: async (id, patch) =>
        (await ensureReadyRuntime()).updateMemoryItem(id, patch),
      forgetMemoryItem: async (id) =>
        (await ensureReadyRuntime()).forgetMemoryItem(id),
      correlatePatterns: async (days) =>
        (await ensureReadyRuntime()).correlatePatterns(days),
      getEnergyBudget: async (date) =>
        (await ensureReadyRuntime()).getEnergyBudget(date),
    };

    singletonAdapter = createSqlitePlatformAdapter({
      anchorDate: MOBILE_ANCHOR_DATE,
      isDemoSandbox: true,
      seedDemoData: true,
      aiDelegate,
    });
  }
  return singletonAdapter;
}
