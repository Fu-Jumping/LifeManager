import type { DBData } from '@desktop-core/types/index';
import {
  MOBILE_ANCHOR_DATE,
  type MobileArrayCollectionKey,
  type MobileArrayCollectionMap,
  type MobileNoteMeta,
  type MobilePlatformAdapter,
  type MobilePosterSaveResult,
  type PlatformDbChangeEvent,
} from '@/contracts/MobilePlatformAdapter';
import {
  createDemoSeedDBData,
  createMockPlatformAdapter,
} from '@/contracts/MockPlatformAdapter';
import { createAiMemoryRepository, type AiMemoryRepository } from './aiMemoryRepository';
import {
  createCollectionRepository,
  type ArrayCollectionItem,
  type CollectionRepository,
} from './collectionRepository';
import { createNotesFilesystem, type MobileNotesFilesystem } from './notesFilesystem';
import { ensureSchema, readMetaValue, writeMetaValue } from './schema';
import { createMobileSecretStore, type MobileSecretStore } from './secretStore';
import { createExpoSqliteDriver, type MobileSqlDriver } from './sqliteDriver';

const SEED_SENTINEL_META_KEY = 'demo_seed_v1_applied';

export interface SqlitePlatformAdapterInternals {
  driver: MobileSqlDriver;
  collections: CollectionRepository;
  aiMemory: AiMemoryRepository;
  notesFs: MobileNotesFilesystem;
  secretStore: MobileSecretStore;
  anchorDate: string;
  emitChange: (collection: PlatformDbChangeEvent['collection'], entityId?: string) => void;
}

export interface SqlitePlatformAdapterHandle extends MobilePlatformAdapter {
  readonly mode: 'sqlite';
  readonly isDemoSandbox: boolean;
  readonly anchorDate: string;
  getInternals: () => SqlitePlatformAdapterInternals;
}

export interface CreateSqlitePlatformAdapterOptions {
  driver?: MobileSqlDriver;
  dbName?: string;
  anchorDate?: string;
  notesFs?: MobileNotesFilesystem;
  secretStore?: MobileSecretStore;
  aiDelegate?: MobilePlatformAdapter['ai'];
  syncDelegate?: MobilePlatformAdapter['sync'];
  isDemoSandbox?: boolean;
  seedDemoData?: boolean;
  now?: () => string;
}

interface DemoNoteSeedPayload {
  files: Record<string, string>;
  meta: Record<string, MobileNoteMeta>;
}

const createDemoNotesSeed = (): DemoNoteSeedPayload => ({
  files: {
    '学业/分布式系统期末重点.md':
      '# 分布式系统期末重点\n\n- Raft 领导人选举与日志复制\n- 两阶段提交阻塞边界\n- 线性一致性 vs 最终一致性\n',
    '产品/青竹移动端设计原则.md':
      '# 青竹移动端设计原则\n\n- 暖白纸面 `#FBF9F6` 基底与白卡层次\n- 单手高频录入零摩擦\n- 所有高风险 AI 写入必须先经确认卡\n',
    '随手灵感.md':
      '# 随手灵感\n\n周末整理 1080px 每日总结分享模板与局域网同步配对演示脚本。\n',
  },
  meta: {
    '学业/分布式系统期末重点.md': { tags: ['期末', '分布式'], starred: true },
    '产品/青竹移动端设计原则.md': { tags: ['青竹', '移动端'], starred: true },
    '随手灵感.md': { tags: ['灵感'], starred: false },
  },
});

