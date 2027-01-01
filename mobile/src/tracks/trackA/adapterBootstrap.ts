import {
  MOBILE_ANCHOR_DATE,
  type MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import { createMobileAgentRuntime } from '@/ai/mobileAgentRuntime';
import { createMobileLanSyncClient } from '@/sync/lanSyncClient';
import { createMobileZipBackupService } from '@/sync/zipBackupService';
import {
  createSqlitePlatformAdapter,
  type SqlitePlatformAdapterHandle,
} from '@/storage/sqlitePlatformAdapter';

let singletonAdapter: SqlitePlatformAdapterHandle | null = null;

/**
 * A 轨真实平台适配器挂载入口（属于 A 轨独占白名单 `mobile/src/tracks/trackA/**`）。
 * - M1-A 起返回基于 SQLite 行级存储引擎的 `SqlitePlatformAdapter`（`mode: 'sqlite'`）。
 * - M2-A 起挂载真实移动端 AI 智能体运行时（`createMobileAgentRuntime`）。
 * - M3-A 起挂载局域网双向同步客户端（`createMobileLanSyncClient`）与离线 ZIP 备份服务（`createMobileZipBackupService`）。
 */
export function createTrackAPlatformAdapter(): MobilePlatformAdapter | null {
  if (!singletonAdapter) {
    let runtime: ReturnType<typeof createMobileAgentRuntime> | null = null;
    let lanSync: ReturnType<typeof createMobileLanSyncClient> | null = null;
    let zipBackup: ReturnType<typeof createMobileZipBackupService> | null = null;
    let initReady: Promise<void> | null = null;

    const ensureReadyInternals = async () => {
      if (!singletonAdapter) {
        throw new Error('SQLite 平台适配器尚未初始化完成');
      }
      if (!initReady) {
        initReady = singletonAdapter.ensureReady().catch((err) => {
          initReady = null;
          throw err;
        });
      }
      await initReady;
      return singletonAdapter.getInternals();
    };

    const ensureReadyRuntime = async () => {
      const internals = await ensureReadyInternals();
      if (!runtime) {
        runtime = createMobileAgentRuntime({
          internals,
          anchorDate: MOBILE_ANCHOR_DATE,
        });
      }
      return runtime;
    };

    const ensureReadyLanSync = async () => {
      const internals = await ensureReadyInternals();
      if (!lanSync) {
        lanSync = createMobileLanSyncClient({
          internals,
          anchorDate: MOBILE_ANCHOR_DATE,
          now: () => new Date().toISOString(),
        });
      }
      return lanSync;
    };

    const ensureReadyZipBackup = async () => {
      const internals = await ensureReadyInternals();
      if (!zipBackup) {
        zipBackup = createMobileZipBackupService({
          internals,
          anchorDate: MOBILE_ANCHOR_DATE,
        });
      }
      return zipBackup;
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

    const syncDelegate: MobilePlatformAdapter['sync'] = {
      getStatus: async () => (await ensureReadyLanSync()).getStatus(),
      pairWithQrPayload: async (qrPayload, options) =>
        (await ensureReadyLanSync()).pairWithQrPayload(qrPayload, options),
      pairWithCode: async (hostUrl, pairingCode, options) =>
        (await ensureReadyLanSync()).pairWithCode(hostUrl, pairingCode, options),
      syncNow: async () => (await ensureReadyLanSync()).syncNow(),
      exportBackupZip: async () => (await ensureReadyZipBackup()).exportBackupZip(),
      importBackupZip: async (fileUri) =>
        (await ensureReadyZipBackup()).importBackupZip(fileUri),
    };

    singletonAdapter = createSqlitePlatformAdapter({
      anchorDate: MOBILE_ANCHOR_DATE,
      isDemoSandbox: false,
      seedDemoData: true,
      aiDelegate,
      syncDelegate,
    });
  }
  return singletonAdapter;
}
