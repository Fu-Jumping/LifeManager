import { describe, expect, it } from 'vitest';
import { createAiMemoryRepository } from '../aiMemoryRepository';
import { createCollectionRepository } from '../collectionRepository';
import {
  NOTE_META_RELATIVE_PATH,
  createInMemoryNotesBackend,
  createNotesFilesystem,
  type NotesFileBackend,
} from '../notesFilesystem';
import { ensureSchema } from '../schema';
import { createInMemorySqlDriver } from '../sqliteDriver';

const ANCHOR_ISO = '2027-01-01T08:00:00.000Z';
const FUTURE_NOW_ISO = '2028-06-01T00:00:00.000Z';

describe('Round-5 存储层回归测试（R5-S01..R5-S05）', () => {
  it('R5-S01: readNote 与 readMeta 隔离内部元数据目录及任意点前缀隐藏路径', async () => {
    const backend = createInMemoryNotesBackend();
    const fs = createNotesFilesystem({ backend, now: () => ANCHOR_ISO });

    await backend.writeText('visible.md', '# 可见', ANCHOR_ISO);
    await backend.writeText('.hidden.md', 'secret', ANCHOR_ISO);
    await backend.writeText('notes/.secret/item.md', 'nested secret', ANCHOR_ISO);
    await backend.writeText(
      NOTE_META_RELATIVE_PATH,
      JSON.stringify({
        version: 1,
        docs: {
          'visible.md': { tags: ['ok'], starred: true },
          '.hidden.md': { tags: ['bad'] },
          'notes/.secret/item.md': { tags: ['bad'] },
          '.lifemanager/note-meta.json': { tags: ['internal'] },
          '.LifeManager/extra.md': { tags: ['internal-case'] },
        },
      }),
      ANCHOR_ISO,
    );

    expect(await fs.readNote('.hidden.md')).toBeNull();
    expect(await fs.readNote('notes/.secret/item.md')).toBeNull();
    expect(await fs.readNote(NOTE_META_RELATIVE_PATH)).toBeNull();
    expect((await fs.readNote('visible.md'))?.content).toBe('# 可见');

    expect(await fs.readMeta()).toEqual({
      'visible.md': { tags: ['ok'], starred: true },
    });
  });

  it('R5-S02: withFsWriteLock 全量串行化写操作，且 seedNotes 在写入前完成全部路径校验', async () => {
    const events: string[] = [];
    let notifyFirstWriteEntered: () => void = () => {};
    const firstWriteEntered = new Promise<void>((resolve) => {
      notifyFirstWriteEntered = resolve;
    });
    let releaseFirstWrite: () => void = () => {};
    const firstWriteGate = new Promise<void>((resolve) => {
      releaseFirstWrite = resolve;
    });
    let holdFirstNoteWrite = true;

    const baseBackend = createInMemoryNotesBackend();
    const gatedBackend: NotesFileBackend = {
      ...baseBackend,
      async writeText(relPath, content, updatedAt) {
        if (relPath === 'first.md' && holdFirstNoteWrite) {
          holdFirstNoteWrite = false;
          events.push('writeNote-start');
          notifyFirstWriteEntered();
          await firstWriteGate;
          await baseBackend.writeText(relPath, content, updatedAt);
          events.push('writeNote-end');
          return;
        }
        events.push(`write:${relPath}`);
        await baseBackend.writeText(relPath, content, updatedAt);
      },
      async deleteFile(relPath) {
        events.push(`delete:${relPath}`);
        return baseBackend.deleteFile(relPath);
      },
      async clear() {
        events.push('clear');
        await baseBackend.clear();
      },
    };

    const fs = createNotesFilesystem({ backend: gatedBackend, now: () => ANCHOR_ISO });

    // writeNote 持锁期间，clearAllNotes / deleteNote / seedNotes / writeMeta 必须排队等待
    const pWrite = fs.writeNote('first.md', 'v1');
    await firstWriteEntered;
    const pSeed = fs.seedNotes({ 'seeded.md': 's' }, { 'seeded.md': { tags: ['t'] } });
    const pMeta = fs.writeMeta('first.md', { tags: ['m'] });
    const pDelete = fs.deleteNote('seeded.md');
    const pClear = fs.clearAllNotes();

    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(['writeNote-start']);

    releaseFirstWrite();
    await Promise.all([pWrite, pSeed, pMeta, pDelete, pClear]);

    expect(events[0]).toBe('writeNote-start');
    expect(events[1]).toBe('writeNote-end');
    expect(events[events.length - 1]).toBe('clear');
    expect(await fs.readMeta()).toEqual({});
    expect(await fs.listTree()).toEqual([]);

    // seedNotes 前置校验：files 或 meta 中任意一个非法键都必须阻断全部写入
    const atomicBackend = createInMemoryNotesBackend();
    let writeCalls = 0;
    const countingBackend: NotesFileBackend = {
      ...atomicBackend,
      async writeText(relPath, content, updatedAt) {
        writeCalls += 1;
        await atomicBackend.writeText(relPath, content, updatedAt);
      },
    };
    const atomicFs = createNotesFilesystem({ backend: countingBackend, now: () => ANCHOR_ISO });

    await expect(
      atomicFs.seedNotes({ 'ok.md': '# ok', '.hidden.md': 'secret' }),
    ).rejects.toThrow();
    await expect(
      atomicFs.seedNotes(
        { 'ok.md': '# ok' },
        { 'ok.md': { tags: ['good'] }, '.hidden.md': { tags: ['bad'] } },
      ),
    ).rejects.toThrow();
    await expect(
      atomicFs.seedNotes({ 'ok.md': '# ok', 'dir/CON.md': 'reserved' }),
    ).rejects.toThrow();

    expect(writeCalls).toBe(0);
    expect(await atomicFs.listTree()).toEqual([]);
    expect(await atomicFs.readMeta()).toEqual({});
  });

  it('R5-S03: importOrMergeAiV2Snapshot 先用原始时间比较 LWW，仅在写入时回退 nowIso', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });
    const existingTs = '2027-01-10T08:00:00.000Z';

    await aiRepo.upsertProfileField({
      fieldKey: 'sleep_time',
      category: '作息',
      label: '睡眠时间',
      valueText: '23:00',
      actor: 'ai',
      authority: 'ai_inferred',
      nowIso: existingTs,
    });
    await aiRepo.proposeProfileRevision({
      id: 'prop-existing',
      fieldKey: 'sleep_time',
      proposedValue: '23:30',
      rationale: '旧提案',
      evidenceRefs: [],
      confidence: 0.8,
      nowIso: existingTs,
    });
    await aiRepo.addMemoryItem({
      id: 'mem-existing',
      memoryType: 'semantic',
      domain: 'life',
      title: '本地有效记忆',
      content: '保留我',
      createdAt: existingTs,
      lastConfirmedAt: existingTs,
    });
    await aiRepo.savePendingRun({
      runId: 'run-existing',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-1',
      stateJson: '{"v":1}',
      status: 'awaiting_approval',
      expiresAt: '2027-01-20T00:00:00.000Z',
      createdAt: existingTs,
      updatedAt: existingTs,
    });

    // 传入缺失/非法时间戳的远端记录，且 mergeOptions.nowIso 设在未来
    const rejectedRes = await aiRepo.importOrMergeAiV2Snapshot(
      {
        exportedAt: existingTs,
        profileFields: [
          {
            fieldKey: 'sleep_time',
            category: '作息',
            label: '睡眠时间',
            valueText: '04:00',
            authority: 'ai_inferred',
            confidence: 0.9,
            evidenceCount: 1,
            evidenceRefs: [],
            privacyLevel: 'standard',
            updatedBy: 'ai',
            createdAt: '',
            updatedAt: 'invalid-date',
          },
        ],
        profileProposals: [
          {
            id: 'prop-existing',
            fieldKey: 'sleep_time',
            currentValue: null,
            proposedValue: '04:00',
            rationale: '坏时间提案',
            evidenceRefs: [],
            confidence: 0.9,
            status: 'accepted',
            cooldownUntil: null,
            createdAt: '',
            resolvedAt: 'not-a-date',
          },
        ],
        memories: [
          {
            ...(await aiRepo.getMemoryItem('mem-existing'))!,
            title: '坏时间覆盖',
            createdAt: '',
            lastConfirmedAt: 'bad-ts',
            invalidAt: null,
            deletedAt: null,
            provenance: [],
          },
        ],
        pendingRuns: [
          {
            runId: 'run-existing',
            sessionId: 'sess-1',
            assistantMessageId: 'msg-1',
            stateJson: '{"v":2}',
            expectedVersions: [],
            idempotencyKey: null,
            status: 'rejected',
            expiresAt: '2027-01-25T00:00:00.000Z',
            createdAt: '2028-01-01T00:00:00.000Z', // 故意给更新的 createdAt，验证不回退 updatedAt 比较
            updatedAt: '',
          },
        ],
        auditLogs: [],
      },
      { nowIso: FUTURE_NOW_ISO },
    );

    expect(rejectedRes.profileFieldsMerged).toBe(0);
    expect(rejectedRes.proposalsMerged).toBe(0);
    expect(rejectedRes.memoriesMerged).toBe(0);
    expect(rejectedRes.pendingRunsMerged).toBe(0);

    expect((await aiRepo.getProfileField('sleep_time'))?.valueText).toBe('23:00');
    expect((await aiRepo.getProfileProposal('prop-existing'))?.status).toBe('pending');
    expect((await aiRepo.getMemoryItem('mem-existing'))?.title).toBe('本地有效记忆');
    expect((await aiRepo.getPendingRun('run-existing'))?.status).toBe('awaiting_approval');

    // 全新记录即使时间戳缺失，仍应在落库时使用 nowIso 兜底 NOT NULL 列
    const insertedRes = await aiRepo.importOrMergeAiV2Snapshot(
      {
        exportedAt: existingTs,
        profileFields: [
          {
            fieldKey: 'brand_new_field',
            category: '偏好',
            label: '新项',
            valueText: 'ok',
            authority: 'ai_inferred',
            confidence: 0.7,
            evidenceCount: 1,
            evidenceRefs: [],
            privacyLevel: 'standard',
            updatedBy: 'ai',
            createdAt: '',
            updatedAt: '',
          },
        ],
        profileProposals: [
          {
            id: 'prop-new',
            fieldKey: 'brand_new_field',
            currentValue: null,
            proposedValue: 'ok2',
            rationale: 'new',
            evidenceRefs: [],
            confidence: 0.8,
            status: 'pending',
            cooldownUntil: null,
            createdAt: '',
            resolvedAt: null,
          },
        ],
        memories: [
          {
            id: 'mem-new',
            memoryType: 'semantic',
            domain: 'life',
            title: '新记忆',
            content: 'c',
            segmentedText: '新记忆 c',
            tags: [],
            validFrom: '2027-01-10',
            validTo: null,
            createdAt: '',
            invalidAt: null,
            supersededBy: null,
            status: 'active',
            importance: 5,
            confidence: 0.8,
            evidenceCount: 1,
            lastAccessedAt: null,
            lastConfirmedAt: '',
            pinned: false,
            authority: 'ai_inferred',
            privacyLevel: 'standard',
            deletedAt: null,
            provenance: [],
          },
        ],
        pendingRuns: [
          {
            runId: 'run-new',
            sessionId: 'sess-2',
            assistantMessageId: 'msg-2',
            stateJson: '{}',
            expectedVersions: [],
            idempotencyKey: null,
            status: 'awaiting_approval',
            expiresAt: '',
            createdAt: '',
            updatedAt: '',
          },
        ],
        auditLogs: [],
      },
      { nowIso: FUTURE_NOW_ISO },
    );

    expect(insertedRes.profileFieldsMerged).toBe(1);
    expect(insertedRes.proposalsMerged).toBe(1);
    expect(insertedRes.memoriesMerged).toBe(1);
    expect(insertedRes.pendingRunsMerged).toBe(1);

    expect((await aiRepo.getProfileField('brand_new_field'))?.updatedAt).toBe(FUTURE_NOW_ISO);
    expect((await aiRepo.getProfileProposal('prop-new'))?.createdAt).toBe(FUTURE_NOW_ISO);
    expect((await aiRepo.getMemoryItem('mem-new'))?.createdAt).toBe(FUTURE_NOW_ISO);
    expect((await aiRepo.getMemoryItem('mem-new'))?.lastConfirmedAt).toBe(FUTURE_NOW_ISO);
    expect((await aiRepo.getPendingRun('run-new'))?.updatedAt).toBe(FUTURE_NOW_ISO);
    expect((await aiRepo.getPendingRun('run-new'))?.expiresAt).toBe(FUTURE_NOW_ISO);
  });

  it('R5-S04: 内存 SQL execInsert 先校验后变异、REPLACE 全量删冲突并级联、ON CONFLICT 不漏检其他唯一约束', async () => {
    const driver = createInMemorySqlDriver();
    await driver.execAsync(`
      CREATE TABLE parents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        code TEXT,
        state TEXT CHECK(state IN ('ok', 'bad')) NOT NULL
      );
      CREATE UNIQUE INDEX idx_parents_code ON parents(code);
      CREATE TABLE children (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        parent_id INTEGER REFERENCES parents(id) ON DELETE CASCADE,
        note TEXT
      );
    `);

    // 插入失败不推进 AUTOINCREMENT
    await expect(
      driver.runAsync('INSERT INTO parents (email, code, state) VALUES (?, ?, ?)', [
        'fail@x.com',
        'c0',
        'invalid',
      ]),
    ).rejects.toThrow(/CHECK constraint failed/);

    const r1 = await driver.runAsync(
      'INSERT INTO parents (email, code, state) VALUES (?, ?, ?)',
      ['a@x.com', 'c1', 'ok'],
    );
    const r2 = await driver.runAsync(
      'INSERT INTO parents (email, code, state) VALUES (?, ?, ?)',
      ['b@x.com', 'c2', 'ok'],
    );
    const r3 = await driver.runAsync(
      'INSERT INTO parents (email, code, state) VALUES (?, ?, ?)',
      ['c@x.com', 'c3', 'ok'],
    );
    expect(r1.lastInsertRowId).toBe(1);
    expect(r2.lastInsertRowId).toBe(2);
    expect(r3.lastInsertRowId).toBe(3);

    await driver.runAsync('INSERT INTO children (parent_id, note) VALUES (?, ?)', [1, 'child-1']);
    await driver.runAsync('INSERT INTO children (parent_id, note) VALUES (?, ?)', [2, 'child-2']);
    await driver.runAsync('INSERT INTO children (parent_id, note) VALUES (?, ?)', [3, 'child-3']);

    // REPLACE 校验失败时，不删除原行、不级联删除子行、不推进 nextAutoInc
    await expect(
      driver.runAsync(
        'INSERT OR REPLACE INTO parents (id, email, code, state) VALUES (?, ?, ?, ?)',
        [1, 'b@x.com', 'c3', 'invalid'],
      ),
    ).rejects.toThrow(/CHECK constraint failed/);
    expect(driver.getTableRows('parents')).toHaveLength(3);
    expect(driver.getTableRows('children')).toHaveLength(3);

    // REPLACE 同时与 PK(1)、UNIQUE列(b@x.com)、UNIQUE索引(c3) 冲突：应全量移除并级联删除全部子行
    await driver.runAsync(
      'INSERT OR REPLACE INTO parents (id, email, code, state) VALUES (?, ?, ?, ?)',
      [1, 'b@x.com', 'c3', 'ok'],
    );
    expect(driver.getTableRows('parents')).toEqual([
      { id: 1, email: 'b@x.com', code: 'c3', state: 'ok' },
    ]);
    expect(driver.getTableRows('children')).toEqual([]);

    // 验证 REPLACE 校验失败未曾错误推进 AUTOINCREMENT（下一条自增仍为 4）
    const r4 = await driver.runAsync(
      'INSERT INTO parents (email, code, state) VALUES (?, ?, ?)',
      ['d@x.com', 'c4', 'ok'],
    );
    expect(r4.lastInsertRowId).toBe(4);

    // ON CONFLICT(email) 未命中时，仍必须拦截 PK 或其他 UNIQUE 索引冲突
    await expect(
      driver.runAsync(
        'INSERT INTO parents (id, email, code, state) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET state = excluded.state',
        [1, 'new@x.com', 'c9', 'ok'],
      ),
    ).rejects.toThrow(/UNIQUE constraint failed on parents/);
    await expect(
      driver.runAsync(
        'INSERT INTO parents (id, email, code, state) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET state = excluded.state',
        [9, 'new@x.com', 'c4', 'ok'],
      ),
    ).rejects.toThrow(/UNIQUE constraint failed on parents/);
    expect(driver.getTableRows('parents')).toHaveLength(2);

    // 冲突插入失败不应推进 nextAutoInc（下一条自增仍为 5）
    const r5 = await driver.runAsync(
      'INSERT INTO parents (email, code, state) VALUES (?, ?, ?)',
      ['e@x.com', 'c5', 'ok'],
    );
    expect(r5.lastInsertRowId).toBe(5);
  });

  it('R5-S05: addMemoryItem 规范化 lastAccessedAt，upsertJournal 对缺失/非法/非UTC时间写入一致的 UTC updatedAt', async () => {
    const driver = createInMemorySqlDriver();
    await ensureSchema(driver);
    const aiRepo = createAiMemoryRepository(driver, { now: () => ANCHOR_ISO });
    const repo = createCollectionRepository(driver, { now: () => ANCHOR_ISO });

    const memOffset = await aiRepo.addMemoryItem({
      id: 'mem-access-tz',
      memoryType: 'semantic',
      domain: 'study',
      title: '时区访问',
      content: 'c',
      lastAccessedAt: '2027-01-02T10:30:00.000+08:00',
      createdAt: ANCHOR_ISO,
    });
    expect(memOffset.lastAccessedAt).toBe('2027-01-02T02:30:00.000Z');

    const memBlank = await aiRepo.addMemoryItem({
      id: 'mem-access-blank',
      memoryType: 'semantic',
      domain: 'study',
      title: '空白访问',
      content: 'c',
      lastAccessedAt: '   ',
      createdAt: ANCHOR_ISO,
    });
    expect(memBlank.lastAccessedAt).toBeNull();

    // upsertJournal: 非法 patch.updatedAt 回退 fallbackNow，列与 payload 一致
    const jInvalid = await repo.upsertJournal('2027-01-01', {
      lifeLog: '非法时间测试',
      updatedAt: 'not-a-valid-date',
    });
    expect(jInvalid.updatedAt).toBe(ANCHOR_ISO);
    expect(
      await driver.getFirstAsync<{ updated_at: string }>(
        'SELECT updated_at FROM "journals" WHERE date = ?',
        ['2027-01-01'],
      ),
    ).toEqual({ updated_at: ANCHOR_ISO });

    // upsertJournal: 缺失 patch.updatedAt 回退 fallbackNow，列与 payload 一致
    const jMissing = await repo.upsertJournal('2027-01-02', {
      lifeLog: '缺失时间测试',
    });
    expect(jMissing.updatedAt).toBe(ANCHOR_ISO);
    expect(
      await driver.getFirstAsync<{ updated_at: string }>(
        'SELECT updated_at FROM "journals" WHERE date = ?',
        ['2027-01-02'],
      ),
    ).toEqual({ updated_at: ANCHOR_ISO });

    // upsertJournal: +08:00 时区规范化为 UTC Z，列与 payload 一致
    const jOffset = await repo.upsertJournal('2027-01-03', {
      lifeLog: '时区时间测试',
      updatedAt: '2027-01-03T18:00:00.000+08:00',
    });
    expect(jOffset.updatedAt).toBe('2027-01-03T10:00:00.000Z');
    expect(
      await driver.getFirstAsync<{ updated_at: string }>(
        'SELECT updated_at FROM "journals" WHERE date = ?',
        ['2027-01-03'],
      ),
    ).toEqual({ updated_at: '2027-01-03T10:00:00.000Z' });

    // getNowIso 返回非法字符串时，fallbackNow 仍会兜底为合法 UTC ISO
    const badClockRepo = createCollectionRepository(driver, { now: () => 'bad-clock' });
    const jBadClock = await badClockRepo.upsertJournal('2027-01-04', {
      lifeLog: '时钟异常测试',
      updatedAt: 'still-bad',
    });
    expect(Number.isFinite(Date.parse(jBadClock.updatedAt ?? ''))).toBe(true);
    expect(jBadClock.updatedAt?.endsWith('Z')).toBe(true);
    expect(
      await driver.getFirstAsync<{ updated_at: string }>(
        'SELECT updated_at FROM "journals" WHERE date = ?',
        ['2027-01-04'],
      ),
    ).toEqual({ updated_at: jBadClock.updatedAt });
  });
});
