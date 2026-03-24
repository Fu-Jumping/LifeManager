export const SYNC_DOMAINS = [
  'tasks',
  'journals',
  'habits',
  'habitRecords',
  'focusLogs',
  'userSettings',
] as const;

export type SyncDomain = (typeof SYNC_DOMAINS)[number];

export const SYNC_RECORD_OPERATIONS = ['upsert', 'delete'] as const;

export type SyncRecordOperation = (typeof SYNC_RECORD_OPERATIONS)[number];

export type SyncRecordIdRule = 'entity-id' | 'journal-date' | 'settings-path';

export const SYNC_RECORD_ID_RULES = {
  tasks: 'entity-id',
  journals: 'journal-date',
  habits: 'entity-id',
  habitRecords: 'entity-id',
  focusLogs: 'entity-id',
  userSettings: 'settings-path',
} as const satisfies Record<SyncDomain, SyncRecordIdRule>;

export type SyncConflictScope = 'record' | 'path';
export type SyncConflictResolution =
  | 'last-write-wins'
  | 'append-idempotent-upsert';

export interface SyncConflictRule {
  scope: SyncConflictScope;
  resolution: SyncConflictResolution;
  deleteWinsWhenNewer: boolean;
}

export const SYNC_CONFLICT_RULES = {
  tasks: {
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
} as const satisfies Record<SyncDomain, SyncConflictRule>;

export type SyncIsoTimestamp = string;
export type SyncRecordId = string;
export type SyncIdempotencyKey = string;
export type SyncPullEchoKey = string;

export interface SyncCursor {
  updatedAfter: SyncIsoTimestamp | null;
  lastSeenId: SyncRecordId | null;
  lastSeenIdempotencyKey?: SyncIdempotencyKey | null;
}

export const normalizeSyncCursor = (
  cursor?: Partial<SyncCursor> | null,
): SyncCursor | null => {
  const updatedAfter =
    typeof cursor?.updatedAfter === 'string' && cursor.updatedAfter.trim().length > 0
      ? cursor.updatedAfter.trim()
      : null;
  const lastSeenId =
    typeof cursor?.lastSeenId === 'string' && cursor.lastSeenId.trim().length > 0
      ? cursor.lastSeenId.trim()
      : null;
  const lastSeenIdempotencyKey =
    typeof cursor?.lastSeenIdempotencyKey === 'string' &&
    cursor.lastSeenIdempotencyKey.trim().length > 0
      ? cursor.lastSeenIdempotencyKey.trim()
      : null;

  return updatedAfter
    ? {
        updatedAfter,
        lastSeenId,
        lastSeenIdempotencyKey,
      }
    : null;
};

export const createSyncCursor = (
  updatedAfter: SyncIsoTimestamp,
  lastSeenId: SyncRecordId,
  lastSeenIdempotencyKey?: SyncIdempotencyKey,
): SyncCursor => ({
  updatedAfter,
  lastSeenId,
  lastSeenIdempotencyKey: lastSeenIdempotencyKey ?? null,
});

export const getLastSyncCursor = <
  T extends Pick<SyncRecordEnvelope, 'updatedAt' | 'recordId' | 'idempotencyKey'>,
>(
  records: T[],
): SyncCursor | null => {
  const lastRecord = records.at(-1);

  return lastRecord
    ? createSyncCursor(
        lastRecord.updatedAt,
        lastRecord.recordId,
        lastRecord.idempotencyKey,
      )
    : null;
};

export interface SyncRecordEnvelope<T = unknown> {
  domain: SyncDomain;
  recordId: SyncRecordId;
  operation: SyncRecordOperation;
  payload: T | null;
  updatedAt: SyncIsoTimestamp;
  deletedAt?: SyncIsoTimestamp | null;
  deviceId: string;
  idempotencyKey: SyncIdempotencyKey;
}

export interface SyncPullEchoEntry {
  updatedAt: SyncIsoTimestamp;
  operation: SyncRecordOperation;
  deletedAt?: SyncIsoTimestamp | null;
}

export type SyncPullEchoState = Record<SyncPullEchoKey, SyncPullEchoEntry>;

export const buildSyncPullEchoKey = ({
  domain,
  recordId,
}: Pick<SyncRecordEnvelope, 'domain' | 'recordId'>): SyncPullEchoKey =>
  `${domain}:${recordId}`;

export const normalizeSyncPullEchoState = (
  value?: Record<string, Partial<SyncPullEchoEntry> | null> | null,
): SyncPullEchoState | undefined => {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const entries = Object.entries(value).flatMap(([key, entry]) => {
    const normalizedKey =
      typeof key === 'string' && key.trim().length > 0 ? key.trim() : null;
    const updatedAt =
      typeof entry?.updatedAt === 'string' && entry.updatedAt.trim().length > 0
        ? entry.updatedAt.trim()
        : null;
    const operation =
      entry?.operation === 'upsert' || entry?.operation === 'delete'
        ? entry.operation
        : null;
    const deletedAt =
      typeof entry?.deletedAt === 'string' && entry.deletedAt.trim().length > 0
        ? entry.deletedAt.trim()
        : null;

    return normalizedKey && updatedAt && operation
      ? [
          [
            normalizedKey,
            {
              updatedAt,
              operation,
              deletedAt,
            },
          ] as const,
        ]
      : [];
  });

  return entries.length > 0
    ? (Object.fromEntries(entries) as SyncPullEchoState)
    : undefined;
};

export interface SyncPushRequest<T = unknown> {
  records: SyncRecordEnvelope<T>[];
}

export interface SyncPushResponse {
  acceptedCount: number;
  serverTime: SyncIsoTimestamp;
}

export interface SyncPullRequest {
  cursor: SyncCursor | null;
  limit?: number;
}

export interface SyncPullResponse<T = unknown> {
  records: SyncRecordEnvelope<T>[];
  nextCursor: SyncCursor | null;
  serverTime: SyncIsoTimestamp;
}

export type SyncDevicePlatform = 'desktop' | 'mobile';

export interface SyncDeviceRegistrationRequest {
  deviceId: string;
  platform?: SyncDevicePlatform;
  appVersion?: string | null;
}

export interface SyncDeviceRegistrationResponse {
  userId: string;
  deviceId: string;
  platform: string | null;
  appVersion: string | null;
  registeredAt: SyncIsoTimestamp;
  lastSeenAt: SyncIsoTimestamp;
}

export interface OutboxItem<T = unknown> {
  id: SyncIdempotencyKey;
  envelope: SyncRecordEnvelope<T>;
}

export interface SyncIdempotencyKeyParts {
  deviceId: string;
  domain: SyncDomain;
  recordId: SyncRecordId;
  updatedAt: SyncIsoTimestamp;
  operation: SyncRecordOperation;
}

export const buildSyncIdempotencyKey = ({
  deviceId,
  domain,
  recordId,
  updatedAt,
  operation,
}: SyncIdempotencyKeyParts): SyncIdempotencyKey =>
  `${deviceId}:${domain}:${recordId}:${updatedAt}:${operation}`;

export interface SyncStateSnapshot {
  deviceId: string;
  lastPullAt: string | null;
  lastPushAt: string | null;
  lastSuccessfulSyncAt: string | null;
  deviceRegisteredAt: string | null;
  pushCursor: SyncCursor | null;
  pullCursor: SyncCursor | null;
  pullEchoes?: SyncPullEchoState;
  pendingOutboxCount: number;
  syncEnabled: boolean;
}

export type SyncStatePatch = Partial<SyncStateSnapshot>;
