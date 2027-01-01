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
  ARRAY_COLLECTIONS,
  SCHEMA_DDL,
  SCHEMA_VERSION,
  SCHEMA_VERSION_META_KEY,
  SqliteSchemaVersionTooNewError,
  SYNC_EXCLUDED_COLLECTIONS,
  ensureSchema,
  readMetaValue,
  readSchemaVersion,
} from '../schema';
import { createInMemorySqlDriver, type MobileSqlDriver } from '../sqliteDriver';
import {
  DEMO_SEED_SETTINGS_BASELINE_META_KEY,
  createSqlitePlatformAdapter,
} from '../sqlitePlatformAdapter';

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
      driver.withTransactionAsync(async (tx) => {
        await tx.runAsync(
          'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
          ['rollback-temp', MOBILE_ANCHOR_DATE, 'todo', 'single', ANCHOR_ISO, JSON.stringify({ id: 'rollback-temp' })],
        );
        throw new Error('simulated failure');
      }),
    ).rejects.toThrow('simulated failure');

    expect(await repo.getEntityById('tasks', 'rollback-temp')).toBeNull();
    expect((await repo.getEntityById('tasks', 'rollback-base'))?.title).toBe('原始任务');

    await driver.withTransactionAsync(async (tx) => {
      await tx.runAsync(
        'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
        ['outer-ok', MOBILE_ANCHOR_DATE, 'todo', 'single', ANCHOR_ISO, JSON.stringify({ id: 'outer-ok', title: '外层保留' })],
      );
      await expect(
        tx.withTransactionAsync(async (innerTx) => {
          await innerTx.runAsync(
            'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
            ['inner-fail', MOBILE_ANCHOR_DATE, 'todo', 'single', ANCHOR_ISO, JSON.stringify({ id: 'inner-fail' })],
          );
          throw new Error('inner failure');
        }),
      ).rejects.toThrow('inner failure');
    });

    expect(await repo.getEntityById('tasks', 'outer-ok')).toBeTruthy();
    expect(await repo.getEntityById('tasks', 'inner-fail')).toBeNull();

    // 两个并发独立事务严格串行：A 抛出回滚，绝不影响 B 提交落盘
    let notifyAEntered: () => void = () => {};
    const aEntered = new Promise<void>((resolve) => {
      notifyAEntered = resolve;
    });
    let releaseA: () => void = () => {};
    const aGate = new Promise<void>((resolve) => {
      releaseA = resolve;
    });

    const txA = driver
      .withTransactionAsync(async (tx) => {
        await tx.runAsync(
          'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
          ['concurrent-a-fail', MOBILE_ANCHOR_DATE, 'todo', 'single', ANCHOR_ISO, JSON.stringify({ id: 'concurrent-a-fail' })],
        );
        notifyAEntered();
        await aGate;
        throw new Error('txA boom');
      })
      .catch((err: unknown) => (err instanceof Error ? err.message : String(err)));

    await aEntered;
    const txB = driver.withTransactionAsync(async (tx) => {
      await tx.runAsync(
        'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
        ['concurrent-b-ok', MOBILE_ANCHOR_DATE, 'todo', 'single', ANCHOR_ISO, JSON.stringify({ id: 'concurrent-b-ok', title: '并发独立保留' })],
      );
    });
    await Promise.resolve();
    releaseA();

    expect(await txA).toBe('txA boom');
    await txB;
    expect(await repo.getEntityById('tasks', 'concurrent-a-fail')).toBeNull();
    expect((await repo.getEntityById('tasks', 'concurrent-b-ok'))?.title).toBe('并发独立保留');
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
    expect(bootstrapped?.isDemoSandbox).toBe(false);
  });

  it('ensureSchema 兼容桌面端 v2 库补齐缺失的 updated_at/deleted_at，且 superseded_by 声明 ON DELETE SET NULL', async () => {
    const memoryDdl = SCHEMA_DDL.find((ddl) => ddl.includes('"memory_items"'));
    expect(memoryDdl).toContain('superseded_by TEXT REFERENCES memory_items(id) ON DELETE SET NULL');

    const desktopDriver = createInMemorySqlDriver();
    await desktopDriver.execAsync('CREATE TABLE IF NOT EXISTS "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    await desktopDriver.runAsync('INSERT INTO "meta" (key, value) VALUES (?, ?)', [
      SCHEMA_VERSION_META_KEY,
      JSON.stringify(2),
    ]);
    await desktopDriver.execAsync(
      'CREATE TABLE IF NOT EXISTS "journals" (date TEXT PRIMARY KEY, payload TEXT NOT NULL)',
    );
    for (const table of ARRAY_COLLECTIONS) {
      await desktopDriver.execAsync(
        `CREATE TABLE IF NOT EXISTS "${table}" (seq INTEGER PRIMARY KEY AUTOINCREMENT, ext_id TEXT, date TEXT, status TEXT, type TEXT, payload TEXT NOT NULL)`,
      );
    }

    await ensureSchema(desktopDriver);

    for (const table of ARRAY_COLLECTIONS) {
      const cols = await desktopDriver.getAllAsync<{ name: string }>(`PRAGMA table_info("${table}")`);
      const names = new Set(cols.map((c) => c.name));
      expect(names.has('updated_at')).toBe(true);
      expect(names.has('deleted_at')).toBe(true);
    }
    const journalCols = await desktopDriver.getAllAsync<{ name: string }>('PRAGMA table_info("journals")');
    expect(journalCols.some((c) => c.name === 'updated_at')).toBe(true);
  });

  it('collectionRepository 使用桌面 mergeSettingsPatch 保留嵌套设置，并为缺失时间戳补全与查询 NULL 行', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const repo = createCollectionRepository(driver, { now: () => ANCHOR_ISO });

    await repo.updateSettings({
      general: { greetings: { morning: '早安青竹' } },
      focus: { lock: { defaultMode: 'work-focus', cooldownSeconds: 120 } },
      ai: {
        weeklyReflectionSchedule: {
          enabled: true,
          weekday: 'friday',
          lastPromptedDate: MOBILE_ANCHOR_DATE,
        },
      },
    });

    // 后续局部更新不应丢失 nested focus.lock / ai.weeklyReflectionSchedule / general.greetings
    const updated = await repo.updateSettings({
      general: { username: '青竹新昵称' },
      focus: { defaultDuration: 45 },
      ai: { model: 'gpt-4.1-mini' },
    });
    expect(updated.general.username).toBe('青竹新昵称');
    expect(updated.general.greetings).toEqual({ morning: '早安青竹' });
    expect(updated.focus.lock?.defaultMode).toBe('work-focus');
    expect(updated.focus.lock?.cooldownSeconds).toBe(120);
    expect(updated.ai.weeklyReflectionSchedule).toEqual({
      enabled: true,
      weekday: 'friday',
      lastPromptedDate: MOBILE_ANCHOR_DATE,
    });

    // upsert / replaceAllFromSnapshot 对无 updatedAt 的实体回填 now()
    await repo.upsertEntity('habits', {
      id: 'habit-no-ts',
      name: '晨间饮水',
      type: 'boolean',
      archived: false,
      color: '#10b981',
      icon: 'droplet',
      createdAt: '',
      deletedAt: null,
    } as unknown as Parameters<typeof repo.upsertEntity<'habits'>>[1]);
    const rawHabitRow = await driver.getFirstAsync<{ updated_at: string | null }>(
      'SELECT updated_at FROM "habits" WHERE ext_id = ?',
      ['habit-no-ts'],
    );
    expect(rawHabitRow?.updated_at).toBe(new Date(Date.parse(ANCHOR_ISO)).toISOString());

    // listChangesSince 应返回 updated_at IS NULL 的历史行（dailyStats 除外）
    await driver.runAsync(
      'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, NULL, NULL, ?)',
      [
        'legacy-null-ts',
        MOBILE_ANCHOR_DATE,
        'todo',
        'single',
        JSON.stringify({ id: 'legacy-null-ts', title: '旧库无时间戳任务' }),
      ],
    );
    const delta = await repo.listChangesSince('tasks', `${MOBILE_ANCHOR_DATE}T23:59:59.000Z`);
    expect(delta.some((t) => t.id === 'legacy-null-ts')).toBe(true);
    expect(await repo.listChangesSince('dailyStats', `${MOBILE_ANCHOR_DATE}T00:00:00.000Z`)).toEqual([]);
  });

  it('aiMemoryRepository 覆盖硬删清空 superseded_by、两遍导入、invalidAt 胜负、同戳墓碑、user_locked 更新、NaN clamp 与 sync_peers UTC 规范化', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });

    // 1. 硬删被引用记忆时，先将引用者的 superseded_by 置 NULL
    await aiRepo.addMemoryItem({
      id: 'mem-new',
      memoryType: 'semantic',
      domain: 'study',
      title: '新版习惯',
      content: '每晚 22:30 复盘',
      createdAt: ANCHOR_ISO,
      confidence: Number.NaN,
      importance: Number.NaN,
    });
    const clampedMem = await aiRepo.getMemoryItem('mem-new');
    expect(clampedMem?.confidence).toBe(0);
    expect(clampedMem?.importance).toBe(1);

    await aiRepo.addMemoryItem({
      id: 'mem-old',
      memoryType: 'semantic',
      domain: 'study',
      title: '旧版习惯',
      content: '每晚 23:30 复盘',
      createdAt: ANCHOR_ISO,
    });
    await aiRepo.invalidateMemoryItem('mem-old', {
      supersededBy: 'mem-new',
      invalidAt: '2027-01-02T00:00:00.000Z',
    });
    expect(await aiRepo.forgetMemoryItem('mem-new', { soft: false })).toBe(true);
    expect((await aiRepo.getMemoryItem('mem-old', { includeDeleted: true }))?.supersededBy).toBeNull();

    // 2. upsertSyncPeer 规范化 pairedAt / lastSyncedAt 为 UTC ISO
    const peer = await aiRepo.upsertSyncPeer({
      deviceId: 'desk-tz',
      deviceName: '桌面端',
      hostUrl: 'http://192.168.1.9:39200',
      pairedAt: '2027-01-01T10:00:00.000+08:00',
      lastSyncedAt: '2027-01-01T11:30:00.000+08:00',
      syncCursor: 'c-1',
      deviceFingerprint: null,
    });
    expect(peer.pairedAt).toBe('2027-01-01T02:00:00.000Z');
    expect(peer.lastSyncedAt).toBe('2027-01-01T03:30:00.000Z');

    // 3. 预设本地 user_locked / user_edited 画像与已处理提案
    await aiRepo.upsertProfileField({
      fieldKey: 'locked_key',
      category: '作息',
      label: '锁定项',
      valueText: '旧锁定值',
      actor: 'user',
      authority: 'user_locked',
      nowIso: '2027-01-01T08:00:00.000Z',
    });
    await aiRepo.upsertProfileField({
      fieldKey: 'edited_key',
      category: '作息',
      label: '手动项',
      valueText: '用户手改值',
      actor: 'user',
      authority: 'user_edited',
      nowIso: '2027-01-01T08:00:00.000Z',
    });
    await aiRepo.proposeProfileRevision({
      id: 'prop-resolved',
      fieldKey: 'sleep_goal',
      proposedValue: '23:00',
      rationale: '理由',
      evidenceRefs: [],
      confidence: 0.8,
      nowIso: '2027-01-01T08:00:00.000Z',
    });
    await aiRepo.resolveProfileProposal('prop-resolved', 'rejected', {
      nowIso: '2027-01-01T09:00:00.000Z',
    });

    // 4. 快照合并：更新 user_locked、阻止 ai_inferred 覆盖 user_edited、拒绝 pending 覆盖已处理提案、
    //    两遍导入 child -> parent、missing provenance 不崩、invalidAt 与同戳 deletedAt 胜出
    const mergeRes = await aiRepo.importOrMergeAiV2Snapshot({
      exportedAt: ANCHOR_ISO,
      profileFields: [
        {
          fieldKey: 'locked_key',
          category: '作息',
          label: '锁定项',
          valueText: '远端新锁定值',
          authority: 'user_locked',
          confidence: 1,
          evidenceCount: 1,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'user',
          createdAt: '2027-01-01T08:00:00.000Z',
          updatedAt: '2027-01-05T08:00:00.000Z',
        },
        {
          fieldKey: 'edited_key',
          category: '作息',
          label: '手动项',
          valueText: 'AI 错误覆盖',
          authority: 'ai_inferred',
          confidence: 0.99,
          evidenceCount: 5,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'ai',
          createdAt: '2027-01-01T08:00:00.000Z',
          updatedAt: '2027-01-09T08:00:00.000Z',
        },
      ],
      profileProposals: [
        {
          id: 'prop-resolved',
          fieldKey: 'sleep_goal',
          currentValue: null,
          proposedValue: '23:00',
          rationale: '远端仍为 pending',
          evidenceRefs: [],
          confidence: 0.8,
          status: 'pending',
          cooldownUntil: null,
          createdAt: '2027-01-10T00:00:00.000Z',
          resolvedAt: null,
        },
      ],
      memories: [
        {
          id: 'mem-child',
          memoryType: 'semantic',
          domain: 'study',
          title: '子记忆先出现',
          content: '引用后面才出现的父记忆',
          segmentedText: '子记忆',
          tags: [],
          validFrom: MOBILE_ANCHOR_DATE,
          validTo: null,
          createdAt: '2027-01-01T08:00:00.000Z',
          invalidAt: '2027-01-04T00:00:00.000Z',
          supersededBy: 'mem-parent',
          status: 'invalidated',
          importance: 5,
          confidence: 0.8,
          evidenceCount: 1,
          lastAccessedAt: null,
          lastConfirmedAt: '2027-01-01T08:00:00.000Z',
          pinned: false,
          authority: 'user_explicit',
          privacyLevel: 'standard',
          deletedAt: null,
          provenance: undefined as unknown as [],
        },
        {
          id: 'mem-parent',
          memoryType: 'semantic',
          domain: 'study',
          title: '父记忆后出现',
          content: '被子记忆引用',
          segmentedText: '父记忆',
          tags: [],
          validFrom: MOBILE_ANCHOR_DATE,
          validTo: null,
          createdAt: '2027-01-01T08:00:00.000Z',
          invalidAt: null,
          supersededBy: 'non-existent-id',
          status: 'active',
          importance: 5,
          confidence: 0.8,
          evidenceCount: 1,
          lastAccessedAt: null,
          lastConfirmedAt: '2027-01-01T08:00:00.000Z',
          pinned: false,
          authority: 'user_explicit',
          privacyLevel: 'standard',
          deletedAt: null,
          provenance: [],
        },
        {
          id: 'mem-old',
          memoryType: 'semantic',
          domain: 'study',
          title: '旧版习惯（远端更新失效）',
          content: 'invalidAt 更新',
          segmentedText: '旧版习惯',
          tags: [],
          validFrom: MOBILE_ANCHOR_DATE,
          validTo: null,
          createdAt: ANCHOR_ISO,
          invalidAt: '2027-01-06T00:00:00.000Z',
          supersededBy: null,
          status: 'invalidated',
          importance: 5,
          confidence: 0.8,
          evidenceCount: 1,
          lastAccessedAt: null,
          lastConfirmedAt: ANCHOR_ISO,
          pinned: false,
          authority: 'ai_inferred',
          privacyLevel: 'standard',
          deletedAt: null,
          provenance: [],
        },
      ],
      pendingRuns: [],
      auditLogs: [],
    });

    expect((await aiRepo.getProfileField('locked_key'))?.valueText).toBe('远端新锁定值');
    expect((await aiRepo.getProfileField('edited_key'))?.valueText).toBe('用户手改值');
    expect(mergeRes.skippedLockedProfileFields).toContain('edited_key');
    expect((await aiRepo.getProfileProposal('prop-resolved'))?.status).toBe('rejected');
    expect((await aiRepo.getMemoryItem('mem-child', { includeDeleted: true }))?.supersededBy).toBe('mem-parent');
    expect((await aiRepo.getMemoryItem('mem-parent'))?.supersededBy).toBeNull();
    expect((await aiRepo.getMemoryItem('mem-old', { includeDeleted: true }))?.title).toBe(
      '旧版习惯（远端更新失效）',
    );

    // 5. 同时间戳墓碑胜出，后续同戳活跃记录不得复活墓碑
    await aiRepo.importOrMergeAiV2Snapshot({
      exportedAt: ANCHOR_ISO,
      profileFields: [],
      profileProposals: [],
      memories: [
        {
          ...(await aiRepo.getMemoryItem('mem-parent'))!,
          deletedAt: '2027-01-01T08:00:00.000Z',
          lastConfirmedAt: '2027-01-01T08:00:00.000Z',
          provenance: [],
        },
      ],
      pendingRuns: [],
      auditLogs: [],
    });
    expect(await aiRepo.getMemoryItem('mem-parent')).toBeNull();

    await aiRepo.importOrMergeAiV2Snapshot({
      exportedAt: ANCHOR_ISO,
      profileFields: [],
      profileProposals: [],
      memories: [
        {
          ...(await aiRepo.getMemoryItem('mem-parent', { includeDeleted: true }))!,
          title: '不应复活',
          deletedAt: null,
          lastConfirmedAt: '2027-01-01T08:00:00.000Z',
          provenance: [],
        },
      ],
      pendingRuns: [],
      auditLogs: [],
    });
    expect(await aiRepo.getMemoryItem('mem-parent')).toBeNull();
  });

  it('SqlitePlatformAdapter 保护已有用户数据不被种子覆盖，resetDemoSandbox 清理对端密钥并隔离监听者异常', async () => {
    const prePopulatedDriver = createInMemorySqlDriver();
    await ensureSchema(prePopulatedDriver);
    const repo = createCollectionRepository(prePopulatedDriver, { now: () => ANCHOR_ISO });
    await repo.upsertEntity('tasks', {
      id: 'existing-user-task',
      title: '用户原有数据',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: ANCHOR_ISO,
      updatedAt: ANCHOR_ISO,
      deletedAt: null,
    });

    const adapter = createSqlitePlatformAdapter({
      driver: prePopulatedDriver,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => ANCHOR_ISO,
    });

    // 通过 ai.* 触发 ensureInitialized()，不应清掉已有用户数据
    await adapter.ai.listPendingRuns();
    const snap = await adapter.db.getSnapshot();
    expect(snap.tasks.map((t) => t.id)).toEqual(['existing-user-task']);

    const sentinelRaw = await readMetaValue(prePopulatedDriver, 'demo_seed_v1_applied');
    expect(JSON.parse(sentinelRaw ?? '{}')).toEqual({
      skippedExistingData: true,
      appliedAt: ANCHOR_ISO,
    });

    // emitChange 隔离订阅者异常
    const received: string[] = [];
    adapter.db.subscribe(() => {
      throw new Error('broken listener');
    });
    adapter.db.subscribe((ev) => {
      received.push(ev.collection);
    });
    await adapter.db.upsertEntity('tasks', {
      id: 'notify-task',
      title: '通知测试',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: ANCHOR_ISO,
      updatedAt: ANCHOR_ISO,
      deletedAt: null,
    });
    expect(received).toContain('tasks');

    // resetDemoSandbox 在删除 sync_peers 前清理对应 sync token
    const internals = adapter.getInternals();
    await internals.secretStore.saveSyncToken('peer-reset-1', 'secret-token-1');
    await internals.aiMemory.upsertSyncPeer({
      deviceId: 'peer-reset-1',
      deviceName: '待清理设备',
      hostUrl: 'http://192.168.1.30:39200',
      pairedAt: ANCHOR_ISO,
      lastSyncedAt: null,
      syncCursor: null,
      deviceFingerprint: null,
    });
    expect(await internals.secretStore.getSyncToken('peer-reset-1')).toBe('secret-token-1');

    await Promise.all([adapter.db.resetDemoSandbox(), adapter.db.resetDemoSandbox()]);
    expect(await internals.secretStore.getSyncToken('peer-reset-1')).toBeNull();
    expect(await internals.aiMemory.listSyncPeers()).toEqual([]);
  });

  it('hasExistingUserData 检测 dietRecords 与 settings_kv 等全部非 meta 表，且 half-seeded(in_progress) 触发自动恢复', async () => {
    // 1. 仅存在 dietRecords 时视为已有用户数据，不被演示种子覆盖
    const dietDriver = createInMemorySqlDriver();
    await ensureSchema(dietDriver);
    const dietRepo = createCollectionRepository(dietDriver, { now: () => ANCHOR_ISO });
    await dietRepo.upsertEntity('dietRecords', {
      id: 'diet-only-user',
      date: MOBILE_ANCHOR_DATE,
      type: 'lunch',
      name: '用户真实午餐',
      calories: 560,
      createdAt: ANCHOR_ISO,
      updatedAt: ANCHOR_ISO,
    } as unknown as Parameters<typeof dietRepo.upsertEntity<'dietRecords'>>[1]);

    const dietAdapter = createSqlitePlatformAdapter({
      driver: dietDriver,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => ANCHOR_ISO,
    });
    const dietSnap = await dietAdapter.db.getSnapshot();
    expect(dietSnap.dietRecords.map((r) => r.id)).toEqual(['diet-only-user']);
    expect(dietSnap.tasks).toEqual([]);
    expect(JSON.parse((await readMetaValue(dietDriver, 'demo_seed_v1_applied')) ?? '{}')).toEqual({
      skippedExistingData: true,
      appliedAt: ANCHOR_ISO,
    });

    // 2. 仅存在 settings_kv 时同样视为已有用户数据
    const settingsDriver = createInMemorySqlDriver();
    await ensureSchema(settingsDriver);
    await settingsDriver.runAsync(
      'INSERT OR REPLACE INTO "settings_kv" (key, value) VALUES (?, ?)',
      ['general', JSON.stringify({ username: '老用户' })],
    );
    const settingsAdapter = createSqlitePlatformAdapter({
      driver: settingsDriver,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => ANCHOR_ISO,
    });
    const settingsSnap = await settingsAdapter.db.getSnapshot();
    expect(settingsSnap.settings?.general.username).toBe('老用户');
    expect(settingsSnap.tasks).toEqual([]);

    // 3. demo_seed_v1_applied 为 state: 'in_progress' 时，即使 tasks 已有残余数据也必须重新完成播种并标记 completed
    const halfSeededDriver = createInMemorySqlDriver();
    await ensureSchema(halfSeededDriver);
    await halfSeededDriver.runAsync(
      'INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)',
      [
        'demo_seed_v1_applied',
        JSON.stringify({ state: 'in_progress', startedAt: ANCHOR_ISO }),
      ],
    );
    await halfSeededDriver.runAsync(
      'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
      [
        'partial-seed-task',
        MOBILE_ANCHOR_DATE,
        'todo',
        'single',
        ANCHOR_ISO,
        JSON.stringify({ id: 'partial-seed-task', title: '残余半成品' }),
      ],
    );
    const recoveredAdapter = createSqlitePlatformAdapter({
      driver: halfSeededDriver,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => ANCHOR_ISO,
    });
    const recoveredSnap = await recoveredAdapter.db.getSnapshot();
    expect(recoveredSnap.tasks.some((t) => t.id === 'partial-seed-task')).toBe(false);
    expect(recoveredSnap.tasks.length).toBeGreaterThanOrEqual(5);
    expect(
      JSON.parse((await readMetaValue(halfSeededDriver, 'demo_seed_v1_applied')) ?? '{}'),
    ).toEqual({
      state: 'completed',
      appliedAt: ANCHOR_ISO,
      anchorDate: MOBILE_ANCHOR_DATE,
    });
  });

  it('ensureSchema 迁移桌面端 v2 库时回填 updated_at/deleted_at（含 journals）并为既有 memory_items 补齐 deleted_at', async () => {
    const desktopDriver = createInMemorySqlDriver();
    await desktopDriver.execAsync(
      'CREATE TABLE IF NOT EXISTS "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    );
    await desktopDriver.runAsync('INSERT INTO "meta" (key, value) VALUES (?, ?)', [
      SCHEMA_VERSION_META_KEY,
      JSON.stringify(2),
    ]);
    await desktopDriver.execAsync(
      'CREATE TABLE IF NOT EXISTS "journals" (date TEXT PRIMARY KEY, payload TEXT NOT NULL)',
    );
    for (const table of ARRAY_COLLECTIONS) {
      await desktopDriver.execAsync(
        `CREATE TABLE IF NOT EXISTS "${table}" (seq INTEGER PRIMARY KEY AUTOINCREMENT, ext_id TEXT, date TEXT, status TEXT, type TEXT, payload TEXT NOT NULL)`,
      );
    }
    await desktopDriver.execAsync(
      `CREATE TABLE IF NOT EXISTS "memory_items" (
        id TEXT PRIMARY KEY,
        memory_type TEXT NOT NULL,
        domain TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        segmented_text TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        valid_from TEXT NOT NULL,
        valid_to TEXT,
        created_at TEXT NOT NULL,
        invalid_at TEXT,
        superseded_by TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        importance INTEGER NOT NULL DEFAULT 5,
        confidence REAL NOT NULL DEFAULT 0.7,
        evidence_count INTEGER NOT NULL DEFAULT 1,
        last_accessed_at TEXT,
        last_confirmed_at TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        authority TEXT NOT NULL DEFAULT 'ai_inferred',
        privacy_level TEXT NOT NULL DEFAULT 'standard',
        embedding_blob BLOB
      )`,
    );

    await desktopDriver.runAsync(
      'INSERT INTO "tasks" (ext_id, date, status, type, payload) VALUES (?, ?, ?, ?, ?)',
      [
        'desk-task-1',
        MOBILE_ANCHOR_DATE,
        'todo',
        'single',
        JSON.stringify({
          id: 'desk-task-1',
          updatedAt: '2027-01-01T10:30:00.000+08:00',
          deletedAt: '2027-01-01T11:00:00.000+08:00',
        }),
      ],
    );
    await desktopDriver.runAsync(
      'INSERT INTO "tasks" (ext_id, date, status, type, payload) VALUES (?, ?, ?, ?, ?)',
      ['desk-task-fallback', MOBILE_ANCHOR_DATE, 'todo', 'single', '{not-valid-json'],
    );
    await desktopDriver.runAsync(
      'INSERT INTO "journals" (date, payload) VALUES (?, ?)',
      [
        MOBILE_ANCHOR_DATE,
        JSON.stringify({
          date: MOBILE_ANCHOR_DATE,
          lifeLog: '桌面日记',
          updatedAt: '2027-01-01T12:00:00.000+08:00',
        }),
      ],
    );

    const migrationNow = '2027-01-01T08:00:00.000Z';
    await ensureSchema(desktopDriver, { now: () => migrationNow });

    const migratedTask = await desktopDriver.getFirstAsync<{
      updated_at: string | null;
      deleted_at: string | null;
    }>('SELECT updated_at, deleted_at FROM "tasks" WHERE ext_id = ?', ['desk-task-1']);
    expect(migratedTask).toEqual({
      updated_at: '2027-01-01T03:00:00.000Z',
      deleted_at: '2027-01-01T03:00:00.000Z',
    });

    const fallbackTask = await desktopDriver.getFirstAsync<{
      updated_at: string | null;
      deleted_at: string | null;
    }>('SELECT updated_at, deleted_at FROM "tasks" WHERE ext_id = ?', ['desk-task-fallback']);
    expect(fallbackTask).toEqual({
      updated_at: migrationNow,
      deleted_at: null,
    });

    const migratedJournal = await desktopDriver.getFirstAsync<{ updated_at: string | null }>(
      'SELECT updated_at FROM "journals" WHERE date = ?',
      [MOBILE_ANCHOR_DATE],
    );
    expect(migratedJournal?.updated_at).toBe('2027-01-01T04:00:00.000Z');

    const memCols = await desktopDriver.getAllAsync<{ name: string }>(
      'PRAGMA table_info("memory_items")',
    );
    expect(memCols.some((c) => c.name === 'deleted_at')).toBe(true);
  });

  it('AI v2 导入将 +08:00 时间戳规范化为 UTC Z、守卫空数组与 NaN evidenceCount，且 restoreMemoryItem 清空 superseded_by', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });

    await aiRepo.importOrMergeAiV2Snapshot({
      exportedAt: ANCHOR_ISO,
      profileFields: [
        {
          fieldKey: 'tz_profile',
          category: '作息',
          label: '时区测试',
          valueText: 'UTC 规范化',
          authority: 'user_edited',
          confidence: 0.9,
          evidenceCount: Number.NaN,
          evidenceRefs: undefined as unknown as [],
          privacyLevel: 'standard',
          updatedBy: 'user',
          createdAt: '2027-01-01T10:00:00.000+08:00',
          updatedAt: '2027-01-01T12:00:00.000+08:00',
        },
      ],
      profileProposals: [
        {
          id: 'tz-prop',
          fieldKey: 'tz_profile',
          currentValue: null,
          proposedValue: '新值',
          rationale: '理由',
          evidenceRefs: undefined as unknown as [],
          confidence: 0.8,
          status: 'rejected',
          cooldownUntil: '2027-01-08T10:00:00.000+08:00',
          createdAt: '2027-01-01T09:00:00.000+08:00',
          resolvedAt: '2027-01-01T11:00:00.000+08:00',
        },
      ],
      memories: [
        {
          id: 'tz-target',
          memoryType: 'semantic',
          domain: 'study',
          title: '新目标记忆',
          content: '替代者',
          segmentedText: '新目标',
          tags: undefined as unknown as string[],
          validFrom: MOBILE_ANCHOR_DATE,
          validTo: null,
          createdAt: '2027-01-01T10:00:00.000+08:00',
          invalidAt: null,
          supersededBy: null,
          status: 'active',
          importance: 6,
          confidence: 0.8,
          evidenceCount: Number.NaN,
          lastAccessedAt: '2027-01-01T13:00:00.000+08:00',
          lastConfirmedAt: '2027-01-01T14:00:00.000+08:00',
          pinned: false,
          authority: 'user_explicit',
          privacyLevel: 'standard',
          deletedAt: null,
          provenance: [
            {
              id: 1,
              memoryId: 'tz-target',
              sourceType: 'journals',
              sourceId: MOBILE_ANCHOR_DATE,
              sourceDate: MOBILE_ANCHOR_DATE,
              sourceExcerpt: '摘录',
              createdAt: '2027-01-01T10:00:00.000+08:00',
            },
          ],
        },
        {
          id: 'tz-old',
          memoryType: 'semantic',
          domain: 'study',
          title: '被替代旧记忆',
          content: '待恢复',
          segmentedText: '被替代',
          tags: ['旧'],
          validFrom: MOBILE_ANCHOR_DATE,
          validTo: null,
          createdAt: '2027-01-01T09:00:00.000+08:00',
          invalidAt: '2027-01-01T15:00:00.000+08:00',
          supersededBy: 'tz-target',
          status: 'invalidated',
          importance: 5,
          confidence: 0.7,
          evidenceCount: 0,
          lastAccessedAt: null,
          lastConfirmedAt: '2027-01-01T09:00:00.000+08:00',
          pinned: false,
          authority: 'ai_inferred',
          privacyLevel: 'standard',
          deletedAt: '2027-01-01T16:00:00.000+08:00',
          provenance: [],
        },
      ],
      pendingRuns: [
        {
          runId: 'tz-run',
          sessionId: 'sess-tz',
          assistantMessageId: 'msg-tz',
          stateJson: '{}',
          expectedVersions: undefined as unknown as [],
          idempotencyKey: null,
          status: 'awaiting_approval',
          expiresAt: '2027-01-02T10:00:00.000+08:00',
          createdAt: '2027-01-01T10:00:00.000+08:00',
          updatedAt: '2027-01-01T11:00:00.000+08:00',
        },
      ],
      auditLogs: [
        {
          id: 99,
          targetTable: 'memory_items',
          targetId: 'tz-target',
          action: 'insert',
          actor: 'user',
          beforeJson: null,
          afterJson: null,
          reason: null,
          createdAt: '2027-01-01T10:00:00.000+08:00',
        },
      ],
    });

    const profile = await aiRepo.getProfileField('tz_profile');
    expect(profile?.createdAt).toBe('2027-01-01T02:00:00.000Z');
    expect(profile?.updatedAt).toBe('2027-01-01T04:00:00.000Z');
    expect(profile?.evidenceCount).toBe(1);
    expect(profile?.evidenceRefs).toEqual([]);

    const proposal = await aiRepo.getProfileProposal('tz-prop');
    expect(proposal?.cooldownUntil).toBe('2027-01-08T02:00:00.000Z');
    expect(proposal?.createdAt).toBe('2027-01-01T01:00:00.000Z');
    expect(proposal?.resolvedAt).toBe('2027-01-01T03:00:00.000Z');
    expect(proposal?.evidenceRefs).toEqual([]);

    const target = await aiRepo.getMemoryItem('tz-target');
    expect(target?.createdAt).toBe('2027-01-01T02:00:00.000Z');
    expect(target?.lastAccessedAt).toBe('2027-01-01T05:00:00.000Z');
    expect(target?.lastConfirmedAt).toBe('2027-01-01T06:00:00.000Z');
    expect(target?.tags).toEqual([]);
    expect(target?.evidenceCount).toBe(1);
    expect(target?.provenance[0]?.createdAt).toBe('2027-01-01T02:00:00.000Z');

    const oldRow = await driver.getFirstAsync<{ deleted_at: string | null; invalid_at: string | null }>(
      'SELECT deleted_at, invalid_at FROM "memory_items" WHERE id = ?',
      ['tz-old'],
    );
    expect(oldRow).toEqual({
      deleted_at: '2027-01-01T08:00:00.000Z',
      invalid_at: '2027-01-01T07:00:00.000Z',
    });

    const run = await aiRepo.getPendingRun('tz-run');
    expect(run?.expiresAt).toBe('2027-01-02T02:00:00.000Z');
    expect(run?.createdAt).toBe('2027-01-01T02:00:00.000Z');
    expect(run?.updatedAt).toBe('2027-01-01T03:00:00.000Z');
    expect(run?.expectedVersions).toEqual([]);

    const restored = await aiRepo.restoreMemoryItem('tz-old', '2027-01-02T09:00:00.000+08:00');
    expect(restored?.status).toBe('active');
    expect(restored?.invalidAt).toBeNull();
    expect(restored?.supersededBy).toBeNull();
    expect(restored?.lastConfirmedAt).toBe('2027-01-02T01:00:00.000Z');

    const logs = await aiRepo.listAuditLogs('memory_items', 'tz-target');
    expect(logs[0]?.createdAt).toBe('2027-01-01T02:00:00.000Z');
  });

  it('内存驱动 closeAsync 等待进行中事务完成后再清空，且 getSnapshot/exportAiV2Snapshot 均在事务内原子读取', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);

    const events: string[] = [];
    let notifyEntered: () => void = () => {};
    const entered = new Promise<void>((resolve) => {
      notifyEntered = resolve;
    });
    let releaseTx: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseTx = resolve;
    });

    const txPromise = driver.withTransactionAsync(async (tx) => {
      events.push('tx-start');
      await tx.runAsync(
        'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
        ['close-drain-task', MOBILE_ANCHOR_DATE, 'todo', 'single', ANCHOR_ISO, '{}'],
      );
      notifyEntered();
      await gate;
      events.push('tx-end');
    });
    await entered;
    const closePromise = driver.closeAsync().then(() => {
      events.push('closed');
    });
    await Promise.resolve();
    expect(events).toEqual(['tx-start']);
    releaseTx();
    await Promise.all([txPromise, closePromise]);
    expect(events).toEqual(['tx-start', 'tx-end', 'closed']);
    expect(driver.getTableNames()).toEqual([]);

    // 校验快照导出包裹在 withTransactionAsync 内
    const txDriver = createInMemorySqlDriver();
    await ensureSchema(txDriver);
    let txCalls = 0;
    const wrappedDriver: MobileSqlDriver = {
      ...txDriver,
      withTransactionAsync: <T,>(
        fn: (tx: MobileSqlDriver) => Promise<T>,
      ): Promise<T> => {
        txCalls += 1;
        return txDriver.withTransactionAsync(fn);
      },
    };
    const colRepo = createCollectionRepository(wrappedDriver, { now: () => ANCHOR_ISO });
    const aiRepo = createAiMemoryRepository(wrappedDriver, { now: () => ANCHOR_ISO });
    await colRepo.getSnapshot();
    await aiRepo.exportAiV2Snapshot();
    expect(txCalls).toBe(2);
  });

  it('R3-S03 & R3-Y01: 演示播种写入初始设置基线并清理旧对端 sync baseline 元数据', async () => {
    const driver = createInMemorySqlDriver();
    const adapter = createSqlitePlatformAdapter({
      driver,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => ANCHOR_ISO,
    });

    await adapter.ensureReady();
    const expectedBaseline = JSON.stringify(createDemoSeedDBData(MOBILE_ANCHOR_DATE).settings);
    expect(await readMetaValue(driver, DEMO_SEED_SETTINGS_BASELINE_META_KEY)).toBe(
      expectedBaseline,
    );

    // 写入过期对端基线与无关保留键
    await driver.runAsync('INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)', [
      'mobile_sync_notes_manifest_peer_old',
      '{}',
    ]);
    await driver.runAsync('INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)', [
      'mobile_sync_settings_baseline_peer_old',
      '{}',
    ]);
    await driver.runAsync('INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)', [
      'mobile_sync_notes_meta_baseline_peer_old',
      '{}',
    ]);
    await driver.runAsync('INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)', [
      'mobile_sync_device_id',
      '"keep-me"',
    ]);

    await adapter.db.resetDemoSandbox();

    expect(await readMetaValue(driver, 'mobile_sync_notes_manifest_peer_old')).toBeNull();
    expect(await readMetaValue(driver, 'mobile_sync_settings_baseline_peer_old')).toBeNull();
    expect(await readMetaValue(driver, 'mobile_sync_notes_meta_baseline_peer_old')).toBeNull();
    expect(await readMetaValue(driver, 'mobile_sync_device_id')).toBe('"keep-me"');
    expect(await readMetaValue(driver, DEMO_SEED_SETTINGS_BASELINE_META_KEY)).toBe(
      expectedBaseline,
    );
  });

  it('R3-S04 & R3-S05: AI v2 合并严格遵循 deleted > invalidated > active 平局规则与 pending_run 终态保护', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });
    const ts = '2027-01-05T08:00:00.000Z';

    const baseMem = {
      id: 'tie-mem',
      memoryType: 'semantic' as const,
      domain: 'study',
      title: '活跃记忆',
      content: '内容',
      segmentedText: '活跃',
      tags: [],
      validFrom: MOBILE_ANCHOR_DATE,
      validTo: null,
      createdAt: ts,
      invalidAt: null as string | null,
      supersededBy: null,
      status: 'active' as 'active' | 'archived' | 'invalidated',
      importance: 5,
      confidence: 0.8,
      evidenceCount: 1,
      lastAccessedAt: null,
      lastConfirmedAt: ts,
      pinned: false,
      authority: 'user_explicit' as const,
      privacyLevel: 'standard' as const,
      deletedAt: null as string | null,
      provenance: [],
    };

    const mergeOneMem = (mem: typeof baseMem) =>
      aiRepo.importOrMergeAiV2Snapshot({
        exportedAt: ts,
        profileFields: [],
        profileProposals: [],
        memories: [mem],
        pendingRuns: [],
        auditLogs: [],
      });

    expect((await mergeOneMem(baseMem)).memoriesMerged).toBe(1);
    // 同戳同态 active -> active 跳过写入
    expect((await mergeOneMem({ ...baseMem, title: '同态不应改写' })).memoriesMerged).toBe(0);
    expect((await aiRepo.getMemoryItem('tie-mem'))?.title).toBe('活跃记忆');

    // 同戳 active -> invalidated 胜出
    const invalidatedMem = { ...baseMem, status: 'invalidated' as const, invalidAt: ts, title: '已失效' };
    expect((await mergeOneMem(invalidatedMem)).memoriesMerged).toBe(1);
    expect((await aiRepo.getMemoryItem('tie-mem', { includeDeleted: true }))?.invalidAt).toBe(ts);

    // 同戳 invalidated -> active 被拒
    expect((await mergeOneMem({ ...baseMem, title: '不得复活' })).memoriesMerged).toBe(0);
    // 同戳 invalidated -> invalidated 跳过
    expect((await mergeOneMem({ ...invalidatedMem, title: '同态失效不应改写' })).memoriesMerged).toBe(0);
    expect((await aiRepo.getMemoryItem('tie-mem', { includeDeleted: true }))?.title).toBe('已失效');

    // 同戳 invalidated -> deleted 胜出
    const deletedMem = { ...invalidatedMem, deletedAt: ts, title: '已软删' };
    expect((await mergeOneMem(deletedMem)).memoriesMerged).toBe(1);
    expect(await aiRepo.getMemoryItem('tie-mem')).toBeNull();

    // 同戳 deleted -> invalidated 与 deleted -> deleted 均跳过
    expect((await mergeOneMem({ ...invalidatedMem, title: '不得从软删降级' })).memoriesMerged).toBe(0);
    expect((await mergeOneMem({ ...deletedMem, title: '同态软删不应改写' })).memoriesMerged).toBe(0);
    expect((await aiRepo.getMemoryItem('tie-mem', { includeDeleted: true }))?.title).toBe('已软删');

    // R3-S05: pending_runs 终态保护与同戳同态跳过
    await aiRepo.savePendingRun({
      runId: 'run-term',
      sessionId: 'sess-term',
      assistantMessageId: 'msg-term',
      stateJson: '{}',
      status: 'awaiting_approval',
      expiresAt: '2027-01-10T00:00:00.000Z',
      createdAt: ts,
      updatedAt: ts,
    });
    const baseRun = (await aiRepo.getPendingRun('run-term'))!;

    // 同戳同态 awaiting_approval 跳过
    expect(
      (
        await aiRepo.importOrMergeAiV2Snapshot({
          exportedAt: ts,
          profileFields: [],
          profileProposals: [],
          memories: [],
          pendingRuns: [{ ...baseRun, stateJson: '{"noop":true}' }],
          auditLogs: [],
        })
      ).pendingRunsMerged,
    ).toBe(0);
    expect((await aiRepo.getPendingRun('run-term'))?.stateJson).toBe('{}');

    // 同戳 awaiting_approval -> rejected 生效
    expect(
      (
        await aiRepo.importOrMergeAiV2Snapshot({
          exportedAt: ts,
          profileFields: [],
          profileProposals: [],
          memories: [],
          pendingRuns: [{ ...baseRun, status: 'rejected' }],
          auditLogs: [],
        })
      ).pendingRunsMerged,
    ).toBe(1);
    expect((await aiRepo.getPendingRun('run-term'))?.status).toBe('rejected');

    // 即使 incoming 更新时间更晚，也不允许从终态回退到 awaiting_approval
    expect(
      (
        await aiRepo.importOrMergeAiV2Snapshot({
          exportedAt: '2027-01-09T00:00:00.000Z',
          profileFields: [],
          profileProposals: [],
          memories: [],
          pendingRuns: [
            {
              ...baseRun,
              status: 'awaiting_approval',
              updatedAt: '2027-01-09T00:00:00.000Z',
            },
          ],
          auditLogs: [],
        })
      ).pendingRunsMerged,
    ).toBe(0);
    expect((await aiRepo.getPendingRun('run-term'))?.status).toBe('rejected');
  });

  it('R3-Y05: replaceAllFromSnapshot 与 importOrMergeAiV2Snapshot 支持复用外部事务句柄并随外层原子回滚', async () => {
    const rawDriver = createInMemorySqlDriver();
    await ensureSchema(rawDriver);
    let rootTxCalls = 0;
    const trackedDriver: MobileSqlDriver = {
      ...rawDriver,
      withTransactionAsync: <T,>(fn: (tx: MobileSqlDriver) => Promise<T>): Promise<T> => {
        rootTxCalls += 1;
        return rawDriver.withTransactionAsync(fn);
      },
    };
    const colRepo = createCollectionRepository(trackedDriver, { now: () => ANCHOR_ISO });
    const aiRepo = createAiMemoryRepository(trackedDriver, { now: () => ANCHOR_ISO });

    await colRepo.upsertEntity('tasks', {
      id: 'tx-keep-task',
      title: '事务外原任务',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: ANCHOR_ISO,
      updatedAt: ANCHOR_ISO,
      deletedAt: null,
    });

    rootTxCalls = 0;
    await expect(
      trackedDriver.withTransactionAsync(async (tx) => {
        await colRepo.replaceAllFromSnapshot(createDemoSeedDBData(MOBILE_ANCHOR_DATE), tx);
        await aiRepo.importOrMergeAiV2Snapshot(
          {
            exportedAt: ANCHOR_ISO,
            profileFields: [
              {
                fieldKey: 'tx_profile',
                category: '测试',
                label: '事务画像',
                valueText: '应回滚',
                authority: 'user_edited',
                confidence: 1,
                evidenceCount: 1,
                evidenceRefs: [],
                privacyLevel: 'standard',
                updatedBy: 'user',
                createdAt: ANCHOR_ISO,
                updatedAt: ANCHOR_ISO,
              },
            ],
            profileProposals: [],
            memories: [],
            pendingRuns: [],
            auditLogs: [],
          },
          { nowIso: ANCHOR_ISO, tx },
        );
        throw new Error('outer rollback');
      }),
    ).rejects.toThrow('outer rollback');

    // 只开启了外层 1 次事务，且业务集合与 AI v2 变更全部回滚
    expect(rootTxCalls).toBe(1);
    expect((await colRepo.listCollection('tasks')).map((t) => t.id)).toEqual(['tx-keep-task']);
    expect(await aiRepo.getProfileField('tx_profile')).toBeNull();
  });

  it('R3-S06 & R3-S07: 增量查询跳过损坏 JSON，RECENCY_FIELDS 包含 deletedAt 并取最大有效时间戳', async () => {
    // R3-S06: 跳过损坏行
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const repo = createCollectionRepository(driver, { now: () => ANCHOR_ISO });

    await repo.upsertEntity('tasks', {
      id: 'valid-delta-task',
      title: '正常增量任务',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: '2027-01-01T08:00:00.000Z',
      updatedAt: '2027-01-01T10:00:00.000Z',
      deletedAt: null,
    });
    await driver.runAsync(
      'INSERT INTO "tasks" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, NULL, ?)',
      ['corrupt-task', MOBILE_ANCHOR_DATE, 'todo', 'single', '2027-01-01T11:00:00.000Z', '{broken'],
    );
    await repo.upsertJournal(MOBILE_ANCHOR_DATE, {
      lifeLog: '正常日记',
      updatedAt: '2027-01-01T10:00:00.000Z',
    });
    await driver.runAsync(
      'INSERT INTO "journals" (date, updated_at, payload) VALUES (?, ?, ?)',
      ['2027-01-02', '2027-01-01T11:00:00.000Z', '{bad-json'],
    );
    await driver.runAsync(
      'INSERT INTO "journals" (date, updated_at, payload) VALUES (?, ?, ?)',
      ['2027-01-03', '2027-01-01T11:00:00.000Z', 'null'],
    );

    const taskChanges = await repo.listChangesSince('tasks', '2027-01-01T09:00:00.000Z');
    expect(taskChanges.map((t) => t.id)).toEqual(['valid-delta-task']);
    const journalChanges = await repo.listJournalChangesSince('2027-01-01T09:00:00.000Z');
    expect(journalChanges.map((j) => j.date)).toEqual([MOBILE_ANCHOR_DATE]);

    // R3-S07: replaceAllFromSnapshot 去重与 updated_at 列选取所有 RECENCY_FIELDS（含 deletedAt）最大值
    const baseSnapshot = createDemoSeedDBData(MOBILE_ANCHOR_DATE);
    await repo.replaceAllFromSnapshot({
      ...baseSnapshot,
      tasks: [
        {
          id: 'dup-recency',
          title: '旧活跃记录',
          status: 'todo',
          dateMode: 'single',
          planDate: MOBILE_ANCHOR_DATE,
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: '2027-01-01T01:00:00.000Z',
          updatedAt: '2027-01-01T05:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'dup-recency',
          title: 'updatedAt 较旧但 deletedAt 更新的软删记录',
          status: 'todo',
          dateMode: 'single',
          planDate: MOBILE_ANCHOR_DATE,
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: '2027-01-01T01:00:00.000Z',
          updatedAt: '2027-01-01T02:00:00.000Z',
          deletedAt: '2027-01-01T09:00:00.000Z',
        },
      ],
    });
    const dedupedRow = await driver.getFirstAsync<{ updated_at: string; deleted_at: string }>(
      'SELECT updated_at, deleted_at FROM "tasks" WHERE ext_id = ?',
      ['dup-recency'],
    );
    expect(dedupedRow).toEqual({
      updated_at: '2027-01-01T09:00:00.000Z',
      deleted_at: '2027-01-01T09:00:00.000Z',
    });

    // R3-S07: schema.ts 迁移回填也选取包括 deletedAt 在内的最大有效时间戳
    const migrateDriver = createInMemorySqlDriver();
    await migrateDriver.execAsync(
      'CREATE TABLE IF NOT EXISTS "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    );
    await migrateDriver.runAsync('INSERT INTO "meta" (key, value) VALUES (?, ?)', [
      SCHEMA_VERSION_META_KEY,
      JSON.stringify(2),
    ]);
    await migrateDriver.execAsync(
      'CREATE TABLE IF NOT EXISTS "journals" (date TEXT PRIMARY KEY, payload TEXT NOT NULL)',
    );
    for (const table of ARRAY_COLLECTIONS) {
      await migrateDriver.execAsync(
        `CREATE TABLE IF NOT EXISTS "${table}" (seq INTEGER PRIMARY KEY AUTOINCREMENT, ext_id TEXT, date TEXT, status TEXT, type TEXT, payload TEXT NOT NULL)`,
      );
    }
    await migrateDriver.runAsync(
      'INSERT INTO "tasks" (ext_id, date, status, type, payload) VALUES (?, ?, ?, ?, ?)',
      [
        'mig-max-ts',
        MOBILE_ANCHOR_DATE,
        'todo',
        'single',
        JSON.stringify({
          id: 'mig-max-ts',
          updatedAt: 'not-a-date',
          createdAt: '2027-01-01T01:00:00.000Z',
          deletedAt: '2027-01-01T07:30:00.000Z',
        }),
      ],
    );
    await ensureSchema(migrateDriver, { now: () => ANCHOR_ISO });
    const migRow = await migrateDriver.getFirstAsync<{ updated_at: string; deleted_at: string }>(
      'SELECT updated_at, deleted_at FROM "tasks" WHERE ext_id = ?',
      ['mig-max-ts'],
    );
    expect(migRow).toEqual({
      updated_at: '2027-01-01T07:30:00.000Z',
      deleted_at: '2027-01-01T07:30:00.000Z',
    });
  });

  it('R3-S08: resetDemoSandbox 播种失败时清空 initPromise 以便下次自动恢复，ensureInitialized 传递 now 给 ensureSchema', async () => {
    // 1. resetDemoSandbox 失败后重置 initPromise 并通过 ensureReady 自动恢复
    let failClearOnce = false;
    const baseDriver = createInMemorySqlDriver();
    const flakyNotesFs = {
      listTree: async () => [],
      readNote: async () => null,
      writeNote: async (relativePath: string, content: string) => ({
        path: relativePath,
        title: relativePath,
        content,
        sha256: '0'.repeat(64),
        updatedAt: ANCHOR_ISO,
      }),
      deleteNote: async () => true,
      searchNotes: async () => [],
      readMeta: async () => ({}),
      writeMeta: async () => {},
      listFileDigests: async () => [],
      readAllRawFiles: async () => [],
      clearAllNotes: async () => {
        if (failClearOnce) {
          failClearOnce = false;
          throw new Error('notes disk busy');
        }
      },
      seedNotes: async () => {},
    };
    const flakyAdapter = createSqlitePlatformAdapter({
      driver: baseDriver,
      notesFs: flakyNotesFs,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => ANCHOR_ISO,
    });
    await flakyAdapter.ensureReady();
    failClearOnce = true;
    await expect(flakyAdapter.db.resetDemoSandbox()).rejects.toThrow('notes disk busy');
    expect(JSON.parse((await readMetaValue(baseDriver, 'demo_seed_v1_applied')) ?? '{}').state).toBe(
      'in_progress',
    );
    // initPromise 已清空，下次 ensureReady 会重新执行初始化并从 in_progress 恢复至 completed
    await flakyAdapter.ensureReady();
    expect(JSON.parse((await readMetaValue(baseDriver, 'demo_seed_v1_applied')) ?? '{}').state).toBe(
      'completed',
    );

    // 2. ensureInitialized 透传 { now } 给 ensureSchema
    const legacyDriver = createInMemorySqlDriver();
    await legacyDriver.execAsync(
      'CREATE TABLE IF NOT EXISTS "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    );
    await legacyDriver.runAsync('INSERT INTO "meta" (key, value) VALUES (?, ?)', [
      SCHEMA_VERSION_META_KEY,
      JSON.stringify(2),
    ]);
    await legacyDriver.execAsync(
      'CREATE TABLE IF NOT EXISTS "journals" (date TEXT PRIMARY KEY, payload TEXT NOT NULL)',
    );
    for (const table of ARRAY_COLLECTIONS) {
      await legacyDriver.execAsync(
        `CREATE TABLE IF NOT EXISTS "${table}" (seq INTEGER PRIMARY KEY AUTOINCREMENT, ext_id TEXT, date TEXT, status TEXT, type TEXT, payload TEXT NOT NULL)`,
      );
    }
    await legacyDriver.runAsync(
      'INSERT INTO "tasks" (ext_id, date, status, type, payload) VALUES (?, ?, ?, ?, ?)',
      ['legacy-now-task', MOBILE_ANCHOR_DATE, 'todo', 'single', '{corrupt'],
    );
    const fixedNow = '2027-02-03T04:05:06.000Z';
    const migratedAdapter = createSqlitePlatformAdapter({
      driver: legacyDriver,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => fixedNow,
    });
    await migratedAdapter.ensureReady();
    const row = await legacyDriver.getFirstAsync<{ updated_at: string }>(
      'SELECT updated_at FROM "tasks" WHERE ext_id = ?',
      ['legacy-now-task'],
    );
    expect(row?.updated_at).toBe(fixedNow);
  });
});
