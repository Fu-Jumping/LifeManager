import type {
  MemoryAuthority,
  MemoryEvidenceRef,
  MemoryItemView,
  MemoryProvenanceView,
  MemoryStatus,
  MemoryType,
  PrivacyLevel,
  ProfileAuthority,
  ProfileRevisionProposalView,
  UserProfileFieldView,
} from '@desktop-core/types/aiMemory';
import type { MobileSqlDriver } from './sqliteDriver';

export const DEFAULT_IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_PROPOSAL_COOLDOWN_DAYS = 30;
const DEFAULT_PENDING_RUN_TTL_MS = 24 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type PendingRunStatus = 'awaiting_approval' | 'resumed' | 'rejected' | 'expired';

export interface AgentPendingRunRecord {
  runId: string;
  sessionId: string;
  assistantMessageId: string;
  stateJson: string;
  expectedVersions: unknown[];
  idempotencyKey: string | null;
  status: PendingRunStatus;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryAuditLogRecord {
  id: number;
  targetTable: string;
  targetId: string;
  action: string;
  actor: string;
  beforeJson: string | null;
  afterJson: string | null;
  reason: string | null;
  createdAt: string;
}

export interface SyncPeerRecord {
  deviceId: string;
  deviceName: string;
  hostUrl: string;
  pairedAt: string;
  lastSyncedAt: string | null;
  syncCursor: string | null;
  deviceFingerprint: string | null;
}

export interface UpsertProfileFieldInput {
  fieldKey: string;
  category: string;
  label: string;
  valueText: string;
  actor: 'user' | 'ai';
  authority?: ProfileAuthority;
  confidence?: number;
  evidenceCount?: number;
  evidenceRefs?: readonly MemoryEvidenceRef[];
  privacyLevel?: PrivacyLevel;
  reason?: string;
  nowIso?: string;
}

export type UpsertProfileFieldResult =
  | { ok: true; blockedByUserLock: false; field: UserProfileFieldView }
  | { ok: false; blockedByUserLock: true; field: UserProfileFieldView };

export interface ProposeProfileRevisionInput {
  id?: string;
  fieldKey: string;
  currentValue?: string | null;
  proposedValue: string;
  rationale: string;
  evidenceRefs: readonly MemoryEvidenceRef[];
  confidence: number;
  nowIso?: string;
}

export type ProposeProfileRevisionResult =
  | { created: true; proposal: ProfileRevisionProposalView }
  | {
      created: false;
      reason: 'already_pending' | 'cooldown';
      cooldownUntil?: string | null;
      proposal: ProfileRevisionProposalView | null;
    };

export interface ResolveProfileProposalOptions {
  nowIso?: string;
  cooldownDays?: number;
  category?: string;
  label?: string;
  preserveLock?: boolean;
  editedValueText?: string;
}

export interface ResolveProfileProposalResult {
  ok: boolean;
  reason?: 'not_found' | 'already_resolved';
  proposal: ProfileRevisionProposalView | null;
  field: UserProfileFieldView | null;
}

export interface MemoryProvenanceInput {
  sourceType: string;
  sourceId: string;
  sourceDate: string;
  sourceExcerpt?: string | null;
  createdAt?: string;
}

export interface AddMemoryItemInput {
  id?: string;
  memoryType: MemoryType;
  domain: string;
  title: string;
  content: string;
  segmentedText?: string;
  tags?: readonly string[];
  validFrom?: string;
  validTo?: string | null;
  createdAt?: string;
  status?: Exclude<MemoryStatus, 'invalidated'>;
  importance?: number;
  confidence?: number;
  evidenceCount?: number;
  lastAccessedAt?: string | null;
  lastConfirmedAt?: string;
  pinned?: boolean;
  authority?: MemoryAuthority;
  privacyLevel?: PrivacyLevel;
  provenance?: readonly MemoryProvenanceInput[];
  actor?: string;
  reason?: string;
}

export interface UpdateMemoryItemPatch {
  memoryType?: MemoryType;
  domain?: string;
  title?: string;
  content?: string;
  segmentedText?: string;
  tags?: readonly string[];
  validFrom?: string;
  validTo?: string | null;
  status?: MemoryStatus;
  importance?: number;
  confidence?: number;
  evidenceCount?: number;
  lastAccessedAt?: string | null;
  lastConfirmedAt?: string;
  pinned?: boolean;
  authority?: MemoryAuthority;
  privacyLevel?: PrivacyLevel;
  actor?: string;
  reason?: string;
  nowIso?: string;
}

export interface ListMemoryItemsOptions {
  query?: string;
  domains?: readonly string[];
  memoryTypes?: readonly MemoryType[];
  includeArchived?: boolean;
  includeInvalidated?: boolean;
  includeDeleted?: boolean;
  includeExcluded?: boolean;
  onlyStandardPrivacy?: boolean;
  limit?: number;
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
}

export interface TransitionRunStatusResult {
  ok: boolean;
  transitioned: boolean;
  reason?: 'not_found' | 'status_mismatch';
  run: AgentPendingRunRecord | null;
}

export interface RecordIdempotencyInput {
  key: string;
  runId?: string;
  toolCallId?: string;
  nowIso?: string;
  ttlMs?: number;
}

export interface AiV2SyncMemoryRecord extends MemoryItemView {
  deletedAt: string | null;
}

export interface AiV2SyncSnapshot {
  exportedAt: string;
  profileFields: UserProfileFieldView[];
  profileProposals: ProfileRevisionProposalView[];
  memories: AiV2SyncMemoryRecord[];
  pendingRuns: AgentPendingRunRecord[];
  auditLogs: MemoryAuditLogRecord[];
}

export interface AiV2MergeResult {
  profileFieldsMerged: number;
  skippedLockedProfileFields: string[];
  proposalsMerged: number;
  memoriesMerged: number;
  pendingRunsMerged: number;
  auditLogsAdded: number;
}

export interface AiMemoryRepository {
  listProfileFields: () => Promise<UserProfileFieldView[]>;
  getProfileField: (fieldKey: string) => Promise<UserProfileFieldView | null>;
  upsertProfileField: (input: UpsertProfileFieldInput) => Promise<UpsertProfileFieldResult>;
  setProfileFieldLock: (
    fieldKey: string,
    locked: boolean,
    nowIso?: string,
  ) => Promise<UserProfileFieldView | null>;
  listProfileProposals: (
    status?: ProfileRevisionProposalView['status'],
  ) => Promise<ProfileRevisionProposalView[]>;
  getProfileProposal: (id: string) => Promise<ProfileRevisionProposalView | null>;
  proposeProfileRevision: (
    input: ProposeProfileRevisionInput,
  ) => Promise<ProposeProfileRevisionResult>;
  resolveProfileProposal: (
    proposalId: string,
    decision: 'accepted' | 'rejected',
    options?: ResolveProfileProposalOptions,
  ) => Promise<ResolveProfileProposalResult>;
  addMemoryItem: (input: AddMemoryItemInput) => Promise<MemoryItemView>;
  getMemoryItem: (
    id: string,
    options?: { includeDeleted?: boolean },
  ) => Promise<MemoryItemView | null>;
  listMemoryItems: (options?: ListMemoryItemsOptions) => Promise<MemoryItemView[]>;
  updateMemoryItem: (
    id: string,
    patch: UpdateMemoryItemPatch,
  ) => Promise<MemoryItemView | null>;
  invalidateMemoryItem: (
    id: string,
    options?: { supersededBy?: string | null; invalidAt?: string; reason?: string; actor?: string },
  ) => Promise<MemoryItemView | null>;
  forgetMemoryItem: (
    id: string,
    options?: { soft?: boolean; reason?: string; actor?: string; nowIso?: string },
  ) => Promise<boolean>;
  restoreMemoryItem: (id: string, nowIso?: string) => Promise<MemoryItemView | null>;
  addMemoryProvenance: (
    memoryId: string,
    input: MemoryProvenanceInput,
  ) => Promise<MemoryProvenanceView>;
  listMemoryProvenance: (memoryId: string) => Promise<MemoryProvenanceView[]>;
  appendAuditLog: (entry: Omit<MemoryAuditLogRecord, 'id'>) => Promise<MemoryAuditLogRecord>;
  listAuditLogs: (
    targetTable?: string,
    targetId?: string,
    limit?: number,
  ) => Promise<MemoryAuditLogRecord[]>;
  savePendingRun: (input: SavePendingRunInput) => Promise<AgentPendingRunRecord>;
  getPendingRun: (runId: string) => Promise<AgentPendingRunRecord | null>;
  listPendingRuns: (sessionId?: string, nowIso?: string) => Promise<AgentPendingRunRecord[]>;
  transitionPendingRunStatus: (
    runId: string,
    expectedStatus: PendingRunStatus,
    nextStatus: PendingRunStatus,
    updatedAt?: string,
  ) => Promise<TransitionRunStatusResult>;
  expireStalePendingRuns: (nowIso?: string) => Promise<number>;
  hasIdempotencyKey: (key: string, nowIso?: string) => Promise<boolean>;
  recordIdempotencyKey: (input: RecordIdempotencyInput) => Promise<void>;
  purgeExpiredIdempotencyKeys: (nowIso?: string) => Promise<number>;
  upsertSyncPeer: (peer: SyncPeerRecord) => Promise<SyncPeerRecord>;
  getSyncPeer: (deviceId: string) => Promise<SyncPeerRecord | null>;
  listSyncPeers: () => Promise<SyncPeerRecord[]>;
  updateSyncPeerCursor: (
    deviceId: string,
    cursor: string | null,
    lastSyncedAt?: string,
  ) => Promise<boolean>;
  removeSyncPeer: (deviceId: string) => Promise<boolean>;
  exportAiV2Snapshot: () => Promise<AiV2SyncSnapshot>;
  importOrMergeAiV2Snapshot: (
    snapshot: AiV2SyncSnapshot,
    options?: { nowIso?: string; tx?: MobileSqlDriver },
  ) => Promise<AiV2MergeResult>;
  clearAllAiV2Data: () => Promise<void>;
}

interface RawProfileRow {
  field_key: string;
  category: string;
  label: string;
  value_text: string;
  authority: ProfileAuthority;
  confidence: number;
  evidence_count: number;
  evidence_refs_json: string;
  privacy_level: PrivacyLevel;
  updated_by: 'user' | 'ai';
  created_at: string;
  updated_at: string;
}

interface RawProposalRow {
  id: string;
  field_key: string;
  current_value: string | null;
  proposed_value: string;
  rationale: string;
  evidence_refs_json: string;
  confidence: number;
  status: ProfileRevisionProposalView['status'];
  cooldown_until: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface RawMemoryRow {
  id: string;
  memory_type: MemoryType;
  domain: string;
  title: string;
  content: string;
  segmented_text: string;
  tags_json: string;
  valid_from: string;
  valid_to: string | null;
  created_at: string;
  invalid_at: string | null;
  superseded_by: string | null;
  status: MemoryStatus;
  importance: number;
  confidence: number;
  evidence_count: number;
  last_accessed_at: string | null;
  last_confirmed_at: string;
  pinned: number;
  authority: MemoryAuthority;
  privacy_level: PrivacyLevel;
  deleted_at: string | null;
}

interface RawProvenanceRow {
  id: number;
  memory_id: string;
  source_type: string;
  source_id: string;
  source_date: string;
  source_excerpt: string | null;
  created_at: string;
}

interface RawAuditRow {
  id: number;
  target_table: string;
  target_id: string;
  action: string;
  actor: string;
  before_json: string | null;
  after_json: string | null;
  reason: string | null;
  created_at: string;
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

interface RawSyncPeerRow {
  device_id: string;
  device_name: string;
  host_url: string;
  paired_at: string;
  last_synced_at: string | null;
  sync_cursor: string | null;
  device_fingerprint: string | null;
}

const normalizeUtcIso = (raw: string | undefined, fallback: string): string => {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  const fbMs = Date.parse(fallback);
  return Number.isFinite(fbMs) ? new Date(fbMs).toISOString() : fallback;
};

const normalizeNullableUtcIso = (raw: string | null | undefined): string | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : trimmed;
};

const normalizeEvidenceCount = (value: number | undefined): number =>
  Math.max(1, Math.floor(Number.isFinite(value) ? (value as number) : 1));

const safeParseJson = <T,>(raw: string, fallback: T): T => {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const clamp = (val: number, min: number, max: number): number =>
  Number.isFinite(val) ? Math.min(max, Math.max(min, val)) : min;

const mapProfileRow = (row: RawProfileRow): UserProfileFieldView => ({
  fieldKey: row.field_key,
  category: row.category,
  label: row.label,
  valueText: row.value_text,
  authority: row.authority,
  confidence: Number(row.confidence),
  evidenceCount: Number(row.evidence_count),
  evidenceRefs: safeParseJson<MemoryEvidenceRef[]>(row.evidence_refs_json, []),
  privacyLevel: row.privacy_level,
  updatedBy: row.updated_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const mapProposalRow = (row: RawProposalRow): ProfileRevisionProposalView => ({
  id: row.id,
  fieldKey: row.field_key,
  currentValue: row.current_value,
  proposedValue: row.proposed_value,
  rationale: row.rationale,
  evidenceRefs: safeParseJson<MemoryEvidenceRef[]>(row.evidence_refs_json, []),
  confidence: Number(row.confidence),
  status: row.status,
  cooldownUntil: row.cooldown_until,
  createdAt: row.created_at,
  resolvedAt: row.resolved_at,
});

const mapProvenanceRow = (row: RawProvenanceRow): MemoryProvenanceView => ({
  id: Number(row.id),
  memoryId: row.memory_id,
  sourceType: row.source_type,
  sourceId: row.source_id,
  sourceDate: row.source_date,
  sourceExcerpt: row.source_excerpt,
  createdAt: row.created_at,
});

const mapMemoryRow = (
  row: RawMemoryRow,
  provenance: MemoryProvenanceView[],
): MemoryItemView => ({
  id: row.id,
  memoryType: row.memory_type,
  domain: row.domain,
  title: row.title,
  content: row.content,
  segmentedText: row.segmented_text,
  tags: safeParseJson<string[]>(row.tags_json, []),
  validFrom: row.valid_from,
  validTo: row.valid_to,
  createdAt: row.created_at,
  invalidAt: row.invalid_at,
  supersededBy: row.superseded_by,
  status: row.status,
  importance: Number(row.importance),
  confidence: Number(row.confidence),
  evidenceCount: Number(row.evidence_count),
  lastAccessedAt: row.last_accessed_at,
  lastConfirmedAt: row.last_confirmed_at,
  pinned: Number(row.pinned) === 1,
  authority: row.authority,
  privacyLevel: row.privacy_level,
  provenance,
});

const mapAuditRow = (row: RawAuditRow): MemoryAuditLogRecord => ({
  id: Number(row.id),
  targetTable: row.target_table,
  targetId: row.target_id,
  action: row.action,
  actor: row.actor,
  beforeJson: row.before_json,
  afterJson: row.after_json,
  reason: row.reason,
  createdAt: row.created_at,
});

const mapPendingRunRow = (row: RawPendingRunRow): AgentPendingRunRecord => ({
  runId: row.run_id,
  sessionId: row.session_id,
  assistantMessageId: row.assistant_message_id,
  stateJson: row.state_json,
  expectedVersions: safeParseJson<unknown[]>(row.expected_versions_json, []),
  idempotencyKey: row.idempotency_key,
  status: row.status,
  expiresAt: row.expires_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const mapSyncPeerRow = (row: RawSyncPeerRow): SyncPeerRecord => ({
  deviceId: row.device_id,
  deviceName: row.device_name,
  hostUrl: row.host_url,
  pairedAt: row.paired_at,
  lastSyncedAt: row.last_synced_at,
  syncCursor: row.sync_cursor,
  deviceFingerprint: row.device_fingerprint,
});

const parseTimestampMs = (iso: string | null | undefined): number => {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
};

const memoryLifecycleRank = (
  deletedAt: string | null | undefined,
  invalidAt: string | null | undefined,
  status: string | null | undefined,
): number => {
  if (typeof deletedAt === 'string' && deletedAt.trim().length > 0) return 2;
  if (
    status === 'invalidated' ||
    (typeof invalidAt === 'string' && invalidAt.trim().length > 0)
  ) {
    return 1;
  }
  return 0;
};

const defaultIdGenerator = (() => {
  let counter = 0;
  return (prefix: string): string => {
    counter += 1;
    return `${prefix}-${counter}-${Math.random().toString(36).slice(2, 8)}`;
  };
})();

export function createAiMemoryRepository(
  driver: MobileSqlDriver,
  options?: { now?: () => string },
): AiMemoryRepository {
  const getNowIso = options?.now ?? (() => new Date().toISOString());

  const appendAuditInternal = async (
    entry: Omit<MemoryAuditLogRecord, 'id'>,
    db: MobileSqlDriver = driver,
  ): Promise<MemoryAuditLogRecord> => {
    const createdAt = normalizeUtcIso(entry.createdAt, getNowIso());
    const res = await db.runAsync(
      `INSERT INTO "memory_audit_log" (target_table, target_id, action, actor, before_json, after_json, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.targetTable,
        entry.targetId,
        entry.action,
        entry.actor,
        entry.beforeJson,
        entry.afterJson,
        entry.reason,
        createdAt,
      ],
    );
    return {
      id: res.lastInsertRowId,
      ...entry,
      createdAt,
    };
  };

  const listMemoryProvenance = async (
    memoryId: string,
    db: MobileSqlDriver = driver,
  ): Promise<MemoryProvenanceView[]> => {
    const rows = await db.getAllAsync<RawProvenanceRow>(
      'SELECT * FROM "memory_provenance" WHERE memory_id = ? ORDER BY id ASC',
      [memoryId],
    );
    return rows.map(mapProvenanceRow);
  };

  const getProfileField = async (
    fieldKey: string,
    db: MobileSqlDriver = driver,
  ): Promise<UserProfileFieldView | null> => {
    const row = await db.getFirstAsync<RawProfileRow>(
      'SELECT * FROM "user_profile_fields" WHERE field_key = ? LIMIT 1',
      [fieldKey],
    );
    return row ? mapProfileRow(row) : null;
  };

  const getProfileProposal = async (
    id: string,
    db: MobileSqlDriver = driver,
  ): Promise<ProfileRevisionProposalView | null> => {
    const row = await db.getFirstAsync<RawProposalRow>(
      'SELECT * FROM "profile_revision_proposals" WHERE id = ? LIMIT 1',
      [id],
    );
    return row ? mapProposalRow(row) : null;
  };

  const getMemoryItem = async (
    id: string,
    getOptions?: { includeDeleted?: boolean },
    db: MobileSqlDriver = driver,
  ): Promise<MemoryItemView | null> => {
    const sql = getOptions?.includeDeleted
      ? 'SELECT * FROM "memory_items" WHERE id = ? LIMIT 1'
      : 'SELECT * FROM "memory_items" WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = await db.getFirstAsync<RawMemoryRow>(sql, [id]);
    if (!row) return null;
    const prov = await listMemoryProvenance(row.id, db);
    return mapMemoryRow(row, prov);
  };

  const upsertProfileFieldInternal = async (
    input: UpsertProfileFieldInput,
    db: MobileSqlDriver = driver,
  ): Promise<UpsertProfileFieldResult> => {
    const nowIso = normalizeUtcIso(input.nowIso, getNowIso());
    const existing = await getProfileField(input.fieldKey, db);

    if (
      existing &&
      input.actor === 'ai' &&
      (existing.authority === 'user_locked' || existing.authority === 'user_edited')
    ) {
      return { ok: false, blockedByUserLock: true, field: existing };
    }

    const authority: ProfileAuthority =
      input.authority ?? (input.actor === 'user' ? 'user_edited' : 'ai_inferred');
    const confidence = clamp(input.confidence ?? (input.actor === 'user' ? 1 : 0.7), 0, 1);
    const evidenceCount = normalizeEvidenceCount(
      input.evidenceCount ?? (input.evidenceRefs?.length || 1),
    );
    const evidenceRefsJson = JSON.stringify(input.evidenceRefs ?? existing?.evidenceRefs ?? []);
    const privacyLevel: PrivacyLevel = input.privacyLevel ?? existing?.privacyLevel ?? 'standard';
    const createdAt = existing?.createdAt ?? nowIso;

    await db.runAsync(
      `INSERT INTO "user_profile_fields" (
        field_key, category, label, value_text, authority, confidence,
        evidence_count, evidence_refs_json, privacy_level, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(field_key) DO UPDATE SET
        category = excluded.category,
        label = excluded.label,
        value_text = excluded.value_text,
        authority = excluded.authority,
        confidence = excluded.confidence,
        evidence_count = excluded.evidence_count,
        evidence_refs_json = excluded.evidence_refs_json,
        privacy_level = excluded.privacy_level,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at`,
      [
        input.fieldKey,
        input.category,
        input.label,
        input.valueText,
        authority,
        confidence,
        evidenceCount,
        evidenceRefsJson,
        privacyLevel,
        input.actor,
        createdAt,
        nowIso,
      ],
    );

    const saved = (await getProfileField(input.fieldKey, db))!;
    await appendAuditInternal(
      {
        targetTable: 'user_profile_fields',
        targetId: input.fieldKey,
        action: existing ? 'update' : 'insert',
        actor: input.actor,
        beforeJson: existing ? JSON.stringify(existing) : null,
        afterJson: JSON.stringify(saved),
        reason: input.reason ?? null,
        createdAt: nowIso,
      },
      db,
    );

    return { ok: true, blockedByUserLock: false, field: saved };
  };

  const getPendingRun = async (
    runId: string,
    db: MobileSqlDriver = driver,
  ): Promise<AgentPendingRunRecord | null> => {
    const row = await db.getFirstAsync<RawPendingRunRow>(
      'SELECT * FROM "agent_pending_runs" WHERE run_id = ? LIMIT 1',
      [runId],
    );
    return row ? mapPendingRunRow(row) : null;
  };

  return {
    async listProfileFields() {
      const rows = await driver.getAllAsync<RawProfileRow>(
        'SELECT * FROM "user_profile_fields" ORDER BY category ASC, field_key ASC',
      );
      return rows.map(mapProfileRow);
    },

    getProfileField: (fieldKey) => getProfileField(fieldKey, driver),

    upsertProfileField(input) {
      return driver.withTransactionAsync((tx) => upsertProfileFieldInternal(input, tx));
    },

    async setProfileFieldLock(fieldKey, locked, nowIso) {
      return driver.withTransactionAsync(async (tx) => {
        const existing = await getProfileField(fieldKey, tx);
        if (!existing) return null;
        const ts = normalizeUtcIso(nowIso, getNowIso());
        const nextAuthority: ProfileAuthority = locked ? 'user_locked' : 'user_edited';
        await tx.runAsync(
          'UPDATE "user_profile_fields" SET authority = ?, updated_by = ?, updated_at = ? WHERE field_key = ?',
          [nextAuthority, 'user', ts, fieldKey],
        );
        const updated = await getProfileField(fieldKey, tx);
        await appendAuditInternal(
          {
            targetTable: 'user_profile_fields',
            targetId: fieldKey,
            action: locked ? 'lock' : 'unlock',
            actor: 'user',
            beforeJson: JSON.stringify(existing),
            afterJson: updated ? JSON.stringify(updated) : null,
            reason: null,
            createdAt: ts,
          },
          tx,
        );
        return updated;
      });
    },

    async listProfileProposals(status) {
      const rows = status
        ? await driver.getAllAsync<RawProposalRow>(
            'SELECT * FROM "profile_revision_proposals" WHERE status = ? ORDER BY created_at DESC',
            [status],
          )
        : await driver.getAllAsync<RawProposalRow>(
            'SELECT * FROM "profile_revision_proposals" ORDER BY created_at DESC',
          );
      return rows.map(mapProposalRow);
    },

    getProfileProposal: (id) => getProfileProposal(id, driver),

    async proposeProfileRevision(input) {
      return driver.withTransactionAsync(async (tx) => {
        const nowIso = normalizeUtcIso(input.nowIso, getNowIso());
        const pendingRow = await tx.getFirstAsync<RawProposalRow>(
          `SELECT * FROM "profile_revision_proposals" WHERE field_key = ? AND status = 'pending' LIMIT 1`,
          [input.fieldKey],
        );
        if (pendingRow) {
          return {
            created: false,
            reason: 'already_pending',
            proposal: mapProposalRow(pendingRow),
          };
        }

        const rejectedRow = await tx.getFirstAsync<RawProposalRow>(
          `SELECT * FROM "profile_revision_proposals" WHERE field_key = ? AND status = 'rejected' AND cooldown_until IS NOT NULL AND cooldown_until > ? ORDER BY cooldown_until DESC LIMIT 1`,
          [input.fieldKey, nowIso],
        );
        if (rejectedRow) {
          return {
            created: false,
            reason: 'cooldown',
            cooldownUntil: rejectedRow.cooldown_until,
            proposal: mapProposalRow(rejectedRow),
          };
        }

        const id = input.id?.trim() || defaultIdGenerator('prop');
        const currentValue =
          input.currentValue ?? (await getProfileField(input.fieldKey, tx))?.valueText ?? null;
        await tx.runAsync(
          `INSERT INTO "profile_revision_proposals" (
            id, field_key, current_value, proposed_value, rationale,
            evidence_refs_json, confidence, status, cooldown_until, created_at, resolved_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`,
          [
            id,
            input.fieldKey,
            currentValue,
            input.proposedValue,
            input.rationale,
            JSON.stringify(input.evidenceRefs),
            clamp(input.confidence, 0, 1),
            nowIso,
          ],
        );
        const created = (await getProfileProposal(id, tx))!;
        return { created: true, proposal: created };
      });
    },

    async resolveProfileProposal(proposalId, decision, resolveOpts) {
      return driver.withTransactionAsync(async (tx) => {
        const existing = await getProfileProposal(proposalId, tx);
        if (!existing) {
          return { ok: false, reason: 'not_found', proposal: null, field: null };
        }
        if (existing.status !== 'pending') {
          return { ok: false, reason: 'already_resolved', proposal: existing, field: null };
        }

        const nowIso = normalizeUtcIso(resolveOpts?.nowIso, getNowIso());
        const cooldownDays = resolveOpts?.cooldownDays ?? DEFAULT_PROPOSAL_COOLDOWN_DAYS;
        const cooldownUntil =
          decision === 'rejected'
            ? new Date(Date.parse(nowIso) + cooldownDays * MS_PER_DAY).toISOString()
            : null;

        await tx.runAsync(
          `UPDATE "profile_revision_proposals" SET status = ?, cooldown_until = ?, resolved_at = ? WHERE id = ?`,
          [decision, cooldownUntil, nowIso, proposalId],
        );
        const updatedProposal = (await getProfileProposal(proposalId, tx))!;

        let field: UserProfileFieldView | null = null;
        if (decision === 'accepted') {
          const currentField = await getProfileField(existing.fieldKey, tx);
          const nextValue = resolveOpts?.editedValueText?.trim() || existing.proposedValue;
          const upsertRes = await upsertProfileFieldInternal(
            {
              fieldKey: existing.fieldKey,
              category: resolveOpts?.category ?? currentField?.category ?? '偏好与习惯',
              label: resolveOpts?.label ?? currentField?.label ?? existing.fieldKey,
              valueText: nextValue,
              actor: 'user',
              authority: (resolveOpts?.preserveLock ?? currentField?.authority === 'user_locked')
                ? 'user_locked'
                : 'user_edited',
              confidence: 1,
              evidenceCount: normalizeEvidenceCount(existing.evidenceRefs.length),
              evidenceRefs: existing.evidenceRefs,
              reason: `Accepted proposal ${proposalId}`,
              nowIso,
            },
            tx,
          );
          field = upsertRes.field;
        }

        return { ok: true, proposal: updatedProposal, field };
      });
    },

    async addMemoryItem(input) {
      return driver.withTransactionAsync(async (tx) => {
        const createdAt = normalizeUtcIso(input.createdAt, getNowIso());
        const id = input.id?.trim() || defaultIdGenerator('mem');
        const segmentedText = input.segmentedText ?? `${input.title} ${input.content}`;
        const tagsJson = JSON.stringify(input.tags ?? []);
        const validFrom = input.validFrom ?? createdAt.slice(0, 10);
        const status = input.status ?? 'active';
        const importance = clamp(Math.round(input.importance ?? 5), 1, 10);
        const confidence = clamp(input.confidence ?? 0.7, 0, 1);
        const evidenceCount = normalizeEvidenceCount(
          input.evidenceCount ?? (input.provenance?.length || 1),
        );
        const lastConfirmedAt = normalizeUtcIso(input.lastConfirmedAt, createdAt);
        const pinned = input.pinned ? 1 : 0;
        const authority: MemoryAuthority = input.authority ?? 'ai_inferred';
        const privacyLevel: PrivacyLevel = input.privacyLevel ?? 'standard';

        await tx.runAsync(
          `INSERT INTO "memory_items" (
            id, memory_type, domain, title, content, segmented_text, tags_json,
            valid_from, valid_to, created_at, invalid_at, superseded_by, status,
            importance, confidence, evidence_count, last_accessed_at, last_confirmed_at,
            pinned, authority, privacy_level, deleted_at, embedding_blob
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
          [
            id,
            input.memoryType,
            input.domain,
            input.title,
            input.content,
            segmentedText,
            tagsJson,
            validFrom,
            input.validTo ?? null,
            createdAt,
            status,
            importance,
            confidence,
            evidenceCount,
            normalizeNullableUtcIso(input.lastAccessedAt),
            lastConfirmedAt,
            pinned,
            authority,
            privacyLevel,
          ],
        );

        for (const prov of input.provenance ?? []) {
          await tx.runAsync(
            `INSERT INTO "memory_provenance" (memory_id, source_type, source_id, source_date, source_excerpt, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
            [
              id,
              prov.sourceType,
              prov.sourceId,
              prov.sourceDate,
              prov.sourceExcerpt ?? null,
              normalizeUtcIso(prov.createdAt, createdAt),
            ],
          );
        }

        const saved = (await getMemoryItem(id, { includeDeleted: true }, tx))!;
        await appendAuditInternal(
          {
            targetTable: 'memory_items',
            targetId: id,
            action: 'insert',
            actor: input.actor ?? 'ai',
            beforeJson: null,
            afterJson: JSON.stringify(saved),
            reason: input.reason ?? null,
            createdAt,
          },
          tx,
        );
        return saved;
      });
    },

    getMemoryItem: (id, getOptions) => getMemoryItem(id, getOptions, driver),

    async listMemoryItems(listOptions) {
      const rows = await driver.getAllAsync<RawMemoryRow>(
        'SELECT * FROM "memory_items" ORDER BY pinned DESC, importance DESC, last_confirmed_at DESC',
      );
      const q = listOptions?.query?.trim().toLowerCase() ?? '';
      const domains = listOptions?.domains ? new Set(listOptions.domains) : null;
      const types = listOptions?.memoryTypes ? new Set(listOptions.memoryTypes) : null;

      const filtered = rows.filter((row) => {
        if (!listOptions?.includeDeleted && row.deleted_at !== null) return false;
        if (!listOptions?.includeArchived && row.status === 'archived') return false;
        if (!listOptions?.includeInvalidated && row.status === 'invalidated') return false;
        if (!listOptions?.includeExcluded && row.privacy_level === 'excluded_from_ai') return false;
        if (listOptions?.onlyStandardPrivacy === true && row.privacy_level !== 'standard') return false;
        if (domains && !domains.has(row.domain)) return false;
        if (types && !types.has(row.memory_type)) return false;
        if (q) {
          const hay = `${row.title} ${row.content} ${row.segmented_text} ${row.tags_json}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const limited =
        listOptions?.limit && listOptions.limit > 0
          ? filtered.slice(0, listOptions.limit)
          : filtered;

      const result: MemoryItemView[] = [];
      for (const row of limited) {
        const prov = await listMemoryProvenance(row.id);
        result.push(mapMemoryRow(row, prov));
      }
      return result;
    },

    async updateMemoryItem(id, patch) {
      return driver.withTransactionAsync(async (tx) => {
        const existingRow = await tx.getFirstAsync<RawMemoryRow>(
          'SELECT * FROM "memory_items" WHERE id = ? LIMIT 1',
          [id],
        );
        if (!existingRow) return null;
        const beforeProv = await listMemoryProvenance(id, tx);
        const before = mapMemoryRow(existingRow, beforeProv);
        const nowIso = normalizeUtcIso(patch.nowIso, getNowIso());

        const title = patch.title ?? existingRow.title;
        const content = patch.content ?? existingRow.content;
        const segmentedText = patch.segmentedText ?? (patch.title || patch.content ? `${title} ${content}` : existingRow.segmented_text);
        const tagsJson = patch.tags ? JSON.stringify(patch.tags) : existingRow.tags_json;
        const nextStatus = patch.status ?? existingRow.status;
        const nextInvalidAt =
          nextStatus === 'invalidated'
            ? (existingRow.invalid_at ?? nowIso)
            : nextStatus === 'active'
              ? null
              : existingRow.invalid_at;
        const nextSupersededBy = nextStatus === 'active' ? null : existingRow.superseded_by;
        const nextLastAccessedAt =
          patch.lastAccessedAt !== undefined
            ? normalizeNullableUtcIso(patch.lastAccessedAt)
            : existingRow.last_accessed_at;

        await tx.runAsync(
          `UPDATE "memory_items" SET
            memory_type = ?, domain = ?, title = ?, content = ?, segmented_text = ?, tags_json = ?,
            valid_from = ?, valid_to = ?, invalid_at = ?, superseded_by = ?, status = ?, importance = ?, confidence = ?,
            evidence_count = ?, last_accessed_at = ?, last_confirmed_at = ?, pinned = ?,
            authority = ?, privacy_level = ?
          WHERE id = ?`,
          [
            patch.memoryType ?? existingRow.memory_type,
            patch.domain ?? existingRow.domain,
            title,
            content,
            segmentedText,
            tagsJson,
            patch.validFrom ?? existingRow.valid_from,
            patch.validTo !== undefined ? patch.validTo : existingRow.valid_to,
            nextInvalidAt,
            nextSupersededBy,
            nextStatus,
            clamp(Math.round(patch.importance ?? existingRow.importance), 1, 10),
            clamp(patch.confidence ?? existingRow.confidence, 0, 1),
            normalizeEvidenceCount(patch.evidenceCount ?? existingRow.evidence_count),
            nextLastAccessedAt,
            normalizeUtcIso(patch.lastConfirmedAt, nowIso),
            patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existingRow.pinned,
            patch.authority ?? existingRow.authority,
            patch.privacyLevel ?? existingRow.privacy_level,
            id,
          ],
        );

        const updated = await getMemoryItem(id, { includeDeleted: true }, tx);
        await appendAuditInternal(
          {
            targetTable: 'memory_items',
            targetId: id,
            action: 'update',
            actor: patch.actor ?? 'user',
            beforeJson: JSON.stringify(before),
            afterJson: updated ? JSON.stringify(updated) : null,
            reason: patch.reason ?? null,
            createdAt: nowIso,
          },
          tx,
        );
        return updated;
      });
    },

    async invalidateMemoryItem(id, invOptions) {
      return driver.withTransactionAsync(async (tx) => {
        const before = await getMemoryItem(id, { includeDeleted: true }, tx);
        if (!before) return null;
        const invalidAt = normalizeUtcIso(invOptions?.invalidAt, getNowIso());
        await tx.runAsync(
          `UPDATE "memory_items" SET status = 'invalidated', invalid_at = ?, superseded_by = ? WHERE id = ?`,
          [invalidAt, invOptions?.supersededBy ?? null, id],
        );
        const after = await getMemoryItem(id, { includeDeleted: true }, tx);
        await appendAuditInternal(
          {
            targetTable: 'memory_items',
            targetId: id,
            action: 'invalidate',
            actor: invOptions?.actor ?? 'ai',
            beforeJson: JSON.stringify(before),
            afterJson: after ? JSON.stringify(after) : null,
            reason: invOptions?.reason ?? null,
            createdAt: invalidAt,
          },
          tx,
        );
        return after;
      });
    },

    async forgetMemoryItem(id, forgetOptions) {
      return driver.withTransactionAsync(async (tx) => {
        const before = await getMemoryItem(id, { includeDeleted: true }, tx);
        if (!before) return false;
        const nowIso = normalizeUtcIso(forgetOptions?.nowIso, getNowIso());
        if (forgetOptions?.soft) {
          await tx.runAsync(
            'UPDATE "memory_items" SET deleted_at = ?, status = ? WHERE id = ?',
            [nowIso, 'archived', id],
          );
        } else {
          await tx.runAsync(
            'UPDATE "memory_items" SET superseded_by = NULL WHERE superseded_by = ?',
            [id],
          );
          await tx.runAsync('DELETE FROM "memory_provenance" WHERE memory_id = ?', [id]);
          await tx.runAsync('DELETE FROM "memory_items" WHERE id = ?', [id]);
        }
        await appendAuditInternal(
          {
            targetTable: 'memory_items',
            targetId: id,
            action: forgetOptions?.soft ? 'soft_forget' : 'hard_forget',
            actor: forgetOptions?.actor ?? 'user',
            beforeJson: JSON.stringify(before),
            afterJson: null,
            reason: forgetOptions?.reason ?? null,
            createdAt: nowIso,
          },
          tx,
        );
        return true;
      });
    },

    async restoreMemoryItem(id, nowIso) {
      return driver.withTransactionAsync(async (tx) => {
        const before = await getMemoryItem(id, { includeDeleted: true }, tx);
        if (!before) return null;
        const ts = normalizeUtcIso(nowIso, getNowIso());
        await tx.runAsync(
          `UPDATE "memory_items" SET deleted_at = NULL, status = 'active', invalid_at = NULL, superseded_by = NULL, last_confirmed_at = ? WHERE id = ?`,
          [ts, id],
        );
        const after = await getMemoryItem(id, { includeDeleted: true }, tx);
        await appendAuditInternal(
          {
            targetTable: 'memory_items',
            targetId: id,
            action: 'restore',
            actor: 'user',
            beforeJson: JSON.stringify(before),
            afterJson: after ? JSON.stringify(after) : null,
            reason: null,
            createdAt: ts,
          },
          tx,
        );
        return after;
      });
    },

    async addMemoryProvenance(memoryId, input) {
      const createdAt = normalizeUtcIso(input.createdAt, getNowIso());
      const res = await driver.runAsync(
        `INSERT INTO "memory_provenance" (memory_id, source_type, source_id, source_date, source_excerpt, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          memoryId,
          input.sourceType,
          input.sourceId,
          input.sourceDate,
          input.sourceExcerpt ?? null,
          createdAt,
        ],
      );
      return {
        id: res.lastInsertRowId,
        memoryId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        sourceDate: input.sourceDate,
        sourceExcerpt: input.sourceExcerpt ?? null,
        createdAt,
      };
    },

    listMemoryProvenance: (memoryId) => listMemoryProvenance(memoryId, driver),

    appendAuditLog: (entry) => appendAuditInternal(entry, driver),

    async listAuditLogs(targetTable, targetId, limit = 100) {
      let rows: RawAuditRow[];
      if (targetTable && targetId) {
        rows = await driver.getAllAsync<RawAuditRow>(
          'SELECT * FROM "memory_audit_log" WHERE target_table = ? AND target_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
          [targetTable, targetId, limit],
        );
      } else if (targetTable) {
        rows = await driver.getAllAsync<RawAuditRow>(
          'SELECT * FROM "memory_audit_log" WHERE target_table = ? ORDER BY created_at DESC, id DESC LIMIT ?',
          [targetTable, limit],
        );
      } else if (targetId) {
        rows = await driver.getAllAsync<RawAuditRow>(
          'SELECT * FROM "memory_audit_log" WHERE target_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
          [targetId, limit],
        );
      } else {
        rows = await driver.getAllAsync<RawAuditRow>(
          'SELECT * FROM "memory_audit_log" ORDER BY created_at DESC, id DESC LIMIT ?',
          [limit],
        );
      }
      return rows.map(mapAuditRow);
    },

    async savePendingRun(input) {
      const nowIso = getNowIso();
      const createdAt = normalizeUtcIso(input.createdAt, nowIso);
      const updatedAt = normalizeUtcIso(input.updatedAt, createdAt);
      const expiresAt = normalizeUtcIso(
        input.expiresAt,
        new Date(Date.parse(createdAt) + DEFAULT_PENDING_RUN_TTL_MS).toISOString(),
      );
      const stateJson =
        typeof input.stateJson === 'string'
          ? input.stateJson
          : JSON.stringify(input.stateJson);
      const expectedVersionsJson = JSON.stringify(input.expectedVersions ?? []);
      const status: PendingRunStatus = input.status ?? 'awaiting_approval';

      await driver.runAsync(
        `INSERT OR REPLACE INTO "agent_pending_runs" (
          run_id, session_id, assistant_message_id, state_json,
          expected_versions_json, idempotency_key, status, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.runId,
          input.sessionId,
          input.assistantMessageId,
          stateJson,
          expectedVersionsJson,
          input.idempotencyKey ?? null,
          status,
          expiresAt,
          createdAt,
          updatedAt,
        ],
      );
      return (await getPendingRun(input.runId))!;
    },

    getPendingRun: (runId) => getPendingRun(runId, driver),

    async listPendingRuns(sessionId, nowIso) {
      const rows = sessionId
        ? await driver.getAllAsync<RawPendingRunRow>(
            `SELECT * FROM "agent_pending_runs" WHERE status = 'awaiting_approval' AND session_id = ? ORDER BY created_at DESC`,
            [sessionId],
          )
        : await driver.getAllAsync<RawPendingRunRow>(
            `SELECT * FROM "agent_pending_runs" WHERE status = 'awaiting_approval' ORDER BY created_at DESC`,
          );
      const cutoff = nowIso ? normalizeUtcIso(nowIso, getNowIso()) : null;
      return rows
        .map(mapPendingRunRow)
        .filter((run) => !cutoff || run.expiresAt > cutoff);
    },

    async transitionPendingRunStatus(runId, expectedStatus, nextStatus, updatedAt) {
      return driver.withTransactionAsync(async (tx) => {
        const ts = normalizeUtcIso(updatedAt, getNowIso());
        const res = await tx.runAsync(
          'UPDATE "agent_pending_runs" SET status = ?, updated_at = ? WHERE run_id = ? AND status = ?',
          [nextStatus, ts, runId, expectedStatus],
        );
        const current = await getPendingRun(runId, tx);
        if (!current) {
          return { ok: false, transitioned: false, reason: 'not_found', run: null };
        }
        if (res.changes !== 1) {
          return { ok: false, transitioned: false, reason: 'status_mismatch', run: current };
        }
        return { ok: true, transitioned: true, run: current };
      });
    },

    async expireStalePendingRuns(nowIso) {
      const ts = normalizeUtcIso(nowIso, getNowIso());
      const res = await driver.runAsync(
        `UPDATE "agent_pending_runs" SET status = 'expired', updated_at = ? WHERE status = 'awaiting_approval' AND expires_at <= ?`,
        [ts, ts],
      );
      return res.changes;
    },

    async hasIdempotencyKey(rawKey, nowIso) {
      const key = rawKey.trim();
      if (!key) return false;
      const ts = normalizeUtcIso(nowIso, getNowIso());
      const row = await driver.getFirstAsync<{ found: number }>(
        'SELECT 1 AS found FROM "agent_committed_idempotency" WHERE idempotency_key = ? AND expires_at > ? LIMIT 1',
        [key, ts],
      );
      return row !== null;
    },

    async recordIdempotencyKey(input) {
      const key = input.key.trim();
      if (!key) return;
      const committedAt = normalizeUtcIso(input.nowIso, getNowIso());
      const ttl =
        input.ttlMs && Number.isFinite(input.ttlMs) && input.ttlMs > 0
          ? input.ttlMs
          : DEFAULT_IDEMPOTENCY_TTL_MS;
      const expiresAt = new Date(Date.parse(committedAt) + ttl).toISOString();
      await driver.runAsync(
        `INSERT INTO "agent_committed_idempotency" (
          idempotency_key, run_id, tool_call_id, committed_at, expires_at
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(idempotency_key) DO UPDATE SET
          run_id = excluded.run_id,
          tool_call_id = excluded.tool_call_id,
          committed_at = excluded.committed_at,
          expires_at = excluded.expires_at`,
        [
          key,
          input.runId?.trim() || null,
          input.toolCallId?.trim() || null,
          committedAt,
          expiresAt,
        ],
      );
    },

    async purgeExpiredIdempotencyKeys(nowIso) {
      const ts = normalizeUtcIso(nowIso, getNowIso());
      const res = await driver.runAsync(
        'DELETE FROM "agent_committed_idempotency" WHERE expires_at <= ?',
        [ts],
      );
      return res.changes;
    },

    async upsertSyncPeer(peer) {
      const nowFallback = getNowIso();
      const normalizedPeer: SyncPeerRecord = {
        ...peer,
        pairedAt: normalizeUtcIso(peer.pairedAt, nowFallback),
        lastSyncedAt:
          peer.lastSyncedAt && peer.lastSyncedAt.trim().length > 0
            ? normalizeUtcIso(peer.lastSyncedAt, nowFallback)
            : null,
      };
      await driver.runAsync(
        `INSERT INTO "sync_peers" (
          device_id, device_name, host_url, paired_at, last_synced_at, sync_cursor, device_fingerprint
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          device_name = excluded.device_name,
          host_url = excluded.host_url,
          paired_at = excluded.paired_at,
          last_synced_at = excluded.last_synced_at,
          sync_cursor = excluded.sync_cursor,
          device_fingerprint = excluded.device_fingerprint`,
        [
          normalizedPeer.deviceId,
          normalizedPeer.deviceName,
          normalizedPeer.hostUrl,
          normalizedPeer.pairedAt,
          normalizedPeer.lastSyncedAt,
          normalizedPeer.syncCursor,
          normalizedPeer.deviceFingerprint,
        ],
      );
      return { ...normalizedPeer };
    },

    async getSyncPeer(deviceId) {
      const row = await driver.getFirstAsync<RawSyncPeerRow>(
        'SELECT * FROM "sync_peers" WHERE device_id = ? LIMIT 1',
        [deviceId],
      );
      return row ? mapSyncPeerRow(row) : null;
    },

    async listSyncPeers() {
      const rows = await driver.getAllAsync<RawSyncPeerRow>(
        'SELECT * FROM "sync_peers" ORDER BY paired_at DESC',
      );
      return rows.map(mapSyncPeerRow);
    },

    async updateSyncPeerCursor(deviceId, cursor, lastSyncedAt) {
      const ts = lastSyncedAt ? normalizeUtcIso(lastSyncedAt, getNowIso()) : null;
      const res = ts
        ? await driver.runAsync(
            'UPDATE "sync_peers" SET sync_cursor = ?, last_synced_at = ? WHERE device_id = ?',
            [cursor, ts, deviceId],
          )
        : await driver.runAsync(
            'UPDATE "sync_peers" SET sync_cursor = ? WHERE device_id = ?',
            [cursor, deviceId],
          );
      return res.changes > 0;
    },

    async removeSyncPeer(deviceId) {
      const res = await driver.runAsync('DELETE FROM "sync_peers" WHERE device_id = ?', [
        deviceId,
      ]);
      return res.changes > 0;
    },

    async exportAiV2Snapshot(): Promise<AiV2SyncSnapshot> {
      return driver.withTransactionAsync(async (tx) => {
        const profileRows = await tx.getAllAsync<RawProfileRow>(
          'SELECT * FROM "user_profile_fields" ORDER BY field_key ASC',
        );
        const proposalRows = await tx.getAllAsync<RawProposalRow>(
          'SELECT * FROM "profile_revision_proposals" ORDER BY created_at ASC',
        );
        const memoryRows = await tx.getAllAsync<RawMemoryRow>(
          'SELECT * FROM "memory_items" ORDER BY created_at ASC',
        );
        const memories: AiV2SyncMemoryRecord[] = [];
        for (const row of memoryRows) {
          const prov = await listMemoryProvenance(row.id, tx);
          memories.push({
            ...mapMemoryRow(row, prov),
            deletedAt: row.deleted_at,
          });
        }
        const pendingRows = await tx.getAllAsync<RawPendingRunRow>(
          'SELECT * FROM "agent_pending_runs" ORDER BY created_at ASC',
        );
        const auditRows = await tx.getAllAsync<RawAuditRow>(
          'SELECT * FROM "memory_audit_log" ORDER BY id ASC',
        );

        return {
          exportedAt: getNowIso(),
          profileFields: profileRows.map(mapProfileRow),
          profileProposals: proposalRows.map(mapProposalRow),
          memories,
          pendingRuns: pendingRows.map(mapPendingRunRow),
          auditLogs: auditRows.map(mapAuditRow),
        };
      });
    },

    async importOrMergeAiV2Snapshot(snapshot, mergeOptions) {
      const nowIso = normalizeUtcIso(mergeOptions?.nowIso, getNowIso());
      const execute = async (tx: MobileSqlDriver): Promise<AiV2MergeResult> => {
        let profileFieldsMerged = 0;
        const skippedLockedProfileFields: string[] = [];
        let proposalsMerged = 0;
        let memoriesMerged = 0;
        let pendingRunsMerged = 0;
        let auditLogsAdded = 0;

        for (const incoming of snapshot.profileFields) {
          const existing = await getProfileField(incoming.fieldKey, tx);
          const incomingMs = parseTimestampMs(incoming.updatedAt);
          const existingMs = existing ? parseTimestampMs(existing.updatedAt) : -1;
          if (existing?.authority === 'user_locked' && incoming.authority !== 'user_locked') {
            skippedLockedProfileFields.push(incoming.fieldKey);
            continue;
          }
          if (
            existing &&
            existing.authority === 'user_edited' &&
            incoming.authority === 'ai_inferred'
          ) {
            skippedLockedProfileFields.push(incoming.fieldKey);
            continue;
          }
          if (existing && incomingMs <= existingMs) {
            continue;
          }
          const createdAt = normalizeUtcIso(incoming.createdAt, nowIso);
          const updatedAt = normalizeUtcIso(incoming.updatedAt, nowIso);
          await tx.runAsync(
            `INSERT INTO "user_profile_fields" (
              field_key, category, label, value_text, authority, confidence,
              evidence_count, evidence_refs_json, privacy_level, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(field_key) DO UPDATE SET
              category = excluded.category,
              label = excluded.label,
              value_text = excluded.value_text,
              authority = excluded.authority,
              confidence = excluded.confidence,
              evidence_count = excluded.evidence_count,
              evidence_refs_json = excluded.evidence_refs_json,
              privacy_level = excluded.privacy_level,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`,
            [
              incoming.fieldKey,
              incoming.category,
              incoming.label,
              incoming.valueText,
              incoming.authority,
              clamp(incoming.confidence, 0, 1),
              normalizeEvidenceCount(incoming.evidenceCount),
              JSON.stringify(incoming.evidenceRefs ?? []),
              incoming.privacyLevel,
              incoming.updatedBy,
              createdAt,
              updatedAt,
            ],
          );
          profileFieldsMerged += 1;
        }

        for (const incoming of snapshot.profileProposals) {
          const existing = await getProfileProposal(incoming.id, tx);
          if (existing) {
            if (existing.status !== 'pending' && incoming.status === 'pending') {
              continue;
            }
            const existingTs = Math.max(
              parseTimestampMs(existing.resolvedAt),
              parseTimestampMs(existing.createdAt),
            );
            const incomingTs = Math.max(
              parseTimestampMs(incoming.resolvedAt),
              parseTimestampMs(incoming.createdAt),
            );
            if (
              !(
                incomingTs > existingTs ||
                (incomingTs === existingTs &&
                  existing.status === 'pending' &&
                  incoming.status !== 'pending')
              )
            ) {
              continue;
            }
          }
          const createdAt = normalizeUtcIso(incoming.createdAt, nowIso);
          const cooldownUntil = normalizeNullableUtcIso(incoming.cooldownUntil);
          const resolvedAt = normalizeNullableUtcIso(incoming.resolvedAt);
          await tx.runAsync(
            `INSERT OR REPLACE INTO "profile_revision_proposals" (
              id, field_key, current_value, proposed_value, rationale,
              evidence_refs_json, confidence, status, cooldown_until, created_at, resolved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              incoming.id,
              incoming.fieldKey,
              incoming.currentValue,
              incoming.proposedValue,
              incoming.rationale,
              JSON.stringify(incoming.evidenceRefs ?? []),
              clamp(incoming.confidence, 0, 1),
              incoming.status,
              cooldownUntil,
              createdAt,
              resolvedAt,
            ],
          );
          proposalsMerged += 1;
        }

        const pendingSupersededLinks: Array<{ id: string; supersededBy: string }> = [];

        for (const incoming of snapshot.memories) {
          const existingRow = await tx.getFirstAsync<RawMemoryRow>(
            'SELECT * FROM "memory_items" WHERE id = ? LIMIT 1',
            [incoming.id],
          );
          const incomingRecency = Math.max(
            parseTimestampMs(incoming.deletedAt),
            parseTimestampMs(incoming.invalidAt),
            parseTimestampMs(incoming.lastConfirmedAt),
            parseTimestampMs(incoming.createdAt),
          );
          const existingRecency = existingRow
            ? Math.max(
                parseTimestampMs(existingRow.deleted_at),
                parseTimestampMs(existingRow.invalid_at),
                parseTimestampMs(existingRow.last_confirmed_at),
                parseTimestampMs(existingRow.created_at),
              )
            : -1;
          const incomingRank = memoryLifecycleRank(
            incoming.deletedAt,
            incoming.invalidAt,
            incoming.status,
          );
          const existingRank = existingRow
            ? memoryLifecycleRank(existingRow.deleted_at, existingRow.invalid_at, existingRow.status)
            : -1;
          const shouldWrite =
            !existingRow ||
            incomingRecency > existingRecency ||
            (incomingRecency === existingRecency && incomingRank > existingRank);

          if (shouldWrite) {
            const createdAt = normalizeUtcIso(incoming.createdAt, nowIso);
            const invalidAt = normalizeNullableUtcIso(incoming.invalidAt);
            const lastAccessedAt = normalizeNullableUtcIso(incoming.lastAccessedAt);
            const lastConfirmedAt = normalizeUtcIso(incoming.lastConfirmedAt, createdAt);
            const deletedAt = normalizeNullableUtcIso(incoming.deletedAt);
            await tx.runAsync(
              `INSERT INTO "memory_items" (
                id, memory_type, domain, title, content, segmented_text, tags_json,
                valid_from, valid_to, created_at, invalid_at, superseded_by, status,
                importance, confidence, evidence_count, last_accessed_at, last_confirmed_at,
                pinned, authority, privacy_level, deleted_at, embedding_blob
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
              ON CONFLICT(id) DO UPDATE SET
                memory_type = excluded.memory_type,
                domain = excluded.domain,
                title = excluded.title,
                content = excluded.content,
                segmented_text = excluded.segmented_text,
                tags_json = excluded.tags_json,
                valid_from = excluded.valid_from,
                valid_to = excluded.valid_to,
                invalid_at = excluded.invalid_at,
                superseded_by = NULL,
                status = excluded.status,
                importance = excluded.importance,
                confidence = excluded.confidence,
                evidence_count = excluded.evidence_count,
                last_accessed_at = excluded.last_accessed_at,
                last_confirmed_at = excluded.last_confirmed_at,
                pinned = excluded.pinned,
                authority = excluded.authority,
                privacy_level = excluded.privacy_level,
                deleted_at = excluded.deleted_at`,
              [
                incoming.id,
                incoming.memoryType,
                incoming.domain,
                incoming.title,
                incoming.content,
                incoming.segmentedText,
                JSON.stringify(incoming.tags ?? []),
                incoming.validFrom,
                incoming.validTo,
                createdAt,
                invalidAt,
                incoming.status,
                clamp(Math.round(incoming.importance), 1, 10),
                clamp(incoming.confidence, 0, 1),
                normalizeEvidenceCount(incoming.evidenceCount),
                lastAccessedAt,
                lastConfirmedAt,
                incoming.pinned ? 1 : 0,
                incoming.authority,
                incoming.privacyLevel,
                deletedAt,
              ],
            );
            if (incoming.supersededBy) {
              pendingSupersededLinks.push({
                id: incoming.id,
                supersededBy: incoming.supersededBy,
              });
            }
            memoriesMerged += 1;
          }

          const existingProv = await listMemoryProvenance(incoming.id, tx);
          const existingKeys = new Set(
            existingProv.map((p) => `${p.sourceType}|${p.sourceId}|${p.sourceDate}`),
          );
          for (const prov of incoming.provenance ?? []) {
            const pk = `${prov.sourceType}|${prov.sourceId}|${prov.sourceDate}`;
            if (existingKeys.has(pk)) continue;
            await tx.runAsync(
              `INSERT INTO "memory_provenance" (memory_id, source_type, source_id, source_date, source_excerpt, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
              [
                incoming.id,
                prov.sourceType,
                prov.sourceId,
                prov.sourceDate,
                prov.sourceExcerpt,
                normalizeUtcIso(prov.createdAt, nowIso),
              ],
            );
            existingKeys.add(pk);
          }
        }

        // 第二遍回填 superseded_by，确保目标记忆已落盘且满足自引用外键约束。
        for (const link of pendingSupersededLinks) {
          const target = await tx.getFirstAsync<{ id: string }>(
            'SELECT id FROM "memory_items" WHERE id = ? LIMIT 1',
            [link.supersededBy],
          );
          if (target) {
            await tx.runAsync(
              'UPDATE "memory_items" SET superseded_by = ? WHERE id = ?',
              [link.supersededBy, link.id],
            );
          }
        }

        for (const run of snapshot.pendingRuns) {
          const existing = await getPendingRun(run.runId, tx);
          if (existing) {
            if (existing.status !== 'awaiting_approval' && run.status === 'awaiting_approval') {
              continue;
            }
            const existingMs = parseTimestampMs(existing.updatedAt);
            const incomingMs = parseTimestampMs(run.updatedAt);
            if (
              !(
                incomingMs > existingMs ||
                (incomingMs === existingMs &&
                  existing.status === 'awaiting_approval' &&
                  run.status !== 'awaiting_approval')
              )
            ) {
              continue;
            }
          }
          const createdAt = normalizeUtcIso(run.createdAt, nowIso);
          const updatedAt = normalizeUtcIso(run.updatedAt, createdAt);
          const expiresAt = normalizeUtcIso(run.expiresAt, nowIso);
          await tx.runAsync(
            `INSERT OR REPLACE INTO "agent_pending_runs" (
              run_id, session_id, assistant_message_id, state_json,
              expected_versions_json, idempotency_key, status, expires_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              run.runId,
              run.sessionId,
              run.assistantMessageId,
              run.stateJson,
              JSON.stringify(run.expectedVersions ?? []),
              run.idempotencyKey,
              run.status,
              expiresAt,
              createdAt,
              updatedAt,
            ],
          );
          pendingRunsMerged += 1;
        }

        const existingAudits = await tx.getAllAsync<RawAuditRow>(
          'SELECT * FROM "memory_audit_log"',
        );
        const auditKeys = new Set(
          existingAudits.map(
            (a) =>
              `${a.target_table}|${a.target_id}|${a.action}|${a.actor}|${normalizeUtcIso(a.created_at, nowIso)}`,
          ),
        );
        for (const log of snapshot.auditLogs) {
          const logCreatedAt = normalizeUtcIso(log.createdAt, nowIso);
          const ak = `${log.targetTable}|${log.targetId}|${log.action}|${log.actor}|${logCreatedAt}`;
          if (auditKeys.has(ak)) continue;
          await appendAuditInternal(
            {
              targetTable: log.targetTable,
              targetId: log.targetId,
              action: log.action,
              actor: log.actor,
              beforeJson: log.beforeJson,
              afterJson: log.afterJson,
              reason: log.reason,
              createdAt: logCreatedAt,
            },
            tx,
          );
          auditKeys.add(ak);
          auditLogsAdded += 1;
        }

        return {
          profileFieldsMerged,
          skippedLockedProfileFields,
          proposalsMerged,
          memoriesMerged,
          pendingRunsMerged,
          auditLogsAdded,
        };
      };
      if (mergeOptions?.tx) {
        return execute(mergeOptions.tx);
      }
      return driver.withTransactionAsync(execute);
    },

    async clearAllAiV2Data() {
      await driver.withTransactionAsync(async (tx) => {
        await tx.runAsync('DELETE FROM "memory_provenance"');
        await tx.runAsync('DELETE FROM "memory_items"');
        await tx.runAsync('DELETE FROM "profile_revision_proposals"');
        await tx.runAsync('DELETE FROM "user_profile_fields"');
        await tx.runAsync('DELETE FROM "memory_audit_log"');
        await tx.runAsync('DELETE FROM "agent_pending_runs"');
        await tx.runAsync('DELETE FROM "agent_committed_idempotency"');
        await tx.runAsync('DELETE FROM "sync_peers"');
      });
    },
  };
}
