// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { ensureSchema } from './schema';
import { createAgentPendingRunRepository } from './agentPendingRunRepository';

describe('agentPendingRunRepository', () => {
  it('保存断点、默认 24 小时过期时间与按会话查询待审批列表', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentPendingRunRepository(db);

    const saved1 = repo.savePendingRun({
      runId: 'run-1',
      sessionId: 'sess-a',
      assistantMessageId: 'msg-1',
      stateJson: { step: 2, toolCalls: ['create_task'] },
      expectedVersions: [{ collection: 'tasks', version: 4 }],
      idempotencyKey: 'idem-run-1',
      createdAt: '2026-10-18T08:00:00.000Z',
    });

    expect(saved1.status).toBe('awaiting_approval');
    expect(saved1.expiresAt).toBe('2026-10-19T08:00:00.000Z');
    expect(saved1.expectedVersions).toEqual([{ collection: 'tasks', version: 4 }]);
    expect(JSON.parse(saved1.stateJson)).toEqual({ step: 2, toolCalls: ['create_task'] });

    repo.savePendingRun({
      runId: 'run-2',
      sessionId: 'sess-b',
      assistantMessageId: 'msg-2',
      stateJson: '{"step":1}',
      createdAt: '2026-10-18T09:00:00.000Z',
    });

    expect(repo.getPendingRun('run-1')?.idempotencyKey).toBe('idem-run-1');
    expect(repo.getPendingRun('missing')).toBeNull();
    expect(repo.listAwaitingRuns().map((r) => r.runId)).toEqual(['run-2', 'run-1']);
    expect(repo.listAwaitingRuns('sess-a').map((r) => r.runId)).toEqual(['run-1']);

    expect(repo.hasIdempotencyKey('idem-run-1')).toBe(true);
    expect(repo.hasIdempotencyKey('unknown-key')).toBe(false);
    expect(repo.hasIdempotencyKey('   ')).toBe(false);

    db.close();
  });

  it('原子状态流转防并发双重恢复与缺失检查', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentPendingRunRepository(db);

    repo.savePendingRun({
      runId: 'run-race',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-10',
      stateJson: '{}',
      createdAt: '2026-10-18T10:00:00.000Z',
    });

    // 第一次从 awaiting_approval → resumed 成功
    const first = repo.transitionRunStatus(
      'run-race',
      'awaiting_approval',
      'resumed',
      '2026-10-18T10:01:00.000Z',
    );
    expect(first.ok).toBe(true);
    expect(first.transitioned).toBe(true);
    expect(first.run?.status).toBe('resumed');
    expect(first.run?.updatedAt).toBe('2026-10-18T10:01:00.000Z');

    // 第二次并发尝试再次从 awaiting_approval → resumed 或 rejected 必须失败
    const second = repo.transitionRunStatus(
      'run-race',
      'awaiting_approval',
      'resumed',
      '2026-10-18T10:01:01.000Z',
    );
    expect(second.ok).toBe(false);
    expect(second.transitioned).toBe(false);
    expect(second.reason).toBe('status_mismatch');
    expect(second.run?.status).toBe('resumed');

    // 不存在的 runId 返回 not_found
    const missing = repo.transitionRunStatus('run-none', 'awaiting_approval', 'rejected');
    expect(missing).toEqual({
      ok: false,
      transitioned: false,
      reason: 'not_found',
      run: null,
    });

    db.close();
  });

  it('批量过期 stale runs：仅过期 awaiting_approval 且 expires_at <= nowIso 的条目', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentPendingRunRepository(db);

    repo.savePendingRun({
      runId: 'run-expired-1',
      sessionId: 'sess-1',
      assistantMessageId: 'm1',
      stateJson: '{}',
      createdAt: '2026-10-17T08:00:00.000Z',
      expiresAt: '2026-10-18T08:00:00.000Z',
    });
    repo.savePendingRun({
      runId: 'run-still-valid',
      sessionId: 'sess-1',
      assistantMessageId: 'm2',
      stateJson: '{}',
      createdAt: '2026-10-18T08:00:00.000Z',
      expiresAt: '2026-10-19T08:00:00.000Z',
    });
    repo.savePendingRun({
      runId: 'run-already-resumed',
      sessionId: 'sess-1',
      assistantMessageId: 'm3',
      stateJson: '{}',
      status: 'resumed',
      createdAt: '2026-10-17T08:00:00.000Z',
      expiresAt: '2026-10-18T08:00:00.000Z',
    });

    const expiredCount = repo.expireStaleRuns('2026-10-18T08:00:00.000Z');
    expect(expiredCount).toBe(1);
    expect(repo.getPendingRun('run-expired-1')?.status).toBe('expired');
    expect(repo.getPendingRun('run-still-valid')?.status).toBe('awaiting_approval');
    expect(repo.getPendingRun('run-already-resumed')?.status).toBe('resumed');
    expect(repo.listAwaitingRuns().map((r) => r.runId)).toEqual(['run-still-valid']);

    db.close();
  });

  it('normalizes offset ISO timestamps to UTC Z on write and expireStaleRuns comparison (FOC-16)', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentPendingRunRepository(db);

    // 2026-10-18T15:00:00+08:00 === 2026-10-18T07:00:00.000Z
    const saved = repo.savePendingRun({
      runId: 'run-tz',
      sessionId: 'sess-tz',
      assistantMessageId: 'm-tz',
      stateJson: '{}',
      createdAt: '2026-10-18T14:00:00+08:00',
      expiresAt: '2026-10-18T15:00:00+08:00',
    });
    expect(saved.createdAt).toBe('2026-10-18T06:00:00.000Z');
    expect(saved.expiresAt).toBe('2026-10-18T07:00:00.000Z');

    // 早 1 小时：2026-10-18T06:00:00Z 不得误判过期
    expect(repo.expireStaleRuns('2026-10-18T14:00:00+08:00')).toBe(0);
    // 到点：2026-10-18T07:00:00Z 准确过期
    expect(repo.expireStaleRuns('2026-10-18T07:00:00.000Z')).toBe(1);
    expect(repo.getPendingRun('run-tz')?.status).toBe('expired');

    db.close();
  });

  it('AI-147: prunes terminal runs older than 30 days while keeping awaiting and recent terminal runs', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentPendingRunRepository(db);

    repo.savePendingRun({
      runId: 'run-old-resumed',
      sessionId: 's',
      assistantMessageId: 'm1',
      stateJson: '{}',
      status: 'resumed',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
      expiresAt: '2026-08-02T00:00:00.000Z',
    });
    repo.savePendingRun({
      runId: 'run-recent-rejected',
      sessionId: 's',
      assistantMessageId: 'm2',
      stateJson: '{}',
      status: 'rejected',
      createdAt: '2026-10-15T00:00:00.000Z',
      updatedAt: '2026-10-15T00:00:00.000Z',
      expiresAt: '2026-10-16T00:00:00.000Z',
    });
    repo.savePendingRun({
      runId: 'run-old-awaiting',
      sessionId: 's',
      assistantMessageId: 'm3',
      stateJson: '{}',
      status: 'awaiting_approval',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
      expiresAt: '2026-11-01T00:00:00.000Z',
    });

    const pruned = repo.pruneTerminalRuns('2026-10-20T00:00:00.000Z', 30);
    expect(pruned).toBe(1);
    expect(repo.getPendingRun('run-old-resumed')).toBeNull();
    expect(repo.getPendingRun('run-recent-rejected')?.status).toBe('rejected');
    expect(repo.getPendingRun('run-old-awaiting')?.status).toBe('awaiting_approval');

    db.close();
  });

  it('A-LP-06 & A-LP-16: fails closed on corrupted expected_versions_json and never overwrites terminal status on savePendingRun conflict', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentPendingRunRepository(db);

    db.prepare(`
      INSERT INTO "agent_pending_runs" (
        run_id, session_id, assistant_message_id, state_json, expected_versions_json,
        idempotency_key, status, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'run-corrupt-occ',
      'sess-1',
      'msg-1',
      '{}',
      '{broken json',
      null,
      'awaiting_approval',
      '2026-12-30T00:00:00.000Z',
      '2026-12-11T00:00:00.000Z',
      '2026-12-11T00:00:00.000Z',
    );
    const corrupt = repo.getPendingRun('run-corrupt-occ');
    expect(corrupt?.expectedVersionsCorrupted).toBe(true);
    expect(corrupt?.expectedVersions.length).toBeGreaterThan(0);

    repo.savePendingRun({
      runId: 'run-terminal',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-2',
      stateJson: '{}',
      status: 'rejected',
      createdAt: '2026-12-11T00:00:00.000Z',
    });
    const afterConflict = repo.savePendingRun({
      runId: 'run-terminal',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-2',
      stateJson: '{"resurrected":true}',
      status: 'awaiting_approval',
      createdAt: '2026-12-11T01:00:00.000Z',
    });
    expect(afterConflict.status).toBe('rejected');
    expect(afterConflict.stateJson).toBe('{}');

    // Default savePendingRun also protects 'resumed'; allowFromResumed permits chained second Tier B pause
    repo.savePendingRun({
      runId: 'run-chained',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-3',
      stateJson: '{"pause":1}',
      status: 'resumed',
      createdAt: '2026-12-11T00:00:00.000Z',
    });
    const blockedResumedOverwrite = repo.savePendingRun({
      runId: 'run-chained',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-3',
      stateJson: '{"pause":"bad"}',
      status: 'awaiting_approval',
      createdAt: '2026-12-11T01:00:00.000Z',
    });
    expect(blockedResumedOverwrite.status).toBe('resumed');
    expect(blockedResumedOverwrite.stateJson).toBe('{"pause":1}');

    const chainedPause = repo.savePendingRun({
      runId: 'run-chained',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-3',
      stateJson: '{"pause":2}',
      status: 'awaiting_approval',
      allowFromResumed: true,
      createdAt: '2026-12-11T01:00:00.000Z',
    });
    expect(chainedPause.status).toBe('awaiting_approval');
    expect(chainedPause.stateJson).toBe('{"pause":2}');

    db.close();
  });

  it('falls back to valid UTC ISO on malformed nowIso/expiresAt instead of mass-expiring awaiting runs', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createAgentPendingRunRepository(db);

    repo.savePendingRun({
      runId: 'run-future',
      sessionId: 'sess-iso',
      assistantMessageId: 'msg-future',
      stateJson: '{}',
      createdAt: '2026-12-30T00:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    repo.savePendingRun({
      runId: 'run-past',
      sessionId: 'sess-iso',
      assistantMessageId: 'msg-past',
      stateJson: '{}',
      createdAt: '2020-01-01T00:00:00.000Z',
      expiresAt: '2020-01-02T00:00:00.000Z',
    });

    // Malformed nowIso must fall back to current UTC ISO rather than comparing '2099-...' <= 'invalid-date'
    const expiredCount = repo.expireStaleRuns('invalid-date-string');
    expect(expiredCount).toBe(1);
    expect(repo.getPendingRun('run-past')?.status).toBe('expired');
    expect(repo.getPendingRun('run-future')?.status).toBe('awaiting_approval');

    expect(repo.expireStaleRuns('')).toBe(0);
    expect(repo.getPendingRun('run-future')?.status).toBe('awaiting_approval');

    // Malformed expiresAt in savePendingRun falls back to createdAt + 24h UTC ISO
    const sanitized = repo.savePendingRun({
      runId: 'run-bad-exp',
      sessionId: 'sess-iso',
      assistantMessageId: 'msg-bad-exp',
      stateJson: '{}',
      createdAt: '2026-12-20T00:00:00.000Z',
      expiresAt: 'not-a-timestamp',
    });
    expect(sanitized.expiresAt).toBe('2026-12-21T00:00:00.000Z');

    db.close();
  });

  it('migrates legacy agent_pending_runs CHECK constraint idempotently, supersedes awaiting runs per session, and prunes superseded rows', () => {
    const db = new Database(':memory:');
    // Simulate legacy v2 DB DDL without 'superseded' in CHECK constraint
    db.exec(`
      CREATE TABLE "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO "meta" (key, value) VALUES ('schema_version', '2');
      CREATE TABLE "agent_pending_runs" (
        run_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        assistant_message_id TEXT NOT NULL,
        state_json TEXT NOT NULL,
        expected_versions_json TEXT NOT NULL DEFAULT '[]',
        idempotency_key TEXT,
        status TEXT NOT NULL CHECK (status IN ('awaiting_approval', 'resumed', 'rejected', 'expired')),
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO "agent_pending_runs" VALUES (
        'legacy-await-a1', 'sess-a', 'm1', '{"ok":1}', '[]', 'idem-1',
        'awaiting_approval', '2027-01-05T00:00:00.000Z', '2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'
      );
      INSERT INTO "agent_pending_runs" VALUES (
        'legacy-await-b1', 'sess-b', 'm2', '{"ok":2}', '[]', 'idem-2',
        'awaiting_approval', '2027-01-05T00:00:00.000Z', '2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'
      );
      INSERT INTO "agent_pending_runs" VALUES (
        'legacy-rejected-a2', 'sess-a', 'm3', '{}', '[]', NULL,
        'rejected', '2027-01-05T00:00:00.000Z', '2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'
      );
    `);

    ensureSchema(db);
    // Calling ensureSchema a second time must be idempotent
    ensureSchema(db);

    const repo = createAgentPendingRunRepository(db);
    expect(repo.getPendingRun('legacy-await-a1')?.status).toBe('awaiting_approval');

    const supersededCount = repo.supersedePendingRunsForSession('sess-a', '2027-01-01T02:00:00.000Z');
    expect(supersededCount).toBe(1);
    expect(repo.getPendingRun('legacy-await-a1')?.status).toBe('superseded');
    expect(repo.getPendingRun('legacy-await-b1')?.status).toBe('awaiting_approval');
    expect(repo.getPendingRun('legacy-rejected-a2')?.status).toBe('rejected');

    const pruned = repo.pruneTerminalRuns('2027-02-15T00:00:00.000Z', 30);
    expect(pruned).toBe(2);
    expect(repo.getPendingRun('legacy-await-a1')).toBeNull();
    expect(repo.getPendingRun('legacy-rejected-a2')).toBeNull();
    expect(repo.getPendingRun('legacy-await-b1')?.status).toBe('awaiting_approval');

    db.close();
  });
});
