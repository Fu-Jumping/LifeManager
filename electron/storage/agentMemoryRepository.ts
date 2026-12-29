/**
 * AI Agent 个人画像与离散记忆仓库（覆盖 `user_profile_fields`、`profile_revision_proposals`、
 * `memory_items`、`memory_provenance`、`memory_audit_log`、`memory_items_fts`）。
 *
 * 设计要点：
 * - 用户锁保护：`authority` 为 `'user_locked'` 或 `'user_edited'` 的画像字段严禁 AI 自动覆盖；
 *   AI 只能通过 `proposeProfileRevision` 提交修订提案，且同一字段在被拒冷却期内不重复出提案。
 * - 双时间轴非破坏性失效：记忆过期/被取代时置 `invalid_at` + `status = 'invalidated'` 与
 *   `superseded_by`，保留演化历史与出处；用户一键遗忘则单事务物理级联删除主体、出处与 FTS 索引。
 * - 混合重排检索：`0.50 * normalizedRelevance + 0.20 * recency + 0.15 * importanceNorm + 0.15 * confidence`。
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  buildFtsMatchQuery,
  extractFallbackSearchTerms,
  segmentForFtsIndex,
} from './zhSegmenter';
import { formatProfileFieldLabel } from '../../src/shared/ai/userFacingCopy';
import { formatLogicalDate, normalizeDayStartHour } from '../../src/utils/logicalDate';

const PURE_CALENDAR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type ProfileAuthority = 'user_locked' | 'user_edited' | 'ai_inferred';
export type MemoryAuthority = 'user_explicit' | 'user_edited' | 'ai_inferred' | 'log_derived';
export type PrivacyLevel = 'standard' | 'local_only' | 'excluded_from_ai';
export type ProfileActor = 'user' | 'ai';
export type ProposalStatus = 'pending' | 'accepted' | 'rejected' | 'expired';
export type MemoryType = 'episodic' | 'semantic' | 'procedural';
export type MemoryStatus = 'active' | 'archived' | 'invalidated';

export interface EvidenceRef {
  sourceType: string;
  sourceId: string;
  date?: string;
  excerpt?: string;
  label?: string;
}

export interface UserProfileField {
  fieldKey: string;
  category: string;
  label: string;
  valueText: string;
  authority: ProfileAuthority;
  confidence: number;
  evidenceCount: number;
  evidenceRefs: EvidenceRef[];
  privacyLevel: PrivacyLevel;
  updatedBy: ProfileActor;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertProfileFieldInput {
  fieldKey: string;
  category: string;
  label: string;
  valueText: string;
  actor: ProfileActor;
  authority?: ProfileAuthority;
  confidence?: number;
  evidenceCount?: number;
  evidenceRefs?: readonly EvidenceRef[];
  privacyLevel?: PrivacyLevel;
  reason?: string;
  nowIso?: string;
}

export type UpsertProfileFieldResult =
  | {
      ok: true;
      blockedByUserLock: false;
      field: UserProfileField;
    }
  | {
      ok: false;
      blockedByUserLock: true;
      field: UserProfileField;
    };

export interface ProfileRevisionProposal {
  id: string;
  fieldKey: string;
  currentValue: string | null;
  proposedValue: string;
  rationale: string;
  evidenceRefs: EvidenceRef[];
  confidence: number;
  status: ProposalStatus;
  cooldownUntil: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ProposeProfileRevisionInput {
  id?: string;
  fieldKey: string;
  currentValue?: string | null;
  proposedValue: string;
  rationale: string;
  evidenceRefs: readonly EvidenceRef[];
  confidence: number;
  nowIso?: string;
}

export type ProposeProfileRevisionResult =
  | {
      created: true;
      proposal: ProfileRevisionProposal;
    }
  | {
      created: false;
      reason: 'cooldown' | 'already_pending';
      cooldownUntil?: string | null;
      proposal: ProfileRevisionProposal | null;
    };

export interface ResolveProfileProposalOptions {
  nowIso?: string;
  cooldownDays?: number;
  category?: string;
  label?: string;
  /** 接受提案时是否保留 user_locked 锁状态（默认 false -> user_edited）。 */
  preserveLock?: boolean;
  /** 接受提案时用户内联编辑后的新值（单事务原子落盘）。 */
  editedValueText?: string;
}

export interface ResolveProfileProposalResult {
  ok: boolean;
  reason?: 'not_found' | 'already_resolved';
  proposal: ProfileRevisionProposal | null;
  field: UserProfileField | null;
}

export interface MemoryProvenanceInput {
  sourceType: string;
  sourceId: string;
  sourceDate: string;
  sourceExcerpt?: string | null;
  createdAt?: string;
}

export interface MemoryProvenanceRecord extends MemoryProvenanceInput {
  id: number;
  memoryId: string;
  sourceExcerpt: string | null;
  createdAt: string;
}

export interface MemoryItem {
  id: string;
  memoryType: MemoryType;
  domain: string;
  title: string;
  content: string;
  segmentedText: string;
  tags: string[];
  validFrom: string;
  validTo: string | null;
  createdAt: string;
  invalidAt: string | null;
  supersededBy: string | null;
  status: MemoryStatus;
  importance: number;
  confidence: number;
  evidenceCount: number;
  lastAccessedAt: string | null;
  lastConfirmedAt: string;
  pinned: boolean;
  authority: MemoryAuthority;
  privacyLevel: PrivacyLevel;
  deletedAt: string | null;
}

export interface MemoryItemWithProvenance extends MemoryItem {
  provenance: MemoryProvenanceRecord[];
}

