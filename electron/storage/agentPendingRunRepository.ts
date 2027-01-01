/**
 * AI Agent 挂起运行与审批恢复断点仓库（`agent_pending_runs`）。
 *
 * 设计要点：
 * - 保存审批中断时的可恢复上下文（`state_json`、`expected_versions_json`、`idempotency_key`、`expires_at`）。
 * - 使用 SQLite 原子条件更新 `WHERE run_id = ? AND status = ?`（并校验 `changes === 1`）
 *   实现互斥状态迁移，确保并发恢复请求绝不双重执行。
 */
import type Database from 'better-sqlite3';
import type { AgentPendingRunStatus } from '../../src/types/aiAgent';

export type PendingRunStatus = AgentPendingRunStatus;

export interface AgentPendingRun {
  runId: string;
  sessionId: string;
  assistantMessageId: string;
  stateJson: string;
  expectedVersions: unknown[];
  expectedVersionsCorrupted?: boolean;
  idempotencyKey: string | null;
  status: PendingRunStatus;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavePendingRunInput {
  runId: string;
  sessionId: string;
  assistantMessageId: string;
  stateJson: string | Record<string, unknown>;
  expectedVersions?: readonly unknown[];
  idempotencyKey?: string | null;
  status?: PendingRunStatus;
  expiresAt?: string;
  createdAt?: string;
  updatedAt?: string;
  /** 仅在审批恢复运行持有当前 runId 的 resumed 锁并触发二次暂停时允许将 resumed 改回 awaiting_approval。 */
  allowFromResumed?: boolean;
}

export interface TransitionRunStatusResult {
  ok: boolean;
  transitioned: boolean;
  reason?: 'not_found' | 'status_mismatch';
  run: AgentPendingRun | null;
}

interface RawPendingRunRow {
  run_id: string;
  session_id: string;
  assistant_message_id: string;
  state_json: string;
  expected_versions_json: string;
  idempotency_key: string | null;
  status: PendingRunStatus;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TERMINAL_RETENTION_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const normalizeUtcIso = (input: string | undefined, fallbackIso?: string): string => {
  if (typeof input === 'string' && input.trim().length > 0) {
    const ms = Date.parse(input);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  if (typeof fallbackIso === 'string' && fallbackIso.trim().length > 0) {
    const fallbackMs = Date.parse(fallbackIso);
    if (Number.isFinite(fallbackMs)) {
      return new Date(fallbackMs).toISOString();
    }
  }
  return new Date().toISOString();
};

const computeDefaultExpiresAt = (createdAt: string): string => {
  const baseMs = Date.parse(createdAt);
  return new Date((Number.isFinite(baseMs) ? baseMs : Date.now()) + DEFAULT_TTL_MS).toISOString();
};

const CORRUPTED_EXPECTED_VERSIONS_SENTINEL = Object.freeze({
  collection: '__corrupted__',
  entityId: '__corrupted__',
  unrefreshableReason: 'path_denied',
  corrupted: true,
});

const parseExpectedVersions = (raw: string): { versions: unknown[]; corrupted: boolean } => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return { versions: [CORRUPTED_EXPECTED_VERSIONS_SENTINEL], corrupted: true };
    }
    return { versions: parsed, corrupted: false };
  } catch {
    return { versions: [CORRUPTED_EXPECTED_VERSIONS_SENTINEL], corrupted: true };
  }
};

