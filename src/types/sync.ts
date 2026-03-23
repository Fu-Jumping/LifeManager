export type SyncDomain =
  | 'tasks'
  | 'journals'
  | 'habits'
  | 'habitRecords'
  | 'focusLogs'
  | 'userSettings';

export type SyncRecordOperation = 'upsert' | 'delete';

export interface SyncCursor {
  updatedAfter: string | null;
  lastSeenId: string | null;
}

export interface SyncRecordEnvelope<T = unknown> {
  domain: SyncDomain;
  recordId: string;
  operation: SyncRecordOperation;
  payload: T | null;
  updatedAt: string;
  deletedAt?: string | null;
  deviceId: string;
  idempotencyKey: string;
}

export interface SyncPullResponse<T = unknown> {
  records: SyncRecordEnvelope<T>[];
  nextCursor: SyncCursor | null;
  serverTime: string;
}

export interface SyncStateSnapshot {
  deviceId: string;
  lastPullAt: string | null;
  lastPushAt: string | null;
  lastSuccessfulSyncAt: string | null;
  pendingOutboxCount: number;
  syncEnabled: boolean;
}

export type SyncStatePatch = Partial<SyncStateSnapshot>;
