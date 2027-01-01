import { describe, expect, it, vi } from 'vitest';
import { normalizeExpandedSyncCollections } from '@desktop-core/shared/expandedSyncNormalization';
import {
  buildDailySummaryPayload,
  buildMonthlySummaryPayload,
  buildWeeklySummaryPayload,
  BACKUP_FORMAT_VERSION,
  DEFAULT_SETTINGS,
  normalizeSettings,
  type DailySummaryExportPayload,
  type DBData,
  type MonthlySummaryExportPayload,
  type WeeklySummaryExportPayload,
} from '@/shared/desktopCore';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import { createDemoSeedDBData } from '@/contracts/MockPlatformAdapter';
import { sha256Hex } from '@/storage/cryptoHash';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import {
  createSqlitePlatformAdapter,
  DEMO_SEED_SETTINGS_BASELINE_META_KEY,
} from '@/storage/sqlitePlatformAdapter';
import { createMobileLanSyncClient } from '../lanSyncClient';
import {
  decryptApiKeyEnvelope as mobileDecryptApiKeyEnvelope,
  encryptApiKeyEnvelope as mobileEncryptApiKeyEnvelope,
} from '../lanSyncProtocol';
import {
  exportBackupZipBytes,
  importBackupZipBytes,
  readZipBytes,
} from '../zipBackupService';
import {
  decryptApiKeyEnvelope as desktopDecryptApiKeyEnvelope,
  encryptApiKeyEnvelope as desktopEncryptApiKeyEnvelope,
  type LanSyncAiV2Payload,
  type LanSyncNoteMetaEntry,
} from '../../../../electron/external/mobileLanSyncContract';
import { createMobileLanSyncService } from '../../../../electron/external/mobileLanSyncService';

const BASE_ISO = `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`;
const NEWER_ISO = `${MOBILE_ANCHOR_DATE}T15:00:00.000+08:00`;
const NEWEST_ISO = `${MOBILE_ANCHOR_DATE}T18:00:00.000+08:00`;
const decoder = new TextDecoder('utf-8');

