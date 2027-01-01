import { describe, expect, it } from 'vitest';
import {
  MOBILE_ANCHOR_DATE,
  type PlatformDbChangeEvent,
} from '@/contracts/MobilePlatformAdapter';
import { createDemoSeedDBData } from '@/contracts/MockPlatformAdapter';
import { createTrackAPlatformAdapter } from '@/tracks/trackA/adapterBootstrap';
import { createAiMemoryRepository } from '../aiMemoryRepository';
import { createCollectionRepository } from '../collectionRepository';
import {
  ALL_TABLE_NAMES,
  SCHEMA_VERSION,
  SCHEMA_VERSION_META_KEY,
  SqliteSchemaVersionTooNewError,
  SYNC_EXCLUDED_COLLECTIONS,
  ensureSchema,
  readSchemaVersion,
} from '../schema';
import { createInMemorySqlDriver } from '../sqliteDriver';
import { createSqlitePlatformAdapter } from '../sqlitePlatformAdapter';

const ANCHOR_ISO = `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`;

describe('移动端 SQLite 行级存储引擎（M1-A）', () => {
  it('幂等创建全部 35 张表并执行 schema_version = 2 防降级与缺标记校验', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    await ensureSchema(driver);

    expect(ALL_TABLE_NAMES.length).toBe(35);
    expect(driver.getTableNames().length).toBe(35);
    for (const table of ALL_TABLE_NAMES) {
      const row = await driver.getFirstAsync<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`,
        [table],
      );
      expect(row?.name).toBe(table);
    }

    expect(await readSchemaVersion(driver)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(2);

    await driver.runAsync('INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)', [
      SCHEMA_VERSION_META_KEY,
      JSON.stringify(3),
    ]);
    await expect(ensureSchema(driver)).rejects.toThrow(SqliteSchemaVersionTooNewError);

    const corruptDriver = createInMemorySqlDriver();
    await corruptDriver.execAsync(
      'CREATE TABLE IF NOT EXISTS "tasks" (seq INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL)',
    );
    await expect(ensureSchema(corruptDriver)).rejects.toThrow(/schema marker missing/i);
  });

  it('支持行级 UPSERT、软删除/恢复、跨时区增量 delta 及 dailyStats 排除同步', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const repo = createCollectionRepository(driver, { now: () => ANCHOR_ISO });

    const created = await repo.upsertEntity('tasks', {
      id: 't-100',
      title: '完成存储层测试',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000+08:00`,
      deletedAt: null,
    });
    expect(created.id).toBe('t-100');

    await repo.upsertEntity('tasks', {
      ...created,
      title: '完成存储层测试（已更新）',
      updatedAt: `${MOBILE_ANCHOR_DATE}T10:30:00.000+08:00`,
    });

    const loaded = await repo.getEntityById('tasks', 't-100');
    expect(loaded?.title).toBe('完成存储层测试（已更新）');
    expect((await repo.listCollection('tasks')).length).toBe(1);

    const deleted = await repo.softDeleteEntity(
      'tasks',
      't-100',
      `${MOBILE_ANCHOR_DATE}T11:00:00.000+08:00`,
    );
    expect(deleted).toBe(true);
    expect((await repo.listCollection('tasks', { includeDeleted: false })).length).toBe(0);
    expect((await repo.listCollection('tasks', { includeDeleted: true })).length).toBe(1);

    const restored = await repo.restoreEntity(
      'tasks',
      't-100',
      `${MOBILE_ANCHOR_DATE}T11:30:00.000+08:00`,
    );
    expect(restored).toBe(true);
    expect((await repo.getEntityById('tasks', 't-100'))?.deletedAt).toBeNull();

    // 10:00+08:00 = 02:00Z，t-100 更新于 11:30+08:00 = 03:30Z
    const deltaAfter = await repo.listChangesSince('tasks', `${MOBILE_ANCHOR_DATE}T02:00:00.000Z`);
    expect(deltaAfter.length).toBe(1);
    const deltaNone = await repo.listChangesSince('tasks', `${MOBILE_ANCHOR_DATE}T04:00:00.000Z`);
    expect(deltaNone.length).toBe(0);

    await repo.upsertEntity('dailyStats', {
      date: MOBILE_ANCHOR_DATE,
      focusDuration: 95,
    });
    expect(SYNC_EXCLUDED_COLLECTIONS.has('dailyStats')).toBe(true);
    expect(await repo.listChangesSince('dailyStats')).toEqual([]);

    const journal = await repo.upsertJournal(MOBILE_ANCHOR_DATE, {
      lifeLog: '完成 SQLite 引擎搭建',
      mood: '笃定',
      starred: true,
    });
    expect(journal.date).toBe(MOBILE_ANCHOR_DATE);
    expect((await repo.getJournals())[MOBILE_ANCHOR_DATE]?.starred).toBe(true);

    const settings = await repo.updateSettings({
      general: { username: '青竹测试员' },
      interface: { themeAccent: 'sky' },
    });
    expect(settings.general.username).toBe('青竹测试员');
    expect(settings.interface.themeAccent).toBe('sky');

    const snapshot = createDemoSeedDBData(MOBILE_ANCHOR_DATE);
    await repo.replaceAllFromSnapshot(snapshot);
    const roundTrip = await repo.getSnapshot();
    expect(roundTrip.tasks.length).toBe(snapshot.tasks.length);
    expect(roundTrip.journals[MOBILE_ANCHOR_DATE]?.lifeLog).toContain('青竹移动端');
  });

  it('完整覆盖 6 张 AI v2 表、user_locked 保护、幂等 TTL/清理与 sync_peers', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });

    // 画像字段 user_locked 保护
    const userSaved = await aiRepo.upsertProfileField({
      fieldKey: 'chronotype_peak',
      category: '作息与精力',
      label: '高效专注黄金时段',
      valueText: '上午 09:30–11:30',
      actor: 'user',
      authority: 'user_locked',
      nowIso: ANCHOR_ISO,
    });
    expect(userSaved.ok).toBe(true);

    const aiOverwrite = await aiRepo.upsertProfileField({
      fieldKey: 'chronotype_peak',
      category: '作息与精力',
      label: '高效专注黄金时段',
      valueText: '深夜 23:00–01:00',
      actor: 'ai',
      nowIso: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });
    expect(aiOverwrite.ok).toBe(false);
    expect(aiOverwrite.blockedByUserLock).toBe(true);
    expect((await aiRepo.getProfileField('chronotype_peak'))?.valueText).toBe('上午 09:30–11:30');

    // 修订提案防重 + 拒绝冷却 + 接受原子落盘
    const p1 = await aiRepo.proposeProfileRevision({
      id: 'prop-1',
      fieldKey: 'sleep_target',
      proposedValue: '23:15 前入睡',
      rationale: '连续 5 天样本支撑',
      evidenceRefs: [{ sourceType: 'sleepRecords', sourceId: 'sl-5', date: MOBILE_ANCHOR_DATE }],
      confidence: 0.9,
      nowIso: ANCHOR_ISO,
    });
    expect(p1.created).toBe(true);

    const pDup = await aiRepo.proposeProfileRevision({
      fieldKey: 'sleep_target',
      proposedValue: '23:00 前入睡',
      rationale: '重复提案',
      evidenceRefs: [],
      confidence: 0.8,
      nowIso: ANCHOR_ISO,
    });
    expect(pDup.created).toBe(false);
    if (!pDup.created) {
      expect(pDup.reason).toBe('already_pending');
    }

    const rejected = await aiRepo.resolveProfileProposal('prop-1', 'rejected', {
      nowIso: ANCHOR_ISO,
      cooldownDays: 7,
    });
    expect(rejected.ok).toBe(true);

    const pCooldown = await aiRepo.proposeProfileRevision({
      fieldKey: 'sleep_target',
      proposedValue: '23:20 前入睡',
      rationale: '冷却期内不应重建',
      evidenceRefs: [],
      confidence: 0.8,
      nowIso: '2027-01-03T09:00:00.000+08:00',
    });
    expect(pCooldown.created).toBe(false);
    if (!pCooldown.created) {
      expect(pCooldown.reason).toBe('cooldown');
    }

    const pAfterCooldown = await aiRepo.proposeProfileRevision({
      id: 'prop-2',
      fieldKey: 'sleep_target',
      proposedValue: '23:20 前入睡',
      rationale: '冷却期后可再次提出',
      evidenceRefs: [],
      confidence: 0.85,
      nowIso: '2027-01-10T09:00:00.000+08:00',
    });
    expect(pAfterCooldown.created).toBe(true);

    const accepted = await aiRepo.resolveProfileProposal('prop-2', 'accepted', {
      nowIso: '2027-01-10T10:00:00.000+08:00',
      editedValueText: '23:10 前放下手机',
    });
    expect(accepted.ok).toBe(true);
    expect((await aiRepo.getProfileField('sleep_target'))?.valueText).toBe('23:10 前放下手机');

    // 记忆、出处、双时间轴失效、软删恢复、硬删级联与审计日志
    const mem = await aiRepo.addMemoryItem({
      id: 'mem-10',
      memoryType: 'semantic',
      domain: 'study',
      title: '分布式复习节奏',
      content: '优先做故障恢复例题',
      tags: ['分布式'],
      createdAt: ANCHOR_ISO,
      provenance: [
        {
          sourceType: 'journals',
          sourceId: MOBILE_ANCHOR_DATE,
          sourceDate: MOBILE_ANCHOR_DATE,
          sourceExcerpt: '下午复习分布式',
        },
      ],
    });
    expect(mem.provenance.length).toBe(1);
    expect((await aiRepo.listMemoryItems({ query: '故障恢复' })).length).toBe(1);

    await aiRepo.invalidateMemoryItem('mem-10', {
      supersededBy: null,
      invalidAt: '2027-01-02T09:00:00.000+08:00',
    });
    expect((await aiRepo.listMemoryItems({ includeInvalidated: false })).length).toBe(0);
    expect((await aiRepo.listMemoryItems({ includeInvalidated: true })).length).toBe(1);

    await aiRepo.forgetMemoryItem('mem-10', { soft: true, nowIso: '2027-01-02T10:00:00.000+08:00' });
    expect(await aiRepo.getMemoryItem('mem-10')).toBeNull();
    expect((await aiRepo.restoreMemoryItem('mem-10', '2027-01-02T11:00:00.000+08:00'))?.status).toBe(
      'active',
    );

    expect(await aiRepo.forgetMemoryItem('mem-10', { soft: false })).toBe(true);
    expect(await aiRepo.listMemoryProvenance('mem-10')).toEqual([]);
    expect((await aiRepo.listAuditLogs('memory_items', 'mem-10')).length).toBeGreaterThanOrEqual(4);

    // 挂起运行互斥状态转移与过期
    await aiRepo.savePendingRun({
      runId: 'run-1',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-1',
      stateJson: { step: 1 },
      expiresAt: '2027-01-02T09:00:00.000+08:00',
      createdAt: ANCHOR_ISO,
    });
    expect((await aiRepo.listPendingRuns('sess-1', ANCHOR_ISO)).length).toBe(1);

    const firstTransition = await aiRepo.transitionPendingRunStatus(
      'run-1',
      'awaiting_approval',
      'resumed',
    );
    const secondTransition = await aiRepo.transitionPendingRunStatus(
      'run-1',
      'awaiting_approval',
      'resumed',
    );
    expect(firstTransition.transitioned).toBe(true);
    expect(secondTransition.transitioned).toBe(false);
    expect(secondTransition.reason).toBe('status_mismatch');

    // 幂等键 TTL 检查与清理
    await aiRepo.recordIdempotencyKey({
      key: 'idem-short',
      runId: 'run-1',
      nowIso: ANCHOR_ISO,
      ttlMs: 60_000,
    });
    expect(await aiRepo.hasIdempotencyKey('idem-short', `${MOBILE_ANCHOR_DATE}T09:00:30.000+08:00`)).toBe(true);
    expect(await aiRepo.hasIdempotencyKey('idem-short', `${MOBILE_ANCHOR_DATE}T09:02:00.000+08:00`)).toBe(false);
    expect(await aiRepo.purgeExpiredIdempotencyKeys(`${MOBILE_ANCHOR_DATE}T09:02:00.000+08:00`)).toBe(1);

    // sync_peers CRUD
    await aiRepo.upsertSyncPeer({
      deviceId: 'desk-1',
      deviceName: '主力台式机',
      hostUrl: 'http://192.168.1.20:39200',
      pairedAt: ANCHOR_ISO,
      lastSyncedAt: null,
      syncCursor: null,
      deviceFingerprint: 'fp-abc',
    });
    expect((await aiRepo.listSyncPeers()).length).toBe(1);
    await aiRepo.updateSyncPeerCursor('desk-1', 'cur-1', '2027-01-01T10:00:00.000+08:00');
    expect((await aiRepo.getSyncPeer('desk-1'))?.syncCursor).toBe('cur-1');
    expect(await aiRepo.removeSyncPeer('desk-1')).toBe(true);
    expect(await aiRepo.getSyncPeer('desk-1')).toBeNull();

    // 快照导出与合并保护 user_locked
    const exported = await aiRepo.exportAiV2Snapshot();
    const mergeRes = await aiRepo.importOrMergeAiV2Snapshot({
      ...exported,
      profileFields: [
        {
          fieldKey: 'chronotype_peak',
          category: '作息与精力',
          label: '高效专注黄金时段',
          valueText: '被同步覆盖的错误值',
          authority: 'ai_inferred',
          confidence: 0.99,
          evidenceCount: 10,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'ai',
          createdAt: ANCHOR_ISO,
          updatedAt: '2027-01-20T00:00:00.000Z',
        },
        {
          fieldKey: 'work_mode',
          category: '偏好',
          label: '协作模式',
          valueText: '番茄钟 25 分钟',
          authority: 'ai_inferred',
          confidence: 0.8,
          evidenceCount: 2,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'ai',
          createdAt: ANCHOR_ISO,
          updatedAt: '2027-01-20T00:00:00.000Z',
        },
      ],
    });
    expect(mergeRes.skippedLockedProfileFields).toContain('chronotype_peak');
    expect((await aiRepo.getProfileField('chronotype_peak'))?.valueText).toBe('上午 09:30–11:30');
    expect((await aiRepo.getProfileField('work_mode'))?.valueText).toBe('番茄钟 25 分钟');
  });

  it('事务抛出异常时完整回滚所有变更（含嵌套保存点）', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const repo = createCollectionRepository(driver, { now: () => ANCHOR_ISO });

    await repo.upsertEntity('tasks', {
      id: 'rollback-base',
      title: '原始任务',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: ANCHOR_ISO,
      updatedAt: ANCHOR_ISO,
      deletedAt: null,
    });

    await expect(
      driver.withTransactionAsync(async () => {
        await driver.runAsync(
          'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
          ['rollback-temp', MOBILE_ANCHOR_DATE, 'todo', 'single', ANCHOR_ISO, JSON.stringify({ id: 'rollback-temp' })],
        );
        throw new Error('simulated failure');
      }),
    ).rejects.toThrow('simulated failure');

    expect(await repo.getEntityById('tasks', 'rollback-temp')).toBeNull();
    expect((await repo.getEntityById('tasks', 'rollback-base'))?.title).toBe('原始任务');

    await driver.withTransactionAsync(async () => {
      await driver.runAsync(
        'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
        ['outer-ok', MOBILE_ANCHOR_DATE, 'todo', 'single', ANCHOR_ISO, JSON.stringify({ id: 'outer-ok', title: '外层保留' })],
      );
      await expect(
        driver.withTransactionAsync(async () => {
          await driver.runAsync(
            'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
            ['inner-fail', MOBILE_ANCHOR_DATE, 'todo', 'single', ANCHOR_ISO, JSON.stringify({ id: 'inner-fail' })],
          );
          throw new Error('inner failure');
        }),
      ).rejects.toThrow('inner failure');
    });

    expect(await repo.getEntityById('tasks', 'outer-ok')).toBeTruthy();
    expect(await repo.getEntityById('tasks', 'inner-fail')).toBeNull();
  });

  it('SqlitePlatformAdapter 自动种子化、保留用户修改、支持订阅与 resetDemoSandbox，且引导入口返回 sqlite 模式', async () => {
    const sharedDriver = createInMemorySqlDriver();
    const adapter = createSqlitePlatformAdapter({
      driver: sharedDriver,
      anchorDate: MOBILE_ANCHOR_DATE,
    });

    expect(adapter.mode).toBe('sqlite');
    const events: PlatformDbChangeEvent['collection'][] = [];
    const unsubscribe = adapter.db.subscribe((ev) => events.push(ev.collection));

    const snap = await adapter.db.getSnapshot();
    expect(snap.tasks.length).toBeGreaterThanOrEqual(5);
    expect(snap.journals[MOBILE_ANCHOR_DATE]?.lifeLog).toContain('青竹移动端');
    expect((await adapter.notes.listTree()).length).toBeGreaterThanOrEqual(2);
    expect((await adapter.getInternals().aiMemory.listProfileFields()).length).toBe(2);

    await adapter.db.upsertEntity('tasks', {
      id: 'user-edit-task',
      title: '用户自定义任务',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: ANCHOR_ISO,
      updatedAt: ANCHOR_ISO,
      deletedAt: null,
    });
    expect(events).toContain('tasks');

    // 重新打开同一数据库不应覆盖用户已写入的数据
    const reopened = createSqlitePlatformAdapter({
      driver: sharedDriver,
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    const reopenedSnap = await reopened.db.getSnapshot();
    expect(reopenedSnap.tasks.some((t) => t.id === 'user-edit-task')).toBe(true);

    // 重置演示沙盒后恢复初始种子
    const resetSnap = await adapter.db.resetDemoSandbox();
    expect(resetSnap.tasks.some((t) => t.id === 'user-edit-task')).toBe(false);
    expect(events).toContain('all');

    const posterRes = await adapter.media.savePosterToAlbum('file:///tmp/poster.png', 'daily.png');
    expect(posterRes.ok).toBe(true);
    const shareRes = await adapter.media.shareFile('file:///tmp/poster.png', '今日总结');
    expect(shareRes.ok).toBe(true);

    unsubscribe();

    const bootstrapped = createTrackAPlatformAdapter();
    expect(bootstrapped?.mode).toBe('sqlite');
  });
});
