/**
 * AI Agent 已提交写操作幂等键持久化仓库（`agent_committed_idempotency`）。
 *
 * 设计要点：
 * - 取代旧版 `agentIpc.ts` 内存 `Set`（会无限增长且重启后丢失），通过 SQLite 持久化记录
 *   已提交审批写操作的幂等键，并在写入/查询时自动按 TTL 清理过期条目。
 * - 当测试环境未挂载 SQLite 时，提供带容量上限与 TTL 淘汰的内存回退实现，杜绝内存泄漏。
 */
import type Database from 'better-sqlite3';

export const DEFAULT_IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_IN_MEMORY_MAX_ENTRIES = 2000;
const PURGE_EVERY_N_WRITES = 64;

export interface RecordCommittedIdempotencyInput {
  key: string;
  runId?: string;
  toolCallId?: string;
  nowIso?: string;
  ttlMs?: number;
}

export interface AgentIdempotencyRepository {
  hasKey: (key: string, nowIso?: string) => boolean;
  recordKey: (input: RecordCommittedIdempotencyInput) => void;
  purgeExpired: (nowIso?: string) => number;
}

const normalizeUtcIso = (input: string): string => {
  if (typeof input !== 'string' || !input.trim()) {
    return new Date().toISOString();
  }
  const ms = Date.parse(input);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : new Date().toISOString();
};

const computeExpiresAtIso = (nowIso: string, ttlMs: number): string => {
  const baseMs = Date.parse(nowIso);
  const safeBaseMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const safeTtlMs = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_IDEMPOTENCY_TTL_MS;
  return new Date(safeBaseMs + safeTtlMs).toISOString();
};

const normalizeKey = (raw: string): string =>
  typeof raw === 'string' ? raw.trim() : '';

/**
 * 基于 SQLite 的持久化幂等键仓库（自建表，无需侵入外部 schema 文件）。
 */
export const createAgentIdempotencyRepository = (
  db: Database.Database,
): AgentIdempotencyRepository => {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS "agent_committed_idempotency" (
        idempotency_key TEXT PRIMARY KEY,
        run_id TEXT,
        tool_call_id TEXT,
        committed_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_committed_idempotency_expires
        ON "agent_committed_idempotency" (expires_at);
    `);
  } catch (error) {
    console.warn('[agentIdempotencyRepository] failed to ensure table schema:', error);
  }

  let hasValidStmt: Database.Statement;
  let upsertStmt: Database.Statement;
  let purgeStmt: Database.Statement;
  try {
    hasValidStmt = db.prepare(`
      SELECT 1 AS found
      FROM "agent_committed_idempotency"
      WHERE idempotency_key = ? AND expires_at > ?
      LIMIT 1
    `);
    upsertStmt = db.prepare(`
      INSERT INTO "agent_committed_idempotency" (
        idempotency_key, run_id, tool_call_id, committed_at, expires_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(idempotency_key) DO UPDATE SET
        run_id = excluded.run_id,
        tool_call_id = excluded.tool_call_id,
        committed_at = excluded.committed_at,
        expires_at = excluded.expires_at
    `);
    purgeStmt = db.prepare(`
      DELETE FROM "agent_committed_idempotency"
      WHERE expires_at <= ?
    `);
  } catch (error) {
    console.warn('[agentIdempotencyRepository] falling back to in-memory repository:', error);
    return createInMemoryAgentIdempotencyRepository();
  }

  let writeCount = 0;

  const purgeExpired = (nowIso = new Date().toISOString()): number => {
    const normalizedNow = normalizeUtcIso(nowIso);
    const result = purgeStmt.run(normalizedNow);
    return result.changes;
  };

  const hasKey = (rawKey: string, nowIso = new Date().toISOString()): boolean => {
    const key = normalizeKey(rawKey);
    if (!key) {
      return false;
    }
    const normalizedNow = normalizeUtcIso(nowIso);
    return hasValidStmt.get(key, normalizedNow) !== undefined;
  };

  const recordKey = (input: RecordCommittedIdempotencyInput): void => {
    const key = normalizeKey(input.key);
    if (!key) {
      return;
    }
    const committedAt = normalizeUtcIso(input.nowIso ?? new Date().toISOString());
    const expiresAt = computeExpiresAtIso(committedAt, input.ttlMs ?? DEFAULT_IDEMPOTENCY_TTL_MS);

    upsertStmt.run(
      key,
      input.runId?.trim() || null,
      input.toolCallId?.trim() || null,
      committedAt,
      expiresAt,
    );

    writeCount += 1;
    if (writeCount % PURGE_EVERY_N_WRITES === 0) {
      try {
        purgeStmt.run(committedAt);
      } catch (purgeError) {
        console.warn('[agentIdempotencyRepository] best-effort purge failed:', purgeError);
      }
    }
  };

  return {
    hasKey,
    recordKey,
    purgeExpired,
  };
};

/**
 * 无 SQLite 时的有界内存幂等键仓库（支持 TTL 淘汰与最大条目数上限，杜绝无界增长）。
 */
export const createInMemoryAgentIdempotencyRepository = (
  maxEntries = DEFAULT_IN_MEMORY_MAX_ENTRIES,
): AgentIdempotencyRepository => {
  const safeMaxEntries = Math.max(1, Math.floor(maxEntries));
  const entries = new Map<string, string>();

  const purgeExpired = (nowIso = new Date().toISOString()): number => {
    const normalizedNow = normalizeUtcIso(nowIso);
    let removed = 0;
    for (const [key, expiresAt] of Array.from(entries.entries())) {
      if (expiresAt <= normalizedNow) {
        entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  };

  const hasKey = (rawKey: string, nowIso = new Date().toISOString()): boolean => {
    const key = normalizeKey(rawKey);
    if (!key) {
      return false;
    }
    const expiresAt = entries.get(key);
    if (!expiresAt) {
      return false;
    }
    const normalizedNow = normalizeUtcIso(nowIso);
    if (expiresAt <= normalizedNow) {
      entries.delete(key);
      return false;
    }
    return true;
  };

  const recordKey = (input: RecordCommittedIdempotencyInput): void => {
    const key = normalizeKey(input.key);
    if (!key) {
      return;
    }
    const committedAt = normalizeUtcIso(input.nowIso ?? new Date().toISOString());
    const expiresAt = computeExpiresAtIso(committedAt, input.ttlMs ?? DEFAULT_IDEMPOTENCY_TTL_MS);

    if (entries.has(key)) {
      entries.delete(key);
    }
    entries.set(key, expiresAt);

    if (entries.size > safeMaxEntries) {
      purgeExpired(committedAt);
      while (entries.size > safeMaxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        entries.delete(oldestKey);
      }
    }
  };

  return {
    hasKey,
    recordKey,
    purgeExpired,
  };
};
