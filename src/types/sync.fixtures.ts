import {
  buildSyncIdempotencyKey,
  type SyncCursor,
  type SyncPullResponse,
  type SyncPushRequest,
  type SyncRecordEnvelope,
} from './sync';

type TaskFixturePayload = {
  id: string;
  title: string;
  status: 'todo';
  updatedAt: string;
};

type JournalFixturePayload = {
  date: string;
  lifeLog: string;
  tomorrowPlan: string;
  showInLibrary: boolean;
};

type UserSettingsFixturePayload = {
  value: string;
};

type SyncContractFixturePayload =
  | TaskFixturePayload
  | JournalFixturePayload
  | UserSettingsFixturePayload;

const deviceId = 'desktop-device-1';

export const upsertTaskRecord = {
  domain: 'tasks',
  recordId: 'task-1',
  operation: 'upsert',
  payload: {
    id: 'task-1',
    title: 'Review sync contract',
    status: 'todo',
    updatedAt: '2026-03-23T10:00:00.000Z',
  },
  updatedAt: '2026-03-23T10:00:00.000Z',
  deviceId,
  idempotencyKey: buildSyncIdempotencyKey({
    deviceId,
    domain: 'tasks',
    recordId: 'task-1',
    updatedAt: '2026-03-23T10:00:00.000Z',
    operation: 'upsert',
  }),
} satisfies SyncRecordEnvelope<TaskFixturePayload>;

export const tombstoneRecord = {
  domain: 'tasks',
  recordId: 'task-1',
  operation: 'delete',
  payload: null,
  updatedAt: '2026-03-23T10:45:00.000Z',
  deletedAt: '2026-03-23T10:45:00.000Z',
  deviceId,
  idempotencyKey: buildSyncIdempotencyKey({
    deviceId,
    domain: 'tasks',
    recordId: 'task-1',
    updatedAt: '2026-03-23T10:45:00.000Z',
    operation: 'delete',
  }),
} satisfies SyncRecordEnvelope<TaskFixturePayload>;

export const journalRecord = {
  domain: 'journals',
  recordId: '2026-03-23',
  operation: 'upsert',
  payload: {
    date: '2026-03-23',
    lifeLog: '梳理同步契约边界',
    tomorrowPlan: '补完 contract test 与 fixture',
    showInLibrary: true,
  },
  updatedAt: '2026-03-23T11:00:00.000Z',
  deviceId,
  idempotencyKey: buildSyncIdempotencyKey({
    deviceId,
    domain: 'journals',
    recordId: '2026-03-23',
    updatedAt: '2026-03-23T11:00:00.000Z',
    operation: 'upsert',
  }),
} satisfies SyncRecordEnvelope<JournalFixturePayload>;

export const settingsRecord = {
  domain: 'userSettings',
  recordId: 'notifications.dailySummary.time',
  operation: 'upsert',
  payload: {
    value: '08:00',
  },
  updatedAt: '2026-03-23T11:00:00.000Z',
  deviceId,
  idempotencyKey: buildSyncIdempotencyKey({
    deviceId,
    domain: 'userSettings',
    recordId: 'notifications.dailySummary.time',
    updatedAt: '2026-03-23T11:00:00.000Z',
    operation: 'upsert',
  }),
} satisfies SyncRecordEnvelope<UserSettingsFixturePayload>;

const records = [
  upsertTaskRecord,
  tombstoneRecord,
  journalRecord,
  settingsRecord,
];

export const cursor = {
  updatedAfter: '2026-03-23T11:00:00.000Z',
  lastSeenId: 'notifications.dailySummary.time',
  lastSeenIdempotencyKey:
    'desktop-device-1:userSettings:notifications.dailySummary.time:2026-03-23T11:00:00.000Z:upsert',
} satisfies SyncCursor;

export const pushRequest = {
  records,
} satisfies SyncPushRequest<SyncContractFixturePayload>;

export const pullResponse = {
  records,
  nextCursor: cursor,
  serverTime: '2026-03-23T11:05:00.000Z',
} satisfies SyncPullResponse<SyncContractFixturePayload>;

export const syncContractFixtures = {
  upsertTaskRecord,
  tombstoneRecord,
  journalRecord,
  settingsRecord,
  cursor,
  pushRequest,
  pullResponse,
};