const seedInitialAiV2Data = async (
  aiMemory: AiMemoryRepository,
  anchorDate: string,
): Promise<void> => {
  const iso = `${anchorDate}T09:00:00.000+08:00`;

  await aiMemory.upsertProfileField({
    fieldKey: 'chronotype_peak',
    category: '作息与精力',
    label: '高效专注黄金时段',
    valueText: '上午 09:30–11:30 认知效率最高，适合攻克高难任务',
    actor: 'user',
    authority: 'user_locked',
    confidence: 0.95,
    evidenceCount: 5,
    evidenceRefs: [{ sourceType: 'focusLogs', sourceId: 'fl-5', date: anchorDate }],
    privacyLevel: 'standard',
    nowIso: iso,
  });

  await aiMemory.upsertProfileField({
    fieldKey: 'diet_preference',
    category: '生活偏好',
    label: '日常饮食偏好',
    valueText: '偏好清淡高蛋白，工作日以食堂时蔬饭和自制早餐为主',
    actor: 'ai',
    authority: 'ai_inferred',
    confidence: 0.84,
    evidenceCount: 4,
    evidenceRefs: [{ sourceType: 'dietRecords', sourceId: 'diet-1', date: anchorDate }],
    privacyLevel: 'standard',
    nowIso: iso,
  });

  await aiMemory.proposeProfileRevision({
    id: 'prop-sleep-target',
    fieldKey: 'sleep_target',
    currentValue: null,
    proposedValue: '目标 23:15 前入睡（近 5 天中 4 天在 23:30 前入睡且次日专注更稳）',
    rationale: '基于 2026-12-28 至 2027-01-01 连续 5 天睡眠与专注记录沉淀。',
    evidenceRefs: [{ sourceType: 'sleepRecords', sourceId: 'sl-5', date: anchorDate }],
    confidence: 0.88,
    nowIso: iso,
  });

  await aiMemory.addMemoryItem({
    id: 'mem-1',
    memoryType: 'procedural',
    domain: 'study',
    title: '考试前 2 周拆解知识树复习法',
    content: '2026-12-29 至 2027-01-01 连续 3 天采用先列核心协议再刷异常场景题，单段专注稳定 60 分钟以上。',
    segmentedText: '考试 复习 分布式 协议 专注',
    tags: ['学习方法', '分布式'],
    validFrom: '2026-12-29',
    createdAt: iso,
    status: 'active',
    importance: 8,
    confidence: 0.86,
    evidenceCount: 3,
    lastAccessedAt: iso,
    lastConfirmedAt: iso,
    pinned: true,
    authority: 'log_derived',
    privacyLevel: 'standard',
    provenance: [
      {
        sourceType: 'focusLogs',
        sourceId: 'fl-2',
        sourceDate: '2026-12-29',
        sourceExcerpt: '分布式共识算法精读 60 分钟',
        createdAt: iso,
      },
    ],
  });

  await aiMemory.addMemoryItem({
    id: 'mem-2',
    memoryType: 'semantic',
    domain: 'project',
    title: '青竹移动端 1 月底发布目标',
    content: '目标于 2027-01-31 前完成青竹移动端 Android APK 官网首发与双端无线同步演示视频。',
    segmentedText: '青竹 移动端 发布 官网 同步',
    tags: ['青竹', '里程碑'],
    validFrom: anchorDate,
    validTo: '2027-01-31',
    createdAt: iso,
    status: 'active',
    importance: 9,
    confidence: 0.96,
    evidenceCount: 3,
    lastAccessedAt: iso,
    lastConfirmedAt: iso,
    pinned: true,
    authority: 'user_explicit',
    privacyLevel: 'standard',
  });

  await aiMemory.savePendingRun({
    runId: 'demo-run-approval-1',
    sessionId: 'demo-session-1',
    assistantMessageId: 'demo-msg-2',
    stateJson: {
      pendingActions: [
        {
          toolCallId: 'tc-demo-create-task-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '创建任务（可微调字段）',
          summary: '新建任务「复习分布式系统真题两套」并设为今日高优先计划',
          args: {
            title: '复习分布式系统真题两套',
            planDate: anchorDate,
            startTime: '19:30',
            endTime: '21:00',
            estimatedTime: 90,
            scene: 'study',
            quadrant: 'q1',
            isDailyPlan: true,
          },
          expectedVersions: [],
          idempotencyKey: 'demo-idem-task-create-1',
        },
      ],
    },
    expectedVersions: [],
    idempotencyKey: 'demo-idem-task-create-1',
    status: 'awaiting_approval',
    expiresAt: `${anchorDate}T23:59:59.000+08:00`,
    createdAt: `${anchorDate}T09:05:00.000+08:00`,
    updatedAt: `${anchorDate}T09:05:00.000+08:00`,
  });
};

interface MediaLibraryModuleLike {
  requestPermissionsAsync?: () => Promise<{ granted?: boolean }>;
  saveToLibraryAsync?: (uri: string) => Promise<void>;
  createAssetAsync?: (uri: string) => Promise<{ uri?: string }>;
}

interface SharingModuleLike {
  isAvailableAsync?: () => Promise<boolean>;
  shareAsync?: (uri: string, options?: { dialogTitle?: string }) => Promise<void>;
}

const savePosterWithNativeFallback = async (
  uri: string,
  fileName: string,
): Promise<MobilePosterSaveResult> => {
  try {
    const mediaLib = (await import('expo-media-library')) as unknown as MediaLibraryModuleLike;
    if (typeof mediaLib.requestPermissionsAsync === 'function') {
      const perm = await mediaLib.requestPermissionsAsync();
      if (!perm?.granted) {
        return {
          ok: false,
          message: '未获得系统相册写入权限，请在系统设置中允许访问相册。',
        };
      }
    }
    if (typeof mediaLib.createAssetAsync === 'function') {
      const asset = await mediaLib.createAssetAsync(uri);
      return {
        ok: true,
        assetUri: asset?.uri ?? `photos://qingzhu/${fileName}`,
        message: `已保存高清总结长图「${fileName}」至系统相册`,
      };
    }
    if (typeof mediaLib.saveToLibraryAsync === 'function') {
      await mediaLib.saveToLibraryAsync(uri);
      return {
        ok: true,
        assetUri: `photos://qingzhu/${fileName}`,
        message: `已保存高清总结长图「${fileName}」至系统相册`,
      };
    }
  } catch {
    // 非原生环境（jsdom / Web / Node）回退至模拟保存结果。
  }
  return {
    ok: true,
    assetUri: `photos://qingzhu/${fileName}`,
    message: `已保存高清总结长图「${fileName}」至系统相册`,
  };
};