const buildFull26CollectionSnapshot = (): DBData => {
  const base = createDemoSeedDBData(MOBILE_ANCHOR_DATE);
  const settings = normalizeSettings(DEFAULT_SETTINGS).settings;
  settings.general.username = '林青竹';
  settings.general.signature = '双端对账一致';
  settings.interface.themeAccent = 'emerald';
  settings.interface.colorModePref = 'light';

  return {
    ...base,
    tasks: [
      ...base.tasks,
      {
        id: 'parity-task-range',
        title: '区间任务对账样本',
        status: 'todo',
        scene: 'study',
        quadrant: 'q2',
        dateMode: 'range',
        startDate: '2026-12-29',
        endDate: '2027-01-03',
        planDate: MOBILE_ANCHOR_DATE,
        isDailyPlan: true,
        estimatedTime: 45,
        timeSpent: 15,
        createdAt: BASE_ISO,
        updatedAt: BASE_ISO,
        deletedAt: null,
      },
      {
        id: 'parity-task-conflict-desktop',
        title: '桌面更新胜出版本',
        status: 'completed',
        scene: 'internship',
        quadrant: 'q1',
        dateMode: 'single',
        planDate: MOBILE_ANCHOR_DATE,
        isDailyPlan: true,
        estimatedTime: 30,
        timeSpent: 30,
        createdAt: BASE_ISO,
        updatedAt: NEWEST_ISO,
        deletedAt: null,
      },
      {
        id: 'parity-task-conflict-mobile',
        title: '桌面旧版本',
        status: 'todo',
        scene: 'life',
        quadrant: 'q2',
        dateMode: 'single',
        planDate: MOBILE_ANCHOR_DATE,
        isDailyPlan: true,
        estimatedTime: 20,
        timeSpent: 0,
        createdAt: BASE_ISO,
        updatedAt: BASE_ISO,
        deletedAt: null,
      },
      {
        id: 'parity-task-tombstone',
        title: '将被软删除的任务',
        status: 'todo',
        scene: 'life',
        quadrant: 'q4',
        dateMode: 'single',
        planDate: MOBILE_ANCHOR_DATE,
        isDailyPlan: false,
        estimatedTime: 10,
        timeSpent: 0,
        createdAt: BASE_ISO,
        updatedAt: NEWEST_ISO,
        deletedAt: NEWEST_ISO,
      },
    ],
    taskOccurrences: [
      {
        id: 'occ-1',
        taskId: 'demo-task-4',
        occurrenceDate: MOBILE_ANCHOR_DATE,
        statusOverride: 'completed',
        createdAt: BASE_ISO,
        updatedAt: BASE_ISO,
      },
    ],
    courseExceptions: [
      {
        id: 'ce-1',
        courseId: 'course-1',
        originalDate: MOBILE_ANCHOR_DATE,
        type: 'note',
        note: '携带实验讲义',
        createdAt: BASE_ISO,
        updatedAt: BASE_ISO,
        deletedAt: null,
      },
    ],
    dailyStats: [
      { date: MOBILE_ANCHOR_DATE, focusDuration: 999 },
    ],
    aiMemoryCards: [
      {
        id: 'card-1',
        kind: 'preference',
        title: '偏爱上午深度学习',
        summary: '09:30–11:30 效率最高',
        confidence: 0.9,
        riskLevel: 'low',
        status: 'active',
        sourceRefs: [],
        createdAt: BASE_ISO,
        updatedAt: BASE_ISO,
        lastConfirmedAt: BASE_ISO,
        lastUsedAt: BASE_ISO,
        deletedAt: null,
      },
    ],
    aiActionProposals: [
      {
        id: 'ap-1',
        sessionId: 'demo-session-1',
        messageId: 'demo-msg-2',
        toolName: 'task.create',
        title: '新建复习任务',
        summary: '今晚复习两小时',
        arguments: { title: '今晚复习两小时' },
        riskLevel: 'medium',
        executionMode: 'confirm',
        confidence: 0.9,
        targetRefs: [],
        status: 'executed',
        createdAt: BASE_ISO,
      },
    ],
    aiActionExecutions: [
      {
        id: 'ae-1',
        proposalId: 'ap-1',
        commandName: 'task.create',
        executor: 'user-confirmed',
        resultSummary: '已创建复习任务',
        undoAvailable: true,
        executedAt: BASE_ISO,
      },
    ],
    aiAssistantProfiles: [
      {
        id: 'prof-1',
        name: '青竹伴学',
        systemPrompt: '你是青竹伴学助手',
        defaultRuntimeSettings: {
          mode: 'standard',
          model: 'gpt-4.1-mini',
        },
        defaultToolState: {
          localRecords: true,
          webSearch: false,
          knowledgeBase: false,
          mcp: false,
        },
        createdAt: BASE_ISO,
        updatedAt: BASE_ISO,
      },
    ],
    aiExternalToolConfigs: [
      {
        id: 'ext-1',
        kind: 'localRecords',
        name: '本地记录检索',
        enabled: true,
        privacyMode: 'local-only',
      },
    ],
    settings,
  };
};