export interface AddMemoryItemInput {
  id?: string;
  memoryType: MemoryType;
  domain: string;
  title: string;
  content: string;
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

export interface InvalidateMemoryItemOptions {
  supersededBy?: string | null;
  invalidAt?: string;
  reason?: string;
  actor?: string;
}

export type ForgetMemoryOptions =
  | string
  | {
      reason?: string;
      actor?: string;
      nowIso?: string;
    };

export interface GetMemoryItemOptions {
  includeDeleted?: boolean;
}

export type SoftForgetMemoryResult =
  | {
      ok: true;
      item: MemoryItemWithProvenance;
      deletedAt: string;
      previousStatus: MemoryStatus;
      previousInvalidAt: string | null;
    }
  | {
      ok: false;
    };

export interface RestoreForgottenMemoryOptions {
  previousStatus?: MemoryStatus;
  previousInvalidAt?: string | null;
  expectedDeletedAt?: string;
  force?: boolean;
  actor?: string;
  reason?: string;
  nowIso?: string;
}

export type RestoreForgottenMemoryResult =
  | {
      ok: true;
      item: MemoryItemWithProvenance;
    }
  | {
      ok: false;
      conflict?: boolean;
      message: string;
    };

export interface SearchMemoriesOptions {
  query?: string;
  domains?: readonly string[];
  memoryTypes?: readonly MemoryType[];
  includeArchived?: boolean;
  includeInvalidated?: boolean;
  includeExcluded?: boolean;
  includeLocalOnly?: boolean;
  includeDeleted?: boolean;
  /** 是否包含已过 valid_to 或尚未到达 valid_from 的条目（显式传 false 时过滤过期与未生效记忆）。 */
  includeExpired?: boolean;
  /** 逻辑日换日点（0..12），用于纯 YYYY-MM-DD 有效期判定（默认 0）。 */
  dayStartHour?: number;
  limit?: number;
  nowIso?: string;
  /** 是否将命中的活跃记忆批量刷新 last_accessed_at（默认 false，纯读无写库副作用）。 */
  touchLastAccessed?: boolean;
}

export interface MemorySearchResult extends MemoryItemWithProvenance {
  score: number;
  relevanceScore: number;
}

export interface MemoryAuditLogEntry {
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

interface RawProfileFieldRow {
  field_key: string;
  category: string;
  label: string;
  value_text: string;
  authority: ProfileAuthority;
  confidence: number;
  evidence_count: number;
  evidence_refs_json: string;
  privacy_level: PrivacyLevel;
  updated_by: ProfileActor;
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
  status: ProposalStatus;
  cooldown_until: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface RawMemoryItemRow {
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
  deleted_at?: string | null;
  rank_score?: number;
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

interface RawAuditLogRow {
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

const DEFAULT_COOLDOWN_DAYS = 14;
const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 200;
const MS_PER_DAY = 86_400_000;
const SINGLE_HANZI_REGEX = /^[\u3400-\u4dbf\u4e00-\u9fff]$/;

const clamp01 = (value: number | undefined, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
};

const clampImportance = (value: number | undefined, fallback = 5): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(10, Math.max(1, Math.round(value)));
};

const parseJsonArray = <T>(raw: string): T[] => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

const escapeLikePattern = (term: string): string =>
  term.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');

const mapProfileRow = (row: RawProfileFieldRow): UserProfileField => ({
  fieldKey: row.field_key,
  category: row.category,
  label: row.label,
  valueText: row.value_text,
  authority: row.authority,
  confidence: row.confidence,
  evidenceCount: row.evidence_count,
  evidenceRefs: parseJsonArray<EvidenceRef>(row.evidence_refs_json),
  privacyLevel: row.privacy_level,
  updatedBy: row.updated_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const mapProposalRow = (row: RawProposalRow): ProfileRevisionProposal => ({
  id: row.id,
  fieldKey: row.field_key,
  currentValue: row.current_value,
  proposedValue: row.proposed_value,
  rationale: row.rationale,
  evidenceRefs: parseJsonArray<EvidenceRef>(row.evidence_refs_json),
  confidence: row.confidence,
  status: row.status,
  cooldownUntil: row.cooldown_until,
  createdAt: row.created_at,
  resolvedAt: row.resolved_at,
});

const mapProvenanceRow = (row: RawProvenanceRow): MemoryProvenanceRecord => ({
  id: row.id,
  memoryId: row.memory_id,
  sourceType: row.source_type,
  sourceId: row.source_id,
  sourceDate: row.source_date,
  sourceExcerpt: row.source_excerpt,
  createdAt: row.created_at,
});

const mapMemoryRow = (
  row: RawMemoryItemRow,
  provenance: MemoryProvenanceRecord[],
): MemoryItemWithProvenance => ({
  id: row.id,
  memoryType: row.memory_type,
  domain: row.domain,
  title: row.title,
  content: row.content,
  segmentedText: row.segmented_text,
  tags: parseJsonArray<string>(row.tags_json),
  validFrom: row.valid_from,
  validTo: row.valid_to,
  createdAt: row.created_at,
  invalidAt: row.invalid_at,
  supersededBy: row.superseded_by,
  status: row.status,
  importance: row.importance,
  confidence: row.confidence,
  evidenceCount: row.evidence_count,
  lastAccessedAt: row.last_accessed_at,
  lastConfirmedAt: row.last_confirmed_at,
  pinned: row.pinned === 1,
  authority: row.authority,
  privacyLevel: row.privacy_level,
  deletedAt: row.deleted_at ?? null,
  provenance,
});

const mapAuditLogRow = (row: RawAuditLogRow): MemoryAuditLogEntry => ({
  id: row.id,
  targetTable: row.target_table,
  targetId: row.target_id,
  action: row.action,
  actor: row.actor,
  beforeJson: row.before_json,
  afterJson: row.after_json,
  reason: row.reason,
  createdAt: row.created_at,
});

const computeRecencyScore = (item: MemoryItem, nowMs: number): number => {
  const refIso = item.lastConfirmedAt || item.validFrom || item.createdAt;
  const refMs = Date.parse(refIso);
  if (!Number.isFinite(refMs)) return 0.5;
  const ageDays = Math.max(0, (nowMs - refMs) / MS_PER_DAY);
  return 1 / (1 + ageDays / 30);
};

export interface AgentMemoryRepository {
  getProfileFields: (options?: {
    includeExcluded?: boolean;
    includeLocalOnly?: boolean;
    category?: string;
  }) => UserProfileField[];
  getProfileField: (fieldKey: string) => UserProfileField | null;
  upsertProfileField: (input: UpsertProfileFieldInput) => UpsertProfileFieldResult;
  setProfileFieldLock: (
    fieldKey: string,
    locked: boolean,
    nowIso?: string,
  ) => UserProfileField | null;
  proposeProfileRevision: (
    input: ProposeProfileRevisionInput,
  ) => ProposeProfileRevisionResult;
  listProfileProposals: (status?: ProposalStatus) => ProfileRevisionProposal[];
  resolveProfileProposal: (
    id: string,
    decision: 'accepted' | 'rejected',
    options?: ResolveProfileProposalOptions,
  ) => ResolveProfileProposalResult;
  addMemoryItem: (input: AddMemoryItemInput) => MemoryItemWithProvenance;
  getMemoryItem: (id: string, options?: GetMemoryItemOptions) => MemoryItemWithProvenance | null;
  updateMemoryItem: (
    id: string,
    patch: UpdateMemoryItemPatch,
  ) => MemoryItemWithProvenance | null;
  invalidateMemoryItem: (
    id: string,
    options?: InvalidateMemoryItemOptions,
  ) => MemoryItemWithProvenance | null;
  forgetMemoryItem: (id: string, reasonOrOptions?: ForgetMemoryOptions) => boolean;
  softForgetMemoryItem?: (
    id: string,
    reasonOrOptions?: ForgetMemoryOptions,
  ) => SoftForgetMemoryResult;
  restoreForgottenMemoryItem?: (
    id: string,
    options?: RestoreForgottenMemoryOptions,
  ) => RestoreForgottenMemoryResult;
  searchMemories: (options?: SearchMemoriesOptions) => MemorySearchResult[];
  touchMemoriesAccessed?: (ids: readonly string[], nowIso?: string) => void;
  listDecayCandidates?: (limit?: number) => MemoryItemWithProvenance[];
  listAuditLogs: (options?: {
    targetTable?: string;
    targetId?: string;
    action?: string | readonly string[];
    sinceIso?: string;
    limit?: number;
    /** SQL 层排除历史上包含 hard_delete/forget 或 local_only/excluded_from_ai 记录的目标实体全部审计条目。 */
    excludeRedactedHistory?: boolean;
  }) => MemoryAuditLogEntry[];
  /** 在单个 SQLite 事务（支持嵌套 savepoint）内原子执行多步记忆读写。 */
  runInTransaction?: <T>(fn: () => T) => T;
}

export const createAgentMemoryRepository = (
  db: Database.Database,
): AgentMemoryRepository => {
  // 确保外键约束生效（如 memory_provenance.memory_id ON DELETE CASCADE）；构造期容错避免单表/忙锁阻塞其他通道。
  try {
    db.pragma('foreign_keys = ON');
  } catch (error) {
    console.error('[AgentMemory] Failed to enable foreign_keys pragma:', error);
  }

  let insertAuditStmtCache: Database.Statement | null = null;
  const getInsertAuditStmt = (): Database.Statement => {
    if (!insertAuditStmtCache) {
      insertAuditStmtCache = db.prepare(`
        INSERT INTO "memory_audit_log" (
          target_table, target_id, action, actor, before_json, after_json, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
    }
    return insertAuditStmtCache;
  };

  const writeAudit = (entry: {
    targetTable: string;
    targetId: string;
    action: string;
    actor: string;
    before: unknown;
    after: unknown;
    reason?: string | null;
    createdAt: string;
  }): void => {
    getInsertAuditStmt().run(
      entry.targetTable,
      entry.targetId,
      entry.action,
      entry.actor,
      entry.before === null || entry.before === undefined ? null : JSON.stringify(entry.before),
      entry.after === null || entry.after === undefined ? null : JSON.stringify(entry.after),
      entry.reason ?? null,
      entry.createdAt,
    );
  };

  let selectProfileFieldStmtCache: Database.Statement | null = null;
  const getSelectProfileFieldStmt = (): Database.Statement => {
    if (!selectProfileFieldStmtCache) {
      selectProfileFieldStmtCache = db.prepare(
        'SELECT * FROM "user_profile_fields" WHERE field_key = ?',
      );
    }
    return selectProfileFieldStmtCache;
  };
  const selectProfileFieldStmt = {
    get: (fieldKey: string) => getSelectProfileFieldStmt().get(fieldKey),
  };

  const getProfileField = (fieldKey: string): UserProfileField | null => {
    const row = selectProfileFieldStmt.get(fieldKey) as RawProfileFieldRow | undefined;
    return row ? mapProfileRow(row) : null;
  };

  const getProfileFields = (options?: {
    includeExcluded?: boolean;
    includeLocalOnly?: boolean;
    category?: string;
  }): UserProfileField[] => {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (!options?.includeExcluded) {
      clauses.push(`privacy_level != 'excluded_from_ai'`);
    }
    if (!options?.includeLocalOnly) {
      clauses.push(`privacy_level != 'local_only'`);
    }
    if (typeof options?.category === 'string' && options.category.trim().length > 0) {
      clauses.push('category = ?');
      params.push(options.category.trim());
    }

    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM "user_profile_fields" ${whereClause} ORDER BY category ASC, field_key ASC`)
      .all(...params) as RawProfileFieldRow[];
    return rows.map(mapProfileRow);
  };

  const upsertProfileField = (input: UpsertProfileFieldInput): UpsertProfileFieldResult => {
    const nowIso = input.nowIso ?? new Date().toISOString();

    const execute = db.transaction((): UpsertProfileFieldResult => {
      const existingRow = selectProfileFieldStmt.get(input.fieldKey) as
        | RawProfileFieldRow
        | undefined;
      const existing = existingRow ? mapProfileRow(existingRow) : null;

      if (
        input.actor !== 'user' &&
        existing !== null &&
        (existing.authority === 'user_locked' || existing.authority === 'user_edited')
      ) {
        return {
          ok: false,
          blockedByUserLock: true,
          field: existing,
        };
      }

      const nextAuthority: ProfileAuthority =
        input.actor === 'user'
          ? input.authority === 'user_locked' || input.authority === 'user_edited'
            ? input.authority
            : existing?.authority === 'user_locked'
              ? 'user_locked'
              : 'user_edited'
          : 'ai_inferred';

      const evidenceRefs = [...(input.evidenceRefs ?? existing?.evidenceRefs ?? [])];
      const evidenceCount = Math.max(
        1,
        input.evidenceCount ?? (evidenceRefs.length > 0 ? evidenceRefs.length : existing?.evidenceCount ?? 1),
      );
      const confidence = clamp01(input.confidence, existing?.confidence ?? 0.6);
      const privacyLevel: PrivacyLevel =
        input.privacyLevel ?? existing?.privacyLevel ?? 'standard';
      const createdAt = existing?.createdAt ?? nowIso;

      db.prepare(`
        INSERT INTO "user_profile_fields" (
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
          updated_at = excluded.updated_at
      `).run(
        input.fieldKey,
        input.category,
        input.label,
        input.valueText,
        nextAuthority,
        confidence,
        evidenceCount,
        JSON.stringify(evidenceRefs),
        privacyLevel,
        input.actor,
        createdAt,
        nowIso,
      );

      const updated = mapProfileRow(selectProfileFieldStmt.get(input.fieldKey) as RawProfileFieldRow);
      writeAudit({
        targetTable: 'user_profile_fields',
        targetId: input.fieldKey,
        action: existing ? 'update' : 'create',
        actor: input.actor,
        before: existing,
        after: updated,
        reason: input.reason ?? null,
        createdAt: nowIso,
      });

      return {
        ok: true,
        blockedByUserLock: false,
        field: updated,
      };
    });

    return execute();
  };

  const setProfileFieldLock = (
    fieldKey: string,
    locked: boolean,
    nowIso = new Date().toISOString(),
  ): UserProfileField | null => {
    const execute = db.transaction((): UserProfileField | null => {
      const existingRow = selectProfileFieldStmt.get(fieldKey) as RawProfileFieldRow | undefined;
      if (!existingRow) return null;

      const existing = mapProfileRow(existingRow);
      const nextAuthority: ProfileAuthority = locked ? 'user_locked' : 'ai_inferred';

      db.prepare(`
        UPDATE "user_profile_fields"
        SET authority = ?, updated_by = 'user', updated_at = ?
        WHERE field_key = ?
      `).run(nextAuthority, nowIso, fieldKey);

      const updated = mapProfileRow(selectProfileFieldStmt.get(fieldKey) as RawProfileFieldRow);
      writeAudit({
        targetTable: 'user_profile_fields',
        targetId: fieldKey,
        action: locked ? 'lock' : 'unlock',
        actor: 'user',
        before: existing,
        after: updated,
        reason: locked ? 'User locked profile field' : 'User unlocked profile field',
        createdAt: nowIso,
      });
      return updated;
    });

    return execute();
  };

  let selectProposalByIdStmtCache: Database.Statement | null = null;
  const selectProposalByIdStmt = {
    get: (id: string) => {
      if (!selectProposalByIdStmtCache) {
        selectProposalByIdStmtCache = db.prepare(
          'SELECT * FROM "profile_revision_proposals" WHERE id = ?',
        );
      }
      return selectProposalByIdStmtCache.get(id);
    },
  };

  const normalizeUtcIso = (input: string): string => {
    const ms = Date.parse(input);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : input;
  };

  /**
   * 归一化时间戳字段：纯 YYYY-MM-DD 业务日期原样保留（防跨时区转 UTC 零点倒退一天），
   * 完整 ISO / 带偏移时间戳统一转为 UTC ISO 字符串。
   */
  const normalizeOptionalUtcIsoOrDate = (input: string | null | undefined): string | null => {
    if (input === null || input === undefined) {
      return null;
    }
    const trimmed = input.trim();
    if (!trimmed) {
      return null;
    }
    if (PURE_CALENDAR_DATE_RE.test(trimmed)) {
      return trimmed;
    }
    return normalizeUtcIso(trimmed);
  };

  const proposeProfileRevision = (
    input: ProposeProfileRevisionInput,
  ): ProposeProfileRevisionResult => {
    const nowIso = normalizeUtcIso(input.nowIso ?? new Date().toISOString());

    const execute = db.transaction((): ProposeProfileRevisionResult => {
      const coolingRow = db
        .prepare(`
          SELECT * FROM "profile_revision_proposals"
          WHERE field_key = ? AND status = 'rejected'
            AND cooldown_until IS NOT NULL AND cooldown_until > ?
          ORDER BY cooldown_until DESC
          LIMIT 1
        `)
        .get(input.fieldKey, nowIso) as RawProposalRow | undefined;

      if (coolingRow) {
        return {
          created: false,
          reason: 'cooldown',
          cooldownUntil: coolingRow.cooldown_until,
          proposal: mapProposalRow(coolingRow),
        };
      }

      const pendingRow = db
        .prepare(`
          SELECT * FROM "profile_revision_proposals"
          WHERE field_key = ? AND status = 'pending' AND proposed_value = ?
          ORDER BY created_at DESC
          LIMIT 1
        `)
        .get(input.fieldKey, input.proposedValue) as RawProposalRow | undefined;

      if (pendingRow) {
        return {
          created: false,
          reason: 'already_pending',
          proposal: mapProposalRow(pendingRow),
        };
      }

      const existingProfile = getProfileField(input.fieldKey);
      const proposalId = input.id ?? `prop_${randomUUID()}`;
      const currentValue =
        input.currentValue !== undefined ? input.currentValue : existingProfile?.valueText ?? null;
      const confidence = clamp01(input.confidence, 0.7);
      const evidenceRefsJson = JSON.stringify(input.evidenceRefs);

      db.prepare(`
        INSERT INTO "profile_revision_proposals" (
          id, field_key, current_value, proposed_value, rationale,
          evidence_refs_json, confidence, status, cooldown_until, created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)
      `).run(
        proposalId,
        input.fieldKey,
        currentValue,
        input.proposedValue,
        input.rationale,
        evidenceRefsJson,
        confidence,
        nowIso,
      );

      const created = mapProposalRow(selectProposalByIdStmt.get(proposalId) as RawProposalRow);
      writeAudit({
        targetTable: 'profile_revision_proposals',
        targetId: proposalId,
        action: 'propose',
        actor: 'ai',
        before: null,
        after: created,
        reason: input.rationale,
        createdAt: nowIso,
      });

      return {
        created: true,
        proposal: created,
      };
    });

    return execute();
  };

  const listProfileProposals = (status?: ProposalStatus): ProfileRevisionProposal[] => {
    const rows = status
      ? (db
          .prepare(
            'SELECT * FROM "profile_revision_proposals" WHERE status = ? ORDER BY created_at DESC',
          )
          .all(status) as RawProposalRow[])
      : (db
          .prepare('SELECT * FROM "profile_revision_proposals" ORDER BY created_at DESC')
          .all() as RawProposalRow[]);
    return rows.map(mapProposalRow);
  };

  const resolveProfileProposal = (
    id: string,
    decision: 'accepted' | 'rejected',
    options?: ResolveProfileProposalOptions,
  ): ResolveProfileProposalResult => {
    const nowIso = normalizeUtcIso(options?.nowIso ?? new Date().toISOString());

    const execute = db.transaction((): ResolveProfileProposalResult => {
      const existingRow = selectProposalByIdStmt.get(id) as RawProposalRow | undefined;
      if (!existingRow) {
        return { ok: false, reason: 'not_found', proposal: null, field: null };
      }

      const existing = mapProposalRow(existingRow);
      if (existing.status !== 'pending') {
        return {
          ok: false,
          reason: 'already_resolved',
          proposal: existing,
          field: getProfileField(existing.fieldKey),
        };
      }

      if (decision === 'rejected') {
        const cooldownDays =
          typeof options?.cooldownDays === 'number' &&
          Number.isFinite(options.cooldownDays) &&
          options.cooldownDays >= 0
            ? options.cooldownDays
            : DEFAULT_COOLDOWN_DAYS;
        const baseMs = Date.parse(nowIso);
        const cooldownUntil = new Date(
          (Number.isFinite(baseMs) ? baseMs : Date.now()) + cooldownDays * MS_PER_DAY,
        ).toISOString();

        db.prepare(`
          UPDATE "profile_revision_proposals"
          SET status = 'rejected', cooldown_until = ?, resolved_at = ?
          WHERE id = ?
        `).run(cooldownUntil, nowIso, id);

        const updated = mapProposalRow(selectProposalByIdStmt.get(id) as RawProposalRow);
        writeAudit({
          targetTable: 'profile_revision_proposals',
          targetId: id,
          action: 'reject',
          actor: 'user',
          before: existing,
          after: updated,
          reason: `Rejected with ${cooldownDays}d cooldown`,
          createdAt: nowIso,
        });

        return { ok: true, proposal: updated, field: null };
      }

      // decision === 'accepted': 更新提案状态，同时解锁/写入画像字段
      db.prepare(`
        UPDATE "profile_revision_proposals"
        SET status = 'accepted', resolved_at = ?
        WHERE id = ?
      `).run(nowIso, id);

      const updatedProposal = mapProposalRow(selectProposalByIdStmt.get(id) as RawProposalRow);
      writeAudit({
        targetTable: 'profile_revision_proposals',
        targetId: id,
        action: 'accept',
        actor: 'user',
        before: existing,
        after: updatedProposal,
        reason: 'User accepted profile revision proposal',
        createdAt: nowIso,
      });

      const currentFieldRow = selectProfileFieldStmt.get(existing.fieldKey) as
        | RawProfileFieldRow
        | undefined;
      const currentField = currentFieldRow ? mapProfileRow(currentFieldRow) : null;

      const rawPreferredLabel =
        currentField?.label && /[\u4e00-\u9fff]/.test(currentField.label)
          ? currentField.label
          : options?.label ?? currentField?.label;

      const editedValue =
        typeof options?.editedValueText === 'string' ? options.editedValueText.trim() : '';
      const resolvedValueText = editedValue.length > 0 ? editedValue : existing.proposedValue;
      const resolvedAuthority: ProfileAuthority =
        options?.preserveLock === true ? 'user_locked' : 'user_edited';
      const resolvedConfidence = editedValue.length > 0 ? 1 : existing.confidence;
      const resolvedReason =
        editedValue.length > 0
          ? 'User edited and accepted profile proposal'
          : `Accepted revision proposal ${id}`;

      const upsertResult = upsertProfileField({
        fieldKey: existing.fieldKey,
        category: currentField?.category ?? options?.category ?? 'general',
        label: formatProfileFieldLabel(existing.fieldKey, rawPreferredLabel),
        valueText: resolvedValueText,
        actor: 'user',
        authority: resolvedAuthority,
        confidence: resolvedConfidence,
        evidenceCount: Math.max(
          currentField?.evidenceCount ?? 1,
          existing.evidenceRefs.length,
        ),
        evidenceRefs: existing.evidenceRefs,
        privacyLevel: currentField?.privacyLevel ?? 'standard',
        reason: resolvedReason,
        nowIso,
      });

      return {
        ok: true,
        proposal: updatedProposal,
        field: upsertResult.field,
      };
    });

    return execute();
  };

  let selectMemoryByIdStmtCache: Database.Statement | null = null;
  let selectActiveMemoryByIdStmtCache: Database.Statement | null = null;
  let selectProvenanceByMemoryStmtCache: Database.Statement | null = null;
  const selectMemoryByIdStmt = {
    get: (id: string) => {
      if (!selectMemoryByIdStmtCache) {
        selectMemoryByIdStmtCache = db.prepare('SELECT * FROM "memory_items" WHERE id = ?');
      }
      return selectMemoryByIdStmtCache.get(id);
    },
  };
  const selectActiveMemoryByIdStmt = {
    get: (id: string) => {
      if (!selectActiveMemoryByIdStmtCache) {
        selectActiveMemoryByIdStmtCache = db.prepare(
          'SELECT * FROM "memory_items" WHERE id = ? AND deleted_at IS NULL',
        );
      }
      return selectActiveMemoryByIdStmtCache.get(id);
    },
  };
  const selectProvenanceByMemoryStmt = {
    all: (id: string) => {
      if (!selectProvenanceByMemoryStmtCache) {
        selectProvenanceByMemoryStmtCache = db.prepare(
          'SELECT * FROM "memory_provenance" WHERE memory_id = ? ORDER BY id ASC',
        );
      }
      return selectProvenanceByMemoryStmtCache.all(id);
    },
  };

  const loadProvenanceMap = (memoryIds: readonly string[]): Map<string, MemoryProvenanceRecord[]> => {
    const map = new Map<string, MemoryProvenanceRecord[]>();
    if (memoryIds.length === 0) return map;

    try {
      const placeholders = memoryIds.map(() => '?').join(', ');
      const rows = db
        .prepare(`SELECT * FROM "memory_provenance" WHERE memory_id IN (${placeholders}) ORDER BY id ASC`)
        .all(...memoryIds) as RawProvenanceRow[];

      for (const row of rows) {
        const list = map.get(row.memory_id) ?? [];
        list.push(mapProvenanceRow(row));
        map.set(row.memory_id, list);
      }
    } catch (error) {
      console.error('[AgentMemory] loadProvenanceMap failed, returning empty provenance:', error);
    }
    return map;
  };

  const getMemoryItem = (
    id: string,
    options?: GetMemoryItemOptions,
  ): MemoryItemWithProvenance | null => {
    const stmt = options?.includeDeleted ? selectMemoryByIdStmt : selectActiveMemoryByIdStmt;
    const row = stmt.get(id) as RawMemoryItemRow | undefined;
    if (!row) return null;
    const provRows = selectProvenanceByMemoryStmt.all(id) as RawProvenanceRow[];
    return mapMemoryRow(row, provRows.map(mapProvenanceRow));
  };

  const addMemoryItem = (input: AddMemoryItemInput): MemoryItemWithProvenance => {
    const nowIso = normalizeUtcIso(input.createdAt ?? new Date().toISOString());
    const id = input.id ?? `mem_${randomUUID()}`;
    const validFrom = normalizeOptionalUtcIsoOrDate(input.validFrom) ?? nowIso;
    const validTo = normalizeOptionalUtcIsoOrDate(input.validTo);
    const lastConfirmedAt = normalizeUtcIso(input.lastConfirmedAt ?? nowIso);
    const lastAccessedAt = input.lastAccessedAt != null ? normalizeUtcIso(input.lastAccessedAt) : null;
    const tags = [...(input.tags ?? [])].map((tag) => tag.trim()).filter((tag) => tag.length > 0);
    const segmentedText = segmentForFtsIndex(`${input.title}\n${input.content}`);
    const tagsText = segmentForFtsIndex(tags.join(' '));
    const provenanceInputs = [...(input.provenance ?? [])];
    const evidenceCount = Math.max(1, input.evidenceCount ?? provenanceInputs.length);

    const execute = db.transaction((): MemoryItemWithProvenance => {
      db.prepare(`
        INSERT INTO "memory_items" (
          id, memory_type, domain, title, content, segmented_text, tags_json,
          valid_from, valid_to, created_at, invalid_at, superseded_by, status,
          importance, confidence, evidence_count, last_accessed_at, last_confirmed_at,
          pinned, authority, privacy_level, embedding_blob
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, NULL, NULL, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, NULL
        )
      `).run(
        id,
        input.memoryType,
        input.domain,
        input.title,
        input.content,
        segmentedText,
        JSON.stringify(tags),
        validFrom,
        validTo,
        nowIso,
        input.status ?? 'active',
        clampImportance(input.importance),
        clamp01(input.confidence, 0.7),
        evidenceCount,
        lastAccessedAt,
        lastConfirmedAt,
        input.pinned ? 1 : 0,
        input.authority ?? 'ai_inferred',
        input.privacyLevel ?? 'standard',
      );

      const insertProvStmt = db.prepare(`
        INSERT INTO "memory_provenance" (
          memory_id, source_type, source_id, source_date, source_excerpt, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const prov of provenanceInputs) {
        insertProvStmt.run(
          id,
          prov.sourceType,
          prov.sourceId,
          prov.sourceDate,
          prov.sourceExcerpt ?? null,
          prov.createdAt ? normalizeUtcIso(prov.createdAt) : nowIso,
        );
      }

      db.prepare(
        'INSERT INTO "memory_items_fts" (memory_id, segmented_text, tags_text) VALUES (?, ?, ?)',
      ).run(id, segmentedText, tagsText);

      const created = getMemoryItem(id)!;
      writeAudit({
        targetTable: 'memory_items',
        targetId: id,
        action: 'create',
        actor: input.actor ?? 'ai',
        before: null,
        after: created,
        reason: input.reason ?? null,
        createdAt: nowIso,
      });

      return created;
    });

    return execute();
  };

  const updateMemoryItem = (
    id: string,
    patch: UpdateMemoryItemPatch,
  ): MemoryItemWithProvenance | null => {
    const nowIso = normalizeUtcIso(patch.nowIso ?? new Date().toISOString());

    const execute = db.transaction((): MemoryItemWithProvenance | null => {
      const existing = getMemoryItem(id);
      if (!existing) return null;

      const nextTitle = patch.title ?? existing.title;
      const nextContent = patch.content ?? existing.content;
      const nextTags =
        patch.tags !== undefined
          ? [...patch.tags].map((tag) => tag.trim()).filter((tag) => tag.length > 0)
          : existing.tags;
      const nextSegmented = segmentForFtsIndex(`${nextTitle}\n${nextContent}`);
      const nextTagsText = segmentForFtsIndex(nextTags.join(' '));

      const nextStatus = patch.status ?? existing.status;
      const nextInvalidAt =
        nextStatus === 'active'
          ? null
          : nextStatus === 'invalidated'
            ? (existing.invalidAt ?? nowIso)
            : existing.invalidAt;
      const nextSupersededBy = nextStatus === 'active' ? null : existing.supersededBy;

      db.prepare(`
        UPDATE "memory_items"
        SET
          memory_type = ?,
          domain = ?,
          title = ?,
          content = ?,
          segmented_text = ?,
          tags_json = ?,
          valid_from = ?,
          valid_to = ?,
          invalid_at = ?,
          superseded_by = ?,
          status = ?,
          importance = ?,
          confidence = ?,
          evidence_count = ?,
          last_accessed_at = ?,
          last_confirmed_at = ?,
          pinned = ?,
          authority = ?,
          privacy_level = ?
        WHERE id = ?
      `).run(
        patch.memoryType ?? existing.memoryType,
        patch.domain ?? existing.domain,
        nextTitle,
        nextContent,
        nextSegmented,
        JSON.stringify(nextTags),
        patch.validFrom !== undefined
          ? (normalizeOptionalUtcIsoOrDate(patch.validFrom) ?? existing.validFrom)
          : existing.validFrom,
        patch.validTo !== undefined
          ? normalizeOptionalUtcIsoOrDate(patch.validTo)
          : existing.validTo,
        nextInvalidAt,
        nextSupersededBy,
        nextStatus,
        patch.importance !== undefined
          ? clampImportance(patch.importance, existing.importance)
          : existing.importance,
        patch.confidence !== undefined
          ? clamp01(patch.confidence, existing.confidence)
          : existing.confidence,
        patch.evidenceCount !== undefined
          ? Math.max(1, patch.evidenceCount)
          : existing.evidenceCount,
        patch.lastAccessedAt !== undefined
          ? (patch.lastAccessedAt != null ? normalizeUtcIso(patch.lastAccessedAt) : null)
          : existing.lastAccessedAt,
        patch.lastConfirmedAt !== undefined
          ? normalizeUtcIso(patch.lastConfirmedAt)
          : existing.lastConfirmedAt,
        (patch.pinned ?? existing.pinned) ? 1 : 0,
        patch.authority ?? existing.authority,
        patch.privacyLevel ?? existing.privacyLevel,
        id,
      );

      db.prepare('DELETE FROM "memory_items_fts" WHERE memory_id = ?').run(id);
      if (nextStatus !== 'invalidated' && nextInvalidAt === null && existing.deletedAt === null) {
        db.prepare(
          'INSERT INTO "memory_items_fts" (memory_id, segmented_text, tags_text) VALUES (?, ?, ?)',
        ).run(id, nextSegmented, nextTagsText);
      }

      const updated = getMemoryItem(id)!;
      writeAudit({
        targetTable: 'memory_items',
        targetId: id,
        action: 'update',
        actor: patch.actor ?? 'ai',
        before: existing,
        after: updated,
        reason: patch.reason ?? null,
        createdAt: nowIso,
      });

      return updated;
    });

    return execute();
  };

  const invalidateMemoryItem = (
    id: string,
    options?: InvalidateMemoryItemOptions,
  ): MemoryItemWithProvenance | null => {
    const invalidAt = normalizeUtcIso(options?.invalidAt ?? new Date().toISOString());

    const execute = db.transaction((): MemoryItemWithProvenance | null => {
      const existing = getMemoryItem(id);
      if (!existing) return null;

      db.prepare(`
        UPDATE "memory_items"
        SET
          invalid_at = ?,
          status = 'invalidated',
          superseded_by = COALESCE(?, superseded_by)
        WHERE id = ?
      `).run(invalidAt, options?.supersededBy ?? null, id);
      db.prepare('DELETE FROM "memory_items_fts" WHERE memory_id = ?').run(id);

      const updated = getMemoryItem(id)!;
      writeAudit({
        targetTable: 'memory_items',
        targetId: id,
        action: 'invalidate',
        actor: options?.actor ?? 'ai',
        before: existing,
        after: updated,
        reason: options?.reason ?? null,
        createdAt: invalidAt,
      });

      return updated;
    });

    return execute();
  };

  const computeForgetSuppressionStub = (item: MemoryItemWithProvenance): {
    redacted: true;
    salt: string;
    suppressionHashes: {
      domainTitle?: string;
      content?: string;
      slotValueHashes?: string[];
    };
  } => {
    const salt = randomBytes(16).toString('hex');
    const hashValue = (raw: string): string =>
      createHash('sha256').update(`${salt}:${raw}`, 'utf8').digest('hex');
    const trimmedContent = item.content.trim();
    const slotTags = item.tags.filter((tag) => tag.startsWith('slot:'));
    const valueCandidates = new Set<string>();
    for (const tag of item.tags) {
      if (!tag.startsWith('slot:') && tag.trim().length > 0) {
        valueCandidates.add(tag.trim());
      }
    }
    const clockMatches = trimmedContent.match(/\b\d{1,2}:\d{2}\b/g) ?? [];
    for (const clock of clockMatches) {
      valueCandidates.add(clock);
    }
    const slotValueHashes: string[] = [];
    for (const slotTag of slotTags) {
      for (const candidate of valueCandidates) {
        slotValueHashes.push(hashValue(`sv:${slotTag}\u0000${candidate}`));
      }
    }
    return {
      redacted: true,
      salt,
      suppressionHashes: {
        ...(item.domain || item.title ? { domainTitle: hashValue(`dt:${item.domain}\u0000${item.title}`) } : {}),
        ...(trimmedContent ? { content: hashValue(`c:${trimmedContent}`) } : {}),
        ...(slotValueHashes.length > 0 ? { slotValueHashes } : {}),
      },
    };
  };

  const forgetMemoryItem = (
    id: string,
    reasonOrOptions?: ForgetMemoryOptions,
  ): boolean => {
    const resolvedOptions =
      typeof reasonOrOptions === 'string'
        ? { reason: reasonOrOptions }
        : reasonOrOptions ?? {};
    const nowIso = normalizeUtcIso(resolvedOptions.nowIso ?? new Date().toISOString());

    const execute = db.transaction((): boolean => {
      const existing = getMemoryItem(id, { includeDeleted: true });
      if (!existing) return false;

      // 清除其他记忆对它的 superseded_by 引用，避免外键阻止彻底遗忘
      db.prepare('UPDATE "memory_items" SET superseded_by = NULL WHERE superseded_by = ?').run(id);
      db.prepare('DELETE FROM "memory_items_fts" WHERE memory_id = ?').run(id);
      db.prepare('DELETE FROM "memory_provenance" WHERE memory_id = ?').run(id);
      db.prepare('DELETE FROM "memory_items" WHERE id = ?').run(id);
      // Q3（LM-109）：清除该记忆此前的明文审计记录，仅保留不含原文的脱敏记录与单向抑制哈希。
      db.prepare('DELETE FROM "memory_audit_log" WHERE target_table = ? AND target_id = ?')
        .run('memory_items', id);

      const redactedStub = computeForgetSuppressionStub(existing);
      writeAudit({
        targetTable: 'memory_items',
        targetId: id,
        action: 'forget',
        actor: resolvedOptions.actor ?? 'user',
        before: null,
        after: redactedStub,
        reason: '已彻底遗忘（原文已脱敏）',
        createdAt: nowIso,
      });

      return true;
    });

    return execute();
  };

  const softForgetMemoryItem = (
    id: string,
    reasonOrOptions?: ForgetMemoryOptions,
  ): SoftForgetMemoryResult => {
    const resolvedOptions =
      typeof reasonOrOptions === 'string'
        ? { reason: reasonOrOptions }
        : reasonOrOptions ?? {};
    const nowIso = normalizeUtcIso(resolvedOptions.nowIso ?? new Date().toISOString());

    const execute = db.transaction((): SoftForgetMemoryResult => {
      const existing = getMemoryItem(id);
      if (!existing) {
        return { ok: false };
      }

      const previousStatus = existing.status;
      const previousInvalidAt = existing.invalidAt;

      db.prepare(`
        UPDATE "memory_items"
        SET deleted_at = ?, invalid_at = ?, status = 'invalidated'
        WHERE id = ?
      `).run(nowIso, nowIso, id);
      // 从 FTS 索引移除但保留 memory_provenance 行，确保聊天一键撤销可无损还原
      db.prepare('DELETE FROM "memory_items_fts" WHERE memory_id = ?').run(id);

      const updated = getMemoryItem(id, { includeDeleted: true })!;
      writeAudit({
        targetTable: 'memory_items',
        targetId: id,
        action: 'forget',
        actor: resolvedOptions.actor ?? 'user',
        before: existing,
        after: updated,
        reason: resolvedOptions.reason ?? 'User requested soft forget',
        createdAt: nowIso,
      });

      return {
        ok: true,
        item: updated,
        deletedAt: nowIso,
        previousStatus,
        previousInvalidAt,
      };
    });

    return execute();
  };

  const restoreForgottenMemoryItem = (
    id: string,
    options?: RestoreForgottenMemoryOptions,
  ): RestoreForgottenMemoryResult => {
    const nowIso = normalizeUtcIso(options?.nowIso ?? new Date().toISOString());

    const execute = db.transaction((): RestoreForgottenMemoryResult => {
      const existing = getMemoryItem(id, { includeDeleted: true });
      if (!existing) {
        return { ok: false, message: '未找到要恢复的记忆条目，可能已被永久删除。' };
      }

      if (options?.force !== true) {
        if (
          options?.expectedDeletedAt !== undefined
          && existing.deletedAt !== options.expectedDeletedAt
        ) {
          return {
            ok: false,
            conflict: true,
            message: '这条记忆在助手操作后你又手动编辑过，继续撤销会覆盖你的最新修改。',
          };
        }
        if (existing.deletedAt === null) {
          return {
            ok: false,
            conflict: true,
            message: '这条记忆当前未处于已遗忘状态，可能已被恢复或修改。',
          };
        }
      }

      const nextStatus: MemoryStatus = options?.previousStatus ?? 'active';
      const nextInvalidAt: string | null =
        options?.previousInvalidAt !== undefined ? options.previousInvalidAt : null;

      db.prepare(`
        UPDATE "memory_items"
        SET deleted_at = NULL, status = ?, invalid_at = ?
        WHERE id = ?
      `).run(nextStatus, nextInvalidAt, id);

      const nextSegmented = segmentForFtsIndex(`${existing.title}\n${existing.content}`);
      const nextTagsText = segmentForFtsIndex(existing.tags.join(' '));
      db.prepare('DELETE FROM "memory_items_fts" WHERE memory_id = ?').run(id);
      if (nextStatus !== 'invalidated' && nextInvalidAt === null) {
        db.prepare(
          'INSERT INTO "memory_items_fts" (memory_id, segmented_text, tags_text) VALUES (?, ?, ?)',
        ).run(id, nextSegmented, nextTagsText);
      }

      const restored = getMemoryItem(id)!;
      writeAudit({
        targetTable: 'memory_items',
        targetId: id,
        action: 'restore',
        actor: options?.actor ?? 'user',
        before: existing,
        after: restored,
        reason: options?.reason ?? 'User restored forgotten memory',
        createdAt: nowIso,
      });

      return { ok: true, item: restored };
    });

    return execute();
  };

  const clampSafeLimit = (raw: unknown, fallback: number, max: number): number => {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      return fallback;
    }
    return Math.max(1, Math.min(max, Math.trunc(raw)));
  };

  const touchMemoriesAccessed = (
    ids: readonly string[],
    nowIso: string = new Date().toISOString(),
  ): void => {
    if (ids.length === 0 || db.readonly) {
      return;
    }
    const normalizedNowIso = normalizeUtcIso(nowIso);
    const uniqueIds = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.length > 0)));
    if (uniqueIds.length === 0) {
      return;
    }
    const chunkSize = 200;
    const execute = db.transaction(() => {
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        db.prepare(
          `UPDATE "memory_items" SET last_accessed_at = ? WHERE id IN (${placeholders})`,
        ).run(normalizedNowIso, ...chunk);
      }
    });
    execute();
  };

  const searchMemories = (options?: SearchMemoriesOptions): MemorySearchResult[] => {
    const limit = clampSafeLimit(options?.limit, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT);
    const nowIso = normalizeUtcIso(options?.nowIso ?? new Date().toISOString());
    const parsedNowMs = Date.parse(nowIso);
    const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
    const logicalToday = formatLogicalDate(new Date(nowMs), normalizeDayStartHour(options?.dayStartHour));

    const filterClauses: string[] = [];
    const filterParams: unknown[] = [];

    if (!options?.includeDeleted) {
      filterClauses.push('m.deleted_at IS NULL');
    }
    if (!options?.includeInvalidated) {
      filterClauses.push(`m.invalid_at IS NULL AND m.status != 'invalidated'`);
    }
    if (!options?.includeArchived) {
      filterClauses.push(`m.status != 'archived'`);
    }
    if (!options?.includeExcluded) {
      filterClauses.push(`m.privacy_level != 'excluded_from_ai'`);
    }
    if (!options?.includeLocalOnly) {
      filterClauses.push(`m.privacy_level != 'local_only'`);
    }
    if (options?.includeExpired === false) {
      filterClauses.push(`(
        m.valid_to IS NULL OR m.valid_to = '' OR (
          CASE
            WHEN length(m.valid_to) = 10 AND m.valid_to GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
              THEN m.valid_to >= ?
            ELSE (julianday(m.valid_to) IS NULL OR julianday(m.valid_to) >= julianday(?))
          END
        )
      )`);
      filterParams.push(logicalToday, nowIso);
      filterClauses.push(`(
        m.valid_from IS NULL OR m.valid_from = '' OR (
          CASE
            WHEN length(m.valid_from) = 10 AND m.valid_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
              THEN m.valid_from <= ?
            ELSE (julianday(m.valid_from) IS NULL OR julianday(m.valid_from) <= julianday(?))
          END
        )
      )`);
      filterParams.push(logicalToday, nowIso);
    }
    if (Array.isArray(options?.domains) && options.domains.length > 0) {
      const placeholders = options.domains.map(() => '?').join(', ');
      filterClauses.push(`m.domain IN (${placeholders})`);
      filterParams.push(...options.domains);
    }
    if (Array.isArray(options?.memoryTypes) && options.memoryTypes.length > 0) {
      const placeholders = options.memoryTypes.map(() => '?').join(', ');
      filterClauses.push(`m.memory_type IN (${placeholders})`);
      filterParams.push(...options.memoryTypes);
    }

    const baseFilterSql = filterClauses.length > 0 ? filterClauses.join(' AND ') : '1 = 1';
    const rawQuery = options?.query;
    const hasQueryString = typeof rawQuery === 'string' && rawQuery.trim().length > 0;

    let candidates: Array<{ row: RawMemoryItemRow; source: 'fts' | 'like' | 'browse' | 'pinned' }> = [];

    if (!hasQueryString) {
      try {
        const browseRows = db
          .prepare(`
            SELECT m.*
            FROM "memory_items" AS m
            WHERE ${baseFilterSql}
            ORDER BY m.pinned DESC, m.last_confirmed_at DESC, m.valid_from DESC
            LIMIT ?
          `)
          .all(...filterParams, limit * 3) as RawMemoryItemRow[];
        candidates = browseRows.map((row) => ({ row, source: 'browse' }));
      } catch (error) {
        console.error('[AgentMemory] searchMemories browse query failed:', error);
        return [];
      }
    } else {
      const ftsQuery = buildFtsMatchQuery(rawQuery);
      const fallbackTerms = extractFallbackSearchTerms(rawQuery);
      const seenIds = new Set<string>();
      const candidatePoolLimit = Math.max(limit * 4, 60);

      let ftsFailed = false;
      if (ftsQuery !== null) {
        try {
          const ftsRows = db
            .prepare(`
              SELECT m.*, bm25(memory_items_fts, 0.0, 2.0, 1.5) AS rank_score
              FROM "memory_items_fts" AS f
              JOIN "memory_items" AS m ON m.id = f.memory_id
              WHERE memory_items_fts MATCH ? AND ${baseFilterSql}
              ORDER BY rank_score ASC
              LIMIT ?
            `)
            .all(ftsQuery, ...filterParams, candidatePoolLimit) as RawMemoryItemRow[];

          for (const row of ftsRows) {
            seenIds.add(row.id);
            candidates.push({ row, source: 'fts' });
          }
        } catch {
          ftsFailed = true;
        }
      }

      const isSingleHanzi = SINGLE_HANZI_REGEX.test(rawQuery.trim());
      const isShort = rawQuery.trim().replace(/\s+/g, '').length <= 2;
      const includeNonFtsStates =
        options?.includeInvalidated === true || options?.includeArchived === true;
      const needsLikeFallback =
        fallbackTerms.length > 0 &&
        ((candidates.length === 0 && (ftsFailed || isShort || ftsQuery === null || fallbackTerms.length <= 2)) ||
          isSingleHanzi ||
          includeNonFtsStates);

      if (needsLikeFallback) {
        const longerTerms = fallbackTerms.filter((term) => term.length >= 2);
        const likeTerms = longerTerms.length > 0 ? longerTerms.slice(0, 6) : fallbackTerms.slice(0, 4);
        const likeOrParts: string[] = [];
        const likeParams: unknown[] = [];

        for (const term of likeTerms) {
          const pattern = `%${escapeLikePattern(term)}%`;
          likeOrParts.push(
            `(m.title LIKE ? ESCAPE '\\' OR m.content LIKE ? ESCAPE '\\' OR m.segmented_text LIKE ? ESCAPE '\\')`,
          );
          likeParams.push(pattern, pattern, pattern);
        }

        const extraLikeConditions: string[] = [];
        if (options?.includeInvalidated === true) {
          extraLikeConditions.push(`m.status = 'invalidated' OR m.invalid_at IS NOT NULL`);
        }
        if (options?.includeArchived === true) {
          extraLikeConditions.push(`m.status = 'archived'`);
        }
        const extraLikeGuard =
          candidates.length > 0 && !isSingleHanzi && extraLikeConditions.length > 0
            ? ` AND (${extraLikeConditions.join(' OR ')})`
            : '';

        try {
          const likeRows = db
            .prepare(`
              SELECT m.*
              FROM "memory_items" AS m
              WHERE (${likeOrParts.join(' OR ')}) AND ${baseFilterSql}${extraLikeGuard}
              LIMIT ?
            `)
            .all(...likeParams, ...filterParams, candidatePoolLimit) as RawMemoryItemRow[];

          for (const row of likeRows) {
            if (seenIds.has(row.id)) continue;
            seenIds.add(row.id);
            candidates.push({ row, source: 'like' });
          }
        } catch (error) {
          console.error('[AgentMemory] searchMemories LIKE fallback failed:', error);
        }
      }

      // 非空查询召回分支始终并入活跃的 pinned=1 标准记忆，防止置顶关键记忆被漏召回
      try {
        const pinnedRows = db
          .prepare(`
            SELECT m.*
            FROM "memory_items" AS m
            WHERE m.pinned = 1
              AND m.status = 'active'
              AND m.invalid_at IS NULL
              AND m.deleted_at IS NULL
              AND m.privacy_level = 'standard'
              AND ${baseFilterSql}
            ORDER BY m.last_confirmed_at DESC, m.valid_from DESC
            LIMIT ?
          `)
          .all(...filterParams, limit) as RawMemoryItemRow[];

        for (const row of pinnedRows) {
          if (seenIds.has(row.id)) continue;
          seenIds.add(row.id);
          candidates.push({ row, source: 'pinned' });
        }
      } catch (error) {
        console.error('[AgentMemory] searchMemories pinned query failed:', error);
      }
    }

    if (candidates.length === 0) return [];

    const ftsCandidates = candidates.filter((c) => c.source === 'fts');
    const maxFtsMag = ftsCandidates.reduce((maxVal, entry) => {
      const mag = Math.max(0, -(entry.row.rank_score ?? 0));
      return Math.max(maxVal, mag);
    }, 0);
    const hasLikeMixed = candidates.some((c) => c.source === 'like');
    const provMap = loadProvenanceMap(candidates.map((c) => c.row.id));

    const scored: MemorySearchResult[] = candidates.map((entry) => {
      const provenance = provMap.get(entry.row.id) ?? [];
      const item = mapMemoryRow(entry.row, provenance);

      let normalizedRelevance = 0;
      if (entry.source === 'fts') {
        const mag = Math.max(0, -(entry.row.rank_score ?? 0));
        const ratio = maxFtsMag > 0 ? mag / maxFtsMag : 1;
        normalizedRelevance = hasLikeMixed ? 0.5 + 0.5 * ratio : ratio;
      } else if (entry.source === 'like') {
        normalizedRelevance = ftsCandidates.length > 0 ? 0.25 : 0.7;
      }

      const recency = computeRecencyScore(item, nowMs);
      const importanceNorm = clampImportance(item.importance) / 10;
      const confidence = clamp01(item.confidence, 0.7);
      const score =
        0.5 * normalizedRelevance + 0.2 * recency + 0.15 * importanceNorm + 0.15 * confidence;

      return {
        ...item,
        score,
        relevanceScore: normalizedRelevance,
      };
    });

    const compareScored = (left: MemorySearchResult, right: MemorySearchResult): number => {
      if (Math.abs(right.score - left.score) > 1e-9) {
        return right.score - left.score;
      }
      if (right.pinned !== left.pinned) {
        return right.pinned ? 1 : -1;
      }
      return right.validFrom.localeCompare(left.validFrom);
    };

    let finalResults: MemorySearchResult[];
    if (hasQueryString) {
      const isGuaranteedPinned = (item: MemorySearchResult): boolean =>
        item.pinned
        && item.status === 'active'
        && item.invalidAt === null
        && item.deletedAt === null
        && item.privacyLevel === 'standard';
      const pinnedItems = scored.filter(isGuaranteedPinned).sort(compareScored);
      const regularItems = scored.filter((item) => !isGuaranteedPinned(item)).sort(compareScored);
      const keptPinned = pinnedItems.slice(0, limit);
      const remainingSlots = Math.max(0, limit - keptPinned.length);
      finalResults = [...keptPinned, ...regularItems.slice(0, remainingSlots)];
    } else {
      scored.sort(compareScored);
      finalResults = scored.slice(0, limit);
    }

    const shouldTouchLastAccessed = options?.touchLastAccessed === true;
    if (shouldTouchLastAccessed && finalResults.length > 0) {
      const idsToTouch = finalResults
        .filter((item) => item.status === 'active' && item.invalidAt === null && item.deletedAt === null)
        .map((item) => item.id);
      if (idsToTouch.length > 0) {
        try {
          touchMemoriesAccessed(idsToTouch, nowIso);
          const touchedSet = new Set(idsToTouch);
          for (const item of finalResults) {
            if (touchedSet.has(item.id)) {
              item.lastAccessedAt = nowIso;
            }
          }
        } catch (error) {
          console.error('[AgentMemory] Failed to touch last_accessed_at during search:', error);
        }
      }
    }

    return finalResults;
  };

  const listDecayCandidates = (rawLimit?: number): MemoryItemWithProvenance[] => {
    const limit = clampSafeLimit(rawLimit, 100, 500);
    const rows = db
      .prepare(`
        SELECT *
        FROM "memory_items"
        WHERE status = 'active'
          AND invalid_at IS NULL
          AND deleted_at IS NULL
          AND pinned = 0
          AND importance < 6
          AND privacy_level = 'standard'
        ORDER BY COALESCE(last_accessed_at, last_confirmed_at, created_at) ASC
        LIMIT ?
      `)
      .all(limit) as RawMemoryItemRow[];
    const provMap = loadProvenanceMap(rows.map((row) => row.id));
    return rows.map((row) => mapMemoryRow(row, provMap.get(row.id) ?? []));
  };

  const listAuditLogs = (options?: {
    targetTable?: string;
    targetId?: string;
    action?: string | readonly string[];
    sinceIso?: string;
    limit?: number;
    excludeRedactedHistory?: boolean;
  }): MemoryAuditLogEntry[] => {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (options?.targetTable) {
      clauses.push('target_table = ?');
      params.push(options.targetTable);
    }
    if (options?.targetId) {
      clauses.push('target_id = ?');
      params.push(options.targetId);
    }
    const actionFilterList = Array.isArray(options?.action)
      ? options.action.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : (typeof options?.action === 'string' && options.action.trim().length > 0 ? [options.action.trim()] : []);
    if (actionFilterList.length === 1) {
      clauses.push('action = ?');
      params.push(actionFilterList[0]);
    } else if (actionFilterList.length > 1) {
      clauses.push(`action IN (${actionFilterList.map(() => '?').join(', ')})`);
      params.push(...actionFilterList);
    }
    if (typeof options?.sinceIso === 'string' && options.sinceIso.trim().length > 0) {
      clauses.push('created_at >= ?');
      params.push(normalizeUtcIso(options.sinceIso.trim()));
    }
    // Q3（LM-109）：审计查询默认隐藏已删/脱敏历史；仅内部防复抽等调用方显式传 excludeRedactedHistory: false 时返回。
    if (options?.excludeRedactedHistory !== false) {
      clauses.push(`NOT EXISTS (
        SELECT 1 FROM "memory_audit_log" AS red
        WHERE red.target_table = "memory_audit_log".target_table
          AND red.target_id = "memory_audit_log".target_id
          AND (
            red.action IN ('hard_delete', 'forget')
            OR red.before_json LIKE '%"local_only"%'
            OR red.after_json LIKE '%"local_only"%'
            OR red.before_json LIKE '%"excluded_from_ai"%'
            OR red.after_json LIKE '%"excluded_from_ai"%'
          )
      )`);
    }
    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const maxLimit = actionFilterList.length > 0 ? 5000 : 500;
    const limit = clampSafeLimit(options?.limit, 100, maxLimit);
    const rows = db
      .prepare(`SELECT * FROM "memory_audit_log" ${whereClause} ORDER BY id DESC LIMIT ?`)
      .all(...params, limit) as RawAuditLogRow[];
    return rows.map(mapAuditLogRow);
  };

  const runInTransaction = <T>(fn: () => T): T => db.transaction(fn)();

  return {
    getProfileFields,
    getProfileField,
    upsertProfileField,
    setProfileFieldLock,
    proposeProfileRevision,
    listProfileProposals,
    resolveProfileProposal,
    addMemoryItem,
    getMemoryItem,
    updateMemoryItem,
    invalidateMemoryItem,
    forgetMemoryItem,
    softForgetMemoryItem,
    restoreForgottenMemoryItem,
    searchMemories,
    touchMemoriesAccessed,
    listDecayCandidates,
    listAuditLogs,
    runInTransaction,
  };
};