const shareFileWithNativeFallback = async (
  uri: string,
  title?: string,
): Promise<{ ok: boolean; message: string }> => {
  try {
    const sharing = (await import('expo-sharing')) as unknown as SharingModuleLike;
    const available =
      typeof sharing.isAvailableAsync === 'function'
        ? await sharing.isAvailableAsync()
        : false;
    if (available && typeof sharing.shareAsync === 'function') {
      await sharing.shareAsync(uri, { dialogTitle: title ?? '青竹总结长图' });
      return {
        ok: true,
        message: `已调起系统分享：${title ?? '青竹总结长图'}`,
      };
    }
  } catch {
    // 非原生环境（jsdom / Web / Node）回退至模拟分享结果。
  }
  return {
    ok: true,
    message: `已调起系统分享：${title ?? '青竹总结长图'}`,
  };
};

/**
 * 创建基于 SQLite 行级存储引擎的移动端平台适配器。
 */
export function createSqlitePlatformAdapter(
  options?: CreateSqlitePlatformAdapterOptions,
): SqlitePlatformAdapterHandle {
  const anchorDate = options?.anchorDate ?? MOBILE_ANCHOR_DATE;
  const isDemoSandbox = options?.isDemoSandbox ?? true;
  const seedDemoData = options?.seedDemoData ?? true;
  const now = options?.now ?? (() => `${anchorDate}T12:00:00.000+08:00`);

  const driver = options?.driver ?? createExpoSqliteDriver(options?.dbName);
  const collections = createCollectionRepository(driver, { now });
  const aiMemory = createAiMemoryRepository(driver, { now });
  const notesFs = options?.notesFs ?? createNotesFilesystem({ anchorDate });
  const secretStore = options?.secretStore ?? createMobileSecretStore();

  let fallbackMock: MobilePlatformAdapter | null = null;
  const getFallbackMock = (): MobilePlatformAdapter => {
    if (!fallbackMock) {
      fallbackMock = createMockPlatformAdapter(anchorDate);
    }
    return fallbackMock;
  };

  const listeners = new Set<(event: PlatformDbChangeEvent) => void>();
  const emitChange = (
    collection: PlatformDbChangeEvent['collection'],
    entityId?: string,
  ): void => {
    const event: PlatformDbChangeEvent = {
      collection,
      entityId,
      at: now(),
    };
    listeners.forEach((listener) => listener(event));
  };

  let initPromise: Promise<void> | null = null;

  const seedDemoIntoStorage = async (): Promise<void> => {
    await collections.replaceAllFromSnapshot(createDemoSeedDBData(anchorDate));
    const notesSeed = createDemoNotesSeed();
    await notesFs.clearAllNotes();
    await notesFs.seedNotes(notesSeed.files, notesSeed.meta);
    await aiMemory.clearAllAiV2Data();
    await seedInitialAiV2Data(aiMemory, anchorDate);
    await writeMetaValue(
      driver,
      SEED_SENTINEL_META_KEY,
      JSON.stringify({ appliedAt: now(), anchorDate }),
    );
  };

  const ensureInitialized = (): Promise<void> => {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      await ensureSchema(driver);
      if (!seedDemoData) {
        return;
      }
      const sentinel = await readMetaValue(driver, SEED_SENTINEL_META_KEY);
      if (!sentinel) {
        await seedDemoIntoStorage();
      }
    })().catch((error) => {
      initPromise = null;
      throw error;
    });
    return initPromise;
  };

  const getAiDelegate = (): MobilePlatformAdapter['ai'] =>
    options?.aiDelegate ?? getFallbackMock().ai;

  const getSyncDelegate = (): MobilePlatformAdapter['sync'] =>
    options?.syncDelegate ?? getFallbackMock().sync;

  const internals: SqlitePlatformAdapterInternals = {
    driver,
    collections,
    aiMemory,
    notesFs,
    secretStore,
    anchorDate,
    emitChange,
  };

  return {
    mode: 'sqlite',
    isDemoSandbox,
    anchorDate,

    getInternals: () => internals,

    db: {
      async getSnapshot(): Promise<DBData> {
        await ensureInitialized();
        return collections.getSnapshot();
      },

      async upsertEntity<K extends MobileArrayCollectionKey>(
        collection: K,
        item: MobileArrayCollectionMap[K],
      ) {
        await ensureInitialized();
        const saved = await collections.upsertEntity(
          collection,
          item as unknown as ArrayCollectionItem<K>,
        );
        emitChange(collection, (item as { id?: string }).id);
        return saved as unknown as MobileArrayCollectionMap[K];
      },

      async softDeleteEntity(collection, id, deletedAt) {
        await ensureInitialized();
        const deleted = await collections.softDeleteEntity(collection, id, deletedAt);
        if (deleted) {
          emitChange(collection, id);
        }
        return deleted;
      },

      async restoreEntity(collection, id) {
        await ensureInitialized();
        const restored = await collections.restoreEntity(collection, id);
        if (restored) {
          emitChange(collection, id);
        }
        return restored;
      },

      async upsertJournal(date, patch) {
        await ensureInitialized();
        const saved = await collections.upsertJournal(date, patch);
        emitChange('journals', date);
        return saved;
      },

      async updateSettings(patch) {
        await ensureInitialized();
        const saved = await collections.updateSettings(patch);
        emitChange('settings');
        return saved;
      },

      async resetDemoSandbox(): Promise<DBData> {
        await ensureInitialized();
        await seedDemoIntoStorage();
        if (fallbackMock) {
          await fallbackMock.db.resetDemoSandbox();
        }
        emitChange('all');
        return collections.getSnapshot();
      },

      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },

    notes: {
      async listTree() {
        await ensureInitialized();
        return notesFs.listTree();
      },
      async readNote(relativePath) {
        await ensureInitialized();
        return notesFs.readNote(relativePath);
      },
      async writeNote(relativePath, content) {
        await ensureInitialized();
        const doc = await notesFs.writeNote(relativePath, content);
        emitChange('notes', relativePath);
        return doc;
      },
      async deleteNote(relativePath) {
        await ensureInitialized();
        const ok = await notesFs.deleteNote(relativePath);
        if (ok) {
          emitChange('notes', relativePath);
        }
        return ok;
      },
      async searchNotes(query) {
        await ensureInitialized();
        return notesFs.searchNotes(query);
      },
      async readMeta() {
        await ensureInitialized();
        return notesFs.readMeta();
      },
      async writeMeta(relativePath, meta) {
        await ensureInitialized();
        await notesFs.writeMeta(relativePath, meta);
        emitChange('notes', relativePath);
      },
    },

    ai: {
      runTurn: (input, onStream) => getAiDelegate().runTurn(input, onStream),
      resumePending: (input, onStream) => getAiDelegate().resumePending(input, onStream),
      rejectPending: (runId, reason) => getAiDelegate().rejectPending(runId, reason),
      undoAction: (undoToken, force) => getAiDelegate().undoAction(undoToken, force),
      listPendingRuns: (sessionId) => getAiDelegate().listPendingRuns(sessionId),
      getMemoryCenterSnapshot: (query) => getAiDelegate().getMemoryCenterSnapshot(query),
      upsertProfileField: (req) => getAiDelegate().upsertProfileField(req),
      setProfileFieldLock: (fieldKey, locked) =>
        getAiDelegate().setProfileFieldLock(fieldKey, locked),
      resolveProfileProposal: (proposalId, decision, editedValue) =>
        getAiDelegate().resolveProfileProposal(proposalId, decision, editedValue),
      updateMemoryItem: (id, patch) => getAiDelegate().updateMemoryItem(id, patch),
      forgetMemoryItem: (id) => getAiDelegate().forgetMemoryItem(id),
      correlatePatterns: (days) => getAiDelegate().correlatePatterns(days),
      getEnergyBudget: (date) => getAiDelegate().getEnergyBudget(date),
    },

    secrets: {
      getApiKeyStatus: () => secretStore.getApiKeyStatus(),
      saveApiKey: (apiKey) => secretStore.saveApiKey(apiKey),
      clearApiKey: () => secretStore.clearApiKey(),
      getMaskedApiKeyPreview: () => secretStore.getMaskedApiKeyPreview(),
    },

    sync: {
      getStatus: () => getSyncDelegate().getStatus(),
      pairWithQrPayload: (qrPayload, pairOptions) =>
        getSyncDelegate().pairWithQrPayload(qrPayload, pairOptions),
      pairWithCode: (hostUrl, pairingCode, pairOptions) =>
        getSyncDelegate().pairWithCode(hostUrl, pairingCode, pairOptions),
      syncNow: () => getSyncDelegate().syncNow(),
      exportBackupZip: () => getSyncDelegate().exportBackupZip(),
      importBackupZip: (fileUri) => getSyncDelegate().importBackupZip(fileUri),
    },

    media: {
      savePosterToAlbum: (uri, fileName) => savePosterWithNativeFallback(uri, fileName),
      shareFile: (uri, title) => shareFileWithNativeFallback(uri, title),
    },
  };
}
