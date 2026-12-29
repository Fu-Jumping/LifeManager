// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  createAgentIdempotencyRepository,
  createInMemoryAgentIdempotencyRepository,
} from './agentIdempotencyRepository';

describe('agentIdempotencyRepository', () => {
  it('persists committed idempotency keys in SQLite across reopen and purges expired keys by TTL', () => {
    const db = new Database(':memory:');
    try {
      const repo = createAgentIdempotencyRepository(db);

      expect(repo.hasKey('idem-1', '2026-12-23T10:00:00.000Z')).toBe(false);

      repo.recordKey({
        key: 'idem-1',
        runId: 'run-1',
        toolCallId: 'tc-1',
        nowIso: '2026-12-23T10:00:00.000Z',
        ttlMs: 60_000,
      });

      expect(repo.hasKey('idem-1', '2026-12-23T10:00:30.000Z')).toBe(true);
      expect(repo.hasKey('idem-1', '2026-12-23T10:01:00.000Z')).toBe(false);

      // Re-instantiate repository on same DB to simulate restart persistence
      const reopened = createAgentIdempotencyRepository(db);
      expect(reopened.hasKey('idem-1', '2026-12-23T10:00:45.000Z')).toBe(true);

      const purged = reopened.purgeExpired('2026-12-23T10:02:00.000Z');
      expect(purged).toBe(1);
      expect(reopened.hasKey('idem-1', '2026-12-23T10:00:45.000Z')).toBe(false);
    } finally {
      db.close();
    }
  });

  it('bounds in-memory fallback capacity and evicts expired entries before oldest entries', () => {
    const repo = createInMemoryAgentIdempotencyRepository(3);

    repo.recordKey({ key: 'k1', nowIso: '2026-12-23T10:00:00.000Z', ttlMs: 1_000 });
    repo.recordKey({ key: 'k2', nowIso: '2026-12-23T10:00:00.000Z', ttlMs: 60_000 });
    repo.recordKey({ key: 'k3', nowIso: '2026-12-23T10:00:00.000Z', ttlMs: 60_000 });
    // k1 is expired by 10:00:05 so inserting k4 should evict k1 and keep k2, k3, k4
    repo.recordKey({ key: 'k4', nowIso: '2026-12-23T10:00:05.000Z', ttlMs: 60_000 });

    expect(repo.hasKey('k1', '2026-12-23T10:00:05.000Z')).toBe(false);
    expect(repo.hasKey('k2', '2026-12-23T10:00:05.000Z')).toBe(true);
    expect(repo.hasKey('k3', '2026-12-23T10:00:05.000Z')).toBe(true);
    expect(repo.hasKey('k4', '2026-12-23T10:00:05.000Z')).toBe(true);

    // Inserting k5 when all 3 are live evicts oldest (k2)
    repo.recordKey({ key: 'k5', nowIso: '2026-12-23T10:00:06.000Z', ttlMs: 60_000 });
    expect(repo.hasKey('k2', '2026-12-23T10:00:06.000Z')).toBe(false);
    expect(repo.hasKey('k3', '2026-12-23T10:00:06.000Z')).toBe(true);
    expect(repo.hasKey('k4', '2026-12-23T10:00:06.000Z')).toBe(true);
    expect(repo.hasKey('k5', '2026-12-23T10:00:06.000Z')).toBe(true);
  });

  it('A-LP-07: falls back invalid nowIso to current ISO, isolates purge errors every 64 writes, and tolerates schema exec failures', () => {
    const db = new Database(':memory:');
    try {
      const repo = createAgentIdempotencyRepository(db);
      repo.recordKey({ key: 'invalid-now-key', nowIso: 'not-a-valid-date', ttlMs: 60_000 });
      expect(repo.hasKey('invalid-now-key', 'invalid-now')).toBe(true);

      // Force periodic purge (on write #64) to throw and verify recordKey still succeeds
      const origPrepare = db.prepare.bind(db);
      let purgeCalls = 0;
      const wrappedDb = new Proxy(db, {
        get(target, prop) {
          if (prop === 'exec') {
            return () => {
              throw new Error('readonly schema');
            };
          }
          if (prop === 'prepare') {
            return (sql: string) => {
              const stmt = origPrepare(sql);
              if (sql.includes('DELETE FROM "agent_committed_idempotency"')) {
                return new Proxy(stmt, {
                  get(sTarget, sProp) {
                    if (sProp === 'run') {
                      return () => {
                        purgeCalls += 1;
                        throw new Error('SQLITE_BUSY during purge');
                      };
                    }
                    return Reflect.get(sTarget, sProp);
                  },
                });
              }
              return stmt;
            };
          }
          const value = Reflect.get(target, prop);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });

      const resilientRepo = createAgentIdempotencyRepository(wrappedDb);
      for (let i = 0; i < 64; i += 1) {
        resilientRepo.recordKey({ key: `batch-${i}`, nowIso: '2026-12-23T10:00:00.000Z', ttlMs: 60_000 });
      }
      expect(purgeCalls).toBe(1);
      expect(resilientRepo.hasKey('batch-63', '2026-12-23T10:00:10.000Z')).toBe(true);
    } finally {
      db.close();
    }
  });
});