describe('跨端全链路对账验证（M4-A）', () => {
  it('确定性加密向量在桌面端与移动端逐字节完全一致且可双向解密', () => {
    const vectorOpts = {
      saltHex: '00112233445566778899aabbccddeeff',
      ivHex: 'ffeeddccbbaa99887766554433221100',
    };
    const plaintext = 'sk-qingzhu-中文密钥-2027-01-01';
    const desktopEnv = desktopEncryptApiKeyEnvelope(plaintext, '654321', vectorOpts);
    const mobileEnv = mobileEncryptApiKeyEnvelope(plaintext, '654321', vectorOpts);

    expect(mobileEnv).toEqual(desktopEnv);
    expect(mobileDecryptApiKeyEnvelope(desktopEnv, '654321')).toBe(plaintext);
    expect(desktopDecryptApiKeyEnvelope(mobileEnv, '654321')).toBe(plaintext);
  });

  it('完成 26 集合 + 6 AI v2 表 + 笔记的真实回环 LAN 同步、ZIP 导出恢复及日报/周报/月报逐字段 100% 一致', async () => {
    const secretApiKey = 'sk-qingzhu-parity-secret-20270101';

    let desktopDb = buildFull26CollectionSnapshot();
    let desktopAiV2: LanSyncAiV2Payload = {
      userProfileFields: [
        {
          fieldKey: 'chronotype_peak',
          category: '作息与精力',
          label: '高效专注黄金时段',
          valueText: '桌面推断深夜时段（不应覆盖锁定项）',
          authority: 'ai_inferred',
          confidence: 0.9,
          evidenceCount: 3,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'ai',
          createdAt: BASE_ISO,
          updatedAt: NEWEST_ISO,
        },
        {
          fieldKey: 'desktop_pref',
          category: '偏好',
          label: '桌面记录偏好',
          valueText: '喜欢 Markdown 大纲',
          authority: 'ai_inferred',
          confidence: 0.85,
          evidenceCount: 2,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'ai',
          createdAt: BASE_ISO,
          updatedAt: NEWER_ISO,
        },
      ],
      profileRevisionProposals: [
        {
          id: 'prop-desktop-1',
          fieldKey: 'sleep_target',
          currentValue: null,
          proposedValue: '23:15 前入睡',
          rationale: '连续 5 天样本支撑',
          evidenceRefs: [{ sourceType: 'sleepRecords', sourceId: 'sl-5', date: MOBILE_ANCHOR_DATE }],
          confidence: 0.88,
          status: 'pending',
          cooldownUntil: null,
          createdAt: BASE_ISO,
          resolvedAt: null,
        },
      ],
      memoryItems: [
        {
          id: 'mem-desktop-1',
          memoryType: 'semantic',
          domain: 'study',
          title: '桌面同步记忆',
          content: '期末复习采用分块法',
          segmentedText: '期末 复习 分块',
          tags: ['学业'],
          validFrom: MOBILE_ANCHOR_DATE,
          validTo: null,
          createdAt: BASE_ISO,
          invalidAt: null,
          supersededBy: null,
          status: 'active',
          importance: 8,
          confidence: 0.9,
          evidenceCount: 2,
          lastAccessedAt: BASE_ISO,
          lastConfirmedAt: NEWER_ISO,
          pinned: true,
          authority: 'user_explicit',
          privacyLevel: 'standard',
          provenance: [
            {
              id: 1,
              memoryId: 'mem-desktop-1',
              sourceType: 'journals',
              sourceId: MOBILE_ANCHOR_DATE,
              sourceDate: MOBILE_ANCHOR_DATE,
              sourceExcerpt: '下午复习分布式',
              createdAt: BASE_ISO,
            },
          ],
          deletedAt: null,
        },
      ],
      memoryProvenance: [
        {
          memoryId: 'mem-desktop-1',
          sourceType: 'journals',
          sourceId: MOBILE_ANCHOR_DATE,
          sourceDate: MOBILE_ANCHOR_DATE,
          sourceExcerpt: '下午复习分布式',
          createdAt: BASE_ISO,
        },
      ],
      memoryAuditLog: [
        {
          targetTable: 'memory_items',
          targetId: 'mem-desktop-1',
          action: 'insert',
          actor: 'user',
          beforeJson: null,
          afterJson: null,
          reason: 'parity seed',
          createdAt: BASE_ISO,
        },
      ],
      agentPendingRuns: [
        {
          runId: 'desktop-pending-run-1',
          sessionId: 'demo-session-1',
          assistantMessageId: 'demo-msg-2',
          stateJson: JSON.stringify({ pendingActions: [] }),
          expectedVersions: [],
          idempotencyKey: 'idem-desk-1',
          status: 'awaiting_approval',
          expiresAt: `${MOBILE_ANCHOR_DATE}T23:59:59.000+08:00`,
          createdAt: BASE_ISO,
          updatedAt: BASE_ISO,
        },
      ],
    };

    const desktopNotes = new Map<string, { content: string; updatedAt: string }>([
      [
        '桌面/同步笔记.md',
        { content: '# 桌面同步笔记\n\n来自桌面端的中文笔记内容。', updatedAt: NEWER_ISO },
      ],
    ]);
    let desktopNoteMeta: Record<string, LanSyncNoteMetaEntry> = {
      '桌面/同步笔记.md': { tags: ['桌面', '对账'], starred: true },
    };

    const onJournalsChanged = vi.fn();

    const server = createMobileLanSyncService({
      host: '127.0.0.1',
      port: 0,
      deviceId: 'desktop-parity-host',
      deviceName: '青竹桌面测试主机',
      allowApiKeyTransfer: true,
      getApiKey: () => secretApiKey,
      getSnapshot: () => desktopDb,
      applyMergedSnapshot: (merged) => {
        desktopDb = merged;
      },
      getAiV2Snapshot: () => desktopAiV2,
      applyAiV2Snapshot: (merged) => {
        desktopAiV2 = merged;
      },
      notesStore: {
        listFiles: () =>
          Array.from(desktopNotes.entries()).map(([filePath, entry]) => ({
            path: filePath,
            updatedAt: entry.updatedAt,
          })),
        readFile: (rel) => desktopNotes.get(rel) ?? null,
        writeFile: (rel, content, updatedAt) => {
          desktopNotes.set(rel, { content, updatedAt });
        },
        readMeta: () => desktopNoteMeta,
        writeMeta: (merged) => {
          desktopNoteMeta = merged;
        },
      },
      onJournalsChanged,
      now: () => Date.parse(BASE_ISO),
      nowIso: () => NEWEST_ISO,
    });

    const { hostUrl } = await server.start();
    try {
      const mobileAdapter = createSqlitePlatformAdapter({
        driver: createInMemorySqlDriver(),
        anchorDate: MOBILE_ANCHOR_DATE,
      });
      await mobileAdapter.db.getSnapshot();

      // 移动端写入较新的任务冲突版本、独立日记与本地派生 dailyStats（不应被同步覆盖）
      await mobileAdapter.db.upsertEntity('tasks', {
        id: 'parity-task-conflict-desktop',
        title: '移动端旧版本',
        status: 'todo',
        scene: 'internship',
        quadrant: 'q1',
        dateMode: 'single',
        planDate: MOBILE_ANCHOR_DATE,
        isDailyPlan: true,
        estimatedTime: 30,
        timeSpent: 0,
        createdAt: BASE_ISO,
        updatedAt: BASE_ISO,
        deletedAt: null,
      });
      await mobileAdapter.db.upsertEntity('tasks', {
        id: 'parity-task-conflict-mobile',
        title: '移动端更新胜出版本',
        status: 'completed',
        scene: 'life',
        quadrant: 'q2',
        dateMode: 'single',
        planDate: MOBILE_ANCHOR_DATE,
        isDailyPlan: true,
        estimatedTime: 20,
        timeSpent: 20,
        createdAt: BASE_ISO,
        updatedAt: NEWEST_ISO,
        deletedAt: null,
      });
      await mobileAdapter.db.upsertEntity('tasks', {
        id: 'parity-task-tombstone',
        title: '将被软删除的任务',
        status: 'todo',
        scene: 'life',
        quadrant: 'q4',
        dateMode: 'single',
        planDate: MOBILE_ANCHOR_DATE,
        isDailyPlan: false,
        estimatedTime: 10,
        timeSpent: 0,
        createdAt: BASE_ISO,
        updatedAt: BASE_ISO,
        deletedAt: null,
      });
      await mobileAdapter.getInternals().collections.upsertEntity('dailyStats', {
        date: MOBILE_ANCHOR_DATE,
        focusDuration: 123,
      });
      await mobileAdapter.db.upsertJournal('2027-01-02', {
        lifeLog: '移动端新增日记触发桌面镜像重建',
        mood: '轻松',
        starred: true,
        updatedAt: NEWEST_ISO,
      });
      await mobileAdapter.notes.writeNote('移动/随笔.md', '# 移动端随笔\n\n双向同步内容。');
      await mobileAdapter.notes.writeMeta('移动/随笔.md', { tags: ['移动'], starred: false });

      const syncClient = createMobileLanSyncClient({
        internals: mobileAdapter.getInternals(),
        anchorDate: MOBILE_ANCHOR_DATE,
        fetchImpl: globalThis.fetch,
      });

      const session = server.createPairingSession({
        pairingCode: '654321',
        allowApiKeyTransfer: true,
      });
      const firstPair = await syncClient.pairWithQrPayload(session.qrPayload, {
        syncApiKey: true,
      });
      expect(firstPair.ok).toBe(true);
      expect(firstPair.apiKeyImported).toBe(true);
      expect(await mobileAdapter.getInternals().secretStore.getRawApiKey()).toBe(secretApiKey);

      // 第二次配对不再导出 API Key（一次性传输）
      const secondPair = await syncClient.pairWithCode(hostUrl, '654321', {
        syncApiKey: true,
      });
      expect(secondPair.ok).toBe(true);
      expect(secondPair.apiKeyImported).toBe(false);

      // 校验双向同步结果
      const mobilePostSync = await mobileAdapter.db.getSnapshot();
      expect(
        mobilePostSync.tasks.find((t) => t.id === 'parity-task-conflict-desktop')?.title,
      ).toBe('桌面更新胜出版本');
      expect(
        mobilePostSync.tasks.find((t) => t.id === 'parity-task-conflict-mobile')?.title,
      ).toBe('移动端更新胜出版本');
      expect(
        desktopDb.tasks.find((t) => t.id === 'parity-task-conflict-mobile')?.title,
      ).toBe('移动端更新胜出版本');
      expect(
        mobilePostSync.tasks.find((t) => t.id === 'parity-task-tombstone')?.deletedAt,
      ).toBeTruthy();

      // dailyStats 严格不参与同步
      expect(mobilePostSync.dailyStats?.[0]?.focusDuration).toBe(123);
      expect(desktopDb.dailyStats?.[0]?.focusDuration).toBe(999);

      // user_locked 画像字段保护（桌面 ai_inferred 不覆盖移动端 user_locked）
      const chronotype = await mobileAdapter.getInternals().aiMemory.getProfileField('chronotype_peak');
      expect(chronotype?.authority).toBe('user_locked');
      expect(chronotype?.valueText).toBe('上午 09:30–11:30 认知效率最高，适合攻克高难任务');
      expect(
        (await mobileAdapter.getInternals().aiMemory.getProfileField('desktop_pref'))?.valueText,
      ).toBe('喜欢 Markdown 大纲');

      // 笔记双向同步与 meta 合并
      expect((await mobileAdapter.notes.readNote('桌面/同步笔记.md'))?.content).toContain('来自桌面端的中文笔记内容');
      expect(desktopNotes.get('移动/随笔.md')?.content).toContain('双向同步内容');
      expect(desktopNoteMeta['移动/随笔.md']?.tags).toEqual(['移动']);

      // 日记变化触发桌面 onJournalsChanged (reconcileJournalLibraryMirror)
      expect(onJournalsChanged).toHaveBeenCalledTimes(1);
      expect(onJournalsChanged).toHaveBeenCalledWith(['2027-01-02']);

      // 导出离线 ZIP 并校验 manifest + 绝不泄露密钥
      const exported = await exportBackupZipBytes(mobileAdapter.getInternals(), {
        exportedAt: NEWEST_ISO,
      });
      expect(exported.manifest.formatVersion).toBe(BACKUP_FORMAT_VERSION);
      expect(exported.manifest.schemaVersion).toBe(2);
      expect(exported.manifest.secretsExcluded).toBe(true);
      expect(decoder.decode(exported.bytes)).not.toContain(secretApiKey);

      const unzipped = readZipBytes(exported.bytes);
      for (const [entryName, data] of unzipped.entries()) {
        expect(decoder.decode(data)).not.toContain(secretApiKey);
        if (entryName === 'manifest.json') continue;
        const digest = exported.manifest.entries[entryName];
        expect(digest).toBeTruthy();
        expect(data.length).toBe(digest.bytes);
        expect(sha256Hex(data)).toBe(digest.sha256);
      }

      // 恢复到全新空库
      const freshAdapter = createSqlitePlatformAdapter({
        driver: createInMemorySqlDriver(),
        anchorDate: MOBILE_ANCHOR_DATE,
        seedDemoData: false,
      });
      await freshAdapter.db.getSnapshot();
      await importBackupZipBytes(freshAdapter.getInternals(), exported.bytes);
      const restoredSnap = await freshAdapter.db.getSnapshot();

      // 日报、周报、月报在桌面库、同步后手机库与 ZIP 恢复库三端逐字段 100% 一致
      // （桌面端存储加载期同样运行 normalizeExpandedSyncCollections，且任务列表按 id 对齐顺序后做全字段比对）
      const normalizedDesktopDb: DBData = {
        ...desktopDb,
        ...normalizeExpandedSyncCollections(desktopDb),
      };
      const sortTasks = (list: DailySummaryExportPayload['tasks']) =>
        [...list].sort((a, b) => a.id.localeCompare(b.id));
      const canonicalizeDaily = (payload: DailySummaryExportPayload) => ({
        ...payload,
        tasks: sortTasks(payload.tasks),
        tomorrowTasks: sortTasks(payload.tomorrowTasks),
      });
      const canonicalizePeriod = (
        payload: WeeklySummaryExportPayload | MonthlySummaryExportPayload,
      ) => ({
        ...payload,
      });

      const desktopDaily = canonicalizeDaily(
        buildDailySummaryPayload(normalizedDesktopDb, MOBILE_ANCHOR_DATE),
      );
      const mobileDaily = canonicalizeDaily(
        buildDailySummaryPayload(mobilePostSync, MOBILE_ANCHOR_DATE),
      );
      const restoredDaily = canonicalizeDaily(
        buildDailySummaryPayload(restoredSnap, MOBILE_ANCHOR_DATE),
      );
      expect(mobileDaily).toEqual(desktopDaily);
      expect(restoredDaily).toEqual(desktopDaily);

      const desktopWeekly = canonicalizePeriod(
        buildWeeklySummaryPayload(normalizedDesktopDb, '2026-12-28', '2027-01-03'),
      );
      const mobileWeekly = canonicalizePeriod(
        buildWeeklySummaryPayload(mobilePostSync, '2026-12-28', '2027-01-03'),
      );
      const restoredWeekly = canonicalizePeriod(
        buildWeeklySummaryPayload(restoredSnap, '2026-12-28', '2027-01-03'),
      );
      expect(mobileWeekly).toEqual(desktopWeekly);
      expect(restoredWeekly).toEqual(desktopWeekly);

      const desktopMonthly = canonicalizePeriod(
        buildMonthlySummaryPayload(normalizedDesktopDb, '2026-12-01', MOBILE_ANCHOR_DATE),
      );
      const mobileMonthly = canonicalizePeriod(
        buildMonthlySummaryPayload(mobilePostSync, '2026-12-01', MOBILE_ANCHOR_DATE),
      );
      const restoredMonthly = canonicalizePeriod(
        buildMonthlySummaryPayload(restoredSnap, '2026-12-01', MOBILE_ANCHOR_DATE),
      );
      expect(mobileMonthly).toEqual(desktopMonthly);
      expect(restoredMonthly).toEqual(desktopMonthly);
    } finally {
      await server.stop();
    }
  });

  it('R2-Y01: 全新移动端首次配对保留桌面端既有 UserSettings（含 signature = 双端对账一致）', async () => {
    let desktopDb = buildFull26CollectionSnapshot();
    const server = createMobileLanSyncService({
      host: '127.0.0.1',
      port: 0,
      deviceId: 'desktop-settings-parity',
      deviceName: '青竹桌面测试主机',
      getSnapshot: () => desktopDb,
      applyMergedSnapshot: (merged) => {
        desktopDb = merged;
      },
      now: () => Date.parse(BASE_ISO),
      nowIso: () => NEWEST_ISO,
    });
    await server.start();
    try {
      const freshMobile = createSqlitePlatformAdapter({
        driver: createInMemorySqlDriver(),
        anchorDate: MOBILE_ANCHOR_DATE,
        seedDemoData: false,
      });
      await freshMobile.db.getSnapshot();
      const client = createMobileLanSyncClient({
        internals: freshMobile.getInternals(),
        anchorDate: MOBILE_ANCHOR_DATE,
        fetchImpl: globalThis.fetch,
      });
      const session = server.createPairingSession({ pairingCode: '246810' });
      const res = await client.pairWithQrPayload(session.qrPayload);
      expect(res.ok).toBe(true);
      expect(desktopDb.settings?.general.signature).toBe('双端对账一致');
      expect((await freshMobile.db.getSnapshot()).settings?.general.signature).toBe('双端对账一致');
    } finally {
      await server.stop();
    }
  });

  it('R3-Y01: seedDemoData: true 移动端首次配对不覆写桌面端既有 UserSettings 并清理演示基线标记', async () => {
    let desktopDb = buildFull26CollectionSnapshot();
    const initialSettings = normalizeSettings(DEFAULT_SETTINGS).settings;
    initialSettings.general.username = '桌面真实昵称';
    initialSettings.general.signature = '桌面真实签名';
    initialSettings.interface.themeAccent = 'sky';
    desktopDb.settings = initialSettings;

    const server = createMobileLanSyncService({
      host: '127.0.0.1',
      port: 0,
      deviceId: 'desktop-demo-seed-parity',
      deviceName: '青竹桌面测试主机',
      getSnapshot: () => desktopDb,
      applyMergedSnapshot: (merged) => {
        desktopDb = merged;
      },
      now: () => Date.parse(BASE_ISO),
      nowIso: () => NEWEST_ISO,
    });
    await server.start();
    try {
      const seededMobile = createSqlitePlatformAdapter({
        driver: createInMemorySqlDriver(),
        anchorDate: MOBILE_ANCHOR_DATE,
        seedDemoData: true,
      });
      await seededMobile.db.getSnapshot();

      const client = createMobileLanSyncClient({
        internals: seededMobile.getInternals(),
        now: () => NEWEST_ISO,
        fetchImpl: globalThis.fetch,
      });
      const session = server.createPairingSession({ pairingCode: '135792' });
      const res = await client.pairWithQrPayload(session.qrPayload);
      expect(res.ok).toBe(true);

      // 演示初始设置不应把桌面端真实设置冲掉
      expect(desktopDb.settings?.general.username).toBe('桌面真实昵称');
      expect(desktopDb.settings?.general.signature).toBe('桌面真实签名');
      expect(desktopDb.settings?.interface.themeAccent).toBe('sky');

      const mobileAfter = await seededMobile.db.getSnapshot();
      expect(mobileAfter.settings?.general.username).toBe('桌面真实昵称');
      expect(mobileAfter.settings?.general.signature).toBe('桌面真实签名');
      expect(mobileAfter.settings?.interface.themeAccent).toBe('sky');

      // 首次同步后必须删除 demo_seed_initial_settings_baseline，避免后续配对误把已合并设置当作演示值
      const baselineRows = await seededMobile
        .getInternals()
        .driver.getAllAsync<{ key: string }>(
          'SELECT key FROM "meta" WHERE key = ?',
          [DEMO_SEED_SETTINGS_BASELINE_META_KEY],
        );
      expect(baselineRows).toEqual([]);
    } finally {
      await server.stop();
    }
  });
});
