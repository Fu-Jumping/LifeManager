// @vitest-environment node
import { describe, expect, it } from 'vitest';

describe('sync contract shared types', () => {
  it('freezes the beta v1 sync domains and record-id rules', async () => {
    const sync = await import('./sync');

    expect(sync.SYNC_DOMAINS).toEqual([
      'tasks',
      'taskOccurrences',
      'journals',
      'habits',
      'habitRecords',
      'focusLogs',
      'userSettings',
      'sleepRecords',
      'dietRecords',
      'dietFavorites',
      'waterRecords',
      'courses',
      'courseExceptions',
      'semesters',
      'weeklyReviews',
    ]);

    expect(sync.SYNC_RECORD_OPERATIONS).toEqual(['upsert', 'delete']);

    expect(sync.SYNC_RECORD_ID_RULES).toEqual({
      tasks: 'entity-id',
      taskOccurrences: 'entity-id',
      journals: 'journal-date',
      habits: 'entity-id',
      habitRecords: 'entity-id',
      focusLogs: 'entity-id',
      userSettings: 'settings-path',
      sleepRecords: 'entity-id',
      dietRecords: 'entity-id',
      dietFavorites: 'entity-id',
      waterRecords: 'entity-id',
      courses: 'entity-id',
      courseExceptions: 'entity-id',
      semesters: 'entity-id',
      weeklyReviews: 'entity-id',
    });
  });

  it('declares stable conflict rules per sync domain', async () => {
    const sync = await import('./sync');

    expect(sync.SYNC_CONFLICT_RULES).toEqual({
      tasks: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      taskOccurrences: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      journals: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      habits: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      habitRecords: {
        scope: 'record',
        resolution: 'append-idempotent-upsert',
        deleteWinsWhenNewer: true,
      },
      focusLogs: {
        scope: 'record',
        resolution: 'append-idempotent-upsert',
        deleteWinsWhenNewer: true,
      },
      userSettings: {
        scope: 'path',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      sleepRecords: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      dietRecords: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      dietFavorites: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      waterRecords: {
        scope: 'record',
        resolution: 'goal-lww-intake-merge',
        deleteWinsWhenNewer: true,
      },
      courses: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      courseExceptions: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      semesters: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
      weeklyReviews: {
        scope: 'record',
        resolution: 'last-write-wins',
        deleteWinsWhenNewer: true,
      },
    });
  });

  it('keeps local-only S1/S2 collections out of the sync domain allowlist', async () => {
    const sync = await import('./sync');

    const localOnlyCollections = [
      'reflectionLetters',
      'aiChatSessions',
      'aiChatMessages',
      'aiMemoryCards',
      'aiActionProposals',
      'aiActionExecutions',
      'aiAssistantProfiles',
      'aiExternalToolConfigs',
    ] as const;

    const s1NeverSyncCollections = [
      'aiChatSessions',
      'aiChatMessages',
      'aiActionProposals',
      'aiActionExecutions',
      'reflectionLetters',
    ] as const;

    for (const collection of localOnlyCollections) {
      expect(sync.SYNC_DOMAINS).not.toContain(collection);
    }

    for (const collection of s1NeverSyncCollections) {
      expect(sync.SYNC_DOMAINS).not.toContain(collection);
      expect(Object.keys(sync.SYNC_RECORD_ID_RULES)).not.toContain(collection);
      expect(Object.keys(sync.SYNC_CONFLICT_RULES)).not.toContain(collection);
    }
  });

  it('builds the documented fallback idempotency key format', async () => {
    const sync = await import('./sync');

    expect(typeof sync.buildSyncIdempotencyKey).toBe('function');
    if (typeof sync.buildSyncIdempotencyKey !== 'function') {
      return;
    }

    expect(
      sync.buildSyncIdempotencyKey({
        deviceId: 'desktop-device-1',
        domain: 'tasks',
        recordId: 'task-1',
        updatedAt: '2026-03-23T10:00:00.000Z',
        operation: 'upsert',
      }),
    ).toBe('desktop-device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert');
  });

  it('builds a stable pull-echo key for snapshot-driven outbox suppression', async () => {
    const sync = await import('./sync');

    expect(typeof sync.buildSyncPullEchoKey).toBe('function');
    if (typeof sync.buildSyncPullEchoKey !== 'function') {
      return;
    }

    expect(
      sync.buildSyncPullEchoKey({
        domain: 'tasks',
        recordId: 'task-1',
      }),
    ).toBe('tasks:task-1');
  });

  it('compares sync cursors using the full tuple order', async () => {
    const sync = await import('./sync');

    expect(
      sync.compareSyncCursorPosition(
        {
          updatedAfter: '2026-03-24T10:40:00.000Z',
          lastSeenId: 'task-09',
          lastSeenIdempotencyKey:
            'device-1:tasks:task-09:2026-03-24T10:40:00.000Z:upsert',
        },
        {
          updatedAfter: '2026-03-24T10:40:00.000Z',
          lastSeenId: 'task-10',
          lastSeenIdempotencyKey:
            'device-2:tasks:task-10:2026-03-24T10:40:00.000Z:upsert',
        },
      ),
    ).toBeLessThan(0);

    expect(
      sync.compareSyncCursorPosition(
        {
          updatedAfter: '2026-03-24T10:40:00.000Z',
          lastSeenId: 'task-10',
          lastSeenIdempotencyKey:
            'device-2:tasks:task-10:2026-03-24T10:40:00.000Z:upsert',
        },
        {
          updatedAfter: '2026-03-24T10:40:00.000Z',
          lastSeenId: 'task-10',
          lastSeenIdempotencyKey:
            'device-1:tasks:task-10:2026-03-24T10:40:00.000Z:upsert',
        },
      ),
    ).toBeGreaterThan(0);

    expect(sync.compareSyncCursorPosition(null, null)).toBe(0);
  });
});
