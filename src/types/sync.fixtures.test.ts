// @vitest-environment node
import { describe, expect, it } from 'vitest';

const ISO_8601_UTC_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('sync contract fixtures', () => {
  it('ships stable push and pull examples for the shared contract', async () => {
    const fixturesModule = await import('./sync.fixtures').catch(() => null);

    expect(fixturesModule).not.toBeNull();
    if (!fixturesModule) {
      return;
    }

    const { syncContractFixtures } = fixturesModule;

    expect(syncContractFixtures.pushRequest.records).toEqual(
      syncContractFixtures.pullResponse.records,
    );

    expect(syncContractFixtures.upsertTaskRecord).toEqual(
      syncContractFixtures.pullResponse.records[0],
    );

    expect(syncContractFixtures.tombstoneRecord).toMatchObject({
      domain: 'tasks',
      recordId: 'task-1',
      operation: 'delete',
      payload: null,
      deletedAt: '2026-03-23T10:45:00.000Z',
      updatedAt: '2026-03-23T10:45:00.000Z',
    });

    expect(syncContractFixtures.tombstoneRecord.deletedAt).toMatch(
      ISO_8601_UTC_PATTERN,
    );
    expect(syncContractFixtures.journalRecord.recordId).toBe('2026-03-23');
    expect(syncContractFixtures.settingsRecord.recordId).toBe(
      'notifications.dailySummary.time',
    );

    expect(syncContractFixtures.cursor).toEqual({
      updatedAfter: '2026-03-23T11:00:00.000Z',
      lastSeenId: 'notifications.dailySummary.time',
      lastSeenIdempotencyKey:
        'desktop-device-1:userSettings:notifications.dailySummary.time:2026-03-23T11:00:00.000Z:upsert',
    });

    expect(syncContractFixtures.pullResponse.serverTime).toMatch(
      ISO_8601_UTC_PATTERN,
    );
  });
});
