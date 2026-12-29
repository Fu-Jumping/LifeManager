// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { ensureSchema } from './schema';
import { createAgentMemoryRepository } from './agentMemoryRepository';

describe('agentMemoryRepository', () => {
  it('画像用户锁保护：user_locked 与 user_edited 拒绝 AI 覆盖，仅 user 或解锁后可写', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);

    // 1. 用户手动创建个人画像字段（默认为 user_edited）
    const createdByUser = repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '23:00',
      actor: 'user',
      privacyLevel: 'standard',
      nowIso: '2026-10-10T10:00:00.000Z',
    });
    expect(createdByUser.ok).toBe(true);
    expect(createdByUser.field.authority).toBe('user_edited');

    // 2. AI 尝试覆盖 user_edited：必须被拒绝，原值不变且不产生误写审计
    const auditBeforeBlocked = repo.listAuditLogs({ targetTable: 'user_profile_fields' }).length;
    const blockedEdited = repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '01:30',
      actor: 'ai',
      confidence: 0.9,
      nowIso: '2026-10-11T10:00:00.000Z',
    });
    expect(blockedEdited).toMatchObject({
      ok: false,
      blockedByUserLock: true,
      field: { valueText: '23:00', authority: 'user_edited' },
    });
    expect(repo.listAuditLogs({ targetTable: 'user_profile_fields' })).toHaveLength(
      auditBeforeBlocked,
    );

    // 3. 锁定后 AI 仍被拒绝，user 本人仍可更新并保持 user_locked
    const locked = repo.setProfileFieldLock('sleep_target', true, '2026-10-12T10:00:00.000Z');
    expect(locked?.authority).toBe('user_locked');

    const blockedLocked = repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '00:30',
      actor: 'ai',
    });
    expect(blockedLocked.ok).toBe(false);
    expect(blockedLocked.blockedByUserLock).toBe(true);

    const updatedByUser = repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '22:45',
      actor: 'user',
    });
    expect(updatedByUser.ok).toBe(true);
    expect(updatedByUser.field.valueText).toBe('22:45');
    expect(updatedByUser.field.authority).toBe('user_locked');

    // 4. 用户解锁后，允许 AI 重新写入（authority 转为 ai_inferred）
    const unlocked = repo.setProfileFieldLock('sleep_target', false, '2026-10-13T10:00:00.000Z');
    expect(unlocked?.authority).toBe('ai_inferred');

    const updatedByAi = repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '23:15',
      actor: 'ai',
      confidence: 0.85,
      nowIso: '2026-10-14T10:00:00.000Z',
    });
    expect(updatedByAi.ok).toBe(true);
    expect(updatedByAi.field.valueText).toBe('23:15');
    expect(updatedByAi.field.authority).toBe('ai_inferred');

    // 5. 隐私过滤：excluded_from_ai 默认不可见
    repo.upsertProfileField({
      fieldKey: 'secret_note',
      category: 'personal',
      label: '私人标记',
      valueText: '仅本地保留',
      actor: 'user',
      privacyLevel: 'excluded_from_ai',
    });
    expect(repo.getProfileFields().map((f) => f.fieldKey)).toEqual(['sleep_target']);
    expect(repo.getProfileFields({ includeExcluded: true }).map((f) => f.fieldKey)).toEqual([
      'secret_note',
      'sleep_target',
    ]);

    db.close();
  });

  it('修订提案流：拒绝进入冷却期不重复出提案，冷却期后可重提，采纳时更新/解锁画像', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);

    repo.upsertProfileField({
      fieldKey: 'study_peak_hours',
      category: 'study',
      label: '高效学习时段',
      valueText: '上午 9:00-11:30',
      actor: 'user',
      authority: 'user_locked',
      nowIso: '2026-10-01T08:00:00.000Z',
    });

    // 提出修订提案 1
    const p1 = repo.proposeProfileRevision({
      id: 'prop-1',
      fieldKey: 'study_peak_hours',
      proposedValue: '晚上 20:00-23:00',
      rationale: '近两周夜间高数专注时长占比更高',
      evidenceRefs: [{ sourceType: 'focus', sourceId: 'f1', date: '2026-10-05' }],
      confidence: 0.78,
      nowIso: '2026-10-10T08:00:00.000Z',
    });
    expect(p1.created).toBe(true);
    expect(repo.listProfileProposals('pending')).toHaveLength(1);

    // 用户拒绝：设置 7 天冷却期
    const rejected = repo.resolveProfileProposal('prop-1', 'rejected', {
      nowIso: '2026-10-10T09:00:00.000Z',
      cooldownDays: 7,
    });
    expect(rejected.ok).toBe(true);
    expect(rejected.proposal?.status).toBe('rejected');
    expect(rejected.proposal?.cooldownUntil).toBe('2026-10-17T09:00:00.000Z');

    // 重复 resolve 同一提案应返回 already_resolved
    const secondResolve = repo.resolveProfileProposal('prop-1', 'accepted');
    expect(secondResolve.ok).toBe(false);
    expect(secondResolve.reason).toBe('already_resolved');

    // 冷却期内（10-15）不得重复出提案
    const blockedByCooldown = repo.proposeProfileRevision({
      id: 'prop-2',
      fieldKey: 'study_peak_hours',
      proposedValue: '下午 14:00-17:00',
      rationale: '新观察',
      evidenceRefs: [{ sourceType: 'focus', sourceId: 'f2', date: '2026-10-14' }],
      confidence: 0.82,
      nowIso: '2026-10-15T08:00:00.000Z',
    });
    expect(blockedByCooldown.created).toBe(false);
    if (!blockedByCooldown.created) {
      expect(blockedByCooldown.reason).toBe('cooldown');
    }

    // 冷却期过后（10-18）可以重新出提案，并采纳写入画像（即使原字段被 user_locked）
    const p3 = repo.proposeProfileRevision({
      id: 'prop-3',
      fieldKey: 'study_peak_hours',
      proposedValue: '晚上 20:00-22:30',
      rationale: '近一周稳定集中在夜间',
      evidenceRefs: [{ sourceType: 'focus', sourceId: 'f3', date: '2026-10-17' }],
      confidence: 0.9,
      nowIso: '2026-10-18T08:00:00.000Z',
    });
    expect(p3.created).toBe(true);

    const accepted = repo.resolveProfileProposal('prop-3', 'accepted', {
      nowIso: '2026-10-18T09:00:00.000Z',
    });
    expect(accepted.ok).toBe(true);
    expect(accepted.proposal?.status).toBe('accepted');
    expect(accepted.field?.valueText).toBe('晚上 20:00-22:30');
    expect(accepted.field?.authority).toBe('user_edited');

    db.close();
  });

  it('离散记忆双时间轴非破坏性失效与中文检索重排/隐私过滤', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);

    const oldGoal = repo.addMemoryItem({
      id: 'mem-old',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆高数复习计划（旧）',
      content: '每天晚上在图书馆复习高数第2章',
      tags: ['高数', '图书馆'],
      validFrom: '2026-09-01T08:00:00.000Z',
      createdAt: '2026-09-01T08:00:00.000Z',
      lastConfirmedAt: '2026-09-01T08:00:00.000Z',
      importance: 6,
      confidence: 0.7,
      provenance: [
        {
          sourceType: 'journal',
          sourceId: 'journal:2026-09-01',
          sourceDate: '2026-09-01',
          sourceExcerpt: '今晚去图书馆刷高数题',
        },
      ],
    });
    expect(oldGoal.provenance).toHaveLength(1);

    const newGoal = repo.addMemoryItem({
      id: 'mem-new',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆高数冲刺策略（新）',
      content: '每周三次去图书馆二楼自习室刷高数真题，高数错题当日复盘',
      tags: ['高数', '图书馆', '策略'],
      validFrom: '2026-10-16T08:00:00.000Z',
      createdAt: '2026-10-16T08:00:00.000Z',
      lastConfirmedAt: '2026-10-17T08:00:00.000Z',
      importance: 9,
      confidence: 0.95,
      provenance: [
        {
          sourceType: 'weeklyReview',
          sourceId: 'wr-1',
          sourceDate: '2026-10-16',
          sourceExcerpt: '去图书馆刷高数真题效率最高',
        },
      ],
    });

    // 非破坏性失效旧记忆
    const invalidated = repo.invalidateMemoryItem(oldGoal.id, {
      supersededBy: newGoal.id,
      invalidAt: '2026-10-16T08:00:00.000Z',
      reason: '已被冲刺策略替代',
    });
    expect(invalidated?.status).toBe('invalidated');
    expect(invalidated?.invalidAt).toBe('2026-10-16T08:00:00.000Z');
    expect(invalidated?.supersededBy).toBe(newGoal.id);

    // 再添加一条高干扰但低重要/低相关记忆与一条 excluded_from_ai 记忆
    repo.addMemoryItem({
      id: 'mem-low',
      memoryType: 'episodic',
      domain: 'study',
      title: '顺便路过图书馆',
      content: '今天只路过门口看了一眼',
      tags: ['散步'],
      validFrom: '2026-08-01T08:00:00.000Z',
      createdAt: '2026-08-01T08:00:00.000Z',
      lastConfirmedAt: '2026-08-01T08:00:00.000Z',
      importance: 2,
      confidence: 0.4,
    });
    repo.addMemoryItem({
      id: 'mem-secret',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆隐私日志',
      content: '不应该暴露给 AI 检索',
      privacyLevel: 'excluded_from_ai',
      importance: 10,
      confidence: 1,
      validFrom: '2026-10-18T08:00:00.000Z',
      createdAt: '2026-10-18T08:00:00.000Z',
    });

    // 默认检索：不包含失效记忆与 excluded_from_ai；且 mem-new 综合分高于 mem-low
    const defaultResults = repo.searchMemories({
      query: '图书馆',
      nowIso: '2026-10-18T08:00:00.000Z',
    });
    expect(defaultResults.map((r) => r.id)).toEqual(['mem-new', 'mem-low']);
    expect(defaultResults[0]!.score).toBeGreaterThan(defaultResults[1]!.score);

    // 更新 mem-low 内容后，FTS 索引应同步生效
    repo.updateMemoryItem('mem-low', {
      title: '调整睡眠作息',
      content: '不再讨论自习室，专注记录睡眠时间',
      tags: ['睡眠'],
    });
    expect(repo.searchMemories({ query: '图书馆', nowIso: '2026-10-18T08:00:00.000Z' }).map((r) => r.id)).toEqual([
      'mem-new',
    ]);
    expect(repo.searchMemories({ query: '睡眠', nowIso: '2026-10-18T08:00:00.000Z' }).map((r) => r.id)).toEqual([
      'mem-low',
    ]);

    // includeInvalidated + includeExcluded 可追踪历史演化链与受限记录
    const allWithHistory = repo.searchMemories({
      query: '图书馆',
      includeInvalidated: true,
      includeExcluded: true,
      nowIso: '2026-10-18T08:00:00.000Z',
    });
    expect(allWithHistory.map((r) => r.id)).toEqual(
      expect.arrayContaining(['mem-old', 'mem-new', 'mem-secret']),
    );
    expect(repo.getMemoryItem('mem-old')?.provenance).toHaveLength(1);

    // 危险字符查询不得抛错
    expect(() =>
      repo.searchMemories({ query: '高数 (图书馆) -旧 * OR :', nowIso: '2026-10-18T08:00:00.000Z' }),
    ).not.toThrow();

    db.close();
  });

  it('一键遗忘彻底清理主表、出处表、FTS 索引且检索不可见', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);

    const base = repo.addMemoryItem({
      id: 'mem-base',
      memoryType: 'procedural',
      domain: 'wellness',
      title: '晚上喝水太晚影响睡眠',
      content: '睡前两小时少喝水以免夜醒',
      tags: ['喝水', '睡眠'],
      provenance: [
        {
          sourceType: 'sleepRecord',
          sourceId: 'sleep-1',
          sourceDate: '2026-10-10',
          sourceExcerpt: '夜醒 2 次',
        },
      ],
    });
    const successor = repo.addMemoryItem({
      id: 'mem-next',
      memoryType: 'procedural',
      domain: 'wellness',
      title: '白天均匀补水',
      content: '上午和下午完成饮水目标',
    });
    repo.invalidateMemoryItem(successor.id, { supersededBy: base.id });

    // 执行一键遗忘 base（即使它曾被 successor.superseded_by 引用）
    const forgotten = repo.forgetMemoryItem(base.id, '用户主动清除该记忆');
    expect(forgotten).toBe(true);
    expect(repo.forgetMemoryItem(base.id)).toBe(false);

    expect(repo.getMemoryItem(base.id)).toBeNull();
    expect(
      repo.searchMemories({
        query: '喝水',
        includeArchived: true,
        includeInvalidated: true,
        includeExcluded: true,
      }),
    ).toEqual([]);

    const ftsCount = (
      db
        .prepare('SELECT COUNT(*) AS n FROM "memory_items_fts" WHERE memory_id = ?')
        .get(base.id) as { n: number }
    ).n;
    const provCount = (
      db
        .prepare('SELECT COUNT(*) AS n FROM "memory_provenance" WHERE memory_id = ?')
        .get(base.id) as { n: number }
    ).n;
    expect(ftsCount).toBe(0);
    expect(provCount).toBe(0);

    // 审计日志默认隐藏已彻底遗忘记录（Q3 / LM-109）；显式放开时仅保留脱敏编号与单向哈希，不含明文。
    expect(repo.listAuditLogs({ targetTable: 'memory_items', targetId: base.id })).toEqual([]);
    const logs = repo.listAuditLogs({
      targetTable: 'memory_items',
      targetId: base.id,
      excludeRedactedHistory: false,
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ action: 'forget', beforeJson: null });
    expect(logs[0]?.afterJson ?? '').not.toContain('喝水');
    expect(logs[0]?.afterJson ?? '').toContain('"redacted":true');

    db.close();
  });

  it('normalizes offset ISO nowIso to UTC Z before cooldown_until SQL comparison (FOC-16)', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);

    repo.proposeProfileRevision({
      id: 'prop-tz-1',
      fieldKey: 'wake_time',
      proposedValue: '07:00',
      rationale: '测试偏移时区冷却期',
      evidenceRefs: [{ sourceType: 'sleep', sourceId: 's1', date: '2026-10-10' }],
      confidence: 0.8,
      nowIso: '2026-10-10T10:00:00.000Z',
    });
    // 冷却 1 天至 2026-10-11T10:00:00.000Z
    repo.resolveProfileProposal('prop-tz-1', 'rejected', {
      nowIso: '2026-10-10T10:00:00.000Z',
      cooldownDays: 1,
    });

    // 2026-10-11T17:00:00+08:00 === 2026-10-11T09:00:00.000Z（仍在冷却期内！）
    const stillCooling = repo.proposeProfileRevision({
      id: 'prop-tz-2',
      fieldKey: 'wake_time',
      proposedValue: '07:30',
      rationale: '冷却期内不应重建',
      evidenceRefs: [{ sourceType: 'sleep', sourceId: 's2', date: '2026-10-11' }],
      confidence: 0.85,
      nowIso: '2026-10-11T17:00:00+08:00',
    });
    expect(stillCooling.created).toBe(false);
    if (!stillCooling.created) {
      expect(stillCooling.reason).toBe('cooldown');
    }

    // 2026-10-11T19:00:00+08:00 === 2026-10-11T11:00:00.000Z（已过冷却期）
    const allowed = repo.proposeProfileRevision({
      id: 'prop-tz-3',
      fieldKey: 'wake_time',
      proposedValue: '07:30',
      rationale: '已过冷却期可重提',
      evidenceRefs: [{ sourceType: 'sleep', sourceId: 's3', date: '2026-10-11' }],
      confidence: 0.9,
      nowIso: '2026-10-11T19:00:00+08:00',
    });
    expect(allowed.created).toBe(true);

    db.close();
  });

  it('RC-5: softForgetMemoryItem 与 restoreForgottenMemoryItem 支持可逆软遗忘、保留出处、冲突检测与 force 覆盖', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);

    const added = repo.addMemoryItem({
      id: 'mem-soft-1',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆四楼复习高数',
      content: '每周二周四晚去图书馆四楼刷高数真题',
      tags: ['图书馆', '高数'],
      importance: 4,
      provenance: [
        {
          sourceType: 'journal',
          sourceId: 'journal:2026-12-01',
          sourceDate: '2026-12-01',
          sourceExcerpt: '四楼安静，刷完一套真题',
        },
      ],
    });

    const softRes = repo.softForgetMemoryItem!(added.id, {
      actor: 'user',
      reason: '暂时不需要这条习惯记录',
      nowIso: '2026-12-22T09:00:00.000Z',
    });
    expect(softRes.ok).toBe(true);
    if (!softRes.ok) throw new Error('expected softForget ok');
    expect(softRes.deletedAt).toBe('2026-12-22T09:00:00.000Z');
    expect(softRes.previousStatus).toBe('active');
    expect(softRes.previousInvalidAt).toBeNull();

    // 默认查询、全文检索（即使 includeInvalidated/includeArchived）及衰减候选均不可见
    expect(repo.getMemoryItem(added.id)).toBeNull();
    expect(
      repo.searchMemories({
        query: '图书馆',
        includeArchived: true,
        includeInvalidated: true,
        includeExcluded: true,
      }),
    ).toEqual([]);
    expect(repo.listDecayCandidates?.().map((m) => m.id)).not.toContain(added.id);

    // includeDeleted 可查到软删记录且 provenance 完好保留，FTS 已清理
    const hidden = repo.getMemoryItem(added.id, { includeDeleted: true });
    expect(hidden?.deletedAt).toBe('2026-12-22T09:00:00.000Z');
    expect(hidden?.status).toBe('invalidated');
    expect(hidden?.provenance).toHaveLength(1);
    const ftsAfterSoft = (
      db
        .prepare('SELECT COUNT(*) AS n FROM "memory_items_fts" WHERE memory_id = ?')
        .get(added.id) as { n: number }
    ).n;
    expect(ftsAfterSoft).toBe(0);

    // expectedDeletedAt 不一致且未 force 时拦截冲突
    const conflict = repo.restoreForgottenMemoryItem!(added.id, {
      previousStatus: softRes.previousStatus,
      previousInvalidAt: softRes.previousInvalidAt,
      expectedDeletedAt: '2026-12-22T08:00:00.000Z',
    });
    expect(conflict).toMatchObject({ ok: false, conflict: true });
    expect(repo.getMemoryItem(added.id)).toBeNull();

    // 正常恢复：还原状态/清 deleted_at/重建 FTS/保留 provenance/写 restore 审计
    const restored = repo.restoreForgottenMemoryItem!(added.id, {
      previousStatus: softRes.previousStatus,
      previousInvalidAt: softRes.previousInvalidAt,
      expectedDeletedAt: softRes.deletedAt,
      actor: 'user',
      reason: '聊天一键撤销恢复',
      nowIso: '2026-12-22T09:05:00.000Z',
    });
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.item.deletedAt).toBeNull();
      expect(restored.item.status).toBe('active');
      expect(restored.item.invalidAt).toBeNull();
      expect(restored.item.provenance).toHaveLength(1);
    }
    expect(repo.getMemoryItem(added.id)?.title).toBe('图书馆四楼复习高数');
    expect(repo.searchMemories({ query: '图书馆' }).map((m) => m.id)).toEqual([added.id]);

    const audits = repo.listAuditLogs({
      targetTable: 'memory_items',
      targetId: added.id,
      excludeRedactedHistory: false,
    });
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(['forget', 'restore']));

    // 再次恢复已处于活跃态的记录，无 force 时冲突，force: true 时允许强制恢复
    const alreadyActiveConflict = repo.restoreForgottenMemoryItem!(added.id, {
      expectedDeletedAt: softRes.deletedAt,
    });
    expect(alreadyActiveConflict).toMatchObject({ ok: false, conflict: true });

    const forced = repo.restoreForgottenMemoryItem!(added.id, {
      previousStatus: 'archived',
      previousInvalidAt: null,
      expectedDeletedAt: softRes.deletedAt,
      force: true,
    });
    expect(forced.ok).toBe(true);
    if (forced.ok) {
      expect(forced.item.status).toBe('archived');
    }

    // 物理 forgetMemoryItem 仍可彻底清理软删记录
    repo.softForgetMemoryItem!(added.id, { nowIso: '2026-12-22T10:00:00.000Z' });
    expect(repo.forgetMemoryItem(added.id, '用户手动永久清理')).toBe(true);
    expect(repo.getMemoryItem(added.id, { includeDeleted: true })).toBeNull();
    expect(repo.restoreForgottenMemoryItem!(added.id)).toMatchObject({ ok: false });

    db.close();
  });

  it('RC-5: resolveProfileProposal 新建字段缺中文 label 时自动通过 formatProfileFieldLabel 兜底中文标题', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);

    const pKnown = repo.proposeProfileRevision({
      id: 'prop-known-key',
      fieldKey: 'sleep_target',
      proposedValue: '23:15 前入睡',
      rationale: '近期作息规律',
      evidenceRefs: [{ sourceType: 'sleep', sourceId: 's1', date: '2026-12-20' }],
      confidence: 0.85,
      nowIso: '2026-12-22T08:00:00.000Z',
    });
    expect(pKnown.created).toBe(true);

    const resKnown = repo.resolveProfileProposal('prop-known-key', 'accepted', {
      nowIso: '2026-12-22T08:05:00.000Z',
    });
    expect(resKnown.ok).toBe(true);
    expect(resKnown.field?.label).toBe('目标入睡时间');

    const pUnknown = repo.proposeProfileRevision({
      id: 'prop-unknown-key',
      fieldKey: 'custom_unknown_style',
      proposedValue: '喜欢用思维导图复习',
      rationale: '多次在笔记中提及',
      evidenceRefs: [{ sourceType: 'note', sourceId: 'n1', date: '2026-12-20' }],
      confidence: 0.8,
      nowIso: '2026-12-22T08:00:00.000Z',
    });
    expect(pUnknown.created).toBe(true);

    const resUnknown = repo.resolveProfileProposal('prop-unknown-key', 'accepted', {
      nowIso: '2026-12-22T08:05:00.000Z',
    });
    expect(resUnknown.ok).toBe(true);
    expect(resUnknown.field?.label).not.toBe('custom_unknown_style');
    expect(/[\u4e00-\u9fff]/.test(resUnknown.field?.label ?? '')).toBe(true);

    db.close();
  });

  it('BUG-06b: 召回时批量刷新 last_accessed_at、非空查询始终保留活跃 pinned=1 标准记忆、失效与遗忘同步清理 memory_items_fts', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);

    const createdIso = '2026-09-01T08:00:00.000Z';
    const recallIso = '2026-10-20T09:30:00.000Z';

    // 1. 活跃置顶标准记忆（内容与查询词“高数”毫无交集）
    repo.addMemoryItem({
      id: 'mem-pinned-allergy',
      memoryType: 'semantic',
      domain: 'diet',
      title: '饮食安全红线',
      content: '对花生和海鲜严重过敏，严禁推荐任何含花生或海鲜食物',
      pinned: true,
      importance: 9,
      privacyLevel: 'standard',
      validFrom: createdIso,
      createdAt: createdIso,
      lastConfirmedAt: createdIso,
      lastAccessedAt: null,
    });

    // 2. 非标准隐私的置顶记忆（绝不能混入默认召回）
    repo.addMemoryItem({
      id: 'mem-pinned-local',
      memoryType: 'semantic',
      domain: 'personal',
      title: '仅本地置顶',
      content: '仅本地保存的置顶笔记',
      pinned: true,
      importance: 9,
      privacyLevel: 'local_only',
      validFrom: createdIso,
      createdAt: createdIso,
    });
    repo.addMemoryItem({
      id: 'mem-pinned-excluded',
      memoryType: 'semantic',
      domain: 'personal',
      title: '排除 AI 的置顶',
      content: '禁止注入给 AI 的私密置顶内容',
      pinned: true,
      importance: 10,
      privacyLevel: 'excluded_from_ai',
      validFrom: createdIso,
      createdAt: createdIso,
    });

    // 3. 多条高相关 FTS 记忆（数量超过 limit，验证 pinned 不会被挤掉）
    for (let i = 1; i <= 5; i += 1) {
      repo.addMemoryItem({
        id: `mem-math-${i}`,
        memoryType: 'semantic',
        domain: 'study',
        title: `高数冲刺笔记 ${i}`,
        content: `每天刷高数真题第 ${i} 章并整理高数错题`,
        tags: ['高数'],
        importance: 7,
        validFrom: createdIso,
        createdAt: createdIso,
        lastConfirmedAt: createdIso,
        lastAccessedAt: null,
      });
    }

    // 非空查询 limit=3：pinned 标准记忆必须始终保留，同时排除 local_only / excluded_from_ai
    const recalled = repo.searchMemories({
      query: '高数',
      includeLocalOnly: false,
      limit: 3,
      nowIso: recallIso,
    });
    expect(recalled).toHaveLength(3);
    expect(recalled.map((m) => m.id)).toContain('mem-pinned-allergy');
    expect(recalled.map((m) => m.id)).not.toContain('mem-pinned-local');
    expect(recalled.map((m) => m.id)).not.toContain('mem-pinned-excluded');

    // AI-093: 默认纯读不改写 last_accessed_at
    for (const item of recalled) {
      expect(item.lastAccessedAt).toBeNull();
      expect(repo.getMemoryItem(item.id)?.lastAccessedAt).toBeNull();
    }

    // 显式传 touchLastAccessed: true 时才批量刷新 last_accessed_at
    const touchedRecall = repo.searchMemories({
      query: '高数',
      includeLocalOnly: false,
      touchLastAccessed: true,
      limit: 3,
      nowIso: recallIso,
    });
    expect(touchedRecall).toHaveLength(3);
    for (const item of touchedRecall) {
      expect(item.lastAccessedAt).toBe(recallIso);
      expect(repo.getMemoryItem(item.id)?.lastAccessedAt).toBe(recallIso);
    }

    // 即使查询仅包含无词元符号，活跃 pinned 标准记忆也不得丢失
    const symbolQueryRecalled = repo.searchMemories({
      query: '???',
      includeLocalOnly: false,
      limit: 5,
      nowIso: recallIso,
    });
    expect(symbolQueryRecalled.map((m) => m.id)).toEqual(['mem-pinned-allergy']);

    // 4. 失效记忆时必须同步清理 memory_items_fts，避免陈旧失效记录滞留 FTS 索引
    const stale = repo.addMemoryItem({
      id: 'mem-stale-fts',
      memoryType: 'semantic',
      domain: 'study',
      title: '量子力学旧计划',
      content: '每周去实验室做量子力学推导',
      validFrom: createdIso,
      createdAt: createdIso,
    });
    const ftsBefore = db
      .prepare('SELECT memory_id FROM "memory_items_fts" WHERE memory_id = ?')
      .get(stale.id) as { memory_id: string } | undefined;
    expect(ftsBefore?.memory_id).toBe(stale.id);

    repo.invalidateMemoryItem(stale.id, {
      invalidAt: recallIso,
      reason: '计划已废弃',
    });
    const ftsAfterInvalidate = db
      .prepare('SELECT memory_id FROM "memory_items_fts" WHERE memory_id = ?')
      .get(stale.id);
    expect(ftsAfterInvalidate).toBeUndefined();

    // updateMemoryItem 直接置为 invalidated 时同样清理 FTS
    const updatedToInvalid = repo.addMemoryItem({
      id: 'mem-update-invalid-fts',
      memoryType: 'semantic',
      domain: 'study',
      title: '热力学旧计划',
      content: '每天看热力学教材一章',
      validFrom: createdIso,
      createdAt: createdIso,
    });
    repo.updateMemoryItem(updatedToInvalid.id, { status: 'invalidated', nowIso: recallIso });
    expect(
      db.prepare('SELECT memory_id FROM "memory_items_fts" WHERE memory_id = ?').get(updatedToInvalid.id),
    ).toBeUndefined();

    // forgetMemoryItem 也彻底清理 FTS
    repo.forgetMemoryItem('mem-math-1', '遗忘测试');
    expect(
      db.prepare('SELECT memory_id FROM "memory_items_fts" WHERE memory_id = ?').get('mem-math-1'),
    ).toBeUndefined();

    db.close();
  });

  it('CORE-4: keeps archived memories indexed in FTS on updateMemoryItem and searches pre-existing archived memories missing FTS rows via LIKE fallback', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);
    const createdIso = '2026-12-20T08:00:00.000Z';
    const recallIso = '2026-12-24T10:00:00.000Z';

    const archivedNewly = repo.addMemoryItem({
      id: 'mem-arch-new',
      memoryType: 'semantic',
      domain: 'study',
      title: '英语听力精听方法',
      content: '每天早上在图书馆自习室做三十分钟英语听力精听训练',
      tags: ['英语听力'],
      validFrom: createdIso,
      createdAt: createdIso,
    });

    const archivedLegacy = repo.addMemoryItem({
      id: 'mem-arch-legacy',
      memoryType: 'semantic',
      domain: 'study',
      title: '英语听力旧计划',
      content: '历史归档的英语听力模考安排',
      tags: ['英语听力'],
      validFrom: createdIso,
      createdAt: createdIso,
    });

    const activePeer = repo.addMemoryItem({
      id: 'mem-active-peer',
      memoryType: 'semantic',
      domain: 'study',
      title: '英语听力冲刺',
      content: '当前正在执行的英语听力真题复盘',
      tags: ['英语听力'],
      validFrom: createdIso,
      createdAt: createdIso,
    });

    const invalidatedPeer = repo.addMemoryItem({
      id: 'mem-invalid-peer',
      memoryType: 'semantic',
      domain: 'study',
      title: '英语听力废弃方案',
      content: '已废弃的英语听力背诵方案',
      validFrom: createdIso,
      createdAt: createdIso,
    });

    // Archive both via updateMemoryItem -> newly archived memory must keep its FTS row
    repo.updateMemoryItem(archivedNewly.id, { status: 'archived', nowIso: recallIso });
    repo.updateMemoryItem(archivedLegacy.id, { status: 'archived', nowIso: recallIso });
    repo.invalidateMemoryItem(invalidatedPeer.id, { invalidAt: recallIso, reason: 'obsolete' });

    const newArchFts = db
      .prepare('SELECT memory_id FROM "memory_items_fts" WHERE memory_id = ?')
      .get(archivedNewly.id) as { memory_id: string } | undefined;
    expect(newArchFts?.memory_id).toBe(archivedNewly.id);

    // Simulate a legacy pre-fix archived memory whose FTS row was deleted by older builds
    db.prepare('DELETE FROM "memory_items_fts" WHERE memory_id = ?').run(archivedLegacy.id);

    // 1. Default search (includeArchived=false) must only return active memory
    const defaultResults = repo.searchMemories({
      query: '英语听力',
      includeArchived: false,
      includeInvalidated: false,
      nowIso: recallIso,
    });
    expect(defaultResults.map((item) => item.id)).toEqual([activePeer.id]);

    // 2. includeArchived=true with >=1 active FTS match must return active + newly archived + legacy archived (missing FTS)
    const withArchivedAndActive = repo.searchMemories({
      query: '英语听力',
      includeArchived: true,
      includeInvalidated: false,
      nowIso: recallIso,
    });
    expect(withArchivedAndActive.map((item) => item.id)).toEqual(
      expect.arrayContaining([activePeer.id, archivedNewly.id, archivedLegacy.id]),
    );
    expect(withArchivedAndActive.map((item) => item.id)).not.toContain(invalidatedPeer.id);

    // 3. includeArchived=true AND includeInvalidated=true must return all four
    const withAllStates = repo.searchMemories({
      query: '英语听力',
      includeArchived: true,
      includeInvalidated: true,
      nowIso: recallIso,
    });
    expect(withAllStates.map((item) => item.id)).toEqual(
      expect.arrayContaining([activePeer.id, archivedNewly.id, archivedLegacy.id, invalidatedPeer.id]),
    );

    // 4. 3+ char CJK query matching ONLY the legacy archived memory missing FTS (candidates.length === 0)
    const onlyLegacyArchived = repo.searchMemories({
      query: '模考安排',
      includeArchived: true,
      includeInvalidated: false,
      nowIso: recallIso,
    });
    expect(onlyLegacyArchived.map((item) => item.id)).toEqual([archivedLegacy.id]);

    // 5. Same query with includeArchived=false must not leak archived memory
    const hiddenWhenArchivedExcluded = repo.searchMemories({
      query: '模考安排',
      includeArchived: false,
      includeInvalidated: false,
      nowIso: recallIso,
    });
    expect(hiddenWhenArchivedExcluded).toEqual([]);

    db.close();
  });

  it('AI-095, AI-013, AI-101, AI-161: defaults exclude local_only, filters redacted audit history in SQL, supports atomic proposal options, and clears superseded_by on reactivate', async () => {
    const { MAX_SEARCH_LIMIT } = await import('./agentMemoryRepository');
    expect(MAX_SEARCH_LIMIT).toBe(200);

    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);

    // AI-095: getProfileFields & searchMemories default exclude local_only
    repo.upsertProfileField({
      fieldKey: 'local_field',
      category: 'personal',
      label: '仅本地画像',
      valueText: '私有偏好',
      actor: 'user',
      privacyLevel: 'local_only',
    });
    repo.upsertProfileField({
      fieldKey: 'std_field',
      category: 'personal',
      label: '标准画像',
      valueText: '公开偏好',
      actor: 'user',
      privacyLevel: 'standard',
    });
    expect(repo.getProfileFields().map((f) => f.fieldKey)).toEqual(['std_field']);
    expect(repo.getProfileFields({ includeLocalOnly: true }).map((f) => f.fieldKey)).toEqual([
      'local_field',
      'std_field',
    ]);

    const localMem = repo.addMemoryItem({
      id: 'mem-local-only',
      memoryType: 'semantic',
      domain: 'study',
      title: '仅本地笔记记忆',
      content: '不应默认返回',
      privacyLevel: 'local_only',
    });
    const stdMem = repo.addMemoryItem({
      id: 'mem-std-only',
      memoryType: 'semantic',
      domain: 'study',
      title: '标准笔记记忆',
      content: '应该默认返回',
      privacyLevel: 'standard',
    });
    expect(repo.searchMemories({ query: '笔记记忆' }).map((m) => m.id)).toEqual([stdMem.id]);
    expect(repo.searchMemories({ query: '笔记记忆', includeLocalOnly: true }).map((m) => m.id)).toEqual(
      expect.arrayContaining([stdMem.id, localMem.id]),
    );

    // AI-161: reactivating an invalidated memory clears superseded_by
    const replacement = repo.addMemoryItem({
      id: 'mem-replacement',
      memoryType: 'semantic',
      domain: 'study',
      title: '新方案',
      content: '替代方案',
    });
    repo.invalidateMemoryItem(stdMem.id, { supersededBy: replacement.id });
    expect(repo.getMemoryItem(stdMem.id)?.supersededBy).toBe(replacement.id);
    const reactivated = repo.updateMemoryItem(stdMem.id, { status: 'active' });
    expect(reactivated?.status).toBe('active');
    expect(reactivated?.supersededBy).toBeNull();

    // AI-101: resolveProfileProposal supports preserveLock + editedValueText in single transaction
    repo.upsertProfileField({
      fieldKey: 'locked_pref',
      category: 'study',
      label: '锁定偏好',
      valueText: '旧值',
      actor: 'user',
      authority: 'user_locked',
    });
    repo.proposeProfileRevision({
      id: 'prop-atomic-1',
      fieldKey: 'locked_pref',
      proposedValue: 'AI提议值',
      rationale: '测试原子接受',
      evidenceRefs: [{ sourceType: 'journal', sourceId: 'j1', date: '2026-10-01' }],
      confidence: 0.7,
    });
    const resolvedAtomic = repo.resolveProfileProposal('prop-atomic-1', 'accepted', {
      preserveLock: true,
      editedValueText: '  用户改后新值  ',
    });
    expect(resolvedAtomic.ok).toBe(true);
    expect(resolvedAtomic.field?.valueText).toBe('用户改后新值');
    expect(resolvedAtomic.field?.authority).toBe('user_locked');
    expect(resolvedAtomic.field?.confidence).toBe(1);

    // AI-013: SQL NOT EXISTS excludes redacted targets even across >500 filler audit rows
    const oldTarget = repo.addMemoryItem({
      id: 'mem-far-forget',
      memoryType: 'episodic',
      domain: 'life',
      title: '很久前创建的秘密',
      content: '敏感明文ABC',
    });
    const insertFiller = db.prepare(`
      INSERT INTO "memory_audit_log" (target_table, target_id, action, actor, before_json, after_json, reason, created_at)
      VALUES ('memory_items', ?, 'update', 'ai', '{}', '{"ok":true}', 'filler', '2026-10-02T00:00:00.000Z')
    `);
    for (let i = 0; i < 520; i += 1) {
      insertFiller.run(`filler-${i}`);
    }
    repo.forgetMemoryItem(oldTarget.id, '遗忘远端记录');
    const filteredAudit = repo.listAuditLogs({
      targetTable: 'memory_items',
      targetId: oldTarget.id,
      excludeRedactedHistory: true,
      limit: 50,
    });
    expect(filteredAudit).toEqual([]);

    db.close();
  });

  it('A-SV-04 / A-SV-05: lazy-prepares statements on bare DB and degrades cleanly when LIKE, pinned, or provenance queries throw', () => {
    const bareDb = new Database(':memory:');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      // Constructing repository before schema tables exist must not throw
      const bareRepo = createAgentMemoryRepository(bareDb);
      expect(bareRepo.searchMemories({ query: '高数' })).toEqual([]);
    } finally {
      bareDb.close();
    }

    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentMemoryRepository(db);
    repo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'study',
      title: '置顶高数记忆',
      content: '每天早上复习高数',
      pinned: true,
      provenance: [{ sourceType: 'journal', sourceId: 'j1', sourceDate: '2026-10-01' }],
    });

    const origPrepare = db.prepare.bind(db);
    const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (sql.includes('FROM "memory_provenance" WHERE memory_id IN') || sql.includes('m.pinned = 1') || sql.includes('LIKE ? ESCAPE')) {
        return {
          all: () => {
            throw new Error('SQLITE_BUSY');
          },
        } as unknown as ReturnType<Database.Database['prepare']>;
      }
      return origPrepare(sql);
    });
    try {
      const results = repo.searchMemories({ query: '高数' });
      expect(results).toHaveLength(1);
      expect(results[0]?.provenance).toEqual([]);
    } finally {
      spy.mockRestore();
      errSpy.mockRestore();
      db.close();
    }
  });

  it('normalizes offset ISO timestamps to UTC ISO while preserving pure YYYY-MM-DD and filters expired/future validity (TM-38, TM-27)', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    try {
      const repo = createAgentMemoryRepository(db);

      const pureDateMem = repo.addMemoryItem({
        id: 'mem-pure-valid',
        memoryType: 'semantic',
        domain: 'study',
        title: '纯日期软承诺有效',
        content: '本周复习线性代数矩阵分解',
        validFrom: '2026-04-01',
        validTo: '2026-04-10',
        createdAt: '2026-04-01T08:00:00+08:00',
        lastConfirmedAt: '2026-04-01T08:00:00+08:00',
      });
      expect(pureDateMem.validFrom).toBe('2026-04-01');
      expect(pureDateMem.validTo).toBe('2026-04-10');
      expect(pureDateMem.createdAt).toBe('2026-04-01T00:00:00.000Z');
      expect(pureDateMem.lastConfirmedAt).toBe('2026-04-01T00:00:00.000Z');

      repo.addMemoryItem({
        id: 'mem-iso-expired',
        memoryType: 'semantic',
        domain: 'study',
        title: '已过期 ISO 承诺',
        content: '线性代数旧约定',
        validFrom: '2026-04-01T00:00:00+08:00',
        validTo: '2026-04-10T10:00:00+08:00', // 02:00:00.000Z
        createdAt: '2026-04-01T00:00:00+08:00',
      });

      repo.addMemoryItem({
        id: 'mem-future',
        memoryType: 'semantic',
        domain: 'study',
        title: '未来生效约定',
        content: '线性代数下周计划',
        validFrom: '2026-04-12',
        createdAt: '2026-04-01T00:00:00.000Z',
      });

      // On 2026-04-10 03:00Z (11:00+08), pureDate validTo='2026-04-10' is active, ISO validTo=02:00Z is expired, future validFrom='2026-04-12' is inactive
      const activeHits = repo.searchMemories({
        query: '线性代数',
        nowIso: '2026-04-10T03:00:00.000Z',
        dayStartHour: 0,
        includeExpired: false,
      });
      expect(activeHits.map((m) => m.id)).toEqual(['mem-pure-valid']);

      // includeExpired: true returns all
      const allHits = repo.searchMemories({
        query: '线性代数',
        nowIso: '2026-04-10T03:00:00.000Z',
        includeExpired: true,
      });
      expect(allHits.map((m) => m.id)).toEqual(
        expect.arrayContaining(['mem-pure-valid', 'mem-iso-expired', 'mem-future']),
      );

      // listAuditLogs normalizes offset sinceIso properly
      const auditHits = repo.listAuditLogs({
        targetTable: 'memory_items',
        targetId: 'mem-pure-valid',
        sinceIso: '2026-04-01T08:00:00+08:00',
      });
      expect(auditHits).toHaveLength(1);
    } finally {
      db.close();
    }
  });
});
