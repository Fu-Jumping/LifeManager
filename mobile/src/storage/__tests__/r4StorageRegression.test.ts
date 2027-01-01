import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import { createDemoSeedDBData } from '@/contracts/MockPlatformAdapter';
import { createAiMemoryRepository } from '../aiMemoryRepository';
import { createCollectionRepository } from '../collectionRepository';
import {
  createInMemoryNotesBackend,
  createNotesFilesystem,
  normalizeNotePosixPath,
} from '../notesFilesystem';
import {
  ARRAY_COLLECTIONS,
  MAX_VALID_DATE_MS,
  SCHEMA_VERSION_META_KEY,
  ensureSchema,
  readMetaValue,
} from '../schema';
import { createMobileSecretStore, type SecretStorageBackend } from '../secretStore';
import { createInMemorySqlDriver } from '../sqliteDriver';
import { createSqlitePlatformAdapter } from '../sqlitePlatformAdapter';

const ANCHOR_ISO = '2027-01-01T08:00:00.000Z';

const createLegacyV2Driver = async () => {
  const driver = createInMemorySqlDriver();
  await driver.execAsync(
    'CREATE TABLE IF NOT EXISTS "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  );
  await driver.runAsync('INSERT INTO "meta" (key, value) VALUES (?, ?)', [
    SCHEMA_VERSION_META_KEY,
    JSON.stringify(2),
  ]);
  await driver.execAsync(
    'CREATE TABLE IF NOT EXISTS "journals" (date TEXT PRIMARY KEY, payload TEXT NOT NULL)',
  );
  for (const table of ARRAY_COLLECTIONS) {
    await driver.execAsync(
      `CREATE TABLE IF NOT EXISTS "${table}" (seq INTEGER PRIMARY KEY AUTOINCREMENT, ext_id TEXT, date TEXT, status TEXT, type TEXT, payload TEXT NOT NULL)`,
    );
  }
  return driver;
};

describe('Round-4 存储层回归测试（R4-S01..R4-S11）', () => {
  it('R4-S01 / R4-Y04 / R4-Y12: notesFilesystem 执行 NFC、Windows 非法名/长度校验并隔离点前缀路径', async () => {
    // NFC 规范化
    expect(normalizeNotePosixPath('e\u0301/笔记.md')).toBe('\u00e9/笔记.md');
    // 内部元数据路径仍可通过 normalizeNotePosixPath
    expect(normalizeNotePosixPath('.lifemanager/note-meta.json')).toBe(
      '.lifemanager/note-meta.json',
    );
    // 合法相似名称与 255 字符边界允许通过
    expect(normalizeNotePosixPath('COM0.md')).toBe('COM0.md');
    expect(normalizeNotePosixPath('CONSOLE.md')).toBe('CONSOLE.md');
    const exact255 = `${'a'.repeat(252)}.md`;
    expect(exact255.length).toBe(255);
    expect(normalizeNotePosixPath(exact255)).toBe(exact255);

    const invalidPaths = [
      'a<b>.md',
      'a"b.md',
      'a|b.md',
      'a?b.md',
      'a*b.md',
      'note:stream.md',
      'dir/sub:name.md',
      'dir /note.md',
      'dir./note.md',
      'note.md.',
      'note.md. ',
      'CON',
      'CON.md',
      'prn.txt',
      'AUX',
      'nul.md',
      'COM1',
      'com9.md',
      'LPT1.txt',
      'lpt9',
      `${'a'.repeat(253)}.md`,
    ];
    for (const badPath of invalidPaths) {
      expect(() => normalizeNotePosixPath(badPath), badPath).toThrow();
    }

    const backend = createInMemoryNotesBackend();
    const fs = createNotesFilesystem({ backend, now: () => ANCHOR_ISO });

    // assertWritableNotePath 拒绝点前缀隐藏文件或目录
    await expect(fs.writeNote('.hidden.md', 'secret')).rejects.toThrow();
    await expect(fs.writeNote('dir/.env', 'secret')).rejects.toThrow();
    await expect(fs.deleteNote('.hidden.md')).rejects.toThrow();
    await expect(fs.writeMeta('.hidden.md', { tags: ['x'] })).rejects.toThrow();
    await expect(fs.seedNotes({ '.git/config': 'x' })).rejects.toThrow();
    await expect(fs.seedNotes({ 'ok.md': '# ok' }, { '.hidden.md': { tags: ['x'] } })).rejects.toThrow();

    // listNoteRecords 过滤所有包含点前缀段的记录
    const listBackend = createInMemoryNotesBackend();
    const listFs = createNotesFilesystem({ backend: listBackend, now: () => ANCHOR_ISO });
    await listBackend.writeText('.hidden.md', 'hidden content', ANCHOR_ISO);
    await listBackend.writeText('notes/.secret/item.md', 'hidden nested', ANCHOR_ISO);
    await listBackend.writeText('visible.md', 'normal content', ANCHOR_ISO);

    expect((await listFs.listTree()).map((n) => n.path)).toEqual(['visible.md']);
    expect((await listFs.listFileDigests()).map((d) => d.path)).toEqual(['visible.md']);
    expect((await listFs.readAllRawFiles()).map((r) => r.path)).toEqual(['visible.md']);
    expect(await listFs.searchNotes('hidden')).toEqual([]);
  });

  it('R4-S10: clearAllNotes 受 withMetaWriteLock 串行保护，不与并发 writeMeta 交错', async () => {
    const events: string[] = [];
    let notifyMetaWriteEntered: () => void = () => {};
    const metaWriteEntered = new Promise<void>((resolve) => {
      notifyMetaWriteEntered = resolve;
    });
    let releaseMetaWrite: () => void = () => {};
    const metaWriteGate = new Promise<void>((resolve) => {
      releaseMetaWrite = resolve;
    });

    const baseBackend = createInMemoryNotesBackend();
    const gatedBackend = {
      ...baseBackend,
      async writeText(relPath: string, content: string, updatedAt: string) {
        if (relPath === '.lifemanager/note-meta.json') {
          events.push('meta-write-start');
          notifyMetaWriteEntered();
          await metaWriteGate;
          await baseBackend.writeText(relPath, content, updatedAt);
          events.push('meta-write-end');
          return;
        }
        await baseBackend.writeText(relPath, content, updatedAt);
      },
      async clear() {
        events.push('clear');
        await baseBackend.clear();
      },
    };

    const fs = createNotesFilesystem({ backend: gatedBackend, now: () => ANCHOR_ISO });
    const metaPromise = fs.writeMeta('a.md', { tags: ['locked'] });
    await metaWriteEntered;
    const clearPromise = fs.clearAllNotes();
    await Promise.resolve();
    expect(events).toEqual(['meta-write-start']);
    releaseMetaWrite();
    await Promise.all([metaPromise, clearPromise]);
    expect(events).toEqual(['meta-write-start', 'meta-write-end', 'clear']);
    expect(await fs.readMeta()).toEqual({});
  });

  it('R4-S02: resolveProfileProposal 默认保留已有 user_locked，并尊重显式 preserveLock 布尔值', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });

    // 1. 已有 user_locked，未传 preserveLock 时保留 user_locked
    await aiRepo.upsertProfileField({
      fieldKey: 'locked_keep',
      category: '作息',
      label: '锁定项',
      valueText: '旧值',
      actor: 'user',
      authority: 'user_locked',
      nowIso: ANCHOR_ISO,
    });
    await aiRepo.proposeProfileRevision({
      id: 'p-keep',
      fieldKey: 'locked_keep',
      proposedValue: '新值',
      rationale: '理由',
      evidenceRefs: [],
      confidence: 0.9,
      nowIso: ANCHOR_ISO,
    });
    const kept = await aiRepo.resolveProfileProposal('p-keep', 'accepted', {
      nowIso: '2027-01-02T00:00:00.000Z',
    });
    expect(kept.field?.authority).toBe('user_locked');
    expect(kept.field?.valueText).toBe('新值');

    // 2. 已有 user_locked，显式 preserveLock: false 时解除锁定为 user_edited
    await aiRepo.proposeProfileRevision({
      id: 'p-unlock',
      fieldKey: 'locked_keep',
      proposedValue: '解锁值',
      rationale: '理由',
      evidenceRefs: [],
      confidence: 0.9,
      nowIso: '2027-01-02T01:00:00.000Z',
    });
    const unlocked = await aiRepo.resolveProfileProposal('p-unlock', 'accepted', {
      nowIso: '2027-01-02T02:00:00.000Z',
      preserveLock: false,
    });
    expect(unlocked.field?.authority).toBe('user_edited');

    // 3. 已有 ai_inferred，显式 preserveLock: true 时升级为 user_locked
    await aiRepo.upsertProfileField({
      fieldKey: 'ai_upgrade',
      category: '偏好',
      label: '推断项',
      valueText: '旧值',
      actor: 'ai',
      authority: 'ai_inferred',
      nowIso: ANCHOR_ISO,
    });
    await aiRepo.proposeProfileRevision({
      id: 'p-lock',
      fieldKey: 'ai_upgrade',
      proposedValue: '锁定新值',
      rationale: '理由',
      evidenceRefs: [],
      confidence: 0.9,
      nowIso: ANCHOR_ISO,
    });
    const locked = await aiRepo.resolveProfileProposal('p-lock', 'accepted', {
      nowIso: '2027-01-02T00:00:00.000Z',
      preserveLock: true,
    });
    expect(locked.field?.authority).toBe('user_locked');
  });

  it('R4-S03 / R4-Y11: importOrMergeAiV2Snapshot 4 张表平局规则与 mergeEngine 对齐', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });
    const ts = '2027-01-05T08:00:00.000Z';

    // 1. user_profile_fields: 同戳 user_locked 重复导入跳过但不列入 skippedLockedProfileFields
    await aiRepo.upsertProfileField({
      fieldKey: 'lock_same_ts',
      category: '作息',
      label: '锁定项',
      valueText: '本地锁定值',
      actor: 'user',
      authority: 'user_locked',
      nowIso: ts,
    });
    const profileRes = await aiRepo.importOrMergeAiV2Snapshot({
      exportedAt: ts,
      profileFields: [
        {
          fieldKey: 'lock_same_ts',
          category: '作息',
          label: '锁定项',
          valueText: '远端同戳锁定值',
          authority: 'user_locked',
          confidence: 1,
          evidenceCount: 1,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'user',
          createdAt: ts,
          updatedAt: ts,
        },
      ],
      profileProposals: [],
      memories: [],
      pendingRuns: [],
      auditLogs: [],
    });
    expect(profileRes.profileFieldsMerged).toBe(0);
    expect(profileRes.skippedLockedProfileFields).toEqual([]);
    expect((await aiRepo.getProfileField('lock_same_ts'))?.valueText).toBe('本地锁定值');

    // 2. profile_revision_proposals: 同戳 pending -> accepted 胜出；accepted -> rejected 与 pending -> pending 跳过；时间戳取 Math.max(resolvedAt, createdAt)
    const propRes1 = await aiRepo.importOrMergeAiV2Snapshot({
      exportedAt: ts,
      profileFields: [],
      profileProposals: [
        {
          id: 'prop-tie',
          fieldKey: 'sleep',
          currentValue: null,
          proposedValue: '23:00',
          rationale: 'r',
          evidenceRefs: [],
          confidence: 0.8,
          status: 'pending',
          cooldownUntil: null,
          createdAt: ts,
          resolvedAt: null,
        },
      ],
      memories: [],
      pendingRuns: [],
      auditLogs: [],
    });
    expect(propRes1.proposalsMerged).toBe(1);

    // pending -> pending 同戳跳过
    expect(
      (
        await aiRepo.importOrMergeAiV2Snapshot({
          exportedAt: ts,
          profileFields: [],
          profileProposals: [
            {
              id: 'prop-tie',
              fieldKey: 'sleep',
              currentValue: null,
              proposedValue: '22:00',
              rationale: 'r',
              evidenceRefs: [],
              confidence: 0.8,
              status: 'pending',
              cooldownUntil: null,
              createdAt: ts,
              resolvedAt: null,
            },
          ],
          memories: [],
          pendingRuns: [],
          auditLogs: [],
        })
      ).proposalsMerged,
    ).toBe(0);
    expect((await aiRepo.getProfileProposal('prop-tie'))?.proposedValue).toBe('23:00');

    // pending -> accepted 同戳胜出
    expect(
      (
        await aiRepo.importOrMergeAiV2Snapshot({
          exportedAt: ts,
          profileFields: [],
          profileProposals: [
            {
              id: 'prop-tie',
              fieldKey: 'sleep',
              currentValue: null,
              proposedValue: '23:00',
              rationale: 'r',
              evidenceRefs: [],
              confidence: 0.8,
              status: 'accepted',
              cooldownUntil: null,
              createdAt: ts,
              resolvedAt: '2027-01-04T00:00:00.000Z', // 故意早于 createdAt 验证 Math.max
            },
          ],
          memories: [],
          pendingRuns: [],
          auditLogs: [],
        })
      ).proposalsMerged,
    ).toBe(1);
    expect((await aiRepo.getProfileProposal('prop-tie'))?.status).toBe('accepted');

    // accepted -> rejected 同戳跳过
    expect(
      (
        await aiRepo.importOrMergeAiV2Snapshot({
          exportedAt: ts,
          profileFields: [],
          profileProposals: [
            {
              id: 'prop-tie',
              fieldKey: 'sleep',
              currentValue: null,
              proposedValue: '23:00',
              rationale: 'r',
              evidenceRefs: [],
              confidence: 0.8,
              status: 'rejected',
              cooldownUntil: null,
              createdAt: ts,
              resolvedAt: ts,
            },
          ],
          memories: [],
          pendingRuns: [],
          auditLogs: [],
        })
      ).proposalsMerged,
    ).toBe(0);
    expect((await aiRepo.getProfileProposal('prop-tie'))?.status).toBe('accepted');

    // 3. memory_items: status='invalidated' 即使 invalidAt=null 也具备 rank=1，同戳可胜过 active(rank=0)
    await aiRepo.addMemoryItem({
      id: 'mem-status-rank',
      memoryType: 'semantic',
      domain: 'study',
      title: '活跃记忆',
      content: 'c',
      createdAt: ts,
      lastConfirmedAt: ts,
    });
    const memRankRes = await aiRepo.importOrMergeAiV2Snapshot({
      exportedAt: ts,
      profileFields: [],
      profileProposals: [],
      memories: [
        {
          ...(await aiRepo.getMemoryItem('mem-status-rank'))!,
          status: 'invalidated',
          invalidAt: null,
          deletedAt: null,
          title: '仅状态失效',
          provenance: [],
        },
      ],
      pendingRuns: [],
      auditLogs: [],
    });
    expect(memRankRes.memoriesMerged).toBe(1);
    expect((await aiRepo.getMemoryItem('mem-status-rank'))?.status).toBe('invalidated');

    // 4. agent_pending_runs: 同戳 rejected -> expired 跳过，awaiting_approval -> expired 生效
    await aiRepo.savePendingRun({
      runId: 'run-tie',
      sessionId: 's',
      assistantMessageId: 'm',
      stateJson: '{}',
      status: 'awaiting_approval',
      expiresAt: '2027-01-10T00:00:00.000Z',
      createdAt: ts,
      updatedAt: ts,
    });
    const baseRun = (await aiRepo.getPendingRun('run-tie'))!;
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
    expect(
      (
        await aiRepo.importOrMergeAiV2Snapshot({
          exportedAt: ts,
          profileFields: [],
          profileProposals: [],
          memories: [],
          pendingRuns: [{ ...baseRun, status: 'expired' }],
          auditLogs: [],
        })
      ).pendingRunsMerged,
    ).toBe(0);
    expect((await aiRepo.getPendingRun('run-tie'))?.status).toBe('rejected');
  });

  it('R4-S04: updateMemoryItem 维护 invalid_at/superseded_by、规范化 lastAccessedAt 并防御 NaN evidenceCount', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });

    const prof = await aiRepo.upsertProfileField({
      fieldKey: 'nan_prof',
      category: 'c',
      label: 'l',
      valueText: 'v',
      actor: 'user',
      evidenceCount: Number.NaN,
      nowIso: ANCHOR_ISO,
    });
    expect(prof.field.evidenceCount).toBe(1);

    await aiRepo.addMemoryItem({
      id: 'mem-sup',
      memoryType: 'semantic',
      domain: 'study',
      title: '替代记忆',
      content: 'c',
      createdAt: ANCHOR_ISO,
      evidenceCount: Number.NaN,
    });
    const target = await aiRepo.addMemoryItem({
      id: 'mem-life',
      memoryType: 'semantic',
      domain: 'study',
      title: '待更新记忆',
      content: 'c',
      createdAt: ANCHOR_ISO,
    });
    expect(target.evidenceCount).toBe(1);
    expect((await aiRepo.getMemoryItem('mem-sup'))?.evidenceCount).toBe(1);

    // active -> invalidated 写入 invalid_at 并规范化 lastAccessedAt / NaN evidenceCount
    const invalidated = await aiRepo.updateMemoryItem('mem-life', {
      status: 'invalidated',
      evidenceCount: Number.NaN,
      lastAccessedAt: '2027-01-02T10:30:00.000+08:00',
      nowIso: '2027-01-02T03:00:00.000Z',
    });
    expect(invalidated?.invalidAt).toBe('2027-01-02T03:00:00.000Z');
    expect(invalidated?.lastAccessedAt).toBe('2027-01-02T02:30:00.000Z');
    expect(invalidated?.evidenceCount).toBe(1);

    // 通过 invalidateMemoryItem 挂上 superseded_by，再次普通 update 不应丢失 invalid_at 与 superseded_by
    await aiRepo.invalidateMemoryItem('mem-life', {
      supersededBy: 'mem-sup',
      invalidAt: '2027-01-02T04:00:00.000Z',
    });
    const editedWhileInvalid = await aiRepo.updateMemoryItem('mem-life', {
      title: '失效期间改标题',
      nowIso: '2027-01-02T05:00:00.000Z',
    });
    expect(editedWhileInvalid?.invalidAt).toBe('2027-01-02T04:00:00.000Z');
    expect(editedWhileInvalid?.supersededBy).toBe('mem-sup');

    // invalidated -> active 清空 invalid_at 与 superseded_by
    const reactivated = await aiRepo.updateMemoryItem('mem-life', {
      status: 'active',
      nowIso: '2027-01-02T06:00:00.000Z',
    });
    expect(reactivated?.invalidAt).toBeNull();
    expect(reactivated?.supersededBy).toBeNull();
  });

  it('R4-S07 / R4-A06: onlyStandardPrivacy 在 limit 前过滤，listAuditLogs 支持单 targetId 与 UTC 审计去重', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });

    await aiRepo.addMemoryItem({
      id: 'mem-local-high',
      memoryType: 'semantic',
      domain: 'life',
      title: '仅本地高重要度',
      content: 'private',
      importance: 10,
      privacyLevel: 'local_only',
      createdAt: ANCHOR_ISO,
    });
    await aiRepo.addMemoryItem({
      id: 'mem-std',
      memoryType: 'semantic',
      domain: 'life',
      title: '标准可上传',
      content: 'standard',
      importance: 5,
      privacyLevel: 'standard',
      createdAt: ANCHOR_ISO,
    });

    const filtered = await aiRepo.listMemoryItems({
      onlyStandardPrivacy: true,
      limit: 1,
    });
    expect(filtered.map((m) => m.id)).toEqual(['mem-std']);

    // appendAuditLog 规范化 +08:00 为 UTC Z，并支持按 targetId 单条件查询
    const appended = await aiRepo.appendAuditLog({
      targetTable: 'custom_table',
      targetId: 'only-this-id',
      action: 'check',
      actor: 'user',
      beforeJson: null,
      afterJson: null,
      reason: 'tz',
      createdAt: '2027-01-03T10:00:00.000+08:00',
    });
    expect(appended.createdAt).toBe('2027-01-03T02:00:00.000Z');
    const byTargetId = await aiRepo.listAuditLogs(undefined, 'only-this-id');
    expect(byTargetId.map((l) => l.targetTable)).toEqual(['custom_table']);

    // 即使数据库中存在历史未规范化 +08:00 审计行，导入等价 UTC Z 也不应重复追加
    await driver.runAsync(
      `INSERT INTO "memory_audit_log" (target_table, target_id, action, actor, before_json, after_json, reason, created_at) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?)`,
      ['legacy_t', 'legacy-id', 'insert', 'ai', '2027-01-03T12:00:00.000+08:00'],
    );
    const dedupRes = await aiRepo.importOrMergeAiV2Snapshot({
      exportedAt: ANCHOR_ISO,
      profileFields: [],
      profileProposals: [],
      memories: [],
      pendingRuns: [],
      auditLogs: [
        {
          id: 1,
          targetTable: 'legacy_t',
          targetId: 'legacy-id',
          action: 'insert',
          actor: 'ai',
          beforeJson: null,
          afterJson: null,
          reason: null,
          createdAt: '2027-01-03T04:00:00.000Z',
        },
      ],
    });
    expect(dedupRes.auditLogsAdded).toBe(0);
  });

  it('R4-S05 / R4-Y09 / R4-S06: 边界时间戳防 RangeError、RECENCY_FIELDS 含 undoneAt/clearedAt、规范化非法时间与跳过坏快照项', async () => {
    expect(MAX_VALID_DATE_MS).toBe(8_640_000_000_000_000);

    // schema.ts 迁移回填：忽略 1e20 越界数值，选取 undoneAt / clearedAt 最大值
    const legacyDriver = await createLegacyV2Driver();
    await legacyDriver.runAsync(
      'INSERT INTO "tasks" (ext_id, date, status, type, payload) VALUES (?, ?, ?, ?, ?)',
      [
        'mig-undone',
        MOBILE_ANCHOR_DATE,
        'todo',
        'single',
        JSON.stringify({
          id: 'mig-undone',
          updatedAt: 1e20,
          createdAt: '2027-01-01T01:00:00.000Z',
          undoneAt: '2027-01-01T06:00:00.000Z',
        }),
      ],
    );
    await legacyDriver.runAsync(
      'INSERT INTO "tasks" (ext_id, date, status, type, payload) VALUES (?, ?, ?, ?, ?)',
      [
        'mig-cleared',
        MOBILE_ANCHOR_DATE,
        'todo',
        'single',
        JSON.stringify({
          id: 'mig-cleared',
          updatedAt: -1e20,
          createdAt: '2027-01-01T01:00:00.000Z',
          clearedAt: '2027-01-01T07:00:00.000Z',
        }),
      ],
    );
    await ensureSchema(legacyDriver, { now: () => ANCHOR_ISO });
    expect(
      await legacyDriver.getFirstAsync<{ updated_at: string }>(
        'SELECT updated_at FROM "tasks" WHERE ext_id = ?',
        ['mig-undone'],
      ),
    ).toEqual({ updated_at: '2027-01-01T06:00:00.000Z' });
    expect(
      await legacyDriver.getFirstAsync<{ updated_at: string }>(
        'SELECT updated_at FROM "tasks" WHERE ext_id = ?',
        ['mig-cleared'],
      ),
    ).toEqual({ updated_at: '2027-01-01T07:00:00.000Z' });

    // collectionRepository: softDeleteEntity/restoreEntity 回退非法时间、listChangesSince 忽略非法游标、replaceAllFromSnapshot 跳过 undefined 与非对象日记
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const repo = createCollectionRepository(driver, { now: () => ANCHOR_ISO });

    await repo.upsertEntity('tasks', {
      id: 'bad-ts-task',
      title: '越界时间任务',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: '2027-01-01T01:00:00.000Z',
      updatedAt: 1e20 as unknown as string,
      clearedAt: '2027-01-01T09:00:00.000Z',
      deletedAt: null,
    } as Parameters<typeof repo.upsertEntity<'tasks'>>[1]);
    expect(
      await driver.getFirstAsync<{ updated_at: string }>(
        'SELECT updated_at FROM "tasks" WHERE ext_id = ?',
        ['bad-ts-task'],
      ),
    ).toEqual({ updated_at: '2027-01-01T09:00:00.000Z' });

    await repo.softDeleteEntity('tasks', 'bad-ts-task', 'not-a-date');
    const deleted = await repo.getEntityById('tasks', 'bad-ts-task');
    expect(deleted?.deletedAt).toBe(ANCHOR_ISO);
    expect(deleted?.updatedAt).toBe(ANCHOR_ISO);

    await repo.restoreEntity('tasks', 'bad-ts-task', 'still-not-a-date');
    const restored = await repo.getEntityById('tasks', 'bad-ts-task');
    expect(restored?.deletedAt).toBeNull();
    expect(restored?.updatedAt).toBe(ANCHOR_ISO);

    // listChangesSince 非法 sinceIso 不应报错或按字面量字符串比较
    expect((await repo.listChangesSince('tasks', 'not-a-date')).map((t) => t.id)).toEqual([
      'bad-ts-task',
    ]);

    const baseSnap = createDemoSeedDBData(MOBILE_ANCHOR_DATE);
    await repo.replaceAllFromSnapshot({
      ...baseSnap,
      tasks: [
        undefined as unknown as (typeof baseSnap.tasks)[number],
        {
          id: 'dup-cleared',
          title: '旧版',
          status: 'todo',
          dateMode: 'single',
          planDate: MOBILE_ANCHOR_DATE,
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: '2027-01-01T01:00:00.000Z',
          updatedAt: '2027-01-01T02:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'dup-cleared',
          title: '新版（undoneAt 更新）',
          status: 'todo',
          dateMode: 'single',
          planDate: MOBILE_ANCHOR_DATE,
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: '2027-01-01T01:00:00.000Z',
          updatedAt: '2027-01-01T02:00:00.000Z',
          undoneAt: '2027-01-01T10:00:00.000Z',
          deletedAt: null,
        } as (typeof baseSnap.tasks)[number],
      ],
      journals: {
        [MOBILE_ANCHOR_DATE]: { date: MOBILE_ANCHOR_DATE, lifeLog: '合法日记', showInLibrary: true },
        '2027-01-02': null as unknown as (typeof baseSnap.journals)[string],
        '2027-01-03': 'bad-string' as unknown as (typeof baseSnap.journals)[string],
        '2027-01-04': [] as unknown as (typeof baseSnap.journals)[string],
      },
    });
    expect((await repo.getEntityById('tasks', 'dup-cleared'))?.title).toBe('新版（undoneAt 更新）');
    expect(Object.keys(await repo.getJournals())).toEqual([MOBILE_ANCHOR_DATE]);
  });

  it('R4-S08: secretStore 延迟读取旧版本号不得回退已递增的 cachedVersion', async () => {
    const map = new Map<string, string>([['qingzhu.ai.secret_version', '1']]);
    let notifyVersionReadStarted: () => void = () => {};
    const versionReadStarted = new Promise<void>((resolve) => {
      notifyVersionReadStarted = resolve;
    });
    let releaseFirstVersionRead: () => void = () => {};
    const firstVersionGate = new Promise<void>((resolve) => {
      releaseFirstVersionRead = resolve;
    });
    let holdOnce = true;

    const backend: SecretStorageBackend = {
      storageMode: 'safe-storage',
      canPersist: true,
      async getItem(key) {
        if (key === 'qingzhu.ai.secret_version' && holdOnce) {
          holdOnce = false;
          notifyVersionReadStarted();
          await firstVersionGate;
          return '1';
        }
        return map.get(key) ?? null;
      },
      async setItem(key, value) {
        map.set(key, value);
      },
      async deleteItem(key) {
        map.delete(key);
      },
    };

    const store = createMobileSecretStore({ backend });
    const staleStatusPromise = store.getApiKeyStatus();
    await versionReadStarted;
    const savedStatus = await store.saveApiKey('sk-race-key-123456');
    expect(savedStatus.secretVersion).toBe(2);

    releaseFirstVersionRead();
    const staleStatus = await staleStatusPromise;
    expect(staleStatus.secretVersion).toBe(2);
    expect((await store.getApiKeyStatus()).secretVersion).toBe(2);
  });

  it('R4-S09 / R4-Y01: seedDemoIntoStorage 使用精确前缀与键名清理同步元数据，不误删 LIKE 通配撞名键', async () => {
    const driver = createInMemorySqlDriver();
    const adapter = createSqlitePlatformAdapter({
      driver,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => ANCHOR_ISO,
    });
    await adapter.ensureReady();

    const toDelete = [
      'mobile_sync_notes_manifest_peerA',
      'mobile_sync_settings_baseline_peerA',
      'mobile_sync_notes_meta_baseline_peerA',
      'mobile_sync_last_settings_baseline',
    ];
    const toKeep = [
      'mobile_sync_notes_manifestXpeerA',
      'mobile_sync_settings_baselineXpeerA',
      'mobile_sync_notes_meta_baselineXpeerA',
      'mobile_sync_last_settings_baseline_extra',
    ];
    for (const key of [...toDelete, ...toKeep]) {
      await driver.runAsync('INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)', [
        key,
        '"v"',
      ]);
    }

    await adapter.db.resetDemoSandbox();

    for (const key of toDelete) {
      expect(await readMetaValue(driver, key), `should delete ${key}`).toBeNull();
    }
    for (const key of toKeep) {
      expect(await readMetaValue(driver, key), `should keep ${key}`).toBe('"v"');
    }
  });

  it('R4-S11: 内存 SQL 驱动 execUpdate 先暂存校验再落盘，约束冲突时零部分写入', async () => {
    const driver = createInMemorySqlDriver();
    await driver.execAsync(
      'CREATE TABLE "items" (id TEXT PRIMARY KEY, tag TEXT NOT NULL, code TEXT UNIQUE)',
    );
    await driver.runAsync('INSERT INTO "items" (id, tag, code) VALUES (?, ?, ?)', [
      'r1',
      'batch',
      'c1',
    ]);
    await driver.runAsync('INSERT INTO "items" (id, tag, code) VALUES (?, ?, ?)', [
      'r2',
      'batch',
      'c2',
    ]);
    await driver.runAsync('INSERT INTO "items" (id, tag, code) VALUES (?, ?, ?)', [
      'r3',
      'other',
      'c3',
    ]);

    // 多行更新撞上彼此唯一约束：两行均不得被修改
    await expect(
      driver.runAsync('UPDATE "items" SET code = ? WHERE tag = ?', ['dup', 'batch']),
    ).rejects.toThrow(/UNIQUE constraint failed/i);
    expect(driver.getTableRows('items').map((r) => ({ id: r.id, code: r.code }))).toEqual([
      { id: 'r1', code: 'c1' },
      { id: 'r2', code: 'c2' },
      { id: 'r3', code: 'c3' },
    ]);

    // 多行更新撞上未匹配行的唯一约束：已通过检查的前序行同样不得被修改
    await expect(
      driver.runAsync('UPDATE "items" SET code = ? WHERE tag = ?', ['c3', 'batch']),
    ).rejects.toThrow(/UNIQUE constraint failed/i);
    expect(driver.getTableRows('items').map((r) => ({ id: r.id, code: r.code }))).toEqual([
      { id: 'r1', code: 'c1' },
      { id: 'r2', code: 'c2' },
      { id: 'r3', code: 'c3' },
    ]);
  });
});