const mapPendingRunRow = (row: RawPendingRunRow): AgentPendingRun => {
  const parsedVersions = parseExpectedVersions(row.expected_versions_json);
  return {
    runId: row.run_id,
    sessionId: row.session_id,
    assistantMessageId: row.assistant_message_id,
    stateJson: row.state_json,
    expectedVersions: parsedVersions.versions,
    ...(parsedVersions.corrupted ? { expectedVersionsCorrupted: true } : {}),
    idempotencyKey: row.idempotency_key,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export interface AgentPendingRunRepository {
  savePendingRun: (input: SavePendingRunInput) => AgentPendingRun;
  compareAndUpdatePendingRun?: (
    input: SavePendingRunInput,
    expectedUpdatedAt: string,
  ) => TransitionRunStatusResult;
  getPendingRun: (runId: string) => AgentPendingRun | null;
  listAwaitingRuns: (sessionId?: string) => AgentPendingRun[];
  transitionRunStatus: (
    runId: string,
    expectedStatus: PendingRunStatus,
    nextStatus: PendingRunStatus,
    updatedAt?: string,
  ) => TransitionRunStatusResult;
  supersedePendingRunsForSession: (sessionId: string, updatedAt?: string) => number;
  expireStaleRuns: (nowIso?: string) => number;
  pruneTerminalRuns: (nowIso?: string, retentionDays?: number) => number;
  hasIdempotencyKey: (idempotencyKey: string) => boolean;
}

export const createAgentPendingRunRepository = (
  db: Database.Database,
): AgentPendingRunRepository => {
  const selectByIdStmt = db.prepare('SELECT * FROM "agent_pending_runs" WHERE run_id = ?');
  const selectAwaitingAllStmt = db.prepare(`
    SELECT * FROM "agent_pending_runs"
    WHERE status = 'awaiting_approval'
    ORDER BY created_at DESC
  `);
  const selectAwaitingBySessionStmt = db.prepare(`
    SELECT * FROM "agent_pending_runs"
    WHERE status = 'awaiting_approval' AND session_id = ?
    ORDER BY created_at DESC
  `);
  const upsertStmt = db.prepare(`
    INSERT INTO "agent_pending_runs" (
      run_id, session_id, assistant_message_id, state_json, expected_versions_json,
      idempotency_key, status, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET
      session_id = excluded.session_id,
      assistant_message_id = excluded.assistant_message_id,
      state_json = excluded.state_json,
      expected_versions_json = excluded.expected_versions_json,
      idempotency_key = excluded.idempotency_key,
      status = excluded.status,
      expires_at = excluded.expires_at,
      updated_at = excluded.updated_at
    WHERE "agent_pending_runs".status = 'awaiting_approval'
  `);
  const upsertFromResumedStmt = db.prepare(`
    INSERT INTO "agent_pending_runs" (
      run_id, session_id, assistant_message_id, state_json, expected_versions_json,
      idempotency_key, status, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET
      session_id = excluded.session_id,
      assistant_message_id = excluded.assistant_message_id,
      state_json = excluded.state_json,
      expected_versions_json = excluded.expected_versions_json,
      idempotency_key = excluded.idempotency_key,
      status = excluded.status,
      expires_at = excluded.expires_at,
      updated_at = excluded.updated_at
    WHERE "agent_pending_runs".status IN ('awaiting_approval', 'resumed')
  `);
  const transitionStmt = db.prepare(`
    UPDATE "agent_pending_runs"
    SET status = ?, updated_at = ?
    WHERE run_id = ? AND status = ?
  `);
  const compareAndUpdateStmt = db.prepare(`
    UPDATE "agent_pending_runs"
    SET state_json = ?,
        expected_versions_json = ?,
        idempotency_key = ?,
        expires_at = ?,
        updated_at = ?
    WHERE run_id = ? AND status = 'awaiting_approval' AND updated_at = ?
  `);
  const supersedeBySessionStmt = db.prepare(`
    UPDATE "agent_pending_runs"
    SET status = 'superseded', updated_at = ?
    WHERE session_id = ? AND status = 'awaiting_approval'
  `);
  const expireStmt = db.prepare(`
    UPDATE "agent_pending_runs"
    SET status = 'expired', updated_at = ?
    WHERE status = 'awaiting_approval' AND expires_at <= ?
  `);
  const pruneTerminalStmt = db.prepare(`
    DELETE FROM "agent_pending_runs"
    WHERE status IN ('resumed', 'rejected', 'expired', 'superseded') AND updated_at <= ?
  `);
  const hasIdempotencyStmt = db.prepare(
    'SELECT 1 AS found FROM "agent_pending_runs" WHERE idempotency_key = ? LIMIT 1',
  );

  const getPendingRun = (runId: string): AgentPendingRun | null => {
    const row = selectByIdStmt.get(runId) as RawPendingRunRow | undefined;
    return row ? mapPendingRunRow(row) : null;
  };

  const savePendingRun = (input: SavePendingRunInput): AgentPendingRun => {
    const createdAt = normalizeUtcIso(input.createdAt);
    const updatedAt = normalizeUtcIso(input.updatedAt, createdAt);
    const expiresAt = normalizeUtcIso(input.expiresAt, computeDefaultExpiresAt(createdAt));
    const serializedState =
      typeof input.stateJson === 'string' ? input.stateJson : JSON.stringify(input.stateJson);
    const expectedVersionsJson = JSON.stringify(input.expectedVersions ?? []);
    const status: PendingRunStatus = input.status ?? 'awaiting_approval';
    const idempotencyKey =
      typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : null;

    const stmt = input.allowFromResumed === true && status === 'awaiting_approval'
      ? upsertFromResumedStmt
      : upsertStmt;
    stmt.run(
      input.runId,
      input.sessionId,
      input.assistantMessageId,
      serializedState,
      expectedVersionsJson,
      idempotencyKey,
      status,
      expiresAt,
      createdAt,
      updatedAt,
    );

    return getPendingRun(input.runId)!;
  };

  const listAwaitingRuns = (sessionId?: string): AgentPendingRun[] => {
    const rows =
      typeof sessionId === 'string' && sessionId.trim().length > 0
        ? (selectAwaitingBySessionStmt.all(sessionId.trim()) as RawPendingRunRow[])
        : (selectAwaitingAllStmt.all() as RawPendingRunRow[]);
    return rows.map(mapPendingRunRow);
  };

  const transitionRunStatus = (
    runId: string,
    expectedStatus: PendingRunStatus,
    nextStatus: PendingRunStatus,
    updatedAt = new Date().toISOString(),
  ): TransitionRunStatusResult => {
    const normalizedUpdatedAt = normalizeUtcIso(updatedAt);
    const execute = db.transaction((): TransitionRunStatusResult => {
      const result = transitionStmt.run(nextStatus, normalizedUpdatedAt, runId, expectedStatus);
      const current = getPendingRun(runId);

      if (result.changes === 1) {
        return {
          ok: true,
          transitioned: true,
          run: current,
        };
      }

      return {
        ok: false,
        transitioned: false,
        reason: current === null ? 'not_found' : 'status_mismatch',
        run: current,
      };
    });

    return execute();
  };

  const supersedePendingRunsForSession = (
    sessionId: string,
    updatedAt = new Date().toISOString(),
  ): number => {
    const trimmedSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!trimmedSessionId) {
      return 0;
    }
    const normalizedUpdatedAt = normalizeUtcIso(updatedAt);
    return db.transaction(() => supersedeBySessionStmt.run(normalizedUpdatedAt, trimmedSessionId).changes)();
  };

  const pruneTerminalRuns = (
    nowIso = new Date().toISOString(),
    retentionDays = DEFAULT_TERMINAL_RETENTION_DAYS,
  ): number => {
    const normalizedNowIso = normalizeUtcIso(nowIso);
    const baseMs = Date.parse(normalizedNowIso);
    const safeDays =
      typeof retentionDays === 'number' && Number.isFinite(retentionDays) && retentionDays >= 0
        ? retentionDays
        : DEFAULT_TERMINAL_RETENTION_DAYS;
    const cutoffIso = new Date((Number.isFinite(baseMs) ? baseMs : Date.now()) - safeDays * MS_PER_DAY).toISOString();
    return pruneTerminalStmt.run(cutoffIso).changes;
  };

  const expireStaleRuns = (nowIso = new Date().toISOString()): number => {
    const normalizedNowIso = normalizeUtcIso(nowIso);
    const result = expireStmt.run(normalizedNowIso, normalizedNowIso);
    pruneTerminalRuns(normalizedNowIso, DEFAULT_TERMINAL_RETENTION_DAYS);
    return result.changes;
  };

  const hasIdempotencyKey = (idempotencyKey: string): boolean => {
    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
      return false;
    }
    return hasIdempotencyStmt.get(idempotencyKey.trim()) !== undefined;
  };

  const compareAndUpdatePendingRun = (
    input: SavePendingRunInput,
    expectedUpdatedAt: string,
  ): TransitionRunStatusResult => {
    const expectedMs =
      typeof expectedUpdatedAt === 'string' ? Date.parse(expectedUpdatedAt) : Number.NaN;
    const normalizedExpectedUpdatedAt = Number.isFinite(expectedMs)
      ? new Date(expectedMs).toISOString()
      : expectedUpdatedAt;
    const createdAt = normalizeUtcIso(input.createdAt);
    const updatedAt = normalizeUtcIso(input.updatedAt);
    const expiresAt = normalizeUtcIso(input.expiresAt, computeDefaultExpiresAt(createdAt));
    const serializedState =
      typeof input.stateJson === 'string' ? input.stateJson : JSON.stringify(input.stateJson);
    const expectedVersionsJson = JSON.stringify(input.expectedVersions ?? []);
    const idempotencyKey =
      typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : null;

    const execute = db.transaction((): TransitionRunStatusResult => {
      const result = compareAndUpdateStmt.run(
        serializedState,
        expectedVersionsJson,
        idempotencyKey,
        expiresAt,
        updatedAt,
        input.runId,
        normalizedExpectedUpdatedAt,
      );
      const current = getPendingRun(input.runId);
      if (result.changes === 1) {
        return { ok: true, transitioned: true, run: current };
      }
      return {
        ok: false,
        transitioned: false,
        reason: current === null ? 'not_found' : 'status_mismatch',
        run: current,
      };
    });

    return execute();
  };

  return {
    savePendingRun,
    compareAndUpdatePendingRun,
    getPendingRun,
    listAwaitingRuns,
    transitionRunStatus,
    supersedePendingRunsForSession,
    expireStaleRuns,
    pruneTerminalRuns,
    hasIdempotencyKey,
  };
};
